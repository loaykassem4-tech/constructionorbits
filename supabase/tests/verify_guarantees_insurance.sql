-- ============================================================================
-- Read-Only Verification Queries — Phase 9C
-- Migration: 20261229000017_guarantees_insurance.sql
-- Safe to run in Supabase SQL Editor (zero writes).
-- ============================================================================

-- 1. Verify RLS enabled & table grants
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
  AND c.relname IN ('project_guarantees_insurances', 'guarantee_extensions')
ORDER BY c.relname;

-- 2. Verify company-wide partial unique index on (issuing_institution_norm, reference_no_norm)
SELECT
  i.indisunique,
  i.indisvalid,
  pg_get_indexdef(i.indexrelid) AS index_def
FROM pg_index AS i
JOIN pg_class AS c ON c.oid = i.indexrelid
WHERE c.relname = 'uq_pgi_bank_ref_active';

-- 3. Verify immutable triggers on guarantee_extensions
SELECT
  tgname,
  pg_get_triggerdef(oid) AS trigger_def
FROM pg_trigger
WHERE tgrelid = 'public.guarantee_extensions'::regclass
  AND NOT tgisinternal
ORDER BY tgname;

-- 4. Verify view security_invoker = true & grants
SELECT
  c.relname AS view_name,
  c.reloptions,
  has_table_privilege('anon', c.oid, 'SELECT') AS anon_select,
  has_table_privilege('authenticated', c.oid, 'SELECT') AS auth_select
FROM pg_class AS c
JOIN pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname = 'v_guarantee_alerts';

-- 5. Verify SECURITY DEFINER, search_path='', and no anon EXECUTE on all Phase 9C RPCs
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
    'create_guarantee_insurance',
    'update_guarantee_insurance',
    'extend_guarantee',
    'adjust_guarantee_amount',
    'release_guarantee',
    'claim_guarantee',
    'cancel_guarantee'
  )
ORDER BY function_name;

-- 6. Verify attachments.project_id nullable & CHECK constraints
SELECT
  is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'attachments'
  AND column_name = 'project_id';

SELECT
  conname,
  pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'public.attachments'::regclass
  AND conname IN ('attachments_project_id_required_chk', 'attachments_entity_type_check')
ORDER BY conname;
