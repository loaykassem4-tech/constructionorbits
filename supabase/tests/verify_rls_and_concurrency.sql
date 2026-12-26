-- ============================================================================
-- Transactional SQL Verification Suite (Zero Persistent Side Effects)
-- Run in Supabase SQL Editor AFTER applying 20261227000001_auth_rbac_rls.sql
-- Everything executes inside BEGIN ... ROLLBACK.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_admin_id uuid := '00000000-0000-4000-a000-000000000001';
  v_pm_id uuid := '00000000-0000-4000-a000-000000000002';
  v_se_id uuid := '00000000-0000-4000-a000-000000000003';
  v_inactive_id uuid := '00000000-0000-4000-a000-000000000004';
  v_log_id uuid;
  v_count bigint;
BEGIN
  -- Seed temporary profiles
  INSERT INTO public.user_profiles (id, full_name, role, is_active) VALUES
    (v_admin_id, 'مدير اختبار', 'admin', true),
    (v_pm_id, 'مدير مشروع اختبار', 'pm', true),
    (v_se_id, 'مهندس موقع اختبار', 'site_engineer', true),
    (v_inactive_id, 'مستخدم موقوف', 'admin', false);

  -- Switch to authenticated role as site_engineer
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_se_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_se_id, 'role', 'authenticated', 'user_metadata', json_build_object('role', 'admin'))::text, true);

  -- 1) site_engineer cannot read boq_items, actual_costs, quotes, audit_logs, or EVM views
  SELECT COUNT(*) INTO v_count FROM public.boq_items;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL: site_engineer read boq_items (% rows)', v_count; END IF;

  SELECT COUNT(*) INTO v_count FROM public.actual_costs;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL: site_engineer read actual_costs'; END IF;

  SELECT COUNT(*) INTO v_count FROM public.v_project_evm_summary;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL: site_engineer read v_project_evm_summary'; END IF;

  SELECT COUNT(*) INTO v_count FROM public.v_boq_item_control;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL: site_engineer read v_boq_item_control'; END IF;

  SELECT COUNT(*) INTO v_count FROM public.audit_logs;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL: site_engineer read audit_logs'; END IF;

  -- 2) site_engineer creates & submits own daily log
  INSERT INTO public.site_daily_logs (log_date, executed_qty, labor_count, notes, source_channel, status, created_by)
  VALUES (CURRENT_DATE, 5, 4, 'اختبار مهندس موقع', 'web', 'draft', v_se_id)
  RETURNING id INTO v_log_id;

  PERFORM public.submit_daily_log(v_log_id);

  -- 3) site_engineer cannot approve
  BEGIN
    PERFORM public.approve_or_reject_daily_log(v_log_id, 'approved', NULL);
    RAISE EXCEPTION 'FAIL: site_engineer was able to approve';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL; -- Expected 42501
  END;

  -- 4) Inactive admin gets NULL role and 0 rows
  PERFORM set_config('request.jwt.claim.sub', v_inactive_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_inactive_id, 'role', 'authenticated')::text, true);

  SELECT COUNT(*) INTO v_count FROM public.projects;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL: inactive user read projects'; END IF;

  -- 5) Active PM approves submitted log; second approval attempt fails; exactly 1 decision audit row
  PERFORM set_config('request.jwt.claim.sub', v_pm_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm_id, 'role', 'authenticated')::text, true);

  PERFORM public.approve_or_reject_daily_log(v_log_id, 'approved', NULL);

  BEGIN
    PERFORM public.approve_or_reject_daily_log(v_log_id, 'approved', NULL);
    RAISE EXCEPTION 'FAIL: duplicate approval succeeded';
  EXCEPTION WHEN check_violation THEN
    NULL; -- Expected 23514 INVALID_STATUS
  END;

  -- 6) Switch to active admin to verify audit_logs entry
  PERFORM set_config('request.jwt.claim.sub', v_admin_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_id, 'role', 'authenticated')::text, true);

  SELECT COUNT(*) INTO v_count
  FROM public.audit_logs
  WHERE table_name = 'site_daily_logs'
    AND record_id = v_log_id
    AND action = 'daily_log_approved';

  IF v_count <> 1 THEN
    RAISE EXCEPTION 'FAIL: expected 1 daily_log_approved audit row, got %', v_count;
  END IF;

  RAISE NOTICE 'ALL RLS & ATOMIC APPROVAL VERIFICATIONS PASSED!';
END
$$;

ROLLBACK;
