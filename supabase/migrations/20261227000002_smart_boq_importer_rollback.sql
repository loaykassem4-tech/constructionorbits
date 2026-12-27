-- ============================================================================
-- Rollback for: 20261227000002_smart_boq_importer.sql
-- Project:      Construction Orbits (كونستراكشن أوربتس)
-- Notes:        Transactional rollback that restores previous view, function,
--               and check constraint definitions.
--               SAFETY GUARD: Aborts with a clear message if any zero-qty rows
--               exist in public.boq_items rather than deleting or altering them.
-- ============================================================================

BEGIN;

-- 1. Safety guard: refuse to restore strict (contract_qty > 0) if zero-qty rows exist
DO $$
DECLARE
  v_zero_count bigint;
BEGIN
  SELECT COUNT(*)
  INTO v_zero_count
  FROM public.boq_items
  WHERE contract_qty <= 0;

  IF v_zero_count > 0 THEN
    RAISE EXCEPTION 'ROLLBACK_ABORTED: Cannot restore strict boq_items_contract_qty_check (contract_qty > 0) because % zero-quantity row(s) exist in public.boq_items. Review and resolve those rows manually before rolling back; no data was deleted or altered.', v_zero_count
      USING ERRCODE = '23514';
  END IF;
END
$$;

-- 2. Drop import_project_boq_items RPC
DROP FUNCTION IF EXISTS public.import_project_boq_items(uuid, uuid, text, text, text, text[], jsonb, integer);

-- 3. Restore previous public.v_boq_item_control definition (no version filter, security_invoker = true)
CREATE OR REPLACE VIEW public.v_boq_item_control
WITH (security_invoker = true) AS
SELECT
  b.id AS boq_item_id,
  b.project_id,
  b.item_code,
  b.specialty,
  b.title,
  b.unit,
  b.contract_qty,
  b.contract_total,
  b.budget_total AS bac,
  round(
    CASE
      WHEN (b.planned_start_date IS NULL OR b.planned_end_date IS NULL) THEN 0::numeric
      WHEN (CURRENT_DATE <= b.planned_start_date) THEN 0::numeric
      WHEN (CURRENT_DATE >= b.planned_end_date) THEN b.budget_total
      ELSE (
        b.budget_total * (
          (CURRENT_DATE - b.planned_start_date)::numeric
          / NULLIF((b.planned_end_date - b.planned_start_date)::numeric, 0::numeric)
        )
      )
    END,
    2
  ) AS planned_value_pv,
  COALESCE(
    sum(l.executed_qty) FILTER (WHERE l.status = 'approved'::public.approval_status),
    0::numeric
  ) AS total_executed_qty,
  COALESCE(
    sum(l.consultant_approved_qty) FILTER (WHERE l.status = 'approved'::public.approval_status),
    0::numeric
  ) AS total_consultant_approved_qty,
  COALESCE(
    sum(l.billed_qty) FILTER (WHERE l.status = 'approved'::public.approval_status),
    0::numeric
  ) AS total_billed_qty,
  round(
    LEAST(
      (
        COALESCE(
          sum(l.executed_qty) FILTER (WHERE l.status = 'approved'::public.approval_status),
          0::numeric
        ) / NULLIF(b.contract_qty, 0::numeric)
      ) * 100::numeric,
      100::numeric
    ),
    2
  ) AS progress_pct,
  round(
    LEAST(
      COALESCE(
        sum(l.executed_qty) FILTER (WHERE l.status = 'approved'::public.approval_status),
        0::numeric
      ) / NULLIF(b.contract_qty, 0::numeric),
      1::numeric
    ) * b.budget_total,
    2
  ) AS earned_value_ev,
  COALESCE(
    (
      SELECT sum(c.amount)
      FROM public.actual_costs c
      WHERE c.boq_item_id = b.id
        AND c.status = 'approved'::public.approval_status
        AND c.is_installed = true
    ),
    0::numeric
  ) AS actual_cost_ac
FROM public.boq_items b
LEFT JOIN public.site_daily_logs l
  ON l.boq_item_id = b.id
GROUP BY b.id;

ALTER VIEW public.v_boq_item_control SET (security_invoker = true);

-- 4. Restore previous public.get_daily_log_boq_options definition (from 20261227000001_auth_rbac_rls.sql)
CREATE OR REPLACE FUNCTION public.get_daily_log_boq_options(p_project_id uuid DEFAULT NULL)
RETURNS TABLE (
  id uuid,
  project_id uuid,
  item_code text,
  title text,
  unit text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text;
  v_assigned uuid[];
BEGIN
  v_role := app_private.current_active_role();
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED_OR_INACTIVE' USING ERRCODE = '42501';
  END IF;

  IF v_role = 'site_engineer' THEN
    v_assigned := app_private.current_assigned_projects();
    IF COALESCE(array_length(v_assigned, 1), 0) > 0 THEN
      RETURN QUERY
        SELECT b.id, b.project_id, b.item_code, b.title, b.unit
        FROM public.boq_items AS b
        WHERE b.project_id = ANY(v_assigned)
          AND (p_project_id IS NULL OR b.project_id = p_project_id)
        ORDER BY b.item_code ASC;
      RETURN;
    END IF;
  END IF;

  RETURN QUERY
    SELECT b.id, b.project_id, b.item_code, b.title, b.unit
    FROM public.boq_items AS b
    WHERE (p_project_id IS NULL OR b.project_id = p_project_id)
    ORDER BY b.item_code ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_daily_log_boq_options(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_daily_log_boq_options(uuid) TO authenticated, service_role;

-- 5. Restore previous public.approve_or_reject_daily_log definition (from 20261227000001_auth_rbac_rls.sql)
CREATE OR REPLACE FUNCTION public.approve_or_reject_daily_log(
  log_id uuid,
  decision text,
  reason text DEFAULT NULL,
  p_boq_item_id uuid DEFAULT NULL,
  p_executed_qty numeric DEFAULT NULL,
  p_consultant_approved_qty numeric DEFAULT NULL,
  p_billed_qty numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_role text;
  v_normalized_decision text;
  v_clean_reason text;
  v_old_log public.site_daily_logs%ROWTYPE;
  v_new_log public.site_daily_logs%ROWTYPE;
  v_final_boq_item_id uuid;
  v_final_executed_qty numeric;
  v_final_consultant_qty numeric;
  v_final_billed_qty numeric;
  v_project_boq_count bigint;
  v_boq_belongs boolean;
BEGIN
  v_actor_id := auth.uid();
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: يجب تسجيل الدخول أولاً'
      USING ERRCODE = '42501';
  END IF;

  v_actor_role := app_private.current_active_role();
  IF v_actor_role IS NULL OR v_actor_role NOT IN ('admin', 'pm', 'tech_office') THEN
    RAISE EXCEPTION 'FORBIDDEN: غير مصرح لك باعتماد أو رفض تقارير الموقع اليومية'
      USING ERRCODE = '42501';
  END IF;

  IF log_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_LOG_ID: معرف التقرير اليومي مطلوب'
      USING ERRCODE = '22023';
  END IF;

  v_normalized_decision := lower(btrim(COALESCE(decision, '')));
  IF v_normalized_decision IN ('approve', 'approved') THEN
    v_normalized_decision := 'approved';
  ELSIF v_normalized_decision IN ('reject', 'rejected') THEN
    v_normalized_decision := 'rejected';
  ELSE
    RAISE EXCEPTION 'INVALID_DECISION: القرار يجب أن يكون approved أو rejected'
      USING ERRCODE = '22023';
  END IF;

  v_clean_reason := NULLIF(btrim(COALESCE(reason, '')), '');
  IF v_normalized_decision = 'rejected' AND v_clean_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED: يجب ذكر سبب الرفض عند رفض التقرير اليومي'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_old_log
  FROM public.site_daily_logs
  WHERE id = log_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: التقرير اليومي المطلوب غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_old_log.status::text <> 'submitted' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن البت في التقرير إلا إذا كانت حالته submitted (الحالة الحالية: %)', v_old_log.status::text
      USING ERRCODE = '23514';
  END IF;

  IF v_old_log.created_by IS NOT NULL AND v_old_log.created_by = v_actor_id THEN
    RAISE EXCEPTION 'SELF_APPROVAL_FORBIDDEN: لا يمكنك اعتماد أو مراجعة تقرير قمت بإنشائه بنفسك'
      USING ERRCODE = '42501';
  END IF;

  IF v_normalized_decision = 'approved' THEN
    v_final_boq_item_id := COALESCE(p_boq_item_id, v_old_log.boq_item_id);
    v_final_executed_qty := COALESCE(p_executed_qty, v_old_log.executed_qty, 0);
    v_final_consultant_qty := COALESCE(p_consultant_approved_qty, v_old_log.consultant_approved_qty, v_final_executed_qty);
    v_final_billed_qty := COALESCE(p_billed_qty, v_old_log.billed_qty, 0);

    IF v_final_executed_qty < 0 OR v_final_consultant_qty < 0 OR v_final_billed_qty < 0 THEN
      RAISE EXCEPTION 'INVALID_QUANTITIES: الكميات يجب أن تكون أكبر من أو تساوي صفر'
        USING ERRCODE = '22023';
    END IF;

    IF v_final_consultant_qty > v_final_executed_qty THEN
      RAISE EXCEPTION 'INVALID_QUANTITIES: معتمد الاستشاري يجب ألا يتجاوز الكمية المنفذة'
        USING ERRCODE = '22023';
    END IF;

    IF v_final_billed_qty > v_final_consultant_qty THEN
      RAISE EXCEPTION 'INVALID_QUANTITIES: الكمية المفوترة يجب ألا تتجاوز معتمد الاستشاري'
        USING ERRCODE = '22023';
    END IF;

    IF v_old_log.project_id IS NOT NULL THEN
      SELECT COUNT(*)
      INTO v_project_boq_count
      FROM public.boq_items AS b
      WHERE b.project_id = v_old_log.project_id;

      IF v_project_boq_count > 0 AND v_final_boq_item_id IS NULL THEN
        RAISE EXCEPTION 'BOQ_REQUIRED: يجب ربط التقرير ببند من جدول الكميات (BOQ) قبل الاعتماد'
          USING ERRCODE = '22023';
      END IF;

      IF v_final_boq_item_id IS NOT NULL THEN
        SELECT EXISTS (
          SELECT 1
          FROM public.boq_items AS b
          WHERE b.id = v_final_boq_item_id
            AND b.project_id = v_old_log.project_id
        )
        INTO v_boq_belongs;

        IF NOT v_boq_belongs THEN
          RAISE EXCEPTION 'INVALID_BOQ_PROJECT: بند جدول الكميات المحدد لا ينتمي إلى هذا المشروع'
            USING ERRCODE = '22023';
        END IF;
      END IF;
    ELSIF v_final_boq_item_id IS NOT NULL THEN
      RAISE EXCEPTION 'INVALID_BOQ_PROJECT: لا يمكن ربط بند جدول كميات بتقرير غير مرتبط بمشروع'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  PERFORM set_config('app.daily_log_rpc', '1', true);

  IF v_normalized_decision = 'approved' THEN
    UPDATE public.site_daily_logs
    SET
      status = ('approved'::text)::public.approval_status,
      boq_item_id = v_final_boq_item_id,
      executed_qty = v_final_executed_qty,
      consultant_approved_qty = v_final_consultant_qty,
      billed_qty = v_final_billed_qty,
      approved_by = v_actor_id,
      approved_at = now(),
      rejection_reason = NULL
    WHERE id = log_id
    RETURNING * INTO v_new_log;
  ELSE
    UPDATE public.site_daily_logs
    SET
      status = ('rejected'::text)::public.approval_status,
      approved_by = NULL,
      approved_at = NULL,
      rejection_reason = v_clean_reason
    WHERE id = log_id
    RETURNING * INTO v_new_log;
  END IF;

  INSERT INTO public.audit_logs (
    table_name,
    record_id,
    action,
    actor_id,
    actor_role,
    changed_by,
    changed_at,
    old_data,
    new_data
  ) VALUES (
    'site_daily_logs',
    v_new_log.id,
    CASE WHEN v_normalized_decision = 'approved' THEN 'daily_log_approved' ELSE 'daily_log_rejected' END,
    v_actor_id,
    v_actor_role,
    v_actor_id,
    now(),
    to_jsonb(v_old_log),
    to_jsonb(v_new_log) || jsonb_build_object(
      'decision', v_normalized_decision,
      'reason', v_clean_reason
    )
  );

  RETURN jsonb_build_object(
    'id', v_new_log.id,
    'status', v_new_log.status::text,
    'approved_by', v_new_log.approved_by,
    'approved_at', v_new_log.approved_at,
    'rejection_reason', v_new_log.rejection_reason
  );
END;
$$;

REVOKE ALL ON FUNCTION public.approve_or_reject_daily_log(uuid, text, text, uuid, numeric, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_or_reject_daily_log(uuid, text, text, uuid, numeric, numeric, numeric) TO authenticated, service_role;

-- 6. Restore strict check constraint (safe because step 1 confirmed zero_count = 0)
ALTER TABLE public.boq_items
  DROP CONSTRAINT IF EXISTS boq_items_contract_qty_check;

ALTER TABLE public.boq_items
  ADD CONSTRAINT boq_items_contract_qty_check
  CHECK (contract_qty > 0);

COMMIT;
