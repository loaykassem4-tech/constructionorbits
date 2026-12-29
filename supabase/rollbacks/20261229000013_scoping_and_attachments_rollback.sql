-- ============================================================================
-- Rollback: 20261229000013_scoping_and_attachments_rollback.sql
-- Reverts:  supabase/migrations/20261229000013_scoping_and_attachments.sql
-- Notes:    Restores exact prior function definitions from 000001, 000002,
--           and 000006, removes restrictive policies, and drops Phase 7A
--           additive columns/indexes/RPCs. Run inside a transaction.
-- ============================================================================

BEGIN;

-- 1. Drop Phase 7A RPCs
DROP FUNCTION IF EXISTS public.cleanup_stale_pending_attachments();
DROP FUNCTION IF EXISTS public.delete_record_attachment(uuid, text);
DROP FUNCTION IF EXISTS public.finalize_attachment(uuid, text);
DROP FUNCTION IF EXISTS public.create_attachment_intent(text, uuid, text, text, text, bigint, uuid, text, text);

-- 2. Drop Phase 7A restrictive policies
DROP POLICY IF EXISTS coc_attachments_phase7_restrictive_select ON public.attachments;
DROP POLICY IF EXISTS coc_site_daily_logs_se_restrictive_update ON public.site_daily_logs;
DROP POLICY IF EXISTS coc_site_daily_logs_se_restrictive_insert ON public.site_daily_logs;
DROP POLICY IF EXISTS coc_site_daily_logs_se_restrictive_select ON public.site_daily_logs;

-- 3. Drop Phase 7A private helpers
DROP FUNCTION IF EXISTS app_private.lock_attachment_parent_share(text, uuid);
DROP FUNCTION IF EXISTS app_private.get_attachment_lock_mode(text, text);
DROP FUNCTION IF EXISTS app_private.is_assigned_to_project(uuid);

-- 4. Restore exact prior public.can_read_project(uuid) from 20261227000001
CREATE OR REPLACE FUNCTION public.can_read_project(p_project_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement']) THEN true
    ELSE false
  END;
$$;

REVOKE ALL ON FUNCTION public.can_read_project(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_project(uuid) TO authenticated, service_role;

-- 5. Restore exact prior public.get_daily_log_projects() from 20261227000001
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
        SELECT p.id, p.project_code, p.name
        FROM public.projects AS p
        WHERE p.id = ANY(v_assigned)
        ORDER BY p.project_code ASC;
      RETURN;
    END IF;
  END IF;

  RETURN QUERY
    SELECT p.id, p.project_code, p.name
    FROM public.projects AS p
    ORDER BY p.project_code ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_daily_log_projects() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_daily_log_projects() TO authenticated, service_role;

-- 6. Restore exact prior public.get_daily_log_boq_options(uuid) from 20261227000002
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
        WHERE b.project_id = ANY(v_assigned)
          AND (p_project_id IS NULL OR b.project_id = p_project_id)
        ORDER BY b.item_code ASC;
      RETURN;
    END IF;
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

-- 7. Restore exact prior public.submit_daily_log(uuid) from 20261227000001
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

-- 8. Restore exact prior attachment helpers & soft_delete_attachment from 20261228000006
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
  v_file_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|jpeg|webp|pdf|docx|xlsx)$';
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
        RETURN (
          v_meta.created_by = auth.uid()
          OR (
            v_meta.project_id IS NOT NULL
            AND v_meta.project_id = ANY(app_private.current_assigned_projects())
          )
        );
      END IF;
      RETURN false;
    ELSE
      RETURN false;
  END CASE;
END;
$$;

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
      RETURN v_role IN ('admin', 'pm', 'finance');
    WHEN 'ipc' THEN
      RETURN v_role IN ('admin', 'pm', 'tech_office', 'finance');
    WHEN 'change_order' THEN
      RETURN v_role IN ('admin', 'pm', 'tech_office');
    WHEN 'site_daily_log' THEN
      IF v_role IN ('admin', 'pm', 'tech_office') THEN
        RETURN true;
      END IF;
      IF v_role = 'site_engineer' THEN
        RETURN (
          v_meta.created_by = auth.uid()
          OR (
            v_meta.project_id IS NOT NULL
            AND v_meta.project_id = ANY(app_private.current_assigned_projects())
          )
        );
      END IF;
      RETURN false;
    ELSE
      RETURN false;
  END CASE;
END;
$$;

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
  v_meta record;
BEGIN
  SELECT * INTO v_parsed
  FROM app_private.parse_attachment_storage_path(p_storage_path);

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF NOT app_private.can_upload_entity_attachment(v_parsed.entity_type, v_parsed.entity_id) THEN
    RETURN false;
  END IF;

  SELECT * INTO v_meta
  FROM app_private.get_attachment_entity_meta(v_parsed.entity_type, v_parsed.entity_id);

  IF NOT FOUND OR v_meta.project_id IS NULL THEN
    RETURN false;
  END IF;

  RETURN v_meta.project_id = v_parsed.project_id;
END;
$$;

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

  SELECT a.entity_type, a.entity_id, a.deleted_at
  INTO v_att
  FROM public.attachments AS a
  WHERE a.storage_path = p_storage_path
  LIMIT 1;

  IF FOUND THEN
    IF v_att.deleted_at IS NOT NULL THEN
      RETURN false;
    END IF;
    RETURN app_private.can_view_entity_attachment(v_att.entity_type, v_att.entity_id);
  END IF;

  RETURN p_owner IS NOT NULL AND p_owner = auth.uid();
END;
$$;

CREATE OR REPLACE FUNCTION app_private.can_delete_attachment_object(
  p_storage_path text,
  p_owner uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL
    AND p_owner IS NOT NULL
    AND p_owner = auth.uid()
    AND NOT EXISTS (
      SELECT 1
      FROM public.attachments AS a
      WHERE a.storage_path = p_storage_path
    );
$$;

CREATE OR REPLACE FUNCTION public.soft_delete_attachment(
  p_attachment_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_role text;
  v_old_row public.attachments%ROWTYPE;
  v_new_row public.attachments%ROWTYPE;
  v_meta record;
  v_allowed boolean := false;
BEGIN
  v_actor_id := auth.uid();
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: يجب تسجيل الدخول أولاً'
      USING ERRCODE = '42501';
  END IF;

  v_actor_role := app_private.current_active_role();
  IF v_actor_role IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN: الحساب غير مفعل أو غير مصرح'
      USING ERRCODE = '42501';
  END IF;

  IF p_attachment_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_ATTACHMENT_ID: معرف المرفق مطلوب'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_old_row
  FROM public.attachments AS a
  WHERE a.id = p_attachment_id
  FOR UPDATE;

  IF NOT FOUND OR v_old_row.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: المرفق غير موجود أو محذوف مسبقاً'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_actor_role IN ('admin', 'pm') THEN
    v_allowed := true;
  ELSIF v_old_row.uploaded_by = v_actor_id
        AND app_private.can_upload_entity_attachment(v_old_row.entity_type, v_old_row.entity_id) THEN
    SELECT * INTO v_meta
    FROM app_private.get_attachment_entity_meta(v_old_row.entity_type, v_old_row.entity_id);

    IF v_old_row.entity_type <> 'actual_cost'
       AND FOUND
       AND v_meta.entity_status = 'draft' THEN
      v_allowed := true;
    END IF;
  END IF;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'FORBIDDEN: غير مصرح لك بحذف هذا المرفق'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.attachments
  SET
    deleted_at = now(),
    deleted_by = v_actor_id
  WHERE id = p_attachment_id
  RETURNING * INTO v_new_row;

  PERFORM app_private.write_audit_log(
    'attachments',
    v_new_row.id,
    'attachment_soft_deleted',
    v_actor_id,
    v_actor_role,
    to_jsonb(v_old_row),
    to_jsonb(v_new_row),
    NULL
  );

  RETURN to_jsonb(v_new_row);
END;
$$;

REVOKE ALL ON FUNCTION public.soft_delete_attachment(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.soft_delete_attachment(uuid) TO authenticated;

-- 9. Restore bucket MIME types (includes DOCX as in 20261228000006)
UPDATE storage.buckets
SET
  public = false,
  file_size_limit = 4194304,
  allowed_mime_types = ARRAY[
    'image/png',
    'image/jpeg',
    'image/webp',
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ]
WHERE id = 'coc-attachments';

-- 10. Drop Phase 7A indexes & constraints & columns
DROP INDEX IF EXISTS public.idx_attachments_supersedes_id;
DROP INDEX IF EXISTS public.idx_attachments_sha256_ready;
DROP INDEX IF EXISTS public.idx_attachments_pending_owner_created;

ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_allowed_mime_chk;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_allowed_mime_chk CHECK (
    mime_type IN (
      'image/png',
      'image/jpeg',
      'image/webp',
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    )
  );

ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_photo_category_only_daily_log_chk;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_photo_category_only_daily_log_chk CHECK (
    category NOT IN ('before_photo', 'after_photo')
    OR entity_type = 'site_daily_log'
  );

ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_category_check;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_category_check CHECK (
    category IN ('before_photo', 'after_photo', 'invoice', 'approval', 'general')
  );

ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_file_size_limit_chk;
ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_delete_reason_chk;
ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_version_chk;
ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_status_chk;

ALTER TABLE public.attachments
  DROP COLUMN IF EXISTS delete_reason,
  DROP COLUMN IF EXISTS supersedes_id,
  DROP COLUMN IF EXISTS version,
  DROP COLUMN IF EXISTS status;

COMMIT;
