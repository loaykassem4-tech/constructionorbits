-- ============================================================================
-- Read-Only Verification Queries — Phase 8A
-- Migration: 20261229000014_field_qa_and_eot.sql
-- Safe to run in Supabase SQL Editor (zero writes).
-- ============================================================================

-- 1. Pre-existing approved/paid IPCs WITHOUT a ready, non-deleted measurement_sheet
--    (Allowed to stay valid; no backfill performed.)
SELECT
  ic.id,
  ic.project_id,
  ic.ipc_number,
  ic.status,
  ic.approved_at,
  ic.paid_at
FROM public.ipc_certificates AS ic
WHERE ic.status IN ('approved', 'paid')
  AND NOT EXISTS (
    SELECT 1
    FROM public.attachments AS a
    WHERE a.entity_type = 'ipc'
      AND a.entity_id = ic.id
      AND a.category = 'measurement_sheet'
      AND a.status = 'ready'
      AND a.deleted_at IS NULL
  )
ORDER BY ic.project_id, ic.ipc_number;

-- 2. Verify new tables exist with RLS enabled and zero direct write privileges
SELECT
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  has_table_privilege('anon', c.oid, 'SELECT') AS anon_select,
  has_table_privilege('authenticated', c.oid, 'INSERT') AS auth_insert,
  has_table_privilege('authenticated', c.oid, 'UPDATE') AS auth_update,
  has_table_privilege('authenticated', c.oid, 'DELETE') AS auth_delete
FROM pg_class AS c
JOIN pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('inspection_requests', 'project_delays')
ORDER BY c.relname;

-- 3. Verify project_delays contains ZERO SAR / financial amount columns
SELECT
  column_name,
  data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'project_delays'
ORDER BY ordinal_position;

-- 4. Verify IPC evidence trigger exists on public.ipc_certificates
SELECT
  tgname,
  pg_get_triggerdef(oid) AS trigger_def
FROM pg_trigger
WHERE tgrelid = 'public.ipc_certificates'::regclass
  AND tgname IN ('trg_ipc_require_measurement_sheet', 'trg_guard_ipc_certificates')
  AND NOT tgisinternal
ORDER BY tgname;

-- 5. Verify both transition_ipc_status overloads (3-arg and 4-arg) exist
SELECT
  n.nspname AS schema_name,
  p.proname AS function_name,
  pg_get_function_identity_arguments(p.oid) AS args,
  p.prosecdef AS is_security_definer,
  p.proconfig AS config,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec
FROM pg_proc AS p
JOIN pg_namespace AS n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'transition_ipc_status'
ORDER BY args;

-- 6. Verify SECURITY DEFINER, search_path='', and grants on all Phase 8A RPCs & helpers
SELECT
  n.nspname AS schema_name,
  p.proname AS function_name,
  pg_get_function_identity_arguments(p.oid) AS args,
  p.prosecdef AS is_security_definer,
  p.proconfig AS config,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec
FROM pg_proc AS p
JOIN pg_namespace AS n ON n.oid = p.pronamespace
WHERE (n.nspname = 'public' AND p.proname IN (
         'create_inspection_request',
         'update_inspection_request_draft',
         'transition_inspection_request',
         'record_inspection_decision',
         'close_inspection_comments',
         'create_inspection_resubmission',
         'create_project_delay',
         'update_project_delay',
         'transition_project_delay',
         'create_attachment_intent',
         'finalize_attachment'
       ))
   OR (n.nspname = 'app_private' AND p.proname IN (
         'next_project_doc_ref',
         'tg_ipc_require_measurement_sheet',
         'get_attachment_lock_mode',
         'can_view_entity_attachment',
         'can_view_attachment_row',
         'can_upload_entity_attachment',
         'can_select_attachment_object'
       ))
ORDER BY schema_name, function_name, args;

-- 7. Verify updated CHECK constraints on public.attachments
SELECT
  conname,
  pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'public.attachments'::regclass
  AND conname IN (
    'attachments_entity_type_check',
    'attachments_category_check',
    'attachments_photo_category_only_daily_log_chk',
    'attachments_signed_form_only_inspection_chk',
    'attachments_financial_claim_entity_chk'
  )
ORDER BY conname;

-- 8. Verify restrictive SELECT policy on public.attachments uses can_view_attachment_row
SELECT
  policyname,
  permissive,
  cmd,
  qual
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename = 'attachments'
  AND policyname = 'coc_attachments_phase7_restrictive_select';

-- 9. Check overdue submitted inspections & upcoming/overdue EOT notices (summary)
SELECT
  (SELECT COUNT(*) FROM public.inspection_requests
   WHERE status = 'submitted'
     AND required_inspection_date < app_private.riyadh_today()) AS overdue_inspections,
  (SELECT COUNT(*) FROM public.inspection_requests
   WHERE status = 'approved_with_comments'
     AND comments_closed_at IS NULL) AS open_comment_inspections,
  (SELECT COUNT(*) FROM public.project_delays
   WHERE notice_sent_date IS NULL
     AND status IN ('open', 'under_review')
     AND notice_due_date <= app_private.riyadh_today() + 7) AS urgent_eot_notices;
