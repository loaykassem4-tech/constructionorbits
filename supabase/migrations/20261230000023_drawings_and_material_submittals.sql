-- ============================================================================
-- Migration: 20261230000023_drawings_and_material_submittals.sql
-- Project:   Construction Orbits (كونستراكشن أوربتس)
-- Phase:     Phase 11B-DB — Drawings (SD) & Material Submittals (MS),
--            Direct-to-Storage 25 MB Support, Pricing File Isolation, WIR Link
--
-- Notes:
--   - Strictly additive & reversible. Never edits earlier migrations.
--   - Tables:
--       * public.submittals (SD / MS, unique per project & type)
--       * public.submittal_revisions (Rev 00, 01..., partial unique index for
--         at most one current approved/approved_as_noted revision per item)
--   - Immutability: decided revisions cannot be edited except atomic
--     approved|approved_as_noted -> superseded transition.
--   - Consultant decision RPC enforces mandatory stamped consultant form
--     (category = 'signed_consultant_form', status = 'ready', deleted_at IS NULL),
--     no self-approval except audited admin override, and atomic supersede.
--   - Attachments extension:
--       * Adds entity_type = 'submittal_revision' and contains_pricing boolean.
--       * Raises bucket coc-attachments & submittal_revision size cap to 25 MB
--         (26214400 bytes) while keeping 4 MB (4194304 bytes) for all other types.
--       * site_engineer can ONLY read current approved non-pricing files on
--         assigned projects (enforced in RLS & storage.objects helper).
--   - Optional WIR link: inspection_requests.drawing_revision_id (same project, WIR + SD only).
--
-- See:
--   - supabase/rollbacks/20261230000023_drawings_and_material_submittals_rollback.sql
--   - supabase/tests/verify_drawings_and_material_submittals.sql
--   - supabase/tests/test_drawings_and_material_submittals.sql
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Tables: public.submittals & public.submittal_revisions
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.submittals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  submittal_type text NOT NULL CHECK (submittal_type IN ('SD', 'MS')),
  submittal_no text NOT NULL CHECK (char_length(btrim(submittal_no)) > 0 AND char_length(submittal_no) <= 60),
  title text NOT NULL CHECK (char_length(btrim(title)) > 0 AND char_length(title) <= 250),
  discipline text NOT NULL CHECK (
    discipline IN (
      'civil', 'architectural', 'structural', 'electrical',
      'mechanical', 'plumbing', 'hvac', 'fire_fighting', 'landscape', 'other'
    )
  ),
  description text NULL CHECK (description IS NULL OR char_length(description) <= 2000),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_submittals_project_type_no UNIQUE (project_id, submittal_type, submittal_no)
);

CREATE INDEX IF NOT EXISTS idx_submittals_project_type_disc
  ON public.submittals (project_id, submittal_type, discipline, created_at DESC);

DROP TRIGGER IF EXISTS trg_submittals_updated_at ON public.submittals;
CREATE TRIGGER trg_submittals_updated_at
  BEFORE UPDATE ON public.submittals
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_set_updated_at();

CREATE TABLE IF NOT EXISTS public.submittal_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submittal_id uuid NOT NULL REFERENCES public.submittals(id) ON DELETE RESTRICT,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  revision_no integer NOT NULL DEFAULT 0 CHECK (revision_no >= 0),
  revision_code text GENERATED ALWAYS AS ('Rev ' || lpad(revision_no::text, 2, '0')) STORED,
  status text NOT NULL DEFAULT 'draft' CHECK (
    status IN (
      'draft',
      'submitted',
      'approved',
      'approved_as_noted',
      'revise_and_resubmit',
      'rejected',
      'superseded'
    )
  ),
  submitted_date date NULL,
  required_response_date date NULL,
  consultant_decision_date date NULL,
  consultant_name text NULL CHECK (consultant_name IS NULL OR char_length(btrim(consultant_name)) <= 200),
  consultant_comments text NULL CHECK (consultant_comments IS NULL OR char_length(consultant_comments) <= 4000),
  superseded_by_revision_id uuid NULL REFERENCES public.submittal_revisions(id) ON DELETE RESTRICT,
  created_by uuid NOT NULL,
  submitted_by uuid NULL,
  submitted_at timestamptz NULL,
  decided_by uuid NULL,
  decided_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_submittal_revisions_item_rev UNIQUE (submittal_id, revision_no),
  CONSTRAINT submittal_revisions_resp_date_chk CHECK (
    required_response_date IS NULL
    OR submitted_date IS NULL
    OR required_response_date >= submitted_date
  ),
  CONSTRAINT submittal_revisions_superseded_ref_chk CHECK (
    status <> 'superseded' OR superseded_by_revision_id IS NOT NULL
  )
);

-- DB-enforced guarantee: at most ONE current approved/approved_as_noted revision per submittal
CREATE UNIQUE INDEX IF NOT EXISTS uq_submittal_one_current_approved
  ON public.submittal_revisions (submittal_id)
  WHERE status IN ('approved', 'approved_as_noted');

CREATE INDEX IF NOT EXISTS idx_submittal_revisions_project_status_due
  ON public.submittal_revisions (project_id, status, required_response_date);

CREATE INDEX IF NOT EXISTS idx_submittal_revisions_submittal_rev
  ON public.submittal_revisions (submittal_id, revision_no DESC);

DROP TRIGGER IF EXISTS trg_submittal_revisions_updated_at ON public.submittal_revisions;
CREATE TRIGGER trg_submittal_revisions_updated_at
  BEFORE UPDATE ON public.submittal_revisions
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_set_updated_at();

-- Immutability guard: decided revisions are immutable except approved/approved_as_noted -> superseded
CREATE OR REPLACE FUNCTION app_private.tg_guard_submittal_revisions_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'IMMUTABLE_SUBMITTAL_REVISION: لا يمكن حذف إصدارات الاعتمادات والمخططات'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.status IN ('revise_and_resubmit', 'rejected', 'superseded') THEN
      RAISE EXCEPTION 'IMMUTABLE_SUBMITTAL_REVISION: الإصدارات المحسومة غير قابلة للتعديل'
        USING ERRCODE = '42501';
    END IF;

    IF OLD.status IN ('approved', 'approved_as_noted') THEN
      -- ONLY allowed transition from approved/approved_as_noted is atomic supersede
      IF NEW.status = 'superseded'
         AND NEW.superseded_by_revision_id IS NOT NULL
         AND NEW.id = OLD.id
         AND NEW.submittal_id = OLD.submittal_id
         AND NEW.project_id = OLD.project_id
         AND NEW.revision_no = OLD.revision_no
         AND NEW.submitted_date IS NOT DISTINCT FROM OLD.submitted_date
         AND NEW.required_response_date IS NOT DISTINCT FROM OLD.required_response_date
         AND NEW.consultant_decision_date IS NOT DISTINCT FROM OLD.consultant_decision_date
         AND NEW.consultant_name IS NOT DISTINCT FROM OLD.consultant_name
         AND NEW.consultant_comments IS NOT DISTINCT FROM OLD.consultant_comments
         AND NEW.created_by = OLD.created_by
         AND NEW.decided_by IS NOT DISTINCT FROM OLD.decided_by
         AND NEW.decided_at IS NOT DISTINCT FROM OLD.decided_at THEN
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'IMMUTABLE_SUBMITTAL_REVISION: الإصدار المعتمد غير قابل للتعديل إلا بالاستبدال التلقائي عند اعتماد إصدار أحدث'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_submittal_revisions_immutable ON public.submittal_revisions;
CREATE TRIGGER trg_guard_submittal_revisions_immutable
  BEFORE UPDATE OR DELETE ON public.submittal_revisions
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_guard_submittal_revisions_immutable();

-- ----------------------------------------------------------------------------
-- 2. RLS & Privileges on submittals & submittal_revisions
--    site_engineer: read-only, current approved revision of assigned projects ONLY.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY['submittals', 'submittal_revisions'];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon', v_tbl);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.%I FROM authenticated', v_tbl);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', v_tbl);
  END LOOP;
END
$$;

DROP POLICY IF EXISTS coc_submittals_select ON public.submittals;
CREATE POLICY coc_submittals_select
  ON public.submittals
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
    OR (
      app_private.current_active_role() = 'site_engineer'
      AND app_private.is_assigned_to_project(project_id)
      AND EXISTS (
        SELECT 1
        FROM public.submittal_revisions AS r
        WHERE r.submittal_id = id
          AND r.status IN ('approved', 'approved_as_noted')
      )
    )
  );

DROP POLICY IF EXISTS coc_submittal_revisions_select ON public.submittal_revisions;
CREATE POLICY coc_submittal_revisions_select
  ON public.submittal_revisions
  FOR SELECT
  TO authenticated
  USING (
    app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])
    OR (
      app_private.current_active_role() = 'site_engineer'
      AND app_private.is_assigned_to_project(project_id)
      AND status IN ('approved', 'approved_as_noted')
    )
  );

-- Safe read-only flag for site_engineer UI ("a newer revision is under review")
-- without exposing draft/submitted revisions or their files/comments.
CREATE OR REPLACE FUNCTION public.get_submittal_newer_review_flags(
  p_project_id uuid DEFAULT NULL
)
RETURNS TABLE (
  submittal_id uuid,
  has_newer_under_review boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text;
BEGIN
  v_role := app_private.current_active_role();
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED_OR_INACTIVE' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
    SELECT
      s.id AS submittal_id,
      EXISTS (
        SELECT 1
        FROM public.submittal_revisions AS newer
        JOIN public.submittal_revisions AS cur
          ON cur.submittal_id = s.id
         AND cur.status IN ('approved', 'approved_as_noted')
        WHERE newer.submittal_id = s.id
          AND newer.revision_no > cur.revision_no
          AND newer.status IN ('draft', 'submitted', 'revise_and_resubmit')
      ) AS has_newer_under_review
    FROM public.submittals AS s
    WHERE (p_project_id IS NULL OR s.project_id = p_project_id)
      AND (
        v_role IN ('admin', 'pm', 'tech_office', 'finance', 'procurement')
        OR (v_role = 'site_engineer' AND app_private.is_assigned_to_project(s.project_id))
      );
END;
$$;

REVOKE ALL ON FUNCTION public.get_submittal_newer_review_flags(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_submittal_newer_review_flags(uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. Optional WIR-to-Drawing Revision Link on public.inspection_requests
-- ----------------------------------------------------------------------------
ALTER TABLE public.inspection_requests
  ADD COLUMN IF NOT EXISTS drawing_revision_id uuid NULL
    REFERENCES public.submittal_revisions(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_inspection_requests_drawing_revision
  ON public.inspection_requests (drawing_revision_id)
  WHERE drawing_revision_id IS NOT NULL;

CREATE OR REPLACE FUNCTION app_private.tg_validate_inspection_drawing_link()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_rev record;
BEGIN
  IF NEW.drawing_revision_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.request_type <> 'WIR' THEN
    RAISE EXCEPTION 'DRAWING_LINK_WIR_ONLY: ربط المخطط متاح لطلبات فحص الأعمال (WIR) فقط'
      USING ERRCODE = '23514';
  END IF;

  SELECT r.project_id, s.submittal_type
  INTO v_rev
  FROM public.submittal_revisions AS r
  JOIN public.submittals AS s ON s.id = r.submittal_id
  WHERE r.id = NEW.drawing_revision_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DRAWING_REVISION_NOT_FOUND: إصدار المخطط المحدد غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_rev.project_id IS DISTINCT FROM NEW.project_id THEN
    RAISE EXCEPTION 'PROJECT_MISMATCH: إصدار المخطط لا ينتمي لنفس المشروع'
      USING ERRCODE = '23514';
  END IF;

  IF v_rev.submittal_type <> 'SD' THEN
    RAISE EXCEPTION 'DRAWING_LINK_SD_ONLY: يجب ربط طلب الفحص بمخطط تنفيذي (SD) وليس اعتماد مواد'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_inspection_drawing_link ON public.inspection_requests;
CREATE TRIGGER trg_validate_inspection_drawing_link
  BEFORE INSERT OR UPDATE OF drawing_revision_id ON public.inspection_requests
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_validate_inspection_drawing_link();

CREATE OR REPLACE FUNCTION public.link_wir_drawing_revision(
  p_inspection_id uuid,
  p_drawing_revision_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.inspection_requests%ROWTYPE;
  v_new public.inspection_requests%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office', 'site_engineer']);

  SELECT * INTO v_old
  FROM public.inspection_requests
  WHERE id = p_inspection_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: طلب الفحص غير موجود' USING ERRCODE = 'P0002';
  END IF;

  IF v_actor.actor_role = 'site_engineer' AND NOT app_private.is_assigned_to_project(v_old.project_id) THEN
    RAISE EXCEPTION 'NOT_ASSIGNED: غير مصرح لك بالوصول إلى هذا المشروع' USING ERRCODE = '42501';
  END IF;

  IF v_old.status NOT IN ('draft', 'submitted') THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن تعديل ربط المخطط بعد حسم طلب الفحص' USING ERRCODE = '23514';
  END IF;

  UPDATE public.inspection_requests
  SET drawing_revision_id = p_drawing_revision_id
  WHERE id = p_inspection_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'inspection_requests',
    v_new.id,
    'wir_drawing_revision_linked',
    v_actor.actor_id,
    v_actor.actor_role,
    jsonb_build_object('drawing_revision_id', v_old.drawing_revision_id),
    jsonb_build_object('drawing_revision_id', v_new.drawing_revision_id),
    NULL
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.link_wir_drawing_revision(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.link_wir_drawing_revision(uuid, uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 4. Attachments Extension: submittal_revision, contains_pricing, 25 MB Limit
-- ----------------------------------------------------------------------------
ALTER TABLE public.attachments
  ADD COLUMN IF NOT EXISTS contains_pricing boolean NOT NULL DEFAULT false;

ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_entity_type_check;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_entity_type_check CHECK (
    entity_type IN (
      'site_daily_log',
      'actual_cost',
      'change_order',
      'ipc',
      'inspection_request',
      'project_delay',
      'purchase_order',
      'grn',
      'supplier_invoice',
      'subcontractor_ipc',
      'subcontract_variation',
      'guarantee_insurance',
      'submittal_revision'
    )
  );

ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_file_size_limit_chk;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_file_size_limit_chk CHECK (
    file_size_bytes > 0
    AND (
      (entity_type = 'submittal_revision' AND file_size_bytes <= 26214400)
      OR (entity_type <> 'submittal_revision' AND file_size_bytes <= 4194304)
    )
  );

-- Raise bucket limit to 25 MB so direct-to-storage drawing uploads succeed;
-- RPCs and table CHECK still strictly enforce 4 MB for non-submittal entities.
UPDATE storage.buckets
SET file_size_limit = 26214400
WHERE id = 'coc-attachments';

CREATE OR REPLACE FUNCTION app_private.parse_attachment_storage_path(
  p_storage_path text
)
RETURNS TABLE (
  project_id uuid,
  entity_type text,
  entity_id uuid,
  file_basename text
)
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_parts text[];
  v_uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_file_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|jpeg|webp|pdf|xlsx)$';
BEGIN
  IF p_storage_path IS NULL OR btrim(p_storage_path) <> p_storage_path THEN
    RETURN;
  END IF;

  v_parts := string_to_array(p_storage_path, '/');
  IF array_length(v_parts, 1) <> 4 THEN
    RETURN;
  END IF;

  IF v_parts[2] NOT IN (
    'site_daily_log', 'actual_cost', 'change_order', 'ipc',
    'inspection_request', 'project_delay',
    'purchase_order', 'grn', 'supplier_invoice',
    'subcontractor_ipc', 'subcontract_variation',
    'guarantee_insurance', 'submittal_revision'
  ) THEN
    RETURN;
  END IF;

  IF NOT (v_parts[3] ~ v_uuid_re) THEN
    RETURN;
  END IF;

  IF NOT (v_parts[4] ~ v_file_re) THEN
    RETURN;
  END IF;

  IF v_parts[1] = 'company' THEN
    IF v_parts[2] <> 'guarantee_insurance' THEN
      RETURN;
    END IF;
    project_id := NULL::uuid;
  ELSIF v_parts[1] ~ v_uuid_re THEN
    project_id := v_parts[1]::uuid;
  ELSE
    RETURN;
  END IF;

  entity_type := v_parts[2];
  entity_id := v_parts[3]::uuid;
  file_basename := v_parts[4];
  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.get_attachment_entity_meta(
  p_entity_type text,
  p_entity_id uuid
)
RETURNS TABLE (
  project_id uuid,
  entity_status text,
  created_by uuid
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_entity_type IS NULL OR p_entity_id IS NULL THEN
    RETURN;
  END IF;

  CASE p_entity_type
    WHEN 'site_daily_log' THEN
      RETURN QUERY SELECT s.project_id, s.status::text, s.created_by FROM public.site_daily_logs AS s WHERE s.id = p_entity_id LIMIT 1;
    WHEN 'actual_cost' THEN
      RETURN QUERY SELECT ac.project_id, ac.status::text, ac.created_by FROM public.actual_costs AS ac WHERE ac.id = p_entity_id LIMIT 1;
    WHEN 'change_order' THEN
      RETURN QUERY SELECT co.project_id, co.status::text, co.created_by FROM public.change_orders AS co WHERE co.id = p_entity_id LIMIT 1;
    WHEN 'ipc' THEN
      RETURN QUERY SELECT ic.project_id, ic.status::text, ic.created_by FROM public.ipc_certificates AS ic WHERE ic.id = p_entity_id LIMIT 1;
    WHEN 'inspection_request' THEN
      RETURN QUERY SELECT ir.project_id,
        CASE WHEN ir.status = 'approved_with_comments' AND ir.comments_closed_at IS NOT NULL THEN 'approved_with_comments_closed' ELSE ir.status END,
        ir.requested_by
      FROM public.inspection_requests AS ir WHERE ir.id = p_entity_id LIMIT 1;
    WHEN 'project_delay' THEN
      RETURN QUERY SELECT pd.project_id, pd.status, pd.created_by FROM public.project_delays AS pd WHERE pd.id = p_entity_id LIMIT 1;
    WHEN 'purchase_order' THEN
      RETURN QUERY SELECT po.project_id, po.status, po.created_by FROM public.purchase_orders AS po WHERE po.id = p_entity_id LIMIT 1;
    WHEN 'grn' THEN
      RETURN QUERY SELECT g.project_id, g.status, g.received_by FROM public.goods_receipt_notes AS g WHERE g.id = p_entity_id LIMIT 1;
    WHEN 'supplier_invoice' THEN
      RETURN QUERY SELECT si.project_id, si.status, si.created_by FROM public.supplier_invoices AS si WHERE si.id = p_entity_id LIMIT 1;
    WHEN 'subcontractor_ipc' THEN
      RETURN QUERY SELECT sipc.project_id, sipc.status, sipc.created_by FROM public.subcontractor_ipcs AS sipc WHERE sipc.id = p_entity_id LIMIT 1;
    WHEN 'subcontract_variation' THEN
      RETURN QUERY SELECT svo.project_id, svo.status, svo.created_by FROM public.subcontract_variations AS svo WHERE svo.id = p_entity_id LIMIT 1;
    WHEN 'guarantee_insurance' THEN
      RETURN QUERY SELECT g.project_id, g.status, g.created_by FROM public.project_guarantees_insurances AS g WHERE g.id = p_entity_id LIMIT 1;
    WHEN 'submittal_revision' THEN
      RETURN QUERY SELECT sr.project_id, sr.status, sr.created_by FROM public.submittal_revisions AS sr WHERE sr.id = p_entity_id LIMIT 1;
    ELSE
      RETURN;
  END CASE;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.lock_attachment_parent_share(
  p_entity_type text,
  p_entity_id uuid
)
RETURNS TABLE (
  project_id uuid,
  entity_status text,
  created_by uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_entity_type IS NULL OR p_entity_id IS NULL THEN
    RETURN;
  END IF;

  CASE p_entity_type
    WHEN 'site_daily_log' THEN
      RETURN QUERY SELECT s.project_id, s.status::text, s.created_by FROM public.site_daily_logs AS s WHERE s.id = p_entity_id FOR SHARE;
    WHEN 'actual_cost' THEN
      RETURN QUERY SELECT ac.project_id, ac.status::text, ac.created_by FROM public.actual_costs AS ac WHERE ac.id = p_entity_id FOR SHARE;
    WHEN 'change_order' THEN
      RETURN QUERY SELECT co.project_id, co.status::text, co.created_by FROM public.change_orders AS co WHERE co.id = p_entity_id FOR SHARE;
    WHEN 'ipc' THEN
      RETURN QUERY SELECT ic.project_id, ic.status::text, ic.created_by FROM public.ipc_certificates AS ic WHERE ic.id = p_entity_id FOR SHARE;
    WHEN 'inspection_request' THEN
      RETURN QUERY SELECT ir.project_id,
        CASE WHEN ir.status = 'approved_with_comments' AND ir.comments_closed_at IS NOT NULL THEN 'approved_with_comments_closed' ELSE ir.status END,
        ir.requested_by
      FROM public.inspection_requests AS ir WHERE ir.id = p_entity_id FOR SHARE;
    WHEN 'project_delay' THEN
      RETURN QUERY SELECT pd.project_id, pd.status, pd.created_by FROM public.project_delays AS pd WHERE pd.id = p_entity_id FOR SHARE;
    WHEN 'purchase_order' THEN
      RETURN QUERY SELECT po.project_id, po.status, po.created_by FROM public.purchase_orders AS po WHERE po.id = p_entity_id FOR SHARE;
    WHEN 'grn' THEN
      RETURN QUERY SELECT g.project_id, g.status, g.received_by FROM public.goods_receipt_notes AS g WHERE g.id = p_entity_id FOR SHARE;
    WHEN 'supplier_invoice' THEN
      RETURN QUERY SELECT si.project_id, si.status, si.created_by FROM public.supplier_invoices AS si WHERE si.id = p_entity_id FOR SHARE;
    WHEN 'subcontractor_ipc' THEN
      RETURN QUERY SELECT sipc.project_id, sipc.status, sipc.created_by FROM public.subcontractor_ipcs AS sipc WHERE sipc.id = p_entity_id FOR SHARE;
    WHEN 'subcontract_variation' THEN
      RETURN QUERY SELECT svo.project_id, svo.status, svo.created_by FROM public.subcontract_variations AS svo WHERE svo.id = p_entity_id FOR SHARE;
    WHEN 'guarantee_insurance' THEN
      RETURN QUERY SELECT g.project_id, g.status, g.created_by FROM public.project_guarantees_insurances AS g WHERE g.id = p_entity_id FOR SHARE;
    WHEN 'submittal_revision' THEN
      RETURN QUERY SELECT sr.project_id, sr.status, sr.created_by FROM public.submittal_revisions AS sr WHERE sr.id = p_entity_id FOR SHARE;
    ELSE
      RETURN;
  END CASE;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.get_attachment_lock_mode(
  p_entity_type text,
  p_entity_status text
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_status text := lower(btrim(COALESCE(p_entity_status, '')));
BEGIN
  IF p_entity_type IS NULL OR v_status = '' THEN
    RETURN 'locked';
  END IF;

  IF p_entity_type = 'guarantee_insurance' THEN
    IF v_status = 'active' THEN RETURN 'add_only';
    ELSE RETURN 'locked';
    END IF;
  ELSIF p_entity_type = 'actual_cost' THEN
    IF v_status = 'draft' THEN RETURN 'writable';
    ELSIF v_status IN ('submitted', 'approved') THEN RETURN 'add_only';
    ELSE RETURN 'locked';
    END IF;
  ELSIF p_entity_type IN (
    'site_daily_log', 'change_order', 'ipc', 'supplier_invoice',
    'subcontractor_ipc', 'subcontract_variation', 'submittal_revision'
  ) THEN
    IF v_status = 'draft' THEN RETURN 'writable';
    ELSIF v_status = 'submitted' THEN RETURN 'add_only';
    ELSE RETURN 'locked';
    END IF;
  ELSIF p_entity_type = 'purchase_order' THEN
    IF v_status = 'draft' THEN RETURN 'writable';
    ELSIF v_status = 'pending_approval' THEN RETURN 'add_only';
    ELSE RETURN 'locked';
    END IF;
  ELSIF p_entity_type = 'grn' THEN
    IF v_status = 'draft' THEN RETURN 'writable';
    ELSE RETURN 'locked';
    END IF;
  ELSIF p_entity_type = 'inspection_request' THEN
    IF v_status = 'draft' THEN RETURN 'writable';
    ELSIF v_status IN ('submitted', 'approved_with_comments') THEN RETURN 'add_only';
    ELSE RETURN 'locked';
    END IF;
  ELSIF p_entity_type = 'project_delay' THEN
    IF v_status IN ('open', 'under_review') THEN RETURN 'writable';
    ELSIF v_status = 'submitted_eot' THEN RETURN 'add_only';
    ELSE RETURN 'locked';
    END IF;
  END IF;

  RETURN 'locked';
END;
$$;

CREATE OR REPLACE FUNCTION app_private.can_view_entity_attachment(
  p_entity_type text,
  p_entity_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text;
  v_meta record;
BEGIN
  v_role := app_private.current_active_role();
  IF v_role IS NULL OR p_entity_type IS NULL OR p_entity_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT * INTO v_meta
  FROM app_private.get_attachment_entity_meta(p_entity_type, p_entity_id);

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  CASE p_entity_type
    WHEN 'actual_cost', 'ipc' THEN
      RETURN v_role IN ('admin', 'pm', 'tech_office', 'finance');
    WHEN 'change_order', 'purchase_order', 'supplier_invoice',
         'subcontractor_ipc', 'subcontract_variation', 'guarantee_insurance' THEN
      RETURN v_role IN ('admin', 'pm', 'tech_office', 'finance', 'procurement');
    WHEN 'submittal_revision' THEN
      IF v_role IN ('admin', 'pm', 'tech_office', 'finance', 'procurement') THEN
        RETURN true;
      END IF;
      IF v_role = 'site_engineer' THEN
        RETURN COALESCE(
          v_meta.project_id IS NOT NULL
          AND app_private.is_assigned_to_project(v_meta.project_id)
          AND v_meta.entity_status IN ('approved', 'approved_as_noted'),
          false
        );
      END IF;
      RETURN false;
    WHEN 'site_daily_log', 'inspection_request', 'project_delay', 'grn' THEN
      IF v_role IN ('admin', 'pm', 'tech_office', 'finance', 'procurement') THEN
        RETURN true;
      END IF;
      IF v_role = 'site_engineer' THEN
        RETURN COALESCE(v_meta.project_id IS NOT NULL AND app_private.is_assigned_to_project(v_meta.project_id), false);
      END IF;
      RETURN false;
    ELSE
      RETURN false;
  END CASE;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.can_upload_entity_attachment(
  p_entity_type text,
  p_entity_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text;
  v_meta record;
BEGIN
  v_role := app_private.current_active_role();
  IF v_role IS NULL OR p_entity_type IS NULL OR p_entity_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT * INTO v_meta
  FROM app_private.get_attachment_entity_meta(p_entity_type, p_entity_id);

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  CASE p_entity_type
    WHEN 'actual_cost', 'ipc' THEN
      RETURN v_role IN ('admin', 'pm', 'tech_office', 'finance');
    WHEN 'change_order', 'subcontractor_ipc', 'subcontract_variation', 'submittal_revision' THEN
      RETURN v_role IN ('admin', 'pm', 'tech_office');
    WHEN 'purchase_order' THEN
      RETURN v_role IN ('admin', 'pm', 'procurement');
    WHEN 'supplier_invoice' THEN
      RETURN v_role IN ('admin', 'pm', 'procurement', 'finance');
    WHEN 'guarantee_insurance' THEN
      IF v_meta.project_id IS NULL THEN
        RETURN v_role IN ('admin', 'finance');
      END IF;
      RETURN v_role IN ('admin', 'pm', 'finance');
    WHEN 'grn' THEN
      IF v_role IN ('admin', 'pm', 'procurement') THEN
        RETURN true;
      END IF;
      IF v_role = 'site_engineer' THEN
        RETURN COALESCE(v_meta.project_id IS NOT NULL AND app_private.is_assigned_to_project(v_meta.project_id), false);
      END IF;
      RETURN false;
    WHEN 'site_daily_log', 'inspection_request', 'project_delay' THEN
      IF v_role IN ('admin', 'pm', 'tech_office') THEN
        RETURN true;
      END IF;
      IF v_role = 'site_engineer' THEN
        RETURN COALESCE(v_meta.project_id IS NOT NULL AND app_private.is_assigned_to_project(v_meta.project_id), false);
      END IF;
      RETURN false;
    ELSE
      RETURN false;
  END CASE;
END;
$$;

-- Storage SELECT helper: blocks site_engineer from ANY contains_pricing = true file
CREATE OR REPLACE FUNCTION app_private.can_select_attachment_object(
  p_storage_path text,
  p_owner uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_att record;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;

  SELECT a.entity_type, a.entity_id, a.category, a.contains_pricing, a.status, a.uploaded_by, a.created_at, a.deleted_at
  INTO v_att
  FROM public.attachments AS a
  WHERE a.storage_path = p_storage_path
  LIMIT 1;

  IF NOT FOUND OR v_att.deleted_at IS NOT NULL THEN
    RETURN false;
  END IF;

  IF v_att.contains_pricing AND app_private.current_active_role() = 'site_engineer' THEN
    RETURN false;
  END IF;

  IF v_att.status = 'ready' THEN
    RETURN app_private.can_view_attachment_row(v_att.entity_type, v_att.entity_id, v_att.category);
  END IF;

  IF v_att.status = 'pending'
     AND v_att.uploaded_by = auth.uid()
     AND v_att.created_at >= now() - interval '24 hours' THEN
    RETURN app_private.can_upload_entity_attachment(v_att.entity_type, v_att.entity_id);
  END IF;

  RETURN false;
END;
$$;

-- Restrictive SELECT policy on public.attachments: enforces contains_pricing isolation
DROP POLICY IF EXISTS coc_attachments_phase7_restrictive_select ON public.attachments;
CREATE POLICY coc_attachments_phase7_restrictive_select
  ON public.attachments
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (
    status = 'ready'
    AND deleted_at IS NULL
    AND (NOT contains_pricing OR app_private.current_active_role() <> 'site_engineer')
    AND app_private.can_view_attachment_row(entity_type, entity_id, category)
  );

-- Update create_attachment_intent with optional p_contains_pricing & 25 MB submittal_revision cap
DROP FUNCTION IF EXISTS public.create_attachment_intent(text, uuid, text, text, text, bigint, uuid, text, text);
CREATE OR REPLACE FUNCTION public.create_attachment_intent(
  p_entity_type text,
  p_entity_id uuid,
  p_category text,
  p_file_name text,
  p_mime_type text,
  p_expected_size_bytes bigint,
  p_supersedes_id uuid DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_sha256 text DEFAULT NULL,
  p_contains_pricing boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_meta record;
  v_lock_mode text;
  v_ext text;
  v_clean_name text;
  v_clean_mime text;
  v_clean_notes text;
  v_clean_sha text;
  v_max_bytes bigint;
  v_version integer := 1;
  v_prev public.attachments%ROWTYPE;
  v_storage_path text;
  v_prefix text;
  v_new_row public.attachments%ROWTYPE;
BEGIN
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(
    ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement', 'site_engineer']
  );

  IF p_entity_type IS NULL
     OR p_entity_type NOT IN (
       'site_daily_log', 'actual_cost', 'change_order', 'ipc',
       'inspection_request', 'project_delay',
       'purchase_order', 'grn', 'supplier_invoice',
       'subcontractor_ipc', 'subcontract_variation',
       'guarantee_insurance', 'submittal_revision'
     ) THEN
    RAISE EXCEPTION 'INVALID_ENTITY_TYPE: نوع الكيان غير صالح' USING ERRCODE = '22023';
  END IF;

  IF p_entity_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_ENTITY_ID: معرف الكيان مطلوب' USING ERRCODE = '22023';
  END IF;

  IF p_category IS NULL
     OR p_category NOT IN (
       'before_photo', 'after_photo', 'invoice', 'approval', 'general',
       'delivery_note', 'measurement_sheet', 'site_photo_before',
       'site_photo_after', 'drawing', 'signed_consultant_form',
       'financial_claim_doc', 'other'
     ) THEN
    RAISE EXCEPTION 'INVALID_CATEGORY: تصنيف المرفق غير صالح' USING ERRCODE = '22023';
  END IF;

  IF p_category IN ('before_photo', 'after_photo', 'site_photo_before', 'site_photo_after')
     AND p_entity_type NOT IN ('site_daily_log', 'inspection_request', 'project_delay', 'grn') THEN
    RAISE EXCEPTION 'INVALID_CATEGORY_FOR_ENTITY: تصنيفات صور الموقع غير متاحة لهذا الكيان' USING ERRCODE = '23514';
  END IF;

  IF p_entity_type = 'grn' AND p_category = 'invoice' THEN
    RAISE EXCEPTION 'INVALID_CATEGORY_FOR_ENTITY: لا يُسمح برفع الفواتير على محاضر استلام المواد (GRN)' USING ERRCODE = '23514';
  END IF;

  IF p_category = 'signed_consultant_form' AND p_entity_type NOT IN ('inspection_request', 'submittal_revision') THEN
    RAISE EXCEPTION 'INVALID_CATEGORY_FOR_ENTITY: النموذج الموقع من الاستشاري متاح لطلبات الفحص والاعتمادات فقط' USING ERRCODE = '23514';
  END IF;

  IF p_category = 'financial_claim_doc' THEN
    IF p_entity_type NOT IN ('project_delay', 'change_order') THEN
      RAISE EXCEPTION 'INVALID_CATEGORY_FOR_ENTITY: مستندات المطالبات المالية متاحة للتأخيرات وأوامر التغيير فقط' USING ERRCODE = '23514';
    END IF;
    IF v_actor.actor_role IN ('site_engineer', 'procurement') THEN
      RAISE EXCEPTION 'FORBIDDEN: غير مصرح لك برفع مستندات مطالبات مالية' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF p_category = 'signed_consultant_form' AND v_actor.actor_role = 'site_engineer' THEN
    RAISE EXCEPTION 'FORBIDDEN: رفع النموذج الموقع من الاستشاري غير متاح لمهندس الموقع' USING ERRCODE = '42501';
  END IF;

  v_clean_mime := lower(NULLIF(btrim(COALESCE(p_mime_type, '')), ''));
  CASE v_clean_mime
    WHEN 'application/pdf' THEN v_ext := 'pdf';
    WHEN 'image/jpeg' THEN v_ext := 'jpg';
    WHEN 'image/png' THEN v_ext := 'png';
    WHEN 'image/webp' THEN v_ext := 'webp';
    WHEN 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' THEN v_ext := 'xlsx';
    ELSE
      RAISE EXCEPTION 'INVALID_MIME_TYPE: نوع الملف غير مسموح به (PDF, JPEG, PNG, WEBP, XLSX فقط)' USING ERRCODE = '23514';
  END CASE;

  v_max_bytes := CASE WHEN p_entity_type = 'submittal_revision' THEN 26214400 ELSE 4194304 END;
  IF p_expected_size_bytes IS NULL OR p_expected_size_bytes <= 0 OR p_expected_size_bytes > v_max_bytes THEN
    RAISE EXCEPTION 'INVALID_FILE_SIZE: حجم الملف يتجاوز الحد الأقصى المسموح به (% بايت)', v_max_bytes USING ERRCODE = '23514';
  END IF;

  v_clean_name := NULLIF(btrim(COALESCE(p_file_name, '')), '');
  IF v_clean_name IS NULL OR char_length(v_clean_name) > 255 THEN
    RAISE EXCEPTION 'INVALID_FILE_NAME: اسم الملف مطلوب ويجب ألا يتجاوز 255 حرفاً' USING ERRCODE = '22023';
  END IF;

  v_clean_sha := NULLIF(lower(btrim(COALESCE(p_sha256, ''))), '');
  IF v_clean_sha IS NOT NULL AND v_clean_sha !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'INVALID_SHA256: قيمة البصمة الرقمية (SHA-256) غير صالحة' USING ERRCODE = '22023';
  END IF;

  v_clean_notes := NULLIF(btrim(COALESCE(p_notes, '')), '');
  IF v_clean_notes IS NOT NULL AND char_length(v_clean_notes) > 1000 THEN
    RAISE EXCEPTION 'INVALID_NOTES: الملاحظات يجب ألا تتجاوز 1000 حرف' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_meta
  FROM app_private.lock_attachment_parent_share(p_entity_type, p_entity_id);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ENTITY_NOT_FOUND: السجل المرتبط غير موجود' USING ERRCODE = 'P0002';
  END IF;

  IF p_entity_type <> 'guarantee_insurance' AND v_meta.project_id IS NULL THEN
    RAISE EXCEPTION 'ENTITY_MISSING_PROJECT: لا يمكن إرفاق ملفات بسجل غير مرتبط بمشروع' USING ERRCODE = '23514';
  END IF;

  IF NOT app_private.can_upload_entity_attachment(p_entity_type, p_entity_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: غير مصرح لك برفع مرفقات لهذا السجل' USING ERRCODE = '42501';
  END IF;

  v_lock_mode := app_private.get_attachment_lock_mode(p_entity_type, v_meta.entity_status);
  IF v_lock_mode = 'locked' THEN
    RAISE EXCEPTION 'ENTITY_LOCKED: السجل مقفل ولا يمكن إضافة مرفقات إليه' USING ERRCODE = '42501';
  END IF;

  IF p_supersedes_id IS NOT NULL THEN
    IF v_lock_mode <> 'writable' THEN
      RAISE EXCEPTION 'REPLACE_FORBIDDEN: لا يمكن استبدال مرفق في هذه الحالة' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_prev
    FROM public.attachments
    WHERE id = p_supersedes_id
      AND entity_type = p_entity_type
      AND entity_id = p_entity_id
      AND status = 'ready'
      AND deleted_at IS NULL
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'SUPERSEDES_NOT_FOUND: المرفق السابق غير موجود' USING ERRCODE = 'P0002';
    END IF;
    v_version := v_prev.version + 1;
  END IF;

  v_prefix := CASE WHEN v_meta.project_id IS NULL THEN 'company' ELSE v_meta.project_id::text END;
  v_storage_path := v_prefix || '/' || p_entity_type || '/' || p_entity_id::text || '/' || gen_random_uuid()::text || '.' || v_ext;

  INSERT INTO public.attachments (
    project_id, entity_type, entity_id, category, storage_path, file_name,
    mime_type, file_size_bytes, sha256, notes, uploaded_by, status, version,
    supersedes_id, contains_pricing
  ) VALUES (
    v_meta.project_id, p_entity_type, p_entity_id, p_category, v_storage_path, v_clean_name,
    v_clean_mime, p_expected_size_bytes, v_clean_sha, v_clean_notes, v_actor.actor_id,
    'pending', v_version, p_supersedes_id, COALESCE(p_contains_pricing, false)
  )
  RETURNING * INTO v_new_row;

  PERFORM app_private.write_audit_log(
    'attachments', v_new_row.id, 'attachment_intent_created',
    v_actor.actor_id, v_actor.actor_role, NULL, to_jsonb(v_new_row), NULL
  );

  RETURN to_jsonb(v_new_row);
END;
$$;

REVOKE ALL ON FUNCTION public.create_attachment_intent(text, uuid, text, text, text, bigint, uuid, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_attachment_intent(text, uuid, text, text, text, bigint, uuid, text, text, boolean) TO authenticated;

-- Update finalize_attachment to enforce per-entity size limit (25 MB for submittal_revision, 4 MB otherwise)
CREATE OR REPLACE FUNCTION public.finalize_attachment(
  p_attachment_id uuid,
  p_sha256 text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_row public.attachments%ROWTYPE;
  v_new_row public.attachments%ROWTYPE;
  v_meta record;
  v_lock_mode text;
  v_obj record;
  v_size_text text;
  v_file_size bigint;
  v_max_bytes bigint;
  v_mime_type text;
  v_clean_sha text;
BEGIN
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(
    ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement', 'site_engineer']
  );

  IF p_attachment_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_ATTACHMENT_ID: معرف المرفق مطلوب' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_row
  FROM public.attachments
  WHERE id = p_attachment_id
  FOR UPDATE;

  IF NOT FOUND OR v_row.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: المرفق غير موجود' USING ERRCODE = 'P0002';
  END IF;

  IF v_row.status <> 'pending' THEN
    RAISE EXCEPTION 'INVALID_STATUS: تم اعتماد هذا المرفق مسبقاً' USING ERRCODE = '23514';
  END IF;

  IF v_row.uploaded_by IS DISTINCT FROM v_actor.actor_id THEN
    RAISE EXCEPTION 'FORBIDDEN: لا يمكنك اعتماد مرفق أنشأه مستخدم آخر' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_meta
  FROM app_private.lock_attachment_parent_share(v_row.entity_type, v_row.entity_id);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ENTITY_NOT_FOUND: السجل المرتبط غير موجود' USING ERRCODE = 'P0002';
  END IF;

  v_lock_mode := app_private.get_attachment_lock_mode(v_row.entity_type, v_meta.entity_status);
  IF v_lock_mode = 'locked' THEN
    RAISE EXCEPTION 'ENTITY_LOCKED: تم قفل السجل أثناء رفع الملف' USING ERRCODE = '42501';
  END IF;

  SELECT o.id, o.owner, o.metadata
  INTO v_obj
  FROM storage.objects AS o
  WHERE o.bucket_id = 'coc-attachments'
    AND o.name = v_row.storage_path
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'STORAGE_OBJECT_NOT_FOUND: الملف غير موجود في مساحة التخزين' USING ERRCODE = 'P0002';
  END IF;

  IF v_obj.owner IS DISTINCT FROM v_actor.actor_id THEN
    RAISE EXCEPTION 'FORBIDDEN_OBJECT_OWNER: مالك الملف في التخزين لا يطابق المستخدم' USING ERRCODE = '42501';
  END IF;

  v_size_text := NULLIF(btrim(COALESCE(v_obj.metadata->>'size', '')), '');
  IF v_size_text IS NULL OR v_size_text !~ '^[0-9]+$' THEN
    RAISE EXCEPTION 'INVALID_STORAGE_METADATA: حجم الملف غير متاح في التخزين' USING ERRCODE = '23514';
  END IF;
  v_file_size := v_size_text::bigint;

  v_max_bytes := CASE WHEN v_row.entity_type = 'submittal_revision' THEN 26214400 ELSE 4194304 END;
  IF v_file_size <= 0 OR v_file_size > v_max_bytes THEN
    RAISE EXCEPTION 'INVALID_FILE_SIZE: حجم الملف يتجاوز الحد الأقصى المسموح به (% بايت)', v_max_bytes USING ERRCODE = '23514';
  END IF;

  v_mime_type := lower(NULLIF(btrim(COALESCE(v_obj.metadata->>'mimetype', '')), ''));
  IF v_mime_type IS NULL OR v_mime_type NOT IN (
    'image/png', 'image/jpeg', 'image/webp', 'application/pdf',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) THEN
    RAISE EXCEPTION 'INVALID_MIME_TYPE: نوع الملف في التخزين غير مسموح به' USING ERRCODE = '23514';
  END IF;

  v_clean_sha := COALESCE(NULLIF(lower(btrim(COALESCE(p_sha256, ''))), ''), v_row.sha256);
  IF v_clean_sha IS NOT NULL AND v_clean_sha !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'INVALID_SHA256: قيمة البصمة الرقمية غير صالحة' USING ERRCODE = '22023';
  END IF;

  UPDATE public.attachments
  SET
    status = 'ready',
    file_size_bytes = v_file_size,
    mime_type = v_mime_type,
    sha256 = v_clean_sha
  WHERE id = p_attachment_id
  RETURNING * INTO v_new_row;

  PERFORM app_private.write_audit_log(
    'attachments', v_new_row.id, 'attachment_finalized',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_row), to_jsonb(v_new_row), NULL
  );

  RETURN to_jsonb(v_new_row);
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_attachment(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalize_attachment(uuid, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. Submittals & Revisions Workflow RPCs
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_submittal(
  p_project_id uuid,
  p_submittal_type text,
  p_submittal_no text,
  p_title text,
  p_discipline text,
  p_description text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_type text := upper(btrim(COALESCE(p_submittal_type, '')));
  v_no text := NULLIF(btrim(COALESCE(p_submittal_no, '')), '');
  v_title text := NULLIF(btrim(COALESCE(p_title, '')), '');
  v_disc text := lower(btrim(COALESCE(p_discipline, '')));
  v_desc text := NULLIF(btrim(COALESCE(p_description, '')), '');
  v_item public.submittals%ROWTYPE;
  v_rev public.submittal_revisions%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  IF p_project_id IS NULL OR v_no IS NULL OR v_title IS NULL THEN
    RAISE EXCEPTION 'INVALID_SUBMITTAL_INPUT: المشروع والرقم والعنوان مطلوبة' USING ERRCODE = '22023';
  END IF;

  IF v_type NOT IN ('SD', 'MS') THEN
    RAISE EXCEPTION 'INVALID_SUBMITTAL_TYPE: النوع يجب أن يكون SD أو MS' USING ERRCODE = '22023';
  END IF;

  PERFORM 1 FROM public.projects WHERE id = p_project_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROJECT_NOT_FOUND: المشروع غير موجود' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.submittals (
    project_id, submittal_type, submittal_no, title, discipline, description, created_by
  ) VALUES (
    p_project_id, v_type, v_no, v_title, v_disc, v_desc, v_actor.actor_id
  )
  RETURNING * INTO v_item;

  INSERT INTO public.submittal_revisions (
    submittal_id, project_id, revision_no, status, created_by
  ) VALUES (
    v_item.id, p_project_id, 0, 'draft', v_actor.actor_id
  )
  RETURNING * INTO v_rev;

  PERFORM app_private.write_audit_log(
    'submittals', v_item.id, 'submittal_created',
    v_actor.actor_id, v_actor.actor_role, NULL,
    to_jsonb(v_item) || jsonb_build_object('initial_revision_id', v_rev.id), NULL
  );

  RETURN jsonb_build_object('submittal', to_jsonb(v_item), 'revision', to_jsonb(v_rev));
END;
$$;

REVOKE ALL ON FUNCTION public.create_submittal(uuid, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_submittal(uuid, text, text, text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_submittal_revision(
  p_submittal_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_item public.submittals%ROWTYPE;
  v_next_rev integer;
  v_rev public.submittal_revisions%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  SELECT * INTO v_item
  FROM public.submittals
  WHERE id = p_submittal_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: الاعتماد غير موجود' USING ERRCODE = 'P0002';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.submittal_revisions
    WHERE submittal_id = p_submittal_id AND status IN ('draft', 'submitted')
  ) THEN
    RAISE EXCEPTION 'OPEN_REVISION_EXISTS: يوجد إصدار مفتوح بالفعل لهذا الاعتماد' USING ERRCODE = '23514';
  END IF;

  SELECT COALESCE(MAX(revision_no), -1) + 1
  INTO v_next_rev
  FROM public.submittal_revisions
  WHERE submittal_id = p_submittal_id;

  INSERT INTO public.submittal_revisions (
    submittal_id, project_id, revision_no, status, created_by
  ) VALUES (
    p_submittal_id, v_item.project_id, v_next_rev, 'draft', v_actor.actor_id
  )
  RETURNING * INTO v_rev;

  PERFORM app_private.write_audit_log(
    'submittal_revisions', v_rev.id, 'submittal_revision_created',
    v_actor.actor_id, v_actor.actor_role, NULL, to_jsonb(v_rev), NULL
  );

  RETURN to_jsonb(v_rev);
END;
$$;

REVOKE ALL ON FUNCTION public.create_submittal_revision(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_submittal_revision(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.submit_submittal_revision(
  p_revision_id uuid,
  p_submitted_date date DEFAULT NULL,
  p_required_response_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.submittal_revisions%ROWTYPE;
  v_new public.submittal_revisions%ROWTYPE;
  v_sub_date date := COALESCE(p_submitted_date, app_private.riyadh_today());
  v_req_date date := COALESCE(p_required_response_date, COALESCE(p_submitted_date, app_private.riyadh_today()) + 14);
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  SELECT * INTO v_old
  FROM public.submittal_revisions
  WHERE id = p_revision_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: الإصدار غير موجود' USING ERRCODE = 'P0002';
  END IF;

  IF v_old.status <> 'draft' THEN
    RAISE EXCEPTION 'INVALID_STATUS: يمكن إرسال الإصدار من حالة مسودة فقط' USING ERRCODE = '23514';
  END IF;

  IF v_req_date < v_sub_date THEN
    RAISE EXCEPTION 'INVALID_DATES: تاريخ الرد المطلوب يجب أن يكون بعد أو يساوي تاريخ التقديم' USING ERRCODE = '23514';
  END IF;

  UPDATE public.submittal_revisions
  SET
    status = 'submitted',
    submitted_date = v_sub_date,
    required_response_date = v_req_date,
    submitted_by = v_actor.actor_id,
    submitted_at = now()
  WHERE id = p_revision_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'submittal_revisions', v_new.id, 'submittal_revision_submitted',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), NULL
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.submit_submittal_revision(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_submittal_revision(uuid, date, date) TO authenticated;

CREATE OR REPLACE FUNCTION public.record_submittal_decision(
  p_revision_id uuid,
  p_expected_status text,
  p_decision text,
  p_consultant_name text,
  p_decision_date date,
  p_comments text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_decision text := lower(btrim(COALESCE(p_decision, '')));
  v_consultant text := NULLIF(btrim(COALESCE(p_consultant_name, '')), '');
  v_comments text := NULLIF(btrim(COALESCE(p_comments, '')), '');
  v_old public.submittal_revisions%ROWTYPE;
  v_new public.submittal_revisions%ROWTYPE;
  v_prior_approved_id uuid;
  v_has_stamped_form boolean := false;
  v_is_self_approval boolean := false;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  IF v_decision NOT IN ('approved', 'approved_as_noted', 'revise_and_resubmit', 'rejected') THEN
    RAISE EXCEPTION 'INVALID_DECISION: قرار الاستشاري غير صالح' USING ERRCODE = '22023';
  END IF;

  IF v_consultant IS NULL OR p_decision_date IS NULL THEN
    RAISE EXCEPTION 'DECISION_FIELDS_REQUIRED: اسم الاستشاري وتاريخ القرار مطلوبان' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old FROM public.submittal_revisions WHERE id = p_revision_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: الإصدار غير موجود' USING ERRCODE = 'P0002';
  END IF;

  -- Lock parent submittal first to serialize concurrent decisions & supersede
  PERFORM 1 FROM public.submittals WHERE id = v_old.submittal_id FOR UPDATE;
  SELECT * INTO v_old FROM public.submittal_revisions WHERE id = p_revision_id FOR UPDATE;

  IF v_old.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة الإصدار؛ يرجى التحديث والمحاولة مجدداً' USING ERRCODE = '40001';
  END IF;

  IF v_old.status <> 'submitted' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن تسجيل قرار الاستشاري إلا لإصدار في حالة submitted' USING ERRCODE = '23514';
  END IF;

  -- No self-approval except admin (recorded in audit log)
  v_is_self_approval := (
    COALESCE(v_old.submitted_by, v_old.created_by) = v_actor.actor_id
  );
  IF v_is_self_approval AND v_actor.actor_role <> 'admin' THEN
    RAISE EXCEPTION 'SELF_APPROVAL_FORBIDDEN: لا يمكنك اعتماد إصدار قمت بتقديمه بنفسك' USING ERRCODE = '42501';
  END IF;

  -- Mandatory stamped consultant form (DB-enforced)
  SELECT EXISTS (
    SELECT 1
    FROM public.attachments AS a
    WHERE a.entity_type = 'submittal_revision'
      AND a.entity_id = p_revision_id
      AND a.category = 'signed_consultant_form'
      AND a.status = 'ready'
      AND a.deleted_at IS NULL
  ) INTO v_has_stamped_form;

  IF NOT v_has_stamped_form THEN
    RAISE EXCEPTION 'SIGNED_FORM_REQUIRED: يجب إرفاق نموذج الاستشاري المختوم قبل تسجيل القرار' USING ERRCODE = '23514';
  END IF;

  -- Atomic supersede ONLY when new decision is approved or approved_as_noted
  IF v_decision IN ('approved', 'approved_as_noted') THEN
    SELECT id INTO v_prior_approved_id
    FROM public.submittal_revisions
    WHERE submittal_id = v_old.submittal_id
      AND status IN ('approved', 'approved_as_noted')
      AND id <> p_revision_id
    FOR UPDATE;

    IF v_prior_approved_id IS NOT NULL THEN
      UPDATE public.submittal_revisions
      SET
        status = 'superseded',
        superseded_by_revision_id = p_revision_id
      WHERE id = v_prior_approved_id;
    END IF;
  END IF;

  UPDATE public.submittal_revisions
  SET
    status = v_decision,
    consultant_name = v_consultant,
    consultant_decision_date = p_decision_date,
    consultant_comments = v_comments,
    decided_by = v_actor.actor_id,
    decided_at = now()
  WHERE id = p_revision_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'submittal_revisions',
    v_new.id,
    'submittal_decision_recorded',
    v_actor.actor_id,
    v_actor.actor_role,
    to_jsonb(v_old),
    to_jsonb(v_new) || jsonb_build_object(
      'superseded_revision_id', v_prior_approved_id,
      'self_approved', v_is_self_approval
    ),
    v_comments
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.record_submittal_decision(uuid, text, text, text, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_submittal_decision(uuid, text, text, text, date, text) TO authenticated;

COMMIT;
