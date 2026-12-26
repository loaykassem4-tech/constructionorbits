-- ============================================================================
-- Migration: 20261227000001_auth_rbac_rls.sql
-- Project:   Construction Orbits (كونستراكشن أوربتس)
-- Purpose:   Supabase Auth + RBAC + Row-Level Security + Atomic Daily Log Approval & Audit
-- Notes:     Additive and reversible. Do NOT recreate existing tables.
--            See 20261227000001_auth_rbac_rls_rollback.sql for rollback steps.
-- ============================================================================

-- 1. Extend approval_status enum with 'submitted' (safe outside explicit transaction)
ALTER TYPE public.approval_status ADD VALUE IF NOT EXISTS 'submitted';

-- 2. Additive columns & constraints on existing tables
ALTER TABLE public.site_daily_logs
  ADD COLUMN IF NOT EXISTS rejection_reason text,
  ADD COLUMN IF NOT EXISTS submitted_at timestamptz,
  ADD COLUMN IF NOT EXISTS submitted_by uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'user_profiles_role_valid_chk'
      AND conrelid = 'public.user_profiles'::regclass
  ) THEN
    ALTER TABLE public.user_profiles
      ADD CONSTRAINT user_profiles_role_valid_chk
      CHECK (role IN ('admin', 'pm', 'tech_office', 'finance', 'procurement', 'site_engineer'));
  END IF;
END
$$;

-- 3. Non-exposed private schema for SECURITY DEFINER role & guard helpers
CREATE SCHEMA IF NOT EXISTS app_private;

REVOKE ALL ON SCHEMA app_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA app_private TO authenticated, service_role;

-- Returns caller's active role from public.user_profiles, or NULL if anonymous, missing, or inactive.
-- SECURITY DEFINER with empty search_path avoids recursive RLS on public.user_profiles.
CREATE OR REPLACE FUNCTION app_private.current_active_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT up.role
  FROM public.user_profiles AS up
  WHERE up.id = auth.uid()
    AND up.is_active = true
    AND up.role IN ('admin', 'pm', 'tech_office', 'finance', 'procurement', 'site_engineer')
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION app_private.has_any_role(p_roles text[])
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(app_private.current_active_role() = ANY(p_roles), false);
$$;

CREATE OR REPLACE FUNCTION app_private.current_assigned_projects()
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(up.assigned_project_ids, '{}'::uuid[])
  FROM public.user_profiles AS up
  WHERE up.id = auth.uid()
    AND up.is_active = true
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION app_private.tg_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_user_profiles_updated_at ON public.user_profiles;
CREATE TRIGGER trg_user_profiles_updated_at
  BEFORE UPDATE ON public.user_profiles
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_set_updated_at();

-- Harden existing legacy public RPCs so they also enforce active-user checks & fixed search_path
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT app_private.current_active_role();
$$;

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

REVOKE ALL ON FUNCTION app_private.current_active_role() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_private.has_any_role(text[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION app_private.current_assigned_projects() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.current_active_role() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_private.has_any_role(text[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_private.current_assigned_projects() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_read_project(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_read_project(uuid) TO authenticated, service_role;

-- 4. Ensure views do NOT bypass RLS (security_invoker = true)
ALTER VIEW IF EXISTS public.v_project_evm_summary SET (security_invoker = true);
ALTER VIEW IF EXISTS public.v_boq_item_control SET (security_invoker = true);

-- 5. Append-only protection on audit_logs & approval-path guard on site_daily_logs
CREATE OR REPLACE FUNCTION app_private.tg_audit_logs_append_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'IMMUTABLE_AUDIT_LOG: سجلات التدقيق للقراءة والإضافة فقط ولا يمكن تعديلها أو حذفها'
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_logs_append_only ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_append_only
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_audit_logs_append_only();

-- Enforces that ONLY approve_or_reject_daily_log / submit_daily_log RPCs can transition approval states,
-- and prevents authors from tampering with approval or billing fields during direct draft edits.
CREATE OR REPLACE FUNCTION app_private.tg_guard_site_daily_logs_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_via_rpc boolean := COALESCE(current_setting('app.daily_log_rpc', true), '') = '1';
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT v_via_rpc THEN
      -- Allow service_role (e.g. verified machine webhooks like n8n inserting 'draft') when auth.uid() IS NULL
      IF auth.uid() IS NOT NULL THEN
        IF NEW.created_by IS DISTINCT FROM auth.uid() THEN
          RAISE EXCEPTION 'FORBIDDEN_CREATED_BY: يجب أن يكون منشئ اليومية هو المستخدم الحالي'
            USING ERRCODE = '42501';
        END IF;
        IF NEW.status::text NOT IN ('draft', 'submitted') THEN
          RAISE EXCEPTION 'FORBIDDEN_INITIAL_STATUS: يسمح فقط بحالة draft أو submitted عند الإنشاء'
            USING ERRCODE = '42501';
        END IF;
        IF NEW.approved_by IS NOT NULL OR NEW.approved_at IS NOT NULL OR NEW.rejection_reason IS NOT NULL THEN
          RAISE EXCEPTION 'FORBIDDEN_APPROVAL_FIELDS: لا يمكن تعيين حقول الاعتماد عند الإنشاء'
            USING ERRCODE = '42501';
        END IF;
        IF NEW.status::text = 'submitted' THEN
          NEW.submitted_at := COALESCE(NEW.submitted_at, now());
          NEW.submitted_by := auth.uid();
        END IF;
      ELSE
        -- Machine/service insertion cannot directly insert approved/rejected bypassing RPC
        IF NEW.status::text IN ('approved', 'rejected') THEN
          RAISE EXCEPTION 'FORBIDDEN_DIRECT_APPROVAL: لا يمكن إدراج يومية معتمدة أو مرفوضة مباشرة خارج إجراء الاعتماد'
            USING ERRCODE = '42501';
        END IF;
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NOT v_via_rpc THEN
      IF OLD.status::text <> 'draft' THEN
        RAISE EXCEPTION 'IMMUTABLE_NON_DRAFT: لا يمكن تعديل اليومية بعد إرسالها أو البت فيها'
          USING ERRCODE = '42501';
      END IF;
      IF NEW.status::text NOT IN ('draft', 'submitted') THEN
        RAISE EXCEPTION 'FORBIDDEN_DIRECT_APPROVAL: تغيير حالة الاعتماد مسموح فقط عبر approve_or_reject_daily_log'
          USING ERRCODE = '42501';
      END IF;
      IF NEW.created_by IS DISTINCT FROM OLD.created_by
         OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
         OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
         OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason
         OR NEW.consultant_approved_qty IS DISTINCT FROM OLD.consultant_approved_qty
         OR NEW.billed_qty IS DISTINCT FROM OLD.billed_qty THEN
        RAISE EXCEPTION 'FORBIDDEN_FIELD_MUTATION: لا يمكن تعديل حقول الاعتماد أو الفوترة مباشرة'
          USING ERRCODE = '42501';
      END IF;
      IF NEW.status::text = 'submitted' AND OLD.status::text = 'draft' THEN
        NEW.submitted_at := now();
        NEW.submitted_by := auth.uid();
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_site_daily_logs_write ON public.site_daily_logs;
CREATE TRIGGER trg_guard_site_daily_logs_write
  BEFORE INSERT OR UPDATE ON public.site_daily_logs
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_guard_site_daily_logs_write();

-- 6. Enable RLS on EVERY exposed public table and clear legacy permissive policies
DO $$
DECLARE
  v_tbl text;
  v_pol record;
  v_tables text[] := ARRAY[
    'user_profiles',
    'audit_logs',
    'site_daily_logs',
    'projects',
    'boq_items',
    'actual_costs',
    'project_activities',
    'quotes',
    'quote_items',
    'quote_audit_reports',
    'change_orders',
    'procurement_items',
    'clients',
    'leads',
    'productivity_rates'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);

    -- Remove any pre-existing policies on managed tables so no permissive USING (true) leaks data
    FOR v_pol IN
      SELECT policyname
      FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = v_tbl
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_pol.policyname, v_tbl);
    END LOOP;
  END LOOP;
END
$$;

-- Tighten table-level privileges on sensitive tables (defense-in-depth alongside RLS)
REVOKE ALL ON public.user_profiles FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.user_profiles FROM authenticated;
GRANT SELECT ON public.user_profiles TO authenticated;

REVOKE ALL ON public.audit_logs FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.audit_logs FROM authenticated;
GRANT SELECT ON public.audit_logs TO authenticated;

REVOKE ALL ON public.site_daily_logs FROM anon;
REVOKE DELETE, TRUNCATE ON public.site_daily_logs FROM authenticated;
GRANT SELECT, INSERT, UPDATE ON public.site_daily_logs TO authenticated;

REVOKE ALL ON public.boq_items, public.actual_costs, public.project_activities,
  public.quotes, public.quote_items, public.quote_audit_reports,
  public.projects, public.change_orders, public.procurement_items,
  public.clients, public.leads, public.productivity_rates
FROM anon;

-- 7. Explicit Deny-by-Default RLS Policies per Table

-- 7.1 user_profiles: user reads own row; active admin reads all; only admin server code mutates
CREATE POLICY coc_user_profiles_select_self_or_admin
  ON public.user_profiles
  FOR SELECT
  TO authenticated
  USING (
    id = auth.uid()
    OR app_private.current_active_role() = 'admin'
  );

-- 7.2 audit_logs: append-only via server/RPCs; active admin read-only
CREATE POLICY coc_audit_logs_select_admin_only
  ON public.audit_logs
  FOR SELECT
  TO authenticated
  USING (
    app_private.current_active_role() = 'admin'
  );

-- 7.3 site_daily_logs:
-- Reviewers & readers (admin, pm, tech_office, finance, procurement) read all;
-- site_engineer reads own logs (or logs in assigned_project_ids).
CREATE POLICY coc_site_daily_logs_select
  ON public.site_daily_logs
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
    OR (
      app_private.current_active_role() = 'site_engineer'
      AND (
        created_by = auth.uid()
        OR (project_id IS NOT NULL AND project_id = ANY(app_private.current_assigned_projects()))
      )
    )
  );

-- site_engineer (and operational creators) insert with created_by = auth.uid() and status draft/submitted
CREATE POLICY coc_site_daily_logs_insert_own
  ON public.site_daily_logs
  FOR INSERT
  TO authenticated
  WITH CHECK (
    app_private.has_any_role(ARRAY['site_engineer', 'admin', 'pm', 'tech_office'])
    AND created_by = auth.uid()
    AND status::text IN ('draft', 'submitted')
    AND approved_by IS NULL
    AND approved_at IS NULL
    AND rejection_reason IS NULL
  );

-- Author edits OWN drafts only; can set draft or submitted only
CREATE POLICY coc_site_daily_logs_update_own_draft
  ON public.site_daily_logs
  FOR UPDATE
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['site_engineer', 'admin', 'pm', 'tech_office'])
    AND created_by = auth.uid()
    AND status::text = 'draft'
  )
  WITH CHECK (
    app_private.has_any_role(ARRAY['site_engineer', 'admin', 'pm', 'tech_office'])
    AND created_by = auth.uid()
    AND status::text IN ('draft', 'submitted')
    AND approved_by IS NULL
    AND approved_at IS NULL
    AND rejection_reason IS NULL
  );

-- 7.4 projects: full for admin/pm/tech_office, read for finance/procurement, NO for site_engineer
CREATE POLICY coc_projects_select
  ON public.projects
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
  );

CREATE POLICY coc_projects_write
  ON public.projects
  FOR ALL
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office'])
  )
  WITH CHECK (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office'])
  );

-- 7.5 boq_items (contains contract_unit_price, budget_unit_cost, contract_total, budget_total):
-- Strictly blocked for site_engineer!
CREATE POLICY coc_boq_items_select_financial_roles
  ON public.boq_items
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
  );

CREATE POLICY coc_boq_items_write_project_managers
  ON public.boq_items
  FOR ALL
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office'])
  )
  WITH CHECK (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office'])
  );

-- 7.6 actual_costs: strictly blocked for site_engineer!
CREATE POLICY coc_actual_costs_select_financial_roles
  ON public.actual_costs
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
  );

CREATE POLICY coc_actual_costs_write_finance_roles
  ON public.actual_costs
  FOR ALL
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'finance'])
  )
  WITH CHECK (
    app_private.has_any_role(ARRAY['admin', 'pm', 'finance'])
  );

-- 7.7 project_activities (contains planned_cost): blocked for site_engineer!
CREATE POLICY coc_project_activities_select
  ON public.project_activities
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
  );

CREATE POLICY coc_project_activities_write
  ON public.project_activities
  FOR ALL
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office'])
  )
  WITH CHECK (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office'])
  );

-- 7.8 quotes, quote_items, quote_audit_reports:
-- full for admin/pm/tech_office; read for finance/procurement; NO for site_engineer!
CREATE POLICY coc_quotes_select
  ON public.quotes
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
  );

CREATE POLICY coc_quotes_write
  ON public.quotes
  FOR ALL
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office'])
  )
  WITH CHECK (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office'])
  );

CREATE POLICY coc_quote_items_select
  ON public.quote_items
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
  );

CREATE POLICY coc_quote_items_write
  ON public.quote_items
  FOR ALL
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office'])
  )
  WITH CHECK (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office'])
  );

CREATE POLICY coc_quote_audit_reports_select
  ON public.quote_audit_reports
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
  );

CREATE POLICY coc_quote_audit_reports_write
  ON public.quote_audit_reports
  FOR ALL
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office'])
  )
  WITH CHECK (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office'])
  );

-- 7.9 Supporting operational tables (change_orders, procurement_items, clients, leads, productivity_rates):
-- Denied for site_engineer; read for non-site roles; scoped writes
CREATE POLICY coc_change_orders_select
  ON public.change_orders
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
  );

CREATE POLICY coc_change_orders_write
  ON public.change_orders
  FOR ALL
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office'])
  )
  WITH CHECK (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office'])
  );

CREATE POLICY coc_procurement_items_select
  ON public.procurement_items
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
  );

CREATE POLICY coc_procurement_items_write
  ON public.procurement_items
  FOR ALL
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'procurement'])
  )
  WITH CHECK (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'procurement'])
  );

CREATE POLICY coc_clients_select
  ON public.clients
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
  );

CREATE POLICY coc_clients_write
  ON public.clients
  FOR ALL
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office'])
  )
  WITH CHECK (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office'])
  );

CREATE POLICY coc_leads_select
  ON public.leads
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
  );

CREATE POLICY coc_leads_write
  ON public.leads
  FOR ALL
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office'])
  )
  WITH CHECK (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office'])
  );

CREATE POLICY coc_productivity_rates_select
  ON public.productivity_rates
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
  );

CREATE POLICY coc_productivity_rates_write
  ON public.productivity_rates
  FOR ALL
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office'])
  )
  WITH CHECK (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office'])
  );

-- 8. Safe non-financial lookup RPCs for Daily Logs (zero cost/price columns ever returned)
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
        SELECT b.id, b.project_id, b.item_code, b.title, b.unit
        FROM public.boq_items AS b
        WHERE b.project_id = ANY(v_assigned)
          AND (p_project_id IS NULL OR b.project_id = p_project_id)
        ORDER BY b.item_code ASC;
      RETURN;
    END IF;
  END IF;

  RETURN QUERY
    SELECT b.id, b.project_id, b.item_code, b.title, b.unit
    FROM public.boq_items AS b
    WHERE (p_project_id IS NULL OR b.project_id = p_project_id)
    ORDER BY b.item_code ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_daily_log_projects() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_daily_log_boq_options(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_daily_log_projects() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_daily_log_boq_options(uuid) TO authenticated, service_role;

-- 9. Submit Daily Log RPC (for own drafts by site_engineer/authors OR unowned WhatsApp drafts by reviewers)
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

-- 10. Atomic Approval & Audit RPC: approve_or_reject_daily_log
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

  -- 6) Resolve & validate BOQ item and quantities when approving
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
      SELECT COUNT(*)
      INTO v_project_boq_count
      FROM public.boq_items AS b
      WHERE b.project_id = v_old_log.project_id;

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
        )
        INTO v_boq_belongs;

        IF NOT v_boq_belongs THEN
          RAISE EXCEPTION 'INVALID_BOQ_PROJECT: بند جدول الكميات المحدد لا ينتمي إلى هذا المشروع'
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
