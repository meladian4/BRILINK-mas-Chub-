-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0011: Count Only Active SUCCESS Transactions (Exclude Reversed/Failed)
-- ============================================================================

-- 1. Update daily summary trigger so REVERSAL decrements tx_count & nominal
CREATE OR REPLACE FUNCTION public.trg_sync_daily_summary_brilink()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cnt INTEGER := CASE
    WHEN NEW.status = 'SUCCESS' THEN 1
    WHEN NEW.status = 'REVERSAL' THEN -1
    ELSE 0
  END;
  v_nom BIGINT := CASE
    WHEN NEW.status = 'SUCCESS' THEN NEW.nominal
    WHEN NEW.status = 'REVERSAL' THEN -NEW.nominal
    ELSE 0
  END;
  v_fee BIGINT := CASE
    WHEN NEW.status IN ('SUCCESS', 'REVERSAL') THEN NEW.net_fee
    ELSE 0
  END;
BEGIN
  IF v_cnt = 0 AND v_nom = 0 AND v_fee = 0 THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.daily_branch_summaries (
    branch_id, summary_date, brilink_tx_count, brilink_nominal, brilink_net_fee, updated_at
  ) VALUES (
    NEW.branch_id, NEW.transaction_date, v_cnt, v_nom, v_fee, NOW()
  )
  ON CONFLICT (branch_id, summary_date) DO UPDATE SET
    brilink_tx_count = GREATEST(0, daily_branch_summaries.brilink_tx_count + EXCLUDED.brilink_tx_count),
    brilink_nominal = GREATEST(0, daily_branch_summaries.brilink_nominal + EXCLUDED.brilink_nominal),
    brilink_net_fee = daily_branch_summaries.brilink_net_fee + EXCLUDED.brilink_net_fee,
    updated_at = NOW();

  PERFORM public.internal_upsert_monthly_report(NEW.branch_id, NEW.transaction_date);
  RETURN NEW;
END;
$$;

-- 2. Update rpc_get_shift_reconciliation to count only active SUCCESS (un-reversed) transactions
CREATE OR REPLACE FUNCTION public.rpc_get_shift_reconciliation(p_shift_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID; v_role TEXT; v_branch_id UUID; v_shift RECORD;
  v_opening_total BIGINT := 0;
  v_tx_count INTEGER := 0;
  v_tx_nominal BIGINT := 0;
  v_tx_net_fee BIGINT := 0;
  v_tx_balance_delta BIGINT := 0;
  v_sales_total BIGINT := 0;
  v_sales_gp BIGINT := 0;
  v_expenses_total BIGINT := 0;
  v_cash_purchases_total BIGINT := 0;
  v_expected_closing BIGINT := 0;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id INTO v_user_id, v_role, v_branch_id FROM public.require_active_user() r;
  SELECT * INTO v_shift FROM public.shifts WHERE id = p_shift_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Shift tidak ditemukan.'; END IF;
  IF v_role <> 'SUPER_ADMIN' AND v_shift.branch_id <> v_branch_id THEN RAISE EXCEPTION 'Akses ditolak.'; END IF;

  SELECT COALESCE(total_balance, 0) INTO v_opening_total
  FROM public.shift_balances WHERE shift_id = p_shift_id AND snapshot_type = 'OPENING';

  SELECT
    GREATEST(0,
      COUNT(*) FILTER (WHERE status = 'SUCCESS')
      - COUNT(*) FILTER (WHERE status = 'REVERSAL')
    )::INTEGER,
    GREATEST(0,
      COALESCE(SUM(nominal) FILTER (WHERE status = 'SUCCESS'), 0)
      - COALESCE(SUM(nominal) FILTER (WHERE status = 'REVERSAL'), 0)
    )::BIGINT,
    COALESCE(SUM(net_fee) FILTER (WHERE status IN ('SUCCESS', 'REVERSAL')), 0)::BIGINT,
    COALESCE(SUM(balance_delta) FILTER (WHERE status IN ('SUCCESS', 'REVERSAL')), 0)::BIGINT
  INTO v_tx_count, v_tx_nominal, v_tx_net_fee, v_tx_balance_delta
  FROM public.brilink_transactions
  WHERE shift_id = p_shift_id;

  SELECT COALESCE(SUM(total_amount), 0), COALESCE(SUM(total_gross_profit), 0)
  INTO v_sales_total, v_sales_gp
  FROM public.sales WHERE shift_id = p_shift_id;

  SELECT COALESCE(SUM(amount), 0) INTO v_expenses_total FROM public.expenses WHERE shift_id = p_shift_id;
  SELECT COALESCE(SUM(total_amount), 0) INTO v_cash_purchases_total
  FROM public.inventory_purchases WHERE shift_id = p_shift_id AND payment_source = 'CASH';

  v_expected_closing := v_opening_total + v_tx_balance_delta + v_sales_total - v_expenses_total - v_cash_purchases_total;

  RETURN jsonb_build_object(
    'shift_id', p_shift_id,
    'opening_total_balance', v_opening_total,
    'total_brilink_tx_count', v_tx_count,
    'total_brilink_nominal', v_tx_nominal,
    'total_brilink_net_fee', v_tx_net_fee,
    'net_brilink_cash_flow', v_tx_balance_delta,
    'total_product_sales', v_sales_total,
    'total_product_gross_profit', v_sales_gp,
    'total_expenses', v_expenses_total,
    'total_cash_purchases', v_cash_purchases_total,
    'expected_closing_balance', v_expected_closing
  );
END;
$$;

-- 3. Recalculate existing daily_branch_summaries so historical counts & nominals match active SUCCESS only
UPDATE public.daily_branch_summaries d
SET
  brilink_tx_count = COALESCE((
    SELECT GREATEST(0, COUNT(*) FILTER (WHERE t.status = 'SUCCESS') - COUNT(*) FILTER (WHERE t.status = 'REVERSAL'))
    FROM public.brilink_transactions t
    WHERE t.branch_id = d.branch_id AND t.transaction_date = d.summary_date
  ), 0),
  brilink_nominal = COALESCE((
    SELECT GREATEST(0, COALESCE(SUM(t.nominal) FILTER (WHERE t.status = 'SUCCESS'), 0) - COALESCE(SUM(t.nominal) FILTER (WHERE t.status = 'REVERSAL'), 0))
    FROM public.brilink_transactions t
    WHERE t.branch_id = d.branch_id AND t.transaction_date = d.summary_date
  ), 0),
  brilink_net_fee = COALESCE((
    SELECT COALESCE(SUM(t.net_fee) FILTER (WHERE t.status IN ('SUCCESS', 'REVERSAL')), 0)
    FROM public.brilink_transactions t
    WHERE t.branch_id = d.branch_id AND t.transaction_date = d.summary_date
  ), 0),
  updated_at = NOW();
