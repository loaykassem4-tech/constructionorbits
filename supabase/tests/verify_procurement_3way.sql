-- ============================================================================
-- Read-Only Verification Queries — Phase 9A
-- Migration: 20261229000015_procurement_3way.sql
-- Safe to run in Supabase SQL Editor (zero writes).
-- ============================================================================

-- 1. Confirm PostgreSQL >= 15 (required for UNIQUE NULLS NOT DISTINCT)
SELECT
  current_setting('server_version') AS pg_version,
  current_setting('server_version_num')::integer >= 150000 AS supports_nulls_not_distinct;

-- 2. Verify all 6 Phase 9A tables have RLS enabled and zero direct write grants
SELECT
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  has_table_privilege('anon', c.oid, 'SELECT') AS anon_select,
  has_table_privilege('authenticated', c.oid, 'SELECT') AS auth_select,
  has_table_privilege('authenticated', c.oid, 'INSERT') AS auth_insert,
  has_table_privilege('authenticated', c.oid, 'UPDATE') AS auth_update,
  has_table_privilege('authenticated', c.oid, 'DELETE') AS auth_delete
FROM pg_class AS c
JOIN pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN (
    'purchase_orders',
    'purchase_order_lines',
    'goods_receipt_notes',
    'goods_receipt_lines',
    'supplier_invoices',
    'supplier_invoice_lines'
  )
ORDER BY c.relname;

-- 3. Verify goods_receipt_notes & goods_receipt_lines contain ZERO SAR/price columns
SELECT
  table_name,
  column_name,
  data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN ('goods_receipt_notes', 'goods_receipt_lines')
ORDER BY table_name, ordinal_position;

-- 4. Verify supplier_invoices has NO single actual_cost_id column (Amendment A)
SELECT
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'supplier_invoices'
      AND column_name = 'actual_cost_id'
  ) AS has_legacy_actual_cost_id_should_be_false;

-- 5. Verify actual_costs source_supplier_invoice_id & NULLS NOT DISTINCT unique indexes
SELECT
  indexname,
  indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename = 'actual_costs'
  AND indexname IN (
    'uq_actual_costs_supplier_inv_boq_cat_orig',
    'uq_actual_costs_reversal_of_id',
    'idx_actual_costs_source_supplier_invoice'
  )
ORDER BY indexname;

-- 6. Verify evidence gate triggers on goods_receipt_notes & supplier_invoices
SELECT
  tgrelid::regclass AS table_name,
  tgname,
  pg_get_triggerdef(oid) AS trigger_def
FROM pg_trigger
WHERE tgrelid IN (
    'public.goods_receipt_notes'::regclass,
    'public.supplier_invoices'::regclass
  )
  AND tgname IN (
    'trg_grn_require_delivery_note',
    'trg_supplier_invoice_require_invoice_doc'
  )
  AND NOT tgisinternal
ORDER BY table_name::text, tgname;

-- 7. Verify CHECK constraints on public.attachments (including Amendment D)
SELECT
  conname,
  pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'public.attachments'::regclass
  AND conname IN (
    'attachments_entity_type_check',
    'attachments_photo_category_only_daily_log_chk',
    'attachments_no_invoice_on_grn_chk'
  )
ORDER BY conname;

-- 8. Verify SECURITY DEFINER, search_path='', and grants on all Phase 9A RPCs
SELECT
  n.nspname AS schema_name,
  p.proname AS function_name,
  pg_get_function_identity_arguments(p.oid) AS args,
  p.prosecdef AS is_security_definer,
  p.proconfig AS config,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec
FROM pg_proc AS p
JOIN pg_namespace AS n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'create_purchase_order',
    'update_purchase_order_draft',
    'submit_purchase_order',
    'approve_purchase_order',
    'close_or_cancel_purchase_order',
    'get_assigned_po_lines_for_grn',
    'create_grn',
    'update_grn_draft',
    'confirm_grn',
    'cancel_grn',
    'create_supplier_invoice',
    'update_supplier_invoice_draft',
    'submit_supplier_invoice',
    'override_supplier_invoice_variance',
    'approve_supplier_invoice',
    'reject_supplier_invoice',
    'mark_supplier_invoice_paid',
    'void_supplier_invoice'
  )
ORDER BY function_name;
