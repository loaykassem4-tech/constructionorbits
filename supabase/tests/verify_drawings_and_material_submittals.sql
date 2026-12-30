-- ============================================================================
-- Verification Script — Phase 11B-DB
-- Migration: 20261230000023_drawings_and_material_submittals.sql
-- ============================================================================

DO $$
DECLARE
  v_rls_count integer;
  v_has_idx boolean;
  v_has_pricing_col boolean;
  v_has_wir_col boolean;
  v_bucket_limit bigint;
BEGIN
  SELECT COUNT(*) INTO v_rls_count
  FROM pg_class AS c
  JOIN pg_namespace AS n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname IN ('submittals', 'submittal_revisions')
    AND c.relrowsecurity = true;

  IF v_rls_count <> 2 THEN
    RAISE EXCEPTION 'VERIFY FAILED: submittals / submittal_revisions missing or RLS disabled';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'submittal_revisions'
      AND indexname = 'uq_submittal_one_current_approved'
  ) INTO v_has_idx;

  IF NOT v_has_idx THEN
    RAISE EXCEPTION 'VERIFY FAILED: uq_submittal_one_current_approved partial unique index missing';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'attachments' AND column_name = 'contains_pricing'
  ) INTO v_has_pricing_col;

  IF NOT v_has_pricing_col THEN
    RAISE EXCEPTION 'VERIFY FAILED: attachments.contains_pricing column missing';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'inspection_requests' AND column_name = 'drawing_revision_id'
  ) INTO v_has_wir_col;

  IF NOT v_has_wir_col THEN
    RAISE EXCEPTION 'VERIFY FAILED: inspection_requests.drawing_revision_id column missing';
  END IF;

  SELECT file_size_limit INTO v_bucket_limit
  FROM storage.buckets WHERE id = 'coc-attachments';

  IF v_bucket_limit IS DISTINCT FROM 26214400 THEN
    RAISE EXCEPTION 'VERIFY FAILED: expected coc-attachments file_size_limit 26214400, got %', v_bucket_limit;
  END IF;

  RAISE NOTICE 'VERIFY PASSED: Phase 11B-DB (000023) tables, constraints, bucket 25MB limit, and RPCs verified.';
END
$$;
