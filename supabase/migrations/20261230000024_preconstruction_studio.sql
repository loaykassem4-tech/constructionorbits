-- ============================================================================
-- Migration: 20261230000024_preconstruction_studio.sql
-- Project:   Construction Orbits (كونستراكشن أوربتس)
-- Phase:     Phase 11C-DB — Pre-Construction Studio (Intake, Clarifications,
--            Assumptions Log, Deterministic Pricing, Method Statements,
--            Validity & Bid Outcome, Atomic Conversion, 25 MB Precon Attachments)
--
-- Approved Step 0 Resolutions:
--   1) 3-branch attachments project_id CHECK preserves company-level
--      guarantee_insurance (project_id IS NULL), enforces precon_study ALWAYS
--      has project_id IS NULL (path precon/{entity_id}/{uuid}.{ext}), and
--      requires project_id IS NOT NULL for all other entity types.
--   2) Additive nullable source_precon_study_id and contract_value_sar (set to
--      Subtotal ex-VAT) on public.projects; existing EVM views untouched.
--   3) Reuses public.audit_logs via app_private.write_audit_log (no duplicate
--      precon_study_events table).
--
-- Security:
--   - RLS enabled on every new table: admin, pm, tech_office ONLY.
--   - Direct writes revoked; all mutations through SECURITY DEFINER RPCs.
--   - Freeze triggers protect study & child records in review/approved/converted/cancelled.
--
-- See:
--   - supabase/rollbacks/20261230000024_preconstruction_studio_rollback.sql
--   - supabase/tests/verify_preconstruction_studio.sql
--   - supabase/tests/test_preconstruction_studio.sql
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Sequence & Tables
-- ----------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS app_private.precon_study_code_seq START WITH 1 INCREMENT BY 1;
REVOKE ALL ON SEQUENCE app_private.precon_study_code_seq FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.precon_studies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  study_code text NOT NULL UNIQUE CHECK (char_length(btrim(study_code)) > 0 AND char_length(study_code) <= 40),
  project_name text NOT NULL CHECK (char_length(btrim(project_name)) > 0 AND char_length(project_name) <= 250),
  client_id uuid NULL REFERENCES public.clients(id) ON DELETE RESTRICT,
  client_name text NULL CHECK (client_name IS NULL OR char_length(btrim(client_name)) <= 200),
  location text NULL CHECK (location IS NULL OR char_length(btrim(location)) <= 250),
  floors integer NULL CHECK (floors IS NULL OR floors >= 0),
  approx_area_sqm numeric(14,2) NULL CHECK (approx_area_sqm IS NULL OR approx_area_sqm >= 0),
  approx_height_m numeric(10,2) NULL CHECK (approx_height_m IS NULL OR approx_height_m >= 0),
  scope_checklist jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(scope_checklist) = 'array'),
  finish_tier text NOT NULL DEFAULT 'standard' CHECK (finish_tier IN ('economy', 'standard', 'premium')),
  currency text NOT NULL DEFAULT 'SAR' CHECK (currency = 'SAR'),
  output_language text NOT NULL DEFAULT 'bilingual' CHECK (output_language IN ('ar', 'en', 'bilingual')),

  -- Pricing parameters & deterministic cached totals (NUMERIC only)
  contingency_pct numeric(5,2) NOT NULL DEFAULT 5 CHECK (contingency_pct >= 0 AND contingency_pct <= 100),
  overhead_pct numeric(5,2) NOT NULL DEFAULT 10 CHECK (overhead_pct >= 0 AND overhead_pct <= 100),
  profit_pct numeric(5,2) NOT NULL DEFAULT 10 CHECK (profit_pct >= 0 AND profit_pct <= 100),
  vat_pct numeric(5,2) NOT NULL DEFAULT 15 CHECK (vat_pct >= 0 AND vat_pct <= 100),
  direct_cost_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (direct_cost_sar >= 0),
  contingency_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (contingency_sar >= 0),
  overhead_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (overhead_sar >= 0),
  profit_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (profit_sar >= 0),
  subtotal_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (subtotal_sar >= 0),
  vat_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (vat_sar >= 0),
  total_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (total_sar >= 0),

  -- Workflow & revision
  status text NOT NULL DEFAULT 'intake' CHECK (
    status IN ('intake', 'clarification', 'estimation', 'review', 'approved', 'converted', 'cancelled')
  ),
  revision_no integer NOT NULL DEFAULT 0 CHECK (revision_no >= 0),

  -- Study validity & bid outcome
  valid_until date NULL,
  bid_outcome text NULL CHECK (bid_outcome IS NULL OR bid_outcome IN ('won', 'lost', 'withdrawn')),
  bid_outcome_reason text NULL CHECK (bid_outcome_reason IS NULL OR char_length(bid_outcome_reason) <= 2000),
  competitor_price_sar numeric(14,2) NULL CHECK (competitor_price_sar IS NULL OR competitor_price_sar > 0),
  bid_outcome_recorded_by uuid NULL,
  bid_outcome_recorded_at timestamptz NULL,

  -- Conversion link (idempotent: at most one project per study)
  converted_project_id uuid NULL UNIQUE REFERENCES public.projects(id) ON DELETE RESTRICT,
  converted_by uuid NULL,
  converted_at timestamptz NULL,

  -- Audit actors
  created_by uuid NOT NULL,
  submitted_by uuid NULL,
  submitted_at timestamptz NULL,
  approved_by uuid NULL,
  approved_at timestamptz NULL,
  cancelled_by uuid NULL,
  cancelled_at timestamptz NULL,
  cancel_reason text NULL CHECK (cancel_reason IS NULL OR char_length(cancel_reason) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Index for future Alert Radar (approved studies with no bid_outcome)
CREATE INDEX IF NOT EXISTS idx_precon_studies_approved_valid_until
  ON public.precon_studies (valid_until)
  WHERE status = 'approved' AND bid_outcome IS NULL;

CREATE INDEX IF NOT EXISTS idx_precon_studies_status_updated
  ON public.precon_studies (status, updated_at DESC);

DROP TRIGGER IF EXISTS trg_precon_studies_updated_at ON public.precon_studies;
CREATE TRIGGER trg_precon_studies_updated_at
  BEFORE UPDATE ON public.precon_studies
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_set_updated_at();

CREATE TABLE IF NOT EXISTS public.precon_clarifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  study_id uuid NOT NULL REFERENCES public.precon_studies(id) ON DELETE RESTRICT,
  question text NOT NULL CHECK (char_length(btrim(question)) > 0 AND char_length(question) <= 2000),
  answer text NULL CHECK (answer IS NULL OR char_length(answer) <= 4000),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'answered', 'closed')),
  is_blocking boolean NOT NULL DEFAULT false,
  created_by uuid NOT NULL,
  answered_by uuid NULL,
  answered_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_precon_clarifications_study_blocking
  ON public.precon_clarifications (study_id, is_blocking, status);

DROP TRIGGER IF EXISTS trg_precon_clarifications_updated_at ON public.precon_clarifications;
CREATE TRIGGER trg_precon_clarifications_updated_at
  BEFORE UPDATE ON public.precon_clarifications
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_set_updated_at();

CREATE TABLE IF NOT EXISTS public.precon_assumptions_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  study_id uuid NOT NULL REFERENCES public.precon_studies(id) ON DELETE RESTRICT,
  entry_type text NOT NULL CHECK (entry_type IN ('assumption', 'limitation', 'risk', 'issue')),
  description text NOT NULL CHECK (char_length(btrim(description)) > 0 AND char_length(description) <= 3000),
  impact_notes text NULL CHECK (impact_notes IS NULL OR char_length(impact_notes) <= 2000),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_precon_assumptions_study
  ON public.precon_assumptions_log (study_id, entry_type, created_at ASC);

DROP TRIGGER IF EXISTS trg_precon_assumptions_updated_at ON public.precon_assumptions_log;
CREATE TRIGGER trg_precon_assumptions_updated_at
  BEFORE UPDATE ON public.precon_assumptions_log
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_set_updated_at();

CREATE TABLE IF NOT EXISTS public.precon_cost_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  study_id uuid NOT NULL REFERENCES public.precon_studies(id) ON DELETE RESTRICT,
  cost_type text NOT NULL CHECK (cost_type IN ('material', 'labor', 'equipment', 'subcontract', 'other')),
  description text NOT NULL CHECK (char_length(btrim(description)) > 0 AND char_length(description) <= 500),
  unit text NOT NULL CHECK (char_length(btrim(unit)) > 0 AND char_length(unit) <= 40),
  qty numeric(14,4) NOT NULL CHECK (qty >= 0),
  unit_cost_sar numeric(14,4) NOT NULL CHECK (unit_cost_sar >= 0),
  line_total_sar numeric(14,2) GENERATED ALWAYS AS (round(qty * unit_cost_sar, 2)) STORED,
  material_price_id uuid NULL REFERENCES public.material_price_catalog(id) ON DELETE RESTRICT,
  source_unit_cost_sar numeric(14,4) NULL CHECK (source_unit_cost_sar IS NULL OR source_unit_cost_sar >= 0),
  is_overridden boolean NOT NULL DEFAULT false,
  override_reason text NULL CHECK (override_reason IS NULL OR char_length(override_reason) <= 1000),
  overridden_by uuid NULL,
  overridden_at timestamptz NULL,
  sort_order integer NOT NULL DEFAULT 0,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT precon_cost_items_override_chk CHECK (
    NOT is_overridden
    OR (
      override_reason IS NOT NULL
      AND char_length(btrim(override_reason)) > 0
      AND overridden_by IS NOT NULL
      AND overridden_at IS NOT NULL
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_precon_cost_items_study_order
  ON public.precon_cost_items (study_id, sort_order ASC, created_at ASC);

DROP TRIGGER IF EXISTS trg_precon_cost_items_updated_at ON public.precon_cost_items;
CREATE TRIGGER trg_precon_cost_items_updated_at
  BEFORE UPDATE ON public.precon_cost_items
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_set_updated_at();

CREATE TABLE IF NOT EXISTS public.precon_method_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trade text NOT NULL CHECK (char_length(btrim(trade)) > 0 AND char_length(trade) <= 120),
  title_ar text NOT NULL CHECK (char_length(btrim(title_ar)) > 0 AND char_length(title_ar) <= 250),
  title_en text NULL CHECK (title_en IS NULL OR char_length(btrim(title_en)) <= 250),
  content_ar text NOT NULL CHECK (char_length(btrim(content_ar)) > 0),
  content_en text NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_precon_method_templates_updated_at ON public.precon_method_templates;
CREATE TRIGGER trg_precon_method_templates_updated_at
  BEFORE UPDATE ON public.precon_method_templates
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_set_updated_at();

CREATE TABLE IF NOT EXISTS public.precon_method_statements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  study_id uuid NOT NULL REFERENCES public.precon_studies(id) ON DELETE RESTRICT,
  template_id uuid NULL REFERENCES public.precon_method_templates(id) ON DELETE SET NULL,
  trade text NOT NULL CHECK (char_length(btrim(trade)) > 0 AND char_length(trade) <= 120),
  title_ar text NOT NULL CHECK (char_length(btrim(title_ar)) > 0 AND char_length(title_ar) <= 250),
  title_en text NULL CHECK (title_en IS NULL OR char_length(btrim(title_en)) <= 250),
  content_ar text NOT NULL CHECK (char_length(btrim(content_ar)) > 0),
  content_en text NULL,
  is_ai_draft boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved')),
  approved_by uuid NULL,
  approved_at timestamptz NULL,
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_precon_method_statements_study
  ON public.precon_method_statements (study_id, trade, created_at ASC);

DROP TRIGGER IF EXISTS trg_precon_method_statements_updated_at ON public.precon_method_statements;
CREATE TRIGGER trg_precon_method_statements_updated_at
  BEFORE UPDATE ON public.precon_method_statements
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_set_updated_at();

-- Additive nullable columns on public.projects (Step 0 Resolution #2 Option A)
ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS source_precon_study_id uuid NULL
    REFERENCES public.precon_studies(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS contract_value_sar numeric(14,2) NULL
    CHECK (contract_value_sar IS NULL OR contract_value_sar >= 0);

CREATE UNIQUE INDEX IF NOT EXISTS uq_projects_source_precon_study
  ON public.projects (source_precon_study_id)
  WHERE source_precon_study_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 2. RLS & Privileges (admin, pm, tech_office ONLY; RPC-only writes)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY[
    'precon_studies',
    'precon_clarifications',
    'precon_assumptions_log',
    'precon_cost_items',
    'precon_method_templates',
    'precon_method_statements'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon', v_tbl);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.%I FROM authenticated', v_tbl);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', v_tbl);

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'coc_' || v_tbl || '_select', v_tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (app_private.has_any_role(ARRAY[''admin'', ''pm'', ''tech_office'']))',
      'coc_' || v_tbl || '_select',
      v_tbl
    );
  END LOOP;
END
$$;

-- ----------------------------------------------------------------------------
-- 3. Deterministic Pricing Engine (NUMERIC, half-up rounding via Postgres round)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.compute_precon_pricing(
  p_direct_cost numeric,
  p_contingency_pct numeric,
  p_overhead_pct numeric,
  p_profit_pct numeric,
  p_vat_pct numeric DEFAULT 15
)
RETURNS TABLE (
  direct_cost_sar numeric(14,2),
  contingency_sar numeric(14,2),
  overhead_sar numeric(14,2),
  profit_sar numeric(14,2),
  subtotal_sar numeric(14,2),
  vat_sar numeric(14,2),
  total_sar numeric(14,2)
)
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_d numeric(14,2);
  v_c numeric(14,2);
  v_o numeric(14,2);
  v_p numeric(14,2);
  v_sub numeric(14,2);
  v_vat numeric(14,2);
  v_tot numeric(14,2);
BEGIN
  v_d := round(GREATEST(COALESCE(p_direct_cost, 0), 0), 2);
  v_c := round(v_d * GREATEST(COALESCE(p_contingency_pct, 0), 0) / 100::numeric, 2);
  v_o := round(v_d * GREATEST(COALESCE(p_overhead_pct, 0), 0) / 100::numeric, 2);
  v_p := round((v_d + v_c + v_o) * GREATEST(COALESCE(p_profit_pct, 0), 0) / 100::numeric, 2);
  v_sub := round(v_d + v_c + v_o + v_p, 2);
  v_vat := round(v_sub * GREATEST(COALESCE(p_vat_pct, 15), 0) / 100::numeric, 2);
  v_tot := round(v_sub + v_vat, 2);

  direct_cost_sar := v_d;
  contingency_sar := v_c;
  overhead_sar := v_o;
  profit_sar := v_p;
  subtotal_sar := v_sub;
  vat_sar := v_vat;
  total_sar := v_tot;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.compute_precon_pricing(numeric, numeric, numeric, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.compute_precon_pricing(numeric, numeric, numeric, numeric, numeric) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION app_private.recalculate_precon_study_totals(
  p_study_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_study public.precon_studies%ROWTYPE;
  v_d numeric(14,2);
  v_calc record;
BEGIN
  SELECT * INTO v_study FROM public.precon_studies WHERE id = p_study_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT COALESCE(SUM(line_total_sar), 0)::numeric(14,2)
  INTO v_d
  FROM public.precon_cost_items
  WHERE study_id = p_study_id;

  SELECT * INTO v_calc
  FROM public.compute_precon_pricing(
    v_d,
    v_study.contingency_pct,
    v_study.overhead_pct,
    v_study.profit_pct,
    v_study.vat_pct
  );

  PERFORM set_config('app.precon_rpc_op', 'recalc', true);
  UPDATE public.precon_studies
  SET
    direct_cost_sar = v_calc.direct_cost_sar,
    contingency_sar = v_calc.contingency_sar,
    overhead_sar = v_calc.overhead_sar,
    profit_sar = v_calc.profit_sar,
    subtotal_sar = v_calc.subtotal_sar,
    vat_sar = v_calc.vat_sar,
    total_sar = v_calc.total_sar
  WHERE id = p_study_id;
END;
$$;

REVOKE ALL ON FUNCTION app_private.recalculate_precon_study_totals(uuid) FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 4. Freeze & Direct-Update Guard Triggers
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_private.tg_guard_precon_studies()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_op text := COALESCE(current_setting('app.precon_rpc_op', true), '');
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'PRECON_DELETE_FORBIDDEN: لا يمكن حذف دراسة ما قبل التنفيذ'
      USING ERRCODE = '42501';
  END IF;

  -- Status changes MUST happen through sanctioned RPCs
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF v_op NOT IN ('transition', 'approve', 'reopen', 'cancel', 'convert') THEN
      RAISE EXCEPTION 'DIRECT_STATUS_UPDATE_FORBIDDEN: تغيير حالة الدراسة مسموح عبر الإجراءات المعتمدة فقط'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.status = 'converted' AND v_op <> 'convert' THEN
      RAISE EXCEPTION 'CONVERT_RPC_ONLY: الحالة converted متاحة عبر إجراء التحويل فقط'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Freeze guard for review / approved / converted / cancelled
  IF OLD.status IN ('review', 'approved', 'converted', 'cancelled') THEN
    IF v_op IN ('transition', 'approve', 'reopen', 'cancel', 'convert') THEN
      RETURN NEW;
    END IF;

    -- Exception 1: extend_precon_validity (valid_until ONLY on approved with no bid_outcome)
    IF v_op = 'extend_validity'
       AND OLD.status = 'approved'
       AND OLD.bid_outcome IS NULL
       AND NEW.status = OLD.status
       AND NEW.bid_outcome IS NOT DISTINCT FROM OLD.bid_outcome
       AND NEW.subtotal_sar = OLD.subtotal_sar
       AND NEW.total_sar = OLD.total_sar
       AND NEW.project_name = OLD.project_name THEN
      RETURN NEW;
    END IF;

    -- Exception 2: record_precon_bid_outcome (bid_outcome columns ONLY)
    IF v_op = 'record_bid_outcome'
       AND NEW.status = OLD.status
       AND NEW.valid_until IS NOT DISTINCT FROM OLD.valid_until
       AND NEW.subtotal_sar = OLD.subtotal_sar
       AND NEW.total_sar = OLD.total_sar
       AND NEW.project_name = OLD.project_name THEN
      RETURN NEW;
    END IF;

    RAISE EXCEPTION 'STUDY_FROZEN: الدراسة مجمدة في الحالة (%) ولا يمكن تعديلها', OLD.status
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_precon_studies ON public.precon_studies;
CREATE TRIGGER trg_guard_precon_studies
  BEFORE UPDATE OR DELETE ON public.precon_studies
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_guard_precon_studies();

CREATE OR REPLACE FUNCTION app_private.tg_guard_precon_child_frozen()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_study_id uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.study_id ELSE NEW.study_id END;
  v_status text;
BEGIN
  SELECT status INTO v_status FROM public.precon_studies WHERE id = v_study_id;
  IF v_status IN ('review', 'approved', 'converted', 'cancelled') THEN
    RAISE EXCEPTION 'STUDY_FROZEN: لا يمكن تعديل بيانات الدراسة وهي في الحالة (%)', v_status
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  v_tbl text;
  v_children text[] := ARRAY[
    'precon_clarifications',
    'precon_assumptions_log',
    'precon_cost_items',
    'precon_method_statements'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_children LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', 'trg_guard_' || v_tbl || '_frozen', v_tbl);
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION app_private.tg_guard_precon_child_frozen()',
      'trg_guard_' || v_tbl || '_frozen',
      v_tbl
    );
  END LOOP;
END
$$;

-- ----------------------------------------------------------------------------
-- 5. Attachments Extension for precon_study (Step 0 Resolution #1)
--    - 3-branch CHECK preserves company-level guarantee_insurance
--    - Path: precon/{entity_id}/{uuid}.{ext}, 25 MB, admin/pm/tech_office ONLY
-- ----------------------------------------------------------------------------
ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_project_id_required_chk;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_project_id_required_chk CHECK (
    (entity_type = 'precon_study' AND project_id IS NULL)
    OR (entity_type = 'guarantee_insurance')
    OR (entity_type NOT IN ('precon_study', 'guarantee_insurance') AND project_id IS NOT NULL)
  );

ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_entity_type_check;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_entity_type_check CHECK (
    entity_type IN (
      'site_daily_log',
      'actual_cost',
      'change_order',
      'ipc',
      'inspection_request',
      'project_delay',
      'purchase_order',
      'grn',
      'supplier_invoice',
      'subcontractor_ipc',
      'subcontract_variation',
      'guarantee_insurance',
      'submittal_revision',
      'precon_study'
    )
  );

ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_file_size_limit_chk;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_file_size_limit_chk CHECK (
    file_size_bytes > 0
    AND (
      (entity_type IN ('submittal_revision', 'precon_study') AND file_size_bytes <= 26214400)
      OR (entity_type NOT IN ('submittal_revision', 'precon_study') AND file_size_bytes <= 4194304)
    )
  );

-- Handles 3-segment precon/{entity_id}/{uuid}.{ext} safely without casting 'precon' to uuid
CREATE OR REPLACE FUNCTION app_private.parse_attachment_storage_path(
  p_storage_path text
)
RETURNS TABLE (
  project_id uuid,
  entity_type text,
  entity_id uuid,
  file_basename text
)
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_parts text[];
  v_len integer;
  v_uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_file_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|jpeg|webp|pdf|xlsx)$';
BEGIN
  IF p_storage_path IS NULL OR btrim(p_storage_path) <> p_storage_path THEN
    RETURN;
  END IF;

  v_parts := string_to_array(p_storage_path, '/');
  v_len := array_length(v_parts, 1);

  -- 3-segment path strictly for precon_study: precon/{entity_id}/{uuid}.{ext}
  IF v_len = 3 THEN
    IF v_parts[1] = 'precon'
       AND v_parts[2] ~ v_uuid_re
       AND v_parts[3] ~ v_file_re THEN
      project_id := NULL::uuid;
      entity_type := 'precon_study';
      entity_id := v_parts[2]::uuid;
      file_basename := v_parts[3];
      RETURN NEXT;
    END IF;
    RETURN;
  END IF;

  IF v_len <> 4 THEN
    RETURN;
  END IF;

  IF v_parts[2] NOT IN (
    'site_daily_log', 'actual_cost', 'change_order', 'ipc',
    'inspection_request', 'project_delay',
    'purchase_order', 'grn', 'supplier_invoice',
    'subcontractor_ipc', 'subcontract_variation',
    'guarantee_insurance', 'submittal_revision'
  ) THEN
    RETURN;
  END IF;

  IF NOT (v_parts[3] ~ v_uuid_re) THEN
    RETURN;
  END IF;

  IF NOT (v_parts[4] ~ v_file_re) THEN
    RETURN;
  END IF;

  IF v_parts[1] = 'company' THEN
    IF v_parts[2] <> 'guarantee_insurance' THEN
      RETURN;
    END IF;
    project_id := NULL::uuid;
  ELSIF v_parts[1] ~ v_uuid_re THEN
    project_id := v_parts[1]::uuid;
  ELSE
    RETURN;
  END IF;

  entity_type := v_parts[2];
  entity_id := v_parts[3]::uuid;
  file_basename := v_parts[4];
  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.get_attachment_entity_meta(
  p_entity_type text,
  p_entity_id uuid
)
RETURNS TABLE (
  project_id uuid,
  entity_status text,
  created_by uuid
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_entity_type IS NULL OR p_entity_id IS NULL THEN
    RETURN;
  END IF;

  CASE p_entity_type
    WHEN 'site_daily_log' THEN
      RETURN QUERY SELECT s.project_id, s.status::text, s.created_by FROM public.site_daily_logs AS s WHERE s.id = p_entity_id LIMIT 1;
    WHEN 'actual_cost' THEN
      RETURN QUERY SELECT ac.project_id, ac.status::text, ac.created_by FROM public.actual_costs AS ac WHERE ac.id = p_entity_id LIMIT 1;
    WHEN 'change_order' THEN
      RETURN QUERY SELECT co.project_id, co.status::text, co.created_by FROM public.change_orders AS co WHERE co.id = p_entity_id LIMIT 1;
    WHEN 'ipc' THEN
      RETURN QUERY SELECT ic.project_id, ic.status::text, ic.created_by FROM public.ipc_certificates AS ic WHERE ic.id = p_entity_id LIMIT 1;
    WHEN 'inspection_request' THEN
      RETURN QUERY SELECT ir.project_id,
        CASE WHEN ir.status = 'approved_with_comments' AND ir.comments_closed_at IS NOT NULL THEN 'approved_with_comments_closed' ELSE ir.status END,
        ir.requested_by
      FROM public.inspection_requests AS ir WHERE ir.id = p_entity_id LIMIT 1;
    WHEN 'project_delay' THEN
      RETURN QUERY SELECT pd.project_id, pd.status, pd.created_by FROM public.project_delays AS pd WHERE pd.id = p_entity_id LIMIT 1;
    WHEN 'purchase_order' THEN
      RETURN QUERY SELECT po.project_id, po.status, po.created_by FROM public.purchase_orders AS po WHERE po.id = p_entity_id LIMIT 1;
    WHEN 'grn' THEN
      RETURN QUERY SELECT g.project_id, g.status, g.received_by FROM public.goods_receipt_notes AS g WHERE g.id = p_entity_id LIMIT 1;
    WHEN 'supplier_invoice' THEN
      RETURN QUERY SELECT si.project_id, si.status, si.created_by FROM public.supplier_invoices AS si WHERE si.id = p_entity_id LIMIT 1;
    WHEN 'subcontractor_ipc' THEN
      RETURN QUERY SELECT sipc.project_id, sipc.status, sipc.created_by FROM public.subcontractor_ipcs AS sipc WHERE sipc.id = p_entity_id LIMIT 1;
    WHEN 'subcontract_variation' THEN
      RETURN QUERY SELECT svo.project_id, svo.status, svo.created_by FROM public.subcontract_variations AS svo WHERE svo.id = p_entity_id LIMIT 1;
    WHEN 'guarantee_insurance' THEN
      RETURN QUERY SELECT g.project_id, g.status, g.created_by FROM public.project_guarantees_insurances AS g WHERE g.id = p_entity_id LIMIT 1;
    WHEN 'submittal_revision' THEN
      RETURN QUERY SELECT sr.project_id, sr.status, sr.created_by FROM public.submittal_revisions AS sr WHERE sr.id = p_entity_id LIMIT 1;
    WHEN 'precon_study' THEN
      RETURN QUERY SELECT NULL::uuid, ps.status, ps.created_by FROM public.precon_studies AS ps WHERE ps.id = p_entity_id LIMIT 1;
    ELSE
      RETURN;
  END CASE;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.lock_attachment_parent_share(
  p_entity_type text,
  p_entity_id uuid
)
RETURNS TABLE (
  project_id uuid,
  entity_status text,
  created_by uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_entity_type IS NULL OR p_entity_id IS NULL THEN
    RETURN;
  END IF;

  CASE p_entity_type
    WHEN 'site_daily_log' THEN
      RETURN QUERY SELECT s.project_id, s.status::text, s.created_by FROM public.site_daily_logs AS s WHERE s.id = p_entity_id FOR SHARE;
    WHEN 'actual_cost' THEN
      RETURN QUERY SELECT ac.project_id, ac.status::text, ac.created_by FROM public.actual_costs AS ac WHERE ac.id = p_entity_id FOR SHARE;
    WHEN 'change_order' THEN
      RETURN QUERY SELECT co.project_id, co.status::text, co.created_by FROM public.change_orders AS co WHERE co.id = p_entity_id FOR SHARE;
    WHEN 'ipc' THEN
      RETURN QUERY SELECT ic.project_id, ic.status::text, ic.created_by FROM public.ipc_certificates AS ic WHERE ic.id = p_entity_id FOR SHARE;
    WHEN 'inspection_request' THEN
      RETURN QUERY SELECT ir.project_id,
        CASE WHEN ir.status = 'approved_with_comments' AND ir.comments_closed_at IS NOT NULL THEN 'approved_with_comments_closed' ELSE ir.status END,
        ir.requested_by
      FROM public.inspection_requests AS ir WHERE ir.id = p_entity_id FOR SHARE;
    WHEN 'project_delay' THEN
      RETURN QUERY SELECT pd.project_id, pd.status, pd.created_by FROM public.project_delays AS pd WHERE pd.id = p_entity_id FOR SHARE;
    WHEN 'purchase_order' THEN
      RETURN QUERY SELECT po.project_id, po.status, po.created_by FROM public.purchase_orders AS po WHERE po.id = p_entity_id FOR SHARE;
    WHEN 'grn' THEN
      RETURN QUERY SELECT g.project_id, g.status, g.received_by FROM public.goods_receipt_notes AS g WHERE g.id = p_entity_id FOR SHARE;
    WHEN 'supplier_invoice' THEN
      RETURN QUERY SELECT si.project_id, si.status, si.created_by FROM public.supplier_invoices AS si WHERE si.id = p_entity_id FOR SHARE;
    WHEN 'subcontractor_ipc' THEN
      RETURN QUERY SELECT sipc.project_id, sipc.status, sipc.created_by FROM public.subcontractor_ipcs AS sipc WHERE sipc.id = p_entity_id FOR SHARE;
    WHEN 'subcontract_variation' THEN
      RETURN QUERY SELECT svo.project_id, svo.status, svo.created_by FROM public.subcontract_variations AS svo WHERE svo.id = p_entity_id FOR SHARE;
    WHEN 'guarantee_insurance' THEN
      RETURN QUERY SELECT g.project_id, g.status, g.created_by FROM public.project_guarantees_insurances AS g WHERE g.id = p_entity_id FOR SHARE;
    WHEN 'submittal_revision' THEN
      RETURN QUERY SELECT sr.project_id, sr.status, sr.created_by FROM public.submittal_revisions AS sr WHERE sr.id = p_entity_id FOR SHARE;
    WHEN 'precon_study' THEN
      RETURN QUERY SELECT NULL::uuid, ps.status, ps.created_by FROM public.precon_studies AS ps WHERE ps.id = p_entity_id FOR SHARE;
    ELSE
      RETURN;
  END CASE;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.get_attachment_lock_mode(
  p_entity_type text,
  p_entity_status text
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_status text := lower(btrim(COALESCE(p_entity_status, '')));
BEGIN
  IF p_entity_type IS NULL OR v_status = '' THEN
    RETURN 'locked';
  END IF;

  IF p_entity_type = 'precon_study' THEN
    IF v_status IN ('intake', 'clarification', 'estimation') THEN RETURN 'writable';
    ELSE RETURN 'locked';
    END IF;
  ELSIF p_entity_type = 'guarantee_insurance' THEN
    IF v_status = 'active' THEN RETURN 'add_only';
    ELSE RETURN 'locked';
    END IF;
  ELSIF p_entity_type = 'actual_cost' THEN
    IF v_status = 'draft' THEN RETURN 'writable';
    ELSIF v_status IN ('submitted', 'approved') THEN RETURN 'add_only';
    ELSE RETURN 'locked';
    END IF;
  ELSIF p_entity_type IN (
    'site_daily_log', 'change_order', 'ipc', 'supplier_invoice',
    'subcontractor_ipc', 'subcontract_variation', 'submittal_revision'
  ) THEN
    IF v_status = 'draft' THEN RETURN 'writable';
    ELSIF v_status = 'submitted' THEN RETURN 'add_only';
    ELSE RETURN 'locked';
    END IF;
  ELSIF p_entity_type = 'purchase_order' THEN
    IF v_status = 'draft' THEN RETURN 'writable';
    ELSIF v_status = 'pending_approval' THEN RETURN 'add_only';
    ELSE RETURN 'locked';
    END IF;
  ELSIF p_entity_type = 'grn' THEN
    IF v_status = 'draft' THEN RETURN 'writable';
    ELSE RETURN 'locked';
    END IF;
  ELSIF p_entity_type = 'inspection_request' THEN
    IF v_status = 'draft' THEN RETURN 'writable';
    ELSIF v_status IN ('submitted', 'approved_with_comments') THEN RETURN 'add_only';
    ELSE RETURN 'locked';
    END IF;
  ELSIF p_entity_type = 'project_delay' THEN
    IF v_status IN ('open', 'under_review') THEN RETURN 'writable';
    ELSIF v_status = 'submitted_eot' THEN RETURN 'add_only';
    ELSE RETURN 'locked';
    END IF;
  END IF;

  RETURN 'locked';
END;
$$;

CREATE OR REPLACE FUNCTION app_private.can_view_entity_attachment(
  p_entity_type text,
  p_entity_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text;
  v_meta record;
BEGIN
  v_role := app_private.current_active_role();
  IF v_role IS NULL OR p_entity_type IS NULL OR p_entity_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT * INTO v_meta
  FROM app_private.get_attachment_entity_meta(p_entity_type, p_entity_id);

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  CASE p_entity_type
    WHEN 'precon_study' THEN
      RETURN v_role IN ('admin', 'pm', 'tech_office');
    WHEN 'actual_cost', 'ipc' THEN
      RETURN v_role IN ('admin', 'pm', 'tech_office', 'finance');
    WHEN 'change_order', 'purchase_order', 'supplier_invoice',
         'subcontractor_ipc', 'subcontract_variation', 'guarantee_insurance' THEN
      RETURN v_role IN ('admin', 'pm', 'tech_office', 'finance', 'procurement');
    WHEN 'submittal_revision' THEN
      IF v_role IN ('admin', 'pm', 'tech_office', 'finance', 'procurement') THEN
        RETURN true;
      END IF;
      IF v_role = 'site_engineer' THEN
        RETURN COALESCE(
          v_meta.project_id IS NOT NULL
          AND app_private.is_assigned_to_project(v_meta.project_id)
          AND v_meta.entity_status IN ('approved', 'approved_as_noted'),
          false
        );
      END IF;
      RETURN false;
    WHEN 'site_daily_log', 'inspection_request', 'project_delay', 'grn' THEN
      IF v_role IN ('admin', 'pm', 'tech_office', 'finance', 'procurement') THEN
        RETURN true;
      END IF;
      IF v_role = 'site_engineer' THEN
        RETURN COALESCE(v_meta.project_id IS NOT NULL AND app_private.is_assigned_to_project(v_meta.project_id), false);
      END IF;
      RETURN false;
    ELSE
      RETURN false;
  END CASE;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.can_upload_entity_attachment(
  p_entity_type text,
  p_entity_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text;
  v_meta record;
BEGIN
  v_role := app_private.current_active_role();
  IF v_role IS NULL OR p_entity_type IS NULL OR p_entity_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT * INTO v_meta
  FROM app_private.get_attachment_entity_meta(p_entity_type, p_entity_id);

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  CASE p_entity_type
    WHEN 'precon_study', 'change_order', 'subcontractor_ipc', 'subcontract_variation', 'submittal_revision' THEN
      RETURN v_role IN ('admin', 'pm', 'tech_office');
    WHEN 'actual_cost', 'ipc' THEN
      RETURN v_role IN ('admin', 'pm', 'tech_office', 'finance');
    WHEN 'purchase_order' THEN
      RETURN v_role IN ('admin', 'pm', 'procurement');
    WHEN 'supplier_invoice' THEN
      RETURN v_role IN ('admin', 'pm', 'procurement', 'finance');
    WHEN 'guarantee_insurance' THEN
      IF v_meta.project_id IS NULL THEN
        RETURN v_role IN ('admin', 'finance');
      END IF;
      RETURN v_role IN ('admin', 'pm', 'finance');
    WHEN 'grn' THEN
      IF v_role IN ('admin', 'pm', 'procurement') THEN
        RETURN true;
      END IF;
      IF v_role = 'site_engineer' THEN
        RETURN COALESCE(v_meta.project_id IS NOT NULL AND app_private.is_assigned_to_project(v_meta.project_id), false);
      END IF;
      RETURN false;
    WHEN 'site_daily_log', 'inspection_request', 'project_delay' THEN
      IF v_role IN ('admin', 'pm', 'tech_office') THEN
        RETURN true;
      END IF;
      IF v_role = 'site_engineer' THEN
        RETURN COALESCE(v_meta.project_id IS NOT NULL AND app_private.is_assigned_to_project(v_meta.project_id), false);
      END IF;
      RETURN false;
    ELSE
      RETURN false;
  END CASE;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.can_insert_attachment_object(
  p_storage_path text
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_parsed record;
  v_intent record;
  v_meta record;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;

  SELECT * INTO v_parsed
  FROM app_private.parse_attachment_storage_path(p_storage_path);

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  SELECT a.id, a.entity_type, a.entity_id, a.project_id, a.uploaded_by, a.status, a.created_at, a.deleted_at
  INTO v_intent
  FROM public.attachments AS a
  WHERE a.storage_path = p_storage_path
  LIMIT 1;

  IF NOT FOUND
     OR v_intent.status <> 'pending'
     OR v_intent.deleted_at IS NOT NULL
     OR v_intent.uploaded_by IS DISTINCT FROM auth.uid()
     OR v_intent.created_at < now() - interval '24 hours' THEN
    RETURN false;
  END IF;

  IF v_intent.entity_type NOT IN ('guarantee_insurance', 'precon_study') AND v_intent.project_id IS NULL THEN
    RETURN false;
  END IF;

  IF v_intent.project_id IS DISTINCT FROM v_parsed.project_id
     OR v_intent.entity_type IS DISTINCT FROM v_parsed.entity_type
     OR v_intent.entity_id IS DISTINCT FROM v_parsed.entity_id THEN
    RETURN false;
  END IF;

  IF NOT app_private.can_upload_entity_attachment(v_intent.entity_type, v_intent.entity_id) THEN
    RETURN false;
  END IF;

  SELECT * INTO v_meta
  FROM app_private.get_attachment_entity_meta(v_intent.entity_type, v_intent.entity_id);

  IF NOT FOUND OR v_meta.project_id IS DISTINCT FROM v_intent.project_id THEN
    RETURN false;
  END IF;

  RETURN app_private.get_attachment_lock_mode(v_intent.entity_type, v_meta.entity_status) IN ('writable', 'add_only');
END;
$$;

-- Update create_attachment_intent & finalize_attachment for precon_study (25 MB, path precon/{entity_id}/{uuid}.{ext})
CREATE OR REPLACE FUNCTION public.create_attachment_intent(
  p_entity_type text,
  p_entity_id uuid,
  p_category text,
  p_file_name text,
  p_mime_type text,
  p_expected_size_bytes bigint,
  p_supersedes_id uuid DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_sha256 text DEFAULT NULL,
  p_contains_pricing boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_meta record;
  v_lock_mode text;
  v_ext text;
  v_clean_name text;
  v_clean_mime text;
  v_clean_notes text;
  v_clean_sha text;
  v_max_bytes bigint;
  v_version integer := 1;
  v_prev public.attachments%ROWTYPE;
  v_storage_path text;
  v_prefix text;
  v_new_row public.attachments%ROWTYPE;
BEGIN
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(
    ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement', 'site_engineer']
  );

  IF p_entity_type IS NULL
     OR p_entity_type NOT IN (
       'site_daily_log', 'actual_cost', 'change_order', 'ipc',
       'inspection_request', 'project_delay',
       'purchase_order', 'grn', 'supplier_invoice',
       'subcontractor_ipc', 'subcontract_variation',
       'guarantee_insurance', 'submittal_revision', 'precon_study'
     ) THEN
    RAISE EXCEPTION 'INVALID_ENTITY_TYPE: نوع الكيان غير صالح' USING ERRCODE = '22023';
  END IF;

  IF p_entity_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_ENTITY_ID: معرف الكيان مطلوب' USING ERRCODE = '22023';
  END IF;

  IF p_category IS NULL
     OR p_category NOT IN (
       'before_photo', 'after_photo', 'invoice', 'approval', 'general',
       'delivery_note', 'measurement_sheet', 'site_photo_before',
       'site_photo_after', 'drawing', 'signed_consultant_form',
       'financial_claim_doc', 'other'
     ) THEN
    RAISE EXCEPTION 'INVALID_CATEGORY: تصنيف المرفق غير صالح' USING ERRCODE = '22023';
  END IF;

  IF p_category IN ('before_photo', 'after_photo', 'site_photo_before', 'site_photo_after')
     AND p_entity_type NOT IN ('site_daily_log', 'inspection_request', 'project_delay', 'grn') THEN
    RAISE EXCEPTION 'INVALID_CATEGORY_FOR_ENTITY: تصنيفات صور الموقع غير متاحة لهذا الكيان' USING ERRCODE = '23514';
  END IF;

  IF p_entity_type = 'grn' AND p_category = 'invoice' THEN
    RAISE EXCEPTION 'INVALID_CATEGORY_FOR_ENTITY: لا يُسمح برفع الفواتير على محاضر استلام المواد (GRN)' USING ERRCODE = '23514';
  END IF;

  IF p_category = 'signed_consultant_form' AND p_entity_type NOT IN ('inspection_request', 'submittal_revision') THEN
    RAISE EXCEPTION 'INVALID_CATEGORY_FOR_ENTITY: النموذج الموقع من الاستشاري متاح لطلبات الفحص والاعتمادات فقط' USING ERRCODE = '23514';
  END IF;

  IF p_category = 'financial_claim_doc' THEN
    IF p_entity_type NOT IN ('project_delay', 'change_order') THEN
      RAISE EXCEPTION 'INVALID_CATEGORY_FOR_ENTITY: مستندات المطالبات المالية متاحة للتأخيرات وأوامر التغيير فقط' USING ERRCODE = '23514';
    END IF;
    IF v_actor.actor_role IN ('site_engineer', 'procurement') THEN
      RAISE EXCEPTION 'FORBIDDEN: غير مصرح لك برفع مستندات مطالبات مالية' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF p_category = 'signed_consultant_form' AND v_actor.actor_role = 'site_engineer' THEN
    RAISE EXCEPTION 'FORBIDDEN: رفع النموذج الموقع من الاستشاري غير متاح لمهندس الموقع' USING ERRCODE = '42501';
  END IF;

  v_clean_mime := lower(NULLIF(btrim(COALESCE(p_mime_type, '')), ''));
  CASE v_clean_mime
    WHEN 'application/pdf' THEN v_ext := 'pdf';
    WHEN 'image/jpeg' THEN v_ext := 'jpg';
    WHEN 'image/png' THEN v_ext := 'png';
    WHEN 'image/webp' THEN v_ext := 'webp';
    WHEN 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' THEN v_ext := 'xlsx';
    ELSE
      RAISE EXCEPTION 'INVALID_MIME_TYPE: نوع الملف غير مسموح به (PDF, JPEG, PNG, WEBP, XLSX فقط)' USING ERRCODE = '23514';
  END CASE;

  v_max_bytes := CASE WHEN p_entity_type IN ('submittal_revision', 'precon_study') THEN 26214400 ELSE 4194304 END;
  IF p_expected_size_bytes IS NULL OR p_expected_size_bytes <= 0 OR p_expected_size_bytes > v_max_bytes THEN
    RAISE EXCEPTION 'INVALID_FILE_SIZE: حجم الملف يتجاوز الحد الأقصى المسموح به (% بايت)', v_max_bytes USING ERRCODE = '23514';
  END IF;

  v_clean_name := NULLIF(btrim(COALESCE(p_file_name, '')), '');
  IF v_clean_name IS NULL OR char_length(v_clean_name) > 255 THEN
    RAISE EXCEPTION 'INVALID_FILE_NAME: اسم الملف مطلوب ويجب ألا يتجاوز 255 حرفاً' USING ERRCODE = '22023';
  END IF;

  v_clean_sha := NULLIF(lower(btrim(COALESCE(p_sha256, ''))), '');
  IF v_clean_sha IS NOT NULL AND v_clean_sha !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'INVALID_SHA256: قيمة البصمة الرقمية (SHA-256) غير صالحة' USING ERRCODE = '22023';
  END IF;

  v_clean_notes := NULLIF(btrim(COALESCE(p_notes, '')), '');
  IF v_clean_notes IS NOT NULL AND char_length(v_clean_notes) > 1000 THEN
    RAISE EXCEPTION 'INVALID_NOTES: الملاحظات يجب ألا تتجاوز 1000 حرف' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_meta
  FROM app_private.lock_attachment_parent_share(p_entity_type, p_entity_id);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ENTITY_NOT_FOUND: السجل المرتبط غير موجود' USING ERRCODE = 'P0002';
  END IF;

  IF p_entity_type NOT IN ('guarantee_insurance', 'precon_study') AND v_meta.project_id IS NULL THEN
    RAISE EXCEPTION 'ENTITY_MISSING_PROJECT: لا يمكن إرفاق ملفات بسجل غير مرتبط بمشروع' USING ERRCODE = '23514';
  END IF;

  IF NOT app_private.can_upload_entity_attachment(p_entity_type, p_entity_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: غير مصرح لك برفع مرفقات لهذا السجل' USING ERRCODE = '42501';
  END IF;

  v_lock_mode := app_private.get_attachment_lock_mode(p_entity_type, v_meta.entity_status);
  IF v_lock_mode = 'locked' THEN
    RAISE EXCEPTION 'ENTITY_LOCKED: السجل مقفل ولا يمكن إضافة مرفقات إليه' USING ERRCODE = '42501';
  END IF;

  IF p_supersedes_id IS NOT NULL THEN
    IF v_lock_mode <> 'writable' THEN
      RAISE EXCEPTION 'REPLACE_FORBIDDEN: لا يمكن استبدال مرفق في هذه الحالة' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_prev
    FROM public.attachments
    WHERE id = p_supersedes_id
      AND entity_type = p_entity_type
      AND entity_id = p_entity_id
      AND status = 'ready'
      AND deleted_at IS NULL
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'SUPERSEDES_NOT_FOUND: المرفق السابق غير موجود' USING ERRCODE = 'P0002';
    END IF;
    v_version := v_prev.version + 1;
  END IF;

  IF p_entity_type = 'precon_study' THEN
    v_storage_path := 'precon/' || p_entity_id::text || '/' || gen_random_uuid()::text || '.' || v_ext;
  ELSE
    v_prefix := CASE WHEN v_meta.project_id IS NULL THEN 'company' ELSE v_meta.project_id::text END;
    v_storage_path := v_prefix || '/' || p_entity_type || '/' || p_entity_id::text || '/' || gen_random_uuid()::text || '.' || v_ext;
  END IF;

  INSERT INTO public.attachments (
    project_id, entity_type, entity_id, category, storage_path, file_name,
    mime_type, file_size_bytes, sha256, notes, uploaded_by, status, version,
    supersedes_id, contains_pricing
  ) VALUES (
    v_meta.project_id, p_entity_type, p_entity_id, p_category, v_storage_path, v_clean_name,
    v_clean_mime, p_expected_size_bytes, v_clean_sha, v_clean_notes, v_actor.actor_id,
    'pending', v_version, p_supersedes_id, COALESCE(p_contains_pricing, false)
  )
  RETURNING * INTO v_new_row;

  PERFORM app_private.write_audit_log(
    'attachments', v_new_row.id, 'attachment_intent_created',
    v_actor.actor_id, v_actor.actor_role, NULL, to_jsonb(v_new_row), NULL
  );

  RETURN to_jsonb(v_new_row);
END;
$$;

CREATE OR REPLACE FUNCTION public.finalize_attachment(
  p_attachment_id uuid,
  p_sha256 text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_row public.attachments%ROWTYPE;
  v_new_row public.attachments%ROWTYPE;
  v_meta record;
  v_lock_mode text;
  v_obj record;
  v_size_text text;
  v_file_size bigint;
  v_max_bytes bigint;
  v_mime_type text;
  v_clean_sha text;
BEGIN
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(
    ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement', 'site_engineer']
  );

  IF p_attachment_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_ATTACHMENT_ID: معرف المرفق مطلوب' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_row FROM public.attachments WHERE id = p_attachment_id FOR UPDATE;
  IF NOT FOUND OR v_row.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: المرفق غير موجود' USING ERRCODE = 'P0002';
  END IF;
  IF v_row.status <> 'pending' THEN
    RAISE EXCEPTION 'INVALID_STATUS: تم اعتماد هذا المرفق مسبقاً' USING ERRCODE = '23514';
  END IF;
  IF v_row.uploaded_by IS DISTINCT FROM v_actor.actor_id THEN
    RAISE EXCEPTION 'FORBIDDEN: لا يمكنك اعتماد مرفق أنشأه مستخدم آخر' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_meta FROM app_private.lock_attachment_parent_share(v_row.entity_type, v_row.entity_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ENTITY_NOT_FOUND: السجل المرتبط غير موجود' USING ERRCODE = 'P0002';
  END IF;

  v_lock_mode := app_private.get_attachment_lock_mode(v_row.entity_type, v_meta.entity_status);
  IF v_lock_mode = 'locked' THEN
    RAISE EXCEPTION 'ENTITY_LOCKED: تم قفل السجل أثناء رفع الملف' USING ERRCODE = '42501';
  END IF;

  SELECT o.id, o.owner, o.metadata INTO v_obj
  FROM storage.objects AS o
  WHERE o.bucket_id = 'coc-attachments' AND o.name = v_row.storage_path
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'STORAGE_OBJECT_NOT_FOUND: الملف غير موجود في مساحة التخزين' USING ERRCODE = 'P0002';
  END IF;
  IF v_obj.owner IS DISTINCT FROM v_actor.actor_id THEN
    RAISE EXCEPTION 'FORBIDDEN_OBJECT_OWNER: مالك الملف في التخزين لا يطابق المستخدم' USING ERRCODE = '42501';
  END IF;

  v_size_text := NULLIF(btrim(COALESCE(v_obj.metadata->>'size', '')), '');
  IF v_size_text IS NULL OR v_size_text !~ '^[0-9]+$' THEN
    RAISE EXCEPTION 'INVALID_STORAGE_METADATA: حجم الملف غير متاح في التخزين' USING ERRCODE = '23514';
  END IF;
  v_file_size := v_size_text::bigint;

  v_max_bytes := CASE WHEN v_row.entity_type IN ('submittal_revision', 'precon_study') THEN 26214400 ELSE 4194304 END;
  IF v_file_size <= 0 OR v_file_size > v_max_bytes THEN
    RAISE EXCEPTION 'INVALID_FILE_SIZE: حجم الملف يتجاوز الحد الأقصى المسموح به (% بايت)', v_max_bytes USING ERRCODE = '23514';
  END IF;

  v_mime_type := lower(NULLIF(btrim(COALESCE(v_obj.metadata->>'mimetype', '')), ''));
  IF v_mime_type IS NULL OR v_mime_type NOT IN (
    'image/png', 'image/jpeg', 'image/webp', 'application/pdf',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) THEN
    RAISE EXCEPTION 'INVALID_MIME_TYPE: نوع الملف في التخزين غير مسموح به' USING ERRCODE = '23514';
  END IF;

  v_clean_sha := COALESCE(NULLIF(lower(btrim(COALESCE(p_sha256, ''))), ''), v_row.sha256);
  IF v_clean_sha IS NOT NULL AND v_clean_sha !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'INVALID_SHA256: قيمة البصمة الرقمية غير صالحة' USING ERRCODE = '22023';
  END IF;

  UPDATE public.attachments
  SET status = 'ready', file_size_bytes = v_file_size, mime_type = v_mime_type, sha256 = v_clean_sha
  WHERE id = p_attachment_id
  RETURNING * INTO v_new_row;

  PERFORM app_private.write_audit_log(
    'attachments', v_new_row.id, 'attachment_finalized',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_row), to_jsonb(v_new_row), NULL
  );

  RETURN to_jsonb(v_new_row);
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. Pre-Construction Studio RPCs (admin, pm, tech_office)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_precon_study(
  p_project_name text,
  p_client_id uuid DEFAULT NULL,
  p_client_name text DEFAULT NULL,
  p_location text DEFAULT NULL,
  p_floors integer DEFAULT NULL,
  p_approx_area_sqm numeric DEFAULT NULL,
  p_approx_height_m numeric DEFAULT NULL,
  p_scope_checklist jsonb DEFAULT '[]'::jsonb,
  p_finish_tier text DEFAULT 'standard',
  p_output_language text DEFAULT 'bilingual',
  p_valid_until date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_name text := NULLIF(btrim(COALESCE(p_project_name, '')), '');
  v_code text;
  v_row public.precon_studies%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  IF v_name IS NULL THEN
    RAISE EXCEPTION 'INVALID_PROJECT_NAME: اسم المشروع مطلوب' USING ERRCODE = '22023';
  END IF;

  v_code := 'PCS-' || lpad(nextval('app_private.precon_study_code_seq')::text, 4, '0');

  INSERT INTO public.precon_studies (
    study_code, project_name, client_id, client_name, location, floors,
    approx_area_sqm, approx_height_m, scope_checklist, finish_tier,
    output_language, valid_until, status, created_by
  ) VALUES (
    v_code, v_name, p_client_id, NULLIF(btrim(COALESCE(p_client_name, '')), ''),
    NULLIF(btrim(COALESCE(p_location, '')), ''), p_floors,
    p_approx_area_sqm, p_approx_height_m, COALESCE(p_scope_checklist, '[]'::jsonb),
    COALESCE(NULLIF(btrim(p_finish_tier), ''), 'standard'),
    COALESCE(NULLIF(btrim(p_output_language), ''), 'bilingual'),
    p_valid_until, 'intake', v_actor.actor_id
  )
  RETURNING * INTO v_row;

  PERFORM app_private.write_audit_log(
    'precon_studies', v_row.id, 'precon_study_created',
    v_actor.actor_id, v_actor.actor_role, NULL, to_jsonb(v_row), NULL
  );

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.create_precon_study(text, uuid, text, text, integer, numeric, numeric, jsonb, text, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_precon_study(text, uuid, text, text, integer, numeric, numeric, jsonb, text, text, date) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_precon_study_details(
  p_study_id uuid,
  p_project_name text DEFAULT NULL,
  p_client_id uuid DEFAULT NULL,
  p_client_name text DEFAULT NULL,
  p_location text DEFAULT NULL,
  p_floors integer DEFAULT NULL,
  p_approx_area_sqm numeric DEFAULT NULL,
  p_approx_height_m numeric DEFAULT NULL,
  p_scope_checklist jsonb DEFAULT NULL,
  p_finish_tier text DEFAULT NULL,
  p_output_language text DEFAULT NULL,
  p_valid_until date DEFAULT NULL,
  p_contingency_pct numeric DEFAULT NULL,
  p_overhead_pct numeric DEFAULT NULL,
  p_profit_pct numeric DEFAULT NULL,
  p_vat_pct numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.precon_studies%ROWTYPE;
  v_new public.precon_studies%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  SELECT * INTO v_old FROM public.precon_studies WHERE id = p_study_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: الدراسة غير موجودة' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.precon_studies
  SET
    project_name = COALESCE(NULLIF(btrim(COALESCE(p_project_name, '')), ''), project_name),
    client_id = COALESCE(p_client_id, client_id),
    client_name = COALESCE(NULLIF(btrim(COALESCE(p_client_name, '')), ''), client_name),
    location = COALESCE(NULLIF(btrim(COALESCE(p_location, '')), ''), location),
    floors = COALESCE(p_floors, floors),
    approx_area_sqm = COALESCE(p_approx_area_sqm, approx_area_sqm),
    approx_height_m = COALESCE(p_approx_height_m, approx_height_m),
    scope_checklist = COALESCE(p_scope_checklist, scope_checklist),
    finish_tier = COALESCE(NULLIF(btrim(COALESCE(p_finish_tier, '')), ''), finish_tier),
    output_language = COALESCE(NULLIF(btrim(COALESCE(p_output_language, '')), ''), output_language),
    valid_until = COALESCE(p_valid_until, valid_until),
    contingency_pct = COALESCE(p_contingency_pct, contingency_pct),
    overhead_pct = COALESCE(p_overhead_pct, overhead_pct),
    profit_pct = COALESCE(p_profit_pct, profit_pct),
    vat_pct = COALESCE(p_vat_pct, vat_pct)
  WHERE id = p_study_id;

  PERFORM app_private.recalculate_precon_study_totals(p_study_id);
  SELECT * INTO v_new FROM public.precon_studies WHERE id = p_study_id;

  PERFORM app_private.write_audit_log(
    'precon_studies', v_new.id, 'precon_study_updated',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), NULL
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.update_precon_study_details(uuid, text, uuid, text, text, integer, numeric, numeric, jsonb, text, text, date, numeric, numeric, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_precon_study_details(uuid, text, uuid, text, text, integer, numeric, numeric, jsonb, text, text, date, numeric, numeric, numeric, numeric) TO authenticated;

-- Clarifications RPC
CREATE OR REPLACE FUNCTION public.upsert_precon_clarification(
  p_study_id uuid,
  p_question text,
  p_is_blocking boolean DEFAULT false,
  p_clarification_id uuid DEFAULT NULL,
  p_answer text DEFAULT NULL,
  p_status text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_q text := NULLIF(btrim(COALESCE(p_question, '')), '');
  v_ans text := NULLIF(btrim(COALESCE(p_answer, '')), '');
  v_row public.precon_clarifications%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  IF p_clarification_id IS NULL THEN
    IF v_q IS NULL THEN
      RAISE EXCEPTION 'INVALID_QUESTION: نص الاستفسار مطلوب' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.precon_clarifications (
      study_id, question, answer, status, is_blocking, created_by,
      answered_by, answered_at
    ) VALUES (
      p_study_id, v_q, v_ans,
      COALESCE(p_status, CASE WHEN v_ans IS NOT NULL THEN 'answered' ELSE 'open' END),
      COALESCE(p_is_blocking, false), v_actor.actor_id,
      CASE WHEN v_ans IS NOT NULL THEN v_actor.actor_id ELSE NULL END,
      CASE WHEN v_ans IS NOT NULL THEN now() ELSE NULL END
    )
    RETURNING * INTO v_row;
  ELSE
    UPDATE public.precon_clarifications
    SET
      question = COALESCE(v_q, question),
      answer = COALESCE(v_ans, answer),
      status = COALESCE(p_status, CASE WHEN v_ans IS NOT NULL THEN 'answered' ELSE status END),
      is_blocking = COALESCE(p_is_blocking, is_blocking),
      answered_by = CASE WHEN v_ans IS NOT NULL THEN v_actor.actor_id ELSE answered_by END,
      answered_at = CASE WHEN v_ans IS NOT NULL THEN now() ELSE answered_at END
    WHERE id = p_clarification_id AND study_id = p_study_id
    RETURNING * INTO v_row;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: الاستفسار غير موجود' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  PERFORM app_private.write_audit_log(
    'precon_clarifications', v_row.id, 'precon_clarification_upserted',
    v_actor.actor_id, v_actor.actor_role, NULL, to_jsonb(v_row), NULL
  );

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_precon_clarification(uuid, text, boolean, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_precon_clarification(uuid, text, boolean, uuid, text, text) TO authenticated;

-- Assumptions Log RPC
CREATE OR REPLACE FUNCTION public.add_precon_assumption(
  p_study_id uuid,
  p_entry_type text,
  p_description text,
  p_impact_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_row public.precon_assumptions_log%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  INSERT INTO public.precon_assumptions_log (
    study_id, entry_type, description, impact_notes, created_by
  ) VALUES (
    p_study_id, lower(btrim(p_entry_type)), btrim(p_description),
    NULLIF(btrim(COALESCE(p_impact_notes, '')), ''), v_actor.actor_id
  )
  RETURNING * INTO v_row;

  PERFORM app_private.write_audit_log(
    'precon_assumptions_log', v_row.id, 'precon_assumption_added',
    v_actor.actor_id, v_actor.actor_role, NULL, to_jsonb(v_row), NULL
  );

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.add_precon_assumption(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_precon_assumption(uuid, text, text, text) TO authenticated;

-- Cost Items RPC (snapshots material_price_catalog; audited override requires reason)
CREATE OR REPLACE FUNCTION public.upsert_precon_cost_item(
  p_study_id uuid,
  p_cost_type text,
  p_description text,
  p_unit text,
  p_qty numeric,
  p_unit_cost_sar numeric DEFAULT NULL,
  p_material_price_id uuid DEFAULT NULL,
  p_override_reason text DEFAULT NULL,
  p_item_id uuid DEFAULT NULL,
  p_sort_order integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_source_price numeric(14,4) := NULL;
  v_final_cost numeric(14,4);
  v_is_override boolean := false;
  v_reason text := NULLIF(btrim(COALESCE(p_override_reason, '')), '');
  v_row public.precon_cost_items%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  IF p_material_price_id IS NOT NULL THEN
    SELECT mpc.unit_price INTO v_source_price
    FROM public.material_price_catalog AS mpc
    WHERE mpc.id = p_material_price_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'MATERIAL_PRICE_NOT_FOUND: سعر المادة غير موجود في الكتالوج' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  IF v_source_price IS NOT NULL THEN
    IF p_unit_cost_sar IS NULL OR p_unit_cost_sar = v_source_price THEN
      v_final_cost := v_source_price;
      v_is_override := false;
    ELSE
      IF v_reason IS NULL THEN
        RAISE EXCEPTION 'OVERRIDE_REASON_REQUIRED: يجب ذكر سبب تعديل السعر عن الكتالوج' USING ERRCODE = '22023';
      END IF;
      v_final_cost := p_unit_cost_sar;
      v_is_override := true;
    END IF;
  ELSE
    IF p_unit_cost_sar IS NULL OR p_unit_cost_sar < 0 THEN
      RAISE EXCEPTION 'INVALID_UNIT_COST: تكلفة الوحدة مطلوبة ويجب أن تكون >= 0' USING ERRCODE = '22023';
    END IF;
    v_final_cost := p_unit_cost_sar;
    v_is_override := (v_reason IS NOT NULL);
  END IF;

  IF p_item_id IS NULL THEN
    INSERT INTO public.precon_cost_items (
      study_id, cost_type, description, unit, qty, unit_cost_sar,
      material_price_id, source_unit_cost_sar, is_overridden,
      override_reason, overridden_by, overridden_at, sort_order, created_by
    ) VALUES (
      p_study_id, lower(btrim(p_cost_type)), btrim(p_description), btrim(p_unit),
      p_qty, v_final_cost, p_material_price_id, v_source_price, v_is_override,
      CASE WHEN v_is_override THEN v_reason ELSE NULL END,
      CASE WHEN v_is_override THEN v_actor.actor_id ELSE NULL END,
      CASE WHEN v_is_override THEN now() ELSE NULL END,
      COALESCE(p_sort_order, 0), v_actor.actor_id
    )
    RETURNING * INTO v_row;
  ELSE
    UPDATE public.precon_cost_items
    SET
      cost_type = lower(btrim(p_cost_type)),
      description = btrim(p_description),
      unit = btrim(p_unit),
      qty = p_qty,
      unit_cost_sar = v_final_cost,
      material_price_id = p_material_price_id,
      source_unit_cost_sar = v_source_price,
      is_overridden = v_is_override,
      override_reason = CASE WHEN v_is_override THEN v_reason ELSE NULL END,
      overridden_by = CASE WHEN v_is_override THEN v_actor.actor_id ELSE NULL END,
      overridden_at = CASE WHEN v_is_override THEN now() ELSE NULL END,
      sort_order = COALESCE(p_sort_order, sort_order)
    WHERE id = p_item_id AND study_id = p_study_id
    RETURNING * INTO v_row;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: بند التكلفة غير موجود' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  PERFORM app_private.recalculate_precon_study_totals(p_study_id);

  PERFORM app_private.write_audit_log(
    'precon_cost_items', v_row.id,
    CASE WHEN v_is_override THEN 'precon_cost_item_overridden' ELSE 'precon_cost_item_upserted' END,
    v_actor.actor_id, v_actor.actor_role, NULL, to_jsonb(v_row), v_reason
  );

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_precon_cost_item(uuid, text, text, text, numeric, numeric, uuid, text, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_precon_cost_item(uuid, text, text, text, numeric, numeric, uuid, text, uuid, integer) TO authenticated;

-- Method Statements RPCs (AI output always draft; editing approved returns to draft; explicit human approval RPC)
CREATE OR REPLACE FUNCTION public.upsert_precon_method_statement(
  p_study_id uuid,
  p_trade text,
  p_title_ar text,
  p_content_ar text,
  p_title_en text DEFAULT NULL,
  p_content_en text DEFAULT NULL,
  p_template_id uuid DEFAULT NULL,
  p_is_ai_draft boolean DEFAULT false,
  p_statement_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.precon_method_statements%ROWTYPE;
  v_new public.precon_method_statements%ROWTYPE;
  v_returned_to_draft boolean := false;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  IF p_statement_id IS NULL THEN
    INSERT INTO public.precon_method_statements (
      study_id, template_id, trade, title_ar, title_en, content_ar, content_en,
      is_ai_draft, status, created_by, updated_by
    ) VALUES (
      p_study_id, p_template_id, btrim(p_trade), btrim(p_title_ar),
      NULLIF(btrim(COALESCE(p_title_en, '')), ''), btrim(p_content_ar),
      NULLIF(btrim(COALESCE(p_content_en, '')), ''),
      COALESCE(p_is_ai_draft, false), 'draft', v_actor.actor_id, v_actor.actor_id
    )
    RETURNING * INTO v_new;
  ELSE
    SELECT * INTO v_old FROM public.precon_method_statements WHERE id = p_statement_id AND study_id = p_study_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: طريقة التنفيذ غير موجودة' USING ERRCODE = 'P0002';
    END IF;
    v_returned_to_draft := (v_old.status = 'approved');

    UPDATE public.precon_method_statements
    SET
      trade = btrim(p_trade),
      title_ar = btrim(p_title_ar),
      title_en = NULLIF(btrim(COALESCE(p_title_en, '')), ''),
      content_ar = btrim(p_content_ar),
      content_en = NULLIF(btrim(COALESCE(p_content_en, '')), ''),
      is_ai_draft = COALESCE(p_is_ai_draft, is_ai_draft),
      status = 'draft',
      approved_by = NULL,
      approved_at = NULL,
      updated_by = v_actor.actor_id
    WHERE id = p_statement_id
    RETURNING * INTO v_new;
  END IF;

  PERFORM app_private.write_audit_log(
    'precon_method_statements', v_new.id,
    CASE WHEN v_returned_to_draft THEN 'method_statement_returned_to_draft' ELSE 'method_statement_saved' END,
    v_actor.actor_id, v_actor.actor_role,
    CASE WHEN p_statement_id IS NOT NULL THEN to_jsonb(v_old) ELSE NULL END,
    to_jsonb(v_new), NULL
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_precon_method_statement(uuid, text, text, text, text, text, uuid, boolean, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_precon_method_statement(uuid, text, text, text, text, text, uuid, boolean, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.approve_precon_method_statement(
  p_statement_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.precon_method_statements%ROWTYPE;
  v_new public.precon_method_statements%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  SELECT * INTO v_old FROM public.precon_method_statements WHERE id = p_statement_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: طريقة التنفيذ غير موجودة' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.precon_method_statements
  SET status = 'approved', approved_by = v_actor.actor_id, approved_at = now(), updated_by = v_actor.actor_id
  WHERE id = p_statement_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'precon_method_statements', v_new.id, 'method_statement_approved',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), NULL
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.approve_precon_method_statement(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_precon_method_statement(uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 7. Workflow Transition, Approval, Reopen, Cancel, Validity & Bid Outcome RPCs
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.transition_precon_study(
  p_study_id uuid,
  p_expected_status text,
  p_next_status text,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.precon_studies%ROWTYPE;
  v_new public.precon_studies%ROWTYPE;
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_today date := app_private.riyadh_today();
  v_open_blocking integer;
  v_cost_count integer;
  v_is_self boolean := false;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  SELECT * INTO v_old FROM public.precon_studies WHERE id = p_study_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: الدراسة غير موجودة' USING ERRCODE = 'P0002';
  END IF;

  IF v_old.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة الدراسة؛ يرجى التحديث' USING ERRCODE = '40001';
  END IF;

  IF p_next_status = 'converted' THEN
    RAISE EXCEPTION 'CONVERT_RPC_ONLY: استخدم إجراء التحويل convert_precon_study_to_project' USING ERRCODE = '42501';
  END IF;

  -- Cancel from any non-converted state (reason required; clears won outcome if set)
  IF p_next_status = 'cancelled' THEN
    IF v_old.status IN ('converted', 'cancelled') THEN
      RAISE EXCEPTION 'INVALID_TRANSITION: لا يمكن إلغاء دراسة محوّلة أو ملغاة' USING ERRCODE = '23514';
    END IF;
    IF v_reason IS NULL THEN
      RAISE EXCEPTION 'REASON_REQUIRED: سبب الإلغاء مطلوب' USING ERRCODE = '22023';
    END IF;

    PERFORM set_config('app.precon_rpc_op', 'cancel', true);
    UPDATE public.precon_studies
    SET
      status = 'cancelled',
      cancelled_by = v_actor.actor_id,
      cancelled_at = now(),
      cancel_reason = v_reason,
      bid_outcome = CASE WHEN bid_outcome = 'won' THEN NULL ELSE bid_outcome END,
      bid_outcome_reason = CASE WHEN bid_outcome = 'won' THEN NULL ELSE bid_outcome_reason END
    WHERE id = p_study_id
    RETURNING * INTO v_new;

    PERFORM app_private.write_audit_log(
      'precon_studies', v_new.id, 'precon_study_cancelled',
      v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), v_reason
    );
    RETURN to_jsonb(v_new);
  END IF;

  -- Forward stages: intake -> clarification -> estimation
  IF (v_old.status = 'intake' AND p_next_status = 'clarification')
     OR (v_old.status = 'clarification' AND p_next_status = 'estimation') THEN
    PERFORM set_config('app.precon_rpc_op', 'transition', true);
    UPDATE public.precon_studies SET status = p_next_status WHERE id = p_study_id RETURNING * INTO v_new;
    PERFORM app_private.write_audit_log(
      'precon_studies', v_new.id, 'precon_study_stage_advanced',
      v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), v_reason
    );
    RETURN to_jsonb(v_new);
  END IF;

  -- Submit to review: estimation -> review
  IF v_old.status = 'estimation' AND p_next_status = 'review' THEN
    SELECT COUNT(*) INTO v_open_blocking
    FROM public.precon_clarifications
    WHERE study_id = p_study_id AND is_blocking = true AND status = 'open';
    IF v_open_blocking > 0 THEN
      RAISE EXCEPTION 'BLOCKING_CLARIFICATIONS_OPEN: لا يمكن الإرسال للمراجعة مع وجود % استفسار حاجب مفتوح', v_open_blocking
        USING ERRCODE = '23514';
    END IF;

    SELECT COUNT(*) INTO v_cost_count FROM public.precon_cost_items WHERE study_id = p_study_id;
    IF v_cost_count = 0 OR v_old.direct_cost_sar <= 0 THEN
      RAISE EXCEPTION 'COST_ITEMS_REQUIRED: يجب إضافة بند تكلفة واحد على الأقل وأن تكون التكلفة المباشرة > 0'
        USING ERRCODE = '23514';
    END IF;

    IF v_old.valid_until IS NULL OR v_old.valid_until < v_today THEN
      RAISE EXCEPTION 'VALID_UNTIL_REQUIRED: تاريخ صلاحية العرض مطلوب ويجب أن يكون >= تاريخ اليوم'
        USING ERRCODE = '23514';
    END IF;

    PERFORM set_config('app.precon_rpc_op', 'transition', true);
    UPDATE public.precon_studies
    SET status = 'review', submitted_by = v_actor.actor_id, submitted_at = now()
    WHERE id = p_study_id
    RETURNING * INTO v_new;

    PERFORM app_private.write_audit_log(
      'precon_studies', v_new.id, 'precon_study_submitted_for_review',
      v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), v_reason
    );
    RETURN to_jsonb(v_new);
  END IF;

  -- Return from review -> estimation (reason required)
  IF v_old.status = 'review' AND p_next_status = 'estimation' THEN
    IF v_reason IS NULL THEN
      RAISE EXCEPTION 'REASON_REQUIRED: سبب الإرجاع للتسعير مطلوب' USING ERRCODE = '22023';
    END IF;
    PERFORM set_config('app.precon_rpc_op', 'transition', true);
    UPDATE public.precon_studies SET status = 'estimation' WHERE id = p_study_id RETURNING * INTO v_new;
    PERFORM app_private.write_audit_log(
      'precon_studies', v_new.id, 'precon_study_returned_to_estimation',
      v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), v_reason
    );
    RETURN to_jsonb(v_new);
  END IF;

  -- Approve: review -> approved (admin or pm ONLY; creator/submitter blocked except audited admin override)
  IF v_old.status = 'review' AND p_next_status = 'approved' THEN
    IF v_actor.actor_role NOT IN ('admin', 'pm') THEN
      RAISE EXCEPTION 'FORBIDDEN: اعتماد الدراسة متاح لمدير المشروع أو مدير النظام فقط' USING ERRCODE = '42501';
    END IF;

    v_is_self := (v_old.created_by = v_actor.actor_id OR v_old.submitted_by = v_actor.actor_id);
    IF v_is_self AND v_actor.actor_role <> 'admin' THEN
      RAISE EXCEPTION 'SELF_APPROVAL_FORBIDDEN: لا يمكن لمنشئ أو مقدم الدراسة اعتمادها بنفسه' USING ERRCODE = '42501';
    END IF;

    SELECT COUNT(*) INTO v_open_blocking
    FROM public.precon_clarifications
    WHERE study_id = p_study_id AND is_blocking = true AND status = 'open';
    IF v_open_blocking > 0 THEN
      RAISE EXCEPTION 'BLOCKING_CLARIFICATIONS_OPEN: لا يمكن الاعتماد مع وجود استفسار حاجب مفتوح'
        USING ERRCODE = '23514';
    END IF;

    IF v_old.valid_until IS NULL OR v_old.valid_until < v_today THEN
      RAISE EXCEPTION 'VALID_UNTIL_EXPIRED: تاريخ صلاحية العرض منتهٍ أو غير محدد' USING ERRCODE = '23514';
    END IF;

    PERFORM set_config('app.precon_rpc_op', 'approve', true);
    UPDATE public.precon_studies
    SET status = 'approved', approved_by = v_actor.actor_id, approved_at = now()
    WHERE id = p_study_id
    RETURNING * INTO v_new;

    PERFORM app_private.write_audit_log(
      'precon_studies', v_new.id, 'precon_study_approved',
      v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old),
      to_jsonb(v_new) || jsonb_build_object('self_approved_override', v_is_self), v_reason
    );
    RETURN to_jsonb(v_new);
  END IF;

  -- Reopen: approved -> estimation (reason required, revision_no + 1, clears approval & bid_outcome)
  IF v_old.status = 'approved' AND p_next_status = 'estimation' THEN
    IF v_reason IS NULL THEN
      RAISE EXCEPTION 'REASON_REQUIRED: سبب إعادة فتح الدراسة المعتمدة مطلوب' USING ERRCODE = '22023';
    END IF;
    PERFORM set_config('app.precon_rpc_op', 'reopen', true);
    UPDATE public.precon_studies
    SET
      status = 'estimation',
      revision_no = revision_no + 1,
      approved_by = NULL,
      approved_at = NULL,
      bid_outcome = NULL,
      bid_outcome_reason = NULL,
      competitor_price_sar = NULL,
      bid_outcome_recorded_by = NULL,
      bid_outcome_recorded_at = NULL
    WHERE id = p_study_id
    RETURNING * INTO v_new;

    PERFORM app_private.write_audit_log(
      'precon_studies', v_new.id, 'precon_study_reopened',
      v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), v_reason
    );
    RETURN to_jsonb(v_new);
  END IF;

  RAISE EXCEPTION 'INVALID_TRANSITION: الانتقال من (%) إلى (%) غير مسموح', v_old.status, p_next_status
    USING ERRCODE = '23514';
END;
$$;

REVOKE ALL ON FUNCTION public.transition_precon_study(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transition_precon_study(uuid, text, text, text) TO authenticated;

-- Validity Extension RPC (admin, pm, tech_office)
CREATE OR REPLACE FUNCTION public.extend_precon_validity(
  p_study_id uuid,
  p_new_valid_until date,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.precon_studies%ROWTYPE;
  v_new public.precon_studies%ROWTYPE;
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_today date := app_private.riyadh_today();
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED: سبب تمديد الصلاحية مطلوب' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old FROM public.precon_studies WHERE id = p_study_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: الدراسة غير موجودة' USING ERRCODE = 'P0002';
  END IF;

  IF v_old.status <> 'approved' OR v_old.bid_outcome IS NOT NULL THEN
    RAISE EXCEPTION 'INVALID_STATE_FOR_EXTEND: تمديد الصلاحية متاح فقط للدراسات المعتمدة التي لم تُحسم نتيجتها بعد'
      USING ERRCODE = '23514';
  END IF;

  IF p_new_valid_until IS NULL
     OR p_new_valid_until < v_today
     OR (v_old.valid_until IS NOT NULL AND p_new_valid_until <= v_old.valid_until) THEN
    RAISE EXCEPTION 'INVALID_VALID_UNTIL: التاريخ الجديد يجب أن يكون أكبر من التاريخ الحالي و >= تاريخ اليوم'
      USING ERRCODE = '23514';
  END IF;

  PERFORM set_config('app.precon_rpc_op', 'extend_validity', true);
  UPDATE public.precon_studies
  SET valid_until = p_new_valid_until
  WHERE id = p_study_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'precon_studies', v_new.id, 'precon_validity_extended',
    v_actor.actor_id, v_actor.actor_role,
    jsonb_build_object('valid_until', v_old.valid_until),
    jsonb_build_object('valid_until', v_new.valid_until),
    v_reason
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.extend_precon_validity(uuid, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.extend_precon_validity(uuid, date, text) TO authenticated;

-- Bid Outcome RPC (admin, pm, tech_office)
CREATE OR REPLACE FUNCTION public.record_precon_bid_outcome(
  p_study_id uuid,
  p_bid_outcome text,
  p_reason text DEFAULT NULL,
  p_competitor_price_sar numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.precon_studies%ROWTYPE;
  v_new public.precon_studies%ROWTYPE;
  v_outcome text := lower(btrim(COALESCE(p_bid_outcome, '')));
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  IF v_outcome NOT IN ('won', 'lost', 'withdrawn') THEN
    RAISE EXCEPTION 'INVALID_BID_OUTCOME: نتيجة المنافسة يجب أن تكون won أو lost أو withdrawn' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old FROM public.precon_studies WHERE id = p_study_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: الدراسة غير موجودة' USING ERRCODE = 'P0002';
  END IF;

  IF v_old.status = 'converted' THEN
    RAISE EXCEPTION 'OUTCOME_LOCKED_CONVERTED: نتيجة الدراسة المحوّلة لمشروع مقفلة كـ won' USING ERRCODE = '42501';
  ELSIF v_old.status = 'cancelled' THEN
    IF v_outcome NOT IN ('lost', 'withdrawn') THEN
      RAISE EXCEPTION 'INVALID_OUTCOME_FOR_CANCELLED: الدراسة الملغاة تقبل lost أو withdrawn فقط' USING ERRCODE = '23514';
    END IF;
  ELSIF v_old.status <> 'approved' THEN
    RAISE EXCEPTION 'INVALID_STATE_FOR_OUTCOME: تسجيل نتيجة المنافسة متاح للدراسات المعتمدة أو الملغاة فقط' USING ERRCODE = '23514';
  END IF;

  IF (v_outcome IN ('lost', 'withdrawn') OR v_old.bid_outcome IS NOT NULL) AND v_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED: السبب مطلوب عند تسجيل lost/withdrawn أو تعديل نتيجة مسجلة' USING ERRCODE = '22023';
  END IF;

  IF p_competitor_price_sar IS NOT NULL AND p_competitor_price_sar <= 0 THEN
    RAISE EXCEPTION 'INVALID_COMPETITOR_PRICE: سعر المنافس يجب أن يكون أكبر من صفر' USING ERRCODE = '23514';
  END IF;

  PERFORM set_config('app.precon_rpc_op', 'record_bid_outcome', true);
  UPDATE public.precon_studies
  SET
    bid_outcome = v_outcome,
    bid_outcome_reason = v_reason,
    competitor_price_sar = p_competitor_price_sar,
    bid_outcome_recorded_by = v_actor.actor_id,
    bid_outcome_recorded_at = now()
  WHERE id = p_study_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'precon_studies', v_new.id, 'precon_bid_outcome_recorded',
    v_actor.actor_id, v_actor.actor_role,
    jsonb_build_object('bid_outcome', v_old.bid_outcome, 'bid_outcome_reason', v_old.bid_outcome_reason, 'competitor_price_sar', v_old.competitor_price_sar),
    jsonb_build_object('bid_outcome', v_new.bid_outcome, 'bid_outcome_reason', v_new.bid_outcome_reason, 'competitor_price_sar', v_new.competitor_price_sar),
    v_reason
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.record_precon_bid_outcome(uuid, text, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_precon_bid_outcome(uuid, text, text, numeric) TO authenticated;

-- ----------------------------------------------------------------------------
-- 8. Atomic Idempotent Conversion RPC: convert_precon_study_to_project
--    - admin, pm, tech_office
--    - Only from approved (or returns existing converted_project_id idempotently)
--    - Rejects lost / withdrawn; auto-sets NULL bid_outcome to won (logged)
--    - Expired valid_until does NOT block conversion
--    - Creates project with empty BOQ & contract_value_sar = Subtotal (ex-VAT)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.convert_precon_study_to_project(
  p_study_id uuid,
  p_project_code text DEFAULT NULL,
  p_client_id uuid DEFAULT NULL,
  p_client_name text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_study public.precon_studies%ROWTYPE;
  v_resolved_client_id uuid;
  v_client_name text;
  v_proj_code text;
  v_project_id uuid;
  v_auto_won boolean := false;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  SELECT * INTO v_study
  FROM public.precon_studies
  WHERE id = p_study_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: الدراسة غير موجودة' USING ERRCODE = 'P0002';
  END IF;

  -- Idempotent repeat call
  IF v_study.status = 'converted' AND v_study.converted_project_id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'project_id', v_study.converted_project_id,
      'study_id', v_study.id,
      'already_converted', true
    );
  END IF;

  IF v_study.status <> 'approved' THEN
    RAISE EXCEPTION 'INVALID_STATUS: يمكن تحويل الدراسة المعتمدة فقط إلى مشروع نشط' USING ERRCODE = '23514';
  END IF;

  IF v_study.bid_outcome IN ('lost', 'withdrawn') THEN
    RAISE EXCEPTION 'BID_OUTCOME_BLOCKS_CONVERSION: لا يمكن تحويل دراسة نتيجتها lost أو withdrawn' USING ERRCODE = '23514';
  END IF;

  -- Resolve or create client
  v_resolved_client_id := COALESCE(p_client_id, v_study.client_id);
  IF v_resolved_client_id IS NULL THEN
    v_client_name := COALESCE(
      NULLIF(btrim(COALESCE(p_client_name, '')), ''),
      NULLIF(btrim(COALESCE(v_study.client_name, '')), ''),
      v_study.project_name || ' Client'
    );
    INSERT INTO public.clients (name)
    VALUES (v_client_name)
    RETURNING id INTO v_resolved_client_id;
  ELSE
    PERFORM 1 FROM public.clients WHERE id = v_resolved_client_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'CLIENT_NOT_FOUND: العميل المحدد غير موجود' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  v_proj_code := COALESCE(
    NULLIF(btrim(COALESCE(p_project_code, '')), ''),
    'PRJ-' || v_study.study_code
  );

  INSERT INTO public.projects (
    client_id,
    project_code,
    name,
    location,
    status,
    source_precon_study_id,
    contract_value_sar
  ) VALUES (
    v_resolved_client_id,
    v_proj_code,
    v_study.project_name,
    v_study.location,
    'planning',
    v_study.id,
    v_study.subtotal_sar
  )
  RETURNING id INTO v_project_id;

  INSERT INTO public.project_financials (
    project_id,
    advance_payment_amount,
    updated_by
  ) VALUES (
    v_project_id,
    0,
    v_actor.actor_id
  );

  v_auto_won := (v_study.bid_outcome IS NULL);

  PERFORM set_config('app.precon_rpc_op', 'convert', true);
  UPDATE public.precon_studies
  SET
    status = 'converted',
    converted_project_id = v_project_id,
    converted_by = v_actor.actor_id,
    converted_at = now(),
    bid_outcome = COALESCE(bid_outcome, 'won'),
    bid_outcome_recorded_by = COALESCE(bid_outcome_recorded_by, v_actor.actor_id),
    bid_outcome_recorded_at = COALESCE(bid_outcome_recorded_at, now())
  WHERE id = v_study.id;

  PERFORM app_private.write_audit_log(
    'precon_studies',
    v_study.id,
    'precon_study_converted_to_project',
    v_actor.actor_id,
    v_actor.actor_role,
    jsonb_build_object('status', v_study.status, 'bid_outcome', v_study.bid_outcome),
    jsonb_build_object(
      'status', 'converted',
      'converted_project_id', v_project_id,
      'project_code', v_proj_code,
      'contract_value_sar', v_study.subtotal_sar,
      'auto_marked_won', v_auto_won
    ),
    NULL
  );

  RETURN jsonb_build_object(
    'project_id', v_project_id,
    'study_id', v_study.id,
    'project_code', v_proj_code,
    'contract_value_sar', v_study.subtotal_sar,
    'already_converted', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.convert_precon_study_to_project(uuid, text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.convert_precon_study_to_project(uuid, text, uuid, text) TO authenticated;

COMMIT;
