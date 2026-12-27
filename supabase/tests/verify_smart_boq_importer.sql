-- ============================================================================
-- Read-Only Pre-Apply & Post-Apply Verification Queries
-- Migration: 20261227000002_smart_boq_importer.sql
-- Strictly SELECT-only; safe to run at any time without modifying data or schema.
-- ============================================================================

-- ============================================================================
-- SECTION A: PRE-APPLY CHECKS
-- ============================================================================

-- A1. Verify existing boq_items constraints (contract_qty check & unique key)
SELECT conname, contype, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'public.boq_items'::regclass
  AND conname IN (
    'boq_items_contract_qty_check',
    'boq_items_project_id_item_code_version_number_key'
  )
ORDER BY conname;

-- A2. Verify generated columns on public.boq_items
SELECT column_name, is_generated, generation_expression
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'boq_items'
  AND column_name IN ('contract_total', 'budget_total', 'is_zero_qty', 'discipline', 'measurement_type')
ORDER BY column_name;

-- A3. Check if any projects currently have multiple BOQ versions (baseline snapshot)
SELECT project_id, COUNT(DISTINCT version_number) AS version_count, MIN(version_number) AS min_v, MAX(version_number) AS max_v, COUNT(*) AS row_count
FROM public.boq_items
GROUP BY project_id
ORDER BY project_id;

-- A4. Check whether any existing overload of import_project_boq_items exists
SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args, p.prosecdef, p.proconfig
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'import_project_boq_items';

-- A5. Snapshot current row counts for v_boq_item_control and v_project_evm_summary
SELECT 'v_boq_item_control' AS view_name, COUNT(*) AS row_count FROM public.v_boq_item_control
UNION ALL
SELECT 'v_project_evm_summary' AS view_name, COUNT(*) AS row_count FROM public.v_project_evm_summary;


-- ============================================================================
-- SECTION B: POST-APPLY CHECKS
-- ============================================================================

-- B1. Verify updated boq_items_contract_qty_check allows zero ONLY when is_zero_qty IS TRUE
SELECT conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'public.boq_items'::regclass
  AND conname = 'boq_items_contract_qty_check';

-- B2. Verify v_boq_item_control and v_project_evm_summary retain security_invoker = true
SELECT c.relname, c.reloptions
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('v_boq_item_control', 'v_project_evm_summary')
ORDER BY c.relname;

-- B3. Verify v_boq_item_control returns ONLY latest version rows per project_id
SELECT COUNT(*) AS stale_version_rows_in_view
FROM public.v_boq_item_control v
JOIN public.boq_items b ON b.id = v.boq_item_id
WHERE b.version_number <> (
  SELECT MAX(b2.version_number)
  FROM public.boq_items b2
  WHERE b2.project_id = b.project_id
);
-- Expected: 0

-- B4. Verify exactly ONE overload of import_project_boq_items exists, with SECURITY DEFINER and search_path=''
SELECT p.proname,
       pg_get_function_identity_arguments(p.oid) AS identity_args,
       p.prosecdef AS is_security_definer,
       p.proconfig AS config_settings
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'import_project_boq_items',
    'get_daily_log_boq_options',
    'approve_or_reject_daily_log'
  )
ORDER BY p.proname, identity_args;
-- Expected: exactly 1 row per function name, all is_security_definer = true, config_settings = {search_path=""}

-- B5. Verify EXECUTE privileges on the 3 RPCs (anon/PUBLIC must NOT have EXECUTE)
SELECT p.proname,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_can_exec,
       has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_can_exec
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'import_project_boq_items',
    'get_daily_log_boq_options',
    'approve_or_reject_daily_log'
  )
ORDER BY p.proname;
-- Expected: anon_can_exec = false, auth_can_exec = true, service_can_exec = true

-- B6. Verify v_project_evm_summary executes cleanly without division-by-zero on zero-budget projects
SELECT project_id, total_contract_value, total_budget_bac, total_pv, total_ev, total_ac, cpi, spi
FROM public.v_project_evm_summary
ORDER BY project_id;
