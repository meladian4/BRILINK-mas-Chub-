-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0010: Remove Fee Aisha (soft-deactivate) & generalize Fee Puput
--                 to dynamic logged-in admin/employee fee source
-- ============================================================================

UPDATE public.fee_sources
SET is_active = FALSE
WHERE code = 'FEE_AISHA';

UPDATE public.fee_sources
SET name = 'Fee Admin / Kasir',
    group_code = ''
WHERE code = 'FEE_PUPUT';
