-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0006: Explicit Role Grants for Authenticated Users (RLS-Enforced)
-- ============================================================================

GRANT USAGE ON SCHEMA public TO authenticated;

-- Read access to all tables (strictly filtered by RLS policies)
GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;

-- Write access ONLY to Super Admin configuration tables (strictly enforced by RLS is_super_admin())
-- Immutable financial tables intentionally receive NO direct INSERT/UPDATE/DELETE grants;
-- all financial writes must pass through validated SECURITY DEFINER RPCs.
GRANT INSERT, UPDATE, DELETE ON
  public.branches,
  public.user_profiles,
  public.employee_assignments,
  public.brilink_transaction_types,
  public.fee_sources,
  public.expense_categories,
  public.product_categories,
  public.product_units,
  public.operational_notifications
TO authenticated;

-- Allow authenticated users to execute RPC functions
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO authenticated;
