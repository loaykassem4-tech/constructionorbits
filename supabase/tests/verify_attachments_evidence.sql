-- ============================================================================
-- Read-Only Verification Queries — Attachments & Evidence Engine
-- Migration: 20261228000006_attachments_evidence.sql
-- Strictly SELECT-only; safe to run before or after applying the migration.
-- ============================================================================

-- 1. Verify public.attachments exists, RLS enabled, and authenticated has SELECT ONLY
SELECT c.relname AS table_name,
       c.relrowsecurity AS rls_enabled,
       has_table_privilege('anon', c.oid, 'SELECT') AS anon_select,
       has_table_privilege('authenticated', c.oid, 'SELECT') AS auth_select,
       has_table_privilege('authenticated', c.oid, 'INSERT') AS auth_insert,
       has_table_privilege('authenticated', c.oid, 'UPDATE') AS auth_update,
       has_table_privilege('authenticated', c.oid, 'DELETE') AS auth_delete
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname = 'attachments';
-- Expected: rls_enabled=true, anon_select=false, auth_select=true, auth_insert/update/delete=false

-- 2. Verify policies on public.attachments (only SELECT expected)
SELECT policyname, cmd, roles, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename = 'attachments'
ORDER BY policyname;

-- 3. Verify partial index on (entity_type, entity_id) WHERE deleted_at IS NULL
SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename = 'attachments'
ORDER BY indexname;

-- 4. Verify bucket coc-attachments is private with 4MB limit and allowed MIME types
SELECT id, name, public, file_size_limit, allowed_mime_types
FROM storage.buckets
WHERE id = 'coc-attachments';
-- Expected: public=false, file_size_limit=4194304

-- 5. Verify storage.objects policies for coc-attachments (INSERT/SELECT/DELETE only — NO UPDATE)
SELECT policyname, cmd, roles, qual, with_check
FROM pg_policies
WHERE schemaname = 'storage'
  AND tablename = 'objects'
  AND policyname LIKE 'coc_attachments_storage_%'
ORDER BY policyname;

-- 6. Verify RPCs (SECURITY DEFINER, search_path='', anon denied)
SELECT p.proname,
       pg_get_function_identity_arguments(p.oid) AS identity_args,
       p.prosecdef AS is_security_definer,
       p.proconfig AS config_settings,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_can_exec
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('register_attachment', 'soft_delete_attachment')
ORDER BY p.proname;

-- 7. Verify app_private helpers exist and anon denied
SELECT p.proname,
       p.prosecdef AS is_security_definer,
       p.proconfig AS config_settings,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_exec
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'app_private'
  AND p.proname IN (
    'parse_attachment_storage_path',
    'get_attachment_entity_meta',
    'can_view_entity_attachment',
    'can_upload_entity_attachment',
    'can_insert_attachment_object',
    'can_select_attachment_object',
    'can_delete_attachment_object'
  )
ORDER BY p.proname;
