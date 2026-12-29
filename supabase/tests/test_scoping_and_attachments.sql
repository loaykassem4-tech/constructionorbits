-- ============================================================================
-- SQL Test Suite — Phase 7A: Site Engineer Scoping & Immutable Attachments
-- Migration: 20261229000013_scoping_and_attachments.sql
-- Safety:    Wrapped in BEGIN ... ROLLBACK. Run on staging/local DB ONLY.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- Fixture Setup (runs as postgres / migration owner)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_admin uuid := '11111111-1111-4111-8111-111111111111';
  v_tech  uuid := '22222222-2222-4222-8222-222222222222';
  v_proc  uuid := '33333333-3333-4333-8333-333333333333';
  v_eng1  uuid := '44444444-4444-4444-8444-444444444444';
  v_eng2  uuid := '55555555-5555-4555-8555-555555555555';
  v_eng_none uuid := '66666666-6666-4666-8666-666666666666';
  v_p1    uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  v_p2    uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  v_log1_draft uuid := 'c1111111-1111-4111-8111-111111111111';
  v_log1_sub   uuid := 'c2222222-2222-4222-8222-222222222222';
  v_log1_app   uuid := 'c3333333-3333-4333-8333-333333333333';
  v_log2_draft uuid := 'c4444444-4444-4444-8444-444444444444';
  v_log_null   uuid := 'c5555555-5555-4555-8555-555555555555';
  v_boq1  uuid := 'd1111111-1111-4111-8111-111111111111';
  v_ac1   uuid := 'e1111111-1111-4111-8111-111111111111';
  v_today date := app_private.riyadh_today();
  v_cnt   bigint;
  v_res   jsonb;
  v_att_id uuid;
  v_path  text;
  v_failed boolean;
BEGIN
  -- 0. Test helper lock modes directly
  ASSERT app_private.get_attachment_lock_mode('site_daily_log', 'draft') = 'writable', 'daily_log draft must be writable';
  ASSERT app_private.get_attachment_lock_mode('site_daily_log', 'submitted') = 'add_only', 'daily_log submitted must be add_only';
  ASSERT app_private.get_attachment_lock_mode('site_daily_log', 'approved') = 'locked', 'daily_log approved must be locked';
  ASSERT app_private.get_attachment_lock_mode('site_daily_log', 'rejected') = 'locked', 'daily_log rejected must be locked';
  ASSERT app_private.get_attachment_lock_mode('ipc', 'paid') = 'locked', 'ipc paid must be locked';
  ASSERT app_private.get_attachment_lock_mode('change_order', 'approved') = 'locked', 'change_order approved must be locked';
  ASSERT app_private.get_attachment_lock_mode('actual_cost', 'approved') = 'add_only', 'actual_cost approved must be add_only';
  ASSERT app_private.get_attachment_lock_mode('actual_cost', 'rejected') = 'locked', 'actual_cost rejected must be locked';
  ASSERT app_private.get_attachment_lock_mode('actual_cost', NULL) = 'locked', 'NULL status must fail closed to locked';

  -- Insert test profiles (assuming auth.users may not enforce FK or exists on test DB)
  INSERT INTO public.user_profiles (id, full_name, role, is_active, assigned_project_ids)
  VALUES
    (v_admin, 'P7 Admin', 'admin', true, '{}'::uuid[]),
    (v_tech, 'P7 Tech Office', 'tech_office', true, '{}'::uuid[]),
    (v_proc, 'P7 Procurement', 'procurement', true, '{}'::uuid[]),
    (v_eng1, 'P7 Engineer 1', 'site_engineer', true, ARRAY[v_p1, v_p2]), -- legacy field has BOTH projects
    (v_eng2, 'P7 Engineer 2', 'site_engineer', true, '{}'::uuid[]),
    (v_eng_none, 'P7 Engineer Unassigned', 'site_engineer', true, ARRAY[v_p1])
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.projects (id, project_code, name, status)
  VALUES
    (v_p1, 'P7-PRJ-01', 'Phase 7 Project 1', 'active'),
    (v_p2, 'P7-PRJ-02', 'Phase 7 Project 2', 'active')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.boq_items (id, project_id, item_code, title, unit, version_number, quantity, contract_unit_price, budget_unit_cost)
  VALUES
    (v_boq1, v_p1, 'P7-01', 'Concrete', 'm3', 1, 100, 500, 400)
  ON CONFLICT (id) DO NOTHING;

  -- Active assignment for eng1 -> P1 (boundary: assigned_from = today, assigned_to = today)
  -- Expired assignment for eng1 -> P2 (assigned_to = today - 1)
  -- Future assignment for eng2 -> P1 (assigned_from = today + 1)
  -- Active assignment for eng2 -> P2 (assigned_from = today - 1, assigned_to = NULL)
  INSERT INTO public.user_project_assignments (user_id, project_id, assigned_from, assigned_to, updated_by)
  VALUES
    (v_eng1, v_p1, v_today, v_today, v_admin),
    (v_eng1, v_p2, v_today - 10, v_today - 1, v_admin),
    (v_eng2, v_p1, v_today + 1, NULL, v_admin),
    (v_eng2, v_p2, v_today - 1, NULL, v_admin);

  -- Create daily logs
  PERFORM set_config('app.daily_log_rpc', '1', true);
  INSERT INTO public.site_daily_logs (id, project_id, log_date, labor_count, status, created_by)
  VALUES
    (v_log1_draft, v_p1, v_today, 5, 'draft', v_eng1),
    (v_log1_sub,   v_p1, v_today, 5, 'submitted', v_eng1),
    (v_log1_app,   v_p1, v_today, 5, 'approved', v_eng1),
    (v_log2_draft, v_p2, v_today, 5, 'draft', v_eng2),
    (v_log_null,   NULL, v_today, 5, 'draft', v_eng1);
  PERFORM set_config('app.daily_log_rpc', '0', true);

  -- Create approved actual cost on P1
  INSERT INTO public.actual_costs (id, project_id, boq_item_id, cost_date, category, amount, status, created_by, approved_by)
  VALUES (v_ac1, v_p1, v_boq1, v_today, 'material', 1000.00, 'approved', v_admin, v_admin);

  -- --------------------------------------------------------------------------
  -- Test 1: Unassigned engineer sees 0 projects, 0 BOQ options, 0 logs
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_eng_none::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  ASSERT public.can_read_project(v_p1) = false, 'Unassigned eng must NOT read P1';
  SELECT COUNT(*) INTO v_cnt FROM public.get_daily_log_projects();
  ASSERT v_cnt = 0, format('Unassigned eng expected 0 projects, got %s', v_cnt);
  SELECT COUNT(*) INTO v_cnt FROM public.get_daily_log_boq_options(NULL);
  ASSERT v_cnt = 0, format('Unassigned eng expected 0 BOQ options, got %s', v_cnt);
  SELECT COUNT(*) INTO v_cnt FROM public.site_daily_logs WHERE id IN (v_log1_draft, v_log2_draft, v_log_null);
  ASSERT v_cnt = 0, format('Unassigned eng expected 0 logs, got %s', v_cnt);

  RESET ROLE;

  -- --------------------------------------------------------------------------
  -- Test 2: Eng1 sees P1 (boundary day today=today), NOT P2 (expired), NOT NULL log
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_eng1::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  ASSERT public.can_read_project(v_p1) = true, 'Eng1 must read P1 on boundary day';
  ASSERT public.can_read_project(v_p2) = false, 'Eng1 must NOT read expired P2';
  SELECT COUNT(*) INTO v_cnt FROM public.site_daily_logs WHERE id = v_log1_draft;
  ASSERT v_cnt = 1, 'Eng1 must see P1 draft log';
  SELECT COUNT(*) INTO v_cnt FROM public.site_daily_logs WHERE id = v_log2_draft;
  ASSERT v_cnt = 0, 'Eng1 must NOT see P2 log';
  SELECT COUNT(*) INTO v_cnt FROM public.site_daily_logs WHERE id = v_log_null;
  ASSERT v_cnt = 0, 'Eng1 must NOT see project_id IS NULL log even if created_by = eng1';

  -- Cannot create attachment intent on financial record (actual_cost)
  v_failed := false;
  BEGIN
    PERFORM public.create_attachment_intent('actual_cost', v_ac1, 'invoice', 'inv.pdf', 'application/pdf', 1024);
  EXCEPTION WHEN SQLSTATE '42501' THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'site_engineer must be blocked from actual_cost attachments';

  -- Cannot create attachment intent on NULL-project daily log
  v_failed := false;
  BEGIN
    PERFORM public.create_attachment_intent('site_daily_log', v_log_null, 'site_photo_before', 'p.jpg', 'image/jpeg', 1024);
  EXCEPTION WHEN SQLSTATE '23514' THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'site_engineer must be blocked from NULL-project daily log attachments';

  -- Cannot create attachment intent on approved daily log
  v_failed := false;
  BEGIN
    PERFORM public.create_attachment_intent('site_daily_log', v_log1_app, 'site_photo_before', 'p.jpg', 'image/jpeg', 1024);
  EXCEPTION WHEN SQLSTATE '42501' THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'Approved daily log must reject attachment intent';

  -- Size limit: 4194305 rejected, 4194304 accepted
  v_failed := false;
  BEGIN
    PERFORM public.create_attachment_intent('site_daily_log', v_log1_draft, 'site_photo_before', 'big.jpg', 'image/jpeg', 4194305);
  EXCEPTION WHEN SQLSTATE '23514' THEN
    v_failed := true;
  END;
  ASSERT v_failed, '4194305 bytes must be rejected';

  -- DOCX rejected
  v_failed := false;
  BEGIN
    PERFORM public.create_attachment_intent('site_daily_log', v_log1_draft, 'other', 'doc.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 1024);
  EXCEPTION WHEN SQLSTATE '23514' THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'DOCX must be rejected';

  -- Valid 4194304 intent succeeds on draft log
  v_res := public.create_attachment_intent('site_daily_log', v_log1_draft, 'site_photo_before', 'ok.jpg', 'image/jpeg', 4194304);
  v_att_id := (v_res->>'id')::uuid;
  v_path := v_res->>'storage_path';
  ASSERT v_res->>'status' = 'pending', 'New intent must be pending';

  -- Storage delete helper MUST return false
  ASSERT app_private.can_delete_attachment_object(v_path, v_eng1) = false, 'Storage delete must always be denied';

  -- Direct Storage insert WITHOUT intent MUST fail
  ASSERT app_private.can_insert_attachment_object(format('%s/site_daily_log/%s/%s.jpg', v_p1, v_log1_draft, gen_random_uuid())) = false,
    'Storage insert without intent must be rejected';

  RESET ROLE;

  -- --------------------------------------------------------------------------
  -- Test 3: tech_office CAN add attachment intent on approved actual_cost
  --         (Locked Decision #1)
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_tech::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  v_res := public.create_attachment_intent('actual_cost', v_ac1, 'invoice', 'receipt.pdf', 'application/pdf', 2048);
  ASSERT v_res->>'status' = 'pending', 'tech_office must be able to create attachment intent on approved actual_cost';

  RESET ROLE;

  -- --------------------------------------------------------------------------
  -- Test 4: procurement CANNOT view actual_cost attachments
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_proc::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  ASSERT app_private.can_view_entity_attachment('actual_cost', v_ac1) = false, 'procurement must NOT view actual_cost attachments';

  RESET ROLE;

  -- --------------------------------------------------------------------------
  -- Test 5: Eng2 sees P2, NOT future-dated P1
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_eng2::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  ASSERT public.can_read_project(v_p1) = false, 'Eng2 must NOT read future-dated P1';
  ASSERT public.can_read_project(v_p2) = true, 'Eng2 must read active P2';

  RESET ROLE;

  -- --------------------------------------------------------------------------
  -- Test 6: submitted is add-only; delete fails even for admin
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- Adding intent on submitted succeeds
  v_res := public.create_attachment_intent('site_daily_log', v_log1_sub, 'other', 'sub.pdf', 'application/pdf', 1024);
  v_att_id := (v_res->>'id')::uuid;

  -- Deleting on submitted fails even for admin
  v_failed := false;
  BEGIN
    PERFORM public.delete_record_attachment(v_att_id, 'admin trying to delete on submitted');
  EXCEPTION WHEN SQLSTATE '42501' THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'delete_record_attachment must reject submitted records even for admin';

  -- Legacy soft_delete_attachment always fails closed
  v_failed := false;
  BEGIN
    PERFORM public.soft_delete_attachment(v_att_id);
  EXCEPTION WHEN SQLSTATE '42501' THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'legacy soft_delete_attachment must fail closed';

  RESET ROLE;

  RAISE NOTICE 'PASS: All Phase 7A SQL assertions succeeded.';
END;
$$;

ROLLBACK;
