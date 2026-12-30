-- ============================================================================
-- Migration: 20261230000022_schedule_baselines.sql
-- Project:   Construction Orbits (كونستراكشن أوربتس)
-- Phase:     Phase 11A-2 — Immutable Schedule Baselines & Variance Comparison
--
-- Notes:
--   - Strictly additive & reversible. Never edits earlier migrations.
--   - Tables:
--       * public.schedule_baselines
--       * public.schedule_baseline_activities (ZERO cost/SAR/budget/rate columns)
--   - Immutability:
--       * Baseline header fields are immutable after insert; ONLY
--         is_comparison_baseline may be toggled via select_comparison_baseline.
--       * Baseline activity rows are strictly immutable (no UPDATE / DELETE).
--   - At most one comparison baseline per project (partial unique index).
--   - Write RPCs (admin, pm, tech_office):
--       * public.save_schedule_baseline(...)
--       * public.select_comparison_baseline(uuid)
--   - RLS:
--       * admin, pm, tech_office, finance, procurement: SELECT all.
--       * site_engineer: SELECT assigned projects only via is_assigned_to_project.
--       * Direct table writes revoked; all writes via SECURITY DEFINER RPCs + audit_logs.
--
-- See:
--   - supabase/rollbacks/20261230000022_schedule_baselines_rollback.sql
--   - supabase/tests/verify_schedule_baselines.sql
--   - supabase/tests/test_schedule_baselines.sql
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Table: public.schedule_baselines
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.schedule_baselines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  baseline_name text NOT NULL CHECK (char_length(btrim(baseline_name)) > 0 AND char_length(baseline_name) <= 160),
  source_type text NOT NULL CHECK (source_type IN ('p6', 'generated')),
  source_id uuid NOT NULL,
  data_date date NULL,
  is_comparison_baseline boolean NOT NULL DEFAULT false,
  activity_count integer NOT NULL DEFAULT 0 CHECK (activity_count >= 0),
  notes text NULL CHECK (notes IS NULL OR char_length(notes) <= 2000),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_schedule_baselines_one_comparison_per_project
  ON public.schedule_baselines (project_id)
  WHERE is_comparison_baseline = true;

CREATE INDEX IF NOT EXISTS idx_schedule_baselines_project_created
  ON public.schedule_baselines (project_id, created_at DESC);

-- Immutability guard on schedule_baselines: only is_comparison_baseline may change; no DELETE
CREATE OR REPLACE FUNCTION app_private.tg_guard_schedule_baselines_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'IMMUTABLE_BASELINE: لا يمكن حذف خط أساس الجدول الزمني'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.project_id IS DISTINCT FROM OLD.project_id
       OR NEW.baseline_name IS DISTINCT FROM OLD.baseline_name
       OR NEW.source_type IS DISTINCT FROM OLD.source_type
       OR NEW.source_id IS DISTINCT FROM OLD.source_id
       OR NEW.data_date IS DISTINCT FROM OLD.data_date
       OR NEW.activity_count IS DISTINCT FROM OLD.activity_count
       OR NEW.notes IS DISTINCT FROM OLD.notes
       OR NEW.created_by IS DISTINCT FROM OLD.created_by
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'IMMUTABLE_BASELINE: خط الأساس غير قابل للتعديل بعد حفظه'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_schedule_baselines_immutable ON public.schedule_baselines;
CREATE TRIGGER trg_guard_schedule_baselines_immutable
  BEFORE UPDATE OR DELETE ON public.schedule_baselines
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_guard_schedule_baselines_immutable();

-- ----------------------------------------------------------------------------
-- 2. Table: public.schedule_baseline_activities (ZERO cost/SAR columns)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.schedule_baseline_activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  baseline_id uuid NOT NULL REFERENCES public.schedule_baselines(id) ON DELETE RESTRICT,
  activity_code text NOT NULL CHECK (char_length(btrim(activity_code)) > 0 AND char_length(activity_code) <= 120),
  normalized_code text GENERATED ALWAYS AS (upper(btrim(activity_code))) STORED,
  task_name text NOT NULL CHECK (char_length(btrim(task_name)) > 0 AND char_length(task_name) <= 500),
  wbs_label text NULL CHECK (wbs_label IS NULL OR char_length(wbs_label) <= 300),
  start_date date NULL,
  finish_date date NULL,
  duration_days numeric(10,2) NULL CHECK (duration_days IS NULL OR duration_days >= 0),
  is_milestone boolean NOT NULL DEFAULT false,
  is_critical boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  CONSTRAINT uq_schedule_baseline_activities_code UNIQUE (baseline_id, normalized_code)
);

CREATE INDEX IF NOT EXISTS idx_schedule_baseline_activities_baseline_order
  ON public.schedule_baseline_activities (baseline_id, sort_order ASC);

-- Immutability guard on schedule_baseline_activities: no UPDATE or DELETE
CREATE OR REPLACE FUNCTION app_private.tg_guard_schedule_baseline_activities_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'IMMUTABLE_BASELINE_ACTIVITY: أنشطة خط الأساس غير قابلة للتعديل أو الحذف'
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_schedule_baseline_activities_immutable ON public.schedule_baseline_activities;
CREATE TRIGGER trg_guard_schedule_baseline_activities_immutable
  BEFORE UPDATE OR DELETE ON public.schedule_baseline_activities
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_guard_schedule_baseline_activities_immutable();

-- ----------------------------------------------------------------------------
-- 3. RLS & Privileges (site_engineer scoped to assigned projects, zero cost cols)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY[
    'schedule_baselines',
    'schedule_baseline_activities'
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

DROP POLICY IF EXISTS coc_schedule_baselines_select ON public.schedule_baselines;
CREATE POLICY coc_schedule_baselines_select
  ON public.schedule_baselines
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
    OR (
      app_private.current_active_role() = 'site_engineer'
      AND app_private.is_assigned_to_project(project_id)
    )
  );

DROP POLICY IF EXISTS coc_schedule_baseline_activities_select ON public.schedule_baseline_activities;
CREATE POLICY coc_schedule_baseline_activities_select
  ON public.schedule_baseline_activities
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.schedule_baselines AS b
      WHERE b.id = baseline_id
        AND (
          app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
          OR (
            app_private.current_active_role() = 'site_engineer'
            AND app_private.is_assigned_to_project(b.project_id)
          )
        )
    )
  );

-- ----------------------------------------------------------------------------
-- 4. Atomic RPC: public.save_schedule_baseline (admin, pm, tech_office)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.save_schedule_baseline(
  p_project_id uuid,
  p_baseline_name text,
  p_source_type text,
  p_source_id uuid,
  p_data_date date DEFAULT NULL,
  p_activities jsonb DEFAULT '[]'::jsonb,
  p_set_as_comparison boolean DEFAULT true,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_name text := NULLIF(btrim(COALESCE(p_baseline_name, '')), '');
  v_source_type text := lower(btrim(COALESCE(p_source_type, '')));
  v_notes text := NULLIF(btrim(COALESCE(p_notes, '')), '');
  v_dup_count integer := 0;
  v_act_count integer := 0;
  v_baseline public.schedule_baselines%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  IF p_project_id IS NULL OR v_name IS NULL OR p_source_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_BASELINE_INPUT: معرف المشروع واسم خط الأساس ومصدر الجدول مطلوبة'
      USING ERRCODE = '22023';
  END IF;

  IF v_source_type NOT IN ('p6', 'generated') THEN
    RAISE EXCEPTION 'INVALID_SOURCE_TYPE: نوع مصدر خط الأساس يجب أن يكون p6 أو generated'
      USING ERRCODE = '22023';
  END IF;

  IF p_activities IS NULL OR jsonb_typeof(p_activities) <> 'array' OR jsonb_array_length(p_activities) = 0 THEN
    RAISE EXCEPTION 'EMPTY_BASELINE_ACTIVITIES: لا يمكن حفظ خط أساس بدون أنشطة'
      USING ERRCODE = '23514';
  END IF;

  -- Check for duplicate normalized activity codes before insert
  SELECT COUNT(*) INTO v_dup_count
  FROM (
    SELECT upper(btrim(COALESCE(elem->>'activityCode', ''))) AS norm_code
    FROM jsonb_array_elements(p_activities) AS elem
    GROUP BY upper(btrim(COALESCE(elem->>'activityCode', '')))
    HAVING COUNT(*) > 1 OR upper(btrim(COALESCE(elem->>'activityCode', ''))) = ''
  ) AS dups;

  IF v_dup_count > 0 THEN
    RAISE EXCEPTION 'DUPLICATE_ACTIVITY_CODE: يحتوي الجدول على رموز أنشطة مكررة أو فارغة لا يمكن حفظها كخط أساس'
      USING ERRCODE = '23505';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended('schedule_baseline:' || p_project_id::text, 0)
  );

  PERFORM 1 FROM public.projects WHERE id = p_project_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROJECT_NOT_FOUND: المشروع غير موجود' USING ERRCODE = 'P0002';
  END IF;

  -- Verify source exists and belongs to this project
  IF v_source_type = 'p6' THEN
    PERFORM 1
    FROM public.p6_import_batches
    WHERE id = p_source_id AND project_id = p_project_id AND status = 'ready'
    FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'SOURCE_NOT_FOUND: دفعة Primavera P6 المحددة غير موجودة أو غير جاهزة لهذا المشروع'
        USING ERRCODE = 'P0002';
    END IF;
  ELSE
    PERFORM 1
    FROM public.generated_schedule_drafts
    WHERE id = p_source_id AND project_id = p_project_id
    FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'SOURCE_NOT_FOUND: الجدول المولّد المحدد غير موجود لهذا المشروع'
        USING ERRCODE = 'P0002';
    END IF;
  END IF;

  IF COALESCE(p_set_as_comparison, true) THEN
    UPDATE public.schedule_baselines
    SET is_comparison_baseline = false
    WHERE project_id = p_project_id
      AND is_comparison_baseline = true;
  END IF;

  INSERT INTO public.schedule_baselines (
    project_id,
    baseline_name,
    source_type,
    source_id,
    data_date,
    is_comparison_baseline,
    activity_count,
    notes,
    created_by
  ) VALUES (
    p_project_id,
    v_name,
    v_source_type,
    p_source_id,
    p_data_date,
    COALESCE(p_set_as_comparison, true),
    jsonb_array_length(p_activities),
    v_notes,
    v_actor.actor_id
  )
  RETURNING * INTO v_baseline;

  INSERT INTO public.schedule_baseline_activities (
    baseline_id,
    activity_code,
    task_name,
    wbs_label,
    start_date,
    finish_date,
    duration_days,
    is_milestone,
    is_critical,
    sort_order
  )
  SELECT
    v_baseline.id,
    btrim(elem->>'activityCode'),
    COALESCE(NULLIF(btrim(COALESCE(elem->>'taskName', '')), ''), btrim(elem->>'activityCode')),
    NULLIF(btrim(COALESCE(elem->>'wbsLabel', '')), ''),
    NULLIF(btrim(COALESCE(elem->>'startDate', '')), '')::date,
    NULLIF(btrim(COALESCE(elem->>'finishDate', '')), '')::date,
    CASE
      WHEN NULLIF(btrim(COALESCE(elem->>'durationDays', '')), '') IS NULL THEN NULL
      ELSE GREATEST(round((elem->>'durationDays')::numeric, 2), 0)
    END,
    COALESCE((elem->>'isMilestone')::boolean, false),
    COALESCE((elem->>'isCritical')::boolean, false),
    COALESCE((elem->>'sortOrder')::integer, ord::integer)
  FROM jsonb_array_elements(p_activities) WITH ORDINALITY AS t(elem, ord);
  GET DIAGNOSTICS v_act_count = ROW_COUNT;

  PERFORM app_private.write_audit_log(
    'schedule_baselines',
    v_baseline.id,
    'schedule_baseline_created',
    v_actor.actor_id,
    v_actor.actor_role,
    NULL,
    jsonb_build_object(
      'project_id', p_project_id,
      'baseline_name', v_name,
      'source_type', v_source_type,
      'source_id', p_source_id,
      'activity_count', v_act_count,
      'is_comparison_baseline', v_baseline.is_comparison_baseline
    ),
    v_notes
  );

  RETURN to_jsonb(v_baseline);
END;
$$;

REVOKE ALL ON FUNCTION public.save_schedule_baseline(uuid, text, text, uuid, date, jsonb, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_schedule_baseline(uuid, text, text, uuid, date, jsonb, boolean, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. Atomic RPC: public.select_comparison_baseline (admin, pm, tech_office)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.select_comparison_baseline(
  p_baseline_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_target public.schedule_baselines%ROWTYPE;
  v_updated public.schedule_baselines%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  IF p_baseline_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_BASELINE_ID: معرف خط الأساس مطلوب' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_target
  FROM public.schedule_baselines
  WHERE id = p_baseline_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: خط الأساس غير موجود' USING ERRCODE = 'P0002';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended('schedule_baseline:' || v_target.project_id::text, 0)
  );

  UPDATE public.schedule_baselines
  SET is_comparison_baseline = false
  WHERE project_id = v_target.project_id
    AND is_comparison_baseline = true
    AND id <> p_baseline_id;

  UPDATE public.schedule_baselines
  SET is_comparison_baseline = true
  WHERE id = p_baseline_id
  RETURNING * INTO v_updated;

  PERFORM app_private.write_audit_log(
    'schedule_baselines',
    v_updated.id,
    'schedule_baseline_selected',
    v_actor.actor_id,
    v_actor.actor_role,
    jsonb_build_object('is_comparison_baseline', v_target.is_comparison_baseline),
    jsonb_build_object('is_comparison_baseline', v_updated.is_comparison_baseline),
    NULL
  );

  RETURN to_jsonb(v_updated);
END;
$$;

REVOKE ALL ON FUNCTION public.select_comparison_baseline(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.select_comparison_baseline(uuid) TO authenticated;

COMMIT;
