-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0015: Hide Fee Credibook (soft-deactivate)
-- ============================================================================

UPDATE public.fee_sources
SET is_active = FALSE
WHERE code = 'FEE_CREDIBOOK';
