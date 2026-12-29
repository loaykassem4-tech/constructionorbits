-- ============================================================================
-- Rollback: 20261229000011_site_accounts_importer_rollback.sql
-- Project:  Construction Orbits (كونستراكشن أوربتس)
-- Phase:    Phase 5D — Site Accounts Workbook Importer
-- ============================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.finalize_site_import_batch(uuid, integer, integer, integer, jsonb);
DROP FUNCTION IF EXISTS public.complete_site_import_row(uuid, text, text, uuid, text);
DROP FUNCTION IF EXISTS public.claim_site_import_row(uuid, text, text, text, text, jsonb);
DROP FUNCTION IF EXISTS public.begin_site_import_batch(uuid, text, text, integer);

DROP TABLE IF EXISTS public.site_import_rows;
DROP TABLE IF EXISTS public.site_import_batches;

COMMIT;
