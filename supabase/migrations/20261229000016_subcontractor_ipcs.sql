-- ============================================================================
-- Migration: 20261229000016_subcontractor_ipcs.sql
-- Project:   Construction Orbits (كونستراكشن أوربتس)
-- Phase:     Phase 9B — Subcontractor Contracts, Variations, Opening Balances & IPCs
--
-- Inspection Notes (Section 0):
--   - No vendor/supplier master table exists in Phase 9A (out of scope in v2).
--     Matches purchase_orders pattern: subcontractor_name + subcontractor_vat_no.
--   - Reuses existing public.actual_costs.reversal_of_id & uq_actual_costs_reversal_of_id.
--   - Reuses app_private.project_doc_counters & next_project_doc_ref (adds SC, SVO).
--   - Extends app_private.tg_boq_items_block_new_version for subcontract lines.
--   - Extends public.attachments & storage helpers (zero site_engineer access).
--
-- Non-destructive & reversible.
-- See supabase/rollbacks/20261229000016_subcontractor_ipcs_rollback.sql
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Extend Server-Generated Reference Counter for SC & SVO
-- ----------------------------------------------------------------------------
ALTER TABLE app_private.project_doc_counters
  DROP CONSTRAINT IF EXISTS project_doc_counters_doc_type_check;

ALTER TABLE app_private.project_doc_counters
  ADD CONSTRAINT project_doc_counters_doc_type_check
  CHECK (doc_type IN ('WIR', 'MIR', 'SI', 'DE', 'PO', 'GRN', 'SC', 'SVO'));

CREATE OR REPLACE FUNCTION app_private.next_project_doc_ref(
  p_project_id uuid,
  p_doc_type text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_next integer;
BEGIN
  IF p_project_id IS NULL
     OR p_doc_type IS NULL
     OR p_doc_type NOT IN ('WIR', 'MIR', 'SI', 'DE', 'PO', 'GRN', 'SC', 'SVO') THEN
    RAISE EXCEPTION 'INVALID_DOC_REF_KEY: نوع المستند أو المشروع غير صالح'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO app_private.project_doc_counters (project_id, doc_type, last_number)
  VALUES (p_project_id, p_doc_type, 1)
  ON CONFLICT (project_id, doc_type)
  DO UPDATE SET last_number = app_private.project_doc_counters.last_number + 1
  RETURNING last_number INTO v_next;

  RETURN p_doc_type || '-' || lpad(v_next::text, 4, '0');
END;
$$;

REVOKE ALL ON FUNCTION app_private.next_project_doc_ref(uuid, text) FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. Tables: Subcontractor Contracts, Lines, Advances, Variations, IPCs, Retention
--    ZERO site_engineer access on all tables.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.subcontractor_contracts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  contract_no text NOT NULL CHECK (char_length(btrim(contract_no)) > 0 AND char_length(contract_no) <= 40),
  subcontractor_name text NOT NULL CHECK (char_length(btrim(subcontractor_name)) > 0 AND char_length(subcontractor_name) <= 200),
  subcontractor_vat_no text NULL CHECK (
    subcontractor_vat_no IS NULL
    OR (char_length(btrim(subcontractor_vat_no)) > 0 AND char_length(subcontractor_vat_no) <= 40)
  ),
  trade_specialty text NULL CHECK (trade_specialty IS NULL OR char_length(btrim(trade_specialty)) <= 120),
  advance_pct numeric(5,2) NOT NULL DEFAULT 0 CHECK (advance_pct >= 0 AND advance_pct <= 50),
  retention_pct numeric(5,2) NOT NULL DEFAULT 0 CHECK (retention_pct >= 0 AND retention_pct <= 20),
  vat_pct numeric(5,2) NOT NULL DEFAULT 0 CHECK (vat_pct IN (0, 15)),
  contract_value_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (contract_value_sar >= 0),
  status text NOT NULL DEFAULT 'draft' CHECK (
    status IN ('draft', 'submitted', 'active', 'completed', 'terminated')
  ),
  cutoff_date date NULL,
  opening_advance_paid_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (opening_advance_paid_sar >= 0),
  opening_advance_recovered_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (opening_advance_recovered_sar >= 0),
  opening_retention_held_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (opening_retention_held_sar >= 0),
  opening_status text NOT NULL DEFAULT 'none' CHECK (opening_status IN ('none', 'draft', 'approved')),
  opening_approved_by uuid NULL,
  opening_approved_at timestamptz NULL,
  notes text NULL CHECK (notes IS NULL OR char_length(notes) <= 2000),
  created_by uuid NOT NULL,
  submitted_by uuid NULL,
  approved_by uuid NULL,
  approved_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT subcontractor_contracts_project_no_key UNIQUE (project_id, contract_no),
  CONSTRAINT subcontractor_contracts_vat_reg_chk CHECK (
    subcontractor_vat_no IS NOT NULL OR vat_pct = 0
  ),
  CONSTRAINT subcontractor_contracts_opening_adv_chk CHECK (
    opening_advance_recovered_sar <= opening_advance_paid_sar
  ),
  CONSTRAINT subcontractor_contracts_opening_cutoff_chk CHECK (
    opening_status = 'none' OR cutoff_date IS NOT NULL
  )
);

CREATE INDEX IF NOT EXISTS idx_subcontractor_contracts_project_status
  ON public.subcontractor_contracts (project_id, status, created_at DESC);

DROP TRIGGER IF EXISTS trg_subcontractor_contracts_updated_at ON public.subcontractor_contracts;
CREATE TRIGGER trg_subcontractor_contracts_updated_at
  BEFORE UPDATE ON public.subcontractor_contracts
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_set_updated_at();

CREATE TABLE IF NOT EXISTS public.subcontractor_contract_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id uuid NOT NULL REFERENCES public.subcontractor_contracts(id) ON DELETE RESTRICT,
  boq_line_uid uuid NOT NULL,
  description text NOT NULL CHECK (char_length(btrim(description)) > 0 AND char_length(description) <= 500),
  unit text NOT NULL CHECK (char_length(btrim(unit)) > 0 AND char_length(unit) <= 40),
  contract_qty numeric(14,4) NOT NULL CHECK (contract_qty > 0),
  unit_rate_sar numeric(14,4) NOT NULL CHECK (unit_rate_sar >= 0),
  opening_certified_qty numeric(14,4) NOT NULL DEFAULT 0 CHECK (opening_certified_qty >= 0),
  opening_certified_gross_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (opening_certified_gross_sar >= 0),
  added_by_variation_id uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_subcontractor_contract_lines_contract
  ON public.subcontractor_contract_lines (contract_id);

CREATE INDEX IF NOT EXISTS idx_subcontractor_contract_lines_boq_line_uid
  ON public.subcontractor_contract_lines (boq_line_uid);

CREATE TABLE IF NOT EXISTS public.subcontractor_advances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  contract_id uuid NOT NULL REFERENCES public.subcontractor_contracts(id) ON DELETE RESTRICT,
  advance_date date NOT NULL,
  amount_ex_vat_sar numeric(14,2) NOT NULL CHECK (amount_ex_vat_sar > 0),
  vat_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (vat_sar >= 0),
  total_sar numeric(14,2) NOT NULL CHECK (total_sar > 0),
  vendor_tax_invoice_no text NULL CHECK (
    vendor_tax_invoice_no IS NULL
    OR (char_length(btrim(vendor_tax_invoice_no)) > 0 AND char_length(vendor_tax_invoice_no) <= 120)
  ),
  notes text NULL CHECK (notes IS NULL OR char_length(notes) <= 1000),
  idempotency_key uuid NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_subcontractor_advances_actor_idem
  ON public.subcontractor_advances (created_by, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_subcontractor_advances_contract
  ON public.subcontractor_advances (contract_id, advance_date DESC);

CREATE TABLE IF NOT EXISTS public.subcontract_variations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  contract_id uuid NOT NULL REFERENCES public.subcontractor_contracts(id) ON DELETE RESTRICT,
  vo_no text NOT NULL CHECK (char_length(btrim(vo_no)) > 0 AND char_length(vo_no) <= 40),
  reason text NOT NULL CHECK (char_length(btrim(reason)) > 0 AND char_length(reason) <= 2000),
  amount_sar numeric(14,2) NOT NULL DEFAULT 0,
  client_vo_id uuid NULL REFERENCES public.change_orders(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'approved', 'rejected')),
  rejection_reason text NULL CHECK (rejection_reason IS NULL OR char_length(rejection_reason) <= 1000),
  created_by uuid NOT NULL,
  submitted_by uuid NULL,
  approved_by uuid NULL,
  approved_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT subcontract_variations_project_vo_no_key UNIQUE (project_id, vo_no)
);

CREATE INDEX IF NOT EXISTS idx_subcontract_variations_contract_status
  ON public.subcontract_variations (contract_id, status);

DROP TRIGGER IF EXISTS trg_subcontract_variations_updated_at ON public.subcontract_variations;
CREATE TRIGGER trg_subcontract_variations_updated_at
  BEFORE UPDATE ON public.subcontract_variations
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_set_updated_at();

ALTER TABLE public.subcontractor_contract_lines
  DROP CONSTRAINT IF EXISTS subcontractor_contract_lines_added_by_vo_fkey;
ALTER TABLE public.subcontractor_contract_lines
  ADD CONSTRAINT subcontractor_contract_lines_added_by_vo_fkey
  FOREIGN KEY (added_by_variation_id) REFERENCES public.subcontract_variations(id) ON DELETE RESTRICT;

CREATE TABLE IF NOT EXISTS public.subcontract_variation_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  variation_id uuid NOT NULL REFERENCES public.subcontract_variations(id) ON DELETE RESTRICT,
  contract_line_id uuid NULL REFERENCES public.subcontractor_contract_lines(id) ON DELETE RESTRICT,
  boq_line_uid uuid NOT NULL,
  description text NOT NULL CHECK (char_length(btrim(description)) > 0 AND char_length(description) <= 500),
  unit text NOT NULL CHECK (char_length(btrim(unit)) > 0 AND char_length(unit) <= 40),
  qty_delta numeric(14,4) NOT NULL CHECK (qty_delta <> 0),
  unit_rate_sar numeric(14,4) NOT NULL CHECK (unit_rate_sar >= 0),
  line_amount_sar numeric(14,2) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT subcontract_variation_lines_new_pos_chk CHECK (
    contract_line_id IS NOT NULL OR qty_delta > 0
  )
);

CREATE INDEX IF NOT EXISTS idx_subcontract_variation_lines_vo_id
  ON public.subcontract_variation_lines (variation_id);

CREATE TABLE IF NOT EXISTS public.subcontractor_ipcs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  contract_id uuid NOT NULL REFERENCES public.subcontractor_contracts(id) ON DELETE RESTRICT,
  ipc_number integer NOT NULL CHECK (ipc_number > 0),
  period_from date NOT NULL,
  period_to date NOT NULL CHECK (period_to >= period_from),
  vendor_tax_invoice_no text NULL CHECK (
    vendor_tax_invoice_no IS NULL
    OR (char_length(btrim(vendor_tax_invoice_no)) > 0 AND char_length(vendor_tax_invoice_no) <= 120)
  ),
  vendor_tax_invoice_date date NULL,
  previous_gross_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (previous_gross_sar >= 0),
  current_gross_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (current_gross_sar >= 0),
  gross_cumulative_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (gross_cumulative_sar >= 0),
  advance_recovery_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (advance_recovery_sar >= 0),
  retention_deduction_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (retention_deduction_sar >= 0),
  price_reductions_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (price_reductions_sar >= 0),
  other_deductions_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (other_deductions_sar >= 0),
  other_reduces_cost_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (other_reduces_cost_sar >= 0),
  vat_base_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (vat_base_sar >= 0),
  vat_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (vat_sar >= 0),
  net_payable_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (net_payable_sar >= 0),
  cost_posted_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (cost_posted_sar >= 0),
  status text NOT NULL DEFAULT 'draft' CHECK (
    status IN ('draft', 'submitted', 'approved', 'paid', 'rejected', 'voided')
  ),
  duplicate_ack_reason text NULL CHECK (duplicate_ack_reason IS NULL OR char_length(duplicate_ack_reason) <= 1000),
  duplicate_ack_by uuid NULL,
  rejection_reason text NULL CHECK (rejection_reason IS NULL OR char_length(rejection_reason) <= 1000),
  void_reason text NULL CHECK (void_reason IS NULL OR char_length(void_reason) <= 1000),
  voided_by uuid NULL,
  voided_at timestamptz NULL,
  created_by uuid NOT NULL,
  submitted_by uuid NULL,
  approved_by uuid NULL,
  approved_at timestamptz NULL,
  paid_by uuid NULL,
  paid_at timestamptz NULL,
  paid_date date NULL,
  payment_ref text NULL CHECK (payment_ref IS NULL OR char_length(payment_ref) <= 120),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT subcontractor_ipcs_contract_num_key UNIQUE (contract_id, ipc_number)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_subcontractor_ipcs_one_open
  ON public.subcontractor_ipcs (contract_id)
  WHERE status IN ('draft', 'submitted');

CREATE INDEX IF NOT EXISTS idx_subcontractor_ipcs_contract_status
  ON public.subcontractor_ipcs (contract_id, status, ipc_number DESC);

CREATE INDEX IF NOT EXISTS idx_subcontractor_ipcs_project_status
  ON public.subcontractor_ipcs (project_id, status, period_to DESC);

DROP TRIGGER IF EXISTS trg_subcontractor_ipcs_updated_at ON public.subcontractor_ipcs;
CREATE TRIGGER trg_subcontractor_ipcs_updated_at
  BEFORE UPDATE ON public.subcontractor_ipcs
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_set_updated_at();

CREATE TABLE IF NOT EXISTS public.subcontractor_ipc_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ipc_id uuid NOT NULL REFERENCES public.subcontractor_ipcs(id) ON DELETE RESTRICT,
  contract_line_id uuid NOT NULL REFERENCES public.subcontractor_contract_lines(id) ON DELETE RESTRICT,
  boq_line_uid uuid NOT NULL,
  unit_rate_sar numeric(14,4) NOT NULL CHECK (unit_rate_sar >= 0),
  previous_qty numeric(14,4) NOT NULL DEFAULT 0 CHECK (previous_qty >= 0),
  previous_gross_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (previous_gross_sar >= 0),
  cumulative_qty numeric(14,4) NOT NULL DEFAULT 0 CHECK (cumulative_qty >= 0),
  cumulative_gross_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (cumulative_gross_sar >= 0),
  current_qty numeric(14,4) NOT NULL DEFAULT 0 CHECK (current_qty >= 0),
  current_gross_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (current_gross_sar >= 0),
  reduction_reason text NULL CHECK (reduction_reason IS NULL OR char_length(reduction_reason) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT subcontractor_ipc_lines_ipc_line_key UNIQUE (ipc_id, contract_line_id)
);

CREATE INDEX IF NOT EXISTS idx_subcontractor_ipc_lines_ipc_id
  ON public.subcontractor_ipc_lines (ipc_id);

CREATE TABLE IF NOT EXISTS public.subcontractor_ipc_deductions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ipc_id uuid NOT NULL REFERENCES public.subcontractor_ipcs(id) ON DELETE RESTRICT,
  deduction_type text NOT NULL CHECK (
    deduction_type IN ('price_reduction', 'contra_charge', 'penalty', 'other')
  ),
  amount_sar numeric(14,2) NOT NULL CHECK (amount_sar > 0),
  reason text NOT NULL CHECK (char_length(btrim(reason)) > 0 AND char_length(reason) <= 1000),
  reduces_cost boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT subcontractor_ipc_deductions_pr_reduces_chk CHECK (
    deduction_type <> 'price_reduction' OR reduces_cost = true
  )
);

CREATE INDEX IF NOT EXISTS idx_subcontractor_ipc_deductions_ipc_id
  ON public.subcontractor_ipc_deductions (ipc_id);

CREATE TABLE IF NOT EXISTS public.subcontractor_retention_releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  contract_id uuid NOT NULL REFERENCES public.subcontractor_contracts(id) ON DELETE RESTRICT,
  amount_sar numeric(14,2) NOT NULL CHECK (amount_sar > 0),
  release_date date NOT NULL,
  reason text NOT NULL CHECK (char_length(btrim(reason)) > 0 AND char_length(reason) <= 1000),
  payment_ref text NULL CHECK (payment_ref IS NULL OR char_length(payment_ref) <= 120),
  idempotency_key uuid NULL,
  created_by uuid NOT NULL,
  approved_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_subcontractor_ret_releases_actor_idem
  ON public.subcontractor_retention_releases (created_by, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_subcontractor_ret_releases_contract
  ON public.subcontractor_retention_releases (contract_id, release_date DESC);

-- ----------------------------------------------------------------------------
-- 3. Additive Column & Partial Unique Index on public.actual_costs (Section 6)
-- ----------------------------------------------------------------------------
ALTER TABLE public.actual_costs
  ADD COLUMN IF NOT EXISTS source_subcontractor_ipc_id uuid NULL
    REFERENCES public.subcontractor_ipcs(id) ON DELETE RESTRICT;

CREATE UNIQUE INDEX IF NOT EXISTS actual_costs_sc_ipc_original_uq
  ON public.actual_costs (source_subcontractor_ipc_id, boq_item_id, category)
  NULLS NOT DISTINCT
  WHERE source_subcontractor_ipc_id IS NOT NULL AND reversal_of_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_actual_costs_reversal_of_id
  ON public.actual_costs (reversal_of_id)
  WHERE reversal_of_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_actual_costs_source_subcontractor_ipc
  ON public.actual_costs (source_subcontractor_ipc_id)
  WHERE source_subcontractor_ipc_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 4. RLS & Privilege Hardening (ZERO site_engineer access; RPC-only writes)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY[
    'subcontractor_contracts',
    'subcontractor_contract_lines',
    'subcontractor_advances',
    'subcontract_variations',
    'subcontract_variation_lines',
    'subcontractor_ipcs',
    'subcontractor_ipc_lines',
    'subcontractor_ipc_deductions',
    'subcontractor_retention_releases'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon', v_tbl);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.%I FROM authenticated', v_tbl);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', v_tbl);

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'coc_' || v_tbl || '_select', v_tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (app_private.has_any_role(ARRAY[''admin'', ''pm'', ''tech_office'', ''finance'', ''procurement'']))',
      'coc_' || v_tbl || '_select',
      v_tbl
    );
  END LOOP;
END
$$;

-- ----------------------------------------------------------------------------
-- 5. Extend NEW_VERSION_BLOCKED Trigger to Include Subcontract Lines
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_private.tg_boq_items_block_new_version()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_max_version integer;
  v_has_activities boolean := false;
  v_has_daily_logs boolean := false;
  v_has_actual_costs boolean := false;
  v_has_ipcs boolean := false;
  v_has_vos boolean := false;
  v_has_subcontracts boolean := false;
BEGIN
  SELECT MAX(b.version_number)
  INTO v_max_version
  FROM public.boq_items AS b
  WHERE b.project_id = NEW.project_id;

  IF v_max_version IS NULL OR NEW.version_number <= v_max_version THEN
    RETURN NEW;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.project_activities AS pa
    JOIN public.boq_items AS b ON b.id = pa.boq_item_id
    WHERE b.project_id = NEW.project_id
  ) INTO v_has_activities;

  SELECT EXISTS (
    SELECT 1 FROM public.site_daily_logs AS sdl
    WHERE sdl.project_id = NEW.project_id
       OR sdl.boq_item_id IN (SELECT b.id FROM public.boq_items AS b WHERE b.project_id = NEW.project_id)
  ) INTO v_has_daily_logs;

  SELECT EXISTS (
    SELECT 1 FROM public.actual_costs AS ac
    JOIN public.boq_items AS b ON b.id = ac.boq_item_id
    WHERE b.project_id = NEW.project_id
  ) INTO v_has_actual_costs;

  SELECT EXISTS (
    SELECT 1 FROM public.ipc_certificates AS ic
    WHERE ic.project_id = NEW.project_id
  ) INTO v_has_ipcs;

  SELECT EXISTS (
    SELECT 1 FROM public.change_orders AS co
    WHERE co.project_id = NEW.project_id
  ) INTO v_has_vos;

  SELECT EXISTS (
    SELECT 1
    FROM public.subcontractor_contract_lines AS scl
    JOIN public.subcontractor_contracts AS sc ON sc.id = scl.contract_id
    WHERE sc.project_id = NEW.project_id
  ) INTO v_has_subcontracts;

  IF v_has_activities OR v_has_daily_logs OR v_has_actual_costs
     OR v_has_ipcs OR v_has_vos OR v_has_subcontracts THEN
    RAISE EXCEPTION 'NEW_VERSION_BLOCKED: لا يمكن إنشاء إصدار جديد لجدول الكميات لوجود سجلات مرتبطة (أنشطة: %, يوميات: %, تكاليف: %, مستخلصات: %, أوامر تغيير: %, عقود باطن: %)',
      v_has_activities, v_has_daily_logs, v_has_actual_costs, v_has_ipcs, v_has_vos, v_has_subcontracts
      USING ERRCODE = '23503';
  END IF;

  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. Evidence Gate Trigger on public.subcontractor_ipcs (Section 7)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_private.tg_subcontractor_ipc_require_evidence()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.status = 'approved'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'approved') THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.attachments AS a
      WHERE a.entity_type = 'subcontractor_ipc'
        AND a.entity_id = NEW.id
        AND a.category = 'measurement_sheet'
        AND a.status = 'ready'
        AND a.deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'IPC_EVIDENCE_REQUIRED: يتطلب اعتماد مستخلص مقاول الباطن وجود كشف حصر كميات (measurement_sheet) معتمد'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION app_private.tg_subcontractor_ipc_require_evidence() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_subcontractor_ipc_require_evidence ON public.subcontractor_ipcs;
CREATE TRIGGER trg_subcontractor_ipc_require_evidence
  BEFORE INSERT OR UPDATE ON public.subcontractor_ipcs
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_subcontractor_ipc_require_evidence();

-- ----------------------------------------------------------------------------
-- 7. Extend public.attachments Constraints, Helpers & RPCs (Zero site_engineer)
-- ----------------------------------------------------------------------------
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
      'subcontract_variation'
    )
  );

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
  v_uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_file_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|jpeg|webp|pdf|xlsx)$';
BEGIN
  IF p_storage_path IS NULL OR btrim(p_storage_path) <> p_storage_path THEN
    RETURN;
  END IF;

  v_parts := string_to_array(p_storage_path, '/');
  IF array_length(v_parts, 1) <> 4 THEN
    RETURN;
  END IF;

  IF NOT (v_parts[1] ~ v_uuid_re) THEN
    RETURN;
  END IF;

  IF v_parts[2] NOT IN (
    'site_daily_log', 'actual_cost', 'change_order', 'ipc',
    'inspection_request', 'project_delay',
    'purchase_order', 'grn', 'supplier_invoice',
    'subcontractor_ipc', 'subcontract_variation'
  ) THEN
    RETURN;
  END IF;

  IF NOT (v_parts[3] ~ v_uuid_re) THEN
    RETURN;
  END IF;

  IF NOT (v_parts[4] ~ v_file_re) THEN
    RETURN;
  END IF;

  project_id := v_parts[1]::uuid;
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

  IF p_entity_type = 'actual_cost' THEN
    IF v_status = 'draft' THEN RETURN 'writable';
    ELSIF v_status IN ('submitted', 'approved') THEN RETURN 'add_only';
    ELSE RETURN 'locked';
    END IF;
  ELSIF p_entity_type IN (
    'site_daily_log', 'change_order', 'ipc', 'supplier_invoice',
    'subcontractor_ipc', 'subcontract_variation'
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
    WHEN 'actual_cost', 'ipc' THEN
      RETURN v_role IN ('admin', 'pm', 'tech_office', 'finance');
    WHEN 'change_order', 'purchase_order', 'supplier_invoice',
         'subcontractor_ipc', 'subcontract_variation' THEN
      RETURN v_role IN ('admin', 'pm', 'tech_office', 'finance', 'procurement');
    WHEN 'site_daily_log', 'inspection_request', 'project_delay', 'grn' THEN
      IF v_role IN ('admin', 'pm', 'tech_office', 'finance', 'procurement') THEN
        RETURN true;
      END IF;
      IF v_role = 'site_engineer' THEN
        RETURN v_meta.project_id IS NOT NULL
          AND app_private.is_assigned_to_project(v_meta.project_id);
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
    WHEN 'actual_cost', 'ipc' THEN
      RETURN v_role IN ('admin', 'pm', 'tech_office', 'finance');
    WHEN 'change_order', 'subcontractor_ipc', 'subcontract_variation' THEN
      RETURN v_role IN ('admin', 'pm', 'tech_office');
    WHEN 'purchase_order' THEN
      RETURN v_role IN ('admin', 'pm', 'procurement');
    WHEN 'supplier_invoice' THEN
      RETURN v_role IN ('admin', 'pm', 'procurement', 'finance');
    WHEN 'grn' THEN
      IF v_role IN ('admin', 'pm', 'procurement') THEN
        RETURN true;
      END IF;
      IF v_role = 'site_engineer' THEN
        RETURN v_meta.project_id IS NOT NULL
          AND app_private.is_assigned_to_project(v_meta.project_id);
      END IF;
      RETURN false;
    WHEN 'site_daily_log', 'inspection_request', 'project_delay' THEN
      IF v_role IN ('admin', 'pm', 'tech_office') THEN
        RETURN true;
      END IF;
      IF v_role = 'site_engineer' THEN
        RETURN v_meta.project_id IS NOT NULL
          AND app_private.is_assigned_to_project(v_meta.project_id);
      END IF;
      RETURN false;
    ELSE
      RETURN false;
  END CASE;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_attachment_intent(
  p_entity_type text,
  p_entity_id uuid,
  p_category text,
  p_file_name text,
  p_mime_type text,
  p_expected_size_bytes bigint,
  p_supersedes_id uuid DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_sha256 text DEFAULT NULL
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
  v_version integer := 1;
  v_prev public.attachments%ROWTYPE;
  v_storage_path text;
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
       'subcontractor_ipc', 'subcontract_variation'
     ) THEN
    RAISE EXCEPTION 'INVALID_ENTITY_TYPE: نوع الكيان غير صالح' USING ERRCODE = '22023';
  END IF;

  IF p_entity_type IN ('subcontractor_ipc', 'subcontract_variation')
     AND v_actor.actor_role = 'site_engineer' THEN
    RAISE EXCEPTION 'FORBIDDEN: غير مصرح لمهندس الموقع بالوصول لمرفقات عقود الباطن'
      USING ERRCODE = '42501';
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
    RAISE EXCEPTION 'INVALID_CATEGORY_FOR_ENTITY: تصنيفات صور الموقع غير متاحة لهذا الكيان'
      USING ERRCODE = '23514';
  END IF;

  IF p_entity_type = 'grn' AND p_category = 'invoice' THEN
    RAISE EXCEPTION 'INVALID_CATEGORY_FOR_ENTITY: لا يُسمح برفع فواتير على إذن الاستلام'
      USING ERRCODE = '23514';
  END IF;

  IF p_entity_type = 'grn' AND v_actor.actor_role = 'site_engineer' THEN
    IF p_category NOT IN (
      'delivery_note', 'general',
      'before_photo', 'after_photo', 'site_photo_before', 'site_photo_after'
    ) THEN
      RAISE EXCEPTION 'FORBIDDEN: غير مصرح لمهندس الموقع برفع هذا التصنيف على إذن الاستلام'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF p_category = 'signed_consultant_form' AND p_entity_type <> 'inspection_request' THEN
    RAISE EXCEPTION 'INVALID_CATEGORY_FOR_ENTITY: النموذج الموقع من الاستشاري متاح لطلبات الفحص فقط'
      USING ERRCODE = '23514';
  END IF;

  IF p_category = 'financial_claim_doc' THEN
    IF p_entity_type NOT IN ('project_delay', 'change_order') THEN
      RAISE EXCEPTION 'INVALID_CATEGORY_FOR_ENTITY: مستندات المطالبات المالية متاحة للتأخيرات وأوامر التغيير فقط'
        USING ERRCODE = '23514';
    END IF;
    IF v_actor.actor_role IN ('site_engineer', 'procurement') THEN
      RAISE EXCEPTION 'FORBIDDEN: غير مصرح لك برفع مستندات مطالبات مالية'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF p_category = 'signed_consultant_form' AND v_actor.actor_role = 'site_engineer' THEN
    RAISE EXCEPTION 'FORBIDDEN: رفع النموذج الموقع من الاستشاري غير متاح لمهندس الموقع'
      USING ERRCODE = '42501';
  END IF;

  v_clean_mime := lower(NULLIF(btrim(COALESCE(p_mime_type, '')), ''));
  CASE v_clean_mime
    WHEN 'application/pdf' THEN v_ext := 'pdf';
    WHEN 'image/jpeg' THEN v_ext := 'jpg';
    WHEN 'image/png' THEN v_ext := 'png';
    WHEN 'image/webp' THEN v_ext := 'webp';
    WHEN 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' THEN v_ext := 'xlsx';
    ELSE
      RAISE EXCEPTION 'INVALID_MIME_TYPE: نوع الملف غير مسموح به' USING ERRCODE = '23514';
  END CASE;

  IF p_expected_size_bytes IS NULL OR p_expected_size_bytes <= 0 OR p_expected_size_bytes > 4194304 THEN
    RAISE EXCEPTION 'INVALID_FILE_SIZE: حجم الملف غير صالح (الحد الأقصى 4 ميجابايت)' USING ERRCODE = '23514';
  END IF;

  v_clean_name := NULLIF(btrim(COALESCE(p_file_name, '')), '');
  IF v_clean_name IS NULL OR char_length(v_clean_name) > 255 THEN
    RAISE EXCEPTION 'INVALID_FILE_NAME: اسم الملف غير صالح' USING ERRCODE = '22023';
  END IF;

  v_clean_sha := NULLIF(lower(btrim(COALESCE(p_sha256, ''))), '');
  IF v_clean_sha IS NOT NULL AND v_clean_sha !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'INVALID_SHA256: قيمة SHA-256 غير صالحة' USING ERRCODE = '22023';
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

  IF v_meta.project_id IS NULL THEN
    RAISE EXCEPTION 'ENTITY_MISSING_PROJECT: لا يمكن إرفاق ملفات بسجل غير مرتبط بمشروع' USING ERRCODE = '23514';
  END IF;

  IF NOT app_private.can_upload_entity_attachment(p_entity_type, p_entity_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: غير مصرح لك برفع مرفقات لهذا السجل' USING ERRCODE = '42501';
  END IF;

  v_lock_mode := app_private.get_attachment_lock_mode(p_entity_type, v_meta.entity_status);
  IF v_lock_mode = 'locked' THEN
    RAISE EXCEPTION 'ENTITY_LOCKED: السجل مقفل ولا يقبل إضافة مرفقات (الحالة: %)', v_meta.entity_status
      USING ERRCODE = '42501';
  END IF;

  IF p_supersedes_id IS NOT NULL THEN
    IF v_lock_mode <> 'writable' THEN
      RAISE EXCEPTION 'ENTITY_ADD_ONLY: لا يمكن استبدال المرفقات في حالة الإضافة فقط' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_prev
    FROM public.attachments AS a
    WHERE a.id = p_supersedes_id
    FOR SHARE;

    IF NOT FOUND OR v_prev.status <> 'ready' OR v_prev.deleted_at IS NOT NULL
       OR v_prev.entity_type IS DISTINCT FROM p_entity_type
       OR v_prev.entity_id IS DISTINCT FROM p_entity_id THEN
      RAISE EXCEPTION 'INVALID_SUPERSEDES_ID: المرفق المراد استبداله غير صالح' USING ERRCODE = '22023';
    END IF;

    v_version := v_prev.version + 1;
  END IF;

  v_storage_path := format(
    '%s/%s/%s/%s.%s',
    v_meta.project_id::text, p_entity_type, p_entity_id::text, gen_random_uuid()::text, v_ext
  );

  INSERT INTO public.attachments (
    project_id, entity_type, entity_id, category, storage_path,
    file_name, mime_type, file_size_bytes, sha256, notes,
    uploaded_by, status, version, supersedes_id
  ) VALUES (
    v_meta.project_id, p_entity_type, p_entity_id, p_category, v_storage_path,
    v_clean_name, v_clean_mime, p_expected_size_bytes, v_clean_sha, v_clean_notes,
    v_actor.actor_id, 'pending', v_version, p_supersedes_id
  )
  RETURNING * INTO v_new_row;

  PERFORM app_private.write_audit_log(
    'attachments', v_new_row.id, 'attachment_intent_created',
    v_actor.actor_id, v_actor.actor_role, NULL, to_jsonb(v_new_row), NULL
  );

  RETURN to_jsonb(v_new_row);
END;
$$;

REVOKE ALL ON FUNCTION public.create_attachment_intent(text, uuid, text, text, text, bigint, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_attachment_intent(text, uuid, text, text, text, bigint, uuid, text, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 8. Private Helpers: Contract Revised Value, Line Revised Qty, Advance & Retention
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_private.get_subcontract_financial_state(
  p_contract_id uuid
)
RETURNS TABLE (
  revised_value_sar numeric(14,2),
  total_advance_paid_sar numeric(14,2),
  total_advance_recovered_sar numeric(14,2),
  total_retention_held_sar numeric(14,2),
  total_retention_released_sar numeric(14,2),
  available_retention_sar numeric(14,2)
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    (
      c.contract_value_sar
      + COALESCE((
          SELECT SUM(v.amount_sar)
          FROM public.subcontract_variations AS v
          WHERE v.contract_id = c.id AND v.status = 'approved'
        ), 0)
    )::numeric(14,2) AS revised_value_sar,
    (
      c.opening_advance_paid_sar
      + COALESCE((
          SELECT SUM(a.amount_ex_vat_sar)
          FROM public.subcontractor_advances AS a
          WHERE a.contract_id = c.id
        ), 0)
    )::numeric(14,2) AS total_advance_paid_sar,
    (
      c.opening_advance_recovered_sar
      + COALESCE((
          SELECT SUM(i.advance_recovery_sar)
          FROM public.subcontractor_ipcs AS i
          WHERE i.contract_id = c.id AND i.status IN ('approved', 'paid')
        ), 0)
    )::numeric(14,2) AS total_advance_recovered_sar,
    (
      c.opening_retention_held_sar
      + COALESCE((
          SELECT SUM(i.retention_deduction_sar)
          FROM public.subcontractor_ipcs AS i
          WHERE i.contract_id = c.id AND i.status IN ('approved', 'paid')
        ), 0)
    )::numeric(14,2) AS total_retention_held_sar,
    COALESCE((
      SELECT SUM(r.amount_sar)
      FROM public.subcontractor_retention_releases AS r
      WHERE r.contract_id = c.id
    ), 0)::numeric(14,2) AS total_retention_released_sar,
    (
      c.opening_retention_held_sar
      + COALESCE((
          SELECT SUM(i.retention_deduction_sar)
          FROM public.subcontractor_ipcs AS i
          WHERE i.contract_id = c.id AND i.status IN ('approved', 'paid')
        ), 0)
      - COALESCE((
          SELECT SUM(r.amount_sar)
          FROM public.subcontractor_retention_releases AS r
          WHERE r.contract_id = c.id
        ), 0)
    )::numeric(14,2) AS available_retention_sar
  FROM public.subcontractor_contracts AS c
  WHERE c.id = p_contract_id;
$$;

REVOKE ALL ON FUNCTION app_private.get_subcontract_financial_state(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION app_private.get_subcontract_line_revised_qty(
  p_contract_line_id uuid
)
RETURNS numeric(14,4)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (
    scl.contract_qty
    + COALESCE((
        SELECT SUM(svl.qty_delta)
        FROM public.subcontract_variation_lines AS svl
        JOIN public.subcontract_variations AS sv ON sv.id = svl.variation_id
        WHERE svl.contract_line_id = scl.id
          AND sv.status = 'approved'
      ), 0)
  )::numeric(14,4)
  FROM public.subcontractor_contract_lines AS scl
  WHERE scl.id = p_contract_line_id;
$$;

REVOKE ALL ON FUNCTION app_private.get_subcontract_line_revised_qty(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION app_private.get_subcontract_line_prev_certified(
  p_contract_line_id uuid,
  p_exclude_ipc_id uuid DEFAULT NULL
)
RETURNS TABLE (
  prev_qty numeric(14,4),
  prev_gross_sar numeric(14,2)
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_opening_qty numeric(14,4);
  v_opening_gross numeric(14,2);
  v_last_qty numeric(14,4);
  v_last_gross numeric(14,2);
BEGIN
  SELECT scl.opening_certified_qty, scl.opening_certified_gross_sar
  INTO v_opening_qty, v_opening_gross
  FROM public.subcontractor_contract_lines AS scl
  WHERE scl.id = p_contract_line_id;

  SELECT sil.cumulative_qty, sil.cumulative_gross_sar
  INTO v_last_qty, v_last_gross
  FROM public.subcontractor_ipc_lines AS sil
  JOIN public.subcontractor_ipcs AS si ON si.id = sil.ipc_id
  WHERE sil.contract_line_id = p_contract_line_id
    AND si.status IN ('approved', 'paid')
    AND (p_exclude_ipc_id IS NULL OR si.id <> p_exclude_ipc_id)
  ORDER BY si.ipc_number DESC
  LIMIT 1;

  IF FOUND THEN
    prev_qty := v_last_qty;
    prev_gross_sar := v_last_gross;
  ELSE
    prev_qty := COALESCE(v_opening_qty, 0);
    prev_gross_sar := COALESCE(v_opening_gross, 0);
  END IF;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION app_private.get_subcontract_line_prev_certified(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 9. Subcontractor Contract, Opening Balance & Advance RPCs
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_subcontractor_contract(
  p_project_id uuid,
  p_subcontractor_name text,
  p_subcontractor_vat_no text,
  p_trade_specialty text,
  p_advance_pct numeric,
  p_retention_pct numeric,
  p_vat_pct numeric,
  p_lines jsonb,
  p_cutoff_date date DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_name text := NULLIF(btrim(COALESCE(p_subcontractor_name, '')), '');
  v_vat_no text := NULLIF(btrim(COALESCE(p_subcontractor_vat_no, '')), '');
  v_vat_pct numeric(5,2) := COALESCE(p_vat_pct, 0);
  v_adv_pct numeric(5,2) := COALESCE(p_advance_pct, 0);
  v_ret_pct numeric(5,2) := COALESCE(p_retention_pct, 0);
  v_project_status text;
  v_contract_no text;
  v_contract public.subcontractor_contracts%ROWTYPE;
  v_elem jsonb;
  v_boq_line_uid uuid;
  v_desc text;
  v_unit text;
  v_qty numeric(14,4);
  v_rate numeric(14,4);
  v_total numeric(14,2) := 0;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  IF p_project_id IS NULL OR v_name IS NULL THEN
    RAISE EXCEPTION 'INVALID_CONTRACT_INPUT: معرف المشروع واسم مقاول الباطن مطلوبان' USING ERRCODE = '22023';
  END IF;

  IF v_adv_pct < 0 OR v_adv_pct > 50 OR v_ret_pct < 0 OR v_ret_pct > 20 THEN
    RAISE EXCEPTION 'INVALID_PERCENTAGE: نسب الدفعة المقدمة أو ضمان الأعمال خارج النطاق' USING ERRCODE = '23514';
  END IF;

  IF v_vat_pct NOT IN (0, 15) THEN
    RAISE EXCEPTION 'INVALID_VAT_PCT: نسبة الضريبة يجب أن تكون 0 أو 15' USING ERRCODE = '23514';
  END IF;

  IF v_vat_no IS NULL AND v_vat_pct <> 0 THEN
    RAISE EXCEPTION 'VAT_REQUIRES_REGISTRATION: لا يمكن تطبيق ضريبة 15%% لمقاول غير مسجل ضريبياً' USING ERRCODE = '23514';
  END IF;

  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'EMPTY_CONTRACT_LINES: يجب أن يحتوي العقد على بند واحد على الأقل' USING ERRCODE = '22023';
  END IF;

  SELECT p.status INTO v_project_status
  FROM public.projects AS p
  WHERE p.id = p_project_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROJECT_NOT_FOUND: المشروع غير موجود' USING ERRCODE = 'P0002';
  END IF;

  IF v_project_status NOT IN ('planning', 'active', 'on_hold') THEN
    RAISE EXCEPTION 'PROJECT_NOT_WRITABLE: المشروع غير متاح لإنشاء عقد باطن' USING ERRCODE = '23514';
  END IF;

  v_contract_no := app_private.next_project_doc_ref(p_project_id, 'SC');

  INSERT INTO public.subcontractor_contracts (
    project_id, contract_no, subcontractor_name, subcontractor_vat_no,
    trade_specialty, advance_pct, retention_pct, vat_pct,
    contract_value_sar, status, cutoff_date, notes, created_by
  ) VALUES (
    p_project_id, v_contract_no, v_name, v_vat_no,
    NULLIF(btrim(COALESCE(p_trade_specialty, '')), ''),
    v_adv_pct, v_ret_pct, v_vat_pct,
    0, 'draft', p_cutoff_date, NULLIF(btrim(COALESCE(p_notes, '')), ''), v_actor.actor_id
  )
  RETURNING * INTO v_contract;

  FOR v_elem IN SELECT elem FROM jsonb_array_elements(p_lines) AS elem LOOP
    v_boq_line_uid := NULLIF(btrim(COALESCE(v_elem->>'boq_line_uid', '')), '')::uuid;
    v_desc := NULLIF(btrim(COALESCE(v_elem->>'description', '')), '');
    v_unit := NULLIF(btrim(COALESCE(v_elem->>'unit', '')), '');
    v_qty := (v_elem->>'contract_qty')::numeric;
    v_rate := (v_elem->>'unit_rate_sar')::numeric;

    IF v_boq_line_uid IS NULL OR v_desc IS NULL OR v_unit IS NULL
       OR v_qty IS NULL OR v_qty <= 0 OR v_rate IS NULL OR v_rate < 0 THEN
      RAISE EXCEPTION 'INVALID_CONTRACT_LINE: بيانات بند العقد غير صالحة' USING ERRCODE = '22023';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.boq_items AS b
      WHERE b.project_id = p_project_id AND b.line_uid = v_boq_line_uid
    ) THEN
      RAISE EXCEPTION 'PROJECT_MISMATCH: بند جدول الكميات (boq_line_uid) لا ينتمي لنفس المشروع' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.subcontractor_contract_lines (
      contract_id, boq_line_uid, description, unit, contract_qty, unit_rate_sar
    ) VALUES (
      v_contract.id, v_boq_line_uid, v_desc, v_unit, v_qty, v_rate
    );

    v_total := v_total + round(v_qty * v_rate, 2);
  END LOOP;

  UPDATE public.subcontractor_contracts
  SET contract_value_sar = v_total
  WHERE id = v_contract.id
  RETURNING * INTO v_contract;

  PERFORM app_private.write_audit_log(
    'subcontractor_contracts', v_contract.id, 'subcontractor_contract_created',
    v_actor.actor_id, v_actor.actor_role, NULL, to_jsonb(v_contract), NULL
  );

  RETURN to_jsonb(v_contract);
END;
$$;

REVOKE ALL ON FUNCTION public.create_subcontractor_contract(uuid, text, text, text, numeric, numeric, numeric, jsonb, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_subcontractor_contract(uuid, text, text, text, numeric, numeric, numeric, jsonb, date, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.submit_subcontractor_contract(
  p_contract_id uuid,
  p_expected_status text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.subcontractor_contracts%ROWTYPE;
  v_new public.subcontractor_contracts%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  SELECT * INTO v_old FROM public.subcontractor_contracts WHERE id = p_contract_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: عقد الباطن غير موجود' USING ERRCODE = 'P0002';
  END IF;
  IF v_old.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة عقد الباطن' USING ERRCODE = '40001';
  END IF;
  IF v_old.status <> 'draft' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن إرسال العقد إلا من حالة draft' USING ERRCODE = '23514';
  END IF;

  UPDATE public.subcontractor_contracts
  SET status = 'submitted', submitted_by = v_actor.actor_id
  WHERE id = p_contract_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'subcontractor_contracts', v_new.id, 'subcontractor_contract_submitted',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), NULL
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.submit_subcontractor_contract(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_subcontractor_contract(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.approve_subcontractor_contract(
  p_contract_id uuid,
  p_expected_status text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.subcontractor_contracts%ROWTYPE;
  v_new public.subcontractor_contracts%ROWTYPE;
  v_admin_self boolean := false;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm']);

  SELECT * INTO v_old FROM public.subcontractor_contracts WHERE id = p_contract_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: عقد الباطن غير موجود' USING ERRCODE = 'P0002';
  END IF;
  IF v_old.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة عقد الباطن' USING ERRCODE = '40001';
  END IF;
  IF v_old.status <> 'submitted' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن اعتماد العقد إلا من حالة submitted' USING ERRCODE = '23514';
  END IF;

  IF v_old.created_by = v_actor.actor_id OR v_old.submitted_by = v_actor.actor_id THEN
    IF v_actor.actor_role <> 'admin' THEN
      RAISE EXCEPTION 'SELF_APPROVAL_FORBIDDEN: لا يمكن لمنشئ أو مرسل العقد اعتماده' USING ERRCODE = '42501';
    END IF;
    v_admin_self := true;
  END IF;

  UPDATE public.subcontractor_contracts
  SET status = 'active', approved_by = v_actor.actor_id, approved_at = now()
  WHERE id = p_contract_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'subcontractor_contracts', v_new.id, 'subcontractor_contract_approved',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old),
    to_jsonb(v_new) || jsonb_build_object('admin_self_approval', v_admin_self), NULL
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.approve_subcontractor_contract(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_subcontractor_contract(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_subcontract_opening_balances(
  p_contract_id uuid,
  p_cutoff_date date,
  p_opening_advance_paid_sar numeric,
  p_opening_advance_recovered_sar numeric,
  p_opening_retention_held_sar numeric,
  p_line_openings jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.subcontractor_contracts%ROWTYPE;
  v_new public.subcontractor_contracts%ROWTYPE;
  v_elem jsonb;
  v_line_id uuid;
  v_qty numeric(14,4);
  v_scl public.subcontractor_contract_lines%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  SELECT * INTO v_old FROM public.subcontractor_contracts WHERE id = p_contract_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: عقد الباطن غير موجود' USING ERRCODE = 'P0002';
  END IF;

  IF v_old.opening_status = 'approved' THEN
    RAISE EXCEPTION 'OPENING_BALANCE_LOCKED: تم اعتماد الأرصدة الافتتاحية وهي مقفلة' USING ERRCODE = '42501';
  END IF;

  IF p_cutoff_date IS NULL THEN
    RAISE EXCEPTION 'INVALID_CUTOFF_DATE: تاريخ القطع (cutoff_date) مطلوب' USING ERRCODE = '22023';
  END IF;

  IF COALESCE(p_opening_advance_recovered_sar, 0) > COALESCE(p_opening_advance_paid_sar, 0) THEN
    RAISE EXCEPTION 'INVALID_OPENING_ADVANCE: المسترد الافتتاحي لا يمكن أن يتجاوز الدفعة المقدمة المدفوعة' USING ERRCODE = '23514';
  END IF;

  IF p_line_openings IS NOT NULL AND jsonb_typeof(p_line_openings) = 'array' THEN
    FOR v_elem IN SELECT elem FROM jsonb_array_elements(p_line_openings) AS elem LOOP
      v_line_id := NULLIF(btrim(COALESCE(v_elem->>'contract_line_id', '')), '')::uuid;
      v_qty := COALESCE((v_elem->>'opening_certified_qty')::numeric, 0);

      SELECT * INTO v_scl
      FROM public.subcontractor_contract_lines
      WHERE id = v_line_id AND contract_id = p_contract_id
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'INVALID_CONTRACT_LINE: بند العقد غير موجود في هذا العقد' USING ERRCODE = '22023';
      END IF;

      IF v_qty < 0 OR v_qty > v_scl.contract_qty THEN
        RAISE EXCEPTION 'CONTRACT_QTY_EXCEEDED: الكمية الافتتاحية المعتمدة تتجاوز كمية البند' USING ERRCODE = '23514';
      END IF;

      UPDATE public.subcontractor_contract_lines
      SET
        opening_certified_qty = v_qty,
        opening_certified_gross_sar = round(v_qty * v_scl.unit_rate_sar, 2)
      WHERE id = v_line_id;
    END LOOP;
  END IF;

  UPDATE public.subcontractor_contracts
  SET
    cutoff_date = p_cutoff_date,
    opening_advance_paid_sar = COALESCE(p_opening_advance_paid_sar, 0),
    opening_advance_recovered_sar = COALESCE(p_opening_advance_recovered_sar, 0),
    opening_retention_held_sar = COALESCE(p_opening_retention_held_sar, 0),
    opening_status = 'draft'
  WHERE id = p_contract_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'subcontractor_contracts', v_new.id, 'subcontract_opening_balance_saved',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), NULL
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.set_subcontract_opening_balances(uuid, date, numeric, numeric, numeric, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_subcontract_opening_balances(uuid, date, numeric, numeric, numeric, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.approve_subcontract_opening_balances(
  p_contract_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.subcontractor_contracts%ROWTYPE;
  v_new public.subcontractor_contracts%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin']);

  SELECT * INTO v_old FROM public.subcontractor_contracts WHERE id = p_contract_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: عقد الباطن غير موجود' USING ERRCODE = 'P0002';
  END IF;
  IF v_old.opening_status <> 'draft' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يوجد رصيد افتتاحي في حالة مسودة للاعتماد' USING ERRCODE = '23514';
  END IF;

  UPDATE public.subcontractor_contracts
  SET
    opening_status = 'approved',
    opening_approved_by = v_actor.actor_id,
    opening_approved_at = now()
  WHERE id = p_contract_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'subcontractor_contracts', v_new.id, 'subcontract_opening_balance_approved',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), NULL
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.approve_subcontract_opening_balances(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_subcontract_opening_balances(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.record_subcontractor_advance(
  p_contract_id uuid,
  p_advance_date date,
  p_amount_ex_vat_sar numeric,
  p_vendor_tax_invoice_no text DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_idempotency_key uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_contract public.subcontractor_contracts%ROWTYPE;
  v_existing public.subcontractor_advances%ROWTYPE;
  v_vat numeric(14,2);
  v_total numeric(14,2);
  v_adv public.subcontractor_advances%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'finance']);

  SELECT * INTO v_contract FROM public.subcontractor_contracts WHERE id = p_contract_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: عقد الباطن غير موجود' USING ERRCODE = 'P0002';
  END IF;
  IF v_contract.status <> 'active' THEN
    RAISE EXCEPTION 'CONTRACT_NOT_ACTIVE: لا يمكن تسجيل دفعة مقدمة إلا لعقد نشط' USING ERRCODE = '23514';
  END IF;
  IF p_advance_date IS NULL OR p_amount_ex_vat_sar IS NULL OR p_amount_ex_vat_sar <= 0 THEN
    RAISE EXCEPTION 'INVALID_ADVANCE_INPUT: تاريخ ومبلغ الدفعة المقدمة مطلوبان' USING ERRCODE = '22023';
  END IF;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.subcontractor_advances
    WHERE created_by = v_actor.actor_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      RETURN to_jsonb(v_existing);
    END IF;
  END IF;

  v_vat := round(p_amount_ex_vat_sar * v_contract.vat_pct / 100::numeric, 2);
  v_total := round(p_amount_ex_vat_sar, 2) + v_vat;

  -- Never posts actual_costs!
  INSERT INTO public.subcontractor_advances (
    project_id, contract_id, advance_date, amount_ex_vat_sar,
    vat_sar, total_sar, vendor_tax_invoice_no, notes, idempotency_key, created_by
  ) VALUES (
    v_contract.project_id, v_contract.id, p_advance_date, round(p_amount_ex_vat_sar, 2),
    v_vat, v_total, NULLIF(btrim(COALESCE(p_vendor_tax_invoice_no, '')), ''),
    NULLIF(btrim(COALESCE(p_notes, '')), ''), p_idempotency_key, v_actor.actor_id
  )
  RETURNING * INTO v_adv;

  PERFORM app_private.write_audit_log(
    'subcontractor_advances', v_adv.id, 'subcontractor_advance_recorded',
    v_actor.actor_id, v_actor.actor_role, NULL, to_jsonb(v_adv), NULL
  );

  RETURN to_jsonb(v_adv);
END;
$$;

REVOKE ALL ON FUNCTION public.record_subcontractor_advance(uuid, date, numeric, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_subcontractor_advance(uuid, date, numeric, text, text, uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 10. Subcontract Variation (SVO) RPCs
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_subcontract_variation(
  p_contract_id uuid,
  p_reason text,
  p_lines jsonb,
  p_client_vo_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_contract public.subcontractor_contracts%ROWTYPE;
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_vo_no text;
  v_vo public.subcontract_variations%ROWTYPE;
  v_elem jsonb;
  v_scl_id uuid;
  v_scl public.subcontractor_contract_lines%ROWTYPE;
  v_boq_line_uid uuid;
  v_desc text;
  v_unit text;
  v_qty_delta numeric(14,4);
  v_rate numeric(14,4);
  v_line_amt numeric(14,2);
  v_total numeric(14,2) := 0;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  SELECT * INTO v_contract FROM public.subcontractor_contracts WHERE id = p_contract_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: عقد الباطن غير موجود' USING ERRCODE = 'P0002';
  END IF;
  IF v_contract.status <> 'active' THEN
    RAISE EXCEPTION 'CONTRACT_NOT_ACTIVE: لا يمكن إنشاء أمر تغيير لعقد غير نشط' USING ERRCODE = '23514';
  END IF;
  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED: سبب أمر التغيير مطلوب' USING ERRCODE = '22023';
  END IF;
  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'EMPTY_SVO_LINES: يجب أن يحتوي أمر التغيير على بند واحد على الأقل' USING ERRCODE = '22023';
  END IF;

  v_vo_no := app_private.next_project_doc_ref(v_contract.project_id, 'SVO');

  INSERT INTO public.subcontract_variations (
    project_id, contract_id, vo_no, reason, amount_sar, client_vo_id, status, created_by
  ) VALUES (
    v_contract.project_id, v_contract.id, v_vo_no, v_reason, 0, p_client_vo_id, 'draft', v_actor.actor_id
  )
  RETURNING * INTO v_vo;

  FOR v_elem IN SELECT elem FROM jsonb_array_elements(p_lines) AS elem LOOP
    v_scl_id := NULLIF(btrim(COALESCE(v_elem->>'contract_line_id', '')), '')::uuid;
    v_qty_delta := (v_elem->>'qty_delta')::numeric;

    IF v_qty_delta IS NULL OR v_qty_delta = 0 THEN
      RAISE EXCEPTION 'INVALID_QTY_DELTA: فرق الكمية لا يمكن أن يكون صفراً' USING ERRCODE = '22023';
    END IF;

    IF v_scl_id IS NOT NULL THEN
      SELECT * INTO v_scl
      FROM public.subcontractor_contract_lines
      WHERE id = v_scl_id AND contract_id = v_contract.id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'INVALID_CONTRACT_LINE: بند العقد غير موجود في هذا العقد' USING ERRCODE = '22023';
      END IF;
      -- Never change rate of an existing line!
      v_boq_line_uid := v_scl.boq_line_uid;
      v_desc := v_scl.description;
      v_unit := v_scl.unit;
      v_rate := v_scl.unit_rate_sar;
    ELSE
      IF v_qty_delta <= 0 THEN
        RAISE EXCEPTION 'INVALID_QTY_DELTA: البند الجديد يجب أن يكون بكمية موجبة' USING ERRCODE = '23514';
      END IF;
      v_boq_line_uid := NULLIF(btrim(COALESCE(v_elem->>'boq_line_uid', '')), '')::uuid;
      v_desc := NULLIF(btrim(COALESCE(v_elem->>'description', '')), '');
      v_unit := NULLIF(btrim(COALESCE(v_elem->>'unit', '')), '');
      v_rate := (v_elem->>'unit_rate_sar')::numeric;
      IF v_boq_line_uid IS NULL OR v_desc IS NULL OR v_unit IS NULL OR v_rate IS NULL OR v_rate < 0 THEN
        RAISE EXCEPTION 'INVALID_SVO_LINE: بيانات البند الجديد غير مكتملة' USING ERRCODE = '22023';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.boq_items AS b
        WHERE b.project_id = v_contract.project_id AND b.line_uid = v_boq_line_uid
      ) THEN
        RAISE EXCEPTION 'PROJECT_MISMATCH: بند BOQ لا ينتمي لنفس المشروع' USING ERRCODE = '22023';
      END IF;
    END IF;

    v_line_amt := round(v_qty_delta * v_rate, 2);
    v_total := v_total + v_line_amt;

    INSERT INTO public.subcontract_variation_lines (
      variation_id, contract_line_id, boq_line_uid, description, unit,
      qty_delta, unit_rate_sar, line_amount_sar
    ) VALUES (
      v_vo.id, v_scl_id, v_boq_line_uid, v_desc, v_unit,
      v_qty_delta, v_rate, v_line_amt
    );
  END LOOP;

  UPDATE public.subcontract_variations
  SET amount_sar = v_total
  WHERE id = v_vo.id
  RETURNING * INTO v_vo;

  PERFORM app_private.write_audit_log(
    'subcontract_variations', v_vo.id, 'subcontract_variation_created',
    v_actor.actor_id, v_actor.actor_role, NULL, to_jsonb(v_vo), v_reason
  );

  RETURN to_jsonb(v_vo);
END;
$$;

REVOKE ALL ON FUNCTION public.create_subcontract_variation(uuid, text, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_subcontract_variation(uuid, text, jsonb, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.submit_subcontract_variation(
  p_variation_id uuid,
  p_expected_status text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.subcontract_variations%ROWTYPE;
  v_new public.subcontract_variations%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  SELECT * INTO v_old FROM public.subcontract_variations WHERE id = p_variation_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: أمر التغيير غير موجود' USING ERRCODE = 'P0002';
  END IF;
  PERFORM 1 FROM public.subcontractor_contracts WHERE id = v_old.contract_id FOR UPDATE;
  SELECT * INTO v_old FROM public.subcontract_variations WHERE id = p_variation_id FOR UPDATE;

  IF v_old.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة أمر التغيير' USING ERRCODE = '40001';
  END IF;
  IF v_old.status <> 'draft' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن إرسال أمر التغيير إلا من حالة draft' USING ERRCODE = '23514';
  END IF;

  UPDATE public.subcontract_variations
  SET status = 'submitted', submitted_by = v_actor.actor_id
  WHERE id = p_variation_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'subcontract_variations', v_new.id, 'subcontract_variation_submitted',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), NULL
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.submit_subcontract_variation(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_subcontract_variation(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.approve_subcontract_variation(
  p_variation_id uuid,
  p_expected_status text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.subcontract_variations%ROWTYPE;
  v_new public.subcontract_variations%ROWTYPE;
  v_svl record;
  v_rev_qty numeric(14,4);
  v_prev record;
  v_admin_self boolean := false;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm']);

  SELECT * INTO v_old FROM public.subcontract_variations WHERE id = p_variation_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: أمر التغيير غير موجود' USING ERRCODE = 'P0002';
  END IF;

  PERFORM 1 FROM public.subcontractor_contracts WHERE id = v_old.contract_id FOR UPDATE;
  SELECT * INTO v_old FROM public.subcontract_variations WHERE id = p_variation_id FOR UPDATE;

  IF v_old.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة أمر التغيير' USING ERRCODE = '40001';
  END IF;
  IF v_old.status <> 'submitted' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن اعتماد أمر التغيير إلا من حالة submitted' USING ERRCODE = '23514';
  END IF;

  IF v_old.created_by = v_actor.actor_id OR v_old.submitted_by = v_actor.actor_id THEN
    IF v_actor.actor_role <> 'admin' THEN
      RAISE EXCEPTION 'SELF_APPROVAL_FORBIDDEN: لا يمكن لمنشئ أو مرسل أمر التغيير اعتماده' USING ERRCODE = '42501';
    END IF;
    v_admin_self := true;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.attachments AS a
    WHERE a.entity_type = 'subcontract_variation'
      AND a.entity_id = p_variation_id
      AND a.category = 'approval'
      AND a.status = 'ready'
      AND a.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'SVO_EVIDENCE_REQUIRED: يتطلب اعتماد أمر التغيير وجود مرفق اعتماد (approval) معتمد'
      USING ERRCODE = '23514';
  END IF;

  -- Validate omissions & insert new contract lines for new items
  FOR v_svl IN
    SELECT * FROM public.subcontract_variation_lines WHERE variation_id = p_variation_id
  LOOP
    IF v_svl.contract_line_id IS NOT NULL THEN
      v_rev_qty := app_private.get_subcontract_line_revised_qty(v_svl.contract_line_id) + v_svl.qty_delta;
      SELECT * INTO v_prev FROM app_private.get_subcontract_line_prev_certified(v_svl.contract_line_id);
      IF v_rev_qty < COALESCE(v_prev.prev_qty, 0) THEN
        RAISE EXCEPTION 'OMISSION_BELOW_CERTIFIED: لا يمكن تخفيض كمية البند إلى (%) لأنها أقل من الكمية المعتمدة (%)',
          v_rev_qty, COALESCE(v_prev.prev_qty, 0)
          USING ERRCODE = '23514';
      END IF;
    ELSE
      INSERT INTO public.subcontractor_contract_lines (
        contract_id, boq_line_uid, description, unit,
        contract_qty, unit_rate_sar, added_by_variation_id
      ) VALUES (
        v_old.contract_id, v_svl.boq_line_uid, v_svl.description, v_svl.unit,
        v_svl.qty_delta, v_svl.unit_rate_sar, p_variation_id
      );
    END IF;
  END LOOP;

  UPDATE public.subcontract_variations
  SET status = 'approved', approved_by = v_actor.actor_id, approved_at = now()
  WHERE id = p_variation_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'subcontract_variations', v_new.id, 'subcontract_variation_approved',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old),
    to_jsonb(v_new) || jsonb_build_object('admin_self_approval', v_admin_self), NULL
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.approve_subcontract_variation(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_subcontract_variation(uuid, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 11. Internal IPC Math Calculator (Reused at Draft, Submit & Approve)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_private.recalculate_subcontractor_ipc(
  p_ipc_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ipc public.subcontractor_ipcs%ROWTYPE;
  v_contract public.subcontractor_contracts%ROWTYPE;
  v_fin record;
  v_scl record;
  v_prev record;
  v_req_line record;
  v_cum_qty numeric(14,4);
  v_cum_gross numeric(14,2);
  v_cur_qty numeric(14,4);
  v_cur_gross numeric(14,2);
  v_rev_qty numeric(14,4);
  v_total_prev_gross numeric(14,2) := 0;
  v_total_cur_gross numeric(14,2) := 0;
  v_total_cum_gross numeric(14,2) := 0;
  v_price_red numeric(14,2) := 0;
  v_other_ded numeric(14,2) := 0;
  v_other_red_cost numeric(14,2) := 0;
  v_adv_recovery numeric(14,2);
  v_retention numeric(14,2);
  v_vat_base numeric(14,2);
  v_vat_sar numeric(14,2);
  v_net_payable numeric(14,2);
  v_cost_posted numeric(14,2);
BEGIN
  SELECT * INTO v_ipc FROM public.subcontractor_ipcs WHERE id = p_ipc_id FOR UPDATE;
  SELECT * INTO v_contract FROM public.subcontractor_contracts WHERE id = v_ipc.contract_id;
  SELECT * INTO v_fin FROM app_private.get_subcontract_financial_state(v_contract.id);

  FOR v_scl IN
    SELECT * FROM public.subcontractor_contract_lines
    WHERE contract_id = v_contract.id
    ORDER BY id ASC
  LOOP
    SELECT * INTO v_prev FROM app_private.get_subcontract_line_prev_certified(v_scl.id, p_ipc_id);

    SELECT * INTO v_req_line
    FROM public.subcontractor_ipc_lines
    WHERE ipc_id = p_ipc_id AND contract_line_id = v_scl.id;

    IF FOUND THEN
      v_cum_qty := v_req_line.cumulative_qty;
    ELSE
      v_cum_qty := COALESCE(v_prev.prev_qty, 0);
    END IF;

    IF v_cum_qty < COALESCE(v_prev.prev_qty, 0) THEN
      RAISE EXCEPTION 'CUMULATIVE_BELOW_PREVIOUS: الكمية التراكمية (%) أقل من السابقة (%) للبند (%)',
        v_cum_qty, COALESCE(v_prev.prev_qty, 0), left(v_scl.description, 50)
        USING ERRCODE = '23514';
    END IF;

    v_rev_qty := app_private.get_subcontract_line_revised_qty(v_scl.id);
    IF v_cum_qty > v_rev_qty THEN
      RAISE EXCEPTION 'CONTRACT_QTY_EXCEEDED: الكمية التراكمية (%) تتجاوز الكمية التعاقدية المعدلة (%) للبند (%)',
        v_cum_qty, v_rev_qty, left(v_scl.description, 50)
        USING ERRCODE = '23514';
    END IF;

    v_cum_gross := round(v_cum_qty * v_scl.unit_rate_sar, 2);
    v_cur_qty := v_cum_qty - COALESCE(v_prev.prev_qty, 0);
    v_cur_gross := v_cum_gross - COALESCE(v_prev.prev_gross_sar, 0);

    IF v_req_line.id IS NOT NULL THEN
      UPDATE public.subcontractor_ipc_lines
      SET
        unit_rate_sar = v_scl.unit_rate_sar,
        previous_qty = COALESCE(v_prev.prev_qty, 0),
        previous_gross_sar = COALESCE(v_prev.prev_gross_sar, 0),
        cumulative_qty = v_cum_qty,
        cumulative_gross_sar = v_cum_gross,
        current_qty = v_cur_qty,
        current_gross_sar = v_cur_gross
      WHERE id = v_req_line.id;
    ELSE
      INSERT INTO public.subcontractor_ipc_lines (
        ipc_id, contract_line_id, boq_line_uid, unit_rate_sar,
        previous_qty, previous_gross_sar, cumulative_qty, cumulative_gross_sar,
        current_qty, current_gross_sar
      ) VALUES (
        p_ipc_id, v_scl.id, v_scl.boq_line_uid, v_scl.unit_rate_sar,
        COALESCE(v_prev.prev_qty, 0), COALESCE(v_prev.prev_gross_sar, 0),
        v_cum_qty, v_cum_gross, v_cur_qty, v_cur_gross
      );
    END IF;

    v_total_prev_gross := v_total_prev_gross + COALESCE(v_prev.prev_gross_sar, 0);
    v_total_cur_gross := v_total_cur_gross + v_cur_gross;
    v_total_cum_gross := v_total_cum_gross + v_cum_gross;
  END LOOP;

  IF v_total_cum_gross > v_fin.revised_value_sar THEN
    RAISE EXCEPTION 'CONTRACT_VALUE_EXCEEDED: إجمالي المستخلص التراكمي (%) يتجاوز قيمة العقد المعدلة (%)',
      v_total_cum_gross, v_fin.revised_value_sar
      USING ERRCODE = '23514';
  END IF;

  SELECT
    COALESCE(SUM(amount_sar) FILTER (WHERE deduction_type = 'price_reduction'), 0),
    COALESCE(SUM(amount_sar) FILTER (WHERE deduction_type <> 'price_reduction'), 0),
    COALESCE(SUM(amount_sar) FILTER (WHERE deduction_type <> 'price_reduction' AND reduces_cost = true), 0)
  INTO v_price_red, v_other_ded, v_other_red_cost
  FROM public.subcontractor_ipc_deductions
  WHERE ipc_id = p_ipc_id;

  v_adv_recovery := LEAST(
    round(v_total_cur_gross * v_contract.advance_pct / 100::numeric, 2),
    GREATEST(v_fin.total_advance_paid_sar - v_fin.total_advance_recovered_sar, 0)
  );
  v_retention := round((v_total_cur_gross - v_price_red) * v_contract.retention_pct / 100::numeric, 2);
  v_vat_base := v_total_cur_gross - v_adv_recovery - v_price_red;

  IF v_vat_base < 0 THEN
    RAISE EXCEPTION 'NEGATIVE_VAT_BASE: الوعاء الضريبي لا يمكن أن يكون سالباً (%)' , v_vat_base
      USING ERRCODE = '23514';
  END IF;

  v_vat_sar := round(v_vat_base * v_contract.vat_pct / 100::numeric, 2);
  v_net_payable := v_vat_base + v_vat_sar - v_retention - v_other_ded;

  IF v_net_payable < 0 THEN
    RAISE EXCEPTION 'NEGATIVE_NET_PAYABLE: صافي المستحق لا يمكن أن يكون سالباً (%)' , v_net_payable
      USING ERRCODE = '23514';
  END IF;

  v_cost_posted := v_total_cur_gross - v_price_red - v_other_red_cost;
  IF v_cost_posted < 0 THEN
    RAISE EXCEPTION 'NEGATIVE_COST_POSTED: التكلفة المرحّلة لا يمكن أن تكون سالبة (%)' , v_cost_posted
      USING ERRCODE = '23514';
  END IF;

  UPDATE public.subcontractor_ipcs
  SET
    previous_gross_sar = v_total_prev_gross,
    current_gross_sar = v_total_cur_gross,
    gross_cumulative_sar = v_total_cum_gross,
    advance_recovery_sar = v_adv_recovery,
    retention_deduction_sar = v_retention,
    price_reductions_sar = v_price_red,
    other_deductions_sar = v_other_ded,
    other_reduces_cost_sar = v_other_red_cost,
    vat_base_sar = v_vat_base,
    vat_sar = v_vat_sar,
    net_payable_sar = v_net_payable,
    cost_posted_sar = v_cost_posted
  WHERE id = p_ipc_id
  RETURNING * INTO v_ipc;

  RETURN to_jsonb(v_ipc);
END;
$$;

REVOKE ALL ON FUNCTION app_private.recalculate_subcontractor_ipc(uuid) FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 12. Subcontractor IPC Lifecycle RPCs (Draft, Submit, Approve, Reject, Pay, Void)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_subcontractor_ipc(
  p_contract_id uuid,
  p_period_from date,
  p_period_to date,
  p_lines jsonb,
  p_deductions jsonb DEFAULT '[]'::jsonb,
  p_vendor_tax_invoice_no text DEFAULT NULL,
  p_vendor_tax_invoice_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_contract public.subcontractor_contracts%ROWTYPE;
  v_next_num integer;
  v_ipc public.subcontractor_ipcs%ROWTYPE;
  v_elem jsonb;
  v_scl_id uuid;
  v_scl public.subcontractor_contract_lines%ROWTYPE;
  v_cum_qty numeric(14,4);
  v_ded_type text;
  v_ded_amt numeric(14,2);
  v_ded_reason text;
  v_ded_red boolean;
  v_result jsonb;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  SELECT * INTO v_contract FROM public.subcontractor_contracts WHERE id = p_contract_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: عقد الباطن غير موجود' USING ERRCODE = 'P0002';
  END IF;
  IF v_contract.status <> 'active' THEN
    RAISE EXCEPTION 'CONTRACT_NOT_ACTIVE: لا يمكن إنشاء مستخلص إلا لعقد نشط' USING ERRCODE = '23514';
  END IF;
  IF p_period_from IS NULL OR p_period_to IS NULL OR p_period_to < p_period_from THEN
    RAISE EXCEPTION 'INVALID_PERIOD: فترة المستخلص غير صالحة' USING ERRCODE = '23514';
  END IF;
  IF v_contract.cutoff_date IS NOT NULL AND p_period_from <= v_contract.cutoff_date THEN
    RAISE EXCEPTION 'PERIOD_BEFORE_CUTOFF: يجب أن تبدأ فترة المستخلص بعد تاريخ القطع (%)' , v_contract.cutoff_date
      USING ERRCODE = '23514';
  END IF;

  SELECT COALESCE(MAX(ipc_number), 0) + 1 INTO v_next_num
  FROM public.subcontractor_ipcs
  WHERE contract_id = p_contract_id;

  BEGIN
    INSERT INTO public.subcontractor_ipcs (
      project_id, contract_id, ipc_number, period_from, period_to,
      vendor_tax_invoice_no, vendor_tax_invoice_date, status, created_by
    ) VALUES (
      v_contract.project_id, v_contract.id, v_next_num, p_period_from, p_period_to,
      NULLIF(btrim(COALESCE(p_vendor_tax_invoice_no, '')), ''),
      p_vendor_tax_invoice_date, 'draft', v_actor.actor_id
    )
    RETURNING * INTO v_ipc;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'OPEN_IPC_EXISTS: يوجد مستخلص مفتوح (مسودة أو مرسل) لهذا العقد بالفعل'
      USING ERRCODE = '23505';
  END;

  IF p_lines IS NOT NULL AND jsonb_typeof(p_lines) = 'array' THEN
    FOR v_elem IN SELECT elem FROM jsonb_array_elements(p_lines) AS elem LOOP
      v_scl_id := NULLIF(btrim(COALESCE(v_elem->>'contract_line_id', '')), '')::uuid;
      v_cum_qty := (v_elem->>'cumulative_qty')::numeric;

      SELECT * INTO v_scl
      FROM public.subcontractor_contract_lines
      WHERE id = v_scl_id AND contract_id = p_contract_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'INVALID_CONTRACT_LINE: بند العقد غير موجود' USING ERRCODE = '22023';
      END IF;
      IF v_cum_qty IS NULL OR v_cum_qty < 0 THEN
        RAISE EXCEPTION 'INVALID_QTY: الكمية التراكمية غير صالحة' USING ERRCODE = '22023';
      END IF;

      INSERT INTO public.subcontractor_ipc_lines (
        ipc_id, contract_line_id, boq_line_uid, unit_rate_sar, cumulative_qty,
        reduction_reason
      ) VALUES (
        v_ipc.id, v_scl.id, v_scl.boq_line_uid, v_scl.unit_rate_sar, v_cum_qty,
        NULLIF(btrim(COALESCE(v_elem->>'reduction_reason', '')), '')
      );
    END LOOP;
  END IF;

  IF p_deductions IS NOT NULL AND jsonb_typeof(p_deductions) = 'array' THEN
    FOR v_elem IN SELECT elem FROM jsonb_array_elements(p_deductions) AS elem LOOP
      v_ded_type := lower(btrim(COALESCE(v_elem->>'deduction_type', '')));
      v_ded_amt := round((v_elem->>'amount_sar')::numeric, 2);
      v_ded_reason := NULLIF(btrim(COALESCE(v_elem->>'reason', '')), '');
      v_ded_red := CASE
        WHEN v_ded_type = 'price_reduction' THEN true
        ELSE COALESCE((v_elem->>'reduces_cost')::boolean, false)
      END;

      IF v_ded_type NOT IN ('price_reduction', 'contra_charge', 'penalty', 'other')
         OR v_ded_amt IS NULL OR v_ded_amt <= 0 OR v_ded_reason IS NULL THEN
        RAISE EXCEPTION 'INVALID_DEDUCTION: بيانات الاستقطاع غير صالحة' USING ERRCODE = '22023';
      END IF;

      INSERT INTO public.subcontractor_ipc_deductions (
        ipc_id, deduction_type, amount_sar, reason, reduces_cost
      ) VALUES (
        v_ipc.id, v_ded_type, v_ded_amt, v_ded_reason, v_ded_red
      );
    END LOOP;
  END IF;

  v_result := app_private.recalculate_subcontractor_ipc(v_ipc.id);

  PERFORM app_private.write_audit_log(
    'subcontractor_ipcs', v_ipc.id, 'subcontractor_ipc_created',
    v_actor.actor_id, v_actor.actor_role, NULL, v_result, NULL
  );

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.create_subcontractor_ipc(uuid, date, date, jsonb, jsonb, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_subcontractor_ipc(uuid, date, date, jsonb, jsonb, text, date) TO authenticated;

CREATE OR REPLACE FUNCTION public.submit_subcontractor_ipc(
  p_ipc_id uuid,
  p_expected_status text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.subcontractor_ipcs%ROWTYPE;
  v_new public.subcontractor_ipcs%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  SELECT * INTO v_old FROM public.subcontractor_ipcs WHERE id = p_ipc_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: مستخلص مقاول الباطن غير موجود' USING ERRCODE = 'P0002';
  END IF;
  PERFORM 1 FROM public.subcontractor_contracts WHERE id = v_old.contract_id FOR UPDATE;
  SELECT * INTO v_old FROM public.subcontractor_ipcs WHERE id = p_ipc_id FOR UPDATE;

  IF v_old.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة المستخلص' USING ERRCODE = '40001';
  END IF;
  IF v_old.status <> 'draft' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن إرسال المستخلص إلا من حالة draft' USING ERRCODE = '23514';
  END IF;

  PERFORM app_private.recalculate_subcontractor_ipc(p_ipc_id);

  UPDATE public.subcontractor_ipcs
  SET status = 'submitted', submitted_by = v_actor.actor_id
  WHERE id = p_ipc_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'subcontractor_ipcs', v_new.id, 'subcontractor_ipc_submitted',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), NULL
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.submit_subcontractor_ipc(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_subcontractor_ipc(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.approve_subcontractor_ipc(
  p_ipc_id uuid,
  p_expected_status text,
  p_duplicate_ack_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.subcontractor_ipcs%ROWTYPE;
  v_new public.subcontractor_ipcs%ROWTYPE;
  v_contract public.subcontractor_contracts%ROWTYPE;
  v_dup_ack text := NULLIF(btrim(COALESCE(p_duplicate_ack_reason, '')), '');
  v_dup_count bigint := 0;
  v_admin_self boolean := false;
  v_total_red numeric(14,2) := 0;
  v_total_gross numeric(14,2) := 0;
  v_row record;
  v_alloc_rows jsonb := '[]'::jsonb;
  v_rem numeric(14,2);
  v_largest_boq uuid;
  v_largest_gross numeric(14,2) := -1;
  v_sum_alloc numeric(14,2) := 0;
  v_item jsonb;
  v_cost_amt numeric(14,2);
  v_sum_posted numeric(14,2) := 0;
  v_posted_cnt integer := 0;
  v_grp_boq_id uuid;
  v_grp_gross numeric(14,2);
  v_grp_red numeric(14,2);
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm']);

  SELECT * INTO v_old FROM public.subcontractor_ipcs WHERE id = p_ipc_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: مستخلص مقاول الباطن غير موجود' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_contract
  FROM public.subcontractor_contracts
  WHERE id = v_old.contract_id
  FOR UPDATE;

  SELECT * INTO v_old FROM public.subcontractor_ipcs WHERE id = p_ipc_id FOR UPDATE;

  IF v_old.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة المستخلص' USING ERRCODE = '40001';
  END IF;
  IF v_old.status <> 'submitted' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن اعتماد المستخلص إلا من حالة submitted' USING ERRCODE = '23514';
  END IF;

  IF v_old.created_by = v_actor.actor_id OR v_old.submitted_by = v_actor.actor_id THEN
    IF v_actor.actor_role <> 'admin' THEN
      RAISE EXCEPTION 'SELF_APPROVAL_FORBIDDEN: لا يمكن لمنشئ أو مرسل المستخلص اعتماده' USING ERRCODE = '42501';
    END IF;
    v_admin_self := true;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.attachments AS a
    WHERE a.entity_type = 'subcontractor_ipc'
      AND a.entity_id = p_ipc_id
      AND a.category = 'measurement_sheet'
      AND a.status = 'ready'
      AND a.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'IPC_EVIDENCE_REQUIRED: يتطلب اعتماد مستخلص مقاول الباطن وجود كشف حصر كميات (measurement_sheet) معتمد'
      USING ERRCODE = '23514';
  END IF;

  -- Recompute math & ceilings fresh under contract row lock
  PERFORM app_private.recalculate_subcontractor_ipc(p_ipc_id);
  SELECT * INTO v_old FROM public.subcontractor_ipcs WHERE id = p_ipc_id;

  -- Resolve boq_line_uid -> latest BOQ version & group by boq_item_id
  CREATE TEMP TABLE IF NOT EXISTS _tmp_sc_ipc_groups (
    boq_item_id uuid NOT NULL,
    group_gross numeric(14,2) NOT NULL,
    alloc_red numeric(14,2) NOT NULL DEFAULT 0
  ) ON COMMIT DROP;
  TRUNCATE TABLE _tmp_sc_ipc_groups;

  -- Verify every positive line resolves to the latest BOQ version
  FOR v_row IN
    SELECT sil.boq_line_uid, sil.current_gross_sar
    FROM public.subcontractor_ipc_lines AS sil
    WHERE sil.ipc_id = p_ipc_id
      AND sil.current_gross_sar > 0
  LOOP
    SELECT b.id INTO v_grp_boq_id
    FROM public.boq_items AS b
    WHERE b.project_id = v_contract.project_id
      AND b.line_uid = v_row.boq_line_uid
    ORDER BY b.version_number DESC
    LIMIT 1;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'BOQ_LINE_NOT_IN_LATEST_VERSION: بند جدول الكميات غير موجود في أحدث إصدار'
        USING ERRCODE = '23503';
    END IF;
  END LOOP;

  -- Group by resolved boq_item_id (multiple subcontract lines may share one BOQ line)
  INSERT INTO _tmp_sc_ipc_groups (boq_item_id, group_gross, alloc_red)
  SELECT
    (
      SELECT b.id
      FROM public.boq_items AS b
      WHERE b.project_id = v_contract.project_id
        AND b.line_uid = sil.boq_line_uid
      ORDER BY b.version_number DESC
      LIMIT 1
    ) AS boq_item_id,
    round(SUM(sil.current_gross_sar), 2) AS group_gross,
    0::numeric(14,2)
  FROM public.subcontractor_ipc_lines AS sil
  WHERE sil.ipc_id = p_ipc_id
    AND sil.current_gross_sar > 0
  GROUP BY 1
  HAVING round(SUM(sil.current_gross_sar), 2) > 0;

  SELECT COALESCE(SUM(group_gross), 0) INTO v_total_gross FROM _tmp_sc_ipc_groups;
  v_total_red := v_old.price_reductions_sar + v_old.other_reduces_cost_sar;

  IF v_total_gross > 0 AND v_total_red > 0 THEN
    UPDATE _tmp_sc_ipc_groups
    SET alloc_red = round(v_total_red * group_gross / v_total_gross, 2);

    SELECT COALESCE(SUM(alloc_red), 0) INTO v_sum_alloc FROM _tmp_sc_ipc_groups;
    v_rem := v_total_red - v_sum_alloc;

    IF v_rem <> 0 THEN
      -- Remainder goes to largest row; tie-break: lowest boq_item_id
      SELECT boq_item_id INTO v_largest_boq
      FROM _tmp_sc_ipc_groups
      ORDER BY group_gross DESC, boq_item_id ASC
      LIMIT 1;

      UPDATE _tmp_sc_ipc_groups
      SET alloc_red = alloc_red + v_rem
      WHERE boq_item_id = v_largest_boq;
    END IF;
  END IF;

  -- Manual duplicate guard (same project, manual non-reversed rows within 60 days of period_to)
  SELECT COUNT(*) INTO v_dup_count
  FROM public.actual_costs AS ac
  WHERE ac.project_id = v_old.project_id
    AND ac.source_payroll_sheet_id IS NULL
    AND ac.source_supplier_invoice_id IS NULL
    AND ac.source_subcontractor_ipc_id IS NULL
    AND ac.is_reversal = false
    AND ac.status = 'approved'::public.approval_status
    AND ac.cost_date BETWEEN (v_old.period_to - 60) AND (v_old.period_to + 60)
    AND (
      (v_old.vendor_tax_invoice_no IS NOT NULL AND ac.reference_no IS NOT NULL
        AND lower(btrim(ac.reference_no)) = lower(btrim(v_old.vendor_tax_invoice_no)))
      OR (ac.reference_no IS NOT NULL
        AND lower(btrim(ac.reference_no)) = lower(format('%s-IPC-%s', v_contract.contract_no, lpad(v_old.ipc_number::text, 2, '0'))))
      OR ac.amount = v_old.cost_posted_sar
      OR ac.amount = v_old.net_payable_sar
      OR EXISTS (
        SELECT 1 FROM _tmp_sc_ipc_groups AS g
        WHERE round(g.group_gross - g.alloc_red, 2) = ac.amount
      )
    );

  IF v_dup_count > 0 AND v_dup_ack IS NULL THEN
    RAISE EXCEPTION 'MANUAL_DUPLICATE_SUSPECTED: تم العثور على تكلفة فعلية يدوية مطابقة (% سجل) خلال 60 يوماً؛ يلزم تأكيد عدم التكرار مع ذكر السبب', v_dup_count
      USING ERRCODE = '23505';
  END IF;

  -- Approve header
  UPDATE public.subcontractor_ipcs
  SET
    status = 'approved',
    duplicate_ack_reason = CASE WHEN v_dup_count > 0 THEN v_dup_ack ELSE duplicate_ack_reason END,
    duplicate_ack_by = CASE WHEN v_dup_count > 0 THEN v_actor.actor_id ELSE duplicate_ack_by END,
    approved_by = v_actor.actor_id,
    approved_at = now()
  WHERE id = p_ipc_id
  RETURNING * INTO v_new;

  -- Post grouped actual_costs rows (skip zero rows)
  FOR v_grp_boq_id, v_grp_gross, v_grp_red IN
    SELECT boq_item_id, group_gross, alloc_red
    FROM _tmp_sc_ipc_groups
    ORDER BY boq_item_id ASC
  LOOP
    v_cost_amt := round(v_grp_gross - v_grp_red, 2);
    IF v_cost_amt = 0 THEN
      CONTINUE;
    END IF;
    v_posted_cnt := v_posted_cnt + 1;
    v_sum_posted := v_sum_posted + v_cost_amt;

    INSERT INTO public.actual_costs (
      project_id,
      boq_item_id,
      cost_date,
      category,
      description,
      amount,
      reference_no,
      is_accrued,
      is_installed,
      status,
      payment_source,
      vat_mode,
      vat_pct,
      vat_amount,
      gross_amount,
      created_by,
      approved_by,
      source_subcontractor_ipc_id,
      is_reversal
    ) VALUES (
      v_new.project_id,
      v_grp_boq_id,
      v_new.period_to,
      'subcontractor'::public.cost_category,
      format('مستخلص مقاول باطن معتمد %s - IPC #%s', v_contract.contract_no, v_new.ipc_number),
      v_cost_amt,
      format('SCIPC-%s-%s', left(v_new.id::text, 8), v_posted_cnt),
      true,
      true,
      'approved'::public.approval_status,
      'company_account',
      'exempt',
      0,
      0,
      v_cost_amt,
      v_actor.actor_id,
      v_actor.actor_id,
      v_new.id,
      false
    )
    ON CONFLICT (source_subcontractor_ipc_id, boq_item_id, category)
      WHERE source_subcontractor_ipc_id IS NOT NULL AND reversal_of_id IS NULL
    DO NOTHING;
  END LOOP;

  IF v_sum_posted <> v_new.cost_posted_sar THEN
    RAISE EXCEPTION 'COST_POST_SUM_MISMATCH: مجموع قيود التكلفة (%) لا يساوي صافي تكلفة المستخلص (%)' ,
      v_sum_posted, v_new.cost_posted_sar
      USING ERRCODE = '23514';
  END IF;

  PERFORM app_private.write_audit_log(
    'subcontractor_ipcs', v_new.id, 'subcontractor_ipc_approved',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old),
    to_jsonb(v_new) || jsonb_build_object(
      'admin_self_approval', v_admin_self,
      'posted_cost_rows', v_posted_cnt,
      'posted_cost_total_sar', v_sum_posted
    ),
    v_dup_ack
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.approve_subcontractor_ipc(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_subcontractor_ipc(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.reject_subcontractor_ipc(
  p_ipc_id uuid,
  p_expected_status text,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_old public.subcontractor_ipcs%ROWTYPE;
  v_new public.subcontractor_ipcs%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm']);

  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED: سبب الرفض مطلوب' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old FROM public.subcontractor_ipcs WHERE id = p_ipc_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: مستخلص مقاول الباطن غير موجود' USING ERRCODE = 'P0002';
  END IF;
  PERFORM 1 FROM public.subcontractor_contracts WHERE id = v_old.contract_id FOR UPDATE;
  SELECT * INTO v_old FROM public.subcontractor_ipcs WHERE id = p_ipc_id FOR UPDATE;

  IF v_old.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة المستخلص' USING ERRCODE = '40001';
  END IF;
  IF v_old.status <> 'submitted' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن رفض المستخلص إلا من حالة submitted' USING ERRCODE = '23514';
  END IF;

  UPDATE public.subcontractor_ipcs
  SET status = 'rejected', rejection_reason = v_reason
  WHERE id = p_ipc_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'subcontractor_ipcs', v_new.id, 'subcontractor_ipc_rejected',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), v_reason
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.reject_subcontractor_ipc(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reject_subcontractor_ipc(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.mark_subcontractor_ipc_paid(
  p_ipc_id uuid,
  p_expected_status text,
  p_paid_date date,
  p_payment_ref text,
  p_vendor_tax_invoice_no text DEFAULT NULL,
  p_vendor_tax_invoice_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_ref text := NULLIF(btrim(COALESCE(p_payment_ref, '')), '');
  v_tax_inv text := NULLIF(btrim(COALESCE(p_vendor_tax_invoice_no, '')), '');
  v_old public.subcontractor_ipcs%ROWTYPE;
  v_new public.subcontractor_ipcs%ROWTYPE;
  v_contract public.subcontractor_contracts%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'finance']);

  IF p_paid_date IS NULL OR v_ref IS NULL THEN
    RAISE EXCEPTION 'PAYMENT_INFO_REQUIRED: تاريخ الدفع ومرجع السداد مطلوبان' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old FROM public.subcontractor_ipcs WHERE id = p_ipc_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: مستخلص مقاول الباطن غير موجود' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO v_contract FROM public.subcontractor_contracts WHERE id = v_old.contract_id FOR UPDATE;
  SELECT * INTO v_old FROM public.subcontractor_ipcs WHERE id = p_ipc_id FOR UPDATE;

  IF v_old.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة المستخلص' USING ERRCODE = '40001';
  END IF;
  IF v_old.status <> 'approved' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن تسجيل الدفع إلا لمستخلص معتمد' USING ERRCODE = '23514';
  END IF;

  v_tax_inv := COALESCE(v_tax_inv, v_old.vendor_tax_invoice_no);
  IF v_contract.vat_pct > 0 AND v_tax_inv IS NULL THEN
    RAISE EXCEPTION 'TAX_INVOICE_REQUIRED: رقم الفاتورة الضريبية مطلوب عند وجود ضريبة قيمة مضافة'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.subcontractor_ipcs
  SET
    status = 'paid',
    paid_by = v_actor.actor_id,
    paid_at = now(),
    paid_date = p_paid_date,
    payment_ref = v_ref,
    vendor_tax_invoice_no = v_tax_inv,
    vendor_tax_invoice_date = COALESCE(p_vendor_tax_invoice_date, v_old.vendor_tax_invoice_date)
  WHERE id = p_ipc_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'subcontractor_ipcs', v_new.id, 'subcontractor_ipc_paid',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), v_ref
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.mark_subcontractor_ipc_paid(uuid, text, date, text, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_subcontractor_ipc_paid(uuid, text, date, text, text, date) TO authenticated;

CREATE OR REPLACE FUNCTION public.void_subcontractor_ipc(
  p_ipc_id uuid,
  p_expected_status text,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_old public.subcontractor_ipcs%ROWTYPE;
  v_new public.subcontractor_ipcs%ROWTYPE;
  v_latest_num integer;
  v_fin record;
  v_orig public.actual_costs%ROWTYPE;
  v_rev_cnt integer := 0;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm']);

  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED: سبب الإلغاء العكسي مطلوب' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old FROM public.subcontractor_ipcs WHERE id = p_ipc_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: مستخلص مقاول الباطن غير موجود' USING ERRCODE = 'P0002';
  END IF;
  PERFORM 1 FROM public.subcontractor_contracts WHERE id = v_old.contract_id FOR UPDATE;
  SELECT * INTO v_old FROM public.subcontractor_ipcs WHERE id = p_ipc_id FOR UPDATE;

  IF v_old.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة المستخلص' USING ERRCODE = '40001';
  END IF;
  IF v_old.status = 'paid' THEN
    RAISE EXCEPTION 'CANNOT_VOID_PAID_IPC: لا يمكن إلغاء مستخلص تم دفعه' USING ERRCODE = '23514';
  END IF;
  IF v_old.status <> 'approved' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن إلغاء إلا مستخلص معتمد غير مدفوع' USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.subcontractor_ipcs
    WHERE contract_id = v_old.contract_id AND status IN ('draft', 'submitted')
  ) THEN
    RAISE EXCEPTION 'OPEN_IPC_EXISTS: لا يمكن إلغاء المستخلص لوجود مستخلص مفتوح على نفس العقد'
      USING ERRCODE = '23514';
  END IF;

  SELECT MAX(ipc_number) INTO v_latest_num
  FROM public.subcontractor_ipcs
  WHERE contract_id = v_old.contract_id AND status IN ('approved', 'paid');

  IF v_old.ipc_number IS DISTINCT FROM v_latest_num THEN
    RAISE EXCEPTION 'NOT_LATEST_IPC: يمكن إلغاء أحدث مستخلص معتمد فقط على العقد'
      USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_fin FROM app_private.get_subcontract_financial_state(v_old.contract_id);
  IF (v_fin.total_retention_held_sar - v_old.retention_deduction_sar) < v_fin.total_retention_released_sar THEN
    RAISE EXCEPTION 'RETENTION_ALREADY_RELEASED: لا يمكن إلغاء المستخلص لأن جزءاً من الضمان المحتجز تم صرفه'
      USING ERRCODE = '23514';
  END IF;

  FOR v_orig IN
    SELECT * FROM public.actual_costs
    WHERE source_subcontractor_ipc_id = p_ipc_id
      AND reversal_of_id IS NULL
    ORDER BY id ASC
  LOOP
    v_rev_cnt := v_rev_cnt + 1;
    INSERT INTO public.actual_costs (
      project_id, boq_item_id, cost_date, category, description, amount,
      reference_no, is_accrued, is_installed, status, payment_source,
      vat_mode, vat_pct, vat_amount, gross_amount, created_by, approved_by,
      source_subcontractor_ipc_id, is_reversal, reversal_of_id
    ) VALUES (
      v_orig.project_id, v_orig.boq_item_id, app_private.riyadh_today(),
      v_orig.category, format('قيد عكسي لإلغاء مستخلص باطن #%s — %s', v_old.ipc_number, v_reason),
      -v_orig.amount, format('REV-SCIPC-%s-%s', left(v_old.id::text, 8), v_rev_cnt),
      true, true, 'approved'::public.approval_status, v_orig.payment_source,
      'exempt', 0, 0, -v_orig.amount, v_actor.actor_id, v_actor.actor_id,
      v_old.id, true, v_orig.id
    )
    ON CONFLICT (reversal_of_id) WHERE reversal_of_id IS NOT NULL DO NOTHING;
  END LOOP;

  UPDATE public.subcontractor_ipcs
  SET status = 'voided', void_reason = v_reason, voided_by = v_actor.actor_id, voided_at = now()
  WHERE id = p_ipc_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'subcontractor_ipcs', v_new.id, 'subcontractor_ipc_voided',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old),
    to_jsonb(v_new) || jsonb_build_object('reversed_cost_rows', v_rev_cnt), v_reason
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.void_subcontractor_ipc(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.void_subcontractor_ipc(uuid, text, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 13. Retention Release RPC (NEVER posts actual_costs)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.release_subcontractor_retention(
  p_contract_id uuid,
  p_amount_sar numeric,
  p_release_date date,
  p_reason text,
  p_payment_ref text DEFAULT NULL,
  p_idempotency_key uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_contract public.subcontractor_contracts%ROWTYPE;
  v_existing public.subcontractor_retention_releases%ROWTYPE;
  v_fin record;
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_amt numeric(14,2) := round(COALESCE(p_amount_sar, 0), 2);
  v_rel public.subcontractor_retention_releases%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'finance']);

  IF v_amt <= 0 OR p_release_date IS NULL OR v_reason IS NULL THEN
    RAISE EXCEPTION 'INVALID_RETENTION_RELEASE: المبلغ (> 0) والتاريخ والسبب مطلوبة' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_contract FROM public.subcontractor_contracts WHERE id = p_contract_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: عقد الباطن غير موجود' USING ERRCODE = 'P0002';
  END IF;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.subcontractor_retention_releases
    WHERE created_by = v_actor.actor_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      RETURN to_jsonb(v_existing);
    END IF;
  END IF;

  SELECT * INTO v_fin FROM app_private.get_subcontract_financial_state(p_contract_id);
  IF v_amt > v_fin.available_retention_sar THEN
    RAISE EXCEPTION 'RETENTION_EXCEEDS_HELD: مبلغ الإفراج (%) يتجاوز الرصيد المحتجز المتاح (%)' ,
      v_amt, v_fin.available_retention_sar
      USING ERRCODE = '23514';
  END IF;

  INSERT INTO public.subcontractor_retention_releases (
    project_id, contract_id, amount_sar, release_date, reason,
    payment_ref, idempotency_key, created_by, approved_by
  ) VALUES (
    v_contract.project_id, v_contract.id, v_amt, p_release_date, v_reason,
    NULLIF(btrim(COALESCE(p_payment_ref, '')), ''), p_idempotency_key, v_actor.actor_id, v_actor.actor_id
  )
  RETURNING * INTO v_rel;

  PERFORM app_private.write_audit_log(
    'subcontractor_retention_releases', v_rel.id, 'subcontractor_retention_released',
    v_actor.actor_id, v_actor.actor_role, NULL, to_jsonb(v_rel), v_reason
  );

  RETURN to_jsonb(v_rel);
END;
$$;

REVOKE ALL ON FUNCTION public.release_subcontractor_retention(uuid, numeric, date, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.release_subcontractor_retention(uuid, numeric, date, text, text, uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 14. Read-Only Comparison View: Subcontractor vs Client Certified IPC Qty
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_subcontractor_vs_client_ipc_comparison
WITH (security_invoker = true) AS
WITH sub_agg AS (
  SELECT
    sc.project_id,
    scl.boq_line_uid,
    MAX(scl.unit) AS subcontractor_unit,
    SUM(
      COALESCE((
        SELECT sil.cumulative_qty
        FROM public.subcontractor_ipc_lines AS sil
        JOIN public.subcontractor_ipcs AS si ON si.id = sil.ipc_id
        WHERE sil.contract_line_id = scl.id
          AND si.status IN ('approved', 'paid')
        ORDER BY si.ipc_number DESC
        LIMIT 1
      ), scl.opening_certified_qty)
    )::numeric(14,4) AS subcontractor_certified_qty
  FROM public.subcontractor_contract_lines AS scl
  JOIN public.subcontractor_contracts AS sc ON sc.id = scl.contract_id
  WHERE sc.status IN ('active', 'completed')
  GROUP BY sc.project_id, scl.boq_line_uid
),
client_agg AS (
  SELECT
    ic.project_id,
    ili.boq_line_uid,
    COALESCE(SUM(ili.current_qty), 0)::numeric(14,4) AS client_certified_qty
  FROM public.ipc_line_items AS ili
  JOIN public.ipc_certificates AS ic ON ic.id = ili.ipc_id
  WHERE ic.status IN ('approved', 'paid')
  GROUP BY ic.project_id, ili.boq_line_uid
),
latest_boq AS (
  SELECT DISTINCT ON (b.project_id, b.line_uid)
    b.project_id,
    b.line_uid AS boq_line_uid,
    b.item_code,
    b.title,
    b.unit AS boq_unit,
    b.contract_qty AS boq_qty
  FROM public.boq_items AS b
  ORDER BY b.project_id, b.line_uid, b.version_number DESC
)
SELECT
  s.project_id,
  s.boq_line_uid,
  lb.item_code,
  lb.title,
  lb.boq_qty,
  s.subcontractor_unit,
  lb.boq_unit AS client_unit,
  s.subcontractor_certified_qty,
  COALESCE(c.client_certified_qty, 0)::numeric(14,4) AS client_certified_qty,
  (lower(btrim(COALESCE(s.subcontractor_unit, ''))) <> lower(btrim(COALESCE(lb.boq_unit, '')))) AS unit_mismatch,
  (
    lower(btrim(COALESCE(s.subcontractor_unit, ''))) = lower(btrim(COALESCE(lb.boq_unit, '')))
    AND s.subcontractor_certified_qty > COALESCE(c.client_certified_qty, 0)
  ) AS subcontractor_exceeds_client
FROM sub_agg AS s
LEFT JOIN client_agg AS c
  ON c.project_id = s.project_id AND c.boq_line_uid = s.boq_line_uid
LEFT JOIN latest_boq AS lb
  ON lb.project_id = s.project_id AND lb.boq_line_uid = s.boq_line_uid
WHERE app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement']);

ALTER VIEW public.v_subcontractor_vs_client_ipc_comparison SET (security_invoker = true);
REVOKE ALL ON public.v_subcontractor_vs_client_ipc_comparison FROM PUBLIC, anon;
GRANT SELECT ON public.v_subcontractor_vs_client_ipc_comparison TO authenticated;

COMMIT;
