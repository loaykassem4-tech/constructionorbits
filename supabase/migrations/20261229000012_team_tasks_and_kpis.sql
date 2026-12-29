-- ============================================================================
-- Migration: 20261229000012_team_tasks_and_kpis.sql
-- Project:   Construction Orbits (COC)
-- Phase:     Phase 6A — Reporting lines, organizational project assignments,
--            task board, and performance reviews (ZERO SAR figures).
-- Notes:     Additive only. Do NOT apply to production without staging test.
--            - All tables have RLS enabled; zero direct DML for anon/authenticated.
--            - All writes go through SECURITY DEFINER RPCs with fixed search_path.
--            - Actor is always auth.uid() via app_private.require_actor_role.
--            - Every write RPC logs to public.audit_logs via app_private.write_audit_log.
--            - Staff utilization % stays N/A (no workers.user_id link in this phase).
--            - See supabase/rollbacks/20261229000012_team_tasks_and_kpis_rollback.sql
--              and supabase/tests/verify_team_tasks_and_kpis.sql.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Table: public.user_reporting_lines
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_reporting_lines (
  user_id    uuid PRIMARY KEY REFERENCES public.user_profiles(id) ON DELETE CASCADE,
  manager_id uuid NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  updated_by uuid NOT NULL REFERENCES public.user_profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_reporting_lines_no_self_chk CHECK (user_id <> manager_id)
);

CREATE INDEX IF NOT EXISTS idx_user_reporting_lines_manager_id
  ON public.user_reporting_lines (manager_id);

DROP TRIGGER IF EXISTS trg_user_reporting_lines_updated_at ON public.user_reporting_lines;
CREATE TRIGGER trg_user_reporting_lines_updated_at
  BEFORE UPDATE ON public.user_reporting_lines
  FOR EACH ROW EXECUTE FUNCTION app_private.tg_set_updated_at();

ALTER TABLE public.user_reporting_lines ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.user_reporting_lines FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.user_reporting_lines TO authenticated;

DROP POLICY IF EXISTS user_reporting_lines_select_policy ON public.user_reporting_lines;
CREATE POLICY user_reporting_lines_select_policy
  ON public.user_reporting_lines FOR SELECT TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm'])
    OR user_id = auth.uid()
    OR manager_id = auth.uid()
  );

-- Internal cycle-check helper (NOT callable directly by anon/authenticated)
CREATE OR REPLACE FUNCTION app_private.would_create_reporting_cycle(
  p_user_id uuid,
  p_manager_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH RECURSIVE chain AS (
    SELECT p_manager_id AS uid, 1 AS depth
    UNION ALL
    SELECT rl.manager_id, c.depth + 1
    FROM public.user_reporting_lines AS rl
    JOIN chain AS c ON rl.user_id = c.uid
    WHERE c.depth < 100
  )
  SELECT EXISTS (SELECT 1 FROM chain WHERE uid = p_user_id);
$$;

REVOKE ALL ON FUNCTION app_private.would_create_reporting_cycle(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. Table: public.user_project_assignments (organizational only)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_project_assignments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES public.user_profiles(id) ON DELETE CASCADE,
  project_id    uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  assigned_from date NOT NULL,
  assigned_to   date,
  updated_by    uuid NOT NULL REFERENCES public.user_profiles(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_user_project_assignment UNIQUE (user_id, project_id),
  CONSTRAINT user_project_assignments_dates_chk CHECK (assigned_to IS NULL OR assigned_to >= assigned_from)
);

CREATE INDEX IF NOT EXISTS idx_user_project_assignments_user_id
  ON public.user_project_assignments (user_id);
CREATE INDEX IF NOT EXISTS idx_user_project_assignments_project_id
  ON public.user_project_assignments (project_id);

DROP TRIGGER IF EXISTS trg_user_project_assignments_updated_at ON public.user_project_assignments;
CREATE TRIGGER trg_user_project_assignments_updated_at
  BEFORE UPDATE ON public.user_project_assignments
  FOR EACH ROW EXECUTE FUNCTION app_private.tg_set_updated_at();

ALTER TABLE public.user_project_assignments ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.user_project_assignments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.user_project_assignments TO authenticated;

DROP POLICY IF EXISTS user_project_assignments_select_policy ON public.user_project_assignments;
CREATE POLICY user_project_assignments_select_policy
  ON public.user_project_assignments FOR SELECT TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm'])
    OR user_id = auth.uid()
  );

-- ----------------------------------------------------------------------------
-- 3. Table: public.project_tasks
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.project_tasks (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title          text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  description    text,
  project_id     uuid REFERENCES public.projects(id) ON DELETE RESTRICT,
  boq_item_id    uuid REFERENCES public.boq_items(id) ON DELETE RESTRICT,
  p6_task_code   text,
  assignee_id    uuid NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  assigned_by    uuid NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  priority       text NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  due_date       date,
  status         text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'blocked', 'done', 'cancelled')),
  blocked_reason text,
  completed_at   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT project_tasks_boq_requires_project_chk CHECK (boq_item_id IS NULL OR project_id IS NOT NULL),
  CONSTRAINT project_tasks_p6_requires_project_chk CHECK (p6_task_code IS NULL OR project_id IS NOT NULL),
  CONSTRAINT project_tasks_blocked_reason_chk CHECK (
    status <> 'blocked' OR (blocked_reason IS NOT NULL AND char_length(btrim(blocked_reason)) > 0)
  )
);

CREATE INDEX IF NOT EXISTS idx_project_tasks_assignee_status ON public.project_tasks (assignee_id, status);
CREATE INDEX IF NOT EXISTS idx_project_tasks_assigned_by ON public.project_tasks (assigned_by);
CREATE INDEX IF NOT EXISTS idx_project_tasks_project_status ON public.project_tasks (project_id, status);
CREATE INDEX IF NOT EXISTS idx_project_tasks_due_date ON public.project_tasks (due_date) WHERE status NOT IN ('done', 'cancelled');
CREATE INDEX IF NOT EXISTS idx_project_tasks_priority ON public.project_tasks (priority);

DROP TRIGGER IF EXISTS trg_project_tasks_updated_at ON public.project_tasks;
CREATE TRIGGER trg_project_tasks_updated_at
  BEFORE UPDATE ON public.project_tasks
  FOR EACH ROW EXECUTE FUNCTION app_private.tg_set_updated_at();

ALTER TABLE public.project_tasks ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.project_tasks FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.project_tasks TO authenticated;

DROP POLICY IF EXISTS project_tasks_select_policy ON public.project_tasks;
CREATE POLICY project_tasks_select_policy
  ON public.project_tasks FOR SELECT TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm'])
    OR assignee_id = auth.uid()
    OR assigned_by = auth.uid()
  );

-- ----------------------------------------------------------------------------
-- 4. Table: public.performance_reviews (ZERO SAR; immutable once published)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.performance_reviews (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  period_type       text NOT NULL CHECK (period_type IN ('month', 'quarter')),
  period_start      date NOT NULL,
  period_end        date NOT NULL CHECK (period_end >= period_start),
  reviewee_id       uuid NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  reviewer_id       uuid NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  rating            integer CHECK (rating IS NULL OR (rating BETWEEN 1 AND 5)),
  kpi_snapshot      jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(kpi_snapshot) = 'object'),
  strengths         text,
  improvement_notes text,
  status            text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  published_at      timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_performance_review_period UNIQUE (reviewee_id, period_type, period_start),
  CONSTRAINT performance_reviews_no_self_chk CHECK (reviewer_id <> reviewee_id),
  CONSTRAINT performance_reviews_publish_requires_rating_chk CHECK (
    status <> 'published' OR (rating IS NOT NULL AND published_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_performance_reviews_reviewee_status ON public.performance_reviews (reviewee_id, status);
CREATE INDEX IF NOT EXISTS idx_performance_reviews_reviewer_id ON public.performance_reviews (reviewer_id);
CREATE INDEX IF NOT EXISTS idx_performance_reviews_period ON public.performance_reviews (period_type, period_start DESC);

DROP TRIGGER IF EXISTS trg_performance_reviews_updated_at ON public.performance_reviews;
CREATE TRIGGER trg_performance_reviews_updated_at
  BEFORE UPDATE ON public.performance_reviews
  FOR EACH ROW EXECUTE FUNCTION app_private.tg_set_updated_at();

ALTER TABLE public.performance_reviews ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.performance_reviews FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.performance_reviews TO authenticated;

-- Approved adjustment:
-- - admin reads all (drafts + published)
-- - employee reads ONLY their own published reviews
-- - pm reads drafts they authored AND published reviews of their direct reports
-- - drafts remain invisible to everyone except the author and admin
DROP POLICY IF EXISTS performance_reviews_select_policy ON public.performance_reviews;
CREATE POLICY performance_reviews_select_policy
  ON public.performance_reviews FOR SELECT TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin'])
    OR (reviewee_id = auth.uid() AND status = 'published')
    OR (
      app_private.has_any_role(ARRAY['pm'])
      AND (
        (status = 'draft' AND reviewer_id = auth.uid())
        OR (
          status = 'published'
          AND EXISTS (
            SELECT 1
            FROM public.user_reporting_lines AS rl
            WHERE rl.user_id = performance_reviews.reviewee_id
              AND rl.manager_id = auth.uid()
          )
        )
      )
    )
  );

-- ----------------------------------------------------------------------------
-- 5. RPC: public.admin_set_user_role (admin only)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_set_user_role(
  p_target_user_id uuid,
  p_role text,
  p_is_active boolean,
  p_reason text DEFAULT NULL
)
RETURNS public.user_profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.user_profiles%ROWTYPE;
  v_new public.user_profiles%ROWTYPE;
  v_other_active_admins integer;
BEGIN
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin']);

  IF p_role NOT IN ('admin', 'pm', 'tech_office', 'finance', 'procurement', 'site_engineer') THEN
    RAISE EXCEPTION 'INVALID_ROLE: الدور المحدد غير صالح'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old
  FROM public.user_profiles
  WHERE id = p_target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'USER_NOT_FOUND: المستخدم غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_old.role = 'admin' AND v_old.is_active = true
     AND NOT (p_role = 'admin' AND p_is_active = true) THEN
    PERFORM id FROM public.user_profiles
    WHERE role = 'admin' AND is_active = true
    FOR UPDATE;

    SELECT count(*) INTO v_other_active_admins
    FROM public.user_profiles
    WHERE role = 'admin' AND is_active = true AND id <> p_target_user_id;

    IF v_other_active_admins < 1 THEN
      RAISE EXCEPTION 'LAST_ADMIN_PROTECTED: لا يمكن إزالة أو تعطيل آخر مدير نظام نشط'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  UPDATE public.user_profiles
  SET role = p_role,
      is_active = p_is_active
  WHERE id = p_target_user_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'user_profiles',
    p_target_user_id,
    'admin_set_user_role',
    v_actor.actor_id,
    v_actor.actor_role,
    to_jsonb(v_old),
    to_jsonb(v_new),
    p_reason
  );

  RETURN v_new;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_set_user_role(uuid, text, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_user_role(uuid, text, boolean, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. RPC: public.set_user_reporting_line (admin only)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_user_reporting_line(
  p_user_id uuid,
  p_manager_id uuid
)
RETURNS public.user_reporting_lines
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.user_reporting_lines%ROWTYPE;
  v_new public.user_reporting_lines%ROWTYPE;
  v_had_old boolean := false;
BEGIN
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin']);

  IF p_user_id = p_manager_id THEN
    RAISE EXCEPTION 'SELF_MANAGEMENT_FORBIDDEN: لا يمكن للمستخدم أن يكون مديراً لنفسه'
      USING ERRCODE = '22023';
  END IF;

  IF app_private.would_create_reporting_cycle(p_user_id, p_manager_id) THEN
    RAISE EXCEPTION 'REPORTING_CYCLE_FORBIDDEN: هذا الربط يُنشئ حلقة دائرية في الهيكل الإداري'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old
  FROM public.user_reporting_lines
  WHERE user_id = p_user_id
  FOR UPDATE;
  v_had_old := FOUND;

  INSERT INTO public.user_reporting_lines (user_id, manager_id, updated_by)
  VALUES (p_user_id, p_manager_id, v_actor.actor_id)
  ON CONFLICT (user_id) DO UPDATE
    SET manager_id = EXCLUDED.manager_id,
        updated_by = EXCLUDED.updated_by
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'user_reporting_lines',
    p_user_id,
    'set_user_reporting_line',
    v_actor.actor_id,
    v_actor.actor_role,
    CASE WHEN v_had_old THEN to_jsonb(v_old) ELSE NULL END,
    to_jsonb(v_new),
    NULL
  );

  RETURN v_new;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.set_user_reporting_line(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_user_reporting_line(uuid, uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 7. RPC: public.upsert_user_project_assignment (admin only)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.upsert_user_project_assignment(
  p_user_id uuid,
  p_project_id uuid,
  p_assigned_from date,
  p_assigned_to date DEFAULT NULL
)
RETURNS public.user_project_assignments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.user_project_assignments%ROWTYPE;
  v_new public.user_project_assignments%ROWTYPE;
  v_had_old boolean := false;
BEGIN
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin']);

  IF p_assigned_to IS NOT NULL AND p_assigned_to < p_assigned_from THEN
    RAISE EXCEPTION 'INVALID_DATES: تاريخ الانتهاء يجب أن يكون بعد أو مساوياً لتاريخ البدء'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old
  FROM public.user_project_assignments
  WHERE user_id = p_user_id AND project_id = p_project_id
  FOR UPDATE;
  v_had_old := FOUND;

  INSERT INTO public.user_project_assignments (
    user_id, project_id, assigned_from, assigned_to, updated_by
  )
  VALUES (
    p_user_id, p_project_id, p_assigned_from, p_assigned_to, v_actor.actor_id
  )
  ON CONFLICT (user_id, project_id) DO UPDATE
    SET assigned_from = EXCLUDED.assigned_from,
        assigned_to = EXCLUDED.assigned_to,
        updated_by = EXCLUDED.updated_by
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'user_project_assignments',
    v_new.id,
    'upsert_user_project_assignment',
    v_actor.actor_id,
    v_actor.actor_role,
    CASE WHEN v_had_old THEN to_jsonb(v_old) ELSE NULL END,
    to_jsonb(v_new),
    NULL
  );

  RETURN v_new;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.upsert_user_project_assignment(uuid, uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_user_project_assignment(uuid, uuid, date, date) TO authenticated;

-- ----------------------------------------------------------------------------
-- 8. RPC: public.remove_user_project_assignment (admin only)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.remove_user_project_assignment(
  p_assignment_id uuid,
  p_reason text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.user_project_assignments%ROWTYPE;
BEGIN
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin']);

  SELECT * INTO v_old
  FROM public.user_project_assignments
  WHERE id = p_assignment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ASSIGNMENT_NOT_FOUND: التعيين غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  DELETE FROM public.user_project_assignments WHERE id = p_assignment_id;

  PERFORM app_private.write_audit_log(
    'user_project_assignments',
    p_assignment_id,
    'remove_user_project_assignment',
    v_actor.actor_id,
    v_actor.actor_role,
    to_jsonb(v_old),
    NULL,
    p_reason
  );

  RETURN true;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.remove_user_project_assignment(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_user_project_assignment(uuid, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 9. RPC: public.create_project_task (admin, pm)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_project_task(
  p_title text,
  p_description text DEFAULT NULL,
  p_project_id uuid DEFAULT NULL,
  p_boq_item_id uuid DEFAULT NULL,
  p_p6_task_code text DEFAULT NULL,
  p_assignee_id uuid DEFAULT NULL,
  p_priority text DEFAULT 'medium',
  p_due_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_boq_project_id uuid;
  v_clean_p6_code text := NULLIF(btrim(COALESCE(p_p6_task_code, '')), '');
  v_p6_exists boolean := true;
  v_new public.project_tasks%ROWTYPE;
BEGIN
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm']);

  IF p_assignee_id IS NULL THEN
    RAISE EXCEPTION 'ASSIGNEE_REQUIRED: يجب تحديد المسؤول عن المهمة'
      USING ERRCODE = '22023';
  END IF;

  IF p_boq_item_id IS NOT NULL THEN
    IF p_project_id IS NULL THEN
      RAISE EXCEPTION 'PROJECT_REQUIRED_FOR_BOQ: ربط بند BOQ يتطلب تحديد المشروع'
        USING ERRCODE = '22023';
    END IF;
    SELECT project_id INTO v_boq_project_id
    FROM public.boq_items
    WHERE id = p_boq_item_id;
    IF NOT FOUND OR v_boq_project_id <> p_project_id THEN
      RAISE EXCEPTION 'BOQ_PROJECT_MISMATCH: بند جدول الكميات لا ينتمي إلى المشروع المحدد'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  IF v_clean_p6_code IS NOT NULL THEN
    IF p_project_id IS NULL THEN
      RAISE EXCEPTION 'PROJECT_REQUIRED_FOR_P6: ربط نشاط P6 يتطلب تحديد المشروع'
        USING ERRCODE = '22023';
    END IF;
    SELECT EXISTS (
      SELECT 1
      FROM public.v_p6_active_activities AS a
      WHERE a.project_id = p_project_id
        AND a.task_code = v_clean_p6_code
    ) INTO v_p6_exists;
  END IF;

  INSERT INTO public.project_tasks (
    title, description, project_id, boq_item_id, p6_task_code,
    assignee_id, assigned_by, priority, due_date, status
  )
  VALUES (
    btrim(p_title),
    NULLIF(btrim(COALESCE(p_description, '')), ''),
    p_project_id,
    p_boq_item_id,
    v_clean_p6_code,
    p_assignee_id,
    v_actor.actor_id,
    COALESCE(p_priority, 'medium'),
    p_due_date,
    'todo'
  )
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'project_tasks',
    v_new.id,
    'create_project_task',
    v_actor.actor_id,
    v_actor.actor_role,
    NULL,
    to_jsonb(v_new),
    NULL
  );

  RETURN jsonb_build_object(
    'task', to_jsonb(v_new),
    'p6_activity_missing_warning', (v_clean_p6_code IS NOT NULL AND NOT v_p6_exists)
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.create_project_task(text, text, uuid, uuid, text, uuid, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_project_task(text, text, uuid, uuid, text, uuid, text, date) TO authenticated;

-- ----------------------------------------------------------------------------
-- 10. RPC: public.update_project_task_admin (admin, pm)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_project_task_admin(
  p_task_id uuid,
  p_title text DEFAULT NULL,
  p_description text DEFAULT NULL,
  p_assignee_id uuid DEFAULT NULL,
  p_priority text DEFAULT NULL,
  p_due_date date DEFAULT NULL,
  p_status text DEFAULT NULL,
  p_blocked_reason text DEFAULT NULL,
  p_reason text DEFAULT NULL
)
RETURNS public.project_tasks
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.project_tasks%ROWTYPE;
  v_new public.project_tasks%ROWTYPE;
  v_next_status text;
  v_next_blocked_reason text;
  v_next_completed_at timestamptz;
BEGIN
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm']);

  SELECT * INTO v_old
  FROM public.project_tasks
  WHERE id = p_task_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TASK_NOT_FOUND: المهمة غير موجودة'
      USING ERRCODE = 'P0002';
  END IF;

  v_next_status := COALESCE(p_status, v_old.status);
  v_next_blocked_reason := CASE
    WHEN v_next_status = 'blocked' THEN NULLIF(btrim(COALESCE(p_blocked_reason, v_old.blocked_reason, '')), '')
    ELSE NULL
  END;

  IF v_next_status = 'blocked' AND v_next_blocked_reason IS NULL THEN
    RAISE EXCEPTION 'BLOCKED_REASON_REQUIRED: يجب إدخال سبب التعليق عند تغيير الحالة إلى معلّقة'
      USING ERRCODE = '22023';
  END IF;

  IF v_next_status = 'done' AND v_old.status <> 'done' THEN
    v_next_completed_at := now();
  ELSIF v_next_status <> 'done' THEN
    v_next_completed_at := NULL;
  ELSE
    v_next_completed_at := v_old.completed_at;
  END IF;

  UPDATE public.project_tasks
  SET title = COALESCE(NULLIF(btrim(COALESCE(p_title, '')), ''), v_old.title),
      description = COALESCE(p_description, v_old.description),
      assignee_id = COALESCE(p_assignee_id, v_old.assignee_id),
      priority = COALESCE(p_priority, v_old.priority),
      due_date = COALESCE(p_due_date, v_old.due_date),
      status = v_next_status,
      blocked_reason = v_next_blocked_reason,
      completed_at = v_next_completed_at
  WHERE id = p_task_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'project_tasks',
    p_task_id,
    'update_project_task_admin',
    v_actor.actor_id,
    v_actor.actor_role,
    to_jsonb(v_old),
    to_jsonb(v_new),
    p_reason
  );

  RETURN v_new;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.update_project_task_admin(uuid, text, text, uuid, text, date, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_project_task_admin(uuid, text, text, uuid, text, date, text, text, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 11. RPC: public.transition_own_task_status (assignee only)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.transition_own_task_status(
  p_task_id uuid,
  p_status text,
  p_blocked_reason text DEFAULT NULL
)
RETURNS public.project_tasks
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.project_tasks%ROWTYPE;
  v_new public.project_tasks%ROWTYPE;
  v_clean_reason text := NULLIF(btrim(COALESCE(p_blocked_reason, '')), '');
BEGIN
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(
    ARRAY['admin', 'pm', 'tech_office', 'site_engineer', 'finance', 'procurement']
  );

  IF p_status NOT IN ('todo', 'in_progress', 'blocked', 'done') THEN
    RAISE EXCEPTION 'INVALID_TRANSITION: لا يمكن للمستخدم إلغاء المهمة أو استخدام حالة غير مسموحة'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old
  FROM public.project_tasks
  WHERE id = p_task_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TASK_NOT_FOUND: المهمة غير موجودة'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_old.assignee_id <> v_actor.actor_id THEN
    RAISE EXCEPTION 'FORBIDDEN: يمكنك تحديث مهامك المسندة إليك فقط'
      USING ERRCODE = '42501';
  END IF;

  IF v_old.status IN ('done', 'cancelled') THEN
    RAISE EXCEPTION 'TASK_CLOSED: إعادة فتح المهام المكتملة أو الملغاة مقتصرة على الإدارة أو مدير المشروع'
      USING ERRCODE = '42501';
  END IF;

  IF p_status = 'blocked' AND v_clean_reason IS NULL THEN
    RAISE EXCEPTION 'BLOCKED_REASON_REQUIRED: يجب توضيح سبب التعليق'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.project_tasks
  SET status = p_status,
      blocked_reason = CASE WHEN p_status = 'blocked' THEN v_clean_reason ELSE NULL END,
      completed_at = CASE WHEN p_status = 'done' THEN now() ELSE NULL END
  WHERE id = p_task_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'project_tasks',
    p_task_id,
    'transition_own_task_status',
    v_actor.actor_id,
    v_actor.actor_role,
    to_jsonb(v_old),
    to_jsonb(v_new),
    v_clean_reason
  );

  RETURN v_new;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.transition_own_task_status(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transition_own_task_status(uuid, text, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 12. RPC: public.upsert_draft_performance_review (admin, pm)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.upsert_draft_performance_review(
  p_review_id uuid DEFAULT NULL,
  p_reviewee_id uuid DEFAULT NULL,
  p_period_type text DEFAULT 'month',
  p_period_start date DEFAULT NULL,
  p_period_end date DEFAULT NULL,
  p_rating integer DEFAULT NULL,
  p_kpi_snapshot jsonb DEFAULT '{}'::jsonb,
  p_strengths text DEFAULT NULL,
  p_improvement_notes text DEFAULT NULL
)
RETURNS public.performance_reviews
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.performance_reviews%ROWTYPE;
  v_new public.performance_reviews%ROWTYPE;
  v_target_reviewee uuid;
  v_is_direct_report boolean;
BEGIN
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm']);

  IF p_review_id IS NOT NULL THEN
    SELECT * INTO v_old
    FROM public.performance_reviews
    WHERE id = p_review_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'REVIEW_NOT_FOUND: التقييم غير موجود'
        USING ERRCODE = 'P0002';
    END IF;

    IF v_old.status = 'published' THEN
      RAISE EXCEPTION 'REVIEW_IMMUTABLE: لا يمكن تعديل تقييم منشور'
        USING ERRCODE = '42501';
    END IF;

    v_target_reviewee := v_old.reviewee_id;
  ELSE
    v_target_reviewee := p_reviewee_id;
  END IF;

  IF v_target_reviewee IS NULL THEN
    RAISE EXCEPTION 'REVIEWEE_REQUIRED: يجب تحديد الموظف'
      USING ERRCODE = '22023';
  END IF;

  IF v_target_reviewee = v_actor.actor_id THEN
    RAISE EXCEPTION 'SELF_REVIEW_FORBIDDEN: لا يمكن تقييم نفسك'
      USING ERRCODE = '42501';
  END IF;

  IF v_actor.actor_role = 'pm' THEN
    SELECT EXISTS (
      SELECT 1 FROM public.user_reporting_lines AS rl
      WHERE rl.user_id = v_target_reviewee
        AND rl.manager_id = v_actor.actor_id
    ) INTO v_is_direct_report;

    IF NOT v_is_direct_report THEN
      RAISE EXCEPTION 'NOT_DIRECT_REPORT: مدير المشروع يقيّم مرؤوسيه المباشرين فقط'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF p_review_id IS NOT NULL THEN
    IF v_actor.actor_role = 'pm' AND v_old.reviewer_id <> v_actor.actor_id THEN
      RAISE EXCEPTION 'FORBIDDEN: لا يمكنك تعديل مسودة أنشأها مقيّم آخر'
        USING ERRCODE = '42501';
    END IF;

    UPDATE public.performance_reviews
    SET rating = p_rating,
        kpi_snapshot = COALESCE(p_kpi_snapshot, '{}'::jsonb),
        strengths = p_strengths,
        improvement_notes = p_improvement_notes
    WHERE id = p_review_id
    RETURNING * INTO v_new;

    PERFORM app_private.write_audit_log(
      'performance_reviews',
      v_new.id,
      'update_draft_performance_review',
      v_actor.actor_id,
      v_actor.actor_role,
      to_jsonb(v_old),
      to_jsonb(v_new),
      NULL
    );
  ELSE
    INSERT INTO public.performance_reviews (
      period_type, period_start, period_end,
      reviewee_id, reviewer_id, rating, kpi_snapshot,
      strengths, improvement_notes, status
    )
    VALUES (
      p_period_type, p_period_start, p_period_end,
      v_target_reviewee, v_actor.actor_id, p_rating, COALESCE(p_kpi_snapshot, '{}'::jsonb),
      p_strengths, p_improvement_notes, 'draft'
    )
    RETURNING * INTO v_new;

    PERFORM app_private.write_audit_log(
      'performance_reviews',
      v_new.id,
      'create_draft_performance_review',
      v_actor.actor_id,
      v_actor.actor_role,
      NULL,
      to_jsonb(v_new),
      NULL
    );
  END IF;

  RETURN v_new;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.upsert_draft_performance_review(uuid, uuid, text, date, date, integer, jsonb, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_draft_performance_review(uuid, uuid, text, date, date, integer, jsonb, text, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 13. RPC: public.publish_performance_review (admin, pm)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.publish_performance_review(
  p_review_id uuid,
  p_final_kpi_snapshot jsonb
)
RETURNS public.performance_reviews
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.performance_reviews%ROWTYPE;
  v_new public.performance_reviews%ROWTYPE;
  v_is_direct_report boolean;
BEGIN
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm']);

  SELECT * INTO v_old
  FROM public.performance_reviews
  WHERE id = p_review_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'REVIEW_NOT_FOUND: التقييم غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_old.reviewee_id = v_actor.actor_id THEN
    RAISE EXCEPTION 'SELF_REVIEW_FORBIDDEN: لا يمكن نشر تقييمك الشخصي'
      USING ERRCODE = '42501';
  END IF;

  IF v_old.status = 'published' THEN
    RAISE EXCEPTION 'REVIEW_ALREADY_PUBLISHED: التقييم منشور مسبقاً ومجمّد'
      USING ERRCODE = '42501';
  END IF;

  IF v_old.rating IS NULL THEN
    RAISE EXCEPTION 'RATING_REQUIRED: يجب إدخال التقييم الرقمي (1-5) قبل النشر'
      USING ERRCODE = '22023';
  END IF;

  IF v_actor.actor_role = 'pm' THEN
    IF v_old.reviewer_id <> v_actor.actor_id THEN
      RAISE EXCEPTION 'FORBIDDEN: لا يمكنك نشر مسودة أنشأها مقيّم آخر'
        USING ERRCODE = '42501';
    END IF;

    SELECT EXISTS (
      SELECT 1 FROM public.user_reporting_lines AS rl
      WHERE rl.user_id = v_old.reviewee_id
        AND rl.manager_id = v_actor.actor_id
    ) INTO v_is_direct_report;

    IF NOT v_is_direct_report THEN
      RAISE EXCEPTION 'NOT_DIRECT_REPORT: مدير المشروع ينشر تقييمات مرؤوسيه المباشرين فقط'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  UPDATE public.performance_reviews
  SET status = 'published',
      published_at = now(),
      kpi_snapshot = COALESCE(p_final_kpi_snapshot, v_old.kpi_snapshot)
  WHERE id = p_review_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'performance_reviews',
    p_review_id,
    'publish_performance_review',
    v_actor.actor_id,
    v_actor.actor_role,
    to_jsonb(v_old),
    to_jsonb(v_new),
    NULL
  );

  RETURN v_new;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.publish_performance_review(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.publish_performance_review(uuid, jsonb) TO authenticated;

-- ----------------------------------------------------------------------------
-- 14. RPC: public.admin_correct_published_review (admin only; keeps KPI frozen)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_correct_published_review(
  p_review_id uuid,
  p_rating integer,
  p_strengths text,
  p_improvement_notes text,
  p_reason text
)
RETURNS public.performance_reviews
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.performance_reviews%ROWTYPE;
  v_new public.performance_reviews%ROWTYPE;
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
BEGIN
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin']);

  IF v_clean_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED: يجب إدخال سبب التصحيح لتوثيقه في سجل التدقيق'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old
  FROM public.performance_reviews
  WHERE id = p_review_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'REVIEW_NOT_FOUND: التقييم غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_old.reviewee_id = v_actor.actor_id THEN
    RAISE EXCEPTION 'SELF_REVIEW_FORBIDDEN: لا يمكن تصحيح تقييمك الشخصي'
      USING ERRCODE = '42501';
  END IF;

  IF v_old.status <> 'published' THEN
    RAISE EXCEPTION 'REVIEW_NOT_PUBLISHED: هذا الإجراء مخصص للتقييمات المنشورة فقط'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.performance_reviews
  SET rating = p_rating,
      strengths = p_strengths,
      improvement_notes = p_improvement_notes
  WHERE id = p_review_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'performance_reviews',
    p_review_id,
    'admin_correct_published_review',
    v_actor.actor_id,
    v_actor.actor_role,
    to_jsonb(v_old),
    to_jsonb(v_new),
    v_clean_reason
  );

  RETURN v_new;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_correct_published_review(uuid, integer, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_correct_published_review(uuid, integer, text, text, text) TO authenticated;

COMMIT;
