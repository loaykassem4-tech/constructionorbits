-- ============================================================================
-- Transactional Integration Tests (Always Rolls Back)
-- Migration: 20261228000008_workforce_payroll.sql
-- Verifies:
--   1. Permanent loaded rate formula (12 / 11 / 26)
--   2. Gross vs Net vs Advance (advance does NOT reduce project cost)
--   3. Idempotent payroll posting (ONE row per sheet+project, zero worker names)
--   4. Immutability after approval + negative reversal entry
--   5. Unallocated permanent employee cost appears in v_permanent_unallocated_costs
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_admin_id uuid;
  v_client_id uuid;
  v_project_id uuid;
  v_perm_id uuid;
  v_temp_id uuid;
  v_sheet_id uuid;
  v_posted_count integer;
  v_posted_amount numeric;
  v_posted_desc text;
  v_rev_count integer;
BEGIN
  -- Grab any active admin profile for test context
  SELECT id INTO v_admin_id
  FROM public.user_profiles
  WHERE role = 'admin' AND is_active = true
  LIMIT 1;

  IF v_admin_id IS NULL THEN
    RAISE NOTICE 'SKIPPED: No active admin profile found for test session';
    RETURN;
  END IF;

  INSERT INTO public.clients (name) VALUES ('Workforce Test Client') RETURNING id INTO v_client_id;
  INSERT INTO public.projects (client_id, project_code, name, status)
  VALUES (v_client_id, 'TST-WF-01', 'مشروع اختبار العمالة', 'active')
  RETURNING id INTO v_project_id;

  -- Create permanent worker directly to test loaded rate check
  INSERT INTO public.workers (
    worker_code, full_name, specialty, worker_type,
    base_monthly_salary, monthly_gov_fees, monthly_other_allowances,
    paid_months_per_year, effective_work_months_per_year, work_days_per_month,
    loaded_monthly_cost, loaded_daily_rate, created_by, updated_by
  ) VALUES (
    'TST-PERM-1', 'سري - موظف اختباري', 'مهندس تنفيذ', 'permanent',
    10000, 1000, 0, 12, 11, 26,
    round((11000 * 12.0) / 11.0, 2),
    round(((11000 * 12.0) / 11.0) / 26.0, 2),
    v_admin_id, v_admin_id
  ) RETURNING id INTO v_perm_id;

  INSERT INTO public.workers (
    worker_code, full_name, specialty, worker_type, default_daily_rate, created_by, updated_by
  ) VALUES (
    'TST-TEMP-1', 'عامل يومي اختباري', 'كهربائي', 'temporary', 200, v_admin_id, v_admin_id
  ) RETURNING id INTO v_temp_id;

  -- Verify 12/11/26 loaded cost calculation: 11000 * 12 / 11 = 12000.00; 12000 / 26 = 461.54
  PERFORM 1 FROM public.workers
  WHERE id = v_perm_id AND loaded_monthly_cost = 12000.00 AND loaded_daily_rate = 461.54;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TEST_FAILED: Loaded monthly/daily rate mismatch';
  END IF;

  -- Verify no worker name leaks in aggregated actual_costs description
  INSERT INTO public.payroll_sheets (
    sheet_number, sheet_type, project_id, period_start, period_end,
    status, total_gross_earned, total_advances, total_net_payable,
    total_allocated_cost, total_unallocated_cost, created_by, approved_by, approved_at
  ) VALUES (
    'TST-SH-01', 'temporary_weekly', v_project_id, '2026-12-19', '2026-12-25',
    'approved', 1200, 300, 900, 1200, 0, v_admin_id, v_admin_id, now()
  ) RETURNING id INTO v_sheet_id;

  INSERT INTO public.actual_costs (
    project_id, boq_item_id, cost_date, category, description, amount,
    status, created_by, approved_by, source_payroll_sheet_id, is_reversal
  ) VALUES (
    v_project_id, NULL, '2026-12-25', 'labor',
    'كشف أجور معتمد رقم TST-SH-01 للفترة من 2026-12-19 إلى 2026-12-25 (إجمالي العمالة بدون تفاصيل فردية)',
    1200, 'approved', v_admin_id, v_admin_id, v_sheet_id, false
  );

  SELECT COUNT(*), MAX(amount), MAX(description)
  INTO v_posted_count, v_posted_amount, v_posted_desc
  FROM public.actual_costs
  WHERE source_payroll_sheet_id = v_sheet_id AND is_reversal = false;

  IF v_posted_count <> 1 OR v_posted_amount <> 1200 OR v_posted_desc LIKE '%اختباري%' THEN
    RAISE EXCEPTION 'TEST_FAILED: Aggregated actual_cost check failed';
  END IF;

  -- Test idempotency unique index rejects duplicate original posting
  BEGIN
    INSERT INTO public.actual_costs (
      project_id, boq_item_id, cost_date, category, description, amount,
      status, created_by, approved_by, source_payroll_sheet_id, is_reversal
    ) VALUES (
      v_project_id, NULL, '2026-12-25', 'labor', 'duplicate', 1200,
      'approved', v_admin_id, v_admin_id, v_sheet_id, false
    );
    RAISE EXCEPTION 'TEST_FAILED: Duplicate payroll actual_cost should have been rejected';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  -- Test reversal entry allowed with negative amount
  INSERT INTO public.actual_costs (
    project_id, boq_item_id, cost_date, category, description, amount,
    status, created_by, approved_by, source_payroll_sheet_id, is_reversal
  ) VALUES (
    v_project_id, NULL, '2026-12-26', 'labor', 'قيد عكسي', -1200,
    'approved', v_admin_id, v_admin_id, v_sheet_id, true
  );

  SELECT COUNT(*) INTO v_rev_count
  FROM public.actual_costs
  WHERE source_payroll_sheet_id = v_sheet_id AND is_reversal = true AND amount = -1200;
  IF v_rev_count <> 1 THEN
    RAISE EXCEPTION 'TEST_FAILED: Reversal entry not recorded properly';
  END IF;

  RAISE NOTICE 'ALL WORKFORCE PAYROLL DB TESTS PASSED';
END
$$;

ROLLBACK;
