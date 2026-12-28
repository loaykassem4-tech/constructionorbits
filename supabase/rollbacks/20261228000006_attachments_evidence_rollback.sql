-- ============================================================================
-- Rollback for: 20261228000006_attachments_evidence.sql
-- Project:      Construction Orbits (كونستراكشن أوربتس)
-- Notes:        Refuses to execute if public.attachments contains ANY rows OR
--               if bucket coc-attachments contains ANY objects, preventing
--               evidence loss.
-- ============================================================================

BEGIN;

-- 1. Safety guards: refuse rollback if table or bucket contains data
DO $$
DECLARE
  v_att_count bigint := 0;
  v_obj_count bigint := 0;
BEGIN
  IF to_regclass('public.attachments') IS NOT NULL THEN
    SELECT COUNT(*) INTO v_att_count FROM public.attachments;
    IF v_att_count > 0 THEN
      RAISE EXCEPTION 'ROLLBACK_ABORTED: Cannot drop public.attachments because % row(s) exist (evidence protection).', v_att_count
        USING ERRCODE = '23514';
    END IF;
  END IF;

  SELECT COUNT(*) INTO v_obj_count
  FROM storage.objects
  WHERE bucket_id = 'coc-attachments';

  IF v_obj_count > 0 THEN
    RAISE EXCEPTION 'ROLLBACK_ABORTED: Cannot remove bucket coc-attachments because % object(s) exist (evidence protection).', v_obj_count
      USING ERRCODE = '23514';
  END IF;
END
$$;

-- 2. Drop RPCs
DROP FUNCTION IF EXISTS public.soft_delete_attachment(uuid);
DROP FUNCTION IF EXISTS public.register_attachment(text, uuid, text, text, text, text, text, uuid);

-- 3. Drop storage.objects policies & empty bucket
DROP POLICY IF EXISTS coc_attachments_storage_delete ON storage.objects;
DROP POLICY IF EXISTS coc_attachments_storage_select ON storage.objects;
DROP POLICY IF EXISTS coc_attachments_storage_insert ON storage.objects;

DELETE FROM storage.buckets
WHERE id = 'coc-attachments';

-- 4. Drop public.attachments policy, indexes & table
DROP POLICY IF EXISTS coc_attachments_select ON public.attachments;
DROP INDEX IF EXISTS public.idx_attachments_project_id;
DROP INDEX IF EXISTS public.idx_attachments_entity_active;
DROP TABLE IF EXISTS public.attachments;

-- 5. Drop app_private helpers
DROP FUNCTION IF EXISTS app_private.can_delete_attachment_object(text, uuid);
DROP FUNCTION IF EXISTS app_private.can_select_attachment_object(text, uuid);
DROP FUNCTION IF EXISTS app_private.can_insert_attachment_object(text);
DROP FUNCTION IF EXISTS app_private.can_upload_entity_attachment(text, uuid);
DROP FUNCTION IF EXISTS app_private.can_view_entity_attachment(text, uuid);
DROP FUNCTION IF EXISTS app_private.get_attachment_entity_meta(text, uuid);
DROP FUNCTION IF EXISTS app_private.parse_attachment_storage_path(text);

COMMIT;
