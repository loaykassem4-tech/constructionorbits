-- ============================================================================
-- Rollback: 20261229000014_field_qa_and_eot_rollback.sql
-- Reverts:  supabase/migrations/20261229000014_field_qa_and_eot.sql
-- Notes:    ABORTS if any Phase 8 rows or attachments exist (never deletes data).
--           Restores exact prior function bodies & constraints from 000003,
--           000006, and 000013 verbatim. Run inside a transaction.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 0. Safety Guard: Abort if any Phase 8 data exists
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_ir_count bigint := 0;
  v_pd_count bigint := 0;
  v_att_count bigint := 0;
BEGIN
  IF to_regclass('public.inspection_requests') IS NOT NULL THEN
    SELECT COUNT(*) INTO v_ir_count FROM public.inspection_requests;
  END IF;

  IF to_regclass('public.project_delays') IS NOT NULL THEN
    SELECT COUNT(*) INTO v_pd_count FROM public.project_delays;
  END IF;

  SELECT COUNT(*) INTO v_att_count
  FROM public.attachments
  WHERE entity_type IN ('inspection_request', 'project_delay')
     OR category IN ('signed_consultant_form', 'financial_claim_doc');

  IF v_ir_count > 0 OR v_pd_count > 0 OR v_att_count > 0 THEN
    RAISE EXCEPTION 'ROLLBACK_ABORTED_DATA_EXISTS: Cannot roll back Phase 8A because Phase 8 data exists (inspection_requests: %, project_delays: %, attachments: %). Archive or migrate records before rollback.',
      v_ir_count, v_pd_count, v_att_count
      USING ERRCODE = '23503';
  END IF;
END
$$;

-- ----------------------------------------------------------------------------
-- 1. Drop Phase 8 IPC trigger & 4-arg overload
-- ----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_ipc_require_measurement_sheet ON public.ipc_certificates;
DROP FUNCTION IF EXISTS app_private.tg_ipc_require_measurement_sheet();
DROP FUNCTION IF EXISTS public.transition_ipc_status(uuid, text, text, text);

-- Restore exact prior 3-arg transition_ipc_status from 20261227000003
CREATE OR REPLACE FUNCTION public.transition_ipc_status(
  p_ipc_id uuid,
  p_next_status text,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_next text := lower(btrim(COALESCE(p_next_status, '')));
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_project_id uuid;
  v_old_ipc public.ipc_certificates%ROWTYPE;
  v_new_ipc public.ipc_certificates%ROWTYPE;
  v_allowed_roles text[];
  v_line record;
  v_latest_boq public.boq_items%ROWTYPE;
  v_prev_cum numeric(14,4);
  v_consultant_qty numeric(14,4);
  v_advance_cap numeric(14,2);
  v_prior_recovery numeric(14,2);
BEGIN
  IF p_ipc_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_IPC_ID: معرف المستخلص مطلوب'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office', 'finance']);

  SELECT ic.project_id
  INTO v_project_id
  FROM public.ipc_certificates AS ic
  WHERE ic.id = p_ipc_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: المستخلص غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  PERFORM 1 FROM public.projects AS p WHERE p.id = v_project_id FOR UPDATE;

  SELECT *
  INTO v_old_ipc
  FROM public.ipc_certificates AS ic
  WHERE ic.id = p_ipc_id
  FOR UPDATE;

  IF v_old_ipc.status = 'draft' AND v_next = 'submitted' THEN
    v_allowed_roles := ARRAY['admin', 'pm', 'tech_office', 'finance'];
  ELSIF v_old_ipc.status = 'draft' AND v_next = 'rejected' THEN
    v_allowed_roles := ARRAY['admin', 'pm'];
  ELSIF v_old_ipc.status = 'submitted' AND v_next IN ('approved', 'rejected') THEN
    v_allowed_roles := ARRAY['admin', 'pm'];
  ELSIF v_old_ipc.status = 'approved' AND v_next = 'paid' THEN
    v_allowed_roles := ARRAY['admin', 'finance'];
  ELSE
    RAISE EXCEPTION 'INVALID_IPC_TRANSITION: انتقال الحالة من (%) إلى (%) غير مسموح', v_old_ipc.status, v_next
      USING ERRCODE = '23514';
  END IF;

  IF NOT (v_actor.actor_role = ANY(v_allowed_roles)) THEN
    RAISE EXCEPTION 'FORBIDDEN: دورك (%) غير مصرح له بهذا الانتقال', v_actor.actor_role
      USING ERRCODE = '42501';
  END IF;

  IF v_next = 'rejected' AND v_clean_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED: يجب ذكر سبب الرفض عند رفض المستخلص'
      USING ERRCODE = '22023';
  END IF;

  IF v_next = 'approved' THEN
    IF v_actor.actor_role <> 'admin' AND v_old_ipc.created_by = v_actor.actor_id THEN
      RAISE EXCEPTION 'SELF_APPROVAL_FORBIDDEN: لا يمكن لغير مدير النظام اعتماد مستخلص قام بإنشائه بنفسه'
        USING ERRCODE = '42501';
    END IF;

    FOR v_line IN
      SELECT * FROM public.ipc_line_items WHERE ipc_id = p_ipc_id
    LOOP
      SELECT b.*
      INTO v_latest_boq
      FROM public.boq_items AS b
      WHERE b.project_id = v_project_id
        AND b.line_uid = v_line.boq_line_uid
      ORDER BY b.version_number DESC
      LIMIT 1;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'INVALID_BOQ_ITEM: بند جدول الكميات غير موجود في المشروع'
          USING ERRCODE = '22023';
      END IF;

      SELECT COALESCE(SUM(ili.current_qty), 0)
      INTO v_prev_cum
      FROM public.ipc_line_items AS ili
      JOIN public.ipc_certificates AS ic ON ic.id = ili.ipc_id
      WHERE ic.project_id = v_project_id
        AND ic.status IN ('approved', 'paid')
        AND ili.boq_line_uid = v_line.boq_line_uid;

      SELECT COALESCE(SUM(sdl.consultant_approved_qty), 0)
      INTO v_consultant_qty
      FROM public.site_daily_logs AS sdl
      JOIN public.boq_items AS b ON b.id = sdl.boq_item_id
      WHERE b.project_id = v_project_id
        AND b.line_uid = v_line.boq_line_uid
        AND sdl.status = 'approved'::public.approval_status;

      IF (v_prev_cum + v_line.current_qty) > LEAST(v_latest_boq.contract_qty, COALESCE(v_consultant_qty, 0)) THEN
        RAISE EXCEPTION 'OVER_BILLING: الكمية التراكمية (%) للبند (%) تتجاوز الحد المسموح عند الاعتماد',
          (v_prev_cum + v_line.current_qty), v_latest_boq.item_code
          USING ERRCODE = '23514';
      END IF;
    END LOOP;

    SELECT COALESCE(pf.advance_payment_amount, 0)
    INTO v_advance_cap
    FROM public.project_financials AS pf
    WHERE pf.project_id = p_project_id;
    v_advance_cap := COALESCE(v_advance_cap, 0);

    SELECT COALESCE(SUM(ic.advance_recovery_amount), 0)
    INTO v_prior_recovery
    FROM public.ipc_certificates AS ic
    WHERE ic.project_id = p_project_id
      AND ic.status IN ('approved', 'paid');

    IF v_old_ipc.advance_recovery_amount > 0 AND (v_prior_recovery + v_old_ipc.advance_recovery_amount) > v_advance_cap THEN
      RAISE EXCEPTION 'ADVANCE_CAP_EXCEEDED: إجمالي استرداد الدفعة المقدمة يتجاوز سقف الدفعة المقدمة للمشروع'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF v_old_ipc.status = 'approved' AND v_next = 'paid' THEN
    PERFORM set_config('app.ipc_rpc', '1', true);
    UPDATE public.ipc_certificates
    SET
      status = 'paid',
      paid_by = v_actor.actor_id,
      paid_at = now()
    WHERE id = p_ipc_id
    RETURNING * INTO v_new_ipc;
    PERFORM set_config('app.ipc_rpc', '', true);
  ELSIF v_next = 'approved' THEN
    UPDATE public.ipc_certificates
    SET
      status = 'approved',
      approved_by = v_actor.actor_id,
      approved_at = now()
    WHERE id = p_ipc_id
    RETURNING * INTO v_new_ipc;
  ELSE
    UPDATE public.ipc_certificates
    SET status = v_next
    WHERE id = p_ipc_id
    RETURNING * INTO v_new_ipc;
  END IF;

  PERFORM app_private.write_audit_log(
    'ipc_certificates',
    p_ipc_id,
    'ipc_status_' || v_next,
    v_actor.actor_id,
    v_actor.actor_role,
    to_jsonb(v_old_ipc),
    to_jsonb(v_new_ipc),
    v_clean_reason
  );

  RETURN to_jsonb(v_new_ipc);
END;
$$;

REVOKE ALL ON FUNCTION public.transition_ipc_status(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transition_ipc_status(uuid, text, text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. Restore exact prior attachment policies, RPCs, helpers & constraints
-- ----------------------------------------------------------------------------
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

DROP FUNCTION IF EXISTS app_private.can_view_attachment_row(text, uuid, text);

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
      RETURN 'locked';
    END IF;
  END IF;

  RETURN 'locked';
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
        RETURN v_meta.project_id IS NOT NULL
          AND app_private.is_assigned_to_project(v_meta.project_id);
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
    project_id, entity_type, entity_id, category, storage_path, file_name,
    mime_type, file_size_bytes, sha256, notes, uploaded_by, status, version, supersedes_id
  ) VALUES (
    v_meta.project_id, p_entity_type, p_entity_id, p_category, v_storage_path, v_clean_name,
    v_clean_mime, p_expected_size_bytes, v_clean_sha, v_clean_notes, v_actor.actor_id,
    'pending', v_version, p_supersedes_id
  )
  RETURNING * INTO v_new_row;

  PERFORM app_private.write_audit_log(
    'attachments', v_new_row.id, 'attachment_intent_created',
    v_actor.actor_id, v_actor.actor_role, NULL, to_jsonb(v_new_row), NULL
  );

  RETURN to_jsonb(v_new_row);
END;
$$;

REVOKE ALL ON FUNCTION public.create_attachment_intent(text, uuid, text, text, text, bigint, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_attachment_intent(text, uuid, text, text, text, bigint, uuid, text, text) TO authenticated;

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
    'attachments', v_new_row.id, 'attachment_finalized',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old_row), to_jsonb(v_new_row), NULL
  );

  RETURN to_jsonb(v_new_row);
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_attachment(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalize_attachment(uuid, text) TO authenticated;

-- Restore prior constraints verbatim
ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_financial_claim_entity_chk;
ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_signed_form_only_inspection_chk;

ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_photo_category_only_daily_log_chk;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_photo_category_only_daily_log_chk CHECK (
    category NOT IN ('before_photo', 'after_photo', 'site_photo_before', 'site_photo_after')
    OR entity_type = 'site_daily_log'
  );

ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_category_check;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_category_check CHECK (
    category IN (
      'before_photo', 'after_photo', 'invoice', 'approval', 'general',
      'delivery_note', 'measurement_sheet', 'site_photo_before',
      'site_photo_after', 'drawing', 'other'
    )
  );

ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_entity_type_check;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_entity_type_check CHECK (
    entity_type IN ('site_daily_log', 'actual_cost', 'change_order', 'ipc')
  );

-- ----------------------------------------------------------------------------
-- 3. Drop Phase 8 RPCs, tables & counter helper
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.transition_project_delay(uuid, text, text, text, integer, date, text, date);
DROP FUNCTION IF EXISTS public.update_project_delay(uuid, text, text, text, text, date, date, date, text, integer, date, integer, boolean, uuid);
DROP FUNCTION IF EXISTS public.create_project_delay(uuid, text, text, text, text, date, date, date, text, integer, date, integer, boolean, uuid);

DROP FUNCTION IF EXISTS public.create_inspection_resubmission(uuid, date);
DROP FUNCTION IF EXISTS public.close_inspection_comments(uuid, text, text);
DROP FUNCTION IF EXISTS public.record_inspection_decision(uuid, text, text, text, date, text);
DROP FUNCTION IF EXISTS public.transition_inspection_request(uuid, text, text);
DROP FUNCTION IF EXISTS public.update_inspection_request_draft(uuid, text, text, text, text, date, uuid);
DROP FUNCTION IF EXISTS public.create_inspection_request(uuid, text, text, text, text, date, uuid, date);

DROP TABLE IF EXISTS public.project_delays;
DROP TABLE IF EXISTS public.inspection_requests;
DROP FUNCTION IF EXISTS app_private.next_project_doc_ref(uuid, text);
DROP TABLE IF EXISTS app_private.project_doc_counters;

COMMIT;
