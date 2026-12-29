-- ============================================================================
-- Transactional Test Suite — Phase 8A
-- Migration: 20261229000014_field_qa_and_eot.sql
--
-- Runs strictly inside BEGIN ... ROLLBACK (zero persistent changes).
-- Covers Acceptance Tests #1 through #11 from the Phase 8 (v2) spec.
--
-- Requires an existing project & active users (or creates synthetic auth-free
-- profiles inside the transaction where allowed). Run in Supabase SQL Editor.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_today date := app_private.riyadh_today();
  v_client_id uuid;
  v_p1 uuid := gen_random_uuid();
  v_p2 uuid := gen_random_uuid();
  v_boq1 uuid := gen_random_uuid();
  v_boq2 uuid := gen_random_uuid();
  v_co1 uuid := gen_random_uuid();
  v_co2 uuid := gen_random_uuid();

  v_admin uuid := gen_random_uuid();
  v_pm uuid := gen_random_uuid();
  v_se_assigned uuid := gen_random_uuid();
  v_se_unassigned uuid := gen_random_uuid();
  v_finance uuid := gen_random_uuid();
  v_procurement uuid := gen_random_uuid();

  v_ipc_id uuid;
  v_att_id uuid;
  v_ir jsonb;
  v_ir_id uuid;
  v_ir2 jsonb;
  v_pd jsonb;
  v_pd_id uuid;
  v_cnt bigint;
  v_failed boolean;
  v_err text;
  v_lock text;
BEGIN
  -- --------------------------------------------------------------------------
  -- Seed synthetic auth.users first (satisfies user_profiles_id_fkey),
  -- then upsert user_profiles (handles any signup trigger cleanly),
  -- plus projects, assignments, BOQ & change orders.
  -- --------------------------------------------------------------------------
  INSERT INTO auth.users (
    id,
    instance_id,
    aud,
    role,
    email,
    encrypted_password,
    created_at,
    updated_at
  ) VALUES
    (v_admin, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p8-admin-' || v_admin::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_pm, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p8-pm-' || v_pm::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_se_assigned, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p8-se1-' || v_se_assigned::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_se_unassigned, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p8-se2-' || v_se_unassigned::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_finance, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p8-fin-' || v_finance::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_procurement, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p8-proc-' || v_procurement::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now())
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_profiles (id, full_name, role, is_active) VALUES
    (v_admin, 'P8 Admin', 'admin', true),
    (v_pm, 'P8 PM', 'pm', true),
    (v_se_assigned, 'P8 SE Assigned', 'site_engineer', true),
    (v_se_unassigned, 'P8 SE Unassigned', 'site_engineer', true),
    (v_finance, 'P8 Finance', 'finance', true),
    (v_procurement, 'P8 Procurement', 'procurement', true)
  ON CONFLICT (id) DO UPDATE SET
    full_name = EXCLUDED.full_name,
    role = EXCLUDED.role,
    is_active = EXCLUDED.is_active;

  INSERT INTO public.clients (name)
  VALUES ('P8 Test Client')
  RETURNING id INTO v_client_id;

  INSERT INTO public.projects (id, client_id, project_code, name, status) VALUES
    (v_p1, v_client_id, 'P8-T1-' || substr(v_p1::text, 1, 6), 'Phase 8 Test Project 1', 'active'),
    (v_p2, v_client_id, 'P8-T2-' || substr(v_p2::text, 1, 6), 'Phase 8 Test Project 2', 'active');

  INSERT INTO public.user_project_assignments (user_id, project_id, assigned_from, assigned_to, updated_by)
  VALUES (v_se_assigned, v_p1, v_today - 1, NULL, v_admin);

  INSERT INTO public.boq_items (
    id, project_id, item_code, specialty, version_number, title, description,
    unit, contract_qty, contract_unit_price, budget_unit_cost
  ) VALUES
    (v_boq1, v_p1, 'C-01', 'electrical', 1, 'Panel P1', 'Electrical works P1', 'No', 100, 500, 400),
    (v_boq2, v_p2, 'C-02', 'electrical', 1, 'Panel P2', 'Electrical works P2', 'No', 100, 500, 400);

  INSERT INTO public.change_orders (
    id, project_id, co_number, description, schedule_impact_days, status, created_by
  ) VALUES
    (v_co1, v_p1, 'CO-P8-1-' || substr(v_co1::text, 1, 6), 'CO P1', 0, 'draft', v_admin),
    (v_co2, v_p2, 'CO-P8-2-' || substr(v_co2::text, 1, 6), 'CO P2', 0, 'draft', v_admin);

  -- --------------------------------------------------------------------------
  -- Test 1 & 2: IPC Evidence Gate (no file, pending, deleted, wrong cat, valid)
  --             + Direct INSERT/UPDATE to 'approved' fails
  -- --------------------------------------------------------------------------
  v_ipc_id := gen_random_uuid();
  INSERT INTO public.ipc_certificates (
    id, project_id, ipc_number, certificate_type, period_from, period_to, status,
    gross_amount, retention_amount, advance_recovery_amount, taxable_amount, vat_amount, net_payable,
    created_by
  ) VALUES (
    v_ipc_id, v_p1, 1, 'interim', v_today - 30, v_today, 'submitted',
    1000, 100, 0, 1000, 150, 1050, v_pm
  );

  -- 1a: Direct update to approved without evidence fails with IPC_EVIDENCE_REQUIRED
  v_failed := false;
  BEGIN
    UPDATE public.ipc_certificates SET status = 'approved' WHERE id = v_ipc_id;
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
    v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%IPC_EVIDENCE_REQUIRED%' THEN
    RAISE EXCEPTION 'TEST 1a FAILED: expected IPC_EVIDENCE_REQUIRED, got %', COALESCE(v_err, 'no error');
  END IF;

  -- 1b: Wrong category ('general') does NOT satisfy gate
  INSERT INTO public.attachments (
    project_id, entity_type, entity_id, category, storage_path, file_name,
    mime_type, file_size_bytes, uploaded_by, status
  ) VALUES (
    v_p1, 'ipc', v_ipc_id, 'general',
    v_p1::text || '/ipc/' || v_ipc_id::text || '/' || gen_random_uuid()::text || '.pdf',
    'general.pdf', 'application/pdf', 1024, v_pm, 'ready'
  );

  v_failed := false;
  BEGIN
    UPDATE public.ipc_certificates SET status = 'approved' WHERE id = v_ipc_id;
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
    v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%IPC_EVIDENCE_REQUIRED%' THEN
    RAISE EXCEPTION 'TEST 1b FAILED: wrong category must not satisfy gate, got %', COALESCE(v_err, 'no error');
  END IF;

  -- 1c: Pending measurement_sheet does NOT satisfy gate
  INSERT INTO public.attachments (
    id, project_id, entity_type, entity_id, category, storage_path, file_name,
    mime_type, file_size_bytes, uploaded_by, status
  ) VALUES (
    gen_random_uuid(), v_p1, 'ipc', v_ipc_id, 'measurement_sheet',
    v_p1::text || '/ipc/' || v_ipc_id::text || '/' || gen_random_uuid()::text || '.pdf',
    'ms-pending.pdf', 'application/pdf', 1024, v_pm, 'pending'
  ) RETURNING id INTO v_att_id;

  v_failed := false;
  BEGIN
    UPDATE public.ipc_certificates SET status = 'approved' WHERE id = v_ipc_id;
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
    v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%IPC_EVIDENCE_REQUIRED%' THEN
    RAISE EXCEPTION 'TEST 1c FAILED: pending measurement_sheet must not satisfy gate';
  END IF;

  -- 1d: Soft-deleted ready measurement_sheet does NOT satisfy gate
  UPDATE public.attachments
  SET status = 'ready', deleted_at = now(), deleted_by = v_pm, delete_reason = 'test'
  WHERE id = v_att_id;

  v_failed := false;
  BEGIN
    UPDATE public.ipc_certificates SET status = 'approved' WHERE id = v_ipc_id;
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
    v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%IPC_EVIDENCE_REQUIRED%' THEN
    RAISE EXCEPTION 'TEST 1d FAILED: soft-deleted measurement_sheet must not satisfy gate';
  END IF;

  -- 1e: Valid ready non-deleted measurement_sheet DOES satisfy gate
  INSERT INTO public.attachments (
    project_id, entity_type, entity_id, category, storage_path, file_name,
    mime_type, file_size_bytes, uploaded_by, status
  ) VALUES (
    v_p1, 'ipc', v_ipc_id, 'measurement_sheet',
    v_p1::text || '/ipc/' || v_ipc_id::text || '/' || gen_random_uuid()::text || '.pdf',
    'ms-valid.pdf', 'application/pdf', 1024, v_pm, 'ready'
  );
  UPDATE public.ipc_certificates SET status = 'approved', approved_by = v_admin, approved_at = now() WHERE id = v_ipc_id;

  -- --------------------------------------------------------------------------
  -- Test 3 & 5 & 8: Inspection Requests RBAC, scoping, concurrency-safe ref_no
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_se_assigned::text, 'role', 'authenticated')::text, true);

  v_ir := public.create_inspection_request(
    v_p1, 'WIR', 'Slab Rebar Check', 'Block A / L2', 'civil', v_today + 2, v_boq1, v_today
  );
  v_ir_id := (v_ir->>'id')::uuid;
  IF (v_ir->>'reference_no') <> 'WIR-0001' THEN
    RAISE EXCEPTION 'TEST 8 FAILED: expected WIR-0001, got %', v_ir->>'reference_no';
  END IF;

  -- Test 7: Cross-project boq_item_id rejected with PROJECT_MISMATCH
  v_failed := false;
  BEGIN
    PERFORM public.create_inspection_request(
      v_p1, 'WIR', 'Bad BOQ', 'Zone B', 'civil', v_today + 2, v_boq2, v_today
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
    v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%PROJECT_MISMATCH%' THEN
    RAISE EXCEPTION 'TEST 7a FAILED: expected PROJECT_MISMATCH, got %', COALESCE(v_err, 'no error');
  END IF;

  -- Test 3: Assigned SE denied on unassigned project p2
  v_failed := false;
  BEGIN
    PERFORM public.create_inspection_request(
      v_p2, 'WIR', 'Unassigned', 'Zone B', 'civil', v_today + 2, NULL, v_today
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
    v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%NOT_ASSIGNED%' THEN
    RAISE EXCEPTION 'TEST 3a FAILED: expected NOT_ASSIGNED, got %', COALESCE(v_err, 'no error');
  END IF;

  -- Test 6: Stale p_expected_status rejected with STALE_STATE
  v_failed := false;
  BEGIN
    PERFORM public.transition_inspection_request(v_ir_id, 'submitted', 'cancelled');
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
    v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%STALE_STATE%' THEN
    RAISE EXCEPTION 'TEST 6a FAILED: expected STALE_STATE, got %', COALESCE(v_err, 'no error');
  END IF;

  -- Submit draft
  PERFORM public.transition_inspection_request(v_ir_id, 'draft', 'submitted');

  -- Unassigned SE sees 0 inspection requests
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_se_unassigned::text, 'role', 'authenticated')::text, true);
  IF app_private.can_view_entity_attachment('inspection_request', v_ir_id) THEN
    RAISE EXCEPTION 'TEST 3b FAILED: unassigned SE must not view inspection attachments';
  END IF;

  -- --------------------------------------------------------------------------
  -- Test 9: WIR/MIR decision fails without signed_consultant_form (photo doesn't count)
  -- --------------------------------------------------------------------------
  INSERT INTO public.attachments (
    project_id, entity_type, entity_id, category, storage_path, file_name,
    mime_type, file_size_bytes, uploaded_by, status
  ) VALUES (
    v_p1, 'inspection_request', v_ir_id, 'site_photo_after',
    v_p1::text || '/inspection_request/' || v_ir_id::text || '/' || gen_random_uuid()::text || '.jpg',
    'site-photo.jpg', 'image/jpeg', 2048, v_se_assigned, 'ready'
  );

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm::text, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN
    PERFORM public.record_inspection_decision(
      v_ir_id, 'submitted', 'rejected', 'Eng. Consultant', v_today, 'Missing ties'
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
    v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%SIGNED_FORM_REQUIRED%' THEN
    RAISE EXCEPTION 'TEST 9a FAILED: photo must not satisfy signed form gate, got %', COALESCE(v_err, 'no error');
  END IF;

  -- Add valid signed_consultant_form -> decision succeeds
  INSERT INTO public.attachments (
    project_id, entity_type, entity_id, category, storage_path, file_name,
    mime_type, file_size_bytes, uploaded_by, status
  ) VALUES (
    v_p1, 'inspection_request', v_ir_id, 'signed_consultant_form',
    v_p1::text || '/inspection_request/' || v_ir_id::text || '/' || gen_random_uuid()::text || '.pdf',
    'signed-wir.pdf', 'application/pdf', 2048, v_pm, 'ready'
  );

  PERFORM public.record_inspection_decision(
    v_ir_id, 'submitted', 'rejected', 'Eng. Consultant', v_today, 'Missing ties'
  );

  -- Resubmission creates revision 1; duplicate resubmission fails
  v_ir2 := public.create_inspection_resubmission(v_ir_id, v_today + 3);
  IF (v_ir2->>'reference_no') <> 'WIR-0001' OR (v_ir2->>'revision_no')::int <> 1 THEN
    RAISE EXCEPTION 'TEST 9b FAILED: unexpected resubmission %', v_ir2;
  END IF;

  v_failed := false;
  BEGIN
    PERFORM public.create_inspection_resubmission(v_ir_id, v_today + 4);
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
    v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%RESUBMISSION_EXISTS%' THEN
    RAISE EXCEPTION 'TEST 9c FAILED: expected RESUBMISSION_EXISTS, got %', COALESCE(v_err, 'no error');
  END IF;

  -- --------------------------------------------------------------------------
  -- Test 4, 5, 6, 7: Project Delays / EOT + financial_claim_doc isolation
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm::text, 'role', 'authenticated')::text, true);
  v_pd := public.create_project_delay(
    v_p1, 'delay_event', 'Late IFC Drawings', 'Structural drawings delayed', 'consultant',
    v_today - 10, v_today - 5, NULL, 'Consultant Co', 28, NULL, 14, true, v_co1
  );
  v_pd_id := (v_pd->>'id')::uuid;
  IF (v_pd->>'reference_no') <> 'DE-0001' THEN
    RAISE EXCEPTION 'TEST 8b FAILED: expected DE-0001, got %', v_pd->>'reference_no';
  END IF;
  IF (v_pd->>'notice_due_date')::date <> (v_today - 5 + 28) THEN
    RAISE EXCEPTION 'TEST EOT NOTICE FAILED: wrong notice_due_date %', v_pd->>'notice_due_date';
  END IF;

  -- Cross-project change_order_id rejected
  v_failed := false;
  BEGIN
    PERFORM public.create_project_delay(
      v_p1, 'delay_event', 'Bad CO', 'Desc', 'client', v_today, v_today, NULL, NULL, 28, NULL, 5, false, v_co2
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
    v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%PROJECT_MISMATCH%' THEN
    RAISE EXCEPTION 'TEST 7b FAILED: expected PROJECT_MISMATCH on CO, got %', COALESCE(v_err, 'no error');
  END IF;

  -- Add financial_claim_doc -> hidden from site_engineer AND procurement, visible to pm
  INSERT INTO public.attachments (
    project_id, entity_type, entity_id, category, storage_path, file_name,
    mime_type, file_size_bytes, uploaded_by, status
  ) VALUES (
    v_p1, 'project_delay', v_pd_id, 'financial_claim_doc',
    v_p1::text || '/project_delay/' || v_pd_id::text || '/' || gen_random_uuid()::text || '.pdf',
    'claim-amount.pdf', 'application/pdf', 1024, v_pm, 'ready'
  );

  IF NOT app_private.can_view_attachment_row('project_delay', v_pd_id, 'financial_claim_doc') THEN
    RAISE EXCEPTION 'TEST 4a FAILED: PM must view financial_claim_doc';
  END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_se_assigned::text, 'role', 'authenticated')::text, true);
  IF app_private.can_view_attachment_row('project_delay', v_pd_id, 'financial_claim_doc') THEN
    RAISE EXCEPTION 'TEST 4b FAILED: site_engineer must NOT view financial_claim_doc';
  END IF;

  -- site_engineer cannot submit EOT claim directly
  v_failed := false;
  BEGIN
    PERFORM public.transition_project_delay(v_pd_id, 'open', 'submitted_eot');
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
    v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%FORBIDDEN%' THEN
    RAISE EXCEPTION 'TEST 6b FAILED: site_engineer must not submit EOT, got %', COALESCE(v_err, 'no error');
  END IF;

  -- site_engineer CAN send open -> under_review
  PERFORM public.transition_project_delay(v_pd_id, 'open', 'under_review');

  -- procurement cannot view financial_claim_doc, CAN view non-financial delay attachment
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_procurement::text, 'role', 'authenticated')::text, true);
  IF app_private.can_view_attachment_row('project_delay', v_pd_id, 'financial_claim_doc') THEN
    RAISE EXCEPTION 'TEST 4c FAILED: procurement must NOT view financial_claim_doc';
  END IF;
  IF NOT app_private.can_view_attachment_row('project_delay', v_pd_id, 'general') THEN
    RAISE EXCEPTION 'TEST 4d FAILED: procurement should view non-financial delay attachment';
  END IF;

  -- Test 5: finance cannot write to either register
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_finance::text, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN
    PERFORM public.create_project_delay(
      v_p1, 'site_instruction', 'Finance try', 'Desc', 'client', v_today, v_today
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'TEST 5a FAILED: finance must not create project_delay';
  END IF;

  -- --------------------------------------------------------------------------
  -- Test 10 & 11: Attachment lock modes for all statuses (new + old entities)
  -- --------------------------------------------------------------------------
  v_lock := app_private.get_attachment_lock_mode('inspection_request', 'draft');
  IF v_lock <> 'writable' THEN RAISE EXCEPTION 'TEST 10a FAILED: %', v_lock; END IF;
  v_lock := app_private.get_attachment_lock_mode('inspection_request', 'submitted');
  IF v_lock <> 'add_only' THEN RAISE EXCEPTION 'TEST 10b FAILED: %', v_lock; END IF;
  v_lock := app_private.get_attachment_lock_mode('inspection_request', 'approved_with_comments');
  IF v_lock <> 'add_only' THEN RAISE EXCEPTION 'TEST 10c FAILED: %', v_lock; END IF;
  v_lock := app_private.get_attachment_lock_mode('inspection_request', 'approved_with_comments_closed');
  IF v_lock <> 'locked' THEN RAISE EXCEPTION 'TEST 10d FAILED: %', v_lock; END IF;
  v_lock := app_private.get_attachment_lock_mode('inspection_request', 'approved');
  IF v_lock <> 'locked' THEN RAISE EXCEPTION 'TEST 10e FAILED: %', v_lock; END IF;
  v_lock := app_private.get_attachment_lock_mode('inspection_request', 'rejected');
  IF v_lock <> 'locked' THEN RAISE EXCEPTION 'TEST 10f FAILED: %', v_lock; END IF;
  v_lock := app_private.get_attachment_lock_mode('inspection_request', 'cancelled');
  IF v_lock <> 'locked' THEN RAISE EXCEPTION 'TEST 10g FAILED: %', v_lock; END IF;

  v_lock := app_private.get_attachment_lock_mode('project_delay', 'open');
  IF v_lock <> 'writable' THEN RAISE EXCEPTION 'TEST 10h FAILED: %', v_lock; END IF;
  v_lock := app_private.get_attachment_lock_mode('project_delay', 'under_review');
  IF v_lock <> 'writable' THEN RAISE EXCEPTION 'TEST 10i FAILED: %', v_lock; END IF;
  v_lock := app_private.get_attachment_lock_mode('project_delay', 'submitted_eot');
  IF v_lock <> 'add_only' THEN RAISE EXCEPTION 'TEST 10j FAILED: %', v_lock; END IF;
  v_lock := app_private.get_attachment_lock_mode('project_delay', 'approved');
  IF v_lock <> 'locked' THEN RAISE EXCEPTION 'TEST 10k FAILED: %', v_lock; END IF;
  v_lock := app_private.get_attachment_lock_mode('project_delay', 'rejected');
  IF v_lock <> 'locked' THEN RAISE EXCEPTION 'TEST 10l FAILED: %', v_lock; END IF;
  v_lock := app_private.get_attachment_lock_mode('project_delay', 'closed');
  IF v_lock <> 'locked' THEN RAISE EXCEPTION 'TEST 10m FAILED: %', v_lock; END IF;

  -- Old entity lock modes preserved (Test 11)
  IF app_private.get_attachment_lock_mode('ipc', 'draft') <> 'writable'
     OR app_private.get_attachment_lock_mode('ipc', 'submitted') <> 'add_only'
     OR app_private.get_attachment_lock_mode('ipc', 'approved') <> 'locked'
     OR app_private.get_attachment_lock_mode('actual_cost', 'approved') <> 'add_only' THEN
    RAISE EXCEPTION 'TEST 11 FAILED: existing entity lock modes regressed';
  END IF;

  RAISE NOTICE 'ALL PHASE 8A TRANSACTIONAL ACCEPTANCE TESTS PASSED (rolling back).';
END
$$;

ROLLBACK;
