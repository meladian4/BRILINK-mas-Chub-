-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0013: Do NOT auto-mutate ATM Puput / Cash / Optional App balances
--                 when BRILink transactions, sales, expenses, or purchases occur.
--                 Displayed balances strictly reflect the latest recorded
--                 shift_balances snapshot (Opening / Closing).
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
      COALESCE(bal.latest_total_balance, 0)::BIGINT AS latest_total_balance,
      COALESCE(bal.latest_atm_puput, 0)::BIGINT AS latest_atm_puput,
      COALESCE(bal.latest_cash, 0)::BIGINT AS latest_cash,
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
        sb.amanah_bklpk AS latest_amanah_bklpk
      FROM public.shift_balances sb
      WHERE sb.branch_id = b.id
      ORDER BY sb.recorded_at DESC
      LIMIT 1
    ) bal ON TRUE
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
