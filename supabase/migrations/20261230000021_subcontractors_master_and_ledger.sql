-- ============================================================================
-- Migration: 20261230000021_subcontractors_master_and_ledger.sql
-- Project:   Construction Orbits (كونستراكشن أوربتس)
-- Phase:     Phase 11A-1 — Subcontractor Master, Manual Contract Linking & Ledger
--
-- Notes:
--   - Strictly additive & reversible. Never edits earlier migrations.
--   - New table: public.subcontractors (RLS enabled, RPC-only writes, audited).
--   - Additive nullable FK: public.subcontractor_contracts.subcontractor_id.
--     Existing subcontractor_name text column is preserved untouched.
--   - Linking old contracts is manual and audited via link_subcontractor_contract.
--     NO automatic matching by name.
--   - Subcontractor Ledger (v_subcontractor_contract_ledger) counts ONLY approved
--     records (contracts active/completed/terminated, approved VOs, approved
--     opening balances, approved/paid IPCs, recorded advances & retention releases).
--   - Roles: admin, pm, finance ONLY. Denied for tech_office, procurement, site_engineer.
--
-- See:
--   - supabase/rollbacks/20261230000021_subcontractors_master_and_ledger_rollback.sql
--   - supabase/tests/verify_subcontractors_master_and_ledger.sql
--   - supabase/tests/test_subcontractors_master_and_ledger.sql
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Table: public.subcontractors
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.subcontractors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name_ar text NOT NULL CHECK (char_length(btrim(name_ar)) > 0 AND char_length(name_ar) <= 200),
  name_en text NULL CHECK (
    name_en IS NULL
    OR (char_length(btrim(name_en)) > 0 AND char_length(name_en) <= 200)
  ),
  cr_number text NULL CHECK (
    cr_number IS NULL
    OR (char_length(btrim(cr_number)) > 0 AND char_length(cr_number) <= 40)
  ),
  vat_number text NULL CHECK (
    vat_number IS NULL
    OR (char_length(btrim(vat_number)) > 0 AND char_length(vat_number) <= 40)
  ),
  contact_name text NULL CHECK (contact_name IS NULL OR char_length(btrim(contact_name)) <= 150),
  contact_phone text NULL CHECK (contact_phone IS NULL OR char_length(btrim(contact_phone)) <= 40),
  contact_email text NULL CHECK (contact_email IS NULL OR char_length(btrim(contact_email)) <= 150),
  notes text NULL CHECK (notes IS NULL OR char_length(notes) <= 2000),
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_subcontractors_cr_number
  ON public.subcontractors (lower(btrim(cr_number)))
  WHERE cr_number IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_subcontractors_vat_number
  ON public.subcontractors (lower(btrim(vat_number)))
  WHERE vat_number IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_subcontractors_active_name
  ON public.subcontractors (is_active, name_ar);

DROP TRIGGER IF EXISTS trg_subcontractors_updated_at ON public.subcontractors;
CREATE TRIGGER trg_subcontractors_updated_at
  BEFORE UPDATE ON public.subcontractors
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_set_updated_at();

-- RLS & Privileges: admin, pm, finance ONLY; RPC-only writes
ALTER TABLE public.subcontractors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.subcontractors FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.subcontractors FROM authenticated;
GRANT SELECT ON TABLE public.subcontractors TO authenticated;

DROP POLICY IF EXISTS coc_subcontractors_select ON public.subcontractors;
CREATE POLICY coc_subcontractors_select
  ON public.subcontractors
  FOR SELECT
  TO authenticated
  USING (app_private.has_any_role(ARRAY['admin', 'pm', 'finance']));

-- ----------------------------------------------------------------------------
-- 2. Additive Nullable FK on public.subcontractor_contracts
--    Keeps existing subcontractor_name text untouched. NO automatic matching.
-- ----------------------------------------------------------------------------
ALTER TABLE public.subcontractor_contracts
  ADD COLUMN IF NOT EXISTS subcontractor_id uuid NULL
    REFERENCES public.subcontractors(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_subcontractor_contracts_subcontractor_id
  ON public.subcontractor_contracts (subcontractor_id)
  WHERE subcontractor_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 3. RPC: public.create_subcontractor (admin, pm, finance)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_subcontractor(
  p_name_ar text,
  p_name_en text DEFAULT NULL,
  p_cr_number text DEFAULT NULL,
  p_vat_number text DEFAULT NULL,
  p_contact_name text DEFAULT NULL,
  p_contact_phone text DEFAULT NULL,
  p_contact_email text DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_name_ar text := NULLIF(btrim(COALESCE(p_name_ar, '')), '');
  v_name_en text := NULLIF(btrim(COALESCE(p_name_en, '')), '');
  v_cr text := NULLIF(btrim(COALESCE(p_cr_number, '')), '');
  v_vat text := NULLIF(btrim(COALESCE(p_vat_number, '')), '');
  v_contact_name text := NULLIF(btrim(COALESCE(p_contact_name, '')), '');
  v_contact_phone text := NULLIF(btrim(COALESCE(p_contact_phone, '')), '');
  v_contact_email text := NULLIF(btrim(COALESCE(p_contact_email, '')), '');
  v_notes text := NULLIF(btrim(COALESCE(p_notes, '')), '');
  v_row public.subcontractors%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'finance']);

  IF v_name_ar IS NULL THEN
    RAISE EXCEPTION 'INVALID_SUBCONTRACTOR_NAME: اسم المقاول بالعربية مطلوب'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.subcontractors (
    name_ar,
    name_en,
    cr_number,
    vat_number,
    contact_name,
    contact_phone,
    contact_email,
    notes,
    is_active,
    created_by,
    updated_by
  ) VALUES (
    v_name_ar,
    v_name_en,
    v_cr,
    v_vat,
    v_contact_name,
    v_contact_phone,
    v_contact_email,
    v_notes,
    true,
    v_actor.actor_id,
    v_actor.actor_id
  )
  RETURNING * INTO v_row;

  PERFORM app_private.write_audit_log(
    'subcontractors',
    v_row.id,
    'subcontractor_created',
    v_actor.actor_id,
    v_actor.actor_role,
    NULL,
    to_jsonb(v_row),
    NULL
  );

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.create_subcontractor(text, text, text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_subcontractor(text, text, text, text, text, text, text, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 4. RPC: public.update_subcontractor (admin, pm, finance)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_subcontractor(
  p_subcontractor_id uuid,
  p_name_ar text,
  p_name_en text DEFAULT NULL,
  p_cr_number text DEFAULT NULL,
  p_vat_number text DEFAULT NULL,
  p_contact_name text DEFAULT NULL,
  p_contact_phone text DEFAULT NULL,
  p_contact_email text DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_is_active boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_name_ar text := NULLIF(btrim(COALESCE(p_name_ar, '')), '');
  v_name_en text := NULLIF(btrim(COALESCE(p_name_en, '')), '');
  v_cr text := NULLIF(btrim(COALESCE(p_cr_number, '')), '');
  v_vat text := NULLIF(btrim(COALESCE(p_vat_number, '')), '');
  v_contact_name text := NULLIF(btrim(COALESCE(p_contact_name, '')), '');
  v_contact_phone text := NULLIF(btrim(COALESCE(p_contact_phone, '')), '');
  v_contact_email text := NULLIF(btrim(COALESCE(p_contact_email, '')), '');
  v_notes text := NULLIF(btrim(COALESCE(p_notes, '')), '');
  v_old public.subcontractors%ROWTYPE;
  v_new public.subcontractors%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'finance']);

  IF p_subcontractor_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_SUBCONTRACTOR_ID: معرف المقاول مطلوب'
      USING ERRCODE = '22023';
  END IF;

  IF v_name_ar IS NULL THEN
    RAISE EXCEPTION 'INVALID_SUBCONTRACTOR_NAME: اسم المقاول بالعربية مطلوب'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old
  FROM public.subcontractors
  WHERE id = p_subcontractor_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: المقاول غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.subcontractors
  SET
    name_ar = v_name_ar,
    name_en = v_name_en,
    cr_number = v_cr,
    vat_number = v_vat,
    contact_name = v_contact_name,
    contact_phone = v_contact_phone,
    contact_email = v_contact_email,
    notes = v_notes,
    is_active = COALESCE(p_is_active, v_old.is_active),
    updated_by = v_actor.actor_id
  WHERE id = p_subcontractor_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'subcontractors',
    v_new.id,
    CASE
      WHEN v_old.is_active IS DISTINCT FROM v_new.is_active THEN 'subcontractor_status_changed'
      ELSE 'subcontractor_updated'
    END,
    v_actor.actor_id,
    v_actor.actor_role,
    to_jsonb(v_old),
    to_jsonb(v_new),
    NULL
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.update_subcontractor(uuid, text, text, text, text, text, text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_subcontractor(uuid, text, text, text, text, text, text, text, text, boolean) TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. RPC: public.link_subcontractor_contract (admin, pm, finance)
--    Manual audited linking or unlinking. NO automatic name matching.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.link_subcontractor_contract(
  p_contract_id uuid,
  p_subcontractor_id uuid,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_old public.subcontractor_contracts%ROWTYPE;
  v_new public.subcontractor_contracts%ROWTYPE;
  v_sub public.subcontractors%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'finance']);

  IF p_contract_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_CONTRACT_ID: معرف عقد الباطن مطلوب'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old
  FROM public.subcontractor_contracts
  WHERE id = p_contract_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: عقد مقاول الباطن غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_old.subcontractor_id IS NOT DISTINCT FROM p_subcontractor_id THEN
    RETURN to_jsonb(v_old);
  END IF;

  IF v_old.subcontractor_id IS NOT NULL AND v_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED: يجب ذكر السبب عند تغيير أو فك ربط عقد مقاول الباطن'
      USING ERRCODE = '22023';
  END IF;

  IF p_subcontractor_id IS NOT NULL THEN
    SELECT * INTO v_sub
    FROM public.subcontractors
    WHERE id = p_subcontractor_id
    FOR SHARE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'SUBCONTRACTOR_NOT_FOUND: المقاول المحدد غير موجود'
        USING ERRCODE = 'P0002';
    END IF;

    IF NOT v_sub.is_active THEN
      RAISE EXCEPTION 'SUBCONTRACTOR_INACTIVE: لا يمكن ربط العقد بمقاول غير نشط'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  UPDATE public.subcontractor_contracts
  SET subcontractor_id = p_subcontractor_id
  WHERE id = p_contract_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'subcontractor_contracts',
    v_new.id,
    CASE
      WHEN p_subcontractor_id IS NULL THEN 'subcontractor_contract_unlinked'
      ELSE 'subcontractor_contract_linked'
    END,
    v_actor.actor_id,
    v_actor.actor_role,
    jsonb_build_object(
      'contract_no', v_old.contract_no,
      'subcontractor_id', v_old.subcontractor_id,
      'subcontractor_name', v_old.subcontractor_name
    ),
    jsonb_build_object(
      'contract_no', v_new.contract_no,
      'subcontractor_id', v_new.subcontractor_id,
      'subcontractor_name', v_new.subcontractor_name
    ),
    v_reason
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.link_subcontractor_contract(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.link_subcontractor_contract(uuid, uuid, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. View: public.v_subcontractor_contract_ledger
--    Deterministic Subcontractor Ledger (كشف حساب المقاول).
--    - Roles: admin, pm, finance ONLY (ZERO rows for tech_office, procurement, site_engineer).
--    - Counts ONLY approved records:
--        * Contracts: status IN ('active', 'completed', 'terminated')
--        * Variations: status = 'approved'
--        * Opening balances: ONLY when opening_status = 'approved'
--        * IPCs: certified = status IN ('approved', 'paid');
--                paid = status = 'paid';
--                balance_due = status = 'approved' (unpaid)
--        * Advances & Retention Releases: all posted rows (recorded directly by admin/finance)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_subcontractor_contract_ledger
WITH (security_invoker = true) AS
SELECT
  c.id AS contract_id,
  c.project_id,
  p.project_code,
  p.name AS project_name,
  c.contract_no,
  c.status AS contract_status,
  c.subcontractor_id,
  s.name_ar AS subcontractor_name_ar,
  s.name_en AS subcontractor_name_en,
  s.cr_number AS subcontractor_cr_number,
  s.vat_number AS subcontractor_vat_number,
  c.subcontractor_name AS contract_subcontractor_name,
  c.subcontractor_vat_no AS contract_subcontractor_vat_no,
  c.trade_specialty,
  c.cutoff_date,
  c.opening_status,
  c.contract_value_sar AS original_contract_value_sar,
  COALESCE(vo.approved_vos_sar, 0::numeric(14,2)) AS approved_vos_sar,
  (c.contract_value_sar + COALESCE(vo.approved_vos_sar, 0::numeric(14,2)))::numeric(14,2) AS revised_contract_value_sar,
  CASE
    WHEN c.opening_status = 'approved' THEN COALESCE(ol.opening_certified_gross_sar, 0::numeric(14,2))
    ELSE 0::numeric(14,2)
  END AS opening_certified_gross_sar,
  CASE
    WHEN c.opening_status = 'approved' THEN c.opening_advance_paid_sar
    ELSE 0::numeric(14,2)
  END AS opening_advance_paid_sar,
  CASE
    WHEN c.opening_status = 'approved' THEN c.opening_advance_recovered_sar
    ELSE 0::numeric(14,2)
  END AS opening_advance_recovered_sar,
  CASE
    WHEN c.opening_status = 'approved' THEN c.opening_retention_held_sar
    ELSE 0::numeric(14,2)
  END AS opening_retention_held_sar,
  COALESCE(adv.post_cutoff_advance_paid_sar, 0::numeric(14,2)) AS post_cutoff_advance_paid_sar,
  (
    (CASE WHEN c.opening_status = 'approved' THEN c.opening_advance_paid_sar ELSE 0::numeric(14,2) END)
    + COALESCE(adv.post_cutoff_advance_paid_sar, 0::numeric(14,2))
  )::numeric(14,2) AS total_advance_paid_sar,
  COALESCE(ipc.post_cutoff_advance_recovered_sar, 0::numeric(14,2)) AS post_cutoff_advance_recovered_sar,
  (
    (CASE WHEN c.opening_status = 'approved' THEN c.opening_advance_recovered_sar ELSE 0::numeric(14,2) END)
    + COALESCE(ipc.post_cutoff_advance_recovered_sar, 0::numeric(14,2))
  )::numeric(14,2) AS total_advance_recovered_sar,
  (
    (
      (CASE WHEN c.opening_status = 'approved' THEN c.opening_advance_paid_sar ELSE 0::numeric(14,2) END)
      + COALESCE(adv.post_cutoff_advance_paid_sar, 0::numeric(14,2))
    )
    - (
      (CASE WHEN c.opening_status = 'approved' THEN c.opening_advance_recovered_sar ELSE 0::numeric(14,2) END)
      + COALESCE(ipc.post_cutoff_advance_recovered_sar, 0::numeric(14,2))
    )
  )::numeric(14,2) AS advance_balance_sar,
  COALESCE(ipc.post_cutoff_retention_held_sar, 0::numeric(14,2)) AS post_cutoff_retention_held_sar,
  (
    (CASE WHEN c.opening_status = 'approved' THEN c.opening_retention_held_sar ELSE 0::numeric(14,2) END)
    + COALESCE(ipc.post_cutoff_retention_held_sar, 0::numeric(14,2))
  )::numeric(14,2) AS total_retention_held_sar,
  COALESCE(rr.total_retention_released_sar, 0::numeric(14,2)) AS total_retention_released_sar,
  (
    (
      (CASE WHEN c.opening_status = 'approved' THEN c.opening_retention_held_sar ELSE 0::numeric(14,2) END)
      + COALESCE(ipc.post_cutoff_retention_held_sar, 0::numeric(14,2))
    )
    - COALESCE(rr.total_retention_released_sar, 0::numeric(14,2))
  )::numeric(14,2) AS retention_balance_sar,
  COALESCE(ipc.certified_gross_sar, 0::numeric(14,2)) AS certified_gross_sar,
  COALESCE(ipc.certified_net_payable_sar, 0::numeric(14,2)) AS certified_net_payable_sar,
  COALESCE(ipc.paid_net_payable_sar, 0::numeric(14,2)) AS paid_net_payable_sar,
  COALESCE(ipc.balance_due_sar, 0::numeric(14,2)) AS balance_due_sar,
  COALESCE(ipc.approved_ipc_count, 0)::integer AS approved_ipc_count,
  COALESCE(ipc.paid_ipc_count, 0)::integer AS paid_ipc_count
FROM public.subcontractor_contracts AS c
JOIN public.projects AS p
  ON p.id = c.project_id
LEFT JOIN public.subcontractors AS s
  ON s.id = c.subcontractor_id
LEFT JOIN LATERAL (
  SELECT COALESCE(SUM(v.amount_sar), 0)::numeric(14,2) AS approved_vos_sar
  FROM public.subcontract_variations AS v
  WHERE v.contract_id = c.id
    AND v.status = 'approved'
) AS vo ON true
LEFT JOIN LATERAL (
  SELECT COALESCE(SUM(scl.opening_certified_gross_sar), 0)::numeric(14,2) AS opening_certified_gross_sar
  FROM public.subcontractor_contract_lines AS scl
  WHERE scl.contract_id = c.id
) AS ol ON true
LEFT JOIN LATERAL (
  SELECT COALESCE(SUM(a.amount_ex_vat_sar), 0)::numeric(14,2) AS post_cutoff_advance_paid_sar
  FROM public.subcontractor_advances AS a
  WHERE a.contract_id = c.id
) AS adv ON true
LEFT JOIN LATERAL (
  SELECT
    COALESCE(SUM(i.advance_recovery_sar), 0)::numeric(14,2) AS post_cutoff_advance_recovered_sar,
    COALESCE(SUM(i.retention_deduction_sar), 0)::numeric(14,2) AS post_cutoff_retention_held_sar,
    COALESCE(SUM(i.current_gross_sar), 0)::numeric(14,2) AS certified_gross_sar,
    COALESCE(SUM(i.net_payable_sar), 0)::numeric(14,2) AS certified_net_payable_sar,
    COALESCE(SUM(i.net_payable_sar) FILTER (WHERE i.status = 'paid'), 0)::numeric(14,2) AS paid_net_payable_sar,
    COALESCE(SUM(i.net_payable_sar) FILTER (WHERE i.status = 'approved'), 0)::numeric(14,2) AS balance_due_sar,
    COUNT(*) FILTER (WHERE i.status = 'approved') AS approved_ipc_count,
    COUNT(*) FILTER (WHERE i.status = 'paid') AS paid_ipc_count
  FROM public.subcontractor_ipcs AS i
  WHERE i.contract_id = c.id
    AND i.status IN ('approved', 'paid')
) AS ipc ON true
LEFT JOIN LATERAL (
  SELECT COALESCE(SUM(r.amount_sar), 0)::numeric(14,2) AS total_retention_released_sar
  FROM public.subcontractor_retention_releases AS r
  WHERE r.contract_id = c.id
) AS rr ON true
WHERE c.status IN ('active', 'completed', 'terminated')
  AND app_private.has_any_role(ARRAY['admin', 'pm', 'finance']);

ALTER VIEW public.v_subcontractor_contract_ledger SET (security_invoker = true);

REVOKE ALL ON public.v_subcontractor_contract_ledger FROM PUBLIC, anon;
GRANT SELECT ON public.v_subcontractor_contract_ledger TO authenticated, service_role;

COMMIT;
