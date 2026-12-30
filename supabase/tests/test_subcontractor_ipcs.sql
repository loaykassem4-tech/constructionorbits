-- ============================================================================
-- Transactional Test Suite — Phase 9B (Subcontractor Contracts, SVOs & IPCs)
-- Migration: 20261229000016_subcontractor_ipcs.sql
--
-- Runs strictly inside BEGIN ... ROLLBACK (zero persistent changes).
-- Self-seeding (auth.users, user_profiles, clients, projects, boq_items).
-- Uses SET LOCAL ROLE authenticated for RLS verification per role.
--
-- Note: True two-session concurrency is NOT covered by a single-transaction
-- test and should be verified separately on staging if needed.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_today date := app_private.riyadh_today();
  v_client_id uuid;
  v_p1 uuid := gen_random_uuid();
  v_boq_a uuid := gen_random_uuid();
  v_boq_b uuid := gen_random_uuid();
  v_boq_r1 uuid := gen_random_uuid();
  v_boq_r2 uuid := gen_random_uuid();
  v_boq_r3 uuid := gen_random_uuid();
  v_line_uid_a uuid;
  v_line_uid_b uuid;
  v_line_uid_r1 uuid;
  v_line_uid_r2 uuid;
  v_line_uid_r3 uuid;

  v_admin uuid := gen_random_uuid();
  v_pm1 uuid := gen_random_uuid();
  v_pm2 uuid := gen_random_uuid();
  v_to uuid := gen_random_uuid();
  v_fin uuid := gen_random_uuid();
  v_se uuid := gen_random_uuid();

  v_sc jsonb;
  v_sc_id uuid;
  v_line_a uuid;
  v_line_b uuid;
  v_ipc1 jsonb;
  v_ipc1_id uuid;
  v_ipc2 jsonb;
  v_ipc2_id uuid;
  v_ipc3 jsonb;
  v_ipc3_id uuid;

  v_sc_round jsonb;
  v_sc_round_id uuid;
  v_rl1 uuid;
  v_rl2 uuid;
  v_rl3 uuid;
  v_ipc_r jsonb;
  v_ipc_r_id uuid;

  v_sc_cap jsonb;
  v_sc_cap_id uuid;
  v_cl1 uuid;
  v_cl2 uuid;
  v_svo jsonb;
  v_svo_id uuid;

  v_sc_open jsonb;
  v_sc_open_id uuid;
  v_ol1 uuid;

  v_cnt bigint;
  v_amt numeric(14,2);
  v_amt_a numeric(14,2);
  v_amt_b numeric(14,2);
  v_failed boolean;
  v_err text;
BEGIN
  -- --------------------------------------------------------------------------
  -- 0. Seed synthetic users, client, project & BOQ items
  -- --------------------------------------------------------------------------
  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, created_at, updated_at) VALUES
    (v_admin, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p9b-admin-' || v_admin::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_pm1,   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p9b-pm1-'   || v_pm1::text   || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_pm2,   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p9b-pm2-'   || v_pm2::text   || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_to,    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p9b-to-'    || v_to::text    || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_fin,   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p9b-fin-'   || v_fin::text   || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_se,    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p9b-se-'    || v_se::text    || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now())
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_profiles (id, full_name, role, is_active) VALUES
    (v_admin, 'P9B Admin', 'admin', true),
    (v_pm1,   'P9B PM1',   'pm', true),
    (v_pm2,   'P9B PM2',   'pm', true),
    (v_to,    'P9B TO',    'tech_office', true),
    (v_fin,   'P9B Fin',   'finance', true),
    (v_se,    'P9B SE',    'site_engineer', true)
  ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name, role = EXCLUDED.role, is_active = EXCLUDED.is_active;

  INSERT INTO public.clients (name) VALUES ('P9B Test Client') RETURNING id INTO v_client_id;
  INSERT INTO public.projects (id, client_id, project_code, name, status)
  VALUES (v_p1, v_client_id, 'P9B-' || substr(v_p1::text, 1, 6), 'Phase 9B Project', 'active');

  INSERT INTO public.boq_items (id, project_id, item_code, specialty, version_number, title, description, unit, contract_qty, contract_unit_price, budget_unit_cost) VALUES
    (v_boq_a,  v_p1, 'SC-A',  'electrical', 1, 'BOQ A',  'Item A',  'm', 5000, 150, 120),
    (v_boq_b,  v_p1, 'SC-B',  'electrical', 1, 'BOQ B',  'Item B',  'm', 5000, 150, 120),
    (v_boq_r1, v_p1, 'SC-R1', 'electrical', 1, 'BOQ R1', 'Item R1', 'lot', 10, 50000, 40000),
    (v_boq_r2, v_p1, 'SC-R2', 'electrical', 1, 'BOQ R2', 'Item R2', 'lot', 10, 50000, 40000),
    (v_boq_r3, v_p1, 'SC-R3', 'electrical', 1, 'BOQ R3', 'Item R3', 'lot', 10, 50000, 40000);

  SELECT line_uid INTO v_line_uid_a  FROM public.boq_items WHERE id = v_boq_a;
  SELECT line_uid INTO v_line_uid_b  FROM public.boq_items WHERE id = v_boq_b;
  SELECT line_uid INTO v_line_uid_r1 FROM public.boq_items WHERE id = v_boq_r1;
  SELECT line_uid INTO v_line_uid_r2 FROM public.boq_items WHERE id = v_boq_r2;
  SELECT line_uid INTO v_line_uid_r3 FROM public.boq_items WHERE id = v_boq_r3;

  -- --------------------------------------------------------------------------
  -- 1. Main Math Test (advance 10%, retention 10%, vat 15%, advance paid 30,000)
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_to::text, 'role', 'authenticated')::text, true);

  v_sc := public.create_subcontractor_contract(
    v_p1, 'Alpha MEP Sub', '300999888700003', 'electrical',
    10, 10, 15,
    jsonb_build_array(
      jsonb_build_object('boq_line_uid', v_line_uid_a, 'description', 'Line A', 'unit', 'm', 'contract_qty', 1000, 'unit_rate_sar', 100),
      jsonb_build_object('boq_line_uid', v_line_uid_b, 'description', 'Line B', 'unit', 'm', 'contract_qty', 1000, 'unit_rate_sar', 100)
    )
  );
  v_sc_id := (v_sc->>'id')::uuid;
  IF (v_sc->>'contract_no') <> 'SC-0001' THEN
    RAISE EXCEPTION 'MAIN-SC-NO FAILED: expected SC-0001, got %', v_sc->>'contract_no';
  END IF;

  SELECT id INTO v_line_a FROM public.subcontractor_contract_lines WHERE contract_id = v_sc_id AND boq_line_uid = v_line_uid_a;
  SELECT id INTO v_line_b FROM public.subcontractor_contract_lines WHERE contract_id = v_sc_id AND boq_line_uid = v_line_uid_b;

  PERFORM public.submit_subcontractor_contract(v_sc_id, 'draft');

  -- PM1 approves contract
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm1::text, 'role', 'authenticated')::text, true);
  PERFORM public.approve_subcontractor_contract(v_sc_id, 'submitted');

  -- Finance records advance 30,000 ex-VAT (MUST NOT post actual_costs)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_fin::text, 'role', 'authenticated')::text, true);
  PERFORM public.record_subcontractor_advance(v_sc_id, v_today - 10, 30000, 'ADV-INV-001');
  SELECT COUNT(*) INTO v_cnt FROM public.actual_costs WHERE project_id = v_p1;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'ADVANCE-NO-COST FAILED: expected 0 actual_costs rows after advance, got %', v_cnt;
  END IF;

  -- Tech Office creates IPC #1: A=600, B=400, price_reduction=5000, contra_charge=1000 (reduces_cost=true)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_to::text, 'role', 'authenticated')::text, true);
  v_ipc1 := public.create_subcontractor_ipc(
    v_sc_id, v_today - 30, v_today - 1,
    jsonb_build_array(
      jsonb_build_object('contract_line_id', v_line_a, 'cumulative_qty', 600),
      jsonb_build_object('contract_line_id', v_line_b, 'cumulative_qty', 400)
    ),
    jsonb_build_array(
      jsonb_build_object('deduction_type', 'price_reduction', 'amount_sar', 5000, 'reason', 'Agreed reduction', 'reduces_cost', true),
      jsonb_build_object('deduction_type', 'contra_charge', 'amount_sar', 1000, 'reason', 'Site backcharge', 'reduces_cost', true)
    ),
    'SUB-TAX-001', v_today - 1
  );
  v_ipc1_id := (v_ipc1->>'id')::uuid;

  IF (v_ipc1->>'current_gross_sar')::numeric <> 100000.00
     OR (v_ipc1->>'advance_recovery_sar')::numeric <> 10000.00
     OR (v_ipc1->>'retention_deduction_sar')::numeric <> 9500.00
     OR (v_ipc1->>'vat_base_sar')::numeric <> 85000.00
     OR (v_ipc1->>'vat_sar')::numeric <> 12750.00
     OR (v_ipc1->>'net_payable_sar')::numeric <> 87250.00
     OR (v_ipc1->>'cost_posted_sar')::numeric <> 94000.00 THEN
    RAISE EXCEPTION 'MAIN-MATH FAILED: %', v_ipc1::text;
  END IF;

  -- Second open IPC blocked
  v_failed := false;
  BEGIN
    PERFORM public.create_subcontractor_ipc(
      v_sc_id, v_today, v_today + 1,
      jsonb_build_array(jsonb_build_object('contract_line_id', v_line_a, 'cumulative_qty', 650))
    );
  EXCEPTION WHEN OTHERS THEN v_failed := true; v_err := SQLERRM; END;
  IF NOT v_failed OR v_err NOT LIKE '%OPEN_IPC_EXISTS%' THEN
    RAISE EXCEPTION 'OPEN-IPC-BLOCK FAILED: expected OPEN_IPC_EXISTS, got %', COALESCE(v_err, 'none');
  END IF;

  PERFORM public.submit_subcontractor_ipc(v_ipc1_id, 'draft');

  -- Evidence gate: approve without measurement_sheet fails
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm1::text, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN
    PERFORM public.approve_subcontractor_ipc(v_ipc1_id, 'submitted', NULL);
  EXCEPTION WHEN OTHERS THEN v_failed := true; v_err := SQLERRM; END;
  IF NOT v_failed OR v_err NOT LIKE '%IPC_EVIDENCE_REQUIRED%' THEN
    RAISE EXCEPTION 'IPC-EVIDENCE FAILED: expected IPC_EVIDENCE_REQUIRED, got %', COALESCE(v_err, 'none');
  END IF;

  -- Attach ready measurement_sheet
  INSERT INTO public.attachments (project_id, entity_type, entity_id, category, storage_path, file_name, mime_type, file_size_bytes, uploaded_by, status)
  VALUES (v_p1, 'subcontractor_ipc', v_ipc1_id, 'measurement_sheet',
          v_p1::text || '/subcontractor_ipc/' || v_ipc1_id::text || '/' || gen_random_uuid()::text || '.pdf',
          'ms-ipc1.pdf', 'application/pdf', 1024, v_to, 'ready');

  -- Approve IPC #1 -> verify cost rows A = 56,400.00 / B = 37,600.00
  PERFORM public.approve_subcontractor_ipc(v_ipc1_id, 'submitted', NULL);

  SELECT amount INTO v_amt_a FROM public.actual_costs WHERE source_subcontractor_ipc_id = v_ipc1_id AND boq_item_id = v_boq_a AND reversal_of_id IS NULL;
  SELECT amount INTO v_amt_b FROM public.actual_costs WHERE source_subcontractor_ipc_id = v_ipc1_id AND boq_item_id = v_boq_b AND reversal_of_id IS NULL;
  IF v_amt_a <> 56400.00 OR v_amt_b <> 37600.00 THEN
    RAISE EXCEPTION 'MAIN-COST-ALLOC FAILED: expected 56400 / 37600, got % / %', v_amt_a, v_amt_b;
  END IF;

  -- --------------------------------------------------------------------------
  -- 2. Second IPC (A=800, B omitted/unchanged, no deductions -> 1 cost row)
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_to::text, 'role', 'authenticated')::text, true);
  v_ipc2 := public.create_subcontractor_ipc(
    v_sc_id, v_today, v_today + 10,
    jsonb_build_array(jsonb_build_object('contract_line_id', v_line_a, 'cumulative_qty', 800)),
    '[]'::jsonb, 'SUB-TAX-002', v_today + 10
  );
  v_ipc2_id := (v_ipc2->>'id')::uuid;

  IF (v_ipc2->>'current_gross_sar')::numeric <> 20000.00
     OR (v_ipc2->>'advance_recovery_sar')::numeric <> 2000.00
     OR (v_ipc2->>'retention_deduction_sar')::numeric <> 2000.00
     OR (v_ipc2->>'vat_sar')::numeric <> 2700.00
     OR (v_ipc2->>'net_payable_sar')::numeric <> 18700.00 THEN
    RAISE EXCEPTION 'SECOND-IPC-MATH FAILED: %', v_ipc2::text;
  END IF;

  PERFORM public.submit_subcontractor_ipc(v_ipc2_id, 'draft');
  INSERT INTO public.attachments (project_id, entity_type, entity_id, category, storage_path, file_name, mime_type, file_size_bytes, uploaded_by, status)
  VALUES (v_p1, 'subcontractor_ipc', v_ipc2_id, 'measurement_sheet',
          v_p1::text || '/subcontractor_ipc/' || v_ipc2_id::text || '/' || gen_random_uuid()::text || '.pdf',
          'ms-ipc2.pdf', 'application/pdf', 1024, v_to, 'ready');

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm1::text, 'role', 'authenticated')::text, true);
  PERFORM public.approve_subcontractor_ipc(v_ipc2_id, 'submitted', NULL);

  SELECT COUNT(*) INTO v_cnt FROM public.actual_costs WHERE source_subcontractor_ipc_id = v_ipc2_id AND reversal_of_id IS NULL;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'SECOND-IPC-ROWS FAILED: expected 1 cost row, got %', v_cnt;
  END IF;

  -- Void non-latest IPC #1 MUST FAIL
  v_failed := false;
  BEGIN
    PERFORM public.void_subcontractor_ipc(v_ipc1_id, 'approved', 'Bad try');
  EXCEPTION WHEN OTHERS THEN v_failed := true; v_err := SQLERRM; END;
  IF NOT v_failed OR v_err NOT LIKE '%NOT_LATEST_IPC%' THEN
    RAISE EXCEPTION 'VOID-NON-LATEST FAILED: expected NOT_LATEST_IPC, got %', COALESCE(v_err, 'none');
  END IF;

  -- Void latest unpaid IPC #2 -> nets to 0.00
  PERFORM public.void_subcontractor_ipc(v_ipc2_id, 'approved', 'Error in measurement');
  SELECT COALESCE(SUM(amount), 0) INTO v_amt FROM public.actual_costs WHERE source_subcontractor_ipc_id = v_ipc2_id;
  IF v_amt <> 0.00 THEN
    RAISE EXCEPTION 'VOID-REVERSAL FAILED: expected net 0.00, got %', v_amt;
  END IF;

  -- Mark IPC #1 paid, then void MUST FAIL
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_fin::text, 'role', 'authenticated')::text, true);
  PERFORM public.mark_subcontractor_ipc_paid(v_ipc1_id, 'approved', v_today, 'PAY-SC-001', 'SUB-TAX-001', v_today);

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm1::text, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN
    PERFORM public.void_subcontractor_ipc(v_ipc1_id, 'paid', 'Trying void paid');
  EXCEPTION WHEN OTHERS THEN v_failed := true; v_err := SQLERRM; END;
  IF NOT v_failed OR v_err NOT LIKE '%CANNOT_VOID_PAID_IPC%' THEN
    RAISE EXCEPTION 'VOID-PAID FAILED: expected CANNOT_VOID_PAID_IPC, got %', COALESCE(v_err, 'none');
  END IF;

  -- Retention release above held (held=9500) MUST FAIL
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_fin::text, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN
    PERFORM public.release_subcontractor_retention(v_sc_id, 9501, v_today, 'Too much');
  EXCEPTION WHEN OTHERS THEN v_failed := true; v_err := SQLERRM; END;
  IF NOT v_failed OR v_err NOT LIKE '%RETENTION_EXCEEDS_HELD%' THEN
    RAISE EXCEPTION 'RET-CAP FAILED: expected RETENTION_EXCEEDS_HELD, got %', COALESCE(v_err, 'none');
  END IF;
  PERFORM public.release_subcontractor_retention(v_sc_id, 5000, v_today, 'Partial release');

  -- --------------------------------------------------------------------------
  -- 3. Rounding Test: 33,333.33 / 33,333.33 / 33,333.34 with price_reduction 100
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
  v_sc_round := public.create_subcontractor_contract(
    v_p1, 'Rounding Sub', NULL, 'civil', 0, 0, 0,
    jsonb_build_array(
      jsonb_build_object('boq_line_uid', v_line_uid_r1, 'description', 'R1', 'unit', 'lot', 'contract_qty', 1, 'unit_rate_sar', 33333.33),
      jsonb_build_object('boq_line_uid', v_line_uid_r2, 'description', 'R2', 'unit', 'lot', 'contract_qty', 1, 'unit_rate_sar', 33333.33),
      jsonb_build_object('boq_line_uid', v_line_uid_r3, 'description', 'R3', 'unit', 'lot', 'contract_qty', 1, 'unit_rate_sar', 33333.34)
    )
  );
  v_sc_round_id := (v_sc_round->>'id')::uuid;
  SELECT id INTO v_rl1 FROM public.subcontractor_contract_lines WHERE contract_id = v_sc_round_id AND boq_line_uid = v_line_uid_r1;
  SELECT id INTO v_rl2 FROM public.subcontractor_contract_lines WHERE contract_id = v_sc_round_id AND boq_line_uid = v_line_uid_r2;
  SELECT id INTO v_rl3 FROM public.subcontractor_contract_lines WHERE contract_id = v_sc_round_id AND boq_line_uid = v_line_uid_r3;

  -- Admin self-approval exempt & audited
  PERFORM public.submit_subcontractor_contract(v_sc_round_id, 'draft');
  PERFORM public.approve_subcontractor_contract(v_sc_round_id, 'submitted');

  v_ipc_r := public.create_subcontractor_ipc(
    v_sc_round_id, v_today - 10, v_today,
    jsonb_build_array(
      jsonb_build_object('contract_line_id', v_rl1, 'cumulative_qty', 1),
      jsonb_build_object('contract_line_id', v_rl2, 'cumulative_qty', 1),
      jsonb_build_object('contract_line_id', v_rl3, 'cumulative_qty', 1)
    ),
    jsonb_build_array(
      jsonb_build_object('deduction_type', 'price_reduction', 'amount_sar', 100, 'reason', 'Rounding check', 'reduces_cost', true)
    )
  );
  v_ipc_r_id := (v_ipc_r->>'id')::uuid;
  PERFORM public.submit_subcontractor_ipc(v_ipc_r_id, 'draft');
  INSERT INTO public.attachments (project_id, entity_type, entity_id, category, storage_path, file_name, mime_type, file_size_bytes, uploaded_by, status)
  VALUES (v_p1, 'subcontractor_ipc', v_ipc_r_id, 'measurement_sheet',
          v_p1::text || '/subcontractor_ipc/' || v_ipc_r_id::text || '/' || gen_random_uuid()::text || '.pdf',
          'ms-r.pdf', 'application/pdf', 1024, v_admin, 'ready');
  PERFORM public.approve_subcontractor_ipc(v_ipc_r_id, 'submitted', NULL);

  SELECT COUNT(*) INTO v_cnt FROM public.actual_costs
  WHERE source_subcontractor_ipc_id = v_ipc_r_id AND reversal_of_id IS NULL AND amount = 33300.00;
  IF v_cnt <> 3 THEN
    RAISE EXCEPTION 'ROUNDING-TEST FAILED: expected 3 rows of 33300.00, got %', v_cnt;
  END IF;

  -- --------------------------------------------------------------------------
  -- 4. Advance Cap (paid 12,000 -> recoveries 10,000 then 2,000) +
  --    Two BOQ-sharing lines post ONE row + SVO overrun + Opening Balance lock
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
  v_sc_cap := public.create_subcontractor_contract(
    v_p1, 'Cap Sub', NULL, 'electrical', 10, 0, 0,
    jsonb_build_array(
      jsonb_build_object('boq_line_uid', v_line_uid_a, 'description', 'Part 1', 'unit', 'm', 'contract_qty', 1000, 'unit_rate_sar', 100),
      jsonb_build_object('boq_line_uid', v_line_uid_a, 'description', 'Part 2', 'unit', 'm', 'contract_qty', 1000, 'unit_rate_sar', 100)
    )
  );
  v_sc_cap_id := (v_sc_cap->>'id')::uuid;
  SELECT id INTO v_cl1 FROM public.subcontractor_contract_lines WHERE contract_id = v_sc_cap_id AND description = 'Part 1';
  SELECT id INTO v_cl2 FROM public.subcontractor_contract_lines WHERE contract_id = v_sc_cap_id AND description = 'Part 2';

  PERFORM public.submit_subcontractor_contract(v_sc_cap_id, 'draft');
  PERFORM public.approve_subcontractor_contract(v_sc_cap_id, 'submitted');
  PERFORM public.record_subcontractor_advance(v_sc_cap_id, v_today - 5, 12000);

  -- IPC with both lines sharing BOQ A (gross 100,000 -> recovery 10,000, 1 cost row!)
  v_ipc3 := public.create_subcontractor_ipc(
    v_sc_cap_id, v_today - 4, v_today - 2,
    jsonb_build_array(
      jsonb_build_object('contract_line_id', v_cl1, 'cumulative_qty', 500),
      jsonb_build_object('contract_line_id', v_cl2, 'cumulative_qty', 500)
    )
  );
  v_ipc3_id := (v_ipc3->>'id')::uuid;
  IF (v_ipc3->>'advance_recovery_sar')::numeric <> 10000.00 THEN
    RAISE EXCEPTION 'ADV-CAP-1 FAILED: expected 10000, got %', v_ipc3->>'advance_recovery_sar';
  END IF;
  PERFORM public.submit_subcontractor_ipc(v_ipc3_id, 'draft');
  INSERT INTO public.attachments (project_id, entity_type, entity_id, category, storage_path, file_name, mime_type, file_size_bytes, uploaded_by, status)
  VALUES (v_p1, 'subcontractor_ipc', v_ipc3_id, 'measurement_sheet',
          v_p1::text || '/subcontractor_ipc/' || v_ipc3_id::text || '/' || gen_random_uuid()::text || '.pdf',
          'ms-cap1.pdf', 'application/pdf', 1024, v_admin, 'ready');
  PERFORM public.approve_subcontractor_ipc(v_ipc3_id, 'submitted', NULL);

  SELECT COUNT(*) INTO v_cnt FROM public.actual_costs WHERE source_subcontractor_ipc_id = v_ipc3_id AND reversal_of_id IS NULL;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'BOQ-SHARE-GROUP FAILED: expected 1 grouped row, got %', v_cnt;
  END IF;

  -- Overrun without SVO blocked; passes after approved SVO
  v_failed := false;
  BEGIN
    PERFORM public.create_subcontractor_ipc(
      v_sc_cap_id, v_today - 1, v_today,
      jsonb_build_array(jsonb_build_object('contract_line_id', v_cl1, 'cumulative_qty', 1100))
    );
  EXCEPTION WHEN OTHERS THEN v_failed := true; v_err := SQLERRM; END;
  IF NOT v_failed OR v_err NOT LIKE '%CONTRACT_QTY_EXCEEDED%' THEN
    RAISE EXCEPTION 'SVO-OVERRUN-BLOCK FAILED: expected CONTRACT_QTY_EXCEEDED, got %', COALESCE(v_err, 'none');
  END IF;

  v_svo := public.create_subcontract_variation(
    v_sc_cap_id, 'Extra qty needed',
    jsonb_build_array(jsonb_build_object('contract_line_id', v_cl1, 'qty_delta', 200))
  );
  v_svo_id := (v_svo->>'id')::uuid;
  PERFORM public.submit_subcontract_variation(v_svo_id, 'draft');
  INSERT INTO public.attachments (project_id, entity_type, entity_id, category, storage_path, file_name, mime_type, file_size_bytes, uploaded_by, status)
  VALUES (v_p1, 'subcontract_variation', v_svo_id, 'approval',
          v_p1::text || '/subcontract_variation/' || v_svo_id::text || '/' || gen_random_uuid()::text || '.pdf',
          'svo-app.pdf', 'application/pdf', 1024, v_admin, 'ready');
  PERFORM public.approve_subcontract_variation(v_svo_id, 'submitted');

  -- Now 1100 passes AND recovery is capped to remaining 2,000!
  v_ipc3 := public.create_subcontractor_ipc(
    v_sc_cap_id, v_today - 1, v_today,
    jsonb_build_array(jsonb_build_object('contract_line_id', v_cl1, 'cumulative_qty', 1100))
  );
  IF (v_ipc3->>'advance_recovery_sar')::numeric <> 2000.00 THEN
    RAISE EXCEPTION 'ADV-CAP-2 FAILED: expected capped recovery 2000.00, got %', v_ipc3->>'advance_recovery_sar';
  END IF;

  -- Opening Balance lock & zero cost
  v_sc_open := public.create_subcontractor_contract(
    v_p1, 'Running Sub', NULL, 'civil', 10, 10, 0,
    jsonb_build_array(jsonb_build_object('boq_line_uid', v_line_uid_a, 'description', 'Running Line', 'unit', 'm', 'contract_qty', 1000, 'unit_rate_sar', 100))
  );
  v_sc_open_id := (v_sc_open->>'id')::uuid;
  SELECT id INTO v_ol1 FROM public.subcontractor_contract_lines WHERE contract_id = v_sc_open_id;
  PERFORM public.set_subcontract_opening_balances(
    v_sc_open_id, v_today - 30, 10000, 5000, 2000,
    jsonb_build_array(jsonb_build_object('contract_line_id', v_ol1, 'opening_certified_qty', 200))
  );
  PERFORM public.approve_subcontract_opening_balances(v_sc_open_id);
  v_failed := false;
  BEGIN
    PERFORM public.set_subcontract_opening_balances(v_sc_open_id, v_today - 20, 10000, 5000, 2000, '[]'::jsonb);
  EXCEPTION WHEN OTHERS THEN v_failed := true; v_err := SQLERRM; END;
  IF NOT v_failed OR v_err NOT LIKE '%OPENING_BALANCE_LOCKED%' THEN
    RAISE EXCEPTION 'OPENING-LOCK FAILED: expected OPENING_BALANCE_LOCKED, got %', COALESCE(v_err, 'none');
  END IF;

  -- --------------------------------------------------------------------------
  -- 5. RLS Verification under SET LOCAL ROLE authenticated: site_engineer = 0 rows
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_se::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  SELECT COUNT(*) INTO v_cnt FROM public.subcontractor_contracts;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'RLS-SE-CONTRACTS FAILED: got %', v_cnt; END IF;
  SELECT COUNT(*) INTO v_cnt FROM public.subcontractor_ipcs;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'RLS-SE-IPCS FAILED: got %', v_cnt; END IF;
  SELECT COUNT(*) INTO v_cnt FROM public.v_subcontractor_vs_client_ipc_comparison;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'RLS-SE-COMP FAILED: got %', v_cnt; END IF;

  IF app_private.can_view_entity_attachment('subcontractor_ipc', v_ipc1_id) THEN
    RAISE EXCEPTION 'RLS-SE-ATT FAILED: site_engineer must NOT view subcontractor_ipc attachments';
  END IF;

  RESET ROLE;

  -- Manual actual_costs entry still works after migration
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_fin::text, 'role', 'authenticated')::text, true);
  PERFORM public.record_actual_cost(
    v_p1, v_boq_a, v_today, 'material', 123.45, 'Manual post-9B check', 'MAN-9B-01', true, true, gen_random_uuid()
  );

  RAISE NOTICE 'ALL PHASE 9B-DB TESTS PASSED SUCCESSFULLY!';
END
$$;

ROLLBACK;
