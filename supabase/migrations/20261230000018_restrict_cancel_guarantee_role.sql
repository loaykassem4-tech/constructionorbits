-- ============================================================================
-- Migration: 20261230000018_restrict_cancel_guarantee_role.sql
-- Project:   Construction Orbits (كونستراكشن أوربتس)
-- Purpose:   Restrict public.cancel_guarantee to admin and finance only
--            at both project and company levels (blocking pm).
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.cancel_guarantee(
  p_id uuid,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_old public.project_guarantees_insurances%ROWTYPE;
  v_new public.project_guarantees_insurances%ROWTYPE;
BEGIN
  -- STRICTLY admin, finance ONLY at both project & company level (pm blocked)
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'finance']);

  IF v_actor.actor_role IS NULL OR v_actor.actor_role NOT IN ('admin', 'finance') THEN
    RAISE EXCEPTION 'FORBIDDEN: إلغاء الضمانات ووثائق التأمين متاح لمدير النظام والمالية فقط'
      USING ERRCODE = '42501';
  END IF;

  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED: سبب الإلغاء مطلوب' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old
  FROM public.project_guarantees_insurances
  WHERE id = p_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: السجل غير موجود' USING ERRCODE = 'P0002';
  END IF;

  IF v_old.status <> 'active' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن إلغاء إلا سجل نشط (active)' USING ERRCODE = '23514';
  END IF;

  UPDATE public.project_guarantees_insurances
  SET
    status = 'cancelled',
    closed_at = now(),
    closed_by = v_actor.actor_id,
    close_reason = v_reason
  WHERE id = p_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'project_guarantees_insurances', v_new.id, 'guarantee_cancelled',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), v_reason
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_guarantee(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_guarantee(uuid, text) TO authenticated;

COMMIT;
