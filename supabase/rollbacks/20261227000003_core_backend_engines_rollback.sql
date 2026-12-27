-- ============================================================================
-- Rollback for: 20261227000003_core_backend_engines.sql
-- Project:      Construction Orbits (كونستراكشن أوربتس)
-- Notes:        Transactional rollback. Refuses to drop any new table holding data.
-- ============================================================================

BEGIN;

-- 1. Safety guard: refuse to drop any new table that contains rows
DO $$
DECLARE
  v_tbl text;
  v_count bigint;
  v_new_tables text[] := ARRAY[
    'ipc_line_items',
    'ipc_certificates',
    'boq_cost_materials',
    'boq_cost_breakdowns',
    'material_price_catalog',
    'project_financials'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_new_tables LOOP
    IF to_regclass('public.' || v_tbl) IS NOT NULL THEN
      EXECUTE format('SELECT COUNT(*) FROM public.%I', v_tbl) INTO v_count;
      IF v_count > 0 THEN
        RAISE EXCEPTION 'ROLLBACK_ABORTED: Cannot drop public.% because it contains % row(s). Archive or clear data manually first; no data was deleted.', v_tbl, v_count
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END LOOP;
END
$$;

-- 2. Drop Engine 3, Engine 2 & Engine 1 views & RPCs
DROP VIEW IF EXISTS public.v_procurement_risk_alerts;
DROP FUNCTION IF EXISTS public.upsert_procurement_item(uuid, text, uuid, uuid, text, boolean, date, date, text, date, text, date, date, text, text, integer, date);
DROP FUNCTION IF EXISTS public.upsert_project_activity(uuid, text, text, uuid, uuid, text, text, text, numeric, text, numeric, numeric, integer, date, date, numeric, text, uuid);
DROP FUNCTION IF EXISTS public.create_project_with_client(text, text, text, date, date, text, numeric, uuid, text, text, text, text, text, text);

DROP FUNCTION IF EXISTS public.transition_ipc_status(uuid, text, text);
DROP FUNCTION IF EXISTS public.create_draft_ipc(uuid, text, date, date, jsonb, numeric, numeric, numeric, numeric, numeric);
DROP FUNCTION IF EXISTS public.approve_change_order(uuid, jsonb);

DROP VIEW IF EXISTS public.v_boq_margin_and_risk_alerts;
DROP FUNCTION IF EXISTS public.upsert_boq_cost_breakdown(uuid, numeric, numeric, numeric, numeric, numeric, numeric, numeric, uuid, text, jsonb, text);
DROP FUNCTION IF EXISTS public.add_material_catalog_price(text, text, text, text, numeric, text, text, date, boolean);

-- 3. Drop triggers & trigger functions on existing tables
DROP TRIGGER IF EXISTS trg_guard_change_orders_truncate ON public.change_orders;
DROP TRIGGER IF EXISTS trg_guard_change_orders ON public.change_orders;
DROP FUNCTION IF EXISTS app_private.tg_guard_change_orders_truncate();
DROP FUNCTION IF EXISTS app_private.tg_guard_change_orders();

DROP TRIGGER IF EXISTS trg_boq_items_block_new_version ON public.boq_items;
DROP FUNCTION IF EXISTS app_private.tg_boq_items_block_new_version();

DROP TRIGGER IF EXISTS trg_boq_items_line_uid ON public.boq_items;
DROP FUNCTION IF EXISTS app_private.tg_boq_items_line_uid();

-- 3. Drop new tables (in FK dependency order; already verified empty above)
DROP TABLE IF EXISTS public.ipc_line_items;
DROP TABLE IF EXISTS public.ipc_certificates;
DROP TABLE IF EXISTS public.boq_cost_materials;
DROP TABLE IF EXISTS public.boq_cost_breakdowns;
DROP TABLE IF EXISTS public.material_price_catalog;
DROP TABLE IF EXISTS public.project_financials;

DROP FUNCTION IF EXISTS app_private.tg_guard_ipc_line_items();
DROP FUNCTION IF EXISTS app_private.tg_guard_ipc_certificates();
DROP FUNCTION IF EXISTS app_private.tg_guard_material_price_catalog();

-- 4. Drop additive columns on existing tables
ALTER TABLE public.procurement_items
  DROP CONSTRAINT IF EXISTS procurement_items_lead_time_days_chk,
  DROP COLUMN IF EXISTS required_on_site_date,
  DROP COLUMN IF EXISTS lead_time_days;

ALTER TABLE public.project_activities
  DROP CONSTRAINT IF EXISTS project_activities_planned_man_hours_chk,
  DROP COLUMN IF EXISTS planned_man_hours,
  DROP COLUMN IF EXISTS productivity_rate_id;

ALTER TABLE public.boq_items
  DROP CONSTRAINT IF EXISTS boq_items_project_line_uid_version_key;
DROP INDEX IF EXISTS public.idx_boq_items_project_line_uid;
ALTER TABLE public.boq_items
  DROP COLUMN IF EXISTS line_uid;

-- 5. Drop shared G1 helpers
DROP FUNCTION IF EXISTS app_private.write_audit_log(text, uuid, text, uuid, text, jsonb, jsonb, text);
DROP FUNCTION IF EXISTS app_private.require_actor_role(text[]);
DROP FUNCTION IF EXISTS app_private.riyadh_today();

COMMIT;
