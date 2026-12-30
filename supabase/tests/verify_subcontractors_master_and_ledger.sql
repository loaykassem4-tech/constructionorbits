-- ============================================================================
-- Verification Script — Phase 11A-1
-- Migration: 20261230000021_subcontractors_master_and_ledger.sql
-- Read-only structural & privilege verification.
-- ============================================================================

DO $$
DECLARE
  v_rls boolean;
  v_has_col boolean;
  v_has_view boolean;
  v_can_direct_insert boolean;
BEGIN
  -- 1. Table public.subcontractors exists with RLS enabled
  SELECT c.relrowsecurity
  INTO v_rls
  FROM pg_class AS c
  JOIN pg_namespace AS n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'subcontractors';

  IF v_rls IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'VERIFY FAILED: public.subcontractors missing or RLS not enabled';
  END IF;

  -- 2. Authenticated role cannot INSERT directly into public.subcontractors
  SELECT has_table_privilege('authenticated', 'public.subcontractors', 'INSERT')
  INTO v_can_direct_insert;

  IF v_can_direct_insert THEN
    RAISE EXCEPTION 'VERIFY FAILED: authenticated must not have direct INSERT on public.subcontractors';
  END IF;

  -- 3. Nullable FK column subcontractor_id exists on public.subcontractor_contracts
  SELECT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'subcontractor_contracts'
      AND column_name = 'subcontractor_id'
      AND is_nullable = 'YES'
  ) INTO v_has_col;

  IF NOT v_has_col THEN
    RAISE EXCEPTION 'VERIFY FAILED: subcontractor_contracts.subcontractor_id missing or not nullable';
  END IF;

  -- 4. Ledger view exists
  SELECT EXISTS (
    SELECT 1
    FROM pg_views
    WHERE schemaname = 'public'
      AND viewname = 'v_subcontractor_contract_ledger'
  ) INTO v_has_view;

  IF NOT v_has_view THEN
    RAISE EXCEPTION 'VERIFY FAILED: public.v_subcontractor_contract_ledger missing';
  END IF;

  -- 5. All 3 RPCs exist
  IF to_regprocedure('public.create_subcontractor(text,text,text,text,text,text,text,text)') IS NULL
     OR to_regprocedure('public.update_subcontractor(uuid,text,text,text,text,text,text,text,text,boolean)') IS NULL
     OR to_regprocedure('public.link_subcontractor_contract(uuid,uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'VERIFY FAILED: one or more Phase 11A-1 RPCs missing';
  END IF;

  RAISE NOTICE 'VERIFY PASSED: Phase 11A-1 (000021) objects, RLS, and RPCs verified.';
END
$$;
