-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0018: Resolving a Surplus deducts Cash/Total balance (-amount);
--                 Resolving a Minus adds to Cash/Total balance (+amount).
--                 Reflected live in rpc_get_financial_summary &
--                 rpc_get_shift_reconciliation.
-- ============================================================================

ALTER TABLE public.cash_adjustments
  ADD COLUMN IF NOT EXISTS resolved_shift_id UUID REFERENCES public.shifts(id) ON DELETE SET NULL;

-- Backfill resolved_shift_id for any already-resolved adjustments into the branch's current OPEN shift
UPDATE public.cash_adjustments ca
SET resolved_shift_id = sh.id
FROM public.shifts sh
WHERE ca.status = 'RESOLVED'
  AND ca.resolved_shift_id IS NULL
  AND sh.branch_id = ca.branch_id
  AND sh.status = 'OPEN'
  AND ca.resolved_at >= sh.opened_at;

-- 1. Update rpc_resolve_cash_adjustment to link resolved_shift_id
CREATE OR REPLACE FUNCTION public.rpc_resolve_cash_adjustment(
  p_adjustment_id UUID,
  p_resolution_notes TEXT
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
  v_adj RECORD;
  v_open_shift_id UUID;
  v_balance_effect BIGINT;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  SELECT * INTO v_adj FROM public.cash_adjustments WHERE id = p_adjustment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data surplus / minus tidak ditemukan.';
  END IF;

  IF v_role <> 'SUPER_ADMIN' AND v_adj.branch_id <> v_branch_id THEN
    RAISE EXCEPTION 'Akses ditolak untuk menyelesaikan catatan cabang ini.';
  END IF;

  IF v_adj.status = 'RESOLVED' THEN
    RAISE EXCEPTION 'Catatan ini sudah diselesaikan sebelumnya.';
  END IF;

  IF char_length(trim(COALESCE(p_resolution_notes, ''))) = 0 THEN
    RAISE EXCEPTION 'Keterangan penarikan / penyelesaian wajib diisi.';
  END IF;

  SELECT id INTO v_open_shift_id
  FROM public.shifts
  WHERE branch_id = v_adj.branch_id AND status = 'OPEN'
  LIMIT 1;

  -- Surplus drawn out -> reduces balance (-amount)
  -- Minus settled/covered -> increases balance (+amount)
  v_balance_effect := CASE
    WHEN v_adj.adjustment_type = 'SURPLUS' THEN -v_adj.amount
    ELSE v_adj.amount
  END;

  UPDATE public.cash_adjustments
  SET
    status = 'RESOLVED',
    resolved_at = NOW(),
    resolved_by = v_user_id,
    resolved_shift_id = v_open_shift_id,
    resolution_notes = trim(p_resolution_notes)
  WHERE id = p_adjustment_id;

  PERFORM public.internal_write_audit(
    v_user_id, v_adj.branch_id, 'CASH_ADJUSTMENT_RESOLVED', 'cash_adjustments', p_adjustment_id,
    jsonb_build_object(
      'adjustment_type', v_adj.adjustment_type,
      'amount', v_adj.amount,
      'balance_effect', v_balance_effect,
      'resolved_shift_id', v_open_shift_id,
      'resolution_notes', trim(p_resolution_notes)
    )
  );

  RETURN jsonb_build_object(
    'id', p_adjustment_id,
    'status', 'RESOLVED',
    'balance_effect', v_balance_effect
  );
END;
$$;

-- 2. Update rpc_get_financial_summary so resolved adjustments after the latest
--    shift_balances snapshot adjust latest_cash and latest_total_balance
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
  v_user_id UUID; v_role TEXT; v_user_branch UUID; v_effective_branch UUID;
  v_branches_json JSONB; v_fee_sources_json JSONB;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id INTO v_user_id, v_role, v_user_branch FROM public.require_active_user() r;
  IF v_role = 'SUPER_ADMIN' THEN v_effective_branch := p_branch_id; ELSE v_effective_branch := v_user_branch; END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.branch_code), '[]'::JSONB) INTO v_branches_json
  FROM (
    SELECT
      b.id AS branch_id, b.code AS branch_code, b.name AS branch_name,
      COALESCE(ds.brilink_tx_count, 0)::INTEGER AS brilink_tx_count,
      COALESCE(ds.brilink_nominal, 0)::BIGINT AS brilink_nominal,
      COALESCE(ds.brilink_net_fee, 0)::BIGINT AS brilink_net_fee,
      COALESCE(ds.fee_sources_operating, 0)::BIGINT AS fee_sources_operating,
      COALESCE(ds.fee_sources_other, 0)::BIGINT AS fee_sources_other,
      COALESCE(ds.accessories_sales, 0)::BIGINT AS accessories_sales,
      COALESCE(ds.accessories_cogs, 0)::BIGINT AS accessories_cogs,
      COALESCE(ds.accessories_gross_profit, 0)::BIGINT AS accessories_gross_profit,
      COALESCE(ds.beverage_sales, 0)::BIGINT AS beverage_sales,
      COALESCE(ds.beverage_cogs, 0)::BIGINT AS beverage_cogs,
      COALESCE(ds.beverage_gross_profit, 0)::BIGINT AS beverage_gross_profit,
      COALESCE(ds.other_sales, 0)::BIGINT AS other_sales,
      COALESCE(ds.other_gross_profit, 0)::BIGINT AS other_gross_profit,
      COALESCE(ds.operational_expenses, 0)::BIGINT AS operational_expenses,
      (COALESCE(ds.brilink_net_fee, 0) + COALESCE(ds.fee_sources_operating, 0) + COALESCE(ds.accessories_gross_profit, 0) + COALESCE(ds.beverage_gross_profit, 0) + COALESCE(ds.other_gross_profit, 0))::BIGINT AS total_gross_operating_income,
      (COALESCE(ds.brilink_net_fee, 0) + COALESCE(ds.fee_sources_operating, 0) + COALESCE(ds.accessories_gross_profit, 0) + COALESCE(ds.beverage_gross_profit, 0) + COALESCE(ds.other_gross_profit, 0) - COALESCE(ds.operational_expenses, 0))::BIGINT AS estimated_net_profit,
      COALESCE(inv.stock_value, 0)::BIGINT AS stock_value,
      COALESCE(inv.low_stock_count, 0)::INTEGER AS low_stock_count,
      (COALESCE(bal.latest_total_balance, 0) + COALESCE(adj_fx.effect, 0))::BIGINT AS latest_total_balance,
      COALESCE(bal.latest_atm_puput, 0)::BIGINT AS latest_atm_puput,
      (COALESCE(bal.latest_cash, 0) + COALESCE(adj_fx.effect, 0))::BIGINT AS latest_cash,
      COALESCE(bal.latest_amanah_bklpk, 0)::BIGINT AS latest_amanah_bklpk,
      sh.active_shift_type, sh.active_shift_status, COALESCE(ho.pending_handovers, 0)::INTEGER AS pending_handovers
    FROM public.branches b
    LEFT JOIN LATERAL (
      SELECT SUM(brilink_tx_count) AS brilink_tx_count, SUM(brilink_nominal) AS brilink_nominal, SUM(brilink_net_fee) AS brilink_net_fee,
             SUM(fee_sources_operating) AS fee_sources_operating, SUM(fee_sources_other) AS fee_sources_other,
             SUM(accessories_sales) AS accessories_sales, SUM(accessories_cogs) AS accessories_cogs, SUM(accessories_gross_profit) AS accessories_gross_profit,
             SUM(beverage_sales) AS beverage_sales, SUM(beverage_cogs) AS beverage_cogs, SUM(beverage_gross_profit) AS beverage_gross_profit,
             SUM(other_sales) AS other_sales, SUM(other_gross_profit) AS other_gross_profit, SUM(operational_expenses) AS operational_expenses
      FROM public.daily_branch_summaries WHERE branch_id = b.id AND summary_date BETWEEN p_start_date AND p_end_date
    ) ds ON TRUE
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM(ib.total_value), 0)::BIGINT AS stock_value,
             COUNT(*) FILTER (WHERE ib.stock_base <= p.min_stock_base AND p.min_stock_base > 0)::INTEGER AS low_stock_count
      FROM public.inventory_balances ib JOIN public.products p ON p.id = ib.product_id WHERE ib.branch_id = b.id AND p.is_active = TRUE
    ) inv ON TRUE
    LEFT JOIN LATERAL (
      SELECT id AS shift_id, shift_type AS active_shift_type, status AS active_shift_status
      FROM public.shifts WHERE branch_id = b.id ORDER BY opened_at DESC LIMIT 1
    ) sh ON TRUE
    LEFT JOIN LATERAL (
      SELECT
        sb.total_balance AS latest_total_balance,
        sb.atm_puput AS latest_atm_puput,
        sb.cash AS latest_cash,
        sb.amanah_bklpk AS latest_amanah_bklpk,
        sb.recorded_at AS latest_recorded_at
      FROM public.shift_balances sb
      WHERE sb.branch_id = b.id
      ORDER BY sb.recorded_at DESC
      LIMIT 1
    ) bal ON TRUE
    LEFT JOIN LATERAL (
      SELECT COALESCE(
        SUM(CASE WHEN ca.adjustment_type = 'SURPLUS' THEN -ca.amount ELSE ca.amount END),
        0
      )::BIGINT AS effect
      FROM public.cash_adjustments ca
      WHERE ca.branch_id = b.id
        AND ca.status = 'RESOLVED'
        AND bal.latest_recorded_at IS NOT NULL
        AND ca.resolved_at > bal.latest_recorded_at
    ) adj_fx ON TRUE
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::INTEGER AS pending_handovers FROM public.shift_handover WHERE branch_id = b.id AND status = 'PENDING'
    ) ho ON TRUE
    WHERE b.is_active = TRUE AND (v_effective_branch IS NULL OR b.id = v_effective_branch)
  ) t;

  SELECT COALESCE(jsonb_agg(row_to_json(f) ORDER BY f.sort_order), '[]'::JSONB) INTO v_fee_sources_json
  FROM (
    SELECT fs.id AS fee_source_id, fs.code, fs.name, fs.group_code, fs.financial_classification, fs.sort_order, COALESCE(SUM(fr.amount), 0)::BIGINT AS total_amount
    FROM public.fee_sources fs
    LEFT JOIN public.fee_records fr ON fr.fee_source_id = fs.id AND fr.record_date BETWEEN p_start_date AND p_end_date AND (v_effective_branch IS NULL OR fr.branch_id = v_effective_branch)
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

-- 3. Update rpc_get_shift_reconciliation to include resolved adjustments in expected_closing_balance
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

  -- Resolved surplus/minus adjustments during this shift:
  -- SURPLUS withdrawn -> -amount; MINUS covered -> +amount
  SELECT COALESCE(
    SUM(CASE WHEN adjustment_type = 'SURPLUS' THEN -amount ELSE amount END),
    0
  )::BIGINT
  INTO v_resolved_adj_effect
  FROM public.cash_adjustments
  WHERE status = 'RESOLVED'
    AND resolved_shift_id = p_shift_id;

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
    'total_product_sales', v_sales_total,
    'total_product_gross_profit', v_sales_gross_profit,
    'total_expenses', v_expenses_total,
    'total_cash_purchases', v_cash_purchases_total,
    'resolved_adjustment_effect', v_resolved_adj_effect,
    'expected_closing_balance', v_expected_closing
  );
END;
$$;
