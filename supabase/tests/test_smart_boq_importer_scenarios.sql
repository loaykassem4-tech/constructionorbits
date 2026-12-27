-- ============================================================================
-- Local / Disposable Database Test Script for Smart BOQ Importer (Scenarios 1-12)
-- Run ONLY against a local or disposable database AFTER applying
-- 20261227000001_auth_rbac_rls.sql and 20261227000002_smart_boq_importer.sql.
-- Everything executes inside BEGIN ... ROLLBACK (except Scenario 9 concurrency
-- which requires two concurrent sessions; see instructions at bottom).
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_admin_id uuid := '00000000-0000-4000-b000-000000000001';
  v_pm_id uuid := '00000000-0000-4000-b000-000000000002';
  v_se_id uuid := '00000000-0000-4000-b000-000000000003';
  v_fin_id uuid := '00000000-0000-4000-b000-000000000004';
  v_client_id uuid;
  v_proj_id uuid;
  v_import_id uuid;
  v_res jsonb;
  v_count bigint;
  v_audit_excluded int;
  v_boq_id uuid;
  v_log_id uuid;
  v_evm_row record;
BEGIN
  -- Seed temporary profiles & project
  INSERT INTO public.user_profiles (id, full_name, role, is_active) VALUES
    (v_admin_id, 'Admin Test', 'admin', true),
    (v_pm_id, 'PM Test', 'pm', true),
    (v_se_id, 'Site Eng Test', 'site_engineer', true),
    (v_fin_id, 'Finance Test', 'finance', true);

  INSERT INTO public.clients (name) VALUES ('Disposable Test Client') RETURNING id INTO v_client_id;
  INSERT INTO public.projects (client_id, project_code, name, status)
  VALUES (v_client_id, 'TEST-BOQ-001', 'Smart BOQ Test Project', 'active')
  RETURNING id INTO v_proj_id;

  -- Switch to authenticated as PM
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_pm_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm_id, 'role', 'authenticated')::text, true);

  -- Scenario 1 & 2 & 11 (excluded_count = 3): Valid first import with a flagged zero-qty item
  v_import_id := gen_random_uuid();
  v_res := public.import_project_boq_items(
    v_import_id,
    v_proj_id,
    'initial',
    'boq_v1.xlsx',
    repeat('a', 64),
    ARRAY['Electrical'],
    jsonb_build_array(
      jsonb_build_object('item_code', 'E-01', 'title', 'Main Switchgear', 'description', E'Main Switchgear\n4000A', 'unit', 'No', 'contract_qty', 2, 'contract_unit_price', 50000, 'discipline', 'electrical', 'measurement_type', 'quantity', 'is_zero_qty', false),
      jsonb_build_object('item_code', 'E-02', 'title', 'Optional Spare', 'description', 'Optional Spare', 'unit', 'No', 'contract_qty', 0, 'contract_unit_price', 1500, 'discipline', 'plumbing', 'measurement_type', 'quantity', 'is_zero_qty', true)
    ),
    3
  );

  IF (v_res->>'inserted_count')::int <> 2 OR (v_res->>'zero_qty_count')::int <> 1 OR (v_res->>'total_contract_value')::numeric <> 100000 THEN
    RAISE EXCEPTION 'FAIL Scenario 1/2: unexpected result %', v_res;
  END IF;

  -- Verify audit_logs.new_data.excluded_count as admin
  PERFORM set_config('request.jwt.claim.sub', v_admin_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_id, 'role', 'authenticated')::text, true);
  SELECT (new_data->>'excluded_count')::int INTO v_audit_excluded
  FROM public.audit_logs WHERE record_id = v_import_id AND table_name = 'boq_items';
  IF v_audit_excluded IS DISTINCT FROM 3 THEN
    RAISE EXCEPTION 'FAIL Scenario 1/11: expected excluded_count=3, got %', v_audit_excluded;
  END IF;

  -- Switch back to PM
  PERFORM set_config('request.jwt.claim.sub', v_pm_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm_id, 'role', 'authenticated')::text, true);

  -- Scenario 3: Zero qty without flag, or negative qty -> rejected
  BEGIN
    PERFORM public.import_project_boq_items(
      gen_random_uuid(), v_proj_id, 'new_version', 'bad_zero.xlsx', repeat('b', 64), ARRAY['S1'],
      jsonb_build_array(jsonb_build_object('item_code', 'Z-1', 'title', 'Unflagged Zero', 'unit', 'No', 'contract_qty', 0, 'contract_unit_price', 10, 'is_zero_qty', false)),
      0
    );
    RAISE EXCEPTION 'FAIL Scenario 3a: unflagged zero qty should have been rejected';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    PERFORM public.import_project_boq_items(
      gen_random_uuid(), v_proj_id, 'new_version', 'bad_neg.xlsx', repeat('b', 64), ARRAY['S1'],
      jsonb_build_array(jsonb_build_object('item_code', 'Z-2', 'title', 'Negative Qty', 'unit', 'No', 'contract_qty', -5, 'contract_unit_price', 10, 'is_zero_qty', false)),
      0
    );
    RAISE EXCEPTION 'FAIL Scenario 3b: negative qty should have been rejected';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- Scenario 4: Duplicate item_code in one file -> entire import rolled back
  BEGIN
    PERFORM public.import_project_boq_items(
      gen_random_uuid(), v_proj_id, 'new_version', 'dup.xlsx', repeat('c', 64), ARRAY['S1'],
      jsonb_build_array(
        jsonb_build_object('item_code', 'DUP-1', 'title', 'Item A', 'unit', 'No', 'contract_qty', 1, 'contract_unit_price', 100),
        jsonb_build_object('item_code', 'DUP-1', 'title', 'Item B', 'unit', 'No', 'contract_qty', 2, 'contract_unit_price', 200)
      ),
      0
    );
    RAISE EXCEPTION 'FAIL Scenario 4: duplicate item_code should have been rejected';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  -- Scenario 5: One invalid row among valid rows -> nothing inserted
  BEGIN
    PERFORM public.import_project_boq_items(
      gen_random_uuid(), v_proj_id, 'new_version', 'partial.xlsx', repeat('d', 64), ARRAY['S1'],
      jsonb_build_array(
        jsonb_build_object('item_code', 'OK-1', 'title', 'Valid Row', 'unit', 'No', 'contract_qty', 5, 'contract_unit_price', 100),
        jsonb_build_object('item_code', 'BAD-1', 'title', 'Bad Row', 'unit', 'No', 'contract_qty', 5, 'contract_unit_price', -1)
      ),
      0
    );
    RAISE EXCEPTION 'FAIL Scenario 5: invalid row should have rolled back batch';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  SELECT COUNT(*) INTO v_count FROM public.boq_items WHERE project_id = v_proj_id AND version_number = 2;
  IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL Scenario 5: partial rows leaked (% rows)', v_count; END IF;

  -- Scenario 11 (negative excluded_count): rejected
  BEGIN
    PERFORM public.import_project_boq_items(
      gen_random_uuid(), v_proj_id, 'new_version', 'neg_excl.xlsx', repeat('e', 64), ARRAY['S1'],
      jsonb_build_array(jsonb_build_object('item_code', 'X-1', 'title', 'Valid', 'unit', 'No', 'contract_qty', 1, 'contract_unit_price', 10)),
      -1
    );
    RAISE EXCEPTION 'FAIL Scenario 11: negative excluded_count should be rejected';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  -- Scenario 6: new_version without references -> views & options show ONLY version 2
  PERFORM public.import_project_boq_items(
    gen_random_uuid(), v_proj_id, 'new_version', 'boq_v2.xlsx', repeat('f', 64), ARRAY['S1'],
    jsonb_build_array(
      jsonb_build_object('item_code', 'V2-01', 'title', 'Version 2 Item', 'unit', 'No', 'contract_qty', 10, 'contract_unit_price', 500, 'discipline', 'low_current')
    ),
    0
  );

  SELECT COUNT(*) INTO v_count FROM public.v_boq_item_control WHERE project_id = v_proj_id;
  IF v_count <> 1 THEN RAISE EXCEPTION 'FAIL Scenario 6a: expected 1 row in v_boq_item_control, got %', v_count; END IF;

  SELECT COUNT(*) INTO v_count FROM public.get_daily_log_boq_options(v_proj_id);
  IF v_count <> 1 THEN RAISE EXCEPTION 'FAIL Scenario 6b: expected 1 row in get_daily_log_boq_options, got %', v_count; END IF;

  -- Scenario 10: Project with zero budget -> no division errors in views
  SELECT * INTO v_evm_row FROM public.v_project_evm_summary WHERE project_id = v_proj_id;
  IF v_evm_row.total_budget_bac <> 0 THEN
    RAISE EXCEPTION 'FAIL Scenario 10: expected total_budget_bac=0, got %', v_evm_row.total_budget_bac;
  END IF;

  -- Scenario 8: Unauthorized roles (finance, site_engineer) rejected
  PERFORM set_config('request.jwt.claim.sub', v_fin_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_fin_id, 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM public.import_project_boq_items(
      gen_random_uuid(), v_proj_id, 'new_version', 'unauth.xlsx', repeat('g', 64), ARRAY['S1'],
      jsonb_build_array(jsonb_build_object('item_code', 'U-1', 'title', 'Unauth', 'unit', 'No', 'contract_qty', 1, 'contract_unit_price', 1)),
      0
    );
    RAISE EXCEPTION 'FAIL Scenario 8a: finance role should be rejected';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- Scenario 12 & 7: Daily log approval on latest version works; then new_version is blocked by reference
  SELECT id INTO v_boq_id FROM public.boq_items WHERE project_id = v_proj_id AND version_number = 2 LIMIT 1;

  PERFORM set_config('request.jwt.claim.sub', v_se_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_se_id, 'role', 'authenticated')::text, true);
  INSERT INTO public.site_daily_logs (project_id, boq_item_id, log_date, executed_qty, labor_count, notes, source_channel, status, created_by)
  VALUES (v_proj_id, v_boq_id, CURRENT_DATE, 2, 3, 'Scenario 12 log', 'web', 'submitted', v_se_id)
  RETURNING id INTO v_log_id;

  PERFORM set_config('request.jwt.claim.sub', v_pm_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm_id, 'role', 'authenticated')::text, true);
  PERFORM public.approve_or_reject_daily_log(v_log_id, 'approved', NULL, v_boq_id, 2, 2, 1);

  -- Scenario 7: new_version blocked because site_daily_logs references exist
  BEGIN
    PERFORM public.import_project_boq_items(
      gen_random_uuid(), v_proj_id, 'new_version', 'blocked.xlsx', repeat('h', 64), ARRAY['S1'],
      jsonb_build_array(jsonb_build_object('item_code', 'V3-01', 'title', 'Blocked', 'unit', 'No', 'contract_qty', 1, 'contract_unit_price', 1)),
      0
    );
    RAISE EXCEPTION 'FAIL Scenario 7: new_version with site_daily_logs reference should be blocked';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;

  RAISE NOTICE 'ALL TRANSACTIONAL SMART BOQ IMPORTER SCENARIOS (1-8, 10-12) PASSED!';
END
$$;

ROLLBACK;
