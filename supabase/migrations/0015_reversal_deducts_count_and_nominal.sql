-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0015: Ensure REVERSAL deducts brilink_tx_count (-1) and
--                 brilink_nominal (-nominal) in daily_branch_summaries and
--                 rpc_get_shift_reconciliation.
-- ============================================================================

-- 1. Update trigger so REVERSAL subtracts 1 from tx_count and -nominal from nominal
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
    NEW.branch_id, NEW.transaction_date, GREATEST(0, v_cnt), GREATEST(0, v_nom), v_fee, NOW()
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

-- Note: EXCLUDED.brilink_tx_count in the INSERT above used GREATEST(0, v_cnt),
-- which would clamp -1 to 0 on conflict! Fix: insert raw v_cnt/v_nom and clamp on UPDATE,
-- or handle negative deltas properly:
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
    brilink_tx_count = GREATEST(0, daily_branch_summaries.brilink_tx_count + v_cnt),
    brilink_nominal = GREATEST(0, daily_branch_summaries.brilink_nominal + v_nom),
    brilink_net_fee = daily_branch_summaries.brilink_net_fee + v_fee,
    updated_at = NOW();

  PERFORM public.internal_upsert_monthly_report(NEW.branch_id, NEW.transaction_date);
  RETURN NEW;
END;
$$;

-- 2. Update rpc_get_shift_reconciliation to subtract REVERSAL from tx_count and nominal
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
    COALESCE(SUM(balance_delta) FILTER (WHERE status IN ('SUCCESS', 'REVERSAL')), 0)
  INTO v_tx_count, v_tx_nominal, v_tx_net_fee, v_tx_balance_delta
  FROM public.brilink_transactions
  WHERE shift_id = p_shift_id;

  SELECT
    COALESCE(SUM(total_amount), 0),
    COALESCE(SUM(total_gross_profit), 0)
  INTO v_sales_total, v_sales_gross_profit
  FROM public.sales
  WHERE shift_id = p_shift_id;

  SELECT COALESCE(SUM(amount), 0) INTO v_expenses_total
  FROM public.expenses
  WHERE shift_id = p_shift_id;

  SELECT COALESCE(SUM(total_amount), 0) INTO v_cash_purchases_total
  FROM public.inventory_purchases
  WHERE shift_id = p_shift_id AND payment_source = 'CASH';

  v_expected_closing := v_opening_total + v_tx_balance_delta - v_expenses_total;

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
    'total_product_sales', v_sales_total,
    'total_product_gross_profit', v_sales_gross_profit,
    'total_expenses', v_expenses_total,
    'total_cash_purchases', v_cash_purchases_total,
    'expected_closing_balance', v_expected_closing
  );
END;
$$;

-- 3. Re-sync existing daily_branch_summaries for all branches/dates with BRILink transactions
UPDATE public.daily_branch_summaries dbs
SET
  brilink_tx_count = GREATEST(0, agg.net_cnt),
  brilink_nominal = GREATEST(0, agg.net_nom),
  brilink_net_fee = agg.net_fee,
  updated_at = NOW()
FROM (
  SELECT
    branch_id,
    transaction_date,
    COUNT(*) FILTER (WHERE status = 'SUCCESS') - COUNT(*) FILTER (WHERE status = 'REVERSAL') AS net_cnt,
    COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN nominal WHEN status = 'REVERSAL' THEN -nominal ELSE 0 END), 0) AS net_nom,
    COALESCE(SUM(net_fee) FILTER (WHERE status IN ('SUCCESS', 'REVERSAL')), 0) AS net_fee
  FROM public.brilink_transactions
  GROUP BY branch_id, transaction_date
) agg
WHERE dbs.branch_id = agg.branch_id
  AND dbs.summary_date = agg.transaction_date;
