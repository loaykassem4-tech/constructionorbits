-- ============================================================================
-- Migration: 20261228000006_attachments_evidence.sql
-- Project:   Construction Orbits (كونستراكشن أوربتس)
-- Purpose:   Additive Attachments & Evidence Engine for:
--              - site_daily_log -> public.site_daily_logs
--              - actual_cost    -> public.actual_costs
--              - change_order   -> public.change_orders
--              - ipc            -> public.ipc_certificates
--
-- Approved Phase 0 decisions:
--   1) entity_type = 'ipc' maps internally to public.ipc_certificates.
--   2) actual_cost upload is restricted to admin, pm, finance (tech_office view-only).
--   3) site_engineer scope on site_daily_log is own logs OR assigned_project_ids.
--   4) Private bucket coc-attachments with file_size_limit = 4 MB (4194304 bytes)
--      matching Vercel deployment default ATTACHMENTS_MAX_MB=4.
--
-- Notes:
--   Additive and reversible. Do NOT modify existing tables or financial logic.
--   See supabase/rollbacks/20261228000006_attachments_evidence_rollback.sql.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Table: public.attachments
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  entity_type text NOT NULL CHECK (
    entity_type IN ('site_daily_log', 'actual_cost', 'change_order', 'ipc')
  ),
  entity_id uuid NOT NULL,
  category text NOT NULL CHECK (
    category IN ('before_photo', 'after_photo', 'invoice', 'approval', 'general')
  ),
  storage_path text NOT NULL UNIQUE,
  file_name text NOT NULL,
  mime_type text NOT NULL,
  file_size_bytes bigint NOT NULL CHECK (file_size_bytes > 0),
  sha256 text,
  notes text,
  uploaded_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  deleted_by uuid,
  CONSTRAINT attachments_photo_category_only_daily_log_chk CHECK (
    category NOT IN ('before_photo', 'after_photo')
    OR entity_type = 'site_daily_log'
  ),
  CONSTRAINT attachments_file_name_len_chk CHECK (
    char_length(btrim(file_name)) > 0
    AND char_length(file_name) <= 255
  ),
  CONSTRAINT attachments_notes_len_chk CHECK (
    notes IS NULL
    OR char_length(notes) <= 1000
  ),
  CONSTRAINT attachments_sha256_hex_chk CHECK (
    sha256 IS NULL
    OR sha256 ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT attachments_delete_pair_chk CHECK (
    (deleted_at IS NULL) = (deleted_by IS NULL)
  ),
  CONSTRAINT attachments_allowed_mime_chk CHECK (
    mime_type IN (
      'image/png',
      'image/jpeg',
      'image/webp',
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_attachments_entity_active
  ON public.attachments (entity_type, entity_id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_attachments_project_id
  ON public.attachments (project_id)
  WHERE deleted_at IS NULL;

-- ----------------------------------------------------------------------------
-- 2. Shared Private Helpers (app_private) — Single Source of Truth
-- ----------------------------------------------------------------------------

-- Parses and strictly validates storage_path format:
--   {project_id}/{entity_type}/{entity_id}/{uuid}.{ext}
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

-- Internal lookup for entity existence, project_id, status, and created_by.
CREATE OR REPLACE FUNCTION app_private.get_attachment_entity_meta(
  p_entity_type text,
  p_entity_id uuid
)
RETURNS TABLE (
  project_id uuid,
  entity_status text,
  created_by uuid
)
LANGUAGE plpgsql
STABLE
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
        LIMIT 1;
    WHEN 'actual_cost' THEN
      RETURN QUERY
        SELECT ac.project_id, ac.status::text, ac.created_by
        FROM public.actual_costs AS ac
        WHERE ac.id = p_entity_id
        LIMIT 1;
    WHEN 'change_order' THEN
      RETURN QUERY
        SELECT co.project_id, co.status::text, co.created_by
        FROM public.change_orders AS co
        WHERE co.id = p_entity_id
        LIMIT 1;
    WHEN 'ipc' THEN
      RETURN QUERY
        SELECT ic.project_id, ic.status::text, ic.created_by
        FROM public.ipc_certificates AS ic
        WHERE ic.id = p_entity_id
        LIMIT 1;
    ELSE
      RETURN;
  END CASE;
END;
$$;

-- Single helper for VIEW permission (reused by RLS, RPCs, and Storage policies).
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

-- Single helper for UPLOAD permission (reused by RPCs and Storage INSERT policy).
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
      -- Aligned with actual_costs:write (tech_office is view-only)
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

-- Storage helper: verifies path syntax, entity project match, and upload permission.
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

-- Storage helper: SELECT allowed if registered & not soft-deleted & viewer has access,
-- OR if unregistered and caller is the object owner (needed for cleanup on RPC failure).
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

  -- Unregistered object: visible only to its uploader/owner for cleanup.
  RETURN p_owner IS NOT NULL AND p_owner = auth.uid();
END;
$$;

-- Storage helper: DELETE allowed ONLY for owner of an unregistered object.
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

REVOKE ALL ON FUNCTION app_private.parse_attachment_storage_path(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_private.get_attachment_entity_meta(text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_private.can_view_entity_attachment(text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_private.can_upload_entity_attachment(text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_private.can_insert_attachment_object(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_private.can_select_attachment_object(text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_private.can_delete_attachment_object(text, uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION app_private.parse_attachment_storage_path(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_private.get_attachment_entity_meta(text, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_private.can_view_entity_attachment(text, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_private.can_upload_entity_attachment(text, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_private.can_insert_attachment_object(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_private.can_select_attachment_object(text, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_private.can_delete_attachment_object(text, uuid) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 3. RLS & Privileges on public.attachments (RPC-only writes)
-- ----------------------------------------------------------------------------
ALTER TABLE public.attachments ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.attachments FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.attachments FROM authenticated;
GRANT SELECT ON TABLE public.attachments TO authenticated;

DROP POLICY IF EXISTS coc_attachments_select ON public.attachments;
CREATE POLICY coc_attachments_select
  ON public.attachments
  FOR SELECT
  TO authenticated
  USING (
    deleted_at IS NULL
    AND app_private.can_view_entity_attachment(entity_type, entity_id)
  );

-- ----------------------------------------------------------------------------
-- 4. Private Storage Bucket: coc-attachments (4 MB limit matching Vercel)
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
VALUES (
  'coc-attachments',
  'coc-attachments',
  false,
  4194304,
  ARRAY[
    'image/png',
    'image/jpeg',
    'image/webp',
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ]
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Storage RLS policies on storage.objects (NO UPDATE policy to prevent tampering)
DROP POLICY IF EXISTS coc_attachments_storage_insert ON storage.objects;
CREATE POLICY coc_attachments_storage_insert
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'coc-attachments'
    AND (owner IS NULL OR owner = auth.uid())
    AND app_private.can_insert_attachment_object(name)
  );

DROP POLICY IF EXISTS coc_attachments_storage_select ON storage.objects;
CREATE POLICY coc_attachments_storage_select
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'coc-attachments'
    AND app_private.can_select_attachment_object(name, owner)
  );

DROP POLICY IF EXISTS coc_attachments_storage_delete ON storage.objects;
CREATE POLICY coc_attachments_storage_delete
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'coc-attachments'
    AND app_private.can_delete_attachment_object(name, owner)
  );

-- ----------------------------------------------------------------------------
-- 5. RPC: public.register_attachment
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.register_attachment(
  p_entity_type text,
  p_entity_id uuid,
  p_category text,
  p_storage_path text,
  p_file_name text,
  p_sha256 text DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_project_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_role text;
  v_parsed record;
  v_meta record;
  v_obj record;
  v_bucket_limit bigint;
  v_size_text text;
  v_file_size bigint;
  v_mime_type text;
  v_clean_name text;
  v_clean_sha text;
  v_clean_notes text;
  v_new_row public.attachments%ROWTYPE;
BEGIN
  -- 1) Authenticate & verify active profile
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

  -- 2) Validate entity & category inputs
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
     OR p_category NOT IN ('before_photo', 'after_photo', 'invoice', 'approval', 'general') THEN
    RAISE EXCEPTION 'INVALID_CATEGORY: تصنيف المرفق غير صالح'
      USING ERRCODE = '22023';
  END IF;

  IF p_category IN ('before_photo', 'after_photo') AND p_entity_type <> 'site_daily_log' THEN
    RAISE EXCEPTION 'INVALID_CATEGORY_FOR_ENTITY: تصنيفا صور قبل وبعد متاحان ليوميات الموقع فقط'
      USING ERRCODE = '23514';
  END IF;

  -- 3) Authorize upload against entity (single helper)
  IF NOT app_private.can_upload_entity_attachment(p_entity_type, p_entity_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: غير مصرح لك برفع مرفقات لهذا الكيان'
      USING ERRCODE = '42501';
  END IF;

  -- 4) Resolve entity & verify project_id match
  SELECT * INTO v_meta
  FROM app_private.get_attachment_entity_meta(p_entity_type, p_entity_id);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ENTITY_NOT_FOUND: السجل المرتبط غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_meta.project_id IS NULL THEN
    RAISE EXCEPTION 'ENTITY_MISSING_PROJECT: السجل المرتبط غير مرتبط بمشروع'
      USING ERRCODE = '23514';
  END IF;

  IF p_project_id IS NOT NULL AND p_project_id IS DISTINCT FROM v_meta.project_id THEN
    RAISE EXCEPTION 'PROJECT_MISMATCH: معرف المشروع لا يطابق السجل المرتبط'
      USING ERRCODE = '22023';
  END IF;

  -- 5) Validate storage_path syntax & match to entity/project
  SELECT * INTO v_parsed
  FROM app_private.parse_attachment_storage_path(p_storage_path);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_STORAGE_PATH: مسار الملف غير صالح'
      USING ERRCODE = '22023';
  END IF;

  IF v_parsed.project_id IS DISTINCT FROM v_meta.project_id
     OR v_parsed.entity_type IS DISTINCT FROM p_entity_type
     OR v_parsed.entity_id IS DISTINCT FROM p_entity_id THEN
    RAISE EXCEPTION 'STORAGE_PATH_MISMATCH: مسار الملف لا يطابق الكيان أو المشروع'
      USING ERRCODE = '22023';
  END IF;

  -- 6) Verify object exists in storage.objects, belongs to caller, and read size/mime from storage metadata
  SELECT o.id, o.owner, o.metadata
  INTO v_obj
  FROM storage.objects AS o
  WHERE o.bucket_id = 'coc-attachments'
    AND o.name = p_storage_path
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'STORAGE_OBJECT_NOT_FOUND: الملف غير موجود في مساحة التخزين'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_obj.owner IS DISTINCT FROM v_actor_id THEN
    RAISE EXCEPTION 'FORBIDDEN_OBJECT_OWNER: لا يمكنك تسجيل ملف رفعه مستخدم آخر'
      USING ERRCODE = '42501';
  END IF;

  v_size_text := NULLIF(btrim(COALESCE(v_obj.metadata->>'size', '')), '');
  IF v_size_text IS NULL OR v_size_text !~ '^[0-9]+$' THEN
    RAISE EXCEPTION 'INVALID_STORAGE_METADATA: حجم الملف غير متاح في بيانات التخزين'
      USING ERRCODE = '23514';
  END IF;
  v_file_size := v_size_text::bigint;

  SELECT b.file_size_limit
  INTO v_bucket_limit
  FROM storage.buckets AS b
  WHERE b.id = 'coc-attachments'
  LIMIT 1;

  IF v_file_size <= 0 OR (v_bucket_limit IS NOT NULL AND v_file_size > v_bucket_limit) THEN
    RAISE EXCEPTION 'INVALID_FILE_SIZE: حجم الملف خارج الحدود المسموح بها'
      USING ERRCODE = '23514';
  END IF;

  v_mime_type := lower(NULLIF(btrim(COALESCE(v_obj.metadata->>'mimetype', '')), ''));
  IF v_mime_type IS NULL OR v_mime_type NOT IN (
    'image/png',
    'image/jpeg',
    'image/webp',
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) THEN
    RAISE EXCEPTION 'INVALID_MIME_TYPE: نوع الملف في التخزين غير مسموح به'
      USING ERRCODE = '23514';
  END IF;

  -- 7) Validate display metadata (never used in storage path)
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

  -- 8) Insert attachment row (uploaded_by is strictly auth.uid())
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
    uploaded_by
  ) VALUES (
    v_meta.project_id,
    p_entity_type,
    p_entity_id,
    p_category,
    p_storage_path,
    v_clean_name,
    v_mime_type,
    v_file_size,
    v_clean_sha,
    v_clean_notes,
    v_actor_id
  )
  RETURNING * INTO v_new_row;

  -- 9) Append-only audit log
  PERFORM app_private.write_audit_log(
    'attachments',
    v_new_row.id,
    'attachment_registered',
    v_actor_id,
    v_actor_role,
    NULL,
    to_jsonb(v_new_row),
    NULL
  );

  RETURN to_jsonb(v_new_row);
END;
$$;

REVOKE ALL ON FUNCTION public.register_attachment(text, uuid, text, text, text, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_attachment(text, uuid, text, text, text, text, text, uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. RPC: public.soft_delete_attachment
--    admin or pm can soft-delete any active attachment.
--    Uploader can soft-delete ONLY if entity is currently 'draft' AND uploader
--    still holds upload permission on the entity.
--    actual_cost never passes through 'draft' -> admin/pm only.
-- ----------------------------------------------------------------------------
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

COMMIT;
