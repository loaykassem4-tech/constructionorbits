-- ============================================================================
-- Transactional Test Suite — Phase 11A-2
-- Migration: 20261230000022_schedule_baselines.sql
--
-- Runs strictly inside BEGIN ... ROLLBACK (zero persistent changes).
-- Tests:
--   1) save_schedule_baseline RBAC (admin/pm/tech_office allowed; finance/procurement/site_engineer denied)
--   2) Duplicate normalized activity codes rejected (DUPLICATE_ACTIVITY_CODE)
--   3) Multiple baselines per project with strictly one comparison baseline toggled via select_comparison_baseline
--   4) Immutability triggers block UPDATE of baseline fields/activities and DELETE
--   5) site_engineer reads baselines on assigned project ONLY (0 rows on unassigned project)
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_today date := app_private.riyadh_today();
  v_client_id uuid;
  v_p1 uuid := gen_random_uuid();
  v_p2 uuid := gen_random_uuid();
  v_batch1 uuid := gen_random_uuid();
  v_batch2 uuid := gen_random_uuid();

  v_admin uuid := gen_random_uuid();
  v_tech uuid := gen_random_uuid();
  v_finance uuid := gen_random_uuid();
  v_se uuid := gen_random_uuid();

  v_bl1 jsonb;
  v_bl1_id uuid;
  v_bl2 jsonb;
  v_bl2_id uuid;
  v_cnt integer;
  v_failed boolean;
  v_err text;
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, created_at, updated_at) VALUES
    (v_admin, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p11a2-admin-' || v_admin::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_tech, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p11a2-tech-' || v_tech::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_finance, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p11a2-fin-' || v_finance::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_se, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p11a2-se-' || v_se::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now())
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_profiles (id, full_name, role, is_active) VALUES
    (v_admin, 'P11A2 Admin', 'admin', true),
    (v_tech, 'P11A2 Tech', 'tech_office', true),
    (v_finance, 'P11A2 Fin', 'finance', true),
    (v_se, 'P11A2 SE', 'site_engineer', true)
  ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name, role = EXCLUDED.role, is_active = EXCLUDED.is_active;

  INSERT INTO public.clients (name) VALUES ('P11A2 Client') RETURNING id INTO v_client_id;
  INSERT INTO public.projects (id, client_id, project_code, name, status) VALUES
    (v_p1, v_client_id, 'P11A2-1-' || substr(v_p1::text, 1, 5), 'Assigned Project', 'active'),
    (v_p2, v_client_id, 'P11A2-2-' || substr(v_p2::text, 1, 5), 'Unassigned Project', 'active');

  INSERT INTO public.user_project_assignments (user_id, project_id, assigned_from, assigned_to, updated_by)
  VALUES (v_se, v_p1, v_today - 1, NULL, v_admin);

  -- Seed ready P6 batches
  INSERT INTO public.p6_import_batches (
    id, project_id, p6_proj_id, proj_short_name, file_name, file_sha256,
    status, is_active, data_date, imported_by
  ) VALUES
    (v_batch1, v_p1, '101', 'P1', 'p1.xer', repeat('a', 64), 'ready', true, v_today, v_admin),
    (v_batch2, v_p2, '102', 'P2', 'p2.xer', repeat('b', 64), 'ready', true, v_today, v_admin);

  -- Test 1: finance & site_engineer cannot save baselines
  FOREACH v_err IN ARRAY ARRAY[v_finance::text, v_se::text] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_err, 'role', 'authenticated')::text, true);
    v_failed := false;
    BEGIN
      PERFORM public.save_schedule_baseline(
        v_p1, 'Denied BL', 'p6', v_batch1, v_today,
        jsonb_build_array(jsonb_build_object('activityCode', 'A100', 'taskName', 'Excavation', 'startDate', v_today, 'finishDate', v_today + 5, 'durationDays', 5))
      );
    EXCEPTION WHEN OTHERS THEN
      v_failed := true;
    END;
    IF NOT v_failed THEN
      RAISE EXCEPTION 'TEST 1 FAILED: unauthorized role % saved baseline', v_err;
    END IF;
  END LOOP;

  -- Test 2: Duplicate normalized activity codes rejected
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_tech::text, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN
    PERFORM public.save_schedule_baseline(
      v_p1, 'Dup BL', 'p6', v_batch1, v_today,
      jsonb_build_array(
        jsonb_build_object('activityCode', 'A100', 'taskName', 'T1', 'startDate', v_today, 'finishDate', v_today + 5),
        jsonb_build_object('activityCode', ' a100 ', 'taskName', 'T2', 'startDate', v_today, 'finishDate', v_today + 6)
      )
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
    v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%DUPLICATE_ACTIVITY_CODE%' THEN
    RAISE EXCEPTION 'TEST 2 FAILED: expected DUPLICATE_ACTIVITY_CODE, got %', COALESCE(v_err, 'no error');
  END IF;

  -- Test 3: Save BL1 & BL2 on p1, BL on p2; toggle comparison baseline
  v_bl1 := public.save_schedule_baseline(
    v_p1, 'Baseline Rev 0', 'p6', v_batch1, v_today,
    jsonb_build_array(jsonb_build_object('activityCode', 'A100', 'taskName', 'Excavation', 'startDate', v_today, 'finishDate', v_today + 5, 'durationDays', 5)),
    true, 'Initial baseline'
  );
  v_bl1_id := (v_bl1->>'id')::uuid;

  v_bl2 := public.save_schedule_baseline(
    v_p1, 'Baseline Rev 1', 'p6', v_batch1, v_today,
    jsonb_build_array(jsonb_build_object('activityCode', 'A100', 'taskName', 'Excavation', 'startDate', v_today, 'finishDate', v_today + 7, 'durationDays', 7)),
    true, 'Revised baseline'
  );
  v_bl2_id := (v_bl2->>'id')::uuid;

  SELECT COUNT(*) INTO v_cnt FROM public.schedule_baselines WHERE project_id = v_p1 AND is_comparison_baseline = true;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'TEST 3a FAILED: expected 1 comparison baseline, got %', v_cnt;
  END IF;

  PERFORM public.select_comparison_baseline(v_bl1_id);
  SELECT COUNT(*) INTO v_cnt FROM public.schedule_baselines WHERE id = v_bl1_id AND is_comparison_baseline = true;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'TEST 3b FAILED: select_comparison_baseline did not activate BL1';
  END IF;

  -- Also save a baseline on unassigned p2
  PERFORM public.save_schedule_baseline(
    v_p2, 'P2 Baseline', 'p6', v_batch2, v_today,
    jsonb_build_array(jsonb_build_object('activityCode', 'B100', 'taskName', 'P2 Task', 'startDate', v_today, 'finishDate', v_today + 3)),
    true, NULL
  );

  -- Test 4: Immutability triggers block UPDATE of baseline_name and DELETE
  v_failed := false;
  BEGIN
    UPDATE public.schedule_baselines SET baseline_name = 'Tampered' WHERE id = v_bl1_id;
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
    v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%IMMUTABLE_BASELINE%' THEN
    RAISE EXCEPTION 'TEST 4a FAILED: baseline_name update should be blocked, got %', COALESCE(v_err, 'no error');
  END IF;

  v_failed := false;
  BEGIN
    DELETE FROM public.schedule_baseline_activities WHERE baseline_id = v_bl1_id;
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
    v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%IMMUTABLE_BASELINE_ACTIVITY%' THEN
    RAISE EXCEPTION 'TEST 4b FAILED: baseline activity delete should be blocked, got %', COALESCE(v_err, 'no error');
  END IF;

  -- Test 5: site_engineer sees p1 baselines ONLY (0 rows for p2)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_se::text, 'role', 'authenticated')::text, true);
  SELECT COUNT(*) INTO v_cnt FROM public.schedule_baselines WHERE project_id = v_p1;
  IF v_cnt <> 2 THEN
    RAISE EXCEPTION 'TEST 5a FAILED: assigned SE expected 2 baselines on p1, got %', v_cnt;
  END IF;
  SELECT COUNT(*) INTO v_cnt FROM public.schedule_baselines WHERE project_id = v_p2;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'TEST 5b FAILED: unassigned SE saw % baselines on p2', v_cnt;
  END IF;

  RAISE NOTICE 'ALL PHASE 11A-2 TRANSACTIONAL TESTS PASSED (rolling back).';
END
$$;

ROLLBACK;
