export type UserRole = 'SUPER_ADMIN' | 'EMPLOYEE';
export type ShiftType = 'MORNING' | 'AFTERNOON';
export type ShiftStatus = 'OPEN' | 'CLOSED' | 'HANDED_OVER';
export type TxStatus = 'SUCCESS' | 'FAILED' | 'REVERSAL';
export type PaymentMethod = 'CASH' | 'TRANSFER' | 'MIXED';
export type OperationalCheckStatus = 'NORMAL' | 'PROBLEM';
export type MovementType = 'PURCHASE' | 'SALE' | 'DAMAGE' | 'LOSS' | 'ADJUSTMENT';
export type FeeClassification = 'OPERATING_INCOME' | 'OTHER_INCOME' | 'NON_INCOME';
export type ReportGroup = 'BEVERAGE' | 'ACCESSORIES' | 'OTHER';

export interface Branch {
  id: string;
  code: string;
  name: string;
  address: string;
  phone: string;
  allow_negative_stock: boolean;
  is_active: boolean;
}

export interface UserProfile {
  id: string;
  username: string;
  full_name: string;
  role: UserRole;
  branch_id: string | null;
  default_shift: ShiftType | null;
  phone: string;
  is_active: boolean;
  created_at: string;
  branch?: Branch | null;
}

export interface BrilinkTransactionType {
  id: string;
  code: string;
  name: string;
  category: 'CASH_OUT' | 'TRANSFER' | 'CASH_IN' | 'BILL_PAYMENT' | 'DIGITAL' | 'OTHER';
  flow_direction: 'INFLOW' | 'OUTFLOW' | 'NEUTRAL';
  default_customer_fee: number;
  default_external_fee: number;
  is_active: boolean;
  sort_order: number;
}

export interface BrilinkTransaction {
  id: string;
  branch_id: string;
  shift_id: string | null;
  employee_id: string;
  transaction_type_id: string;
  reference_number: string;
  nominal: number;
  customer_fee: number;
  external_fee: number;
  net_fee: number;
  cash_in: number;
  cash_out: number;
  balance_delta: number;
  payment_method: PaymentMethod;
  balance_account?: 'ATM_PUPUT' | 'AMANAH_BKLPK';
  status: TxStatus;
  failure_reason: string;
  notes: string;
  idempotency_key: string;
  transaction_at: string;
  transaction_date: string;
  edited_at?: string | null;
  edit_reason?: string | null;
  edit_history?: Array<{
    edited_at: string;
    edited_by?: string;
    edited_by_name?: string;
    reason: string;
    before: Record<string, unknown>;
    after: Record<string, unknown>;
  }> | null;
  transaction_type?: { code: string; name: string; category: string } | null;
  employee?: { full_name: string; username: string } | null;
  branch?: { code: string; name: string } | null;
  reversal?: { id: string; reason: string; created_at: string }[] | null;
}

export interface Shift {
  id: string;
  branch_id: string;
  employee_id: string;
  shift_date: string;
  shift_type: ShiftType;
  status: ShiftStatus;
  opened_at: string;
  closed_at: string | null;
  opening_notes: string;
  closing_notes: string;
  employee?: { full_name: string; username: string } | null;
  branch?: { code: string; name: string } | null;
  shift_balances?: ShiftBalance[];
  shift_reports?: ShiftReport[];
  operational_checks?: OperationalCheck[];
}

export interface OptionalAppBalance {
  id: string;
  name: string;
  amount: number;
}

export interface ShiftBalance {
  id: string;
  shift_id: string;
  branch_id: string;
  employee_id: string;
  snapshot_type: 'OPENING' | 'CLOSING';
  atm_puput: number;
  cash: number;
  amanah_bklpk: number;
  total_balance: number;
  surplus_shortage: number;
  total_reported_balance: number;
  app_balances?: OptionalAppBalance[];
  recorded_at: string;
}

export interface ShiftReport {
  id: string;
  shift_id: string;
  branch_id: string;
  employee_id: string;
  report_date: string;
  opening_total_balance: number;
  expected_closing_balance: number;
  actual_closing_balance: number;
  discrepancy_amount: number;
  discrepancy_reason: string;
  surplus_shortage: number;
  total_reported_balance: number;
  total_brilink_tx_count: number;
  total_brilink_nominal: number;
  total_brilink_net_fee: number;
  total_product_sales: number;
  total_product_gross_profit?: number;
  total_expenses: number;
  total_cash_purchases: number;
  notes: string;
}

export interface ShiftHandover {
  id: string;
  branch_id: string;
  outgoing_shift_id: string;
  outgoing_employee_id: string;
  incoming_employee_id: string | null;
  status: 'PENDING' | 'CONFIRMED';
  handed_atm_puput: number;
  handed_cash: number;
  handed_amanah_bklpk: number;
  handed_total_balance: number;
  handed_app_balances?: OptionalAppBalance[];
  received_atm_puput: number | null;
  received_cash: number | null;
  received_amanah_bklpk: number | null;
  received_total_balance: number | null;
  received_app_balances?: OptionalAppBalance[];
  discrepancy_amount: number;
  discrepancy_reason: string;
  handed_at: string;
  confirmed_at: string | null;
  notes: string;
  outgoing_employee?: { full_name: string; username: string } | null;
  incoming_employee?: { full_name: string; username: string } | null;
  branch?: { code: string; name: string } | null;
}

export interface OperationalCheck {
  id: string;
  shift_id: string;
  edc_status: OperationalCheckStatus;
  edc_notes: string;
  cctv_status: OperationalCheckStatus;
  cctv_notes: string;
  flip_status: OperationalCheckStatus;
  flip_notes: string;
  environment_status: OperationalCheckStatus;
  environment_notes: string;
  checked_at: string;
}

export interface FeeSource {
  id: string;
  code: string;
  name: string;
  group_code: string;
  financial_classification: FeeClassification;
  is_active: boolean;
  sort_order: number;
}

export interface ExpenseCategory {
  id: string;
  code: string;
  name: string;
  is_active: boolean;
  sort_order: number;
}

export interface Expense {
  id: string;
  branch_id: string;
  shift_id: string | null;
  employee_id: string;
  category_id: string;
  expense_date: string;
  description: string;
  amount: number;
  notes: string;
  created_at: string;
  category?: { name: string } | null;
  employee?: { full_name: string } | null;
  branch?: { code: string; name: string } | null;
}

export interface CashAdjustmentSettlement {
  id: string;
  adjustment_id: string;
  branch_id: string;
  shift_id: string | null;
  employee_id: string;
  adjustment_type: 'SURPLUS' | 'MINUS';
  amount: number;
  balance_effect: number;
  notes: string;
  settled_at: string;
  employee?: { full_name: string } | null;
}

export interface CashAdjustment {
  id: string;
  branch_id: string;
  shift_id: string | null;
  employee_id: string;
  adjustment_date: string;
  adjustment_type: 'SURPLUS' | 'MINUS';
  amount: number;
  settled_amount?: number;
  signed_amount: number;
  remark: string;
  status: 'OPEN' | 'RESOLVED';
  resolved_at: string | null;
  resolved_by: string | null;
  resolution_notes: string;
  created_at: string;
  employee?: { full_name: string } | null;
  resolver?: { full_name: string } | null;
  settlements?: CashAdjustmentSettlement[];
  branch?: { code: string; name: string } | null;
}

export interface ProductCategory {
  id: string;
  code: string;
  name: string;
  report_group: ReportGroup;
  is_active: boolean;
}

export interface ProductUnit {
  id: string;
  code: string;
  name: string;
}

export interface ProductWithDetails {
  id: string;
  branch_id: string;
  category_id: string;
  sku: string;
  name: string;
  description: string;
  base_unit_id: string;
  purchase_unit_id: string;
  selling_unit_id: string;
  min_stock_base: number;
  is_active: boolean;
  created_at: string;
  branch?: { code: string; name: string } | null;
  category?: { id: string; name: string; report_group: ReportGroup } | null;
  base_unit?: { id: string; code: string; name: string } | null;
  purchase_unit?: { id: string; code: string; name: string } | null;
  selling_unit?: { id: string; code: string; name: string } | null;
  inventory_balances?: { stock_base: number; avg_cost_base: number; total_value: number }[] | null;
  product_prices?: { selling_price: number; updated_at: string }[] | null;
  product_unit_conversions?: { from_unit_id: string; to_base_multiplier: number }[] | null;
}

export interface OperationalNotification {
  id: string;
  branch_id: string;
  notification_type: 'BALANCE_DISCREPANCY' | 'UNCONFIRMED_HANDOVER';
  severity: 'WARNING' | 'CRITICAL';
  title: string;
  message: string;
  reference_table: string;
  reference_id: string | null;
  is_read: boolean;
  is_resolved: boolean;
  resolved_at: string | null;
  created_at: string;
  branch?: { code: string; name: string } | null;
}

export interface AuditLog {
  id: string;
  user_id: string | null;
  branch_id: string | null;
  action: string;
  entity_table: string;
  entity_id: string | null;
  details: Record<string, unknown>;
  created_at: string;
  user?: { full_name: string; username: string; role: UserRole } | null;
  branch?: { code: string; name: string } | null;
}

export interface BranchFinancialSummary {
  branch_id: string;
  branch_code: string;
  branch_name: string;
  brilink_tx_count: number;
  brilink_nominal: number;
  brilink_net_fee: number;
  fee_sources_operating: number;
  fee_sources_other: number;
  accessories_sales: number;
  accessories_cogs: number;
  accessories_gross_profit: number;
  beverage_sales: number;
  beverage_cogs: number;
  beverage_gross_profit: number;
  other_sales: number;
  other_gross_profit: number;
  operational_expenses: number;
  total_gross_operating_income: number;
  estimated_net_profit: number;
  stock_value: number;
  low_stock_count: number;
  latest_total_balance: number;
  latest_atm_puput: number;
  latest_cash: number;
  latest_amanah_bklpk: number;
  active_shift_type: ShiftType | null;
  active_shift_status: ShiftStatus | null;
  pending_handovers: number;
}

export interface FeeSourceSummary {
  fee_source_id: string;
  code: string;
  name: string;
  group_code: string;
  financial_classification: FeeClassification;
  sort_order: number;
  total_amount: number;
}

export interface FinancialSummaryResponse {
  start_date: string;
  end_date: string;
  branches: BranchFinancialSummary[];
  fee_sources: FeeSourceSummary[];
}

export interface ShiftReconciliation {
  shift_id: string;
  opening_total_balance: number;
  opening_atm_puput?: number;
  opening_cash?: number;
  opening_amanah_bklpk?: number;
  total_brilink_tx_count: number;
  total_brilink_nominal: number;
  total_brilink_net_fee: number;
  net_brilink_cash_flow: number;
  atm_puput_delta?: number;
  cash_delta?: number;
  amanah_bklpk_delta?: number;
  total_product_sales: number;
  total_product_gross_profit?: number;
  total_expenses: number;
  total_cash_purchases: number;
  resolved_adjustment_effect?: number;
  expected_atm_puput?: number;
  expected_cash?: number;
  expected_amanah_bklpk?: number;
  expected_closing_balance: number;
}
