-- ============================================================================
-- Rollback: 20261229000015_procurement_3way_rollback.sql
-- Reverts:  supabase/migrations/20261229000015_procurement_3way.sql
-- Notes:    ABORTS if any Phase 9A rows, posted costs, or attachments exist
--           (never deletes data). Restores exact Phase 8A (000014) helpers,
--           constraints, and attachment RPCs. Run inside a transaction.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 0. Safety Guard: Abort if any Phase 9A data exists
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_po_cnt bigint := 0;
  v_grn_cnt bigint := 0;
  v_inv_cnt bigint := 0;
  v_cost_cnt bigint := 0;
  v_att_cnt bigint := 0;
  v_ctr_cnt bigint := 0;
BEGIN
  IF to_regclass('public.purchase_orders') IS NOT NULL THEN
    SELECT COUNT(*) INTO v_po_cnt FROM public.purchase_orders;
  END IF;
  IF to_regclass('public.goods_receipt_notes') IS NOT NULL THEN
    SELECT COUNT(*) INTO v_grn_cnt FROM public.goods_receipt_notes;
  END IF;
  IF to_regclass('public.supplier_invoices') IS NOT NULL THEN
    SELECT COUNT(*) INTO v_inv_cnt FROM public.supplier_invoices;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'actual_costs'
      AND column_name = 'source_supplier_invoice_id'
  ) THEN
    EXECUTE 'SELECT COUNT(*) FROM public.actual_costs WHERE source_supplier_invoice_id IS NOT NULL'
      INTO v_cost_cnt;
  END IF;

  SELECT COUNT(*) INTO v_att_cnt
  FROM public.attachments
  WHERE entity_type IN ('purchase_order', 'grn', 'supplier_invoice');

  SELECT COUNT(*) INTO v_ctr_cnt
  FROM app_private.project_doc_counters
  WHERE doc_type IN ('PO', 'GRN');

  IF v_po_cnt > 0 OR v_grn_cnt > 0 OR v_inv_cnt > 0 OR v_cost_cnt > 0 OR v_att_cnt > 0 OR v_ctr_cnt > 0 THEN
    RAISE EXCEPTION 'ROLLBACK_ABORTED_DATA_EXISTS: Cannot roll back Phase 9A because data exists (POs: %, GRNs: %, Invoices: %, Costs: %, Attachments: %, Counters: %).',
      v_po_cnt, v_grn_cnt, v_inv_cnt, v_cost_cnt, v_att_cnt, v_ctr_cnt
      USING ERRCODE = '23503';
  END IF;
END
$$;

-- ----------------------------------------------------------------------------
-- 1. Drop Phase 9A RPCs & Private Helpers
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.void_supplier_invoice(uuid, text, text);
DROP FUNCTION IF EXISTS public.mark_supplier_invoice_paid(uuid, text, text);
DROP FUNCTION IF EXISTS public.reject_supplier_invoice(uuid, text, text);
DROP FUNCTION IF EXISTS public.approve_supplier_invoice(uuid, text, text);
DROP FUNCTION IF EXISTS public.override_supplier_invoice_variance(uuid, text, text);
DROP FUNCTION IF EXISTS public.submit_supplier_invoice(uuid, text);
DROP FUNCTION IF EXISTS public.update_supplier_invoice_draft(uuid, text, text, date, date, text, jsonb);
DROP FUNCTION IF EXISTS public.create_supplier_invoice(uuid, uuid, text, date, date, text, jsonb);

DROP FUNCTION IF EXISTS public.cancel_grn(uuid, text, text);
DROP FUNCTION IF EXISTS public.confirm_grn(uuid, text);
DROP FUNCTION IF EXISTS public.update_grn_draft(uuid, text, date, jsonb, text, text);
DROP FUNCTION IF EXISTS public.create_grn(uuid, uuid, date, jsonb, text, text);
DROP FUNCTION IF EXISTS public.get_assigned_po_lines_for_grn(uuid);

DROP FUNCTION IF EXISTS public.close_or_cancel_purchase_order(uuid, text, text, text);
DROP FUNCTION IF EXISTS public.approve_purchase_order(uuid, text);
DROP FUNCTION IF EXISTS public.submit_purchase_order(uuid, text);
DROP FUNCTION IF EXISTS public.update_purchase_order_draft(uuid, text, text, text, text, jsonb, uuid, text);
DROP FUNCTION IF EXISTS public.create_purchase_order(uuid, text, text, text, jsonb, uuid, text);

DROP FUNCTION IF EXISTS app_private.evaluate_supplier_invoice_match(uuid);
DROP FUNCTION IF EXISTS app_private.refresh_po_receive_status(uuid);
DROP FUNCTION IF EXISTS app_private.compute_supplier_dedup_key(text, text);
DROP FUNCTION IF EXISTS app_private.compute_net_unit_price(numeric, text);

-- ----------------------------------------------------------------------------
-- 2. Drop Phase 9A actual_costs Column & Indexes
-- ----------------------------------------------------------------------------
DROP INDEX IF EXISTS public.idx_actual_costs_source_supplier_invoice;
DROP INDEX IF EXISTS public.uq_actual_costs_reversal_of_id;
DROP INDEX IF EXISTS public.uq_actual_costs_supplier_inv_boq_cat_orig;
ALTER TABLE public.actual_costs DROP COLUMN IF EXISTS source_supplier_invoice_id;

-- ----------------------------------------------------------------------------
-- 3. Drop Phase 9A Tables & Evidence Gate Triggers
-- ----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_supplier_invoice_require_invoice_doc ON public.supplier_invoices;
DROP FUNCTION IF EXISTS app_private.tg_supplier_invoice_require_invoice_doc();

DROP TRIGGER IF EXISTS trg_grn_require_delivery_note ON public.goods_receipt_notes;
DROP FUNCTION IF EXISTS app_private.tg_grn_require_delivery_note();

DROP TABLE IF EXISTS public.supplier_invoice_lines;
DROP TABLE IF EXISTS public.supplier_invoices;
DROP TABLE IF EXISTS public.goods_receipt_lines;
DROP TABLE IF EXISTS public.goods_receipt_notes;
DROP TABLE IF EXISTS public.purchase_order_lines;
DROP TABLE IF EXISTS public.purchase_orders;

-- ----------------------------------------------------------------------------
-- 4. Restore Phase 8A project_doc_counters & next_project_doc_ref
-- ----------------------------------------------------------------------------
ALTER TABLE app_private.project_doc_counters
  DROP CONSTRAINT IF EXISTS project_doc_counters_doc_type_check;
ALTER TABLE app_private.project_doc_counters
  ADD CONSTRAINT project_doc_counters_doc_type_check
  CHECK (doc_type IN ('WIR', 'MIR', 'SI', 'DE'));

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
  IF p_project_id IS NULL OR p_doc_type IS NULL OR p_doc_type NOT IN ('WIR', 'MIR', 'SI', 'DE') THEN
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
-- 5. Restore Phase 8A Attachment Constraints & Helpers
-- ----------------------------------------------------------------------------
ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_no_invoice_on_grn_chk;

ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_entity_type_check;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_entity_type_check CHECK (
    entity_type IN (
      'site_daily_log', 'actual_cost', 'change_order',
      'ipc', 'inspection_request', 'project_delay'
    )
  );

ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_photo_category_only_daily_log_chk;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_photo_category_only_daily_log_chk CHECK (
    category NOT IN ('before_photo', 'after_photo', 'site_photo_before', 'site_photo_after')
    OR entity_type IN ('site_daily_log', 'inspection_request', 'project_delay')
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
  IF p_storage_path IS NULL OR btrim(p_storage_path) <> p_storage_path THEN RETURN; END IF;
  v_parts := string_to_array(p_storage_path, '/');
  IF array_length(v_parts, 1) <> 4 THEN RETURN; END IF;
  IF NOT (v_parts[1] ~ v_uuid_re) THEN RETURN; END IF;
  IF v_parts[2] NOT IN ('site_daily_log', 'actual_cost', 'change_order', 'ipc', 'inspection_request', 'project_delay') THEN RETURN; END IF;
  IF NOT (v_parts[3] ~ v_uuid_re) THEN RETURN; END IF;
  IF NOT (v_parts[4] ~ v_file_re) THEN RETURN; END IF;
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
RETURNS TABLE (project_id uuid, entity_status text, created_by uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_entity_type IS NULL OR p_entity_id IS NULL THEN RETURN; END IF;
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
    ELSE RETURN;
  END CASE;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.lock_attachment_parent_share(
  p_entity_type text,
  p_entity_id uuid
)
RETURNS TABLE (project_id uuid, entity_status text, created_by uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_entity_type IS NULL OR p_entity_id IS NULL THEN RETURN; END IF;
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
    ELSE RETURN;
  END CASE;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.get_attachment_lock_mode(p_entity_type text, p_entity_status text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE v_status text := lower(btrim(COALESCE(p_entity_status, '')));
BEGIN
  IF p_entity_type IS NULL OR v_status = '' THEN RETURN 'locked'; END IF;
  IF p_entity_type = 'actual_cost' THEN
    IF v_status = 'draft' THEN RETURN 'writable'; ELSIF v_status IN ('submitted', 'approved') THEN RETURN 'add_only'; ELSE RETURN 'locked'; END IF;
  ELSIF p_entity_type IN ('site_daily_log', 'change_order', 'ipc') THEN
    IF v_status = 'draft' THEN RETURN 'writable'; ELSIF v_status = 'submitted' THEN RETURN 'add_only'; ELSE RETURN 'locked'; END IF;
  ELSIF p_entity_type = 'inspection_request' THEN
    IF v_status = 'draft' THEN RETURN 'writable'; ELSIF v_status IN ('submitted', 'approved_with_comments') THEN RETURN 'add_only'; ELSE RETURN 'locked'; END IF;
  ELSIF p_entity_type = 'project_delay' THEN
    IF v_status IN ('open', 'under_review') THEN RETURN 'writable'; ELSIF v_status = 'submitted_eot' THEN RETURN 'add_only'; ELSE RETURN 'locked'; END IF;
  END IF;
  RETURN 'locked';
END;
$$;

CREATE OR REPLACE FUNCTION app_private.can_view_entity_attachment(p_entity_type text, p_entity_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_role text; v_meta record;
BEGIN
  v_role := app_private.current_active_role();
  IF v_role IS NULL OR p_entity_type IS NULL OR p_entity_id IS NULL THEN RETURN false; END IF;
  SELECT * INTO v_meta FROM app_private.get_attachment_entity_meta(p_entity_type, p_entity_id);
  IF NOT FOUND THEN RETURN false; END IF;
  CASE p_entity_type
    WHEN 'actual_cost', 'ipc' THEN RETURN v_role IN ('admin', 'pm', 'tech_office', 'finance');
    WHEN 'change_order' THEN RETURN v_role IN ('admin', 'pm', 'tech_office', 'finance', 'procurement');
    WHEN 'site_daily_log', 'inspection_request', 'project_delay' THEN
      IF v_role IN ('admin', 'pm', 'tech_office', 'finance', 'procurement') THEN RETURN true; END IF;
      IF v_role = 'site_engineer' THEN RETURN v_meta.project_id IS NOT NULL AND app_private.is_assigned_to_project(v_meta.project_id); END IF;
      RETURN false;
    ELSE RETURN false;
  END CASE;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.can_view_attachment_row(p_entity_type text, p_entity_id uuid, p_category text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_role text;
BEGIN
  v_role := app_private.current_active_role();
  IF v_role IS NULL THEN RETURN false; END IF;
  IF p_category = 'financial_claim_doc' AND v_role IN ('site_engineer', 'procurement') THEN RETURN false; END IF;
  RETURN app_private.can_view_entity_attachment(p_entity_type, p_entity_id);
END;
$$;

CREATE OR REPLACE FUNCTION app_private.can_upload_entity_attachment(p_entity_type text, p_entity_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_role text; v_meta record;
BEGIN
  v_role := app_private.current_active_role();
  IF v_role IS NULL OR p_entity_type IS NULL OR p_entity_id IS NULL THEN RETURN false; END IF;
  SELECT * INTO v_meta FROM app_private.get_attachment_entity_meta(p_entity_type, p_entity_id);
  IF NOT FOUND THEN RETURN false; END IF;
  CASE p_entity_type
    WHEN 'actual_cost', 'ipc' THEN RETURN v_role IN ('admin', 'pm', 'tech_office', 'finance');
    WHEN 'change_order' THEN RETURN v_role IN ('admin', 'pm', 'tech_office');
    WHEN 'site_daily_log', 'inspection_request', 'project_delay' THEN
      IF v_role IN ('admin', 'pm', 'tech_office') THEN RETURN true; END IF;
      IF v_role = 'site_engineer' THEN RETURN v_meta.project_id IS NOT NULL AND app_private.is_assigned_to_project(v_meta.project_id); END IF;
      RETURN false;
    ELSE RETURN false;
  END CASE;
END;
$$;

COMMIT;
