-- ============================================================================
-- Migration: 20261228000008_workforce_payroll.sql
-- Project:   Construction Orbits (كونستراكشن أوربتس)
-- Phase:     Phase 2 — Workforce Registry, Loaded Rates & Payroll Sheets
-- Notes:     Additive and reversible. Do NOT apply directly to production
--            without testing on dev/staging first.
--            - All writes are RPC-only (SECURITY DEFINER + require_actor_role).
--            - Salary & workforce tables/views restricted to admin, pm, finance.
--            - Aggregated payroll cost posted to actual_costs has ZERO worker
--              names or individual salaries (protects privacy from tech_office).
--            - See supabase/rollbacks/20261228000008_workforce_payroll_rollback.sql
--              and supabase/tests/verify_workforce_payroll.sql.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Table: public.workers (temporary daily + permanent loaded cost)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.workers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  worker_code text NOT NULL UNIQUE,
  full_name text NOT NULL,
  specialty text NOT NULL,
  phone text,
  worker_type text NOT NULL CHECK (worker_type IN ('temporary', 'permanent')),
  is_active boolean NOT NULL DEFAULT true,

  -- Temporary (daily) worker default rate
  default_daily_rate numeric(12,2) NOT NULL DEFAULT 0 CHECK (default_daily_rate >= 0),

  -- Permanent employee compensation & loading parameters
  base_monthly_salary numeric(12,2) NOT NULL DEFAULT 0 CHECK (base_monthly_salary >= 0),
  monthly_gov_fees numeric(12,2) NOT NULL DEFAULT 0 CHECK (monthly_gov_fees >= 0),
  monthly_other_allowances numeric(12,2) NOT NULL DEFAULT 0 CHECK (monthly_other_allowances >= 0),
  allowances_breakdown jsonb NOT NULL DEFAULT '{}'::jsonb,
  paid_months_per_year numeric(5,2) NOT NULL DEFAULT 12 CHECK (paid_months_per_year > 0 AND paid_months_per_year <= 24),
  effective_work_months_per_year numeric(5,2) NOT NULL DEFAULT 11 CHECK (effective_work_months_per_year > 0 AND effective_work_months_per_year <= 12),
  work_days_per_month numeric(5,2) NOT NULL DEFAULT 26 CHECK (work_days_per_month > 0 AND work_days_per_month <= 31),

  -- Computed & persisted loaded costs (recalculated server-side in upsert_worker)
  loaded_monthly_cost numeric(12,2) NOT NULL DEFAULT 0 CHECK (loaded_monthly_cost >= 0),
  loaded_daily_rate numeric(12,2) NOT NULL DEFAULT 0 CHECK (loaded_daily_rate >= 0),

  notes text,
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT workers_code_nonempty_chk CHECK (char_length(btrim(worker_code)) > 0 AND char_length(worker_code) <= 40),
  CONSTRAINT workers_name_nonempty_chk CHECK (char_length(btrim(full_name)) > 0 AND char_length(full_name) <= 160),
  CONSTRAINT workers_specialty_nonempty_chk CHECK (char_length(btrim(specialty)) > 0 AND char_length(specialty) <= 120),
  CONSTRAINT workers_breakdown_object_chk CHECK (jsonb_typeof(allowances_breakdown) = 'object')
);

DROP TRIGGER IF EXISTS trg_workers_updated_at ON public.workers;
CREATE TRIGGER trg_workers_updated_at
  BEFORE UPDATE ON public.workers
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_set_updated_at();

CREATE INDEX IF NOT EXISTS idx_workers_type_active
  ON public.workers (worker_type, is_active);

-- ----------------------------------------------------------------------------
-- 2. Table: public.payroll_sheets (temporary weekly & permanent allocation)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payroll_sheets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sheet_number text NOT NULL UNIQUE,
  sheet_type text NOT NULL CHECK (sheet_type IN ('temporary_weekly', 'permanent_allocation')),
  project_id uuid REFERENCES public.projects(id) ON DELETE RESTRICT,
  period_start date NOT NULL,
  period_end date NOT NULL CHECK (period_end >= period_start),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'reversed')),
  notes text,

  -- Idempotency key locked at approval time
  approval_idempotency_key uuid,

  -- Server-computed totals
  total_gross_earned numeric(14,2) NOT NULL DEFAULT 0 CHECK (total_gross_earned >= 0),
  total_advances numeric(14,2) NOT NULL DEFAULT 0 CHECK (total_advances >= 0),
  total_net_payable numeric(14,2) NOT NULL DEFAULT 0,
  total_allocated_cost numeric(14,2) NOT NULL DEFAULT 0 CHECK (total_allocated_cost >= 0),
  total_unallocated_cost numeric(14,2) NOT NULL DEFAULT 0 CHECK (total_unallocated_cost >= 0),

  -- Separate cash settlement tracking (Phase 3 links custody/company payments here)
  total_paid_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (total_paid_amount >= 0),
  payment_status text NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'partial', 'paid')),

  created_by uuid NOT NULL,
  approved_by uuid,
  approved_at timestamptz,
  reversed_by uuid,
  reversed_at timestamptz,
  reversal_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT payroll_sheets_temp_requires_project_chk CHECK (
    sheet_type <> 'temporary_weekly' OR project_id IS NOT NULL
  ),
  CONSTRAINT payroll_sheets_reversal_reason_chk CHECK (
    status <> 'reversed' OR (reversal_reason IS NOT NULL AND char_length(btrim(reversal_reason)) > 0)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_payroll_sheets_approval_idempotency
  ON public.payroll_sheets (approval_idempotency_key)
  WHERE approval_idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_payroll_sheets_period_status
  ON public.payroll_sheets (period_start DESC, status);

DROP TRIGGER IF EXISTS trg_payroll_sheets_updated_at ON public.payroll_sheets;
CREATE TRIGGER trg_payroll_sheets_updated_at
  BEFORE UPDATE ON public.payroll_sheets
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_set_updated_at();

-- ----------------------------------------------------------------------------
-- 3. Table: public.payroll_sheet_lines
--    daily_rate_snapshot is frozen at approval time (never affected by future
--    worker salary changes).
--    gross_earned = days_worked * daily_rate_snapshot + overtime - deduction
--    net_payable  = gross_earned - advance_amount
--    (advance_amount NEVER changes gross_earned / project cost)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payroll_sheet_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sheet_id uuid NOT NULL REFERENCES public.payroll_sheets(id) ON DELETE CASCADE,
  worker_id uuid NOT NULL REFERENCES public.workers(id) ON DELETE RESTRICT,
  project_id uuid REFERENCES public.projects(id) ON DELETE RESTRICT,
  is_unallocated boolean NOT NULL DEFAULT false,
  attendance_days jsonb NOT NULL DEFAULT '{}'::jsonb,
  days_worked numeric(5,2) NOT NULL DEFAULT 0 CHECK (days_worked >= 0 AND days_worked <= 31),
  daily_rate_snapshot numeric(12,2) NOT NULL DEFAULT 0 CHECK (daily_rate_snapshot >= 0),
  overtime_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (overtime_amount >= 0),
  deduction_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (deduction_amount >= 0),
  advance_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (advance_amount >= 0),
  gross_earned numeric(14,2) NOT NULL DEFAULT 0,
  net_payable numeric(14,2) NOT NULL DEFAULT 0,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT payroll_lines_unallocated_project_chk CHECK (
    (is_unallocated = true AND project_id IS NULL)
    OR (is_unallocated = false AND project_id IS NOT NULL)
  ),
  CONSTRAINT payroll_lines_attendance_obj_chk CHECK (jsonb_typeof(attendance_days) = 'object')
);

CREATE INDEX IF NOT EXISTS idx_payroll_sheet_lines_sheet_id
  ON public.payroll_sheet_lines (sheet_id);

CREATE INDEX IF NOT EXISTS idx_payroll_sheet_lines_worker_id
  ON public.payroll_sheet_lines (worker_id);

-- Immutability guards: approved or reversed sheets & lines cannot be edited/deleted directly
CREATE OR REPLACE FUNCTION app_private.tg_guard_payroll_sheets()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_via_rpc boolean := COALESCE(current_setting('app.payroll_rpc', true), '') = '1';
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('approved', 'reversed') THEN
      RAISE EXCEPTION 'IMMUTABLE_PAYROLL_SHEET: لا يمكن حذف كشف أجور معتمد أو معكوس'
        USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NOT v_via_rpc THEN
      IF OLD.status IN ('approved', 'reversed') THEN
        RAISE EXCEPTION 'IMMUTABLE_PAYROLL_SHEET: كشف الأجور المعتمد محمي؛ التصحيح يتم بقيد عكسي فقط'
          USING ERRCODE = '42501';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_payroll_sheets ON public.payroll_sheets;
CREATE TRIGGER trg_guard_payroll_sheets
  BEFORE UPDATE OR DELETE ON public.payroll_sheets
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_guard_payroll_sheets();

CREATE OR REPLACE FUNCTION app_private.tg_guard_payroll_sheet_lines()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_sheet_id uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.sheet_id ELSE NEW.sheet_id END;
  v_status text;
BEGIN
  SELECT ps.status INTO v_status
  FROM public.payroll_sheets AS ps
  WHERE ps.id = v_sheet_id;

  IF v_status IN ('approved', 'reversed') THEN
    RAISE EXCEPTION 'IMMUTABLE_PAYROLL_LINES: لا يمكن تعديل أو حذف بنود كشف أجور معتمد أو معكوس'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_payroll_sheet_lines ON public.payroll_sheet_lines;
CREATE TRIGGER trg_guard_payroll_sheet_lines
  BEFORE INSERT OR UPDATE OR DELETE ON public.payroll_sheet_lines
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_guard_payroll_sheet_lines();

-- ----------------------------------------------------------------------------
-- 4. Additive Linking Columns on public.actual_costs for Idempotent Posting
--    and Reversal Entries (NO worker names/salaries stored here!)
-- ----------------------------------------------------------------------------
ALTER TABLE public.actual_costs
  ADD COLUMN IF NOT EXISTS source_payroll_sheet_id uuid REFERENCES public.payroll_sheets(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS is_reversal boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reversal_of_id uuid REFERENCES public.actual_costs(id) ON DELETE RESTRICT;

-- Allow aggregated payroll rows without a single BOQ item
ALTER TABLE public.actual_costs
  ALTER COLUMN boq_item_id DROP NOT NULL;

-- Ensure negative reversal amounts are allowed on actual_costs (while record_actual_cost RPC keeps p_amount > 0)
DO $$
DECLARE
  v_con record;
BEGIN
  FOR v_con IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.actual_costs'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%amount%'
      AND pg_get_constraintdef(c.oid) ILIKE '%> 0%'
  LOOP
    EXECUTE format('ALTER TABLE public.actual_costs DROP CONSTRAINT %I', v_con.conname);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.actual_costs'::regclass
      AND conname = 'actual_costs_amount_nonzero_chk'
  ) THEN
    ALTER TABLE public.actual_costs
      ADD CONSTRAINT actual_costs_amount_nonzero_chk
      CHECK (amount <> 0);
  END IF;
END
$$;

-- Idempotency unique indexes: at most ONE original aggregated row and ONE reversal row per (sheet, project)
CREATE UNIQUE INDEX IF NOT EXISTS uq_actual_costs_payroll_sheet_project_orig
  ON public.actual_costs (source_payroll_sheet_id, project_id)
  WHERE source_payroll_sheet_id IS NOT NULL AND is_reversal = false;

CREATE UNIQUE INDEX IF NOT EXISTS uq_actual_costs_payroll_sheet_project_rev
  ON public.actual_costs (source_payroll_sheet_id, project_id)
  WHERE source_payroll_sheet_id IS NOT NULL AND is_reversal = true;

-- ----------------------------------------------------------------------------
-- 5. Strict RLS & Privileges (admin, pm, finance ONLY; RPC-only writes)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY['workers', 'payroll_sheets', 'payroll_sheet_lines'];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon', v_tbl);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.%I FROM authenticated', v_tbl);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', v_tbl);
  END LOOP;
END
$$;

DROP POLICY IF EXISTS coc_workers_select_payroll_roles ON public.workers;
CREATE POLICY coc_workers_select_payroll_roles
  ON public.workers
  FOR SELECT
  TO authenticated
  USING (app_private.has_any_role(ARRAY['admin', 'pm', 'finance']));

DROP POLICY IF EXISTS coc_payroll_sheets_select_payroll_roles ON public.payroll_sheets;
CREATE POLICY coc_payroll_sheets_select_payroll_roles
  ON public.payroll_sheets
  FOR SELECT
  TO authenticated
  USING (app_private.has_any_role(ARRAY['admin', 'pm', 'finance']));

DROP POLICY IF EXISTS coc_payroll_sheet_lines_select_payroll_roles ON public.payroll_sheet_lines;
CREATE POLICY coc_payroll_sheet_lines_select_payroll_roles
  ON public.payroll_sheet_lines
  FOR SELECT
  TO authenticated
  USING (app_private.has_any_role(ARRAY['admin', 'pm', 'finance']));

-- ----------------------------------------------------------------------------
-- 6. Views (security_invoker = true + admin, pm, finance ONLY)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_workforce_loaded_rates
WITH (security_invoker = true) AS
SELECT
  w.id,
  w.worker_code,
  w.full_name,
  w.specialty,
  w.phone,
  w.worker_type,
  w.is_active,
  w.default_daily_rate,
  w.base_monthly_salary,
  w.monthly_gov_fees,
  w.monthly_other_allowances,
  w.allowances_breakdown,
  w.paid_months_per_year,
  w.effective_work_months_per_year,
  w.work_days_per_month,
  w.loaded_monthly_cost,
  w.loaded_daily_rate,
  CASE
    WHEN w.worker_type = 'temporary' THEN w.default_daily_rate
    ELSE w.loaded_daily_rate
  END AS effective_daily_rate
FROM public.workers AS w
WHERE app_private.has_any_role(ARRAY['admin', 'pm', 'finance']);

ALTER VIEW public.v_workforce_loaded_rates SET (security_invoker = true);
REVOKE ALL ON public.v_workforce_loaded_rates FROM PUBLIC, anon;
GRANT SELECT ON public.v_workforce_loaded_rates TO authenticated, service_role;

CREATE OR REPLACE VIEW public.v_permanent_unallocated_costs
WITH (security_invoker = true) AS
SELECT
  ps.id AS sheet_id,
  ps.sheet_number,
  ps.period_start,
  ps.period_end,
  ps.status,
  w.id AS worker_id,
  w.worker_code,
  w.full_name,
  w.specialty,
  psl.days_worked AS unallocated_days,
  psl.daily_rate_snapshot,
  psl.gross_earned AS unallocated_cost
FROM public.payroll_sheet_lines AS psl
JOIN public.payroll_sheets AS ps ON ps.id = psl.sheet_id
JOIN public.workers AS w ON w.id = psl.worker_id
WHERE psl.is_unallocated = true
  AND ps.status = 'approved'
  AND app_private.has_any_role(ARRAY['admin', 'pm', 'finance']);

ALTER VIEW public.v_permanent_unallocated_costs SET (security_invoker = true);
REVOKE ALL ON public.v_permanent_unallocated_costs FROM PUBLIC, anon;
GRANT SELECT ON public.v_permanent_unallocated_costs TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 7. RPC: public.upsert_worker (admin, pm, finance)
--    Server-side loaded cost calculation (12/11/26 default, editable).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.upsert_worker(
  p_worker_code text,
  p_full_name text,
  p_specialty text,
  p_worker_type text,
  p_id uuid DEFAULT NULL,
  p_phone text DEFAULT NULL,
  p_is_active boolean DEFAULT true,
  p_default_daily_rate numeric DEFAULT 0,
  p_base_monthly_salary numeric DEFAULT 0,
  p_monthly_gov_fees numeric DEFAULT 0,
  p_monthly_other_allowances numeric DEFAULT 0,
  p_allowances_breakdown jsonb DEFAULT '{}'::jsonb,
  p_paid_months_per_year numeric DEFAULT 12,
  p_effective_work_months_per_year numeric DEFAULT 11,
  p_work_days_per_month numeric DEFAULT 26,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_code text := NULLIF(btrim(COALESCE(p_worker_code, '')), '');
  v_name text := NULLIF(btrim(COALESCE(p_full_name, '')), '');
  v_spec text := NULLIF(btrim(COALESCE(p_specialty, '')), '');
  v_type text := lower(btrim(COALESCE(p_worker_type, '')));
  v_breakdown jsonb := COALESCE(p_allowances_breakdown, '{}'::jsonb);
  v_base numeric(12,2) := round(COALESCE(p_base_monthly_salary, 0), 2);
  v_gov numeric(12,2) := round(COALESCE(p_monthly_gov_fees, 0), 2);
  v_other numeric(12,2) := round(COALESCE(p_monthly_other_allowances, 0), 2);
  v_daily numeric(12,2) := round(COALESCE(p_default_daily_rate, 0), 2);
  v_paid_months numeric(5,2) := COALESCE(p_paid_months_per_year, 12);
  v_eff_months numeric(5,2) := COALESCE(p_effective_work_months_per_year, 11);
  v_work_days numeric(5,2) := COALESCE(p_work_days_per_month, 26);
  v_loaded_monthly numeric(12,2) := 0;
  v_loaded_daily numeric(12,2) := 0;
  v_old_row public.workers%ROWTYPE;
  v_new_row public.workers%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'finance']);

  IF v_code IS NULL OR v_name IS NULL OR v_spec IS NULL THEN
    RAISE EXCEPTION 'INVALID_WORKER_INPUT: كود العامل والاسم والتخصص مطلوبة'
      USING ERRCODE = '22023';
  END IF;

  IF v_type NOT IN ('temporary', 'permanent') THEN
    RAISE EXCEPTION 'INVALID_WORKER_TYPE: نوع العامل يجب أن يكون temporary أو permanent'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(v_breakdown) <> 'object' THEN
    RAISE EXCEPTION 'INVALID_BREAKDOWN: تفصيل المخصصات يجب أن يكون كائناً صالحاً'
      USING ERRCODE = '22023';
  END IF;

  IF v_type = 'temporary' THEN
    IF v_daily < 0 THEN
      RAISE EXCEPTION 'INVALID_RATE: الأجر اليومي يجب أن يكون صفراً أو أكثر'
        USING ERRCODE = '23514';
    END IF;
    v_base := 0;
    v_gov := 0;
    v_other := 0;
    v_breakdown := '{}'::jsonb;
    v_loaded_monthly := 0;
    v_loaded_daily := v_daily;
  ELSE
    IF v_base < 0 OR v_gov < 0 OR v_other < 0 THEN
      RAISE EXCEPTION 'INVALID_SALARY: الراتب والمصاريف يجب أن تكون صفراً أو أكثر'
        USING ERRCODE = '23514';
    END IF;
    IF v_paid_months <= 0 OR v_eff_months <= 0 OR v_work_days <= 0 THEN
      RAISE EXCEPTION 'INVALID_LOADING_PARAMS: معاملات التحميل (الأشهر والأيام) يجب أن تكون أكبر من صفر'
        USING ERRCODE = '23514';
    END IF;

    v_loaded_monthly := round(((v_base + v_gov + v_other) * v_paid_months) / v_eff_months, 2);
    v_loaded_daily := round(v_loaded_monthly / v_work_days, 2);
    v_daily := v_loaded_daily;
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.workers (
      worker_code, full_name, specialty, phone, worker_type, is_active,
      default_daily_rate, base_monthly_salary, monthly_gov_fees, monthly_other_allowances,
      allowances_breakdown, paid_months_per_year, effective_work_months_per_year, work_days_per_month,
      loaded_monthly_cost, loaded_daily_rate, notes, created_by, updated_by
    ) VALUES (
      v_code, v_name, v_spec, NULLIF(btrim(COALESCE(p_phone, '')), ''), v_type, COALESCE(p_is_active, true),
      v_daily, v_base, v_gov, v_other,
      v_breakdown, v_paid_months, v_eff_months, v_work_days,
      v_loaded_monthly, v_loaded_daily, NULLIF(btrim(COALESCE(p_notes, '')), ''),
      v_actor.actor_id, v_actor.actor_id
    )
    RETURNING * INTO v_new_row;

    PERFORM app_private.write_audit_log(
      'workers', v_new_row.id, 'worker_created',
      v_actor.actor_id, v_actor.actor_role, NULL, to_jsonb(v_new_row), NULL
    );
  ELSE
    SELECT * INTO v_old_row FROM public.workers WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: العامل غير موجود' USING ERRCODE = 'P0002';
    END IF;

    UPDATE public.workers
    SET
      worker_code = v_code,
      full_name = v_name,
      specialty = v_spec,
      phone = NULLIF(btrim(COALESCE(p_phone, '')), ''),
      worker_type = v_type,
      is_active = COALESCE(p_is_active, true),
      default_daily_rate = v_daily,
      base_monthly_salary = v_base,
      monthly_gov_fees = v_gov,
      monthly_other_allowances = v_other,
      allowances_breakdown = v_breakdown,
      paid_months_per_year = v_paid_months,
      effective_work_months_per_year = v_eff_months,
      work_days_per_month = v_work_days,
      loaded_monthly_cost = v_loaded_monthly,
      loaded_daily_rate = v_loaded_daily,
      notes = NULLIF(btrim(COALESCE(p_notes, '')), ''),
      updated_by = v_actor.actor_id
    WHERE id = p_id
    RETURNING * INTO v_new_row;

    PERFORM app_private.write_audit_log(
      'workers', v_new_row.id, 'worker_updated',
      v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old_row), to_jsonb(v_new_row), NULL
    );
  END IF;

  RETURN to_jsonb(v_new_row);
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_worker(
  text, text, text, text, uuid, text, boolean, numeric, numeric, numeric, numeric, jsonb, numeric, numeric, numeric, text
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_worker(
  text, text, text, text, uuid, text, boolean, numeric, numeric, numeric, numeric, jsonb, numeric, numeric, numeric, text
) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 8. RPC: public.create_or_update_payroll_sheet (admin, pm, finance)
--    Creates or replaces a DRAFT payroll sheet and its lines atomically.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_or_update_payroll_sheet(
  p_sheet_number text,
  p_sheet_type text,
  p_period_start date,
  p_period_end date,
  p_lines jsonb,
  p_project_id uuid DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_sheet_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_sheet_number text := NULLIF(btrim(COALESCE(p_sheet_number, '')), '');
  v_sheet_type text := lower(btrim(COALESCE(p_sheet_type, '')));
  v_sheet public.payroll_sheets%ROWTYPE;
  v_elem jsonb;
  v_worker_id uuid;
  v_worker public.workers%ROWTYPE;
  v_line_project_id uuid;
  v_is_unallocated boolean;
  v_days numeric(5,2);
  v_rate numeric(12,2);
  v_overtime numeric(12,2);
  v_deduction numeric(12,2);
  v_advance numeric(12,2);
  v_gross numeric(14,2);
  v_net numeric(14,2);
  v_tot_gross numeric(14,2) := 0;
  v_tot_adv numeric(14,2) := 0;
  v_tot_net numeric(14,2) := 0;
  v_tot_alloc numeric(14,2) := 0;
  v_tot_unalloc numeric(14,2) := 0;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'finance']);

  IF v_sheet_number IS NULL THEN
    RAISE EXCEPTION 'INVALID_SHEET_NUMBER: رقم كشف الأجور مطلوب' USING ERRCODE = '22023';
  END IF;

  IF v_sheet_type NOT IN ('temporary_weekly', 'permanent_allocation') THEN
    RAISE EXCEPTION 'INVALID_SHEET_TYPE: نوع الكشف غير صالح' USING ERRCODE = '22023';
  END IF;

  IF p_period_start IS NULL OR p_period_end IS NULL OR p_period_end < p_period_start THEN
    RAISE EXCEPTION 'INVALID_PERIOD: فترة الكشف غير صالحة' USING ERRCODE = '23514';
  END IF;

  IF v_sheet_type = 'temporary_weekly' AND p_project_id IS NULL THEN
    RAISE EXCEPTION 'PROJECT_REQUIRED: كشف العمالة المؤقتة الأسبوعي يجب ربطه بمشروع' USING ERRCODE = '22023';
  END IF;

  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'EMPTY_PAYROLL_LINES: يجب إضافة سطر واحد على الأقل داخل الكشف' USING ERRCODE = '22023';
  END IF;

  PERFORM set_config('app.payroll_rpc', '1', true);

  IF p_sheet_id IS NULL THEN
    INSERT INTO public.payroll_sheets (
      sheet_number, sheet_type, project_id, period_start, period_end,
      status, notes, created_by
    ) VALUES (
      v_sheet_number, v_sheet_type,
      CASE WHEN v_sheet_type = 'temporary_weekly' THEN p_project_id ELSE NULL END,
      p_period_start, p_period_end,
      'draft', NULLIF(btrim(COALESCE(p_notes, '')), ''), v_actor.actor_id
    )
    RETURNING * INTO v_sheet;
  ELSE
    SELECT * INTO v_sheet FROM public.payroll_sheets WHERE id = p_sheet_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: كشف الأجور غير موجود' USING ERRCODE = 'P0002';
    END IF;
    IF v_sheet.status <> 'draft' THEN
      RAISE EXCEPTION 'IMMUTABLE_PAYROLL_SHEET: لا يمكن تعديل كشف أجور بعد اعتماده أو عكسه' USING ERRCODE = '42501';
    END IF;

    UPDATE public.payroll_sheets
    SET
      sheet_number = v_sheet_number,
      sheet_type = v_sheet_type,
      project_id = CASE WHEN v_sheet_type = 'temporary_weekly' THEN p_project_id ELSE NULL END,
      period_start = p_period_start,
      period_end = p_period_end,
      notes = NULLIF(btrim(COALESCE(p_notes, '')), '')
    WHERE id = p_sheet_id
    RETURNING * INTO v_sheet;

    DELETE FROM public.payroll_sheet_lines WHERE sheet_id = p_sheet_id;
  END IF;

  FOR v_elem IN SELECT elem FROM jsonb_array_elements(p_lines) AS elem LOOP
    v_worker_id := NULLIF(btrim(COALESCE(v_elem->>'worker_id', '')), '')::uuid;
    SELECT * INTO v_worker FROM public.workers WHERE id = v_worker_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'WORKER_NOT_FOUND: أحد العمال المحددين غير موجود' USING ERRCODE = 'P0002';
    END IF;

    v_is_unallocated := COALESCE((v_elem->>'is_unallocated')::boolean, false);
    IF v_sheet_type = 'temporary_weekly' THEN
      v_is_unallocated := false;
      v_line_project_id := p_project_id;
    ELSE
      IF v_is_unallocated THEN
        v_line_project_id := NULL;
      ELSE
        v_line_project_id := NULLIF(btrim(COALESCE(v_elem->>'project_id', '')), '')::uuid;
        IF v_line_project_id IS NULL THEN
          v_is_unallocated := true;
        END IF;
      END IF;
    END IF;

    v_days := round(COALESCE((v_elem->>'days_worked')::numeric, 0), 2);
    v_overtime := round(COALESCE((v_elem->>'overtime_amount')::numeric, 0), 2);
    v_deduction := round(COALESCE((v_elem->>'deduction_amount')::numeric, 0), 2);
    v_advance := round(COALESCE((v_elem->>'advance_amount')::numeric, 0), 2);

    IF v_days < 0 OR v_overtime < 0 OR v_deduction < 0 OR v_advance < 0 THEN
      RAISE EXCEPTION 'INVALID_LINE_VALUES: القيم داخل سطر الكشف لا يمكن أن تكون سالبة' USING ERRCODE = '23514';
    END IF;

    -- Use optional override on draft ONLY for temporary workers; permanent uses loaded_daily_rate
    IF v_worker.worker_type = 'permanent' THEN
      v_rate := v_worker.loaded_daily_rate;
    ELSE
      v_rate := round(COALESCE(NULLIF((v_elem->>'daily_rate_snapshot')::numeric, 0), v_worker.default_daily_rate), 2);
    END IF;

    -- Gross earned = (days * rate) + overtime - deduction (advance NEVER alters project cost!)
    v_gross := round((v_days * v_rate) + v_overtime - v_deduction, 2);
    IF v_gross < 0 THEN
      RAISE EXCEPTION 'INVALID_GROSS_EARNED: الإجمالي المستحق للعامل لا يمكن أن يكون سالباً' USING ERRCODE = '23514';
    END IF;
    v_net := round(v_gross - v_advance, 2);

    INSERT INTO public.payroll_sheet_lines (
      sheet_id, worker_id, project_id, is_unallocated, attendance_days,
      days_worked, daily_rate_snapshot, overtime_amount, deduction_amount,
      advance_amount, gross_earned, net_payable, notes
    ) VALUES (
      v_sheet.id, v_worker.id, v_line_project_id, v_is_unallocated,
      COALESCE(v_elem->'attendance_days', '{}'::jsonb),
      v_days, v_rate, v_overtime, v_deduction,
      v_advance, v_gross, v_net, NULLIF(btrim(COALESCE(v_elem->>'notes', '')), '')
    );

    v_tot_gross := v_tot_gross + v_gross;
    v_tot_adv := v_tot_adv + v_advance;
    v_tot_net := v_tot_net + v_net;
    IF v_is_unallocated THEN
      v_tot_unalloc := v_tot_unalloc + v_gross;
    ELSE
      v_tot_alloc := v_tot_alloc + v_gross;
    END IF;
  END LOOP;

  UPDATE public.payroll_sheets
  SET
    total_gross_earned = round(v_tot_gross, 2),
    total_advances = round(v_tot_adv, 2),
    total_net_payable = round(v_tot_net, 2),
    total_allocated_cost = round(v_tot_alloc, 2),
    total_unallocated_cost = round(v_tot_unalloc, 2)
  WHERE id = v_sheet.id
  RETURNING * INTO v_sheet;

  PERFORM app_private.write_audit_log(
    'payroll_sheets', v_sheet.id,
    CASE WHEN p_sheet_id IS NULL THEN 'payroll_sheet_created' ELSE 'payroll_sheet_updated' END,
    v_actor.actor_id, v_actor.actor_role, NULL, to_jsonb(v_sheet), NULL
  );

  RETURN to_jsonb(v_sheet);
END;
$$;

REVOKE ALL ON FUNCTION public.create_or_update_payroll_sheet(text, text, date, date, jsonb, uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_or_update_payroll_sheet(text, text, date, date, jsonb, uuid, text, uuid) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 9. RPC: public.approve_payroll_sheet (admin, pm, finance) — IDEMPOTENT
--    1. Locks daily_rate_snapshot on every line from current worker loaded rate
--       (for permanent) or snapshotted line rate (for temporary).
--    2. Posts EXACTLY ONE aggregated actual_costs row per (sheet, project)
--       with category = 'labor' and NO worker names or individual salaries!
--    3. Unallocated permanent days are NOT posted to any project; they appear
--       in v_permanent_unallocated_costs as administrative/general overhead.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.approve_payroll_sheet(
  p_sheet_id uuid,
  p_idempotency_key uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_sheet public.payroll_sheets%ROWTYPE;
  v_line record;
  v_snap_rate numeric(12,2);
  v_gross numeric(14,2);
  v_net numeric(14,2);
  v_tot_gross numeric(14,2) := 0;
  v_tot_adv numeric(14,2) := 0;
  v_tot_net numeric(14,2) := 0;
  v_tot_alloc numeric(14,2) := 0;
  v_tot_unalloc numeric(14,2) := 0;
  v_proj_agg record;
  v_posted_count integer := 0;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'finance']);

  IF p_sheet_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_SHEET_ID: معرف كشف الأجور مطلوب' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_sheet
  FROM public.payroll_sheets
  WHERE id = p_sheet_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: كشف الأجور غير موجود' USING ERRCODE = 'P0002';
  END IF;

  -- Idempotent replay guard: same approved sheet returns cleanly with zero duplicate postings
  IF v_sheet.status = 'approved' THEN
    IF p_idempotency_key IS NULL OR v_sheet.approval_idempotency_key IS NOT DISTINCT FROM p_idempotency_key THEN
      RETURN jsonb_build_object(
        'sheet_id', v_sheet.id,
        'status', v_sheet.status,
        'idempotent_replay', true,
        'total_gross_earned', v_sheet.total_gross_earned,
        'total_allocated_cost', v_sheet.total_allocated_cost,
        'total_unallocated_cost', v_sheet.total_unallocated_cost,
        'total_net_payable', v_sheet.total_net_payable
      );
    ELSE
      RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT: هذا الكشف معتمد بالفعل بمفتاح مختلف' USING ERRCODE = '23505';
    END IF;
  END IF;

  IF v_sheet.status = 'reversed' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن اعتماد كشف أجور تم عكسه مسبقاً' USING ERRCODE = '23514';
  END IF;

  PERFORM set_config('app.payroll_rpc', '1', true);

  -- Snapshot rates & recompute every line server-side BEFORE transitioning to approved
  FOR v_line IN
    SELECT psl.*, w.worker_type, w.loaded_daily_rate AS cur_loaded_rate, w.default_daily_rate AS cur_default_rate
    FROM public.payroll_sheet_lines AS psl
    JOIN public.workers AS w ON w.id = psl.worker_id
    WHERE psl.sheet_id = p_sheet_id
    FOR UPDATE OF psl
  LOOP
    IF v_line.worker_type = 'permanent' THEN
      v_snap_rate := round(v_line.cur_loaded_rate, 2);
    ELSE
      v_snap_rate := round(COALESCE(NULLIF(v_line.daily_rate_snapshot, 0), v_line.cur_default_rate), 2);
    END IF;

    v_gross := round((v_line.days_worked * v_snap_rate) + v_line.overtime_amount - v_line.deduction_amount, 2);
    IF v_gross < 0 THEN
      RAISE EXCEPTION 'INVALID_GROSS_EARNED: الإجمالي المستحق لأحد السطور سالب' USING ERRCODE = '23514';
    END IF;
    v_net := round(v_gross - v_line.advance_amount, 2);

    UPDATE public.payroll_sheet_lines
    SET
      daily_rate_snapshot = v_snap_rate,
      gross_earned = v_gross,
      net_payable = v_net
    WHERE id = v_line.id;

    v_tot_gross := v_tot_gross + v_gross;
    v_tot_adv := v_tot_adv + v_line.advance_amount;
    v_tot_net := v_tot_net + v_net;
    IF v_line.is_unallocated OR v_line.project_id IS NULL THEN
      v_tot_unalloc := v_tot_unalloc + v_gross;
    ELSE
      v_tot_alloc := v_tot_alloc + v_gross;
    END IF;
  END LOOP;

  -- Post ONE aggregated labor cost entry per (sheet, project) WITHOUT worker names/salaries
  FOR v_proj_agg IN
    SELECT
      psl.project_id,
      round(SUM(psl.gross_earned), 2) AS total_project_gross
    FROM public.payroll_sheet_lines AS psl
    WHERE psl.sheet_id = p_sheet_id
      AND psl.is_unallocated = false
      AND psl.project_id IS NOT NULL
    GROUP BY psl.project_id
    HAVING SUM(psl.gross_earned) > 0
  LOOP
    INSERT INTO public.actual_costs (
      project_id,
      boq_item_id,
      cost_date,
      category,
      description,
      amount,
      reference_no,
      is_accrued,
      is_installed,
      status,
      created_by,
      approved_by,
      source_payroll_sheet_id,
      is_reversal
    ) VALUES (
      v_proj_agg.project_id,
      NULL,
      v_sheet.period_end,
      'labor'::public.cost_category,
      format('كشف أجور معتمد رقم %s للفترة من %s إلى %s (إجمالي العمالة بدون تفاصيل فردية)', v_sheet.sheet_number, v_sheet.period_start, v_sheet.period_end),
      v_proj_agg.total_project_gross,
      format('PAY-%s-%s', v_sheet.sheet_number, left(v_proj_agg.project_id::text, 8)),
      true,
      true,
      'approved'::public.approval_status,
      v_actor.actor_id,
      v_actor.actor_id,
      v_sheet.id,
      false
    )
    ON CONFLICT (source_payroll_sheet_id, project_id)
      WHERE source_payroll_sheet_id IS NOT NULL AND is_reversal = false
    DO NOTHING;

    v_posted_count := v_posted_count + 1;
  END LOOP;

  UPDATE public.payroll_sheets
  SET
    status = 'approved',
    approval_idempotency_key = p_idempotency_key,
    total_gross_earned = round(v_tot_gross, 2),
    total_advances = round(v_tot_adv, 2),
    total_net_payable = round(v_tot_net, 2),
    total_allocated_cost = round(v_tot_alloc, 2),
    total_unallocated_cost = round(v_tot_unalloc, 2),
    approved_by = v_actor.actor_id,
    approved_at = now()
  WHERE id = p_sheet_id
  RETURNING * INTO v_sheet;

  PERFORM app_private.write_audit_log(
    'payroll_sheets', v_sheet.id, 'payroll_sheet_approved',
    v_actor.actor_id, v_actor.actor_role, NULL,
    jsonb_build_object(
      'id', v_sheet.id,
      'sheet_number', v_sheet.sheet_number,
      'posted_projects_count', v_posted_count,
      'total_allocated_cost', v_sheet.total_allocated_cost,
      'total_unallocated_cost', v_sheet.total_unallocated_cost
    ),
    NULL
  );

  RETURN jsonb_build_object(
    'sheet_id', v_sheet.id,
    'status', v_sheet.status,
    'idempotent_replay', false,
    'posted_projects_count', v_posted_count,
    'total_gross_earned', v_sheet.total_gross_earned,
    'total_allocated_cost', v_sheet.total_allocated_cost,
    'total_unallocated_cost', v_sheet.total_unallocated_cost,
    'total_net_payable', v_sheet.total_net_payable
  );
END;
$$;

REVOKE ALL ON FUNCTION public.approve_payroll_sheet(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_payroll_sheet(uuid, uuid) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 10. RPC: public.reverse_payroll_sheet (admin, pm, finance)
--     Posts negative reversal entries in actual_costs; NEVER edits/deletes originals.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reverse_payroll_sheet(
  p_sheet_id uuid,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_sheet public.payroll_sheets%ROWTYPE;
  v_orig record;
  v_reversed_count integer := 0;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'finance']);

  IF p_sheet_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_SHEET_ID: معرف كشف الأجور مطلوب' USING ERRCODE = '22023';
  END IF;

  IF v_clean_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED: يجب ذكر سبب القيد العكسي' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_sheet
  FROM public.payroll_sheets
  WHERE id = p_sheet_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: كشف الأجور غير موجود' USING ERRCODE = 'P0002';
  END IF;

  IF v_sheet.status <> 'approved' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن عمل قيد عكسي إلا لكشف أجور معتمد' USING ERRCODE = '23514';
  END IF;

  PERFORM set_config('app.payroll_rpc', '1', true);

  FOR v_orig IN
    SELECT *
    FROM public.actual_costs AS ac
    WHERE ac.source_payroll_sheet_id = p_sheet_id
      AND ac.is_reversal = false
  LOOP
    INSERT INTO public.actual_costs (
      project_id,
      boq_item_id,
      cost_date,
      category,
      description,
      amount,
      reference_no,
      is_accrued,
      is_installed,
      status,
      created_by,
      approved_by,
      source_payroll_sheet_id,
      is_reversal,
      reversal_of_id
    ) VALUES (
      v_orig.project_id,
      NULL,
      app_private.riyadh_today(),
      'labor'::public.cost_category,
      format('قيد عكسي لكشف أجور معتمد رقم %s — السبب: %s', v_sheet.sheet_number, v_clean_reason),
      -abs(v_orig.amount),
      format('REV-PAY-%s-%s', v_sheet.sheet_number, left(v_orig.project_id::text, 8)),
      true,
      true,
      'approved'::public.approval_status,
      v_actor.actor_id,
      v_actor.actor_id,
      v_sheet.id,
      true,
      v_orig.id
    )
    ON CONFLICT (source_payroll_sheet_id, project_id)
      WHERE source_payroll_sheet_id IS NOT NULL AND is_reversal = true
    DO NOTHING;

    v_reversed_count := v_reversed_count + 1;
  END LOOP;

  UPDATE public.payroll_sheets
  SET
    status = 'reversed',
    reversed_by = v_actor.actor_id,
    reversed_at = now(),
    reversal_reason = v_clean_reason
  WHERE id = p_sheet_id
  RETURNING * INTO v_sheet;

  PERFORM app_private.write_audit_log(
    'payroll_sheets', v_sheet.id, 'payroll_sheet_reversed',
    v_actor.actor_id, v_actor.actor_role, NULL,
    jsonb_build_object('id', v_sheet.id, 'reversed_entries', v_reversed_count),
    v_clean_reason
  );

  RETURN jsonb_build_object(
    'sheet_id', v_sheet.id,
    'status', v_sheet.status,
    'reversed_entries', v_reversed_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reverse_payroll_sheet(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reverse_payroll_sheet(uuid, text) TO authenticated, service_role;

COMMIT;
