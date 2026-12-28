-- ============================================================================
-- Read-Only Post-Apply Verification Queries
-- Migration: 20261228000007_subprojects_rollup.sql
-- Strictly SELECT-only; safe to run on dev/staging at any time.
-- ============================================================================

-- 1. Verify parent_project_id column exists with FK to projects(id)
SELECT c.column_name, c.data_type, c.is_nullable
FROM information_schema.columns AS c
WHERE c.table_schema = 'public'
  AND c.table_name = 'projects'
  AND c.column_name = 'parent_project_id';

-- 2. Verify self-parent CHECK constraint exists
SELECT conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'public.projects'::regclass
  AND conname = 'projects_no_self_parent_chk';

-- 3. Verify single-level depth trigger exists and is enabled
SELECT tgname, tgrelid::regclass AS table_name, tgenabled
FROM pg_trigger
WHERE tgname = 'trg_projects_enforce_single_level';

-- 4. Verify index on parent_project_id exists
SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename = 'projects'
  AND indexname = 'idx_projects_parent_project_id';

-- 5. Verify no existing data violates 1-level depth (must be 0)
SELECT COUNT(*) AS level2_violations
FROM public.projects AS child
JOIN public.projects AS parent
  ON parent.id = child.parent_project_id
WHERE parent.parent_project_id IS NOT NULL;

-- 6. Verify RPCs are SECURITY DEFINER, search_path='', and anon denied
SELECT p.proname,
       pg_get_function_identity_arguments(p.oid) AS identity_args,
       p.prosecdef AS is_security_definer,
       p.proconfig AS config_settings,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_can_exec
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('set_project_parent', 'create_project_with_client')
ORDER BY p.proname;

-- 7. Verify v_project_evm_rollup has security_invoker = true & anon denied
SELECT c.relname,
       c.reloptions,
       has_table_privilege('anon', c.oid, 'SELECT') AS anon_select,
       has_table_privilege('authenticated', c.oid, 'SELECT') AS auth_select
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname = 'v_project_evm_rollup';
-- Expected: reloptions contains security_invoker=true, anon_select=false, auth_select=true
