-- ============================================================================
-- Rollback: 20261229000012_team_tasks_and_kpis_rollback.sql
-- Purpose:  Reverses ONLY the objects created by migration 20261229000012.
--           NEVER run on production without explicit approval.
-- ============================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.admin_correct_published_review(uuid, integer, text, text, text);
DROP FUNCTION IF EXISTS public.publish_performance_review(uuid, jsonb);
DROP FUNCTION IF EXISTS public.upsert_draft_performance_review(uuid, uuid, text, date, date, integer, jsonb, text, text);
DROP FUNCTION IF EXISTS public.transition_own_task_status(uuid, text, text);
DROP FUNCTION IF EXISTS public.update_project_task_admin(uuid, text, text, uuid, text, date, text, text, text);
DROP FUNCTION IF EXISTS public.create_project_task(text, text, uuid, uuid, text, uuid, text, date);
DROP FUNCTION IF EXISTS public.remove_user_project_assignment(uuid, text);
DROP FUNCTION IF EXISTS public.upsert_user_project_assignment(uuid, uuid, date, date);
DROP FUNCTION IF EXISTS public.set_user_reporting_line(uuid, uuid);
DROP FUNCTION IF EXISTS public.admin_set_user_role(uuid, text, boolean, text);

DROP TABLE IF EXISTS public.performance_reviews;
DROP TABLE IF EXISTS public.project_tasks;
DROP TABLE IF EXISTS public.user_project_assignments;
DROP TABLE IF EXISTS public.user_reporting_lines;

DROP FUNCTION IF EXISTS app_private.would_create_reporting_cycle(uuid, uuid);

COMMIT;
