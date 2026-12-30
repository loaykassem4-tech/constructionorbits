-- ============================================================================
-- Migration: 20261230000019_p6_cpm_fields_and_site_eng_rls.sql
-- Project:   Construction Orbits (كونستراكشن أوربتس)
-- Phase:     Phase 10A-1 — P6 CPM Fields & Site Engineer Scoped Read RLS
-- Notes:     Additive and reversible. Do NOT edit 000010 or earlier migrations.
--            - Adds nullable CPM fields:
--                * p6_calendars.clndr_data
--                * p6_activities.cstr_type, cstr_date, cstr_type2, cstr_date2,
--                  late_start_date, late_end_date
--            - Updates append_p6_import_chunk and v_p6_active_activities.
--            - Updates SELECT RLS on p6_* tables and v_p6_active_activities so
--              site_engineer can read ready schedules for assigned projects only
--              via app_private.is_assigned_to_project(project_id).
--            - Verified: zero cost/SAR/budget/rate columns exist on any p6_* table.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Additive nullable columns on p6_calendars and p6_activities
-- ----------------------------------------------------------------------------
ALTER TABLE public.p6_calendars
  ADD COLUMN IF NOT EXISTS clndr_data text;

ALTER TABLE public.p6_activities
  ADD COLUMN IF NOT EXISTS cstr_type text,
  ADD COLUMN IF NOT EXISTS cstr_date date,
  ADD COLUMN IF NOT EXISTS cstr_type2 text,
  ADD COLUMN IF NOT EXISTS cstr_date2 date,
  ADD COLUMN IF NOT EXISTS late_start_date date,
  ADD COLUMN IF NOT EXISTS late_end_date date;

-- ----------------------------------------------------------------------------
-- 2. Update SELECT RLS on p6_* tables (site_engineer scoped to assigned projects)
--    Writes remain RPC-only (admin, pm, tech_office). No cost/SAR columns exist.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS coc_p6_import_batches_select ON public.p6_import_batches;
CREATE POLICY coc_p6_import_batches_select
  ON public.p6_import_batches
  FOR SELECT
  TO authenticated
  USING (
    (
      app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
      AND (status = 'ready' OR imported_by = auth.uid())
    )
    OR (
      app_private.current_active_role() = 'site_engineer'
      AND status = 'ready'
      AND app_private.is_assigned_to_project(project_id)
    )
  );

DROP POLICY IF EXISTS coc_p6_calendars_select ON public.p6_calendars;
CREATE POLICY coc_p6_calendars_select
  ON public.p6_calendars
  FOR SELECT
  TO authenticated
  USING (
    (
      app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
      AND EXISTS (
        SELECT 1 FROM public.p6_import_batches AS b
        WHERE b.id = batch_id AND (b.status = 'ready' OR b.imported_by = auth.uid())
      )
    )
    OR (
      app_private.current_active_role() = 'site_engineer'
      AND EXISTS (
        SELECT 1 FROM public.p6_import_batches AS b
        WHERE b.id = batch_id
          AND b.status = 'ready'
          AND app_private.is_assigned_to_project(b.project_id)
      )
    )
  );

DROP POLICY IF EXISTS coc_p6_wbs_nodes_select ON public.p6_wbs_nodes;
CREATE POLICY coc_p6_wbs_nodes_select
  ON public.p6_wbs_nodes
  FOR SELECT
  TO authenticated
  USING (
    (
      app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
      AND EXISTS (
        SELECT 1 FROM public.p6_import_batches AS b
        WHERE b.id = batch_id AND (b.status = 'ready' OR b.imported_by = auth.uid())
      )
    )
    OR (
      app_private.current_active_role() = 'site_engineer'
      AND EXISTS (
        SELECT 1 FROM public.p6_import_batches AS b
        WHERE b.id = batch_id
          AND b.status = 'ready'
          AND app_private.is_assigned_to_project(b.project_id)
      )
    )
  );

DROP POLICY IF EXISTS coc_p6_activities_select ON public.p6_activities;
CREATE POLICY coc_p6_activities_select
  ON public.p6_activities
  FOR SELECT
  TO authenticated
  USING (
    (
      app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
      AND EXISTS (
        SELECT 1 FROM public.p6_import_batches AS b
        WHERE b.id = batch_id AND (b.status = 'ready' OR b.imported_by = auth.uid())
      )
    )
    OR (
      app_private.current_active_role() = 'site_engineer'
      AND EXISTS (
        SELECT 1 FROM public.p6_import_batches AS b
        WHERE b.id = batch_id
          AND b.status = 'ready'
          AND app_private.is_assigned_to_project(b.project_id)
      )
    )
  );

DROP POLICY IF EXISTS coc_p6_activity_predecessors_select ON public.p6_activity_predecessors;
CREATE POLICY coc_p6_activity_predecessors_select
  ON public.p6_activity_predecessors
  FOR SELECT
  TO authenticated
  USING (
    (
      app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
      AND EXISTS (
        SELECT 1 FROM public.p6_import_batches AS b
        WHERE b.id = batch_id AND (b.status = 'ready' OR b.imported_by = auth.uid())
      )
    )
    OR (
      app_private.current_active_role() = 'site_engineer'
      AND EXISTS (
        SELECT 1 FROM public.p6_import_batches AS b
        WHERE b.id = batch_id
          AND b.status = 'ready'
          AND app_private.is_assigned_to_project(b.project_id)
      )
    )
  );

-- ----------------------------------------------------------------------------
-- 3. Update public.v_p6_active_activities (append new columns, add site_engineer)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_p6_active_activities
WITH (security_invoker = true) AS
SELECT
  b.project_id,
  b.id AS batch_id,
  b.p6_proj_id,
  b.data_date,
  a.id,
  a.p6_task_id,
  a.wbs_id,
  w.wbs_short_name,
  w.wbs_name,
  a.clndr_id,
  a.day_hr_cnt,
  a.task_code,
  a.task_name,
  a.task_type,
  a.status_code,
  a.target_start_date,
  a.target_end_date,
  a.early_start_date,
  a.early_end_date,
  a.act_start_date,
  a.act_end_date,
  a.target_drtn_hr_cnt,
  a.remain_drtn_hr_cnt,
  a.total_float_hr_cnt,
  a.free_float_hr_cnt,
  CASE
    WHEN a.total_float_hr_cnt IS NOT NULL AND a.day_hr_cnt IS NOT NULL AND a.day_hr_cnt > 0
      THEN round(a.total_float_hr_cnt / a.day_hr_cnt, 2)
    ELSE NULL::numeric
  END AS total_float_work_days,
  CASE
    WHEN a.target_drtn_hr_cnt IS NOT NULL AND a.day_hr_cnt IS NOT NULL AND a.day_hr_cnt > 0
      THEN round(a.target_drtn_hr_cnt / a.day_hr_cnt, 2)
    ELSE NULL::numeric
  END AS target_duration_work_days,
  CASE
    WHEN a.remain_drtn_hr_cnt IS NOT NULL AND a.day_hr_cnt IS NOT NULL AND a.day_hr_cnt > 0
      THEN round(a.remain_drtn_hr_cnt / a.day_hr_cnt, 2)
    ELSE NULL::numeric
  END AS remain_duration_work_days,
  a.driving_path_flag,
  a.is_milestone,
  a.is_critical,
  a.critical_reason,
  a.is_near_critical,
  -- Phase 10A-1 appended CPM fields
  a.cstr_type,
  a.cstr_date,
  a.cstr_type2,
  a.cstr_date2,
  a.late_start_date,
  a.late_end_date
FROM public.p6_import_batches AS b
JOIN public.p6_activities AS a ON a.batch_id = b.id
LEFT JOIN public.p6_wbs_nodes AS w ON w.batch_id = a.batch_id AND w.p6_wbs_id = a.wbs_id
WHERE b.is_active = true
  AND b.status = 'ready'
  AND (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
    OR (
      app_private.current_active_role() = 'site_engineer'
      AND app_private.is_assigned_to_project(b.project_id)
    )
  );

ALTER VIEW public.v_p6_active_activities SET (security_invoker = true);
REVOKE ALL ON public.v_p6_active_activities FROM PUBLIC, anon;
GRANT SELECT ON public.v_p6_active_activities TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 4. Update public.append_p6_import_chunk to persist new calendar & task fields
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.append_p6_import_chunk(
  p_batch_id uuid,
  p_calendars jsonb DEFAULT '[]'::jsonb,
  p_wbs_nodes jsonb DEFAULT '[]'::jsonb,
  p_activities jsonb DEFAULT '[]'::jsonb,
  p_predecessors jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_batch public.p6_import_batches%ROWTYPE;
  v_cal_added integer := 0;
  v_wbs_added integer := 0;
  v_act_added integer := 0;
  v_pred_added integer := 0;
  v_wbs_total integer;
  v_act_total integer;
  v_pred_total integer;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  IF p_batch_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_P6_BATCH: معرف دفعة الاستيراد مطلوب' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_batch
  FROM public.p6_import_batches
  WHERE id = p_batch_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: دفعة الاستيراد غير موجودة' USING ERRCODE = 'P0002';
  END IF;

  IF v_batch.status <> 'staging' THEN
    RAISE EXCEPTION 'IMMUTABLE_P6_BATCH: لا يمكن إضافة بيانات إلى دفعة مكتملة' USING ERRCODE = '42501';
  END IF;

  IF v_batch.imported_by IS DISTINCT FROM v_actor.actor_id AND v_actor.actor_role <> 'admin' THEN
    RAISE EXCEPTION 'FORBIDDEN: لا يمكنك تعديل دفعة استيراد بدأها مستخدم آخر' USING ERRCODE = '42501';
  END IF;

  -- Calendars (includes Phase 10A-1 clndr_data)
  IF p_calendars IS NOT NULL AND jsonb_typeof(p_calendars) = 'array' AND jsonb_array_length(p_calendars) > 0 THEN
    INSERT INTO public.p6_calendars (batch_id, p6_clndr_id, clndr_name, day_hr_cnt, clndr_data)
    SELECT
      p_batch_id,
      btrim(elem->>'p6ClndrId'),
      COALESCE(NULLIF(btrim(elem->>'clndrName'), ''), btrim(elem->>'p6ClndrId')),
      CASE
        WHEN NULLIF(btrim(COALESCE(elem->>'dayHrCnt', '')), '') IS NULL THEN NULL
        WHEN (elem->>'dayHrCnt')::numeric > 0 THEN round((elem->>'dayHrCnt')::numeric, 2)
        ELSE NULL
      END,
      NULLIF(COALESCE(elem->>'clndrData', ''), '')
    FROM jsonb_array_elements(p_calendars) AS elem
    WHERE NULLIF(btrim(COALESCE(elem->>'p6ClndrId', '')), '') IS NOT NULL
    ON CONFLICT (batch_id, p6_clndr_id) DO NOTHING;
    GET DIAGNOSTICS v_cal_added = ROW_COUNT;
  END IF;

  -- WBS nodes
  IF p_wbs_nodes IS NOT NULL AND jsonb_typeof(p_wbs_nodes) = 'array' AND jsonb_array_length(p_wbs_nodes) > 0 THEN
    INSERT INTO public.p6_wbs_nodes (
      batch_id, p6_wbs_id, parent_wbs_id, proj_node_flag, wbs_short_name, wbs_name, depth, is_orphan
    )
    SELECT
      p_batch_id,
      btrim(elem->>'p6WbsId'),
      NULLIF(btrim(COALESCE(elem->>'parentWbsId', '')), ''),
      COALESCE((elem->>'projNodeFlag')::boolean, false),
      COALESCE(btrim(elem->>'wbsShortName'), ''),
      COALESCE(NULLIF(btrim(elem->>'wbsName'), ''), btrim(elem->>'p6WbsId')),
      GREATEST(COALESCE((elem->>'depth')::integer, 0), 0),
      COALESCE((elem->>'isOrphan')::boolean, false)
    FROM jsonb_array_elements(p_wbs_nodes) AS elem
    WHERE NULLIF(btrim(COALESCE(elem->>'p6WbsId', '')), '') IS NOT NULL
    ON CONFLICT (batch_id, p6_wbs_id) DO NOTHING;
    GET DIAGNOSTICS v_wbs_added = ROW_COUNT;
  END IF;

  -- Enforce WBS limit server-side
  SELECT COUNT(*) INTO v_wbs_total FROM public.p6_wbs_nodes WHERE batch_id = p_batch_id;
  IF v_wbs_total > 3000 THEN
    RAISE EXCEPTION 'P6_LIMIT_WBS: عدد عناصر WBS يتجاوز الحد المسموح به (3,000)' USING ERRCODE = '23514';
  END IF;

  -- Activities (includes Phase 10A-1 constraints & P6 late dates)
  IF p_activities IS NOT NULL AND jsonb_typeof(p_activities) = 'array' AND jsonb_array_length(p_activities) > 0 THEN
    INSERT INTO public.p6_activities (
      batch_id, p6_task_id, wbs_id, clndr_id, day_hr_cnt, task_code, task_name,
      task_type, status_code, target_start_date, target_end_date,
      early_start_date, early_end_date, act_start_date, act_end_date,
      target_drtn_hr_cnt, remain_drtn_hr_cnt, total_float_hr_cnt, free_float_hr_cnt,
      driving_path_flag, is_milestone, is_critical, critical_reason, is_near_critical,
      cstr_type, cstr_date, cstr_type2, cstr_date2, late_start_date, late_end_date
    )
    SELECT
      p_batch_id,
      btrim(elem->>'p6TaskId'),
      NULLIF(btrim(COALESCE(elem->>'wbsId', '')), ''),
      NULLIF(btrim(COALESCE(elem->>'clndrId', '')), ''),
      CASE
        WHEN NULLIF(btrim(COALESCE(elem->>'dayHrCnt', '')), '') IS NULL THEN NULL
        WHEN (elem->>'dayHrCnt')::numeric > 0 THEN round((elem->>'dayHrCnt')::numeric, 2)
        ELSE NULL
      END,
      COALESCE(NULLIF(btrim(elem->>'taskCode'), ''), btrim(elem->>'p6TaskId')),
      COALESCE(NULLIF(btrim(elem->>'taskName'), ''), btrim(elem->>'p6TaskId')),
      COALESCE(btrim(elem->>'taskType'), ''),
      COALESCE(btrim(elem->>'statusCode'), ''),
      NULLIF(btrim(COALESCE(elem->>'targetStartDate', '')), '')::date,
      NULLIF(btrim(COALESCE(elem->>'targetEndDate', '')), '')::date,
      NULLIF(btrim(COALESCE(elem->>'earlyStartDate', '')), '')::date,
      NULLIF(btrim(COALESCE(elem->>'earlyEndDate', '')), '')::date,
      NULLIF(btrim(COALESCE(elem->>'actStartDate', '')), '')::date,
      NULLIF(btrim(COALESCE(elem->>'actEndDate', '')), '')::date,
      CASE WHEN NULLIF(btrim(COALESCE(elem->>'targetDrtnHrCnt', '')), '') IS NULL THEN NULL ELSE round((elem->>'targetDrtnHrCnt')::numeric, 2) END,
      CASE WHEN NULLIF(btrim(COALESCE(elem->>'remainDrtnHrCnt', '')), '') IS NULL THEN NULL ELSE round((elem->>'remainDrtnHrCnt')::numeric, 2) END,
      -- Empty float stays NULL, never becomes 0
      CASE WHEN NULLIF(btrim(COALESCE(elem->>'totalFloatHrCnt', '')), '') IS NULL THEN NULL ELSE round((elem->>'totalFloatHrCnt')::numeric, 2) END,
      CASE WHEN NULLIF(btrim(COALESCE(elem->>'freeFloatHrCnt', '')), '') IS NULL THEN NULL ELSE round((elem->>'freeFloatHrCnt')::numeric, 2) END,
      COALESCE((elem->>'drivingPathFlag')::boolean, false),
      (COALESCE(btrim(elem->>'taskType'), '') IN ('TT_Mile', 'TT_FinMile')),
      (
        COALESCE(btrim(elem->>'statusCode'), '') <> 'TK_Complete'
        AND COALESCE(btrim(elem->>'taskType'), '') NOT IN ('TT_LOE', 'TT_WBS')
        AND (
          (NULLIF(btrim(COALESCE(elem->>'totalFloatHrCnt', '')), '') IS NOT NULL AND (elem->>'totalFloatHrCnt')::numeric <= 0)
          OR COALESCE((elem->>'drivingPathFlag')::boolean, false)
        )
      ),
      CASE
        WHEN COALESCE(btrim(elem->>'statusCode'), '') = 'TK_Complete'
             OR COALESCE(btrim(elem->>'taskType'), '') IN ('TT_LOE', 'TT_WBS') THEN NULL
        WHEN (NULLIF(btrim(COALESCE(elem->>'totalFloatHrCnt', '')), '') IS NOT NULL AND (elem->>'totalFloatHrCnt')::numeric <= 0)
             AND COALESCE((elem->>'drivingPathFlag')::boolean, false) THEN 'both'
        WHEN (NULLIF(btrim(COALESCE(elem->>'totalFloatHrCnt', '')), '') IS NOT NULL AND (elem->>'totalFloatHrCnt')::numeric <= 0) THEN 'float'
        WHEN COALESCE((elem->>'drivingPathFlag')::boolean, false) THEN 'driving'
        ELSE NULL
      END,
      (
        COALESCE(btrim(elem->>'statusCode'), '') <> 'TK_Complete'
        AND COALESCE(btrim(elem->>'taskType'), '') NOT IN ('TT_LOE', 'TT_WBS')
        AND NULLIF(btrim(COALESCE(elem->>'totalFloatHrCnt', '')), '') IS NOT NULL
        AND (elem->>'totalFloatHrCnt')::numeric > 0
        AND NULLIF(btrim(COALESCE(elem->>'dayHrCnt', '')), '') IS NOT NULL
        AND (elem->>'dayHrCnt')::numeric > 0
        AND ((elem->>'totalFloatHrCnt')::numeric / (elem->>'dayHrCnt')::numeric) <= 5
      ),
      NULLIF(btrim(COALESCE(elem->>'cstrType', '')), ''),
      NULLIF(btrim(COALESCE(elem->>'cstrDate', '')), '')::date,
      NULLIF(btrim(COALESCE(elem->>'cstrType2', '')), ''),
      NULLIF(btrim(COALESCE(elem->>'cstrDate2', '')), '')::date,
      NULLIF(btrim(COALESCE(elem->>'lateStartDate', '')), '')::date,
      NULLIF(btrim(COALESCE(elem->>'lateEndDate', '')), '')::date
    FROM jsonb_array_elements(p_activities) AS elem
    WHERE NULLIF(btrim(COALESCE(elem->>'p6TaskId', '')), '') IS NOT NULL
    ON CONFLICT (batch_id, p6_task_id) DO NOTHING;
    GET DIAGNOSTICS v_act_added = ROW_COUNT;
  END IF;

  SELECT COUNT(*) INTO v_act_total FROM public.p6_activities WHERE batch_id = p_batch_id;
  IF v_act_total > 15000 THEN
    RAISE EXCEPTION 'P6_LIMIT_TASKS: عدد الأنشطة يتجاوز الحد المسموح به (15,000)' USING ERRCODE = '23514';
  END IF;

  -- Predecessors
  IF p_predecessors IS NOT NULL AND jsonb_typeof(p_predecessors) = 'array' AND jsonb_array_length(p_predecessors) > 0 THEN
    INSERT INTO public.p6_activity_predecessors (batch_id, task_id, pred_task_id, pred_type, lag_hr_cnt)
    SELECT
      p_batch_id,
      btrim(elem->>'taskId'),
      btrim(elem->>'predTaskId'),
      upper(btrim(elem->>'predType')),
      CASE WHEN NULLIF(btrim(COALESCE(elem->>'lagHrCnt', '')), '') IS NULL THEN NULL ELSE round((elem->>'lagHrCnt')::numeric, 2) END
    FROM jsonb_array_elements(p_predecessors) AS elem
    WHERE NULLIF(btrim(COALESCE(elem->>'taskId', '')), '') IS NOT NULL
      AND NULLIF(btrim(COALESCE(elem->>'predTaskId', '')), '') IS NOT NULL
      AND upper(btrim(COALESCE(elem->>'predType', ''))) IN ('PR_FS', 'PR_SS', 'PR_FF', 'PR_SF');
    GET DIAGNOSTICS v_pred_added = ROW_COUNT;
  END IF;

  SELECT COUNT(*) INTO v_pred_total FROM public.p6_activity_predecessors WHERE batch_id = p_batch_id;
  IF v_pred_total > 30000 THEN
    RAISE EXCEPTION 'P6_LIMIT_PREDS: عدد العلاقات المنطقية يتجاوز الحد المسموح به (30,000)' USING ERRCODE = '23514';
  END IF;

  RETURN jsonb_build_object(
    'batch_id', p_batch_id,
    'calendars_added', v_cal_added,
    'wbs_added', v_wbs_added,
    'activities_added', v_act_added,
    'predecessors_added', v_pred_added
  );
END;
$$;

REVOKE ALL ON FUNCTION public.append_p6_import_chunk(uuid, jsonb, jsonb, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.append_p6_import_chunk(uuid, jsonb, jsonb, jsonb, jsonb) TO authenticated, service_role;

COMMIT;
