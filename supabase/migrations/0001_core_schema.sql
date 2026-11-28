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
