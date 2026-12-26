-- ============================================================================
-- Rollback for: 20261227000001_auth_rbac_rls.sql
-- Project:      Construction Orbits (كونستراكشن أوربتس)
-- Notes:        Reverts RPCs, triggers, policies, additive columns, and private schema.
--               (PostgreSQL enum values added via ALTER TYPE ADD VALUE remain in type catalog harmlessly.)
-- ============================================================================

DROP FUNCTION IF EXISTS public.approve_or_reject_daily_log(uuid, text, text, uuid, numeric, numeric, numeric);
DROP FUNCTION IF EXISTS public.submit_daily_log(uuid);
DROP FUNCTION IF EXISTS public.get_daily_log_boq_options(uuid);
DROP FUNCTION IF EXISTS public.get_daily_log_projects();

DROP TRIGGER IF EXISTS trg_guard_site_daily_logs_write ON public.site_daily_logs;
DROP TRIGGER IF EXISTS trg_audit_logs_append_only ON public.audit_logs;
DROP TRIGGER IF EXISTS trg_user_profiles_updated_at ON public.user_profiles;

DO $$
DECLARE
  v_pol record;
BEGIN
  FOR v_pol IN
    SELECT tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND policyname LIKE 'coc_%'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_pol.policyname, v_pol.tablename);
  END LOOP;
END
$$;

ALTER TABLE public.user_profiles
  DROP CONSTRAINT IF EXISTS user_profiles_role_valid_chk;

ALTER TABLE public.site_daily_logs
  DROP COLUMN IF EXISTS rejection_reason,
  DROP COLUMN IF EXISTS submitted_at,
  DROP COLUMN IF EXISTS submitted_by;

DROP FUNCTION IF EXISTS app_private.tg_guard_site_daily_logs_write();
DROP FUNCTION IF EXISTS app_private.tg_audit_logs_append_only();
DROP FUNCTION IF EXISTS app_private.tg_set_updated_at();
DROP FUNCTION IF EXISTS app_private.current_assigned_projects();
DROP FUNCTION IF EXISTS app_private.has_any_role(text[]);
DROP FUNCTION IF EXISTS app_private.current_active_role();
DROP SCHEMA IF EXISTS app_private;
