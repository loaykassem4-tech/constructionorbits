-- ============================================================================
-- SQL Test Script: test_site_accounts_importer.sql
-- Phase:           Phase 5D — Site Accounts Workbook Importer
-- Notes:           Run inside a dev/staging transaction only (ends with ROLLBACK).
-- ============================================================================

BEGIN;

-- 1. Verify partial unique index definition blocks duplicate pending/succeeded keys
--    but allows retrying after status = 'failed'.
DO $$
DECLARE
  v_idx text;
BEGIN
  SELECT indexdef INTO v_idx
  FROM pg_indexes
  WHERE schemaname = 'public'
    AND tablename = 'site_import_rows'
    AND indexname = 'uq_site_import_rows_active_idem';

  IF v_idx IS NULL THEN
    RAISE EXCEPTION 'TEST_FAILED: uq_site_import_rows_active_idem index missing';
  END IF;

  IF v_idx NOT ILIKE '%pending%' OR v_idx NOT ILIKE '%succeeded%' THEN
    RAISE EXCEPTION 'TEST_FAILED: partial unique index predicate unexpected: %', v_idx;
  END IF;
END
$$;

-- 2. Confirm RLS is enabled on both tables
DO $$
DECLARE
  v_count integer;
BEGIN
  SELECT COUNT(*) INTO v_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname IN ('site_import_batches', 'site_import_rows')
    AND c.relrowsecurity = true;

  IF v_count <> 2 THEN
    RAISE EXCEPTION 'TEST_FAILED: expected RLS enabled on 2 tables, got %', v_count;
  END IF;
END
$$;

-- 3. Confirm anon/PUBLIC cannot execute any importer RPC
DO $$
DECLARE
  v_fn regprocedure;
  v_fns regprocedure[] := ARRAY[
    'public.begin_site_import_batch(uuid, text, text, integer)'::regprocedure,
    'public.claim_site_import_row(uuid, text, text, text, text, jsonb)'::regprocedure,
    'public.complete_site_import_row(uuid, text, text, uuid, text)'::regprocedure,
    'public.finalize_site_import_batch(uuid, integer, integer, integer, jsonb)'::regprocedure
  ];
BEGIN
  FOREACH v_fn IN ARRAY v_fns LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION 'TEST_FAILED: anon can execute %', v_fn;
    END IF;
    IF has_function_privilege('public', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION 'TEST_FAILED: public can execute %', v_fn;
    END IF;
  END LOOP;
END
$$;

ROLLBACK;
