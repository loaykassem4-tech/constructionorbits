-- ============================================================================
-- Read-Only Verify: verify_site_accounts_importer.sql
-- Phase:            Phase 5D — Site Accounts Workbook Importer
-- ============================================================================

-- 1. Tables exist with RLS enabled
SELECT c.relname AS table_name, c.relrowsecurity AS rls_enabled
FROM pg_class AS c
JOIN pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('site_import_batches', 'site_import_rows')
ORDER BY c.relname;

-- 2. Partial unique index uq_site_import_rows_active_idem exists
SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename = 'site_import_rows'
  AND indexname = 'uq_site_import_rows_active_idem';

-- 3. No direct DML grants for anon or authenticated
SELECT grantee, table_name, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND table_name IN ('site_import_batches', 'site_import_rows')
  AND grantee IN ('anon', 'authenticated', 'PUBLIC')
  AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
ORDER BY table_name, grantee, privilege_type;

-- 4. All 4 RPCs are SECURITY DEFINER with search_path='' and no PUBLIC/anon EXECUTE
SELECT
  p.proname,
  p.prosecdef,
  p.proconfig,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_execute,
  has_function_privilege('public', p.oid, 'EXECUTE') AS public_can_execute
FROM pg_proc AS p
JOIN pg_namespace AS n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'begin_site_import_batch',
    'claim_site_import_row',
    'complete_site_import_row',
    'finalize_site_import_batch'
  )
ORDER BY p.proname;
