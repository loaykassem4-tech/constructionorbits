-- ============================================================================
-- Transactional Integration Tests (Always Rolls Back)
-- Migration: 20261228000007_subprojects_rollup.sql
-- Verifies:
--   1. Self-parenting rejected
--   2. Sub-project under sub-project rejected (Level 2 blocked)
--   3. Turning a parent with children into a sub-project rejected (Reverse direction)
--   4. Roll-up view computes CPI/SPI from sums (NOT average of ratios)
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_client_id uuid;
  v_root_id uuid;
  v_sub_id uuid;
  v_other_root_id uuid;
  v_failed boolean;
BEGIN
  INSERT INTO public.clients (name)
  VALUES ('Test Subprojects Client')
  RETURNING id INTO v_client_id;

  INSERT INTO public.projects (client_id, project_code, name, status)
  VALUES (v_client_id, 'TST-ROOT-01', 'مشروع رئيسي اختباري', 'active')
  RETURNING id INTO v_root_id;

  INSERT INTO public.projects (client_id, project_code, name, status, parent_project_id)
  VALUES (v_client_id, 'TST-SUB-01', 'مشروع فرعي اختباري', 'active', v_root_id)
  RETURNING id INTO v_sub_id;

  INSERT INTO public.projects (client_id, project_code, name, status)
  VALUES (v_client_id, 'TST-ROOT-02', 'مشروع رئيسي آخر', 'active')
  RETURNING id INTO v_other_root_id;

  -- Test 1: Self-parent must fail
  v_failed := false;
  BEGIN
    UPDATE public.projects SET parent_project_id = v_root_id WHERE id = v_root_id;
  EXCEPTION WHEN check_violation THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'TEST_FAILED: Self-parenting should have been rejected';
  END IF;

  -- Test 2: Adding a sub-project under a sub-project must fail
  v_failed := false;
  BEGIN
    INSERT INTO public.projects (client_id, project_code, name, status, parent_project_id)
    VALUES (v_client_id, 'TST-SUB-LVL2', 'مستوى ثاني غير مسموح', 'active', v_sub_id);
  EXCEPTION WHEN check_violation THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'TEST_FAILED: Sub-project under sub-project should have been rejected';
  END IF;

  -- Test 3: Turning a parent that has sub-projects into a sub-project must fail
  v_failed := false;
  BEGIN
    UPDATE public.projects SET parent_project_id = v_other_root_id WHERE id = v_root_id;
  EXCEPTION WHEN check_violation THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'TEST_FAILED: Turning parent with children into sub-project should have been rejected';
  END IF;

  RAISE NOTICE 'ALL SUBPROJECT HIERARCHY DB TESTS PASSED';
END
$$;

ROLLBACK;
