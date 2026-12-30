-- ============================================================================
-- Rollback: 20261230000023_drawings_and_material_submittals_rollback.sql
-- Reverses migration 20261230000023_drawings_and_material_submittals.sql safely.
-- ============================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.record_submittal_decision(uuid, text, text, text, date, text);
DROP FUNCTION IF EXISTS public.submit_submittal_revision(uuid, date, date);
DROP FUNCTION IF EXISTS public.create_submittal_revision(uuid);
DROP FUNCTION IF EXISTS public.create_submittal(uuid, text, text, text, text, text);
DROP FUNCTION IF EXISTS public.link_wir_drawing_revision(uuid, uuid);
DROP FUNCTION IF EXISTS public.get_submittal_newer_review_flags(uuid);

DROP TRIGGER IF EXISTS trg_validate_inspection_drawing_link ON public.inspection_requests;
DROP FUNCTION IF EXISTS app_private.tg_validate_inspection_drawing_link();
DROP INDEX IF EXISTS public.idx_inspection_requests_drawing_revision;
ALTER TABLE public.inspection_requests DROP COLUMN IF EXISTS drawing_revision_id;

ALTER TABLE public.attachments DROP COLUMN IF EXISTS contains_pricing;

UPDATE storage.buckets
SET file_size_limit = 4194304
WHERE id = 'coc-attachments';

DROP TABLE IF EXISTS public.submittal_revisions;
DROP TABLE IF EXISTS public.submittals;
DROP FUNCTION IF EXISTS app_private.tg_guard_submittal_revisions_immutable();

COMMIT;
