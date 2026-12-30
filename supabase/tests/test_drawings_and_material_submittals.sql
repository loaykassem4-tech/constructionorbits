-- ============================================================================
-- Transactional Test Suite — Phase 11B-DB
-- Migration: 20261230000023_drawings_and_material_submittals.sql
--
-- Runs strictly inside BEGIN ... ROLLBACK (zero persistent changes).
-- Tests:
--   1) Create SD submittal + Rev 00 -> submit -> decision fails without signed_consultant_form
--   2) Self-approval blocked for non-admin; succeeds for PM (different actor)
--   3) Rev 01 rejected does NOT supersede Rev 00 (Rev 00 remains approved)
--   4) Rev 02 approved_as_noted atomically supersedes Rev 00 in same transaction
--   5) Decided revisions are immutable (direct UPDATE blocked)
--   6) site_engineer sees ONLY current approved revision of assigned project, and NEVER sees contains_pricing files
--   7) WIR can link to SD drawing_revision_id on same project
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_today date := app_private.riyadh_today();
  v_client_id uuid;
  v_p1 uuid := gen_random_uuid();
  v_p2 uuid := gen_random_uuid();

  v_admin uuid := gen_random_uuid();
  v_pm uuid := gen_random_uuid();
  v_tech uuid := gen_random_uuid();
  v_se uuid := gen_random_uuid();

  v_created jsonb;
  v_sub_id uuid;
  v_rev0_id uuid;
  v_rev1_id uuid;
  v_rev2_id uuid;
  v_rev0_status text;
  v_wir jsonb;
  v_wir_id uuid;
  v_pricing_path text;
  v_drawing_path text;
  v_cnt integer;
  v_failed boolean;
  v_err text;
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, created_at, updated_at) VALUES
    (v_admin, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p11b-admin-' || v_admin::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_pm, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p11b-pm-' || v_pm::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_tech, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p11b-tech-' || v_tech::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_se, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p11b-se-' || v_se::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now())
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_profiles (id, full_name, role, is_active) VALUES
    (v_admin, 'P11B Admin', 'admin', true),
    (v_pm, 'P11B PM', 'pm', true),
    (v_tech, 'P11B Tech', 'tech_office', true),
    (v_se, 'P11B SE', 'site_engineer', true)
  ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name, role = EXCLUDED.role, is_active = EXCLUDED.is_active;

  INSERT INTO public.clients (name) VALUES ('P11B Client') RETURNING id INTO v_client_id;
  INSERT INTO public.projects (id, client_id, project_code, name, status) VALUES
    (v_p1, v_client_id, 'P11B-1-' || substr(v_p1::text, 1, 5), 'P11B Assigned', 'active'),
    (v_p2, v_client_id, 'P11B-2-' || substr(v_p2::text, 1, 5), 'P11B Unassigned', 'active');

  INSERT INTO public.user_project_assignments (user_id, project_id, assigned_from, assigned_to, updated_by)
  VALUES (v_se, v_p1, v_today - 1, NULL, v_admin);

  -- Test 1: tech_office creates SD submittal + submits Rev 00
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_tech::text, 'role', 'authenticated')::text, true);
  v_created := public.create_submittal(v_p1, 'SD', 'SD-EL-001', 'LV Single Line Diagram', 'electrical', 'Main riser');
  v_sub_id := (v_created->'submittal'->>'id')::uuid;
  v_rev0_id := (v_created->'revision'->>'id')::uuid;

  PERFORM public.submit_submittal_revision(v_rev0_id, v_today, v_today + 14);

  -- Test 2a: Self-approval blocked for tech_office
  v_failed := false;
  BEGIN
    PERFORM public.record_submittal_decision(v_rev0_id, 'submitted', 'approved', 'Dar Consultant', v_today, 'OK');
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
    v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%SELF_APPROVAL_FORBIDDEN%' THEN
    RAISE EXCEPTION 'TEST 2a FAILED: expected SELF_APPROVAL_FORBIDDEN, got %', COALESCE(v_err, 'no error');
  END IF;

  -- Test 1b: PM decision fails without stamped consultant form
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm::text, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN
    PERFORM public.record_submittal_decision(v_rev0_id, 'submitted', 'approved', 'Dar Consultant', v_today, 'OK');
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
    v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%SIGNED_FORM_REQUIRED%' THEN
    RAISE EXCEPTION 'TEST 1b FAILED: expected SIGNED_FORM_REQUIRED, got %', COALESCE(v_err, 'no error');
  END IF;

  -- Attach 12 MB drawing (tests > 4 MB allowed on submittal_revision!) + stamped form + pricing doc
  v_drawing_path := v_p1::text || '/submittal_revision/' || v_rev0_id::text || '/' || gen_random_uuid()::text || '.pdf';
  v_pricing_path := v_p1::text || '/submittal_revision/' || v_rev0_id::text || '/' || gen_random_uuid()::text || '.pdf';

  INSERT INTO public.attachments (
    project_id, entity_type, entity_id, category, storage_path, file_name,
    mime_type, file_size_bytes, uploaded_by, status, contains_pricing
  ) VALUES
    (v_p1, 'submittal_revision', v_rev0_id, 'drawing', v_drawing_path, 'lv-sld-12mb.pdf', 'application/pdf', 12582912, v_tech, 'ready', false),
    (v_p1, 'submittal_revision', v_rev0_id, 'general', v_pricing_path, 'commercial-offer.pdf', 'application/pdf', 2048, v_tech, 'ready', true),
    (v_p1, 'submittal_revision', v_rev0_id, 'signed_consultant_form', v_p1::text || '/submittal_revision/' || v_rev0_id::text || '/' || gen_random_uuid()::text || '.pdf', 'stamped-rev00.pdf', 'application/pdf', 2048, v_pm, 'ready', false);

  PERFORM public.record_submittal_decision(v_rev0_id, 'submitted', 'approved', 'Dar Consultant', v_today, 'Approved Rev 00');

  -- Test 6: site_engineer sees drawing file, NEVER sees pricing file
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_se::text, 'role', 'authenticated')::text, true);
  IF NOT app_private.can_select_attachment_object(v_drawing_path, v_tech) THEN
    RAISE EXCEPTION 'TEST 6a FAILED: assigned SE must view non-pricing approved drawing';
  END IF;
  IF app_private.can_select_attachment_object(v_pricing_path, v_tech) THEN
    RAISE EXCEPTION 'TEST 6b FAILED: site_engineer must NEVER access contains_pricing file';
  END IF;

  -- Test 7: site_engineer links WIR to Rev 00
  v_wir := public.create_inspection_request(v_p1, 'WIR', 'MDB Check', 'Substation', 'electrical', v_today + 2, NULL, v_today);
  v_wir_id := (v_wir->>'id')::uuid;
  PERFORM public.link_wir_drawing_revision(v_wir_id, v_rev0_id);

  -- Test 3: Rev 01 rejected does NOT supersede Rev 00
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_tech::text, 'role', 'authenticated')::text, true);
  v_rev1_id := (public.create_submittal_revision(v_sub_id)->>'id')::uuid;
  PERFORM public.submit_submittal_revision(v_rev1_id, v_today, v_today + 14);
  INSERT INTO public.attachments (
    project_id, entity_type, entity_id, category, storage_path, file_name,
    mime_type, file_size_bytes, uploaded_by, status
  ) VALUES (
    v_p1, 'submittal_revision', v_rev1_id, 'signed_consultant_form',
    v_p1::text || '/submittal_revision/' || v_rev1_id::text || '/' || gen_random_uuid()::text || '.pdf',
    'stamped-rev01.pdf', 'application/pdf', 2048, v_pm, 'ready'
  );
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm::text, 'role', 'authenticated')::text, true);
  PERFORM public.record_submittal_decision(v_rev1_id, 'submitted', 'rejected', 'Dar Consultant', v_today, 'Rejected Rev 01');

  SELECT status INTO v_rev0_status FROM public.submittal_revisions WHERE id = v_rev0_id;
  IF v_rev0_status <> 'approved' THEN
    RAISE EXCEPTION 'TEST 3 FAILED: rejected Rev 01 must NOT supersede Rev 00, got %', v_rev0_status;
  END IF;

  -- Test 4: Rev 02 approved_as_noted atomically supersedes Rev 00
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_tech::text, 'role', 'authenticated')::text, true);
  v_rev2_id := (public.create_submittal_revision(v_sub_id)->>'id')::uuid;
  PERFORM public.submit_submittal_revision(v_rev2_id, v_today, v_today + 14);
  INSERT INTO public.attachments (
    project_id, entity_type, entity_id, category, storage_path, file_name,
    mime_type, file_size_bytes, uploaded_by, status
  ) VALUES (
    v_p1, 'submittal_revision', v_rev2_id, 'signed_consultant_form',
    v_p1::text || '/submittal_revision/' || v_rev2_id::text || '/' || gen_random_uuid()::text || '.pdf',
    'stamped-rev02.pdf', 'application/pdf', 2048, v_pm, 'ready'
  );
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm::text, 'role', 'authenticated')::text, true);
  PERFORM public.record_submittal_decision(v_rev2_id, 'submitted', 'approved_as_noted', 'Dar Consultant', v_today, 'Approved Rev 02');

  SELECT status INTO v_rev0_status FROM public.submittal_revisions WHERE id = v_rev0_id;
  IF v_rev0_status <> 'superseded' THEN
    RAISE EXCEPTION 'TEST 4 FAILED: Rev 02 approval must atomically supersede Rev 00, got %', v_rev0_status;
  END IF;

  -- Test 5: Superseded Rev 00 is immutable and hidden from site_engineer
  v_failed := false;
  BEGIN
    UPDATE public.submittal_revisions SET consultant_comments = 'Tamper' WHERE id = v_rev0_id;
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
    v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%IMMUTABLE_SUBMITTAL_REVISION%' THEN
    RAISE EXCEPTION 'TEST 5 FAILED: expected IMMUTABLE_SUBMITTAL_REVISION, got %', COALESCE(v_err, 'no error');
  END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_se::text, 'role', 'authenticated')::text, true);
  SELECT COUNT(*) INTO v_cnt FROM public.submittal_revisions WHERE submittal_id = v_sub_id;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'TEST 6c FAILED: site_engineer must see only the 1 current approved revision, saw %', v_cnt;
  END IF;

  RAISE NOTICE 'ALL PHASE 11B-DB TRANSACTIONAL TESTS PASSED (rolling back).';
END
$$;

ROLLBACK;
