-- ============================================================================
-- Local / Disposable Database SQL Test Script — Attachments & Evidence Engine
-- Run AFTER applying 20261227000001..20261228000006.
-- Everything executes inside BEGIN ... ROLLBACK (zero persistent side effects).
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_admin_id uuid := '00000000-0000-4000-d000-000000000001';
  v_pm_id    uuid := '00000000-0000-4000-d000-000000000002';
  v_tech_id  uuid := '00000000-0000-4000-d000-000000000003';
  v_fin_id   uuid := '00000000-0000-4000-d000-000000000004';
  v_proc_id  uuid := '00000000-0000-4000-d000-000000000005';
  v_se_in    uuid := '00000000-0000-4000-d000-000000000006';
  v_se_out   uuid := '00000000-0000-4000-d000-000000000007';

  v_client_id uuid;
  v_proj_a uuid;
  v_proj_b uuid;
  v_boq_a uuid;
  v_log_a_id uuid;
  v_log_b_id uuid;
  v_cost_a_id uuid;
  v_co_a_draft_id uuid;
  v_ipc_a_draft_id uuid;

  v_path_log_a text;
  v_path_cost_a text;
  v_path_co_a text;
  v_path_ipc_a text;
  v_path_unreg text;
  v_path_wrong_proj text;

  v_att_log_a uuid;
  v_att_cost_a uuid;
  v_att_co_a uuid;
  v_att_ipc_a uuid;
  v_res jsonb;
  v_count bigint;
  v_raised boolean;
BEGIN
  -- Seed 7 test users in auth.users
  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
  VALUES
    (v_admin_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'att-admin@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_pm_id,    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'att-pm@test.local',    '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_tech_id,  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'att-tech@test.local',  '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_fin_id,   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'att-fin@test.local',   '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_proc_id,  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'att-proc@test.local',  '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_se_in,    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'att-se-in@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_se_out,   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'att-se-out@test.local','$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now())
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.clients (name) VALUES ('ATT Test Client') RETURNING id INTO v_client_id;

  INSERT INTO public.projects (client_id, project_code, name, status)
  VALUES (v_client_id, 'ATT-PRJ-A', 'Attachment Project A', 'active')
  RETURNING id INTO v_proj_a;

  INSERT INTO public.projects (client_id, project_code, name, status)
  VALUES (v_client_id, 'ATT-PRJ-B', 'Attachment Project B', 'active')
  RETURNING id INTO v_proj_b;

  INSERT INTO public.user_profiles (id, full_name, role, assigned_project_ids, is_active) VALUES
    (v_admin_id, 'ATT Admin', 'admin', '{}', true),
    (v_pm_id,    'ATT PM', 'pm', '{}', true),
    (v_tech_id,  'ATT Tech', 'tech_office', '{}', true),
    (v_fin_id,   'ATT Finance', 'finance', '{}', true),
    (v_proc_id,  'ATT Procurement', 'procurement', '{}', true),
    (v_se_in,    'ATT SE In', 'site_engineer', ARRAY[v_proj_a], true),
    (v_se_out,   'ATT SE Out', 'site_engineer', ARRAY[v_proj_b], true)
  ON CONFLICT (id) DO UPDATE SET
    role = EXCLUDED.role,
    assigned_project_ids = EXCLUDED.assigned_project_ids,
    is_active = true;

  INSERT INTO public.boq_items (
    project_id, item_code, specialty, version_number, title, description,
    unit, contract_qty, contract_unit_price, budget_unit_cost
  ) VALUES (
    v_proj_a, 'ATT-01', 'electrical', 1, 'Test BOQ Item', 'Desc',
    'm', 100, 50, 30
  ) RETURNING id INTO v_boq_a;

  -- Seed 4 entities
  INSERT INTO public.site_daily_logs (project_id, boq_item_id, log_date, executed_qty, labor_count, status, created_by)
  VALUES (v_proj_a, v_boq_a, CURRENT_DATE, 5, 2, 'draft', v_se_in)
  RETURNING id INTO v_log_a_id;

  INSERT INTO public.site_daily_logs (project_id, boq_item_id, log_date, executed_qty, labor_count, status, created_by)
  VALUES (v_proj_b, NULL, CURRENT_DATE, 3, 1, 'draft', v_se_out)
  RETURNING id INTO v_log_b_id;

  INSERT INTO public.actual_costs (project_id, boq_item_id, cost_date, category, amount, status, created_by, approved_by)
  VALUES (v_proj_a, v_boq_a, CURRENT_DATE, 'material', 1000, 'approved', v_fin_id, v_fin_id)
  RETURNING id INTO v_cost_a_id;

  INSERT INTO public.change_orders (project_id, co_number, description, schedule_impact_days, status, created_by)
  VALUES (v_proj_a, 'CO-ATT-01', 'Draft CO for attachment tests', 0, 'draft', v_tech_id)
  RETURNING id INTO v_co_a_draft_id;

  INSERT INTO public.ipc_certificates (
    project_id, ipc_number, certificate_type, period_from, period_to, status,
    gross_amount, retention_amount, advance_recovery_amount, taxable_amount, vat_amount, net_payable, created_by
  ) VALUES (
    v_proj_a, 1, 'interim', CURRENT_DATE - 30, CURRENT_DATE, 'draft',
    1000, 100, 0, 900, 135, 1035, v_tech_id
  ) RETURNING id INTO v_ipc_a_draft_id;

  -- Prepare valid canonical paths
  v_path_log_a := format('%s/site_daily_log/%s/11111111-1111-4111-8111-111111111111.png', v_proj_a, v_log_a_id);
  v_path_cost_a := format('%s/actual_cost/%s/22222222-2222-4222-8222-222222222222.pdf', v_proj_a, v_cost_a_id);
  v_path_co_a := format('%s/change_order/%s/33333333-3333-4333-8333-333333333333.pdf', v_proj_a, v_co_a_draft_id);
  v_path_ipc_a := format('%s/ipc/%s/44444444-4444-4444-8444-444444444444.pdf', v_proj_a, v_ipc_a_draft_id);
  v_path_unreg := format('%s/site_daily_log/%s/55555555-5555-4555-8555-555555555555.jpg', v_proj_a, v_log_a_id);
  v_path_wrong_proj := format('%s/actual_cost/%s/66666666-6666-4666-8666-666666666666.pdf', v_proj_b, v_cost_a_id);

  -- Seed storage objects as owners
  INSERT INTO storage.objects (bucket_id, name, owner, metadata) VALUES
    ('coc-attachments', v_path_log_a, v_se_in, jsonb_build_object('size', 1024, 'mimetype', 'image/png')),
    ('coc-attachments', v_path_cost_a, v_fin_id, jsonb_build_object('size', 2048, 'mimetype', 'application/pdf')),
    ('coc-attachments', v_path_co_a, v_tech_id, jsonb_build_object('size', 3072, 'mimetype', 'application/pdf')),
    ('coc-attachments', v_path_ipc_a, v_tech_id, jsonb_build_object('size', 4096, 'mimetype', 'application/pdf')),
    ('coc-attachments', v_path_unreg, v_se_in, jsonb_build_object('size', 512, 'mimetype', 'image/jpeg')),
    ('coc-attachments', v_path_wrong_proj, v_fin_id, jsonb_build_object('size', 1024, 'mimetype', 'application/pdf'));

  -- --------------------------------------------------------------------------
  -- TEST 1: Register attachments via RPC as legitimate uploaders
  -- --------------------------------------------------------------------------
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_se_in::text, 'role', 'authenticated')::text, true);

  v_res := public.register_attachment('site_daily_log', v_log_a_id, 'before_photo', v_path_log_a, 'before.png', repeat('a', 64), 'Before photo');
  v_att_log_a := (v_res->>'id')::uuid;
  ASSERT (v_res->>'file_size_bytes')::bigint = 1024, 'T1a: file_size_bytes must come from storage metadata';
  ASSERT v_res->>'mime_type' = 'image/png', 'T1b: mime_type must come from storage metadata';
  ASSERT (v_res->>'uploaded_by')::uuid = v_se_in, 'T1c: uploaded_by must be auth.uid()';

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_fin_id::text, 'role', 'authenticated')::text, true);
  v_res := public.register_attachment('actual_cost', v_cost_a_id, 'invoice', v_path_cost_a, 'invoice.pdf');
  v_att_cost_a := (v_res->>'id')::uuid;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_tech_id::text, 'role', 'authenticated')::text, true);
  v_res := public.register_attachment('change_order', v_co_a_draft_id, 'approval', v_path_co_a, 'co.pdf');
  v_att_co_a := (v_res->>'id')::uuid;

  v_res := public.register_attachment('ipc', v_ipc_a_draft_id, 'approval', v_path_ipc_a, 'ipc.pdf');
  v_att_ipc_a := (v_res->>'id')::uuid;

  -- --------------------------------------------------------------------------
  -- TEST 2: site_engineer & procurement CANNOT view actual_cost or ipc attachments
  --         (neither from public.attachments nor from storage.objects)
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_se_in::text, 'role', 'authenticated')::text, true);
  SELECT COUNT(*) INTO v_count FROM public.attachments WHERE id IN (v_att_cost_a, v_att_ipc_a);
  ASSERT v_count = 0, 'T2a: site_engineer must NOT see actual_cost or ipc attachments';
  SELECT COUNT(*) INTO v_count FROM storage.objects WHERE bucket_id = 'coc-attachments' AND name IN (v_path_cost_a, v_path_ipc_a);
  ASSERT v_count = 0, 'T2b: site_engineer must NOT see actual_cost or ipc storage objects';

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_proc_id::text, 'role', 'authenticated')::text, true);
  SELECT COUNT(*) INTO v_count FROM public.attachments WHERE id IN (v_att_cost_a, v_att_ipc_a);
  ASSERT v_count = 0, 'T2c: procurement must NOT see actual_cost or ipc attachments';
  SELECT COUNT(*) INTO v_count FROM storage.objects WHERE bucket_id = 'coc-attachments' AND name IN (v_path_cost_a, v_path_ipc_a);
  ASSERT v_count = 0, 'T2d: procurement must NOT see actual_cost or ipc storage objects';

  -- --------------------------------------------------------------------------
  -- TEST 3: site_engineer CANNOT view change_order attachments or logs outside scope
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_se_in::text, 'role', 'authenticated')::text, true);
  SELECT COUNT(*) INTO v_count FROM public.attachments WHERE id = v_att_co_a;
  ASSERT v_count = 0, 'T3a: site_engineer must NOT see change_order attachments';

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_se_out::text, 'role', 'authenticated')::text, true);
  SELECT COUNT(*) INTO v_count FROM public.attachments WHERE id = v_att_log_a;
  ASSERT v_count = 0, 'T3b: out-of-scope site_engineer must NOT see Project A daily log attachment';
  SELECT COUNT(*) INTO v_count FROM storage.objects WHERE bucket_id = 'coc-attachments' AND name = v_path_log_a;
  ASSERT v_count = 0, 'T3c: out-of-scope site_engineer must NOT see Project A storage object';

  -- --------------------------------------------------------------------------
  -- TEST 4: tech_office can VIEW actual_cost attachment, CANNOT upload
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_tech_id::text, 'role', 'authenticated')::text, true);
  SELECT COUNT(*) INTO v_count FROM public.attachments WHERE id = v_att_cost_a;
  ASSERT v_count = 1, 'T4a: tech_office must see actual_cost attachment';

  v_raised := false;
  BEGIN
    PERFORM public.register_attachment(
      'actual_cost', v_cost_a_id, 'invoice',
      format('%s/actual_cost/%s/77777777-7777-4777-8777-777777777777.pdf', v_proj_a, v_cost_a_id),
      'x.pdf'
    );
  EXCEPTION WHEN insufficient_privilege THEN
    v_raised := true;
  END;
  ASSERT v_raised, 'T4b: tech_office must be blocked from uploading actual_cost attachment';

  -- --------------------------------------------------------------------------
  -- TEST 5: Direct INSERT/UPDATE/DELETE on public.attachments is forbidden
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_id::text, 'role', 'authenticated')::text, true);
  v_raised := false;
  BEGIN
    INSERT INTO public.attachments (project_id, entity_type, entity_id, category, storage_path, file_name, mime_type, file_size_bytes, uploaded_by)
    VALUES (v_proj_a, 'actual_cost', v_cost_a_id, 'invoice', 'bad/path.pdf', 'bad.pdf', 'application/pdf', 100, v_admin_id);
  EXCEPTION WHEN insufficient_privilege THEN
    v_raised := true;
  END;
  ASSERT v_raised, 'T5a: Direct INSERT on public.attachments must be rejected';

  v_raised := false;
  BEGIN
    DELETE FROM public.attachments WHERE id = v_att_cost_a;
  EXCEPTION WHEN insufficient_privilege THEN
    v_raised := true;
  END;
  ASSERT v_raised, 'T5b: Direct DELETE on public.attachments must be rejected';

  -- --------------------------------------------------------------------------
  -- TEST 6: register_attachment rejects fake path, another user's object, wrong project
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm_id::text, 'role', 'authenticated')::text, true);

  v_raised := false;
  BEGIN
    PERFORM public.register_attachment('actual_cost', v_cost_a_id, 'invoice', 'not/a/valid/path.pdf', 'fake.pdf');
  EXCEPTION WHEN invalid_parameter_value THEN
    v_raised := true;
  END;
  ASSERT v_raised, 'T6a: Fake storage path must be rejected';

  v_raised := false;
  BEGIN
    PERFORM public.register_attachment('site_daily_log', v_log_a_id, 'before_photo', v_path_unreg, 'steal.jpg');
  EXCEPTION WHEN insufficient_privilege THEN
    v_raised := true;
  END;
  ASSERT v_raised, 'T6b: Registering another user object must be rejected';

  v_raised := false;
  BEGIN
    PERFORM public.register_attachment('actual_cost', v_cost_a_id, 'invoice', v_path_wrong_proj, 'wrongproj.pdf', NULL, NULL, v_proj_b);
  EXCEPTION WHEN invalid_parameter_value THEN
    v_raised := true;
  END;
  ASSERT v_raised, 'T6c: Mismatched project_id must be rejected';

  -- --------------------------------------------------------------------------
  -- TEST 7: Registered file CANNOT be deleted or updated in storage.objects
  --   Note: Supabase's storage.protect_delete() trigger is FOR EACH STATEMENT,
  --   so direct DELETE FROM storage.objects is rejected even for 0 rows.
  --   Verify pg_policies + policy predicate helper directly instead.
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_se_in::text, 'role', 'authenticated')::text, true);

  SELECT COUNT(*) INTO v_count
  FROM pg_policies
  WHERE schemaname = 'storage'
    AND tablename = 'objects'
    AND policyname = 'coc_attachments_storage_delete'
    AND cmd = 'DELETE'
    AND qual ILIKE '%can_delete_attachment_object%';
  ASSERT v_count = 1, 'T7a: coc_attachments_storage_delete DELETE policy must exist and use can_delete_attachment_object';

  SELECT COUNT(*) INTO v_count
  FROM pg_policies
  WHERE schemaname = 'storage'
    AND tablename = 'objects'
    AND policyname LIKE 'coc_attachments_storage_%'
    AND cmd = 'UPDATE';
  ASSERT v_count = 0, 'T7b: No UPDATE policy may exist for coc-attachments storage objects';

  ASSERT app_private.can_delete_attachment_object(v_path_log_a, v_se_in) = false,
    'T7c: Registered storage object must NOT be deletable even by owner';

  ASSERT app_private.can_delete_attachment_object(v_path_unreg, v_se_in) = true,
    'T7d: Unregistered storage object must be deletable by owner for cleanup';

  UPDATE storage.objects SET metadata = '{}'::jsonb WHERE bucket_id = 'coc-attachments' AND name = v_path_log_a;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  ASSERT v_count = 0, 'T7e: Storage object must NOT be updatable';

  -- --------------------------------------------------------------------------
  -- TEST 8: soft_delete_attachment rules (actual_cost -> admin/pm only; draft -> uploader allowed)
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_fin_id::text, 'role', 'authenticated')::text, true);
  v_raised := false;
  BEGIN
    PERFORM public.soft_delete_attachment(v_att_cost_a);
  EXCEPTION WHEN insufficient_privilege THEN
    v_raised := true;
  END;
  ASSERT v_raised, 'T8a: finance must NOT soft-delete actual_cost attachment (no draft state)';

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_se_in::text, 'role', 'authenticated')::text, true);
  v_res := public.soft_delete_attachment(v_att_log_a);
  ASSERT v_res->>'deleted_at' IS NOT NULL, 'T8b: uploader can soft-delete attachment on draft daily log';

  -- Soft-deleted attachment disappears from SELECT & storage SELECT
  SELECT COUNT(*) INTO v_count FROM public.attachments WHERE id = v_att_log_a;
  ASSERT v_count = 0, 'T8c: soft-deleted attachment must be hidden from SELECT';
  SELECT COUNT(*) INTO v_count FROM storage.objects WHERE bucket_id = 'coc-attachments' AND name = v_path_log_a;
  ASSERT v_count = 0, 'T8d: soft-deleted attachment object must be hidden from storage SELECT';

  -- admin can soft-delete actual_cost attachment
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_id::text, 'role', 'authenticated')::text, true);
  v_res := public.soft_delete_attachment(v_att_cost_a);
  ASSERT v_res->>'deleted_at' IS NOT NULL, 'T8e: admin can soft-delete actual_cost attachment';

  -- Verify audit logs written (app_private.write_audit_log maps custom event names
  -- into new_data->>'_event' while storing 'INSERT'/'UPDATE' in action per 000004)
  RESET role;
  SELECT COUNT(*) INTO v_count
  FROM public.audit_logs
  WHERE table_name = 'attachments'
    AND action IN ('INSERT', 'UPDATE')
    AND new_data->>'_event' IN ('attachment_registered', 'attachment_soft_deleted')
    AND record_id IN (v_att_log_a, v_att_cost_a, v_att_co_a, v_att_ipc_a);
  ASSERT v_count = 6, format('T9: Expected 6 audit_logs rows, got %s', v_count);

  RAISE NOTICE 'ALL ATTACHMENTS & EVIDENCE SQL TESTS PASSED!';
END
$$;

ROLLBACK;
