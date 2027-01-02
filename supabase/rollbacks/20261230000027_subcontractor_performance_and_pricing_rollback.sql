-- ============================================================================
-- Rollback: 20261230000027_subcontractor_performance_and_pricing_rollback.sql
-- Reverts 20261230000027_subcontractor_performance_and_pricing.sql
-- ============================================================================

BEGIN;

DROP VIEW IF EXISTS public.v_subcontractor_price_history;
DROP VIEW IF EXISTS public.v_subcontractor_scorecard;

DROP FUNCTION IF EXISTS public.archive_subcontractor_quote(uuid, text);
DROP FUNCTION IF EXISTS public.update_subcontractor_quote(uuid, text, text, text, numeric, date, uuid, uuid, date, numeric, numeric, integer, text, text, text);
DROP FUNCTION IF EXISTS public.create_subcontractor_quote(uuid, text, text, text, numeric, date, uuid, uuid, date, numeric, numeric, integer, text, text, text);
DROP TABLE IF EXISTS public.subcontractor_quotes;

DROP FUNCTION IF EXISTS public.reject_subcontractor_evaluation(uuid, text, text);
DROP FUNCTION IF EXISTS public.approve_subcontractor_evaluation(uuid, text);
DROP FUNCTION IF EXISTS public.submit_subcontractor_evaluation(uuid, text);
DROP FUNCTION IF EXISTS public.delete_subcontractor_evaluation_draft(uuid, text);
DROP FUNCTION IF EXISTS public.update_subcontractor_evaluation_draft(uuid, text, uuid, uuid, text, date, date, integer, integer, integer, integer, integer, text, text, text);
DROP FUNCTION IF EXISTS public.create_subcontractor_evaluation(uuid, uuid, uuid, text, date, date, integer, integer, integer, integer, integer, text, text, text);
DROP TABLE IF EXISTS public.subcontractor_evaluations;

DROP FUNCTION IF EXISTS public.submit_subcontractor_contract(uuid, text, text);
CREATE OR REPLACE FUNCTION public.submit_subcontractor_contract(
  p_contract_id uuid,
  p_expected_status text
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
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office']);

  SELECT * INTO v_old FROM public.subcontractor_contracts WHERE id = p_contract_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: عقد الباطن غير موجود' USING ERRCODE = 'P0002';
  END IF;
  IF v_old.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة عقد الباطن' USING ERRCODE = '40001';
  END IF;
  IF v_old.status <> 'draft' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن إرسال العقد إلا من حالة draft' USING ERRCODE = '23514';
  END IF;

  UPDATE public.subcontractor_contracts
  SET status = 'submitted', submitted_by = v_actor.actor_id
  WHERE id = p_contract_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'subcontractor_contracts', v_new.id, 'subcontractor_contract_submitted',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), NULL
  );

  RETURN to_jsonb(v_new);
END;
$$;
REVOKE ALL ON FUNCTION public.submit_subcontractor_contract(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_subcontractor_contract(uuid, text) TO authenticated;

DROP FUNCTION IF EXISTS public.create_subcontractor_contract(uuid, text, text, text, numeric, numeric, numeric, jsonb, date, text, uuid, text);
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

DROP FUNCTION IF EXISTS public.update_subcontractor_classification(uuid, text, text);

DROP INDEX IF EXISTS idx_subcontractors_classification_status;
ALTER TABLE public.subcontractors
  DROP COLUMN IF EXISTS classification_updated_by,
  DROP COLUMN IF EXISTS classification_updated_at,
  DROP COLUMN IF EXISTS classification_notes,
  DROP COLUMN IF EXISTS classification_status;

COMMIT;
