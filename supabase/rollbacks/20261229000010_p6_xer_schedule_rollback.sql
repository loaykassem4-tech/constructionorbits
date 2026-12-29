-- ============================================================================
-- Rollback: 20261229000010_p6_xer_schedule_rollback.sql
-- Project:  Construction Orbits (كونستراكشن أوربتس)
-- ============================================================================

BEGIN;

DROP VIEW IF EXISTS public.v_p6_active_activities;

DROP FUNCTION IF EXISTS public.activate_p6_batch(uuid);
DROP FUNCTION IF EXISTS public.finalize_p6_import_batch(uuid);
DROP FUNCTION IF EXISTS public.append_p6_import_chunk(uuid, jsonb, jsonb, jsonb, jsonb);
DROP FUNCTION IF EXISTS public.begin_p6_import_batch(uuid, text, text, text, text, text, text, date, date, date, date, integer, jsonb);

DROP TABLE IF EXISTS public.p6_activity_predecessors;
DROP TABLE IF EXISTS public.p6_activities;
DROP TABLE IF EXISTS public.p6_wbs_nodes;
DROP TABLE IF EXISTS public.p6_calendars;
DROP TABLE IF EXISTS public.p6_import_batches;

COMMIT;
