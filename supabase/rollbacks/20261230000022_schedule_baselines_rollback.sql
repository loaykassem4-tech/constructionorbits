-- ============================================================================
-- Rollback: 20261230000022_schedule_baselines_rollback.sql
-- Reverses migration 20261230000022_schedule_baselines.sql safely.
-- ============================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.select_comparison_baseline(uuid);
DROP FUNCTION IF EXISTS public.save_schedule_baseline(uuid, text, text, uuid, date, jsonb, boolean, text);

DROP TABLE IF EXISTS public.schedule_baseline_activities;
DROP TABLE IF EXISTS public.schedule_baselines;

DROP FUNCTION IF EXISTS app_private.tg_guard_schedule_baseline_activities_immutable();
DROP FUNCTION IF EXISTS app_private.tg_guard_schedule_baselines_immutable();

COMMIT;
