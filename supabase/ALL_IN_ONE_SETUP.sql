-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0001: Core Normalized PostgreSQL Schema (30 Tables)
-- Timezone: Asia/Jakarta (UTC+7) | Currency: Integer IDR (BIGINT)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Helper: current Jakarta date
CREATE OR REPLACE FUNCTION public.jakarta_today()
RETURNS DATE
LANGUAGE sql
STABLE
AS $$
  SELECT (NOW() AT TIME ZONE 'Asia/Jakarta')::DATE;
$$;

-- ============================================================================
-- 1. BRANCHES
-- ============================================================================
CREATE TABLE public.branches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  address TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  allow_negative_stock BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 2. USER PROFILES (17 individual accounts: 1 Super Admin + 16 Employees)
-- ============================================================================
CREATE TABLE public.user_profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  username TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('SUPER_ADMIN', 'EMPLOYEE')),
  branch_id UUID REFERENCES public.branches(id) ON DELETE RESTRICT,
  default_shift TEXT CHECK (default_shift IN ('MORNING', 'AFTERNOON')),
  phone TEXT DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_role_branch CHECK (
    (role = 'SUPER_ADMIN' AND branch_id IS NULL) OR
    (role = 'EMPLOYEE' AND branch_id IS NOT NULL)
  )
);

CREATE INDEX idx_user_profiles_branch ON public.user_profiles(branch_id);
CREATE INDEX idx_user_profiles_role ON public.user_profiles(role);

-- ============================================================================
-- 3. EMPLOYEE ASSIGNMENTS
-- ============================================================================
CREATE TABLE public.employee_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE CASCADE,
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  shift_type TEXT NOT NULL CHECK (shift_type IN ('MORNING', 'AFTERNOON')),
  effective_from DATE NOT NULL DEFAULT public.jakarta_today(),
  effective_to DATE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_employee_assignments_user ON public.employee_assignments(user_id);
CREATE INDEX idx_employee_assignments_branch ON public.employee_assignments(branch_id);

-- ============================================================================
-- 4. SHIFTS
-- ============================================================================
CREATE TABLE public.shifts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  employee_id UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  shift_date DATE NOT NULL DEFAULT public.jakarta_today(),
  shift_type TEXT NOT NULL CHECK (shift_type IN ('MORNING', 'AFTERNOON')),
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED', 'HANDED_OVER')),
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ,
  opening_notes TEXT DEFAULT '',
  closing_notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Only one OPEN shift per branch at a time
CREATE UNIQUE INDEX uq_shifts_branch_open ON public.shifts(branch_id) WHERE status = 'OPEN';
CREATE INDEX idx_shifts_branch_date ON public.shifts(branch_id, shift_date DESC);
CREATE INDEX idx_shifts_employee ON public.shifts(employee_id, opened_at DESC);

-- ============================================================================
-- 5. SHIFT REPORTS
-- ============================================================================
CREATE TABLE public.shift_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shift_id UUID NOT NULL UNIQUE REFERENCES public.shifts(id) ON DELETE RESTRICT,
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  employee_id UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  report_date DATE NOT NULL,
  opening_total_balance BIGINT NOT NULL DEFAULT 0,
  expected_closing_balance BIGINT NOT NULL DEFAULT 0,
  actual_closing_balance BIGINT NOT NULL DEFAULT 0,
  discrepancy_amount BIGINT NOT NULL DEFAULT 0,
  discrepancy_reason TEXT DEFAULT '',
  surplus_shortage BIGINT NOT NULL DEFAULT 0,
  total_reported_balance BIGINT NOT NULL DEFAULT 0,
  total_brilink_tx_count INTEGER NOT NULL DEFAULT 0,
  total_brilink_nominal BIGINT NOT NULL DEFAULT 0,
  total_brilink_net_fee BIGINT NOT NULL DEFAULT 0,
  total_product_sales BIGINT NOT NULL DEFAULT 0,
  total_expenses BIGINT NOT NULL DEFAULT 0,
  total_cash_purchases BIGINT NOT NULL DEFAULT 0,
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_shift_reports_branch_date ON public.shift_reports(branch_id, report_date DESC);

-- ============================================================================
-- 6. SHIFT BALANCES (OPENING & CLOSING SNAPSHOTS)
-- ============================================================================
CREATE TABLE public.shift_balances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shift_id UUID NOT NULL REFERENCES public.shifts(id) ON DELETE RESTRICT,
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  employee_id UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  snapshot_type TEXT NOT NULL CHECK (snapshot_type IN ('OPENING', 'CLOSING')),
  atm_puput BIGINT NOT NULL DEFAULT 0,
  cash BIGINT NOT NULL DEFAULT 0,
  amanah_bklpk BIGINT NOT NULL DEFAULT 0,
  total_balance BIGINT GENERATED ALWAYS AS (atm_puput + cash + amanah_bklpk) STORED,
  surplus_shortage BIGINT NOT NULL DEFAULT 0,
  total_reported_balance BIGINT GENERATED ALWAYS AS (atm_puput + cash + amanah_bklpk + surplus_shortage) STORED,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (shift_id, snapshot_type)
);

CREATE INDEX idx_shift_balances_branch_time ON public.shift_balances(branch_id, recorded_at DESC);

-- ============================================================================
-- 7. SHIFT HANDOVER (TWO-PERSON CONFIRMATION)
-- ============================================================================
CREATE TABLE public.shift_handover (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  outgoing_shift_id UUID NOT NULL UNIQUE REFERENCES public.shifts(id) ON DELETE RESTRICT,
  outgoing_employee_id UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  incoming_employee_id UUID REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  incoming_shift_id UUID REFERENCES public.shifts(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'CONFIRMED')),
  handed_atm_puput BIGINT NOT NULL DEFAULT 0,
  handed_cash BIGINT NOT NULL DEFAULT 0,
  handed_amanah_bklpk BIGINT NOT NULL DEFAULT 0,
  handed_total_balance BIGINT GENERATED ALWAYS AS (handed_atm_puput + handed_cash + handed_amanah_bklpk) STORED,
  received_atm_puput BIGINT,
  received_cash BIGINT,
  received_amanah_bklpk BIGINT,
  received_total_balance BIGINT GENERATED ALWAYS AS (
    COALESCE(received_atm_puput, 0) + COALESCE(received_cash, 0) + COALESCE(received_amanah_bklpk, 0)
  ) STORED,
  discrepancy_amount BIGINT NOT NULL DEFAULT 0,
  discrepancy_reason TEXT DEFAULT '',
  handed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  confirmed_at TIMESTAMPTZ,
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_shift_handover_branch_status ON public.shift_handover(branch_id, status, handed_at DESC);

-- ============================================================================
-- 8. OPERATIONAL CHECKS
-- ============================================================================
CREATE TABLE public.operational_checks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shift_id UUID NOT NULL UNIQUE REFERENCES public.shifts(id) ON DELETE RESTRICT,
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  employee_id UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  edc_status TEXT NOT NULL DEFAULT 'NORMAL' CHECK (edc_status IN ('NORMAL', 'PROBLEM')),
  edc_notes TEXT DEFAULT '',
  cctv_status TEXT NOT NULL DEFAULT 'NORMAL' CHECK (cctv_status IN ('NORMAL', 'PROBLEM')),
  cctv_notes TEXT DEFAULT '',
  flip_status TEXT NOT NULL DEFAULT 'NORMAL' CHECK (flip_status IN ('NORMAL', 'PROBLEM')),
  flip_notes TEXT DEFAULT '',
  environment_status TEXT NOT NULL DEFAULT 'NORMAL' CHECK (environment_status IN ('NORMAL', 'PROBLEM')),
  environment_notes TEXT DEFAULT '',
  checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_operational_checks_branch ON public.operational_checks(branch_id, checked_at DESC);

-- ============================================================================
-- 9. BRILINK TRANSACTION TYPES (CONFIGURABLE)
-- ============================================================================
CREATE TABLE public.brilink_transaction_types (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('CASH_OUT', 'TRANSFER', 'CASH_IN', 'BILL_PAYMENT', 'DIGITAL', 'OTHER')),
  flow_direction TEXT NOT NULL DEFAULT 'NEUTRAL' CHECK (flow_direction IN ('INFLOW', 'OUTFLOW', 'NEUTRAL')),
  default_customer_fee BIGINT NOT NULL DEFAULT 0 CHECK (default_customer_fee >= 0),
  default_external_fee BIGINT NOT NULL DEFAULT 0 CHECK (default_external_fee >= 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 10. BRILINK TRANSACTIONS (INDIVIDUAL, IMMUTABLE)
-- ============================================================================
CREATE TABLE public.brilink_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  shift_id UUID REFERENCES public.shifts(id) ON DELETE RESTRICT,
  employee_id UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  transaction_type_id UUID NOT NULL REFERENCES public.brilink_transaction_types(id) ON DELETE RESTRICT,
  reference_number TEXT DEFAULT '',
  nominal BIGINT NOT NULL CHECK (nominal >= 0),
  customer_fee BIGINT NOT NULL DEFAULT 0 CHECK (customer_fee >= 0),
  external_fee BIGINT NOT NULL DEFAULT 0 CHECK (external_fee >= 0),
  net_fee BIGINT NOT NULL DEFAULT 0,
  cash_in BIGINT NOT NULL DEFAULT 0 CHECK (cash_in >= 0),
  cash_out BIGINT NOT NULL DEFAULT 0 CHECK (cash_out >= 0),
  balance_delta BIGINT NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'CASH' CHECK (payment_method IN ('CASH', 'TRANSFER', 'MIXED')),
  status TEXT NOT NULL DEFAULT 'SUCCESS' CHECK (status IN ('SUCCESS', 'FAILED', 'REVERSAL')),
  failure_reason TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  idempotency_key TEXT NOT NULL UNIQUE,
  transaction_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  transaction_date DATE NOT NULL DEFAULT public.jakarta_today(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- High-volume indexes (~1,600 tx/day, ~48,000 tx/month)
CREATE INDEX idx_brilink_tx_branch_date ON public.brilink_transactions(branch_id, transaction_date DESC, transaction_at DESC);
CREATE INDEX idx_brilink_tx_shift ON public.brilink_transactions(shift_id);
CREATE INDEX idx_brilink_tx_status ON public.brilink_transactions(status, transaction_date DESC);
CREATE INDEX idx_brilink_tx_type ON public.brilink_transactions(transaction_type_id);
CREATE INDEX idx_brilink_tx_employee ON public.brilink_transactions(employee_id, transaction_date DESC);

-- ============================================================================
-- 11. BRILINK REVERSALS (IMMUTABLE LINK TO ORIGINAL TRANSACTION)
-- ============================================================================
CREATE TABLE public.brilink_reversals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  original_transaction_id UUID NOT NULL UNIQUE REFERENCES public.brilink_transactions(id) ON DELETE RESTRICT,
  reversal_transaction_id UUID NOT NULL UNIQUE REFERENCES public.brilink_transactions(id) ON DELETE RESTRICT,
  employee_id UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL CHECK (char_length(trim(reason)) > 0),
  reversed_net_fee BIGINT NOT NULL DEFAULT 0,
  reversed_balance_delta BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_brilink_reversals_branch ON public.brilink_reversals(branch_id, created_at DESC);

-- ============================================================================
-- 12. FEE SOURCES (INDEPENDENT TRACKING)
-- ============================================================================
CREATE TABLE public.fee_sources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  group_code TEXT DEFAULT '',
  financial_classification TEXT NOT NULL DEFAULT 'OPERATING_INCOME'
    CHECK (financial_classification IN ('OPERATING_INCOME', 'OTHER_INCOME', 'NON_INCOME')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 13. FEE RECORDS (IMMUTABLE)
-- ============================================================================
CREATE TABLE public.fee_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  shift_id UUID REFERENCES public.shifts(id) ON DELETE RESTRICT,
  employee_id UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  fee_source_id UUID NOT NULL REFERENCES public.fee_sources(id) ON DELETE RESTRICT,
  record_date DATE NOT NULL DEFAULT public.jakarta_today(),
  amount BIGINT NOT NULL,
  notes TEXT DEFAULT '',
  source_reference_type TEXT NOT NULL DEFAULT 'MANUAL' CHECK (source_reference_type IN ('SHIFT_REPORT', 'MANUAL', 'TRANSACTION')),
  source_reference_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_fee_records_branch_date ON public.fee_records(branch_id, record_date DESC);
CREATE INDEX idx_fee_records_source ON public.fee_records(fee_source_id, record_date DESC);

-- ============================================================================
-- 14. EXPENSE CATEGORIES
-- ============================================================================
CREATE TABLE public.expense_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 15. EXPENSES (OPERATIONAL ONLY — SEPARATE FROM INVENTORY PURCHASES)
-- ============================================================================
CREATE TABLE public.expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  shift_id UUID REFERENCES public.shifts(id) ON DELETE RESTRICT,
  employee_id UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  category_id UUID NOT NULL REFERENCES public.expense_categories(id) ON DELETE RESTRICT,
  expense_date DATE NOT NULL DEFAULT public.jakarta_today(),
  description TEXT NOT NULL CHECK (char_length(trim(description)) > 0),
  amount BIGINT NOT NULL CHECK (amount > 0),
  notes TEXT DEFAULT '',
  receipt_url TEXT DEFAULT '',
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_expenses_branch_date ON public.expenses(branch_id, expense_date DESC);
CREATE INDEX idx_expenses_shift ON public.expenses(shift_id);

-- ============================================================================
-- 16. PRODUCT CATEGORIES
-- ============================================================================
CREATE TABLE public.product_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  report_group TEXT NOT NULL DEFAULT 'OTHER' CHECK (report_group IN ('BEVERAGE', 'ACCESSORIES', 'OTHER')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 17. PRODUCT UNITS
-- ============================================================================
CREATE TABLE public.product_units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 18. PRODUCTS (BRANCH-ISOLATED)
-- ============================================================================
CREATE TABLE public.products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  category_id UUID NOT NULL REFERENCES public.product_categories(id) ON DELETE RESTRICT,
  sku TEXT DEFAULT '',
  name TEXT NOT NULL CHECK (char_length(trim(name)) > 0),
  description TEXT DEFAULT '',
  base_unit_id UUID NOT NULL REFERENCES public.product_units(id) ON DELETE RESTRICT,
  purchase_unit_id UUID NOT NULL REFERENCES public.product_units(id) ON DELETE RESTRICT,
  selling_unit_id UUID NOT NULL REFERENCES public.product_units(id) ON DELETE RESTRICT,
  min_stock_base INTEGER NOT NULL DEFAULT 0 CHECK (min_stock_base >= 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (branch_id, name)
);

CREATE INDEX idx_products_branch ON public.products(branch_id, is_active);

-- ============================================================================
-- 19. PRODUCT UNIT CONVERSIONS
-- ============================================================================
CREATE TABLE public.product_unit_conversions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  from_unit_id UUID NOT NULL REFERENCES public.product_units(id) ON DELETE RESTRICT,
  to_base_multiplier INTEGER NOT NULL CHECK (to_base_multiplier > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (product_id, from_unit_id)
);

-- ============================================================================
-- 20. INVENTORY BALANCES (CURRENT STOCK & MOVING WEIGHTED AVERAGE COST)
-- ============================================================================
CREATE TABLE public.inventory_balances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  product_id UUID NOT NULL UNIQUE REFERENCES public.products(id) ON DELETE RESTRICT,
  stock_base INTEGER NOT NULL DEFAULT 0,
  avg_cost_base BIGINT NOT NULL DEFAULT 0 CHECK (avg_cost_base >= 0),
  total_value BIGINT GENERATED ALWAYS AS (stock_base::BIGINT * avg_cost_base) STORED,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_inventory_balances_branch ON public.inventory_balances(branch_id);

-- ============================================================================
-- 21. INVENTORY PURCHASES (ASSET ACQUISITION, NOT OPERATING EXPENSE)
-- ============================================================================
CREATE TABLE public.inventory_purchases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  shift_id UUID REFERENCES public.shifts(id) ON DELETE RESTRICT,
  employee_id UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  supplier_name TEXT DEFAULT '',
  purchase_date DATE NOT NULL DEFAULT public.jakarta_today(),
  payment_source TEXT NOT NULL DEFAULT 'CASH' CHECK (payment_source IN ('CASH', 'NON_CASH')),
  total_amount BIGINT NOT NULL CHECK (total_amount >= 0),
  notes TEXT DEFAULT '',
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_inv_purchases_branch_date ON public.inventory_purchases(branch_id, purchase_date DESC);

-- ============================================================================
-- 22. INVENTORY PURCHASE ITEMS
-- ============================================================================
CREATE TABLE public.inventory_purchase_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id UUID NOT NULL REFERENCES public.inventory_purchases(id) ON DELETE RESTRICT,
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  unit_id UUID NOT NULL REFERENCES public.product_units(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  multiplier INTEGER NOT NULL CHECK (multiplier > 0),
  quantity_base INTEGER NOT NULL CHECK (quantity_base > 0),
  unit_price BIGINT NOT NULL CHECK (unit_price >= 0),
  subtotal BIGINT NOT NULL CHECK (subtotal >= 0),
  unit_cost_base BIGINT NOT NULL CHECK (unit_cost_base >= 0),
  previous_avg_cost_base BIGINT NOT NULL DEFAULT 0,
  new_avg_cost_base BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_inv_purchase_items_purchase ON public.inventory_purchase_items(purchase_id);
CREATE INDEX idx_inv_purchase_items_product ON public.inventory_purchase_items(product_id);

-- ============================================================================
-- 23. INVENTORY MOVEMENTS (IMMUTABLE STOCK LEDGER)
-- ============================================================================
CREATE TABLE public.inventory_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  employee_id UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  movement_type TEXT NOT NULL CHECK (movement_type IN ('PURCHASE', 'SALE', 'DAMAGE', 'LOSS', 'ADJUSTMENT')),
  quantity_base_delta INTEGER NOT NULL,
  stock_before INTEGER NOT NULL,
  stock_after INTEGER NOT NULL,
  unit_cost_base BIGINT NOT NULL DEFAULT 0,
  reference_table TEXT DEFAULT '',
  reference_id UUID,
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_inv_movements_branch_time ON public.inventory_movements(branch_id, created_at DESC);
CREATE INDEX idx_inv_movements_product ON public.inventory_movements(product_id, created_at DESC);

-- ============================================================================
-- 24. PRODUCT PRICES (SUPER ADMIN ONLY)
-- ============================================================================
CREATE TABLE public.product_prices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  product_id UUID NOT NULL UNIQUE REFERENCES public.products(id) ON DELETE RESTRICT,
  selling_price BIGINT NOT NULL CHECK (selling_price >= 0),
  updated_by UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_product_prices_branch ON public.product_prices(branch_id);

-- ============================================================================
-- 25. PRODUCT PRICE HISTORY (IMMUTABLE)
-- ============================================================================
CREATE TABLE public.product_price_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  old_price BIGINT,
  new_price BIGINT NOT NULL CHECK (new_price >= 0),
  changed_by UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  reason TEXT DEFAULT '',
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_price_history_product ON public.product_price_history(product_id, changed_at DESC);

-- ============================================================================
-- 26. SALES (RETAIL BEVERAGES & ACCESSORIES — IMMUTABLE)
-- ============================================================================
CREATE TABLE public.sales (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  shift_id UUID REFERENCES public.shifts(id) ON DELETE RESTRICT,
  employee_id UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  sale_date DATE NOT NULL DEFAULT public.jakarta_today(),
  total_amount BIGINT NOT NULL CHECK (total_amount >= 0),
  total_cogs BIGINT NOT NULL CHECK (total_cogs >= 0),
  total_gross_profit BIGINT NOT NULL,
  notes TEXT DEFAULT '',
  idempotency_key TEXT NOT NULL UNIQUE,
  sold_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_sales_branch_date ON public.sales(branch_id, sale_date DESC, sold_at DESC);
CREATE INDEX idx_sales_shift ON public.sales(shift_id);

-- ============================================================================
-- 27. SALE ITEMS (PRICE & COGS SNAPSHOTS)
-- ============================================================================
CREATE TABLE public.sale_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id UUID NOT NULL REFERENCES public.sales(id) ON DELETE RESTRICT,
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  category_group TEXT NOT NULL CHECK (category_group IN ('BEVERAGE', 'ACCESSORIES', 'OTHER')),
  unit_id UUID NOT NULL REFERENCES public.product_units(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  multiplier INTEGER NOT NULL CHECK (multiplier > 0),
  quantity_base INTEGER NOT NULL CHECK (quantity_base > 0),
  selling_price_snapshot BIGINT NOT NULL CHECK (selling_price_snapshot >= 0),
  avg_cost_snapshot BIGINT NOT NULL CHECK (avg_cost_snapshot >= 0),
  subtotal BIGINT NOT NULL CHECK (subtotal >= 0),
  cogs BIGINT NOT NULL CHECK (cogs >= 0),
  gross_profit BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_sale_items_sale ON public.sale_items(sale_id);
CREATE INDEX idx_sale_items_branch_group ON public.sale_items(branch_id, category_group, created_at DESC);

-- ============================================================================
-- 28. OPERATIONAL NOTIFICATIONS (STRICTLY DISCREPANCY & UNCONFIRMED HANDOVER)
-- ============================================================================
CREATE TABLE public.operational_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  notification_type TEXT NOT NULL CHECK (notification_type IN ('BALANCE_DISCREPANCY', 'UNCONFIRMED_HANDOVER')),
  severity TEXT NOT NULL DEFAULT 'WARNING' CHECK (severity IN ('WARNING', 'CRITICAL')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  reference_table TEXT DEFAULT '',
  reference_id UUID,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  is_resolved BOOLEAN NOT NULL DEFAULT FALSE,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_notifications_unread ON public.operational_notifications(is_resolved, is_read, created_at DESC);

-- ============================================================================
-- 29. AUDIT LOGS (IMMUTABLE)
-- ============================================================================
CREATE TABLE public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_table TEXT DEFAULT '',
  entity_id UUID,
  details JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_audit_logs_time ON public.audit_logs(created_at DESC);
CREATE INDEX idx_audit_logs_branch ON public.audit_logs(branch_id, created_at DESC);
CREATE INDEX idx_audit_logs_user ON public.audit_logs(user_id, created_at DESC);

-- ============================================================================
-- 30. MONTHLY REPORTS (NON-DESTRUCTIVE SNAPSHOTS)
-- ============================================================================
CREATE TABLE public.monthly_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  report_year INTEGER NOT NULL CHECK (report_year >= 2020),
  report_month INTEGER NOT NULL CHECK (report_month BETWEEN 1 AND 12),
  brilink_tx_count INTEGER NOT NULL DEFAULT 0,
  brilink_nominal BIGINT NOT NULL DEFAULT 0,
  brilink_net_fee BIGINT NOT NULL DEFAULT 0,
  fee_records_operating BIGINT NOT NULL DEFAULT 0,
  accessories_sales BIGINT NOT NULL DEFAULT 0,
  accessories_cogs BIGINT NOT NULL DEFAULT 0,
  accessories_gross_profit BIGINT NOT NULL DEFAULT 0,
  beverage_sales BIGINT NOT NULL DEFAULT 0,
  beverage_cogs BIGINT NOT NULL DEFAULT 0,
  beverage_gross_profit BIGINT NOT NULL DEFAULT 0,
  operational_expenses BIGINT NOT NULL DEFAULT 0,
  estimated_net_profit BIGINT NOT NULL DEFAULT 0,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (branch_id, report_year, report_month)
);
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
-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0003: Atomic Financial & Operational PostgreSQL RPCs
-- All financial math uses integer BIGINT IDR. Server derives branch_id & user_id.
-- ============================================================================

-- Internal audit logger
CREATE OR REPLACE FUNCTION public.internal_write_audit(
  p_user_id UUID,
  p_branch_id UUID,
  p_action TEXT,
  p_entity_table TEXT,
  p_entity_id UUID,
  p_details JSONB DEFAULT '{}'::JSONB
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.audit_logs (user_id, branch_id, action, entity_table, entity_id, details)
  VALUES (p_user_id, p_branch_id, p_action, p_entity_table, p_entity_id, COALESCE(p_details, '{}'::JSONB));
END;
$$;

-- Helper to get authenticated active employee context
CREATE OR REPLACE FUNCTION public.require_active_user(
  OUT v_user_id UUID,
  OUT v_role TEXT,
  OUT v_branch_id UUID
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_active BOOLEAN;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Autentikasi diperlukan.';
  END IF;

  SELECT role, branch_id, is_active
    INTO v_role, v_branch_id, v_active
  FROM public.user_profiles
  WHERE id = v_user_id;

  IF NOT FOUND OR v_active IS NOT TRUE THEN
    RAISE EXCEPTION 'Akun tidak aktif atau tidak ditemukan.';
  END IF;
END;
$$;

-- ============================================================================
-- 1. LOG AUTH EVENTS (LOGIN / LOGOUT)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_log_auth_event(
  p_action TEXT,
  p_details JSONB DEFAULT '{}'::JSONB
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_branch UUID;
BEGIN
  IF v_uid IS NULL THEN RETURN; END IF;
  IF p_action NOT IN ('LOGIN', 'LOGOUT', 'PASSWORD_CHANGED') THEN
    RAISE EXCEPTION 'Aksi audit tidak valid.';
  END IF;
  SELECT branch_id INTO v_branch FROM public.user_profiles WHERE id = v_uid;
  PERFORM public.internal_write_audit(v_uid, v_branch, p_action, 'user_profiles', v_uid, p_details);
END;
$$;

-- ============================================================================
-- 2. CREATE BRILINK TRANSACTION (INDIVIDUAL, IDEMPOTENT, IMMUTABLE)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_create_brilink_transaction(
  p_transaction_type_id UUID,
  p_nominal BIGINT,
  p_customer_fee BIGINT,
  p_external_fee BIGINT,
  p_cash_in BIGINT,
  p_cash_out BIGINT,
  p_payment_method TEXT,
  p_status TEXT,
  p_reference_number TEXT DEFAULT '',
  p_failure_reason TEXT DEFAULT '',
  p_notes TEXT DEFAULT '',
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_role TEXT;
  v_branch_id UUID;
  v_shift_id UUID;
  v_existing_id UUID;
  v_tx_id UUID;
  v_net_fee BIGINT;
  v_balance_delta BIGINT;
  v_tx_date DATE := public.jakarta_today();
  v_idem TEXT;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  IF v_role <> 'EMPLOYEE' OR v_branch_id IS NULL THEN
    RAISE EXCEPTION 'Hanya karyawan cabang yang dapat mencatat transaksi BRILink.';
  END IF;

  IF p_status NOT IN ('SUCCESS', 'FAILED') THEN
    RAISE EXCEPTION 'Status transaksi awal harus SUCCESS atau FAILED.';
  END IF;

  IF p_status = 'FAILED' AND char_length(trim(COALESCE(p_failure_reason, ''))) = 0 THEN
    RAISE EXCEPTION 'Alasan kegagalan wajib diisi untuk transaksi FAILED.';
  END IF;

  IF p_nominal < 0 OR p_customer_fee < 0 OR p_external_fee < 0 OR p_cash_in < 0 OR p_cash_out < 0 THEN
    RAISE EXCEPTION 'Nilai nominal, biaya, dan kas tidak boleh negatif.';
  END IF;

  v_idem := COALESCE(NULLIF(trim(p_idempotency_key), ''), gen_random_uuid()::TEXT);

  -- Idempotency check
  SELECT id INTO v_existing_id FROM public.brilink_transactions WHERE idempotency_key = v_idem;
  IF v_existing_id IS NOT NULL THEN
    RETURN jsonb_build_object('id', v_existing_id, 'duplicate', TRUE);
  END IF;

  -- Attach to active open shift if present
  SELECT id INTO v_shift_id
  FROM public.shifts
  WHERE branch_id = v_branch_id AND status = 'OPEN'
  LIMIT 1;

  IF p_status = 'SUCCESS' THEN
    v_net_fee := p_customer_fee - p_external_fee;
    v_balance_delta := p_cash_in - p_cash_out - p_external_fee;
  ELSE
    -- Failed transactions never count as income or balance movement
    v_net_fee := 0;
    v_balance_delta := 0;
  END IF;

  INSERT INTO public.brilink_transactions (
    branch_id, shift_id, employee_id, transaction_type_id, reference_number,
    nominal, customer_fee, external_fee, net_fee, cash_in, cash_out, balance_delta,
    payment_method, status, failure_reason, notes, idempotency_key, transaction_date
  ) VALUES (
    v_branch_id, v_shift_id, v_user_id, p_transaction_type_id, COALESCE(p_reference_number, ''),
    p_nominal, p_customer_fee, p_external_fee, v_net_fee, p_cash_in, p_cash_out, v_balance_delta,
    p_payment_method, p_status, COALESCE(p_failure_reason, ''), COALESCE(p_notes, ''), v_idem, v_tx_date
  )
  RETURNING id INTO v_tx_id;

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id,
    CASE WHEN p_status = 'FAILED' THEN 'BRILINK_TX_FAILED' ELSE 'BRILINK_TX_CREATED' END,
    'brilink_transactions', v_tx_id,
    jsonb_build_object(
      'nominal', p_nominal, 'customer_fee', p_customer_fee, 'external_fee', p_external_fee,
      'net_fee', v_net_fee, 'balance_delta', v_balance_delta, 'status', p_status
    )
  );

  RETURN jsonb_build_object('id', v_tx_id, 'duplicate', FALSE, 'net_fee', v_net_fee, 'balance_delta', v_balance_delta);
END;
$$;

-- ============================================================================
-- 3. REVERSE BRILINK TRANSACTION (PRESERVES ORIGINAL RECORD)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_reverse_brilink_transaction(
  p_original_tx_id UUID,
  p_reason TEXT,
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_role TEXT;
  v_branch_id UUID;
  v_orig RECORD;
  v_shift_id UUID;
  v_rev_tx_id UUID;
  v_idem TEXT;
  v_existing_id UUID;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  IF char_length(trim(COALESCE(p_reason, ''))) = 0 THEN
    RAISE EXCEPTION 'Alasan reversal wajib diisi.';
  END IF;

  v_idem := COALESCE(NULLIF(trim(p_idempotency_key), ''), gen_random_uuid()::TEXT);
  SELECT id INTO v_existing_id FROM public.brilink_transactions WHERE idempotency_key = v_idem;
  IF v_existing_id IS NOT NULL THEN
    RETURN jsonb_build_object('reversal_transaction_id', v_existing_id, 'duplicate', TRUE);
  END IF;

  SELECT * INTO v_orig
  FROM public.brilink_transactions
  WHERE id = p_original_tx_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaksi asli tidak ditemukan.';
  END IF;

  IF v_role <> 'SUPER_ADMIN' AND v_orig.branch_id <> v_branch_id THEN
    RAISE EXCEPTION 'Akses ditolak: transaksi bukan milik cabang Anda.';
  END IF;

  IF v_orig.status <> 'SUCCESS' THEN
    RAISE EXCEPTION 'Hanya transaksi berstatus SUCCESS yang dapat di-reversal.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.brilink_reversals WHERE original_transaction_id = p_original_tx_id) THEN
    RAISE EXCEPTION 'Transaksi ini sudah pernah di-reversal.';
  END IF;

  SELECT id INTO v_shift_id
  FROM public.shifts
  WHERE branch_id = v_orig.branch_id AND status = 'OPEN'
  LIMIT 1;

  -- Create immutable REVERSAL transaction negating original financial impact
  INSERT INTO public.brilink_transactions (
    branch_id, shift_id, employee_id, transaction_type_id, reference_number,
    nominal, customer_fee, external_fee, net_fee, cash_in, cash_out, balance_delta,
    payment_method, status, failure_reason, notes, idempotency_key, transaction_date
  ) VALUES (
    v_orig.branch_id, v_shift_id, v_user_id, v_orig.transaction_type_id, v_orig.reference_number,
    v_orig.nominal, v_orig.customer_fee, v_orig.external_fee, -v_orig.net_fee,
    v_orig.cash_out, v_orig.cash_in, -v_orig.balance_delta,
    v_orig.payment_method, 'REVERSAL', p_reason,
    'Reversal dari transaksi ' || v_orig.id::TEXT, v_idem, public.jakarta_today()
  )
  RETURNING id INTO v_rev_tx_id;

  INSERT INTO public.brilink_reversals (
    branch_id, original_transaction_id, reversal_transaction_id,
    employee_id, reason, reversed_net_fee, reversed_balance_delta
  ) VALUES (
    v_orig.branch_id, v_orig.id, v_rev_tx_id,
    v_user_id, p_reason, -v_orig.net_fee, -v_orig.balance_delta
  );

  PERFORM public.internal_write_audit(
    v_user_id, v_orig.branch_id, 'BRILINK_TX_REVERSAL', 'brilink_reversals', v_rev_tx_id,
    jsonb_build_object('original_transaction_id', v_orig.id, 'reason', p_reason, 'reversed_net_fee', -v_orig.net_fee)
  );

  RETURN jsonb_build_object('reversal_transaction_id', v_rev_tx_id, 'duplicate', FALSE);
END;
$$;

-- ============================================================================
-- 4. OPEN SHIFT
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_open_shift(
  p_shift_type TEXT,
  p_atm_puput BIGINT,
  p_cash BIGINT,
  p_amanah_bklpk BIGINT,
  p_notes TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_role TEXT;
  v_branch_id UUID;
  v_shift_id UUID;
  v_today DATE := public.jakarta_today();
  v_total BIGINT;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  IF v_role <> 'EMPLOYEE' OR v_branch_id IS NULL THEN
    RAISE EXCEPTION 'Hanya karyawan cabang yang dapat membuka shift.';
  END IF;

  IF p_shift_type NOT IN ('MORNING', 'AFTERNOON') THEN
    RAISE EXCEPTION 'Tipe shift tidak valid.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.shifts WHERE branch_id = v_branch_id AND status = 'OPEN') THEN
    RAISE EXCEPTION 'Masih ada shift yang sedang aktif (OPEN) di cabang ini. Tutup shift sebelumnya terlebih dahulu.';
  END IF;

  v_total := p_atm_puput + p_cash + p_amanah_bklpk;

  INSERT INTO public.shifts (branch_id, employee_id, shift_date, shift_type, status, opening_notes)
  VALUES (v_branch_id, v_user_id, v_today, p_shift_type, 'OPEN', COALESCE(p_notes, ''))
  RETURNING id INTO v_shift_id;

  INSERT INTO public.shift_balances (
    shift_id, branch_id, employee_id, snapshot_type, atm_puput, cash, amanah_bklpk, surplus_shortage
  ) VALUES (
    v_shift_id, v_branch_id, v_user_id, 'OPENING', p_atm_puput, p_cash, p_amanah_bklpk, 0
  );

  INSERT INTO public.shift_reports (
    shift_id, branch_id, employee_id, report_date, opening_total_balance, notes
  ) VALUES (
    v_shift_id, v_branch_id, v_user_id, v_today, v_total, COALESCE(p_notes, '')
  );

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id, 'SHIFT_OPENED', 'shifts', v_shift_id,
    jsonb_build_object('shift_type', p_shift_type, 'atm_puput', p_atm_puput, 'cash', p_cash, 'amanah_bklpk', p_amanah_bklpk, 'total_balance', v_total)
  );

  RETURN jsonb_build_object('shift_id', v_shift_id, 'opening_total_balance', v_total);
END;
$$;

-- ============================================================================
-- 5. LIVE SHIFT RECONCILIATION PREVIEW (SERVER-SIDE CALCULATION)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_get_shift_reconciliation(p_shift_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_role TEXT;
  v_branch_id UUID;
  v_shift RECORD;
  v_opening_total BIGINT := 0;
  v_tx_count INTEGER := 0;
  v_tx_nominal BIGINT := 0;
  v_tx_net_fee BIGINT := 0;
  v_tx_balance_delta BIGINT := 0;
  v_sales_total BIGINT := 0;
  v_expenses_total BIGINT := 0;
  v_cash_purchases_total BIGINT := 0;
  v_expected_closing BIGINT := 0;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  SELECT * INTO v_shift FROM public.shifts WHERE id = p_shift_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Shift tidak ditemukan.';
  END IF;

  IF v_role <> 'SUPER_ADMIN' AND v_shift.branch_id <> v_branch_id THEN
    RAISE EXCEPTION 'Akses ditolak.';
  END IF;

  SELECT COALESCE(total_balance, 0) INTO v_opening_total
  FROM public.shift_balances
  WHERE shift_id = p_shift_id AND snapshot_type = 'OPENING';

  SELECT
    COUNT(*) FILTER (WHERE status = 'SUCCESS'),
    COALESCE(SUM(nominal) FILTER (WHERE status = 'SUCCESS'), 0),
    COALESCE(SUM(net_fee) FILTER (WHERE status IN ('SUCCESS', 'REVERSAL')), 0),
    COALESCE(SUM(balance_delta) FILTER (WHERE status IN ('SUCCESS', 'REVERSAL')), 0)
  INTO v_tx_count, v_tx_nominal, v_tx_net_fee, v_tx_balance_delta
  FROM public.brilink_transactions
  WHERE shift_id = p_shift_id;

  SELECT COALESCE(SUM(total_amount), 0) INTO v_sales_total
  FROM public.sales
  WHERE shift_id = p_shift_id;

  SELECT COALESCE(SUM(amount), 0) INTO v_expenses_total
  FROM public.expenses
  WHERE shift_id = p_shift_id;

  SELECT COALESCE(SUM(total_amount), 0) INTO v_cash_purchases_total
  FROM public.inventory_purchases
  WHERE shift_id = p_shift_id AND payment_source = 'CASH';

  v_expected_closing := v_opening_total + v_tx_balance_delta + v_sales_total - v_expenses_total - v_cash_purchases_total;

  RETURN jsonb_build_object(
    'shift_id', p_shift_id,
    'opening_total_balance', v_opening_total,
    'total_brilink_tx_count', v_tx_count,
    'total_brilink_nominal', v_tx_nominal,
    'total_brilink_net_fee', v_tx_net_fee,
    'net_brilink_cash_flow', v_tx_balance_delta,
    'total_product_sales', v_sales_total,
    'total_expenses', v_expenses_total,
    'total_cash_purchases', v_cash_purchases_total,
    'expected_closing_balance', v_expected_closing
  );
END;
$$;

-- ============================================================================
-- 6. CLOSE SHIFT (RECONCILIATION, CHECKS, FEES, HANDOVER & NOTIFICATIONS)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_close_shift(
  p_shift_id UUID,
  p_atm_puput BIGINT,
  p_cash BIGINT,
  p_amanah_bklpk BIGINT,
  p_surplus_shortage BIGINT DEFAULT 0,
  p_discrepancy_reason TEXT DEFAULT '',
  p_edc_status TEXT DEFAULT 'NORMAL',
  p_edc_notes TEXT DEFAULT '',
  p_cctv_status TEXT DEFAULT 'NORMAL',
  p_cctv_notes TEXT DEFAULT '',
  p_flip_status TEXT DEFAULT 'NORMAL',
  p_flip_notes TEXT DEFAULT '',
  p_environment_status TEXT DEFAULT 'NORMAL',
  p_environment_notes TEXT DEFAULT '',
  p_fee_items JSONB DEFAULT '[]'::JSONB,
  p_notes TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_role TEXT;
  v_branch_id UUID;
  v_shift RECORD;
  v_branch_name TEXT;
  v_recon JSONB;
  v_opening_total BIGINT;
  v_expected_closing BIGINT;
  v_actual_total BIGINT;
  v_total_reported BIGINT;
  v_discrepancy BIGINT;
  v_handover_id UUID;
  v_fee_item JSONB;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  SELECT * INTO v_shift FROM public.shifts WHERE id = p_shift_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Shift tidak ditemukan.';
  END IF;

  IF v_role <> 'EMPLOYEE' OR v_shift.branch_id <> v_branch_id THEN
    RAISE EXCEPTION 'Akses ditolak untuk menutup shift cabang ini.';
  END IF;

  IF v_shift.status <> 'OPEN' THEN
    RAISE EXCEPTION 'Shift ini sudah ditutup.';
  END IF;

  SELECT name INTO v_branch_name FROM public.branches WHERE id = v_branch_id;

  v_recon := public.rpc_get_shift_reconciliation(p_shift_id);
  v_opening_total := (v_recon->>'opening_total_balance')::BIGINT;
  v_expected_closing := (v_recon->>'expected_closing_balance')::BIGINT;
  v_actual_total := p_atm_puput + p_cash + p_amanah_bklpk;
  v_total_reported := v_actual_total + COALESCE(p_surplus_shortage, 0);
  v_discrepancy := v_actual_total - v_expected_closing;

  IF v_discrepancy <> 0 AND char_length(trim(COALESCE(p_discrepancy_reason, ''))) = 0 THEN
    RAISE EXCEPTION 'Terdapat selisih saldo sebesar Rp%. Penjelasan selisih wajib diisi.', v_discrepancy;
  END IF;

  -- Record closing balance snapshot
  INSERT INTO public.shift_balances (
    shift_id, branch_id, employee_id, snapshot_type, atm_puput, cash, amanah_bklpk, surplus_shortage
  ) VALUES (
    p_shift_id, v_branch_id, v_user_id, 'CLOSING', p_atm_puput, p_cash, p_amanah_bklpk, COALESCE(p_surplus_shortage, 0)
  );

  -- Record operational checks
  INSERT INTO public.operational_checks (
    shift_id, branch_id, employee_id,
    edc_status, edc_notes, cctv_status, cctv_notes,
    flip_status, flip_notes, environment_status, environment_notes
  ) VALUES (
    p_shift_id, v_branch_id, v_user_id,
    p_edc_status, COALESCE(p_edc_notes, ''), p_cctv_status, COALESCE(p_cctv_notes, ''),
    p_flip_status, COALESCE(p_flip_notes, ''), p_environment_status, COALESCE(p_environment_notes, '')
  );

  -- Record independent fee source entries from closing report
  FOR v_fee_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_fee_items, '[]'::JSONB))
  LOOP
    IF COALESCE((v_fee_item->>'amount')::BIGINT, 0) <> 0 THEN
      INSERT INTO public.fee_records (
        branch_id, shift_id, employee_id, fee_source_id, record_date, amount, notes, source_reference_type, source_reference_id
      ) VALUES (
        v_branch_id, p_shift_id, v_user_id,
        (v_fee_item->>'fee_source_id')::UUID,
        v_shift.shift_date,
        (v_fee_item->>'amount')::BIGINT,
        COALESCE(v_fee_item->>'notes', 'Laporan tutup shift'),
        'SHIFT_REPORT', p_shift_id
      );
    END IF;
  END LOOP;

  -- Update shift_reports summary
  UPDATE public.shift_reports SET
    expected_closing_balance = v_expected_closing,
    actual_closing_balance = v_actual_total,
    discrepancy_amount = v_discrepancy,
    discrepancy_reason = COALESCE(p_discrepancy_reason, ''),
    surplus_shortage = COALESCE(p_surplus_shortage, 0),
    total_reported_balance = v_total_reported,
    total_brilink_tx_count = (v_recon->>'total_brilink_tx_count')::INTEGER,
    total_brilink_nominal = (v_recon->>'total_brilink_nominal')::BIGINT,
    total_brilink_net_fee = (v_recon->>'total_brilink_net_fee')::BIGINT,
    total_product_sales = (v_recon->>'total_product_sales')::BIGINT,
    total_expenses = (v_recon->>'total_expenses')::BIGINT,
    total_cash_purchases = (v_recon->>'total_cash_purchases')::BIGINT,
    notes = COALESCE(p_notes, ''),
    updated_at = NOW()
  WHERE shift_id = p_shift_id;

  -- Close shift
  UPDATE public.shifts SET
    status = 'CLOSED',
    closed_at = NOW(),
    closing_notes = COALESCE(p_notes, ''),
    updated_at = NOW()
  WHERE id = p_shift_id;

  -- Auto-transfer closing balance data to shift_handover (PENDING incoming confirmation)
  INSERT INTO public.shift_handover (
    branch_id, outgoing_shift_id, outgoing_employee_id, status,
    handed_atm_puput, handed_cash, handed_amanah_bklpk, notes
  ) VALUES (
    v_branch_id, p_shift_id, v_user_id, 'PENDING',
    p_atm_puput, p_cash, p_amanah_bklpk, COALESCE(p_notes, '')
  )
  RETURNING id INTO v_handover_id;

  -- Notification 1: Balance discrepancy (only if discrepancy != 0)
  IF v_discrepancy <> 0 THEN
    INSERT INTO public.operational_notifications (
      branch_id, notification_type, severity, title, message, reference_table, reference_id
    ) VALUES (
      v_branch_id, 'BALANCE_DISCREPANCY', 'CRITICAL',
      'Selisih Saldo Tutup Shift — ' || v_branch_name,
      'Terdapat selisih saldo Rp' || v_discrepancy::TEXT || ' pada shift ' || v_shift.shift_type || ' (' || v_shift.shift_date::TEXT || '). Alasan: ' || p_discrepancy_reason,
      'shifts', p_shift_id
    );
  END IF;

  -- Notification 2: Unconfirmed shift handover (resolved once incoming employee confirms)
  INSERT INTO public.operational_notifications (
    branch_id, notification_type, severity, title, message, reference_table, reference_id
  ) VALUES (
    v_branch_id, 'UNCONFIRMED_HANDOVER', 'WARNING',
    'Serah Terima Shift Belum Dikonfirmasi — ' || v_branch_name,
    'Shift ' || v_shift.shift_type || ' (' || v_shift.shift_date::TEXT || ') telah ditutup dengan total saldo Rp' || v_actual_total::TEXT || ' dan menunggu konfirmasi karyawan shift berikutnya.',
    'shift_handover', v_handover_id
  );

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id, 'SHIFT_CLOSED', 'shifts', p_shift_id,
    jsonb_build_object(
      'expected_closing', v_expected_closing, 'actual_closing', v_actual_total,
      'discrepancy', v_discrepancy, 'handover_id', v_handover_id
    )
  );

  RETURN jsonb_build_object(
    'shift_id', p_shift_id,
    'handover_id', v_handover_id,
    'expected_closing_balance', v_expected_closing,
    'actual_closing_balance', v_actual_total,
    'discrepancy_amount', v_discrepancy
  );
END;
$$;

-- ============================================================================
-- 7. CONFIRM SHIFT HANDOVER (STRICT TWO-PERSON CONFIRMATION)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_confirm_handover(
  p_handover_id UUID,
  p_received_atm_puput BIGINT,
  p_received_cash BIGINT,
  p_received_amanah_bklpk BIGINT,
  p_discrepancy_reason TEXT DEFAULT '',
  p_notes TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_role TEXT;
  v_branch_id UUID;
  v_ho RECORD;
  v_branch_name TEXT;
  v_received_total BIGINT;
  v_discrepancy BIGINT;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  SELECT * INTO v_ho FROM public.shift_handover WHERE id = p_handover_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data serah terima tidak ditemukan.';
  END IF;

  IF v_role <> 'EMPLOYEE' OR v_ho.branch_id <> v_branch_id THEN
    RAISE EXCEPTION 'Akses ditolak: serah terima bukan untuk cabang Anda.';
  END IF;

  IF v_ho.status <> 'PENDING' THEN
    RAISE EXCEPTION 'Serah terima ini sudah dikonfirmasi.';
  END IF;

  IF v_ho.outgoing_employee_id = v_user_id THEN
    RAISE EXCEPTION 'Konfirmasi serah terima harus dilakukan oleh karyawan shift berikutnya (bukan karyawan yang menutup shift).';
  END IF;

  v_received_total := p_received_atm_puput + p_received_cash + p_received_amanah_bklpk;
  v_discrepancy := v_received_total - v_ho.handed_total_balance;

  IF v_discrepancy <> 0 AND char_length(trim(COALESCE(p_discrepancy_reason, ''))) = 0 THEN
    RAISE EXCEPTION 'Saldo diterima berbeda Rp% dari saldo diserahkan. Penjelasan wajib diisi.', v_discrepancy;
  END IF;

  UPDATE public.shift_handover SET
    incoming_employee_id = v_user_id,
    status = 'CONFIRMED',
    received_atm_puput = p_received_atm_puput,
    received_cash = p_received_cash,
    received_amanah_bklpk = p_received_amanah_bklpk,
    discrepancy_amount = v_discrepancy,
    discrepancy_reason = COALESCE(p_discrepancy_reason, ''),
    confirmed_at = NOW(),
    notes = CASE WHEN char_length(trim(COALESCE(p_notes, ''))) > 0 THEN COALESCE(notes, '') || ' | Penerima: ' || p_notes ELSE notes END
  WHERE id = p_handover_id;

  UPDATE public.shifts SET status = 'HANDED_OVER', updated_at = NOW()
  WHERE id = v_ho.outgoing_shift_id;

  -- Resolve unconfirmed handover notification
  UPDATE public.operational_notifications
  SET is_resolved = TRUE, resolved_at = NOW()
  WHERE notification_type = 'UNCONFIRMED_HANDOVER'
    AND reference_id = p_handover_id
    AND is_resolved = FALSE;

  -- If handover has discrepancy, notify Super Admin
  IF v_discrepancy <> 0 THEN
    SELECT name INTO v_branch_name FROM public.branches WHERE id = v_branch_id;
    INSERT INTO public.operational_notifications (
      branch_id, notification_type, severity, title, message, reference_table, reference_id
    ) VALUES (
      v_branch_id, 'BALANCE_DISCREPANCY', 'CRITICAL',
      'Selisih Saldo Serah Terima — ' || v_branch_name,
      'Selisih saldo saat serah terima sebesar Rp' || v_discrepancy::TEXT || '. Alasan: ' || p_discrepancy_reason,
      'shift_handover', p_handover_id
    );
  END IF;

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id, 'HANDOVER_CONFIRMED', 'shift_handover', p_handover_id,
    jsonb_build_object(
      'handed_total', v_ho.handed_total_balance,
      'received_total', v_received_total,
      'discrepancy', v_discrepancy
    )
  );

  RETURN jsonb_build_object('handover_id', p_handover_id, 'status', 'CONFIRMED', 'discrepancy_amount', v_discrepancy);
END;
$$;

-- ============================================================================
-- 8. CREATE OPERATIONAL EXPENSE (SEPARATE FROM INVENTORY PURCHASES)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_create_expense(
  p_category_id UUID,
  p_description TEXT,
  p_amount BIGINT,
  p_expense_date DATE DEFAULT NULL,
  p_notes TEXT DEFAULT '',
  p_receipt_url TEXT DEFAULT '',
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_role TEXT;
  v_branch_id UUID;
  v_shift_id UUID;
  v_idem TEXT;
  v_existing_id UUID;
  v_id UUID;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  IF v_role <> 'EMPLOYEE' OR v_branch_id IS NULL THEN
    RAISE EXCEPTION 'Hanya karyawan cabang yang dapat mencatat pengeluaran operasional.';
  END IF;

  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'Jumlah pengeluaran harus lebih dari 0.';
  END IF;

  v_idem := COALESCE(NULLIF(trim(p_idempotency_key), ''), gen_random_uuid()::TEXT);
  SELECT id INTO v_existing_id FROM public.expenses WHERE idempotency_key = v_idem;
  IF v_existing_id IS NOT NULL THEN
    RETURN jsonb_build_object('id', v_existing_id, 'duplicate', TRUE);
  END IF;

  SELECT id INTO v_shift_id FROM public.shifts WHERE branch_id = v_branch_id AND status = 'OPEN' LIMIT 1;

  INSERT INTO public.expenses (
    branch_id, shift_id, employee_id, category_id, expense_date,
    description, amount, notes, receipt_url, idempotency_key
  ) VALUES (
    v_branch_id, v_shift_id, v_user_id, p_category_id, COALESCE(p_expense_date, public.jakarta_today()),
    trim(p_description), p_amount, COALESCE(p_notes, ''), COALESCE(p_receipt_url, ''), v_idem
  )
  RETURNING id INTO v_id;

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id, 'EXPENSE_CREATED', 'expenses', v_id,
    jsonb_build_object('description', trim(p_description), 'amount', p_amount)
  );

  RETURN jsonb_build_object('id', v_id, 'duplicate', FALSE);
END;
$$;

-- ============================================================================
-- 9. CREATE FEE RECORD (INDEPENDENT FEE SOURCES)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_create_fee_record(
  p_fee_source_id UUID,
  p_amount BIGINT,
  p_record_date DATE DEFAULT NULL,
  p_notes TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_role TEXT;
  v_branch_id UUID;
  v_shift_id UUID;
  v_id UUID;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  IF v_role <> 'EMPLOYEE' OR v_branch_id IS NULL THEN
    RAISE EXCEPTION 'Hanya karyawan cabang yang dapat mencatat akumulasi fee.';
  END IF;

  SELECT id INTO v_shift_id FROM public.shifts WHERE branch_id = v_branch_id AND status = 'OPEN' LIMIT 1;

  INSERT INTO public.fee_records (
    branch_id, shift_id, employee_id, fee_source_id, record_date, amount, notes, source_reference_type
  ) VALUES (
    v_branch_id, v_shift_id, v_user_id, p_fee_source_id, COALESCE(p_record_date, public.jakarta_today()),
    p_amount, COALESCE(p_notes, ''), 'MANUAL'
  )
  RETURNING id INTO v_id;

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id, 'FEE_RECORD_CREATED', 'fee_records', v_id,
    jsonb_build_object('fee_source_id', p_fee_source_id, 'amount', p_amount)
  );

  RETURN jsonb_build_object('id', v_id);
END;
$$;

-- ============================================================================
-- 10. CREATE PRODUCT (BRANCH-SCOPED WITH FLEXIBLE UNITS)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_create_product(
  p_category_id UUID,
  p_name TEXT,
  p_description TEXT,
  p_base_unit_id UUID,
  p_purchase_unit_id UUID,
  p_purchase_to_base_multiplier INTEGER,
  p_selling_unit_id UUID,
  p_selling_to_base_multiplier INTEGER,
  p_min_stock_base INTEGER DEFAULT 0,
  p_sku TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_role TEXT;
  v_branch_id UUID;
  v_product_id UUID;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  IF v_role <> 'EMPLOYEE' OR v_branch_id IS NULL THEN
    RAISE EXCEPTION 'Hanya karyawan cabang yang dapat menambahkan produk cabang.';
  END IF;

  IF p_purchase_to_base_multiplier <= 0 OR p_selling_to_base_multiplier <= 0 THEN
    RAISE EXCEPTION 'Konversi satuan harus lebih besar dari 0.';
  END IF;

  INSERT INTO public.products (
    branch_id, category_id, sku, name, description,
    base_unit_id, purchase_unit_id, selling_unit_id, min_stock_base, created_by
  ) VALUES (
    v_branch_id, p_category_id, COALESCE(p_sku, ''), trim(p_name), COALESCE(p_description, ''),
    p_base_unit_id, p_purchase_unit_id, p_selling_unit_id, GREATEST(0, COALESCE(p_min_stock_base, 0)), v_user_id
  )
  RETURNING id INTO v_product_id;

  -- Register unit conversions (upsert to handle when purchase/selling unit equals base unit)
  INSERT INTO public.product_unit_conversions (product_id, from_unit_id, to_base_multiplier)
  VALUES (v_product_id, p_base_unit_id, 1)
  ON CONFLICT (product_id, from_unit_id) DO NOTHING;

  INSERT INTO public.product_unit_conversions (product_id, from_unit_id, to_base_multiplier)
  VALUES (v_product_id, p_purchase_unit_id, p_purchase_to_base_multiplier)
  ON CONFLICT (product_id, from_unit_id) DO UPDATE SET to_base_multiplier = EXCLUDED.to_base_multiplier;

  INSERT INTO public.product_unit_conversions (product_id, from_unit_id, to_base_multiplier)
  VALUES (v_product_id, p_selling_unit_id, p_selling_to_base_multiplier)
  ON CONFLICT (product_id, from_unit_id) DO UPDATE SET to_base_multiplier = EXCLUDED.to_base_multiplier;

  -- Initialize zero inventory balance
  INSERT INTO public.inventory_balances (branch_id, product_id, stock_base, avg_cost_base)
  VALUES (v_branch_id, v_product_id, 0, 0);

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id, 'PRODUCT_CREATED', 'products', v_product_id,
    jsonb_build_object('name', trim(p_name), 'purchase_multiplier', p_purchase_to_base_multiplier, 'selling_multiplier', p_selling_to_base_multiplier)
  );

  RETURN jsonb_build_object('product_id', v_product_id);
END;
$$;

-- ============================================================================
-- 11. RECORD INVENTORY PURCHASE (MOVING WEIGHTED AVERAGE COST)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_record_inventory_purchase(
  p_supplier_name TEXT,
  p_purchase_date DATE,
  p_payment_source TEXT,
  p_notes TEXT,
  p_items JSONB,
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_role TEXT;
  v_branch_id UUID;
  v_shift_id UUID;
  v_idem TEXT;
  v_existing_id UUID;
  v_purchase_id UUID;
  v_total_amount BIGINT := 0;
  v_item JSONB;
  v_product RECORD;
  v_bal RECORD;
  v_unit_id UUID;
  v_qty INTEGER;
  v_mult INTEGER;
  v_qty_base INTEGER;
  v_unit_price BIGINT;
  v_subtotal BIGINT;
  v_unit_cost_base BIGINT;
  v_new_stock INTEGER;
  v_new_avg_cost BIGINT;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  IF v_role <> 'EMPLOYEE' OR v_branch_id IS NULL THEN
    RAISE EXCEPTION 'Hanya karyawan cabang yang dapat mencatat pembelian stok.';
  END IF;

  IF p_payment_source NOT IN ('CASH', 'NON_CASH') THEN
    RAISE EXCEPTION 'Sumber pembayaran tidak valid.';
  END IF;

  IF jsonb_array_length(COALESCE(p_items, '[]'::JSONB)) = 0 THEN
    RAISE EXCEPTION 'Minimal satu item produk diperlukan.';
  END IF;

  v_idem := COALESCE(NULLIF(trim(p_idempotency_key), ''), gen_random_uuid()::TEXT);
  SELECT id INTO v_existing_id FROM public.inventory_purchases WHERE idempotency_key = v_idem;
  IF v_existing_id IS NOT NULL THEN
    RETURN jsonb_build_object('purchase_id', v_existing_id, 'duplicate', TRUE);
  END IF;

  SELECT id INTO v_shift_id FROM public.shifts WHERE branch_id = v_branch_id AND status = 'OPEN' LIMIT 1;

  INSERT INTO public.inventory_purchases (
    branch_id, shift_id, employee_id, supplier_name, purchase_date,
    payment_source, total_amount, notes, idempotency_key
  ) VALUES (
    v_branch_id, v_shift_id, v_user_id, COALESCE(p_supplier_name, ''),
    COALESCE(p_purchase_date, public.jakarta_today()), p_payment_source, 0,
    COALESCE(p_notes, ''), v_idem
  )
  RETURNING id INTO v_purchase_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    SELECT * INTO v_product
    FROM public.products
    WHERE id = (v_item->>'product_id')::UUID AND branch_id = v_branch_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Produk tidak ditemukan pada cabang Anda.';
    END IF;

    v_unit_id := (v_item->>'unit_id')::UUID;
    v_qty := (v_item->>'quantity')::INTEGER;
    v_unit_price := (v_item->>'unit_price')::BIGINT;

    IF v_qty <= 0 OR v_unit_price < 0 THEN
      RAISE EXCEPTION 'Jumlah beli harus > 0 dan harga beli tidak boleh negatif.';
    END IF;

    SELECT to_base_multiplier INTO v_mult
    FROM public.product_unit_conversions
    WHERE product_id = v_product.id AND from_unit_id = v_unit_id;

    IF v_mult IS NULL THEN
      IF v_unit_id = v_product.base_unit_id THEN
        v_mult := 1;
      ELSE
        RAISE EXCEPTION 'Konversi satuan tidak ditemukan untuk produk %.', v_product.name;
      END IF;
    END IF;

    v_qty_base := v_qty * v_mult;
    v_subtotal := v_qty::BIGINT * v_unit_price;
    v_unit_cost_base := ROUND(v_subtotal::NUMERIC / v_qty_base)::BIGINT;

    -- Lock inventory balance row
    SELECT * INTO v_bal
    FROM public.inventory_balances
    WHERE product_id = v_product.id
    FOR UPDATE;

    v_new_stock := v_bal.stock_base + v_qty_base;

    -- Moving Weighted Average Cost (integer IDR rounded half-away-from-zero)
    IF v_new_stock > 0 THEN
      v_new_avg_cost := ROUND(
        ((GREATEST(0, v_bal.stock_base)::BIGINT * v_bal.avg_cost_base) + v_subtotal)::NUMERIC
        / (GREATEST(0, v_bal.stock_base) + v_qty_base)::NUMERIC
      )::BIGINT;
    ELSE
      v_new_avg_cost := v_unit_cost_base;
    END IF;

    UPDATE public.inventory_balances
    SET stock_base = v_new_stock, avg_cost_base = v_new_avg_cost, updated_at = NOW()
    WHERE id = v_bal.id;

    INSERT INTO public.inventory_purchase_items (
      purchase_id, branch_id, product_id, unit_id, quantity, multiplier,
      quantity_base, unit_price, subtotal, unit_cost_base,
      previous_avg_cost_base, new_avg_cost_base
    ) VALUES (
      v_purchase_id, v_branch_id, v_product.id, v_unit_id, v_qty, v_mult,
      v_qty_base, v_unit_price, v_subtotal, v_unit_cost_base,
      v_bal.avg_cost_base, v_new_avg_cost
    );

    INSERT INTO public.inventory_movements (
      branch_id, product_id, employee_id, movement_type,
      quantity_base_delta, stock_before, stock_after, unit_cost_base,
      reference_table, reference_id, notes
    ) VALUES (
      v_branch_id, v_product.id, v_user_id, 'PURCHASE',
      v_qty_base, v_bal.stock_base, v_new_stock, v_unit_cost_base,
      'inventory_purchases', v_purchase_id, COALESCE(p_notes, '')
    );

    v_total_amount := v_total_amount + v_subtotal;
  END LOOP;

  UPDATE public.inventory_purchases SET total_amount = v_total_amount WHERE id = v_purchase_id;

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id, 'INVENTORY_PURCHASE', 'inventory_purchases', v_purchase_id,
    jsonb_build_object('total_amount', v_total_amount, 'payment_source', p_payment_source)
  );

  RETURN jsonb_build_object('purchase_id', v_purchase_id, 'total_amount', v_total_amount, 'duplicate', FALSE);
END;
$$;

-- ============================================================================
-- 12. RECORD STOCK ADJUSTMENT (DAMAGE, LOSS, ADJUSTMENT)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_record_stock_adjustment(
  p_product_id UUID,
  p_movement_type TEXT,
  p_quantity_base_delta INTEGER,
  p_notes TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_role TEXT;
  v_branch_id UUID;
  v_product RECORD;
  v_bal RECORD;
  v_allow_neg BOOLEAN;
  v_delta INTEGER;
  v_new_stock INTEGER;
  v_mov_id UUID;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  IF p_movement_type NOT IN ('DAMAGE', 'LOSS', 'ADJUSTMENT') THEN
    RAISE EXCEPTION 'Tipe pergerakan stok harus DAMAGE, LOSS, atau ADJUSTMENT.';
  END IF;

  IF char_length(trim(COALESCE(p_notes, ''))) = 0 THEN
    RAISE EXCEPTION 'Catatan/alasan penyesuaian stok wajib diisi.';
  END IF;

  SELECT * INTO v_product FROM public.products WHERE id = p_product_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Produk tidak ditemukan.';
  END IF;

  IF v_role <> 'SUPER_ADMIN' AND v_product.branch_id <> v_branch_id THEN
    RAISE EXCEPTION 'Akses ditolak: produk bukan milik cabang Anda.';
  END IF;

  SELECT allow_negative_stock INTO v_allow_neg FROM public.branches WHERE id = v_product.branch_id;

  -- DAMAGE and LOSS are always negative deltas
  IF p_movement_type IN ('DAMAGE', 'LOSS') THEN
    v_delta := -ABS(p_quantity_base_delta);
  ELSE
    v_delta := p_quantity_base_delta;
  END IF;

  IF v_delta = 0 THEN
    RAISE EXCEPTION 'Jumlah penyesuaian tidak boleh 0.';
  END IF;

  SELECT * INTO v_bal FROM public.inventory_balances WHERE product_id = p_product_id FOR UPDATE;
  v_new_stock := v_bal.stock_base + v_delta;

  IF v_new_stock < 0 AND v_allow_neg IS NOT TRUE THEN
    RAISE EXCEPTION 'Stok tidak mencukupi (tersedia: %, perubahan: %). Stok negatif tidak diizinkan.', v_bal.stock_base, v_delta;
  END IF;

  UPDATE public.inventory_balances
  SET stock_base = v_new_stock, updated_at = NOW()
  WHERE id = v_bal.id;

  INSERT INTO public.inventory_movements (
    branch_id, product_id, employee_id, movement_type,
    quantity_base_delta, stock_before, stock_after, unit_cost_base,
    reference_table, reference_id, notes
  ) VALUES (
    v_product.branch_id, p_product_id, v_user_id, p_movement_type,
    v_delta, v_bal.stock_base, v_new_stock, v_bal.avg_cost_base,
    'products', p_product_id, trim(p_notes)
  )
  RETURNING id INTO v_mov_id;

  PERFORM public.internal_write_audit(
    v_user_id, v_product.branch_id, 'STOCK_' || p_movement_type, 'inventory_movements', v_mov_id,
    jsonb_build_object('product_id', p_product_id, 'delta', v_delta, 'stock_after', v_new_stock, 'notes', trim(p_notes))
  );

  RETURN jsonb_build_object('movement_id', v_mov_id, 'stock_after', v_new_stock);
END;
$$;

-- ============================================================================
-- 13. SET PRODUCT SELLING PRICE (SUPER ADMIN ONLY + PRICE HISTORY)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_set_product_price(
  p_product_id UUID,
  p_new_price BIGINT,
  p_reason TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_role TEXT;
  v_branch_id UUID;
  v_product RECORD;
  v_old_price BIGINT;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  IF v_role <> 'SUPER_ADMIN' THEN
    RAISE EXCEPTION 'Hanya Super Admin yang berwenang mengatur atau mengubah harga jual.';
  END IF;

  IF p_new_price < 0 THEN
    RAISE EXCEPTION 'Harga jual tidak boleh negatif.';
  END IF;

  SELECT * INTO v_product FROM public.products WHERE id = p_product_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Produk tidak ditemukan.';
  END IF;

  SELECT selling_price INTO v_old_price FROM public.product_prices WHERE product_id = p_product_id;

  INSERT INTO public.product_prices (branch_id, product_id, selling_price, updated_by, updated_at)
  VALUES (v_product.branch_id, p_product_id, p_new_price, v_user_id, NOW())
  ON CONFLICT (product_id) DO UPDATE
    SET selling_price = EXCLUDED.selling_price,
        updated_by = EXCLUDED.updated_by,
        updated_at = NOW();

  INSERT INTO public.product_price_history (
    branch_id, product_id, old_price, new_price, changed_by, reason
  ) VALUES (
    v_product.branch_id, p_product_id, v_old_price, p_new_price, v_user_id, COALESCE(p_reason, '')
  );

  PERFORM public.internal_write_audit(
    v_user_id, v_product.branch_id, 'SELLING_PRICE_CHANGED', 'product_prices', p_product_id,
    jsonb_build_object('product_name', v_product.name, 'old_price', v_old_price, 'new_price', p_new_price, 'reason', COALESCE(p_reason, ''))
  );

  RETURN jsonb_build_object('product_id', p_product_id, 'old_price', v_old_price, 'new_price', p_new_price);
END;
$$;

-- ============================================================================
-- 14. CREATE PRODUCT SALE (USES DB SELLING PRICE + WEIGHTED AVG COST COGS)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_create_sale(
  p_items JSONB,
  p_notes TEXT DEFAULT '',
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_role TEXT;
  v_branch_id UUID;
  v_shift_id UUID;
  v_allow_neg BOOLEAN;
  v_idem TEXT;
  v_existing_id UUID;
  v_sale_id UUID;
  v_total_amount BIGINT := 0;
  v_total_cogs BIGINT := 0;
  v_total_gp BIGINT := 0;
  v_item JSONB;
  v_product RECORD;
  v_bal RECORD;
  v_price BIGINT;
  v_unit_id UUID;
  v_qty INTEGER;
  v_mult INTEGER;
  v_qty_base INTEGER;
  v_subtotal BIGINT;
  v_cogs BIGINT;
  v_gp BIGINT;
  v_new_stock INTEGER;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  IF v_role <> 'EMPLOYEE' OR v_branch_id IS NULL THEN
    RAISE EXCEPTION 'Hanya karyawan cabang yang dapat mencatat penjualan produk.';
  END IF;

  IF jsonb_array_length(COALESCE(p_items, '[]'::JSONB)) = 0 THEN
    RAISE EXCEPTION 'Minimal satu produk harus dipilih.';
  END IF;

  v_idem := COALESCE(NULLIF(trim(p_idempotency_key), ''), gen_random_uuid()::TEXT);
  SELECT id INTO v_existing_id FROM public.sales WHERE idempotency_key = v_idem;
  IF v_existing_id IS NOT NULL THEN
    RETURN jsonb_build_object('sale_id', v_existing_id, 'duplicate', TRUE);
  END IF;

  SELECT allow_negative_stock INTO v_allow_neg FROM public.branches WHERE id = v_branch_id;
  SELECT id INTO v_shift_id FROM public.shifts WHERE branch_id = v_branch_id AND status = 'OPEN' LIMIT 1;

  INSERT INTO public.sales (
    branch_id, shift_id, employee_id, sale_date,
    total_amount, total_cogs, total_gross_profit, notes, idempotency_key
  ) VALUES (
    v_branch_id, v_shift_id, v_user_id, public.jakarta_today(),
    0, 0, 0, COALESCE(p_notes, ''), v_idem
  )
  RETURNING id INTO v_sale_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    SELECT p.*, pc.report_group
      INTO v_product
    FROM public.products p
    JOIN public.product_categories pc ON pc.id = p.category_id
    WHERE p.id = (v_item->>'product_id')::UUID AND p.branch_id = v_branch_id AND p.is_active = TRUE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Produk tidak ditemukan atau tidak aktif di cabang Anda.';
    END IF;

    -- Fetch authoritative selling price from DB (employees CANNOT supply price)
    SELECT selling_price INTO v_price FROM public.product_prices WHERE product_id = v_product.id;
    IF v_price IS NULL OR v_price <= 0 THEN
      RAISE EXCEPTION 'Harga jual untuk produk "%" belum ditetapkan oleh Super Admin.', v_product.name;
    END IF;

    v_unit_id := COALESCE((v_item->>'unit_id')::UUID, v_product.selling_unit_id);
    v_qty := (v_item->>'quantity')::INTEGER;
    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'Jumlah jual harus lebih dari 0.';
    END IF;

    SELECT to_base_multiplier INTO v_mult
    FROM public.product_unit_conversions
    WHERE product_id = v_product.id AND from_unit_id = v_unit_id;
    v_mult := COALESCE(v_mult, 1);

    v_qty_base := v_qty * v_mult;

    SELECT * INTO v_bal FROM public.inventory_balances WHERE product_id = v_product.id FOR UPDATE;
    v_new_stock := v_bal.stock_base - v_qty_base;

    IF v_new_stock < 0 AND v_allow_neg IS NOT TRUE THEN
      RAISE EXCEPTION 'Stok "%" tidak mencukupi (tersedia: %, dibutuhkan: %).', v_product.name, v_bal.stock_base, v_qty_base;
    END IF;

    -- Selling price is per selling unit; COGS uses moving weighted average cost in base units
    v_subtotal := v_qty::BIGINT * v_price;
    v_cogs := v_qty_base::BIGINT * v_bal.avg_cost_base;
    v_gp := v_subtotal - v_cogs;

    UPDATE public.inventory_balances
    SET stock_base = v_new_stock, updated_at = NOW()
    WHERE id = v_bal.id;

    INSERT INTO public.sale_items (
      sale_id, branch_id, product_id, category_group, unit_id,
      quantity, multiplier, quantity_base,
      selling_price_snapshot, avg_cost_snapshot, subtotal, cogs, gross_profit
    ) VALUES (
      v_sale_id, v_branch_id, v_product.id, v_product.report_group, v_unit_id,
      v_qty, v_mult, v_qty_base,
      v_price, v_bal.avg_cost_base, v_subtotal, v_cogs, v_gp
    );

    INSERT INTO public.inventory_movements (
      branch_id, product_id, employee_id, movement_type,
      quantity_base_delta, stock_before, stock_after, unit_cost_base,
      reference_table, reference_id, notes
    ) VALUES (
      v_branch_id, v_product.id, v_user_id, 'SALE',
      -v_qty_base, v_bal.stock_base, v_new_stock, v_bal.avg_cost_base,
      'sales', v_sale_id, COALESCE(p_notes, '')
    );

    v_total_amount := v_total_amount + v_subtotal;
    v_total_cogs := v_total_cogs + v_cogs;
    v_total_gp := v_total_gp + v_gp;
  END LOOP;

  UPDATE public.sales SET
    total_amount = v_total_amount,
    total_cogs = v_total_cogs,
    total_gross_profit = v_total_gp
  WHERE id = v_sale_id;

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id, 'PRODUCT_SALE', 'sales', v_sale_id,
    jsonb_build_object('total_amount', v_total_amount, 'total_cogs', v_total_cogs, 'total_gross_profit', v_total_gp)
  );

  RETURN jsonb_build_object(
    'sale_id', v_sale_id,
    'total_amount', v_total_amount,
    'total_cogs', v_total_cogs,
    'total_gross_profit', v_total_gp,
    'duplicate', FALSE
  );
END;
$$;

-- ============================================================================
-- 15. SUPER ADMIN: TOGGLE EMPLOYEE ACTIVE STATUS
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_toggle_user_active(
  p_target_user_id UUID,
  p_is_active BOOLEAN
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_role TEXT;
  v_target RECORD;
BEGIN
  SELECT r.v_user_id, r.v_role INTO v_user_id, v_role FROM public.require_active_user() r;
  IF v_role <> 'SUPER_ADMIN' THEN
    RAISE EXCEPTION 'Hanya Super Admin yang dapat mengaktifkan/menonaktifkan akun.';
  END IF;

  SELECT * INTO v_target FROM public.user_profiles WHERE id = p_target_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Akun tidak ditemukan.';
  END IF;

  IF v_target.id = v_user_id THEN
    RAISE EXCEPTION 'Super Admin tidak dapat menonaktifkan akunnya sendiri.';
  END IF;

  UPDATE public.user_profiles SET is_active = p_is_active, updated_at = NOW()
  WHERE id = p_target_user_id;

  PERFORM public.internal_write_audit(
    v_user_id, v_target.branch_id,
    CASE WHEN p_is_active THEN 'ACCOUNT_ACTIVATED' ELSE 'ACCOUNT_DEACTIVATED' END,
    'user_profiles', p_target_user_id,
    jsonb_build_object('username', v_target.username, 'is_active', p_is_active)
  );
END;
$$;
-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0004: Financial Reporting Functions & Realtime Publication
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_get_financial_summary(
  p_start_date DATE,
  p_end_date DATE,
  p_branch_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_role TEXT;
  v_user_branch UUID;
  v_effective_branch UUID;
  v_branches_json JSONB;
  v_fee_sources_json JSONB;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_user_branch
  FROM public.require_active_user() r;

  -- Enforce branch isolation: employees can ONLY query their own branch
  IF v_role = 'SUPER_ADMIN' THEN
    v_effective_branch := p_branch_id;
  ELSE
    v_effective_branch := v_user_branch;
  END IF;

  -- Per-branch financial breakdown
  SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.branch_code), '[]'::JSONB)
  INTO v_branches_json
  FROM (
    SELECT
      b.id AS branch_id,
      b.code AS branch_code,
      b.name AS branch_name,
      COALESCE(tx.tx_count, 0) AS brilink_tx_count,
      COALESCE(tx.tx_nominal, 0) AS brilink_nominal,
      COALESCE(tx.tx_net_fee, 0) AS brilink_net_fee,
      COALESCE(fr.operating_fees, 0) AS fee_sources_operating,
      COALESCE(fr.other_fees, 0) AS fee_sources_other,
      COALESCE(sl.acc_sales, 0) AS accessories_sales,
      COALESCE(sl.acc_cogs, 0) AS accessories_cogs,
      COALESCE(sl.acc_gp, 0) AS accessories_gross_profit,
      COALESCE(sl.bev_sales, 0) AS beverage_sales,
      COALESCE(sl.bev_cogs, 0) AS beverage_cogs,
      COALESCE(sl.bev_gp, 0) AS beverage_gross_profit,
      COALESCE(sl.oth_sales, 0) AS other_sales,
      COALESCE(sl.oth_gp, 0) AS other_gross_profit,
      COALESCE(ex.total_expenses, 0) AS operational_expenses,
      (
        COALESCE(tx.tx_net_fee, 0)
        + COALESCE(fr.operating_fees, 0)
        + COALESCE(sl.acc_gp, 0)
        + COALESCE(sl.bev_gp, 0)
        + COALESCE(sl.oth_gp, 0)
      ) AS total_gross_operating_income,
      (
        COALESCE(tx.tx_net_fee, 0)
        + COALESCE(fr.operating_fees, 0)
        + COALESCE(sl.acc_gp, 0)
        + COALESCE(sl.bev_gp, 0)
        + COALESCE(sl.oth_gp, 0)
        - COALESCE(ex.total_expenses, 0)
      ) AS estimated_net_profit,
      COALESCE(inv.stock_value, 0) AS stock_value,
      COALESCE(inv.low_stock_count, 0) AS low_stock_count,
      COALESCE(bal.latest_total_balance, 0) AS latest_total_balance,
      COALESCE(bal.latest_atm_puput, 0) AS latest_atm_puput,
      COALESCE(bal.latest_cash, 0) AS latest_cash,
      COALESCE(bal.latest_amanah_bklpk, 0) AS latest_amanah_bklpk,
      sh.active_shift_type,
      sh.active_shift_status,
      COALESCE(ho.pending_handovers, 0) AS pending_handovers
    FROM public.branches b
    LEFT JOIN LATERAL (
      SELECT
        COUNT(*) FILTER (WHERE status = 'SUCCESS')::INTEGER AS tx_count,
        COALESCE(SUM(nominal) FILTER (WHERE status = 'SUCCESS'), 0)::BIGINT AS tx_nominal,
        COALESCE(SUM(net_fee) FILTER (WHERE status IN ('SUCCESS', 'REVERSAL')), 0)::BIGINT AS tx_net_fee
      FROM public.brilink_transactions
      WHERE branch_id = b.id AND transaction_date BETWEEN p_start_date AND p_end_date
    ) tx ON TRUE
    LEFT JOIN LATERAL (
      SELECT
        COALESCE(SUM(r.amount) FILTER (WHERE fs.financial_classification = 'OPERATING_INCOME'), 0)::BIGINT AS operating_fees,
        COALESCE(SUM(r.amount) FILTER (WHERE fs.financial_classification = 'OTHER_INCOME'), 0)::BIGINT AS other_fees
      FROM public.fee_records r
      JOIN public.fee_sources fs ON fs.id = r.fee_source_id
      WHERE r.branch_id = b.id AND r.record_date BETWEEN p_start_date AND p_end_date
    ) fr ON TRUE
    LEFT JOIN LATERAL (
      SELECT
        COALESCE(SUM(si.subtotal) FILTER (WHERE si.category_group = 'ACCESSORIES'), 0)::BIGINT AS acc_sales,
        COALESCE(SUM(si.cogs) FILTER (WHERE si.category_group = 'ACCESSORIES'), 0)::BIGINT AS acc_cogs,
        COALESCE(SUM(si.gross_profit) FILTER (WHERE si.category_group = 'ACCESSORIES'), 0)::BIGINT AS acc_gp,
        COALESCE(SUM(si.subtotal) FILTER (WHERE si.category_group = 'BEVERAGE'), 0)::BIGINT AS bev_sales,
        COALESCE(SUM(si.cogs) FILTER (WHERE si.category_group = 'BEVERAGE'), 0)::BIGINT AS bev_cogs,
        COALESCE(SUM(si.gross_profit) FILTER (WHERE si.category_group = 'BEVERAGE'), 0)::BIGINT AS bev_gp,
        COALESCE(SUM(si.subtotal) FILTER (WHERE si.category_group = 'OTHER'), 0)::BIGINT AS oth_sales,
        COALESCE(SUM(si.gross_profit) FILTER (WHERE si.category_group = 'OTHER'), 0)::BIGINT AS oth_gp
      FROM public.sale_items si
      JOIN public.sales s ON s.id = si.sale_id
      WHERE s.branch_id = b.id AND s.sale_date BETWEEN p_start_date AND p_end_date
    ) sl ON TRUE
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM(amount), 0)::BIGINT AS total_expenses
      FROM public.expenses
      WHERE branch_id = b.id AND expense_date BETWEEN p_start_date AND p_end_date
    ) ex ON TRUE
    LEFT JOIN LATERAL (
      SELECT
        COALESCE(SUM(ib.total_value), 0)::BIGINT AS stock_value,
        COUNT(*) FILTER (WHERE ib.stock_base <= p.min_stock_base AND p.min_stock_base > 0)::INTEGER AS low_stock_count
      FROM public.inventory_balances ib
      JOIN public.products p ON p.id = ib.product_id
      WHERE ib.branch_id = b.id AND p.is_active = TRUE
    ) inv ON TRUE
    LEFT JOIN LATERAL (
      SELECT
        sb.total_balance AS latest_total_balance,
        sb.atm_puput AS latest_atm_puput,
        sb.cash AS latest_cash,
        sb.amanah_bklpk AS latest_amanah_bklpk
      FROM public.shift_balances sb
      WHERE sb.branch_id = b.id
      ORDER BY sb.recorded_at DESC
      LIMIT 1
    ) bal ON TRUE
    LEFT JOIN LATERAL (
      SELECT shift_type AS active_shift_type, status AS active_shift_status
      FROM public.shifts
      WHERE branch_id = b.id
      ORDER BY opened_at DESC
      LIMIT 1
    ) sh ON TRUE
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::INTEGER AS pending_handovers
      FROM public.shift_handover
      WHERE branch_id = b.id AND status = 'PENDING'
    ) ho ON TRUE
    WHERE b.is_active = TRUE
      AND (v_effective_branch IS NULL OR b.id = v_effective_branch)
  ) t;

  -- Independent fee source breakdown (never merged in DB)
  SELECT COALESCE(jsonb_agg(row_to_json(f) ORDER BY f.sort_order), '[]'::JSONB)
  INTO v_fee_sources_json
  FROM (
    SELECT
      fs.id AS fee_source_id,
      fs.code,
      fs.name,
      fs.group_code,
      fs.financial_classification,
      fs.sort_order,
      COALESCE(SUM(fr.amount), 0)::BIGINT AS total_amount
    FROM public.fee_sources fs
    LEFT JOIN public.fee_records fr
      ON fr.fee_source_id = fs.id
      AND fr.record_date BETWEEN p_start_date AND p_end_date
      AND (v_effective_branch IS NULL OR fr.branch_id = v_effective_branch)
    WHERE fs.is_active = TRUE
    GROUP BY fs.id, fs.code, fs.name, fs.group_code, fs.financial_classification, fs.sort_order
  ) f;

  RETURN jsonb_build_object(
    'start_date', p_start_date,
    'end_date', p_end_date,
    'branches', v_branches_json,
    'fee_sources', v_fee_sources_json
  );
END;
$$;

-- Enable Supabase Realtime for operational tables
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.brilink_transactions;
  ALTER PUBLICATION supabase_realtime ADD TABLE public.sales;
  ALTER PUBLICATION supabase_realtime ADD TABLE public.expenses;
  ALTER PUBLICATION supabase_realtime ADD TABLE public.shifts;
  ALTER PUBLICATION supabase_realtime ADD TABLE public.shift_handover;
  ALTER PUBLICATION supabase_realtime ADD TABLE public.operational_notifications;
  ALTER PUBLICATION supabase_realtime ADD TABLE public.inventory_balances;
  ALTER PUBLICATION supabase_realtime ADD TABLE public.fee_records;
EXCEPTION
  WHEN duplicate_object THEN NULL;
  WHEN undefined_object THEN NULL;
END $$;
-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0005: Initial Master & Reference Data (8 Branches + Config)
-- ============================================================================

-- 8 Independent Branches
INSERT INTO public.branches (code, name, address) VALUES
  ('CAB-01', 'Cabang 1', 'Lokasi Cabang 1'),
  ('CAB-02', 'Cabang 2', 'Lokasi Cabang 2'),
  ('CAB-03', 'Cabang 3', 'Lokasi Cabang 3'),
  ('CAB-04', 'Cabang 4', 'Lokasi Cabang 4'),
  ('CAB-05', 'Cabang 5', 'Lokasi Cabang 5'),
  ('CAB-06', 'Cabang 6', 'Lokasi Cabang 6'),
  ('CAB-07', 'Cabang 7', 'Lokasi Cabang 7'),
  ('CAB-08', 'Cabang 8', 'Lokasi Cabang 8')
ON CONFLICT (code) DO NOTHING;

-- Configurable BRILink Transaction Types
INSERT INTO public.brilink_transaction_types (code, name, category, flow_direction, default_customer_fee, default_external_fee, sort_order) VALUES
  ('TARIK_TUNAI', 'Tarik Tunai', 'CASH_OUT', 'OUTFLOW', 5000, 0, 10),
  ('TRANSFER_BRI', 'Transfer Sesama BRI', 'TRANSFER', 'INFLOW', 5000, 0, 20),
  ('TRANSFER_BANK_LAIN', 'Transfer Antar Bank', 'TRANSFER', 'INFLOW', 10000, 3000, 30),
  ('SETOR_TUNAI', 'Setor Tunai', 'CASH_IN', 'INFLOW', 5000, 0, 40),
  ('TAGIHAN_LISTRIK', 'Tagihan Listrik (PLN)', 'BILL_PAYMENT', 'INFLOW', 3500, 1500, 50),
  ('TAGIHAN_PDAM', 'Tagihan Air (PDAM)', 'BILL_PAYMENT', 'INFLOW', 3500, 1500, 60),
  ('TAGIHAN_INTERNET', 'Tagihan Internet / WiFi', 'BILL_PAYMENT', 'INFLOW', 3500, 1500, 70),
  ('PULSA_DATA', 'Pulsa & Paket Data', 'DIGITAL', 'INFLOW', 2000, 0, 80),
  ('TOKEN_LISTRIK', 'Token Listrik (PLN)', 'DIGITAL', 'INFLOW', 3000, 1000, 90),
  ('TOPUP_EWALLET', 'Top-Up E-Wallet (DANA/OVO/GoPay/ShopeePay)', 'DIGITAL', 'INFLOW', 3000, 1000, 100),
  ('LAYANAN_LAIN', 'Layanan Lainnya', 'OTHER', 'NEUTRAL', 5000, 0, 110)
ON CONFLICT (code) DO NOTHING;

-- Independent Fee Sources (Fee Puput & Fee Aisha kept separate, linked by group_code 'PUPUT_AISHA' for combined view)
INSERT INTO public.fee_sources (code, name, group_code, financial_classification, sort_order) VALUES
  ('FEE_PUPUT', 'Fee Puput', 'PUPUT_AISHA', 'OPERATING_INCOME', 10),
  ('FEE_AISHA', 'Fee Aisha', 'PUPUT_AISHA', 'OPERATING_INCOME', 20),
  ('FEE_BRI', 'Fee BRI', '', 'OPERATING_INCOME', 30),
  ('CASHBACK_BKLPK', 'Cashback BKLPK', '', 'OPERATING_INCOME', 40),
  ('FEE_CREDIBOOK', 'Fee Credibook', '', 'OPERATING_INCOME', 50)
ON CONFLICT (code) DO NOTHING;

-- Operational Expense Categories
INSERT INTO public.expense_categories (code, name, sort_order) VALUES
  ('INTERNET_WIFI', 'Internet / WiFi', 10),
  ('LISTRIK', 'Listrik', 20),
  ('AIR_PDAM', 'Air / PDAM', 30),
  ('AIR_GALON', 'Air Minum / Galon', 40),
  ('KEBERSIHAN', 'Perlengkapan Kebersihan', 50),
  ('TRANSPORTASI', 'Transportasi', 60),
  ('ADMIN_TRANSFER', 'Biaya Admin Transfer', 70),
  ('OPERASIONAL_LAIN', 'Pengeluaran Operasional Lainnya', 80)
ON CONFLICT (code) DO NOTHING;

-- Product Categories
INSERT INTO public.product_categories (code, name, report_group, sort_order) VALUES
  ('MINUMAN', 'Minuman', 'BEVERAGE', 10),
  ('AKSESORIS_HP', 'Seluler & Aksesoris HP', 'ACCESSORIES', 20),
  ('LAINNYA', 'Produk Lainnya', 'OTHER', 30)
ON CONFLICT (code) DO NOTHING;

-- Product Units
INSERT INTO public.product_units (code, name) VALUES
  ('PCS', 'Pcs / Buah'),
  ('BOTOL', 'Botol'),
  ('CUP', 'Gelas / Cup'),
  ('PACK', 'Pack / Bungkus'),
  ('DUS', 'Dus / Karton'),
  ('BOX', 'Box / Kotak'),
  ('LUSIN', 'Lusin')
ON CONFLICT (code) DO NOTHING;
