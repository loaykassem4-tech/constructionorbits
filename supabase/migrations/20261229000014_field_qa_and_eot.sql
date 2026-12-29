-- ============================================================================
-- Migration: 20261229000014_field_qa_and_eot.sql
-- Project:   Construction Orbits (كونستراكشن أوربتس)
-- Phase:     Phase 8A — IPC Evidence Gate, WIR/MIR Inspections, Site Delays / EOT
--
-- Confirmed Decisions:
--   1) EOT notice period defaults to 28 days (FIDIC), stored per record.
--   2) Consultant decision on WIR/MIR requires signed form attachment
--      (category = 'signed_consultant_form', status = 'ready', deleted_at IS NULL).
--   3) EOT claims submitted by pm/tech_office/admin only; site_engineer records
--      the event and sends it for internal review (open -> under_review).
--   4) Measurement-sheet gate applies to client IPCs only (public.ipc_certificates).
--      Subcontractor IPCs do not exist in the system yet (Phase 9).
--   5) Existing 3-arg transition_ipc_status(uuid, text, text) signature preserved;
--      4-arg overload adds p_expected_status (STALE_STATE).
--   6) Photo categories expanded to inspection_request & project_delay.
--      signed_consultant_form restricted to inspection_request.
--      financial_claim_doc restricted from BOTH site_engineer and procurement.
--
-- Non-destructive & reversible.
-- See supabase/rollbacks/20261229000014_field_qa_and_eot_rollback.sql
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Server-Generated Reference Counter Table & Helper (Concurrency-Safe)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS app_private.project_doc_counters (
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  doc_type text NOT NULL CHECK (doc_type IN ('WIR', 'MIR', 'SI', 'DE')),
  last_number integer NOT NULL DEFAULT 0 CHECK (last_number >= 0),
  PRIMARY KEY (project_id, doc_type)
);

REVOKE ALL ON TABLE app_private.project_doc_counters FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION app_private.next_project_doc_ref(
  p_project_id uuid,
  p_doc_type text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_next integer;
BEGIN
  IF p_project_id IS NULL OR p_doc_type IS NULL OR p_doc_type NOT IN ('WIR', 'MIR', 'SI', 'DE') THEN
    RAISE EXCEPTION 'INVALID_DOC_REF_KEY: نوع المستند أو المشروع غير صالح'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO app_private.project_doc_counters (project_id, doc_type, last_number)
  VALUES (p_project_id, p_doc_type, 1)
  ON CONFLICT (project_id, doc_type)
  DO UPDATE SET last_number = app_private.project_doc_counters.last_number + 1
  RETURNING last_number INTO v_next;

  RETURN p_doc_type || '-' || lpad(v_next::text, 4, '0');
END;
$$;

REVOKE ALL ON FUNCTION app_private.next_project_doc_ref(uuid, text) FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. Inspection Requests Register (WIR / MIR)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.inspection_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  boq_item_id uuid NULL REFERENCES public.boq_items(id) ON DELETE SET NULL,
  boq_line_uid uuid NULL,
  request_type text NOT NULL CHECK (request_type IN ('WIR', 'MIR')),
  reference_no text NOT NULL CHECK (char_length(btrim(reference_no)) > 0 AND char_length(reference_no) <= 40),
  revision_no integer NOT NULL DEFAULT 0 CHECK (revision_no >= 0),
  previous_revision_id uuid NULL REFERENCES public.inspection_requests(id) ON DELETE RESTRICT,
  title text NOT NULL CHECK (char_length(btrim(title)) > 0 AND char_length(title) <= 250),
  location_area text NOT NULL CHECK (char_length(btrim(location_area)) > 0 AND char_length(location_area) <= 250),
  discipline text NOT NULL CHECK (
    discipline IN (
      'civil', 'architectural', 'electrical', 'mechanical',
      'plumbing', 'hvac', 'fire_fighting', 'other'
    )
  ),
  status text NOT NULL DEFAULT 'draft' CHECK (
    status IN (
      'draft', 'submitted', 'approved',
      'approved_with_comments', 'rejected', 'cancelled'
    )
  ),
  requested_by uuid NOT NULL,
  requested_date date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Riyadh')::date,
  required_inspection_date date NOT NULL,
  submitted_at timestamptz NULL,
  inspected_date date NULL,
  consultant_name text NULL CHECK (consultant_name IS NULL OR char_length(btrim(consultant_name)) <= 200),
  consultant_remarks text NULL CHECK (consultant_remarks IS NULL OR char_length(consultant_remarks) <= 2000),
  decided_by uuid NULL,
  decided_at timestamptz NULL,
  comments_closed_at timestamptz NULL,
  comments_closed_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT inspection_requests_ref_rev_key
    UNIQUE (project_id, request_type, reference_no, revision_no),
  CONSTRAINT inspection_requests_req_date_chk
    CHECK (required_inspection_date >= requested_date),
  CONSTRAINT inspection_requests_inspected_date_chk
    CHECK (inspected_date IS NULL OR inspected_date >= requested_date),
  CONSTRAINT inspection_requests_revision_pair_chk
    CHECK (
      (revision_no = 0 AND previous_revision_id IS NULL)
      OR (revision_no > 0 AND previous_revision_id IS NOT NULL)
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_inspection_requests_one_successor
  ON public.inspection_requests (previous_revision_id)
  WHERE previous_revision_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_inspection_requests_project_status_due
  ON public.inspection_requests (project_id, status, required_inspection_date);

CREATE INDEX IF NOT EXISTS idx_inspection_requests_project_type_disc
  ON public.inspection_requests (project_id, request_type, discipline);

CREATE INDEX IF NOT EXISTS idx_inspection_requests_boq_line_uid
  ON public.inspection_requests (boq_line_uid)
  WHERE boq_line_uid IS NOT NULL;

DROP TRIGGER IF EXISTS trg_inspection_requests_updated_at ON public.inspection_requests;
CREATE TRIGGER trg_inspection_requests_updated_at
  BEFORE UPDATE ON public.inspection_requests
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_set_updated_at();

-- RLS: RPC-only writes; fail-closed read scoping for site_engineer
ALTER TABLE public.inspection_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.inspection_requests FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.inspection_requests FROM authenticated;
GRANT SELECT ON TABLE public.inspection_requests TO authenticated;

DROP POLICY IF EXISTS coc_inspection_requests_select ON public.inspection_requests;
CREATE POLICY coc_inspection_requests_select
  ON public.inspection_requests
  FOR SELECT
  TO authenticated
  USING (public.can_read_project(project_id));

-- ----------------------------------------------------------------------------
-- 3. Site Instructions & Delays / EOT Register (Zero SAR Columns)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.project_delays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  change_order_id uuid NULL REFERENCES public.change_orders(id) ON DELETE RESTRICT,
  record_type text NOT NULL CHECK (record_type IN ('site_instruction', 'delay_event')),
  reference_no text NOT NULL CHECK (char_length(btrim(reference_no)) > 0 AND char_length(reference_no) <= 40),
  title text NOT NULL CHECK (char_length(btrim(title)) > 0 AND char_length(title) <= 250),
  description text NOT NULL CHECK (char_length(btrim(description)) > 0 AND char_length(description) <= 4000),
  cause_category text NOT NULL CHECK (
    cause_category IN (
      'client', 'consultant', 'contractor', 'supplier',
      'authority', 'weather', 'force_majeure'
    )
  ),
  issued_by_name text NULL CHECK (issued_by_name IS NULL OR char_length(btrim(issued_by_name)) <= 200),
  start_date date NOT NULL,
  end_date date NULL,
  awareness_date date NOT NULL,
  notice_period_days integer NOT NULL DEFAULT 28 CHECK (notice_period_days >= 0 AND notice_period_days <= 365),
  notice_due_date date GENERATED ALWAYS AS (awareness_date + notice_period_days) STORED,
  notice_sent_date date NULL,
  claimed_eot_days integer NOT NULL DEFAULT 0 CHECK (claimed_eot_days >= 0),
  approved_eot_days integer NULL CHECK (approved_eot_days IS NULL OR approved_eot_days >= 0),
  cost_impact_flag boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'open' CHECK (
    status IN ('open', 'under_review', 'submitted_eot', 'approved', 'rejected', 'closed')
  ),
  decision_date date NULL,
  decision_remarks text NULL CHECK (decision_remarks IS NULL OR char_length(decision_remarks) <= 2000),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT project_delays_project_ref_key
    UNIQUE (project_id, reference_no),
  CONSTRAINT project_delays_date_range_chk
    CHECK (end_date IS NULL OR end_date >= start_date),
  CONSTRAINT project_delays_approved_le_claimed_chk
    CHECK (approved_eot_days IS NULL OR approved_eot_days <= claimed_eot_days),
  CONSTRAINT project_delays_approved_days_chk
    CHECK (status <> 'approved' OR (approved_eot_days IS NOT NULL AND approved_eot_days > 0)),
  CONSTRAINT project_delays_rejected_days_chk
    CHECK (status <> 'rejected' OR approved_eot_days = 0)
);

CREATE INDEX IF NOT EXISTS idx_project_delays_project_status_due
  ON public.project_delays (project_id, status, notice_due_date);

CREATE INDEX IF NOT EXISTS idx_project_delays_project_type_cause
  ON public.project_delays (project_id, record_type, cause_category);

CREATE INDEX IF NOT EXISTS idx_project_delays_change_order_id
  ON public.project_delays (change_order_id)
  WHERE change_order_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_project_delays_updated_at ON public.project_delays;
CREATE TRIGGER trg_project_delays_updated_at
  BEFORE UPDATE ON public.project_delays
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_set_updated_at();

-- RLS: RPC-only writes; fail-closed read scoping for site_engineer
ALTER TABLE public.project_delays ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.project_delays FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.project_delays FROM authenticated;
GRANT SELECT ON TABLE public.project_delays TO authenticated;

DROP POLICY IF EXISTS coc_project_delays_select ON public.project_delays;
CREATE POLICY coc_project_delays_select
  ON public.project_delays
  FOR SELECT
  TO authenticated
  USING (public.can_read_project(project_id));

-- ----------------------------------------------------------------------------
-- 4. Extend public.attachments Constraints & Helpers (Strict Superset)
-- ----------------------------------------------------------------------------
ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_entity_type_check;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_entity_type_check CHECK (
    entity_type IN (
      'site_daily_log',
      'actual_cost',
      'change_order',
      'ipc',
      'inspection_request',
      'project_delay'
    )
  );

ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_category_check;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_category_check CHECK (
    category IN (
      'before_photo',
      'after_photo',
      'invoice',
      'approval',
      'general',
      'delivery_note',
      'measurement_sheet',
      'site_photo_before',
      'site_photo_after',
      'drawing',
      'signed_consultant_form',
      'financial_claim_doc',
      'other'
    )
  );

ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_photo_category_only_daily_log_chk;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_photo_category_only_daily_log_chk CHECK (
    category NOT IN ('before_photo', 'after_photo', 'site_photo_before', 'site_photo_after')
    OR entity_type IN ('site_daily_log', 'inspection_request', 'project_delay')
  );

ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_signed_form_only_inspection_chk;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_signed_form_only_inspection_chk CHECK (
    category <> 'signed_consultant_form'
    OR entity_type = 'inspection_request'
  );

ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_financial_claim_entity_chk;
ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_financial_claim_entity_chk CHECK (
    category <> 'financial_claim_doc'
    OR entity_type IN ('project_delay', 'change_order')
  );

-- Storage path parser: allow inspection_request & project_delay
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

  IF NOT (v_parts[1] ~ v_uuid_re) THEN
    RETURN;
  END IF;

  IF v_parts[2] NOT IN (
    'site_daily_log', 'actual_cost', 'change_order', 'ipc',
    'inspection_request', 'project_delay'
  ) THEN
    RETURN;
  END IF;

  IF NOT (v_parts[3] ~ v_uuid_re) THEN
    RETURN;
  END IF;

  IF NOT (v_parts[4] ~ v_file_re) THEN
    RETURN;
  END IF;

  project_id := v_parts[1]::uuid;
  entity_type := v_parts[2];
  entity_id := v_parts[3]::uuid;
  file_basename := v_parts[4];
  RETURN NEXT;
END;
$$;

-- Entity meta lookup: supports inspection_request (with closed comments) & project_delay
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
      RETURN QUERY
        SELECT s.project_id, s.status::text, s.created_by
        FROM public.site_daily_logs AS s
        WHERE s.id = p_entity_id
        LIMIT 1;
    WHEN 'actual_cost' THEN
      RETURN QUERY
        SELECT ac.project_id, ac.status::text, ac.created_by
        FROM public.actual_costs AS ac
        WHERE ac.id = p_entity_id
        LIMIT 1;
    WHEN 'change_order' THEN
      RETURN QUERY
        SELECT co.project_id, co.status::text, co.created_by
        FROM public.change_orders AS co
        WHERE co.id = p_entity_id
        LIMIT 1;
    WHEN 'ipc' THEN
      RETURN QUERY
        SELECT ic.project_id, ic.status::text, ic.created_by
        FROM public.ipc_certificates AS ic
        WHERE ic.id = p_entity_id
        LIMIT 1;
    WHEN 'inspection_request' THEN
      RETURN QUERY
        SELECT ir.project_id,
               CASE
                 WHEN ir.status = 'approved_with_comments' AND ir.comments_closed_at IS NOT NULL
                   THEN 'approved_with_comments_closed'
                 ELSE ir.status
               END,
               ir.requested_by
        FROM public.inspection_requests AS ir
        WHERE ir.id = p_entity_id
        LIMIT 1;
    WHEN 'project_delay' THEN
      RETURN QUERY
        SELECT pd.project_id, pd.status, pd.created_by
        FROM public.project_delays AS pd
        WHERE pd.id = p_entity_id
        LIMIT 1;
    ELSE
      RETURN;
  END CASE;
END;
$$;

-- Parent share lock: serializes attachments against transitions/approvals/decisions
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
      RETURN QUERY
        SELECT s.project_id, s.status::text, s.created_by
        FROM public.site_daily_logs AS s
        WHERE s.id = p_entity_id
        FOR SHARE;
    WHEN 'actual_cost' THEN
      RETURN QUERY
        SELECT ac.project_id, ac.status::text, ac.created_by
        FROM public.actual_costs AS ac
        WHERE ac.id = p_entity_id
        FOR SHARE;
    WHEN 'change_order' THEN
      RETURN QUERY
        SELECT co.project_id, co.status::text, co.created_by
        FROM public.change_orders AS co
        WHERE co.id = p_entity_id
        FOR SHARE;
    WHEN 'ipc' THEN
      RETURN QUERY
        SELECT ic.project_id, ic.status::text, ic.created_by
        FROM public.ipc_certificates AS ic
        WHERE ic.id = p_entity_id
        FOR SHARE;
    WHEN 'inspection_request' THEN
      RETURN QUERY
        SELECT ir.project_id,
               CASE
                 WHEN ir.status = 'approved_with_comments' AND ir.comments_closed_at IS NOT NULL
                   THEN 'approved_with_comments_closed'
                 ELSE ir.status
               END,
               ir.requested_by
        FROM public.inspection_requests AS ir
        WHERE ir.id = p_entity_id
        FOR SHARE;
    WHEN 'project_delay' THEN
      RETURN QUERY
        SELECT pd.project_id, pd.status, pd.created_by
        FROM public.project_delays AS pd
        WHERE pd.id = p_entity_id
        FOR SHARE;
    ELSE
      RETURN;
  END CASE;
END;
$$;

-- Lock modes for all entity types (fail-closed default: 'locked')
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

  IF p_entity_type = 'actual_cost' THEN
    IF v_status = 'draft' THEN
      RETURN 'writable';
    ELSIF v_status IN ('submitted', 'approved') THEN
      RETURN 'add_only';
    ELSE
      RETURN 'locked';
    END IF;
  ELSIF p_entity_type IN ('site_daily_log', 'change_order', 'ipc') THEN
    IF v_status = 'draft' THEN
      RETURN 'writable';
    ELSIF v_status = 'submitted' THEN
      RETURN 'add_only';
    ELSE
      RETURN 'locked';
    END IF;
  ELSIF p_entity_type = 'inspection_request' THEN
    IF v_status = 'draft' THEN
      RETURN 'writable';
    ELSIF v_status IN ('submitted', 'approved_with_comments') THEN
      RETURN 'add_only';
    ELSE
      -- approved, approved_with_comments_closed, rejected, cancelled
      RETURN 'locked';
    END IF;
  ELSIF p_entity_type = 'project_delay' THEN
    IF v_status IN ('open', 'under_review') THEN
      RETURN 'writable';
    ELSIF v_status = 'submitted_eot' THEN
      RETURN 'add_only';
    ELSE
      -- approved, rejected, closed
      RETURN 'locked';
    END IF;
  END IF;

  RETURN 'locked';
END;
$$;

-- Entity-level view permission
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
    WHEN 'actual_cost' THEN
      RETURN v_role IN ('admin', 'pm', 'tech_office', 'finance');
    WHEN 'ipc' THEN
      RETURN v_role IN ('admin', 'pm', 'tech_office', 'finance');
    WHEN 'change_order' THEN
      RETURN v_role IN ('admin', 'pm', 'tech_office', 'finance', 'procurement');
    WHEN 'site_daily_log', 'inspection_request', 'project_delay' THEN
      IF v_role IN ('admin', 'pm', 'tech_office', 'finance', 'procurement') THEN
        RETURN true;
      END IF;
      IF v_role = 'site_engineer' THEN
        RETURN v_meta.project_id IS NOT NULL
          AND app_private.is_assigned_to_project(v_meta.project_id);
      END IF;
      RETURN false;
    ELSE
      RETURN false;
  END CASE;
END;
$$;

-- Row/category-level view permission: hides financial_claim_doc from site_engineer AND procurement
CREATE OR REPLACE FUNCTION app_private.can_view_attachment_row(
  p_entity_type text,
  p_entity_id uuid,
  p_category text
)
RETURNS boolean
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
    RETURN false;
  END IF;

  IF p_category = 'financial_claim_doc' AND v_role IN ('site_engineer', 'procurement') THEN
    RETURN false;
  END IF;

  RETURN app_private.can_view_entity_attachment(p_entity_type, p_entity_id);
END;
$$;

REVOKE ALL ON FUNCTION app_private.can_view_attachment_row(text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.can_view_attachment_row(text, uuid, text) TO authenticated, service_role;

-- Upload permission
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
    WHEN 'actual_cost' THEN
      RETURN v_role IN ('admin', 'pm', 'tech_office', 'finance');
    WHEN 'ipc' THEN
      RETURN v_role IN ('admin', 'pm', 'tech_office', 'finance');
    WHEN 'change_order' THEN
      RETURN v_role IN ('admin', 'pm', 'tech_office');
    WHEN 'site_daily_log', 'inspection_request', 'project_delay' THEN
      IF v_role IN ('admin', 'pm', 'tech_office') THEN
        RETURN true;
      END IF;
      IF v_role = 'site_engineer' THEN
        RETURN v_meta.project_id IS NOT NULL
          AND app_private.is_assigned_to_project(v_meta.project_id);
      END IF;
      RETURN false;
    ELSE
      RETURN false;
  END CASE;
END;
$$;

-- Storage SELECT helper: enforces financial_claim_doc isolation via can_view_attachment_row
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

  SELECT a.entity_type, a.entity_id, a.category, a.status, a.uploaded_by, a.created_at, a.deleted_at
  INTO v_att
  FROM public.attachments AS a
  WHERE a.storage_path = p_storage_path
  LIMIT 1;

  IF NOT FOUND OR v_att.deleted_at IS NOT NULL THEN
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

-- Update restrictive SELECT policy on public.attachments to enforce financial_claim_doc isolation
DROP POLICY IF EXISTS coc_attachments_phase7_restrictive_select ON public.attachments;
CREATE POLICY coc_attachments_phase7_restrictive_select
  ON public.attachments
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (
    status = 'ready'
    AND deleted_at IS NULL
    AND app_private.can_view_attachment_row(entity_type, entity_id, category)
  );

-- Update create_attachment_intent to support new entities, categories & privacy rules
CREATE OR REPLACE FUNCTION public.create_attachment_intent(
  p_entity_type text,
  p_entity_id uuid,
  p_category text,
  p_file_name text,
  p_mime_type text,
  p_expected_size_bytes bigint,
  p_supersedes_id uuid DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_sha256 text DEFAULT NULL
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
  v_version integer := 1;
  v_prev public.attachments%ROWTYPE;
  v_storage_path text;
  v_new_row public.attachments%ROWTYPE;
BEGIN
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(
    ARRAY['admin', 'pm', 'tech_office', 'finance', 'site_engineer']
  );

  IF p_entity_type IS NULL
     OR p_entity_type NOT IN (
       'site_daily_log', 'actual_cost', 'change_order', 'ipc',
       'inspection_request', 'project_delay'
     ) THEN
    RAISE EXCEPTION 'INVALID_ENTITY_TYPE: نوع الكيان غير صالح'
      USING ERRCODE = '22023';
  END IF;

  IF p_entity_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_ENTITY_ID: معرف الكيان مطلوب'
      USING ERRCODE = '22023';
  END IF;

  IF p_category IS NULL
     OR p_category NOT IN (
       'before_photo', 'after_photo', 'invoice', 'approval', 'general',
       'delivery_note', 'measurement_sheet', 'site_photo_before',
       'site_photo_after', 'drawing', 'signed_consultant_form',
       'financial_claim_doc', 'other'
     ) THEN
    RAISE EXCEPTION 'INVALID_CATEGORY: تصنيف المرفق غير صالح'
      USING ERRCODE = '22023';
  END IF;

  IF p_category IN ('before_photo', 'after_photo', 'site_photo_before', 'site_photo_after')
     AND p_entity_type NOT IN ('site_daily_log', 'inspection_request', 'project_delay') THEN
    RAISE EXCEPTION 'INVALID_CATEGORY_FOR_ENTITY: تصنيفات صور الموقع غير متاحة لهذا الكيان'
      USING ERRCODE = '23514';
  END IF;

  IF p_category = 'signed_consultant_form' AND p_entity_type <> 'inspection_request' THEN
    RAISE EXCEPTION 'INVALID_CATEGORY_FOR_ENTITY: النموذج الموقع من الاستشاري متاح لطلبات الفحص فقط'
      USING ERRCODE = '23514';
  END IF;

  IF p_category = 'financial_claim_doc' THEN
    IF p_entity_type NOT IN ('project_delay', 'change_order') THEN
      RAISE EXCEPTION 'INVALID_CATEGORY_FOR_ENTITY: مستندات المطالبات المالية متاحة للتأخيرات وأوامر التغيير فقط'
        USING ERRCODE = '23514';
    END IF;
    IF v_actor.actor_role IN ('site_engineer', 'procurement') THEN
      RAISE EXCEPTION 'FORBIDDEN: غير مصرح لك برفع مستندات مطالبات مالية'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF p_category = 'signed_consultant_form' AND v_actor.actor_role = 'site_engineer' THEN
    RAISE EXCEPTION 'FORBIDDEN: رفع النموذج الموقع من الاستشاري متاح لمدير المشروع والمكتب الفني ومدير النظام فقط'
      USING ERRCODE = '42501';
  END IF;

  v_clean_mime := lower(NULLIF(btrim(COALESCE(p_mime_type, '')), ''));
  CASE v_clean_mime
    WHEN 'application/pdf' THEN v_ext := 'pdf';
    WHEN 'image/jpeg' THEN v_ext := 'jpg';
    WHEN 'image/png' THEN v_ext := 'png';
    WHEN 'image/webp' THEN v_ext := 'webp';
    WHEN 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' THEN v_ext := 'xlsx';
    ELSE
      RAISE EXCEPTION 'INVALID_MIME_TYPE: نوع الملف غير مسموح به (PDF, JPEG, PNG, WEBP, XLSX فقط)'
        USING ERRCODE = '23514';
  END CASE;

  IF p_expected_size_bytes IS NULL
     OR p_expected_size_bytes <= 0
     OR p_expected_size_bytes > 4194304 THEN
    RAISE EXCEPTION 'INVALID_FILE_SIZE: حجم الملف يجب أن يكون أكبر من صفر وألا يتجاوز 4 ميجابايت (4194304 بايت)'
      USING ERRCODE = '23514';
  END IF;

  v_clean_name := NULLIF(btrim(COALESCE(p_file_name, '')), '');
  IF v_clean_name IS NULL OR char_length(v_clean_name) > 255 THEN
    RAISE EXCEPTION 'INVALID_FILE_NAME: اسم الملف مطلوب ويجب ألا يتجاوز 255 حرفاً'
      USING ERRCODE = '22023';
  END IF;

  v_clean_sha := NULLIF(lower(btrim(COALESCE(p_sha256, ''))), '');
  IF v_clean_sha IS NOT NULL AND v_clean_sha !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'INVALID_SHA256: قيمة البصمة الرقمية (SHA-256) غير صالحة'
      USING ERRCODE = '22023';
  END IF;

  v_clean_notes := NULLIF(btrim(COALESCE(p_notes, '')), '');
  IF v_clean_notes IS NOT NULL AND char_length(v_clean_notes) > 1000 THEN
    RAISE EXCEPTION 'INVALID_NOTES: الملاحظات يجب ألا تتجاوز 1000 حرف'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_meta
  FROM app_private.lock_attachment_parent_share(p_entity_type, p_entity_id);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ENTITY_NOT_FOUND: السجل المرتبط غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_meta.project_id IS NULL THEN
    RAISE EXCEPTION 'ENTITY_MISSING_PROJECT: لا يمكن إرفاق ملفات بسجل غير مرتبط بمشروع'
      USING ERRCODE = '23514';
  END IF;

  IF NOT app_private.can_upload_entity_attachment(p_entity_type, p_entity_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: غير مصرح لك برفع مرفقات لهذا السجل'
      USING ERRCODE = '42501';
  END IF;

  v_lock_mode := app_private.get_attachment_lock_mode(p_entity_type, v_meta.entity_status);
  IF v_lock_mode = 'locked' THEN
    RAISE EXCEPTION 'ENTITY_LOCKED: السجل مقفل ولا يقبل إضافة مرفقات (الحالة: %)', v_meta.entity_status
      USING ERRCODE = '42501';
  END IF;

  IF p_supersedes_id IS NOT NULL THEN
    IF v_lock_mode <> 'writable' THEN
      RAISE EXCEPTION 'ENTITY_ADD_ONLY: لا يمكن استبدال المرفقات في حالة الإضافة فقط (الحالة: %)', v_meta.entity_status
        USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_prev
    FROM public.attachments AS a
    WHERE a.id = p_supersedes_id
    FOR SHARE;

    IF NOT FOUND
       OR v_prev.status <> 'ready'
       OR v_prev.deleted_at IS NOT NULL
       OR v_prev.entity_type IS DISTINCT FROM p_entity_type
       OR v_prev.entity_id IS DISTINCT FROM p_entity_id THEN
      RAISE EXCEPTION 'INVALID_SUPERSEDES_ID: المرفق المراد استبداله غير صالح أو لا ينتمي لنفس السجل'
        USING ERRCODE = '22023';
    END IF;

    v_version := v_prev.version + 1;
  END IF;

  v_storage_path := format(
    '%s/%s/%s/%s.%s',
    v_meta.project_id::text,
    p_entity_type,
    p_entity_id::text,
    gen_random_uuid()::text,
    v_ext
  );

  INSERT INTO public.attachments (
    project_id,
    entity_type,
    entity_id,
    category,
    storage_path,
    file_name,
    mime_type,
    file_size_bytes,
    sha256,
    notes,
    uploaded_by,
    status,
    version,
    supersedes_id
  ) VALUES (
    v_meta.project_id,
    p_entity_type,
    p_entity_id,
    p_category,
    v_storage_path,
    v_clean_name,
    v_clean_mime,
    p_expected_size_bytes,
    v_clean_sha,
    v_clean_notes,
    v_actor.actor_id,
    'pending',
    v_version,
    p_supersedes_id
  )
  RETURNING * INTO v_new_row;

  PERFORM app_private.write_audit_log(
    'attachments',
    v_new_row.id,
    'attachment_intent_created',
    v_actor.actor_id,
    v_actor.actor_role,
    NULL,
    to_jsonb(v_new_row),
    NULL
  );

  RETURN to_jsonb(v_new_row);
END;
$$;

REVOKE ALL ON FUNCTION public.create_attachment_intent(text, uuid, text, text, text, bigint, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_attachment_intent(text, uuid, text, text, text, bigint, uuid, text, text) TO authenticated;

-- Update finalize_attachment to also guard financial_claim_doc / signed_consultant_form roles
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
  v_old_row public.attachments%ROWTYPE;
  v_new_row public.attachments%ROWTYPE;
  v_meta record;
  v_lock_mode text;
  v_obj record;
  v_size_text text;
  v_file_size bigint;
  v_mime_type text;
  v_clean_sha text;
BEGIN
  SELECT actor_id, actor_role INTO v_actor
  FROM app_private.require_actor_role(
    ARRAY['admin', 'pm', 'tech_office', 'finance', 'site_engineer']
  );

  IF p_attachment_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_ATTACHMENT_ID: معرف المرفق مطلوب'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old_row
  FROM public.attachments AS a
  WHERE a.id = p_attachment_id
  FOR UPDATE;

  IF NOT FOUND OR v_old_row.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: طلب الرفع غير موجود أو ملغى'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_old_row.status <> 'pending' THEN
    RAISE EXCEPTION 'ALREADY_FINALIZED: تم اعتماد هذا المرفق مسبقاً'
      USING ERRCODE = '23514';
  END IF;

  IF v_old_row.uploaded_by IS DISTINCT FROM v_actor.actor_id THEN
    RAISE EXCEPTION 'FORBIDDEN: لا يمكنك إتمام طلب رفع خاص بمستخدم آخر'
      USING ERRCODE = '42501';
  END IF;

  IF v_old_row.created_at < now() - interval '24 hours' THEN
    RAISE EXCEPTION 'INTENT_EXPIRED: انتهت صلاحية طلب الرفع (أكثر من 24 ساعة)'
      USING ERRCODE = '23514';
  END IF;

  IF v_old_row.category = 'financial_claim_doc' AND v_actor.actor_role IN ('site_engineer', 'procurement') THEN
    RAISE EXCEPTION 'FORBIDDEN: غير مصرح لك بإتمام رفع مستند مطالبة مالية'
      USING ERRCODE = '42501';
  END IF;

  IF v_old_row.category = 'signed_consultant_form' AND v_actor.actor_role = 'site_engineer' THEN
    RAISE EXCEPTION 'FORBIDDEN: غير مصرح لك بإتمام رفع النموذج الموقع من الاستشاري'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_meta
  FROM app_private.lock_attachment_parent_share(v_old_row.entity_type, v_old_row.entity_id);

  IF NOT FOUND OR v_meta.project_id IS DISTINCT FROM v_old_row.project_id THEN
    RAISE EXCEPTION 'ENTITY_NOT_FOUND: السجل المرتبط غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF NOT app_private.can_upload_entity_attachment(v_old_row.entity_type, v_old_row.entity_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: غير مصرح لك برفع مرفقات لهذا السجل'
      USING ERRCODE = '42501';
  END IF;

  v_lock_mode := app_private.get_attachment_lock_mode(v_old_row.entity_type, v_meta.entity_status);
  IF v_lock_mode = 'locked' THEN
    RAISE EXCEPTION 'ENTITY_LOCKED: تم قفل السجل قبل إتمام الرفع (الحالة: %)', v_meta.entity_status
      USING ERRCODE = '42501';
  END IF;

  IF v_old_row.supersedes_id IS NOT NULL AND v_lock_mode <> 'writable' THEN
    RAISE EXCEPTION 'ENTITY_ADD_ONLY: تغيرت حالة السجل إلى الإضافة فقط قبل إتمام الاستبدال (الحالة: %)', v_meta.entity_status
      USING ERRCODE = '42501';
  END IF;

  SELECT o.id, o.owner, o.metadata
  INTO v_obj
  FROM storage.objects AS o
  WHERE o.bucket_id = 'coc-attachments'
    AND o.name = v_old_row.storage_path
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'STORAGE_OBJECT_NOT_FOUND: الملف غير موجود في مساحة التخزين'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_obj.owner IS DISTINCT FROM v_actor.actor_id THEN
    RAISE EXCEPTION 'FORBIDDEN_OBJECT_OWNER: لا يمكنك إتمام ملف رفعه مستخدم آخر'
      USING ERRCODE = '42501';
  END IF;

  v_size_text := NULLIF(btrim(COALESCE(v_obj.metadata->>'size', '')), '');
  IF v_size_text IS NULL OR v_size_text !~ '^[0-9]+$' THEN
    RAISE EXCEPTION 'INVALID_STORAGE_METADATA: حجم الملف غير متاح في بيانات التخزين'
      USING ERRCODE = '23514';
  END IF;
  v_file_size := v_size_text::bigint;

  IF v_file_size <= 0 OR v_file_size > 4194304 THEN
    RAISE EXCEPTION 'INVALID_FILE_SIZE: حجم الملف يتجاوز الحد الأقصى المسموح به (4194304 بايت)'
      USING ERRCODE = '23514';
  END IF;

  v_mime_type := lower(NULLIF(btrim(COALESCE(v_obj.metadata->>'mimetype', '')), ''));
  IF v_mime_type IS NULL OR v_mime_type NOT IN (
    'image/png',
    'image/jpeg',
    'image/webp',
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) THEN
    RAISE EXCEPTION 'INVALID_MIME_TYPE: نوع الملف في التخزين غير مسموح به'
      USING ERRCODE = '23514';
  END IF;

  IF v_mime_type IS DISTINCT FROM v_old_row.mime_type THEN
    RAISE EXCEPTION 'MIME_MISMATCH: نوع الملف الفعلي في التخزين لا يطابق طلب الرفع'
      USING ERRCODE = '23514';
  END IF;

  v_clean_sha := NULLIF(lower(btrim(COALESCE(p_sha256, ''))), '');
  IF v_clean_sha IS NOT NULL AND v_clean_sha !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'INVALID_SHA256: قيمة البصمة الرقمية (SHA-256) غير صالحة'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.attachments
  SET
    status = 'ready',
    file_size_bytes = v_file_size,
    mime_type = v_mime_type,
    sha256 = COALESCE(v_clean_sha, v_old_row.sha256)
  WHERE id = p_attachment_id
  RETURNING * INTO v_new_row;

  PERFORM app_private.write_audit_log(
    'attachments',
    v_new_row.id,
    'attachment_finalized',
    v_actor.actor_id,
    v_actor.actor_role,
    to_jsonb(v_old_row),
    to_jsonb(v_new_row),
    NULL
  );

  RETURN to_jsonb(v_new_row);
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_attachment(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalize_attachment(uuid, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. Mandatory Evidence Gate on Client IPC Approval
--    Second line of defence: BEFORE INSERT OR UPDATE trigger on ipc_certificates
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_private.tg_ipc_require_measurement_sheet()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.status IN ('approved', 'paid')
     AND (TG_OP = 'INSERT' OR OLD.status NOT IN ('approved', 'paid')) THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.attachments AS a
      WHERE a.entity_type = 'ipc'
        AND a.entity_id = NEW.id
        AND a.category = 'measurement_sheet'
        AND a.status = 'ready'
        AND a.deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'IPC_EVIDENCE_REQUIRED: يجب إرفاق كشف حصر كميات (measurement_sheet) مكتمل وغير محذوف قبل اعتماد المستخلص'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_ipc_require_measurement_sheet ON public.ipc_certificates;
CREATE TRIGGER trg_ipc_require_measurement_sheet
  BEFORE INSERT OR UPDATE ON public.ipc_certificates
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_ipc_require_measurement_sheet();

-- Preserve exact 3-arg signature & behaviour + add IPC_EVIDENCE_REQUIRED check
CREATE OR REPLACE FUNCTION public.transition_ipc_status(
  p_ipc_id uuid,
  p_next_status text,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_next text := lower(btrim(COALESCE(p_next_status, '')));
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_project_id uuid;
  v_old_ipc public.ipc_certificates%ROWTYPE;
  v_new_ipc public.ipc_certificates%ROWTYPE;
  v_allowed_roles text[];
  v_line record;
  v_latest_boq public.boq_items%ROWTYPE;
  v_prev_cum numeric(14,4);
  v_consultant_qty numeric(14,4);
  v_advance_cap numeric(14,2);
  v_prior_recovery numeric(14,2);
BEGIN
  IF p_ipc_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_IPC_ID: معرف المستخلص مطلوب'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office', 'finance']);

  SELECT ic.project_id
  INTO v_project_id
  FROM public.ipc_certificates AS ic
  WHERE ic.id = p_ipc_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: المستخلص غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  -- Lock order: project first, then IPC (blocks concurrent delete_record_attachment FOR SHARE)
  PERFORM 1 FROM public.projects AS p WHERE p.id = v_project_id FOR UPDATE;

  SELECT *
  INTO v_old_ipc
  FROM public.ipc_certificates AS ic
  WHERE ic.id = p_ipc_id
  FOR UPDATE;

  IF v_old_ipc.status = 'draft' AND v_next = 'submitted' THEN
    v_allowed_roles := ARRAY['admin', 'pm', 'tech_office', 'finance'];
  ELSIF v_old_ipc.status = 'draft' AND v_next = 'rejected' THEN
    v_allowed_roles := ARRAY['admin', 'pm'];
  ELSIF v_old_ipc.status = 'submitted' AND v_next IN ('approved', 'rejected') THEN
    v_allowed_roles := ARRAY['admin', 'pm'];
  ELSIF v_old_ipc.status = 'approved' AND v_next = 'paid' THEN
    v_allowed_roles := ARRAY['admin', 'finance'];
  ELSE
    RAISE EXCEPTION 'INVALID_IPC_TRANSITION: انتقال الحالة من (%) إلى (%) غير مسموح', v_old_ipc.status, v_next
      USING ERRCODE = '23514';
  END IF;

  IF NOT (v_actor.actor_role = ANY(v_allowed_roles)) THEN
    RAISE EXCEPTION 'FORBIDDEN: دورك (%) غير مصرح له بهذا الانتقال', v_actor.actor_role
      USING ERRCODE = '42501';
  END IF;

  IF v_next = 'rejected' AND v_clean_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED: يجب ذكر سبب الرفض عند رفض المستخلص'
      USING ERRCODE = '22023';
  END IF;

  IF v_next = 'approved' THEN
    IF v_actor.actor_role <> 'admin' AND v_old_ipc.created_by = v_actor.actor_id THEN
      RAISE EXCEPTION 'SELF_APPROVAL_FORBIDDEN: لا يمكن لغير مدير النظام اعتماد مستخلص قام بإنشائه بنفسه'
        USING ERRCODE = '42501';
    END IF;

    -- Phase 8: Mandatory measurement_sheet evidence gate (client IPCs)
    IF NOT EXISTS (
      SELECT 1
      FROM public.attachments AS a
      WHERE a.entity_type = 'ipc'
        AND a.entity_id = p_ipc_id
        AND a.category = 'measurement_sheet'
        AND a.status = 'ready'
        AND a.deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'IPC_EVIDENCE_REQUIRED: يجب إرفاق كشف حصر كميات (measurement_sheet) مكتمل وغير محذوف قبل اعتماد المستخلص'
        USING ERRCODE = '23514';
    END IF;

    FOR v_line IN
      SELECT * FROM public.ipc_line_items WHERE ipc_id = p_ipc_id
    LOOP
      SELECT b.*
      INTO v_latest_boq
      FROM public.boq_items AS b
      WHERE b.project_id = v_project_id
        AND b.line_uid = v_line.boq_line_uid
      ORDER BY b.version_number DESC
      LIMIT 1;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'INVALID_BOQ_ITEM: بند جدول الكميات غير موجود في المشروع'
          USING ERRCODE = '22023';
      END IF;

      SELECT COALESCE(SUM(ili.current_qty), 0)
      INTO v_prev_cum
      FROM public.ipc_line_items AS ili
      JOIN public.ipc_certificates AS ic ON ic.id = ili.ipc_id
      WHERE ic.project_id = v_project_id
        AND ic.status IN ('approved', 'paid')
        AND ili.boq_line_uid = v_line.boq_line_uid;

      SELECT COALESCE(SUM(sdl.consultant_approved_qty), 0)
      INTO v_consultant_qty
      FROM public.site_daily_logs AS sdl
      JOIN public.boq_items AS b ON b.id = sdl.boq_item_id
      WHERE b.project_id = v_project_id
        AND b.line_uid = v_line.boq_line_uid
        AND sdl.status = 'approved'::public.approval_status;

      IF (v_prev_cum + v_line.current_qty) > LEAST(v_latest_boq.contract_qty, COALESCE(v_consultant_qty, 0)) THEN
        RAISE EXCEPTION 'OVER_BILLING: الكمية التراكمية (%) للبند (%) تتجاوز الحد المسموح عند الاعتماد',
          (v_prev_cum + v_line.current_qty), v_latest_boq.item_code
          USING ERRCODE = '23514';
      END IF;
    END LOOP;

    SELECT COALESCE(pf.advance_payment_amount, 0)
    INTO v_advance_cap
    FROM public.project_financials AS pf
    WHERE pf.project_id = v_project_id;
    v_advance_cap := COALESCE(v_advance_cap, 0);

    SELECT COALESCE(SUM(ic.advance_recovery_amount), 0)
    INTO v_prior_recovery
    FROM public.ipc_certificates AS ic
    WHERE ic.project_id = v_project_id
      AND ic.status IN ('approved', 'paid');

    IF v_old_ipc.advance_recovery_amount > 0 AND (v_prior_recovery + v_old_ipc.advance_recovery_amount) > v_advance_cap THEN
      RAISE EXCEPTION 'ADVANCE_CAP_EXCEEDED: إجمالي استرداد الدفعة المقدمة يتجاوز سقف الدفعة المقدمة للمشروع'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF v_old_ipc.status = 'approved' AND v_next = 'paid' THEN
    PERFORM set_config('app.ipc_rpc', '1', true);
    UPDATE public.ipc_certificates
    SET
      status = 'paid',
      paid_by = v_actor.actor_id,
      paid_at = now()
    WHERE id = p_ipc_id
    RETURNING * INTO v_new_ipc;
    PERFORM set_config('app.ipc_rpc', '', true);
  ELSIF v_next = 'approved' THEN
    UPDATE public.ipc_certificates
    SET
      status = 'approved',
      approved_by = v_actor.actor_id,
      approved_at = now()
    WHERE id = p_ipc_id
    RETURNING * INTO v_new_ipc;
  ELSE
    UPDATE public.ipc_certificates
    SET status = v_next
    WHERE id = p_ipc_id
    RETURNING * INTO v_new_ipc;
  END IF;

  PERFORM app_private.write_audit_log(
    'ipc_certificates',
    p_ipc_id,
    'ipc_status_' || v_next,
    v_actor.actor_id,
    v_actor.actor_role,
    to_jsonb(v_old_ipc),
    to_jsonb(v_new_ipc),
    v_clean_reason
  );

  RETURN to_jsonb(v_new_ipc);
END;
$$;

REVOKE ALL ON FUNCTION public.transition_ipc_status(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transition_ipc_status(uuid, text, text) TO authenticated, service_role;

-- 4-arg overload enforcing optimistic concurrency (p_expected_status -> STALE_STATE)
CREATE OR REPLACE FUNCTION public.transition_ipc_status(
  p_ipc_id uuid,
  p_next_status text,
  p_reason text,
  p_expected_status text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_expected text := lower(btrim(COALESCE(p_expected_status, '')));
  v_project_id uuid;
  v_current_status text;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office', 'finance']);

  IF p_ipc_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_IPC_ID: معرف المستخلص مطلوب'
      USING ERRCODE = '22023';
  END IF;

  IF v_expected = '' THEN
    RAISE EXCEPTION 'STALE_STATE: الحالة المتوقعة مطلوبة لمنع التعارض'
      USING ERRCODE = '40001';
  END IF;

  SELECT ic.project_id INTO v_project_id
  FROM public.ipc_certificates AS ic
  WHERE ic.id = p_ipc_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: المستخلص غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  PERFORM 1 FROM public.projects AS p WHERE p.id = v_project_id FOR UPDATE;

  SELECT ic.status INTO v_current_status
  FROM public.ipc_certificates AS ic
  WHERE ic.id = p_ipc_id
  FOR UPDATE;

  IF v_current_status IS DISTINCT FROM v_expected THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة المستخلص من (%) إلى (%)، يرجى إعادة التحميل', v_expected, v_current_status
      USING ERRCODE = '40001';
  END IF;

  RETURN public.transition_ipc_status(p_ipc_id, p_next_status, p_reason);
END;
$$;

REVOKE ALL ON FUNCTION public.transition_ipc_status(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transition_ipc_status(uuid, text, text, text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 6. Inspection Requests RPCs (WIR / MIR)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_inspection_request(
  p_project_id uuid,
  p_request_type text,
  p_title text,
  p_location_area text,
  p_discipline text,
  p_required_inspection_date date,
  p_boq_item_id uuid DEFAULT NULL,
  p_requested_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_type text := upper(btrim(COALESCE(p_request_type, '')));
  v_disc text := lower(btrim(COALESCE(p_discipline, '')));
  v_title text := NULLIF(btrim(COALESCE(p_title, '')), '');
  v_loc text := NULLIF(btrim(COALESCE(p_location_area, '')), '');
  v_req_date date := COALESCE(p_requested_date, app_private.riyadh_today());
  v_boq_line_uid uuid := NULL;
  v_boq_project_id uuid := NULL;
  v_ref text;
  v_new_row public.inspection_requests%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office', 'site_engineer']);

  IF p_project_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_PROJECT_ID: معرف المشروع مطلوب'
      USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.projects AS p WHERE p.id = p_project_id) THEN
    RAISE EXCEPTION 'PROJECT_NOT_FOUND: المشروع غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_actor.actor_role = 'site_engineer' AND NOT app_private.is_assigned_to_project(p_project_id) THEN
    RAISE EXCEPTION 'NOT_ASSIGNED: غير مصرح لك بإنشاء طلب فحص خارج مشاريعك المسندة'
      USING ERRCODE = '42501';
  END IF;

  IF v_type NOT IN ('WIR', 'MIR') THEN
    RAISE EXCEPTION 'INVALID_REQUEST_TYPE: نوع الطلب يجب أن يكون WIR أو MIR'
      USING ERRCODE = '22023';
  END IF;

  IF v_title IS NULL OR char_length(v_title) > 250 THEN
    RAISE EXCEPTION 'INVALID_TITLE: عنوان طلب الفحص مطلوب ويجب ألا يتجاوز 250 حرفاً'
      USING ERRCODE = '22023';
  END IF;

  IF v_loc IS NULL OR char_length(v_loc) > 250 THEN
    RAISE EXCEPTION 'INVALID_LOCATION: الموقع / المنطقة مطلوبة ويجب ألا تتجاوز 250 حرفاً'
      USING ERRCODE = '22023';
  END IF;

  IF v_disc NOT IN (
    'civil', 'architectural', 'electrical', 'mechanical',
    'plumbing', 'hvac', 'fire_fighting', 'other'
  ) THEN
    RAISE EXCEPTION 'INVALID_DISCIPLINE: التخصص الهندسي غير صالح'
      USING ERRCODE = '22023';
  END IF;

  IF p_required_inspection_date IS NULL OR p_required_inspection_date < v_req_date THEN
    RAISE EXCEPTION 'INVALID_DATES: تاريخ الفحص المطلوب يجب أن يكون في أو بعد تاريخ الطلب'
      USING ERRCODE = '23514';
  END IF;

  IF p_boq_item_id IS NOT NULL THEN
    SELECT b.project_id, b.line_uid
    INTO v_boq_project_id, v_boq_line_uid
    FROM public.boq_items AS b
    WHERE b.id = p_boq_item_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'INVALID_BOQ_ITEM: بند جدول الكميات غير موجود'
        USING ERRCODE = 'P0002';
    END IF;

    IF v_boq_project_id IS DISTINCT FROM p_project_id THEN
      RAISE EXCEPTION 'PROJECT_MISMATCH: بند جدول الكميات لا ينتمي إلى نفس المشروع'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  v_ref := app_private.next_project_doc_ref(p_project_id, v_type);

  INSERT INTO public.inspection_requests (
    project_id, boq_item_id, boq_line_uid, request_type, reference_no,
    revision_no, previous_revision_id, title, location_area, discipline,
    status, requested_by, requested_date, required_inspection_date
  ) VALUES (
    p_project_id, p_boq_item_id, v_boq_line_uid, v_type, v_ref,
    0, NULL, v_title, v_loc, v_disc,
    'draft', v_actor.actor_id, v_req_date, p_required_inspection_date
  )
  RETURNING * INTO v_new_row;

  PERFORM app_private.write_audit_log(
    'inspection_requests', v_new_row.id, 'inspection_created',
    v_actor.actor_id, v_actor.actor_role, NULL, to_jsonb(v_new_row), NULL
  );

  RETURN to_jsonb(v_new_row);
END;
$$;

REVOKE ALL ON FUNCTION public.create_inspection_request(uuid, text, text, text, text, date, uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_inspection_request(uuid, text, text, text, text, date, uuid, date) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_inspection_request_draft(
  p_id uuid,
  p_expected_status text,
  p_title text,
  p_location_area text,
  p_discipline text,
  p_required_inspection_date date,
  p_boq_item_id uuid DEFAULT NULL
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
  v_expected text := lower(btrim(COALESCE(p_expected_status, '')));
  v_disc text := lower(btrim(COALESCE(p_discipline, '')));
  v_title text := NULLIF(btrim(COALESCE(p_title, '')), '');
  v_loc text := NULLIF(btrim(COALESCE(p_location_area, '')), '');
  v_boq_project_id uuid := NULL;
  v_boq_line_uid uuid := NULL;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office', 'site_engineer']);

  IF p_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_ID: معرف طلب الفحص مطلوب'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old
  FROM public.inspection_requests
  WHERE id = p_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: طلب الفحص غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_actor.actor_role = 'site_engineer' AND NOT app_private.is_assigned_to_project(v_old.project_id) THEN
    RAISE EXCEPTION 'NOT_ASSIGNED: غير مصرح لك بتعديل طلب فحص خارج مشاريعك المسندة'
      USING ERRCODE = '42501';
  END IF;

  IF v_old.status IS DISTINCT FROM v_expected THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة طلب الفحص من (%) إلى (%)', v_expected, v_old.status
      USING ERRCODE = '40001';
  END IF;

  IF v_old.status <> 'draft' THEN
    RAISE EXCEPTION 'INVALID_TRANSITION: لا يمكن تعديل طلب الفحص إلا في حالة المسودة (draft)'
      USING ERRCODE = '23514';
  END IF;

  IF v_title IS NULL OR char_length(v_title) > 250 THEN
    RAISE EXCEPTION 'INVALID_TITLE: عنوان طلب الفحص مطلوب ويجب ألا يتجاوز 250 حرفاً'
      USING ERRCODE = '22023';
  END IF;

  IF v_loc IS NULL OR char_length(v_loc) > 250 THEN
    RAISE EXCEPTION 'INVALID_LOCATION: الموقع / المنطقة مطلوبة ويجب ألا تتجاوز 250 حرفاً'
      USING ERRCODE = '22023';
  END IF;

  IF v_disc NOT IN (
    'civil', 'architectural', 'electrical', 'mechanical',
    'plumbing', 'hvac', 'fire_fighting', 'other'
  ) THEN
    RAISE EXCEPTION 'INVALID_DISCIPLINE: التخصص الهندسي غير صالح'
      USING ERRCODE = '22023';
  END IF;

  IF p_required_inspection_date IS NULL OR p_required_inspection_date < v_old.requested_date THEN
    RAISE EXCEPTION 'INVALID_DATES: تاريخ الفحص المطلوب يجب أن يكون في أو بعد تاريخ الطلب'
      USING ERRCODE = '23514';
  END IF;

  IF p_boq_item_id IS NOT NULL THEN
    SELECT b.project_id, b.line_uid
    INTO v_boq_project_id, v_boq_line_uid
    FROM public.boq_items AS b
    WHERE b.id = p_boq_item_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'INVALID_BOQ_ITEM: بند جدول الكميات غير موجود'
        USING ERRCODE = 'P0002';
    END IF;

    IF v_boq_project_id IS DISTINCT FROM v_old.project_id THEN
      RAISE EXCEPTION 'PROJECT_MISMATCH: بند جدول الكميات لا ينتمي إلى نفس المشروع'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  UPDATE public.inspection_requests
  SET
    title = v_title,
    location_area = v_loc,
    discipline = v_disc,
    required_inspection_date = p_required_inspection_date,
    boq_item_id = p_boq_item_id,
    boq_line_uid = v_boq_line_uid
  WHERE id = p_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'inspection_requests', v_new.id, 'inspection_updated',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), NULL
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.update_inspection_request_draft(uuid, text, text, text, text, date, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_inspection_request_draft(uuid, text, text, text, text, date, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.transition_inspection_request(
  p_id uuid,
  p_expected_status text,
  p_next_status text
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
  v_expected text := lower(btrim(COALESCE(p_expected_status, '')));
  v_next text := lower(btrim(COALESCE(p_next_status, '')));
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office', 'site_engineer']);

  IF p_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_ID: معرف طلب الفحص مطلوب'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old
  FROM public.inspection_requests
  WHERE id = p_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: طلب الفحص غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_actor.actor_role = 'site_engineer' AND NOT app_private.is_assigned_to_project(v_old.project_id) THEN
    RAISE EXCEPTION 'NOT_ASSIGNED: غير مصرح لك بتعديل طلب فحص خارج مشاريعك المسندة'
      USING ERRCODE = '42501';
  END IF;

  IF v_old.status IS DISTINCT FROM v_expected THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة طلب الفحص من (%) إلى (%)', v_expected, v_old.status
      USING ERRCODE = '40001';
  END IF;

  IF v_old.status <> 'draft' OR v_next NOT IN ('submitted', 'cancelled') THEN
    RAISE EXCEPTION 'INVALID_TRANSITION: انتقال الحالة من (%) إلى (%) غير مسموح', v_old.status, v_next
      USING ERRCODE = '23514';
  END IF;

  IF v_next = 'cancelled'
     AND v_actor.actor_role = 'site_engineer'
     AND v_old.requested_by IS DISTINCT FROM v_actor.actor_id THEN
    RAISE EXCEPTION 'FORBIDDEN: يمكن لمهندس الموقع إلغاء مسوداته فقط'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.inspection_requests
  SET
    status = v_next,
    submitted_at = CASE WHEN v_next = 'submitted' THEN now() ELSE submitted_at END
  WHERE id = p_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'inspection_requests', v_new.id, 'inspection_status_' || v_next,
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), NULL
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.transition_inspection_request(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transition_inspection_request(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.record_inspection_decision(
  p_id uuid,
  p_expected_status text,
  p_decision text,
  p_consultant_name text,
  p_inspected_date date,
  p_consultant_remarks text DEFAULT NULL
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
  v_expected text := lower(btrim(COALESCE(p_expected_status, '')));
  v_decision text := lower(btrim(COALESCE(p_decision, '')));
  v_consultant text := NULLIF(btrim(COALESCE(p_consultant_name, '')), '');
  v_remarks text := NULLIF(btrim(COALESCE(p_consultant_remarks, '')), '');
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  IF p_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_ID: معرف طلب الفحص مطلوب'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old
  FROM public.inspection_requests
  WHERE id = p_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: طلب الفحص غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_old.status IS DISTINCT FROM v_expected THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة طلب الفحص من (%) إلى (%)', v_expected, v_old.status
      USING ERRCODE = '40001';
  END IF;

  IF v_old.status <> 'submitted' THEN
    RAISE EXCEPTION 'INVALID_TRANSITION: لا يمكن تسجيل قرار الاستشاري إلا لطلب مقدم (submitted)'
      USING ERRCODE = '23514';
  END IF;

  IF v_decision NOT IN ('approved', 'approved_with_comments', 'rejected') THEN
    RAISE EXCEPTION 'INVALID_TRANSITION: قرار الاستشاري غير صالح'
      USING ERRCODE = '23514';
  END IF;

  IF v_consultant IS NULL OR char_length(v_consultant) > 200 THEN
    RAISE EXCEPTION 'CONSULTANT_NAME_REQUIRED: اسم الاستشاري مطلوب'
      USING ERRCODE = '22023';
  END IF;

  IF p_inspected_date IS NULL
     OR p_inspected_date < v_old.requested_date
     OR p_inspected_date > app_private.riyadh_today() THEN
    RAISE EXCEPTION 'INVALID_INSPECTED_DATE: تاريخ الفحص يجب أن يكون بين تاريخ الطلب وتاريخ اليوم'
      USING ERRCODE = '23514';
  END IF;

  IF v_decision IN ('rejected', 'approved_with_comments') AND v_remarks IS NULL THEN
    RAISE EXCEPTION 'REMARKS_REQUIRED: ملاحظات الاستشاري مطلوبة عند الرفض أو الاعتماد بملاحظات'
      USING ERRCODE = '22023';
  END IF;

  -- Mandatory signed consultant form attachment (locks parent row FOR UPDATE above)
  IF NOT EXISTS (
    SELECT 1
    FROM public.attachments AS a
    WHERE a.entity_type = 'inspection_request'
      AND a.entity_id = p_id
      AND a.category = 'signed_consultant_form'
      AND a.status = 'ready'
      AND a.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'SIGNED_FORM_REQUIRED: يجب إرفاق النموذج الموقع من الاستشاري (signed_consultant_form) قبل تسجيل القرار'
      USING ERRCODE = '23514';
  END IF;

  UPDATE public.inspection_requests
  SET
    status = v_decision,
    consultant_name = v_consultant,
    inspected_date = p_inspected_date,
    consultant_remarks = v_remarks,
    decided_by = v_actor.actor_id,
    decided_at = now()
  WHERE id = p_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'inspection_requests', v_new.id, 'inspection_decided_' || v_decision,
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), v_remarks
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.record_inspection_decision(uuid, text, text, text, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_inspection_decision(uuid, text, text, text, date, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.close_inspection_comments(
  p_id uuid,
  p_expected_status text,
  p_remarks text DEFAULT NULL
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
  v_expected text := lower(btrim(COALESCE(p_expected_status, '')));
  v_remarks text := NULLIF(btrim(COALESCE(p_remarks, '')), '');
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  SELECT * INTO v_old
  FROM public.inspection_requests
  WHERE id = p_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: طلب الفحص غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_old.status IS DISTINCT FROM v_expected THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة طلب الفحص من (%) إلى (%)', v_expected, v_old.status
      USING ERRCODE = '40001';
  END IF;

  IF v_old.status <> 'approved_with_comments' OR v_old.comments_closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'INVALID_TRANSITION: يمكن إغلاق الملاحظات فقط لطلب معتمد بملاحظات مفتوحة'
      USING ERRCODE = '23514';
  END IF;

  UPDATE public.inspection_requests
  SET
    comments_closed_at = now(),
    comments_closed_by = v_actor.actor_id,
    consultant_remarks = CASE
      WHEN v_remarks IS NOT NULL THEN COALESCE(consultant_remarks, '') || E'\n[إغلاق الملاحظات] ' || v_remarks
      ELSE consultant_remarks
    END
  WHERE id = p_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'inspection_requests', v_new.id, 'inspection_comments_closed',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), v_remarks
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.close_inspection_comments(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_inspection_comments(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_inspection_resubmission(
  p_previous_id uuid,
  p_required_inspection_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_prev public.inspection_requests%ROWTYPE;
  v_new public.inspection_requests%ROWTYPE;
  v_today date := app_private.riyadh_today();
  v_due date;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office', 'site_engineer']);

  SELECT * INTO v_prev
  FROM public.inspection_requests
  WHERE id = p_previous_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: طلب الفحص السابق غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_actor.actor_role = 'site_engineer' AND NOT app_private.is_assigned_to_project(v_prev.project_id) THEN
    RAISE EXCEPTION 'NOT_ASSIGNED: غير مصرح لك بإعادة تقديم طلب فحص خارج مشاريعك المسندة'
      USING ERRCODE = '42501';
  END IF;

  IF v_prev.status <> 'rejected' THEN
    RAISE EXCEPTION 'INVALID_TRANSITION: لا يمكن إعادة التقديم إلا لطلب مرفوض (rejected)'
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.inspection_requests AS ir
    WHERE ir.previous_revision_id = p_previous_id
  ) THEN
    RAISE EXCEPTION 'RESUBMISSION_EXISTS: تم إنشاء مراجعة لاحقة لهذا الطلب مسبقاً'
      USING ERRCODE = '23505';
  END IF;

  v_due := COALESCE(p_required_inspection_date, GREATEST(v_prev.required_inspection_date, v_today));
  IF v_due < v_today THEN
    RAISE EXCEPTION 'INVALID_DATES: تاريخ الفحص المطلوب يجب أن يكون اليوم أو بعده'
      USING ERRCODE = '23514';
  END IF;

  INSERT INTO public.inspection_requests (
    project_id, boq_item_id, boq_line_uid, request_type, reference_no,
    revision_no, previous_revision_id, title, location_area, discipline,
    status, requested_by, requested_date, required_inspection_date
  ) VALUES (
    v_prev.project_id, v_prev.boq_item_id, v_prev.boq_line_uid,
    v_prev.request_type, v_prev.reference_no, v_prev.revision_no + 1,
    v_prev.id, v_prev.title, v_prev.location_area, v_prev.discipline,
    'draft', v_actor.actor_id, v_today, v_due
  )
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'inspection_requests', v_new.id, 'inspection_resubmitted',
    v_actor.actor_id, v_actor.actor_role,
    jsonb_build_object('previous_revision_id', v_prev.id, 'previous_revision_no', v_prev.revision_no),
    to_jsonb(v_new), NULL
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.create_inspection_resubmission(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_inspection_resubmission(uuid, date) TO authenticated;

-- ----------------------------------------------------------------------------
-- 7. Project Delays / EOT RPCs
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_project_delay(
  p_project_id uuid,
  p_record_type text,
  p_title text,
  p_description text,
  p_cause_category text,
  p_start_date date,
  p_awareness_date date,
  p_end_date date DEFAULT NULL,
  p_issued_by_name text DEFAULT NULL,
  p_notice_period_days integer DEFAULT 28,
  p_notice_sent_date date DEFAULT NULL,
  p_claimed_eot_days integer DEFAULT 0,
  p_cost_impact_flag boolean DEFAULT false,
  p_change_order_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_type text := lower(btrim(COALESCE(p_record_type, '')));
  v_cause text := lower(btrim(COALESCE(p_cause_category, '')));
  v_title text := NULLIF(btrim(COALESCE(p_title, '')), '');
  v_desc text := NULLIF(btrim(COALESCE(p_description, '')), '');
  v_issued text := NULLIF(btrim(COALESCE(p_issued_by_name, '')), '');
  v_doc_type text;
  v_ref text;
  v_co_project uuid;
  v_new public.project_delays%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office', 'site_engineer']);

  IF p_project_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_PROJECT_ID: معرف المشروع مطلوب'
      USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.projects AS p WHERE p.id = p_project_id) THEN
    RAISE EXCEPTION 'PROJECT_NOT_FOUND: المشروع غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_actor.actor_role = 'site_engineer' AND NOT app_private.is_assigned_to_project(p_project_id) THEN
    RAISE EXCEPTION 'NOT_ASSIGNED: غير مصرح لك بتسجيل تأخير خارج مشاريعك المسندة'
      USING ERRCODE = '42501';
  END IF;

  IF v_type NOT IN ('site_instruction', 'delay_event') THEN
    RAISE EXCEPTION 'INVALID_RECORD_TYPE: نوع السجل يجب أن يكون site_instruction أو delay_event'
      USING ERRCODE = '22023';
  END IF;

  IF v_cause NOT IN ('client', 'consultant', 'contractor', 'supplier', 'authority', 'weather', 'force_majeure') THEN
    RAISE EXCEPTION 'INVALID_CAUSE_CATEGORY: سبب التأخير غير صالح'
      USING ERRCODE = '22023';
  END IF;

  IF v_title IS NULL OR char_length(v_title) > 250 THEN
    RAISE EXCEPTION 'INVALID_TITLE: العنوان مطلوب ويجب ألا يتجاوز 250 حرفاً'
      USING ERRCODE = '22023';
  END IF;

  IF v_desc IS NULL OR char_length(v_desc) > 4000 THEN
    RAISE EXCEPTION 'INVALID_DESCRIPTION: الوصف مطلوب ويجب ألا يتجاوز 4000 حرف'
      USING ERRCODE = '22023';
  END IF;

  IF p_start_date IS NULL OR p_awareness_date IS NULL THEN
    RAISE EXCEPTION 'INVALID_DATES: تاريخ البداية وتاريخ العلم مطلوبان'
      USING ERRCODE = '22023';
  END IF;

  IF p_end_date IS NOT NULL AND p_end_date < p_start_date THEN
    RAISE EXCEPTION 'INVALID_DATES: تاريخ النهاية يجب أن يكون في أو بعد تاريخ البداية'
      USING ERRCODE = '23514';
  END IF;

  IF COALESCE(p_notice_period_days, 28) < 0 OR COALESCE(p_notice_period_days, 28) > 365 THEN
    RAISE EXCEPTION 'INVALID_NOTICE_PERIOD: مدة الإشعار يجب أن تكون بين 0 و 365 يوماً'
      USING ERRCODE = '23514';
  END IF;

  IF COALESCE(p_claimed_eot_days, 0) < 0 THEN
    RAISE EXCEPTION 'INVALID_EOT_DAYS: أيام التمديد المطالب بها يجب أن تكون صفراً أو أكثر'
      USING ERRCODE = '23514';
  END IF;

  IF p_change_order_id IS NOT NULL THEN
    IF v_actor.actor_role NOT IN ('admin', 'pm', 'tech_office') THEN
      RAISE EXCEPTION 'FORBIDDEN: ربط أمر التغيير متاح لمدير المشروع والمكتب الفني ومدير النظام فقط'
        USING ERRCODE = '42501';
    END IF;

    SELECT co.project_id INTO v_co_project
    FROM public.change_orders AS co
    WHERE co.id = p_change_order_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: أمر التغيير غير موجود'
        USING ERRCODE = 'P0002';
    END IF;

    IF v_co_project IS DISTINCT FROM p_project_id THEN
      RAISE EXCEPTION 'PROJECT_MISMATCH: أمر التغيير لا ينتمي إلى نفس المشروع'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  v_doc_type := CASE WHEN v_type = 'site_instruction' THEN 'SI' ELSE 'DE' END;
  v_ref := app_private.next_project_doc_ref(p_project_id, v_doc_type);

  INSERT INTO public.project_delays (
    project_id, change_order_id, record_type, reference_no, title, description,
    cause_category, issued_by_name, start_date, end_date, awareness_date,
    notice_period_days, notice_sent_date, claimed_eot_days, approved_eot_days,
    cost_impact_flag, status, created_by
  ) VALUES (
    p_project_id, p_change_order_id, v_type, v_ref, v_title, v_desc,
    v_cause, v_issued, p_start_date, p_end_date, p_awareness_date,
    COALESCE(p_notice_period_days, 28), p_notice_sent_date,
    COALESCE(p_claimed_eot_days, 0), NULL,
    COALESCE(p_cost_impact_flag, false), 'open', v_actor.actor_id
  )
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'project_delays', v_new.id, 'delay_created',
    v_actor.actor_id, v_actor.actor_role, NULL, to_jsonb(v_new), NULL
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.create_project_delay(uuid, text, text, text, text, date, date, date, text, integer, date, integer, boolean, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_project_delay(uuid, text, text, text, text, date, date, date, text, integer, date, integer, boolean, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_project_delay(
  p_id uuid,
  p_expected_status text,
  p_title text,
  p_description text,
  p_cause_category text,
  p_start_date date,
  p_awareness_date date,
  p_end_date date DEFAULT NULL,
  p_issued_by_name text DEFAULT NULL,
  p_notice_period_days integer DEFAULT 28,
  p_notice_sent_date date DEFAULT NULL,
  p_claimed_eot_days integer DEFAULT 0,
  p_cost_impact_flag boolean DEFAULT false,
  p_change_order_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.project_delays%ROWTYPE;
  v_new public.project_delays%ROWTYPE;
  v_expected text := lower(btrim(COALESCE(p_expected_status, '')));
  v_cause text := lower(btrim(COALESCE(p_cause_category, '')));
  v_title text := NULLIF(btrim(COALESCE(p_title, '')), '');
  v_desc text := NULLIF(btrim(COALESCE(p_description, '')), '');
  v_issued text := NULLIF(btrim(COALESCE(p_issued_by_name, '')), '');
  v_co_project uuid;
  v_final_co_id uuid;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office', 'site_engineer']);

  SELECT * INTO v_old
  FROM public.project_delays
  WHERE id = p_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: السجل غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_actor.actor_role = 'site_engineer' AND NOT app_private.is_assigned_to_project(v_old.project_id) THEN
    RAISE EXCEPTION 'NOT_ASSIGNED: غير مصرح لك بتعديل سجل خارج مشاريعك المسندة'
      USING ERRCODE = '42501';
  END IF;

  IF v_old.status IS DISTINCT FROM v_expected THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة السجل من (%) إلى (%)', v_expected, v_old.status
      USING ERRCODE = '40001';
  END IF;

  IF v_actor.actor_role = 'site_engineer' AND v_old.status <> 'open' THEN
    RAISE EXCEPTION 'FORBIDDEN: يمكن لمهندس الموقع تعديل السجل في حالة مفتوح (open) فقط'
      USING ERRCODE = '42501';
  END IF;

  IF v_old.status NOT IN ('open', 'under_review') THEN
    RAISE EXCEPTION 'INVALID_TRANSITION: لا يمكن تعديل السجل بعد تقديم مطالبة التمديد أو البت فيه'
      USING ERRCODE = '23514';
  END IF;

  IF v_cause NOT IN ('client', 'consultant', 'contractor', 'supplier', 'authority', 'weather', 'force_majeure') THEN
    RAISE EXCEPTION 'INVALID_CAUSE_CATEGORY: سبب التأخير غير صالح'
      USING ERRCODE = '22023';
  END IF;

  IF v_title IS NULL OR char_length(v_title) > 250 THEN
    RAISE EXCEPTION 'INVALID_TITLE: العنوان مطلوب ويجب ألا يتجاوز 250 حرفاً'
      USING ERRCODE = '22023';
  END IF;

  IF v_desc IS NULL OR char_length(v_desc) > 4000 THEN
    RAISE EXCEPTION 'INVALID_DESCRIPTION: الوصف مطلوب ويجب ألا يتجاوز 4000 حرف'
      USING ERRCODE = '22023';
  END IF;

  IF p_end_date IS NOT NULL AND p_end_date < p_start_date THEN
    RAISE EXCEPTION 'INVALID_DATES: تاريخ النهاية يجب أن يكون في أو بعد تاريخ البداية'
      USING ERRCODE = '23514';
  END IF;

  IF COALESCE(p_notice_period_days, 28) < 0 OR COALESCE(p_notice_period_days, 28) > 365 THEN
    RAISE EXCEPTION 'INVALID_NOTICE_PERIOD: مدة الإشعار يجب أن تكون بين 0 و 365 يوماً'
      USING ERRCODE = '23514';
  END IF;

  IF COALESCE(p_claimed_eot_days, 0) < 0 THEN
    RAISE EXCEPTION 'INVALID_EOT_DAYS: أيام التمديد المطالب بها يجب أن تكون صفراً أو أكثر'
      USING ERRCODE = '23514';
  END IF;

  IF v_actor.actor_role = 'site_engineer' THEN
    IF p_change_order_id IS DISTINCT FROM v_old.change_order_id AND p_change_order_id IS NOT NULL THEN
      RAISE EXCEPTION 'FORBIDDEN: ربط أمر التغيير متاح لمدير المشروع والمكتب الفني ومدير النظام فقط'
        USING ERRCODE = '42501';
    END IF;
    v_final_co_id := v_old.change_order_id;
  ELSE
    IF p_change_order_id IS NOT NULL THEN
      SELECT co.project_id INTO v_co_project
      FROM public.change_orders AS co
      WHERE co.id = p_change_order_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: أمر التغيير غير موجود'
          USING ERRCODE = 'P0002';
      END IF;

      IF v_co_project IS DISTINCT FROM v_old.project_id THEN
        RAISE EXCEPTION 'PROJECT_MISMATCH: أمر التغيير لا ينتمي إلى نفس المشروع'
          USING ERRCODE = '22023';
      END IF;
    END IF;
    v_final_co_id := p_change_order_id;
  END IF;

  UPDATE public.project_delays
  SET
    title = v_title,
    description = v_desc,
    cause_category = v_cause,
    issued_by_name = v_issued,
    start_date = p_start_date,
    end_date = p_end_date,
    awareness_date = p_awareness_date,
    notice_period_days = COALESCE(p_notice_period_days, 28),
    notice_sent_date = p_notice_sent_date,
    claimed_eot_days = COALESCE(p_claimed_eot_days, 0),
    cost_impact_flag = COALESCE(p_cost_impact_flag, false),
    change_order_id = v_final_co_id
  WHERE id = p_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'project_delays', v_new.id, 'delay_updated',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), NULL
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.update_project_delay(uuid, text, text, text, text, date, date, date, text, integer, date, integer, boolean, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_project_delay(uuid, text, text, text, text, date, date, date, text, integer, date, integer, boolean, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.transition_project_delay(
  p_id uuid,
  p_expected_status text,
  p_next_status text,
  p_reason text DEFAULT NULL,
  p_approved_eot_days integer DEFAULT NULL,
  p_decision_date date DEFAULT NULL,
  p_decision_remarks text DEFAULT NULL,
  p_notice_sent_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.project_delays%ROWTYPE;
  v_new public.project_delays%ROWTYPE;
  v_expected text := lower(btrim(COALESCE(p_expected_status, '')));
  v_next text := lower(btrim(COALESCE(p_next_status, '')));
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_remarks text := NULLIF(btrim(COALESCE(p_decision_remarks, '')), '');
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office', 'site_engineer']);

  SELECT * INTO v_old
  FROM public.project_delays
  WHERE id = p_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: السجل غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_actor.actor_role = 'site_engineer' AND NOT app_private.is_assigned_to_project(v_old.project_id) THEN
    RAISE EXCEPTION 'NOT_ASSIGNED: غير مصرح لك بتعديل سجل خارج مشاريعك المسندة'
      USING ERRCODE = '42501';
  END IF;

  IF v_old.status IS DISTINCT FROM v_expected THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة السجل من (%) إلى (%)', v_expected, v_old.status
      USING ERRCODE = '40001';
  END IF;

  -- site_engineer may ONLY execute open -> under_review
  IF v_actor.actor_role = 'site_engineer' THEN
    IF NOT (v_old.status = 'open' AND v_next = 'under_review') THEN
      RAISE EXCEPTION 'FORBIDDEN: يمكن لمهندس الموقع إرسال السجل للمراجعة الداخلية (open -> under_review) فقط'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- State machine validation
  IF v_old.status = 'open' AND v_next = 'under_review' THEN
    NULL;
  ELSIF v_old.status = 'open' AND v_next = 'closed' THEN
    IF v_reason IS NULL THEN
      RAISE EXCEPTION 'REASON_REQUIRED: يجب ذكر سبب الإغلاق بدون مطالبة تمديد'
        USING ERRCODE = '22023';
    END IF;
  ELSIF v_old.status = 'under_review' AND v_next = 'open' THEN
    IF v_reason IS NULL THEN
      RAISE EXCEPTION 'REASON_REQUIRED: يجب ذكر سبب إرجاع السجل للموقع'
        USING ERRCODE = '22023';
    END IF;
  ELSIF v_old.status = 'under_review' AND v_next = 'submitted_eot' THEN
    NULL;
  ELSIF v_old.status = 'submitted_eot' AND v_next = 'approved' THEN
    IF p_approved_eot_days IS NULL OR p_approved_eot_days <= 0 THEN
      RAISE EXCEPTION 'INVALID_EOT_DAYS: عدد أيام التمديد المعتمدة يجب أن يكون أكبر من صفر عند الاعتماد'
        USING ERRCODE = '23514';
    END IF;
    IF p_approved_eot_days > v_old.claimed_eot_days THEN
      RAISE EXCEPTION 'INVALID_EOT_DAYS: عدد أيام التمديد المعتمدة لا يمكن أن يتجاوز المطالب بها'
        USING ERRCODE = '23514';
    END IF;
  ELSIF v_old.status = 'submitted_eot' AND v_next = 'rejected' THEN
    NULL;
  ELSIF v_old.status IN ('approved', 'rejected') AND v_next = 'closed' THEN
    NULL;
  ELSE
    RAISE EXCEPTION 'INVALID_TRANSITION: انتقال الحالة من (%) إلى (%) غير مسموح', v_old.status, v_next
      USING ERRCODE = '23514';
  END IF;

  UPDATE public.project_delays
  SET
    status = v_next,
    notice_sent_date = CASE
      WHEN v_next = 'submitted_eot' THEN COALESCE(p_notice_sent_date, notice_sent_date, app_private.riyadh_today())
      ELSE COALESCE(p_notice_sent_date, notice_sent_date)
    END,
    approved_eot_days = CASE
      WHEN v_next = 'approved' THEN p_approved_eot_days
      WHEN v_next = 'rejected' THEN 0
      ELSE approved_eot_days
    END,
    decision_date = CASE
      WHEN v_next IN ('approved', 'rejected') THEN COALESCE(p_decision_date, app_private.riyadh_today())
      ELSE decision_date
    END,
    decision_remarks = CASE
      WHEN v_next IN ('approved', 'rejected') THEN COALESCE(v_remarks, v_reason, decision_remarks)
      WHEN v_reason IS NOT NULL THEN COALESCE(decision_remarks, '') || CASE WHEN decision_remarks IS NOT NULL THEN E'\n' ELSE '' END || v_reason
      ELSE decision_remarks
    END
  WHERE id = p_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'project_delays', v_new.id, 'delay_status_' || v_next,
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new),
    COALESCE(v_reason, v_remarks)
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.transition_project_delay(uuid, text, text, text, integer, date, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transition_project_delay(uuid, text, text, text, integer, date, text, date) TO authenticated;

COMMIT;
