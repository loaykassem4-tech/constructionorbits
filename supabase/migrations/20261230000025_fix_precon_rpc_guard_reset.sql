-- ============================================================================
-- Migration: 20261230000025_fix_precon_rpc_guard_reset.sql
-- Project:   Construction Orbits (كونستراكشن أوربتس)
-- Phase:     Phase 11C-DB Patch — Consume One-Shot RPC Guard Token in Trigger
--
-- Root Cause:
--   set_config('app.precon_rpc_op', ..., true) is transaction-local in PostgreSQL.
--   Without consuming/resetting the setting when tg_guard_precon_studies fires,
--   a subsequent direct UPDATE inside the same transaction could still see the
--   previous RPC's token.
--
-- Fix:
--   Consume (reset to '') app.precon_rpc_op inside app_private.tg_guard_precon_studies()
--   immediately before RETURN NEW so every sanctioned single-row RPC update uses
--   a strictly one-shot token.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION app_private.tg_guard_precon_studies()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_op text := COALESCE(current_setting('app.precon_rpc_op', true), '');
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'PRECON_DELETE_FORBIDDEN: لا يمكن حذف دراسة ما قبل التنفيذ'
      USING ERRCODE = '42501';
  END IF;

  -- Consume one-shot RPC token immediately so it can never leak to subsequent statements
  IF v_op <> '' THEN
    PERFORM set_config('app.precon_rpc_op', '', true);
  END IF;

  -- Status changes MUST happen through sanctioned RPCs
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF v_op NOT IN ('transition', 'approve', 'reopen', 'cancel', 'convert') THEN
      RAISE EXCEPTION 'DIRECT_STATUS_UPDATE_FORBIDDEN: تغيير حالة الدراسة مسموح عبر الإجراءات المعتمدة فقط'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.status = 'converted' AND v_op <> 'convert' THEN
      RAISE EXCEPTION 'CONVERT_RPC_ONLY: الحالة converted متاحة عبر إجراء التحويل فقط'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Freeze guard for review / approved / converted / cancelled
  IF OLD.status IN ('review', 'approved', 'converted', 'cancelled') THEN
    IF v_op IN ('transition', 'approve', 'reopen', 'cancel', 'convert') THEN
      RETURN NEW;
    END IF;

    -- Exception 1: extend_precon_validity (valid_until ONLY on approved with no bid_outcome)
    IF v_op = 'extend_validity'
       AND OLD.status = 'approved'
       AND OLD.bid_outcome IS NULL
       AND NEW.status = OLD.status
       AND NEW.bid_outcome IS NOT DISTINCT FROM OLD.bid_outcome
       AND NEW.subtotal_sar = OLD.subtotal_sar
       AND NEW.total_sar = OLD.total_sar
       AND NEW.project_name = OLD.project_name THEN
      RETURN NEW;
    END IF;

    -- Exception 2: record_precon_bid_outcome (bid_outcome columns ONLY)
    IF v_op = 'record_bid_outcome'
       AND NEW.status = OLD.status
       AND NEW.valid_until IS NOT DISTINCT FROM OLD.valid_until
       AND NEW.subtotal_sar = OLD.subtotal_sar
       AND NEW.total_sar = OLD.total_sar
       AND NEW.project_name = OLD.project_name THEN
      RETURN NEW;
    END IF;

    RAISE EXCEPTION 'STUDY_FROZEN: الدراسة مجمدة في الحالة (%) ولا يمكن تعديلها', OLD.status
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

COMMIT;
