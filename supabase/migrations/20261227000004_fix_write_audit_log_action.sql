-- ============================================================================
-- Migration: 20261227000004_fix_write_audit_log_action.sql
-- Project:   Construction Orbits (كونستراكشن أوربتس)
-- Purpose:   Align app_private.write_audit_log with audit_logs_action_check
--            ('INSERT' | 'UPDATE' | 'DELETE') while preserving custom event
--            names inside new_data._event.
-- ============================================================================

BEGIN;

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
  v_upper_action text := upper(btrim(COALESCE(p_action, '')));
  v_db_action text;
  v_final_new jsonb := p_new_data;
BEGIN
  IF v_upper_action IN ('INSERT', 'UPDATE', 'DELETE') THEN
    v_db_action := v_upper_action;
  ELSE
    IF p_old_data IS NULL THEN
      v_db_action := 'INSERT';
    ELSIF p_new_data IS NULL THEN
      v_db_action := 'DELETE';
    ELSE
      v_db_action := 'UPDATE';
    END IF;

    IF NULLIF(btrim(COALESCE(p_action, '')), '') IS NOT NULL THEN
      v_final_new := COALESCE(v_final_new, '{}'::jsonb) || jsonb_build_object('_event', p_action);
    END IF;
  END IF;

  IF v_clean_reason IS NOT NULL THEN
    v_final_new := COALESCE(v_final_new, '{}'::jsonb) || jsonb_build_object('reason', v_clean_reason);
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
    v_db_action,
    p_actor_id,
    p_actor_role,
    p_actor_id,
    now(),
    p_old_data,
    v_final_new
  );
END;
$$;

REVOKE ALL ON FUNCTION app_private.write_audit_log(text, uuid, text, uuid, text, jsonb, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.write_audit_log(text, uuid, text, uuid, text, jsonb, jsonb, text) TO authenticated, service_role;

COMMIT;
