-- ============================================================================
-- Rollback: 20261229000017_guarantees_insurance_rollback.sql
-- Reverts:  supabase/migrations/20261229000017_guarantees_insurance.sql
-- Amendment F: ABORTS (never deletes) if any rows exist in either new table,
--              any guarantee_insurance attachment/intent exists, or any
--              Storage object exists under a guarantee_insurance path.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_pgi_cnt bigint := 0;
  v_ext_cnt bigint := 0;
  v_att_cnt bigint := 0;
  v_obj_cnt bigint := 0;
BEGIN
  IF to_regclass('public.project_guarantees_insurances') IS NOT NULL THEN
    LOCK TABLE public.project_guarantees_insurances IN ACCESS EXCLUSIVE MODE;
    SELECT COUNT(*) INTO v_pgi_cnt FROM public.project_guarantees_insurances;
  END IF;
  IF to_regclass('public.guarantee_extensions') IS NOT NULL THEN
    LOCK TABLE public.guarantee_extensions IN ACCESS EXCLUSIVE MODE;
    SELECT COUNT(*) INTO v_ext_cnt FROM public.guarantee_extensions;
  END IF;

  SELECT COUNT(*) INTO v_att_cnt
  FROM public.attachments
  WHERE entity_type = 'guarantee_insurance' OR project_id IS NULL;

  SELECT COUNT(*) INTO v_obj_cnt
  FROM storage.objects
  WHERE bucket_id = 'coc-attachments'
    AND (name LIKE 'company/guarantee_insurance/%' OR name LIKE '%/guarantee_insurance/%');

  IF v_pgi_cnt > 0 OR v_ext_cnt > 0 OR v_att_cnt > 0 OR v_obj_cnt > 0 THEN
    RAISE EXCEPTION 'ROLLBACK_ABORTED_DATA_EXISTS: Cannot roll back Phase 9C because data exists (PGI: %, Ext: %, Att: %, Storage: %).',
      v_pgi_cnt, v_ext_cnt, v_att_cnt, v_obj_cnt
      USING ERRCODE = '23503';
  END IF;
END
$$;

DROP VIEW IF EXISTS public.v_guarantee_alerts;

DROP FUNCTION IF EXISTS public.cancel_guarantee(uuid, text);
DROP FUNCTION IF EXISTS public.claim_guarantee(uuid, numeric, text);
DROP FUNCTION IF EXISTS public.release_guarantee(uuid, text);
DROP FUNCTION IF EXISTS public.adjust_guarantee_amount(uuid, numeric, text);
DROP FUNCTION IF EXISTS public.extend_guarantee(uuid, date, date, text);
DROP FUNCTION IF EXISTS public.update_guarantee_insurance(uuid, text, text, numeric);
DROP FUNCTION IF EXISTS public.create_guarantee_insurance(text, text, text, uuid, uuid, text, text, text, numeric, numeric, date, date, text, uuid);

DROP TABLE IF EXISTS public.guarantee_extensions;
DROP FUNCTION IF EXISTS app_private.tg_guarantee_extensions_immutable();
DROP TABLE IF EXISTS public.project_guarantees_insurances;

ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_project_id_required_chk;
ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_entity_type_check;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_entity_type_check CHECK (
    entity_type IN (
      'site_daily_log', 'actual_cost', 'change_order', 'ipc',
      'inspection_request', 'project_delay',
      'purchase_order', 'grn', 'supplier_invoice',
      'subcontractor_ipc', 'subcontract_variation'
    )
  );
ALTER TABLE public.attachments ALTER COLUMN project_id SET NOT NULL;

COMMIT;
