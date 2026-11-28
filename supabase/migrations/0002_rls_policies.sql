-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0002: Row Level Security (RLS) Policies & Access Isolation
-- ============================================================================

-- Helper functions (SECURITY DEFINER to avoid recursive RLS lookups)
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.user_profiles WHERE id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION public.current_user_branch_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT branch_id FROM public.user_profiles WHERE id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION public.current_user_is_active()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((SELECT is_active FROM public.user_profiles WHERE id = auth.uid()), FALSE);
$$;

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_profiles
    WHERE id = auth.uid()
      AND role = 'SUPER_ADMIN'
      AND is_active = TRUE
  );
$$;

-- Enable RLS on ALL 30 tables
ALTER TABLE public.branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shift_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shift_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shift_handover ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operational_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.brilink_transaction_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.brilink_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.brilink_reversals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fee_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fee_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expense_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_units ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_unit_conversions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_purchase_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_price_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sale_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operational_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monthly_reports ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- 1. BRANCHES
-- ============================================================================
CREATE POLICY "branches_select" ON public.branches
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR (public.current_user_is_active() AND id = public.current_user_branch_id())
  );

CREATE POLICY "branches_super_admin_write" ON public.branches
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- ============================================================================
-- 2. USER PROFILES
-- ============================================================================
CREATE POLICY "user_profiles_select" ON public.user_profiles
  FOR SELECT TO authenticated
  USING (
    id = auth.uid()
    OR public.is_super_admin()
    OR (public.current_user_is_active() AND branch_id = public.current_user_branch_id())
  );

CREATE POLICY "user_profiles_super_admin_write" ON public.user_profiles
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- ============================================================================
-- 3. EMPLOYEE ASSIGNMENTS
-- ============================================================================
CREATE POLICY "employee_assignments_select" ON public.employee_assignments
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR (public.current_user_is_active() AND branch_id = public.current_user_branch_id())
  );

CREATE POLICY "employee_assignments_super_admin_write" ON public.employee_assignments
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- ============================================================================
-- SHARED REFERENCE TABLES (Read by all active users, Write by Super Admin only)
-- ============================================================================
CREATE POLICY "tx_types_select" ON public.brilink_transaction_types
  FOR SELECT TO authenticated USING (public.current_user_is_active());
CREATE POLICY "tx_types_admin_write" ON public.brilink_transaction_types
  FOR ALL TO authenticated USING (public.is_super_admin()) WITH CHECK (public.is_super_admin());

CREATE POLICY "fee_sources_select" ON public.fee_sources
  FOR SELECT TO authenticated USING (public.current_user_is_active());
CREATE POLICY "fee_sources_admin_write" ON public.fee_sources
  FOR ALL TO authenticated USING (public.is_super_admin()) WITH CHECK (public.is_super_admin());

CREATE POLICY "expense_categories_select" ON public.expense_categories
  FOR SELECT TO authenticated USING (public.current_user_is_active());
CREATE POLICY "expense_categories_admin_write" ON public.expense_categories
  FOR ALL TO authenticated USING (public.is_super_admin()) WITH CHECK (public.is_super_admin());

CREATE POLICY "product_categories_select" ON public.product_categories
  FOR SELECT TO authenticated USING (public.current_user_is_active());
CREATE POLICY "product_categories_admin_write" ON public.product_categories
  FOR ALL TO authenticated USING (public.is_super_admin()) WITH CHECK (public.is_super_admin());

CREATE POLICY "product_units_select" ON public.product_units
  FOR SELECT TO authenticated USING (public.current_user_is_active());
CREATE POLICY "product_units_admin_write" ON public.product_units
  FOR ALL TO authenticated USING (public.is_super_admin()) WITH CHECK (public.is_super_admin());

-- ============================================================================
-- BRANCH-SCOPED OPERATIONAL TABLES
-- SELECT: Super Admin OR active employee in the same branch
-- WRITES: Performed exclusively via validated SECURITY DEFINER RPCs
--         (prevents branch spoofing, price tampering, and edits/deletes)
-- ============================================================================
CREATE POLICY "shifts_select" ON public.shifts FOR SELECT TO authenticated
  USING (public.is_super_admin() OR (public.current_user_is_active() AND branch_id = public.current_user_branch_id()));

CREATE POLICY "shift_reports_select" ON public.shift_reports FOR SELECT TO authenticated
  USING (public.is_super_admin() OR (public.current_user_is_active() AND branch_id = public.current_user_branch_id()));

CREATE POLICY "shift_balances_select" ON public.shift_balances FOR SELECT TO authenticated
  USING (public.is_super_admin() OR (public.current_user_is_active() AND branch_id = public.current_user_branch_id()));

CREATE POLICY "shift_handover_select" ON public.shift_handover FOR SELECT TO authenticated
  USING (public.is_super_admin() OR (public.current_user_is_active() AND branch_id = public.current_user_branch_id()));

CREATE POLICY "operational_checks_select" ON public.operational_checks FOR SELECT TO authenticated
  USING (public.is_super_admin() OR (public.current_user_is_active() AND branch_id = public.current_user_branch_id()));

CREATE POLICY "brilink_transactions_select" ON public.brilink_transactions FOR SELECT TO authenticated
  USING (public.is_super_admin() OR (public.current_user_is_active() AND branch_id = public.current_user_branch_id()));

CREATE POLICY "brilink_reversals_select" ON public.brilink_reversals FOR SELECT TO authenticated
  USING (public.is_super_admin() OR (public.current_user_is_active() AND branch_id = public.current_user_branch_id()));

CREATE POLICY "fee_records_select" ON public.fee_records FOR SELECT TO authenticated
  USING (public.is_super_admin() OR (public.current_user_is_active() AND branch_id = public.current_user_branch_id()));

CREATE POLICY "expenses_select" ON public.expenses FOR SELECT TO authenticated
  USING (public.is_super_admin() OR (public.current_user_is_active() AND branch_id = public.current_user_branch_id()));

CREATE POLICY "products_select" ON public.products FOR SELECT TO authenticated
  USING (public.is_super_admin() OR (public.current_user_is_active() AND branch_id = public.current_user_branch_id()));

CREATE POLICY "product_unit_conversions_select" ON public.product_unit_conversions FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR (
      public.current_user_is_active()
      AND EXISTS (
        SELECT 1 FROM public.products p
        WHERE p.id = product_unit_conversions.product_id
          AND p.branch_id = public.current_user_branch_id()
      )
    )
  );

CREATE POLICY "inventory_balances_select" ON public.inventory_balances FOR SELECT TO authenticated
  USING (public.is_super_admin() OR (public.current_user_is_active() AND branch_id = public.current_user_branch_id()));

CREATE POLICY "inventory_purchases_select" ON public.inventory_purchases FOR SELECT TO authenticated
  USING (public.is_super_admin() OR (public.current_user_is_active() AND branch_id = public.current_user_branch_id()));

CREATE POLICY "inventory_purchase_items_select" ON public.inventory_purchase_items FOR SELECT TO authenticated
  USING (public.is_super_admin() OR (public.current_user_is_active() AND branch_id = public.current_user_branch_id()));

CREATE POLICY "inventory_movements_select" ON public.inventory_movements FOR SELECT TO authenticated
  USING (public.is_super_admin() OR (public.current_user_is_active() AND branch_id = public.current_user_branch_id()));

-- PRODUCT PRICES: Employees can view their branch's prices; ONLY Super Admin can write
CREATE POLICY "product_prices_select" ON public.product_prices FOR SELECT TO authenticated
  USING (public.is_super_admin() OR (public.current_user_is_active() AND branch_id = public.current_user_branch_id()));

CREATE POLICY "product_price_history_select" ON public.product_price_history FOR SELECT TO authenticated
  USING (public.is_super_admin() OR (public.current_user_is_active() AND branch_id = public.current_user_branch_id()));

CREATE POLICY "sales_select" ON public.sales FOR SELECT TO authenticated
  USING (public.is_super_admin() OR (public.current_user_is_active() AND branch_id = public.current_user_branch_id()));

CREATE POLICY "sale_items_select" ON public.sale_items FOR SELECT TO authenticated
  USING (public.is_super_admin() OR (public.current_user_is_active() AND branch_id = public.current_user_branch_id()));

-- OPERATIONAL NOTIFICATIONS: Super Admin only
CREATE POLICY "notifications_super_admin_select" ON public.operational_notifications
  FOR SELECT TO authenticated USING (public.is_super_admin());

CREATE POLICY "notifications_super_admin_update" ON public.operational_notifications
  FOR UPDATE TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- AUDIT LOGS: Super Admin sees all; employees see their own branch's audit logs
CREATE POLICY "audit_logs_select" ON public.audit_logs FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR (public.current_user_is_active() AND branch_id = public.current_user_branch_id())
  );

-- MONTHLY REPORTS: Super Admin sees all; employees see their own branch
CREATE POLICY "monthly_reports_select" ON public.monthly_reports FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR (public.current_user_is_active() AND branch_id = public.current_user_branch_id())
  );
