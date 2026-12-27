-- ============================================================================
-- Rollback for: 20261227000005_vo_and_actual_costs_rpcs.sql
-- Project:      Construction Orbits (كونستراكشن أوربتس)
-- Notes:        Transactional rollback. Restores previous policies and grants
--               on public.change_orders and public.actual_costs exactly.
--               Refuses to drop columns holding non-NULL data.
-- ============================================================================

BEGIN;

-- 1. Safety guard: refuse to drop columns containing non-NULL data
DO $$
DECLARE
  v_count bigint;
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'change_orders' AND column_name = 'rejection_reason'
  ) THEN
    SELECT COUNT(*) INTO v_count FROM public.change_orders WHERE rejection_reason IS NOT NULL;
    IF v_count > 0 THEN
      RAISE EXCEPTION 'ROLLBACK_ABORTED: Cannot drop change_orders.rejection_reason because % row(s) contain data.', v_count
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'actual_costs' AND column_name = 'idempotency_key'
  ) THEN
    SELECT COUNT(*) INTO v_count FROM public.actual_costs WHERE idempotency_key IS NOT NULL;
    IF v_count > 0 THEN
      RAISE EXCEPTION 'ROLLBACK_ABORTED: Cannot drop actual_costs.idempotency_key because % row(s) contain data.', v_count
        USING ERRCODE = '23514';
    END IF;
  END IF;
END
$$;

-- 2. Drop new RPCs
DROP FUNCTION IF EXISTS public.record_actual_cost(uuid, uuid, date, public.cost_category, numeric, text, text, boolean, boolean, uuid);
DROP FUNCTION IF EXISTS public.reject_change_order(uuid, text);
DROP FUNCTION IF EXISTS public.submit_change_order(uuid);
DROP FUNCTION IF EXISTS public.create_change_order(uuid, text, text, integer, boolean);

-- 3. Restore previous RLS policies & grants on change_orders and actual_costs
DROP POLICY IF EXISTS coc_actual_costs_select_financial_roles ON public.actual_costs;
CREATE POLICY coc_actual_costs_select_financial_roles
  ON public.actual_costs
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
  );

DROP POLICY IF EXISTS coc_actual_costs_write_finance_roles ON public.actual_costs;
CREATE POLICY coc_actual_costs_write_finance_roles
  ON public.actual_costs
  FOR ALL
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'finance'])
  )
  WITH CHECK (
    app_private.has_any_role(ARRAY['admin', 'pm', 'finance'])
  );

DROP POLICY IF EXISTS coc_change_orders_write ON public.change_orders;
CREATE POLICY coc_change_orders_write
  ON public.change_orders
  FOR ALL
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office'])
  )
  WITH CHECK (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office'])
  );

GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.change_orders TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.actual_costs TO authenticated;

-- 4. Drop unique indexes and additive columns
DROP INDEX IF EXISTS public.uq_actual_costs_actor_idempotency_key;
ALTER TABLE public.actual_costs
  DROP COLUMN IF EXISTS idempotency_key;

DROP INDEX IF EXISTS public.uq_change_orders_project_co_number_norm;
ALTER TABLE public.change_orders
  DROP COLUMN IF EXISTS rejection_reason;

COMMIT;
