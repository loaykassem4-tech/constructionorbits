-- ============================================================================
-- Migration: 20261227000002_smart_boq_importer.sql
-- Project:   Construction Orbits (كونستراكشن أوربتس)
-- Purpose:   Smart BOQ Importer — zero-qty check constraint, latest-version
--            filtering across views & RPCs, and atomic import_project_boq_items RPC.
-- Notes:     Transactional and ordered. Do NOT apply to production without review.
--            See 20261227000002_smart_boq_importer_rollback.sql for rollback.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Zero-quantity check constraint on public.boq_items
--    Replace strict (contract_qty > 0) so zero is allowed ONLY when is_zero_qty IS TRUE.
--    Note: boq_items_project_id_item_code_version_number_key already enforces
--          UNIQUE (project_id, item_code, version_number); do not duplicate it.
-- ----------------------------------------------------------------------------
ALTER TABLE public.boq_items
  DROP CONSTRAINT IF EXISTS boq_items_contract_qty_check;

ALTER TABLE public.boq_items
  ADD CONSTRAINT boq_items_contract_qty_check
  CHECK (contract_qty > 0 OR (contract_qty = 0 AND is_zero_qty IS TRUE));

-- ----------------------------------------------------------------------------
-- 2. Update public.v_boq_item_control to filter by MAX(version_number) per project_id
--    Preserves exact column names, order, types, division guards (NULLIF), and
--    security_invoker = true. v_project_evm_summary aggregates from this view
--    and therefore inherits latest-version filtering automatically.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_boq_item_control
WITH (security_invoker = true) AS
WITH latest_versions AS (
  SELECT
    project_id,
    MAX(version_number) AS max_version
  FROM public.boq_items
  GROUP BY project_id
)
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
INNER JOIN latest_versions lv
  ON lv.project_id = b.project_id
 AND lv.max_version = b.version_number
LEFT JOIN public.site_daily_logs l
  ON l.boq_item_id = b.id
GROUP BY b.id;

ALTER VIEW public.v_boq_item_control SET (security_invoker = true);

-- ----------------------------------------------------------------------------
-- 3. Update public.get_daily_log_boq_options to filter by MAX(version_number) per project_id
--    Preserves signature, output columns, STABLE, SECURITY DEFINER, search_path, and grants.
-- ----------------------------------------------------------------------------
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

-- ----------------------------------------------------------------------------
-- 4. Update public.approve_or_reject_daily_log to validate BOQ against latest version
--    Preserves signature, return type, SECURITY DEFINER, search_path, and grants.
-- ----------------------------------------------------------------------------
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
  v_latest_version integer;
  v_project_boq_count bigint;
  v_boq_belongs boolean;
BEGIN
  -- 1) Authenticate caller & verify active role from user_profiles (never client input / user_metadata)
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

  -- 2) Validate decision & rejection reason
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

  -- 3) Lock the target row exclusively to serialize double-clicks / concurrent reviewers
  SELECT *
  INTO v_old_log
  FROM public.site_daily_logs
  WHERE id = log_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: التقرير اليومي المطلوب غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  -- 4) Require status = 'submitted'
  IF v_old_log.status::text <> 'submitted' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن البت في التقرير إلا إذا كانت حالته submitted (الحالة الحالية: %)', v_old_log.status::text
      USING ERRCODE = '23514';
  END IF;

  -- 5) Block self-approval / reviewing own log
  IF v_old_log.created_by IS NOT NULL AND v_old_log.created_by = v_actor_id THEN
    RAISE EXCEPTION 'SELF_APPROVAL_FORBIDDEN: لا يمكنك اعتماد أو مراجعة تقرير قمت بإنشائه بنفسك'
      USING ERRCODE = '42501';
  END IF;

  -- 6) Resolve & validate BOQ item and quantities when approving (against latest version per project)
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
      SELECT MAX(b.version_number)
      INTO v_latest_version
      FROM public.boq_items AS b
      WHERE b.project_id = v_old_log.project_id;

      IF v_latest_version IS NOT NULL THEN
        SELECT COUNT(*)
        INTO v_project_boq_count
        FROM public.boq_items AS b
        WHERE b.project_id = v_old_log.project_id
          AND b.version_number = v_latest_version;
      ELSE
        v_project_boq_count := 0;
      END IF;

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
            AND b.version_number = v_latest_version
        )
        INTO v_boq_belongs;

        IF NOT v_boq_belongs THEN
          RAISE EXCEPTION 'INVALID_BOQ_PROJECT: بند جدول الكميات المحدد لا ينتمي إلى أحدث إصدار لهذا المشروع'
            USING ERRCODE = '22023';
        END IF;
      END IF;
    ELSIF v_final_boq_item_id IS NOT NULL THEN
      RAISE EXCEPTION 'INVALID_BOQ_PROJECT: لا يمكن ربط بند جدول كميات بتقرير غير مرتبط بمشروع'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  -- 7) Authorize state transition via transaction-local GUC and update row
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

  -- 8) Insert immutable audit row in the SAME transaction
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

-- ----------------------------------------------------------------------------
-- 5. Atomic BOQ Import RPC: public.import_project_boq_items
--    Drop any ambiguous 7-argument overload before creating the 8-argument version.
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.import_project_boq_items(uuid, uuid, text, text, text, text[], jsonb);

CREATE OR REPLACE FUNCTION public.import_project_boq_items(
  p_import_id uuid,
  p_project_id uuid,
  p_mode text,
  p_filename text,
  p_file_sha256 text,
  p_sheets text[],
  p_items jsonb,
  p_excluded_count integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_role text;
  v_mode text;
  v_filename text;
  v_file_sha256 text;
  v_project_exists boolean;
  v_current_version integer;
  v_target_version integer;
  v_activities_refs bigint := 0;
  v_daily_log_refs bigint := 0;
  v_actual_cost_refs bigint := 0;
  v_item jsonb;
  v_idx integer := 0;
  v_item_code text;
  v_description text;
  v_title text;
  v_unit text;
  v_contract_qty numeric;
  v_contract_unit_price numeric;
  v_is_zero_qty boolean;
  v_discipline text;
  v_specialty public.mep_specialty;
  v_measurement_type text;
  v_section_code text;
  v_approved_manufacturers text;
  v_row_contract_total numeric;
  v_inserted_count integer := 0;
  v_zero_qty_count integer := 0;
  v_total_contract_value numeric := 0;
  v_seen_codes text[] := ARRAY[]::text[];
  v_normalized_sheets text[];
BEGIN
  -- 1) Authenticate caller & check active role from user_profiles (never trust client input)
  v_actor_id := auth.uid();
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: يجب تسجيل الدخول أولاً'
      USING ERRCODE = '42501';
  END IF;

  v_actor_role := app_private.current_active_role();
  IF v_actor_role IS NULL OR v_actor_role NOT IN ('admin', 'pm', 'tech_office') THEN
    RAISE EXCEPTION 'FORBIDDEN: غير مصرح لك باستيراد جدول الكميات (BOQ)'
      USING ERRCODE = '42501';
  END IF;

  -- 2) Validate top-level arguments
  IF p_import_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_IMPORT_ID: معرف عملية الاستيراد مطلوب'
      USING ERRCODE = '22023';
  END IF;

  IF p_project_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_PROJECT_ID: معرف المشروع مطلوب'
      USING ERRCODE = '22023';
  END IF;

  IF p_excluded_count IS NULL OR p_excluded_count < 0 THEN
    RAISE EXCEPTION 'INVALID_EXCLUDED_COUNT: عدد الصفوف المستبعدة يجب أن يكون صفراً أو أكثر ولا يقبل القيم السالبة أو الفارغة'
      USING ERRCODE = '22023';
  END IF;

  v_mode := lower(btrim(COALESCE(p_mode, '')));
  IF v_mode NOT IN ('initial', 'new_version') THEN
    RAISE EXCEPTION 'INVALID_MODE: وضع الاستيراد يجب أن يكون initial أو new_version'
      USING ERRCODE = '22023';
  END IF;

  v_filename := NULLIF(btrim(COALESCE(p_filename, '')), '');
  IF v_filename IS NULL THEN
    RAISE EXCEPTION 'INVALID_FILENAME: اسم ملف الإكسل مطلوب'
      USING ERRCODE = '22023';
  END IF;

  v_file_sha256 := NULLIF(btrim(COALESCE(p_file_sha256, '')), '');
  IF v_file_sha256 IS NULL THEN
    RAISE EXCEPTION 'INVALID_FILE_HASH: بصمة الملف (SHA-256) مطلوبة'
      USING ERRCODE = '22023';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'EMPTY_ITEMS: يجب أن يحتوي الملف على بند واحد صالح على الأقل للاستيراد'
      USING ERRCODE = '22023';
  END IF;

  v_normalized_sheets := COALESCE(p_sheets, ARRAY[]::text[]);

  -- 3) Serialize concurrent imports for the same project
  PERFORM pg_advisory_xact_lock(
    hashtextextended('import_project_boq_items:' || p_project_id::text, 0)
  );

  -- 4) Verify project exists (under lock)
  SELECT EXISTS (
    SELECT 1
    FROM public.projects AS p
    WHERE p.id = p_project_id
  )
  INTO v_project_exists;

  IF NOT v_project_exists THEN
    RAISE EXCEPTION 'PROJECT_NOT_FOUND: المشروع المطلوب غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  -- 5) Version and downstream reference checks (under lock)
  SELECT COALESCE(MAX(b.version_number), 0)
  INTO v_current_version
  FROM public.boq_items AS b
  WHERE b.project_id = p_project_id;

  IF v_mode = 'initial' THEN
    IF v_current_version > 0 THEN
      RAISE EXCEPTION 'BOQ_ALREADY_EXISTS: يوجد جدول كميات مسجل بالفعل لهذا المشروع (الإصدار %). اختر وضع إنشاء إصدار جديد (new_version)', v_current_version
        USING ERRCODE = '23514';
    END IF;
    v_target_version := 1;
  ELSE
    -- new_version mode
    IF v_current_version = 0 THEN
      RAISE EXCEPTION 'NO_EXISTING_BOQ: لا يوجد إصدار سابق لجدول الكميات في هذا المشروع. استخدم وضع الاستيراد الأولي (initial)'
        USING ERRCODE = '23514';
    END IF;

    SELECT COUNT(*)
    INTO v_activities_refs
    FROM public.project_activities AS pa
    WHERE pa.boq_item_id IN (
      SELECT b.id FROM public.boq_items AS b WHERE b.project_id = p_project_id
    );

    SELECT COUNT(*)
    INTO v_daily_log_refs
    FROM public.site_daily_logs AS sdl
    WHERE sdl.boq_item_id IN (
      SELECT b.id FROM public.boq_items AS b WHERE b.project_id = p_project_id
    );

    SELECT COUNT(*)
    INTO v_actual_cost_refs
    FROM public.actual_costs AS ac
    WHERE ac.boq_item_id IN (
      SELECT b.id FROM public.boq_items AS b WHERE b.project_id = p_project_id
    );

    IF v_activities_refs > 0 OR v_daily_log_refs > 0 OR v_actual_cost_refs > 0 THEN
      RAISE EXCEPTION 'NEW_VERSION_BLOCKED: لا يمكن إنشاء إصدار جديد لوجود سجلات مرتبطة ببنود جدول الكميات الحالي (أنشطة: %، يوميات موقع: %، تكاليف فعلية: %)',
        v_activities_refs, v_daily_log_refs, v_actual_cost_refs
        USING ERRCODE = '23503';
    END IF;

    v_target_version := v_current_version + 1;
  END IF;

  -- 6) Validate and insert every item atomically (any error rolls back the entire transaction)
  FOR v_item IN
    SELECT elem
    FROM jsonb_array_elements(p_items) AS elem
  LOOP
    v_idx := v_idx + 1;

    IF jsonb_typeof(v_item) <> 'object' THEN
      RAISE EXCEPTION 'INVALID_ITEM_ROW: الصف رقم % ليس كائن بيانات صالحاً', v_idx
        USING ERRCODE = '22023';
    END IF;

    -- item_code
    v_item_code := NULLIF(btrim(COALESCE(v_item->>'item_code', '')), '');
    IF v_item_code IS NULL THEN
      RAISE EXCEPTION 'MISSING_ITEM_CODE: كود البند مفقود في الصف رقم %', v_idx
        USING ERRCODE = '22023';
    END IF;

    IF v_item_code = ANY(v_seen_codes) THEN
      RAISE EXCEPTION 'DUPLICATE_ITEM_CODE: كود البند مكرر داخل ملف الاستيراد: %', v_item_code
        USING ERRCODE = '23505';
    END IF;
    v_seen_codes := array_append(v_seen_codes, v_item_code);

    -- description & title (title = first line of description, max 160 chars)
    v_description := NULLIF(btrim(COALESCE(v_item->>'description', '')), '');
    v_title := NULLIF(btrim(COALESCE(v_item->>'title', '')), '');
    IF v_title IS NULL AND v_description IS NOT NULL THEN
      v_title := NULLIF(btrim(split_part(v_description, E'\n', 1)), '');
    END IF;
    IF v_title IS NULL THEN
      RAISE EXCEPTION 'MISSING_TITLE: وصف أو عنوان البند مفقود للبند %', v_item_code
        USING ERRCODE = '22023';
    END IF;
    v_title := left(v_title, 160);
    IF v_description IS NULL THEN
      v_description := v_title;
    END IF;

    -- unit
    v_unit := NULLIF(btrim(COALESCE(v_item->>'unit', '')), '');
    IF v_unit IS NULL THEN
      RAISE EXCEPTION 'MISSING_UNIT: وحدة القياس مفقودة للبند %', v_item_code
        USING ERRCODE = '22023';
    END IF;

    -- contract_qty & is_zero_qty
    IF NOT (v_item ? 'contract_qty') OR v_item->>'contract_qty' IS NULL OR btrim(v_item->>'contract_qty') = '' THEN
      RAISE EXCEPTION 'MISSING_QTY: كمية العقد مفقودة للبند %', v_item_code
        USING ERRCODE = '22023';
    END IF;

    BEGIN
      v_contract_qty := (v_item->>'contract_qty')::numeric;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'INVALID_QTY: كمية العقد غير رقمية للبند %', v_item_code
        USING ERRCODE = '22P02';
    END;

    IF v_contract_qty < 0 THEN
      RAISE EXCEPTION 'INVALID_QTY: كمية العقد لا يمكن أن تكون سالبة للبند %', v_item_code
        USING ERRCODE = '23514';
    END IF;

    v_is_zero_qty := COALESCE((v_item->>'is_zero_qty')::boolean, false);

    IF v_contract_qty = 0 AND v_is_zero_qty IS NOT TRUE THEN
      RAISE EXCEPTION 'ZERO_QTY_NOT_FLAGGED: البند % كميته صفر ولم يتم تمييزه كبند صفري (is_zero_qty)', v_item_code
        USING ERRCODE = '23514';
    END IF;

    IF v_contract_qty > 0 THEN
      v_is_zero_qty := false;
    END IF;

    -- contract_unit_price
    IF NOT (v_item ? 'contract_unit_price') OR v_item->>'contract_unit_price' IS NULL OR btrim(v_item->>'contract_unit_price') = '' THEN
      RAISE EXCEPTION 'MISSING_UNIT_PRICE: سعر الوحدة التعاقدي مفقود للبند %', v_item_code
        USING ERRCODE = '22023';
    END IF;

    BEGIN
      v_contract_unit_price := (v_item->>'contract_unit_price')::numeric;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'INVALID_UNIT_PRICE: سعر الوحدة التعاقدي غير رقمي للبند %', v_item_code
        USING ERRCODE = '22P02';
    END;

    IF v_contract_unit_price < 0 THEN
      RAISE EXCEPTION 'INVALID_UNIT_PRICE: سعر الوحدة التعاقدي لا يمكن أن يكون سالباً للبند %', v_item_code
        USING ERRCODE = '23514';
    END IF;

    -- discipline -> specialty (Phase 0 approved mapping)
    v_discipline := lower(btrim(COALESCE(NULLIF(v_item->>'discipline', ''), 'general')));
    IF v_discipline NOT IN (
      'electrical',
      'mechanical',
      'plumbing',
      'fire_fighting',
      'low_current',
      'civil',
      'finishing',
      'general'
    ) THEN
      RAISE EXCEPTION 'INVALID_DISCIPLINE: التخصص (%) غير صالح للبند %', v_discipline, v_item_code
        USING ERRCODE = '23514';
    END IF;

    v_specialty := CASE v_discipline
      WHEN 'electrical' THEN 'electrical'::public.mep_specialty
      WHEN 'mechanical' THEN 'mechanical'::public.mep_specialty
      WHEN 'plumbing' THEN 'mechanical'::public.mep_specialty
      WHEN 'fire_fighting' THEN 'mechanical'::public.mep_specialty
      WHEN 'low_current' THEN 'low_current'::public.mep_specialty
      ELSE 'other'::public.mep_specialty
    END;

    -- measurement_type
    v_measurement_type := lower(btrim(COALESCE(NULLIF(v_item->>'measurement_type', ''), 'quantity')));
    IF v_measurement_type NOT IN ('quantity', 'lump_sum') THEN
      RAISE EXCEPTION 'INVALID_MEASUREMENT_TYPE: نوع القياس (%) غير صالح للبند %', v_measurement_type, v_item_code
        USING ERRCODE = '23514';
    END IF;

    v_section_code := NULLIF(btrim(COALESCE(v_item->>'section_code', '')), '');
    v_approved_manufacturers := NULLIF(btrim(COALESCE(v_item->>'approved_manufacturers', '')), '');

    -- Insert row; omit contract_total & budget_total (GENERATED ALWAYS), set budget_unit_cost = 0
    INSERT INTO public.boq_items (
      project_id,
      item_code,
      specialty,
      version_number,
      title,
      description,
      unit,
      contract_qty,
      contract_unit_price,
      budget_unit_cost,
      discipline,
      section_code,
      measurement_type,
      is_zero_qty,
      approved_manufacturers
    ) VALUES (
      p_project_id,
      v_item_code,
      v_specialty,
      v_target_version,
      v_title,
      v_description,
      v_unit,
      v_contract_qty,
      v_contract_unit_price,
      0::numeric,
      v_discipline,
      v_section_code,
      v_measurement_type,
      v_is_zero_qty,
      v_approved_manufacturers
    )
    RETURNING contract_total INTO v_row_contract_total;

    v_inserted_count := v_inserted_count + 1;
    IF v_is_zero_qty THEN
      v_zero_qty_count := v_zero_qty_count + 1;
    END IF;
    v_total_contract_value := v_total_contract_value + COALESCE(v_row_contract_total, 0);
  END LOOP;

  -- 7) Write single immutable audit log record in the SAME transaction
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
    'boq_items',
    p_import_id,
    CASE WHEN v_mode = 'new_version' THEN 'boq_import_new_version' ELSE 'boq_import_initial' END,
    v_actor_id,
    v_actor_role,
    v_actor_id,
    now(),
    NULL,
    jsonb_build_object(
      'import_id', p_import_id,
      'project_id', p_project_id,
      'mode', v_mode,
      'version_number', v_target_version,
      'filename', v_filename,
      'file_sha256', v_file_sha256,
      'sheets', to_jsonb(v_normalized_sheets),
      'inserted_count', v_inserted_count,
      'zero_qty_count', v_zero_qty_count,
      'excluded_count', p_excluded_count,
      'total_contract_value', round(v_total_contract_value, 2)
    )
  );

  RETURN jsonb_build_object(
    'import_id', p_import_id,
    'project_id', p_project_id,
    'mode', v_mode,
    'version_number', v_target_version,
    'inserted_count', v_inserted_count,
    'zero_qty_count', v_zero_qty_count,
    'excluded_count', p_excluded_count,
    'total_contract_value', round(v_total_contract_value, 2)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.import_project_boq_items(uuid, uuid, text, text, text, text[], jsonb, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.import_project_boq_items(uuid, uuid, text, text, text, text[], jsonb, integer) TO authenticated, service_role;

COMMIT;
