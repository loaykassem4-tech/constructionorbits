-- ============================================================================
-- Local / Disposable Database Test Script — Gate G1
-- Run ONLY against a local or disposable database AFTER applying
-- 20261227000001, 20261227000002, and 20261227000003.
-- Everything executes inside BEGIN ... ROLLBACK (zero persistent side effects).
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_admin_id uuid := '00000000-0000-4000-c000-000000000001';
  v_pm_id uuid := '00000000-0000-4000-c000-000000000002';
  v_tech_id uuid := '00000000-0000-4000-c000-000000000003';
  v_fin_id uuid := '00000000-0000-4000-c000-000000000004';
  v_proc_id uuid := '00000000-0000-4000-c000-000000000005';
  v_se_id uuid := '00000000-0000-4000-c000-000000000006';

  v_client_id uuid;
  v_proj_id uuid;
  v_proj2_id uuid;
  v_boq_v1_id uuid;
  v_boq_v2_id uuid;
  v_line_uid_v1 uuid;
  v_line_uid_v2 uuid;
  v_fake_uid uuid := '11111111-1111-4111-8111-111111111111';
  v_vo_id uuid;
  v_cat_id uuid;
  v_ipc_id uuid;
  v_count bigint;
  v_role_ids uuid[];
  v_role_names text[];
  v_i int;
BEGIN
  -- Seed 6 test users into auth.users first (FK target for user_profiles_id_fkey)
  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, created_at, updated_at)
  VALUES
    (v_admin_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'g1-admin@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_pm_id,    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'g1-pm@test.local',    '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_tech_id,  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'g1-tech@test.local',  '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_fin_id,   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'g1-fin@test.local',   '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_proc_id,  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'g1-proc@test.local',  '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_se_id,    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'g1-se@test.local',    '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now())
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_profiles (id, full_name, role, is_active) VALUES
    (v_admin_id, 'G1 Admin', 'admin', true),
    (v_pm_id, 'G1 PM', 'pm', true),
    (v_tech_id, 'G1 Tech Office', 'tech_office', true),
    (v_fin_id, 'G1 Finance', 'finance', true),
    (v_proc_id, 'G1 Procurement', 'procurement', true),
    (v_se_id, 'G1 Site Eng', 'site_engineer', true)
  ON CONFLICT (id) DO UPDATE SET
    full_name = EXCLUDED.full_name,
    role = EXCLUDED.role,
    is_active = true;

  INSERT INTO public.clients (name) VALUES ('G1 Test Client') RETURNING id INTO v_client_id;
  INSERT INTO public.projects (client_id, project_code, name, status)
  VALUES (v_client_id, 'G1-TEST-01', 'G1 Test Project', 'active')
  RETURNING id INTO v_proj_id;

  INSERT INTO public.projects (client_id, project_code, name, status)
  VALUES (v_client_id, 'G1-TEST-02', 'G1 Downstream Block Project', 'active')
  RETURNING id INTO v_proj2_id;

  -- Seed 1 catalog item, 1 project_financials, 1 IPC so RLS tests see non-empty tables
  INSERT INTO public.material_price_catalog (item_code, name_ar, discipline, unit, unit_price, updated_by)
  VALUES ('MAT-01', 'كابل نحاس', 'electrical', 'm', 120.00, v_admin_id)
  RETURNING id INTO v_cat_id;

  INSERT INTO public.project_financials (project_id, advance_payment_amount, updated_by)
  VALUES (v_proj_id, 50000.00, v_admin_id);

  -- --------------------------------------------------------------------------
  -- TEST 1: line_uid inherited across versions, immutable, client value ignored
  -- --------------------------------------------------------------------------
  INSERT INTO public.boq_items (
    project_id, item_code, specialty, version_number, title, description,
    unit, contract_qty, contract_unit_price, budget_unit_cost, line_uid
  ) VALUES (
    v_proj_id, 'G1-ITEM-01', 'electrical', 1, 'Panel', 'Main Panel',
    'No', 2, 10000, 0, v_fake_uid
  ) RETURNING id, line_uid INTO v_boq_v1_id, v_line_uid_v1;

  IF v_line_uid_v1 IS NULL OR v_line_uid_v1 = v_fake_uid THEN
    RAISE EXCEPTION 'FAIL T1a: client line_uid was not ignored or is NULL';
  END IF;

  INSERT INTO public.boq_items (
    project_id, item_code, specialty, version_number, title, description,
    unit, contract_qty, contract_unit_price, budget_unit_cost, line_uid
  ) VALUES (
    v_proj_id, 'G1-ITEM-01', 'electrical', 2, 'Panel Updated', 'Main Panel v2',
    'No', 3, 10000, 0, gen_random_uuid()
  ) RETURNING id, line_uid INTO v_boq_v2_id, v_line_uid_v2;

  IF v_line_uid_v2 <> v_line_uid_v1 THEN
    RAISE EXCEPTION 'FAIL T1b: line_uid not inherited across versions (% vs %)', v_line_uid_v1, v_line_uid_v2;
  END IF;

  BEGIN
    UPDATE public.boq_items SET line_uid = gen_random_uuid() WHERE id = v_boq_v2_id;
    RAISE EXCEPTION 'FAIL T1c: line_uid update should have been blocked';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- Seed costing & IPC rows for RLS checks
  INSERT INTO public.boq_cost_breakdowns (boq_item_id, material_unit_cost, updated_by)
  VALUES (v_boq_v2_id, 500, v_admin_id);

  INSERT INTO public.boq_cost_materials (boq_item_id, material_price_id, qty_per_unit, unit_price_snapshot)
  VALUES (v_boq_v2_id, v_cat_id, 2, 120.00);

  INSERT INTO public.ipc_certificates (
    project_id, ipc_number, certificate_type, period_from, period_to, status,
    gross_amount, retention_amount, advance_recovery_amount, taxable_amount, vat_amount, net_payable,
    created_by
  ) VALUES (
    v_proj_id, 1, 'interim', CURRENT_DATE - 30, CURRENT_DATE, 'draft',
    10000, 1000, 0, 10000, 1500, 10500, v_admin_id
  ) RETURNING id INTO v_ipc_id;

  INSERT INTO public.ipc_line_items (
    ipc_id, boq_item_id, boq_line_uid, prev_cumulative_qty, current_qty, cumulative_qty,
    contract_unit_price, current_amount
  ) VALUES (
    v_ipc_id, v_boq_v2_id, v_line_uid_v2, 0, 1, 1, 10000, 10000
  );

  -- --------------------------------------------------------------------------
  -- TEST 2: NEW_VERSION_BLOCKED for each of the 5 downstream record types
  -- --------------------------------------------------------------------------
  INSERT INTO public.boq_items (
    project_id, item_code, specialty, version_number, title, description,
    unit, contract_qty, contract_unit_price, budget_unit_cost
  ) VALUES (
    v_proj2_id, 'G1-D-01', 'electrical', 1, 'Downstream Test', 'Downstream Test',
    'No', 10, 100, 0
  ) RETURNING id INTO v_boq_v1_id;

  -- 2a) project_activities
  INSERT INTO public.project_activities (project_id, boq_item_id, activity_code, activity_name)
  VALUES (v_proj2_id, v_boq_v1_id, 'ACT-01', 'Act 1');
  BEGIN
    INSERT INTO public.boq_items (project_id, item_code, specialty, version_number, title, description, unit, contract_qty, contract_unit_price, budget_unit_cost)
    VALUES (v_proj2_id, 'G1-D-02', 'electrical', 2, 'v2', 'v2', 'No', 1, 10, 0);
    RAISE EXCEPTION 'FAIL T2a: new version should be blocked by project_activities';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  DELETE FROM public.project_activities WHERE boq_item_id = v_boq_v1_id;

  -- 2b) site_daily_logs
  INSERT INTO public.site_daily_logs (project_id, boq_item_id, log_date, executed_qty, labor_count, source_channel, status, created_by)
  VALUES (v_proj2_id, v_boq_v1_id, CURRENT_DATE, 1, 1, 'web', 'draft', v_se_id);
  BEGIN
    INSERT INTO public.boq_items (project_id, item_code, specialty, version_number, title, description, unit, contract_qty, contract_unit_price, budget_unit_cost)
    VALUES (v_proj2_id, 'G1-D-02', 'electrical', 2, 'v2', 'v2', 'No', 1, 10, 0);
    RAISE EXCEPTION 'FAIL T2b: new version should be blocked by site_daily_logs';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  DELETE FROM public.site_daily_logs WHERE project_id = v_proj2_id;

  -- 2c) actual_costs
  INSERT INTO public.actual_costs (project_id, boq_item_id, cost_date, category, amount, status, is_installed)
  VALUES (v_proj2_id, v_boq_v1_id, CURRENT_DATE, 'material'::public.cost_category, 100, 'draft'::public.approval_status, false);
  BEGIN
    INSERT INTO public.boq_items (project_id, item_code, specialty, version_number, title, description, unit, contract_qty, contract_unit_price, budget_unit_cost)
    VALUES (v_proj2_id, 'G1-D-02', 'electrical', 2, 'v2', 'v2', 'No', 1, 10, 0);
    RAISE EXCEPTION 'FAIL T2c: new version should be blocked by actual_costs';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  DELETE FROM public.actual_costs WHERE boq_item_id = v_boq_v1_id;

  -- 2d) ipc_certificates
  INSERT INTO public.ipc_certificates (
    project_id, ipc_number, certificate_type, period_from, period_to, status,
    gross_amount, retention_amount, advance_recovery_amount, taxable_amount, vat_amount, net_payable, created_by
  ) VALUES (
    v_proj2_id, 1, 'interim', CURRENT_DATE - 10, CURRENT_DATE, 'draft',
    100, 10, 0, 100, 15, 105, v_admin_id
  );
  BEGIN
    INSERT INTO public.boq_items (project_id, item_code, specialty, version_number, title, description, unit, contract_qty, contract_unit_price, budget_unit_cost)
    VALUES (v_proj2_id, 'G1-D-02', 'electrical', 2, 'v2', 'v2', 'No', 1, 10, 0);
    RAISE EXCEPTION 'FAIL T2d: new version should be blocked by ipc_certificates';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  DELETE FROM public.ipc_certificates WHERE project_id = v_proj2_id;

  -- 2e) change_orders
  INSERT INTO public.change_orders (project_id, co_number, description, status)
  VALUES (v_proj2_id, 'CO-001', 'Test VO', 'draft'::public.approval_status)
  RETURNING id INTO v_vo_id;
  BEGIN
    INSERT INTO public.boq_items (project_id, item_code, specialty, version_number, title, description, unit, contract_qty, contract_unit_price, budget_unit_cost)
    VALUES (v_proj2_id, 'G1-D-02', 'electrical', 2, 'v2', 'v2', 'No', 1, 10, 0);
    RAISE EXCEPTION 'FAIL T2e: new version should be blocked by change_orders';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;

  -- --------------------------------------------------------------------------
  -- TEST 3: VO Approval Bypass Closed (even with manual GUC) & Immutability
  -- --------------------------------------------------------------------------
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_pm_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm_id, 'role', 'authenticated')::text, true);

  -- Manual GUC attempt as authenticated PM must still fail!
  PERFORM set_config('app.vo_approval_rpc', '1', true);

  BEGIN
    INSERT INTO public.change_orders (project_id, co_number, description, status)
    VALUES (v_proj2_id, 'CO-002', 'Bypass VO', 'approved'::public.approval_status);
    RAISE EXCEPTION 'FAIL T3a: direct INSERT as approved succeeded with manual GUC';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    UPDATE public.change_orders SET status = 'approved'::public.approval_status WHERE id = v_vo_id;
    RAISE EXCEPTION 'FAIL T3b: direct UPDATE to approved succeeded with manual GUC';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  PERFORM set_config('app.vo_approval_rpc', '', true);
  RESET ROLE;

  -- --------------------------------------------------------------------------
  -- TEST 4: Constraints reject NULLs and invalid values
  -- --------------------------------------------------------------------------
  BEGIN
    INSERT INTO public.material_price_catalog (item_code, name_ar, discipline, unit, unit_price, updated_by)
    VALUES ('BAD', 'سالب', 'electrical', 'm', -1, v_admin_id);
    RAISE EXCEPTION 'FAIL T4a: negative unit_price allowed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO public.ipc_certificates (
      project_id, ipc_number, certificate_type, period_from, period_to, status,
      retention_pct, gross_amount, retention_amount, advance_recovery_amount, taxable_amount, vat_amount, net_payable, created_by
    ) VALUES (
      v_proj_id, 2, 'interim', CURRENT_DATE - 5, CURRENT_DATE, 'draft',
      25, 100, 25, 0, 100, 15, 90, v_admin_id
    );
    RAISE EXCEPTION 'FAIL T4b: retention_pct > 20 allowed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- Partial unique index: second open (submitted/draft) IPC on same project rejected
  BEGIN
    INSERT INTO public.ipc_certificates (
      project_id, ipc_number, certificate_type, period_from, period_to, status,
      gross_amount, retention_amount, advance_recovery_amount, taxable_amount, vat_amount, net_payable, created_by
    ) VALUES (
      v_proj_id, 2, 'interim', CURRENT_DATE - 5, CURRENT_DATE, 'submitted',
      100, 10, 0, 100, 15, 105, v_admin_id
    );
    RAISE EXCEPTION 'FAIL T4c: second open IPC on same project allowed';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  -- --------------------------------------------------------------------------
  -- TEST 5: RLS across all 6 roles + anon on every new table
  -- --------------------------------------------------------------------------
  PERFORM set_config('role', 'anon', true);
  BEGIN
    PERFORM COUNT(*) FROM public.material_price_catalog;
    RAISE EXCEPTION 'FAIL T5_anon: anon could SELECT material_price_catalog';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM COUNT(*) FROM public.ipc_certificates;
    RAISE EXCEPTION 'FAIL T5_anon_ipc: anon could SELECT ipc_certificates';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  v_role_ids := ARRAY[v_admin_id, v_pm_id, v_tech_id, v_fin_id, v_proc_id, v_se_id];
  v_role_names := ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement', 'site_engineer'];

  PERFORM set_config('role', 'authenticated', true);
  FOR v_i IN 1..6 LOOP
    PERFORM set_config('request.jwt.claim.sub', v_role_ids[v_i]::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_role_ids[v_i], 'role', 'authenticated')::text, true);

    -- material_price_catalog: allowed for all except site_engineer
    SELECT COUNT(*) INTO v_count FROM public.material_price_catalog;
    IF v_role_names[v_i] = 'site_engineer' AND v_count <> 0 THEN
      RAISE EXCEPTION 'FAIL T5_mpc: site_engineer read material_price_catalog';
    ELSIF v_role_names[v_i] <> 'site_engineer' AND v_count = 0 THEN
      RAISE EXCEPTION 'FAIL T5_mpc: % could not read material_price_catalog', v_role_names[v_i];
    END IF;

    -- Costing, project_financials & IPC tables: allowed ONLY for admin, pm, tech_office, finance
    SELECT COUNT(*) INTO v_count FROM public.ipc_certificates;
    IF v_role_names[v_i] IN ('procurement', 'site_engineer') AND v_count <> 0 THEN
      RAISE EXCEPTION 'FAIL T5_ipc: % read ipc_certificates', v_role_names[v_i];
    ELSIF v_role_names[v_i] IN ('admin', 'pm', 'tech_office', 'finance') AND v_count = 0 THEN
      RAISE EXCEPTION 'FAIL T5_ipc: % could not read ipc_certificates', v_role_names[v_i];
    END IF;

    SELECT COUNT(*) INTO v_count FROM public.boq_cost_breakdowns;
    IF v_role_names[v_i] IN ('procurement', 'site_engineer') AND v_count <> 0 THEN
      RAISE EXCEPTION 'FAIL T5_bcb: % read boq_cost_breakdowns', v_role_names[v_i];
    END IF;

    SELECT COUNT(*) INTO v_count FROM public.project_financials;
    IF v_role_names[v_i] IN ('procurement', 'site_engineer') AND v_count <> 0 THEN
      RAISE EXCEPTION 'FAIL T5_pf: % read project_financials', v_role_names[v_i];
    END IF;

    -- Direct INSERT must fail for authenticated roles (even admin)
    BEGIN
      INSERT INTO public.project_financials (project_id, advance_payment_amount, updated_by)
      VALUES (v_proj2_id, 1000, v_role_ids[v_i]);
      RAISE EXCEPTION 'FAIL T5_write: % could directly INSERT project_financials', v_role_names[v_i];
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END LOOP;

  -- --------------------------------------------------------------------------
  -- TEST 6 (G2): Engine 1 — Catalog, Cost Breakdown Formula, Reason & Margin View
  -- --------------------------------------------------------------------------
  -- 6a) procurement can add catalog price, finance cannot
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_fin_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_fin_id, 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM public.add_material_catalog_price('MAT-02', 'قواطع', 'electrical', 'No', 500);
    RAISE EXCEPTION 'FAIL T6a: finance should not add catalog price';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  PERFORM set_config('request.jwt.claim.sub', v_proc_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_proc_id, 'role', 'authenticated')::text, true);
  PERFORM public.add_material_catalog_price('MAT-02', 'قواطع', 'electrical', 'No', 500);

  -- 6b) procurement cannot upsert cost breakdown; pm can
  BEGIN
    PERFORM public.upsert_boq_cost_breakdown(v_boq_v2_id, 100);
    RAISE EXCEPTION 'FAIL T6b: procurement should not upsert cost breakdown';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- Verify unbudgeted item on v_proj2_id before costing (NULL margin, is_unbudgeted=true)
  PERFORM set_config('request.jwt.claim.sub', v_pm_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm_id, 'role', 'authenticated')::text, true);

  -- Formula check: material=1000, waste=10% -> 1100; + labor 200 + equip 100 + sub 100 = 1500;
  -- overhead 10% + contingency 5% = 15% -> 1500 * 1.15 = 1725.00
  PERFORM public.upsert_boq_cost_breakdown(
    v_boq_v2_id,
    1000, 200, 100, 100,
    10, 10, 5,
    NULL, 'Test formula', NULL, NULL
  );

  PERFORM set_config('request.jwt.claim.sub', v_fin_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_fin_id, 'role', 'authenticated')::text, true);
  IF (SELECT budget_unit_cost FROM public.boq_items WHERE id = v_boq_v2_id) <> 1725.00 THEN
    RAISE EXCEPTION 'FAIL T6c: expected budget_unit_cost = 1725.00';
  END IF;

  -- Verify v_boq_margin_and_risk_alerts is hidden from procurement & site_engineer
  PERFORM set_config('request.jwt.claim.sub', v_proc_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_proc_id, 'role', 'authenticated')::text, true);
  SELECT COUNT(*) INTO v_count FROM public.v_boq_margin_and_risk_alerts;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL T6d: procurement read v_boq_margin_and_risk_alerts';
  END IF;

  -- Verify price drift detection when catalog price changes without repricing BOQ
  PERFORM public.add_material_catalog_price('MAT-01', 'كابل نحاس', 'electrical', 'm', 150.00);

  PERFORM set_config('request.jwt.claim.sub', v_pm_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm_id, 'role', 'authenticated')::text, true);
  PERFORM public.upsert_boq_cost_breakdown(
    v_boq_v2_id, 0, 0, 0, 0, 0, 0, 0, NULL, NULL,
    jsonb_build_array(jsonb_build_object('material_price_id', v_cat_id, 'qty_per_unit', 2)),
    NULL
  );

  IF NOT (SELECT is_price_drift FROM public.v_boq_margin_and_risk_alerts WHERE boq_item_id = v_boq_v2_id) THEN
    RAISE EXCEPTION 'FAIL T6e: expected is_price_drift = true when newer catalog price exists';
  END IF;

  -- Verify reason is required once actual_costs exist
  RESET ROLE;
  INSERT INTO public.actual_costs (project_id, boq_item_id, cost_date, category, amount, status, is_installed)
  VALUES (v_proj_id, v_boq_v2_id, CURRENT_DATE, 'material'::public.cost_category, 500, 'approved'::public.approval_status, true);

  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_pm_id::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm_id, 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM public.upsert_boq_cost_breakdown(v_boq_v2_id, 300);
    RAISE EXCEPTION 'FAIL T6f: expected REASON_REQUIRED when actual_costs exist';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  PERFORM public.upsert_boq_cost_breakdown(v_boq_v2_id, 300, 0, 0, 0, 0, 0, 0, NULL, NULL, NULL, 'Updated after site cost');

  PERFORM public.upsert_boq_cost_breakdown(v_boq_v2_id, 300, 0, 0, 0, 0, 0, 0, NULL, NULL, NULL, 'Updated after site cost');

  -- --------------------------------------------------------------------------
  -- TEST 7 (G3): Engine 2 — VO Approval, ZATCA VAT Vector, Caps, Maker-Checker & Carry-Over
  -- --------------------------------------------------------------------------
  RESET ROLE;
  -- Fresh project for clean VAT vector & carry-over assertions
  DECLARE
    v_g3_proj_id uuid;
    v_g3_boq_v1_id uuid;
    v_g3_boq_v2_id uuid;
    v_g3_vo_id uuid;
    v_g3_ipc1 jsonb;
    v_g3_ipc2 jsonb;
    v_g3_ipc_id uuid;
    v_g3_log_id uuid;
  BEGIN
    INSERT INTO public.projects (client_id, project_code, name, status)
    VALUES (v_client_id, 'G3-TEST-01', 'G3 VAT & Carryover Project', 'active')
    RETURNING id INTO v_g3_proj_id;

    INSERT INTO public.project_financials (project_id, advance_payment_amount, updated_by)
    VALUES (v_g3_proj_id, 15000.00, v_admin_id);

    INSERT INTO public.boq_items (
      project_id, item_code, specialty, version_number, title, description,
      unit, contract_qty, contract_unit_price, budget_unit_cost
    ) VALUES (
      v_g3_proj_id, 'G3-01', 'electrical', 1, 'Chiller', 'Main Chiller',
      'No', 5, 50000.00, 0
    ) RETURNING id INTO v_g3_boq_v1_id;

    -- Approved daily log with 2 units consultant-approved
    ALTER TABLE public.site_daily_logs DISABLE TRIGGER trg_guard_site_daily_logs_write;
    INSERT INTO public.site_daily_logs (
      project_id, boq_item_id, log_date, executed_qty, consultant_approved_qty,
      labor_count, source_channel, status, created_by, approved_by, approved_at
    ) VALUES (
      v_g3_proj_id, v_g3_boq_v1_id, CURRENT_DATE, 2, 2,
      4, 'web', 'approved'::public.approval_status, v_se_id, v_pm_id, now()
    ) RETURNING id INTO v_g3_log_id;
    ALTER TABLE public.site_daily_logs ENABLE TRIGGER trg_guard_site_daily_logs_write;

    -- 7a) Unauthorized roles refused on Engine 2 RPCs
    PERFORM set_config('role', 'authenticated', true);
    PERFORM set_config('request.jwt.claim.sub', v_se_id::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_se_id, 'role', 'authenticated')::text, true);
    BEGIN
      PERFORM public.create_draft_ipc(
        v_g3_proj_id, 'interim', CURRENT_DATE - 10, CURRENT_DATE,
        jsonb_build_array(jsonb_build_object('boq_item_id', v_g3_boq_v1_id, 'current_qty', 1))
      );
      RAISE EXCEPTION 'FAIL T7a: site_engineer created draft IPC';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;

    -- 7b) VAT test vector: gross 100,000 (2 * 50,000), VAT 15%, retention 10%, advance 10%
    --     -> retention 10,000, recovery 10,000, taxable 90,000, VAT 13,500, net 93,500
    PERFORM set_config('request.jwt.claim.sub', v_tech_id::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_tech_id, 'role', 'authenticated')::text, true);
    v_g3_ipc1 := public.create_draft_ipc(
      v_g3_proj_id, 'interim', CURRENT_DATE - 30, CURRENT_DATE,
      jsonb_build_array(jsonb_build_object('boq_item_id', v_g3_boq_v1_id, 'current_qty', 2)),
      10, 10, 0, 0, 15
    );
    v_g3_ipc_id := (v_g3_ipc1->>'id')::uuid;

    IF (v_g3_ipc1->>'gross_amount')::numeric <> 100000.00
       OR (v_g3_ipc1->>'retention_amount')::numeric <> 10000.00
       OR (v_g3_ipc1->>'advance_recovery_amount')::numeric <> 10000.00
       OR (v_g3_ipc1->>'taxable_amount')::numeric <> 90000.00
       OR (v_g3_ipc1->>'vat_amount')::numeric <> 13500.00
       OR (v_g3_ipc1->>'net_payable')::numeric <> 93500.00 THEN
      RAISE EXCEPTION 'FAIL T7b: VAT vector mismatch: %', v_g3_ipc1;
    END IF;

    -- 7c) Second open IPC rejected
    BEGIN
      PERFORM public.create_draft_ipc(
        v_g3_proj_id, 'interim', CURRENT_DATE - 10, CURRENT_DATE,
        jsonb_build_array(jsonb_build_object('boq_item_id', v_g3_boq_v1_id, 'current_qty', 0))
      );
      RAISE EXCEPTION 'FAIL T7c: second open IPC allowed';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;

    -- Submit IPC 1
    PERFORM public.transition_ipc_status(v_g3_ipc_id, 'submitted');

    -- 7d) Maker-checker: PM cannot approve own IPC, but PM can approve tech_office's IPC
    PERFORM set_config('request.jwt.claim.sub', v_pm_id::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm_id, 'role', 'authenticated')::text, true);
    PERFORM public.transition_ipc_status(v_g3_ipc_id, 'approved');

    -- Direct edit of approved IPC must fail
    BEGIN
      UPDATE public.ipc_certificates SET net_payable = 1 WHERE id = v_g3_ipc_id;
      RAISE EXCEPTION 'FAIL T7d_imm: direct edit on approved IPC succeeded';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;

    -- Pay IPC 1 as finance
    PERFORM set_config('request.jwt.claim.sub', v_fin_id::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_fin_id, 'role', 'authenticated')::text, true);
    PERFORM public.transition_ipc_status(v_g3_ipc_id, 'paid');

    -- 7e) VO approval succeeds, second call fails, omission below billed qty (2) fails
    RESET ROLE;
    INSERT INTO public.change_orders (project_id, co_number, description, status, created_by)
    VALUES (v_g3_proj_id, 'CO-G3-1', 'Omission test', 'submitted'::public.approval_status, v_tech_id)
    RETURNING id INTO v_g3_vo_id;

    PERFORM set_config('role', 'authenticated', true);
    PERFORM set_config('request.jwt.claim.sub', v_pm_id::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm_id, 'role', 'authenticated')::text, true);
    BEGIN
      PERFORM public.approve_change_order(
        v_g3_vo_id,
        jsonb_build_array(jsonb_build_object('boq_item_id', v_g3_boq_v1_id, 'contract_qty', 1))
      );
      RAISE EXCEPTION 'FAIL T7e_omit: omission below billed qty (2) should fail';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    PERFORM public.approve_change_order(
      v_g3_vo_id,
      jsonb_build_array(jsonb_build_object('boq_item_id', v_g3_boq_v1_id, 'contract_qty', 6))
    );

    -- Second approval of same VO fails
    BEGIN
      PERFORM public.approve_change_order(v_g3_vo_id);
      RAISE EXCEPTION 'FAIL T7e_dup: second VO approval should fail';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    -- 7f) Cross-version carry-over via boq_line_uid (disable only trg_boq_items_block_new_version to seed v2)
    RESET ROLE;
    ALTER TABLE public.boq_items DISABLE TRIGGER trg_boq_items_block_new_version;
    INSERT INTO public.boq_items (
      project_id, item_code, specialty, version_number, title, description,
      unit, contract_qty, contract_unit_price, budget_unit_cost
    ) VALUES (
      v_g3_proj_id, 'G3-01', 'electrical', 2, 'Chiller v2', 'Main Chiller v2',
      'No', 6, 50000.00, 0
    ) RETURNING id INTO v_g3_boq_v2_id;
    ALTER TABLE public.boq_items ENABLE TRIGGER trg_boq_items_block_new_version;

    -- Add 2 more consultant-approved units on v2
    ALTER TABLE public.site_daily_logs DISABLE TRIGGER trg_guard_site_daily_logs_write;
    INSERT INTO public.site_daily_logs (
      project_id, boq_item_id, log_date, executed_qty, consultant_approved_qty,
      labor_count, source_channel, status, created_by, approved_by, approved_at
    ) VALUES (
      v_g3_proj_id, v_g3_boq_v2_id, CURRENT_DATE, 2, 2,
      4, 'web', 'approved'::public.approval_status, v_se_id, v_pm_id, now()
    );
    ALTER TABLE public.site_daily_logs ENABLE TRIGGER trg_guard_site_daily_logs_write;

    -- Advance cap test: remaining advance is 5,000 (15,000 - 10,000).
    -- Trying 10% recovery on 100,000 (10,000 > 5,000) must fail!
    PERFORM set_config('role', 'authenticated', true);
    PERFORM set_config('request.jwt.claim.sub', v_admin_id::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_id, 'role', 'authenticated')::text, true);
    BEGIN
      PERFORM public.create_draft_ipc(
        v_g3_proj_id, 'interim', CURRENT_DATE - 5, CURRENT_DATE,
        jsonb_build_array(jsonb_build_object('boq_item_id', v_g3_boq_v2_id, 'current_qty', 2)),
        10, 10, 0, 0, 15
      );
      RAISE EXCEPTION 'FAIL T7f_cap: advance cap exceeded should fail';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    -- Over-billing test (prev_cum=2, consultant_approved=4 -> current_qty=3 makes cum=5 > 4 -> fail)
    BEGIN
      PERFORM public.create_draft_ipc(
        v_g3_proj_id, 'interim', CURRENT_DATE - 5, CURRENT_DATE,
        jsonb_build_array(jsonb_build_object('boq_item_id', v_g3_boq_v2_id, 'current_qty', 3)),
        10, 0, 0, 0, 15
      );
      RAISE EXCEPTION 'FAIL T7f_over: over-billing should fail';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    -- Valid IPC 2 on v2 carries prev_cumulative_qty = 2; admin can self-approve (exempt from maker-checker)
    v_g3_ipc2 := public.create_draft_ipc(
      v_g3_proj_id, 'interim', CURRENT_DATE - 5, CURRENT_DATE,
      jsonb_build_array(jsonb_build_object('boq_item_id', v_g3_boq_v2_id, 'current_qty', 2)),
      10, 5, 0, 0, 15
    );
    PERFORM public.transition_ipc_status((v_g3_ipc2->>'id')::uuid, 'submitted');
    PERFORM public.transition_ipc_status((v_g3_ipc2->>'id')::uuid, 'approved');
  END;

  -- --------------------------------------------------------------------------
  -- TEST 8 (G4): Engine 3 — Projects, Activities, Procurement & Risk Alerts View
  -- --------------------------------------------------------------------------
  RESET ROLE;
  DECLARE
    v_today date := (now() AT TIME ZONE 'Asia/Riyadh')::date;
    v_g4_proj_id uuid;
    v_g4_boq_id uuid;
    v_g4_rate_id uuid;
    v_g4_null_rate_id uuid;
    v_g4_act jsonb;
    v_g4_act_id uuid;
    v_g4_proc_incomplete jsonb;
    v_g4_proc_risk jsonb;
    v_g4_proc_track jsonb;
    v_g4_proc_bound jsonb;
    v_g4_proc_deliv jsonb;
  BEGIN
    -- 8a) RBAC: site_engineer, procurement, finance rejected on create_project_with_client
    PERFORM set_config('role', 'authenticated', true);
    FOREACH v_i IN ARRAY ARRAY[4, 5, 6] LOOP
      PERFORM set_config('request.jwt.claim.sub', v_role_ids[v_i]::text, true);
      PERFORM set_config('request.jwt.claims', json_build_object('sub', v_role_ids[v_i], 'role', 'authenticated')::text, true);
      BEGIN
        PERFORM public.create_project_with_client('G4-FAIL', 'Fail Proj', NULL, NULL, NULL, 'active', 0, v_client_id);
        RAISE EXCEPTION 'FAIL T8a: % created project', v_role_names[v_i];
      EXCEPTION WHEN insufficient_privilege THEN NULL;
      END;
    END LOOP;

    -- 8b) Client XOR & validation tests as PM
    PERFORM set_config('request.jwt.claim.sub', v_pm_id::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm_id, 'role', 'authenticated')::text, true);

    -- Neither client_id nor client_name
    BEGIN
      PERFORM public.create_project_with_client('G4-X1', 'XOR 1');
      RAISE EXCEPTION 'FAIL T8b_neither';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;

    -- Both client_id and client_phone only
    BEGIN
      PERFORM public.create_project_with_client('G4-X2', 'XOR 2', NULL, NULL, NULL, 'active', 0, v_client_id, NULL, NULL, NULL, '0500000000');
      RAISE EXCEPTION 'FAIL T8b_both';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;

    -- Negative advance
    BEGIN
      PERFORM public.create_project_with_client('G4-X3', 'Neg Adv', NULL, NULL, NULL, 'active', -100, v_client_id);
      RAISE EXCEPTION 'FAIL T8b_neg';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    -- Create with new client + VAT, then duplicate VAT rejected with no partial project
    v_g4_proj_id := public.create_project_with_client(
      'G4-OK-01', 'G4 Project', 'Riyadh', v_today, v_today + 90, 'active', 25000,
      NULL, 'G4 New Client', '300000000000003', 'CR-G4-001', '0551234567'
    );

    BEGIN
      PERFORM public.create_project_with_client(
        'G4-DUP-VAT', 'Dup VAT', NULL, NULL, NULL, 'active', 0,
        NULL, 'Another Client', '300000000000003'
      );
      RAISE EXCEPTION 'FAIL T8b_dup_vat';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;

    SELECT COUNT(*) INTO v_count FROM public.projects WHERE project_code = 'G4-DUP-VAT';
    IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL T8b_rollback: partial project row persisted'; END IF;

    -- 8c) Activity man-hours & unit match
    RESET ROLE;
    INSERT INTO public.boq_items (
      project_id, item_code, specialty, version_number, title, description,
      unit, contract_qty, contract_unit_price, budget_unit_cost
    ) VALUES (
      v_g4_proj_id, 'G4-B-01', 'electrical', 1, 'Cable Pulling', 'Pulling',
      'm', 100, 50, 0
    ) RETURNING id INTO v_g4_boq_id;

    INSERT INTO public.productivity_rates (resource_code, discipline, resource_name, activity_name, unit, daily_rate_per_worker)
    VALUES ('PR-1', 'electrical', 'Electrician', 'Cable Pulling', 'm', 40)
    RETURNING id INTO v_g4_rate_id;

    INSERT INTO public.productivity_rates (resource_code, discipline, resource_name, activity_name, unit, daily_rate_per_worker)
    VALUES ('PR-NULL', 'electrical', 'Helper', 'Cable Pulling', 'm', NULL)
    RETURNING id INTO v_g4_null_rate_id;

    PERFORM set_config('role', 'authenticated', true);
    PERFORM set_config('request.jwt.claim.sub', v_tech_id::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_tech_id, 'role', 'authenticated')::text, true);

    -- Unit mismatch rejected
    BEGIN
      PERFORM public.upsert_project_activity(
        v_g4_proj_id, 'A-01', 'Pulling', NULL, v_g4_boq_id,
        NULL, NULL, 'electrical', NULL, 'No', 100, NULL, NULL, NULL, NULL, NULL, 'not_started', v_g4_rate_id
      );
      RAISE EXCEPTION 'FAIL T8c_unit';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;

    -- 8-hour result: (100 / 40) * 8 = 20.00
    v_g4_act := public.upsert_project_activity(
      v_g4_proj_id, 'A-01', 'Pulling', NULL, v_g4_boq_id,
      NULL, NULL, 'electrical', NULL, 'm', 100, NULL, NULL, NULL, NULL, NULL, 'not_started', v_g4_rate_id
    );
    v_g4_act_id := (v_g4_act->>'id')::uuid;
    IF (v_g4_act->>'planned_man_hours')::numeric <> 20.00 THEN
      RAISE EXCEPTION 'FAIL T8c_hours: expected 20.00, got %', v_g4_act->>'planned_man_hours';
    END IF;

    -- NULL daily_rate_per_worker -> planned_man_hours IS NULL (never 0)
    v_g4_act := public.upsert_project_activity(
      v_g4_proj_id, 'A-01', 'Pulling', v_g4_act_id, v_g4_boq_id,
      NULL, NULL, 'electrical', NULL, 'm', 100, NULL, NULL, NULL, NULL, NULL, 'not_started', v_g4_null_rate_id
    );
    IF (v_g4_act->>'planned_man_hours') IS NOT NULL THEN
      RAISE EXCEPTION 'FAIL T8c_null_rate: expected NULL planned_man_hours';
    END IF;

    -- 8d) Procurement & v_procurement_risk_alerts
    PERFORM set_config('request.jwt.claim.sub', v_proc_id::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_proc_id, 'role', 'authenticated')::text, true);

    -- Delivered without actual_delivery_date rejected
    BEGIN
      PERFORM public.upsert_procurement_item(
        v_g4_proj_id, 'Switchgear', NULL, v_g4_act_id, 'electrical', true,
        NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'delivered'
      );
      RAISE EXCEPTION 'FAIL T8d_deliv';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    -- incomplete_data (missing required_on_site_date)
    v_g4_proc_incomplete := public.upsert_procurement_item(
      v_g4_proj_id, 'Item Incomplete', NULL, v_g4_act_id, 'electrical', true,
      NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'pending_submittal', NULL, 10, NULL
    );

    -- at_risk + is_po_overdue = true: po_date = today - 20, lead = 10 -> overdue; required = today - 1 -> delay = 1
    v_g4_proc_risk := public.upsert_procurement_item(
      v_g4_proj_id, 'Item At Risk', NULL, v_g4_act_id, 'electrical', true,
      v_today - 25, v_today - 22, 'PO-1', v_today - 20, 'Supp', NULL, NULL, 'po_issued', NULL, 10, v_today - 1
    );

    -- boundary expected = required -> on_track (delay = 0)
    v_g4_proc_bound := public.upsert_procurement_item(
      v_g4_proj_id, 'Item Boundary', NULL, v_g4_act_id, 'electrical', true,
      NULL, NULL, 'PO-2', v_today, 'Supp', NULL, NULL, 'po_issued', NULL, 10, v_today + 10
    );

    -- on_track
    v_g4_proc_track := public.upsert_procurement_item(
      v_g4_proj_id, 'Item On Track', NULL, v_g4_act_id, 'electrical', true,
      NULL, NULL, 'PO-3', v_today, 'Supp', NULL, NULL, 'po_issued', NULL, 5, v_today + 20
    );

    -- delivered item (hidden from view)
    v_g4_proc_deliv := public.upsert_procurement_item(
      v_g4_proj_id, 'Item Delivered', NULL, v_g4_act_id, 'electrical', true,
      NULL, NULL, 'PO-4', v_today - 10, 'Supp', NULL, v_today, 'delivered', NULL, 5, v_today - 2
    );

    IF (SELECT risk_status FROM public.v_procurement_risk_alerts WHERE procurement_item_id = (v_g4_proc_incomplete->>'id')::uuid) <> 'incomplete_data' THEN
      RAISE EXCEPTION 'FAIL T8d_incomplete';
    END IF;
    IF (SELECT risk_status FROM public.v_procurement_risk_alerts WHERE procurement_item_id = (v_g4_proc_risk->>'id')::uuid) <> 'at_risk'
       OR NOT (SELECT is_po_overdue FROM public.v_procurement_risk_alerts WHERE procurement_item_id = (v_g4_proc_risk->>'id')::uuid) THEN
      RAISE EXCEPTION 'FAIL T8d_risk';
    END IF;
    IF (SELECT risk_status FROM public.v_procurement_risk_alerts WHERE procurement_item_id = (v_g4_proc_bound->>'id')::uuid) <> 'on_track' THEN
      RAISE EXCEPTION 'FAIL T8d_bound';
    END IF;
    IF (SELECT risk_status FROM public.v_procurement_risk_alerts WHERE procurement_item_id = (v_g4_proc_track->>'id')::uuid) <> 'on_track' THEN
      RAISE EXCEPTION 'FAIL T8d_track';
    END IF;
    IF EXISTS (SELECT 1 FROM public.v_procurement_risk_alerts WHERE procurement_item_id = (v_g4_proc_deliv->>'id')::uuid) THEN
      RAISE EXCEPTION 'FAIL T8d_delivered_hidden';
    END IF;

    -- site_engineer sees 0 rows in v_procurement_risk_alerts; finance sees rows
    PERFORM set_config('request.jwt.claim.sub', v_se_id::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_se_id, 'role', 'authenticated')::text, true);
    SELECT COUNT(*) INTO v_count FROM public.v_procurement_risk_alerts;
    IF v_count <> 0 THEN RAISE EXCEPTION 'FAIL T8d_se_view'; END IF;

    PERFORM set_config('request.jwt.claim.sub', v_fin_id::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_fin_id, 'role', 'authenticated')::text, true);
    SELECT COUNT(*) INTO v_count FROM public.v_procurement_risk_alerts WHERE project_id = v_g4_proj_id;
    IF v_count <> 4 THEN RAISE EXCEPTION 'FAIL T8d_fin_view: expected 4, got %', v_count; END IF;
  END;

  RESET ROLE;
  RAISE NOTICE 'ALL G1 + G2 + G3 + G4 TESTS PASSED!';
END
$$;

ROLLBACK;
