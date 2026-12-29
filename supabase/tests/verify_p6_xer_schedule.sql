-- ============================================================================
-- Read-Only Verification: verify_p6_xer_schedule.sql
-- ============================================================================

-- 1. Tables exist and have RLS enabled
SELECT tablename, rowsecurity
FROM pg_tables
WHERE schemaname = 'public'
  AND tablename IN (
    'p6_import_batches',
    'p6_calendars',
    'p6_wbs_nodes',
    'p6_activities',
    'p6_activity_predecessors'
  )
ORDER BY tablename;

-- 2. View security_invoker = true
SELECT relname, reloptions
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname = 'v_p6_active_activities';

-- 3. RPCs exist, SECURITY DEFINER, search_path = '', and anon lacks EXECUTE
SELECT
  p.proname,
  p.prosecdef,
  p.proconfig,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_exec,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_can_exec
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'begin_p6_import_batch',
    'append_p6_import_chunk',
    'finalize_p6_import_batch',
    'activate_p6_batch'
  )
ORDER BY p.proname;

-- 4. Verify at most 1 active batch per project
SELECT project_id, COUNT(*) AS active_count
FROM public.p6_import_batches
WHERE is_active = true
GROUP BY project_id
HAVING COUNT(*) > 1;
