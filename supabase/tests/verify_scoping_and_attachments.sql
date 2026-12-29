-- ============================================================================
-- Read-Only Verification Queries — Phase 7A
-- Migration: 20261229000013_scoping_and_attachments.sql
-- Safe to run in Supabase SQL Editor (zero writes).
-- ============================================================================

-- 1. Active site_engineer users with NO active project assignment
--    (They will see zero projects / zero daily logs after Phase 7A rollout!)
SELECT
  up.id,
  up.full_name,
  up.phone,
  up.assigned_project_ids AS legacy_assigned_project_ids
FROM public.user_profiles AS up
WHERE up.role = 'site_engineer'
  AND up.is_active = true
  AND NOT EXISTS (
    SELECT 1
    FROM public.user_project_assignments AS upa
    WHERE upa.user_id = up.id
      AND upa.assigned_from <= app_private.riyadh_today()
      AND (upa.assigned_to IS NULL OR upa.assigned_to >= app_private.riyadh_today())
  )
ORDER BY up.full_name;

-- 2. Verify restrictive policies exist on site_daily_logs & attachments
SELECT
  schemaname,
  tablename,
  policyname,
  permissive,
  cmd
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('site_daily_logs', 'attachments')
ORDER BY tablename, permissive, policyname;

-- 3. Verify coc-attachments bucket settings (private, 4 MB, 5 MIMEs, NO DOCX)
SELECT
  id,
  public,
  file_size_limit,
  allowed_mime_types
FROM storage.buckets
WHERE id = 'coc-attachments';

-- 4. Verify new columns exist on public.attachments
SELECT
  column_name,
  data_type,
  is_nullable,
  column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'attachments'
  AND column_name IN ('status', 'version', 'supersedes_id', 'delete_reason')
ORDER BY column_name;

-- 5. Verify new constraints on public.attachments
SELECT
  conname,
  pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'public.attachments'::regclass
  AND conname IN (
    'attachments_status_chk',
    'attachments_version_chk',
    'attachments_delete_reason_chk',
    'attachments_file_size_limit_chk',
    'attachments_allowed_mime_chk',
    'attachments_category_check',
    'attachments_photo_category_only_daily_log_chk'
  )
ORDER BY conname;

-- 6. Verify SECURITY DEFINER & search_path='' on all Phase 7A RPCs & helpers
SELECT
  n.nspname AS schema_name,
  p.proname AS function_name,
  p.prosecdef AS is_security_definer,
  p.proconfig AS config
FROM pg_proc AS p
JOIN pg_namespace AS n ON n.oid = p.pronamespace
WHERE (n.nspname = 'public' AND p.proname IN (
         'can_read_project',
         'get_daily_log_projects',
         'get_daily_log_boq_options',
         'submit_daily_log',
         'create_attachment_intent',
         'finalize_attachment',
         'delete_record_attachment',
         'soft_delete_attachment',
         'cleanup_stale_pending_attachments'
       ))
   OR (n.nspname = 'app_private' AND p.proname IN (
         'is_assigned_to_project',
         'get_attachment_lock_mode',
         'lock_attachment_parent_share',
         'can_view_entity_attachment',
         'can_upload_entity_attachment',
         'can_insert_attachment_object',
         'can_select_attachment_object',
         'can_delete_attachment_object'
       ))
ORDER BY schema_name, function_name;

-- 7. Count stale pending intents older than 24h
SELECT COUNT(*) AS stale_pending_count
FROM public.attachments
WHERE status = 'pending'
  AND deleted_at IS NULL
  AND created_at < now() - interval '24 hours';

-- 8. Check any legacy DOCX rows still present in public.attachments
SELECT COUNT(*) AS legacy_docx_count
FROM public.attachments
WHERE mime_type = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
