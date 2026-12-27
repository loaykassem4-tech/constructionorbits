-- ============================================================================
-- Read-Only Pre-Apply & Post-Apply Verification Queries (Gate G1)
-- Migration: 20261227000003_core_backend_engines.sql
-- Strictly SELECT-only; safe to run at any time without modifying data or schema.
-- ============================================================================

-- ============================================================================
-- SECTION A: PRE-APPLY CHECKS
-- ============================================================================

-- A1. Check for NULL/empty item_code in public.boq_items (must be 0)
SELECT COUNT(*) AS null_or_empty_item_code_count
FROM public.boq_items
WHERE item_code IS NULL OR btrim(item_code) = '';

-- A2. Check for duplicate (project_id, version_number, item_code) in public.boq_items (must be 0)
SELECT project_id, version_number, item_code, COUNT(*) AS dup_count
FROM public.boq_items
GROUP BY project_id, version_number, item_code
HAVING COUNT(*) > 1;

-- ============================================================================
-- SECTION B: POST-APPLY CHECKS
-- ============================================================================

-- B1. Verify boq_items.line_uid is NOT NULL and unique per (project_id, line_uid, version_number)
SELECT COUNT(*) AS null_line_uid_count
FROM public.boq_items
WHERE line_uid IS NULL;

SELECT conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'public.boq_items'::regclass
  AND conname = 'boq_items_project_line_uid_version_key';

-- B2. Verify RLS is enabled and anon has NO privileges on all 6 new tables
SELECT c.relname AS table_name,
       c.relrowsecurity AS rls_enabled,
       has_table_privilege('anon', c.oid, 'SELECT') AS anon_select,
       has_table_privilege('authenticated', c.oid, 'SELECT') AS auth_select,
       has_table_privilege('authenticated', c.oid, 'INSERT') AS auth_insert,
       has_table_privilege('authenticated', c.oid, 'UPDATE') AS auth_update,
       has_table_privilege('authenticated', c.oid, 'DELETE') AS auth_delete
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN (
    'project_financials',
    'material_price_catalog',
    'boq_cost_breakdowns',
    'boq_cost_materials',
    'ipc_certificates',
    'ipc_line_items'
  )
ORDER BY c.relname;
-- Expected: rls_enabled=true, anon_select=false, auth_select=true, auth_insert/update/delete=false

-- B3. Verify G1 triggers exist
SELECT tgname, tgrelid::regclass AS table_name, tgenabled
FROM pg_trigger
WHERE tgname IN (
  'trg_boq_items_line_uid',
  'trg_boq_items_block_new_version',
  'trg_guard_change_orders',
  'trg_guard_change_orders_truncate',
  'trg_guard_material_price_catalog',
  'trg_guard_ipc_certificates',
  'trg_guard_ipc_line_items'
)
ORDER BY table_name, tgname;

-- B4. Verify partial unique index for single open IPC per project
SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename = 'ipc_certificates'
  AND indexname = 'uq_ipc_one_open_per_project';

-- B5. Verify G2, G3 & G4 RPCs (SECURITY DEFINER, search_path='', anon denied)
SELECT p.proname,
       pg_get_function_identity_arguments(p.oid) AS identity_args,
       p.prosecdef AS is_security_definer,
       p.proconfig AS config_settings,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_can_exec
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'add_material_catalog_price',
    'upsert_boq_cost_breakdown',
    'approve_change_order',
    'create_draft_ipc',
    'transition_ipc_status',
    'create_project_with_client',
    'upsert_project_activity',
    'upsert_procurement_item'
  )
ORDER BY p.proname;

-- B6. Verify views have security_invoker = true & anon denied
SELECT c.relname,
       c.reloptions,
       has_table_privilege('anon', c.oid, 'SELECT') AS anon_select,
       has_table_privilege('authenticated', c.oid, 'SELECT') AS auth_select
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('v_boq_margin_and_risk_alerts', 'v_procurement_risk_alerts')
ORDER BY c.relname;
