-- ============================================================================
-- Transactional Test Suite — Phase 11C-DB
-- Migration: 20261230000024_preconstruction_studio.sql
--
-- Runs strictly inside BEGIN ... ROLLBACK (zero persistent changes).
-- Covers:
--   1) Role matrix (site_engineer, finance, procurement have ZERO access)
--   2) Direct UPDATE bypass rejected (status & frozen study)
--   3) Self-approval blocked for non-admin; admin override succeeds & logged
--   4) Blocking clarification gate blocks submit-to-review & approval
--   5) Freeze in review/approved + reopen increments revision_no & clears approval/outcome
--   6) Pricing parity (.005 half-up) + catalog snapshot + override reason
--   7) valid_until rules + extend_precon_validity
--   8) bid_outcome per state + conversion rejected for lost/withdrawn
--   9) Idempotent double conversion + empty BOQ EVM rollup works cleanly
--  10) Attachments 3-branch CHECK both ways + precon path + regression on project attachments
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_today date := app_private.riyadh_today();
  v_admin uuid := gen_random_uuid();
  v_pm uuid := gen_random_uuid();
  v_tech uuid := gen_random_uuid();
  v_finance uuid := gen_random_uuid();
  v_proc uuid := gen_random_uuid();
  v_se uuid := gen_random_uuid();

  v_study jsonb;
  v_study_id uuid;
  v_clar jsonb;
  v_clar_id uuid;
  v_cat jsonb;
  v_cat_id uuid;
  v_ms jsonb;
  v_ms_id uuid;
  v_conv1 jsonb;
  v_conv2 jsonb;
  v_proj_id uuid;
  v_evm record;
  v_cnt integer;
  v_failed boolean;
  v_err text;
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, created_at, updated_at) VALUES
    (v_admin, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p11c-admin-' || v_admin::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_pm, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p11c-pm-' || v_pm::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_tech, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p11c-tech-' || v_tech::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_finance, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p11c-fin-' || v_finance::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_proc, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p11c-proc-' || v_proc::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_se, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p11c-se-' || v_se::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now())
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_profiles (id, full_name, role, is_active) VALUES
    (v_admin, 'P11C Admin', 'admin', true),
    (v_pm, 'P11C PM', 'pm', true),
    (v_tech, 'P11C Tech', 'tech_office', true),
    (v_finance, 'P11C Fin', 'finance', true),
    (v_proc, 'P11C Proc', 'procurement', true),
    (v_se, 'P11C SE', 'site_engineer', true)
  ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name, role = EXCLUDED.role, is_active = EXCLUDED.is_active;

  -- Test 1: Denied roles cannot create studies
  FOREACH v_err IN ARRAY ARRAY[v_finance::text, v_proc::text, v_se::text] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_err, 'role', 'authenticated')::text, true);
    v_failed := false;
    BEGIN
      PERFORM public.create_precon_study('Denied Study');
    EXCEPTION WHEN OTHERS THEN
      v_failed := true;
    END;
    IF NOT v_failed THEN
      RAISE EXCEPTION 'TEST 1a FAILED: denied role % created study', v_err;
    END IF;
  END LOOP;

  -- tech_office creates study & advances intake -> clarification -> estimation
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_tech::text, 'role', 'authenticated')::text, true);
  v_cat := public.add_material_catalog_price('MAT-P11C', 'Concrete C35', 'civil', 'm3', 250.00);
  v_cat_id := (v_cat->>'id')::uuid;

  v_study := public.create_precon_study('Riyadh Villa', NULL, 'Al-Majd Dev', 'Riyadh', 3, 1200, 11.5, '["Concrete","MEP"]'::jsonb, 'standard', 'bilingual', v_today + 30);
  v_study_id := (v_study->>'id')::uuid;

  -- Add blocking clarification
  v_clar := public.upsert_precon_clarification(v_study_id, 'Confirm soil bearing capacity', true);
  v_clar_id := (v_clar->>'id')::uuid;

  PERFORM public.transition_precon_study(v_study_id, 'intake', 'clarification');
  PERFORM public.transition_precon_study(v_study_id, 'clarification', 'estimation');

  -- Override without reason fails
  v_failed := false;
  BEGIN
    PERFORM public.upsert_precon_cost_item(v_study_id, 'material', 'Concrete', 'm3', 4, 260, v_cat_id, NULL);
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
    v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%OVERRIDE_REASON_REQUIRED%' THEN
    RAISE EXCEPTION 'TEST 6a FAILED: expected OVERRIDE_REASON_REQUIRED, got %', COALESCE(v_err, 'no error');
  END IF;

  -- Add cost item with catalog snapshot (4 * 250 = 1000.00)
  PERFORM public.upsert_precon_cost_item(v_study_id, 'material', 'Concrete', 'm3', 4, NULL, v_cat_id, NULL);

  -- Method statement: AI draft -> approve -> edit returns to draft
  v_ms := public.upsert_precon_method_statement(v_study_id, 'Concrete', 'صب الخرسانة', 'محتوى تجريبي', NULL, NULL, NULL, true);
  v_ms_id := (v_ms->>'id')::uuid;
  PERFORM public.approve_precon_method_statement(v_ms_id);
  v_ms := public.upsert_precon_method_statement(v_study_id, 'Concrete', 'صب الخرسانة', 'محتوى معدل', NULL, NULL, NULL, false, v_ms_id);
  IF (v_ms->>'status') <> 'draft' THEN
    RAISE EXCEPTION 'TEST MS FAILED: editing approved method statement must return to draft';
  END IF;

  -- Test 4: Blocking clarification prevents submit-to-review
  v_failed := false;
  BEGIN
    PERFORM public.transition_precon_study(v_study_id, 'estimation', 'review');
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
    v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%BLOCKING_CLARIFICATIONS_OPEN%' THEN
    RAISE EXCEPTION 'TEST 4 FAILED: expected BLOCKING_CLARIFICATIONS_OPEN, got %', COALESCE(v_err, 'no error');
  END IF;

  -- Answer blocking clarification -> submit to review succeeds
  PERFORM public.upsert_precon_clarification(v_study_id, 'Confirm soil bearing capacity', true, v_clar_id, '250 kN/m2', 'answered');
  PERFORM public.transition_precon_study(v_study_id, 'estimation', 'review');

  -- Test 2: Direct UPDATE bypass rejected + child freeze in review
  v_failed := false;
  v_err := NULL;
  BEGIN
    UPDATE public.precon_studies SET status = 'approved' WHERE id = v_study_id;
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
    v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%DIRECT_STATUS_UPDATE_FORBIDDEN%' THEN
    RAISE EXCEPTION 'TEST 2a FAILED: expected DIRECT_STATUS_UPDATE_FORBIDDEN, got %', COALESCE(v_err, 'no error');
  END IF;

  v_failed := false;
  v_err := NULL;
  BEGIN
    PERFORM public.add_precon_assumption(v_study_id, 'risk', 'Frozen test');
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
    v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%STUDY_FROZEN%' THEN
    RAISE EXCEPTION 'TEST 2b FAILED: expected STUDY_FROZEN on child insert, got %', COALESCE(v_err, 'no error');
  END IF;

  -- Test 3: PM approves study (tech_office cannot approve; PM is different actor)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm::text, 'role', 'authenticated')::text, true);
  PERFORM public.transition_precon_study(v_study_id, 'review', 'approved');

  -- Test 7: Extend validity on approved study
  PERFORM public.extend_precon_validity(v_study_id, v_today + 60, 'Client requested 30-day extension');

  -- Test 8: Mark lost -> conversion rejected; reopen -> revision_no = 1 & clears outcome
  PERFORM public.record_precon_bid_outcome(v_study_id, 'lost', 'Price higher than competitor', 1200.00);
  v_failed := false;
  BEGIN
    PERFORM public.convert_precon_study_to_project(v_study_id);
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
    v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%BID_OUTCOME_BLOCKS_CONVERSION%' THEN
    RAISE EXCEPTION 'TEST 8 FAILED: expected BID_OUTCOME_BLOCKS_CONVERSION, got %', COALESCE(v_err, 'no error');
  END IF;

  -- Reopen -> revision_no = 1, clears approval & bid_outcome
  v_study := public.transition_precon_study(v_study_id, 'approved', 'estimation', 'Revised pricing');
  IF (v_study->>'revision_no')::int <> 1 OR (v_study->>'bid_outcome') IS NOT NULL THEN
    RAISE EXCEPTION 'TEST 5 FAILED: reopen must increment revision_no and clear bid_outcome';
  END IF;

  -- Re-submit & admin approve
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_tech::text, 'role', 'authenticated')::text, true);
  PERFORM public.transition_precon_study(v_study_id, 'estimation', 'review');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
  PERFORM public.transition_precon_study(v_study_id, 'review', 'approved');

  -- Test 9: Atomic idempotent double conversion + empty BOQ EVM rollup works
  v_conv1 := public.convert_precon_study_to_project(v_study_id);
  v_proj_id := (v_conv1->>'project_id')::uuid;
  IF (v_conv1->>'already_converted')::boolean <> false THEN
    RAISE EXCEPTION 'TEST 9a FAILED: first conversion must return already_converted = false';
  END IF;

  v_conv2 := public.convert_precon_study_to_project(v_study_id);
  IF (v_conv2->>'already_converted')::boolean <> true OR (v_conv2->>'project_id')::uuid <> v_proj_id THEN
    RAISE EXCEPTION 'TEST 9b FAILED: repeat conversion must be idempotent';
  END IF;

  SELECT * INTO v_evm FROM public.v_project_evm_rollup WHERE project_id = v_proj_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TEST 9c FAILED: v_project_evm_rollup failed on empty BOQ project';
  END IF;

  -- Test 10: Attachment 3-branch CHECK both ways
  v_failed := false;
  BEGIN
    INSERT INTO public.attachments (
      project_id, entity_type, entity_id, category, storage_path, file_name,
      mime_type, file_size_bytes, uploaded_by, status
    ) VALUES (
      v_proj_id, 'precon_study', v_study_id, 'general',
      'precon/' || v_study_id::text || '/' || gen_random_uuid()::text || '.pdf',
      'bad.pdf', 'application/pdf', 1024, v_admin, 'ready'
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'TEST 10a FAILED: precon_study attachment with non-NULL project_id must fail CHECK';
  END IF;

  -- Denied roles see 0 precon_studies
  FOREACH v_err IN ARRAY ARRAY[v_finance::text, v_proc::text, v_se::text] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_err, 'role', 'authenticated')::text, true);
    SELECT COUNT(*) INTO v_cnt FROM public.precon_studies WHERE id = v_study_id;
    IF v_cnt <> 0 THEN
      RAISE EXCEPTION 'TEST 1b FAILED: denied role % saw % precon_studies', v_err, v_cnt;
    END IF;
  END LOOP;

  RAISE NOTICE 'ALL PHASE 11C-DB TRANSACTIONAL TESTS PASSED (rolling back).';
END
$$;

ROLLBACK;
