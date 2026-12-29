-- ============================================================================
-- Migration: 20261229000011_site_accounts_importer.sql
-- Project:   Construction Orbits (كونستراكشن أوربتس)
-- Phase:     Phase 5D — Site Accounts Workbook Importer Audit Log & Global Idempotency
-- Notes:     Additive and reversible. Do NOT apply directly to production.
--            - Enforces GLOBAL cross-user idempotency via partial unique index:
--              WHERE status IN ('pending', 'succeeded')
--            - Claim-before-execute pattern: claim_site_import_row -> target RPC ->
--              complete_site_import_row (releases key on failure while retaining row).
--            - Restricted strictly to admin, pm, finance.
--            - See supabase/rollbacks/20261229000011_site_accounts_importer_rollback.sql
--              and supabase/tests/verify_site_accounts_importer.sql.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Table: public.site_import_batches
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.site_import_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  file_name text NOT NULL,
  file_sha256 text NOT NULL CHECK (file_sha256 ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'in_progress'
    CHECK (status IN ('in_progress', 'completed', 'partial', 'failed')),
  total_rows integer NOT NULL DEFAULT 0 CHECK (total_rows >= 0),
  succeeded_count integer NOT NULL DEFAULT 0 CHECK (succeeded_count >= 0),
  skipped_duplicates_count integer NOT NULL DEFAULT 0 CHECK (skipped_duplicates_count >= 0),
  failed_count integer NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  imported_by uuid NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_site_import_batches_project_imported
  ON public.site_import_batches (project_id, imported_at DESC);

-- ----------------------------------------------------------------------------
-- 2. Table: public.site_import_rows
--    Partial unique index allows re-trying failed rows while blocking
--    concurrent or repeat imports of pending/succeeded keys across ALL users.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.site_import_rows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES public.site_import_batches(id) ON DELETE CASCADE,
  sheet_name text NOT NULL,
  row_ref text NOT NULL,
  row_kind text NOT NULL CHECK (
    row_kind IN ('worker', 'custody_advance', 'field_expense', 'custody_settlement', 'payroll_sheet')
  ),
  idempotency_key text NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'succeeded', 'skipped_duplicate', 'failed')),
  target_table text,
  target_id uuid,
  error_message text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  claimed_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_site_import_rows_active_idem
  ON public.site_import_rows (idempotency_key)
  WHERE status IN ('pending', 'succeeded');

CREATE INDEX IF NOT EXISTS idx_site_import_rows_batch
  ON public.site_import_rows (batch_id);

-- ----------------------------------------------------------------------------
-- 3. Strict RLS & Privileges (admin, pm, finance ONLY; RPC-only writes)
-- ----------------------------------------------------------------------------
ALTER TABLE public.site_import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_import_rows ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.site_import_batches FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.site_import_rows FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.site_import_batches FROM authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.site_import_rows FROM authenticated;
GRANT SELECT ON TABLE public.site_import_batches TO authenticated;
GRANT SELECT ON TABLE public.site_import_rows TO authenticated;

DROP POLICY IF EXISTS coc_site_import_batches_select ON public.site_import_batches;
CREATE POLICY coc_site_import_batches_select
  ON public.site_import_batches FOR SELECT TO authenticated
  USING (app_private.has_any_role(ARRAY['admin', 'pm', 'finance']));

DROP POLICY IF EXISTS coc_site_import_rows_select ON public.site_import_rows;
CREATE POLICY coc_site_import_rows_select
  ON public.site_import_rows FOR SELECT TO authenticated
  USING (app_private.has_any_role(ARRAY['admin', 'pm', 'finance']));

-- ----------------------------------------------------------------------------
-- 4. RPC: public.begin_site_import_batch (admin, pm, finance)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.begin_site_import_batch(
  p_project_id uuid,
  p_file_name text,
  p_file_sha256 text,
  p_total_rows integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_batch public.site_import_batches%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'finance']);

  IF p_project_id IS NULL OR NULLIF(btrim(COALESCE(p_file_name, '')), '') IS NULL THEN
    RAISE EXCEPTION 'INVALID_IMPORT_BATCH: معرف المشروع واسم الملف مطلوبان'
      USING ERRCODE = '22023';
  END IF;

  IF lower(btrim(COALESCE(p_file_sha256, ''))) !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'INVALID_SHA256: بصمة الملف غير صالحة'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.site_import_batches (
    project_id, file_name, file_sha256, total_rows, imported_by
  ) VALUES (
    p_project_id, btrim(p_file_name), lower(btrim(p_file_sha256)),
    GREATEST(COALESCE(p_total_rows, 0), 0), v_actor.actor_id
  )
  RETURNING * INTO v_batch;

  PERFORM app_private.write_audit_log(
    'site_import_batches', v_batch.id, 'site_import_batch_started',
    v_actor.actor_id, v_actor.actor_role, NULL, to_jsonb(v_batch), NULL
  );

  RETURN to_jsonb(v_batch);
END;
$$;

REVOKE ALL ON FUNCTION public.begin_site_import_batch(uuid, text, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.begin_site_import_batch(uuid, text, text, integer) TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. RPC: public.claim_site_import_row (admin, pm, finance)
--    Claim-before-execute: inserts 'pending' with ON CONFLICT DO NOTHING.
--    Returns claimed: true + row_id, OR claimed: false (duplicate active key).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.claim_site_import_row(
  p_batch_id uuid,
  p_sheet_name text,
  p_row_ref text,
  p_row_kind text,
  p_idempotency_key text,
  p_payload jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_key text := NULLIF(btrim(COALESCE(p_idempotency_key, '')), '');
  v_row public.site_import_rows%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'finance']);

  IF p_batch_id IS NULL OR v_key IS NULL THEN
    RAISE EXCEPTION 'INVALID_CLAIM_INPUT: معرف الدفعة ومفتاح منع التكرار مطلوبان'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.site_import_rows (
    batch_id, sheet_name, row_ref, row_kind, idempotency_key,
    status, payload, claimed_by
  ) VALUES (
    p_batch_id, btrim(COALESCE(p_sheet_name, '')), btrim(COALESCE(p_row_ref, '')),
    p_row_kind, v_key, 'pending', COALESCE(p_payload, '{}'::jsonb), v_actor.actor_id
  )
  ON CONFLICT (idempotency_key) WHERE status IN ('pending', 'succeeded')
  DO NOTHING
  RETURNING * INTO v_row;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'claimed', true,
      'row_id', v_row.id,
      'idempotency_key', v_key
    );
  END IF;

  -- Record a separate skipped_duplicate audit entry without touching the active row
  INSERT INTO public.site_import_rows (
    batch_id, sheet_name, row_ref, row_kind, idempotency_key,
    status, error_message, payload, claimed_by, completed_at
  ) VALUES (
    p_batch_id, btrim(COALESCE(p_sheet_name, '')), btrim(COALESCE(p_row_ref, '')),
    p_row_kind, v_key, 'skipped_duplicate', 'Duplicate active idempotency key',
    COALESCE(p_payload, '{}'::jsonb), v_actor.actor_id, now()
  )
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'claimed', false,
    'row_id', v_row.id,
    'idempotency_key', v_key
  );
END;
$$;

REVOKE ALL ON FUNCTION public.claim_site_import_row(uuid, text, text, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_site_import_row(uuid, text, text, text, text, jsonb) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. RPC: public.complete_site_import_row (admin, pm, finance)
--    Finalizes a claimed row to 'succeeded' or 'failed'.
--    Setting status = 'failed' keeps the audit log row while releasing the
--    partial unique index key for safe retry.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.complete_site_import_row(
  p_row_id uuid,
  p_status text,
  p_target_table text DEFAULT NULL,
  p_target_id uuid DEFAULT NULL,
  p_error_message text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_row public.site_import_rows%ROWTYPE;
  v_status text := lower(btrim(COALESCE(p_status, '')));
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'finance']);

  IF v_status NOT IN ('succeeded', 'failed') THEN
    RAISE EXCEPTION 'INVALID_ROW_STATUS: الحالة يجب أن تكون succeeded أو failed'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.site_import_rows
  SET
    status = v_status,
    target_table = NULLIF(btrim(COALESCE(p_target_table, '')), ''),
    target_id = p_target_id,
    error_message = CASE WHEN v_status = 'failed' THEN NULLIF(btrim(COALESCE(p_error_message, '')), '') ELSE NULL END,
    completed_at = now()
  WHERE id = p_row_id
    AND status = 'pending'
  RETURNING * INTO v_row;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND_OR_FINALIZED: سطر الاستيراد غير موجود أو تم إنهاؤه مسبقاً'
      USING ERRCODE = 'P0002';
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.complete_site_import_row(uuid, text, text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_site_import_row(uuid, text, text, uuid, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 7. RPC: public.finalize_site_import_batch (admin, pm, finance)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.finalize_site_import_batch(
  p_batch_id uuid,
  p_succeeded_count integer,
  p_skipped_duplicates_count integer,
  p_failed_count integer,
  p_summary jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_batch public.site_import_batches%ROWTYPE;
  v_status text;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'finance']);

  v_status := CASE
    WHEN COALESCE(p_failed_count, 0) > 0 AND COALESCE(p_succeeded_count, 0) > 0 THEN 'partial'
    WHEN COALESCE(p_failed_count, 0) > 0 AND COALESCE(p_succeeded_count, 0) = 0 THEN 'failed'
    ELSE 'completed'
  END;

  UPDATE public.site_import_batches
  SET
    status = v_status,
    succeeded_count = GREATEST(COALESCE(p_succeeded_count, 0), 0),
    skipped_duplicates_count = GREATEST(COALESCE(p_skipped_duplicates_count, 0), 0),
    failed_count = GREATEST(COALESCE(p_failed_count, 0), 0),
    summary = COALESCE(p_summary, '{}'::jsonb),
    completed_at = now()
  WHERE id = p_batch_id
  RETURNING * INTO v_batch;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: دفعة الاستيراد غير موجودة' USING ERRCODE = 'P0002';
  END IF;

  PERFORM app_private.write_audit_log(
    'site_import_batches', v_batch.id, 'site_import_batch_finalized',
    v_actor.actor_id, v_actor.actor_role, NULL, to_jsonb(v_batch), NULL
  );

  RETURN to_jsonb(v_batch);
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_site_import_batch(uuid, integer, integer, integer, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalize_site_import_batch(uuid, integer, integer, integer, jsonb) TO authenticated;

COMMIT;
