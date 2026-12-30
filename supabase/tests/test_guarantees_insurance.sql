-- ============================================================================
-- Transactional Test Suite — Phase 9C (Bank Guarantees & Insurance Policies)
-- Migration: 20261229000017_guarantees_insurance.sql
--
-- Runs strictly inside BEGIN ... ROLLBACK (zero persistent changes).
-- Self-seeding. Uses SET LOCAL ROLE authenticated for RLS checks.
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
  v_fin uuid := gen_random_uuid();
  v_se uuid := gen_random_uuid();
  v_norole uuid := gen_random_uuid();

  v_bg1 jsonb;
  v_bg1_id uuid;
  v_ins_co jsonb;
  v_ins_co_id uuid;
  v_ins_rep jsonb;

  v_cnt bigint;
  v_failed boolean;
  v_err text;
  v_sqlstate text;
  v_parsed record;
BEGIN
  -- Seed users
  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, created_at, updated_at) VALUES
    (v_admin,  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p9c-admin-'  || v_admin::text  || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_pm,     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p9c-pm-'     || v_pm::text     || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_fin,    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p9c-fin-'    || v_fin::text    || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_se,     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p9c-se-'     || v_se::text     || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now()),
    (v_norole, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p9c-norole-' || v_norole::text || '@test.local', '$2a$10$testplaceholderhash000000000000000000000000000000000000', now(), now())
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_profiles (id, full_name, role, is_active) VALUES
    (v_admin, 'P9C Admin', 'admin', true),
    (v_pm,    'P9C PM',    'pm', true),
    (v_fin,   'P9C Fin',   'finance', true),
    (v_se,    'P9C SE',    'site_engineer', true)
  ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name, role = EXCLUDED.role, is_active = EXCLUDED.is_active;

  INSERT INTO public.clients (name) VALUES ('P9C Test Client') RETURNING id INTO v_client_id;
  INSERT INTO public.projects (id, client_id, project_code, name, status) VALUES
    (v_p1, v_client_id, 'P9C-1-' || substr(v_p1::text, 1, 6), 'Phase 9C P1', 'active'),
    (v_p2, v_client_id, 'P9C-2-' || substr(v_p2::text, 1, 6), 'Phase 9C P2', 'active');

  -- 1. PM creates project-level bank guarantee
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm::text, 'role', 'authenticated')::text, true);

  v_bg1 := public.create_guarantee_insurance(
    'bank_guarantee', 'performance_bond', 'issued_to_client', v_p1, NULL,
    'Main Client', 'BG 2026-001', 'Al Rajhi Bank', 500000.00, NULL, v_today - 10, v_today + 20, 'Initial BG'
  );
  v_bg1_id := (v_bg1->>'id')::uuid;

  -- Duplicate bank + reference across different project (different spacing/case) REJECTED
  v_failed := false;
  BEGIN
    PERFORM public.create_guarantee_insurance(
      'bank_guarantee', 'bid_bond', 'issued_to_client', v_p2, NULL,
      'Other Client', 'bg2026-001', '  alrajhi   bank ', 100000.00, NULL, v_today, v_today + 30
    );
  EXCEPTION WHEN OTHERS THEN v_failed := true; v_err := SQLERRM; END;
  IF NOT v_failed OR v_err NOT LIKE '%DUPLICATE_GUARANTEE_REF%' THEN
    RAISE EXCEPTION 'DUP-CROSS-PROJECT FAILED: expected DUPLICATE_GUARANTEE_REF, got %', COALESCE(v_err, 'none');
  END IF;

  -- Same ref from DIFFERENT bank SUCCEEDS
  PERFORM public.create_guarantee_insurance(
    'bank_guarantee', 'bid_bond', 'issued_to_client', v_p2, NULL,
    'Other Client', 'BG 2026-001', 'SNB Bank', 100000.00, NULL, v_today, v_today + 30
  );

  -- Bank guarantee with NULL project REJECTED
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN
    PERFORM public.create_guarantee_insurance(
      'bank_guarantee', 'performance_bond', 'issued_to_client', NULL, NULL,
      'Client', 'BG-NULL-1', 'Al Rajhi', 100000.00, NULL, v_today, v_today + 30
    );
  EXCEPTION WHEN OTHERS THEN v_failed := true; v_err := SQLERRM; END;
  IF NOT v_failed OR v_err NOT LIKE '%COMPANY_LEVEL_INSURANCE_ONLY%' THEN
    RAISE EXCEPTION 'BG-NULL-PROJ FAILED: expected COMPANY_LEVEL_INSURANCE_ONLY, got %', COALESCE(v_err, 'none');
  END IF;

  -- Company-level insurance succeeds for admin/finance
  v_ins_co := public.create_guarantee_insurance(
    'insurance', 'general_liability', NULL, NULL, NULL,
    NULL, 'POL-CO-001', 'Bupa Arabia', 2000000.00, 15000.00, v_today - 5, v_today + 10, 'HQ Policy'
  );
  v_ins_co_id := (v_ins_co->>'id')::uuid;

  -- PM BLOCKED on company-level create, extend, release, claim, cancel, upload
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pm::text, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN
    PERFORM public.create_guarantee_insurance(
      'insurance', 'workers_comp', NULL, NULL, NULL,
      NULL, 'POL-PM-BLOCK', 'Tawuniya', 100000.00, 1000.00, v_today, v_today + 30
    );
  EXCEPTION WHEN OTHERS THEN v_failed := true; END;
  IF NOT v_failed THEN RAISE EXCEPTION 'PM-COMPANY-CREATE FAILED: should be forbidden'; END IF;

  v_failed := false;
  BEGIN
    PERFORM public.release_guarantee(v_bg1_id, 'PM trying release');
  EXCEPTION WHEN OTHERS THEN v_failed := true; END;
  IF NOT v_failed THEN RAISE EXCEPTION 'PM-RELEASE FAILED: pm must be blocked from release'; END IF;

  v_failed := false;
  v_sqlstate := NULL;
  BEGIN
    PERFORM public.claim_guarantee(v_bg1_id, 10000, 'PM trying claim');
  EXCEPTION WHEN OTHERS THEN v_failed := true; v_sqlstate := SQLSTATE; END;
  IF NOT v_failed THEN RAISE EXCEPTION 'PM-CLAIM FAILED: pm must be blocked from claim'; END IF;

  v_failed := false;
  v_sqlstate := NULL;
  v_err := NULL;
  BEGIN
    PERFORM public.cancel_guarantee(v_bg1_id, 'PM trying cancel project BG');
  EXCEPTION WHEN OTHERS THEN v_failed := true; v_sqlstate := SQLSTATE; v_err := SQLERRM; END;
  IF NOT v_failed OR v_sqlstate IS DISTINCT FROM '42501' THEN
    RAISE EXCEPTION 'PM-CANCEL FAILED: expected 42501 on project-level cancel, got % (%)',
      COALESCE(v_sqlstate, 'none'), COALESCE(v_err, 'none');
  END IF;

  IF app_private.can_upload_entity_attachment('guarantee_insurance', v_ins_co_id) THEN
    RAISE EXCEPTION 'PM-COMPANY-UPLOAD FAILED: pm must NOT upload to company-level insurance';
  END IF;

  -- 2. Extend & Adjust Amount & Stale Expiry Check
  PERFORM public.extend_guarantee(v_bg1_id, v_today + 20, v_today + 90, 'Project extended');
  v_failed := false;
  BEGIN
    PERFORM public.extend_guarantee(v_bg1_id, v_today + 20, v_today + 120, 'Stale');
  EXCEPTION WHEN OTHERS THEN v_failed := true; v_err := SQLERRM; END;
  IF NOT v_failed OR v_err NOT LIKE '%STALE_STATE%' THEN
    RAISE EXCEPTION 'EXTEND-STALE FAILED: expected STALE_STATE, got %', COALESCE(v_err, 'none');
  END IF;

  PERFORM public.adjust_guarantee_amount(v_bg1_id, 400000.00, 'Partial reduction');

  -- Immutable history table blocks UPDATE/DELETE
  v_failed := false;
  BEGIN
    UPDATE public.guarantee_extensions SET reason = 'tamper' WHERE guarantee_id = v_bg1_id;
  EXCEPTION WHEN OTHERS THEN v_failed := true; END;
  IF NOT v_failed THEN RAISE EXCEPTION 'EXT-IMMUTABLE-UPD FAILED'; END IF;

  v_failed := false;
  BEGIN
    DELETE FROM public.guarantee_extensions WHERE guarantee_id = v_bg1_id;
  EXCEPTION WHEN OTHERS THEN v_failed := true; END;
  IF NOT v_failed THEN RAISE EXCEPTION 'EXT-IMMUTABLE-DEL FAILED'; END IF;

  -- 3. Finance claims BG (over-amount blocked first, then valid claim) & supersedes company insurance
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_fin::text, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN
    PERFORM public.claim_guarantee(v_bg1_id, 450000.00, 'Too high');
  EXCEPTION WHEN OTHERS THEN v_failed := true; v_err := SQLERRM; END;
  IF NOT v_failed OR v_err NOT LIKE '%CLAIM_EXCEEDS_AMOUNT%' THEN
    RAISE EXCEPTION 'CLAIM-CAP FAILED: expected CLAIM_EXCEEDS_AMOUNT, got %', COALESCE(v_err, 'none');
  END IF;

  PERFORM public.claim_guarantee(v_bg1_id, 100000.00, 'Partial claim');

  v_ins_rep := public.create_guarantee_insurance(
    'insurance', 'general_liability', NULL, NULL, NULL,
    NULL, 'POL-CO-002', 'Bupa Arabia', 2500000.00, 18000.00, v_today, v_today + 365, 'Renewal', v_ins_co_id
  );
  IF (SELECT status FROM public.project_guarantees_insurances WHERE id = v_ins_co_id) <> 'superseded' THEN
    RAISE EXCEPTION 'SUPERSEDE FAILED: old record must be superseded';
  END IF;

  -- 4. Parser supports company/guarantee_insurance path and rejects company/ipc
  SELECT * INTO v_parsed FROM app_private.parse_attachment_storage_path(
    'company/guarantee_insurance/' || v_ins_co_id::text || '/' || gen_random_uuid()::text || '.pdf'
  );
  IF v_parsed.entity_type <> 'guarantee_insurance' OR v_parsed.project_id IS NOT NULL THEN
    RAISE EXCEPTION 'PARSER-COMPANY FAILED';
  END IF;

  SELECT COUNT(*) INTO v_cnt FROM app_private.parse_attachment_storage_path(
    'company/ipc/' || gen_random_uuid()::text || '/' || gen_random_uuid()::text || '.pdf'
  );
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'PARSER-COMPANY-IPC FAILED: must reject non-guarantee'; END IF;

  -- 5. Alert boundaries check (-1, 0, 15, 16, 30, 31, 60, 61)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
  PERFORM public.create_guarantee_insurance('insurance', 'car', NULL, v_p1, NULL, NULL, 'ALT-M1', 'BankA', 1000, NULL, v_today - 10, v_today - 1);
  PERFORM public.create_guarantee_insurance('insurance', 'car', NULL, v_p1, NULL, NULL, 'ALT-0',  'BankA', 1000, NULL, v_today - 10, v_today);
  PERFORM public.create_guarantee_insurance('insurance', 'car', NULL, v_p1, NULL, NULL, 'ALT-15', 'BankA', 1000, NULL, v_today - 10, v_today + 15);
  PERFORM public.create_guarantee_insurance('insurance', 'car', NULL, v_p1, NULL, NULL, 'ALT-16', 'BankA', 1000, NULL, v_today - 10, v_today + 16);
  PERFORM public.create_guarantee_insurance('insurance', 'car', NULL, v_p1, NULL, NULL, 'ALT-30', 'BankA', 1000, NULL, v_today - 10, v_today + 30);
  PERFORM public.create_guarantee_insurance('insurance', 'car', NULL, v_p1, NULL, NULL, 'ALT-31', 'BankA', 1000, NULL, v_today - 10, v_today + 31);
  PERFORM public.create_guarantee_insurance('insurance', 'car', NULL, v_p1, NULL, NULL, 'ALT-60', 'BankA', 1000, NULL, v_today - 10, v_today + 60);
  PERFORM public.create_guarantee_insurance('insurance', 'car', NULL, v_p1, NULL, NULL, 'ALT-61', 'BankA', 1000, NULL, v_today - 10, v_today + 61);

  IF (SELECT effective_status FROM public.v_guarantee_alerts WHERE reference_no = 'ALT-M1') <> 'expired'
     OR (SELECT effective_status FROM public.v_guarantee_alerts WHERE reference_no = 'ALT-0') <> 'expiring_soon'
     OR (SELECT severity FROM public.v_guarantee_alerts WHERE reference_no = 'ALT-15') <> 'critical'
     OR (SELECT severity FROM public.v_guarantee_alerts WHERE reference_no = 'ALT-16') <> 'warning'
     OR (SELECT severity FROM public.v_guarantee_alerts WHERE reference_no = 'ALT-30') <> 'warning'
     OR (SELECT severity FROM public.v_guarantee_alerts WHERE reference_no = 'ALT-31') <> 'info'
     OR (SELECT severity FROM public.v_guarantee_alerts WHERE reference_no = 'ALT-60') <> 'info'
     OR EXISTS (SELECT 1 FROM public.v_guarantee_alerts WHERE reference_no = 'ALT-61') THEN
    RAISE EXCEPTION 'ALERT-BOUNDARIES FAILED';
  END IF;

  -- 6. RLS check under SET LOCAL ROLE authenticated: site_engineer & no-role user see ZERO rows
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_se::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT COUNT(*) INTO v_cnt FROM public.project_guarantees_insurances;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'RLS-SE-PGI FAILED: got %', v_cnt; END IF;
  SELECT COUNT(*) INTO v_cnt FROM public.v_guarantee_alerts;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'RLS-SE-ALERTS FAILED: got %', v_cnt; END IF;
  IF app_private.can_view_entity_attachment('guarantee_insurance', v_ins_co_id) THEN
    RAISE EXCEPTION 'RLS-SE-ATT FAILED';
  END IF;
  RESET ROLE;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_norole::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT COUNT(*) INTO v_cnt FROM public.project_guarantees_insurances;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'RLS-NOROLE-PGI FAILED: got %', v_cnt; END IF;
  RESET ROLE;

  RAISE NOTICE 'ALL PHASE 9C-DB TESTS PASSED SUCCESSFULLY!';
END
$$;

ROLLBACK;
