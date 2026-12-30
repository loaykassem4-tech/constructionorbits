-- ============================================================================
-- Migration: 20261230000020_schedule_generator_drafts.sql
-- Project:   Construction Orbits (كونستراكشن أوربتس)
-- Phase:     Phase 10B-1 — Deterministic Schedule Generator Drafts & RPCs
-- Notes:     Additive and reversible. Do NOT modify project_activities, p6_*,
--            or any earlier migration.
--            - Tables:
--                * public.generated_schedule_drafts
--                * public.generated_schedule_activities (zero cost/SAR columns)
--                * public.generated_schedule_links
--            - Atomic RPCs (SECURITY DEFINER, role-checked, audited):
--                * public.save_generated_schedule_draft(...)
--                * public.activate_generated_schedule_draft(...)
--            - RLS:
--                * admin, pm, tech_office: SELECT ready/draft/active/archived
--                * site_engineer: SELECT assigned projects only (zero cost cols)
--                * finance, procurement: DENIED in 10B
--                * Direct writes revoked; all writes via RPCs.
--            - See supabase/rollbacks/20261230000020_schedule_generator_drafts_rollback.sql
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Table: public.generated_schedule_drafts
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.generated_schedule_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  boq_version integer NOT NULL CHECK (boq_version >= 1),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
  data_date date NOT NULL,
  project_start_date date NOT NULL,
  calendar_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  trade_sequence jsonb NOT NULL DEFAULT '[]'::jsonb,
  trade_links jsonb NOT NULL DEFAULT '[]'::jsonb,
  warnings jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  activated_by uuid,
  activated_at timestamptz,

  CONSTRAINT gsd_calendar_config_obj_chk CHECK (jsonb_typeof(calendar_config) = 'object'),
  CONSTRAINT gsd_trade_sequence_arr_chk CHECK (jsonb_typeof(trade_sequence) = 'array'),
  CONSTRAINT gsd_trade_links_arr_chk CHECK (jsonb_typeof(trade_links) = 'array'),
  CONSTRAINT gsd_warnings_arr_chk CHECK (jsonb_typeof(warnings) = 'array')
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_gsd_one_active_per_project
  ON public.generated_schedule_drafts (project_id)
  WHERE status = 'active';

CREATE UNIQUE INDEX IF NOT EXISTS uq_gsd_one_draft_per_project
  ON public.generated_schedule_drafts (project_id)
  WHERE status = 'draft';

CREATE INDEX IF NOT EXISTS idx_gsd_project_updated
  ON public.generated_schedule_drafts (project_id, updated_at DESC);

-- ----------------------------------------------------------------------------
-- 2. Table: public.generated_schedule_activities (ZERO cost/SAR columns)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.generated_schedule_activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  draft_id uuid NOT NULL REFERENCES public.generated_schedule_drafts(id) ON DELETE CASCADE,
  activity_code text NOT NULL,
  boq_line_uid text,
  boq_item_id uuid REFERENCES public.boq_items(id) ON DELETE RESTRICT,
  boq_version integer,
  wbs_trade text NOT NULL,
  wbs_category text NOT NULL DEFAULT '',
  task_type text NOT NULL CHECK (task_type IN ('TT_Task', 'TT_Mile', 'TT_FinMile')),
  task_name text NOT NULL,
  planned_qty numeric(18,4),
  unit text,
  productivity_rate numeric(18,4),
  rate_source text NOT NULL DEFAULT 'manual' CHECK (rate_source IN ('master_rate', 'inline_rate', 'manual', 'milestone')),
  crews numeric(10,2) NOT NULL DEFAULT 1 CHECK (crews > 0),
  duration_days integer NOT NULL CHECK (duration_days >= 0),
  manual_reason text,
  assumptions jsonb NOT NULL DEFAULT '[]'::jsonb,
  warnings jsonb NOT NULL DEFAULT '[]'::jsonb,
  sort_order integer NOT NULL DEFAULT 0,

  CONSTRAINT uq_gsa_draft_code UNIQUE (draft_id, activity_code),
  CONSTRAINT gsa_assumptions_arr_chk CHECK (jsonb_typeof(assumptions) = 'array'),
  CONSTRAINT gsa_warnings_arr_chk CHECK (jsonb_typeof(warnings) = 'array')
);

CREATE INDEX IF NOT EXISTS idx_gsa_draft_order
  ON public.generated_schedule_activities (draft_id, sort_order ASC);

CREATE INDEX IF NOT EXISTS idx_gsa_draft_boq_uid
  ON public.generated_schedule_activities (draft_id, boq_line_uid)
  WHERE boq_line_uid IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 3. Table: public.generated_schedule_links
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.generated_schedule_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  draft_id uuid NOT NULL REFERENCES public.generated_schedule_drafts(id) ON DELETE CASCADE,
  predecessor_code text NOT NULL,
  successor_code text NOT NULL,
  pred_type text NOT NULL CHECK (pred_type IN ('PR_FS', 'PR_SS', 'PR_FF', 'PR_SF')),
  lag_days integer NOT NULL DEFAULT 0,
  link_source text NOT NULL DEFAULT 'assumed' CHECK (link_source IN ('assumed', 'template', 'milestone', 'manual')),
  is_assumed boolean NOT NULL DEFAULT true,

  CONSTRAINT gsl_no_self_link_chk CHECK (predecessor_code <> successor_code),
  CONSTRAINT fk_gsl_pred FOREIGN KEY (draft_id, predecessor_code)
    REFERENCES public.generated_schedule_activities(draft_id, activity_code) ON DELETE CASCADE,
  CONSTRAINT fk_gsl_succ FOREIGN KEY (draft_id, successor_code)
    REFERENCES public.generated_schedule_activities(draft_id, activity_code) ON DELETE CASCADE,
  CONSTRAINT uq_gsl_draft_edge UNIQUE (draft_id, predecessor_code, successor_code, pred_type)
);

CREATE INDEX IF NOT EXISTS idx_gsl_draft_pred
  ON public.generated_schedule_links (draft_id, predecessor_code);

CREATE INDEX IF NOT EXISTS idx_gsl_draft_succ
  ON public.generated_schedule_links (draft_id, successor_code);

-- ----------------------------------------------------------------------------
-- 4. RLS & Privileges (finance & procurement denied; site_engineer assigned only)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY[
    'generated_schedule_drafts',
    'generated_schedule_activities',
    'generated_schedule_links'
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

DROP POLICY IF EXISTS coc_gsd_select ON public.generated_schedule_drafts;
CREATE POLICY coc_gsd_select
  ON public.generated_schedule_drafts
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office'])
    OR (
      app_private.current_active_role() = 'site_engineer'
      AND app_private.is_assigned_to_project(project_id)
    )
  );

DROP POLICY IF EXISTS coc_gsa_select ON public.generated_schedule_activities;
CREATE POLICY coc_gsa_select
  ON public.generated_schedule_activities
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.generated_schedule_drafts AS d
      WHERE d.id = draft_id
        AND (
          app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office'])
          OR (
            app_private.current_active_role() = 'site_engineer'
            AND app_private.is_assigned_to_project(d.project_id)
          )
        )
    )
  );

DROP POLICY IF EXISTS coc_gsl_select ON public.generated_schedule_links;
CREATE POLICY coc_gsl_select
  ON public.generated_schedule_links
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.generated_schedule_drafts AS d
      WHERE d.id = draft_id
        AND (
          app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office'])
          OR (
            app_private.current_active_role() = 'site_engineer'
            AND app_private.is_assigned_to_project(d.project_id)
          )
        )
    )
  );

-- ----------------------------------------------------------------------------
-- 5. Atomic RPC: public.save_generated_schedule_draft (admin, pm, tech_office)
--    Always saves as status='draft'. NEVER touches project_activities or p6_*.
--    Blocks saving if any non-milestone activity has missing/invalid duration.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.save_generated_schedule_draft(
  p_project_id uuid,
  p_boq_version integer,
  p_data_date date,
  p_project_start_date date,
  p_calendar_config jsonb DEFAULT '{}'::jsonb,
  p_trade_sequence jsonb DEFAULT '[]'::jsonb,
  p_trade_links jsonb DEFAULT '[]'::jsonb,
  p_warnings jsonb DEFAULT '[]'::jsonb,
  p_activities jsonb DEFAULT '[]'::jsonb,
  p_links jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_existing_draft_id uuid;
  v_draft_id uuid;
  v_act_count integer := 0;
  v_link_count integer := 0;
  v_missing_duration_count integer := 0;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  IF p_project_id IS NULL OR p_boq_version IS NULL OR p_boq_version < 1 THEN
    RAISE EXCEPTION 'INVALID_DRAFT_INPUT: معرف المشروع وإصدار جدول الكميات مطلوبة'
      USING ERRCODE = '22023';
  END IF;

  IF p_data_date IS NULL OR p_project_start_date IS NULL THEN
    RAISE EXCEPTION 'INVALID_DATES: تاريخ البيانات وتاريخ بداية المشروع مطلوبان'
      USING ERRCODE = '22023';
  END IF;

  IF p_activities IS NULL OR jsonb_typeof(p_activities) <> 'array' OR jsonb_array_length(p_activities) = 0 THEN
    RAISE EXCEPTION 'EMPTY_ACTIVITIES: لا يمكن حفظ جدول زمني بدون أنشطة'
      USING ERRCODE = '23514';
  END IF;

  -- Block save if any non-milestone activity has missing or <= 0 duration
  SELECT COUNT(*)
  INTO v_missing_duration_count
  FROM jsonb_array_elements(p_activities) AS elem
  WHERE COALESCE(btrim(elem->>'taskType'), 'TT_Task') = 'TT_Task'
    AND (
      NULLIF(btrim(COALESCE(elem->>'durationDays', '')), '') IS NULL
      OR (elem->>'durationDays')::integer < 1
    );

  IF v_missing_duration_count > 0 THEN
    RAISE EXCEPTION 'MISSING_DURATION: لا يمكن حفظ الجدول بينما يوجد % نشاط بدون مدة زمنية', v_missing_duration_count
      USING ERRCODE = '23514';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended('gen_schedule_draft:' || p_project_id::text, 0)
  );

  PERFORM 1 FROM public.projects AS p WHERE p.id = p_project_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROJECT_NOT_FOUND: المشروع غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  -- Replace ONLY existing status='draft' row for this project (never touches active/archived/p6_*/project_activities)
  SELECT d.id
  INTO v_existing_draft_id
  FROM public.generated_schedule_drafts AS d
  WHERE d.project_id = p_project_id
    AND d.status = 'draft'
  FOR UPDATE;

  IF v_existing_draft_id IS NOT NULL THEN
    DELETE FROM public.generated_schedule_activities WHERE draft_id = v_existing_draft_id;
    UPDATE public.generated_schedule_drafts
    SET
      boq_version = p_boq_version,
      data_date = p_data_date,
      project_start_date = p_project_start_date,
      calendar_config = COALESCE(p_calendar_config, '{}'::jsonb),
      trade_sequence = COALESCE(p_trade_sequence, '[]'::jsonb),
      trade_links = COALESCE(p_trade_links, '[]'::jsonb),
      warnings = COALESCE(p_warnings, '[]'::jsonb),
      updated_by = v_actor.actor_id,
      updated_at = now()
    WHERE id = v_existing_draft_id
    RETURNING id INTO v_draft_id;
  ELSE
    INSERT INTO public.generated_schedule_drafts (
      project_id, boq_version, status, data_date, project_start_date,
      calendar_config, trade_sequence, trade_links, warnings,
      created_by, updated_by
    ) VALUES (
      p_project_id, p_boq_version, 'draft', p_data_date, p_project_start_date,
      COALESCE(p_calendar_config, '{}'::jsonb),
      COALESCE(p_trade_sequence, '[]'::jsonb),
      COALESCE(p_trade_links, '[]'::jsonb),
      COALESCE(p_warnings, '[]'::jsonb),
      v_actor.actor_id, v_actor.actor_id
    )
    RETURNING id INTO v_draft_id;
  END IF;

  INSERT INTO public.generated_schedule_activities (
    draft_id, activity_code, boq_line_uid, boq_item_id, boq_version,
    wbs_trade, wbs_category, task_type, task_name,
    planned_qty, unit, productivity_rate, rate_source, crews,
    duration_days, manual_reason, assumptions, warnings, sort_order
  )
  SELECT
    v_draft_id,
    btrim(elem->>'activityCode'),
    NULLIF(btrim(COALESCE(elem->>'boqLineUid', '')), ''),
    NULLIF(btrim(COALESCE(elem->>'boqItemId', '')), '')::uuid,
    CASE WHEN NULLIF(btrim(COALESCE(elem->>'boqVersion', '')), '') IS NULL THEN NULL ELSE (elem->>'boqVersion')::integer END,
    COALESCE(NULLIF(btrim(COALESCE(elem->>'wbsTrade', '')), ''), 'unclassified'),
    COALESCE(btrim(COALESCE(elem->>'wbsCategory', '')), ''),
    COALESCE(NULLIF(btrim(COALESCE(elem->>'taskType', '')), ''), 'TT_Task'),
    COALESCE(NULLIF(btrim(COALESCE(elem->>'taskName', '')), ''), btrim(elem->>'activityCode')),
    CASE WHEN NULLIF(btrim(COALESCE(elem->>'plannedQty', '')), '') IS NULL THEN NULL ELSE (elem->>'plannedQty')::numeric END,
    NULLIF(btrim(COALESCE(elem->>'unit', '')), ''),
    CASE WHEN NULLIF(btrim(COALESCE(elem->>'productivityRate', '')), '') IS NULL THEN NULL ELSE (elem->>'productivityRate')::numeric END,
    COALESCE(NULLIF(btrim(COALESCE(elem->>'rateSource', '')), ''), 'manual'),
    GREATEST(COALESCE(NULLIF(btrim(COALESCE(elem->>'crews', '')), '')::numeric, 1), 0.01),
    GREATEST(COALESCE((elem->>'durationDays')::integer, 0), 0),
    NULLIF(btrim(COALESCE(elem->>'manualReason', '')), ''),
    COALESCE(elem->'assumptions', '[]'::jsonb),
    COALESCE(elem->'warnings', '[]'::jsonb),
    COALESCE((elem->>'sortOrder')::integer, 0)
  FROM jsonb_array_elements(p_activities) AS elem;
  GET DIAGNOSTICS v_act_count = ROW_COUNT;

  IF p_links IS NOT NULL AND jsonb_typeof(p_links) = 'array' AND jsonb_array_length(p_links) > 0 THEN
    INSERT INTO public.generated_schedule_links (
      draft_id, predecessor_code, successor_code, pred_type, lag_days, link_source, is_assumed
    )
    SELECT
      v_draft_id,
      btrim(elem->>'predecessorCode'),
      btrim(elem->>'successorCode'),
      upper(btrim(elem->>'predType')),
      COALESCE((elem->>'lagDays')::integer, 0),
      COALESCE(NULLIF(btrim(COALESCE(elem->>'linkSource', '')), ''), 'assumed'),
      COALESCE((elem->>'isAssumed')::boolean, true)
    FROM jsonb_array_elements(p_links) AS elem;
    GET DIAGNOSTICS v_link_count = ROW_COUNT;
  END IF;

  PERFORM app_private.write_audit_log(
    'generated_schedule_drafts',
    v_draft_id,
    CASE WHEN v_existing_draft_id IS NULL THEN 'generated_schedule_draft_created' ELSE 'generated_schedule_draft_updated' END,
    v_actor.actor_id,
    v_actor.actor_role,
    NULL,
    jsonb_build_object(
      'project_id', p_project_id,
      'boq_version', p_boq_version,
      'activity_count', v_act_count,
      'link_count', v_link_count
    ),
    NULL
  );

  RETURN jsonb_build_object(
    'draft_id', v_draft_id,
    'status', 'draft',
    'activity_count', v_act_count,
    'link_count', v_link_count,
    'replaced_existing_draft', (v_existing_draft_id IS NOT NULL)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.save_generated_schedule_draft(uuid, integer, date, date, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_generated_schedule_draft(uuid, integer, date, date, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 6. Atomic RPC: public.activate_generated_schedule_draft (admin, pm, tech_office)
--    Separate confirmed action that archives the previous active generated draft
--    and promotes the draft to 'active'. Never modifies p6_* or project_activities.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.activate_generated_schedule_draft(p_draft_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_draft public.generated_schedule_drafts%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  SELECT * INTO v_draft
  FROM public.generated_schedule_drafts
  WHERE id = p_draft_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: مسودة الجدول الزمني غير موجودة' USING ERRCODE = 'P0002';
  END IF;

  IF v_draft.status <> 'draft' THEN
    RAISE EXCEPTION 'INVALID_STATUS: يمكن فقط تفعيل جدول في حالة مسودة' USING ERRCODE = '23514';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended('gen_schedule_draft:' || v_draft.project_id::text, 0)
  );

  UPDATE public.generated_schedule_drafts
  SET status = 'archived', updated_at = now(), updated_by = v_actor.actor_id
  WHERE project_id = v_draft.project_id
    AND status = 'active';

  UPDATE public.generated_schedule_drafts
  SET
    status = 'active',
    activated_by = v_actor.actor_id,
    activated_at = now(),
    updated_by = v_actor.actor_id,
    updated_at = now()
  WHERE id = p_draft_id
  RETURNING * INTO v_draft;

  PERFORM app_private.write_audit_log(
    'generated_schedule_drafts',
    v_draft.id,
    'generated_schedule_draft_activated',
    v_actor.actor_id,
    v_actor.actor_role,
    NULL,
    jsonb_build_object('project_id', v_draft.project_id, 'boq_version', v_draft.boq_version),
    NULL
  );

  RETURN jsonb_build_object(
    'draft_id', v_draft.id,
    'project_id', v_draft.project_id,
    'status', 'active',
    'activated_at', v_draft.activated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.activate_generated_schedule_draft(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.activate_generated_schedule_draft(uuid) TO authenticated, service_role;

COMMIT;
