-- ============================================================================
-- Read-Only Verification Queries — Phase 9B
-- Migration: 20261229000016_subcontractor_ipcs.sql
-- Safe to run in Supabase SQL Editor (zero writes).
-- ============================================================================

-- 1. Verify all 9 Phase 9B tables have RLS enabled & zero direct write privileges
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
    'subcontractor_contracts',
    'subcontractor_contract_lines',
    'subcontractor_advances',
    'subcontract_variations',
    'subcontract_variation_lines',
    'subcontractor_ipcs',
    'subcontractor_ipc_lines',
    'subcontractor_ipc_deductions',
    'subcontractor_retention_releases'
  )
ORDER BY c.relname;

-- 2. Verify partial unique indexes on actual_costs and subcontractor_ipcs
SELECT
  tablename,
  indexname,
  indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND indexname IN (
    'actual_costs_sc_ipc_original_uq',
    'uq_actual_costs_reversal_of_id',
    'uq_subcontractor_ipcs_one_open'
  )
ORDER BY tablename, indexname;

-- 3. Verify evidence gate trigger on subcontractor_ipcs
SELECT
  tgname,
  pg_get_triggerdef(oid) AS trigger_def
FROM pg_trigger
WHERE tgrelid = 'public.subcontractor_ipcs'::regclass
  AND tgname = 'trg_subcontractor_ipc_require_evidence'
  AND NOT tgisinternal;

-- 4. Verify SC & SVO doc types allowed in project_doc_counters
SELECT
  conname,
  pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'app_private.project_doc_counters'::regclass
  AND conname = 'project_doc_counters_doc_type_check';

-- 5. Verify comparison view uses security_invoker = true
SELECT
  c.relname AS view_name,
  c.reloptions
FROM pg_class AS c
JOIN pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname = 'v_subcontractor_vs_client_ipc_comparison';

-- 6. Verify SECURITY DEFINER, search_path='', and grants on all Phase 9B RPCs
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
    'create_subcontractor_contract',
    'submit_subcontractor_contract',
    'approve_subcontractor_contract',
    'set_subcontract_opening_balances',
    'approve_subcontract_opening_balances',
    'record_subcontractor_advance',
    'create_subcontract_variation',
    'submit_subcontract_variation',
    'approve_subcontract_variation',
    'create_subcontractor_ipc',
    'submit_subcontractor_ipc',
    'approve_subcontractor_ipc',
    'reject_subcontractor_ipc',
    'mark_subcontractor_ipc_paid',
    'void_subcontractor_ipc',
    'release_subcontractor_retention'
  )
ORDER BY function_name;
