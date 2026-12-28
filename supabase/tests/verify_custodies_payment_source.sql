-- ============================================================================
-- Read-Only Post-Apply Verification Queries
-- Migration: 20261228000009_custodies_payment_source.sql
-- ============================================================================

-- 1. Verify RLS enabled & anon/auth DML revoked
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
  AND c.relname IN ('custody_holders', 'custody_ledger')
ORDER BY c.relname;

-- 2. Verify v_custody_holder_balances has security_invoker = true
SELECT c.relname,
       c.reloptions,
       has_table_privilege('anon', c.oid, 'SELECT') AS anon_select,
       has_table_privilege('authenticated', c.oid, 'SELECT') AS auth_select
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname = 'v_custody_holder_balances';

-- 3. Verify custody RPCs are SECURITY DEFINER, search_path='', anon denied
SELECT p.proname,
       p.prosecdef AS is_security_definer,
       p.proconfig AS config_settings,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_can_exec
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'upsert_custody_holder',
    'issue_custody_tx',
    'record_field_expense',
    'record_payroll_payment'
  )
ORDER BY p.proname;
