-- ============================================================================
-- Rollback:  20261228000007_subprojects_rollup_rollback.sql
-- Reverses:  supabase/migrations/20261228000007_subprojects_rollup.sql
-- Notes:     Atomic rollback. Restores 14-arg create_project_with_client and
--            removes v_project_evm_rollup, set_project_parent, trigger,
--            constraint, index, and parent_project_id column.
-- ============================================================================

BEGIN;

-- 1. Drop view
DROP VIEW IF EXISTS public.v_project_evm_rollup;

-- 2. Drop new RPC & restore original 14-argument create_project_with_client
DROP FUNCTION IF EXISTS public.set_project_parent(uuid, uuid);

DROP FUNCTION IF EXISTS public.create_project_with_client(
  text, text, text, date, date, text, numeric, uuid, text, text, text, text, text, text, uuid
);

CREATE OR REPLACE FUNCTION public.create_project_with_client(
  p_project_code text,
  p_project_name text,
  p_location text DEFAULT NULL,
  p_baseline_start_date date DEFAULT NULL,
  p_baseline_end_date date DEFAULT NULL,
  p_status text DEFAULT 'active',
  p_advance_payment_amount numeric DEFAULT NULL,
  p_client_id uuid DEFAULT NULL,
  p_client_name text DEFAULT NULL,
  p_vat_number text DEFAULT NULL,
  p_commercial_reg text DEFAULT NULL,
  p_client_phone text DEFAULT NULL,
  p_client_email text DEFAULT NULL,
  p_client_address text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_proj_code text := NULLIF(btrim(COALESCE(p_project_code, '')), '');
  v_proj_name text := NULLIF(btrim(COALESCE(p_project_name, '')), '');
  v_location text := NULLIF(btrim(COALESCE(p_location, '')), '');
  v_status text := COALESCE(NULLIF(btrim(COALESCE(p_status, '')), ''), 'active');
  v_advance numeric(14,2);
  v_client_name text := NULLIF(btrim(COALESCE(p_client_name, '')), '');
  v_vat text := NULLIF(btrim(COALESCE(p_vat_number, '')), '');
  v_cr text := NULLIF(btrim(COALESCE(p_commercial_reg, '')), '');
  v_phone text := NULLIF(btrim(COALESCE(p_client_phone, '')), '');
  v_email text := NULLIF(btrim(COALESCE(p_client_email, '')), '');
  v_address text := NULLIF(btrim(COALESCE(p_client_address, '')), '');
  v_has_new_client_fields boolean;
  v_resolved_client_id uuid;
  v_client_exists boolean;
  v_dup_exists boolean;
  v_new_project public.projects%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  IF v_proj_code IS NULL OR v_proj_name IS NULL THEN
    RAISE EXCEPTION 'INVALID_PROJECT_INPUT: كود المشروع واسم المشروع مطلوبان'
      USING ERRCODE = '22023';
  END IF;

  IF p_baseline_start_date IS NOT NULL AND p_baseline_end_date IS NOT NULL
     AND p_baseline_end_date < p_baseline_start_date THEN
    RAISE EXCEPTION 'INVALID_DATES: تاريخ الانتهاء المخطط يجب أن يكون بعد تاريخ البداية'
      USING ERRCODE = '23514';
  END IF;

  v_advance := round(COALESCE(p_advance_payment_amount, 0), 2);
  IF v_advance < 0 THEN
    RAISE EXCEPTION 'INVALID_ADVANCE_AMOUNT: مبلغ الدفعة المقدمة يجب أن يكون صفراً أو أكثر'
      USING ERRCODE = '23514';
  END IF;

  IF v_advance > 0 AND v_actor.actor_role NOT IN ('admin', 'pm', 'tech_office', 'finance') THEN
    RAISE EXCEPTION 'FORBIDDEN_ADVANCE: غير مصرح لك بتحديد دفعة مقدمة للمشروع'
      USING ERRCODE = '42501';
  END IF;

  v_has_new_client_fields := (
    v_client_name IS NOT NULL
    OR v_vat IS NOT NULL
    OR v_cr IS NOT NULL
    OR v_phone IS NOT NULL
    OR v_email IS NOT NULL
    OR v_address IS NOT NULL
  );

  IF p_client_id IS NOT NULL AND v_has_new_client_fields THEN
    RAISE EXCEPTION 'CLIENT_XOR_VIOLATION: لا يمكن تمرير معرف عميل موجود مع بيانات عميل جديد في نفس الوقت'
      USING ERRCODE = '22023';
  END IF;

  IF p_client_id IS NULL AND v_client_name IS NULL THEN
    RAISE EXCEPTION 'CLIENT_REQUIRED: يجب تحديد عميل موجود أو إدخال اسم عميل جديد'
      USING ERRCODE = '22023';
  END IF;

  IF p_client_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.clients AS c WHERE c.id = p_client_id
    ) INTO v_client_exists;

    IF NOT v_client_exists THEN
      RAISE EXCEPTION 'CLIENT_NOT_FOUND: العميل المحدد غير موجود'
        USING ERRCODE = 'P0002';
    END IF;

    v_resolved_client_id := p_client_id;
  ELSE
    IF v_vat IS NOT NULL THEN
      PERFORM pg_advisory_xact_lock(hashtextextended('client_vat:' || lower(v_vat), 0));
      SELECT EXISTS (
        SELECT 1 FROM public.clients AS c WHERE lower(btrim(c.vat_number)) = lower(v_vat)
      ) INTO v_dup_exists;
      IF v_dup_exists THEN
        RAISE EXCEPTION 'DUPLICATE_CLIENT_VAT: الرقم الضريبي (%) مسجل لعميل موجود؛ استخدم معرف العميل الموجود بدلاً من ذلك', v_vat
          USING ERRCODE = '23505';
      END IF;
    END IF;

    IF v_cr IS NOT NULL THEN
      PERFORM pg_advisory_xact_lock(hashtextextended('client_cr:' || lower(v_cr), 0));
      SELECT EXISTS (
        SELECT 1 FROM public.clients AS c WHERE lower(btrim(c.commercial_reg)) = lower(v_cr)
      ) INTO v_dup_exists;
      IF v_dup_exists THEN
        RAISE EXCEPTION 'DUPLICATE_CLIENT_CR: السجل التجاري (%) مسجل لعميل موجود؛ استخدم معرف العميل الموجود بدلاً من ذلك', v_cr
          USING ERRCODE = '23505';
      END IF;
    END IF;

    INSERT INTO public.clients (
      name, vat_number, commercial_reg, phone, email, address
    ) VALUES (
      v_client_name, v_vat, v_cr, v_phone, v_email, v_address
    )
    RETURNING id INTO v_resolved_client_id;
  END IF;

  INSERT INTO public.projects (
    client_id, project_code, name, location, baseline_start_date, baseline_end_date, status
  ) VALUES (
    v_resolved_client_id, v_proj_code, v_proj_name, v_location, p_baseline_start_date, p_baseline_end_date, v_status
  )
  RETURNING * INTO v_new_project;

  INSERT INTO public.project_financials (
    project_id, advance_payment_amount, updated_by
  ) VALUES (
    v_new_project.id, v_advance, v_actor.actor_id
  );

  RETURN v_new_project.id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_project_with_client(
  text, text, text, date, date, text, numeric, uuid, text, text, text, text, text, text
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_project_with_client(
  text, text, text, date, date, text, numeric, uuid, text, text, text, text, text, text
) TO authenticated, service_role;

-- 3. Drop trigger, function, index, constraint, and column
DROP TRIGGER IF EXISTS trg_projects_enforce_single_level ON public.projects;
DROP FUNCTION IF EXISTS app_private.tg_projects_enforce_single_level();
DROP INDEX IF EXISTS public.idx_projects_parent_project_id;
ALTER TABLE public.projects DROP CONSTRAINT IF EXISTS projects_no_self_parent_chk;
ALTER TABLE public.projects DROP COLUMN IF EXISTS parent_project_id;

COMMIT;
