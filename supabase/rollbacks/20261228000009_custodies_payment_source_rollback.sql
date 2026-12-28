-- ============================================================================
-- Rollback:  20261228000009_custodies_payment_source_rollback.sql
-- Reverses:  supabase/migrations/20261228000009_custodies_payment_source.sql
-- ============================================================================

BEGIN;

DROP VIEW IF EXISTS public.v_custody_holder_balances;

DROP FUNCTION IF EXISTS public.record_payroll_payment(uuid, numeric, text, uuid, date, text, text, uuid);
DROP FUNCTION IF EXISTS public.record_field_expense(uuid, date, text, numeric, text, numeric, text, uuid, uuid, text, text, uuid);
DROP FUNCTION IF EXISTS public.issue_custody_tx(uuid, text, numeric, date, uuid, text, text, uuid);
DROP FUNCTION IF EXISTS public.upsert_custody_holder(text, text, text, text, uuid, boolean, text, uuid);

DROP TRIGGER IF EXISTS trg_custody_ledger_append_only ON public.custody_ledger;
DROP FUNCTION IF EXISTS app_private.tg_custody_ledger_append_only();
DROP TABLE IF EXISTS public.custody_ledger;

ALTER TABLE public.actual_costs DROP CONSTRAINT IF EXISTS actual_costs_vat_amount_chk;
ALTER TABLE public.actual_costs DROP CONSTRAINT IF EXISTS actual_costs_vat_pct_chk;
ALTER TABLE public.actual_costs DROP CONSTRAINT IF EXISTS actual_costs_vat_mode_chk;
ALTER TABLE public.actual_costs DROP CONSTRAINT IF EXISTS actual_costs_expense_sub_category_chk;
ALTER TABLE public.actual_costs DROP CONSTRAINT IF EXISTS actual_costs_payment_source_chk;
ALTER TABLE public.actual_costs DROP COLUMN IF EXISTS gross_amount;
ALTER TABLE public.actual_costs DROP COLUMN IF EXISTS vat_amount;
ALTER TABLE public.actual_costs DROP COLUMN IF EXISTS vat_pct;
ALTER TABLE public.actual_costs DROP COLUMN IF EXISTS vat_mode;
ALTER TABLE public.actual_costs DROP COLUMN IF EXISTS expense_sub_category;
ALTER TABLE public.actual_costs DROP COLUMN IF EXISTS custody_holder_id;
ALTER TABLE public.actual_costs DROP COLUMN IF EXISTS payment_source;

DROP TABLE IF EXISTS public.custody_holders;

COMMIT;
