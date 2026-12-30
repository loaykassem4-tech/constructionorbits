-- ============================================================================
-- Migration: 20261229000015_procurement_3way.sql
-- Project:   Construction Orbits (كونستراكشن أوربتس)
-- Phase:     Phase 9A — 3-Way Matching (Purchase Order -> GRN -> Supplier Invoice)
--
-- Amendments Incorporated:
--   A) Cost posting: one actual_costs row per (source_supplier_invoice_id,
--      boq_item_id, category) with UNIQUE NULLS NOT DISTINCT for originals
--      and UNIQUE (reversal_of_id) for reversals. No single header actual_cost_id.
--      boq_line_uid resolved to latest BOQ version; lines without BOQ post NULL.
--   B) PO lines carry cost_category IN ('material', 'equipment', 'direct_expense').
--   C) Manual duplicate guard on approval: checks manual actual_costs in same
--      project for matching reference_no or same amount within 60 days; blocks
--      until approver provides p_duplicate_ack_reason (audited).
--   D) GRN attachments: site_engineer may upload/view only delivery_note,
--      general, and site photo categories on grn; invoice category rejected on
--      grn for ALL roles.
--
-- Non-destructive & reversible.
-- See supabase/rollbacks/20261229000015_procurement_3way_rollback.sql
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Extend Server-Generated Reference Counter for PO & GRN
-- ----------------------------------------------------------------------------
ALTER TABLE app_private.project_doc_counters
  DROP CONSTRAINT IF EXISTS project_doc_counters_doc_type_check;

ALTER TABLE app_private.project_doc_counters
  ADD CONSTRAINT project_doc_counters_doc_type_check
  CHECK (doc_type IN ('WIR', 'MIR', 'SI', 'DE', 'PO', 'GRN'));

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
     OR p_doc_type NOT IN ('WIR', 'MIR', 'SI', 'DE', 'PO', 'GRN') THEN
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
-- 2. Tables: Purchase Orders & Lines (Zero site_engineer access)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.purchase_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  po_number text NOT NULL CHECK (char_length(btrim(po_number)) > 0 AND char_length(po_number) <= 40),
  supplier_name text NOT NULL CHECK (char_length(btrim(supplier_name)) > 0 AND char_length(supplier_name) <= 200),
  supplier_vat_no text NULL CHECK (
    supplier_vat_no IS NULL
    OR (char_length(btrim(supplier_vat_no)) > 0 AND char_length(supplier_vat_no) <= 40)
  ),
  procurement_item_id uuid NULL REFERENCES public.procurement_items(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (
    status IN (
      'draft', 'pending_approval', 'issued',
      'partially_received', 'received', 'closed', 'cancelled'
    )
  ),
  currency text NOT NULL DEFAULT 'SAR' CHECK (currency = 'SAR'),
  vat_mode text NOT NULL DEFAULT 'exclusive_15' CHECK (
    vat_mode IN ('exempt_0', 'inclusive_15', 'exclusive_15')
  ),
  subtotal_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (subtotal_sar >= 0),
  vat_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (vat_sar >= 0),
  total_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (total_sar >= 0),
  notes text NULL CHECK (notes IS NULL OR char_length(notes) <= 2000),
  created_by uuid NOT NULL,
  approved_by uuid NULL,
  approved_at timestamptz NULL,
  closed_reason text NULL CHECK (closed_reason IS NULL OR char_length(closed_reason) <= 1000),
  cancel_reason text NULL CHECK (cancel_reason IS NULL OR char_length(cancel_reason) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT purchase_orders_project_po_number_key UNIQUE (project_id, po_number)
);

CREATE INDEX IF NOT EXISTS idx_purchase_orders_project_status
  ON public.purchase_orders (project_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_purchase_orders_procurement_item
  ON public.purchase_orders (procurement_item_id)
  WHERE procurement_item_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_purchase_orders_updated_at ON public.purchase_orders;
CREATE TRIGGER trg_purchase_orders_updated_at
  BEFORE UPDATE ON public.purchase_orders
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_set_updated_at();

CREATE TABLE IF NOT EXISTS public.purchase_order_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  po_id uuid NOT NULL REFERENCES public.purchase_orders(id) ON DELETE RESTRICT,
  boq_item_id uuid NULL REFERENCES public.boq_items(id) ON DELETE SET NULL,
  boq_line_uid uuid NULL,
  cost_category text NOT NULL DEFAULT 'material' CHECK (
    cost_category IN ('material', 'equipment', 'direct_expense')
  ),
  description text NOT NULL CHECK (char_length(btrim(description)) > 0 AND char_length(description) <= 500),
  unit text NOT NULL CHECK (char_length(btrim(unit)) > 0 AND char_length(unit) <= 40),
  ordered_qty numeric(14,4) NOT NULL CHECK (ordered_qty > 0),
  unit_price_sar numeric(14,4) NOT NULL CHECK (unit_price_sar >= 0),
  net_unit_price numeric(16,6) NOT NULL CHECK (net_unit_price >= 0),
  line_total_sar numeric(14,2) NOT NULL CHECK (line_total_sar >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_purchase_order_lines_po_id
  ON public.purchase_order_lines (po_id);

CREATE INDEX IF NOT EXISTS idx_purchase_order_lines_boq_line_uid
  ON public.purchase_order_lines (boq_line_uid)
  WHERE boq_line_uid IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 3. Tables: Goods Receipt Notes & Lines (ZERO SAR columns)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.goods_receipt_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  po_id uuid NOT NULL REFERENCES public.purchase_orders(id) ON DELETE RESTRICT,
  grn_number text NOT NULL CHECK (char_length(btrim(grn_number)) > 0 AND char_length(grn_number) <= 40),
  received_date date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Riyadh')::date,
  delivery_note_ref text NULL CHECK (delivery_note_ref IS NULL OR char_length(delivery_note_ref) <= 120),
  received_by uuid NOT NULL,
  confirmed_by uuid NULL,
  confirmed_at timestamptz NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'confirmed', 'cancelled')),
  cancel_reason text NULL CHECK (cancel_reason IS NULL OR char_length(cancel_reason) <= 1000),
  notes text NULL CHECK (notes IS NULL OR char_length(notes) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT goods_receipt_notes_project_grn_number_key UNIQUE (project_id, grn_number)
);

CREATE INDEX IF NOT EXISTS idx_goods_receipt_notes_po_status
  ON public.goods_receipt_notes (po_id, status);

CREATE INDEX IF NOT EXISTS idx_goods_receipt_notes_project_status
  ON public.goods_receipt_notes (project_id, status, received_date DESC);

DROP TRIGGER IF EXISTS trg_goods_receipt_notes_updated_at ON public.goods_receipt_notes;
CREATE TRIGGER trg_goods_receipt_notes_updated_at
  BEFORE UPDATE ON public.goods_receipt_notes
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_set_updated_at();

CREATE TABLE IF NOT EXISTS public.goods_receipt_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  grn_id uuid NOT NULL REFERENCES public.goods_receipt_notes(id) ON DELETE RESTRICT,
  po_line_id uuid NOT NULL REFERENCES public.purchase_order_lines(id) ON DELETE RESTRICT,
  received_qty numeric(14,4) NOT NULL CHECK (received_qty > 0),
  accepted_qty numeric(14,4) NOT NULL CHECK (accepted_qty >= 0),
  rejected_qty numeric(14,4) NOT NULL CHECK (rejected_qty >= 0),
  rejection_reason text NULL CHECK (rejection_reason IS NULL OR char_length(rejection_reason) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT goods_receipt_lines_grn_po_line_key UNIQUE (grn_id, po_line_id),
  CONSTRAINT goods_receipt_lines_qty_sum_chk CHECK (accepted_qty + rejected_qty = received_qty),
  CONSTRAINT goods_receipt_lines_rejection_reason_chk CHECK (
    rejected_qty = 0
    OR (rejection_reason IS NOT NULL AND char_length(btrim(rejection_reason)) > 0)
  )
);

CREATE INDEX IF NOT EXISTS idx_goods_receipt_lines_po_line_id
  ON public.goods_receipt_lines (po_line_id);

-- ----------------------------------------------------------------------------
-- 4. Tables: Supplier Invoices & Lines (Zero site_engineer access; no actual_cost_id)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.supplier_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  po_id uuid NOT NULL REFERENCES public.purchase_orders(id) ON DELETE RESTRICT,
  invoice_number text NOT NULL CHECK (char_length(btrim(invoice_number)) > 0 AND char_length(invoice_number) <= 120),
  supplier_dedup_key text NOT NULL CHECK (char_length(btrim(supplier_dedup_key)) > 0),
  invoice_date date NOT NULL,
  due_date date NOT NULL CHECK (due_date >= invoice_date),
  vat_mode text NOT NULL DEFAULT 'exclusive_15' CHECK (
    vat_mode IN ('exempt_0', 'inclusive_15', 'exclusive_15')
  ),
  subtotal_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (subtotal_sar >= 0),
  vat_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (vat_sar >= 0),
  total_sar numeric(14,2) NOT NULL DEFAULT 0 CHECK (total_sar >= 0),
  match_status text NOT NULL DEFAULT 'pending' CHECK (
    match_status IN ('pending', 'matched', 'variance_blocked', 'override_approved')
  ),
  match_variance_notes text NULL,
  has_qty_variance boolean NOT NULL DEFAULT false,
  has_price_variance boolean NOT NULL DEFAULT false,
  has_vat_mode_warning boolean NOT NULL DEFAULT false,
  override_reason text NULL CHECK (override_reason IS NULL OR char_length(override_reason) <= 1000),
  override_by uuid NULL,
  override_at timestamptz NULL,
  duplicate_ack_reason text NULL CHECK (duplicate_ack_reason IS NULL OR char_length(duplicate_ack_reason) <= 1000),
  duplicate_ack_by uuid NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (
    status IN ('draft', 'submitted', 'approved', 'paid', 'rejected', 'voided')
  ),
  created_by uuid NOT NULL,
  approved_by uuid NULL,
  approved_at timestamptz NULL,
  paid_by uuid NULL,
  paid_at timestamptz NULL,
  payment_ref text NULL CHECK (payment_ref IS NULL OR char_length(payment_ref) <= 120),
  rejection_reason text NULL CHECK (rejection_reason IS NULL OR char_length(rejection_reason) <= 1000),
  void_reason text NULL CHECK (void_reason IS NULL OR char_length(void_reason) <= 1000),
  voided_by uuid NULL,
  voided_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_supplier_invoices_dedup_active
  ON public.supplier_invoices (supplier_dedup_key, lower(btrim(invoice_number)))
  WHERE status NOT IN ('rejected', 'voided');

CREATE INDEX IF NOT EXISTS idx_supplier_invoices_po_status
  ON public.supplier_invoices (po_id, status);

CREATE INDEX IF NOT EXISTS idx_supplier_invoices_project_status
  ON public.supplier_invoices (project_id, status, invoice_date DESC);

DROP TRIGGER IF EXISTS trg_supplier_invoices_updated_at ON public.supplier_invoices;
CREATE TRIGGER trg_supplier_invoices_updated_at
  BEFORE UPDATE ON public.supplier_invoices
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_set_updated_at();

CREATE TABLE IF NOT EXISTS public.supplier_invoice_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES public.supplier_invoices(id) ON DELETE RESTRICT,
  po_line_id uuid NOT NULL REFERENCES public.purchase_order_lines(id) ON DELETE RESTRICT,
  invoiced_qty numeric(14,4) NOT NULL CHECK (invoiced_qty > 0),
  invoiced_unit_price_sar numeric(14,4) NOT NULL CHECK (invoiced_unit_price_sar >= 0),
  net_unit_price numeric(16,6) NOT NULL CHECK (net_unit_price >= 0),
  line_total_sar numeric(14,2) NOT NULL CHECK (line_total_sar >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT supplier_invoice_lines_inv_po_line_key UNIQUE (invoice_id, po_line_id)
);

CREATE INDEX IF NOT EXISTS idx_supplier_invoice_lines_po_line_id
  ON public.supplier_invoice_lines (po_line_id);

-- ----------------------------------------------------------------------------
-- 5. Additive Columns & Indexes on public.actual_costs (Amendment A)
-- ----------------------------------------------------------------------------
ALTER TABLE public.actual_costs
  ADD COLUMN IF NOT EXISTS source_supplier_invoice_id uuid NULL
    REFERENCES public.supplier_invoices(id) ON DELETE RESTRICT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_actual_costs_supplier_inv_boq_cat_orig
  ON public.actual_costs (source_supplier_invoice_id, boq_item_id, category)
  NULLS NOT DISTINCT
  WHERE source_supplier_invoice_id IS NOT NULL AND is_reversal = false;

CREATE UNIQUE INDEX IF NOT EXISTS uq_actual_costs_reversal_of_id
  ON public.actual_costs (reversal_of_id)
  WHERE reversal_of_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_actual_costs_source_supplier_invoice
  ON public.actual_costs (source_supplier_invoice_id)
  WHERE source_supplier_invoice_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 6. RLS & Privilege Hardening (RPC-Only Writes; Zero SAR to site_engineer)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY[
    'purchase_orders',
    'purchase_order_lines',
    'goods_receipt_notes',
    'goods_receipt_lines',
    'supplier_invoices',
    'supplier_invoice_lines'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon', v_tbl);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.%I FROM authenticated', v_tbl);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', v_tbl);
  END LOOP;
END
$$;

-- purchase_orders & lines: NEVER readable by site_engineer
DROP POLICY IF EXISTS coc_purchase_orders_select ON public.purchase_orders;
CREATE POLICY coc_purchase_orders_select
  ON public.purchase_orders
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
  );

DROP POLICY IF EXISTS coc_purchase_order_lines_select ON public.purchase_order_lines;
CREATE POLICY coc_purchase_order_lines_select
  ON public.purchase_order_lines
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
  );

-- goods_receipt_notes & lines: zero SAR; site_engineer scoped to assigned projects (fail-closed)
DROP POLICY IF EXISTS coc_goods_receipt_notes_select ON public.goods_receipt_notes;
CREATE POLICY coc_goods_receipt_notes_select
  ON public.goods_receipt_notes
  FOR SELECT
  TO authenticated
  USING (public.can_read_project(project_id));

DROP POLICY IF EXISTS coc_goods_receipt_lines_select ON public.goods_receipt_lines;
CREATE POLICY coc_goods_receipt_lines_select
  ON public.goods_receipt_lines
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.goods_receipt_notes AS g
      WHERE g.id = grn_id
        AND public.can_read_project(g.project_id)
    )
  );

-- supplier_invoices & lines: NEVER readable by site_engineer
DROP POLICY IF EXISTS coc_supplier_invoices_select ON public.supplier_invoices;
CREATE POLICY coc_supplier_invoices_select
  ON public.supplier_invoices
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
  );

DROP POLICY IF EXISTS coc_supplier_invoice_lines_select ON public.supplier_invoice_lines;
CREATE POLICY coc_supplier_invoice_lines_select
  ON public.supplier_invoice_lines
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
  );

-- ----------------------------------------------------------------------------
-- 7. Evidence Gate Triggers (GRN delivery_note & Supplier Invoice invoice)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_private.tg_grn_require_delivery_note()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.status = 'confirmed'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'confirmed') THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.attachments AS a
      WHERE a.entity_type = 'grn'
        AND a.entity_id = NEW.id
        AND a.category = 'delivery_note'
        AND a.status = 'ready'
        AND a.deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'GRN_EVIDENCE_REQUIRED: يتطلب اعتماد إذن الاستلام وجود مرفق إشعار تسليم (delivery_note) معتمد'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION app_private.tg_grn_require_delivery_note() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_grn_require_delivery_note ON public.goods_receipt_notes;
CREATE TRIGGER trg_grn_require_delivery_note
  BEFORE INSERT OR UPDATE ON public.goods_receipt_notes
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_grn_require_delivery_note();

CREATE OR REPLACE FUNCTION app_private.tg_supplier_invoice_require_invoice_doc()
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
      WHERE a.entity_type = 'supplier_invoice'
        AND a.entity_id = NEW.id
        AND a.category = 'invoice'
        AND a.status = 'ready'
        AND a.deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'INVOICE_EVIDENCE_REQUIRED: يتطلب اعتماد فاتورة المورد وجود مرفق فاتورة (invoice) معتمد'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION app_private.tg_supplier_invoice_require_invoice_doc() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_supplier_invoice_require_invoice_doc ON public.supplier_invoices;
CREATE TRIGGER trg_supplier_invoice_require_invoice_doc
  BEFORE INSERT OR UPDATE ON public.supplier_invoices
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_supplier_invoice_require_invoice_doc();

-- ----------------------------------------------------------------------------
-- 8. Extend public.attachments Constraints, Helpers & RPCs (Amendment D)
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
      'supplier_invoice'
    )
  );

ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_photo_category_only_daily_log_chk;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_photo_category_only_daily_log_chk CHECK (
    category NOT IN ('before_photo', 'after_photo', 'site_photo_before', 'site_photo_after')
    OR entity_type IN ('site_daily_log', 'inspection_request', 'project_delay', 'grn')
  );

ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_no_invoice_on_grn_chk;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_no_invoice_on_grn_chk CHECK (
    entity_type <> 'grn' OR category <> 'invoice'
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
    'purchase_order', 'grn', 'supplier_invoice'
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
      RETURN QUERY
        SELECT s.project_id, s.status::text, s.created_by
        FROM public.site_daily_logs AS s
        WHERE s.id = p_entity_id
        LIMIT 1;
    WHEN 'actual_cost' THEN
      RETURN QUERY
        SELECT ac.project_id, ac.status::text, ac.created_by
        FROM public.actual_costs AS ac
        WHERE ac.id = p_entity_id
        LIMIT 1;
    WHEN 'change_order' THEN
      RETURN QUERY
        SELECT co.project_id, co.status::text, co.created_by
        FROM public.change_orders AS co
        WHERE co.id = p_entity_id
        LIMIT 1;
    WHEN 'ipc' THEN
      RETURN QUERY
        SELECT ic.project_id, ic.status::text, ic.created_by
        FROM public.ipc_certificates AS ic
        WHERE ic.id = p_entity_id
        LIMIT 1;
    WHEN 'inspection_request' THEN
      RETURN QUERY
        SELECT ir.project_id,
               CASE
                 WHEN ir.status = 'approved_with_comments' AND ir.comments_closed_at IS NOT NULL
                   THEN 'approved_with_comments_closed'
                 ELSE ir.status
               END,
               ir.requested_by
        FROM public.inspection_requests AS ir
        WHERE ir.id = p_entity_id
        LIMIT 1;
    WHEN 'project_delay' THEN
      RETURN QUERY
        SELECT pd.project_id, pd.status, pd.created_by
        FROM public.project_delays AS pd
        WHERE pd.id = p_entity_id
        LIMIT 1;
    WHEN 'purchase_order' THEN
      RETURN QUERY
        SELECT po.project_id, po.status, po.created_by
        FROM public.purchase_orders AS po
        WHERE po.id = p_entity_id
        LIMIT 1;
    WHEN 'grn' THEN
      RETURN QUERY
        SELECT g.project_id, g.status, g.received_by
        FROM public.goods_receipt_notes AS g
        WHERE g.id = p_entity_id
        LIMIT 1;
    WHEN 'supplier_invoice' THEN
      RETURN QUERY
        SELECT si.project_id, si.status, si.created_by
        FROM public.supplier_invoices AS si
        WHERE si.id = p_entity_id
        LIMIT 1;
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
      RETURN QUERY
        SELECT s.project_id, s.status::text, s.created_by
        FROM public.site_daily_logs AS s
        WHERE s.id = p_entity_id
        FOR SHARE;
    WHEN 'actual_cost' THEN
      RETURN QUERY
        SELECT ac.project_id, ac.status::text, ac.created_by
        FROM public.actual_costs AS ac
        WHERE ac.id = p_entity_id
        FOR SHARE;
    WHEN 'change_order' THEN
      RETURN QUERY
        SELECT co.project_id, co.status::text, co.created_by
        FROM public.change_orders AS co
        WHERE co.id = p_entity_id
        FOR SHARE;
    WHEN 'ipc' THEN
      RETURN QUERY
        SELECT ic.project_id, ic.status::text, ic.created_by
        FROM public.ipc_certificates AS ic
        WHERE ic.id = p_entity_id
        FOR SHARE;
    WHEN 'inspection_request' THEN
      RETURN QUERY
        SELECT ir.project_id,
               CASE
                 WHEN ir.status = 'approved_with_comments' AND ir.comments_closed_at IS NOT NULL
                   THEN 'approved_with_comments_closed'
                 ELSE ir.status
               END,
               ir.requested_by
        FROM public.inspection_requests AS ir
        WHERE ir.id = p_entity_id
        FOR SHARE;
    WHEN 'project_delay' THEN
      RETURN QUERY
        SELECT pd.project_id, pd.status, pd.created_by
        FROM public.project_delays AS pd
        WHERE pd.id = p_entity_id
        FOR SHARE;
    WHEN 'purchase_order' THEN
      RETURN QUERY
        SELECT po.project_id, po.status, po.created_by
        FROM public.purchase_orders AS po
        WHERE po.id = p_entity_id
        FOR SHARE;
    WHEN 'grn' THEN
      RETURN QUERY
        SELECT g.project_id, g.status, g.received_by
        FROM public.goods_receipt_notes AS g
        WHERE g.id = p_entity_id
        FOR SHARE;
    WHEN 'supplier_invoice' THEN
      RETURN QUERY
        SELECT si.project_id, si.status, si.created_by
        FROM public.supplier_invoices AS si
        WHERE si.id = p_entity_id
        FOR SHARE;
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
    IF v_status = 'draft' THEN
      RETURN 'writable';
    ELSIF v_status IN ('submitted', 'approved') THEN
      RETURN 'add_only';
    ELSE
      RETURN 'locked';
    END IF;
  ELSIF p_entity_type IN ('site_daily_log', 'change_order', 'ipc', 'supplier_invoice') THEN
    IF v_status = 'draft' THEN
      RETURN 'writable';
    ELSIF v_status = 'submitted' THEN
      RETURN 'add_only';
    ELSE
      RETURN 'locked';
    END IF;
  ELSIF p_entity_type = 'purchase_order' THEN
    IF v_status = 'draft' THEN
      RETURN 'writable';
    ELSIF v_status = 'pending_approval' THEN
      RETURN 'add_only';
    ELSE
      RETURN 'locked';
    END IF;
  ELSIF p_entity_type = 'grn' THEN
    IF v_status = 'draft' THEN
      RETURN 'writable';
    ELSE
      RETURN 'locked';
    END IF;
  ELSIF p_entity_type = 'inspection_request' THEN
    IF v_status = 'draft' THEN
      RETURN 'writable';
    ELSIF v_status IN ('submitted', 'approved_with_comments') THEN
      RETURN 'add_only';
    ELSE
      RETURN 'locked';
    END IF;
  ELSIF p_entity_type = 'project_delay' THEN
    IF v_status IN ('open', 'under_review') THEN
      RETURN 'writable';
    ELSIF v_status = 'submitted_eot' THEN
      RETURN 'add_only';
    ELSE
      RETURN 'locked';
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
    WHEN 'change_order', 'purchase_order', 'supplier_invoice' THEN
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

-- Row/category-level view permission: enforces financial_claim_doc AND Amendment D (GRN categories for site_engineer)
CREATE OR REPLACE FUNCTION app_private.can_view_attachment_row(
  p_entity_type text,
  p_entity_id uuid,
  p_category text
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text;
BEGIN
  v_role := app_private.current_active_role();
  IF v_role IS NULL THEN
    RETURN false;
  END IF;

  IF p_category = 'financial_claim_doc' AND v_role IN ('site_engineer', 'procurement') THEN
    RETURN false;
  END IF;

  -- Amendment D: site_engineer may view only delivery_note, general, and site photos on grn
  IF p_entity_type = 'grn' AND v_role = 'site_engineer' THEN
    IF p_category NOT IN (
      'delivery_note', 'general',
      'before_photo', 'after_photo', 'site_photo_before', 'site_photo_after'
    ) THEN
      RETURN false;
    END IF;
  END IF;

  RETURN app_private.can_view_entity_attachment(p_entity_type, p_entity_id);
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
    WHEN 'change_order' THEN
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

-- Update create_attachment_intent: add procurement role, 9A entities, and Amendment D GRN rules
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
       'purchase_order', 'grn', 'supplier_invoice'
     ) THEN
    RAISE EXCEPTION 'INVALID_ENTITY_TYPE: نوع الكيان غير صالح'
      USING ERRCODE = '22023';
  END IF;

  IF p_entity_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_ENTITY_ID: معرف الكيان مطلوب'
      USING ERRCODE = '22023';
  END IF;

  IF p_category IS NULL
     OR p_category NOT IN (
       'before_photo', 'after_photo', 'invoice', 'approval', 'general',
       'delivery_note', 'measurement_sheet', 'site_photo_before',
       'site_photo_after', 'drawing', 'signed_consultant_form',
       'financial_claim_doc', 'other'
     ) THEN
    RAISE EXCEPTION 'INVALID_CATEGORY: تصنيف المرفق غير صالح'
      USING ERRCODE = '22023';
  END IF;

  IF p_category IN ('before_photo', 'after_photo', 'site_photo_before', 'site_photo_after')
     AND p_entity_type NOT IN ('site_daily_log', 'inspection_request', 'project_delay', 'grn') THEN
    RAISE EXCEPTION 'INVALID_CATEGORY_FOR_ENTITY: تصنيفات صور الموقع غير متاحة لهذا الكيان'
      USING ERRCODE = '23514';
  END IF;

  -- Amendment D: Reject invoice category on GRN for everyone; restrict site_engineer GRN categories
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
    RAISE EXCEPTION 'FORBIDDEN: رفع النموذج الموقع من الاستشاري متاح لمدير المشروع والمكتب الفني ومدير النظام فقط'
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
      RAISE EXCEPTION 'INVALID_MIME_TYPE: نوع الملف غير مسموح به (PDF, JPEG, PNG, WEBP, XLSX فقط)'
        USING ERRCODE = '23514';
  END CASE;

  IF p_expected_size_bytes IS NULL
     OR p_expected_size_bytes <= 0
     OR p_expected_size_bytes > 4194304 THEN
    RAISE EXCEPTION 'INVALID_FILE_SIZE: حجم الملف يجب أن يكون أكبر من صفر وألا يتجاوز 4 ميجابايت (4194304 بايت)'
      USING ERRCODE = '23514';
  END IF;

  v_clean_name := NULLIF(btrim(COALESCE(p_file_name, '')), '');
  IF v_clean_name IS NULL OR char_length(v_clean_name) > 255 THEN
    RAISE EXCEPTION 'INVALID_FILE_NAME: اسم الملف مطلوب ويجب ألا يتجاوز 255 حرفاً'
      USING ERRCODE = '22023';
  END IF;

  v_clean_sha := NULLIF(lower(btrim(COALESCE(p_sha256, ''))), '');
  IF v_clean_sha IS NOT NULL AND v_clean_sha !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'INVALID_SHA256: قيمة البصمة الرقمية (SHA-256) غير صالحة'
      USING ERRCODE = '22023';
  END IF;

  v_clean_notes := NULLIF(btrim(COALESCE(p_notes, '')), '');
  IF v_clean_notes IS NOT NULL AND char_length(v_clean_notes) > 1000 THEN
    RAISE EXCEPTION 'INVALID_NOTES: الملاحظات يجب ألا تتجاوز 1000 حرف'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_meta
  FROM app_private.lock_attachment_parent_share(p_entity_type, p_entity_id);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ENTITY_NOT_FOUND: السجل المرتبط غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_meta.project_id IS NULL THEN
    RAISE EXCEPTION 'ENTITY_MISSING_PROJECT: لا يمكن إرفاق ملفات بسجل غير مرتبط بمشروع'
      USING ERRCODE = '23514';
  END IF;

  IF NOT app_private.can_upload_entity_attachment(p_entity_type, p_entity_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: غير مصرح لك برفع مرفقات لهذا السجل'
      USING ERRCODE = '42501';
  END IF;

  v_lock_mode := app_private.get_attachment_lock_mode(p_entity_type, v_meta.entity_status);
  IF v_lock_mode = 'locked' THEN
    RAISE EXCEPTION 'ENTITY_LOCKED: السجل مقفل ولا يقبل إضافة مرفقات (الحالة: %)', v_meta.entity_status
      USING ERRCODE = '42501';
  END IF;

  IF p_supersedes_id IS NOT NULL THEN
    IF v_lock_mode <> 'writable' THEN
      RAISE EXCEPTION 'ENTITY_ADD_ONLY: لا يمكن استبدال المرفقات في حالة الإضافة فقط (الحالة: %)', v_meta.entity_status
        USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_prev
    FROM public.attachments AS a
    WHERE a.id = p_supersedes_id
    FOR SHARE;

    IF NOT FOUND
       OR v_prev.status <> 'ready'
       OR v_prev.deleted_at IS NOT NULL
       OR v_prev.entity_type IS DISTINCT FROM p_entity_type
       OR v_prev.entity_id IS DISTINCT FROM p_entity_id THEN
      RAISE EXCEPTION 'INVALID_SUPERSEDES_ID: المرفق المراد استبداله غير صالح أو لا ينتمي لنفس السجل'
        USING ERRCODE = '22023';
    END IF;

    v_version := v_prev.version + 1;
  END IF;

  v_storage_path := format(
    '%s/%s/%s/%s.%s',
    v_meta.project_id::text,
    p_entity_type,
    p_entity_id::text,
    gen_random_uuid()::text,
    v_ext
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
  v_old_row public.attachments%ROWTYPE;
  v_new_row public.attachments%ROWTYPE;
  v_meta record;
  v_lock_mode text;
  v_obj record;
  v_size_text text;
  v_file_size bigint;
  v_mime_type text;
  v_clean_sha text;
BEGIN
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(
    ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement', 'site_engineer']
  );

  IF p_attachment_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_ATTACHMENT_ID: معرف المرفق مطلوب'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old_row
  FROM public.attachments AS a
  WHERE a.id = p_attachment_id
  FOR UPDATE;

  IF NOT FOUND OR v_old_row.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: طلب الرفع غير موجود أو ملغى'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_old_row.status <> 'pending' THEN
    RAISE EXCEPTION 'ALREADY_FINALIZED: تم اعتماد هذا المرفق مسبقاً'
      USING ERRCODE = '23514';
  END IF;

  IF v_old_row.uploaded_by IS DISTINCT FROM v_actor.actor_id THEN
    RAISE EXCEPTION 'FORBIDDEN: لا يمكنك إتمام طلب رفع خاص بمستخدم آخر'
      USING ERRCODE = '42501';
  END IF;

  IF v_old_row.created_at < now() - interval '24 hours' THEN
    RAISE EXCEPTION 'INTENT_EXPIRED: انتهت صلاحية طلب الرفع (أكثر من 24 ساعة)'
      USING ERRCODE = '23514';
  END IF;

  IF v_old_row.category = 'financial_claim_doc' AND v_actor.actor_role IN ('site_engineer', 'procurement') THEN
    RAISE EXCEPTION 'FORBIDDEN: غير مصرح لك بإتمام رفع مستند مطالبة مالية'
      USING ERRCODE = '42501';
  END IF;

  IF v_old_row.category = 'signed_consultant_form' AND v_actor.actor_role = 'site_engineer' THEN
    RAISE EXCEPTION 'FORBIDDEN: غير مصرح لك بإتمام رفع النموذج الموقع من الاستشاري'
      USING ERRCODE = '42501';
  END IF;

  IF v_old_row.entity_type = 'grn' AND v_old_row.category = 'invoice' THEN
    RAISE EXCEPTION 'INVALID_CATEGORY_FOR_ENTITY: لا يُسمح برفع فواتير على إذن الاستلام'
      USING ERRCODE = '23514';
  END IF;

  IF v_old_row.entity_type = 'grn' AND v_actor.actor_role = 'site_engineer' THEN
    IF v_old_row.category NOT IN (
      'delivery_note', 'general',
      'before_photo', 'after_photo', 'site_photo_before', 'site_photo_after'
    ) THEN
      RAISE EXCEPTION 'FORBIDDEN: غير مصرح لمهندس الموقع بإتمام هذا التصنيف على إذن الاستلام'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT * INTO v_meta
  FROM app_private.lock_attachment_parent_share(v_old_row.entity_type, v_old_row.entity_id);

  IF NOT FOUND OR v_meta.project_id IS DISTINCT FROM v_old_row.project_id THEN
    RAISE EXCEPTION 'ENTITY_NOT_FOUND: السجل المرتبط غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF NOT app_private.can_upload_entity_attachment(v_old_row.entity_type, v_old_row.entity_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: غير مصرح لك برفع مرفقات لهذا السجل'
      USING ERRCODE = '42501';
  END IF;

  v_lock_mode := app_private.get_attachment_lock_mode(v_old_row.entity_type, v_meta.entity_status);
  IF v_lock_mode = 'locked' THEN
    RAISE EXCEPTION 'ENTITY_LOCKED: تم قفل السجل قبل إتمام الرفع (الحالة: %)', v_meta.entity_status
      USING ERRCODE = '42501';
  END IF;

  IF v_old_row.supersedes_id IS NOT NULL AND v_lock_mode <> 'writable' THEN
    RAISE EXCEPTION 'ENTITY_ADD_ONLY: تغيرت حالة السجل إلى الإضافة فقط قبل إتمام الاستبدال (الحالة: %)', v_meta.entity_status
      USING ERRCODE = '42501';
  END IF;

  SELECT o.id, o.owner, o.metadata
  INTO v_obj
  FROM storage.objects AS o
  WHERE o.bucket_id = 'coc-attachments'
    AND o.name = v_old_row.storage_path
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'STORAGE_OBJECT_NOT_FOUND: الملف غير موجود في مساحة التخزين'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_obj.owner IS DISTINCT FROM v_actor.actor_id THEN
    RAISE EXCEPTION 'FORBIDDEN_OBJECT_OWNER: لا يمكنك إتمام ملف رفعه مستخدم آخر'
      USING ERRCODE = '42501';
  END IF;

  v_size_text := NULLIF(btrim(COALESCE(v_obj.metadata->>'size', '')), '');
  IF v_size_text IS NULL OR v_size_text !~ '^[0-9]+$' THEN
    RAISE EXCEPTION 'INVALID_STORAGE_METADATA: حجم الملف غير متاح في بيانات التخزين'
      USING ERRCODE = '23514';
  END IF;
  v_file_size := v_size_text::bigint;

  IF v_file_size <= 0 OR v_file_size > 4194304 THEN
    RAISE EXCEPTION 'INVALID_FILE_SIZE: حجم الملف يتجاوز الحد الأقصى المسموح به (4194304 بايت)'
      USING ERRCODE = '23514';
  END IF;

  v_mime_type := lower(NULLIF(btrim(COALESCE(v_obj.metadata->>'mimetype', '')), ''));
  IF v_mime_type IS NULL OR v_mime_type NOT IN (
    'image/png',
    'image/jpeg',
    'image/webp',
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) THEN
    RAISE EXCEPTION 'INVALID_MIME_TYPE: نوع الملف في التخزين غير مسموح به'
      USING ERRCODE = '23514';
  END IF;

  IF v_mime_type IS DISTINCT FROM v_old_row.mime_type THEN
    RAISE EXCEPTION 'MIME_MISMATCH: نوع الملف الفعلي في التخزين لا يطابق طلب الرفع'
      USING ERRCODE = '23514';
  END IF;

  v_clean_sha := NULLIF(lower(btrim(COALESCE(p_sha256, ''))), '');
  IF v_clean_sha IS NOT NULL AND v_clean_sha !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'INVALID_SHA256: قيمة البصمة الرقمية (SHA-256) غير صالحة'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.attachments
  SET
    status = 'ready',
    file_size_bytes = v_file_size,
    mime_type = v_mime_type,
    sha256 = COALESCE(v_clean_sha, v_old_row.sha256)
  WHERE id = p_attachment_id
  RETURNING * INTO v_new_row;

  PERFORM app_private.write_audit_log(
    'attachments', v_new_row.id, 'attachment_finalized',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old_row), to_jsonb(v_new_row), NULL
  );

  RETURN to_jsonb(v_new_row);
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_attachment(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalize_attachment(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.delete_record_attachment(
  p_attachment_id uuid,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_clean_reason text;
  v_old_row public.attachments%ROWTYPE;
  v_new_row public.attachments%ROWTYPE;
  v_meta record;
  v_lock_mode text;
  v_allowed boolean := false;
BEGIN
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(
    ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement', 'site_engineer']
  );

  IF p_attachment_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_ATTACHMENT_ID: معرف المرفق مطلوب'
      USING ERRCODE = '22023';
  END IF;

  v_clean_reason := NULLIF(btrim(COALESCE(p_reason, '')), '');
  IF v_clean_reason IS NULL OR char_length(v_clean_reason) > 1000 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: سبب الحذف إلزامي ويجب ألا يتجاوز 1000 حرف'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old_row
  FROM public.attachments AS a
  WHERE a.id = p_attachment_id
  FOR UPDATE;

  IF NOT FOUND OR v_old_row.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: المرفق غير موجود أو محذوف مسبقاً'
      USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_meta
  FROM app_private.lock_attachment_parent_share(v_old_row.entity_type, v_old_row.entity_id);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ENTITY_NOT_FOUND: السجل المرتبط غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  v_lock_mode := app_private.get_attachment_lock_mode(v_old_row.entity_type, v_meta.entity_status);
  IF v_lock_mode <> 'writable' THEN
    RAISE EXCEPTION 'ENTITY_IMMUTABLE: لا يمكن حذف المرفقات من سجل مقفل أو في حالة الإضافة فقط (الحالة: %)', v_meta.entity_status
      USING ERRCODE = '42501';
  END IF;

  IF v_actor.actor_role IN ('admin', 'pm') THEN
    v_allowed := true;
  ELSIF v_old_row.uploaded_by = v_actor.actor_id
        AND app_private.can_upload_entity_attachment(v_old_row.entity_type, v_old_row.entity_id) THEN
    v_allowed := true;
  END IF;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'FORBIDDEN: غير مصرح لك بحذف هذا المرفق'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.attachments
  SET
    deleted_at = now(),
    deleted_by = v_actor.actor_id,
    delete_reason = v_clean_reason
  WHERE id = p_attachment_id
  RETURNING * INTO v_new_row;

  PERFORM app_private.write_audit_log(
    'attachments', v_new_row.id, 'attachment_soft_deleted',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old_row), to_jsonb(v_new_row), v_clean_reason
  );

  RETURN to_jsonb(v_new_row);
END;
$$;

REVOKE ALL ON FUNCTION public.delete_record_attachment(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_record_attachment(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.cleanup_stale_pending_attachments()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_count integer := 0;
BEGIN
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(
    ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement', 'site_engineer']
  );

  UPDATE public.attachments
  SET
    deleted_at = now(),
    deleted_by = v_actor.actor_id,
    delete_reason = 'expired_pending_intent'
  WHERE status = 'pending'
    AND deleted_at IS NULL
    AND created_at < now() - interval '24 hours'
    AND (v_actor.actor_role = 'admin' OR uploaded_by = v_actor.actor_id);

  GET DIAGNOSTICS v_count = ROW_COUNT;

  IF v_count > 0 THEN
    PERFORM app_private.write_audit_log(
      'attachments', v_actor.actor_id, 'stale_pending_attachments_cleaned',
      v_actor.actor_id, v_actor.actor_role, NULL,
      jsonb_build_object('cleaned_count', v_count), 'expired_pending_intent'
    );
  END IF;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_stale_pending_attachments() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cleanup_stale_pending_attachments() TO authenticated;

-- ----------------------------------------------------------------------------
-- 9. Private Helpers: VAT Math, Supplier Dedup Key, PO Receive Status & 3-Way Match
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_private.compute_net_unit_price(
  p_unit_price numeric,
  p_vat_mode text
)
RETURNS numeric(16,6)
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_vat_mode = 'inclusive_15' THEN round(p_unit_price / 1.15::numeric, 6)
    ELSE round(p_unit_price, 6)
  END;
$$;

REVOKE ALL ON FUNCTION app_private.compute_net_unit_price(numeric, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION app_private.compute_supplier_dedup_key(
  p_supplier_vat_no text,
  p_supplier_name text
)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN NULLIF(btrim(COALESCE(p_supplier_vat_no, '')), '') IS NOT NULL
      THEN 'vat:' || lower(btrim(p_supplier_vat_no))
    ELSE 'name:' || lower(regexp_replace(btrim(COALESCE(p_supplier_name, '')), '\s+', ' ', 'g'))
  END;
$$;

REVOKE ALL ON FUNCTION app_private.compute_supplier_dedup_key(text, text) FROM PUBLIC, anon, authenticated;

-- Server-derives PO receive status from confirmed GRNs (caller must hold PO lock)
CREATE OR REPLACE FUNCTION app_private.refresh_po_receive_status(
  p_po_id uuid
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_po public.purchase_orders%ROWTYPE;
  v_total_lines integer;
  v_fully_received_lines integer;
  v_any_received boolean;
  v_next_status text;
BEGIN
  SELECT * INTO v_po
  FROM public.purchase_orders
  WHERE id = p_po_id
  FOR UPDATE;

  IF NOT FOUND OR v_po.status NOT IN ('issued', 'partially_received', 'received') THEN
    RETURN COALESCE(v_po.status, '');
  END IF;

  SELECT
    COUNT(*)::integer,
    COUNT(*) FILTER (WHERE COALESCE(grn_agg.acc_qty, 0) >= pol.ordered_qty)::integer,
    BOOL_OR(COALESCE(grn_agg.acc_qty, 0) > 0)
  INTO v_total_lines, v_fully_received_lines, v_any_received
  FROM public.purchase_order_lines AS pol
  LEFT JOIN (
    SELECT gl.po_line_id, SUM(gl.accepted_qty) AS acc_qty
    FROM public.goods_receipt_lines AS gl
    JOIN public.goods_receipt_notes AS g ON g.id = gl.grn_id
    WHERE g.po_id = p_po_id
      AND g.status = 'confirmed'
    GROUP BY gl.po_line_id
  ) AS grn_agg ON grn_agg.po_line_id = pol.id
  WHERE pol.po_id = p_po_id;

  IF v_total_lines > 0 AND v_fully_received_lines = v_total_lines THEN
    v_next_status := 'received';
  ELSIF COALESCE(v_any_received, false) THEN
    v_next_status := 'partially_received';
  ELSE
    v_next_status := 'issued';
  END IF;

  IF v_next_status IS DISTINCT FROM v_po.status THEN
    UPDATE public.purchase_orders
    SET status = v_next_status
    WHERE id = p_po_id;
  END IF;

  RETURN v_next_status;
END;
$$;

REVOKE ALL ON FUNCTION app_private.refresh_po_receive_status(uuid) FROM PUBLIC, anon, authenticated;

-- 3-Way Match Engine: evaluates qty & ex-VAT price variances + VAT mode warning
CREATE OR REPLACE FUNCTION app_private.evaluate_supplier_invoice_match(
  p_invoice_id uuid
)
RETURNS TABLE (
  has_qty_variance boolean,
  has_price_variance boolean,
  has_vat_mode_warning boolean,
  variance_notes text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_inv public.supplier_invoices%ROWTYPE;
  v_po public.purchase_orders%ROWTYPE;
  v_line record;
  v_acc_qty numeric(14,4);
  v_already_inv_qty numeric(14,4);
  v_qty_var boolean := false;
  v_price_var boolean := false;
  v_vat_warn boolean := false;
  v_notes text[] := ARRAY[]::text[];
BEGIN
  SELECT * INTO v_inv
  FROM public.supplier_invoices
  WHERE id = p_invoice_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: فاتورة المورد غير موجودة'
      USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_po
  FROM public.purchase_orders
  WHERE id = v_inv.po_id;

  IF v_inv.vat_mode IS DISTINCT FROM v_po.vat_mode THEN
    v_vat_warn := true;
    v_notes := array_append(
      v_notes,
      format('تحذير: وضع الضريبة في الفاتورة (%s) يختلف عن أمر الشراء (%s)', v_inv.vat_mode, v_po.vat_mode)
    );
  END IF;

  FOR v_line IN
    SELECT
      sil.po_line_id,
      sil.invoiced_qty,
      sil.net_unit_price AS inv_net_price,
      pol.description,
      pol.net_unit_price AS po_net_price
    FROM public.supplier_invoice_lines AS sil
    JOIN public.purchase_order_lines AS pol ON pol.id = sil.po_line_id
    WHERE sil.invoice_id = p_invoice_id
    ORDER BY sil.po_line_id ASC
  LOOP
    SELECT COALESCE(SUM(gl.accepted_qty), 0)
    INTO v_acc_qty
    FROM public.goods_receipt_lines AS gl
    JOIN public.goods_receipt_notes AS g ON g.id = gl.grn_id
    WHERE g.po_id = v_inv.po_id
      AND g.status = 'confirmed'
      AND gl.po_line_id = v_line.po_line_id;

    SELECT COALESCE(SUM(osil.invoiced_qty), 0)
    INTO v_already_inv_qty
    FROM public.supplier_invoice_lines AS osil
    JOIN public.supplier_invoices AS osi ON osi.id = osil.invoice_id
    WHERE osi.po_id = v_inv.po_id
      AND osi.id <> p_invoice_id
      AND osi.status IN ('approved', 'paid')
      AND osil.po_line_id = v_line.po_line_id;

    IF (v_already_inv_qty + v_line.invoiced_qty) > v_acc_qty THEN
      v_qty_var := true;
      v_notes := array_append(
        v_notes,
        format(
          'فرق كمية للبند (%s): المفوتر التراكمي (%s) يتجاوز المقبول (%s)',
          left(v_line.description, 60),
          (v_already_inv_qty + v_line.invoiced_qty),
          v_acc_qty
        )
      );
    END IF;

    -- Ex-VAT price comparison with 0.01 SAR tolerance
    IF v_line.inv_net_price > (v_line.po_net_price + 0.01::numeric) THEN
      v_price_var := true;
      v_notes := array_append(
        v_notes,
        format(
          'فرق سعر للبند (%s): صافي سعر الفاتورة (%s) يتجاوز صافي سعر أمر الشراء (%s)',
          left(v_line.description, 60),
          v_line.inv_net_price,
          v_line.po_net_price
        )
      );
    END IF;
  END LOOP;

  has_qty_variance := v_qty_var;
  has_price_variance := v_price_var;
  has_vat_mode_warning := v_vat_warn;
  variance_notes := CASE WHEN array_length(v_notes, 1) > 0 THEN array_to_string(v_notes, ' | ') ELSE NULL END;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION app_private.evaluate_supplier_invoice_match(uuid) FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 10. Purchase Order RPCs
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_purchase_order(
  p_project_id uuid,
  p_supplier_name text,
  p_supplier_vat_no text,
  p_vat_mode text,
  p_lines jsonb,
  p_procurement_item_id uuid DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_supplier_name text := NULLIF(btrim(COALESCE(p_supplier_name, '')), '');
  v_supplier_vat text := NULLIF(btrim(COALESCE(p_supplier_vat_no, '')), '');
  v_vat_mode text := lower(btrim(COALESCE(p_vat_mode, 'exclusive_15')));
  v_notes text := NULLIF(btrim(COALESCE(p_notes, '')), '');
  v_project_status text;
  v_proc_project_id uuid;
  v_po_number text;
  v_po public.purchase_orders%ROWTYPE;
  v_elem jsonb;
  v_boq_item_id uuid;
  v_boq_line_uid uuid;
  v_boq_proj uuid;
  v_cat text;
  v_desc text;
  v_unit text;
  v_qty numeric(14,4);
  v_unit_price numeric(14,4);
  v_net_unit numeric(16,6);
  v_gross_line numeric(14,2);
  v_net_line numeric(14,2);
  v_subtotal numeric(14,2) := 0;
  v_gross_total numeric(14,2) := 0;
  v_vat numeric(14,2) := 0;
  v_total numeric(14,2) := 0;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'procurement']);

  IF p_project_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_PROJECT_ID: معرف المشروع مطلوب' USING ERRCODE = '22023';
  END IF;

  IF v_supplier_name IS NULL OR char_length(v_supplier_name) > 200 THEN
    RAISE EXCEPTION 'INVALID_SUPPLIER_NAME: اسم المورد مطلوب ويجب ألا يتجاوز 200 حرف' USING ERRCODE = '22023';
  END IF;

  IF v_supplier_vat IS NOT NULL AND char_length(v_supplier_vat) > 40 THEN
    RAISE EXCEPTION 'INVALID_SUPPLIER_VAT: الرقم الضريبي للمورد غير صالح' USING ERRCODE = '22023';
  END IF;

  IF v_vat_mode NOT IN ('exempt_0', 'inclusive_15', 'exclusive_15') THEN
    RAISE EXCEPTION 'INVALID_VAT_MODE: وضع الضريبة غير صالح' USING ERRCODE = '22023';
  END IF;

  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'EMPTY_PO_LINES: يجب أن يحتوي أمر الشراء على بند واحد على الأقل' USING ERRCODE = '22023';
  END IF;

  SELECT p.status INTO v_project_status
  FROM public.projects AS p
  WHERE p.id = p_project_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROJECT_NOT_FOUND: المشروع غير موجود' USING ERRCODE = 'P0002';
  END IF;

  IF v_project_status NOT IN ('planning', 'active', 'on_hold') THEN
    RAISE EXCEPTION 'PROJECT_NOT_WRITABLE: المشروع غير متاح لإنشاء أمر شراء' USING ERRCODE = '23514';
  END IF;

  IF p_procurement_item_id IS NOT NULL THEN
    SELECT pi.project_id INTO v_proc_project_id
    FROM public.procurement_items AS pi
    WHERE pi.id = p_procurement_item_id;

    IF NOT FOUND OR v_proc_project_id IS DISTINCT FROM p_project_id THEN
      RAISE EXCEPTION 'PROJECT_MISMATCH: بند المشتريات المحدد لا ينتمي لنفس المشروع' USING ERRCODE = '22023';
    END IF;
  END IF;

  v_po_number := app_private.next_project_doc_ref(p_project_id, 'PO');

  INSERT INTO public.purchase_orders (
    project_id, po_number, supplier_name, supplier_vat_no,
    procurement_item_id, status, currency, vat_mode,
    subtotal_sar, vat_sar, total_sar, notes, created_by
  ) VALUES (
    p_project_id, v_po_number, v_supplier_name, v_supplier_vat,
    p_procurement_item_id, 'draft', 'SAR', v_vat_mode,
    0, 0, 0, v_notes, v_actor.actor_id
  )
  RETURNING * INTO v_po;

  FOR v_elem IN SELECT elem FROM jsonb_array_elements(p_lines) AS elem LOOP
    v_boq_item_id := NULLIF(btrim(COALESCE(v_elem->>'boq_item_id', '')), '')::uuid;
    v_boq_line_uid := NULL;
    v_cat := lower(btrim(COALESCE(NULLIF(v_elem->>'cost_category', ''), 'material')));
    v_desc := NULLIF(btrim(COALESCE(v_elem->>'description', '')), '');
    v_unit := NULLIF(btrim(COALESCE(v_elem->>'unit', '')), '');
    v_qty := (v_elem->>'ordered_qty')::numeric;
    v_unit_price := (v_elem->>'unit_price_sar')::numeric;

    IF v_cat NOT IN ('material', 'equipment', 'direct_expense') THEN
      RAISE EXCEPTION 'INVALID_COST_CATEGORY: تصنيف التكلفة غير صالح (%)' , v_cat USING ERRCODE = '22023';
    END IF;

    IF v_desc IS NULL OR v_unit IS NULL OR v_qty IS NULL OR v_qty <= 0 OR v_unit_price IS NULL OR v_unit_price < 0 THEN
      RAISE EXCEPTION 'INVALID_PO_LINE: بيانات بند أمر الشراء غير مكتملة أو غير صالحة' USING ERRCODE = '22023';
    END IF;

    IF v_boq_item_id IS NOT NULL THEN
      SELECT b.project_id, b.line_uid
      INTO v_boq_proj, v_boq_line_uid
      FROM public.boq_items AS b
      WHERE b.id = v_boq_item_id;

      IF NOT FOUND OR v_boq_proj IS DISTINCT FROM p_project_id THEN
        RAISE EXCEPTION 'PROJECT_MISMATCH: بند جدول الكميات لا ينتمي لنفس المشروع' USING ERRCODE = '22023';
      END IF;
    END IF;

    v_net_unit := app_private.compute_net_unit_price(v_unit_price, v_vat_mode);
    IF v_vat_mode = 'inclusive_15' THEN
      v_gross_line := round(v_qty * v_unit_price, 2);
      v_net_line := round(v_gross_line / 1.15::numeric, 2);
      v_gross_total := v_gross_total + v_gross_line;
    ELSE
      v_net_line := round(v_qty * v_unit_price, 2);
    END IF;
    v_subtotal := v_subtotal + v_net_line;

    INSERT INTO public.purchase_order_lines (
      po_id, boq_item_id, boq_line_uid, cost_category,
      description, unit, ordered_qty, unit_price_sar,
      net_unit_price, line_total_sar
    ) VALUES (
      v_po.id, v_boq_item_id, v_boq_line_uid, v_cat,
      v_desc, v_unit, v_qty, v_unit_price,
      v_net_unit, v_net_line
    );
  END LOOP;

  IF v_vat_mode = 'exempt_0' THEN
    v_vat := 0;
    v_total := v_subtotal;
  ELSIF v_vat_mode = 'exclusive_15' THEN
    v_vat := round(v_subtotal * 0.15::numeric, 2);
    v_total := v_subtotal + v_vat;
  ELSE
    v_total := v_gross_total;
    v_vat := v_total - v_subtotal;
  END IF;

  UPDATE public.purchase_orders
  SET subtotal_sar = v_subtotal, vat_sar = v_vat, total_sar = v_total
  WHERE id = v_po.id
  RETURNING * INTO v_po;

  PERFORM app_private.write_audit_log(
    'purchase_orders', v_po.id, 'purchase_order_created',
    v_actor.actor_id, v_actor.actor_role, NULL, to_jsonb(v_po), NULL
  );

  RETURN to_jsonb(v_po);
END;
$$;

REVOKE ALL ON FUNCTION public.create_purchase_order(uuid, text, text, text, jsonb, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_purchase_order(uuid, text, text, text, jsonb, uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_purchase_order_draft(
  p_po_id uuid,
  p_expected_status text,
  p_supplier_name text,
  p_supplier_vat_no text,
  p_vat_mode text,
  p_lines jsonb,
  p_procurement_item_id uuid DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old_po public.purchase_orders%ROWTYPE;
  v_new_po public.purchase_orders%ROWTYPE;
  v_supplier_name text := NULLIF(btrim(COALESCE(p_supplier_name, '')), '');
  v_supplier_vat text := NULLIF(btrim(COALESCE(p_supplier_vat_no, '')), '');
  v_vat_mode text := lower(btrim(COALESCE(p_vat_mode, 'exclusive_15')));
  v_notes text := NULLIF(btrim(COALESCE(p_notes, '')), '');
  v_proc_project_id uuid;
  v_elem jsonb;
  v_boq_item_id uuid;
  v_boq_line_uid uuid;
  v_boq_proj uuid;
  v_cat text;
  v_desc text;
  v_unit text;
  v_qty numeric(14,4);
  v_unit_price numeric(14,4);
  v_net_unit numeric(16,6);
  v_gross_line numeric(14,2);
  v_net_line numeric(14,2);
  v_subtotal numeric(14,2) := 0;
  v_gross_total numeric(14,2) := 0;
  v_vat numeric(14,2) := 0;
  v_total numeric(14,2) := 0;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'procurement']);

  IF p_po_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_PO_ID: معرف أمر الشراء مطلوب' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old_po
  FROM public.purchase_orders
  WHERE id = p_po_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: أمر الشراء غير موجود' USING ERRCODE = 'P0002';
  END IF;

  IF v_old_po.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة أمر الشراء (الحالية: %، المتوقعة: %)', v_old_po.status, COALESCE(p_expected_status, 'NULL')
      USING ERRCODE = '40001';
  END IF;

  IF v_old_po.status <> 'draft' THEN
    RAISE EXCEPTION 'PO_NOT_DRAFT: يمكن تعديل بنود أمر الشراء في حالة المسودة فقط' USING ERRCODE = '23514';
  END IF;

  IF v_supplier_name IS NULL OR char_length(v_supplier_name) > 200 THEN
    RAISE EXCEPTION 'INVALID_SUPPLIER_NAME: اسم المورد مطلوب' USING ERRCODE = '22023';
  END IF;

  IF v_vat_mode NOT IN ('exempt_0', 'inclusive_15', 'exclusive_15') THEN
    RAISE EXCEPTION 'INVALID_VAT_MODE: وضع الضريبة غير صالح' USING ERRCODE = '22023';
  END IF;

  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'EMPTY_PO_LINES: يجب أن يحتوي أمر الشراء على بند واحد على الأقل' USING ERRCODE = '22023';
  END IF;

  IF p_procurement_item_id IS NOT NULL THEN
    SELECT pi.project_id INTO v_proc_project_id
    FROM public.procurement_items AS pi
    WHERE pi.id = p_procurement_item_id;

    IF NOT FOUND OR v_proc_project_id IS DISTINCT FROM v_old_po.project_id THEN
      RAISE EXCEPTION 'PROJECT_MISMATCH: بند المشتريات المحدد لا ينتمي لنفس المشروع' USING ERRCODE = '22023';
    END IF;
  END IF;

  DELETE FROM public.purchase_order_lines WHERE po_id = p_po_id;

  FOR v_elem IN SELECT elem FROM jsonb_array_elements(p_lines) AS elem LOOP
    v_boq_item_id := NULLIF(btrim(COALESCE(v_elem->>'boq_item_id', '')), '')::uuid;
    v_boq_line_uid := NULL;
    v_cat := lower(btrim(COALESCE(NULLIF(v_elem->>'cost_category', ''), 'material')));
    v_desc := NULLIF(btrim(COALESCE(v_elem->>'description', '')), '');
    v_unit := NULLIF(btrim(COALESCE(v_elem->>'unit', '')), '');
    v_qty := (v_elem->>'ordered_qty')::numeric;
    v_unit_price := (v_elem->>'unit_price_sar')::numeric;

    IF v_cat NOT IN ('material', 'equipment', 'direct_expense') THEN
      RAISE EXCEPTION 'INVALID_COST_CATEGORY: تصنيف التكلفة غير صالح (%)' , v_cat USING ERRCODE = '22023';
    END IF;

    IF v_desc IS NULL OR v_unit IS NULL OR v_qty IS NULL OR v_qty <= 0 OR v_unit_price IS NULL OR v_unit_price < 0 THEN
      RAISE EXCEPTION 'INVALID_PO_LINE: بيانات بند أمر الشراء غير مكتملة أو غير صالحة' USING ERRCODE = '22023';
    END IF;

    IF v_boq_item_id IS NOT NULL THEN
      SELECT b.project_id, b.line_uid
      INTO v_boq_proj, v_boq_line_uid
      FROM public.boq_items AS b
      WHERE b.id = v_boq_item_id;

      IF NOT FOUND OR v_boq_proj IS DISTINCT FROM v_old_po.project_id THEN
        RAISE EXCEPTION 'PROJECT_MISMATCH: بند جدول الكميات لا ينتمي لنفس المشروع' USING ERRCODE = '22023';
      END IF;
    END IF;

    v_net_unit := app_private.compute_net_unit_price(v_unit_price, v_vat_mode);
    IF v_vat_mode = 'inclusive_15' THEN
      v_gross_line := round(v_qty * v_unit_price, 2);
      v_net_line := round(v_gross_line / 1.15::numeric, 2);
      v_gross_total := v_gross_total + v_gross_line;
    ELSE
      v_net_line := round(v_qty * v_unit_price, 2);
    END IF;
    v_subtotal := v_subtotal + v_net_line;

    INSERT INTO public.purchase_order_lines (
      po_id, boq_item_id, boq_line_uid, cost_category,
      description, unit, ordered_qty, unit_price_sar,
      net_unit_price, line_total_sar
    ) VALUES (
      p_po_id, v_boq_item_id, v_boq_line_uid, v_cat,
      v_desc, v_unit, v_qty, v_unit_price,
      v_net_unit, v_net_line
    );
  END LOOP;

  IF v_vat_mode = 'exempt_0' THEN
    v_vat := 0;
    v_total := v_subtotal;
  ELSIF v_vat_mode = 'exclusive_15' THEN
    v_vat := round(v_subtotal * 0.15::numeric, 2);
    v_total := v_subtotal + v_vat;
  ELSE
    v_total := v_gross_total;
    v_vat := v_total - v_subtotal;
  END IF;

  UPDATE public.purchase_orders
  SET
    supplier_name = v_supplier_name,
    supplier_vat_no = v_supplier_vat,
    procurement_item_id = p_procurement_item_id,
    vat_mode = v_vat_mode,
    subtotal_sar = v_subtotal,
    vat_sar = v_vat,
    total_sar = v_total,
    notes = v_notes
  WHERE id = p_po_id
  RETURNING * INTO v_new_po;

  PERFORM app_private.write_audit_log(
    'purchase_orders', v_new_po.id, 'purchase_order_updated',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old_po), to_jsonb(v_new_po), NULL
  );

  RETURN to_jsonb(v_new_po);
END;
$$;

REVOKE ALL ON FUNCTION public.update_purchase_order_draft(uuid, text, text, text, text, jsonb, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_purchase_order_draft(uuid, text, text, text, text, jsonb, uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.submit_purchase_order(
  p_po_id uuid,
  p_expected_status text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old_po public.purchase_orders%ROWTYPE;
  v_new_po public.purchase_orders%ROWTYPE;
  v_line_cnt integer;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'procurement']);

  SELECT * INTO v_old_po
  FROM public.purchase_orders
  WHERE id = p_po_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: أمر الشراء غير موجود' USING ERRCODE = 'P0002';
  END IF;

  IF v_old_po.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة أمر الشراء' USING ERRCODE = '40001';
  END IF;

  IF v_old_po.status <> 'draft' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن إرسال أمر الشراء للاعتماد إلا من حالة draft' USING ERRCODE = '23514';
  END IF;

  SELECT COUNT(*)::integer INTO v_line_cnt
  FROM public.purchase_order_lines
  WHERE po_id = p_po_id;

  IF v_line_cnt = 0 THEN
    RAISE EXCEPTION 'EMPTY_PO_LINES: لا يمكن إرسال أمر شراء بدون بنود' USING ERRCODE = '23514';
  END IF;

  UPDATE public.purchase_orders
  SET status = 'pending_approval'
  WHERE id = p_po_id
  RETURNING * INTO v_new_po;

  PERFORM app_private.write_audit_log(
    'purchase_orders', v_new_po.id, 'purchase_order_submitted',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old_po), to_jsonb(v_new_po), NULL
  );

  RETURN to_jsonb(v_new_po);
END;
$$;

REVOKE ALL ON FUNCTION public.submit_purchase_order(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_purchase_order(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.approve_purchase_order(
  p_po_id uuid,
  p_expected_status text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old_po public.purchase_orders%ROWTYPE;
  v_new_po public.purchase_orders%ROWTYPE;
  v_admin_self boolean := false;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm']);

  SELECT * INTO v_old_po
  FROM public.purchase_orders
  WHERE id = p_po_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: أمر الشراء غير موجود' USING ERRCODE = 'P0002';
  END IF;

  IF v_old_po.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة أمر الشراء' USING ERRCODE = '40001';
  END IF;

  IF v_old_po.status <> 'pending_approval' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن اعتماد أمر الشراء إلا من حالة pending_approval' USING ERRCODE = '23514';
  END IF;

  IF v_old_po.created_by = v_actor.actor_id THEN
    IF v_actor.actor_role <> 'admin' THEN
      RAISE EXCEPTION 'SELF_APPROVAL_FORBIDDEN: لا يمكن لمنشئ أمر الشراء اعتماده' USING ERRCODE = '42501';
    END IF;
    v_admin_self := true;
  END IF;

  UPDATE public.purchase_orders
  SET
    status = 'issued',
    approved_by = v_actor.actor_id,
    approved_at = now()
  WHERE id = p_po_id
  RETURNING * INTO v_new_po;

  PERFORM app_private.write_audit_log(
    'purchase_orders',
    v_new_po.id,
    'purchase_order_approved',
    v_actor.actor_id,
    v_actor.actor_role,
    to_jsonb(v_old_po),
    to_jsonb(v_new_po) || jsonb_build_object('admin_self_approval', v_admin_self),
    NULL
  );

  RETURN to_jsonb(v_new_po);
END;
$$;

REVOKE ALL ON FUNCTION public.approve_purchase_order(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_purchase_order(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.close_or_cancel_purchase_order(
  p_po_id uuid,
  p_expected_status text,
  p_action text,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_action text := lower(btrim(COALESCE(p_action, '')));
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_old_po public.purchase_orders%ROWTYPE;
  v_new_po public.purchase_orders%ROWTYPE;
  v_has_confirmed_grn boolean;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm']);

  IF v_action NOT IN ('close', 'cancel') THEN
    RAISE EXCEPTION 'INVALID_ACTION: الإجراء يجب أن يكون close أو cancel' USING ERRCODE = '22023';
  END IF;

  IF v_reason IS NULL OR char_length(v_reason) > 1000 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: السبب مطلوب ويجب ألا يتجاوز 1000 حرف' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old_po
  FROM public.purchase_orders
  WHERE id = p_po_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: أمر الشراء غير موجود' USING ERRCODE = 'P0002';
  END IF;

  IF v_old_po.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة أمر الشراء' USING ERRCODE = '40001';
  END IF;

  IF v_action = 'cancel' THEN
    IF v_old_po.status NOT IN ('draft', 'pending_approval', 'issued') THEN
      RAISE EXCEPTION 'INVALID_STATUS: لا يمكن إلغاء أمر الشراء في هذه الحالة (%)' , v_old_po.status USING ERRCODE = '23514';
    END IF;

    SELECT EXISTS (
      SELECT 1 FROM public.goods_receipt_notes
      WHERE po_id = p_po_id AND status = 'confirmed'
    ) INTO v_has_confirmed_grn;

    IF v_has_confirmed_grn THEN
      RAISE EXCEPTION 'PO_HAS_CONFIRMED_GRNS: لا يمكن إلغاء أمر شراء له أذونات استلام معتمدة؛ يمكن إغلاقه فقط'
        USING ERRCODE = '23514';
    END IF;

    UPDATE public.purchase_orders
    SET status = 'cancelled', cancel_reason = v_reason
    WHERE id = p_po_id
    RETURNING * INTO v_new_po;
  ELSE
    IF v_old_po.status NOT IN ('issued', 'partially_received', 'received') THEN
      RAISE EXCEPTION 'INVALID_STATUS: لا يمكن إغلاق أمر الشراء إلا بعد إصداره' USING ERRCODE = '23514';
    END IF;

    UPDATE public.purchase_orders
    SET status = 'closed', closed_reason = v_reason
    WHERE id = p_po_id
    RETURNING * INTO v_new_po;
  END IF;

  PERFORM app_private.write_audit_log(
    'purchase_orders', v_new_po.id, 'purchase_order_' || v_action || 'd',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old_po), to_jsonb(v_new_po), v_reason
  );

  RETURN to_jsonb(v_new_po);
END;
$$;

REVOKE ALL ON FUNCTION public.close_or_cancel_purchase_order(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_or_cancel_purchase_order(uuid, text, text, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 11. GRN RPCs (Includes ZERO-SAR site_engineer PO Line Helper)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_assigned_po_lines_for_grn(
  p_project_id uuid DEFAULT NULL
)
RETURNS TABLE (
  po_id uuid,
  po_line_id uuid,
  project_id uuid,
  po_number text,
  supplier_name text,
  description text,
  unit text,
  ordered_qty numeric(14,4),
  already_received_qty numeric(14,4)
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(
    ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement', 'site_engineer']
  );

  IF v_actor.actor_role = 'site_engineer' THEN
    IF p_project_id IS NOT NULL AND NOT app_private.is_assigned_to_project(p_project_id) THEN
      RETURN;
    END IF;

    RETURN QUERY
      SELECT
        po.id AS po_id,
        pol.id AS po_line_id,
        po.project_id,
        po.po_number,
        po.supplier_name,
        pol.description,
        pol.unit,
        pol.ordered_qty,
        COALESCE(SUM(CASE WHEN g.id IS NOT NULL THEN gl.accepted_qty ELSE 0 END), 0)::numeric(14,4) AS already_received_qty
      FROM public.purchase_orders AS po
      JOIN public.purchase_order_lines AS pol ON pol.po_id = po.id
      LEFT JOIN public.goods_receipt_lines AS gl ON gl.po_line_id = pol.id
      LEFT JOIN public.goods_receipt_notes AS g
        ON g.id = gl.grn_id AND g.status = 'confirmed'
      WHERE po.status IN ('issued', 'partially_received')
        AND app_private.is_assigned_to_project(po.project_id)
        AND (p_project_id IS NULL OR po.project_id = p_project_id)
      GROUP BY po.id, pol.id, po.project_id, po.po_number, po.supplier_name, pol.description, pol.unit, pol.ordered_qty
      ORDER BY po.po_number ASC, pol.created_at ASC;
    RETURN;
  END IF;

  RETURN QUERY
    SELECT
      po.id AS po_id,
      pol.id AS po_line_id,
      po.project_id,
      po.po_number,
      po.supplier_name,
      pol.description,
      pol.unit,
      pol.ordered_qty,
      COALESCE(SUM(CASE WHEN g.id IS NOT NULL THEN gl.accepted_qty ELSE 0 END), 0)::numeric(14,4) AS already_received_qty
    FROM public.purchase_orders AS po
    JOIN public.purchase_order_lines AS pol ON pol.po_id = po.id
    LEFT JOIN public.goods_receipt_lines AS gl ON gl.po_line_id = pol.id
    LEFT JOIN public.goods_receipt_notes AS g
      ON g.id = gl.grn_id AND g.status = 'confirmed'
    WHERE po.status IN ('issued', 'partially_received')
      AND (p_project_id IS NULL OR po.project_id = p_project_id)
    GROUP BY po.id, pol.id, po.project_id, po.po_number, po.supplier_name, pol.description, pol.unit, pol.ordered_qty
    ORDER BY po.po_number ASC, pol.created_at ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_assigned_po_lines_for_grn(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_assigned_po_lines_for_grn(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_grn(
  p_project_id uuid,
  p_po_id uuid,
  p_received_date date,
  p_lines jsonb,
  p_delivery_note_ref text DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_po public.purchase_orders%ROWTYPE;
  v_grn_number text;
  v_grn public.goods_receipt_notes%ROWTYPE;
  v_elem jsonb;
  v_po_line_id uuid;
  v_seen_ids uuid[] := ARRAY[]::uuid[];
  v_pol public.purchase_order_lines%ROWTYPE;
  v_rec_qty numeric(14,4);
  v_acc_qty numeric(14,4);
  v_rej_qty numeric(14,4);
  v_rej_reason text;
  v_prior_acc numeric(14,4);
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'procurement', 'site_engineer']);

  IF p_project_id IS NULL OR p_po_id IS NULL OR p_received_date IS NULL THEN
    RAISE EXCEPTION 'INVALID_GRN_INPUT: المشروع وأمر الشراء وتاريخ الاستلام مطلوبة' USING ERRCODE = '22023';
  END IF;

  IF v_actor.actor_role = 'site_engineer' AND NOT app_private.is_assigned_to_project(p_project_id) THEN
    RAISE EXCEPTION 'NOT_ASSIGNED: غير مصرح لك بإنشاء إذن استلام خارج مشاريعك المسندة' USING ERRCODE = '42501';
  END IF;

  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'EMPTY_GRN_LINES: يجب أن يحتوي إذن الاستلام على بند واحد على الأقل' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_po
  FROM public.purchase_orders
  WHERE id = p_po_id
  FOR SHARE;

  IF NOT FOUND OR v_po.project_id IS DISTINCT FROM p_project_id THEN
    RAISE EXCEPTION 'PROJECT_MISMATCH: أمر الشراء غير موجود أو لا ينتمي لنفس المشروع' USING ERRCODE = '22023';
  END IF;

  IF v_po.status NOT IN ('issued', 'partially_received') THEN
    RAISE EXCEPTION 'PO_NOT_RECEIVABLE: لا يمكن إنشاء إذن استلام إلا لأمر شراء صادر أو مستلم جزئياً (الحالة: %)', v_po.status
      USING ERRCODE = '23514';
  END IF;

  v_grn_number := app_private.next_project_doc_ref(p_project_id, 'GRN');

  INSERT INTO public.goods_receipt_notes (
    project_id, po_id, grn_number, received_date,
    delivery_note_ref, received_by, status, notes
  ) VALUES (
    p_project_id, p_po_id, v_grn_number, p_received_date,
    NULLIF(btrim(COALESCE(p_delivery_note_ref, '')), ''),
    v_actor.actor_id, 'draft',
    NULLIF(btrim(COALESCE(p_notes, '')), '')
  )
  RETURNING * INTO v_grn;

  FOR v_elem IN SELECT elem FROM jsonb_array_elements(p_lines) AS elem LOOP
    v_po_line_id := NULLIF(btrim(COALESCE(v_elem->>'po_line_id', '')), '')::uuid;
    v_rec_qty := (v_elem->>'received_qty')::numeric;
    v_acc_qty := (v_elem->>'accepted_qty')::numeric;
    v_rej_qty := (v_elem->>'rejected_qty')::numeric;
    v_rej_reason := NULLIF(btrim(COALESCE(v_elem->>'rejection_reason', '')), '');

    IF v_po_line_id IS NULL OR v_rec_qty IS NULL OR v_rec_qty <= 0
       OR v_acc_qty IS NULL OR v_acc_qty < 0 OR v_rej_qty IS NULL OR v_rej_qty < 0
       OR (v_acc_qty + v_rej_qty) <> v_rec_qty THEN
      RAISE EXCEPTION 'INVALID_GRN_LINE: بيانات بند الاستلام غير صالحة' USING ERRCODE = '22023';
    END IF;

    IF v_rej_qty > 0 AND v_rej_reason IS NULL THEN
      RAISE EXCEPTION 'REJECTION_REASON_REQUIRED: يجب ذكر سبب الرفض عند وجود كمية مرفوضة' USING ERRCODE = '22023';
    END IF;

    IF v_po_line_id = ANY(v_seen_ids) THEN
      RAISE EXCEPTION 'DUPLICATE_PO_LINE: لا يمكن تكرار نفس بند أمر الشراء داخل إذن استلام واحد' USING ERRCODE = '23505';
    END IF;
    v_seen_ids := array_append(v_seen_ids, v_po_line_id);

    SELECT * INTO v_pol
    FROM public.purchase_order_lines
    WHERE id = v_po_line_id AND po_id = p_po_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'PO_LINE_MISMATCH: بند أمر الشراء لا ينتمي لأمر الشراء المحدد' USING ERRCODE = '22023';
    END IF;

    SELECT COALESCE(SUM(gl.accepted_qty), 0)
    INTO v_prior_acc
    FROM public.goods_receipt_lines AS gl
    JOIN public.goods_receipt_notes AS g ON g.id = gl.grn_id
    WHERE g.po_id = p_po_id
      AND g.status = 'confirmed'
      AND gl.po_line_id = v_po_line_id;

    IF (v_prior_acc + v_acc_qty) > v_pol.ordered_qty THEN
      RAISE EXCEPTION 'OVER_DELIVERY_BLOCKED: الكمية المقبولة التراكمية (%) تتجاوز الكمية المطلوبة (%)؛ يلزم أمر شراء إضافي',
        (v_prior_acc + v_acc_qty), v_pol.ordered_qty
        USING ERRCODE = '23514';
    END IF;

    INSERT INTO public.goods_receipt_lines (
      grn_id, po_line_id, received_qty, accepted_qty, rejected_qty, rejection_reason
    ) VALUES (
      v_grn.id, v_po_line_id, v_rec_qty, v_acc_qty, v_rej_qty, v_rej_reason
    );
  END LOOP;

  PERFORM app_private.write_audit_log(
    'goods_receipt_notes', v_grn.id, 'grn_created',
    v_actor.actor_id, v_actor.actor_role, NULL, to_jsonb(v_grn), NULL
  );

  RETURN to_jsonb(v_grn);
END;
$$;

REVOKE ALL ON FUNCTION public.create_grn(uuid, uuid, date, jsonb, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_grn(uuid, uuid, date, jsonb, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_grn_draft(
  p_grn_id uuid,
  p_expected_status text,
  p_received_date date,
  p_lines jsonb,
  p_delivery_note_ref text DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old_grn public.goods_receipt_notes%ROWTYPE;
  v_new_grn public.goods_receipt_notes%ROWTYPE;
  v_elem jsonb;
  v_po_line_id uuid;
  v_seen_ids uuid[] := ARRAY[]::uuid[];
  v_pol public.purchase_order_lines%ROWTYPE;
  v_rec_qty numeric(14,4);
  v_acc_qty numeric(14,4);
  v_rej_qty numeric(14,4);
  v_rej_reason text;
  v_prior_acc numeric(14,4);
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'procurement', 'site_engineer']);

  SELECT * INTO v_old_grn
  FROM public.goods_receipt_notes
  WHERE id = p_grn_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: إذن الاستلام غير موجود' USING ERRCODE = 'P0002';
  END IF;

  IF v_actor.actor_role = 'site_engineer' AND NOT app_private.is_assigned_to_project(v_old_grn.project_id) THEN
    RAISE EXCEPTION 'NOT_ASSIGNED: غير مصرح لك بتعديل إذن استلام خارج مشاريعك المسندة' USING ERRCODE = '42501';
  END IF;

  IF v_old_grn.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة إذن الاستلام' USING ERRCODE = '40001';
  END IF;

  IF v_old_grn.status <> 'draft' THEN
    RAISE EXCEPTION 'GRN_NOT_DRAFT: لا يمكن تعديل إذن الاستلام إلا في حالة مسودة' USING ERRCODE = '23514';
  END IF;

  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'EMPTY_GRN_LINES: يجب أن يحتوي إذن الاستلام على بند واحد على الأقل' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.goods_receipt_lines WHERE grn_id = p_grn_id;

  FOR v_elem IN SELECT elem FROM jsonb_array_elements(p_lines) AS elem LOOP
    v_po_line_id := NULLIF(btrim(COALESCE(v_elem->>'po_line_id', '')), '')::uuid;
    v_rec_qty := (v_elem->>'received_qty')::numeric;
    v_acc_qty := (v_elem->>'accepted_qty')::numeric;
    v_rej_qty := (v_elem->>'rejected_qty')::numeric;
    v_rej_reason := NULLIF(btrim(COALESCE(v_elem->>'rejection_reason', '')), '');

    IF v_po_line_id IS NULL OR v_rec_qty IS NULL OR v_rec_qty <= 0
       OR v_acc_qty IS NULL OR v_acc_qty < 0 OR v_rej_qty IS NULL OR v_rej_qty < 0
       OR (v_acc_qty + v_rej_qty) <> v_rec_qty THEN
      RAISE EXCEPTION 'INVALID_GRN_LINE: بيانات بند الاستلام غير صالحة' USING ERRCODE = '22023';
    END IF;

    IF v_rej_qty > 0 AND v_rej_reason IS NULL THEN
      RAISE EXCEPTION 'REJECTION_REASON_REQUIRED: يجب ذكر سبب الرفض عند وجود كمية مرفوضة' USING ERRCODE = '22023';
    END IF;

    IF v_po_line_id = ANY(v_seen_ids) THEN
      RAISE EXCEPTION 'DUPLICATE_PO_LINE: لا يمكن تكرار نفس بند أمر الشراء داخل إذن استلام واحد' USING ERRCODE = '23505';
    END IF;
    v_seen_ids := array_append(v_seen_ids, v_po_line_id);

    SELECT * INTO v_pol
    FROM public.purchase_order_lines
    WHERE id = v_po_line_id AND po_id = v_old_grn.po_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'PO_LINE_MISMATCH: بند أمر الشراء لا ينتمي لأمر الشراء المحدد' USING ERRCODE = '22023';
    END IF;

    SELECT COALESCE(SUM(gl.accepted_qty), 0)
    INTO v_prior_acc
    FROM public.goods_receipt_lines AS gl
    JOIN public.goods_receipt_notes AS g ON g.id = gl.grn_id
    WHERE g.po_id = v_old_grn.po_id
      AND g.status = 'confirmed'
      AND gl.po_line_id = v_po_line_id;

    IF (v_prior_acc + v_acc_qty) > v_pol.ordered_qty THEN
      RAISE EXCEPTION 'OVER_DELIVERY_BLOCKED: الكمية المقبولة التراكمية تتجاوز الكمية المطلوبة' USING ERRCODE = '23514';
    END IF;

    INSERT INTO public.goods_receipt_lines (
      grn_id, po_line_id, received_qty, accepted_qty, rejected_qty, rejection_reason
    ) VALUES (
      p_grn_id, v_po_line_id, v_rec_qty, v_acc_qty, v_rej_qty, v_rej_reason
    );
  END LOOP;

  UPDATE public.goods_receipt_notes
  SET
    received_date = COALESCE(p_received_date, v_old_grn.received_date),
    delivery_note_ref = NULLIF(btrim(COALESCE(p_delivery_note_ref, '')), ''),
    notes = NULLIF(btrim(COALESCE(p_notes, '')), '')
  WHERE id = p_grn_id
  RETURNING * INTO v_new_grn;

  PERFORM app_private.write_audit_log(
    'goods_receipt_notes', v_new_grn.id, 'grn_updated',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old_grn), to_jsonb(v_new_grn), NULL
  );

  RETURN to_jsonb(v_new_grn);
END;
$$;

REVOKE ALL ON FUNCTION public.update_grn_draft(uuid, text, date, jsonb, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_grn_draft(uuid, text, date, jsonb, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.confirm_grn(
  p_grn_id uuid,
  p_expected_status text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old_grn public.goods_receipt_notes%ROWTYPE;
  v_new_grn public.goods_receipt_notes%ROWTYPE;
  v_po public.purchase_orders%ROWTYPE;
  v_line record;
  v_prior_acc numeric(14,4);
  v_po_status text;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'procurement', 'site_engineer']);

  SELECT * INTO v_old_grn
  FROM public.goods_receipt_notes
  WHERE id = p_grn_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: إذن الاستلام غير موجود' USING ERRCODE = 'P0002';
  END IF;

  IF v_actor.actor_role = 'site_engineer' AND NOT app_private.is_assigned_to_project(v_old_grn.project_id) THEN
    RAISE EXCEPTION 'NOT_ASSIGNED: غير مصرح لك باعتماد إذن استلام خارج مشاريعك المسندة' USING ERRCODE = '42501';
  END IF;

  -- Lock order: PO -> PO lines (stable order) -> GRN
  SELECT * INTO v_po
  FROM public.purchase_orders
  WHERE id = v_old_grn.po_id
  FOR UPDATE;

  PERFORM 1 FROM public.purchase_order_lines
  WHERE po_id = v_po.id
  ORDER BY id ASC
  FOR UPDATE;

  SELECT * INTO v_old_grn
  FROM public.goods_receipt_notes
  WHERE id = p_grn_id
  FOR UPDATE;

  IF v_old_grn.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة إذن الاستلام' USING ERRCODE = '40001';
  END IF;

  IF v_old_grn.status <> 'draft' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن اعتماد إذن الاستلام إلا من حالة draft' USING ERRCODE = '23514';
  END IF;

  IF v_po.status NOT IN ('issued', 'partially_received') THEN
    RAISE EXCEPTION 'PO_NOT_RECEIVABLE: أمر الشراء غير قابل للاستلام (الحالة: %)', v_po.status USING ERRCODE = '23514';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.attachments AS a
    WHERE a.entity_type = 'grn'
      AND a.entity_id = p_grn_id
      AND a.category = 'delivery_note'
      AND a.status = 'ready'
      AND a.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'GRN_EVIDENCE_REQUIRED: يتطلب اعتماد إذن الاستلام وجود مرفق إشعار تسليم (delivery_note) معتمد'
      USING ERRCODE = '23514';
  END IF;

  -- Re-check cumulative accepted <= ordered_qty under PO line lock
  FOR v_line IN
    SELECT gl.po_line_id, gl.accepted_qty, pol.ordered_qty
    FROM public.goods_receipt_lines AS gl
    JOIN public.purchase_order_lines AS pol ON pol.id = gl.po_line_id
    WHERE gl.grn_id = p_grn_id
    ORDER BY gl.po_line_id ASC
  LOOP
    SELECT COALESCE(SUM(ogl.accepted_qty), 0)
    INTO v_prior_acc
    FROM public.goods_receipt_lines AS ogl
    JOIN public.goods_receipt_notes AS og ON og.id = ogl.grn_id
    WHERE og.po_id = v_po.id
      AND og.status = 'confirmed'
      AND ogl.po_line_id = v_line.po_line_id;

    IF (v_prior_acc + v_line.accepted_qty) > v_line.ordered_qty THEN
      RAISE EXCEPTION 'OVER_DELIVERY_BLOCKED: الكمية المقبولة التراكمية تتجاوز الكمية المطلوبة في أمر الشراء'
        USING ERRCODE = '23514';
    END IF;
  END LOOP;

  UPDATE public.goods_receipt_notes
  SET
    status = 'confirmed',
    confirmed_by = v_actor.actor_id,
    confirmed_at = now()
  WHERE id = p_grn_id
  RETURNING * INTO v_new_grn;

  v_po_status := app_private.refresh_po_receive_status(v_po.id);

  PERFORM app_private.write_audit_log(
    'goods_receipt_notes', v_new_grn.id, 'grn_confirmed',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old_grn),
    to_jsonb(v_new_grn) || jsonb_build_object('po_status', v_po_status), NULL
  );

  RETURN to_jsonb(v_new_grn);
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_grn(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_grn(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_grn(
  p_grn_id uuid,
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
  v_old_grn public.goods_receipt_notes%ROWTYPE;
  v_new_grn public.goods_receipt_notes%ROWTYPE;
  v_line record;
  v_remaining_acc numeric(14,4);
  v_invoiced_qty numeric(14,4);
  v_po_status text;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'procurement']);

  IF v_reason IS NULL OR char_length(v_reason) > 1000 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: سبب إلغاء إذن الاستلام مطلوب' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old_grn
  FROM public.goods_receipt_notes
  WHERE id = p_grn_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: إذن الاستلام غير موجود' USING ERRCODE = 'P0002';
  END IF;

  PERFORM 1 FROM public.purchase_orders WHERE id = v_old_grn.po_id FOR UPDATE;
  PERFORM 1 FROM public.purchase_order_lines WHERE po_id = v_old_grn.po_id ORDER BY id ASC FOR UPDATE;

  SELECT * INTO v_old_grn
  FROM public.goods_receipt_notes
  WHERE id = p_grn_id
  FOR UPDATE;

  IF v_old_grn.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة إذن الاستلام' USING ERRCODE = '40001';
  END IF;

  IF v_old_grn.status = 'cancelled' THEN
    RAISE EXCEPTION 'INVALID_STATUS: إذن الاستلام ملغي مسبقاً' USING ERRCODE = '23514';
  END IF;

  IF v_old_grn.status = 'confirmed' AND v_actor.actor_role NOT IN ('admin', 'pm') THEN
    RAISE EXCEPTION 'FORBIDDEN: إلغاء إذن استلام معتمد متاح لمدير المشروع أو مدير النظام فقط' USING ERRCODE = '42501';
  END IF;

  -- Cannot cancel confirmed GRN if remaining accepted qty would drop below already-invoiced qty
  IF v_old_grn.status = 'confirmed' THEN
    FOR v_line IN
      SELECT gl.po_line_id
      FROM public.goods_receipt_lines AS gl
      WHERE gl.grn_id = p_grn_id
      ORDER BY gl.po_line_id ASC
    LOOP
      SELECT COALESCE(SUM(ogl.accepted_qty), 0)
      INTO v_remaining_acc
      FROM public.goods_receipt_lines AS ogl
      JOIN public.goods_receipt_notes AS og ON og.id = ogl.grn_id
      WHERE og.po_id = v_old_grn.po_id
        AND og.status = 'confirmed'
        AND og.id <> p_grn_id
        AND ogl.po_line_id = v_line.po_line_id;

      SELECT COALESCE(SUM(sil.invoiced_qty), 0)
      INTO v_invoiced_qty
      FROM public.supplier_invoice_lines AS sil
      JOIN public.supplier_invoices AS si ON si.id = sil.invoice_id
      WHERE si.po_id = v_old_grn.po_id
        AND si.status IN ('approved', 'paid')
        AND sil.po_line_id = v_line.po_line_id;

      IF v_remaining_acc < v_invoiced_qty THEN
        RAISE EXCEPTION 'GRN_CANCEL_BELOW_INVOICED: لا يمكن إلغاء إذن الاستلام لأن الكمية المقبولة المتبقية (%) أقل من المفوترة (%)' ,
          v_remaining_acc, v_invoiced_qty
          USING ERRCODE = '23514';
      END IF;
    END LOOP;
  END IF;

  UPDATE public.goods_receipt_notes
  SET status = 'cancelled', cancel_reason = v_reason
  WHERE id = p_grn_id
  RETURNING * INTO v_new_grn;

  v_po_status := app_private.refresh_po_receive_status(v_old_grn.po_id);

  PERFORM app_private.write_audit_log(
    'goods_receipt_notes', v_new_grn.id, 'grn_cancelled',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old_grn),
    to_jsonb(v_new_grn) || jsonb_build_object('po_status', v_po_status), v_reason
  );

  RETURN to_jsonb(v_new_grn);
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_grn(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_grn(uuid, text, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 12. Supplier Invoice RPCs (3-Way Match, Override, Approval + Amendment A/C, Pay, Void)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_supplier_invoice(
  p_project_id uuid,
  p_po_id uuid,
  p_invoice_number text,
  p_invoice_date date,
  p_due_date date,
  p_vat_mode text,
  p_lines jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_inv_no text := NULLIF(btrim(COALESCE(p_invoice_number, '')), '');
  v_vat_mode text := lower(btrim(COALESCE(p_vat_mode, 'exclusive_15')));
  v_po public.purchase_orders%ROWTYPE;
  v_dedup_key text;
  v_inv public.supplier_invoices%ROWTYPE;
  v_elem jsonb;
  v_po_line_id uuid;
  v_seen_ids uuid[] := ARRAY[]::uuid[];
  v_qty numeric(14,4);
  v_unit_price numeric(14,4);
  v_net_unit numeric(16,6);
  v_gross_line numeric(14,2);
  v_net_line numeric(14,2);
  v_subtotal numeric(14,2) := 0;
  v_gross_total numeric(14,2) := 0;
  v_vat numeric(14,2) := 0;
  v_total numeric(14,2) := 0;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'finance', 'procurement']);

  IF p_project_id IS NULL OR p_po_id IS NULL OR v_inv_no IS NULL
     OR p_invoice_date IS NULL OR p_due_date IS NULL OR p_due_date < p_invoice_date THEN
    RAISE EXCEPTION 'INVALID_INVOICE_INPUT: بيانات فاتورة المورد غير مكتملة أو التواريخ غير صالحة' USING ERRCODE = '22023';
  END IF;

  IF v_vat_mode NOT IN ('exempt_0', 'inclusive_15', 'exclusive_15') THEN
    RAISE EXCEPTION 'INVALID_VAT_MODE: وضع الضريبة غير صالح' USING ERRCODE = '22023';
  END IF;

  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'EMPTY_INVOICE_LINES: يجب أن تحتوي الفاتورة على بند واحد على الأقل' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_po
  FROM public.purchase_orders
  WHERE id = p_po_id
  FOR SHARE;

  IF NOT FOUND OR v_po.project_id IS DISTINCT FROM p_project_id THEN
    RAISE EXCEPTION 'PROJECT_MISMATCH: أمر الشراء غير موجود أو لا ينتمي لنفس المشروع' USING ERRCODE = '22023';
  END IF;

  IF v_po.status NOT IN ('issued', 'partially_received', 'received', 'closed') THEN
    RAISE EXCEPTION 'PO_NOT_INVOICEABLE: لا يمكن إنشاء فاتورة لأمر شراء غير صادر أو ملغي' USING ERRCODE = '23514';
  END IF;

  v_dedup_key := app_private.compute_supplier_dedup_key(v_po.supplier_vat_no, v_po.supplier_name);

  BEGIN
    INSERT INTO public.supplier_invoices (
      project_id, po_id, invoice_number, supplier_dedup_key,
      invoice_date, due_date, vat_mode,
      subtotal_sar, vat_sar, total_sar,
      match_status, status, created_by
    ) VALUES (
      p_project_id, p_po_id, v_inv_no, v_dedup_key,
      p_invoice_date, p_due_date, v_vat_mode,
      0, 0, 0,
      'pending', 'draft', v_actor.actor_id
    )
    RETURNING * INTO v_inv;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'DUPLICATE_SUPPLIER_INVOICE: رقم فاتورة المورد مسجل مسبقاً لهذا المورد'
      USING ERRCODE = '23505';
  END;

  FOR v_elem IN SELECT elem FROM jsonb_array_elements(p_lines) AS elem LOOP
    v_po_line_id := NULLIF(btrim(COALESCE(v_elem->>'po_line_id', '')), '')::uuid;
    v_qty := (v_elem->>'invoiced_qty')::numeric;
    v_unit_price := (v_elem->>'invoiced_unit_price_sar')::numeric;

    IF v_po_line_id IS NULL OR v_qty IS NULL OR v_qty <= 0 OR v_unit_price IS NULL OR v_unit_price < 0 THEN
      RAISE EXCEPTION 'INVALID_INVOICE_LINE: بيانات بند الفاتورة غير صالحة' USING ERRCODE = '22023';
    END IF;

    IF v_po_line_id = ANY(v_seen_ids) THEN
      RAISE EXCEPTION 'DUPLICATE_PO_LINE: لا يمكن تكرار نفس بند أمر الشراء داخل فاتورة واحدة' USING ERRCODE = '23505';
    END IF;
    v_seen_ids := array_append(v_seen_ids, v_po_line_id);

    IF NOT EXISTS (
      SELECT 1 FROM public.purchase_order_lines
      WHERE id = v_po_line_id AND po_id = p_po_id
    ) THEN
      RAISE EXCEPTION 'PO_LINE_MISMATCH: بند أمر الشراء لا ينتمي لأمر الشراء المحدد' USING ERRCODE = '22023';
    END IF;

    v_net_unit := app_private.compute_net_unit_price(v_unit_price, v_vat_mode);
    IF v_vat_mode = 'inclusive_15' THEN
      v_gross_line := round(v_qty * v_unit_price, 2);
      v_net_line := round(v_gross_line / 1.15::numeric, 2);
      v_gross_total := v_gross_total + v_gross_line;
    ELSE
      v_net_line := round(v_qty * v_unit_price, 2);
    END IF;
    v_subtotal := v_subtotal + v_net_line;

    INSERT INTO public.supplier_invoice_lines (
      invoice_id, po_line_id, invoiced_qty, invoiced_unit_price_sar,
      net_unit_price, line_total_sar
    ) VALUES (
      v_inv.id, v_po_line_id, v_qty, v_unit_price,
      v_net_unit, v_net_line
    );
  END LOOP;

  IF v_vat_mode = 'exempt_0' THEN
    v_vat := 0;
    v_total := v_subtotal;
  ELSIF v_vat_mode = 'exclusive_15' THEN
    v_vat := round(v_subtotal * 0.15::numeric, 2);
    v_total := v_subtotal + v_vat;
  ELSE
    v_total := v_gross_total;
    v_vat := v_total - v_subtotal;
  END IF;

  UPDATE public.supplier_invoices
  SET subtotal_sar = v_subtotal, vat_sar = v_vat, total_sar = v_total
  WHERE id = v_inv.id
  RETURNING * INTO v_inv;

  PERFORM app_private.write_audit_log(
    'supplier_invoices', v_inv.id, 'supplier_invoice_created',
    v_actor.actor_id, v_actor.actor_role, NULL, to_jsonb(v_inv), NULL
  );

  RETURN to_jsonb(v_inv);
END;
$$;

REVOKE ALL ON FUNCTION public.create_supplier_invoice(uuid, uuid, text, date, date, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_supplier_invoice(uuid, uuid, text, date, date, text, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_supplier_invoice_draft(
  p_invoice_id uuid,
  p_expected_status text,
  p_invoice_number text,
  p_invoice_date date,
  p_due_date date,
  p_vat_mode text,
  p_lines jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old_inv public.supplier_invoices%ROWTYPE;
  v_new_inv public.supplier_invoices%ROWTYPE;
  v_inv_no text := NULLIF(btrim(COALESCE(p_invoice_number, '')), '');
  v_vat_mode text := lower(btrim(COALESCE(p_vat_mode, 'exclusive_15')));
  v_elem jsonb;
  v_po_line_id uuid;
  v_seen_ids uuid[] := ARRAY[]::uuid[];
  v_qty numeric(14,4);
  v_unit_price numeric(14,4);
  v_net_unit numeric(16,6);
  v_gross_line numeric(14,2);
  v_net_line numeric(14,2);
  v_subtotal numeric(14,2) := 0;
  v_gross_total numeric(14,2) := 0;
  v_vat numeric(14,2) := 0;
  v_total numeric(14,2) := 0;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'finance', 'procurement']);

  SELECT * INTO v_old_inv
  FROM public.supplier_invoices
  WHERE id = p_invoice_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: فاتورة المورد غير موجودة' USING ERRCODE = 'P0002';
  END IF;

  IF v_old_inv.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة فاتورة المورد' USING ERRCODE = '40001';
  END IF;

  IF v_old_inv.status <> 'draft' THEN
    RAISE EXCEPTION 'INVOICE_NOT_DRAFT: لا يمكن تعديل فاتورة المورد إلا في حالة المسودة' USING ERRCODE = '23514';
  END IF;

  IF v_inv_no IS NULL OR p_invoice_date IS NULL OR p_due_date IS NULL OR p_due_date < p_invoice_date THEN
    RAISE EXCEPTION 'INVALID_INVOICE_INPUT: بيانات فاتورة المورد غير صالحة' USING ERRCODE = '22023';
  END IF;

  IF v_vat_mode NOT IN ('exempt_0', 'inclusive_15', 'exclusive_15') THEN
    RAISE EXCEPTION 'INVALID_VAT_MODE: وضع الضريبة غير صالح' USING ERRCODE = '22023';
  END IF;

  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'EMPTY_INVOICE_LINES: يجب أن تحتوي الفاتورة على بند واحد على الأقل' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.supplier_invoice_lines WHERE invoice_id = p_invoice_id;

  FOR v_elem IN SELECT elem FROM jsonb_array_elements(p_lines) AS elem LOOP
    v_po_line_id := NULLIF(btrim(COALESCE(v_elem->>'po_line_id', '')), '')::uuid;
    v_qty := (v_elem->>'invoiced_qty')::numeric;
    v_unit_price := (v_elem->>'invoiced_unit_price_sar')::numeric;

    IF v_po_line_id IS NULL OR v_qty IS NULL OR v_qty <= 0 OR v_unit_price IS NULL OR v_unit_price < 0 THEN
      RAISE EXCEPTION 'INVALID_INVOICE_LINE: بيانات بند الفاتورة غير صالحة' USING ERRCODE = '22023';
    END IF;

    IF v_po_line_id = ANY(v_seen_ids) THEN
      RAISE EXCEPTION 'DUPLICATE_PO_LINE: لا يمكن تكرار نفس بند أمر الشراء داخل فاتورة واحدة' USING ERRCODE = '23505';
    END IF;
    v_seen_ids := array_append(v_seen_ids, v_po_line_id);

    IF NOT EXISTS (
      SELECT 1 FROM public.purchase_order_lines
      WHERE id = v_po_line_id AND po_id = v_old_inv.po_id
    ) THEN
      RAISE EXCEPTION 'PO_LINE_MISMATCH: بند أمر الشراء لا ينتمي لأمر الشراء المحدد' USING ERRCODE = '22023';
    END IF;

    v_net_unit := app_private.compute_net_unit_price(v_unit_price, v_vat_mode);
    IF v_vat_mode = 'inclusive_15' THEN
      v_gross_line := round(v_qty * v_unit_price, 2);
      v_net_line := round(v_gross_line / 1.15::numeric, 2);
      v_gross_total := v_gross_total + v_gross_line;
    ELSE
      v_net_line := round(v_qty * v_unit_price, 2);
    END IF;
    v_subtotal := v_subtotal + v_net_line;

    INSERT INTO public.supplier_invoice_lines (
      invoice_id, po_line_id, invoiced_qty, invoiced_unit_price_sar,
      net_unit_price, line_total_sar
    ) VALUES (
      p_invoice_id, v_po_line_id, v_qty, v_unit_price,
      v_net_unit, v_net_line
    );
  END LOOP;

  IF v_vat_mode = 'exempt_0' THEN
    v_vat := 0;
    v_total := v_subtotal;
  ELSIF v_vat_mode = 'exclusive_15' THEN
    v_vat := round(v_subtotal * 0.15::numeric, 2);
    v_total := v_subtotal + v_vat;
  ELSE
    v_total := v_gross_total;
    v_vat := v_total - v_subtotal;
  END IF;

  BEGIN
    UPDATE public.supplier_invoices
    SET
      invoice_number = v_inv_no,
      invoice_date = p_invoice_date,
      due_date = p_due_date,
      vat_mode = v_vat_mode,
      subtotal_sar = v_subtotal,
      vat_sar = v_vat,
      total_sar = v_total,
      -- Any line change resets match and override
      match_status = 'pending',
      match_variance_notes = NULL,
      has_qty_variance = false,
      has_price_variance = false,
      has_vat_mode_warning = false,
      override_reason = NULL,
      override_by = NULL,
      override_at = NULL
    WHERE id = p_invoice_id
    RETURNING * INTO v_new_inv;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'DUPLICATE_SUPPLIER_INVOICE: رقم فاتورة المورد مسجل مسبقاً لهذا المورد'
      USING ERRCODE = '23505';
  END;

  PERFORM app_private.write_audit_log(
    'supplier_invoices', v_new_inv.id, 'supplier_invoice_updated',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old_inv), to_jsonb(v_new_inv), NULL
  );

  RETURN to_jsonb(v_new_inv);
END;
$$;

REVOKE ALL ON FUNCTION public.update_supplier_invoice_draft(uuid, text, text, date, date, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_supplier_invoice_draft(uuid, text, text, date, date, text, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.submit_supplier_invoice(
  p_invoice_id uuid,
  p_expected_status text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old_inv public.supplier_invoices%ROWTYPE;
  v_new_inv public.supplier_invoices%ROWTYPE;
  v_match record;
  v_next_match_status text;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'finance', 'procurement']);

  SELECT * INTO v_old_inv
  FROM public.supplier_invoices
  WHERE id = p_invoice_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: فاتورة المورد غير موجودة' USING ERRCODE = 'P0002';
  END IF;

  IF v_old_inv.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة فاتورة المورد' USING ERRCODE = '40001';
  END IF;

  IF v_old_inv.status <> 'draft' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن إرسال فاتورة المورد إلا من حالة draft' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_match
  FROM app_private.evaluate_supplier_invoice_match(p_invoice_id);

  IF v_match.has_qty_variance OR v_match.has_price_variance THEN
    v_next_match_status := 'variance_blocked';
  ELSE
    v_next_match_status := 'matched';
  END IF;

  UPDATE public.supplier_invoices
  SET
    status = 'submitted',
    match_status = v_next_match_status,
    has_qty_variance = v_match.has_qty_variance,
    has_price_variance = v_match.has_price_variance,
    has_vat_mode_warning = v_match.has_vat_mode_warning,
    match_variance_notes = v_match.variance_notes,
    override_reason = NULL,
    override_by = NULL,
    override_at = NULL
  WHERE id = p_invoice_id
  RETURNING * INTO v_new_inv;

  PERFORM app_private.write_audit_log(
    'supplier_invoices', v_new_inv.id, 'supplier_invoice_submitted',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old_inv), to_jsonb(v_new_inv), NULL
  );

  RETURN to_jsonb(v_new_inv);
END;
$$;

REVOKE ALL ON FUNCTION public.submit_supplier_invoice(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_supplier_invoice(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.override_supplier_invoice_variance(
  p_invoice_id uuid,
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
  v_old_inv public.supplier_invoices%ROWTYPE;
  v_new_inv public.supplier_invoices%ROWTYPE;
  v_match record;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm']);

  IF v_reason IS NULL OR char_length(v_reason) > 1000 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: سبب التجاوز إلزامي' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old_inv
  FROM public.supplier_invoices
  WHERE id = p_invoice_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: فاتورة المورد غير موجودة' USING ERRCODE = 'P0002';
  END IF;

  IF v_old_inv.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة فاتورة المورد' USING ERRCODE = '40001';
  END IF;

  IF v_old_inv.status <> 'submitted' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن تجاوز المطابقة إلا لفاتورة في حالة submitted' USING ERRCODE = '23514';
  END IF;

  IF v_old_inv.created_by = v_actor.actor_id THEN
    RAISE EXCEPTION 'SELF_OVERRIDE_FORBIDDEN: لا يمكن لمنشئ الفاتورة تجاوز فرق المطابقة' USING ERRCODE = '42501';
  END IF;

  -- Re-evaluate match freshly before granting override
  SELECT * INTO v_match
  FROM app_private.evaluate_supplier_invoice_match(p_invoice_id);

  IF NOT v_match.has_qty_variance AND NOT v_match.has_price_variance THEN
    RAISE EXCEPTION 'NO_VARIANCE_TO_OVERRIDE: لا يوجد فرق مطابقة يستدعي التجاوز' USING ERRCODE = '23514';
  END IF;

  IF v_match.has_qty_variance AND v_actor.actor_role <> 'admin' THEN
    RAISE EXCEPTION 'ADMIN_ONLY_QTY_OVERRIDE: تجاوز فرق الكمية متاح لمدير النظام فقط' USING ERRCODE = '42501';
  END IF;

  UPDATE public.supplier_invoices
  SET
    match_status = 'override_approved',
    has_qty_variance = v_match.has_qty_variance,
    has_price_variance = v_match.has_price_variance,
    has_vat_mode_warning = v_match.has_vat_mode_warning,
    match_variance_notes = v_match.variance_notes,
    override_reason = v_reason,
    override_by = v_actor.actor_id,
    override_at = now()
  WHERE id = p_invoice_id
  RETURNING * INTO v_new_inv;

  PERFORM app_private.write_audit_log(
    'supplier_invoices', v_new_inv.id, 'supplier_invoice_variance_overridden',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old_inv), to_jsonb(v_new_inv), v_reason
  );

  RETURN to_jsonb(v_new_inv);
END;
$$;

REVOKE ALL ON FUNCTION public.override_supplier_invoice_variance(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.override_supplier_invoice_variance(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.approve_supplier_invoice(
  p_invoice_id uuid,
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
  v_old_inv public.supplier_invoices%ROWTYPE;
  v_new_inv public.supplier_invoices%ROWTYPE;
  v_match record;
  v_override_role text;
  v_dup_ack text := NULLIF(btrim(COALESCE(p_duplicate_ack_reason, '')), '');
  v_dup_count bigint := 0;
  v_grp record;
  v_grp_idx integer := 0;
  v_posted_total numeric(14,2) := 0;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm']);

  SELECT * INTO v_old_inv
  FROM public.supplier_invoices
  WHERE id = p_invoice_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: فاتورة المورد غير موجودة' USING ERRCODE = 'P0002';
  END IF;

  -- Lock PO lines in stable order FIRST to serialize concurrent approvals on same PO
  PERFORM 1 FROM public.purchase_order_lines
  WHERE po_id = v_old_inv.po_id
  ORDER BY id ASC
  FOR UPDATE;

  SELECT * INTO v_old_inv
  FROM public.supplier_invoices
  WHERE id = p_invoice_id
  FOR UPDATE;

  IF v_old_inv.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة فاتورة المورد' USING ERRCODE = '40001';
  END IF;

  IF v_old_inv.status <> 'submitted' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن اعتماد فاتورة المورد إلا من حالة submitted' USING ERRCODE = '23514';
  END IF;

  -- Self-approval denied for invoice creator
  IF v_old_inv.created_by = v_actor.actor_id THEN
    RAISE EXCEPTION 'SELF_APPROVAL_FORBIDDEN: لا يمكن لمنشئ فاتورة المورد اعتمادها' USING ERRCODE = '42501';
  END IF;

  -- Evidence gate: ready non-deleted invoice attachment required
  IF NOT EXISTS (
    SELECT 1 FROM public.attachments AS a
    WHERE a.entity_type = 'supplier_invoice'
      AND a.entity_id = p_invoice_id
      AND a.category = 'invoice'
      AND a.status = 'ready'
      AND a.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'INVOICE_EVIDENCE_REQUIRED: يتطلب اعتماد فاتورة المورد وجود مرفق فاتورة (invoice) معتمد'
      USING ERRCODE = '23514';
  END IF;

  -- Re-run 3-way match engine under PO line locks
  SELECT * INTO v_match
  FROM app_private.evaluate_supplier_invoice_match(p_invoice_id);

  IF v_match.has_qty_variance OR v_match.has_price_variance THEN
    IF v_old_inv.match_status <> 'override_approved'
       OR v_old_inv.override_by IS NULL
       OR v_old_inv.override_by = v_old_inv.created_by THEN
      RAISE EXCEPTION 'MATCH_VARIANCE_BLOCKED: يوجد فرق في المطابقة الثلاثية يتطلب تجاوزاً معتمداً (%)' ,
        COALESCE(v_match.variance_notes, '')
        USING ERRCODE = '23514';
    END IF;

    IF v_match.has_qty_variance THEN
      SELECT up.role::text INTO v_override_role
      FROM public.user_profiles AS up
      WHERE up.id = v_old_inv.override_by;

      IF v_override_role IS DISTINCT FROM 'admin' THEN
        RAISE EXCEPTION 'ADMIN_ONLY_QTY_OVERRIDE: تجاوز فرق الكمية يجب أن يكون معتمداً من مدير النظام'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  -- Amendment C: Manual duplicate guard (same project, manual actual_costs, matching ref OR same amount within 60 days)
  SELECT COUNT(*)
  INTO v_dup_count
  FROM public.actual_costs AS ac
  WHERE ac.project_id = v_old_inv.project_id
    AND ac.source_payroll_sheet_id IS NULL
    AND ac.source_supplier_invoice_id IS NULL
    AND ac.is_reversal = false
    AND ac.status = 'approved'::public.approval_status
    AND (
      (ac.reference_no IS NOT NULL AND lower(btrim(ac.reference_no)) = lower(btrim(v_old_inv.invoice_number)))
      OR (
        ac.amount = v_old_inv.subtotal_sar
        AND ac.cost_date BETWEEN (v_old_inv.invoice_date - 60) AND (v_old_inv.invoice_date + 60)
      )
    );

  IF v_dup_count > 0 AND v_dup_ack IS NULL THEN
    RAISE EXCEPTION 'MANUAL_DUPLICATE_SUSPECTED: تم العثور على تكلفة فعلية يدوية مطابقة (% سجل) بنفس الرقم المرجعي أو نفس المبلغ خلال 60 يوماً؛ يلزم تأكيد عدم التكرار مع ذكر السبب', v_dup_count
      USING ERRCODE = '23505';
  END IF;

  UPDATE public.supplier_invoices
  SET
    status = 'approved',
    match_status = CASE
      WHEN v_match.has_qty_variance OR v_match.has_price_variance THEN 'override_approved'
      ELSE 'matched'
    END,
    has_qty_variance = v_match.has_qty_variance,
    has_price_variance = v_match.has_price_variance,
    has_vat_mode_warning = v_match.has_vat_mode_warning,
    match_variance_notes = v_match.variance_notes,
    duplicate_ack_reason = CASE WHEN v_dup_count > 0 THEN v_dup_ack ELSE duplicate_ack_reason END,
    duplicate_ack_by = CASE WHEN v_dup_count > 0 THEN v_actor.actor_id ELSE duplicate_ack_by END,
    approved_by = v_actor.actor_id,
    approved_at = now()
  WHERE id = p_invoice_id
  RETURNING * INTO v_new_inv;

  -- Amendment A: Post one actual_costs row per (source_supplier_invoice_id, latest boq_item_id, cost_category)
  FOR v_grp IN
    WITH line_resolved AS (
      SELECT
        CASE
          WHEN pol.boq_line_uid IS NULL THEN NULL::uuid
          ELSE (
            SELECT b.id
            FROM public.boq_items AS b
            WHERE b.project_id = v_new_inv.project_id
              AND b.line_uid = pol.boq_line_uid
            ORDER BY b.version_number DESC
            LIMIT 1
          )
        END AS resolved_boq_item_id,
        pol.cost_category,
        sil.line_total_sar
      FROM public.supplier_invoice_lines AS sil
      JOIN public.purchase_order_lines AS pol ON pol.id = sil.po_line_id
      WHERE sil.invoice_id = p_invoice_id
    )
    SELECT
      lr.resolved_boq_item_id,
      lr.cost_category,
      round(SUM(lr.line_total_sar), 2) AS group_amount
    FROM line_resolved AS lr
    GROUP BY lr.resolved_boq_item_id, lr.cost_category
    HAVING round(SUM(lr.line_total_sar), 2) > 0
    ORDER BY lr.resolved_boq_item_id NULLS LAST, lr.cost_category ASC
  LOOP
    v_grp_idx := v_grp_idx + 1;
    v_posted_total := v_posted_total + v_grp.group_amount;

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
      source_supplier_invoice_id,
      is_reversal
    ) VALUES (
      v_new_inv.project_id,
      v_grp.resolved_boq_item_id,
      v_new_inv.invoice_date,
      v_grp.cost_category::public.cost_category,
      format('فاتورة مورد معتمدة رقم %s', v_new_inv.invoice_number),
      v_grp.group_amount,
      format('SINV-%s-%s', left(v_new_inv.id::text, 8), v_grp_idx),
      true,
      true,
      'approved'::public.approval_status,
      'company_account',
      CASE v_new_inv.vat_mode
        WHEN 'exempt_0' THEN 'exempt'
        WHEN 'inclusive_15' THEN 'inclusive'
        ELSE 'exclusive'
      END,
      CASE WHEN v_new_inv.vat_mode = 'exempt_0' THEN 0 ELSE 15 END,
      CASE WHEN v_new_inv.vat_mode = 'exempt_0' THEN 0 ELSE round(v_grp.group_amount * 0.15::numeric, 2) END,
      CASE WHEN v_new_inv.vat_mode = 'exempt_0' THEN v_grp.group_amount ELSE round(v_grp.group_amount * 1.15::numeric, 2) END,
      v_actor.actor_id,
      v_actor.actor_id,
      v_new_inv.id,
      false
    )
    ON CONFLICT (source_supplier_invoice_id, boq_item_id, category)
      WHERE source_supplier_invoice_id IS NOT NULL AND is_reversal = false
    DO NOTHING;
  END LOOP;

  PERFORM app_private.write_audit_log(
    'supplier_invoices',
    v_new_inv.id,
    'supplier_invoice_approved',
    v_actor.actor_id,
    v_actor.actor_role,
    to_jsonb(v_old_inv),
    to_jsonb(v_new_inv) || jsonb_build_object(
      'posted_cost_rows', v_grp_idx,
      'posted_net_total_sar', v_posted_total,
      'manual_duplicate_matches', v_dup_count
    ),
    v_dup_ack
  );

  RETURN to_jsonb(v_new_inv);
END;
$$;

REVOKE ALL ON FUNCTION public.approve_supplier_invoice(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_supplier_invoice(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.reject_supplier_invoice(
  p_invoice_id uuid,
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
  v_old_inv public.supplier_invoices%ROWTYPE;
  v_new_inv public.supplier_invoices%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm']);

  IF v_reason IS NULL OR char_length(v_reason) > 1000 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: سبب الرفض مطلوب' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old_inv
  FROM public.supplier_invoices
  WHERE id = p_invoice_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: فاتورة المورد غير موجودة' USING ERRCODE = 'P0002';
  END IF;

  IF v_old_inv.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة فاتورة المورد' USING ERRCODE = '40001';
  END IF;

  IF v_old_inv.status <> 'submitted' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن رفض فاتورة المورد إلا من حالة submitted' USING ERRCODE = '23514';
  END IF;

  IF v_old_inv.created_by = v_actor.actor_id THEN
    RAISE EXCEPTION 'SELF_APPROVAL_FORBIDDEN: لا يمكن لمنشئ الفاتورة البت فيها' USING ERRCODE = '42501';
  END IF;

  UPDATE public.supplier_invoices
  SET
    status = 'rejected',
    rejection_reason = v_reason,
    match_status = 'pending',
    match_variance_notes = NULL,
    has_qty_variance = false,
    has_price_variance = false,
    has_vat_mode_warning = false,
    override_reason = NULL,
    override_by = NULL,
    override_at = NULL
  WHERE id = p_invoice_id
  RETURNING * INTO v_new_inv;

  PERFORM app_private.write_audit_log(
    'supplier_invoices', v_new_inv.id, 'supplier_invoice_rejected',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old_inv), to_jsonb(v_new_inv), v_reason
  );

  RETURN to_jsonb(v_new_inv);
END;
$$;

REVOKE ALL ON FUNCTION public.reject_supplier_invoice(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reject_supplier_invoice(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.mark_supplier_invoice_paid(
  p_invoice_id uuid,
  p_expected_status text,
  p_payment_ref text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_ref text := NULLIF(btrim(COALESCE(p_payment_ref, '')), '');
  v_old_inv public.supplier_invoices%ROWTYPE;
  v_new_inv public.supplier_invoices%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'finance']);

  IF v_ref IS NULL OR char_length(v_ref) > 120 THEN
    RAISE EXCEPTION 'PAYMENT_REF_REQUIRED: مرجع السداد مطلوب' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old_inv
  FROM public.supplier_invoices
  WHERE id = p_invoice_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: فاتورة المورد غير موجودة' USING ERRCODE = 'P0002';
  END IF;

  IF v_old_inv.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة فاتورة المورد' USING ERRCODE = '40001';
  END IF;

  IF v_old_inv.status <> 'approved' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن تسجيل السداد إلا لفاتورة معتمدة (approved)' USING ERRCODE = '23514';
  END IF;

  UPDATE public.supplier_invoices
  SET
    status = 'paid',
    paid_by = v_actor.actor_id,
    paid_at = now(),
    payment_ref = v_ref
  WHERE id = p_invoice_id
  RETURNING * INTO v_new_inv;

  PERFORM app_private.write_audit_log(
    'supplier_invoices', v_new_inv.id, 'supplier_invoice_paid',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old_inv), to_jsonb(v_new_inv), v_ref
  );

  RETURN to_jsonb(v_new_inv);
END;
$$;

REVOKE ALL ON FUNCTION public.mark_supplier_invoice_paid(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_supplier_invoice_paid(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.void_supplier_invoice(
  p_invoice_id uuid,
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
  v_old_inv public.supplier_invoices%ROWTYPE;
  v_new_inv public.supplier_invoices%ROWTYPE;
  v_orig public.actual_costs%ROWTYPE;
  v_rev_idx integer := 0;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin']);

  IF v_reason IS NULL OR char_length(v_reason) > 1000 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: سبب إلغاء الفاتورة المعتمدة مطلوب' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old_inv
  FROM public.supplier_invoices
  WHERE id = p_invoice_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: فاتورة المورد غير موجودة' USING ERRCODE = 'P0002';
  END IF;

  IF v_old_inv.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة فاتورة المورد' USING ERRCODE = '40001';
  END IF;

  IF v_old_inv.status = 'paid' THEN
    RAISE EXCEPTION 'CANNOT_VOID_PAID_INVOICE: لا يمكن إلغاء فاتورة تم سدادها بالفعل' USING ERRCODE = '23514';
  END IF;

  IF v_old_inv.status <> 'approved' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن إلغاء (void) إلا فاتورة معتمدة غير مسددة' USING ERRCODE = '23514';
  END IF;

  -- Post compensating negative reversal rows for every original actual_costs row
  FOR v_orig IN
    SELECT *
    FROM public.actual_costs AS ac
    WHERE ac.source_supplier_invoice_id = p_invoice_id
      AND ac.is_reversal = false
    ORDER BY ac.id ASC
  LOOP
    v_rev_idx := v_rev_idx + 1;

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
      source_supplier_invoice_id,
      is_reversal,
      reversal_of_id
    ) VALUES (
      v_orig.project_id,
      v_orig.boq_item_id,
      app_private.riyadh_today(),
      v_orig.category,
      format('قيد عكسي لإلغاء فاتورة مورد رقم %s — %s', v_old_inv.invoice_number, v_reason),
      -v_orig.amount,
      format('REV-SINV-%s-%s', left(v_old_inv.id::text, 8), v_rev_idx),
      true,
      true,
      'approved'::public.approval_status,
      v_orig.payment_source,
      'exempt',
      0,
      0,
      -v_orig.amount,
      v_actor.actor_id,
      v_actor.actor_id,
      v_old_inv.id,
      true,
      v_orig.id
    )
    ON CONFLICT (reversal_of_id)
      WHERE reversal_of_id IS NOT NULL
    DO NOTHING;
  END LOOP;

  UPDATE public.supplier_invoices
  SET
    status = 'voided',
    void_reason = v_reason,
    voided_by = v_actor.actor_id,
    voided_at = now()
  WHERE id = p_invoice_id
  RETURNING * INTO v_new_inv;

  PERFORM app_private.write_audit_log(
    'supplier_invoices',
    v_new_inv.id,
    'supplier_invoice_voided',
    v_actor.actor_id,
    v_actor.actor_role,
    to_jsonb(v_old_inv),
    to_jsonb(v_new_inv) || jsonb_build_object('reversed_cost_rows', v_rev_idx),
    v_reason
  );

  RETURN to_jsonb(v_new_inv);
END;
$$;

REVOKE ALL ON FUNCTION public.void_supplier_invoice(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.void_supplier_invoice(uuid, text, text) TO authenticated;

COMMIT;
