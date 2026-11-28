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
