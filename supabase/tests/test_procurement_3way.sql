-- ============================================================================
-- Transactional Test Suite — Phase 9A (3-Way Matching: PO -> GRN -> Invoice)
-- Migration: 20261229000015_procurement_3way.sql
--
-- Runs strictly inside BEGIN ... ROLLBACK (zero persistent changes).
-- Self-seeding (auth.users, user_profiles, clients, projects, boq_items).
-- Designed to pass on the first run in Supabase SQL Editor.
--
-- Covers:
--   - PO creation, atomic PO-0001, cost_category (Amendment B), self-approval
--   - GRN creation, site_engineer zero-SAR scoping, Amendment D attachments,
--     evidence gate, over-delivery block, PO receive status derivation, cancel guard
--   - Negative Tests 1, 2, 3, 4, 5, 7, 8
--   - Amendment A: per-(source, boq_item_id, category) posting + exact net sum
--   - Amendment C: manual duplicate guard + acknowledged approval
--   - Void & negative reversal rows summing to 0.00; paid void blocked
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

  v_admin uuid := gen_random_uuid();
  v_pm1 uuid := gen_random_uuid();
  v_pm2 uuid := gen_random_uuid();
  v_proc uuid := gen_random_uuid();
  v_fin uuid := gen_random_uuid();
  v_se_assigned uuid := gen_random_uuid();
  v_se_unassigned uuid := gen_random_uuid();

  v_po jsonb;
  v_po_id uuid;
  v_po2 jsonb;
  v_po_line_mat uuid;
  v_po_line_eqp uuid;
  v_po_line_exp uuid;

  v_grn jsonb;
  v_grn_id uuid;
  v_grn2 jsonb;
  v_grn2_id uuid;

  v_inv1 jsonb;
  v_inv1_id uuid;
  v_inv2 jsonb;
  v_inv2_id uuid;
  v_inv3 jsonb;
  v_inv3_id uuid;
  v_inv4 jsonb;
  v_inv4_id uuid;

  v_cnt bigint;
  v_sum numeric(14,2);
  v_failed boolean;
  v_err text;
  v_can_view boolean;
BEGIN
  -- --------------------------------------------------------------------------
  -- 0. Seed synthetic auth.users, user_profiles, client, projects, assignments, BOQ
  -- --------------------------------------------------------------------------
  INSERT INTO auth.users (
    id, instance_id, aud, role, email, encrypted_password, created_at, updated_at
  ) VALUES
    (v_admin, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p9a-admin-' || v_admin::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_pm1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p9a-pm1-' || v_pm1::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_pm2, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p9a-pm2-' || v_pm2::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_proc, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p9a-proc-' || v_proc::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_fin, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p9a-fin-' || v_fin::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_se_assigned, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p9a-se1-' || v_se_assigned::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_se_unassigned, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p9a-se2-' || v_se_unassigned::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now())
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_profiles (id, full_name, role, is_active) VALUES
    (v_admin, 'P9A Admin', 'admin', true),
    (v_pm1, 'P9A PM1', 'pm', true),
    (v_pm2, 'P9A PM2', 'pm', true),
    (v_proc, 'P9A Procurement', 'procurement', true),
    (v_fin, 'P9A Finance', 'finance', true),
    (v_se_assigned, 'P9A SE Assigned', 'site_engineer', true),
    (v_se_unassigned, 'P9A SE Unassigned', 'site_engineer', true)
  ON CONFLICT (id) DO UPDATE SET
    full_name = EXCLUDED.full_name,
    role = EXCLUDED.role,
    is_active = EXCLUDED.is_active;

  INSERT INTO public.clients (name)
  VALUES ('P9A Test Client')
  RETURNING id INTO v_client_id;

  INSERT INTO public.projects (id, client_id, project_code, name, status) VALUES
    (v_p1, v_client_id, 'P9A-T1-' || substr(v_p1::text, 1, 6), 'Phase 9A Project 1', 'active'),
    (v_p2, v_client_id, 'P9A-T2-' || substr(v_p2::text, 1, 6), 'Phase 9A Project 2', 'active');

  INSERT INTO public.user_project_assignments (user_id, project_id, assigned_from, assigned_to, updated_by)
  VALUES (v_se_assigned, v_p1, v_today - 1, NULL, v_admin);

  INSERT INTO public.boq_items (
    id, project_id, item_code, specialty, version_number, title, description,
    unit, contract_qty, contract_unit_price, budget_unit_cost
  ) VALUES
    (v_boq1, v_p1, 'E-01', 'electrical', 1, 'Main Cables P1', 'Electrical cables P1', 'm', 1000, 150, 120),
    (v_boq2, v_p2, 'E-02', 'electrical', 1, 'Main Cables P2', 'Electrical cables P2', 'm', 1000, 150, 120);

  -- --------------------------------------------------------------------------
  -- 1. Purchase Order: Create, Cross-project BOQ block, Submit, Self-Approval block
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm1::text, 'role', 'authenticated')::text, true);

  -- Cross-project BOQ item rejected
  v_failed := false;
  BEGIN
    PERFORM public.create_purchase_order(
      v_p1, 'Al-Futtaim Supplies', '300123456700003', 'exclusive_15',
      jsonb_build_array(jsonb_build_object(
        'boq_item_id', v_boq2, 'cost_category', 'material',
        'description', 'Bad BOQ', 'unit', 'm', 'ordered_qty', 10, 'unit_price_sar', 100
      ))
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := true; v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%PROJECT_MISMATCH%' THEN
    RAISE EXCEPTION 'TEST PO-CROSS-BOQ FAILED: expected PROJECT_MISMATCH, got %', COALESCE(v_err, 'none');
  END IF;

  -- Valid multi-line PO (BOQ1 material, BOQ1 equipment, NULL BOQ direct_expense)
  v_po := public.create_purchase_order(
    v_p1, 'Al-Futtaim Supplies', '300123456700003', 'exclusive_15',
    jsonb_build_array(
      jsonb_build_object('boq_item_id', v_boq1, 'cost_category', 'material', 'description', 'Armored Cable 4x16', 'unit', 'm', 'ordered_qty', 100, 'unit_price_sar', 100),
      jsonb_build_object('boq_item_id', v_boq1, 'cost_category', 'equipment', 'description', 'Cable Pulling Winch Rental', 'unit', 'day', 'ordered_qty', 10, 'unit_price_sar', 200),
      jsonb_build_object('boq_item_id', NULL, 'cost_category', 'direct_expense', 'description', 'Site Delivery Crane Fee', 'unit', 'trip', 'ordered_qty', 5, 'unit_price_sar', 300)
    )
  );
  v_po_id := (v_po->>'id')::uuid;

  IF (v_po->>'po_number') <> 'PO-0001' THEN
    RAISE EXCEPTION 'TEST PO-NUM FAILED: expected PO-0001, got %', v_po->>'po_number';
  END IF;
  -- Subtotal = 100*100 + 10*200 + 5*300 = 10000 + 2000 + 1500 = 13500; VAT = 2025; Total = 15525
  IF (v_po->>'subtotal_sar')::numeric <> 13500.00 OR (v_po->>'vat_sar')::numeric <> 2025.00 OR (v_po->>'total_sar')::numeric <> 15525.00 THEN
    RAISE EXCEPTION 'TEST PO-MATH FAILED: got sub=%, vat=%, tot=%', v_po->>'subtotal_sar', v_po->>'vat_sar', v_po->>'total_sar';
  END IF;

  SELECT id INTO v_po_line_mat FROM public.purchase_order_lines WHERE po_id = v_po_id AND cost_category = 'material';
  SELECT id INTO v_po_line_eqp FROM public.purchase_order_lines WHERE po_id = v_po_id AND cost_category = 'equipment';
  SELECT id INTO v_po_line_exp FROM public.purchase_order_lines WHERE po_id = v_po_id AND cost_category = 'direct_expense';

  PERFORM public.submit_purchase_order(v_po_id, 'draft');

  -- Negative Test 8 (PO): PM1 cannot self-approve own PO
  v_failed := false;
  BEGIN
    PERFORM public.approve_purchase_order(v_po_id, 'pending_approval');
  EXCEPTION WHEN OTHERS THEN
    v_failed := true; v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%SELF_APPROVAL_FORBIDDEN%' THEN
    RAISE EXCEPTION 'TEST 8-PO FAILED: expected SELF_APPROVAL_FORBIDDEN, got %', COALESCE(v_err, 'none');
  END IF;

  -- PM2 approves PO -> issued
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm2::text, 'role', 'authenticated')::text, true);
  v_po := public.approve_purchase_order(v_po_id, 'pending_approval');
  IF (v_po->>'status') <> 'issued' THEN
    RAISE EXCEPTION 'TEST PO-APPROVE FAILED: expected issued, got %', v_po->>'status';
  END IF;

  -- Admin self-approval exempt & audited
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
  v_po2 := public.create_purchase_order(
    v_p1, 'Second Supplier', NULL, 'exempt_0',
    jsonb_build_array(jsonb_build_object('boq_item_id', v_boq1, 'cost_category', 'material', 'description', 'Conduit', 'unit', 'm', 'ordered_qty', 50, 'unit_price_sar', 20))
  );
  PERFORM public.submit_purchase_order((v_po2->>'id')::uuid, 'draft');
  PERFORM public.approve_purchase_order((v_po2->>'id')::uuid, 'pending_approval');

  -- --------------------------------------------------------------------------
  -- 2. Negative Test 7 + Amendment D: site_engineer Zero-SAR Scoping & GRN
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_se_assigned::text, 'role', 'authenticated')::text, true);

  -- get_assigned_po_lines_for_grn returns p1 lines (3 + 1 = 4) and 0 for unassigned p2
  SELECT COUNT(*) INTO v_cnt FROM public.get_assigned_po_lines_for_grn(v_p1);
  IF v_cnt <> 4 THEN
    RAISE EXCEPTION 'TEST 7-GRN-HELPER FAILED: expected 4 lines on p1, got %', v_cnt;
  END IF;

  SELECT COUNT(*) INTO v_cnt FROM public.get_assigned_po_lines_for_grn(v_p2);
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'TEST 7-GRN-UNASSIGNED FAILED: expected 0 lines on p2, got %', v_cnt;
  END IF;

  -- Unassigned project GRN creation denied
  v_failed := false;
  BEGIN
    PERFORM public.create_grn(
      v_p2, v_po_id, v_today,
      jsonb_build_array(jsonb_build_object('po_line_id', v_po_line_mat, 'received_qty', 10, 'accepted_qty', 10, 'rejected_qty', 0))
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := true; v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%NOT_ASSIGNED%' THEN
    RAISE EXCEPTION 'TEST 7-GRN-CREATE-P2 FAILED: expected NOT_ASSIGNED, got %', COALESCE(v_err, 'none');
  END IF;

  -- Assigned SE creates GRN-0001 on p1 (partial receipt: 60 of 100 mat, 10 of 10 eqp, 5 of 5 exp)
  v_grn := public.create_grn(
    v_p1, v_po_id, v_today,
    jsonb_build_array(
      jsonb_build_object('po_line_id', v_po_line_mat, 'received_qty', 65, 'accepted_qty', 60, 'rejected_qty', 5, 'rejection_reason', 'Damaged drum'),
      jsonb_build_object('po_line_id', v_po_line_eqp, 'received_qty', 10, 'accepted_qty', 10, 'rejected_qty', 0),
      jsonb_build_object('po_line_id', v_po_line_exp, 'received_qty', 5, 'accepted_qty', 5, 'rejected_qty', 0)
    ),
    'DN-001', 'Partial delivery'
  );
  v_grn_id := (v_grn->>'id')::uuid;
  IF (v_grn->>'grn_number') <> 'GRN-0001' THEN
    RAISE EXCEPTION 'TEST GRN-NUM FAILED: expected GRN-0001, got %', v_grn->>'grn_number';
  END IF;

  -- Amendment D: site_engineer CANNOT upload 'invoice' OR 'approval' on GRN
  v_failed := false;
  BEGIN
    PERFORM public.create_attachment_intent('grn', v_grn_id, 'invoice', 'inv.pdf', 'application/pdf', 1024);
  EXCEPTION WHEN OTHERS THEN
    v_failed := true; v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%INVALID_CATEGORY_FOR_ENTITY%' THEN
    RAISE EXCEPTION 'TEST AMEND-D-INV-SE FAILED: expected INVALID_CATEGORY_FOR_ENTITY, got %', COALESCE(v_err, 'none');
  END IF;

  v_failed := false;
  BEGIN
    PERFORM public.create_attachment_intent('grn', v_grn_id, 'approval', 'app.pdf', 'application/pdf', 1024);
  EXCEPTION WHEN OTHERS THEN
    v_failed := true; v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%FORBIDDEN%' THEN
    RAISE EXCEPTION 'TEST AMEND-D-APP-SE FAILED: expected FORBIDDEN, got %', COALESCE(v_err, 'none');
  END IF;

  -- Amendment D: even admin CANNOT upload 'invoice' on GRN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN
    PERFORM public.create_attachment_intent('grn', v_grn_id, 'invoice', 'inv.pdf', 'application/pdf', 1024);
  EXCEPTION WHEN OTHERS THEN
    v_failed := true; v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%INVALID_CATEGORY_FOR_ENTITY%' THEN
    RAISE EXCEPTION 'TEST AMEND-D-INV-ADMIN FAILED: expected INVALID_CATEGORY_FOR_ENTITY, got %', COALESCE(v_err, 'none');
  END IF;

  -- Switch back to SE: confirm GRN without delivery_note fails with GRN_EVIDENCE_REQUIRED
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_se_assigned::text, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN
    PERFORM public.confirm_grn(v_grn_id, 'draft');
  EXCEPTION WHEN OTHERS THEN
    v_failed := true; v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%GRN_EVIDENCE_REQUIRED%' THEN
    RAISE EXCEPTION 'TEST GRN-EVIDENCE FAILED: expected GRN_EVIDENCE_REQUIRED, got %', COALESCE(v_err, 'none');
  END IF;

  -- Verify site_engineer cannot view PO attachments even on assigned project p1
  v_can_view := app_private.can_view_attachment_row('purchase_order', v_po_id, 'general');
  IF v_can_view THEN
    RAISE EXCEPTION 'TEST 7-ATT-PO FAILED: site_engineer must NOT view purchase_order attachments';
  END IF;

  -- Verify site_engineer CAN view grn delivery_note, CANNOT view grn approval
  IF NOT app_private.can_view_attachment_row('grn', v_grn_id, 'delivery_note') THEN
    RAISE EXCEPTION 'TEST 7-ATT-GRN-DN FAILED: site_engineer should view grn delivery_note on assigned project';
  END IF;
  IF app_private.can_view_attachment_row('grn', v_grn_id, 'approval') THEN
    RAISE EXCEPTION 'TEST AMEND-D-VIEW-APP FAILED: site_engineer must NOT view grn approval';
  END IF;

  -- Insert ready delivery_note attachment and confirm GRN
  INSERT INTO public.attachments (
    project_id, entity_type, entity_id, category, storage_path, file_name,
    mime_type, file_size_bytes, uploaded_by, status
  ) VALUES (
    v_p1, 'grn', v_grn_id, 'delivery_note',
    v_p1::text || '/grn/' || v_grn_id::text || '/' || gen_random_uuid()::text || '.pdf',
    'dn-001.pdf', 'application/pdf', 2048, v_se_assigned, 'ready'
  );

  v_grn := public.confirm_grn(v_grn_id, 'draft');
  IF (v_grn->>'status') <> 'confirmed' THEN
    RAISE EXCEPTION 'TEST GRN-CONFIRM FAILED: expected confirmed, got %', v_grn->>'status';
  END IF;

  -- PO status derived to partially_received
  IF (SELECT status FROM public.purchase_orders WHERE id = v_po_id) <> 'partially_received' THEN
    RAISE EXCEPTION 'TEST PO-PARTIAL FAILED: expected partially_received';
  END IF;

  -- Over-delivery blocked (ordered 100, accepted 60, trying 41)
  v_failed := false;
  BEGIN
    PERFORM public.create_grn(
      v_p1, v_po_id, v_today,
      jsonb_build_array(jsonb_build_object('po_line_id', v_po_line_mat, 'received_qty', 41, 'accepted_qty', 41, 'rejected_qty', 0))
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := true; v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%OVER_DELIVERY_BLOCKED%' THEN
    RAISE EXCEPTION 'TEST OVER-DELIVERY FAILED: expected OVER_DELIVERY_BLOCKED, got %', COALESCE(v_err, 'none');
  END IF;

  -- PO with confirmed GRNs cannot be cancelled
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm2::text, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN
    PERFORM public.close_or_cancel_purchase_order(v_po_id, 'partially_received', 'cancel', 'Trying cancel');
  EXCEPTION WHEN OTHERS THEN
    v_failed := true; v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%PO_HAS_CONFIRMED_GRNS%' THEN
    RAISE EXCEPTION 'TEST PO-CANCEL-WITH-GRN FAILED: expected PO_HAS_CONFIRMED_GRNS, got %', COALESCE(v_err, 'none');
  END IF;

  -- --------------------------------------------------------------------------
  -- 3. Negative Test 3 (VAT-inclusive Invoice vs VAT-exclusive PO) +
  --    Negative Test 4 (Duplicate Invoice) + Negative Test 8 (Self-Approval) +
  --    Amendment C (Manual Duplicate Guard) + Amendment A (Multi-line Cost Posting)
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_fin::text, 'role', 'authenticated')::text, true);

  -- Invoice 1: inclusive_15 against exclusive_15 PO (115 / 1.15 = 100 net, 230 / 1.15 = 200 net, 345 / 1.15 = 300 net)
  -- Quantities: 40 mat (4000 net), 10 eqp (2000 net), 5 exp (1500 net) -> net subtotal = 7500.00
  v_inv1 := public.create_supplier_invoice(
    v_p1, v_po_id, 'INV-2026-001', v_today, v_today + 30, 'inclusive_15',
    jsonb_build_array(
      jsonb_build_object('po_line_id', v_po_line_mat, 'invoiced_qty', 40, 'invoiced_unit_price_sar', 115),
      jsonb_build_object('po_line_id', v_po_line_eqp, 'invoiced_qty', 10, 'invoiced_unit_price_sar', 230),
      jsonb_build_object('po_line_id', v_po_line_exp, 'invoiced_qty', 5, 'invoiced_unit_price_sar', 345)
    )
  );
  v_inv1_id := (v_inv1->>'id')::uuid;

  IF (v_inv1->>'subtotal_sar')::numeric <> 7500.00 THEN
    RAISE EXCEPTION 'TEST 3-VAT-SUBTOTAL FAILED: expected 7500.00, got %', v_inv1->>'subtotal_sar';
  END IF;

  -- Negative Test 4: Duplicate supplier invoice number rejected
  v_failed := false;
  BEGIN
    PERFORM public.create_supplier_invoice(
      v_p1, v_po_id, '  inv-2026-001 ', v_today, v_today + 30, 'exclusive_15',
      jsonb_build_array(jsonb_build_object('po_line_id', v_po_line_mat, 'invoiced_qty', 5, 'invoiced_unit_price_sar', 100))
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := true; v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%DUPLICATE_SUPPLIER_INVOICE%' THEN
    RAISE EXCEPTION 'TEST 4-DUP-INV FAILED: expected DUPLICATE_SUPPLIER_INVOICE, got %', COALESCE(v_err, 'none');
  END IF;

  -- Submit Invoice 1 -> matched with VAT mode warning
  v_inv1 := public.submit_supplier_invoice(v_inv1_id, 'draft');
  IF (v_inv1->>'match_status') <> 'matched' OR (v_inv1->>'has_vat_mode_warning')::boolean <> true THEN
    RAISE EXCEPTION 'TEST 3-VAT-MATCH FAILED: expected matched + vat_mode_warning, got % / %',
      v_inv1->>'match_status', v_inv1->>'has_vat_mode_warning';
  END IF;

  -- Evidence gate: approve without invoice attachment fails
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm1::text, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN
    PERFORM public.approve_supplier_invoice(v_inv1_id, 'submitted', NULL);
  EXCEPTION WHEN OTHERS THEN
    v_failed := true; v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%INVOICE_EVIDENCE_REQUIRED%' THEN
    RAISE EXCEPTION 'TEST INV-EVIDENCE FAILED: expected INVOICE_EVIDENCE_REQUIRED, got %', COALESCE(v_err, 'none');
  END IF;

  -- Attach ready invoice document
  INSERT INTO public.attachments (
    project_id, entity_type, entity_id, category, storage_path, file_name,
    mime_type, file_size_bytes, uploaded_by, status
  ) VALUES (
    v_p1, 'supplier_invoice', v_inv1_id, 'invoice',
    v_p1::text || '/supplier_invoice/' || v_inv1_id::text || '/' || gen_random_uuid()::text || '.pdf',
    'inv-001.pdf', 'application/pdf', 2048, v_fin, 'ready'
  );

  -- Amendment C: Seed a manual actual_cost with same amount (7500.00) within 60 days -> blocks until ack reason
  INSERT INTO public.actual_costs (
    project_id, boq_item_id, cost_date, category, description, amount,
    reference_no, is_accrued, is_installed, status, created_by, approved_by
  ) VALUES (
    v_p1, v_boq1, v_today - 5, 'material', 'Manual entry same amount', 7500.00,
    'MAN-TEST-001', true, true, 'approved', v_fin, v_fin
  );

  v_failed := false;
  BEGIN
    PERFORM public.approve_supplier_invoice(v_inv1_id, 'submitted', NULL);
  EXCEPTION WHEN OTHERS THEN
    v_failed := true; v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%MANUAL_DUPLICATE_SUSPECTED%' THEN
    RAISE EXCEPTION 'TEST AMEND-C FAILED: expected MANUAL_DUPLICATE_SUSPECTED, got %', COALESCE(v_err, 'none');
  END IF;

  -- Approve WITH duplicate ack reason -> succeeds and posts 3 actual_costs rows
  v_inv1 := public.approve_supplier_invoice(v_inv1_id, 'submitted', 'Verified distinct delivery from manual entry');
  IF (v_inv1->>'status') <> 'approved' OR (v_inv1->>'duplicate_ack_reason') IS NULL THEN
    RAISE EXCEPTION 'TEST AMEND-C-ACK FAILED: expected approved with ack reason';
  END IF;

  -- Amendment A assertion: 3 distinct rows (boq1/material, boq1/equipment, NULL/direct_expense), exact net sum = 7500.00
  SELECT COUNT(*), COALESCE(SUM(amount), 0)
  INTO v_cnt, v_sum
  FROM public.actual_costs
  WHERE source_supplier_invoice_id = v_inv1_id AND is_reversal = false;

  IF v_cnt <> 3 OR v_sum <> 7500.00 THEN
    RAISE EXCEPTION 'TEST AMEND-A FAILED: expected 3 rows summing to 7500.00, got % rows summing to %', v_cnt, v_sum;
  END IF;

  -- Negative Test 5: Double-approve rejected
  v_failed := false;
  BEGIN
    PERFORM public.approve_supplier_invoice(v_inv1_id, 'submitted', NULL);
  EXCEPTION WHEN OTHERS THEN
    v_failed := true; v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%STALE_STATE%' THEN
    RAISE EXCEPTION 'TEST 5-DOUBLE-APPROVE FAILED: expected STALE_STATE, got %', COALESCE(v_err, 'none');
  END IF;

  -- GRN cancel guard: cannot cancel GRN-0001 because 40 mat is already invoiced
  v_failed := false;
  BEGIN
    PERFORM public.cancel_grn(v_grn_id, 'confirmed', 'Trying cancel after invoice');
  EXCEPTION WHEN OTHERS THEN
    v_failed := true; v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%GRN_CANCEL_BELOW_INVOICED%' THEN
    RAISE EXCEPTION 'TEST GRN-CANCEL-GUARD FAILED: expected GRN_CANCEL_BELOW_INVOICED, got %', COALESCE(v_err, 'none');
  END IF;

  -- --------------------------------------------------------------------------
  -- 4. Negative Test 1 (Already-invoiced qty blocked) &
  --    Negative Test 2 (Two concurrent approvals competing for remaining 20 qty) &
  --    Negative Test 8 (Creator self-approval denied on invoice)
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);

  -- Remaining uninvoiced accepted qty for material = 60 - 40 = 20.
  -- Create TWO submitted invoices, each for 20 qty (both match at submit time!)
  v_inv2 := public.create_supplier_invoice(
    v_p1, v_po_id, 'INV-2026-002', v_today, v_today + 30, 'exclusive_15',
    jsonb_build_array(jsonb_build_object('po_line_id', v_po_line_mat, 'invoiced_qty', 20, 'invoiced_unit_price_sar', 100))
  );
  v_inv2_id := (v_inv2->>'id')::uuid;
  PERFORM public.submit_supplier_invoice(v_inv2_id, 'draft');

  v_inv3 := public.create_supplier_invoice(
    v_p1, v_po_id, 'INV-2026-003', v_today, v_today + 30, 'exclusive_15',
    jsonb_build_array(jsonb_build_object('po_line_id', v_po_line_mat, 'invoiced_qty', 20, 'invoiced_unit_price_sar', 100))
  );
  v_inv3_id := (v_inv3->>'id')::uuid;
  PERFORM public.submit_supplier_invoice(v_inv3_id, 'draft');

  -- Attach invoice docs to both
  INSERT INTO public.attachments (
    project_id, entity_type, entity_id, category, storage_path, file_name,
    mime_type, file_size_bytes, uploaded_by, status
  ) VALUES
    (v_p1, 'supplier_invoice', v_inv2_id, 'invoice', v_p1::text || '/supplier_invoice/' || v_inv2_id::text || '/' || gen_random_uuid()::text || '.pdf', 'inv2.pdf', 'application/pdf', 1024, v_admin, 'ready'),
    (v_p1, 'supplier_invoice', v_inv3_id, 'invoice', v_p1::text || '/supplier_invoice/' || v_inv3_id::text || '/' || gen_random_uuid()::text || '.pdf', 'inv3.pdf', 'application/pdf', 1024, v_admin, 'ready');

  -- Negative Test 8 (Invoice): admin created inv2 -> cannot self-approve
  v_failed := false;
  BEGIN
    PERFORM public.approve_supplier_invoice(v_inv2_id, 'submitted', NULL);
  EXCEPTION WHEN OTHERS THEN
    v_failed := true; v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%SELF_APPROVAL_FORBIDDEN%' THEN
    RAISE EXCEPTION 'TEST 8-INV FAILED: expected SELF_APPROVAL_FORBIDDEN, got %', COALESCE(v_err, 'none');
  END IF;

  -- PM1 approves inv2 -> consumes remaining 20 qty
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm1::text, 'role', 'authenticated')::text, true);
  PERFORM public.approve_supplier_invoice(v_inv2_id, 'submitted', NULL);

  -- Negative Test 1 & 2: PM1 attempts to approve inv3 -> re-evaluates under PO line lock -> MATCH_VARIANCE_BLOCKED!
  v_failed := false;
  BEGIN
    PERFORM public.approve_supplier_invoice(v_inv3_id, 'submitted', NULL);
  EXCEPTION WHEN OTHERS THEN
    v_failed := true; v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%MATCH_VARIANCE_BLOCKED%' THEN
    RAISE EXCEPTION 'TEST 1/2-CONCURRENT-QTY FAILED: expected MATCH_VARIANCE_BLOCKED, got %', COALESCE(v_err, 'none');
  END IF;

  -- PM1 cannot override quantity variance (admin only)
  v_failed := false;
  BEGIN
    PERFORM public.override_supplier_invoice_variance(v_inv3_id, 'submitted', 'PM trying qty override');
  EXCEPTION WHEN OTHERS THEN
    v_failed := true; v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%ADMIN_ONLY_QTY_OVERRIDE%' THEN
    RAISE EXCEPTION 'TEST QTY-OVERRIDE-ADMIN-ONLY FAILED: expected ADMIN_ONLY_QTY_OVERRIDE, got %', COALESCE(v_err, 'none');
  END IF;

  -- --------------------------------------------------------------------------
  -- 5. Void Approved Unpaid Invoice -> Exact Reversal; Paid Invoice Void Blocked
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);

  -- Void inv1 (unpaid approved) -> inserts 3 negative reversals, net sum = 0.00
  PERFORM public.void_supplier_invoice(v_inv1_id, 'approved', 'Supplier issued credit replacement');

  SELECT COUNT(*), COALESCE(SUM(amount), 0)
  INTO v_cnt, v_sum
  FROM public.actual_costs
  WHERE source_supplier_invoice_id = v_inv1_id;

  IF v_cnt <> 6 OR v_sum <> 0.00 THEN
    RAISE EXCEPTION 'TEST VOID-REVERSAL FAILED: expected 6 rows (3 orig + 3 rev) summing to 0.00, got % rows summing to %', v_cnt, v_sum;
  END IF;

  -- Mark inv2 paid, then attempt to void -> CANNOT_VOID_PAID_INVOICE
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_fin::text, 'role', 'authenticated')::text, true);
  PERFORM public.mark_supplier_invoice_paid(v_inv2_id, 'approved', 'BANK-TRF-999');

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN
    PERFORM public.void_supplier_invoice(v_inv2_id, 'paid', 'Trying to void paid');
  EXCEPTION WHEN OTHERS THEN
    v_failed := true; v_err := SQLERRM;
  END;
  IF NOT v_failed OR v_err NOT LIKE '%CANNOT_VOID_PAID_INVOICE%' THEN
    RAISE EXCEPTION 'TEST VOID-PAID FAILED: expected CANNOT_VOID_PAID_INVOICE, got %', COALESCE(v_err, 'none');
  END IF;

  RAISE NOTICE 'ALL PHASE 9A-DB TESTS PASSED SUCCESSFULLY!';
END
$$;

ROLLBACK;
