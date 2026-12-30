-- ============================================================================
-- Migration: 20261229000017_guarantees_insurance.sql
-- Project:   Construction Orbits (كونستراكشن أوربتس)
-- Phase:     Phase 9C — Bank Guarantees & Insurance Policies (v2)
--
-- Non-destructive & reversible.
-- See supabase/rollbacks/20261229000017_guarantees_insurance_rollback.sql
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Table: public.project_guarantees_insurances
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.project_guarantees_insurances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  record_type text NOT NULL CHECK (record_type IN ('bank_guarantee', 'insurance')),
  category text NOT NULL,
  direction text NULL CHECK (
    direction IS NULL OR direction IN ('issued_to_client', 'received_from_subcontractor')
  ),
  project_id uuid NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  subcontract_id uuid NULL REFERENCES public.subcontractor_contracts(id) ON DELETE RESTRICT,
  counterparty_name text NULL CHECK (
    counterparty_name IS NULL OR char_length(btrim(counterparty_name)) <= 200
  ),
  reference_no text NOT NULL CHECK (
    char_length(btrim(reference_no)) > 0 AND char_length(reference_no) <= 120
  ),
  reference_no_norm text GENERATED ALWAYS AS (
    upper(regexp_replace(reference_no, '\s+', '', 'g'))
  ) STORED NOT NULL,
  issuing_institution text NOT NULL CHECK (
    char_length(btrim(issuing_institution)) > 0 AND char_length(issuing_institution) <= 200
  ),
  issuing_institution_norm text GENERATED ALWAYS AS (
    upper(regexp_replace(btrim(issuing_institution), '\s+', '', 'g'))
  ) STORED NOT NULL,
  amount_sar numeric(18,2) NOT NULL CHECK (amount_sar > 0),
  premium_sar numeric(18,2) NULL CHECK (premium_sar IS NULL OR premium_sar >= 0),
  issue_date date NOT NULL,
  expiry_date date NOT NULL CHECK (expiry_date >= issue_date),
  status text NOT NULL DEFAULT 'active' CHECK (
    status IN ('active', 'released', 'claimed', 'cancelled', 'superseded')
  ),
  replaces_id uuid NULL REFERENCES public.project_guarantees_insurances(id) ON DELETE RESTRICT,
  claimed_amount_sar numeric(18,2) NULL CHECK (claimed_amount_sar IS NULL OR claimed_amount_sar > 0),
  closed_at timestamptz NULL,
  closed_by uuid NULL,
  close_reason text NULL CHECK (close_reason IS NULL OR char_length(close_reason) <= 1000),
  notes text NULL CHECK (notes IS NULL OR char_length(notes) <= 2000),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT pgi_category_by_type_chk CHECK (
    (record_type = 'bank_guarantee' AND category IN ('bid_bond', 'performance_bond', 'advance_payment', 'retention'))
    OR (record_type = 'insurance' AND category IN ('car', 'workers_comp', 'general_liability', 'other'))
  ),
  CONSTRAINT pgi_direction_by_type_chk CHECK (
    (record_type = 'bank_guarantee' AND direction IS NOT NULL)
    OR (record_type = 'insurance' AND direction IS NULL)
  ),
  CONSTRAINT pgi_company_level_insurance_only_chk CHECK (
    project_id IS NOT NULL OR record_type = 'insurance'
  ),
  CONSTRAINT pgi_subcontract_direction_chk CHECK (
    subcontract_id IS NULL OR direction = 'received_from_subcontractor'
  ),
  CONSTRAINT pgi_counterparty_required_for_bg_chk CHECK (
    record_type <> 'bank_guarantee'
    OR (counterparty_name IS NOT NULL AND char_length(btrim(counterparty_name)) > 0)
  ),
  CONSTRAINT pgi_premium_insurance_only_chk CHECK (
    premium_sar IS NULL OR record_type = 'insurance'
  ),
  CONSTRAINT pgi_claim_amount_chk CHECK (
    (status = 'claimed' AND claimed_amount_sar IS NOT NULL AND claimed_amount_sar <= amount_sar)
    OR (status <> 'claimed' AND claimed_amount_sar IS NULL)
  ),
  CONSTRAINT pgi_closed_fields_chk CHECK (
    (status = 'active' AND closed_at IS NULL AND closed_by IS NULL AND close_reason IS NULL)
    OR (status <> 'active' AND closed_at IS NOT NULL AND closed_by IS NOT NULL AND close_reason IS NOT NULL AND char_length(btrim(close_reason)) > 0)
  )
);

-- Company-wide uniqueness across all projects & company level (except cancelled)
CREATE UNIQUE INDEX IF NOT EXISTS uq_pgi_bank_ref_active
  ON public.project_guarantees_insurances (issuing_institution_norm, reference_no_norm)
  WHERE status <> 'cancelled';

CREATE INDEX IF NOT EXISTS idx_pgi_project_status_expiry
  ON public.project_guarantees_insurances (project_id, status, expiry_date);

CREATE INDEX IF NOT EXISTS idx_pgi_active_expiry
  ON public.project_guarantees_insurances (expiry_date)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_pgi_subcontract_id
  ON public.project_guarantees_insurances (subcontract_id)
  WHERE subcontract_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_pgi_updated_at ON public.project_guarantees_insurances;
CREATE TRIGGER trg_pgi_updated_at
  BEFORE UPDATE ON public.project_guarantees_insurances
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_set_updated_at();

-- ----------------------------------------------------------------------------
-- 2. Table: public.guarantee_extensions (Strictly Immutable History)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.guarantee_extensions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guarantee_id uuid NOT NULL REFERENCES public.project_guarantees_insurances(id) ON DELETE RESTRICT,
  event_type text NOT NULL CHECK (event_type IN ('extension', 'amount_change')),
  old_expiry_date date NOT NULL,
  new_expiry_date date NOT NULL,
  old_amount_sar numeric(18,2) NOT NULL,
  new_amount_sar numeric(18,2) NOT NULL,
  reason text NOT NULL CHECK (char_length(btrim(reason)) > 0 AND char_length(reason) <= 1000),
  actor_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_guarantee_extensions_guarantee_id
  ON public.guarantee_extensions (guarantee_id, created_at DESC);

CREATE OR REPLACE FUNCTION app_private.tg_guarantee_extensions_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'IMMUTABLE_HISTORY: سجل تمديدات وتعديلات الضمانات للإضافة فقط ولا يمكن تعديله أو حذفه'
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_guarantee_extensions_no_upd_del ON public.guarantee_extensions;
CREATE TRIGGER trg_guarantee_extensions_no_upd_del
  BEFORE UPDATE OR DELETE ON public.guarantee_extensions
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_guarantee_extensions_immutable();

DROP TRIGGER IF EXISTS trg_guarantee_extensions_no_truncate ON public.guarantee_extensions;
CREATE TRIGGER trg_guarantee_extensions_no_truncate
  BEFORE TRUNCATE ON public.guarantee_extensions
  FOR EACH STATEMENT
  EXECUTE FUNCTION app_private.tg_guarantee_extensions_immutable();

-- ----------------------------------------------------------------------------
-- 3. RLS & Privilege Hardening (ZERO site_engineer access; RPC-only writes)
-- ----------------------------------------------------------------------------
ALTER TABLE public.project_guarantees_insurances ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.project_guarantees_insurances FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.project_guarantees_insurances FROM authenticated;
GRANT SELECT ON TABLE public.project_guarantees_insurances TO authenticated;

DROP POLICY IF EXISTS coc_pgi_select ON public.project_guarantees_insurances;
CREATE POLICY coc_pgi_select
  ON public.project_guarantees_insurances
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
  );

ALTER TABLE public.guarantee_extensions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.guarantee_extensions FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.guarantee_extensions FROM authenticated;
GRANT SELECT ON TABLE public.guarantee_extensions TO authenticated;

DROP POLICY IF EXISTS coc_guarantee_extensions_select ON public.guarantee_extensions;
CREATE POLICY coc_guarantee_extensions_select
  ON public.guarantee_extensions
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
  );

-- ----------------------------------------------------------------------------
-- 4. Attachments & Storage Helpers (Company-Level NULL project_id Support)
-- ----------------------------------------------------------------------------
ALTER TABLE public.attachments ALTER COLUMN project_id DROP NOT NULL;

ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_project_id_required_chk;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_project_id_required_chk CHECK (
    project_id IS NOT NULL OR entity_type = 'guarantee_insurance'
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
      'guarantee_insurance'
    )
  );

-- Parser accepts literal 'company' in segment 1 ONLY when segment 2 is 'guarantee_insurance'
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

  IF v_parts[2] NOT IN (
    'site_daily_log', 'actual_cost', 'change_order', 'ipc',
    'inspection_request', 'project_delay',
    'purchase_order', 'grn', 'supplier_invoice',
    'subcontractor_ipc', 'subcontract_variation',
    'guarantee_insurance'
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

  IF p_entity_type = 'guarantee_insurance' THEN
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
         'subcontractor_ipc', 'subcontract_variation', 'guarantee_insurance' THEN
      RETURN v_role IN ('admin', 'pm', 'tech_office', 'finance', 'procurement');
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
    WHEN 'actual_cost', 'ipc' THEN
      RETURN v_role IN ('admin', 'pm', 'tech_office', 'finance');
    WHEN 'change_order', 'subcontractor_ipc', 'subcontract_variation' THEN
      RETURN v_role IN ('admin', 'pm', 'tech_office');
    WHEN 'purchase_order' THEN
      RETURN v_role IN ('admin', 'pm', 'procurement');
    WHEN 'supplier_invoice' THEN
      RETURN v_role IN ('admin', 'pm', 'procurement', 'finance');
    WHEN 'guarantee_insurance' THEN
      -- Company-level (project_id IS NULL): admin, finance ONLY
      IF v_meta.project_id IS NULL THEN
        RETURN v_role IN ('admin', 'finance');
      END IF;
      -- Project-level: admin, pm, finance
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

-- Storage INSERT helper: NULL-safe match on guarantee_insurance; strict non-NULL for all other types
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

  IF v_intent.entity_type <> 'guarantee_insurance' AND v_intent.project_id IS NULL THEN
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
       'guarantee_insurance'
     ) THEN
    RAISE EXCEPTION 'INVALID_ENTITY_TYPE: نوع الكيان غير صالح' USING ERRCODE = '22023';
  END IF;

  IF p_entity_type IN ('subcontractor_ipc', 'subcontract_variation', 'guarantee_insurance')
     AND v_actor.actor_role = 'site_engineer' THEN
    RAISE EXCEPTION 'FORBIDDEN: غير مصرح لمهندس الموقع بالوصول لهذا المرفق'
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

  IF p_entity_type <> 'guarantee_insurance' AND v_meta.project_id IS NULL THEN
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

  v_prefix := CASE
    WHEN v_meta.project_id IS NULL THEN 'company'
    ELSE v_meta.project_id::text
  END;

  v_storage_path := format(
    '%s/%s/%s/%s.%s',
    v_prefix, p_entity_type, p_entity_id::text, gen_random_uuid()::text, v_ext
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
-- 5. RPCs for Guarantees & Insurance Lifecycle (NULL-safe Role Checks)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_guarantee_insurance(
  p_record_type text,
  p_category text,
  p_direction text,
  p_project_id uuid,
  p_subcontract_id uuid,
  p_counterparty_name text,
  p_reference_no text,
  p_issuing_institution text,
  p_amount_sar numeric,
  p_premium_sar numeric,
  p_issue_date date,
  p_expiry_date date,
  p_notes text DEFAULT NULL,
  p_replaces_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_role text;
  v_sc_proj uuid;
  v_old_rep public.project_guarantees_insurances%ROWTYPE;
  v_superseded public.project_guarantees_insurances%ROWTYPE;
  v_new public.project_guarantees_insurances%ROWTYPE;
BEGIN
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'finance']);
  v_role := v_actor.actor_role;

  IF p_project_id IS NULL THEN
    IF v_role IS NULL OR v_role NOT IN ('admin', 'finance') THEN
      RAISE EXCEPTION 'FORBIDDEN: إدارة وثائق التأمين على مستوى الشركة متاحة لمدير النظام والمالية فقط'
        USING ERRCODE = '42501';
    END IF;
    IF p_record_type <> 'insurance' THEN
      RAISE EXCEPTION 'COMPANY_LEVEL_INSURANCE_ONLY: الضمانات البنكية يجب أن تكون مرتبطة بمشروع'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF p_subcontract_id IS NOT NULL THEN
    IF p_direction IS DISTINCT FROM 'received_from_subcontractor' THEN
      RAISE EXCEPTION 'INVALID_SUBCONTRACT_LINK: ربط عقد الباطن متاح فقط للضمانات المستلمة من مقاول باطن'
        USING ERRCODE = '23514';
    END IF;
    SELECT sc.project_id INTO v_sc_proj
    FROM public.subcontractor_contracts AS sc
    WHERE sc.id = p_subcontract_id;
    IF NOT FOUND OR v_sc_proj IS DISTINCT FROM p_project_id THEN
      RAISE EXCEPTION 'PROJECT_MISMATCH: عقد الباطن لا ينتمي لنفس المشروع'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  IF p_replaces_id IS NOT NULL THEN
    SELECT * INTO v_old_rep
    FROM public.project_guarantees_insurances
    WHERE id = p_replaces_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'REPLACES_NOT_FOUND: السجل المراد استبداله غير موجود' USING ERRCODE = 'P0002';
    END IF;
    IF v_old_rep.project_id IS NULL AND (v_role IS NULL OR v_role NOT IN ('admin', 'finance')) THEN
      RAISE EXCEPTION 'FORBIDDEN: غير مصرح لك بتجديد وثيقة على مستوى الشركة' USING ERRCODE = '42501';
    END IF;
    IF v_old_rep.status <> 'active' THEN
      RAISE EXCEPTION 'INVALID_STATUS: لا يمكن استبدال إلا سجل نشط (active)' USING ERRCODE = '23514';
    END IF;
    IF v_old_rep.project_id IS DISTINCT FROM p_project_id
       OR v_old_rep.record_type IS DISTINCT FROM p_record_type
       OR v_old_rep.category IS DISTINCT FROM p_category
       OR v_old_rep.direction IS DISTINCT FROM p_direction THEN
      RAISE EXCEPTION 'REPLACE_MISMATCH: السجل الجديد يجب أن يطابق المشروع والنوع والتصنيف والاتجاه للسجل المستبدل'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  BEGIN
    INSERT INTO public.project_guarantees_insurances (
      record_type, category, direction, project_id, subcontract_id,
      counterparty_name, reference_no, issuing_institution,
      amount_sar, premium_sar, issue_date, expiry_date,
      status, replaces_id, notes, created_by
    ) VALUES (
      p_record_type, p_category, p_direction, p_project_id, p_subcontract_id,
      NULLIF(btrim(COALESCE(p_counterparty_name, '')), ''),
      btrim(COALESCE(p_reference_no, '')),
      btrim(COALESCE(p_issuing_institution, '')),
      round(p_amount_sar, 2),
      CASE WHEN p_premium_sar IS NULL THEN NULL ELSE round(p_premium_sar, 2) END,
      p_issue_date, p_expiry_date,
      'active', p_replaces_id,
      NULLIF(btrim(COALESCE(p_notes, '')), ''),
      v_actor.actor_id
    )
    RETURNING * INTO v_new;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'DUPLICATE_GUARANTEE_REF: رقم المرجع مسجل مسبقاً لنفس البنك أو شركة التأمين'
      USING ERRCODE = '23505';
  END;

  IF p_replaces_id IS NOT NULL THEN
    UPDATE public.project_guarantees_insurances
    SET
      status = 'superseded',
      closed_at = now(),
      closed_by = v_actor.actor_id,
      close_reason = format('Superseded by %s', v_new.reference_no)
    WHERE id = p_replaces_id
    RETURNING * INTO v_superseded;

    PERFORM app_private.write_audit_log(
      'project_guarantees_insurances', v_superseded.id, 'guarantee_superseded',
      v_actor.actor_id, v_role, to_jsonb(v_old_rep), to_jsonb(v_superseded),
      format('Superseded by %s', v_new.reference_no)
    );
  END IF;

  PERFORM app_private.write_audit_log(
    'project_guarantees_insurances', v_new.id, 'guarantee_created',
    v_actor.actor_id, v_role, NULL, to_jsonb(v_new), NULL
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.create_guarantee_insurance(text, text, text, uuid, uuid, text, text, text, numeric, numeric, date, date, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_guarantee_insurance(text, text, text, uuid, uuid, text, text, text, numeric, numeric, date, date, text, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_guarantee_insurance(
  p_id uuid,
  p_counterparty_name text,
  p_notes text,
  p_premium_sar numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.project_guarantees_insurances%ROWTYPE;
  v_new public.project_guarantees_insurances%ROWTYPE;
BEGIN
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'finance']);

  SELECT * INTO v_old
  FROM public.project_guarantees_insurances
  WHERE id = p_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: السجل غير موجود' USING ERRCODE = 'P0002';
  END IF;

  -- Check permission from STORED row
  IF v_old.project_id IS NULL AND (v_actor.actor_role IS NULL OR v_actor.actor_role NOT IN ('admin', 'finance')) THEN
    RAISE EXCEPTION 'FORBIDDEN: تعديل وثائق التأمين على مستوى الشركة متاح لمدير النظام والمالية فقط'
      USING ERRCODE = '42501';
  END IF;

  IF v_old.status <> 'active' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن تعديل سجل مغلق (%)' , v_old.status USING ERRCODE = '23514';
  END IF;

  UPDATE public.project_guarantees_insurances
  SET
    counterparty_name = CASE
      WHEN v_old.record_type = 'bank_guarantee'
        THEN COALESCE(NULLIF(btrim(COALESCE(p_counterparty_name, '')), ''), v_old.counterparty_name)
      ELSE NULLIF(btrim(COALESCE(p_counterparty_name, '')), '')
    END,
    notes = NULLIF(btrim(COALESCE(p_notes, '')), ''),
    premium_sar = CASE
      WHEN v_old.record_type = 'insurance' AND p_premium_sar IS NOT NULL THEN round(p_premium_sar, 2)
      WHEN v_old.record_type = 'insurance' AND p_premium_sar IS NULL THEN NULL
      ELSE NULL
    END
  WHERE id = p_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'project_guarantees_insurances', v_new.id, 'guarantee_updated',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), NULL
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.update_guarantee_insurance(uuid, text, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_guarantee_insurance(uuid, text, text, numeric) TO authenticated;

CREATE OR REPLACE FUNCTION public.extend_guarantee(
  p_id uuid,
  p_expected_expiry_date date,
  p_new_expiry_date date,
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
  v_old public.project_guarantees_insurances%ROWTYPE;
  v_new public.project_guarantees_insurances%ROWTYPE;
BEGIN
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'finance']);

  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED: سبب التمديد مطلوب' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old
  FROM public.project_guarantees_insurances
  WHERE id = p_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: السجل غير موجود' USING ERRCODE = 'P0002';
  END IF;

  IF v_old.project_id IS NULL AND (v_actor.actor_role IS NULL OR v_actor.actor_role NOT IN ('admin', 'finance')) THEN
    RAISE EXCEPTION 'FORBIDDEN: تمديد وثائق التأمين على مستوى الشركة متاح لمدير النظام والمالية فقط'
      USING ERRCODE = '42501';
  END IF;

  IF v_old.status <> 'active' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن تمديد إلا سجل نشط (active)' USING ERRCODE = '23514';
  END IF;

  IF v_old.expiry_date IS DISTINCT FROM p_expected_expiry_date THEN
    RAISE EXCEPTION 'STALE_STATE: تغير تاريخ الانتهاء الحالي؛ يرجى تحديث الصفحة والمحاولة مجدداً'
      USING ERRCODE = '40001';
  END IF;

  IF p_new_expiry_date IS NULL OR p_new_expiry_date <= v_old.expiry_date THEN
    RAISE EXCEPTION 'INVALID_EXPIRY_DATE: تاريخ الانتهاء الجديد يجب أن يكون بعد التاريخ الحالي'
      USING ERRCODE = '23514';
  END IF;

  UPDATE public.project_guarantees_insurances
  SET expiry_date = p_new_expiry_date
  WHERE id = p_id
  RETURNING * INTO v_new;

  INSERT INTO public.guarantee_extensions (
    guarantee_id, event_type, old_expiry_date, new_expiry_date,
    old_amount_sar, new_amount_sar, reason, actor_id
  ) VALUES (
    p_id, 'extension', v_old.expiry_date, v_new.expiry_date,
    v_old.amount_sar, v_new.amount_sar, v_reason, v_actor.actor_id
  );

  PERFORM app_private.write_audit_log(
    'project_guarantees_insurances', v_new.id, 'guarantee_extended',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), v_reason
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.extend_guarantee(uuid, date, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.extend_guarantee(uuid, date, date, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.adjust_guarantee_amount(
  p_id uuid,
  p_new_amount_sar numeric,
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
  v_old public.project_guarantees_insurances%ROWTYPE;
  v_new public.project_guarantees_insurances%ROWTYPE;
BEGIN
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'finance']);

  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED: سبب تعديل المبلغ مطلوب' USING ERRCODE = '22023';
  END IF;

  IF p_new_amount_sar IS NULL OR p_new_amount_sar <= 0 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT: المبلغ الجديد يجب أن يكون أكبر من صفر' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_old
  FROM public.project_guarantees_insurances
  WHERE id = p_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: السجل غير موجود' USING ERRCODE = 'P0002';
  END IF;

  IF v_old.project_id IS NULL AND (v_actor.actor_role IS NULL OR v_actor.actor_role NOT IN ('admin', 'finance')) THEN
    RAISE EXCEPTION 'FORBIDDEN: تعديل وثائق التأمين على مستوى الشركة متاح لمدير النظام والمالية فقط'
      USING ERRCODE = '42501';
  END IF;

  IF v_old.status <> 'active' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن تعديل مبلغ سجل مغلق' USING ERRCODE = '23514';
  END IF;

  UPDATE public.project_guarantees_insurances
  SET amount_sar = round(p_new_amount_sar, 2)
  WHERE id = p_id
  RETURNING * INTO v_new;

  INSERT INTO public.guarantee_extensions (
    guarantee_id, event_type, old_expiry_date, new_expiry_date,
    old_amount_sar, new_amount_sar, reason, actor_id
  ) VALUES (
    p_id, 'amount_change', v_old.expiry_date, v_new.expiry_date,
    v_old.amount_sar, v_new.amount_sar, v_reason, v_actor.actor_id
  );

  PERFORM app_private.write_audit_log(
    'project_guarantees_insurances', v_new.id, 'guarantee_amount_adjusted',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), v_reason
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.adjust_guarantee_amount(uuid, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.adjust_guarantee_amount(uuid, numeric, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.release_guarantee(
  p_id uuid,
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
  v_old public.project_guarantees_insurances%ROWTYPE;
  v_new public.project_guarantees_insurances%ROWTYPE;
BEGIN
  -- STRICTLY admin, finance ONLY at both project & company level (pm blocked!)
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'finance']);

  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED: سبب الإفراج عن الضمان مطلوب' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old
  FROM public.project_guarantees_insurances
  WHERE id = p_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: السجل غير موجود' USING ERRCODE = 'P0002';
  END IF;

  IF v_old.status <> 'active' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن الإفراج إلا عن سجل نشط (active)' USING ERRCODE = '23514';
  END IF;

  UPDATE public.project_guarantees_insurances
  SET
    status = 'released',
    closed_at = now(),
    closed_by = v_actor.actor_id,
    close_reason = v_reason
  WHERE id = p_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'project_guarantees_insurances', v_new.id, 'guarantee_released',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), v_reason
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.release_guarantee(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.release_guarantee(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.claim_guarantee(
  p_id uuid,
  p_claimed_amount_sar numeric,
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
  v_old public.project_guarantees_insurances%ROWTYPE;
  v_new public.project_guarantees_insurances%ROWTYPE;
BEGIN
  -- STRICTLY admin, finance ONLY at both project & company level (pm blocked!)
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'finance']);

  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED: سبب تسييل الضمان مطلوب' USING ERRCODE = '22023';
  END IF;

  IF p_claimed_amount_sar IS NULL OR p_claimed_amount_sar <= 0 THEN
    RAISE EXCEPTION 'INVALID_CLAIM_AMOUNT: مبلغ المطالبة يجب أن يكون أكبر من صفر' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_old
  FROM public.project_guarantees_insurances
  WHERE id = p_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: السجل غير موجود' USING ERRCODE = 'P0002';
  END IF;

  IF v_old.status <> 'active' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن المطالبة إلا بسجل نشط (active)' USING ERRCODE = '23514';
  END IF;

  IF round(p_claimed_amount_sar, 2) > v_old.amount_sar THEN
    RAISE EXCEPTION 'CLAIM_EXCEEDS_AMOUNT: مبلغ المطالبة (%) يتجاوز قيمة الضمان (%)' ,
      round(p_claimed_amount_sar, 2), v_old.amount_sar
      USING ERRCODE = '23514';
  END IF;

  UPDATE public.project_guarantees_insurances
  SET
    status = 'claimed',
    claimed_amount_sar = round(p_claimed_amount_sar, 2),
    closed_at = now(),
    closed_by = v_actor.actor_id,
    close_reason = v_reason
  WHERE id = p_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'project_guarantees_insurances', v_new.id, 'guarantee_claimed',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), v_reason
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_guarantee(uuid, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_guarantee(uuid, numeric, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_guarantee(
  p_id uuid,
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
  v_old public.project_guarantees_insurances%ROWTYPE;
  v_new public.project_guarantees_insurances%ROWTYPE;
BEGIN
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'finance']);

  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED: سبب الإلغاء مطلوب' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old
  FROM public.project_guarantees_insurances
  WHERE id = p_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: السجل غير موجود' USING ERRCODE = 'P0002';
  END IF;

  IF v_old.project_id IS NULL AND (v_actor.actor_role IS NULL OR v_actor.actor_role NOT IN ('admin', 'finance')) THEN
    RAISE EXCEPTION 'FORBIDDEN: إلغاء وثائق التأمين على مستوى الشركة متاح لمدير النظام والمالية فقط'
      USING ERRCODE = '42501';
  END IF;

  IF v_old.status <> 'active' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن إلغاء إلا سجل نشط (active)' USING ERRCODE = '23514';
  END IF;

  UPDATE public.project_guarantees_insurances
  SET
    status = 'cancelled',
    closed_at = now(),
    closed_by = v_actor.actor_id,
    close_reason = v_reason
  WHERE id = p_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'project_guarantees_insurances', v_new.id, 'guarantee_cancelled',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), v_reason
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_guarantee(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_guarantee(uuid, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. Alert View: public.v_guarantee_alerts (security_invoker = true)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_guarantee_alerts
WITH (security_invoker = true) AS
SELECT
  g.id,
  g.project_id,
  (g.project_id IS NULL) AS is_company_level,
  g.record_type,
  g.category,
  g.direction,
  g.subcontract_id,
  g.counterparty_name,
  g.reference_no,
  g.issuing_institution,
  g.amount_sar,
  g.issue_date,
  g.expiry_date,
  (g.expiry_date - app_private.riyadh_today())::integer AS days_remaining,
  CASE
    WHEN (g.expiry_date - app_private.riyadh_today()) < 0 THEN 'expired'
    ELSE 'expiring_soon'
  END AS effective_status,
  CASE
    WHEN (g.expiry_date - app_private.riyadh_today()) <= 15 THEN 'critical'
    WHEN (g.expiry_date - app_private.riyadh_today()) <= 30 THEN 'warning'
    ELSE 'info'
  END AS severity
FROM public.project_guarantees_insurances AS g
WHERE g.status = 'active'
  AND (g.expiry_date - app_private.riyadh_today()) <= 60
  AND app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement']);

ALTER VIEW public.v_guarantee_alerts SET (security_invoker = true);
REVOKE ALL ON public.v_guarantee_alerts FROM PUBLIC, anon;
GRANT SELECT ON public.v_guarantee_alerts TO authenticated;

COMMIT;
