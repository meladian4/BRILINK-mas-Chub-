-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0019: Partial / Custom-Amount Settlement for Surplus & Minus
-- ============================================================================

-- 1. Add settled_amount to cash_adjustments
ALTER TABLE public.cash_adjustments
  ADD COLUMN IF NOT EXISTS settled_amount BIGINT NOT NULL DEFAULT 0 CHECK (settled_amount >= 0);

UPDATE public.cash_adjustments
SET settled_amount = amount
WHERE status = 'RESOLVED' AND settled_amount = 0;

-- 2. Create cash_adjustment_settlements table for partial & full settlements
CREATE TABLE IF NOT EXISTS public.cash_adjustment_settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  adjustment_id UUID NOT NULL REFERENCES public.cash_adjustments(id) ON DELETE CASCADE,
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  shift_id UUID REFERENCES public.shifts(id) ON DELETE SET NULL,
  employee_id UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  adjustment_type TEXT NOT NULL CHECK (adjustment_type IN ('SURPLUS', 'MINUS')),
  amount BIGINT NOT NULL CHECK (amount > 0),
  balance_effect BIGINT GENERATED ALWAYS AS (
    CASE WHEN adjustment_type = 'SURPLUS' THEN -amount ELSE amount END
  ) STORED,
  notes TEXT NOT NULL,
  settled_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cash_adj_settlements_branch_time
  ON public.cash_adjustment_settlements (branch_id, settled_at DESC);

CREATE INDEX IF NOT EXISTS idx_cash_adj_settlements_shift
  ON public.cash_adjustment_settlements (shift_id);

CREATE INDEX IF NOT EXISTS idx_cash_adj_settlements_adj
  ON public.cash_adjustment_settlements (adjustment_id, settled_at DESC);

ALTER TABLE public.cash_adjustment_settlements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS cash_adj_settlements_select ON public.cash_adjustment_settlements;
CREATE POLICY cash_adj_settlements_select ON public.cash_adjustment_settlements
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR (public.current_user_is_active() AND branch_id = public.current_user_branch_id())
  );

GRANT SELECT ON public.cash_adjustment_settlements TO authenticated;

-- Backfill settlements for already-resolved cash_adjustments
INSERT INTO public.cash_adjustment_settlements (
  adjustment_id, branch_id, shift_id, employee_id, adjustment_type, amount, notes, settled_at
)
SELECT
  ca.id,
  ca.branch_id,
  ca.resolved_shift_id,
  COALESCE(ca.resolved_by, ca.employee_id),
  ca.adjustment_type,
  ca.amount,
  COALESCE(NULLIF(trim(ca.resolution_notes), ''), 'Penyelesaian selisih'),
  COALESCE(ca.resolved_at, ca.created_at)
FROM public.cash_adjustments ca
WHERE ca.status = 'RESOLVED'
  AND NOT EXISTS (
    SELECT 1 FROM public.cash_adjustment_settlements s WHERE s.adjustment_id = ca.id
  );

-- 3. Update rpc_resolve_cash_adjustment to accept custom p_settled_amount
DROP FUNCTION IF EXISTS public.rpc_resolve_cash_adjustment(UUID, TEXT);
DROP FUNCTION IF EXISTS public.rpc_resolve_cash_adjustment(UUID, TEXT, BIGINT);

CREATE OR REPLACE FUNCTION public.rpc_resolve_cash_adjustment(
  p_adjustment_id UUID,
  p_resolution_notes TEXT,
  p_settled_amount BIGINT DEFAULT NULL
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
  v_remaining BIGINT;
  v_settle_amt BIGINT;
  v_new_settled BIGINT;
  v_new_status TEXT;
  v_balance_effect BIGINT;
  v_settlement_id UUID;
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

  v_remaining := v_adj.amount - COALESCE(v_adj.settled_amount, 0);
  IF v_adj.status = 'RESOLVED' OR v_remaining <= 0 THEN
    RAISE EXCEPTION 'Catatan selisih ini sudah selesai sepenuhnya.';
  END IF;

  v_settle_amt := COALESCE(p_settled_amount, v_remaining);
  IF v_settle_amt <= 0 THEN
    RAISE EXCEPTION 'Nominal penyelesaian harus lebih besar dari Rp0.';
  END IF;

  IF v_settle_amt > v_remaining THEN
    RAISE EXCEPTION 'Nominal penyelesaian (Rp%) melebihi sisa selisih (Rp%).', v_settle_amt, v_remaining;
  END IF;

  IF char_length(trim(COALESCE(p_resolution_notes, ''))) = 0 THEN
    RAISE EXCEPTION 'Keterangan penarikan / penyelesaian wajib diisi.';
  END IF;

  SELECT id INTO v_open_shift_id
  FROM public.shifts
  WHERE branch_id = v_adj.branch_id AND status = 'OPEN'
  LIMIT 1;

  v_balance_effect := CASE
    WHEN v_adj.adjustment_type = 'SURPLUS' THEN -v_settle_amt
    ELSE v_settle_amt
  END;

  INSERT INTO public.cash_adjustment_settlements (
    adjustment_id, branch_id, shift_id, employee_id, adjustment_type, amount, notes
  ) VALUES (
    p_adjustment_id, v_adj.branch_id, v_open_shift_id, v_user_id, v_adj.adjustment_type, v_settle_amt, trim(p_resolution_notes)
  )
  RETURNING id INTO v_settlement_id;

  v_new_settled := COALESCE(v_adj.settled_amount, 0) + v_settle_amt;
  v_new_status := CASE WHEN v_new_settled >= v_adj.amount THEN 'RESOLVED' ELSE 'OPEN' END;

  UPDATE public.cash_adjustments
  SET
    settled_amount = v_new_settled,
    status = v_new_status,
    resolved_at = CASE WHEN v_new_status = 'RESOLVED' THEN NOW() ELSE resolved_at END,
    resolved_by = CASE WHEN v_new_status = 'RESOLVED' THEN v_user_id ELSE resolved_by END,
    resolved_shift_id = CASE WHEN v_new_status = 'RESOLVED' THEN v_open_shift_id ELSE resolved_shift_id END,
    resolution_notes = CASE WHEN v_new_status = 'RESOLVED' THEN trim(p_resolution_notes) ELSE resolution_notes END
  WHERE id = p_adjustment_id;

  PERFORM public.internal_write_audit(
    v_user_id, v_adj.branch_id, 'CASH_ADJUSTMENT_SETTLED', 'cash_adjustment_settlements', v_settlement_id,
    jsonb_build_object(
      'adjustment_id', p_adjustment_id,
      'adjustment_type', v_adj.adjustment_type,
      'settled_amount', v_settle_amt,
      'remaining_amount', v_adj.amount - v_new_settled,
      'balance_effect', v_balance_effect,
      'status', v_new_status,
      'notes', trim(p_resolution_notes)
    )
  );

  RETURN jsonb_build_object(
    'id', p_adjustment_id,
    'settlement_id', v_settlement_id,
    'settled_amount', v_settle_amt,
    'remaining_amount', v_adj.amount - v_new_settled,
    'status', v_new_status,
    'balance_effect', v_balance_effect
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_resolve_cash_adjustment(UUID, TEXT, BIGINT) TO authenticated;

-- 4. Update rpc_get_financial_summary to sum settlements after the latest shift_balances snapshot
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
      SELECT COALESCE(SUM(s.balance_effect), 0)::BIGINT AS effect
      FROM public.cash_adjustment_settlements s
      WHERE s.branch_id = b.id
        AND bal.latest_recorded_at IS NOT NULL
        AND s.settled_at > bal.latest_recorded_at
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

-- 5. Update rpc_get_shift_reconciliation to sum settlements for p_shift_id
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
    'total_product_sales', v_sales_total,
    'total_product_gross_profit', v_sales_gross_profit,
    'total_expenses', v_expenses_total,
    'total_cash_purchases', v_cash_purchases_total,
    'resolved_adjustment_effect', v_resolved_adj_effect,
    'expected_closing_balance', v_expected_closing
  );
END;
$$;
