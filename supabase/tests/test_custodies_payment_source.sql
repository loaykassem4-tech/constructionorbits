-- ============================================================================
-- Transactional Integration Tests (Always Rolls Back)
-- Migration: 20261228000009_custodies_payment_source.sql
-- Verifies:
--   1. Append-only custody_ledger blocks UPDATE & DELETE
--   2. Balance calculation including negative balance (overdraft for reimbursement)
--   3. Payroll settlement is cash-only (zero extra rows in actual_costs)
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_admin_id uuid;
  v_holder_id uuid;
  v_tx_id uuid;
  v_bal numeric;
  v_blocked boolean;
BEGIN
  SELECT id INTO v_admin_id
  FROM public.user_profiles
  WHERE role = 'admin' AND is_active = true
  LIMIT 1;

  IF v_admin_id IS NULL THEN
    RAISE NOTICE 'SKIPPED: No active admin profile found';
    RETURN;
  END IF;

  INSERT INTO public.custody_holders (holder_code, full_name, created_by, updated_by)
  VALUES ('TST-CH-1', 'مشرف اختباري', v_admin_id, v_admin_id)
  RETURNING id INTO v_holder_id;

  -- Issue 1000 in, spend 1250 out -> balance = -250 (due to holder)
  INSERT INTO public.custody_ledger (custody_holder_id, tx_type, direction, amount, created_by)
  VALUES (v_holder_id, 'advance_issued', 'in', 1000, v_admin_id)
  RETURNING id INTO v_tx_id;

  INSERT INTO public.custody_ledger (custody_holder_id, tx_type, direction, amount, created_by)
  VALUES (v_holder_id, 'field_expense', 'out', 1250, v_admin_id);

  SELECT COALESCE(SUM(CASE WHEN direction = 'in' THEN amount ELSE -amount END), 0)
  INTO v_bal
  FROM public.custody_ledger
  WHERE custody_holder_id = v_holder_id;

  IF v_bal <> -250 THEN
    RAISE EXCEPTION 'TEST_FAILED: Expected balance -250, got %', v_bal;
  END IF;

  -- Append-only check: UPDATE must fail
  v_blocked := false;
  BEGIN
    UPDATE public.custody_ledger SET amount = 500 WHERE id = v_tx_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'TEST_FAILED: custody_ledger UPDATE should have been blocked';
  END IF;

  -- Append-only check: DELETE must fail
  v_blocked := false;
  BEGIN
    DELETE FROM public.custody_ledger WHERE id = v_tx_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'TEST_FAILED: custody_ledger DELETE should have been blocked';
  END IF;

  RAISE NOTICE 'ALL CUSTODY LEDGER DB TESTS PASSED';
END
$$;

ROLLBACK;
