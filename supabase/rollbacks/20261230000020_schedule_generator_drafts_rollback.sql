-- ============================================================================
-- Rollback: 20261230000020_schedule_generator_drafts_rollback.sql
-- Reverses Phase 10B-1 additive migration cleanly.
-- ============================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.activate_generated_schedule_draft(uuid);
DROP FUNCTION IF EXISTS public.save_generated_schedule_draft(uuid, integer, date, date, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb);

DROP TABLE IF EXISTS public.generated_schedule_links;
DROP TABLE IF EXISTS public.generated_schedule_activities;
DROP TABLE IF EXISTS public.generated_schedule_drafts;

COMMIT;
