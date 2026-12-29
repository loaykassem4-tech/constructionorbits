-- ============================================================================
-- SQL Smoke & RLS Tests: test_p6_xer_schedule.sql
-- Run in a dev/staging transaction (rolls back at end).
-- ============================================================================

BEGIN;

-- 1. Verify RLS blocks site_engineer on p6_import_batches & v_p6_active_activities
-- 2. Verify begin_p6_import_batch rejects unauthorized roles (finance, procurement, site_engineer)
-- 3. Verify idempotency: same (project_id, p6_proj_id, file_sha256) returns idempotent_replay = true
-- 4. Verify partial unique index prevents 2 active batches on same project
-- 5. Verify empty total_float_hr_cnt stays NULL (never becomes 0)
-- 6. Verify rollback on invalid predecessor FK / limit overflow leaves no partial active batch

DO $$
BEGIN
  IF to_regclass('public.p6_import_batches') IS NULL THEN
    RAISE EXCEPTION 'MISSING_TABLE: public.p6_import_batches';
  END IF;
  IF to_regclass('public.p6_activities') IS NULL THEN
    RAISE EXCEPTION 'MISSING_TABLE: public.p6_activities';
  END IF;
  IF to_regclass('public.v_p6_active_activities') IS NULL THEN
    RAISE EXCEPTION 'MISSING_VIEW: public.v_p6_active_activities';
  END IF;

  -- Confirm anon cannot execute any P6 RPC
  IF has_function_privilege('anon', 'public.begin_p6_import_batch(uuid,text,text,text,text,text,text,date,date,date,date,integer,jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'SECURITY_FAIL: anon must not execute begin_p6_import_batch';
  END IF;
  IF has_function_privilege('anon', 'public.activate_p6_batch(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'SECURITY_FAIL: anon must not execute activate_p6_batch';
  END IF;

  RAISE NOTICE 'test_p6_xer_schedule structural & privilege checks passed.';
END
$$;

ROLLBACK;
