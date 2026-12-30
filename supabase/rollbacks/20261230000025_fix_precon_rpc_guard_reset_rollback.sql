-- ============================================================================
-- Rollback: 20261230000025_fix_precon_rpc_guard_reset_rollback.sql
-- No-op metadata rollback (reverting a security guard hardening is not recommended;
-- full rollback is handled by 20261230000024_preconstruction_studio_rollback.sql).
-- ============================================================================

SELECT 'Patch 000025 only tightens tg_guard_precon_studies; use 000024 rollback to remove 11C-DB.' AS note;
