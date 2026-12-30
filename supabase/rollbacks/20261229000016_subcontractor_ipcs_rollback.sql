-- ============================================================================
-- Rollback: 20261229000016_subcontractor_ipcs_rollback.sql
-- Reverts:  supabase/migrations/20261229000016_subcontractor_ipcs.sql
-- Notes:    ABORTS if any Phase 9B rows, linked actual_costs, attachments, or
--           SC/SVO counters exist. Never deletes data. Restores Phase 9A
--           constraints and helper bodies. Run inside a transaction.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 0. Safety Guard: Abort if any Phase 9B data exists
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_sc_cnt bigint := 0;
  v_vo_cnt bigint := 0;
  v_ipc_cnt bigint := 0;
  v_adv_cnt bigint := 0;
  v_rel_cnt bigint := 0;
  v_cost_cnt bigint := 0;
  v_att_cnt bigint := 0;
  v_ctr_cnt bigint := 0;
BEGIN
  IF to_regclass('public.subcontractor_contracts') IS NOT NULL THEN
    SELECT COUNT(*) INTO v_sc_cnt FROM public.subcontractor_contracts;
  END IF;
  IF to_regclass('public.subcontract_variations') IS NOT NULL THEN
    SELECT COUNT(*) INTO v_vo_cnt FROM public.subcontract_variations;
  END IF;
  IF to_regclass('public.subcontractor_ipcs') IS NOT NULL THEN
    SELECT COUNT(*) INTO v_ipc_cnt FROM public.subcontractor_ipcs;
  END IF;
  IF to_regclass('public.subcontractor_advances') IS NOT NULL THEN
    SELECT COUNT(*) INTO v_adv_cnt FROM public.subcontractor_advances;
  END IF;
  IF to_regclass('public.subcontractor_retention_releases') IS NOT NULL THEN
    SELECT COUNT(*) INTO v_rel_cnt FROM public.subcontractor_retention_releases;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'actual_costs'
      AND column_name = 'source_subcontractor_ipc_id'
  ) THEN
    EXECUTE 'SELECT COUNT(*) FROM public.actual_costs WHERE source_subcontractor_ipc_id IS NOT NULL'
      INTO v_cost_cnt;
  END IF;

  SELECT COUNT(*) INTO v_att_cnt
  FROM public.attachments
  WHERE entity_type IN ('subcontractor_ipc', 'subcontract_variation');

  SELECT COUNT(*) INTO v_ctr_cnt
  FROM app_private.project_doc_counters
  WHERE doc_type IN ('SC', 'SVO');

  IF v_sc_cnt > 0 OR v_vo_cnt > 0 OR v_ipc_cnt > 0 OR v_adv_cnt > 0
     OR v_rel_cnt > 0 OR v_cost_cnt > 0 OR v_att_cnt > 0 OR v_ctr_cnt > 0 THEN
    RAISE EXCEPTION 'ROLLBACK_ABORTED_DATA_EXISTS: Cannot roll back Phase 9B because data exists (SC: %, SVO: %, IPC: %, Adv: %, Rel: %, Costs: %, Att: %, Counters: %).',
      v_sc_cnt, v_vo_cnt, v_ipc_cnt, v_adv_cnt, v_rel_cnt, v_cost_cnt, v_att_cnt, v_ctr_cnt
      USING ERRCODE = '23503';
  END IF;
END
$$;

-- ----------------------------------------------------------------------------
-- 1. Drop View, RPCs & Private Helpers
-- ----------------------------------------------------------------------------
DROP VIEW IF EXISTS public.v_subcontractor_vs_client_ipc_comparison;

DROP FUNCTION IF EXISTS public.release_subcontractor_retention(uuid, numeric, date, text, text, uuid);
DROP FUNCTION IF EXISTS public.void_subcontractor_ipc(uuid, text, text);
DROP FUNCTION IF EXISTS public.mark_subcontractor_ipc_paid(uuid, text, date, text, text, date);
DROP FUNCTION IF EXISTS public.reject_subcontractor_ipc(uuid, text, text);
DROP FUNCTION IF EXISTS public.approve_subcontractor_ipc(uuid, text, text);
DROP FUNCTION IF EXISTS public.submit_subcontractor_ipc(uuid, text);
DROP FUNCTION IF EXISTS public.create_subcontractor_ipc(uuid, date, date, jsonb, jsonb, text, date);
DROP FUNCTION IF EXISTS public.approve_subcontract_variation(uuid, text);
DROP FUNCTION IF EXISTS public.submit_subcontract_variation(uuid, text);
DROP FUNCTION IF EXISTS public.create_subcontract_variation(uuid, text, jsonb, uuid);
DROP FUNCTION IF EXISTS public.record_subcontractor_advance(uuid, date, numeric, text, text, uuid);
DROP FUNCTION IF EXISTS public.approve_subcontract_opening_balances(uuid);
DROP FUNCTION IF EXISTS public.set_subcontract_opening_balances(uuid, date, numeric, numeric, numeric, jsonb);
DROP FUNCTION IF EXISTS public.approve_subcontractor_contract(uuid, text);
DROP FUNCTION IF EXISTS public.submit_subcontractor_contract(uuid, text);
DROP FUNCTION IF EXISTS public.create_subcontractor_contract(uuid, text, text, text, numeric, numeric, numeric, jsonb, date, text);

DROP FUNCTION IF EXISTS app_private.recalculate_subcontractor_ipc(uuid);
DROP FUNCTION IF EXISTS app_private.get_subcontract_line_prev_certified(uuid, uuid);
DROP FUNCTION IF EXISTS app_private.get_subcontract_line_revised_qty(uuid);
DROP FUNCTION IF EXISTS app_private.get_subcontract_financial_state(uuid);

-- ----------------------------------------------------------------------------
-- 2. Drop Phase 9B actual_costs Column & Indexes (preserve uq_actual_costs_reversal_of_id from 9A)
-- ----------------------------------------------------------------------------
DROP INDEX IF EXISTS public.idx_actual_costs_source_subcontractor_ipc;
DROP INDEX IF EXISTS public.actual_costs_sc_ipc_original_uq;
ALTER TABLE public.actual_costs DROP COLUMN IF EXISTS source_subcontractor_ipc_id;

-- ----------------------------------------------------------------------------
-- 3. Drop Phase 9B Tables & Evidence Trigger
-- ----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_subcontractor_ipc_require_evidence ON public.subcontractor_ipcs;
DROP FUNCTION IF EXISTS app_private.tg_subcontractor_ipc_require_evidence();

DROP TABLE IF EXISTS public.subcontractor_retention_releases;
DROP TABLE IF EXISTS public.subcontractor_ipc_deductions;
DROP TABLE IF EXISTS public.subcontractor_ipc_lines;
DROP TABLE IF EXISTS public.subcontractor_ipcs;
DROP TABLE IF EXISTS public.subcontract_variation_lines;
ALTER TABLE IF EXISTS public.subcontractor_contract_lines
  DROP CONSTRAINT IF EXISTS subcontractor_contract_lines_added_by_vo_fkey;
DROP TABLE IF EXISTS public.subcontract_variations;
DROP TABLE IF EXISTS public.subcontractor_advances;
DROP TABLE IF EXISTS public.subcontractor_contract_lines;
DROP TABLE IF EXISTS public.subcontractor_contracts;

-- ----------------------------------------------------------------------------
-- 4. Restore Phase 9A project_doc_counters & next_project_doc_ref
-- ----------------------------------------------------------------------------
ALTER TABLE app_private.project_doc_counters
  DROP CONSTRAINT IF EXISTS project_doc_counters_doc_type_check;
ALTER TABLE app_private.project_doc_counters
  ADD CONSTRAINT project_doc_counters_doc_type_check
  CHECK (doc_type IN ('WIR', 'MIR', 'SI', 'DE', 'PO', 'GRN'));

CREATE OR REPLACE FUNCTION app_private.next_project_doc_ref(
  p_project_id uuid,
  p_doc_type text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_next integer;
BEGIN
  IF p_project_id IS NULL
     OR p_doc_type IS NULL
     OR p_doc_type NOT IN ('WIR', 'MIR', 'SI', 'DE', 'PO', 'GRN') THEN
    RAISE EXCEPTION 'INVALID_DOC_REF_KEY: نوع المستند أو المشروع غير صالح'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO app_private.project_doc_counters (project_id, doc_type, last_number)
  VALUES (p_project_id, p_doc_type, 1)
  ON CONFLICT (project_id, doc_type)
  DO UPDATE SET last_number = app_private.project_doc_counters.last_number + 1
  RETURNING last_number INTO v_next;

  RETURN p_doc_type || '-' || lpad(v_next::text, 4, '0');
END;
$$;

REVOKE ALL ON FUNCTION app_private.next_project_doc_ref(uuid, text) FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 5. Restore Phase 9A NEW_VERSION_BLOCKED Trigger
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_private.tg_boq_items_block_new_version()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_max_version integer;
  v_has_activities boolean := false;
  v_has_daily_logs boolean := false;
  v_has_actual_costs boolean := false;
  v_has_ipcs boolean := false;
  v_has_vos boolean := false;
BEGIN
  SELECT MAX(b.version_number) INTO v_max_version FROM public.boq_items AS b WHERE b.project_id = NEW.project_id;
  IF v_max_version IS NULL OR NEW.version_number <= v_max_version THEN RETURN NEW; END IF;
  SELECT EXISTS (SELECT 1 FROM public.project_activities AS pa JOIN public.boq_items AS b ON b.id = pa.boq_item_id WHERE b.project_id = NEW.project_id) INTO v_has_activities;
  SELECT EXISTS (SELECT 1 FROM public.site_daily_logs AS sdl WHERE sdl.project_id = NEW.project_id OR sdl.boq_item_id IN (SELECT b.id FROM public.boq_items AS b WHERE b.project_id = NEW.project_id)) INTO v_has_daily_logs;
  SELECT EXISTS (SELECT 1 FROM public.actual_costs AS ac JOIN public.boq_items AS b ON b.id = ac.boq_item_id WHERE b.project_id = NEW.project_id) INTO v_has_actual_costs;
  SELECT EXISTS (SELECT 1 FROM public.ipc_certificates AS ic WHERE ic.project_id = NEW.project_id) INTO v_has_ipcs;
  SELECT EXISTS (SELECT 1 FROM public.change_orders AS co WHERE co.project_id = NEW.project_id) INTO v_has_vos;
  IF v_has_activities OR v_has_daily_logs OR v_has_actual_costs OR v_has_ipcs OR v_has_vos THEN
    RAISE EXCEPTION 'NEW_VERSION_BLOCKED: لا يمكن إنشاء إصدار جديد لجدول الكميات لوجود سجلات مرتبطة (أنشطة: %, يوميات: %, تكاليف: %, مستخلصات: %, أوامر تغيير: %)',
      v_has_activities, v_has_daily_logs, v_has_actual_costs, v_has_ipcs, v_has_vos
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. Restore Phase 9A attachments CHECK constraint
-- ----------------------------------------------------------------------------
ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_entity_type_check;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_entity_type_check CHECK (
    entity_type IN (
      'site_daily_log', 'actual_cost', 'change_order', 'ipc',
      'inspection_request', 'project_delay',
      'purchase_order', 'grn', 'supplier_invoice'
    )
  );

COMMIT;
