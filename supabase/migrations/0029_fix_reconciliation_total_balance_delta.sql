-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0029: Fix rpc_get_shift_reconciliation to sum total balance delta
--                 across ALL accounts (atm_puput_delta + cash_delta + amanah_bklpk_delta)
--                 instead of cash-only balance_delta.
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
  v_opening_atm BIGINT := 0;
  v_opening_cash BIGINT := 0;
  v_opening_amanah BIGINT := 0;
  v_tx_count INTEGER := 0;
  v_tx_nominal BIGINT := 0;
  v_tx_net_fee BIGINT := 0;
  v_tx_balance_delta BIGINT := 0;
  v_sales_total BIGINT := 0;
  v_sales_gross_profit BIGINT := 0;
  v_digital_sales_total BIGINT := 0;
  v_digital_sales_gp BIGINT := 0;
  v_expenses_total BIGINT := 0;
  v_cash_purchases_total BIGINT := 0;
  v_resolved_adj_effect BIGINT := 0;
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

  SELECT
    COALESCE(total_balance, 0),
    COALESCE(atm_puput, 0),
    COALESCE(cash, 0),
    COALESCE(amanah_bklpk, 0)
  INTO v_opening_total, v_opening_atm, v_opening_cash, v_opening_amanah
  FROM public.shift_balances
  WHERE shift_id = p_shift_id AND snapshot_type = 'OPENING';

  SELECT
    GREATEST(0, COUNT(*) FILTER (WHERE status = 'SUCCESS') - COUNT(*) FILTER (WHERE status = 'REVERSAL')),
    GREATEST(0, COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN nominal WHEN status = 'REVERSAL' THEN -nominal ELSE 0 END), 0)),
    COALESCE(SUM(net_fee) FILTER (WHERE status IN ('SUCCESS', 'REVERSAL')), 0),
    COALESCE(SUM(atm_puput_delta + cash_delta + amanah_bklpk_delta) FILTER (WHERE status IN ('SUCCESS', 'REVERSAL')), 0)
  INTO v_tx_count, v_tx_nominal, v_tx_net_fee, v_tx_balance_delta
  FROM public.brilink_transactions
  WHERE shift_id = p_shift_id;

  SELECT
    COALESCE(SUM(total_amount), 0),
    COALESCE(SUM(total_gross_profit), 0)
  INTO v_sales_total, v_sales_gross_profit
  FROM public.sales
  WHERE shift_id = p_shift_id AND status = 'SUCCESS';

  SELECT
    COALESCE(SUM(selling_price), 0),
    COALESCE(SUM(gross_profit), 0)
  INTO v_digital_sales_total, v_digital_sales_gp
  FROM public.digital_sales
  WHERE shift_id = p_shift_id AND status = 'SUCCESS';

  SELECT COALESCE(SUM(amount), 0) INTO v_expenses_total
  FROM public.expenses
  WHERE shift_id = p_shift_id;

  SELECT COALESCE(SUM(total_amount), 0) INTO v_cash_purchases_total
  FROM public.inventory_purchases
  WHERE shift_id = p_shift_id AND payment_source = 'CASH';

  SELECT COALESCE(SUM(balance_effect), 0)::BIGINT
  INTO v_resolved_adj_effect
  FROM public.cash_adjustment_settlements
  WHERE shift_id = p_shift_id;

  v_expected_closing := v_opening_total + v_tx_balance_delta - v_expenses_total + v_resolved_adj_effect;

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
    'total_product_sales', v_sales_total + v_digital_sales_total,
    'total_product_gross_profit', v_sales_gross_profit + v_digital_sales_gp,
    'total_expenses', v_expenses_total,
    'total_cash_purchases', v_cash_purchases_total,
    'resolved_adjustment_effect', v_resolved_adj_effect,
    'expected_closing_balance', v_expected_closing
  );
END;
$$;
