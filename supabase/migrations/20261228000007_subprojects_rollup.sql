-- ============================================================================
-- Migration: 20261228000007_subprojects_rollup.sql
-- Project:   Construction Orbits (كونستراكشن أوربتس)
-- Phase:     Phase 1 — Parent Projects & Sub-Projects (1-level depth) + EVM Roll-up
-- Notes:     Additive and reversible. Do NOT apply directly to production
--            without testing on dev/staging first.
--            See supabase/rollbacks/20261228000007_subprojects_rollup_rollback.sql
--            and supabase/tests/verify_subprojects_rollup.sql.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Additive Column, Self-Parent Check & Index on public.projects
-- ----------------------------------------------------------------------------
ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS parent_project_id uuid REFERENCES public.projects(id) ON DELETE RESTRICT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'projects_no_self_parent_chk'
      AND conrelid = 'public.projects'::regclass
  ) THEN
    ALTER TABLE public.projects
      ADD CONSTRAINT projects_no_self_parent_chk
      CHECK (parent_project_id IS NULL OR parent_project_id <> id);
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_projects_parent_project_id
  ON public.projects (parent_project_id)
  WHERE parent_project_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 2. Trigger: Enforce Strictly Single-Level Hierarchy in BOTH Directions
--    - Cannot link a project to itself
--    - Cannot add a sub-project under another sub-project (no level 2)
--    - Cannot turn a parent project that already has sub-projects into a sub-project
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_private.tg_projects_enforce_single_level()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_parent_parent_id uuid;
  v_has_children boolean;
BEGIN
  IF NEW.parent_project_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.parent_project_id = NEW.id THEN
    RAISE EXCEPTION 'SELF_PARENT_FORBIDDEN: لا يمكن ربط المشروع بنفسه كمشروع فرعي'
      USING ERRCODE = '23514';
  END IF;

  -- Serialize concurrent parent_project_id mutations to prevent 2-level race conditions
  PERFORM pg_advisory_xact_lock(
    hashtextextended('project_hierarchy_lock', 0)
  );

  -- Direction 1: Target parent must exist and MUST NOT itself be a sub-project
  SELECT p.parent_project_id
  INTO v_parent_parent_id
  FROM public.projects AS p
  WHERE p.id = NEW.parent_project_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PARENT_PROJECT_NOT_FOUND: المشروع الرئيسي المحدد غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_parent_parent_id IS NOT NULL THEN
    RAISE EXCEPTION 'SUBPROJECT_DEPTH_EXCEEDED: لا يمكن إضافة مشروع فرعي تحت مشروع فرعي (الحد الأقصى مستوى واحد فقط)'
      USING ERRCODE = '23514';
  END IF;

  -- Direction 2: A project that already has sub-projects cannot become a sub-project
  IF TG_OP = 'UPDATE' THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.projects AS c
      WHERE c.parent_project_id = NEW.id
    ) INTO v_has_children;

    IF v_has_children THEN
      RAISE EXCEPTION 'PARENT_HAS_SUBPROJECTS: لا يمكن تحويل مشروع رئيسي لديه مشاريع فرعية إلى مشروع فرعي'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_projects_enforce_single_level ON public.projects;
CREATE TRIGGER trg_projects_enforce_single_level
  BEFORE INSERT OR UPDATE OF parent_project_id ON public.projects
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_projects_enforce_single_level();

-- ----------------------------------------------------------------------------
-- 3. RPC: public.set_project_parent (admin, pm, tech_office)
--    Safely links/unlinks a project to/from a parent project with audit trail.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_project_parent(
  p_project_id uuid,
  p_parent_project_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old_project public.projects%ROWTYPE;
  v_new_project public.projects%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  IF p_project_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_PROJECT_ID: معرف المشروع مطلوب'
      USING ERRCODE = '22023';
  END IF;

  IF p_parent_project_id IS NOT NULL AND p_parent_project_id = p_project_id THEN
    RAISE EXCEPTION 'SELF_PARENT_FORBIDDEN: لا يمكن ربط المشروع بنفسه كمشروع فرعي'
      USING ERRCODE = '23514';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended('project_hierarchy_lock', 0)
  );

  SELECT *
  INTO v_old_project
  FROM public.projects AS p
  WHERE p.id = p_project_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROJECT_NOT_FOUND: المشروع غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.projects
  SET parent_project_id = p_parent_project_id
  WHERE id = p_project_id
  RETURNING * INTO v_new_project;

  PERFORM app_private.write_audit_log(
    'projects',
    v_new_project.id,
    'project_parent_updated',
    v_actor.actor_id,
    v_actor.actor_role,
    to_jsonb(v_old_project),
    to_jsonb(v_new_project),
    NULL
  );

  RETURN jsonb_build_object(
    'id', v_new_project.id,
    'parent_project_id', v_new_project.parent_project_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_project_parent(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_project_parent(uuid, uuid) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 4. Extend public.create_project_with_client with optional p_parent_project_id
--    Backwards-compatible: p_parent_project_id defaults to NULL.
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.create_project_with_client(
  text, text, text, date, date, text, numeric, uuid, text, text, text, text, text, text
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
  p_client_address text DEFAULT NULL,
  p_parent_project_id uuid DEFAULT NULL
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
  v_parent_parent_id uuid;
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

  -- Validate parent_project_id upfront if provided (trigger also enforces under lock)
  IF p_parent_project_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(
      hashtextextended('project_hierarchy_lock', 0)
    );
    SELECT p.parent_project_id
    INTO v_parent_parent_id
    FROM public.projects AS p
    WHERE p.id = p_parent_project_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'PARENT_PROJECT_NOT_FOUND: المشروع الرئيسي المحدد غير موجود'
        USING ERRCODE = 'P0002';
    END IF;

    IF v_parent_parent_id IS NOT NULL THEN
      RAISE EXCEPTION 'SUBPROJECT_DEPTH_EXCEEDED: لا يمكن إضافة مشروع فرعي تحت مشروع فرعي (الحد الأقصى مستوى واحد فقط)'
        USING ERRCODE = '23514';
    END IF;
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
      name,
      vat_number,
      commercial_reg,
      phone,
      email,
      address
    ) VALUES (
      v_client_name,
      v_vat,
      v_cr,
      v_phone,
      v_email,
      v_address
    )
    RETURNING id INTO v_resolved_client_id;

    PERFORM app_private.write_audit_log(
      'clients',
      v_resolved_client_id,
      'client_created',
      v_actor.actor_id,
      v_actor.actor_role,
      NULL,
      jsonb_build_object('id', v_resolved_client_id, 'name', v_client_name, 'vat_number', v_vat, 'commercial_reg', v_cr),
      NULL
    );
  END IF;

  INSERT INTO public.projects (
    client_id,
    project_code,
    name,
    location,
    baseline_start_date,
    baseline_end_date,
    status,
    parent_project_id
  ) VALUES (
    v_resolved_client_id,
    v_proj_code,
    v_proj_name,
    v_location,
    p_baseline_start_date,
    p_baseline_end_date,
    v_status,
    p_parent_project_id
  )
  RETURNING * INTO v_new_project;

  INSERT INTO public.project_financials (
    project_id,
    advance_payment_amount,
    updated_by
  ) VALUES (
    v_new_project.id,
    v_advance,
    v_actor.actor_id
  );

  PERFORM app_private.write_audit_log(
    'projects',
    v_new_project.id,
    'project_created_with_client',
    v_actor.actor_id,
    v_actor.actor_role,
    NULL,
    to_jsonb(v_new_project) || jsonb_build_object('advance_payment_amount', v_advance),
    NULL
  );

  RETURN v_new_project.id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_project_with_client(
  text, text, text, date, date, text, numeric, uuid, text, text, text, text, text, text, uuid
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_project_with_client(
  text, text, text, date, date, text, numeric, uuid, text, text, text, text, text, text, uuid
) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 5. View: public.v_project_evm_rollup (security_invoker = true)
--    Computes parent project totals = own + direct sub-projects.
--    CPI and SPI are ALWAYS computed from summed EV, PV, AC (never averaged).
--    Sub-projects show only their own metrics (zero double-counting).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_project_evm_rollup
WITH (security_invoker = true) AS
WITH base AS (
  SELECT
    p.id AS project_id,
    p.parent_project_id,
    e.total_contract_value AS own_contract_value,
    e.total_budget_bac AS own_budget_bac,
    e.total_pv AS own_pv,
    e.total_ev AS own_ev,
    e.total_ac AS own_ac
  FROM public.projects AS p
  LEFT JOIN public.v_project_evm_summary AS e
    ON e.project_id = p.id
),
children_agg AS (
  SELECT
    b.parent_project_id AS root_project_id,
    COUNT(*)::integer AS subprojects_count,
    SUM(b.own_contract_value) AS children_contract_value,
    SUM(b.own_budget_bac) AS children_budget_bac,
    SUM(b.own_pv) AS children_pv,
    SUM(b.own_ev) AS children_ev,
    SUM(b.own_ac) AS children_ac
  FROM base AS b
  WHERE b.parent_project_id IS NOT NULL
  GROUP BY b.parent_project_id
),
combined AS (
  SELECT
    b.project_id,
    b.parent_project_id,
    (b.parent_project_id IS NOT NULL) AS is_subproject,
    COALESCE(ca.subprojects_count, 0) AS subprojects_count,
    b.own_contract_value,
    b.own_budget_bac,
    b.own_pv,
    b.own_ev,
    b.own_ac,
    ca.children_contract_value,
    ca.children_budget_bac,
    ca.children_pv,
    ca.children_ev,
    ca.children_ac,
    CASE
      WHEN b.parent_project_id IS NOT NULL THEN b.own_contract_value
      WHEN b.own_contract_value IS NULL AND ca.children_contract_value IS NULL THEN NULL::numeric
      ELSE COALESCE(b.own_contract_value, 0::numeric) + COALESCE(ca.children_contract_value, 0::numeric)
    END AS total_contract_value,
    CASE
      WHEN b.parent_project_id IS NOT NULL THEN b.own_budget_bac
      WHEN b.own_budget_bac IS NULL AND ca.children_budget_bac IS NULL THEN NULL::numeric
      ELSE COALESCE(b.own_budget_bac, 0::numeric) + COALESCE(ca.children_budget_bac, 0::numeric)
    END AS total_budget_bac,
    CASE
      WHEN b.parent_project_id IS NOT NULL THEN b.own_pv
      WHEN b.own_pv IS NULL AND ca.children_pv IS NULL THEN NULL::numeric
      ELSE COALESCE(b.own_pv, 0::numeric) + COALESCE(ca.children_pv, 0::numeric)
    END AS total_pv,
    CASE
      WHEN b.parent_project_id IS NOT NULL THEN b.own_ev
      WHEN b.own_ev IS NULL AND ca.children_ev IS NULL THEN NULL::numeric
      ELSE COALESCE(b.own_ev, 0::numeric) + COALESCE(ca.children_ev, 0::numeric)
    END AS total_ev,
    CASE
      WHEN b.parent_project_id IS NOT NULL THEN b.own_ac
      WHEN b.own_ac IS NULL AND ca.children_ac IS NULL THEN NULL::numeric
      ELSE COALESCE(b.own_ac, 0::numeric) + COALESCE(ca.children_ac, 0::numeric)
    END AS total_ac
  FROM base AS b
  LEFT JOIN children_agg AS ca
    ON ca.root_project_id = b.project_id
)
SELECT
  c.project_id,
  c.parent_project_id,
  c.is_subproject,
  c.subprojects_count,
  c.own_contract_value,
  c.own_budget_bac,
  c.own_pv,
  c.own_ev,
  c.own_ac,
  c.children_contract_value,
  c.children_budget_bac,
  c.children_pv,
  c.children_ev,
  c.children_ac,
  c.total_contract_value,
  c.total_budget_bac,
  c.total_pv,
  c.total_ev,
  c.total_ac,
  CASE
    WHEN c.total_ev IS NULL AND c.total_ac IS NULL THEN NULL::numeric
    ELSE round(COALESCE(c.total_ev, 0::numeric) - COALESCE(c.total_ac, 0::numeric), 2)
  END AS cost_variance_cv,
  CASE
    WHEN c.total_ev IS NULL AND c.total_pv IS NULL THEN NULL::numeric
    ELSE round(COALESCE(c.total_ev, 0::numeric) - COALESCE(c.total_pv, 0::numeric), 2)
  END AS schedule_variance_sv,
  CASE
    WHEN c.total_ac IS NOT NULL AND c.total_ac > 0::numeric AND c.total_ev IS NOT NULL
      THEN round(c.total_ev / c.total_ac, 4)
    ELSE NULL::numeric
  END AS cpi,
  CASE
    WHEN c.total_pv IS NOT NULL AND c.total_pv > 0::numeric AND c.total_ev IS NOT NULL
      THEN round(c.total_ev / c.total_pv, 4)
    ELSE NULL::numeric
  END AS spi,
  CASE
    WHEN c.total_budget_bac IS NOT NULL
         AND c.total_ac IS NOT NULL AND c.total_ac > 0::numeric
         AND c.total_ev IS NOT NULL AND c.total_ev > 0::numeric
      THEN round(c.total_budget_bac / (c.total_ev / c.total_ac), 2)
    ELSE NULL::numeric
  END AS eac
FROM combined AS c
WHERE app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement']);

ALTER VIEW public.v_project_evm_rollup SET (security_invoker = true);

REVOKE ALL ON public.v_project_evm_rollup FROM PUBLIC, anon;
GRANT SELECT ON public.v_project_evm_rollup TO authenticated, service_role;

COMMIT;
