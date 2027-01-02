-- ============================================================================
-- Migration: 20261230000027_subcontractor_performance_and_pricing.sql
-- Project:   Construction Orbits (كونستراكشن أوربتس)
-- Phase:     Phase 1B — Subcontractor Evaluation, Classification & Price Comparison
--
-- Notes:
--   - Strictly additive & reversible. Never edits earlier migrations.
--   - Extends public.subcontractors with classification columns and RPC.
--   - Guards create_subcontractor_contract & submit_subcontractor_contract
--     against blacklisted subcontractors (admin override with explicit reason).
--   - Adds public.subcontractor_evaluations with DB-computed overall_score and
--     maker-checker RPC lifecycle (draft -> submitted -> approved / rejected).
--   - Adds public.subcontractor_quotes with audited RPCs.
--   - Adds security_invoker views:
--       * public.v_subcontractor_scorecard
--       * public.v_subcontractor_price_history
--   - Zero site_engineer access on evaluations, quotes, scorecard, price history.
--
-- See:
--   - supabase/rollbacks/20261230000027_subcontractor_performance_and_pricing_rollback.sql
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Subcontractor Classification Columns & RPC
-- ----------------------------------------------------------------------------
ALTER TABLE public.subcontractors
  ADD COLUMN IF NOT EXISTS classification_status text NOT NULL DEFAULT 'approved'
    CHECK (classification_status IN ('preferred', 'approved', 'watch', 'blacklisted')),
  ADD COLUMN IF NOT EXISTS classification_notes text NULL
    CHECK (classification_notes IS NULL OR char_length(classification_notes) <= 2000),
  ADD COLUMN IF NOT EXISTS classification_updated_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS classification_updated_by uuid NULL;

CREATE INDEX IF NOT EXISTS idx_subcontractors_classification_status
  ON public.subcontractors (classification_status);

CREATE OR REPLACE FUNCTION public.update_subcontractor_classification(
  p_subcontractor_id uuid,
  p_classification_status text,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_status text := lower(btrim(COALESCE(p_classification_status, '')));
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

  IF v_status NOT IN ('preferred', 'approved', 'watch', 'blacklisted') THEN
    RAISE EXCEPTION 'INVALID_CLASSIFICATION_STATUS: تصنيف المقاول غير صالح'
      USING ERRCODE = '22023';
  END IF;

  IF v_status = 'blacklisted' AND v_notes IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED: يجب ذكر السبب عند إيقاف المقاول أو وضعه في القائمة السوداء'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old
  FROM public.subcontractors
  WHERE id = p_subcontractor_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SUBCONTRACTOR_NOT_FOUND: المقاول غير موجود'
      USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.subcontractors
  SET
    classification_status = v_status,
    classification_notes = v_notes,
    classification_updated_at = now(),
    classification_updated_by = v_actor.actor_id,
    updated_by = v_actor.actor_id
  WHERE id = p_subcontractor_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'subcontractors',
    v_new.id,
    'subcontractor_classification_updated',
    v_actor.actor_id,
    v_actor.actor_role,
    jsonb_build_object(
      'classification_status', v_old.classification_status,
      'classification_notes', v_old.classification_notes
    ),
    jsonb_build_object(
      'classification_status', v_new.classification_status,
      'classification_notes', v_new.classification_notes
    ),
    v_notes
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.update_subcontractor_classification(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_subcontractor_classification(uuid, text, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 2. Blacklist Check in create_subcontractor_contract & submit_subcontractor_contract
--    (Admin override allowed ONLY with an explicit reason logged to audit_logs)
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.create_subcontractor_contract(
  uuid, text, text, text, numeric, numeric, numeric, jsonb, date, text, uuid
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
  p_subcontractor_id uuid DEFAULT NULL,
  p_blacklist_override_reason text DEFAULT NULL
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
  v_override_reason text := NULLIF(btrim(COALESCE(p_blacklist_override_reason, '')), '');
  v_blacklist_overridden boolean := false;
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

    IF v_sub.classification_status = 'blacklisted' THEN
      IF v_actor.actor_role <> 'admin' OR v_override_reason IS NULL THEN
        RAISE EXCEPTION 'SUBCONTRACTOR_BLACKLISTED: لا يمكن التعاقد مع مقاول موقوف (القائمة السوداء). يتطلب التجاوز صلاحية مدير النظام مع سبب صريح.'
          USING ERRCODE = '23514';
      END IF;
      v_blacklist_overridden := true;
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

  IF v_blacklist_overridden THEN
    PERFORM app_private.write_audit_log(
      'subcontractor_contracts', v_contract.id, 'subcontractor_blacklist_override',
      v_actor.actor_id, v_actor.actor_role,
      jsonb_build_object('subcontractor_id', v_sub.id, 'classification_status', v_sub.classification_status),
      jsonb_build_object('contract_no', v_contract.contract_no, 'override_stage', 'create'),
      v_override_reason
    );
  END IF;

  RETURN to_jsonb(v_contract);
END;
$$;

REVOKE ALL ON FUNCTION public.create_subcontractor_contract(uuid, text, text, text, numeric, numeric, numeric, jsonb, date, text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_subcontractor_contract(uuid, text, text, text, numeric, numeric, numeric, jsonb, date, text, uuid, text) TO authenticated;

DROP FUNCTION IF EXISTS public.submit_subcontractor_contract(uuid, text);

CREATE OR REPLACE FUNCTION public.submit_subcontractor_contract(
  p_contract_id uuid,
  p_expected_status text,
  p_blacklist_override_reason text DEFAULT NULL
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
  v_override_reason text := NULLIF(btrim(COALESCE(p_blacklist_override_reason, '')), '');
  v_blacklist_overridden boolean := false;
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

  IF v_old.subcontractor_id IS NOT NULL THEN
    SELECT * INTO v_sub
    FROM public.subcontractors
    WHERE id = v_old.subcontractor_id
    FOR SHARE;

    IF FOUND AND v_sub.classification_status = 'blacklisted' THEN
      IF v_actor.actor_role <> 'admin' OR v_override_reason IS NULL THEN
        RAISE EXCEPTION 'SUBCONTRACTOR_BLACKLISTED: لا يمكن إرسال عقد لمقاول موقوف (القائمة السوداء). يتطلب التجاوز صلاحية مدير النظام مع سبب صريح.'
          USING ERRCODE = '23514';
      END IF;
      v_blacklist_overridden := true;
    END IF;
  END IF;

  UPDATE public.subcontractor_contracts
  SET status = 'submitted', submitted_by = v_actor.actor_id
  WHERE id = p_contract_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'subcontractor_contracts', v_new.id, 'subcontractor_contract_submitted',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), NULL
  );

  IF v_blacklist_overridden THEN
    PERFORM app_private.write_audit_log(
      'subcontractor_contracts', v_new.id, 'subcontractor_blacklist_override',
      v_actor.actor_id, v_actor.actor_role,
      jsonb_build_object('subcontractor_id', v_sub.id, 'classification_status', v_sub.classification_status),
      jsonb_build_object('contract_no', v_new.contract_no, 'override_stage', 'submit'),
      v_override_reason
    );
  END IF;

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.submit_subcontractor_contract(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_subcontractor_contract(uuid, text, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. Table: public.subcontractor_evaluations
--    DB computes overall_score as the exact average of the 5 criteria (1..5).
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.subcontractor_evaluations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subcontractor_id uuid NOT NULL REFERENCES public.subcontractors(id) ON DELETE RESTRICT,
  project_id uuid NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  contract_id uuid NULL REFERENCES public.subcontractor_contracts(id) ON DELETE RESTRICT,
  period_type text NOT NULL CHECK (period_type IN ('per_project', 'quarterly', 'annual', 'ad_hoc')),
  period_start date NOT NULL,
  period_end date NOT NULL CHECK (period_end >= period_start),
  quality_score integer NOT NULL CHECK (quality_score BETWEEN 1 AND 5),
  schedule_score integer NOT NULL CHECK (schedule_score BETWEEN 1 AND 5),
  hse_score integer NOT NULL CHECK (hse_score BETWEEN 1 AND 5),
  cooperation_score integer NOT NULL CHECK (cooperation_score BETWEEN 1 AND 5),
  billing_accuracy_score integer NOT NULL CHECK (billing_accuracy_score BETWEEN 1 AND 5),
  overall_score numeric(4,2) GENERATED ALWAYS AS (
    round(
      (
        quality_score
        + schedule_score
        + hse_score
        + cooperation_score
        + billing_accuracy_score
      )::numeric / 5.0,
      2
    )
  ) STORED,
  strengths text NULL CHECK (strengths IS NULL OR char_length(strengths) <= 2000),
  weaknesses text NULL CHECK (weaknesses IS NULL OR char_length(weaknesses) <= 2000),
  notes text NULL CHECK (notes IS NULL OR char_length(notes) <= 2000),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'approved', 'rejected')),
  rejection_reason text NULL CHECK (rejection_reason IS NULL OR char_length(rejection_reason) <= 1000),
  created_by uuid NOT NULL,
  submitted_by uuid NULL,
  approved_by uuid NULL,
  approved_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_subcontractor_evaluations_sub_status
  ON public.subcontractor_evaluations (subcontractor_id, status, period_end DESC);

CREATE INDEX IF NOT EXISTS idx_subcontractor_evaluations_project
  ON public.subcontractor_evaluations (project_id)
  WHERE project_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_subcontractor_evaluations_updated_at ON public.subcontractor_evaluations;
CREATE TRIGGER trg_subcontractor_evaluations_updated_at
  BEFORE UPDATE ON public.subcontractor_evaluations
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_set_updated_at();

ALTER TABLE public.subcontractor_evaluations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.subcontractor_evaluations FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.subcontractor_evaluations FROM authenticated;
GRANT SELECT ON TABLE public.subcontractor_evaluations TO authenticated;

DROP POLICY IF EXISTS coc_subcontractor_evaluations_select ON public.subcontractor_evaluations;
CREATE POLICY coc_subcontractor_evaluations_select
  ON public.subcontractor_evaluations
  FOR SELECT
  TO authenticated
  USING (app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement']));

-- RPC: create_subcontractor_evaluation
CREATE OR REPLACE FUNCTION public.create_subcontractor_evaluation(
  p_subcontractor_id uuid,
  p_project_id uuid DEFAULT NULL,
  p_contract_id uuid DEFAULT NULL,
  p_period_type text DEFAULT 'per_project',
  p_period_start date DEFAULT NULL,
  p_period_end date DEFAULT NULL,
  p_quality_score integer DEFAULT NULL,
  p_schedule_score integer DEFAULT NULL,
  p_hse_score integer DEFAULT NULL,
  p_cooperation_score integer DEFAULT NULL,
  p_billing_accuracy_score integer DEFAULT NULL,
  p_strengths text DEFAULT NULL,
  p_weaknesses text DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_contract public.subcontractor_contracts%ROWTYPE;
  v_row public.subcontractor_evaluations%ROWTYPE;
  v_period_type text := lower(btrim(COALESCE(p_period_type, '')));
  v_project_id uuid := p_project_id;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office', 'finance']);

  IF p_subcontractor_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_EVALUATION_INPUT: معرف المقاول مطلوب' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.subcontractors WHERE id = p_subcontractor_id) THEN
    RAISE EXCEPTION 'SUBCONTRACTOR_NOT_FOUND: المقاول غير موجود' USING ERRCODE = 'P0002';
  END IF;

  IF p_contract_id IS NOT NULL THEN
    SELECT * INTO v_contract FROM public.subcontractor_contracts WHERE id = p_contract_id FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: عقد الباطن غير موجود' USING ERRCODE = 'P0002';
    END IF;
    IF v_contract.subcontractor_id IS NOT NULL AND v_contract.subcontractor_id <> p_subcontractor_id THEN
      RAISE EXCEPTION 'PROJECT_MISMATCH: العقد المحدد لا يخص هذا المقاول' USING ERRCODE = '22023';
    END IF;
    IF v_project_id IS NULL THEN
      v_project_id := v_contract.project_id;
    ELSIF v_project_id <> v_contract.project_id THEN
      RAISE EXCEPTION 'PROJECT_MISMATCH: المشروع المحدد لا يطابق مشروع العقد' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF v_period_type NOT IN ('per_project', 'quarterly', 'annual', 'ad_hoc') THEN
    RAISE EXCEPTION 'INVALID_EVALUATION_INPUT: نوع فترة التقييم غير صالح' USING ERRCODE = '22023';
  END IF;

  IF p_period_start IS NULL OR p_period_end IS NULL OR p_period_end < p_period_start THEN
    RAISE EXCEPTION 'INVALID_DATES: تواريخ فترة التقييم غير صالحة' USING ERRCODE = '22023';
  END IF;

  IF p_quality_score IS NULL OR p_quality_score NOT BETWEEN 1 AND 5
     OR p_schedule_score IS NULL OR p_schedule_score NOT BETWEEN 1 AND 5
     OR p_hse_score IS NULL OR p_hse_score NOT BETWEEN 1 AND 5
     OR p_cooperation_score IS NULL OR p_cooperation_score NOT BETWEEN 1 AND 5
     OR p_billing_accuracy_score IS NULL OR p_billing_accuracy_score NOT BETWEEN 1 AND 5 THEN
    RAISE EXCEPTION 'INVALID_EVALUATION_SCORE: يجب أن تكون جميع معايير التقييم أعداداً صحيحة من 1 إلى 5' USING ERRCODE = '23514';
  END IF;

  INSERT INTO public.subcontractor_evaluations (
    subcontractor_id, project_id, contract_id,
    period_type, period_start, period_end,
    quality_score, schedule_score, hse_score, cooperation_score, billing_accuracy_score,
    strengths, weaknesses, notes, status, created_by
  ) VALUES (
    p_subcontractor_id, v_project_id, p_contract_id,
    v_period_type, p_period_start, p_period_end,
    p_quality_score, p_schedule_score, p_hse_score, p_cooperation_score, p_billing_accuracy_score,
    NULLIF(btrim(COALESCE(p_strengths, '')), ''),
    NULLIF(btrim(COALESCE(p_weaknesses, '')), ''),
    NULLIF(btrim(COALESCE(p_notes, '')), ''),
    'draft',
    v_actor.actor_id
  )
  RETURNING * INTO v_row;

  PERFORM app_private.write_audit_log(
    'subcontractor_evaluations', v_row.id, 'subcontractor_evaluation_created',
    v_actor.actor_id, v_actor.actor_role, NULL, to_jsonb(v_row), NULL
  );

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.create_subcontractor_evaluation(uuid, uuid, uuid, text, date, date, integer, integer, integer, integer, integer, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_subcontractor_evaluation(uuid, uuid, uuid, text, date, date, integer, integer, integer, integer, integer, text, text, text) TO authenticated;

-- RPC: update_subcontractor_evaluation_draft
CREATE OR REPLACE FUNCTION public.update_subcontractor_evaluation_draft(
  p_evaluation_id uuid,
  p_expected_status text,
  p_project_id uuid DEFAULT NULL,
  p_contract_id uuid DEFAULT NULL,
  p_period_type text DEFAULT 'per_project',
  p_period_start date DEFAULT NULL,
  p_period_end date DEFAULT NULL,
  p_quality_score integer DEFAULT NULL,
  p_schedule_score integer DEFAULT NULL,
  p_hse_score integer DEFAULT NULL,
  p_cooperation_score integer DEFAULT NULL,
  p_billing_accuracy_score integer DEFAULT NULL,
  p_strengths text DEFAULT NULL,
  p_weaknesses text DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.subcontractor_evaluations%ROWTYPE;
  v_new public.subcontractor_evaluations%ROWTYPE;
  v_contract public.subcontractor_contracts%ROWTYPE;
  v_period_type text := lower(btrim(COALESCE(p_period_type, '')));
  v_project_id uuid := p_project_id;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office', 'finance']);

  SELECT * INTO v_old FROM public.subcontractor_evaluations WHERE id = p_evaluation_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: تقييم المقاول غير موجود' USING ERRCODE = 'P0002';
  END IF;
  IF p_expected_status IS NOT NULL AND v_old.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة التقييم من مستخدم آخر' USING ERRCODE = '40001';
  END IF;
  IF v_old.status <> 'draft' THEN
    RAISE EXCEPTION 'EVALUATION_NOT_DRAFT: لا يمكن تعديل التقييم إلا في حالة المسودة (draft)' USING ERRCODE = '23514';
  END IF;

  IF p_contract_id IS NOT NULL THEN
    SELECT * INTO v_contract FROM public.subcontractor_contracts WHERE id = p_contract_id FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: عقد الباطن غير موجود' USING ERRCODE = 'P0002';
    END IF;
    IF v_contract.subcontractor_id IS NOT NULL AND v_contract.subcontractor_id <> v_old.subcontractor_id THEN
      RAISE EXCEPTION 'PROJECT_MISMATCH: العقد المحدد لا يخص هذا المقاول' USING ERRCODE = '22023';
    END IF;
    IF v_project_id IS NULL THEN
      v_project_id := v_contract.project_id;
    ELSIF v_project_id <> v_contract.project_id THEN
      RAISE EXCEPTION 'PROJECT_MISMATCH: المشروع المحدد لا يطابق مشروع العقد' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF v_period_type NOT IN ('per_project', 'quarterly', 'annual', 'ad_hoc') THEN
    RAISE EXCEPTION 'INVALID_EVALUATION_INPUT: نوع فترة التقييم غير صالح' USING ERRCODE = '22023';
  END IF;

  IF p_period_start IS NULL OR p_period_end IS NULL OR p_period_end < p_period_start THEN
    RAISE EXCEPTION 'INVALID_DATES: تواريخ فترة التقييم غير صالحة' USING ERRCODE = '22023';
  END IF;

  IF p_quality_score IS NULL OR p_quality_score NOT BETWEEN 1 AND 5
     OR p_schedule_score IS NULL OR p_schedule_score NOT BETWEEN 1 AND 5
     OR p_hse_score IS NULL OR p_hse_score NOT BETWEEN 1 AND 5
     OR p_cooperation_score IS NULL OR p_cooperation_score NOT BETWEEN 1 AND 5
     OR p_billing_accuracy_score IS NULL OR p_billing_accuracy_score NOT BETWEEN 1 AND 5 THEN
    RAISE EXCEPTION 'INVALID_EVALUATION_SCORE: يجب أن تكون جميع معايير التقييم أعداداً صحيحة من 1 إلى 5' USING ERRCODE = '23514';
  END IF;

  UPDATE public.subcontractor_evaluations
  SET
    project_id = v_project_id,
    contract_id = p_contract_id,
    period_type = v_period_type,
    period_start = p_period_start,
    period_end = p_period_end,
    quality_score = p_quality_score,
    schedule_score = p_schedule_score,
    hse_score = p_hse_score,
    cooperation_score = p_cooperation_score,
    billing_accuracy_score = p_billing_accuracy_score,
    strengths = NULLIF(btrim(COALESCE(p_strengths, '')), ''),
    weaknesses = NULLIF(btrim(COALESCE(p_weaknesses, '')), ''),
    notes = NULLIF(btrim(COALESCE(p_notes, '')), '')
  WHERE id = p_evaluation_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'subcontractor_evaluations', v_new.id, 'subcontractor_evaluation_draft_updated',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), NULL
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.update_subcontractor_evaluation_draft(uuid, text, uuid, uuid, text, date, date, integer, integer, integer, integer, integer, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_subcontractor_evaluation_draft(uuid, text, uuid, uuid, text, date, date, integer, integer, integer, integer, integer, text, text, text) TO authenticated;

-- RPC: delete_subcontractor_evaluation_draft
CREATE OR REPLACE FUNCTION public.delete_subcontractor_evaluation_draft(
  p_evaluation_id uuid,
  p_expected_status text DEFAULT 'draft'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.subcontractor_evaluations%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office', 'finance']);

  SELECT * INTO v_old FROM public.subcontractor_evaluations WHERE id = p_evaluation_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: تقييم المقاول غير موجود' USING ERRCODE = 'P0002';
  END IF;
  IF p_expected_status IS NOT NULL AND v_old.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة التقييم من مستخدم آخر' USING ERRCODE = '40001';
  END IF;
  IF v_old.status <> 'draft' THEN
    RAISE EXCEPTION 'EVALUATION_NOT_DRAFT: لا يمكن حذف التقييم إلا في حالة المسودة (draft)' USING ERRCODE = '23514';
  END IF;

  PERFORM app_private.write_audit_log(
    'subcontractor_evaluations', v_old.id, 'subcontractor_evaluation_draft_deleted',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), NULL, NULL
  );

  DELETE FROM public.subcontractor_evaluations WHERE id = p_evaluation_id;

  RETURN jsonb_build_object('deleted', true, 'id', v_old.id);
END;
$$;

REVOKE ALL ON FUNCTION public.delete_subcontractor_evaluation_draft(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_subcontractor_evaluation_draft(uuid, text) TO authenticated;

-- RPC: submit_subcontractor_evaluation
CREATE OR REPLACE FUNCTION public.submit_subcontractor_evaluation(
  p_evaluation_id uuid,
  p_expected_status text DEFAULT 'draft'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.subcontractor_evaluations%ROWTYPE;
  v_new public.subcontractor_evaluations%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office', 'finance']);

  SELECT * INTO v_old FROM public.subcontractor_evaluations WHERE id = p_evaluation_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: تقييم المقاول غير موجود' USING ERRCODE = 'P0002';
  END IF;
  IF p_expected_status IS NOT NULL AND v_old.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة التقييم من مستخدم آخر' USING ERRCODE = '40001';
  END IF;
  IF v_old.status <> 'draft' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن إرسال التقييم للاعتماد إلا من حالة draft' USING ERRCODE = '23514';
  END IF;

  UPDATE public.subcontractor_evaluations
  SET status = 'submitted', submitted_by = v_actor.actor_id
  WHERE id = p_evaluation_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'subcontractor_evaluations', v_new.id, 'subcontractor_evaluation_submitted',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), NULL
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.submit_subcontractor_evaluation(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_subcontractor_evaluation(uuid, text) TO authenticated;

-- RPC: approve_subcontractor_evaluation (maker-checker)
CREATE OR REPLACE FUNCTION public.approve_subcontractor_evaluation(
  p_evaluation_id uuid,
  p_expected_status text DEFAULT 'submitted'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.subcontractor_evaluations%ROWTYPE;
  v_new public.subcontractor_evaluations%ROWTYPE;
  v_admin_self boolean := false;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm']);

  SELECT * INTO v_old FROM public.subcontractor_evaluations WHERE id = p_evaluation_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: تقييم المقاول غير موجود' USING ERRCODE = 'P0002';
  END IF;
  IF p_expected_status IS NOT NULL AND v_old.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة التقييم من مستخدم آخر' USING ERRCODE = '40001';
  END IF;
  IF v_old.status <> 'submitted' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن اعتماد التقييم إلا من حالة submitted' USING ERRCODE = '23514';
  END IF;

  IF v_old.created_by = v_actor.actor_id OR v_old.submitted_by = v_actor.actor_id THEN
    IF v_actor.actor_role <> 'admin' THEN
      RAISE EXCEPTION 'SELF_APPROVAL_FORBIDDEN: لا يمكن لمنشئ أو مرسل التقييم اعتماده' USING ERRCODE = '42501';
    END IF;
    v_admin_self := true;
  END IF;

  UPDATE public.subcontractor_evaluations
  SET status = 'approved', approved_by = v_actor.actor_id, approved_at = now(), rejection_reason = NULL
  WHERE id = p_evaluation_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'subcontractor_evaluations', v_new.id, 'subcontractor_evaluation_approved',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old),
    to_jsonb(v_new) || jsonb_build_object('admin_self_approval', v_admin_self), NULL
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.approve_subcontractor_evaluation(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_subcontractor_evaluation(uuid, text) TO authenticated;

-- RPC: reject_subcontractor_evaluation
CREATE OR REPLACE FUNCTION public.reject_subcontractor_evaluation(
  p_evaluation_id uuid,
  p_expected_status text DEFAULT 'submitted',
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.subcontractor_evaluations%ROWTYPE;
  v_new public.subcontractor_evaluations%ROWTYPE;
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm']);

  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'REJECTION_REASON_REQUIRED: يجب ذكر سبب رفض التقييم' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old FROM public.subcontractor_evaluations WHERE id = p_evaluation_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: تقييم المقاول غير موجود' USING ERRCODE = 'P0002';
  END IF;
  IF p_expected_status IS NOT NULL AND v_old.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'STALE_STATE: تغيرت حالة التقييم من مستخدم آخر' USING ERRCODE = '40001';
  END IF;
  IF v_old.status <> 'submitted' THEN
    RAISE EXCEPTION 'INVALID_STATUS: لا يمكن رفض التقييم إلا من حالة submitted' USING ERRCODE = '23514';
  END IF;

  UPDATE public.subcontractor_evaluations
  SET status = 'rejected', rejection_reason = v_reason, approved_by = v_actor.actor_id, approved_at = now()
  WHERE id = p_evaluation_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'subcontractor_evaluations', v_new.id, 'subcontractor_evaluation_rejected',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), v_reason
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.reject_subcontractor_evaluation(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reject_subcontractor_evaluation(uuid, text, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 4. Table: public.subcontractor_quotes
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.subcontractor_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subcontractor_id uuid NOT NULL REFERENCES public.subcontractors(id) ON DELETE RESTRICT,
  project_id uuid NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  boq_item_id uuid NULL REFERENCES public.boq_items(id) ON DELETE RESTRICT,
  discipline text NOT NULL CHECK (char_length(btrim(discipline)) > 0 AND char_length(discipline) <= 120),
  item_description text NOT NULL CHECK (char_length(btrim(item_description)) > 0 AND char_length(item_description) <= 500),
  unit text NOT NULL CHECK (char_length(btrim(unit)) > 0 AND char_length(unit) <= 40),
  unit_rate_sar numeric(14,4) NOT NULL CHECK (unit_rate_sar > 0),
  quote_date date NOT NULL,
  valid_until date NULL CHECK (valid_until IS NULL OR valid_until >= quote_date),
  advance_pct numeric(5,2) NOT NULL DEFAULT 0 CHECK (advance_pct >= 0 AND advance_pct <= 50),
  retention_pct numeric(5,2) NOT NULL DEFAULT 0 CHECK (retention_pct >= 0 AND retention_pct <= 20),
  payment_terms_days integer NULL CHECK (payment_terms_days IS NULL OR payment_terms_days >= 0),
  quote_ref text NULL CHECK (quote_ref IS NULL OR char_length(quote_ref) <= 80),
  notes text NULL CHECK (notes IS NULL OR char_length(notes) <= 2000),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'awarded', 'expired', 'archived')),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_subcontractor_quotes_sub_status
  ON public.subcontractor_quotes (subcontractor_id, status, quote_date DESC);

CREATE INDEX IF NOT EXISTS idx_subcontractor_quotes_discipline_unit
  ON public.subcontractor_quotes (discipline, unit);

DROP TRIGGER IF EXISTS trg_subcontractor_quotes_updated_at ON public.subcontractor_quotes;
CREATE TRIGGER trg_subcontractor_quotes_updated_at
  BEFORE UPDATE ON public.subcontractor_quotes
  FOR EACH ROW
  EXECUTE FUNCTION app_private.tg_set_updated_at();

ALTER TABLE public.subcontractor_quotes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.subcontractor_quotes FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.subcontractor_quotes FROM authenticated;
GRANT SELECT ON TABLE public.subcontractor_quotes TO authenticated;

DROP POLICY IF EXISTS coc_subcontractor_quotes_select ON public.subcontractor_quotes;
CREATE POLICY coc_subcontractor_quotes_select
  ON public.subcontractor_quotes
  FOR SELECT
  TO authenticated
  USING (app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement']));

-- RPC: create_subcontractor_quote
CREATE OR REPLACE FUNCTION public.create_subcontractor_quote(
  p_subcontractor_id uuid,
  p_discipline text,
  p_item_description text,
  p_unit text,
  p_unit_rate_sar numeric,
  p_quote_date date,
  p_project_id uuid DEFAULT NULL,
  p_boq_item_id uuid DEFAULT NULL,
  p_valid_until date DEFAULT NULL,
  p_advance_pct numeric DEFAULT 0,
  p_retention_pct numeric DEFAULT 0,
  p_payment_terms_days integer DEFAULT NULL,
  p_quote_ref text DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_status text DEFAULT 'active'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_discipline text := NULLIF(btrim(COALESCE(p_discipline, '')), '');
  v_desc text := NULLIF(btrim(COALESCE(p_item_description, '')), '');
  v_unit text := NULLIF(btrim(COALESCE(p_unit, '')), '');
  v_adv_pct numeric(5,2) := COALESCE(p_advance_pct, 0);
  v_ret_pct numeric(5,2) := COALESCE(p_retention_pct, 0);
  v_status text := lower(btrim(COALESCE(p_status, 'active')));
  v_row public.subcontractor_quotes%ROWTYPE;
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement']);

  IF p_subcontractor_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_QUOTE_INPUT: معرف المقاول مطلوب' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.subcontractors WHERE id = p_subcontractor_id) THEN
    RAISE EXCEPTION 'SUBCONTRACTOR_NOT_FOUND: المقاول غير موجود' USING ERRCODE = 'P0002';
  END IF;
  IF v_discipline IS NULL OR v_desc IS NULL OR v_unit IS NULL THEN
    RAISE EXCEPTION 'INVALID_QUOTE_INPUT: التخصص ووصف البند والوحدة حقول مطلوبة' USING ERRCODE = '22023';
  END IF;
  IF p_unit_rate_sar IS NULL OR p_unit_rate_sar <= 0 THEN
    RAISE EXCEPTION 'INVALID_UNIT_PRICE: فئة السعر (صافي قبل الضريبة) يجب أن تكون أكبر من صفر' USING ERRCODE = '23514';
  END IF;
  IF p_quote_date IS NULL THEN
    RAISE EXCEPTION 'INVALID_DATES: تاريخ عرض السعر مطلوب' USING ERRCODE = '22023';
  END IF;
  IF p_valid_until IS NOT NULL AND p_valid_until < p_quote_date THEN
    RAISE EXCEPTION 'INVALID_DATES: تاريخ انتهاء الصلاحية يجب أن يكون بعد أو يساوي تاريخ العرض' USING ERRCODE = '22023';
  END IF;
  IF v_adv_pct < 0 OR v_adv_pct > 50 OR v_ret_pct < 0 OR v_ret_pct > 20 THEN
    RAISE EXCEPTION 'INVALID_PERCENTAGE: نسب الدفعة المقدمة أو ضمان الأعمال خارج النطاق' USING ERRCODE = '23514';
  END IF;
  IF p_payment_terms_days IS NOT NULL AND p_payment_terms_days < 0 THEN
    RAISE EXCEPTION 'INVALID_QUOTE_INPUT: مدة السداد بالأيام لا يمكن أن تكون سالبة' USING ERRCODE = '23514';
  END IF;
  IF v_status NOT IN ('active', 'awarded', 'expired') THEN
    RAISE EXCEPTION 'INVALID_STATUS: حالة عرض السعر غير صالحة' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.subcontractor_quotes (
    subcontractor_id, project_id, boq_item_id,
    discipline, item_description, unit, unit_rate_sar,
    quote_date, valid_until, advance_pct, retention_pct,
    payment_terms_days, quote_ref, notes, status,
    created_by, updated_by
  ) VALUES (
    p_subcontractor_id, p_project_id, p_boq_item_id,
    v_discipline, v_desc, v_unit, p_unit_rate_sar,
    p_quote_date, p_valid_until, v_adv_pct, v_ret_pct,
    p_payment_terms_days,
    NULLIF(btrim(COALESCE(p_quote_ref, '')), ''),
    NULLIF(btrim(COALESCE(p_notes, '')), ''),
    v_status,
    v_actor.actor_id, v_actor.actor_id
  )
  RETURNING * INTO v_row;

  PERFORM app_private.write_audit_log(
    'subcontractor_quotes', v_row.id, 'subcontractor_quote_created',
    v_actor.actor_id, v_actor.actor_role, NULL, to_jsonb(v_row), NULL
  );

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.create_subcontractor_quote(uuid, text, text, text, numeric, date, uuid, uuid, date, numeric, numeric, integer, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_subcontractor_quote(uuid, text, text, text, numeric, date, uuid, uuid, date, numeric, numeric, integer, text, text, text) TO authenticated;

-- RPC: update_subcontractor_quote
CREATE OR REPLACE FUNCTION public.update_subcontractor_quote(
  p_quote_id uuid,
  p_discipline text,
  p_item_description text,
  p_unit text,
  p_unit_rate_sar numeric,
  p_quote_date date,
  p_project_id uuid DEFAULT NULL,
  p_boq_item_id uuid DEFAULT NULL,
  p_valid_until date DEFAULT NULL,
  p_advance_pct numeric DEFAULT 0,
  p_retention_pct numeric DEFAULT 0,
  p_payment_terms_days integer DEFAULT NULL,
  p_quote_ref text DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_status text DEFAULT 'active'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.subcontractor_quotes%ROWTYPE;
  v_new public.subcontractor_quotes%ROWTYPE;
  v_discipline text := NULLIF(btrim(COALESCE(p_discipline, '')), '');
  v_desc text := NULLIF(btrim(COALESCE(p_item_description, '')), '');
  v_unit text := NULLIF(btrim(COALESCE(p_unit, '')), '');
  v_adv_pct numeric(5,2) := COALESCE(p_advance_pct, 0);
  v_ret_pct numeric(5,2) := COALESCE(p_retention_pct, 0);
  v_status text := lower(btrim(COALESCE(p_status, 'active')));
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement']);

  SELECT * INTO v_old FROM public.subcontractor_quotes WHERE id = p_quote_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: عرض السعر غير موجود' USING ERRCODE = 'P0002';
  END IF;
  IF v_old.status = 'archived' THEN
    RAISE EXCEPTION 'QUOTE_ARCHIVED: لا يمكن تعديل عرض سعر مؤرشف' USING ERRCODE = '23514';
  END IF;
  IF v_discipline IS NULL OR v_desc IS NULL OR v_unit IS NULL THEN
    RAISE EXCEPTION 'INVALID_QUOTE_INPUT: التخصص ووصف البند والوحدة حقول مطلوبة' USING ERRCODE = '22023';
  END IF;
  IF p_unit_rate_sar IS NULL OR p_unit_rate_sar <= 0 THEN
    RAISE EXCEPTION 'INVALID_UNIT_PRICE: فئة السعر (صافي قبل الضريبة) يجب أن تكون أكبر من صفر' USING ERRCODE = '23514';
  END IF;
  IF p_quote_date IS NULL THEN
    RAISE EXCEPTION 'INVALID_DATES: تاريخ عرض السعر مطلوب' USING ERRCODE = '22023';
  END IF;
  IF p_valid_until IS NOT NULL AND p_valid_until < p_quote_date THEN
    RAISE EXCEPTION 'INVALID_DATES: تاريخ انتهاء الصلاحية يجب أن يكون بعد أو يساوي تاريخ العرض' USING ERRCODE = '22023';
  END IF;
  IF v_adv_pct < 0 OR v_adv_pct > 50 OR v_ret_pct < 0 OR v_ret_pct > 20 THEN
    RAISE EXCEPTION 'INVALID_PERCENTAGE: نسب الدفعة المقدمة أو ضمان الأعمال خارج النطاق' USING ERRCODE = '23514';
  END IF;
  IF p_payment_terms_days IS NOT NULL AND p_payment_terms_days < 0 THEN
    RAISE EXCEPTION 'INVALID_QUOTE_INPUT: مدة السداد بالأيام لا يمكن أن تكون سالبة' USING ERRCODE = '23514';
  END IF;
  IF v_status NOT IN ('active', 'awarded', 'expired') THEN
    RAISE EXCEPTION 'INVALID_STATUS: حالة عرض السعر غير صالحة' USING ERRCODE = '22023';
  END IF;

  UPDATE public.subcontractor_quotes
  SET
    project_id = p_project_id,
    boq_item_id = p_boq_item_id,
    discipline = v_discipline,
    item_description = v_desc,
    unit = v_unit,
    unit_rate_sar = p_unit_rate_sar,
    quote_date = p_quote_date,
    valid_until = p_valid_until,
    advance_pct = v_adv_pct,
    retention_pct = v_ret_pct,
    payment_terms_days = p_payment_terms_days,
    quote_ref = NULLIF(btrim(COALESCE(p_quote_ref, '')), ''),
    notes = NULLIF(btrim(COALESCE(p_notes, '')), ''),
    status = v_status,
    updated_by = v_actor.actor_id
  WHERE id = p_quote_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'subcontractor_quotes', v_new.id, 'subcontractor_quote_updated',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), NULL
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.update_subcontractor_quote(uuid, text, text, text, numeric, date, uuid, uuid, date, numeric, numeric, integer, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_subcontractor_quote(uuid, text, text, text, numeric, date, uuid, uuid, date, numeric, numeric, integer, text, text, text) TO authenticated;

-- RPC: archive_subcontractor_quote
CREATE OR REPLACE FUNCTION public.archive_subcontractor_quote(
  p_quote_id uuid,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor record;
  v_old public.subcontractor_quotes%ROWTYPE;
  v_new public.subcontractor_quotes%ROWTYPE;
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
BEGIN
  SELECT * INTO v_actor
  FROM app_private.require_actor_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement']);

  SELECT * INTO v_old FROM public.subcontractor_quotes WHERE id = p_quote_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: عرض السعر غير موجود' USING ERRCODE = 'P0002';
  END IF;
  IF v_old.status = 'archived' THEN
    RETURN to_jsonb(v_old);
  END IF;

  UPDATE public.subcontractor_quotes
  SET status = 'archived', updated_by = v_actor.actor_id
  WHERE id = p_quote_id
  RETURNING * INTO v_new;

  PERFORM app_private.write_audit_log(
    'subcontractor_quotes', v_new.id, 'subcontractor_quote_archived',
    v_actor.actor_id, v_actor.actor_role, to_jsonb(v_old), to_jsonb(v_new), v_reason
  );

  RETURN to_jsonb(v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.archive_subcontractor_quote(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.archive_subcontractor_quote(uuid, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. View: public.v_subcontractor_scorecard (security_invoker = true)
--    Aggregates ONLY approved evaluations and ONLY approved linked contracts.
--    svo_ratio_pct is NULL when original_contracts_value_sar = 0.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_subcontractor_scorecard
WITH (security_invoker = true) AS
SELECT
  s.id AS subcontractor_id,
  s.name_ar,
  s.name_en,
  s.is_active,
  s.classification_status,
  s.classification_notes,
  s.classification_updated_at,
  s.classification_updated_by,
  COALESCE(ev.approved_evaluation_count, 0)::integer AS approved_evaluation_count,
  ev.avg_overall_score,
  ev.avg_quality_score,
  ev.avg_schedule_score,
  ev.avg_hse_score,
  ev.avg_cooperation_score,
  ev.avg_billing_accuracy_score,
  COALESCE(ct.approved_contract_count, 0)::integer AS approved_contract_count,
  COALESCE(ct.distinct_project_count, 0)::integer AS distinct_project_count,
  COALESCE(ct.original_contracts_value_sar, 0)::numeric(14,2) AS original_contracts_value_sar,
  COALESCE(ct.approved_svo_value_sar, 0)::numeric(14,2) AS approved_svo_value_sar,
  CASE
    WHEN COALESCE(ct.original_contracts_value_sar, 0) = 0 THEN NULL::numeric(8,2)
    ELSE round((COALESCE(ct.approved_svo_value_sar, 0) / ct.original_contracts_value_sar) * 100.0, 2)::numeric(8,2)
  END AS svo_ratio_pct
FROM public.subcontractors AS s
LEFT JOIN LATERAL (
  SELECT
    COUNT(*) AS approved_evaluation_count,
    round(AVG(e.overall_score), 2)::numeric(4,2) AS avg_overall_score,
    round(AVG(e.quality_score), 2)::numeric(4,2) AS avg_quality_score,
    round(AVG(e.schedule_score), 2)::numeric(4,2) AS avg_schedule_score,
    round(AVG(e.hse_score), 2)::numeric(4,2) AS avg_hse_score,
    round(AVG(e.cooperation_score), 2)::numeric(4,2) AS avg_cooperation_score,
    round(AVG(e.billing_accuracy_score), 2)::numeric(4,2) AS avg_billing_accuracy_score
  FROM public.subcontractor_evaluations AS e
  WHERE e.subcontractor_id = s.id
    AND e.status = 'approved'
) AS ev ON true
LEFT JOIN LATERAL (
  SELECT
    COUNT(*) AS approved_contract_count,
    COUNT(DISTINCT c.project_id) AS distinct_project_count,
    COALESCE(SUM(c.contract_value_sar), 0)::numeric(14,2) AS original_contracts_value_sar,
    COALESCE(SUM(vo.vo_total), 0)::numeric(14,2) AS approved_svo_value_sar
  FROM public.subcontractor_contracts AS c
  LEFT JOIN LATERAL (
    SELECT COALESCE(SUM(v.amount_sar), 0)::numeric(14,2) AS vo_total
    FROM public.subcontract_variations AS v
    WHERE v.contract_id = c.id
      AND v.status = 'approved'
  ) AS vo ON true
  WHERE c.subcontractor_id = s.id
    AND c.status IN ('active', 'completed', 'terminated')
) AS ct ON true
WHERE app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement']);

ALTER VIEW public.v_subcontractor_scorecard SET (security_invoker = true);

REVOKE ALL ON public.v_subcontractor_scorecard FROM PUBLIC, anon;
GRANT SELECT ON public.v_subcontractor_scorecard TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 6. View: public.v_subcontractor_price_history (security_invoker = true)
--    UNION ALL of approved linked contract line rates & non-archived quotes.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_subcontractor_price_history
WITH (security_invoker = true) AS
SELECT
  'contract'::text AS source_type,
  scl.id AS source_id,
  c.subcontractor_id,
  COALESCE(s.name_ar, c.subcontractor_name) AS subcontractor_name,
  c.project_id,
  COALESCE(NULLIF(btrim(c.trade_specialty), ''), 'غير محدد') AS discipline,
  scl.description AS item_description,
  scl.unit,
  scl.unit_rate_sar::numeric(14,4) AS unit_rate_sar,
  COALESCE(c.approved_at::date, c.created_at::date) AS price_date,
  c.advance_pct,
  c.retention_pct,
  NULL::integer AS payment_terms_days,
  c.contract_no AS reference_no,
  c.status
FROM public.subcontractor_contract_lines AS scl
JOIN public.subcontractor_contracts AS c
  ON c.id = scl.contract_id
LEFT JOIN public.subcontractors AS s
  ON s.id = c.subcontractor_id
WHERE c.subcontractor_id IS NOT NULL
  AND c.status IN ('active', 'completed', 'terminated')
  AND app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement'])

UNION ALL

SELECT
  'quote'::text AS source_type,
  q.id AS source_id,
  q.subcontractor_id,
  s.name_ar AS subcontractor_name,
  q.project_id,
  q.discipline,
  q.item_description,
  q.unit,
  q.unit_rate_sar::numeric(14,4) AS unit_rate_sar,
  q.quote_date AS price_date,
  q.advance_pct,
  q.retention_pct,
  q.payment_terms_days,
  q.quote_ref AS reference_no,
  q.status
FROM public.subcontractor_quotes AS q
JOIN public.subcontractors AS s
  ON s.id = q.subcontractor_id
WHERE q.status <> 'archived'
  AND app_private.has_any_role(ARRAY['admin', 'pm', 'tech_office', 'finance', 'procurement']);

ALTER VIEW public.v_subcontractor_price_history SET (security_invoker = true);

REVOKE ALL ON public.v_subcontractor_price_history FROM PUBLIC, anon;
GRANT SELECT ON public.v_subcontractor_price_history TO authenticated, service_role;

COMMIT;
