-- ============================================================================
-- Read-Only Verification & Role-Impersonation SQL Test Plan
-- Migration: 20261229000012_team_tasks_and_kpis.sql
-- Run ONLY against a local or staging/test database.
-- ============================================================================

-- 1. Read-Only: Confirm RLS is enabled on all 4 new tables
SELECT c.relname AS table_name,
       c.relrowsecurity AS rls_enabled
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN (
    'user_reporting_lines',
    'user_project_assignments',
    'project_tasks',
    'performance_reviews'
  )
ORDER BY c.relname;

-- 2. Read-Only: Confirm zero direct INSERT/UPDATE/DELETE grants to anon/authenticated
SELECT table_name, grantee, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND table_name IN (
    'user_reporting_lines',
    'user_project_assignments',
    'project_tasks',
    'performance_reviews'
  )
  AND grantee IN ('anon', 'authenticated')
  AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE');

-- 3. Read-Only: Confirm all 10 RPCs are SECURITY DEFINER with empty search_path
SELECT p.proname,
       p.prosecdef,
       p.proconfig
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'admin_set_user_role',
    'set_user_reporting_line',
    'upsert_user_project_assignment',
    'remove_user_project_assignment',
    'create_project_task',
    'update_project_task_admin',
    'transition_own_task_status',
    'upsert_draft_performance_review',
    'publish_performance_review',
    'admin_correct_published_review'
  )
ORDER BY p.proname;

-- 4. Read-Only: Confirm app_private.would_create_reporting_cycle is NOT executable by anon/authenticated
SELECT has_function_privilege('anon', 'app_private.would_create_reporting_cycle(uuid, uuid)', 'EXECUTE') AS anon_can_exec,
       has_function_privilege('authenticated', 'app_private.would_create_reporting_cycle(uuid, uuid)', 'EXECUTE') AS auth_can_exec;

-- 5. Transactional Role-Impersonation SQL Test Plan (ALWAYS ROLLBACK)
-- Run inside a dev/test DB seeded with active users for all 6 roles:
--   :admin_id, :pm_id, :tech_id, :eng_id, :fin_id, :proc_id
/*
BEGIN;
  -- (a) Reporting line cycle check (admin)
  SET LOCAL ROLE authenticated;
  SELECT set_config('request.jwt.claim.sub', '<admin_id>', true);
  SELECT public.set_user_reporting_line('<eng_id>', '<pm_id>');
  -- Must fail (self-management):
  -- SELECT public.set_user_reporting_line('<pm_id>', '<pm_id>');
  -- Must fail (cycle):
  -- SELECT public.set_user_reporting_line('<pm_id>', '<eng_id>');

  -- (b) Non-admin cannot change roles
  SELECT set_config('request.jwt.claim.sub', '<pm_id>', true);
  -- Must fail (FORBIDDEN):
  -- SELECT public.admin_set_user_role('<eng_id>', 'admin', true, 'attempt');

  -- (c) Review privacy: pm cannot review non-report, cannot self-review, employee cannot read own draft
  -- SELECT public.upsert_draft_performance_review(NULL, '<pm_id>', 'month', '2026-12-01', '2026-12-31', 5, '{}'::jsonb, 's', 'i'); -- must fail
  -- SELECT public.upsert_draft_performance_review(NULL, '<proc_id>', 'month', '2026-12-01', '2026-12-31', 4, '{}'::jsonb, 's', 'i'); -- must fail (not direct report)
  -- Create draft for <eng_id> (direct report of <pm_id>), then impersonate <eng_id>:
  -- SELECT count(*) FROM public.performance_reviews; -- must be 0 while draft
  -- After publish by <pm_id>, impersonate <eng_id>:
  -- SELECT count(*) FROM public.performance_reviews; -- must be 1 (published only)
ROLLBACK;
*/
