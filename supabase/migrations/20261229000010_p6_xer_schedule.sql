-- ============================================================================
-- Migration: 20261229000010_p6_xer_schedule.sql
-- Project:   Construction Orbits (كونستراكشن أوربتس)
-- Phase:     Phase 1 — Primavera P6 .xer Importer (Batches, Calendars, WBS, Activities, Predecessors)
-- Notes:     Additive and reversible. Do NOT apply directly to production.
--            - Leaves public.project_activities (manual activities) untouched.
--            - Direct table writes revoked; all writes go through SECURITY DEFINER
--              RPCs guarded by app_private.require_actor_role + audit_logs.
--            - site_engineer excluded from p6_* SELECT RLS per Phase 0 Decision #2.
--            - See supabase/rollbacks/20261229000010_p6_xer_schedule_rollback.sql
--              and supabase/tests/verify_p6_xer_schedule.sql.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Table: public.p6_import_batches
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.p6_import_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  p6_proj_id text NOT NULL,
  proj_short_name text NOT NULL,
  file_name text NOT NULL,
  file_sha256 text NOT NULL,
  encoding_used text NOT NULL DEFAULT 'utf-8',
  header_version text,
  plan_start_date date,
  plan_end_date date,
  scd_end_date date,
  data_date date,
  status text NOT NULL DEFAULT 'staging' CHECK (status IN ('staging', 'ready')),
  is_active boolean NOT NULL DEFAULT false,
  task_count integer NOT NULL DEFAULT 0 CHECK (task_count >= 0 AND task_count <= 15000),
  milestone_count integer NOT NULL DEFAULT 0 CHECK (milestone_count >= 0),
  critical_count integer NOT NULL DEFAULT 0 CHECK (critical_count >= 0),
  near_critical_count integer NOT NULL DEFAULT 0 CHECK (near_critical_count >= 0),
  wbs_count integer NOT NULL DEFAULT 0 CHECK (wbs_count >= 0 AND wbs_count <= 3000),
  predecessor_count integer NOT NULL DEFAULT 0 CHECK (predecessor_count >= 0 AND predecessor_count <= 30000),
  calendar_days_duration integer CHECK (calendar_days_duration IS NULL OR calendar_days_duration >= 0),
  warnings jsonb NOT NULL DEFAULT '[]'::jsonb,
  imported_by uuid NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT now(),
  activated_by uuid,
  activated_at timestamptz,

  CONSTRAINT p6_batches_sha256_fmt_chk CHECK (file_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT p6_batches_encoding_chk CHECK (encoding_used IN ('utf-8', 'windows-1256', 'windows-1252')),
  CONSTRAINT p6_batches_warnings_array_chk CHECK (jsonb_typeof(warnings) = 'array'),
  CONSTRAINT p6_batches_active_only_ready_chk CHECK (NOT is_active OR status = 'ready'),
  CONSTRAINT uq_p6_batches_project_proj_sha UNIQUE (project_id, p6_proj_id, file_sha256)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_p6_one_active_batch_per_project
  ON public.p6_import_batches (project_id)
  WHERE is_active = true;

CREATE INDEX IF NOT EXISTS idx_p6_batches_project_imported
  ON public.p6_import_batches (project_id, imported_at DESC);

-- ----------------------------------------------------------------------------
-- 2. Table: public.p6_calendars
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.p6_calendars (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES public.p6_import_batches(id) ON DELETE CASCADE,
  p6_clndr_id text NOT NULL,
  clndr_name text NOT NULL,
  day_hr_cnt numeric(8,2) CHECK (day_hr_cnt IS NULL OR day_hr_cnt > 0),

  CONSTRAINT uq_p6_calendars_batch_clndr UNIQUE (batch_id, p6_clndr_id)
);

-- ----------------------------------------------------------------------------
-- 3. Table: public.p6_wbs_nodes
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.p6_wbs_nodes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES public.p6_import_batches(id) ON DELETE CASCADE,
  p6_wbs_id text NOT NULL,
  parent_wbs_id text,
  proj_node_flag boolean NOT NULL DEFAULT false,
  wbs_short_name text NOT NULL DEFAULT '',
  wbs_name text NOT NULL,
  depth integer NOT NULL DEFAULT 0 CHECK (depth >= 0),
  is_orphan boolean NOT NULL DEFAULT false,

  CONSTRAINT uq_p6_wbs_batch_wbs UNIQUE (batch_id, p6_wbs_id)
);

CREATE INDEX IF NOT EXISTS idx_p6_wbs_batch_parent
  ON public.p6_wbs_nodes (batch_id, parent_wbs_id);

-- ----------------------------------------------------------------------------
-- 4. Table: public.p6_activities
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.p6_activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES public.p6_import_batches(id) ON DELETE CASCADE,
  p6_task_id text NOT NULL,
  wbs_id text,
  clndr_id text,
  day_hr_cnt numeric(8,2) CHECK (day_hr_cnt IS NULL OR day_hr_cnt > 0),
  task_code text NOT NULL,
  task_name text NOT NULL,
  task_type text NOT NULL DEFAULT '',
  status_code text NOT NULL DEFAULT '',
  target_start_date date,
  target_end_date date,
  early_start_date date,
  early_end_date date,
  act_start_date date,
  act_end_date date,
  target_drtn_hr_cnt numeric(12,2),
  remain_drtn_hr_cnt numeric(12,2),
  total_float_hr_cnt numeric(12,2),
  free_float_hr_cnt numeric(12,2),
  driving_path_flag boolean NOT NULL DEFAULT false,
  is_milestone boolean NOT NULL DEFAULT false,
  is_critical boolean NOT NULL DEFAULT false,
  critical_reason text CHECK (critical_reason IS NULL OR critical_reason IN ('float', 'driving', 'both')),
  is_near_critical boolean NOT NULL DEFAULT false,

  CONSTRAINT uq_p6_activities_batch_task UNIQUE (batch_id, p6_task_id)
);

CREATE INDEX IF NOT EXISTS idx_p6_activities_batch_wbs
  ON public.p6_activities (batch_id, wbs_id);

CREATE INDEX IF NOT EXISTS idx_p6_activities_batch_critical
  ON public.p6_activities (batch_id, is_critical, is_milestone, total_float_hr_cnt);

-- ----------------------------------------------------------------------------
-- 5. Table: public.p6_activity_predecessors
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.p6_activity_predecessors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES public.p6_import_batches(id) ON DELETE CASCADE,
  task_id text NOT NULL,
  pred_task_id text NOT NULL,
  pred_type text NOT NULL CHECK (pred_type IN ('PR_FS', 'PR_SS', 'PR_FF', 'PR_SF')),
  lag_hr_cnt numeric(12,2),

  CONSTRAINT fk_p6_pred_task FOREIGN KEY (batch_id, task_id)
    REFERENCES public.p6_activities(batch_id, p6_task_id) ON DELETE CASCADE,
  CONSTRAINT fk_p6_pred_predecessor FOREIGN KEY (batch_id, pred_task_id)
    REFERENCES public.p6_activities(batch_id, p6_task_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_p6_preds_batch_task
  ON public.p6_activity_predecessors (batch_id, task_id);

CREATE INDEX IF NOT EXISTS idx_p6_preds_batch_pred
  ON public.p6_activity_predecessors (batch_id, pred_task_id);

-- ----------------------------------------------------------------------------
-- 6. RLS & Privileges (RPC-only writes; site_engineer excluded per Decision #2)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY[
    'p6_import_batches',
    'p6_calendars',
    'p6_wbs_nodes',
    'p6_activities',
    'p6_activity_predecessors'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon', v_tbl);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.%I FROM authenticated', v_tbl);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', v_tbl);
  END LOOP;
END
$$;

DROP POLICY IF EXISTS coc_p6_import_batches_select ON public.p6_import_batches;
CREATE POLICY coc_p6_import_batches_select
  ON public.p6_import_batches
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
    AND (status = 'ready' OR imported_by = auth.uid())
  );

DROP POLICY IF EXISTS coc_p6_calendars_select ON public.p6_calendars;
CREATE POLICY coc_p6_calendars_select
  ON public.p6_calendars
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
    AND EXISTS (
      SELECT 1 FROM public.p6_import_batches AS b
      WHERE b.id = batch_id AND (b.status = 'ready' OR b.imported_by = auth.uid())
    )
  );

DROP POLICY IF EXISTS coc_p6_wbs_nodes_select ON public.p6_wbs_nodes;
CREATE POLICY coc_p6_wbs_nodes_select
  ON public.p6_wbs_nodes
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
    AND EXISTS (
      SELECT 1 FROM public.p6_import_batches AS b
      WHERE b.id = batch_id AND (b.status = 'ready' OR b.imported_by = auth.uid())
    )
  );

DROP POLICY IF EXISTS coc_p6_activities_select ON public.p6_activities;
CREATE POLICY coc_p6_activities_select
  ON public.p6_activities
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
    AND EXISTS (
      SELECT 1 FROM public.p6_import_batches AS b
      WHERE b.id = batch_id AND (b.status = 'ready' OR b.imported_by = auth.uid())
    )
  );

DROP POLICY IF EXISTS coc_p6_activity_predecessors_select ON public.p6_activity_predecessors;
CREATE POLICY coc_p6_activity_predecessors_select
  ON public.p6_activity_predecessors
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
    AND EXISTS (
      SELECT 1 FROM public.p6_import_batches AS b
      WHERE b.id = batch_id AND (b.status = 'ready' OR b.imported_by = auth.uid())
    )
  );

-- ----------------------------------------------------------------------------
-- 7. View: public.v_p6_active_activities (security_invoker = true)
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
  a.is_near_critical
FROM public.p6_import_batches AS b
JOIN public.p6_activities AS a ON a.batch_id = b.id
LEFT JOIN public.p6_wbs_nodes AS w ON w.batch_id = a.batch_id AND w.p6_wbs_id = a.wbs_id
WHERE b.is_active = true
  AND b.status = 'ready'
  AND app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement']);

ALTER VIEW public.v_p6_active_activities SET (security_invoker = true);
REVOKE ALL ON public.v_p6_active_activities FROM PUBLIC, anon;
GRANT SELECT ON public.v_p6_active_activities TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 8. RPC: public.begin_p6_import_batch (admin, pm, tech_office)
--    Creates a staging batch OR returns idempotent replay if exact SHA-256 exists.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.begin_p6_import_batch(
  p_project_id uuid,
  p_p6_proj_id text,
  p_proj_short_name text,
  p_file_name text,
  p_file_sha256 text,
  p_encoding_used text DEFAULT 'utf-8',
  p_header_version text DEFAULT NULL,
  p_plan_start_date date DEFAULT NULL,
  p_plan_end_date date DEFAULT NULL,
  p_scd_end_date date DEFAULT NULL,
  p_data_date date DEFAULT NULL,
  p_calendar_days_duration integer DEFAULT NULL,
  p_warnings jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_sha text := lower(btrim(COALESCE(p_file_sha256, '')));
  v_p6_proj text := NULLIF(btrim(COALESCE(p_p6_proj_id, '')), '');
  v_proj_name text := NULLIF(btrim(COALESCE(p_proj_short_name, '')), '');
  v_file_name text := NULLIF(btrim(COALESCE(p_file_name, '')), '');
  v_encoding text := lower(btrim(COALESCE(p_encoding_used, 'utf-8')));
  v_existing public.p6_import_batches%ROWTYPE;
  v_new_batch public.p6_import_batches%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  IF p_project_id IS NULL OR v_p6_proj IS NULL OR v_file_name IS NULL THEN
    RAISE EXCEPTION 'INVALID_P6_BATCH: معرف المشروع وملف XER مطلوبة'
      USING ERRCODE = '22023';
  END IF;

  IF v_sha !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'INVALID_SHA256: بصمة الملف (SHA-256) غير صالحة'
      USING ERRCODE = '22023';
  END IF;

  IF v_encoding NOT IN ('utf-8', 'windows-1256', 'windows-1252') THEN
    RAISE EXCEPTION 'INVALID_ENCODING: ترميز الملف غير مدعوم'
      USING ERRCODE = '22023';
  END IF;

  IF p_warnings IS NOT NULL AND jsonb_typeof(p_warnings) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_WARNINGS: صيغة التحذيرات يجب أن تكون مصفوفة JSON'
      USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended('p6_import:' || p_project_id::text || ':' || v_p6_proj || ':' || v_sha, 0)
  );

  PERFORM 1 FROM public.projects AS p WHERE p.id = p_project_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROJECT_NOT_FOUND: المشروع غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  SELECT *
  INTO v_existing
  FROM public.p6_import_batches AS b
  WHERE b.project_id = p_project_id
    AND b.p6_proj_id = v_p6_proj
    AND b.file_sha256 = v_sha;

  IF FOUND THEN
    IF v_existing.status = 'ready' THEN
      RETURN jsonb_build_object(
        'batch_id', v_existing.id,
        'idempotent_replay', true,
        'status', v_existing.status,
        'is_active', v_existing.is_active
      );
    END IF;

    -- Clean up any abandoned staging batch from the same actor so retry works cleanly
    IF v_existing.imported_by = v_actor.actor_id THEN
      DELETE FROM public.p6_import_batches WHERE id = v_existing.id;
    ELSE
      RAISE EXCEPTION 'P6_IMPORT_IN_PROGRESS: يوجد استيراد جارٍ لنفس الملف حالياً'
        USING ERRCODE = '23505';
    END IF;
  END IF;

  INSERT INTO public.p6_import_batches (
    project_id, p6_proj_id, proj_short_name, file_name, file_sha256,
    encoding_used, header_version, plan_start_date, plan_end_date,
    scd_end_date, data_date, calendar_days_duration, warnings,
    status, is_active, imported_by
  ) VALUES (
    p_project_id, v_p6_proj, COALESCE(v_proj_name, v_p6_proj), v_file_name, v_sha,
    v_encoding, NULLIF(btrim(COALESCE(p_header_version, '')), ''),
    p_plan_start_date, p_plan_end_date, p_scd_end_date, p_data_date,
    p_calendar_days_duration, COALESCE(p_warnings, '[]'::jsonb),
    'staging', false, v_actor.actor_id
  )
  RETURNING * INTO v_new_batch;

  RETURN jsonb_build_object(
    'batch_id', v_new_batch.id,
    'idempotent_replay', false,
    'status', v_new_batch.status,
    'is_active', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.begin_p6_import_batch(uuid, text, text, text, text, text, text, date, date, date, date, integer, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.begin_p6_import_batch(uuid, text, text, text, text, text, text, date, date, date, date, integer, jsonb) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 9. RPC: public.append_p6_import_chunk (admin, pm, tech_office)
--    Validates and appends chunked calendars, WBS nodes, activities, and predecessors.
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

  -- Calendars
  IF p_calendars IS NOT NULL AND jsonb_typeof(p_calendars) = 'array' AND jsonb_array_length(p_calendars) > 0 THEN
    INSERT INTO public.p6_calendars (batch_id, p6_clndr_id, clndr_name, day_hr_cnt)
    SELECT
      p_batch_id,
      btrim(elem->>'p6ClndrId'),
      COALESCE(NULLIF(btrim(elem->>'clndrName'), ''), btrim(elem->>'p6ClndrId')),
      CASE
        WHEN NULLIF(btrim(COALESCE(elem->>'dayHrCnt', '')), '') IS NULL THEN NULL
        WHEN (elem->>'dayHrCnt')::numeric > 0 THEN round((elem->>'dayHrCnt')::numeric, 2)
        ELSE NULL
      END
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

  -- Activities (recompute criticality flags server-side from trusted fields)
  IF p_activities IS NOT NULL AND jsonb_typeof(p_activities) = 'array' AND jsonb_array_length(p_activities) > 0 THEN
    INSERT INTO public.p6_activities (
      batch_id, p6_task_id, wbs_id, clndr_id, day_hr_cnt, task_code, task_name,
      task_type, status_code, target_start_date, target_end_date,
      early_start_date, early_end_date, act_start_date, act_end_date,
      target_drtn_hr_cnt, remain_drtn_hr_cnt, total_float_hr_cnt, free_float_hr_cnt,
      driving_path_flag, is_milestone, is_critical, critical_reason, is_near_critical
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
      )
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

-- ----------------------------------------------------------------------------
-- 10. RPC: public.finalize_p6_import_batch (admin, pm, tech_office)
--     Atomically computes counts, marks batch ready & active, deactivates old batch.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.finalize_p6_import_batch(p_batch_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_batch public.p6_import_batches%ROWTYPE;
  v_task_count integer;
  v_milestone_count integer;
  v_critical_count integer;
  v_near_critical_count integer;
  v_wbs_count integer;
  v_pred_count integer;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  SELECT * INTO v_batch
  FROM public.p6_import_batches
  WHERE id = p_batch_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: دفعة الاستيراد غير موجودة' USING ERRCODE = 'P0002';
  END IF;

  IF v_batch.status = 'ready' THEN
    RETURN jsonb_build_object(
      'batch_id', v_batch.id,
      'status', v_batch.status,
      'is_active', v_batch.is_active,
      'idempotent_replay', true
    );
  END IF;

  IF v_batch.imported_by IS DISTINCT FROM v_actor.actor_id AND v_actor.actor_role <> 'admin' THEN
    RAISE EXCEPTION 'FORBIDDEN: لا يمكنك اعتماد دفعة استيراد بدأها مستخدم آخر' USING ERRCODE = '42501';
  END IF;

  SELECT
    COUNT(*)::integer,
    COUNT(*) FILTER (WHERE is_milestone = true)::integer,
    COUNT(*) FILTER (WHERE is_critical = true)::integer,
    COUNT(*) FILTER (WHERE is_near_critical = true)::integer
  INTO v_task_count, v_milestone_count, v_critical_count, v_near_critical_count
  FROM public.p6_activities
  WHERE batch_id = p_batch_id;

  IF v_task_count = 0 THEN
    RAISE EXCEPTION 'EMPTY_P6_BATCH: لا يمكن تفعيل دفعة بدون أنشطة' USING ERRCODE = '23514';
  END IF;

  SELECT COUNT(*)::integer INTO v_wbs_count FROM public.p6_wbs_nodes WHERE batch_id = p_batch_id;
  SELECT COUNT(*)::integer INTO v_pred_count FROM public.p6_activity_predecessors WHERE batch_id = p_batch_id;

  PERFORM pg_advisory_xact_lock(
    hashtextextended('p6_activate:' || v_batch.project_id::text, 0)
  );

  UPDATE public.p6_import_batches
  SET is_active = false
  WHERE project_id = v_batch.project_id
    AND is_active = true;

  UPDATE public.p6_import_batches
  SET
    status = 'ready',
    is_active = true,
    task_count = v_task_count,
    milestone_count = v_milestone_count,
    critical_count = v_critical_count,
    near_critical_count = v_near_critical_count,
    wbs_count = v_wbs_count,
    predecessor_count = v_pred_count,
    activated_by = v_actor.actor_id,
    activated_at = now()
  WHERE id = p_batch_id
  RETURNING * INTO v_batch;

  PERFORM app_private.write_audit_log(
    'p6_import_batches',
    v_batch.id,
    'p6_schedule_imported_and_activated',
    v_actor.actor_id,
    v_actor.actor_role,
    NULL,
    jsonb_build_object(
      'project_id', v_batch.project_id,
      'p6_proj_id', v_batch.p6_proj_id,
      'file_sha256', v_batch.file_sha256,
      'task_count', v_task_count,
      'milestone_count', v_milestone_count,
      'critical_count', v_critical_count,
      'wbs_count', v_wbs_count,
      'predecessor_count', v_pred_count
    ),
    NULL
  );

  RETURN jsonb_build_object(
    'batch_id', v_batch.id,
    'status', v_batch.status,
    'is_active', v_batch.is_active,
    'task_count', v_task_count,
    'milestone_count', v_milestone_count,
    'critical_count', v_critical_count,
    'near_critical_count', v_near_critical_count,
    'wbs_count', v_wbs_count,
    'predecessor_count', v_pred_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_p6_import_batch(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalize_p6_import_batch(uuid) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 11. RPC: public.activate_p6_batch (admin, pm, tech_office)
--     Reactivates any previous 'ready' batch for its project atomically.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.activate_p6_batch(p_batch_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_batch public.p6_import_batches%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  SELECT * INTO v_batch
  FROM public.p6_import_batches
  WHERE id = p_batch_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: دفعة الاستيراد غير موجودة' USING ERRCODE = 'P0002';
  END IF;

  IF v_batch.status <> 'ready' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن تفعيل دفعة غير مكتملة' USING ERRCODE = '23514';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended('p6_activate:' || v_batch.project_id::text, 0)
  );

  UPDATE public.p6_import_batches
  SET is_active = false
  WHERE project_id = v_batch.project_id
    AND is_active = true
    AND id <> p_batch_id;

  UPDATE public.p6_import_batches
  SET
    is_active = true,
    activated_by = v_actor.actor_id,
    activated_at = now()
  WHERE id = p_batch_id
  RETURNING * INTO v_batch;

  PERFORM app_private.write_audit_log(
    'p6_import_batches',
    v_batch.id,
    'p6_batch_reactivated',
    v_actor.actor_id,
    v_actor.actor_role,
    NULL,
    jsonb_build_object('project_id', v_batch.project_id, 'file_sha256', v_batch.file_sha256),
    NULL
  );

  RETURN jsonb_build_object(
    'batch_id', v_batch.id,
    'project_id', v_batch.project_id,
    'is_active', true
  );
END;
$$;

REVOKE ALL ON FUNCTION public.activate_p6_batch(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.activate_p6_batch(uuid) TO authenticated, service_role;

COMMIT;
