-- ============================================================================
-- Rollback: 20261230000024_preconstruction_studio_rollback.sql
-- Safe rollback: ABORTS if precon_study attachments or converted studies exist.
-- Never silently deletes data.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_att_count integer := 0;
  v_conv_count integer := 0;
BEGIN
  SELECT COUNT(*) INTO v_att_count
  FROM public.attachments
  WHERE entity_type = 'precon_study';

  IF v_att_count > 0 THEN
    RAISE EXCEPTION 'ROLLBACK_ABORTED: % precon_study attachment(s) exist; refusing to delete data silently', v_att_count;
  END IF;

  IF to_regclass('public.precon_studies') IS NOT NULL THEN
    SELECT COUNT(*) INTO v_conv_count
    FROM public.precon_studies
    WHERE converted_project_id IS NOT NULL;

    IF v_conv_count > 0 THEN
      RAISE EXCEPTION 'ROLLBACK_ABORTED: % converted precon_studies exist; refusing to orphan active projects', v_conv_count;
    END IF;
  END IF;
END
$$;

DROP FUNCTION IF EXISTS public.convert_precon_study_to_project(uuid, text, uuid, text);
DROP FUNCTION IF EXISTS public.record_precon_bid_outcome(uuid, text, text, numeric);
DROP FUNCTION IF EXISTS public.extend_precon_validity(uuid, date, text);
DROP FUNCTION IF EXISTS public.transition_precon_study(uuid, text, text, text);
DROP FUNCTION IF EXISTS public.approve_precon_method_statement(uuid);
DROP FUNCTION IF EXISTS public.upsert_precon_method_statement(uuid, text, text, text, text, text, uuid, boolean, uuid);
DROP FUNCTION IF EXISTS public.upsert_precon_cost_item(uuid, text, text, text, numeric, numeric, uuid, text, uuid, integer);
DROP FUNCTION IF EXISTS public.add_precon_assumption(uuid, text, text, text);
DROP FUNCTION IF EXISTS public.upsert_precon_clarification(uuid, text, boolean, uuid, text, text);
DROP FUNCTION IF EXISTS public.update_precon_study_details(uuid, text, uuid, text, text, integer, numeric, numeric, jsonb, text, text, date, numeric, numeric, numeric, numeric);
DROP FUNCTION IF EXISTS public.create_precon_study(text, uuid, text, text, integer, numeric, numeric, jsonb, text, text, date);
DROP FUNCTION IF EXISTS app_private.recalculate_precon_study_totals(uuid);
DROP FUNCTION IF EXISTS public.compute_precon_pricing(numeric, numeric, numeric, numeric, numeric);

DROP INDEX IF EXISTS public.uq_projects_source_precon_study;
ALTER TABLE public.projects
  DROP COLUMN IF EXISTS source_precon_study_id,
  DROP COLUMN IF EXISTS contract_value_sar;

DROP TABLE IF EXISTS public.precon_method_statements;
DROP TABLE IF EXISTS public.precon_method_templates;
DROP TABLE IF EXISTS public.precon_cost_items;
DROP TABLE IF EXISTS public.precon_assumptions_log;
DROP TABLE IF EXISTS public.precon_clarifications;
DROP TABLE IF EXISTS public.precon_studies;

DROP FUNCTION IF EXISTS app_private.tg_guard_precon_child_frozen();
DROP FUNCTION IF EXISTS app_private.tg_guard_precon_studies();
DROP SEQUENCE IF EXISTS app_private.precon_study_code_seq;

COMMIT;
