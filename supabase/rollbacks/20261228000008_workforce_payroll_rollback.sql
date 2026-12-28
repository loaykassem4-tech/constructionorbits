-- ============================================================================
-- Rollback:  20261228000008_workforce_payroll_rollback.sql
-- Reverses:  supabase/migrations/20261228000008_workforce_payroll.sql
-- ============================================================================

BEGIN;

DROP VIEW IF EXISTS public.v_permanent_unallocated_costs;
DROP VIEW IF EXISTS public.v_workforce_loaded_rates;

DROP FUNCTION IF EXISTS public.reverse_payroll_sheet(uuid, text);
DROP FUNCTION IF EXISTS public.approve_payroll_sheet(uuid, uuid);
DROP FUNCTION IF EXISTS public.create_or_update_payroll_sheet(text, text, date, date, jsonb, uuid, text, uuid);
DROP FUNCTION IF EXISTS public.upsert_worker(text, text, text, text, uuid, text, boolean, numeric, numeric, numeric, numeric, jsonb, numeric, numeric, numeric, text);

DROP INDEX IF EXISTS public.uq_actual_costs_payroll_sheet_project_rev;
DROP INDEX IF EXISTS public.uq_actual_costs_payroll_sheet_project_orig;
ALTER TABLE public.actual_costs DROP CONSTRAINT IF EXISTS actual_costs_amount_nonzero_chk;
ALTER TABLE public.actual_costs DROP COLUMN IF EXISTS reversal_of_id;
ALTER TABLE public.actual_costs DROP COLUMN IF EXISTS is_reversal;
ALTER TABLE public.actual_costs DROP COLUMN IF EXISTS source_payroll_sheet_id;

DROP TRIGGER IF EXISTS trg_guard_payroll_sheet_lines ON public.payroll_sheet_lines;
DROP FUNCTION IF EXISTS app_private.tg_guard_payroll_sheet_lines();
DROP TRIGGER IF EXISTS trg_guard_payroll_sheets ON public.payroll_sheets;
DROP FUNCTION IF EXISTS app_private.tg_guard_payroll_sheets();

DROP TABLE IF EXISTS public.payroll_sheet_lines;
DROP TABLE IF EXISTS public.payroll_sheets;
DROP TABLE IF EXISTS public.workers;

COMMIT;
