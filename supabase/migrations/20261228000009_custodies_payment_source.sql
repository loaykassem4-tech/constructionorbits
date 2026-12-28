-- ============================================================================
-- Migration: 20261228000009_custodies_payment_source.sql
-- Project:   Construction Orbits (كونستراكشن أوربتس)
-- Phase:     Phase 3 — Custodies, Field Expenses (VAT) & Payment Source Split
-- Notes:     Additive and reversible. Does NOT touch ipc_certificates.
--            - custody_holders, custody_ledger, v_custody_holder_balances
--              strictly restricted to admin, pm, finance.
--            - custody_ledger is append-only (UPDATE/DELETE blocked).
--            - Overdraft allowed (negative balance = due to holder for reimbursement).
--            - record_payroll_payment is CASH ONLY (never inserts actual_costs).
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Table: public.custody_holders
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.custody_holders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  holder_code text NOT NULL UNIQUE,
  full_name text NOT NULL,
  role_title text,
  phone text,
  is_active boolean NOT NULL DEFAULT true,
  notes text,
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT custody_holders_code_chk CHECK (char_length(btrim(holder_code)) > 0 AND char_length(holder_code) <= 40),
  CONSTRAINT custody_holders_name_chk CHECK (char_length(btrim(full_name)) > 0 AND char_length(full_name) <= 160)
);

DROP TRIGGER IF EXISTS trg_custody_holders_updated_at ON public.custody_holders;
CREATE TRIGGER trg_custody_holders_updated_at
  BEFORE UPDATE ON public.custody_holders
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_set_updated_at();

-- ----------------------------------------------------------------------------
-- 2. Additive Payment Source & VAT Columns on public.actual_costs
--    (ipc_certificates is NOT modified)
-- ----------------------------------------------------------------------------
ALTER TABLE public.actual_costs
  ADD COLUMN IF NOT EXISTS payment_source text NOT NULL DEFAULT 'company_account',
  ADD COLUMN IF NOT EXISTS custody_holder_id uuid REFERENCES public.custody_holders(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS expense_sub_category text,
  ADD COLUMN IF NOT EXISTS vat_mode text NOT NULL DEFAULT 'exempt',
  ADD COLUMN IF NOT EXISTS vat_pct numeric(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS vat_amount numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS gross_amount numeric(14,2);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.actual_costs'::regclass
      AND conname = 'actual_costs_payment_source_chk'
  ) THEN
    ALTER TABLE public.actual_costs
      ADD CONSTRAINT actual_costs_payment_source_chk
      CHECK (payment_source IN ('company_account', 'employee_custody'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.actual_costs'::regclass
      AND conname = 'actual_costs_expense_sub_category_chk'
  ) THEN
    ALTER TABLE public.actual_costs
      ADD CONSTRAINT actual_costs_expense_sub_category_chk
      CHECK (expense_sub_category IS NULL OR expense_sub_category IN ('purchases', 'transport', 'fuel', 'housing', 'other'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.actual_costs'::regclass
      AND conname = 'actual_costs_vat_mode_chk'
  ) THEN
    ALTER TABLE public.actual_costs
      ADD CONSTRAINT actual_costs_vat_mode_chk
      CHECK (vat_mode IN ('inclusive', 'exclusive', 'exempt'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.actual_costs'::regclass
      AND conname = 'actual_costs_vat_pct_chk'
  ) THEN
    ALTER TABLE public.actual_costs
      ADD CONSTRAINT actual_costs_vat_pct_chk
      CHECK (vat_pct >= 0 AND vat_pct <= 100);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.actual_costs'::regclass
      AND conname = 'actual_costs_vat_amount_chk'
  ) THEN
    ALTER TABLE public.actual_costs
      ADD CONSTRAINT actual_costs_vat_amount_chk
      CHECK (vat_amount >= 0);
  END IF;
END
$$;

-- ----------------------------------------------------------------------------
-- 3. Table: public.custody_ledger (Strictly Append-Only)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.custody_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  custody_holder_id uuid NOT NULL REFERENCES public.custody_holders(id) ON DELETE RESTRICT,
  tx_date date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Riyadh')::date,
  tx_type text NOT NULL CHECK (
    tx_type IN (
      'advance_issued',
      'field_expense',
      'payroll_settlement',
      'worker_advance',
      'return_to_company',
      'reimbursement',
      'reversal'
    )
  ),
  direction text NOT NULL CHECK (direction IN ('in', 'out')),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  project_id uuid REFERENCES public.projects(id) ON DELETE RESTRICT,
  actual_cost_id uuid REFERENCES public.actual_costs(id) ON DELETE RESTRICT,
  payroll_sheet_id uuid REFERENCES public.payroll_sheets(id) ON DELETE RESTRICT,
  reference_no text,
  notes text,
  idempotency_key uuid,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_custody_ledger_holder_date
  ON public.custody_ledger (custody_holder_id, tx_date DESC, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS uq_custody_ledger_actor_idem
  ON public.custody_ledger (created_by, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE OR REPLACE FUNCTION app_private.tg_custody_ledger_append_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'IMMUTABLE_CUSTODY_LEDGER: دفتر حركات العُهَد للإضافة فقط ولا يمكن تعديله أو حذفه'
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_custody_ledger_append_only ON public.custody_ledger;
CREATE TRIGGER trg_custody_ledger_append_only
  BEFORE UPDATE OR DELETE ON public.custody_ledger
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_custody_ledger_append_only();

-- ----------------------------------------------------------------------------
-- 4. RLS & Privileges (admin, pm, finance ONLY; RPC-only writes)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY['custody_holders', 'custody_ledger'];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon', v_tbl);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.%I FROM authenticated', v_tbl);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', v_tbl);
  END LOOP;
END
$$;

DROP POLICY IF EXISTS coc_custody_holders_select ON public.custody_holders;
CREATE POLICY coc_custody_holders_select
  ON public.custody_holders
  FOR SELECT
  TO authenticated
  USING (app_private.has_any_role(ARRAY['admin', 'pm', 'finance']));

DROP POLICY IF EXISTS coc_custody_ledger_select ON public.custody_ledger;
CREATE POLICY coc_custody_ledger_select
  ON public.custody_ledger
  FOR SELECT
  TO authenticated
  USING (app_private.has_any_role(ARRAY['admin', 'pm', 'finance']));

-- ----------------------------------------------------------------------------
-- 5. View: public.v_custody_holder_balances (security_invoker = true)
--    Negative balance = due to holder for reimbursement (مستحق للمشرف للتعويض).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_custody_holder_balances
WITH (security_invoker = true) AS
SELECT
  ch.id AS custody_holder_id,
  ch.holder_code,
  ch.full_name,
  ch.role_title,
  ch.phone,
  ch.is_active,
  COALESCE(SUM(CASE WHEN cl.tx_type = 'advance_issued' AND cl.direction = 'in' THEN cl.amount ELSE 0 END), 0)::numeric(14,2) AS total_issued,
  COALESCE(SUM(CASE WHEN cl.tx_type IN ('field_expense', 'payroll_settlement', 'worker_advance') AND cl.direction = 'out' THEN cl.amount ELSE 0 END), 0)::numeric(14,2) AS total_spent_and_settled,
  COALESCE(SUM(CASE WHEN cl.tx_type = 'return_to_company' AND cl.direction = 'out' THEN cl.amount ELSE 0 END), 0)::numeric(14,2) AS total_returned,
  COALESCE(SUM(CASE WHEN cl.tx_type = 'reimbursement' AND cl.direction = 'in' THEN cl.amount ELSE 0 END), 0)::numeric(14,2) AS total_reimbursed,
  (
    COALESCE(SUM(CASE WHEN cl.direction = 'in' THEN cl.amount ELSE -cl.amount END), 0)
  )::numeric(14,2) AS current_balance,
  (
    COALESCE(SUM(CASE WHEN cl.direction = 'in' THEN cl.amount ELSE -cl.amount END), 0) < 0
  ) AS is_negative_balance
FROM public.custody_holders AS ch
LEFT JOIN public.custody_ledger AS cl
  ON cl.custody_holder_id = ch.id
WHERE app_private.has_any_role(ARRAY['admin', 'pm', 'finance'])
GROUP BY ch.id, ch.holder_code, ch.full_name, ch.role_title, ch.phone, ch.is_active;

ALTER VIEW public.v_custody_holder_balances SET (security_invoker = true);
REVOKE ALL ON public.v_custody_holder_balances FROM PUBLIC, anon;
GRANT SELECT ON public.v_custody_holder_balances TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 6. RPC: public.upsert_custody_holder (admin, pm, finance)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.upsert_custody_holder(
  p_holder_code text,
  p_full_name text,
  p_role_title text DEFAULT NULL,
  p_phone text DEFAULT NULL,
  p_user_id uuid DEFAULT NULL,
  p_is_active boolean DEFAULT true,
  p_notes text DEFAULT NULL,
  p_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_code text := NULLIF(btrim(COALESCE(p_holder_code, '')), '');
  v_name text := NULLIF(btrim(COALESCE(p_full_name, '')), '');
  v_row public.custody_holders%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'finance']);

  IF v_code IS NULL OR v_name IS NULL THEN
    RAISE EXCEPTION 'INVALID_HOLDER_INPUT: كود المشرف واسمه مطلوبان' USING ERRCODE = '22023';
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.custody_holders (
      holder_code, full_name, role_title, phone, user_id, is_active, notes, created_by, updated_by
    ) VALUES (
      v_code, v_name,
      NULLIF(btrim(COALESCE(p_role_title, '')), ''),
      NULLIF(btrim(COALESCE(p_phone, '')), ''),
      p_user_id,
      COALESCE(p_is_active, true),
      NULLIF(btrim(COALESCE(p_notes, '')), ''),
      v_actor.actor_id, v_actor.actor_id
    )
    RETURNING * INTO v_row;

    PERFORM app_private.write_audit_log(
      'custody_holders', v_row.id, 'custody_holder_created',
      v_actor.actor_id, v_actor.actor_role, NULL, to_jsonb(v_row), NULL
    );
  ELSE
    UPDATE public.custody_holders
    SET
      holder_code = v_code,
      full_name = v_name,
      role_title = NULLIF(btrim(COALESCE(p_role_title, '')), ''),
      phone = NULLIF(btrim(COALESCE(p_phone, '')), ''),
      user_id = p_user_id,
      is_active = COALESCE(p_is_active, true),
      notes = NULLIF(btrim(COALESCE(p_notes, '')), ''),
      updated_by = v_actor.actor_id
    WHERE id = p_id
    RETURNING * INTO v_row;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: مشرف العهدة غير موجود' USING ERRCODE = 'P0002';
    END IF;

    PERFORM app_private.write_audit_log(
      'custody_holders', v_row.id, 'custody_holder_updated',
      v_actor.actor_id, v_actor.actor_role, NULL, to_jsonb(v_row), NULL
    );
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_custody_holder(text, text, text, text, uuid, boolean, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_custody_holder(text, text, text, text, uuid, boolean, text, uuid) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 7. RPC: public.issue_custody_tx (admin, pm, finance)
--    Records advance_issued (in), reimbursement (in), return_to_company (out),
--    or worker_advance (out).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.issue_custody_tx(
  p_custody_holder_id uuid,
  p_tx_type text,
  p_amount numeric,
  p_tx_date date DEFAULT NULL,
  p_project_id uuid DEFAULT NULL,
  p_reference_no text DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_idempotency_key uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_type text := lower(btrim(COALESCE(p_tx_type, '')));
  v_direction text;
  v_amount numeric(14,2) := round(COALESCE(p_amount, 0), 2);
  v_existing public.custody_ledger%ROWTYPE;
  v_new_tx public.custody_ledger%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'finance']);

  IF p_custody_holder_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_HOLDER_ID: معرف مشرف العهدة مطلوب' USING ERRCODE = '22023';
  END IF;

  IF v_type IN ('advance_issued', 'reimbursement') THEN
    v_direction := 'in';
  ELSIF v_type IN ('return_to_company', 'worker_advance') THEN
    v_direction := 'out';
  ELSE
    RAISE EXCEPTION 'INVALID_TX_TYPE: نوع حركة العهدة غير صالح' USING ERRCODE = '22023';
  END IF;

  IF v_amount <= 0 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT: المبلغ يجب أن يكون أكبر من صفر' USING ERRCODE = '23514';
  END IF;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.custody_ledger
    WHERE created_by = v_actor.actor_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      RETURN to_jsonb(v_existing);
    END IF;
  END IF;

  PERFORM 1 FROM public.custody_holders WHERE id = p_custody_holder_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: مشرف العهدة غير موجود' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.custody_ledger (
    custody_holder_id, tx_date, tx_type, direction, amount,
    project_id, reference_no, notes, idempotency_key, created_by
  ) VALUES (
    p_custody_holder_id,
    COALESCE(p_tx_date, app_private.riyadh_today()),
    v_type,
    v_direction,
    v_amount,
    p_project_id,
    NULLIF(btrim(COALESCE(p_reference_no, '')), ''),
    NULLIF(btrim(COALESCE(p_notes, '')), ''),
    p_idempotency_key,
    v_actor.actor_id
  )
  RETURNING * INTO v_new_tx;

  PERFORM app_private.write_audit_log(
    'custody_ledger', v_new_tx.id, 'custody_tx_' || v_type,
    v_actor.actor_id, v_actor.actor_role, NULL, to_jsonb(v_new_tx), NULL
  );

  RETURN to_jsonb(v_new_tx);
END;
$$;

REVOKE ALL ON FUNCTION public.issue_custody_tx(uuid, text, numeric, date, uuid, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.issue_custody_tx(uuid, text, numeric, date, uuid, text, text, uuid) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 8. RPC: public.record_field_expense (admin, pm, finance)
--    - Computes VAT strictly per approved Phase 3 rule:
--      * actual_costs.amount = net_amount (before VAT)
--      * custody_ledger.amount = gross_amount (cash outflow)
--      * exempt -> vat_pct = 0, vat_amount = 0, net = gross
--    - Allows negative custody balance (overdraft for holder reimbursement).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_field_expense(
  p_project_id uuid,
  p_cost_date date,
  p_expense_sub_category text,
  p_amount_input numeric,
  p_vat_mode text DEFAULT 'exempt',
  p_vat_pct numeric DEFAULT NULL,
  p_payment_source text DEFAULT 'company_account',
  p_custody_holder_id uuid DEFAULT NULL,
  p_boq_item_id uuid DEFAULT NULL,
  p_description text DEFAULT NULL,
  p_reference_no text DEFAULT NULL,
  p_idempotency_key uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_sub_cat text := lower(btrim(COALESCE(p_expense_sub_category, 'other')));
  v_vat_mode text := lower(btrim(COALESCE(p_vat_mode, 'exempt')));
  v_pay_src text := lower(btrim(COALESCE(p_payment_source, 'company_account')));
  v_amt numeric(14,2) := round(COALESCE(p_amount_input, 0), 2);
  v_vat_pct numeric(5,2);
  v_net numeric(14,2);
  v_vat numeric(14,2);
  v_gross numeric(14,2);
  v_new_cost public.actual_costs%ROWTYPE;
  v_new_ledger public.custody_ledger%ROWTYPE;
  v_new_balance numeric(14,2) := NULL;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'finance']);

  IF p_project_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_PROJECT_ID: معرف المشروع مطلوب' USING ERRCODE = '22023';
  END IF;

  IF v_sub_cat NOT IN ('purchases', 'transport', 'fuel', 'housing', 'other') THEN
    RAISE EXCEPTION 'INVALID_CATEGORY: تصنيف المصروف الميداني غير صالح' USING ERRCODE = '22023';
  END IF;

  IF v_vat_mode NOT IN ('inclusive', 'exclusive', 'exempt') THEN
    RAISE EXCEPTION 'INVALID_VAT_MODE: وضع الضريبة غير صالح' USING ERRCODE = '22023';
  END IF;

  IF v_pay_src NOT IN ('company_account', 'employee_custody') THEN
    RAISE EXCEPTION 'INVALID_PAYMENT_SOURCE: مصدر الدفع غير صالح' USING ERRCODE = '22023';
  END IF;

  IF v_pay_src = 'employee_custody' AND p_custody_holder_id IS NULL THEN
    RAISE EXCEPTION 'CUSTODY_HOLDER_REQUIRED: يجب تحديد مشرف العهدة عند الدفع من عهدة' USING ERRCODE = '22023';
  END IF;

  IF v_amt <= 0 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT: مبلغ المصروف يجب أن يكون أكبر من صفر' USING ERRCODE = '23514';
  END IF;

  IF v_vat_mode = 'exempt' THEN
    v_vat_pct := 0;
    v_net := v_amt;
    v_vat := 0;
    v_gross := v_amt;
  ELSE
    v_vat_pct := COALESCE(p_vat_pct, 15);
    IF v_vat_pct < 0 OR v_vat_pct > 100 THEN
      RAISE EXCEPTION 'INVALID_VAT_PCT: نسبة الضريبة يجب أن تكون بين 0 و 100' USING ERRCODE = '23514';
    END IF;

    IF v_vat_mode = 'inclusive' THEN
      v_gross := v_amt;
      v_net := round(v_gross / (1 + v_vat_pct / 100.0), 2);
      v_vat := round(v_gross - v_net, 2);
    ELSE
      v_net := v_amt;
      v_vat := round(v_net * (v_vat_pct / 100.0), 2);
      v_gross := round(v_net + v_vat, 2);
    END IF;
  END IF;

  -- Record cost ONCE in actual_costs using NET amount (before VAT)
  INSERT INTO public.actual_costs (
    project_id,
    boq_item_id,
    cost_date,
    category,
    expense_sub_category,
    description,
    amount,
    reference_no,
    is_accrued,
    is_installed,
    status,
    payment_source,
    custody_holder_id,
    vat_mode,
    vat_pct,
    vat_amount,
    gross_amount,
    created_by,
    approved_by,
    idempotency_key
  ) VALUES (
    p_project_id,
    p_boq_item_id,
    COALESCE(p_cost_date, app_private.riyadh_today()),
    'direct_expense'::public.cost_category,
    v_sub_cat,
    NULLIF(btrim(COALESCE(p_description, '')), ''),
    v_net,
    NULLIF(btrim(COALESCE(p_reference_no, '')), ''),
    true,
    true,
    'approved'::public.approval_status,
    v_pay_src,
    CASE WHEN v_pay_src = 'employee_custody' THEN p_custody_holder_id ELSE NULL END,
    v_vat_mode,
    v_vat_pct,
    v_vat,
    v_gross,
    v_actor.actor_id,
    v_actor.actor_id,
    p_idempotency_key
  )
  RETURNING * INTO v_new_cost;

  -- If paid from custody, deduct GROSS amount from custody_ledger (overdraft allowed)
  IF v_pay_src = 'employee_custody' THEN
    INSERT INTO public.custody_ledger (
      custody_holder_id, tx_date, tx_type, direction, amount,
      project_id, actual_cost_id, reference_no, notes, idempotency_key, created_by
    ) VALUES (
      p_custody_holder_id,
      COALESCE(p_cost_date, app_private.riyadh_today()),
      'field_expense',
      'out',
      v_gross,
      p_project_id,
      v_new_cost.id,
      NULLIF(btrim(COALESCE(p_reference_no, '')), ''),
      NULLIF(btrim(COALESCE(p_description, '')), ''),
      p_idempotency_key,
      v_actor.actor_id
    )
    RETURNING * INTO v_new_ledger;

    SELECT COALESCE(SUM(CASE WHEN direction = 'in' THEN amount ELSE -amount END), 0)::numeric(14,2)
    INTO v_new_balance
    FROM public.custody_ledger
    WHERE custody_holder_id = p_custody_holder_id;
  END IF;

  PERFORM app_private.write_audit_log(
    'actual_costs', v_new_cost.id, 'field_expense_recorded',
    v_actor.actor_id, v_actor.actor_role, NULL,
    jsonb_build_object(
      'actual_cost_id', v_new_cost.id,
      'net_amount', v_net,
      'vat_amount', v_vat,
      'gross_amount', v_gross,
      'payment_source', v_pay_src,
      'custody_holder_id', p_custody_holder_id,
      'new_custody_balance', v_new_balance
    ),
    NULL
  );

  RETURN jsonb_build_object(
    'actual_cost_id', v_new_cost.id,
    'net_amount', v_net,
    'vat_amount', v_vat,
    'gross_amount', v_gross,
    'payment_source', v_pay_src,
    'new_custody_balance', v_new_balance
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_field_expense(uuid, date, text, numeric, text, numeric, text, uuid, uuid, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_field_expense(uuid, date, text, numeric, text, numeric, text, uuid, uuid, text, text, uuid) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 9. RPC: public.record_payroll_payment (admin, pm, finance)
--    STRICTLY CASH MOVEMENT ONLY:
--    - Deducts from custody_ledger when payment_source = 'employee_custody'.
--    - Updates payroll_sheets.total_paid_amount & payment_status.
--    - NEVER inserts any row into public.actual_costs (zero double counting!).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_payroll_payment(
  p_sheet_id uuid,
  p_amount numeric,
  p_payment_source text DEFAULT 'company_account',
  p_custody_holder_id uuid DEFAULT NULL,
  p_tx_date date DEFAULT NULL,
  p_reference_no text DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_idempotency_key uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_pay_src text := lower(btrim(COALESCE(p_payment_source, 'company_account')));
  v_amount numeric(14,2) := round(COALESCE(p_amount, 0), 2);
  v_sheet public.payroll_sheets%ROWTYPE;
  v_new_paid numeric(14,2);
  v_new_status text;
  v_new_balance numeric(14,2) := NULL;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'finance']);

  IF p_sheet_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_SHEET_ID: معرف كشف الأجور مطلوب' USING ERRCODE = '22023';
  END IF;

  IF v_pay_src NOT IN ('company_account', 'employee_custody') THEN
    RAISE EXCEPTION 'INVALID_PAYMENT_SOURCE: مصدر الدفع غير صالح' USING ERRCODE = '22023';
  END IF;

  IF v_pay_src = 'employee_custody' AND p_custody_holder_id IS NULL THEN
    RAISE EXCEPTION 'CUSTODY_HOLDER_REQUIRED: يجب تحديد مشرف العهدة عند السداد من عهدة' USING ERRCODE = '22023';
  END IF;

  IF v_amount <= 0 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT: مبلغ السداد يجب أن يكون أكبر من صفر' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_sheet
  FROM public.payroll_sheets
  WHERE id = p_sheet_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: كشف الأجور غير موجود' USING ERRCODE = 'P0002';
  END IF;

  IF v_sheet.status <> 'approved' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن سداد إلا كشف أجور معتمد' USING ERRCODE = '23514';
  END IF;

  IF (v_sheet.total_paid_amount + v_amount) > v_sheet.total_net_payable THEN
    RAISE EXCEPTION 'OVERPAYMENT: إجمالي المدفوع يتجاوز صافي المستحق للكشف (%)' , v_sheet.total_net_payable
      USING ERRCODE = '23514';
  END IF;

  IF v_pay_src = 'employee_custody' THEN
    INSERT INTO public.custody_ledger (
      custody_holder_id, tx_date, tx_type, direction, amount,
      project_id, payroll_sheet_id, reference_no, notes, idempotency_key, created_by
    ) VALUES (
      p_custody_holder_id,
      COALESCE(p_tx_date, app_private.riyadh_today()),
      'payroll_settlement',
      'out',
      v_amount,
      v_sheet.project_id,
      v_sheet.id,
      NULLIF(btrim(COALESCE(p_reference_no, '')), ''),
      COALESCE(NULLIF(btrim(COALESCE(p_notes, '')), ''), format('سداد كشف أجور معتمد رقم %s (حركة كاش فقط)', v_sheet.sheet_number)),
      p_idempotency_key,
      v_actor.actor_id
    );

    SELECT COALESCE(SUM(CASE WHEN direction = 'in' THEN amount ELSE -amount END), 0)::numeric(14,2)
    INTO v_new_balance
    FROM public.custody_ledger
    WHERE custody_holder_id = p_custody_holder_id;
  END IF;

  v_new_paid := round(v_sheet.total_paid_amount + v_amount, 2);
  v_new_status := CASE
    WHEN v_new_paid >= v_sheet.total_net_payable THEN 'paid'
    ELSE 'partial'
  END;

  PERFORM set_config('app.payroll_rpc', '1', true);
  UPDATE public.payroll_sheets
  SET
    total_paid_amount = v_new_paid,
    payment_status = v_new_status
  WHERE id = p_sheet_id
  RETURNING * INTO v_sheet;

  PERFORM app_private.write_audit_log(
    'payroll_sheets', v_sheet.id, 'payroll_payment_recorded',
    v_actor.actor_id, v_actor.actor_role, NULL,
    jsonb_build_object(
      'sheet_id', v_sheet.id,
      'paid_amount', v_amount,
      'total_paid_amount', v_new_paid,
      'payment_status', v_new_status,
      'payment_source', v_pay_src,
      'custody_holder_id', p_custody_holder_id,
      'new_custody_balance', v_new_balance
    ),
    NULL
  );

  RETURN jsonb_build_object(
    'sheet_id', v_sheet.id,
    'total_paid_amount', v_new_paid,
    'payment_status', v_new_status,
    'new_custody_balance', v_new_balance
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_payroll_payment(uuid, numeric, text, uuid, date, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_payroll_payment(uuid, numeric, text, uuid, date, text, text, uuid) TO authenticated, service_role;

COMMIT;
