-- ============================================================================
-- Verification Script — Phase 11A-2
-- Migration: 20261230000022_schedule_baselines.sql
-- Read-only structural, zero-cost-column, and privilege verification.
-- ============================================================================

DO $$
DECLARE
  v_rls_count integer;
  v_cost_cols integer;
  v_can_direct_write boolean;
BEGIN
  -- 1. Both tables exist with RLS enabled
  SELECT COUNT(*)
  INTO v_rls_count
  FROM pg_class AS c
  JOIN pg_namespace AS n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname IN ('schedule_baselines', 'schedule_baseline_activities')
    AND c.relrowsecurity = true;

  IF v_rls_count <> 2 THEN
    RAISE EXCEPTION 'VERIFY FAILED: schedule_baselines / schedule_baseline_activities missing or RLS disabled';
  END IF;

  -- 2. Verify ZERO cost/SAR/budget/rate columns on both baseline tables
  SELECT COUNT(*)
  INTO v_cost_cols
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name IN ('schedule_baselines', 'schedule_baseline_activities')
    AND column_name ~* '(cost|sar|price|amount|budget|rate|vat|margin|profit)';

  IF v_cost_cols > 0 THEN
    RAISE EXCEPTION 'VERIFY FAILED: found % forbidden cost/SAR columns on schedule baseline tables', v_cost_cols;
  END IF;

  -- 3. Authenticated cannot INSERT directly
  SELECT has_table_privilege('authenticated', 'public.schedule_baselines', 'INSERT')
      OR has_table_privilege('authenticated', 'public.schedule_baseline_activities', 'INSERT')
  INTO v_can_direct_write;

  IF v_can_direct_write THEN
    RAISE EXCEPTION 'VERIFY FAILED: authenticated must not have direct INSERT on baseline tables';
  END IF;

  -- 4. Both RPCs exist
  IF to_regprocedure('public.save_schedule_baseline(uuid,text,text,uuid,date,jsonb,boolean,text)') IS NULL
     OR to_regprocedure('public.select_comparison_baseline(uuid)') IS NULL THEN
    RAISE EXCEPTION 'VERIFY FAILED: Phase 11A-2 RPCs missing';
  END IF;

  RAISE NOTICE 'VERIFY PASSED: Phase 11A-2 (000022) tables, zero-cost schema, RLS, and RPCs verified.';
END
$$;
