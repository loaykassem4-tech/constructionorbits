-- ============================================================================
-- Migration: 20261229000013_scoping_and_attachments.sql
-- Project:   Construction Orbits (كونستراكشن أوربتس)
-- Phase:     Phase 7A — Fail-Closed Site Engineer Project Scoping &
--            Immutable 3-Step Document Attachments
--
-- Confirmed Phase 0 Decisions:
--   1) Extend existing public.attachments (no new parallel table).
--      Keep legacy entity_type values ('site_daily_log', 'actual_cost',
--      'change_order', 'ipc') and legacy categories alongside Phase 7 categories.
--   2) Lock modes:
--      - site_daily_log, change_order, ipc:
--          draft -> writable (add/replace/soft-delete)
--          submitted -> add_only (add only; replace/delete blocked for ALL roles)
--          approved/paid/rejected (+ posted/certified/closed/NULL) -> locked
--      - actual_cost:
--          draft -> writable
--          submitted -> add_only
--          approved -> add_only (record_actual_cost inserts directly as 'approved';
--                      add_only preserves Locked Decision #1 so tech_office/admin/
--                      pm/finance can attach receipts while blocking replace/delete
--                      for ALL roles including admin)
--          rejected/paid/posted/certified/closed/NULL -> locked
--   3) Remove DOCX from coc-attachments bucket and DB CHECK constraints.
--      Strictly allow: PDF, JPEG, PNG, WEBP, XLSX (max 4194304 bytes / 4 MB).
--   4) Keep procurement excluded from reading actual_cost and ipc attachments.
--   5) Keep user_project_assignments writes admin-only (no change to Phase 6 RPCs).
--
-- Notes:
--   Additive & reversible (no drops/renames of tables or columns).
--   See supabase/rollbacks/20261229000013_scoping_and_attachments_rollback.sql
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Fail-Closed Project Assignment Helper & can_read_project(uuid)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_private.is_assigned_to_project(
  p_project_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL
    AND p_project_id IS NOT NULL
    AND app_private.current_active_role() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.user_project_assignments AS upa
      WHERE upa.user_id = auth.uid()
        AND upa.project_id = p_project_id
        AND upa.assigned_from <= app_private.riyadh_today()
        AND (upa.assigned_to IS NULL OR upa.assigned_to >= app_private.riyadh_today())
    );
$$;

REVOKE ALL ON FUNCTION app_private.is_assigned_to_project(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.is_assigned_to_project(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.can_read_project(p_project_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement']) THEN true
    WHEN app_private.current_active_role() = 'site_engineer' THEN app_private.is_assigned_to_project(p_project_id)
    ELSE false
  END;
$$;

REVOKE ALL ON FUNCTION public.can_read_project(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_project(uuid) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. Fix Fail-Open Bugs in get_daily_log_projects & get_daily_log_boq_options
--    site_engineer with 0 active assignments MUST receive 0 rows.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_daily_log_projects()
RETURNS TABLE (
  id uuid,
  project_code text,
  name text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text;
BEGIN
  v_role := app_private.current_active_role();
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED_OR_INACTIVE' USING ERRCODE = '42501';
  END IF;

  IF v_role = 'site_engineer' THEN
    RETURN QUERY
      SELECT p.id, p.project_code, p.name
      FROM public.projects AS p
      WHERE app_private.is_assigned_to_project(p.id)
      ORDER BY p.project_code ASC;
    RETURN;
  END IF;

  RETURN QUERY
    SELECT p.id, p.project_code, p.name
    FROM public.projects AS p
    ORDER BY p.project_code ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_daily_log_projects() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_daily_log_projects() TO authenticated, service_role;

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
BEGIN
  v_role := app_private.current_active_role();
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED_OR_INACTIVE' USING ERRCODE = '42501';
  END IF;

  IF v_role = 'site_engineer' THEN
    RETURN QUERY
      WITH latest_versions AS (
        SELECT bi.project_id, MAX(bi.version_number) AS max_version
        FROM public.boq_items AS bi
        WHERE app_private.is_assigned_to_project(bi.project_id)
        GROUP BY bi.project_id
      )
      SELECT b.id, b.project_id, b.item_code, b.title, b.unit
      FROM public.boq_items AS b
      INNER JOIN latest_versions AS lv
        ON lv.project_id = b.project_id
       AND lv.max_version = b.version_number
      WHERE app_private.is_assigned_to_project(b.project_id)
        AND (p_project_id IS NULL OR b.project_id = p_project_id)
      ORDER BY b.item_code ASC;
    RETURN;
  END IF;

  RETURN QUERY
    WITH latest_versions AS (
      SELECT bi.project_id, MAX(bi.version_number) AS max_version
      FROM public.boq_items AS bi
      GROUP BY bi.project_id
    )
    SELECT b.id, b.project_id, b.item_code, b.title, b.unit
    FROM public.boq_items AS b
    INNER JOIN latest_versions AS lv
      ON lv.project_id = b.project_id
     AND lv.max_version = b.version_number
    WHERE (p_project_id IS NULL OR b.project_id = p_project_id)
    ORDER BY b.item_code ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_daily_log_boq_options(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_daily_log_boq_options(uuid) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 3. Restrictive RLS Policies on public.site_daily_logs (Fail-Closed Scoping)
--    Blocks site_engineer from reading/inserting/updating logs with
--    project_id IS NULL or unassigned projects.
--    Other 5 roles retain current behaviour unchanged.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS coc_site_daily_logs_se_restrictive_select ON public.site_daily_logs;
CREATE POLICY coc_site_daily_logs_se_restrictive_select
  ON public.site_daily_logs
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (
    app_private.current_active_role() <> 'site_engineer'
    OR (
      project_id IS NOT NULL
      AND app_private.is_assigned_to_project(project_id)
    )
  );

DROP POLICY IF EXISTS coc_site_daily_logs_se_restrictive_insert ON public.site_daily_logs;
CREATE POLICY coc_site_daily_logs_se_restrictive_insert
  ON public.site_daily_logs
  AS RESTRICTIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (
    app_private.current_active_role() <> 'site_engineer'
    OR (
      project_id IS NOT NULL
      AND app_private.is_assigned_to_project(project_id)
    )
  );

DROP POLICY IF EXISTS coc_site_daily_logs_se_restrictive_update ON public.site_daily_logs;
CREATE POLICY coc_site_daily_logs_se_restrictive_update
  ON public.site_daily_logs
  AS RESTRICTIVE
  FOR UPDATE
  TO authenticated
  USING (
    app_private.current_active_role() <> 'site_engineer'
    OR (
      project_id IS NOT NULL
      AND app_private.is_assigned_to_project(project_id)
    )
  )
  WITH CHECK (
    app_private.current_active_role() <> 'site_engineer'
    OR (
      project_id IS NOT NULL
      AND app_private.is_assigned_to_project(project_id)
    )
  );

-- ----------------------------------------------------------------------------
-- 4. Update public.submit_daily_log(uuid) to verify assignment for site_engineer
--    Project is ALWAYS derived from the locked parent row, never client input.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_daily_log(log_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_role text;
  v_old_log public.site_daily_logs%ROWTYPE;
  v_new_log public.site_daily_logs%ROWTYPE;
BEGIN
  v_actor_id := auth.uid();
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: يجب تسجيل الدخول أولاً'
      USING ERRCODE = '42501';
  END IF;

  v_actor_role := app_private.current_active_role();
  IF v_actor_role IS NULL THEN
    RAISE EXCEPTION 'INACTIVE_OR_MISSING_PROFILE: الحساب غير مفعل أو غير مصرح'
      USING ERRCODE = '42501';
  END IF;

  IF log_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_LOG_ID: معرف التقرير مطلوب'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_old_log
  FROM public.site_daily_logs
  WHERE id = log_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: التقرير اليومي غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_old_log.status::text <> 'draft' THEN
    RAISE EXCEPTION 'INVALID_STATUS: يمكن فقط تقديم التقارير التي في حالة مسودة (draft)'
      USING ERRCODE = '23514';
  END IF;

  -- Phase 7: site_engineer must be actively assigned to the log's project
  IF v_actor_role = 'site_engineer' THEN
    IF v_old_log.project_id IS NULL
       OR NOT app_private.is_assigned_to_project(v_old_log.project_id) THEN
      RAISE EXCEPTION 'FORBIDDEN: غير مصرح لك بتقديم يومية خارج مشاريعك المسندة'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Authorization check:
  -- 1) Author submitting own draft (site_engineer, admin, pm, tech_office)
  -- 2) Reviewer (admin, pm, tech_office) submitting an unowned incoming WhatsApp/webhook draft (created_by IS NULL)
  IF v_old_log.created_by = v_actor_id AND v_actor_role IN ('site_engineer', 'admin', 'pm', 'tech_office') THEN
    NULL;
  ELSIF v_old_log.created_by IS NULL AND v_actor_role IN ('admin', 'pm', 'tech_office') THEN
    NULL;
  ELSE
    RAISE EXCEPTION 'FORBIDDEN: لا يمكنك تقديم مسودة أنشأها مستخدم آخر'
      USING ERRCODE = '42501';
  END IF;

  PERFORM set_config('app.daily_log_rpc', '1', true);

  UPDATE public.site_daily_logs
  SET
    status = ('submitted'::text)::public.approval_status,
    submitted_at = now(),
    submitted_by = v_actor_id
  WHERE id = log_id
  RETURNING * INTO v_new_log;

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
    'daily_log_submitted',
    v_actor_id,
    v_actor_role,
    v_actor_id,
    now(),
    to_jsonb(v_old_log),
    to_jsonb(v_new_log)
  );

  RETURN jsonb_build_object(
    'id', v_new_log.id,
    'status', v_new_log.status::text,
    'submitted_at', v_new_log.submitted_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_daily_log(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_daily_log(uuid) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 5. Extend public.attachments (Additive Columns & Stricter Constraints)
-- ----------------------------------------------------------------------------
ALTER TABLE public.attachments
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'ready',
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS supersedes_id uuid REFERENCES public.attachments(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS delete_reason text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'attachments_status_chk'
      AND conrelid = 'public.attachments'::regclass
  ) THEN
    ALTER TABLE public.attachments
      ADD CONSTRAINT attachments_status_chk
      CHECK (status IN ('pending', 'ready'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'attachments_version_chk'
      AND conrelid = 'public.attachments'::regclass
  ) THEN
    ALTER TABLE public.attachments
      ADD CONSTRAINT attachments_version_chk
      CHECK (version >= 1);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'attachments_delete_reason_chk'
      AND conrelid = 'public.attachments'::regclass
  ) THEN
    ALTER TABLE public.attachments
      ADD CONSTRAINT attachments_delete_reason_chk
      CHECK (
        delete_reason IS NULL
        OR (char_length(btrim(delete_reason)) > 0 AND char_length(delete_reason) <= 1000)
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'attachments_file_size_limit_chk'
      AND conrelid = 'public.attachments'::regclass
  ) THEN
    ALTER TABLE public.attachments
      ADD CONSTRAINT attachments_file_size_limit_chk
      CHECK (file_size_bytes > 0 AND file_size_bytes <= 4194304);
  END IF;
END
$$;

-- Replace category check to keep legacy values + add Phase 7 categories
ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_category_check;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_category_check CHECK (
    category IN (
      'before_photo',
      'after_photo',
      'invoice',
      'approval',
      'general',
      'delivery_note',
      'measurement_sheet',
      'site_photo_before',
      'site_photo_after',
      'drawing',
      'other'
    )
  );

ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_photo_category_only_daily_log_chk;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_photo_category_only_daily_log_chk CHECK (
    category NOT IN ('before_photo', 'after_photo', 'site_photo_before', 'site_photo_after')
    OR entity_type = 'site_daily_log'
  );

-- Remove DOCX from DB allowed MIME check (strictly PDF, JPEG, PNG, WEBP, XLSX)
-- NOT VALID avoids failing if pre-existing legacy DOCX rows exist while blocking all new writes.
ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_allowed_mime_chk;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_allowed_mime_chk CHECK (
    mime_type IN (
      'image/png',
      'image/jpeg',
      'image/webp',
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    )
  ) NOT VALID;

-- Remove DOCX from storage bucket allowed_mime_types (strictly 4 MB / 5 MIMEs)
UPDATE storage.buckets
SET
  public = false,
  file_size_limit = 4194304,
  allowed_mime_types = ARRAY[
    'image/png',
    'image/jpeg',
    'image/webp',
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ]
WHERE id = 'coc-attachments';

CREATE INDEX IF NOT EXISTS idx_attachments_pending_owner_created
  ON public.attachments (uploaded_by, created_at)
  WHERE status = 'pending' AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_attachments_sha256_ready
  ON public.attachments (sha256)
  WHERE status = 'ready' AND deleted_at IS NULL AND sha256 IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_attachments_supersedes_id
  ON public.attachments (supersedes_id)
  WHERE supersedes_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 6. Attachment Lock Mode, Parent Share Lock & Updated Helpers
-- ----------------------------------------------------------------------------

-- Path parser: remove docx extension (only png, jpg, jpeg, webp, pdf, xlsx)
CREATE OR REPLACE FUNCTION app_private.parse_attachment_storage_path(
  p_storage_path text
)
RETURNS TABLE (
  project_id uuid,
  entity_type text,
  entity_id uuid,
  file_basename text
)
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_parts text[];
  v_uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_file_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|jpeg|webp|pdf|xlsx)$';
BEGIN
  IF p_storage_path IS NULL OR btrim(p_storage_path) <> p_storage_path THEN
    RETURN;
  END IF;

  v_parts := string_to_array(p_storage_path, '/');
  IF array_length(v_parts, 1) <> 4 THEN
    RETURN;
  END IF;

  IF NOT (v_parts[1] ~ v_uuid_re) THEN
    RETURN;
  END IF;

  IF v_parts[2] NOT IN ('site_daily_log', 'actual_cost', 'change_order', 'ipc') THEN
    RETURN;
  END IF;

  IF NOT (v_parts[3] ~ v_uuid_re) THEN
    RETURN;
  END IF;

  IF NOT (v_parts[4] ~ v_file_re) THEN
    RETURN;
  END IF;

  project_id := v_parts[1]::uuid;
  entity_type := v_parts[2];
  entity_id := v_parts[3]::uuid;
  file_basename := v_parts[4];
  RETURN NEXT;
END;
$$;

-- Returns 'writable', 'add_only', or 'locked' (fail-closed default).
CREATE OR REPLACE FUNCTION app_private.get_attachment_lock_mode(
  p_entity_type text,
  p_entity_status text
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_status text := lower(btrim(COALESCE(p_entity_status, '')));
BEGIN
  IF p_entity_type IS NULL OR v_status = '' THEN
    RETURN 'locked';
  END IF;

  IF p_entity_type = 'actual_cost' THEN
    IF v_status = 'draft' THEN
      RETURN 'writable';
    ELSIF v_status IN ('submitted', 'approved') THEN
      -- record_actual_cost inserts directly as 'approved';
      -- add_only allows tech_office/admin/pm/finance to attach evidence
      -- while blocking replace/delete for ALL roles including admin.
      RETURN 'add_only';
    ELSE
      RETURN 'locked';
    END IF;
  ELSIF p_entity_type IN ('site_daily_log', 'change_order', 'ipc') THEN
    IF v_status = 'draft' THEN
      RETURN 'writable';
    ELSIF v_status = 'submitted' THEN
      RETURN 'add_only';
    ELSE
      -- approved, paid, rejected, posted, certified, closed, etc.
      RETURN 'locked';
    END IF;
  END IF;

  RETURN 'locked';
END;
$$;

-- Locks parent row FOR SHARE to serialize against concurrent approval/rejection.
CREATE OR REPLACE FUNCTION app_private.lock_attachment_parent_share(
  p_entity_type text,
  p_entity_id uuid
)
RETURNS TABLE (
  project_id uuid,
  entity_status text,
  created_by uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_entity_type IS NULL OR p_entity_id IS NULL THEN
    RETURN;
  END IF;

  CASE p_entity_type
    WHEN 'site_daily_log' THEN
      RETURN QUERY
        SELECT s.project_id, s.status::text, s.created_by
        FROM public.site_daily_logs AS s
        WHERE s.id = p_entity_id
        FOR SHARE;
    WHEN 'actual_cost' THEN
      RETURN QUERY
        SELECT ac.project_id, ac.status::text, ac.created_by
        FROM public.actual_costs AS ac
        WHERE ac.id = p_entity_id
        FOR SHARE;
    WHEN 'change_order' THEN
      RETURN QUERY
        SELECT co.project_id, co.status::text, co.created_by
        FROM public.change_orders AS co
        WHERE co.id = p_entity_id
        FOR SHARE;
    WHEN 'ipc' THEN
      RETURN QUERY
        SELECT ic.project_id, ic.status::text, ic.created_by
        FROM public.ipc_certificates AS ic
        WHERE ic.id = p_entity_id
        FOR SHARE;
    ELSE
      RETURN;
  END CASE;
END;
$$;

-- VIEW permission: site_engineer strictly scoped to assigned projects (no NULL project, no created_by bypass).
-- procurement remains excluded from actual_cost and ipc.
CREATE OR REPLACE FUNCTION app_private.can_view_entity_attachment(
  p_entity_type text,
  p_entity_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text;
  v_meta record;
BEGIN
  v_role := app_private.current_active_role();
  IF v_role IS NULL OR p_entity_type IS NULL OR p_entity_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT * INTO v_meta
  FROM app_private.get_attachment_entity_meta(p_entity_type, p_entity_id);

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  CASE p_entity_type
    WHEN 'actual_cost' THEN
      RETURN v_role IN ('admin', 'pm', 'tech_office', 'finance');
    WHEN 'ipc' THEN
      RETURN v_role IN ('admin', 'pm', 'tech_office', 'finance');
    WHEN 'change_order' THEN
      RETURN v_role IN ('admin', 'pm', 'tech_office', 'finance', 'procurement');
    WHEN 'site_daily_log' THEN
      IF v_role IN ('admin', 'pm', 'tech_office', 'finance', 'procurement') THEN
        RETURN true;
      END IF;
      IF v_role = 'site_engineer' THEN
        RETURN v_meta.project_id IS NOT NULL
          AND app_private.is_assigned_to_project(v_meta.project_id);
      END IF;
      RETURN false;
    ELSE
      RETURN false;
  END CASE;
END;
$$;

-- UPLOAD permission: adds tech_office on actual_cost (Locked Decision #1).
-- site_engineer strictly scoped to assigned projects (no NULL project, no created_by bypass).
CREATE OR REPLACE FUNCTION app_private.can_upload_entity_attachment(
  p_entity_type text,
  p_entity_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text;
  v_meta record;
BEGIN
  v_role := app_private.current_active_role();
  IF v_role IS NULL OR p_entity_type IS NULL OR p_entity_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT * INTO v_meta
  FROM app_private.get_attachment_entity_meta(p_entity_type, p_entity_id);

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  CASE p_entity_type
    WHEN 'actual_cost' THEN
      -- Locked Decision #1: tech_office may upload supporting documents on actual costs
      RETURN v_role IN ('admin', 'pm', 'tech_office', 'finance');
    WHEN 'ipc' THEN
      RETURN v_role IN ('admin', 'pm', 'tech_office', 'finance');
    WHEN 'change_order' THEN
      RETURN v_role IN ('admin', 'pm', 'tech_office');
    WHEN 'site_daily_log' THEN
      IF v_role IN ('admin', 'pm', 'tech_office') THEN
        RETURN true;
      END IF;
      IF v_role = 'site_engineer' THEN
        RETURN v_meta.project_id IS NOT NULL
          AND app_private.is_assigned_to_project(v_meta.project_id);
      END IF;
      RETURN false;
    ELSE
      RETURN false;
  END CASE;
END;
$$;

-- Storage INSERT helper: requires caller's own active pending intent row (< 24h)
-- and non-locked parent record.
CREATE OR REPLACE FUNCTION app_private.can_insert_attachment_object(
  p_storage_path text
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_parsed record;
  v_intent record;
  v_meta record;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;

  SELECT * INTO v_parsed
  FROM app_private.parse_attachment_storage_path(p_storage_path);

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  SELECT a.id, a.entity_type, a.entity_id, a.project_id, a.uploaded_by, a.status, a.created_at, a.deleted_at
  INTO v_intent
  FROM public.attachments AS a
  WHERE a.storage_path = p_storage_path
  LIMIT 1;

  IF NOT FOUND
     OR v_intent.status <> 'pending'
     OR v_intent.deleted_at IS NOT NULL
     OR v_intent.uploaded_by IS DISTINCT FROM auth.uid()
     OR v_intent.created_at < now() - interval '24 hours' THEN
    RETURN false;
  END IF;

  IF v_intent.project_id IS DISTINCT FROM v_parsed.project_id
     OR v_intent.entity_type IS DISTINCT FROM v_parsed.entity_type
     OR v_intent.entity_id IS DISTINCT FROM v_parsed.entity_id THEN
    RETURN false;
  END IF;

  IF NOT app_private.can_upload_entity_attachment(v_intent.entity_type, v_intent.entity_id) THEN
    RETURN false;
  END IF;

  SELECT * INTO v_meta
  FROM app_private.get_attachment_entity_meta(v_intent.entity_type, v_intent.entity_id);

  IF NOT FOUND OR v_meta.project_id IS DISTINCT FROM v_intent.project_id THEN
    RETURN false;
  END IF;

  RETURN app_private.get_attachment_lock_mode(v_intent.entity_type, v_meta.entity_status) IN ('writable', 'add_only');
END;
$$;

-- Storage SELECT helper:
--   - ready & not deleted -> can_view_entity_attachment
--   - pending (<24h) & not deleted -> owner only (for finalize/diagnostics)
--   - unregistered / stale / deleted -> false
CREATE OR REPLACE FUNCTION app_private.can_select_attachment_object(
  p_storage_path text,
  p_owner uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_att record;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;

  SELECT a.entity_type, a.entity_id, a.status, a.uploaded_by, a.created_at, a.deleted_at
  INTO v_att
  FROM public.attachments AS a
  WHERE a.storage_path = p_storage_path
  LIMIT 1;

  IF NOT FOUND OR v_att.deleted_at IS NOT NULL THEN
    RETURN false;
  END IF;

  IF v_att.status = 'ready' THEN
    RETURN app_private.can_view_entity_attachment(v_att.entity_type, v_att.entity_id);
  END IF;

  IF v_att.status = 'pending'
     AND v_att.uploaded_by = auth.uid()
     AND v_att.created_at >= now() - interval '24 hours' THEN
    RETURN app_private.can_upload_entity_attachment(v_att.entity_type, v_att.entity_id);
  END IF;

  RETURN false;
END;
$$;

-- Storage DELETE helper: immutable evidence — NEVER allow authenticated Storage DELETE.
CREATE OR REPLACE FUNCTION app_private.can_delete_attachment_object(
  p_storage_path text,
  p_owner uuid
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT false;
$$;

REVOKE ALL ON FUNCTION app_private.get_attachment_lock_mode(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_private.lock_attachment_parent_share(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.get_attachment_lock_mode(text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_private.lock_attachment_parent_share(text, uuid) TO authenticated, service_role;

-- Restrictive SELECT policy on public.attachments: hide pending & deleted rows
DROP POLICY IF EXISTS coc_attachments_phase7_restrictive_select ON public.attachments;
CREATE POLICY coc_attachments_phase7_restrictive_select
  ON public.attachments
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (
    status = 'ready'
    AND deleted_at IS NULL
    AND app_private.can_view_entity_attachment(entity_type, entity_id)
  );

-- ----------------------------------------------------------------------------
-- 7. Step 1 RPC: public.create_attachment_intent
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_attachment_intent(
  p_entity_type text,
  p_entity_id uuid,
  p_category text,
  p_file_name text,
  p_mime_type text,
  p_expected_size_bytes bigint,
  p_supersedes_id uuid DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_sha256 text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_meta record;
  v_lock_mode text;
  v_ext text;
  v_clean_name text;
  v_clean_mime text;
  v_clean_notes text;
  v_clean_sha text;
  v_version integer := 1;
  v_prev public.attachments%ROWTYPE;
  v_storage_path text;
  v_new_row public.attachments%ROWTYPE;
BEGIN
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(
    ARRAY['admin', 'pm', 'tech_office', 'finance', 'site_engineer']
  );

  IF p_entity_type IS NULL
     OR p_entity_type NOT IN ('site_daily_log', 'actual_cost', 'change_order', 'ipc') THEN
    RAISE EXCEPTION 'INVALID_ENTITY_TYPE: نوع الكيان غير صالح'
      USING ERRCODE = '22023';
  END IF;

  IF p_entity_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_ENTITY_ID: معرف الكيان مطلوب'
      USING ERRCODE = '22023';
  END IF;

  IF p_category IS NULL
     OR p_category NOT IN (
       'before_photo', 'after_photo', 'invoice', 'approval', 'general',
       'delivery_note', 'measurement_sheet', 'site_photo_before',
       'site_photo_after', 'drawing', 'other'
     ) THEN
    RAISE EXCEPTION 'INVALID_CATEGORY: تصنيف المرفق غير صالح'
      USING ERRCODE = '22023';
  END IF;

  IF p_category IN ('before_photo', 'after_photo', 'site_photo_before', 'site_photo_after')
     AND p_entity_type <> 'site_daily_log' THEN
    RAISE EXCEPTION 'INVALID_CATEGORY_FOR_ENTITY: تصنيفات صور الموقع متاحة ليوميات الموقع فقط'
      USING ERRCODE = '23514';
  END IF;

  v_clean_mime := lower(NULLIF(btrim(COALESCE(p_mime_type, '')), ''));
  CASE v_clean_mime
    WHEN 'application/pdf' THEN v_ext := 'pdf';
    WHEN 'image/jpeg' THEN v_ext := 'jpg';
    WHEN 'image/png' THEN v_ext := 'png';
    WHEN 'image/webp' THEN v_ext := 'webp';
    WHEN 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' THEN v_ext := 'xlsx';
    ELSE
      RAISE EXCEPTION 'INVALID_MIME_TYPE: نوع الملف غير مسموح به (PDF, JPEG, PNG, WEBP, XLSX فقط)'
        USING ERRCODE = '23514';
  END CASE;

  IF p_expected_size_bytes IS NULL
     OR p_expected_size_bytes <= 0
     OR p_expected_size_bytes > 4194304 THEN
    RAISE EXCEPTION 'INVALID_FILE_SIZE: حجم الملف يجب أن يكون أكبر من صفر وألا يتجاوز 4 ميجابايت (4194304 بايت)'
      USING ERRCODE = '23514';
  END IF;

  v_clean_name := NULLIF(btrim(COALESCE(p_file_name, '')), '');
  IF v_clean_name IS NULL OR char_length(v_clean_name) > 255 THEN
    RAISE EXCEPTION 'INVALID_FILE_NAME: اسم الملف مطلوب ويجب ألا يتجاوز 255 حرفاً'
      USING ERRCODE = '22023';
  END IF;

  v_clean_sha := NULLIF(lower(btrim(COALESCE(p_sha256, ''))), '');
  IF v_clean_sha IS NOT NULL AND v_clean_sha !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'INVALID_SHA256: قيمة البصمة الرقمية (SHA-256) غير صالحة'
      USING ERRCODE = '22023';
  END IF;

  v_clean_notes := NULLIF(btrim(COALESCE(p_notes, '')), '');
  IF v_clean_notes IS NOT NULL AND char_length(v_clean_notes) > 1000 THEN
    RAISE EXCEPTION 'INVALID_NOTES: الملاحظات يجب ألا تتجاوز 1000 حرف'
      USING ERRCODE = '22023';
  END IF;

  -- Lock parent row FOR SHARE (serializes against concurrent approval/rejection)
  SELECT * INTO v_meta
  FROM app_private.lock_attachment_parent_share(p_entity_type, p_entity_id);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ENTITY_NOT_FOUND: السجل المرتبط غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_meta.project_id IS NULL THEN
    RAISE EXCEPTION 'ENTITY_MISSING_PROJECT: لا يمكن إرفاق ملفات بسجل غير مرتبط بمشروع'
      USING ERRCODE = '23514';
  END IF;

  IF NOT app_private.can_upload_entity_attachment(p_entity_type, p_entity_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: غير مصرح لك برفع مرفقات لهذا السجل'
      USING ERRCODE = '42501';
  END IF;

  v_lock_mode := app_private.get_attachment_lock_mode(p_entity_type, v_meta.entity_status);
  IF v_lock_mode = 'locked' THEN
    RAISE EXCEPTION 'ENTITY_LOCKED: السجل مقفل ولا يقبل إضافة مرفقات (الحالة: %)', v_meta.entity_status
      USING ERRCODE = '42501';
  END IF;

  IF p_supersedes_id IS NOT NULL THEN
    IF v_lock_mode <> 'writable' THEN
      RAISE EXCEPTION 'ENTITY_ADD_ONLY: لا يمكن استبدال المرفقات في حالة الإضافة فقط (الحالة: %)', v_meta.entity_status
        USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_prev
    FROM public.attachments AS a
    WHERE a.id = p_supersedes_id
    FOR SHARE;

    IF NOT FOUND
       OR v_prev.status <> 'ready'
       OR v_prev.deleted_at IS NOT NULL
       OR v_prev.entity_type IS DISTINCT FROM p_entity_type
       OR v_prev.entity_id IS DISTINCT FROM p_entity_id THEN
      RAISE EXCEPTION 'INVALID_SUPERSEDES_ID: المرفق المراد استبداله غير صالح أو لا ينتمي لنفس السجل'
        USING ERRCODE = '22023';
    END IF;

    v_version := v_prev.version + 1;
  END IF;

  v_storage_path := format(
    '%s/%s/%s/%s.%s',
    v_meta.project_id::text,
    p_entity_type,
    p_entity_id::text,
    gen_random_uuid()::text,
    v_ext
  );

  INSERT INTO public.attachments (
    project_id,
    entity_type,
    entity_id,
    category,
    storage_path,
    file_name,
    mime_type,
    file_size_bytes,
    sha256,
    notes,
    uploaded_by,
    status,
    version,
    supersedes_id
  ) VALUES (
    v_meta.project_id,
    p_entity_type,
    p_entity_id,
    p_category,
    v_storage_path,
    v_clean_name,
    v_clean_mime,
    p_expected_size_bytes,
    v_clean_sha,
    v_clean_notes,
    v_actor.actor_id,
    'pending',
    v_version,
    p_supersedes_id
  )
  RETURNING * INTO v_new_row;

  PERFORM app_private.write_audit_log(
    'attachments',
    v_new_row.id,
    'attachment_intent_created',
    v_actor.actor_id,
    v_actor.actor_role,
    NULL,
    to_jsonb(v_new_row),
    NULL
  );

  RETURN to_jsonb(v_new_row);
END;
$$;

REVOKE ALL ON FUNCTION public.create_attachment_intent(text, uuid, text, text, text, bigint, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_attachment_intent(text, uuid, text, text, text, bigint, uuid, text, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 8. Step 3 RPC: public.finalize_attachment
--    Re-locks parent FOR SHARE, re-checks permissions & lock mode, reads real
--    size and MIME from storage.objects, and marks status = 'ready'.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.finalize_attachment(
  p_attachment_id uuid,
  p_sha256 text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old_row public.attachments%ROWTYPE;
  v_new_row public.attachments%ROWTYPE;
  v_meta record;
  v_lock_mode text;
  v_obj record;
  v_size_text text;
  v_file_size bigint;
  v_mime_type text;
  v_clean_sha text;
BEGIN
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(
    ARRAY['admin', 'pm', 'tech_office', 'finance', 'site_engineer']
  );

  IF p_attachment_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_ATTACHMENT_ID: معرف المرفق مطلوب'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old_row
  FROM public.attachments AS a
  WHERE a.id = p_attachment_id
  FOR UPDATE;

  IF NOT FOUND OR v_old_row.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: طلب الرفع غير موجود أو ملغى'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_old_row.status <> 'pending' THEN
    RAISE EXCEPTION 'ALREADY_FINALIZED: تم اعتماد هذا المرفق مسبقاً'
      USING ERRCODE = '23514';
  END IF;

  IF v_old_row.uploaded_by IS DISTINCT FROM v_actor.actor_id THEN
    RAISE EXCEPTION 'FORBIDDEN: لا يمكنك إتمام طلب رفع خاص بمستخدم آخر'
      USING ERRCODE = '42501';
  END IF;

  IF v_old_row.created_at < now() - interval '24 hours' THEN
    RAISE EXCEPTION 'INTENT_EXPIRED: انتهت صلاحية طلب الرفع (أكثر من 24 ساعة)'
      USING ERRCODE = '23514';
  END IF;

  -- Re-lock parent row FOR SHARE (catches concurrent approval between intent and finalize)
  SELECT * INTO v_meta
  FROM app_private.lock_attachment_parent_share(v_old_row.entity_type, v_old_row.entity_id);

  IF NOT FOUND OR v_meta.project_id IS DISTINCT FROM v_old_row.project_id THEN
    RAISE EXCEPTION 'ENTITY_NOT_FOUND: السجل المرتبط غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF NOT app_private.can_upload_entity_attachment(v_old_row.entity_type, v_old_row.entity_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: غير مصرح لك برفع مرفقات لهذا السجل'
      USING ERRCODE = '42501';
  END IF;

  v_lock_mode := app_private.get_attachment_lock_mode(v_old_row.entity_type, v_meta.entity_status);
  IF v_lock_mode = 'locked' THEN
    RAISE EXCEPTION 'ENTITY_LOCKED: تم قفل السجل قبل إتمام الرفع (الحالة: %)', v_meta.entity_status
      USING ERRCODE = '42501';
  END IF;

  IF v_old_row.supersedes_id IS NOT NULL AND v_lock_mode <> 'writable' THEN
    RAISE EXCEPTION 'ENTITY_ADD_ONLY: تغيرت حالة السجل إلى الإضافة فقط قبل إتمام الاستبدال (الحالة: %)', v_meta.entity_status
      USING ERRCODE = '42501';
  END IF;

  -- Verify object exists in storage.objects and read authoritative size & MIME
  SELECT o.id, o.owner, o.metadata
  INTO v_obj
  FROM storage.objects AS o
  WHERE o.bucket_id = 'coc-attachments'
    AND o.name = v_old_row.storage_path
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'STORAGE_OBJECT_NOT_FOUND: الملف غير موجود في مساحة التخزين'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_obj.owner IS DISTINCT FROM v_actor.actor_id THEN
    RAISE EXCEPTION 'FORBIDDEN_OBJECT_OWNER: لا يمكنك إتمام ملف رفعه مستخدم آخر'
      USING ERRCODE = '42501';
  END IF;

  v_size_text := NULLIF(btrim(COALESCE(v_obj.metadata->>'size', '')), '');
  IF v_size_text IS NULL OR v_size_text !~ '^[0-9]+$' THEN
    RAISE EXCEPTION 'INVALID_STORAGE_METADATA: حجم الملف غير متاح في بيانات التخزين'
      USING ERRCODE = '23514';
  END IF;
  v_file_size := v_size_text::bigint;

  IF v_file_size <= 0 OR v_file_size > 4194304 THEN
    RAISE EXCEPTION 'INVALID_FILE_SIZE: حجم الملف يتجاوز الحد الأقصى المسموح به (4194304 بايت)'
      USING ERRCODE = '23514';
  END IF;

  v_mime_type := lower(NULLIF(btrim(COALESCE(v_obj.metadata->>'mimetype', '')), ''));
  IF v_mime_type IS NULL OR v_mime_type NOT IN (
    'image/png',
    'image/jpeg',
    'image/webp',
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) THEN
    RAISE EXCEPTION 'INVALID_MIME_TYPE: نوع الملف في التخزين غير مسموح به'
      USING ERRCODE = '23514';
  END IF;

  IF v_mime_type IS DISTINCT FROM v_old_row.mime_type THEN
    RAISE EXCEPTION 'MIME_MISMATCH: نوع الملف الفعلي في التخزين لا يطابق طلب الرفع'
      USING ERRCODE = '23514';
  END IF;

  v_clean_sha := NULLIF(lower(btrim(COALESCE(p_sha256, ''))), '');
  IF v_clean_sha IS NOT NULL AND v_clean_sha !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'INVALID_SHA256: قيمة البصمة الرقمية (SHA-256) غير صالحة'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.attachments
  SET
    status = 'ready',
    file_size_bytes = v_file_size,
    mime_type = v_mime_type,
    sha256 = COALESCE(v_clean_sha, v_old_row.sha256)
  WHERE id = p_attachment_id
  RETURNING * INTO v_new_row;

  PERFORM app_private.write_audit_log(
    'attachments',
    v_new_row.id,
    'attachment_finalized',
    v_actor.actor_id,
    v_actor.actor_role,
    to_jsonb(v_old_row),
    to_jsonb(v_new_row),
    NULL
  );

  RETURN to_jsonb(v_new_row);
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_attachment(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalize_attachment(uuid, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 9. Immutability Soft-Delete RPC: public.delete_record_attachment
--    Mandatory reason. Rejects add_only AND locked records for ALL roles,
--    including admin.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.delete_record_attachment(
  p_attachment_id uuid,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_clean_reason text;
  v_old_row public.attachments%ROWTYPE;
  v_new_row public.attachments%ROWTYPE;
  v_meta record;
  v_lock_mode text;
  v_allowed boolean := false;
BEGIN
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(
    ARRAY['admin', 'pm', 'tech_office', 'finance', 'site_engineer']
  );

  IF p_attachment_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_ATTACHMENT_ID: معرف المرفق مطلوب'
      USING ERRCODE = '22023';
  END IF;

  v_clean_reason := NULLIF(btrim(COALESCE(p_reason, '')), '');
  IF v_clean_reason IS NULL OR char_length(v_clean_reason) > 1000 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: سبب الحذف إلزامي ويجب ألا يتجاوز 1000 حرف'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old_row
  FROM public.attachments AS a
  WHERE a.id = p_attachment_id
  FOR UPDATE;

  IF NOT FOUND OR v_old_row.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: المرفق غير موجود أو محذوف مسبقاً'
      USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_meta
  FROM app_private.lock_attachment_parent_share(v_old_row.entity_type, v_old_row.entity_id);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ENTITY_NOT_FOUND: السجل المرتبط غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  v_lock_mode := app_private.get_attachment_lock_mode(v_old_row.entity_type, v_meta.entity_status);
  IF v_lock_mode <> 'writable' THEN
    RAISE EXCEPTION 'ENTITY_IMMUTABLE: لا يمكن حذف المرفقات من سجل مقفل أو في حالة الإضافة فقط (الحالة: %)', v_meta.entity_status
      USING ERRCODE = '42501';
  END IF;

  IF v_actor.actor_role IN ('admin', 'pm') THEN
    v_allowed := true;
  ELSIF v_old_row.uploaded_by = v_actor.actor_id
        AND app_private.can_upload_entity_attachment(v_old_row.entity_type, v_old_row.entity_id) THEN
    v_allowed := true;
  END IF;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'FORBIDDEN: غير مصرح لك بحذف هذا المرفق'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.attachments
  SET
    deleted_at = now(),
    deleted_by = v_actor.actor_id,
    delete_reason = v_clean_reason
  WHERE id = p_attachment_id
  RETURNING * INTO v_new_row;

  PERFORM app_private.write_audit_log(
    'attachments',
    v_new_row.id,
    'attachment_soft_deleted',
    v_actor.actor_id,
    v_actor.actor_role,
    to_jsonb(v_old_row),
    to_jsonb(v_new_row),
    v_clean_reason
  );

  RETURN to_jsonb(v_new_row);
END;
$$;

REVOKE ALL ON FUNCTION public.delete_record_attachment(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_record_attachment(uuid, text) TO authenticated;

-- Legacy soft_delete_attachment now fails closed to prevent bypassing reason/lock checks
CREATE OR REPLACE FUNCTION public.soft_delete_attachment(
  p_attachment_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'USE_DELETE_RECORD_ATTACHMENT: استخدم delete_record_attachment مع سبب حذف إلزامي'
    USING ERRCODE = '42501';
END;
$$;

REVOKE ALL ON FUNCTION public.soft_delete_attachment(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.soft_delete_attachment(uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 10. Cleanup RPC for Stale Pending Rows (> 24h) — No service_role Needed
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cleanup_stale_pending_attachments()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_count integer := 0;
BEGIN
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(
    ARRAY['admin', 'pm', 'tech_office', 'finance', 'site_engineer']
  );

  UPDATE public.attachments
  SET
    deleted_at = now(),
    deleted_by = v_actor.actor_id,
    delete_reason = 'expired_pending_intent'
  WHERE status = 'pending'
    AND deleted_at IS NULL
    AND created_at < now() - interval '24 hours'
    AND (v_actor.actor_role = 'admin' OR uploaded_by = v_actor.actor_id);

  GET DIAGNOSTICS v_count = ROW_COUNT;

  IF v_count > 0 THEN
    PERFORM app_private.write_audit_log(
      'attachments',
      v_actor.actor_id,
      'stale_pending_attachments_cleaned',
      v_actor.actor_id,
      v_actor.actor_role,
      NULL,
      jsonb_build_object('cleaned_count', v_count),
      'expired_pending_intent'
    );
  END IF;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_stale_pending_attachments() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cleanup_stale_pending_attachments() TO authenticated;

COMMIT;
