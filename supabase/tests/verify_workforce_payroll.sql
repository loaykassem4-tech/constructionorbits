-- ============================================================================
-- Read-Only Post-Apply Verification Queries
-- Migration: 20261228000008_workforce_payroll.sql
-- Strictly SELECT-only; safe to run on dev/staging at any time.
-- ============================================================================

-- 1. Verify RLS enabled & anon/auth DML revoked on all 3 new tables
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
  AND c.relname IN ('workers', 'payroll_sheets', 'payroll_sheet_lines')
ORDER BY c.relname;
-- Expected: rls_enabled=true, anon_select=false, auth_select=true, auth_insert/update/delete=false

-- 2. Verify views have security_invoker = true & anon denied
SELECT c.relname,
       c.reloptions,
       has_table_privilege('anon', c.oid, 'SELECT') AS anon_select,
       has_table_privilege('authenticated', c.oid, 'SELECT') AS auth_select
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('v_workforce_loaded_rates', 'v_permanent_unallocated_costs')
ORDER BY c.relname;

-- 3. Verify RPCs are SECURITY DEFINER, search_path='', and anon denied
SELECT p.proname,
       p.prosecdef AS is_security_definer,
       p.proconfig AS config_settings,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_can_exec
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'upsert_worker',
    'create_or_update_payroll_sheet',
    'approve_payroll_sheet',
    'reverse_payroll_sheet'
  )
ORDER BY p.proname;

-- 4. Verify idempotency unique indexes on actual_costs
SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename = 'actual_costs'
  AND indexname IN (
    'uq_actual_costs_payroll_sheet_project_orig',
    'uq_actual_costs_payroll_sheet_project_rev'
  );
