-- ============================================================================
-- Verification Script — Phase 11C-DB
-- Migration: 20261230000024_preconstruction_studio.sql
-- ============================================================================

DO $$
DECLARE
  v_rls_count integer;
  v_has_idx boolean;
  v_has_proj_cols integer;
  v_calc record;
BEGIN
  -- 1. All 6 precon tables exist with RLS enabled
  SELECT COUNT(*) INTO v_rls_count
  FROM pg_class AS c
  JOIN pg_namespace AS n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname IN (
      'precon_studies',
      'precon_clarifications',
      'precon_assumptions_log',
      'precon_cost_items',
      'precon_method_templates',
      'precon_method_statements'
    )
    AND c.relrowsecurity = true;

  IF v_rls_count <> 6 THEN
    RAISE EXCEPTION 'VERIFY FAILED: expected 6 precon tables with RLS, found %', v_rls_count;
  END IF;

  -- 2. Partial index on valid_until for future Alert Radar
  SELECT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'precon_studies'
      AND indexname = 'idx_precon_studies_approved_valid_until'
  ) INTO v_has_idx;

  IF NOT v_has_idx THEN
    RAISE EXCEPTION 'VERIFY FAILED: idx_precon_studies_approved_valid_until missing';
  END IF;

  -- 3. Additive nullable columns on public.projects
  SELECT COUNT(*) INTO v_has_proj_cols
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'projects'
    AND column_name IN ('source_precon_study_id', 'contract_value_sar')
    AND is_nullable = 'YES';

  IF v_has_proj_cols <> 2 THEN
    RAISE EXCEPTION 'VERIFY FAILED: source_precon_study_id / contract_value_sar missing on projects';
  END IF;

  -- 4. Pricing parity smoke test (.005 half-up boundary)
  SELECT * INTO v_calc FROM public.compute_precon_pricing(1000.05, 5, 10, 10, 15);
  -- D = 1000.05
  -- C = round(1000.05 * 0.05, 2) = round(50.0025, 2) = 50.00
  -- O = round(1000.05 * 0.10, 2) = round(100.005, 2) = 100.01 (half-up!)
  -- P = round((1000.05 + 50.00 + 100.01) * 0.10, 2) = round(115.006, 2) = 115.01
  -- Sub = 1265.07
  -- VAT = round(1265.07 * 0.15, 2) = round(189.7605, 2) = 189.76
  -- Total = 1454.83
  IF v_calc.direct_cost_sar <> 1000.05
     OR v_calc.contingency_sar <> 50.00
     OR v_calc.overhead_sar <> 100.01
     OR v_calc.profit_sar <> 115.01
     OR v_calc.subtotal_sar <> 1265.07
     OR v_calc.vat_sar <> 189.76
     OR v_calc.total_sar <> 1454.83 THEN
    RAISE EXCEPTION 'VERIFY FAILED: unexpected pricing parity output %', to_jsonb(v_calc);
  END IF;

  RAISE NOTICE 'VERIFY PASSED: Phase 11C-DB (000024) schema, RLS, indexes, and pricing parity verified.';
END
$$;
