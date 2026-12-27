-- ============================================================================
-- Migration: 20261227000003_core_backend_engines.sql
-- Project:   Construction Orbits (كونستراكشن أوربتس)
-- Gate:      G1 — Schema, Constraints, RLS, Triggers & Shared Helpers
-- Notes:     Atomic (all or nothing). Do NOT apply to production or shared DB.
--            Leaves legacy RLS on boq_items, actual_costs, and
--            v_boq_item_control.total_billed_qty untouched.
--            See 20261227000003_core_backend_engines_rollback.sql for rollback.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Shared Private Helpers (app_private)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app_private.riyadh_today()
RETURNS date
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT (now() AT TIME ZONE 'Asia/Riyadh')::date;
$$;

-- Verifies auth.uid() and app_private.current_active_role() against p_allowed_roles.
-- Rejects NULL or unauthorized roles with SQLSTATE 42501.
CREATE OR REPLACE FUNCTION app_private.require_actor_role(
  p_allowed_roles text[],
  OUT actor_id uuid,
  OUT actor_role text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  actor_id := auth.uid();
  IF actor_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: يجب تسجيل الدخول أولاً'
      USING ERRCODE = '42501';
  END IF;

  actor_role := app_private.current_active_role();
  IF actor_role IS NULL OR NOT (actor_role = ANY(p_allowed_roles)) THEN
    RAISE EXCEPTION 'FORBIDDEN: غير مصرح لك بتنفيذ هذا الإجراء'
      USING ERRCODE = '42501';
  END IF;
END;
$$;

-- Writes an immutable audit_logs row in the caller's transaction.
CREATE OR REPLACE FUNCTION app_private.write_audit_log(
  p_table_name text,
  p_record_id uuid,
  p_action text,
  p_actor_id uuid,
  p_actor_role text,
  p_old_data jsonb DEFAULT NULL,
  p_new_data jsonb DEFAULT NULL,
  p_reason text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_final_new jsonb := p_new_data;
BEGIN
  IF v_clean_reason IS NOT NULL THEN
    v_final_new := COALESCE(p_new_data, '{}'::jsonb) || jsonb_build_object('reason', v_clean_reason);
  END IF;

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
    p_table_name,
    p_record_id,
    p_action,
    p_actor_id,
    p_actor_role,
    p_actor_id,
    now(),
    p_old_data,
    v_final_new
  );
END;
$$;

REVOKE ALL ON FUNCTION app_private.riyadh_today() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_private.require_actor_role(text[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_private.write_audit_log(text, uuid, text, uuid, text, jsonb, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.riyadh_today() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_private.require_actor_role(text[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_private.write_audit_log(text, uuid, text, uuid, text, jsonb, jsonb, text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. Decision 1: Stable BOQ Line Key (boq_items.line_uid)
-- ----------------------------------------------------------------------------

-- Pre-flight integrity check: refuse to backfill if NULL or duplicate item_code exists within any version
DO $$
DECLARE
  v_null_count bigint;
  v_dup_count bigint;
BEGIN
  SELECT COUNT(*)
  INTO v_null_count
  FROM public.boq_items
  WHERE item_code IS NULL OR btrim(item_code) = '';

  IF v_null_count > 0 THEN
    RAISE EXCEPTION 'PREFLIGHT_FAILED: Found % row(s) in public.boq_items with NULL or empty item_code. Fix before migrating.', v_null_count
      USING ERRCODE = '23514';
  END IF;

  SELECT COUNT(*)
  INTO v_dup_count
  FROM (
    SELECT project_id, version_number, item_code
    FROM public.boq_items
    GROUP BY project_id, version_number, item_code
    HAVING COUNT(*) > 1
  ) AS dups;

  IF v_dup_count > 0 THEN
    RAISE EXCEPTION 'PREFLIGHT_FAILED: Found % duplicate (project_id, version_number, item_code) group(s) in public.boq_items. Resolve before migrating.', v_dup_count
      USING ERRCODE = '23505';
  END IF;
END
$$;

ALTER TABLE public.boq_items
  ADD COLUMN IF NOT EXISTS line_uid uuid;

-- Backfill existing rows: inherit earliest version's id per (project_id, item_code)
WITH first_line AS (
  SELECT DISTINCT ON (project_id, item_code)
    project_id,
    item_code,
    id AS root_line_uid
  FROM public.boq_items
  ORDER BY project_id, item_code, version_number ASC, id ASC
)
UPDATE public.boq_items AS b
SET line_uid = fl.root_line_uid
FROM first_line AS fl
WHERE b.project_id = fl.project_id
  AND b.item_code = fl.item_code
  AND b.line_uid IS NULL;

ALTER TABLE public.boq_items
  ALTER COLUMN line_uid SET NOT NULL,
  ALTER COLUMN line_uid SET DEFAULT gen_random_uuid();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'boq_items_project_line_uid_version_key'
      AND conrelid = 'public.boq_items'::regclass
  ) THEN
    ALTER TABLE public.boq_items
      ADD CONSTRAINT boq_items_project_line_uid_version_key
      UNIQUE (project_id, line_uid, version_number);
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_boq_items_project_line_uid
  ON public.boq_items (project_id, line_uid);

-- Trigger: always set line_uid server-side on INSERT (concurrent-safe), block UPDATE of line_uid
CREATE OR REPLACE FUNCTION app_private.tg_boq_items_line_uid()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_existing_line_uid uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.project_id IS NULL OR NULLIF(btrim(COALESCE(NEW.item_code, '')), '') IS NULL THEN
      RAISE EXCEPTION 'INVALID_BOQ_KEY: project_id and item_code are required'
        USING ERRCODE = '22023';
    END IF;

    -- Serialize concurrent inserts for the same (project_id, item_code)
    PERFORM pg_advisory_xact_lock(
      hashtextextended('boq_line_uid:' || NEW.project_id::text || ':' || NEW.item_code, 0)
    );

    SELECT b.line_uid
    INTO v_existing_line_uid
    FROM public.boq_items AS b
    WHERE b.project_id = NEW.project_id
      AND b.item_code = NEW.item_code
    ORDER BY b.version_number ASC, b.id ASC
    LIMIT 1;

    -- Ignore any client-supplied line_uid
    NEW.line_uid := COALESCE(v_existing_line_uid, gen_random_uuid());
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.line_uid IS DISTINCT FROM OLD.line_uid THEN
      RAISE EXCEPTION 'IMMUTABLE_LINE_UID: لا يمكن تعديل المعرف المستقر لبند جدول الكميات (line_uid)'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_boq_items_line_uid ON public.boq_items;
CREATE TRIGGER trg_boq_items_line_uid
  BEFORE INSERT OR UPDATE ON public.boq_items
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_boq_items_line_uid();

-- ----------------------------------------------------------------------------
-- 3. Decision 5: Project Financials (Advance Payment Cap)
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.project_financials (
  project_id uuid PRIMARY KEY REFERENCES public.projects(id) ON DELETE RESTRICT,
  advance_payment_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (advance_payment_amount >= 0),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_project_financials_updated_at ON public.project_financials;
CREATE TRIGGER trg_project_financials_updated_at
  BEFORE UPDATE ON public.project_financials
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. Engine 1 Tables: Costing & Profit Protection
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.material_price_catalog (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_code text NOT NULL,
  name_ar text NOT NULL,
  name_en text,
  discipline text NOT NULL,
  unit text NOT NULL,
  unit_price numeric(14,2) NOT NULL CHECK (unit_price >= 0),
  supplier_name text,
  effective_date date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Riyadh')::date,
  is_active boolean NOT NULL DEFAULT true,
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_material_price_catalog_code_date
  ON public.material_price_catalog (item_code, effective_date DESC, updated_at DESC);

DROP TRIGGER IF EXISTS trg_material_price_catalog_updated_at ON public.material_price_catalog;
CREATE TRIGGER trg_material_price_catalog_updated_at
  BEFORE UPDATE ON public.material_price_catalog
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_set_updated_at();

-- Append-only dated rows: only is_active (and updated_by/updated_at) may change; no DELETE
CREATE OR REPLACE FUNCTION app_private.tg_guard_material_price_catalog()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'IMMUTABLE_CATALOG: لا يمكن حذف بنود كتالوج أسعار المواد'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.item_code IS DISTINCT FROM OLD.item_code
       OR NEW.name_ar IS DISTINCT FROM OLD.name_ar
       OR NEW.name_en IS DISTINCT FROM OLD.name_en
       OR NEW.discipline IS DISTINCT FROM OLD.discipline
       OR NEW.unit IS DISTINCT FROM OLD.unit
       OR NEW.unit_price IS DISTINCT FROM OLD.unit_price
       OR NEW.supplier_name IS DISTINCT FROM OLD.supplier_name
       OR NEW.effective_date IS DISTINCT FROM OLD.effective_date THEN
      RAISE EXCEPTION 'IMMUTABLE_CATALOG_PRICE: كتالوج الأسعار للإضافة فقط؛ أضف صفاً بتاريخ جديد بدلاً من تعديل السعر التاريخي'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_material_price_catalog ON public.material_price_catalog;
CREATE TRIGGER trg_guard_material_price_catalog
  BEFORE UPDATE OR DELETE ON public.material_price_catalog
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_guard_material_price_catalog();

CREATE TABLE IF NOT EXISTS public.boq_cost_breakdowns (
  boq_item_id uuid PRIMARY KEY REFERENCES public.boq_items(id) ON DELETE RESTRICT,
  material_unit_cost numeric(14,4) NOT NULL DEFAULT 0 CHECK (material_unit_cost >= 0),
  labor_unit_cost numeric(14,4) NOT NULL DEFAULT 0 CHECK (labor_unit_cost >= 0),
  equipment_unit_cost numeric(14,4) NOT NULL DEFAULT 0 CHECK (equipment_unit_cost >= 0),
  subcontractor_unit_cost numeric(14,4) NOT NULL DEFAULT 0 CHECK (subcontractor_unit_cost >= 0),
  waste_pct numeric(5,2) NOT NULL DEFAULT 0 CHECK (waste_pct >= 0 AND waste_pct <= 100),
  overhead_pct numeric(5,2) NOT NULL DEFAULT 0 CHECK (overhead_pct >= 0 AND overhead_pct <= 100),
  contingency_pct numeric(5,2) NOT NULL DEFAULT 0 CHECK (contingency_pct >= 0 AND contingency_pct <= 100),
  productivity_rate_id uuid REFERENCES public.productivity_rates(id) ON DELETE RESTRICT,
  notes text,
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_boq_cost_breakdowns_updated_at ON public.boq_cost_breakdowns;
CREATE TRIGGER trg_boq_cost_breakdowns_updated_at
  BEFORE UPDATE ON public.boq_cost_breakdowns
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_set_updated_at();

CREATE TABLE IF NOT EXISTS public.boq_cost_materials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  boq_item_id uuid NOT NULL REFERENCES public.boq_items(id) ON DELETE RESTRICT,
  material_price_id uuid NOT NULL REFERENCES public.material_price_catalog(id) ON DELETE RESTRICT,
  qty_per_unit numeric(14,4) NOT NULL CHECK (qty_per_unit > 0),
  unit_price_snapshot numeric(14,2) NOT NULL CHECK (unit_price_snapshot >= 0),
  UNIQUE (boq_item_id, material_price_id)
);

-- ----------------------------------------------------------------------------
-- 5. Engine 2 Tables: IPC Certificates & Line Items
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.ipc_certificates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  ipc_number integer NOT NULL CHECK (ipc_number > 0),
  certificate_type text NOT NULL CHECK (certificate_type IN ('interim', 'final')),
  period_from date NOT NULL,
  period_to date NOT NULL CHECK (period_to >= period_from),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'approved', 'rejected', 'paid')),
  retention_pct numeric(5,2) NOT NULL DEFAULT 10 CHECK (retention_pct >= 0 AND retention_pct <= 20),
  advance_recovery_pct numeric(5,2) NOT NULL DEFAULT 0 CHECK (advance_recovery_pct >= 0 AND advance_recovery_pct <= 50),
  price_reductions numeric(14,2) NOT NULL DEFAULT 0 CHECK (price_reductions >= 0),
  other_withholdings numeric(14,2) NOT NULL DEFAULT 0 CHECK (other_withholdings >= 0),
  vat_pct numeric(5,2) NOT NULL DEFAULT 15 CHECK (vat_pct >= 0 AND vat_pct <= 100),
  gross_amount numeric(14,2) NOT NULL CHECK (gross_amount >= 0),
  retention_amount numeric(14,2) NOT NULL CHECK (retention_amount >= 0),
  advance_recovery_amount numeric(14,2) NOT NULL CHECK (advance_recovery_amount >= 0),
  taxable_amount numeric(14,2) NOT NULL CHECK (taxable_amount >= 0),
  vat_amount numeric(14,2) NOT NULL CHECK (vat_amount >= 0),
  net_payable numeric(14,2) NOT NULL CHECK (net_payable >= 0),
  created_by uuid NOT NULL,
  approved_by uuid,
  approved_at timestamptz,
  paid_by uuid,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, ipc_number)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_ipc_one_open_per_project
  ON public.ipc_certificates (project_id)
  WHERE status IN ('draft', 'submitted');

DROP TRIGGER IF EXISTS trg_ipc_certificates_updated_at ON public.ipc_certificates;
CREATE TRIGGER trg_ipc_certificates_updated_at
  BEFORE UPDATE ON public.ipc_certificates
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_set_updated_at();

CREATE TABLE IF NOT EXISTS public.ipc_line_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ipc_id uuid NOT NULL REFERENCES public.ipc_certificates(id) ON DELETE RESTRICT,
  boq_item_id uuid NOT NULL REFERENCES public.boq_items(id) ON DELETE RESTRICT,
  boq_line_uid uuid NOT NULL,
  prev_cumulative_qty numeric(14,4) NOT NULL CHECK (prev_cumulative_qty >= 0),
  current_qty numeric(14,4) NOT NULL CHECK (current_qty >= 0),
  cumulative_qty numeric(14,4) NOT NULL CHECK (cumulative_qty >= 0),
  contract_unit_price numeric(14,2) NOT NULL CHECK (contract_unit_price >= 0),
  current_amount numeric(14,2) NOT NULL CHECK (current_amount >= 0),
  CHECK (cumulative_qty = prev_cumulative_qty + current_qty),
  UNIQUE (ipc_id, boq_item_id)
);

CREATE INDEX IF NOT EXISTS idx_ipc_line_items_boq_line_uid
  ON public.ipc_line_items (boq_line_uid);

-- Immutability triggers for approved/paid IPC headers & lines
CREATE OR REPLACE FUNCTION app_private.tg_guard_ipc_certificates()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_owner text;
  v_via_rpc boolean := COALESCE(current_setting('app.ipc_rpc', true), '') = '1';
BEGIN
  SELECT r.rolname
  INTO v_owner
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  JOIN pg_roles r ON r.oid = p.proowner
  WHERE n.nspname = 'app_private'
    AND p.proname = 'tg_guard_ipc_certificates'
  LIMIT 1;

  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('approved', 'paid') THEN
      RAISE EXCEPTION 'IMMUTABLE_IPC: لا يمكن حذف مستخلص معتمد أو مدفوع'
        USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'paid' THEN
      RAISE EXCEPTION 'IMMUTABLE_PAID_IPC: المستخلص المدفوع مغلق نهائياً ولا يمكن تعديله'
        USING ERRCODE = '42501';
    END IF;

    IF OLD.status = 'approved' THEN
      -- Only allowed change is approved -> paid via authorized RPC
      IF NEW.status = 'paid'
         AND v_via_rpc
         AND current_user = v_owner
         AND NEW.id IS NOT DISTINCT FROM OLD.id
         AND NEW.project_id IS NOT DISTINCT FROM OLD.project_id
         AND NEW.ipc_number IS NOT DISTINCT FROM OLD.ipc_number
         AND NEW.certificate_type IS NOT DISTINCT FROM OLD.certificate_type
         AND NEW.period_from IS NOT DISTINCT FROM OLD.period_from
         AND NEW.period_to IS NOT DISTINCT FROM OLD.period_to
         AND NEW.retention_pct IS NOT DISTINCT FROM OLD.retention_pct
         AND NEW.advance_recovery_pct IS NOT DISTINCT FROM OLD.advance_recovery_pct
         AND NEW.price_reductions IS NOT DISTINCT FROM OLD.price_reductions
         AND NEW.other_withholdings IS NOT DISTINCT FROM OLD.other_withholdings
         AND NEW.vat_pct IS NOT DISTINCT FROM OLD.vat_pct
         AND NEW.gross_amount IS NOT DISTINCT FROM OLD.gross_amount
         AND NEW.retention_amount IS NOT DISTINCT FROM OLD.retention_amount
         AND NEW.advance_recovery_amount IS NOT DISTINCT FROM OLD.advance_recovery_amount
         AND NEW.taxable_amount IS NOT DISTINCT FROM OLD.taxable_amount
         AND NEW.vat_amount IS NOT DISTINCT FROM OLD.vat_amount
         AND NEW.net_payable IS NOT DISTINCT FROM OLD.net_payable
         AND NEW.created_by IS NOT DISTINCT FROM OLD.created_by
         AND NEW.approved_by IS NOT DISTINCT FROM OLD.approved_by
         AND NEW.approved_at IS NOT DISTINCT FROM OLD.approved_at THEN
        RETURN NEW;
      END IF;

      RAISE EXCEPTION 'IMMUTABLE_APPROVED_IPC: المستخلص المعتمد محمي؛ الانتقال الوحيد المسموح هو إلى paid عبر الإجراء المعتمد'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_ipc_certificates ON public.ipc_certificates;
CREATE TRIGGER trg_guard_ipc_certificates
  BEFORE UPDATE OR DELETE ON public.ipc_certificates
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_guard_ipc_certificates();

CREATE OR REPLACE FUNCTION app_private.tg_guard_ipc_line_items()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_parent_status text;
  v_ipc_id uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.ipc_id ELSE NEW.ipc_id END;
BEGIN
  SELECT c.status
  INTO v_parent_status
  FROM public.ipc_certificates AS c
  WHERE c.id = v_ipc_id;

  IF v_parent_status IN ('approved', 'paid') THEN
    RAISE EXCEPTION 'IMMUTABLE_IPC_LINES: لا يمكن تعديل أو حذف بنود مستخلص معتمد أو مدفوع'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_ipc_line_items ON public.ipc_line_items;
CREATE TRIGGER trg_guard_ipc_line_items
  BEFORE UPDATE OR DELETE ON public.ipc_line_items
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_guard_ipc_line_items();

-- ----------------------------------------------------------------------------
-- 6. Decision 2: Block New BOQ Version When Downstream Records Exist
--    Enforced by trigger (including direct inserts); VOs stay in latest version.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app_private.tg_boq_items_block_new_version()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_max_version integer;
  v_has_activities boolean := false;
  v_has_daily_logs boolean := false;
  v_has_actual_costs boolean := false;
  v_has_ipcs boolean := false;
  v_has_vos boolean := false;
BEGIN
  SELECT MAX(b.version_number)
  INTO v_max_version
  FROM public.boq_items AS b
  WHERE b.project_id = NEW.project_id;

  -- Only fire when creating a strictly newer BOQ version on a project that already has a BOQ
  IF v_max_version IS NULL OR NEW.version_number <= v_max_version THEN
    RETURN NEW;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.project_activities AS pa
    JOIN public.boq_items AS b ON b.id = pa.boq_item_id
    WHERE b.project_id = NEW.project_id
  ) INTO v_has_activities;

  SELECT EXISTS (
    SELECT 1
    FROM public.site_daily_logs AS sdl
    WHERE sdl.project_id = NEW.project_id
       OR sdl.boq_item_id IN (SELECT b.id FROM public.boq_items AS b WHERE b.project_id = NEW.project_id)
  ) INTO v_has_daily_logs;

  SELECT EXISTS (
    SELECT 1
    FROM public.actual_costs AS ac
    JOIN public.boq_items AS b ON b.id = ac.boq_item_id
    WHERE b.project_id = NEW.project_id
  ) INTO v_has_actual_costs;

  SELECT EXISTS (
    SELECT 1
    FROM public.ipc_certificates AS ic
    WHERE ic.project_id = NEW.project_id
  ) INTO v_has_ipcs;

  SELECT EXISTS (
    SELECT 1
    FROM public.change_orders AS co
    WHERE co.project_id = NEW.project_id
  ) INTO v_has_vos;

  IF v_has_activities OR v_has_daily_logs OR v_has_actual_costs OR v_has_ipcs OR v_has_vos THEN
    RAISE EXCEPTION 'NEW_VERSION_BLOCKED: لا يمكن إنشاء إصدار جديد لجدول الكميات لوجود سجلات مرتبطة (أنشطة: %, يوميات: %, تكاليف: %, مستخلصات: %, أوامر تغيير: %)',
      v_has_activities, v_has_daily_logs, v_has_actual_costs, v_has_ipcs, v_has_vos
      USING ERRCODE = '23503';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_boq_items_block_new_version ON public.boq_items;
CREATE TRIGGER trg_boq_items_block_new_version
  BEFORE INSERT ON public.boq_items
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_boq_items_block_new_version();

-- ----------------------------------------------------------------------------
-- 7. Decision 3: Close VO Approval Bypass (GUC + RPC Owner Check + Immutability)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app_private.tg_guard_change_orders()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_owner text;
  v_via_rpc boolean := COALESCE(current_setting('app.vo_approval_rpc', true), '') = '1';
BEGIN
  SELECT r.rolname
  INTO v_owner
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  JOIN pg_roles r ON r.oid = p.proowner
  WHERE n.nspname = 'app_private'
    AND p.proname = 'tg_guard_change_orders'
  LIMIT 1;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status::text = 'approved' AND NOT (v_via_rpc AND current_user = v_owner) THEN
      RAISE EXCEPTION 'FORBIDDEN_DIRECT_VO_APPROVAL: لا يمكن إدراج أمر تغيير معتمد مباشرة؛ استخدم إجراء الاعتماد المعتمد'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.status::text = 'approved' THEN
      RAISE EXCEPTION 'IMMUTABLE_APPROVED_VO: أمر التغيير المعتمد مغلق ولا يمكن تعديله'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.status::text = 'approved' AND NOT (v_via_rpc AND current_user = v_owner) THEN
      RAISE EXCEPTION 'FORBIDDEN_DIRECT_VO_APPROVAL: اعتماد أمر التغيير مسموح فقط عبر approve_change_order'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF OLD.status::text = 'approved' THEN
      RAISE EXCEPTION 'IMMUTABLE_APPROVED_VO: لا يمكن حذف أمر تغيير معتمد'
        USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.tg_guard_change_orders_truncate()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.change_orders WHERE status::text = 'approved') THEN
    RAISE EXCEPTION 'IMMUTABLE_APPROVED_VO: لا يمكن إفراغ جدول أوامر التغيير لوجود أوامر معتمدة'
      USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_change_orders ON public.change_orders;
CREATE TRIGGER trg_guard_change_orders
  BEFORE INSERT OR UPDATE OR DELETE ON public.change_orders
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_guard_change_orders();

DROP TRIGGER IF EXISTS trg_guard_change_orders_truncate ON public.change_orders;
CREATE TRIGGER trg_guard_change_orders_truncate
  BEFORE TRUNCATE ON public.change_orders
  FOR EACH STATEMENT
  EXECUTE FUNCTION app_private.tg_guard_change_orders_truncate();

-- ----------------------------------------------------------------------------
-- 8. Additive Columns on Existing Tables (Engine 3 Prep)
-- ----------------------------------------------------------------------------

ALTER TABLE public.project_activities
  ADD COLUMN IF NOT EXISTS productivity_rate_id uuid REFERENCES public.productivity_rates(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS planned_man_hours numeric(12,2);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'project_activities_planned_man_hours_chk'
      AND conrelid = 'public.project_activities'::regclass
  ) THEN
    ALTER TABLE public.project_activities
      ADD CONSTRAINT project_activities_planned_man_hours_chk
      CHECK (planned_man_hours IS NULL OR planned_man_hours >= 0);
  END IF;
END
$$;

ALTER TABLE public.procurement_items
  ADD COLUMN IF NOT EXISTS lead_time_days integer,
  ADD COLUMN IF NOT EXISTS required_on_site_date date;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'procurement_items_lead_time_days_chk'
      AND conrelid = 'public.procurement_items'::regclass
  ) THEN
    ALTER TABLE public.procurement_items
      ADD CONSTRAINT procurement_items_lead_time_days_chk
      CHECK (lead_time_days IS NULL OR lead_time_days >= 0);
  END IF;
END
$$;

-- ----------------------------------------------------------------------------
-- 9. Decision 4: RLS & Privilege Hardening on All New Tables (RPC-Only Writes)
-- ----------------------------------------------------------------------------

DO $$
DECLARE
  v_tbl text;
  v_new_tables text[] := ARRAY[
    'project_financials',
    'material_price_catalog',
    'boq_cost_breakdowns',
    'boq_cost_materials',
    'ipc_certificates',
    'ipc_line_items'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_new_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon', v_tbl);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.%I FROM authenticated', v_tbl);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', v_tbl);
  END LOOP;
END
$$;

-- material_price_catalog: admin, pm, tech_office, finance, procurement
DROP POLICY IF EXISTS coc_material_price_catalog_select ON public.material_price_catalog;
CREATE POLICY coc_material_price_catalog_select
  ON public.material_price_catalog
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
  );

-- All other new tables: admin, pm, tech_office, finance ONLY
DROP POLICY IF EXISTS coc_project_financials_select ON public.project_financials;
CREATE POLICY coc_project_financials_select
  ON public.project_financials
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance'])
  );

DROP POLICY IF EXISTS coc_boq_cost_breakdowns_select ON public.boq_cost_breakdowns;
CREATE POLICY coc_boq_cost_breakdowns_select
  ON public.boq_cost_breakdowns
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance'])
  );

DROP POLICY IF EXISTS coc_boq_cost_materials_select ON public.boq_cost_materials;
CREATE POLICY coc_boq_cost_materials_select
  ON public.boq_cost_materials
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance'])
  );

DROP POLICY IF EXISTS coc_ipc_certificates_select ON public.ipc_certificates;
CREATE POLICY coc_ipc_certificates_select
  ON public.ipc_certificates
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance'])
  );

DROP POLICY IF EXISTS coc_ipc_line_items_select ON public.ipc_line_items;
CREATE POLICY coc_ipc_line_items_select
  ON public.ipc_line_items
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance'])
  );

-- ============================================================================
-- G2: ENGINE 1 — COSTING & PROFIT PROTECTION
-- ============================================================================

-- 10. RPC: add_material_catalog_price (admin, procurement, tech_office)
--     Append-only dated rows; never overwrites historical prices.
CREATE OR REPLACE FUNCTION public.add_material_catalog_price(
  p_item_code text,
  p_name_ar text,
  p_discipline text,
  p_unit text,
  p_unit_price numeric,
  p_name_en text DEFAULT NULL,
  p_supplier_name text DEFAULT NULL,
  p_effective_date date DEFAULT NULL,
  p_deactivate_previous boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_item_code text := NULLIF(btrim(COALESCE(p_item_code, '')), '');
  v_name_ar text := NULLIF(btrim(COALESCE(p_name_ar, '')), '');
  v_name_en text := NULLIF(btrim(COALESCE(p_name_en, '')), '');
  v_discipline text := NULLIF(btrim(COALESCE(p_discipline, '')), '');
  v_unit text := NULLIF(btrim(COALESCE(p_unit, '')), '');
  v_supplier text := NULLIF(btrim(COALESCE(p_supplier_name, '')), '');
  v_eff_date date := COALESCE(p_effective_date, app_private.riyadh_today());
  v_price numeric(14,2);
  v_new_row public.material_price_catalog%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'procurement', 'tech_office']);

  IF v_item_code IS NULL OR v_name_ar IS NULL OR v_discipline IS NULL OR v_unit IS NULL THEN
    RAISE EXCEPTION 'INVALID_CATALOG_INPUT: كود المادة والاسم والتخصص والوحدة مطلوبة'
      USING ERRCODE = '22023';
  END IF;

  IF p_unit_price IS NULL OR p_unit_price < 0 THEN
    RAISE EXCEPTION 'INVALID_UNIT_PRICE: سعر الوحدة يجب أن يكون صفراً أو أكثر'
      USING ERRCODE = '23514';
  END IF;

  v_price := round(p_unit_price, 2);

  IF COALESCE(p_deactivate_previous, true) THEN
    UPDATE public.material_price_catalog
    SET
      is_active = false,
      updated_by = v_actor.actor_id
    WHERE item_code = v_item_code
      AND is_active = true;
  END IF;

  INSERT INTO public.material_price_catalog (
    item_code,
    name_ar,
    name_en,
    discipline,
    unit,
    unit_price,
    supplier_name,
    effective_date,
    is_active,
    updated_by
  ) VALUES (
    v_item_code,
    v_name_ar,
    v_name_en,
    v_discipline,
    v_unit,
    v_price,
    v_supplier,
    v_eff_date,
    true,
    v_actor.actor_id
  )
  RETURNING * INTO v_new_row;

  PERFORM app_private.write_audit_log(
    'material_price_catalog',
    v_new_row.id,
    'material_catalog_price_added',
    v_actor.actor_id,
    v_actor.actor_role,
    NULL,
    to_jsonb(v_new_row),
    NULL
  );

  RETURN to_jsonb(v_new_row);
END;
$$;

REVOKE ALL ON FUNCTION public.add_material_catalog_price(text, text, text, text, numeric, text, text, date, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_material_catalog_price(text, text, text, text, numeric, text, text, date, boolean) TO authenticated, service_role;

-- 11. RPC: upsert_boq_cost_breakdown (admin, pm, tech_office)
--     Locks BOQ row FOR UPDATE, computes material cost from snapshots (or manual),
--     applies waste on materials + additive overhead/contingency, updates
--     boq_items.budget_unit_cost atomically, and writes audit_logs.
CREATE OR REPLACE FUNCTION public.upsert_boq_cost_breakdown(
  p_boq_item_id uuid,
  p_material_unit_cost numeric DEFAULT 0,
  p_labor_unit_cost numeric DEFAULT 0,
  p_equipment_unit_cost numeric DEFAULT 0,
  p_subcontractor_unit_cost numeric DEFAULT 0,
  p_waste_pct numeric DEFAULT 0,
  p_overhead_pct numeric DEFAULT 0,
  p_contingency_pct numeric DEFAULT 0,
  p_productivity_rate_id uuid DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_materials jsonb DEFAULT NULL,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_boq public.boq_items%ROWTYPE;
  v_latest_version integer;
  v_old_breakdown public.boq_cost_breakdowns%ROWTYPE;
  v_has_old_breakdown boolean := false;
  v_new_breakdown public.boq_cost_breakdowns%ROWTYPE;
  v_has_financial_history boolean := false;
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_clean_notes text := NULLIF(btrim(COALESCE(p_notes, '')), '');
  v_mat_elem jsonb;
  v_mat_price_id uuid;
  v_qty_per_unit numeric;
  v_cat_price numeric(14,2);
  v_material_cost numeric(14,4) := 0;
  v_labor_cost numeric(14,4) := COALESCE(p_labor_unit_cost, 0);
  v_equip_cost numeric(14,4) := COALESCE(p_equipment_unit_cost, 0);
  v_sub_cost numeric(14,4) := COALESCE(p_subcontractor_unit_cost, 0);
  v_waste numeric(5,2) := COALESCE(p_waste_pct, 0);
  v_overhead numeric(5,2) := COALESCE(p_overhead_pct, 0);
  v_contingency numeric(5,2) := COALESCE(p_contingency_pct, 0);
  v_direct_cost numeric;
  v_budget_unit_cost numeric;
  v_rate_exists boolean;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  IF p_boq_item_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_BOQ_ITEM_ID: معرف بند جدول الكميات مطلوب'
      USING ERRCODE = '22023';
  END IF;

  -- Lock the BOQ item row exclusively
  SELECT *
  INTO v_boq
  FROM public.boq_items
  WHERE id = p_boq_item_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: بند جدول الكميات غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  SELECT MAX(b.version_number)
  INTO v_latest_version
  FROM public.boq_items AS b
  WHERE b.project_id = v_boq.project_id;

  IF v_boq.version_number IS DISTINCT FROM v_latest_version THEN
    RAISE EXCEPTION 'STALE_BOQ_VERSION: لا يمكن تسعير تكلفة بند من إصدار قديم لجدول الكميات'
      USING ERRCODE = '23514';
  END IF;

  -- Validate non-negative costs and 0..100 percentages
  IF v_labor_cost < 0 OR v_equip_cost < 0 OR v_sub_cost < 0 OR COALESCE(p_material_unit_cost, 0) < 0 THEN
    RAISE EXCEPTION 'INVALID_COST: التكاليف يجب أن تكون صفراً أو أكثر'
      USING ERRCODE = '23514';
  END IF;

  IF v_waste < 0 OR v_waste > 100 OR v_overhead < 0 OR v_overhead > 100 OR v_contingency < 0 OR v_contingency > 100 THEN
    RAISE EXCEPTION 'INVALID_PERCENTAGE: النسب المئوية يجب أن تكون بين 0 و 100'
      USING ERRCODE = '23514';
  END IF;

  IF p_productivity_rate_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.productivity_rates pr WHERE pr.id = p_productivity_rate_id
    ) INTO v_rate_exists;

    IF NOT v_rate_exists THEN
      RAISE EXCEPTION 'INVALID_PRODUCTIVITY_RATE: معدل الإنتاجية المحدد غير موجود'
        USING ERRCODE = '23503';
    END IF;
  END IF;

  -- Require reason once the project has actual costs or approved/paid IPCs
  SELECT (
    EXISTS (SELECT 1 FROM public.actual_costs ac WHERE ac.project_id = v_boq.project_id)
    OR EXISTS (SELECT 1 FROM public.ipc_certificates ic WHERE ic.project_id = v_boq.project_id AND ic.status IN ('approved', 'paid'))
  ) INTO v_has_financial_history;

  IF v_has_financial_history AND v_clean_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED: يجب ذكر سبب تعديل الميزانية بعد وجود تكاليف فعلية أو مستخلصات معتمدة'
      USING ERRCODE = '22023';
  END IF;

  -- Capture old breakdown for audit
  SELECT * INTO v_old_breakdown
  FROM public.boq_cost_breakdowns
  WHERE boq_item_id = p_boq_item_id;
  v_has_old_breakdown := FOUND;

  -- Replace material links if p_materials array is provided and non-empty
  DELETE FROM public.boq_cost_materials WHERE boq_item_id = p_boq_item_id;

  IF p_materials IS NOT NULL AND jsonb_typeof(p_materials) = 'array' AND jsonb_array_length(p_materials) > 0 THEN
    FOR v_mat_elem IN SELECT elem FROM jsonb_array_elements(p_materials) AS elem LOOP
      v_mat_price_id := NULLIF(btrim(COALESCE(v_mat_elem->>'material_price_id', '')), '')::uuid;
      v_qty_per_unit := (v_mat_elem->>'qty_per_unit')::numeric;

      IF v_mat_price_id IS NULL OR v_qty_per_unit IS NULL OR v_qty_per_unit <= 0 THEN
        RAISE EXCEPTION 'INVALID_MATERIAL_LINK: معرف سعر المادة وكمية الوحدة (> 0) مطلوبان'
          USING ERRCODE = '22023';
      END IF;

      SELECT mpc.unit_price
      INTO v_cat_price
      FROM public.material_price_catalog AS mpc
      WHERE mpc.id = v_mat_price_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'MATERIAL_PRICE_NOT_FOUND: سعر المادة المحدد غير موجود في الكتالوج'
          USING ERRCODE = 'P0002';
      END IF;

      INSERT INTO public.boq_cost_materials (
        boq_item_id,
        material_price_id,
        qty_per_unit,
        unit_price_snapshot
      ) VALUES (
        p_boq_item_id,
        v_mat_price_id,
        v_qty_per_unit,
        v_cat_price
      );

      v_material_cost := v_material_cost + (v_qty_per_unit * v_cat_price);
    END LOOP;
  ELSE
    v_material_cost := COALESCE(p_material_unit_cost, 0);
  END IF;

  -- Formula: waste applies to materials only; overhead + contingency are additive; round once at the end
  v_direct_cost := (v_material_cost * (1::numeric + v_waste / 100::numeric))
                 + v_labor_cost
                 + v_equip_cost
                 + v_sub_cost;

  v_budget_unit_cost := round(
    v_direct_cost * (1::numeric + (v_overhead + v_contingency) / 100::numeric),
    2
  );

  INSERT INTO public.boq_cost_breakdowns (
    boq_item_id,
    material_unit_cost,
    labor_unit_cost,
    equipment_unit_cost,
    subcontractor_unit_cost,
    waste_pct,
    overhead_pct,
    contingency_pct,
    productivity_rate_id,
    notes,
    updated_by
  ) VALUES (
    p_boq_item_id,
    round(v_material_cost, 4),
    v_labor_cost,
    v_equip_cost,
    v_sub_cost,
    v_waste,
    v_overhead,
    v_contingency,
    p_productivity_rate_id,
    v_clean_notes,
    v_actor.actor_id
  )
  ON CONFLICT (boq_item_id) DO UPDATE SET
    material_unit_cost = EXCLUDED.material_unit_cost,
    labor_unit_cost = EXCLUDED.labor_unit_cost,
    equipment_unit_cost = EXCLUDED.equipment_unit_cost,
    subcontractor_unit_cost = EXCLUDED.subcontractor_unit_cost,
    waste_pct = EXCLUDED.waste_pct,
    overhead_pct = EXCLUDED.overhead_pct,
    contingency_pct = EXCLUDED.contingency_pct,
    productivity_rate_id = EXCLUDED.productivity_rate_id,
    notes = EXCLUDED.notes,
    updated_by = EXCLUDED.updated_by
  RETURNING * INTO v_new_breakdown;

  UPDATE public.boq_items
  SET budget_unit_cost = v_budget_unit_cost
  WHERE id = p_boq_item_id;

  PERFORM app_private.write_audit_log(
    'boq_cost_breakdowns',
    p_boq_item_id,
    'boq_cost_breakdown_upserted',
    v_actor.actor_id,
    v_actor.actor_role,
    CASE WHEN v_has_old_breakdown THEN to_jsonb(v_old_breakdown) || jsonb_build_object('budget_unit_cost', v_boq.budget_unit_cost) ELSE NULL END,
    to_jsonb(v_new_breakdown) || jsonb_build_object('budget_unit_cost', v_budget_unit_cost),
    v_clean_reason
  );

  RETURN jsonb_build_object(
    'boq_item_id', p_boq_item_id,
    'material_unit_cost', v_new_breakdown.material_unit_cost,
    'budget_unit_cost', v_budget_unit_cost
  );
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_boq_cost_breakdown(uuid, numeric, numeric, numeric, numeric, numeric, numeric, numeric, uuid, text, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_boq_cost_breakdown(uuid, numeric, numeric, numeric, numeric, numeric, numeric, numeric, uuid, text, jsonb, text) TO authenticated, service_role;

-- 12. View: v_boq_margin_and_risk_alerts
--     security_invoker = true + explicit role filter (admin, pm, tech_office, finance).
CREATE OR REPLACE VIEW public.v_boq_margin_and_risk_alerts
WITH (security_invoker = true) AS
SELECT
  c.boq_item_id,
  c.project_id,
  b.line_uid,
  c.item_code,
  c.title,
  c.unit,
  c.contract_qty,
  b.contract_unit_price,
  c.contract_total,
  b.budget_unit_cost,
  c.bac,
  c.total_executed_qty,
  c.earned_value_ev,
  c.actual_cost_ac,
  (b.budget_unit_cost = 0::numeric) AS is_unbudgeted,
  (b.budget_unit_cost > 0::numeric AND b.budget_unit_cost > b.contract_unit_price) AS is_loss_item,
  CASE
    WHEN b.budget_unit_cost = 0::numeric THEN NULL::numeric
    ELSE round(c.contract_total - c.bac, 2)
  END AS projected_margin_sar,
  CASE
    WHEN b.budget_unit_cost = 0::numeric THEN NULL::numeric
    ELSE round(((c.contract_total - c.bac) / NULLIF(c.contract_total, 0::numeric)) * 100::numeric, 2)
  END AS projected_margin_pct,
  (c.total_executed_qty > c.contract_qty) AS is_qty_overrun,
  (b.budget_unit_cost > 0::numeric AND c.actual_cost_ac > c.earned_value_ev) AS is_cost_overrun,
  EXISTS (
    SELECT 1
    FROM public.boq_cost_materials AS bcm
    JOIN public.material_price_catalog AS snap
      ON snap.id = bcm.material_price_id
    CROSS JOIN LATERAL (
      SELECT cur.unit_price
      FROM public.material_price_catalog AS cur
      WHERE cur.item_code = snap.item_code
        AND cur.is_active = true
      ORDER BY cur.effective_date DESC, cur.updated_at DESC
      LIMIT 1
    ) AS latest_cat
    WHERE bcm.boq_item_id = b.id
      AND latest_cat.unit_price IS DISTINCT FROM bcm.unit_price_snapshot
  ) AS is_price_drift
FROM public.v_boq_item_control AS c
JOIN public.boq_items AS b
  ON b.id = c.boq_item_id
WHERE app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance']);

ALTER VIEW public.v_boq_margin_and_risk_alerts SET (security_invoker = true);

REVOKE ALL ON public.v_boq_margin_and_risk_alerts FROM PUBLIC, anon;
GRANT SELECT ON public.v_boq_margin_and_risk_alerts TO authenticated, service_role;

-- ============================================================================
-- G3: ENGINE 2 — VARIATION ORDERS (VOs) & IPCs
-- ============================================================================

-- Additive VO tracking columns on public.boq_items (idempotent)
ALTER TABLE public.boq_items
  ADD COLUMN IF NOT EXISTS is_change_order boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS change_order_id uuid REFERENCES public.change_orders(id) ON DELETE RESTRICT;

-- 13. RPC: approve_change_order (admin, pm)
--     Allowed only from pending_approval or submitted.
--     Lock order: projects FOR UPDATE -> change_orders FOR UPDATE.
--     Enforces chk_co_creator_not_approver (applies to admin too).
--     Prevents omitting/reducing contract_qty below already billed qty.
CREATE OR REPLACE FUNCTION public.approve_change_order(
  p_change_order_id uuid,
  p_items jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_project_id uuid;
  v_old_co public.change_orders%ROWTYPE;
  v_new_co public.change_orders%ROWTYPE;
  v_latest_version integer;
  v_elem jsonb;
  v_boq_item_id uuid;
  v_item_code text;
  v_existing_boq public.boq_items%ROWTYPE;
  v_has_existing boolean;
  v_new_qty numeric;
  v_new_price numeric;
  v_billed_qty numeric;
  v_title text;
  v_description text;
  v_unit text;
  v_discipline text;
  v_specialty public.mep_specialty;
  v_affected_count integer := 0;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm']);

  IF p_change_order_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_CHANGE_ORDER_ID: معرف أمر التغيير مطلوب'
      USING ERRCODE = '22023';
  END IF;

  SELECT co.project_id
  INTO v_project_id
  FROM public.change_orders AS co
  WHERE co.id = p_change_order_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: أمر التغيير غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  -- Lock order: project first, then change_order
  PERFORM 1 FROM public.projects AS p WHERE p.id = v_project_id FOR UPDATE;

  SELECT *
  INTO v_old_co
  FROM public.change_orders AS co
  WHERE co.id = p_change_order_id
  FOR UPDATE;

  IF v_old_co.status::text NOT IN ('pending_approval', 'submitted') THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن اعتماد أمر التغيير إلا من حالة pending_approval أو submitted (الحالة الحالية: %)', v_old_co.status::text
      USING ERRCODE = '23514';
  END IF;

  -- Respect chk_co_creator_not_approver (applies to admin too)
  IF v_old_co.created_by IS NOT NULL AND v_old_co.created_by = v_actor.actor_id THEN
    RAISE EXCEPTION 'SELF_APPROVAL_FORBIDDEN: لا يمكن لمنشئ أمر التغيير اعتماده'
      USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(MAX(b.version_number), 1)
  INTO v_latest_version
  FROM public.boq_items AS b
  WHERE b.project_id = v_project_id;

  IF p_items IS NOT NULL AND jsonb_typeof(p_items) = 'array' AND jsonb_array_length(p_items) > 0 THEN
    FOR v_elem IN SELECT elem FROM jsonb_array_elements(p_items) AS elem LOOP
      v_boq_item_id := NULLIF(btrim(COALESCE(v_elem->>'boq_item_id', '')), '')::uuid;
      v_item_code := NULLIF(btrim(COALESCE(v_elem->>'item_code', '')), '');
      v_has_existing := false;

      IF v_boq_item_id IS NOT NULL THEN
        SELECT *
        INTO v_existing_boq
        FROM public.boq_items AS b
        WHERE b.id = v_boq_item_id
          AND b.project_id = v_project_id
          AND b.version_number = v_latest_version
        FOR UPDATE;
        v_has_existing := FOUND;
      ELSIF v_item_code IS NOT NULL THEN
        SELECT *
        INTO v_existing_boq
        FROM public.boq_items AS b
        WHERE b.project_id = v_project_id
          AND b.version_number = v_latest_version
          AND b.item_code = v_item_code
        FOR UPDATE;
        v_has_existing := FOUND;
      END IF;

      IF v_has_existing THEN
        IF v_elem ? 'contract_qty' AND v_elem->>'contract_qty' IS NOT NULL THEN
          v_new_qty := (v_elem->>'contract_qty')::numeric;
        ELSIF v_elem ? 'qty_delta' AND v_elem->>'qty_delta' IS NOT NULL THEN
          v_new_qty := v_existing_boq.contract_qty + (v_elem->>'qty_delta')::numeric;
        ELSE
          v_new_qty := v_existing_boq.contract_qty;
        END IF;

        IF v_new_qty < 0 THEN
          RAISE EXCEPTION 'INVALID_QTY: الكمية الناتجة لأمر التغيير لا يمكن أن تكون سالبة (%)' , v_existing_boq.item_code
            USING ERRCODE = '23514';
        END IF;

        -- Billed qty across approved/paid IPCs by (project_id, boq_line_uid)
        SELECT COALESCE(SUM(ili.current_qty), 0)
        INTO v_billed_qty
        FROM public.ipc_line_items AS ili
        JOIN public.ipc_certificates AS ic ON ic.id = ili.ipc_id
        WHERE ic.project_id = v_project_id
          AND ic.status IN ('approved', 'paid')
          AND ili.boq_line_uid = v_existing_boq.line_uid;

        IF v_new_qty < v_billed_qty THEN
          RAISE EXCEPTION 'OMISSION_BELOW_BILLED: لا يمكن تخفيض كمية البند (%) إلى (%) لأنها أقل من الكمية المفوترة (%)',
            v_existing_boq.item_code, v_new_qty, v_billed_qty
            USING ERRCODE = '23514';
        END IF;

        v_new_price := COALESCE(NULLIF(btrim(COALESCE(v_elem->>'contract_unit_price', '')), '')::numeric, v_existing_boq.contract_unit_price);
        IF v_new_price < 0 THEN
          RAISE EXCEPTION 'INVALID_UNIT_PRICE: سعر الوحدة لا يمكن أن يكون سالباً'
            USING ERRCODE = '23514';
        END IF;

        UPDATE public.boq_items
        SET
          contract_qty = v_new_qty,
          is_zero_qty = (v_new_qty = 0),
          contract_unit_price = v_new_price,
          is_change_order = true,
          change_order_id = p_change_order_id
        WHERE id = v_existing_boq.id;

        v_affected_count := v_affected_count + 1;
      ELSE
        -- New VO line added to latest BOQ version
        IF v_item_code IS NULL THEN
          RAISE EXCEPTION 'MISSING_ITEM_CODE: كود البند مطلوب لإضافة بند أمر تغيير جديد'
            USING ERRCODE = '22023';
        END IF;

        v_new_qty := (v_elem->>'contract_qty')::numeric;
        v_new_price := (v_elem->>'contract_unit_price')::numeric;
        v_unit := NULLIF(btrim(COALESCE(v_elem->>'unit', '')), '');
        v_description := NULLIF(btrim(COALESCE(v_elem->>'description', '')), '');
        v_title := COALESCE(NULLIF(btrim(COALESCE(v_elem->>'title', '')), ''), left(v_description, 160));
        v_description := COALESCE(v_description, v_title);

        IF v_new_qty IS NULL OR v_new_qty < 0 OR v_new_price IS NULL OR v_new_price < 0 OR v_unit IS NULL OR v_title IS NULL THEN
          RAISE EXCEPTION 'INVALID_VO_LINE: بيانات بند أمر التغيير الجديد غير مكتملة أو غير صالحة (%)' , v_item_code
            USING ERRCODE = '22023';
        END IF;

        v_discipline := lower(btrim(COALESCE(NULLIF(v_elem->>'discipline', ''), 'general')));
        v_specialty := CASE v_discipline
          WHEN 'electrical' THEN 'electrical'::public.mep_specialty
          WHEN 'mechanical' THEN 'mechanical'::public.mep_specialty
          WHEN 'plumbing' THEN 'mechanical'::public.mep_specialty
          WHEN 'fire_fighting' THEN 'mechanical'::public.mep_specialty
          WHEN 'low_current' THEN 'low_current'::public.mep_specialty
          ELSE 'other'::public.mep_specialty
        END;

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
          is_zero_qty,
          is_change_order,
          change_order_id
        ) VALUES (
          v_project_id,
          v_item_code,
          v_specialty,
          v_latest_version,
          v_title,
          v_description,
          v_unit,
          v_new_qty,
          v_new_price,
          0::numeric,
          v_discipline,
          (v_new_qty = 0),
          true,
          p_change_order_id
        );

        v_affected_count := v_affected_count + 1;
      END IF;
    END LOOP;
  END IF;

  PERFORM set_config('app.vo_approval_rpc', '1', true);

  UPDATE public.change_orders
  SET
    status = 'approved'::public.approval_status,
    approved_by = v_actor.actor_id,
    approved_at = now()
  WHERE id = p_change_order_id
  RETURNING * INTO v_new_co;

  PERFORM set_config('app.vo_approval_rpc', '', true);

  PERFORM app_private.write_audit_log(
    'change_orders',
    p_change_order_id,
    'change_order_approved',
    v_actor.actor_id,
    v_actor.actor_role,
    to_jsonb(v_old_co),
    to_jsonb(v_new_co) || jsonb_build_object('affected_boq_items', v_affected_count),
    NULL
  );

  RETURN jsonb_build_object(
    'id', v_new_co.id,
    'project_id', v_new_co.project_id,
    'status', v_new_co.status::text,
    'approved_by', v_new_co.approved_by,
    'approved_at', v_new_co.approved_at,
    'affected_boq_items', v_affected_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.approve_change_order(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_change_order(uuid, jsonb) TO authenticated, service_role;

-- 14. RPC: create_draft_ipc (admin, pm, tech_office, finance)
--     Locks project FOR UPDATE, enforces single open IPC, server-generates ipc_number,
--     carries prev_cumulative_qty by (project_id, boq_line_uid), rounds each line then sums,
--     computes ZATCA VAT & retention, and enforces advance payment cap.
CREATE OR REPLACE FUNCTION public.create_draft_ipc(
  p_project_id uuid,
  p_certificate_type text,
  p_period_from date,
  p_period_to date,
  p_lines jsonb,
  p_retention_pct numeric DEFAULT 10,
  p_advance_recovery_pct numeric DEFAULT 0,
  p_price_reductions numeric DEFAULT 0,
  p_other_withholdings numeric DEFAULT 0,
  p_vat_pct numeric DEFAULT 15
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_cert_type text := lower(btrim(COALESCE(p_certificate_type, '')));
  v_ret_pct numeric(5,2) := COALESCE(p_retention_pct, 10);
  v_adv_pct numeric(5,2) := COALESCE(p_advance_recovery_pct, 0);
  v_price_red numeric(14,2) := round(COALESCE(p_price_reductions, 0), 2);
  v_other_wh numeric(14,2) := round(COALESCE(p_other_withholdings, 0), 2);
  v_vat_pct numeric(5,2) := COALESCE(p_vat_pct, 15);
  v_latest_version integer;
  v_next_ipc_num integer;
  v_open_exists boolean;
  v_elem jsonb;
  v_boq_item_id uuid;
  v_current_qty numeric(14,4);
  v_seen_boq_ids uuid[] := ARRAY[]::uuid[];
  v_boq public.boq_items%ROWTYPE;
  v_prev_cum numeric(14,4);
  v_cum_qty numeric(14,4);
  v_consultant_qty numeric(14,4);
  v_line_amount numeric(14,2);
  v_gross_amount numeric(14,2) := 0;
  v_retention_amount numeric(14,2);
  v_adv_recovery_amount numeric(14,2);
  v_taxable_amount numeric(14,2);
  v_vat_amount numeric(14,2);
  v_net_payable numeric(14,2);
  v_advance_cap numeric(14,2);
  v_prior_recovery numeric(14,2);
  v_new_ipc public.ipc_certificates%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office', 'finance']);

  IF p_project_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_PROJECT_ID: معرف المشروع مطلوب'
      USING ERRCODE = '22023';
  END IF;

  IF v_cert_type NOT IN ('interim', 'final') THEN
    RAISE EXCEPTION 'INVALID_CERTIFICATE_TYPE: نوع المستخلص يجب أن يكون interim أو final'
      USING ERRCODE = '23514';
  END IF;

  IF p_period_from IS NULL OR p_period_to IS NULL OR p_period_to < p_period_from THEN
    RAISE EXCEPTION 'INVALID_PERIOD: فترة المستخلص غير صالحة'
      USING ERRCODE = '23514';
  END IF;

  IF v_ret_pct < 0 OR v_ret_pct > 20 OR v_adv_pct < 0 OR v_adv_pct > 50 OR v_vat_pct < 0 OR v_vat_pct > 100 THEN
    RAISE EXCEPTION 'INVALID_PERCENTAGE: نسب الاستقطاع أو الدفعة المقدمة أو الضريبة خارج النطاق المسموح'
      USING ERRCODE = '23514';
  END IF;

  IF v_price_red < 0 OR v_other_wh < 0 THEN
    RAISE EXCEPTION 'INVALID_DEDUCTION: الاستقطاعات يجب أن تكون صفراً أو أكثر'
      USING ERRCODE = '23514';
  END IF;

  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'EMPTY_IPC_LINES: يجب أن يحتوي المستخلص على بند واحد على الأقل'
      USING ERRCODE = '22023';
  END IF;

  -- Lock order: project row FOR UPDATE first
  PERFORM 1 FROM public.projects AS p WHERE p.id = p_project_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROJECT_NOT_FOUND: المشروع غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  -- Only one open (draft or submitted) IPC per project
  SELECT EXISTS (
    SELECT 1
    FROM public.ipc_certificates AS ic
    WHERE ic.project_id = p_project_id
      AND ic.status IN ('draft', 'submitted')
  ) INTO v_open_exists;

  IF v_open_exists THEN
    RAISE EXCEPTION 'OPEN_IPC_EXISTS: يوجد مستخلص مفتوح (مسودة أو مقدم) لهذا المشروع بالفعل'
      USING ERRCODE = '23505';
  END IF;

  SELECT MAX(b.version_number)
  INTO v_latest_version
  FROM public.boq_items AS b
  WHERE b.project_id = p_project_id;

  IF v_latest_version IS NULL THEN
    RAISE EXCEPTION 'NO_BOQ_FOUND: لا يوجد جدول كميات لهذا المشروع'
      USING ERRCODE = 'P0002';
  END IF;

  SELECT COALESCE(MAX(ic.ipc_number), 0) + 1
  INTO v_next_ipc_num
  FROM public.ipc_certificates AS ic
  WHERE ic.project_id = p_project_id;

  -- First pass: validate all lines and compute gross_amount from rounded line amounts
  FOR v_elem IN SELECT elem FROM jsonb_array_elements(p_lines) AS elem LOOP
    v_boq_item_id := NULLIF(btrim(COALESCE(v_elem->>'boq_item_id', '')), '')::uuid;
    v_current_qty := (v_elem->>'current_qty')::numeric;

    IF v_boq_item_id IS NULL OR v_current_qty IS NULL OR v_current_qty < 0 THEN
      RAISE EXCEPTION 'INVALID_IPC_LINE: معرف البند والكمية الحالية (>= 0) مطلوبان'
        USING ERRCODE = '22023';
    END IF;

    IF v_boq_item_id = ANY(v_seen_boq_ids) THEN
      RAISE EXCEPTION 'DUPLICATE_IPC_LINE: لا يمكن تكرار نفس البند داخل المستخلص'
        USING ERRCODE = '23505';
    END IF;
    v_seen_boq_ids := array_append(v_seen_boq_ids, v_boq_item_id);

    SELECT *
    INTO v_boq
    FROM public.boq_items AS b
    WHERE b.id = v_boq_item_id
      AND b.project_id = p_project_id
      AND b.version_number = v_latest_version;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'INVALID_BOQ_ITEM: البند غير موجود في أحدث إصدار لجدول الكميات لهذا المشروع'
        USING ERRCODE = '22023';
    END IF;

    -- Carry over prev_cumulative_qty across BOQ versions via (project_id, boq_line_uid)
    SELECT COALESCE(SUM(ili.current_qty), 0)
    INTO v_prev_cum
    FROM public.ipc_line_items AS ili
    JOIN public.ipc_certificates AS ic ON ic.id = ili.ipc_id
    WHERE ic.project_id = p_project_id
      AND ic.status IN ('approved', 'paid')
      AND ili.boq_line_uid = v_boq.line_uid;

    v_cum_qty := v_prev_cum + v_current_qty;

    -- Consultant approved qty across versions by (project_id, line_uid); COALESCE(..., 0) prevents NULL bypass
    SELECT COALESCE(SUM(sdl.consultant_approved_qty), 0)
    INTO v_consultant_qty
    FROM public.site_daily_logs AS sdl
    JOIN public.boq_items AS b ON b.id = sdl.boq_item_id
    WHERE b.project_id = p_project_id
      AND b.line_uid = v_boq.line_uid
      AND sdl.status = 'approved'::public.approval_status;

    IF v_cum_qty > LEAST(v_boq.contract_qty, COALESCE(v_consultant_qty, 0)) THEN
      RAISE EXCEPTION 'OVER_BILLING: الكمية التراكمية (%) للبند (%) تتجاوز الحد المسموح (الأقل من التعاقدي % ومعتمد الاستشاري %)',
        v_cum_qty, v_boq.item_code, v_boq.contract_qty, COALESCE(v_consultant_qty, 0)
        USING ERRCODE = '23514';
    END IF;

    v_line_amount := round(v_current_qty * v_boq.contract_unit_price, 2);
    v_gross_amount := v_gross_amount + v_line_amount;
  END LOOP;

  -- ZATCA contracting VAT & retention calculations
  v_retention_amount := round(v_gross_amount * v_ret_pct / 100::numeric, 2);
  v_adv_recovery_amount := round(v_gross_amount * v_adv_pct / 100::numeric, 2);
  v_taxable_amount := v_gross_amount - v_adv_recovery_amount - v_price_red;

  IF v_taxable_amount < 0 THEN
    RAISE EXCEPTION 'NEGATIVE_TAXABLE_AMOUNT: الوعاء الضريبي لا يمكن أن يكون سالباً (%)' , v_taxable_amount
      USING ERRCODE = '23514';
  END IF;

  v_vat_amount := round(v_taxable_amount * v_vat_pct / 100::numeric, 2);
  v_net_payable := v_taxable_amount + v_vat_amount - v_retention_amount - v_other_wh;

  IF v_net_payable < 0 THEN
    RAISE EXCEPTION 'NEGATIVE_NET_PAYABLE: صافي المستحق لا يمكن أن يكون سالباً (%)' , v_net_payable
      USING ERRCODE = '23514';
  END IF;

  -- Advance payment cap check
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

  IF v_adv_recovery_amount > 0 AND (v_prior_recovery + v_adv_recovery_amount) > v_advance_cap THEN
    RAISE EXCEPTION 'ADVANCE_CAP_EXCEEDED: إجمالي استرداد الدفعة المقدمة (%) يتجاوز سقف الدفعة المقدمة للمشروع (%)',
      (v_prior_recovery + v_adv_recovery_amount), v_advance_cap
      USING ERRCODE = '23514';
  END IF;

  INSERT INTO public.ipc_certificates (
    project_id,
    ipc_number,
    certificate_type,
    period_from,
    period_to,
    status,
    retention_pct,
    advance_recovery_pct,
    price_reductions,
    other_withholdings,
    vat_pct,
    gross_amount,
    retention_amount,
    advance_recovery_amount,
    taxable_amount,
    vat_amount,
    net_payable,
    created_by
  ) VALUES (
    p_project_id,
    v_next_ipc_num,
    v_cert_type,
    p_period_from,
    p_period_to,
    'draft',
    v_ret_pct,
    v_adv_pct,
    v_price_red,
    v_other_wh,
    v_vat_pct,
    v_gross_amount,
    v_retention_amount,
    v_adv_recovery_amount,
    v_taxable_amount,
    v_vat_amount,
    v_net_payable,
    v_actor.actor_id
  )
  RETURNING * INTO v_new_ipc;

  -- Second pass: insert validated line items
  FOR v_elem IN SELECT elem FROM jsonb_array_elements(p_lines) AS elem LOOP
    v_boq_item_id := (v_elem->>'boq_item_id')::uuid;
    v_current_qty := (v_elem->>'current_qty')::numeric;

    SELECT * INTO v_boq FROM public.boq_items WHERE id = v_boq_item_id;

    SELECT COALESCE(SUM(ili.current_qty), 0)
    INTO v_prev_cum
    FROM public.ipc_line_items AS ili
    JOIN public.ipc_certificates AS ic ON ic.id = ili.ipc_id
    WHERE ic.project_id = p_project_id
      AND ic.status IN ('approved', 'paid')
      AND ili.boq_line_uid = v_boq.line_uid;

    INSERT INTO public.ipc_line_items (
      ipc_id,
      boq_item_id,
      boq_line_uid,
      prev_cumulative_qty,
      current_qty,
      cumulative_qty,
      contract_unit_price,
      current_amount
    ) VALUES (
      v_new_ipc.id,
      v_boq.id,
      v_boq.line_uid,
      v_prev_cum,
      v_current_qty,
      v_prev_cum + v_current_qty,
      v_boq.contract_unit_price,
      round(v_current_qty * v_boq.contract_unit_price, 2)
    );
  END LOOP;

  PERFORM app_private.write_audit_log(
    'ipc_certificates',
    v_new_ipc.id,
    'ipc_draft_created',
    v_actor.actor_id,
    v_actor.actor_role,
    NULL,
    to_jsonb(v_new_ipc),
    NULL
  );

  RETURN to_jsonb(v_new_ipc);
END;
$$;

REVOKE ALL ON FUNCTION public.create_draft_ipc(uuid, text, date, date, jsonb, numeric, numeric, numeric, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_draft_ipc(uuid, text, date, date, jsonb, numeric, numeric, numeric, numeric, numeric) TO authenticated, service_role;

-- 15. RPC: transition_ipc_status
--     Role-gated state machine; maker-checker for non-admin on approval;
--     re-validates qty limits & advance cap at approval; locks project then IPC.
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

  -- Authenticate & verify active role first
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

  -- Lock order: project first, then IPC
  PERFORM 1 FROM public.projects AS p WHERE p.id = v_project_id FOR UPDATE;

  SELECT *
  INTO v_old_ipc
  FROM public.ipc_certificates AS ic
  WHERE ic.id = p_ipc_id
  FOR UPDATE;

  -- Validate transition & required roles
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
    -- Maker-checker: enforced for non-admin, exempted for admin
    IF v_actor.actor_role <> 'admin' AND v_old_ipc.created_by = v_actor.actor_id THEN
      RAISE EXCEPTION 'SELF_APPROVAL_FORBIDDEN: لا يمكن لغير مدير النظام اعتماد مستخلص قام بإنشائه بنفسه'
        USING ERRCODE = '42501';
    END IF;

    -- Re-validate quantity limits against current latest BOQ & approved daily logs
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

    -- Re-validate advance payment cap
    SELECT COALESCE(pf.advance_payment_amount, 0)
    INTO v_advance_cap
    FROM public.project_financials AS pf
    WHERE pf.project_id = v_project_id;
    v_advance_cap := COALESCE(v_advance_cap, 0);

    SELECT COALESCE(SUM(ic.advance_recovery_amount), 0)
    INTO v_prior_recovery
    FROM public.ipc_certificates AS ic
    WHERE ic.project_id = v_project_id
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

-- ============================================================================
-- G4: ENGINE 3 — PROJECTS, ACTIVITIES & PROCUREMENT
-- ============================================================================

-- 16. RPC: create_project_with_client (admin, pm, tech_office)
--     XOR between p_client_id and new client details. Atomic. Returns project_id.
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

  -- Respect project_financials access: only financial-authorized roles may set non-zero advance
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
    -- Advisory locks on VAT / CR to prevent concurrent duplicate client creation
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
    status
  ) VALUES (
    v_resolved_client_id,
    v_proj_code,
    v_proj_name,
    v_location,
    p_baseline_start_date,
    p_baseline_end_date,
    v_status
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

REVOKE ALL ON FUNCTION public.create_project_with_client(text, text, text, date, date, text, numeric, uuid, text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_project_with_client(text, text, text, date, date, text, numeric, uuid, text, text, text, text, text, text) TO authenticated, service_role;

-- 17. RPC: upsert_project_activity (admin, pm, tech_office)
--     Full replacement semantics; computes planned_man_hours = ROUND((planned_qty / daily_rate_per_worker) * 8, 2).
CREATE OR REPLACE FUNCTION public.upsert_project_activity(
  p_project_id uuid,
  p_activity_code text,
  p_activity_name text,
  p_id uuid DEFAULT NULL,
  p_boq_item_id uuid DEFAULT NULL,
  p_wbs_code text DEFAULT NULL,
  p_floor_zone text DEFAULT NULL,
  p_discipline text DEFAULT 'general',
  p_boq_weight_pct numeric DEFAULT NULL,
  p_unit text DEFAULT NULL,
  p_planned_qty numeric DEFAULT NULL,
  p_planned_cost numeric DEFAULT NULL,
  p_duration_days integer DEFAULT NULL,
  p_planned_start date DEFAULT NULL,
  p_planned_finish date DEFAULT NULL,
  p_actual_progress_pct numeric DEFAULT NULL,
  p_status text DEFAULT 'not_started',
  p_productivity_rate_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_act_code text := NULLIF(btrim(COALESCE(p_activity_code, '')), '');
  v_act_name text := NULLIF(btrim(COALESCE(p_activity_name, '')), '');
  v_discipline text := COALESCE(NULLIF(btrim(COALESCE(p_discipline, '')), ''), 'general');
  v_status text := COALESCE(NULLIF(btrim(COALESCE(p_status, '')), ''), 'not_started');
  v_unit text := NULLIF(btrim(COALESCE(p_unit, '')), '');
  v_old_act public.project_activities%ROWTYPE;
  v_new_act public.project_activities%ROWTYPE;
  v_latest_version integer;
  v_boq public.boq_items%ROWTYPE;
  v_rate public.productivity_rates%ROWTYPE;
  v_planned_man_hours numeric(12,2) := NULL;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  IF p_project_id IS NULL OR v_act_code IS NULL OR v_act_name IS NULL THEN
    RAISE EXCEPTION 'INVALID_ACTIVITY_INPUT: معرف المشروع وكود النشاط واسم النشاط مطلوبة'
      USING ERRCODE = '22023';
  END IF;

  IF p_planned_qty IS NOT NULL AND p_planned_qty < 0 THEN
    RAISE EXCEPTION 'INVALID_PLANNED_QTY: الكمية المخططة يجب أن تكون صفراً أو أكثر'
      USING ERRCODE = '23514';
  END IF;

  IF p_planned_start IS NOT NULL AND p_planned_finish IS NOT NULL AND p_planned_finish < p_planned_start THEN
    RAISE EXCEPTION 'INVALID_DATES: تاريخ الانتهاء يجب أن يكون بعد تاريخ البداية'
      USING ERRCODE = '23514';
  END IF;

  PERFORM 1 FROM public.projects AS p WHERE p.id = p_project_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROJECT_NOT_FOUND: المشروع غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF p_id IS NOT NULL THEN
    SELECT *
    INTO v_old_act
    FROM public.project_activities AS pa
    WHERE pa.id = p_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: النشاط غير موجود'
        USING ERRCODE = 'P0002';
    END IF;

    IF v_old_act.project_id IS DISTINCT FROM p_project_id THEN
      RAISE EXCEPTION 'CROSS_PROJECT_FORBIDDEN: لا يمكن نقل النشاط إلى مشروع آخر'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Validate boq_item_id when set or changed against same project + latest BOQ version
  IF p_boq_item_id IS NOT NULL THEN
    SELECT * INTO v_boq FROM public.boq_items AS b WHERE b.id = p_boq_item_id;
    IF NOT FOUND OR v_boq.project_id IS DISTINCT FROM p_project_id THEN
      RAISE EXCEPTION 'INVALID_BOQ_ITEM: بند جدول الكميات لا ينتمي إلى هذا المشروع'
        USING ERRCODE = '22023';
    END IF;

    IF p_id IS NULL OR p_boq_item_id IS DISTINCT FROM v_old_act.boq_item_id THEN
      SELECT MAX(b.version_number)
      INTO v_latest_version
      FROM public.boq_items AS b
      WHERE b.project_id = p_project_id;

      IF v_boq.version_number IS DISTINCT FROM v_latest_version THEN
        RAISE EXCEPTION 'STALE_BOQ_VERSION: يجب ربط النشاط بأحدث إصدار لجدول الكميات'
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  -- Compute planned_man_hours from productivity_rates (8 working hours/day)
  IF p_productivity_rate_id IS NOT NULL THEN
    SELECT *
    INTO v_rate
    FROM public.productivity_rates AS pr
    WHERE pr.id = p_productivity_rate_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'RATE_NOT_FOUND: معدل الإنتاجية غير موجود'
        USING ERRCODE = 'P0002';
    END IF;

    IF v_unit IS NULL OR lower(btrim(v_rate.unit)) <> lower(v_unit) THEN
      RAISE EXCEPTION 'UNIT_MISMATCH: وحدة النشاط (%) لا تطابق وحدة معدل الإنتاجية (%)', COALESCE(v_unit, 'NULL'), v_rate.unit
        USING ERRCODE = '22023';
    END IF;

    IF p_boq_item_id IS NOT NULL AND lower(btrim(v_boq.unit)) <> lower(btrim(v_rate.unit)) THEN
      RAISE EXCEPTION 'UNIT_MISMATCH: وحدة بند جدول الكميات (%) لا تطابق وحدة معدل الإنتاجية (%)', v_boq.unit, v_rate.unit
        USING ERRCODE = '22023';
    END IF;

    IF v_rate.daily_rate_per_worker IS NOT NULL AND v_rate.daily_rate_per_worker <= 0 THEN
      RAISE EXCEPTION 'INVALID_PRODUCTIVITY_RATE: معدل الإنتاجية اليومي يجب أن يكون أكبر من صفر'
        USING ERRCODE = '23514';
    END IF;

    IF v_rate.daily_rate_per_worker IS NOT NULL AND p_planned_qty IS NOT NULL THEN
      v_planned_man_hours := round((p_planned_qty / v_rate.daily_rate_per_worker) * 8::numeric, 2);
    ELSE
      v_planned_man_hours := NULL;
    END IF;
  ELSE
    v_planned_man_hours := NULL;
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.project_activities (
      project_id,
      boq_item_id,
      activity_code,
      wbs_code,
      floor_zone,
      activity_name,
      discipline,
      boq_weight_pct,
      unit,
      planned_qty,
      planned_cost,
      duration_days,
      planned_start,
      planned_finish,
      actual_progress_pct,
      status,
      productivity_rate_id,
      planned_man_hours
    ) VALUES (
      p_project_id,
      p_boq_item_id,
      v_act_code,
      NULLIF(btrim(COALESCE(p_wbs_code, '')), ''),
      NULLIF(btrim(COALESCE(p_floor_zone, '')), ''),
      v_act_name,
      v_discipline,
      p_boq_weight_pct,
      v_unit,
      p_planned_qty,
      p_planned_cost,
      p_duration_days,
      p_planned_start,
      p_planned_finish,
      p_actual_progress_pct,
      v_status,
      p_productivity_rate_id,
      v_planned_man_hours
    )
    RETURNING * INTO v_new_act;

    PERFORM app_private.write_audit_log(
      'project_activities',
      v_new_act.id,
      'project_activity_created',
      v_actor.actor_id,
      v_actor.actor_role,
      NULL,
      to_jsonb(v_new_act),
      NULL
    );
  ELSE
    UPDATE public.project_activities
    SET
      boq_item_id = p_boq_item_id,
      activity_code = v_act_code,
      wbs_code = NULLIF(btrim(COALESCE(p_wbs_code, '')), ''),
      floor_zone = NULLIF(btrim(COALESCE(p_floor_zone, '')), ''),
      activity_name = v_act_name,
      discipline = v_discipline,
      boq_weight_pct = p_boq_weight_pct,
      unit = v_unit,
      planned_qty = p_planned_qty,
      planned_cost = p_planned_cost,
      duration_days = p_duration_days,
      planned_start = p_planned_start,
      planned_finish = p_planned_finish,
      actual_progress_pct = p_actual_progress_pct,
      status = v_status,
      productivity_rate_id = p_productivity_rate_id,
      planned_man_hours = v_planned_man_hours,
      updated_at = now()
    WHERE id = p_id
    RETURNING * INTO v_new_act;

    PERFORM app_private.write_audit_log(
      'project_activities',
      v_new_act.id,
      'project_activity_updated',
      v_actor.actor_id,
      v_actor.actor_role,
      to_jsonb(v_old_act),
      to_jsonb(v_new_act),
      NULL
    );
  END IF;

  RETURN to_jsonb(v_new_act);
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_project_activity(uuid, text, text, uuid, uuid, text, text, text, numeric, text, numeric, numeric, integer, date, date, numeric, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_project_activity(uuid, text, text, uuid, uuid, text, text, text, numeric, text, numeric, numeric, integer, date, date, numeric, text, uuid) TO authenticated, service_role;

-- 18. RPC: upsert_procurement_item (admin, pm, tech_office, procurement)
--     Full replacement semantics; enforces activity project match, lead_time_days >= 0,
--     delivered <-> actual_delivery_date, no future delivery date, approval >= submittal.
CREATE OR REPLACE FUNCTION public.upsert_procurement_item(
  p_project_id uuid,
  p_item_name text,
  p_id uuid DEFAULT NULL,
  p_activity_id uuid DEFAULT NULL,
  p_discipline text DEFAULT 'general',
  p_is_long_lead boolean DEFAULT false,
  p_submittal_date date DEFAULT NULL,
  p_approval_date date DEFAULT NULL,
  p_po_number text DEFAULT NULL,
  p_po_date date DEFAULT NULL,
  p_supplier_name text DEFAULT NULL,
  p_expected_delivery_date date DEFAULT NULL,
  p_actual_delivery_date date DEFAULT NULL,
  p_status text DEFAULT 'pending_submittal',
  p_notes text DEFAULT NULL,
  p_lead_time_days integer DEFAULT NULL,
  p_required_on_site_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_item_name text := NULLIF(btrim(COALESCE(p_item_name, '')), '');
  v_discipline text := COALESCE(NULLIF(btrim(COALESCE(p_discipline, '')), ''), 'general');
  v_status text := COALESCE(NULLIF(btrim(COALESCE(p_status, '')), ''), 'pending_submittal');
  v_today date := app_private.riyadh_today();
  v_old_item public.procurement_items%ROWTYPE;
  v_new_item public.procurement_items%ROWTYPE;
  v_act_project_id uuid;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office', 'procurement']);

  IF p_project_id IS NULL OR v_item_name IS NULL THEN
    RAISE EXCEPTION 'INVALID_PROCUREMENT_INPUT: معرف المشروع واسم البند مطلوبان'
      USING ERRCODE = '22023';
  END IF;

  IF p_lead_time_days IS NOT NULL AND p_lead_time_days < 0 THEN
    RAISE EXCEPTION 'INVALID_LEAD_TIME: مدة التوريد يجب أن تكون صفراً أو أكثر'
      USING ERRCODE = '23514';
  END IF;

  IF (v_status = 'delivered' AND p_actual_delivery_date IS NULL)
     OR (v_status <> 'delivered' AND p_actual_delivery_date IS NOT NULL) THEN
    RAISE EXCEPTION 'DELIVERY_STATUS_MISMATCH: حالة delivered تتطلب وجود تاريخ تسليم فعلي والعكس صحيح'
      USING ERRCODE = '23514';
  END IF;

  IF p_actual_delivery_date IS NOT NULL AND p_actual_delivery_date > v_today THEN
    RAISE EXCEPTION 'FUTURE_DELIVERY_DATE: تاريخ التسليم الفعلي لا يمكن أن يكون بعد تاريخ اليوم في الرياض (%)' , v_today
      USING ERRCODE = '23514';
  END IF;

  IF p_submittal_date IS NOT NULL AND p_approval_date IS NOT NULL AND p_approval_date < p_submittal_date THEN
    RAISE EXCEPTION 'INVALID_APPROVAL_DATE: تاريخ الاعتماد لا يمكن أن يسبق تاريخ التقديم'
      USING ERRCODE = '23514';
  END IF;

  PERFORM 1 FROM public.projects AS p WHERE p.id = p_project_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROJECT_NOT_FOUND: المشروع غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF p_id IS NOT NULL THEN
    SELECT *
    INTO v_old_item
    FROM public.procurement_items AS pi
    WHERE pi.id = p_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: بند المشتريات غير موجود'
        USING ERRCODE = 'P0002';
    END IF;

    IF v_old_item.project_id IS DISTINCT FROM p_project_id THEN
      RAISE EXCEPTION 'CROSS_PROJECT_FORBIDDEN: لا يمكن نقل بند المشتريات إلى مشروع آخر'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF p_activity_id IS NOT NULL THEN
    SELECT pa.project_id
    INTO v_act_project_id
    FROM public.project_activities AS pa
    WHERE pa.id = p_activity_id;

    IF NOT FOUND OR v_act_project_id IS DISTINCT FROM p_project_id THEN
      RAISE EXCEPTION 'INVALID_ACTIVITY_PROJECT: النشاط المحدد لا ينتمي إلى هذا المشروع'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.procurement_items (
      project_id,
      activity_id,
      item_name,
      discipline,
      is_long_lead,
      submittal_date,
      approval_date,
      po_number,
      po_date,
      supplier_name,
      expected_delivery_date,
      actual_delivery_date,
      status,
      notes,
      lead_time_days,
      required_on_site_date
    ) VALUES (
      p_project_id,
      p_activity_id,
      v_item_name,
      v_discipline,
      COALESCE(p_is_long_lead, false),
      p_submittal_date,
      p_approval_date,
      NULLIF(btrim(COALESCE(p_po_number, '')), ''),
      p_po_date,
      NULLIF(btrim(COALESCE(p_supplier_name, '')), ''),
      p_expected_delivery_date,
      p_actual_delivery_date,
      v_status,
      NULLIF(btrim(COALESCE(p_notes, '')), ''),
      p_lead_time_days,
      p_required_on_site_date
    )
    RETURNING * INTO v_new_item;

    PERFORM app_private.write_audit_log(
      'procurement_items',
      v_new_item.id,
      'procurement_item_created',
      v_actor.actor_id,
      v_actor.actor_role,
      NULL,
      to_jsonb(v_new_item),
      NULL
    );
  ELSE
    UPDATE public.procurement_items
    SET
      activity_id = p_activity_id,
      item_name = v_item_name,
      discipline = v_discipline,
      is_long_lead = COALESCE(p_is_long_lead, false),
      submittal_date = p_submittal_date,
      approval_date = p_approval_date,
      po_number = NULLIF(btrim(COALESCE(p_po_number, '')), ''),
      po_date = p_po_date,
      supplier_name = NULLIF(btrim(COALESCE(p_supplier_name, '')), ''),
      expected_delivery_date = p_expected_delivery_date,
      actual_delivery_date = p_actual_delivery_date,
      status = v_status,
      notes = NULLIF(btrim(COALESCE(p_notes, '')), ''),
      lead_time_days = p_lead_time_days,
      required_on_site_date = p_required_on_site_date,
      updated_at = now()
    WHERE id = p_id
    RETURNING * INTO v_new_item;

    PERFORM app_private.write_audit_log(
      'procurement_items',
      v_new_item.id,
      'procurement_item_updated',
      v_actor.actor_id,
      v_actor.actor_role,
      to_jsonb(v_old_item),
      to_jsonb(v_new_item),
      NULL
    );
  END IF;

  RETURN to_jsonb(v_new_item);
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_procurement_item(uuid, text, uuid, uuid, text, boolean, date, date, text, date, text, date, date, text, text, integer, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_procurement_item(uuid, text, uuid, uuid, text, boolean, date, date, text, date, text, date, date, text, text, integer, date) TO authenticated, service_role;

-- 19. View: public.v_procurement_risk_alerts
--     security_invoker = true + role filter (admin, pm, tech_office, finance, procurement).
CREATE OR REPLACE VIEW public.v_procurement_risk_alerts
WITH (security_invoker = true) AS
SELECT
  pi.id AS procurement_item_id,
  pi.project_id,
  pi.activity_id,
  pi.item_name,
  pi.discipline,
  pi.status,
  pi.po_number,
  pi.po_date,
  pi.lead_time_days,
  pi.required_on_site_date,
  CASE
    WHEN pi.lead_time_days IS NULL OR pi.required_on_site_date IS NULL THEN NULL::date
    ELSE GREATEST(
      app_private.riyadh_today(),
      (COALESCE(pi.po_date, app_private.riyadh_today()) + pi.lead_time_days)
    )
  END AS expected_delivery,
  CASE
    WHEN pi.lead_time_days IS NULL OR pi.required_on_site_date IS NULL THEN NULL::integer
    ELSE GREATEST(
      GREATEST(
        app_private.riyadh_today(),
        (COALESCE(pi.po_date, app_private.riyadh_today()) + pi.lead_time_days)
      ) - pi.required_on_site_date,
      0
    )
  END AS at_risk_delay_days,
  CASE
    WHEN pi.lead_time_days IS NULL OR pi.required_on_site_date IS NULL THEN 'incomplete_data'
    WHEN GREATEST(
      GREATEST(
        app_private.riyadh_today(),
        (COALESCE(pi.po_date, app_private.riyadh_today()) + pi.lead_time_days)
      ) - pi.required_on_site_date,
      0
    ) > 0 THEN 'at_risk'
    ELSE 'on_track'
  END AS risk_status,
  CASE
    WHEN pi.po_date IS NULL OR pi.lead_time_days IS NULL THEN NULL::boolean
    ELSE ((pi.po_date + pi.lead_time_days) < app_private.riyadh_today())
  END AS is_po_overdue
FROM public.procurement_items AS pi
WHERE pi.is_long_lead = true
  AND pi.status::text IS DISTINCT FROM 'delivered'
  AND pi.status::text IS DISTINCT FROM 'cancelled'
  AND pi.actual_delivery_date IS NULL
  AND app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement']);

ALTER VIEW public.v_procurement_risk_alerts SET (security_invoker = true);

REVOKE ALL ON public.v_procurement_risk_alerts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.v_procurement_risk_alerts TO authenticated, service_role;

COMMIT;
