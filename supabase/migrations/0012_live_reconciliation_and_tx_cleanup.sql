-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0012: Live Per-Account Shift Reconciliation & TX Cleanup
-- ============================================================================

-- 1. Drop legacy 12-argument overload of rpc_create_brilink_transaction
DROP FUNCTION IF EXISTS public.rpc_create_brilink_transaction(
  UUID, BIGINT, BIGINT, BIGINT, BIGINT, BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT
);

-- 2. Fix any REVERSAL rows whose per-account deltas were not negated during 0009 backfill
UPDATE public.brilink_transactions rev
SET
  atm_puput_delta = -orig.atm_puput_delta,
  cash_delta = -orig.cash_delta,
  amanah_bklpk_delta = -orig.amanah_bklpk_delta
FROM public.brilink_reversals br
JOIN public.brilink_transactions orig ON orig.id = br.original_transaction_id
WHERE rev.id = br.reversal_transaction_id
  AND rev.status = 'REVERSAL'
  AND (
    rev.atm_puput_delta <> -orig.atm_puput_delta
    OR rev.cash_delta <> -orig.cash_delta
    OR rev.amanah_bklpk_delta <> -orig.amanah_bklpk_delta
  );

-- 3. Enhance rpc_get_shift_reconciliation with live per-account balances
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
  v_opening_atm BIGINT := 0;
  v_opening_cash BIGINT := 0;
  v_opening_amanah BIGINT := 0;
  v_tx_count INTEGER := 0;
  v_tx_nominal BIGINT := 0;
  v_tx_net_fee BIGINT := 0;
  v_tx_balance_delta BIGINT := 0;
  v_atm_delta BIGINT := 0;
  v_cash_delta BIGINT := 0;
  v_amanah_delta BIGINT := 0;
  v_sales_total BIGINT := 0;
  v_expenses_total BIGINT := 0;
  v_cash_purchases_total BIGINT := 0;
  v_expected_closing BIGINT := 0;
  v_expected_atm BIGINT := 0;
  v_expected_cash BIGINT := 0;
  v_expected_amanah BIGINT := 0;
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

  SELECT
    COALESCE(total_balance, 0),
    COALESCE(atm_puput, 0),
    COALESCE(cash, 0),
    COALESCE(amanah_bklpk, 0)
  INTO v_opening_total, v_opening_atm, v_opening_cash, v_opening_amanah
  FROM public.shift_balances
  WHERE shift_id = p_shift_id AND snapshot_type = 'OPENING';

  SELECT
    COUNT(*) FILTER (WHERE status = 'SUCCESS'),
    COALESCE(SUM(nominal) FILTER (WHERE status = 'SUCCESS'), 0),
    COALESCE(SUM(net_fee) FILTER (WHERE status IN ('SUCCESS', 'REVERSAL')), 0),
    COALESCE(SUM(balance_delta) FILTER (WHERE status IN ('SUCCESS', 'REVERSAL')), 0),
    COALESCE(SUM(atm_puput_delta) FILTER (WHERE status IN ('SUCCESS', 'REVERSAL')), 0),
    COALESCE(SUM(cash_delta) FILTER (WHERE status IN ('SUCCESS', 'REVERSAL')), 0),
    COALESCE(SUM(amanah_bklpk_delta) FILTER (WHERE status IN ('SUCCESS', 'REVERSAL')), 0)
  INTO v_tx_count, v_tx_nominal, v_tx_net_fee, v_tx_balance_delta, v_atm_delta, v_cash_delta, v_amanah_delta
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

  v_expected_atm := v_opening_atm + v_atm_delta;
  v_expected_cash := v_opening_cash + v_cash_delta + v_sales_total - v_expenses_total - v_cash_purchases_total;
  v_expected_amanah := v_opening_amanah + v_amanah_delta;
  v_expected_closing := v_opening_total + v_tx_balance_delta + v_sales_total - v_expenses_total - v_cash_purchases_total;

  RETURN jsonb_build_object(
    'shift_id', p_shift_id,
    'opening_total_balance', v_opening_total,
    'opening_atm_puput', v_opening_atm,
    'opening_cash', v_opening_cash,
    'opening_amanah_bklpk', v_opening_amanah,
    'total_brilink_tx_count', v_tx_count,
    'total_brilink_nominal', v_tx_nominal,
    'total_brilink_net_fee', v_tx_net_fee,
    'net_brilink_cash_flow', v_tx_balance_delta,
    'atm_puput_delta', v_atm_delta,
    'cash_delta', v_cash_delta,
    'amanah_bklpk_delta', v_amanah_delta,
    'total_product_sales', v_sales_total,
    'total_expenses', v_expenses_total,
    'total_cash_purchases', v_cash_purchases_total,
    'expected_atm_puput', v_expected_atm,
    'expected_cash', v_expected_cash,
    'expected_amanah_bklpk', v_expected_amanah,
    'expected_closing_balance', v_expected_closing
  );
END;
$$;
