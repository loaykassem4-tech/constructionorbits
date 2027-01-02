-- ============================================================================
-- Migration: 20261230000026_subcontract_draft_lifecycle_and_link.sql
-- Project:   Construction Orbits (كونستراكشن أوربتس)
-- Phase:     Phase 1A — Subcontract Draft Update/Delete & Master Linking on Create
--
-- Notes:
--   - Strictly additive & reversible. Never edits earlier migrations.
--   - Updates public.create_subcontractor_contract to accept optional
--     p_subcontractor_id uuid DEFAULT NULL (drops old 10-arg overload to avoid
--     positional call ambiguity while staying backward-compatible).
--   - Adds public.update_subcontractor_contract_draft (draft-only, audited).
--   - Adds public.cancel_or_delete_subcontractor_contract_draft (draft-only,
--     blocks deletion when any IPC, advance, variation, retention release, or
--     guarantee exists; audited before deletion).
--   - Same actor roles as create_subcontractor_contract: admin, pm, tech_office.
--
-- See:
--   - supabase/rollbacks/20261230000026_subcontract_draft_lifecycle_and_link_rollback.sql
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Update public.create_subcontractor_contract with optional p_subcontractor_id
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.create_subcontractor_contract(
  uuid, text, text, text, numeric, numeric, numeric, jsonb, date, text
);

CREATE OR REPLACE FUNCTION public.create_subcontractor_contract(
  p_project_id uuid,
  p_subcontractor_name text,
  p_subcontractor_vat_no text,
  p_trade_specialty text,
  p_advance_pct numeric,
  p_retention_pct numeric,
  p_vat_pct numeric,
  p_lines jsonb,
  p_cutoff_date date DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_subcontractor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_name text := NULLIF(btrim(COALESCE(p_subcontractor_name, '')), '');
  v_vat_no text := NULLIF(btrim(COALESCE(p_subcontractor_vat_no, '')), '');
  v_vat_pct numeric(5,2) := COALESCE(p_vat_pct, 0);
  v_adv_pct numeric(5,2) := COALESCE(p_advance_pct, 0);
  v_ret_pct numeric(5,2) := COALESCE(p_retention_pct, 0);
  v_sub public.subcontractors%ROWTYPE;
  v_project_status text;
  v_contract_no text;
  v_contract public.subcontractor_contracts%ROWTYPE;
  v_elem jsonb;
  v_boq_line_uid uuid;
  v_desc text;
  v_unit text;
  v_qty numeric(14,4);
  v_rate numeric(14,4);
  v_total numeric(14,2) := 0;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  IF p_subcontractor_id IS NOT NULL THEN
    SELECT * INTO v_sub
    FROM public.subcontractors
    WHERE id = p_subcontractor_id
    FOR SHARE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'SUBCONTRACTOR_NOT_FOUND: المقاول المحدد في الدليل غير موجود'
        USING ERRCODE = 'P0002';
    END IF;

    IF NOT v_sub.is_active THEN
      RAISE EXCEPTION 'SUBCONTRACTOR_INACTIVE: لا يمكن إنشاء عقد لمقاول غير نشط'
        USING ERRCODE = '23514';
    END IF;

    IF v_name IS NULL THEN
      v_name := v_sub.name_ar;
    END IF;

    IF v_vat_no IS NULL AND v_sub.vat_number IS NOT NULL THEN
      v_vat_no := NULLIF(btrim(v_sub.vat_number), '');
    END IF;
  END IF;

  IF p_project_id IS NULL OR v_name IS NULL THEN
    RAISE EXCEPTION 'INVALID_CONTRACT_INPUT: معرف المشروع واسم مقاول الباطن مطلوبان' USING ERRCODE = '22023';
  END IF;

  IF v_adv_pct < 0 OR v_adv_pct > 50 OR v_ret_pct < 0 OR v_ret_pct > 20 THEN
    RAISE EXCEPTION 'INVALID_PERCENTAGE: نسب الدفعة المقدمة أو ضمان الأعمال خارج النطاق' USING ERRCODE = '23514';
  END IF;

  IF v_vat_pct NOT IN (0, 15) THEN
    RAISE EXCEPTION 'INVALID_VAT_PCT: نسبة الضريبة يجب أن تكون 0 أو 15' USING ERRCODE = '23514';
  END IF;

  IF v_vat_no IS NULL AND v_vat_pct <> 0 THEN
    RAISE EXCEPTION 'VAT_REQUIRES_REGISTRATION: لا يمكن تطبيق ضريبة 15%% لمقاول غير مسجل ضريبياً' USING ERRCODE = '23514';
  END IF;

  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'EMPTY_CONTRACT_LINES: يجب أن يحتوي العقد على بند واحد على الأقل' USING ERRCODE = '22023';
  END IF;

  SELECT p.status INTO v_project_status
  FROM public.projects AS p
  WHERE p.id = p_project_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROJECT_NOT_FOUND: المشروع غير موجود' USING ERRCODE = 'P0002';
  END IF;

  IF v_project_status NOT IN ('planning', 'active', 'on_hold') THEN
    RAISE EXCEPTION 'PROJECT_NOT_WRITABLE: المشروع غير متاح لإنشاء عقد باطن' USING ERRCODE = '23514';
  END IF;

  v_contract_no := app_private.next_project_doc_ref(p_project_id, 'SC');

  INSERT INTO public.subcontractor_contracts (
    project_id, contract_no, subcontractor_id, subcontractor_name, subcontractor_vat_no,
    trade_specialty, advance_pct, retention_pct, vat_pct,
    contract_value_sar, status, cutoff_date, notes, created_by
  ) VALUES (
    p_project_id, v_contract_no, p_subcontractor_id, v_name, v_vat_no,
    NULLIF(btrim(COALESCE(p_trade_specialty, '')), ''),
    v_adv_pct, v_ret_pct, v_vat_pct,
    0, 'draft', p_cutoff_date, NULLIF(btrim(COALESCE(p_notes, '')), ''), v_actor.actor_id
  )
  RETURNING * INTO v_contract;

  FOR v_elem IN SELECT elem FROM jsonb_array_elements(p_lines) AS elem LOOP
    v_boq_line_uid := NULLIF(btrim(COALESCE(v_elem->>'boq_line_uid', '')), '')::uuid;
    v_desc := NULLIF(btrim(COALESCE(v_elem->>'description', '')), '');
    v_unit := NULLIF(btrim(COALESCE(v_elem->>'unit', '')), '');
    v_qty := (v_elem->>'contract_qty')::numeric;
    v_rate := (v_elem->>'unit_rate_sar')::numeric;

    IF v_boq_line_uid IS NULL OR v_desc IS NULL OR v_unit IS NULL
       OR v_qty IS NULL OR v_qty <= 0 OR v_rate IS NULL OR v_rate < 0 THEN
      RAISE EXCEPTION 'INVALID_CONTRACT_LINE: بيانات بند العقد غير صالحة' USING ERRCODE = '22023';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.boq_items AS b
      WHERE b.project_id = p_project_id AND b.line_uid = v_boq_line_uid
    ) THEN
      RAISE EXCEPTION 'PROJECT_MISMATCH: بند جدول الكميات (boq_line_uid) لا ينتمي لنفس المشروع' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.subcontractor_contract_lines (
      contract_id, boq_line_uid, description, unit, contract_qty, unit_rate_sar
    ) VALUES (
      v_contract.id, v_boq_line_uid, v_desc, v_unit, v_qty, v_rate
    );

    v_total := v_total + round(v_qty * v_rate, 2);
  END LOOP;

  UPDATE public.subcontractor_contracts
  SET contract_value_sar = v_total
  WHERE id = v_contract.id
  RETURNING * INTO v_contract;

  PERFORM app_private.write_audit_log(
    'subcontractor_contracts', v_contract.id, 'subcontractor_contract_created',
    v_actor.actor_id, v_actor.actor_role, NULL, to_jsonb(v_contract), NULL
  );

  RETURN to_jsonb(v_contract);
END;
$$;

REVOKE ALL ON FUNCTION public.create_subcontractor_contract(uuid, text, text, text, numeric, numeric, numeric, jsonb, date, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_subcontractor_contract(uuid, text, text, text, numeric, numeric, numeric, jsonb, date, text, uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 2. RPC: public.update_subcontractor_contract_draft
--    Updates header fields and BOQ-linked lines ONLY when status = 'draft'.
--    Recalculates contract_value_sar and logs to audit_logs.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_subcontractor_contract_draft(
  p_contract_id uuid,
  p_expected_status text,
  p_subcontractor_name text,
  p_subcontractor_vat_no text,
  p_trade_specialty text,
  p_advance_pct numeric,
  p_retention_pct numeric,
  p_vat_pct numeric,
  p_lines jsonb,
  p_cutoff_date date DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_subcontractor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.subcontractor_contracts%ROWTYPE;
  v_new public.subcontractor_contracts%ROWTYPE;
  v_sub public.subcontractors%ROWTYPE;
  v_name text := NULLIF(btrim(COALESCE(p_subcontractor_name, '')), '');
  v_vat_no text := NULLIF(btrim(COALESCE(p_subcontractor_vat_no, '')), '');
  v_vat_pct numeric(5,2) := COALESCE(p_vat_pct, 0);
  v_adv_pct numeric(5,2) := COALESCE(p_advance_pct, 0);
  v_ret_pct numeric(5,2) := COALESCE(p_retention_pct, 0);
  v_elem jsonb;
  v_boq_line_uid uuid;
  v_desc text;
  v_unit text;
  v_qty numeric(14,4);
  v_rate numeric(14,4);
  v_total numeric(14,2) := 0;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  IF p_contract_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_CONTRACT_INPUT: معرف العقد مطلوب' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old
  FROM public.subcontractor_contracts
  WHERE id = p_contract_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: عقد مقاول الباطن غير موجود' USING ERRCODE = 'P0002';
  END IF;

  IF p_expected_status IS NOT NULL AND v_old.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة العقد من مستخدم أو نافذة أخرى' USING ERRCODE = '40001';
  END IF;

  IF v_old.status <> 'draft' THEN
    RAISE EXCEPTION 'CONTRACT_NOT_DRAFT: لا يمكن تعديل بيانات أو بنود العقد إلا في حالة المسودة (draft)'
      USING ERRCODE = '23514';
  END IF;

  IF v_old.opening_status = 'approved' THEN
    RAISE EXCEPTION 'OPENING_BALANCE_LOCKED: الأرصدة الافتتاحية معتمدة ومقفلة ولا يمكن استبدال بنود العقد'
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (SELECT 1 FROM public.subcontractor_ipcs WHERE contract_id = p_contract_id) THEN
    RAISE EXCEPTION 'CONTRACT_HAS_IPCS: لا يمكن تعديل بنود مسودة العقد لوجود مستخلصات مرتبطة بها'
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (SELECT 1 FROM public.subcontract_variations WHERE contract_id = p_contract_id) THEN
    RAISE EXCEPTION 'CONTRACT_HAS_VARIATIONS: لا يمكن تعديل بنود مسودة العقد لوجود أوامر تغيير مرتبطة بها'
      USING ERRCODE = '23514';
  END IF;

  IF p_subcontractor_id IS NOT NULL THEN
    SELECT * INTO v_sub
    FROM public.subcontractors
    WHERE id = p_subcontractor_id
    FOR SHARE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'SUBCONTRACTOR_NOT_FOUND: المقاول المحدد في الدليل غير موجود'
        USING ERRCODE = 'P0002';
    END IF;

    IF NOT v_sub.is_active THEN
      RAISE EXCEPTION 'SUBCONTRACTOR_INACTIVE: لا يمكن ربط العقد بمقاول غير نشط'
        USING ERRCODE = '23514';
    END IF;

    IF v_name IS NULL THEN
      v_name := v_sub.name_ar;
    END IF;

    IF v_vat_no IS NULL AND v_sub.vat_number IS NOT NULL THEN
      v_vat_no := NULLIF(btrim(v_sub.vat_number), '');
    END IF;
  END IF;

  IF v_name IS NULL THEN
    RAISE EXCEPTION 'INVALID_CONTRACT_INPUT: اسم مقاول الباطن مطلوب' USING ERRCODE = '22023';
  END IF;

  IF v_adv_pct < 0 OR v_adv_pct > 50 OR v_ret_pct < 0 OR v_ret_pct > 20 THEN
    RAISE EXCEPTION 'INVALID_PERCENTAGE: نسب الدفعة المقدمة أو ضمان الأعمال خارج النطاق' USING ERRCODE = '23514';
  END IF;

  IF v_vat_pct NOT IN (0, 15) THEN
    RAISE EXCEPTION 'INVALID_VAT_PCT: نسبة الضريبة يجب أن تكون 0 أو 15' USING ERRCODE = '23514';
  END IF;

  IF v_vat_no IS NULL AND v_vat_pct <> 0 THEN
    RAISE EXCEPTION 'VAT_REQUIRES_REGISTRATION: لا يمكن تطبيق ضريبة 15%% لمقاول غير مسجل ضريبياً' USING ERRCODE = '23514';
  END IF;

  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'EMPTY_CONTRACT_LINES: يجب أن يحتوي العقد على بند واحد على الأقل' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.subcontractor_contract_lines
  WHERE contract_id = p_contract_id;

  FOR v_elem IN SELECT elem FROM jsonb_array_elements(p_lines) AS elem LOOP
    v_boq_line_uid := NULLIF(btrim(COALESCE(v_elem->>'boq_line_uid', '')), '')::uuid;
    v_desc := NULLIF(btrim(COALESCE(v_elem->>'description', '')), '');
    v_unit := NULLIF(btrim(COALESCE(v_elem->>'unit', '')), '');
    v_qty := (v_elem->>'contract_qty')::numeric;
    v_rate := (v_elem->>'unit_rate_sar')::numeric;

    IF v_boq_line_uid IS NULL OR v_desc IS NULL OR v_unit IS NULL
       OR v_qty IS NULL OR v_qty <= 0 OR v_rate IS NULL OR v_rate < 0 THEN
      RAISE EXCEPTION 'INVALID_CONTRACT_LINE: بيانات بند العقد غير صالحة' USING ERRCODE = '22023';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.boq_items AS b
      WHERE b.project_id = v_old.project_id AND b.line_uid = v_boq_line_uid
    ) THEN
      RAISE EXCEPTION 'PROJECT_MISMATCH: بند جدول الكميات (boq_line_uid) لا ينتمي لنفس المشروع' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.subcontractor_contract_lines (
      contract_id, boq_line_uid, description, unit, contract_qty, unit_rate_sar
    ) VALUES (
      p_contract_id, v_boq_line_uid, v_desc, v_unit, v_qty, v_rate
    );

    v_total := v_total + round(v_qty * v_rate, 2);
  END LOOP;

  UPDATE public.subcontractor_contracts
  SET
    subcontractor_id = p_subcontractor_id,
    subcontractor_name = v_name,
    subcontractor_vat_no = v_vat_no,
    trade_specialty = NULLIF(btrim(COALESCE(p_trade_specialty, '')), ''),
    advance_pct = v_adv_pct,
    retention_pct = v_ret_pct,
    vat_pct = v_vat_pct,
    cutoff_date = p_cutoff_date,
    notes = NULLIF(btrim(COALESCE(p_notes, '')), ''),
    contract_value_sar = v_total
  WHERE id = p_contract_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'subcontractor_contracts',
    v_new.id,
    'subcontractor_contract_draft_updated',
    v_actor.actor_id,
    v_actor.actor_role,
    to_jsonb(v_old),
    to_jsonb(v_new),
    NULL
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.update_subcontractor_contract_draft(uuid, text, text, text, text, numeric, numeric, numeric, jsonb, date, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_subcontractor_contract_draft(uuid, text, text, text, text, numeric, numeric, numeric, jsonb, date, text, uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. RPC: public.cancel_or_delete_subcontractor_contract_draft
--    Hard-deletes a draft subcontract ONLY when it has zero IPCs, advances,
--    variations, retention releases, or guarantees. Audited before delete.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cancel_or_delete_subcontractor_contract_draft(
  p_contract_id uuid,
  p_expected_status text DEFAULT 'draft',
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.subcontractor_contracts%ROWTYPE;
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  IF p_contract_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_CONTRACT_INPUT: معرف العقد مطلوب' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old
  FROM public.subcontractor_contracts
  WHERE id = p_contract_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: عقد مقاول الباطن غير موجود' USING ERRCODE = 'P0002';
  END IF;

  IF p_expected_status IS NOT NULL AND v_old.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة العقد من مستخدم أو نافذة أخرى' USING ERRCODE = '40001';
  END IF;

  IF v_old.status <> 'draft' THEN
    RAISE EXCEPTION 'CONTRACT_NOT_DRAFT: لا يمكن حذف عقد الباطن إلا في حالة المسودة (draft)'
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (SELECT 1 FROM public.subcontractor_ipcs WHERE contract_id = p_contract_id) THEN
    RAISE EXCEPTION 'CONTRACT_HAS_IPCS: لا يمكن حذف المسودة لوجود مستخلصات (IPC) مرتبطة بها'
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (SELECT 1 FROM public.subcontractor_advances WHERE contract_id = p_contract_id) THEN
    RAISE EXCEPTION 'CONTRACT_HAS_ADVANCES: لا يمكن حذف المسودة لوجود دفعات مقدمة مرتبطة بها'
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (SELECT 1 FROM public.subcontract_variations WHERE contract_id = p_contract_id) THEN
    RAISE EXCEPTION 'CONTRACT_HAS_VARIATIONS: لا يمكن حذف المسودة لوجود أوامر تغيير (SVO) مرتبطة بها'
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (SELECT 1 FROM public.subcontractor_retention_releases WHERE contract_id = p_contract_id) THEN
    RAISE EXCEPTION 'CONTRACT_HAS_RETENTION_RELEASES: لا يمكن حذف المسودة لوجود عمليات إفراج ضمان مرتبطة بها'
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (SELECT 1 FROM public.project_guarantees_insurances WHERE subcontract_id = p_contract_id) THEN
    RAISE EXCEPTION 'CONTRACT_HAS_GUARANTEES: لا يمكن حذف المسودة لوجود ضمانات بنكية أو تأمينات مرتبطة بها'
      USING ERRCODE = '23514';
  END IF;

  PERFORM app_private.write_audit_log(
    'subcontractor_contracts',
    v_old.id,
    'subcontractor_contract_draft_deleted',
    v_actor.actor_id,
    v_actor.actor_role,
    to_jsonb(v_old),
    NULL,
    v_reason
  );

  DELETE FROM public.subcontractor_contract_lines
  WHERE contract_id = p_contract_id;

  DELETE FROM public.subcontractor_contracts
  WHERE id = p_contract_id;

  RETURN jsonb_build_object(
    'deleted', true,
    'id', v_old.id,
    'contract_no', v_old.contract_no
  );
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_or_delete_subcontractor_contract_draft(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_or_delete_subcontractor_contract_draft(uuid, text, text) TO authenticated;

COMMIT;
