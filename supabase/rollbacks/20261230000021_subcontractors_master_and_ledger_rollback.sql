-- ============================================================================
-- Rollback: 20261230000021_subcontractors_master_and_ledger_rollback.sql
-- Reverses migration 20261230000021_subcontractors_master_and_ledger.sql safely.
-- ============================================================================

BEGIN;

DROP VIEW IF EXISTS public.v_subcontractor_contract_ledger;

DROP FUNCTION IF EXISTS public.link_subcontractor_contract(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.update_subcontractor(uuid, text, text, text, text, text, text, text, text, boolean);
DROP FUNCTION IF EXISTS public.create_subcontractor(text, text, text, text, text, text, text, text);

DROP INDEX IF EXISTS public.idx_subcontractor_contracts_subcontractor_id;
ALTER TABLE public.subcontractor_contracts
  DROP COLUMN IF EXISTS subcontractor_id;

DROP TABLE IF EXISTS public.subcontractors;

COMMIT;
