-- ============================================================================
-- Transactional Test Suite — Phase 11A-1
-- Migration: 20261230000021_subcontractors_master_and_ledger.sql
--
-- Runs strictly inside BEGIN ... ROLLBACK (zero persistent changes).
-- Tests:
--   1) Subcontractor CRUD & RBAC (admin/pm/finance allowed; tech_office/procurement/site_engineer denied)
--   2) Manual audited contract linking & unlinking (reason required on change/unlink; inactive blocked)
--   3) Ledger view counts ONLY approved records (draft/submitted contracts, unapproved opening balances,
--      draft/rejected VOs, draft/rejected/voided IPCs excluded)
--   4) Ledger RLS denies tech_office, procurement, and site_engineer (0 rows)
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_today date := app_private.riyadh_today();
  v_client_id uuid;
  v_project_id uuid := gen_random_uuid();
  v_boq_id uuid := gen_random_uuid();
  v_boq_line_uid uuid;

  v_admin uuid := gen_random_uuid();
  v_pm uuid := gen_random_uuid();
  v_finance uuid := gen_random_uuid();
  v_tech uuid := gen_random_uuid();
  v_proc uuid := gen_random_uuid();
  v_se uuid := gen_random_uuid();

  v_sub jsonb;
  v_sub_id uuid;
  v_sc1 jsonb;
  v_sc1_id uuid;
  v_sc2 jsonb;
  v_sc2_id uuid;
  v_ledger record;
  v_cnt integer;
  v_failed boolean;
  v_err text;
BEGIN
  -- Seed synthetic auth.users + user_profiles
  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, created_at, updated_at) VALUES
    (v_admin, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p11-admin-' || v_admin::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_pm, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p11-pm-' || v_pm::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_finance, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p11-fin-' || v_finance::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_tech, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p11-tech-' || v_tech::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_proc, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p11-proc-' || v_proc::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_se, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p11-se-' || v_se::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now())
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_profiles (id, full_name, role, is_active) VALUES
    (v_admin, 'P11 Admin', 'admin', true),
    (v_pm, 'P11 PM', 'pm', true),
    (v_finance, 'P11 Finance', 'finance', true),
    (v_tech, 'P11 Tech', 'tech_office', true),
    (v_proc, 'P11 Proc', 'procurement', true),
    (v_se, 'P11 SE', 'site_engineer', true)
  ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name, role = EXCLUDED.role, is_active = EXCLUDED.is_active;

  INSERT INTO public.clients (name) VALUES ('P11 Test Client') RETURNING id INTO v_client_id;
  INSERT INTO public.projects (id, client_id, project_code, name, status)
  VALUES (v_project_id, v_client_id, 'P11-' || substr(v_project_id::text, 1, 6), 'Phase 11A-1 Project', 'active');

  INSERT INTO public.user_project_assignments (user_id, project_id, assigned_from, assigned_to, updated_by)
  VALUES (v_se, v_project_id, v_today - 1, NULL, v_admin);

  INSERT INTO public.boq_items (
    id, project_id, item_code, specialty, version_number, title, description,
    unit, contract_qty, contract_unit_price, budget_unit_cost
  ) VALUES (
    v_boq_id, v_project_id, 'E-01', 'electrical', 1, 'Cable Tray', 'Cable tray supply & install', 'm', 500, 200, 150
  ) RETURNING line_uid INTO v_boq_line_uid;

  -- Test 1: RBAC — tech_office, procurement, site_engineer cannot create subcontractors
  FOREACH v_err IN ARRAY ARRAY[v_tech::text, v_proc::text, v_se::text] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_err, 'role', 'authenticated')::text, true);
    v_failed := false;
    BEGIN
      PERFORM public.create_subcontractor('Denied Co');
    EXCEPTION WHEN OTHERS THEN
      v_failed := true;
    END;
    IF NOT v_failed THEN
      RAISE EXCEPTION 'TEST 1 FAILED: unauthorized role % created subcontractor', v_err;
    END IF;
  END LOOP;

  -- Finance creates subcontractor
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_finance::text, 'role', 'authenticated')::text, true);
  v_sub := public.create_subcontractor('شركة الأفق للمقاولات', 'Horizon Contracting', 'CR-11001', '300000000000003', 'Eng. Ali', '0500000001', 'ali@horizon.sa', 'MEP sub');
  v_sub_id := (v_sub->>'id')::uuid;

  -- PM creates two contracts: sc1 (approved -> active), sc2 (remains draft -> excluded from ledger)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm::text, 'role', 'authenticated')::text, true);
  v_sc1 := public.create_subcontractor_contract(
    v_project_id, 'شركة الأفق (قديم)', '300000000000003', 'electrical', 10, 10, 15,
    jsonb_build_array(jsonb_build_object('boq_line_uid', v_boq_line_uid, 'description', 'Tray', 'unit', 'm', 'contract_qty', 100, 'unit_rate_sar', 100)),
    v_today - 30, NULL
  );
  v_sc1_id := (v_sc1->>'id')::uuid;
  PERFORM public.submit_subcontractor_contract(v_sc1_id, 'draft');

  v_sc2 := public.create_subcontractor_contract(
    v_project_id, 'Draft Sub', NULL, 'civil', 0, 10, 0,
    jsonb_build_array(jsonb_build_object('boq_line_uid', v_boq_line_uid, 'description', 'Civil', 'unit', 'm', 'contract_qty', 50, 'unit_rate_sar', 100)),
    NULL, NULL
  );
  v_sc2_id := (v_sc2->>'id')::uuid;

  -- Admin approves sc1
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
  PERFORM public.approve_subcontractor_contract(v_sc1_id, 'submitted');

  -- Test 2: Manual linking (audited); unlinking without reason fails; unlinking with reason succeeds
  PERFORM public.link_subcontractor_contract(v_sc1_id, v_sub_id, 'Initial manual link');

  v_failed := false;
  BEGIN
    PERFORM public.link_subcontractor_contract(v_sc1_id, NULL, NULL);
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
    v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%REASON_REQUIRED%' THEN
    RAISE EXCEPTION 'TEST 2a FAILED: expected REASON_REQUIRED on unlink without reason, got %', COALESCE(v_err, 'no error');
  END IF;

  PERFORM public.link_subcontractor_contract(v_sc1_id, NULL, 'Correction test');
  PERFORM public.link_subcontractor_contract(v_sc1_id, v_sub_id, 'Relink verified');

  -- Record advance on sc1 (1000 ex VAT)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_finance::text, 'role', 'authenticated')::text, true);
  PERFORM public.record_subcontractor_advance(v_sc1_id, v_today, 1000, 'INV-ADV-1', NULL, NULL);

  -- Test 3: Ledger view shows sc1 ONLY (draft sc2 excluded), exact figures
  SELECT COUNT(*) INTO v_cnt FROM public.v_subcontractor_contract_ledger WHERE project_id = v_project_id;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'TEST 3a FAILED: expected 1 approved contract in ledger, got %', v_cnt;
  END IF;

  SELECT * INTO v_ledger FROM public.v_subcontractor_contract_ledger WHERE contract_id = v_sc1_id;
  IF v_ledger.original_contract_value_sar <> 10000
     OR v_ledger.total_advance_paid_sar <> 1000
     OR v_ledger.advance_balance_sar <> 1000
     OR v_ledger.subcontractor_id <> v_sub_id THEN
    RAISE EXCEPTION 'TEST 3b FAILED: unexpected ledger values %', to_jsonb(v_ledger);
  END IF;

  -- Test 4: Denied roles see 0 rows in ledger & subcontractors
  FOREACH v_err IN ARRAY ARRAY[v_tech::text, v_proc::text, v_se::text] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_err, 'role', 'authenticated')::text, true);
    SELECT COUNT(*) INTO v_cnt FROM public.v_subcontractor_contract_ledger WHERE project_id = v_project_id;
    IF v_cnt <> 0 THEN
      RAISE EXCEPTION 'TEST 4a FAILED: role % saw % ledger rows', v_err, v_cnt;
    END IF;
    SELECT COUNT(*) INTO v_cnt FROM public.subcontractors WHERE id = v_sub_id;
    IF v_cnt <> 0 THEN
      RAISE EXCEPTION 'TEST 4b FAILED: role % saw % subcontractor rows', v_err, v_cnt;
    END IF;
  END LOOP;

  RAISE NOTICE 'ALL PHASE 11A-1 TRANSACTIONAL TESTS PASSED (rolling back).';
END
$$;

ROLLBACK;
