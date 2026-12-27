-- ============================================================================
-- Migration: 20261227000005_vo_and_actual_costs_rpcs.sql
-- Project:   Construction Orbits (كونستراكشن أوربتس)
-- Purpose:   Close backend gaps for F3 (Variation Orders lifecycle) and
--            F4 (Actual Costs entry) with strict RPC-only writes, tightened
--            actual_costs SELECT RLS, case-insensitive CO uniqueness, and
--            idempotency protection.
--
-- Project-level scoping note:
--   No membership/organization scoping exists for non-site_engineer roles
--   in the database (public.can_read_project returns true for all active
--   admin/pm/tech_office/finance/procurement users). All RPCs below enforce
--   role-level authorization via app_private.require_actor_role(...) BEFORE
--   any table lookup, using ERRCODE 42501.
--
-- Notes:
--   Atomic (all or nothing). Do NOT apply to production or shared DB.
--   See supabase/rollbacks/20261227000005_vo_and_actual_costs_rpcs_rollback.sql
--   for exact rollback.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Pre-flight check: refuse migration if case/space-insensitive CO duplicates exist
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_dup_count bigint;
BEGIN
  SELECT COUNT(*)
  INTO v_dup_count
  FROM (
    SELECT project_id, lower(btrim(co_number))
    FROM public.change_orders
    GROUP BY project_id, lower(btrim(co_number))
    HAVING COUNT(*) > 1
  ) AS dups;

  IF v_dup_count > 0 THEN
    RAISE EXCEPTION 'PREFLIGHT_FAILED: Found % case/whitespace-insensitive duplicate (project_id, co_number) group(s) in public.change_orders. Resolve before migrating.', v_dup_count
      USING ERRCODE = '23505';
  END IF;
END
$$;

-- ----------------------------------------------------------------------------
-- 2. Additive columns & unique indexes
-- ----------------------------------------------------------------------------
ALTER TABLE public.change_orders
  ADD COLUMN IF NOT EXISTS rejection_reason text;

CREATE UNIQUE INDEX IF NOT EXISTS uq_change_orders_project_co_number_norm
  ON public.change_orders (project_id, lower(btrim(co_number)));

ALTER TABLE public.actual_costs
  ADD COLUMN IF NOT EXISTS idempotency_key uuid;

CREATE UNIQUE INDEX IF NOT EXISTS uq_actual_costs_actor_idempotency_key
  ON public.actual_costs (created_by, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 3. Revoke direct table writes & tighten actual_costs SELECT RLS
--    (Previously authenticated had default DML grants gated only by RLS;
--     confirmed zero direct DML in app/, components/, and lib/.)
-- ----------------------------------------------------------------------------
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.change_orders FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.change_orders TO authenticated;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.actual_costs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.actual_costs TO authenticated;

DROP POLICY IF EXISTS coc_change_orders_write ON public.change_orders;
DROP POLICY IF EXISTS coc_actual_costs_write_finance_roles ON public.actual_costs;

-- Restrict actual_costs SELECT to admin, pm, tech_office, finance ONLY
-- (removes procurement, matching lib/permissions.ts costing:read).
-- Note: Permissive policies on actual_costs are dropped in 20261227000001 before
-- recreating coc_actual_costs_select_financial_roles, so this is the sole SELECT policy.
DROP POLICY IF EXISTS coc_actual_costs_select_financial_roles ON public.actual_costs;
CREATE POLICY coc_actual_costs_select_financial_roles
  ON public.actual_costs
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance'])
  );

-- ----------------------------------------------------------------------------
-- 4. RPC: public.create_change_order (admin, pm, tech_office)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_change_order(
  p_project_id uuid,
  p_co_number text,
  p_description text,
  p_schedule_impact_days integer DEFAULT 0,
  p_submit boolean DEFAULT true
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_co_number text;
  v_description text;
  v_project_status text;
  v_target_status public.approval_status;
  v_new_co public.change_orders%ROWTYPE;
  v_constraint text;
BEGIN
  -- 1) Authorize BEFORE any lookup
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  -- 2) Explicit NULL & input validation
  IF p_project_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_PROJECT_ID: معرف المشروع مطلوب'
      USING ERRCODE = '22023';
  END IF;

  IF p_co_number IS NULL THEN
    RAISE EXCEPTION 'INVALID_CO_NUMBER: رقم أمر التغيير مطلوب'
      USING ERRCODE = '22023';
  END IF;
  v_co_number := NULLIF(btrim(p_co_number), '');
  IF v_co_number IS NULL OR length(v_co_number) > 80 THEN
    RAISE EXCEPTION 'INVALID_CO_NUMBER: رقم أمر التغيير مطلوب ويجب ألا يتجاوز 80 حرفاً'
      USING ERRCODE = '22023';
  END IF;

  IF p_description IS NULL THEN
    RAISE EXCEPTION 'INVALID_CO_DESCRIPTION: وصف أمر التغيير مطلوب'
      USING ERRCODE = '22023';
  END IF;
  v_description := NULLIF(btrim(p_description), '');
  IF v_description IS NULL OR length(v_description) > 2000 THEN
    RAISE EXCEPTION 'INVALID_CO_DESCRIPTION: وصف أمر التغيير مطلوب ويجب ألا يتجاوز 2000 حرف'
      USING ERRCODE = '22023';
  END IF;

  IF p_schedule_impact_days IS NULL OR p_schedule_impact_days < 0 THEN
    RAISE EXCEPTION 'INVALID_SCHEDULE_IMPACT: الأثر الزمني يجب أن يكون صفراً أو أكثر'
      USING ERRCODE = '23514';
  END IF;

  IF p_submit IS NULL THEN
    RAISE EXCEPTION 'INVALID_SUBMIT_FLAG: خيار الإرسال للاعتماد غير صالح'
      USING ERRCODE = '22023';
  END IF;

  -- 3) Lock project FOR SHARE & enforce writable status
  SELECT p.status
  INTO v_project_status
  FROM public.projects AS p
  WHERE p.id = p_project_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROJECT_NOT_FOUND: المشروع غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_project_status IS NULL OR v_project_status NOT IN ('planning', 'active', 'on_hold') THEN
    RAISE EXCEPTION 'PROJECT_NOT_WRITABLE: لا يمكن إنشاء أمر تغيير لمشروع مغلق أو ملغي أو بحالة غير صالحة'
      USING ERRCODE = '23514';
  END IF;

  -- 4) Insert VO
  v_target_status := CASE
    WHEN p_submit THEN 'submitted'::public.approval_status
    ELSE 'draft'::public.approval_status
  END;

  BEGIN
    INSERT INTO public.change_orders (
      project_id,
      co_number,
      description,
      schedule_impact_days,
      status,
      created_by,
      approved_by,
      approved_at
    ) VALUES (
      p_project_id,
      v_co_number,
      v_description,
      p_schedule_impact_days,
      v_target_status,
      v_actor.actor_id,
      NULL,
      NULL
    )
    RETURNING * INTO v_new_co;
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint IN ('uq_change_orders_project_co_number_norm', 'change_orders_project_id_co_number_key') THEN
      RAISE EXCEPTION 'DUPLICATE_CO_NUMBER: رقم أمر التغيير مستخدم بالفعل في هذا المشروع'
        USING ERRCODE = '23505';
    END IF;
    RAISE EXCEPTION 'DUPLICATE_CO_NUMBER: رقم أمر التغيير مستخدم بالفعل في هذا المشروع'
      USING ERRCODE = '23505';
  END;

  -- 5) Audit in same transaction
  PERFORM app_private.write_audit_log(
    'change_orders',
    v_new_co.id,
    'change_order_created',
    v_actor.actor_id,
    v_actor.actor_role,
    NULL,
    to_jsonb(v_new_co),
    NULL
  );

  RETURN v_new_co.id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_change_order(uuid, text, text, integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_change_order(uuid, text, text, integer, boolean) TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. RPC: public.submit_change_order (admin, pm, tech_office)
--    Transitions strictly from 'draft' -> 'submitted'.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_change_order(
  p_change_order_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_project_id uuid;
  v_project_status text;
  v_old_co public.change_orders%ROWTYPE;
  v_new_co public.change_orders%ROWTYPE;
BEGIN
  -- 1) Authorize BEFORE any lookup
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  IF p_change_order_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_CHANGE_ORDER_ID: معرف أمر التغيير مطلوب'
      USING ERRCODE = '22023';
  END IF;

  -- 2) Resolve project_id, then lock project FOR SHARE -> change_order FOR UPDATE
  SELECT co.project_id
  INTO v_project_id
  FROM public.change_orders AS co
  WHERE co.id = p_change_order_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: أمر التغيير غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  SELECT p.status
  INTO v_project_status
  FROM public.projects AS p
  WHERE p.id = v_project_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROJECT_NOT_FOUND: المشروع غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_project_status IS NULL OR v_project_status NOT IN ('planning', 'active', 'on_hold') THEN
    RAISE EXCEPTION 'PROJECT_NOT_WRITABLE: لا يمكن إرسال أمر تغيير لمشروع مغلق أو ملغي أو بحالة غير صالحة'
      USING ERRCODE = '23514';
  END IF;

  SELECT *
  INTO v_old_co
  FROM public.change_orders AS co
  WHERE co.id = p_change_order_id
  FOR UPDATE;

  IF v_old_co.status IS NULL OR v_old_co.status::text <> 'draft' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن إرسال أمر التغيير إلا من حالة draft (الحالة الحالية: %)', COALESCE(v_old_co.status::text, 'NULL')
      USING ERRCODE = '23514';
  END IF;

  UPDATE public.change_orders
  SET status = 'submitted'::public.approval_status
  WHERE id = p_change_order_id
  RETURNING * INTO v_new_co;

  PERFORM app_private.write_audit_log(
    'change_orders',
    v_new_co.id,
    'change_order_submitted',
    v_actor.actor_id,
    v_actor.actor_role,
    to_jsonb(v_old_co),
    to_jsonb(v_new_co),
    NULL
  );

  RETURN v_new_co.id;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_change_order(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_change_order(uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. RPC: public.reject_change_order (admin, pm)
--    Transitions strictly from 'submitted' -> 'rejected' (final).
--    Leaves approved_by / approved_at NULL. Stores & logs rejection_reason.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reject_change_order(
  p_change_order_id uuid,
  p_reason text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_clean_reason text;
  v_project_id uuid;
  v_project_status text;
  v_old_co public.change_orders%ROWTYPE;
  v_new_co public.change_orders%ROWTYPE;
BEGIN
  -- 1) Authorize BEFORE any lookup
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm']);

  IF p_change_order_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_CHANGE_ORDER_ID: معرف أمر التغيير مطلوب'
      USING ERRCODE = '22023';
  END IF;

  IF p_reason IS NULL THEN
    RAISE EXCEPTION 'INVALID_REASON: سبب رفض أمر التغيير مطلوب'
      USING ERRCODE = '22023';
  END IF;
  v_clean_reason := NULLIF(btrim(p_reason), '');
  IF v_clean_reason IS NULL OR length(v_clean_reason) > 1000 THEN
    RAISE EXCEPTION 'INVALID_REASON: سبب رفض أمر التغيير مطلوب ويجب ألا يتجاوز 1000 حرف'
      USING ERRCODE = '22023';
  END IF;

  -- 2) Resolve project_id, then lock project FOR SHARE -> change_order FOR UPDATE
  SELECT co.project_id
  INTO v_project_id
  FROM public.change_orders AS co
  WHERE co.id = p_change_order_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: أمر التغيير غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  SELECT p.status
  INTO v_project_status
  FROM public.projects AS p
  WHERE p.id = v_project_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROJECT_NOT_FOUND: المشروع غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_project_status IS NULL OR v_project_status NOT IN ('planning', 'active', 'on_hold') THEN
    RAISE EXCEPTION 'PROJECT_NOT_WRITABLE: لا يمكن رفض أمر تغيير لمشروع مغلق أو ملغي أو بحالة غير صالحة'
      USING ERRCODE = '23514';
  END IF;

  SELECT *
  INTO v_old_co
  FROM public.change_orders AS co
  WHERE co.id = p_change_order_id
  FOR UPDATE;

  IF v_old_co.status IS NULL OR v_old_co.status::text <> 'submitted' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن رفض أمر التغيير إلا من حالة submitted (الحالة الحالية: %)', COALESCE(v_old_co.status::text, 'NULL')
      USING ERRCODE = '23514';
  END IF;

  UPDATE public.change_orders
  SET
    status = 'rejected'::public.approval_status,
    rejection_reason = v_clean_reason,
    approved_by = NULL,
    approved_at = NULL
  WHERE id = p_change_order_id
  RETURNING * INTO v_new_co;

  PERFORM app_private.write_audit_log(
    'change_orders',
    v_new_co.id,
    'change_order_rejected',
    v_actor.actor_id,
    v_actor.actor_role,
    to_jsonb(v_old_co),
    to_jsonb(v_new_co),
    v_clean_reason
  );

  RETURN v_new_co.id;
END;
$$;

REVOKE ALL ON FUNCTION public.reject_change_order(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reject_change_order(uuid, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 7. RPC: public.record_actual_cost (admin, pm, finance)
--    Locks BOQ advisory lock + project FOR SHARE + latest BOQ row FOR SHARE.
--    Supports idempotency replay before INSERT. Generic duplicate reference_no error.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_actual_cost(
  p_project_id uuid,
  p_boq_item_id uuid,
  p_cost_date date,
  p_category public.cost_category,
  p_amount numeric,
  p_description text DEFAULT NULL,
  p_reference_no text DEFAULT NULL,
  p_is_accrued boolean DEFAULT true,
  p_is_installed boolean DEFAULT true,
  p_idempotency_key uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_description text;
  v_reference_no text;
  v_today date;
  v_existing public.actual_costs%ROWTYPE;
  v_project_status text;
  v_boq public.boq_items%ROWTYPE;
  v_latest_version integer;
  v_new_cost public.actual_costs%ROWTYPE;
  v_constraint text;
BEGIN
  -- 1) Authorize BEFORE any lookup
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'finance']);

  -- 2) Explicit NULL & input validation
  IF p_project_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_PROJECT_ID: معرف المشروع مطلوب'
      USING ERRCODE = '22023';
  END IF;

  IF p_boq_item_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_BOQ_ITEM_ID: معرف بند جدول الكميات مطلوب'
      USING ERRCODE = '22023';
  END IF;

  IF p_cost_date IS NULL THEN
    RAISE EXCEPTION 'INVALID_COST_DATE: تاريخ التكلفة مطلوب'
      USING ERRCODE = '22023';
  END IF;

  IF p_category IS NULL THEN
    RAISE EXCEPTION 'INVALID_CATEGORY: تصنيف التكلفة مطلوب'
      USING ERRCODE = '22023';
  END IF;

  IF p_is_accrued IS NULL OR p_is_installed IS NULL THEN
    RAISE EXCEPTION 'INVALID_BOOL_FLAG: حقول الاستحقاق والتركيب لا تقبل قيمة فارغة'
      USING ERRCODE = '22023';
  END IF;

  -- Reject NULL, NaN, Infinity, -Infinity, <= 0, overflow >= 10^12, or > 2 decimals
  IF p_amount IS NULL
     OR p_amount = 'NaN'::numeric
     OR p_amount = 'Infinity'::numeric
     OR p_amount = '-Infinity'::numeric THEN
    RAISE EXCEPTION 'INVALID_AMOUNT: مبلغ التكلفة يجب أن يكون رقماً حقيقياً صالحاً'
      USING ERRCODE = '23514';
  END IF;

  IF p_amount <= 0 OR p_amount >= 1000000000000::numeric THEN
    RAISE EXCEPTION 'INVALID_AMOUNT: مبلغ التكلفة يجب أن يكون أكبر من صفر وأقل من تريليون ريال'
      USING ERRCODE = '23514';
  END IF;

  IF p_amount <> round(p_amount, 2) THEN
    RAISE EXCEPTION 'INVALID_AMOUNT: مبلغ التكلفة يقبل منزلتين عشريتين كحد أقصى'
      USING ERRCODE = '23514';
  END IF;

  v_today := app_private.riyadh_today();
  IF p_cost_date > v_today THEN
    RAISE EXCEPTION 'INVALID_COST_DATE: تاريخ التكلفة لا يمكن أن يكون في المستقبل'
      USING ERRCODE = '23514';
  END IF;

  v_description := NULLIF(btrim(COALESCE(p_description, '')), '');
  IF v_description IS NOT NULL AND length(v_description) > 2000 THEN
    RAISE EXCEPTION 'INVALID_DESCRIPTION: وصف التكلفة يجب ألا يتجاوز 2000 حرف'
      USING ERRCODE = '22023';
  END IF;

  v_reference_no := NULLIF(btrim(COALESCE(p_reference_no, '')), '');
  IF v_reference_no IS NOT NULL AND length(v_reference_no) > 120 THEN
    RAISE EXCEPTION 'INVALID_REFERENCE_NO: الرقم المرجعي يجب ألا يتجاوز 120 حرفاً'
      USING ERRCODE = '22023';
  END IF;

  -- 3) Idempotency check BEFORE project/BOQ locks and BEFORE insert
  IF p_idempotency_key IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(
      hashtextextended('record_actual_cost_idem:' || v_actor.actor_id::text || ':' || p_idempotency_key::text, 0)
    );

    SELECT *
    INTO v_existing
    FROM public.actual_costs AS ac
    WHERE ac.created_by = v_actor.actor_id
      AND ac.idempotency_key = p_idempotency_key;

    IF FOUND THEN
      IF v_existing.project_id IS NOT DISTINCT FROM p_project_id
         AND v_existing.boq_item_id IS NOT DISTINCT FROM p_boq_item_id
         AND v_existing.cost_date IS NOT DISTINCT FROM p_cost_date
         AND v_existing.category IS NOT DISTINCT FROM p_category
         AND v_existing.amount IS NOT DISTINCT FROM p_amount
         AND v_existing.description IS NOT DISTINCT FROM v_description
         AND v_existing.reference_no IS NOT DISTINCT FROM v_reference_no
         AND v_existing.is_accrued IS NOT DISTINCT FROM p_is_accrued
         AND v_existing.is_installed IS NOT DISTINCT FROM p_is_installed THEN
        RETURN v_existing.id;
      ELSE
        RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT: مفتاح عدم التكرار مستخدم مسبقاً ببيانات مختلفة'
          USING ERRCODE = '23505';
      END IF;
    END IF;
  END IF;

  -- 4) Acquire BOQ versioning advisory lock (matches import_project_boq_items)
  PERFORM pg_advisory_xact_lock(
    hashtextextended('import_project_boq_items:' || p_project_id::text, 0)
  );

  -- 5) Lock project FOR SHARE & enforce writable status
  SELECT p.status
  INTO v_project_status
  FROM public.projects AS p
  WHERE p.id = p_project_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROJECT_NOT_FOUND: المشروع غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_project_status IS NULL OR v_project_status NOT IN ('planning', 'active', 'on_hold') THEN
    RAISE EXCEPTION 'PROJECT_NOT_WRITABLE: لا يمكن تسجيل تكلفة فعلية لمشروع مغلق أو ملغي أو بحالة غير صالحة'
      USING ERRCODE = '23514';
  END IF;

  -- 6) Lock & validate BOQ item belongs to project and latest BOQ version
  SELECT *
  INTO v_boq
  FROM public.boq_items AS b
  WHERE b.id = p_boq_item_id
  FOR SHARE;

  IF NOT FOUND OR v_boq.project_id IS DISTINCT FROM p_project_id THEN
    RAISE EXCEPTION 'INVALID_BOQ_ITEM: بند جدول الكميات لا ينتمي إلى هذا المشروع'
      USING ERRCODE = '22023';
  END IF;

  SELECT MAX(b.version_number)
  INTO v_latest_version
  FROM public.boq_items AS b
  WHERE b.project_id = p_project_id;

  IF v_boq.version_number IS DISTINCT FROM v_latest_version THEN
    RAISE EXCEPTION 'STALE_BOQ_VERSION: لا يمكن تسجيل تكلفة فعلية على إصدار قديم من جدول الكميات'
      USING ERRCODE = '23514';
  END IF;

  -- 7) Insert approved actual cost (generic error for duplicate reference_no)
  BEGIN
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
      idempotency_key
    ) VALUES (
      p_project_id,
      p_boq_item_id,
      p_cost_date,
      p_category,
      v_description,
      p_amount,
      v_reference_no,
      p_is_accrued,
      p_is_installed,
      'approved'::public.approval_status,
      v_actor.actor_id,
      v_actor.actor_id,
      p_idempotency_key
    )
    RETURNING * INTO v_new_cost;
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint = 'actual_costs_reference_no_key' THEN
      RAISE EXCEPTION 'DUPLICATE_REFERENCE_NO: الرقم المرجعي مستخدم بالفعل'
        USING ERRCODE = '23505';
    END IF;
    RAISE EXCEPTION 'DUPLICATE_RECORD: تعذر حفظ السجل بسبب تعارض مع سجل موجود'
      USING ERRCODE = '23505';
  END;

  -- 8) Audit in same transaction
  PERFORM app_private.write_audit_log(
    'actual_costs',
    v_new_cost.id,
    'actual_cost_recorded',
    v_actor.actor_id,
    v_actor.actor_role,
    NULL,
    to_jsonb(v_new_cost),
    NULL
  );

  RETURN v_new_cost.id;
END;
$$;

REVOKE ALL ON FUNCTION public.record_actual_cost(uuid, uuid, date, public.cost_category, numeric, text, text, boolean, boolean, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_actual_cost(uuid, uuid, date, public.cost_category, numeric, text, text, boolean, boolean, uuid) TO authenticated;

COMMIT;
