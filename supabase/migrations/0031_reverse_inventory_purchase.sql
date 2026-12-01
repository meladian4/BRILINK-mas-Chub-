-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0031: Reverse Inventory Purchase (Kembalikan Kulakan Stok & Saldo Laci)
-- ============================================================================

-- 1. Track reversal state on inventory_purchases
ALTER TABLE public.inventory_purchases
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'SUCCESS' CHECK (status IN ('SUCCESS', 'REVERSED')),
  ADD COLUMN IF NOT EXISTS reversed_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reversed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reversal_reason TEXT DEFAULT '';

-- 2. Allow PURCHASE_REVERSAL in store_drawer_movements
ALTER TABLE public.store_drawer_movements
  DROP CONSTRAINT IF EXISTS store_drawer_movements_movement_type_check;

ALTER TABLE public.store_drawer_movements
  ADD CONSTRAINT store_drawer_movements_movement_type_check
  CHECK (movement_type IN (
    'CAPITAL_IN', 'CAPITAL_OUT', 'SALE', 'SALE_REVERSAL', 'PURCHASE', 'PURCHASE_REVERSAL',
    'DIGITAL_TOPUP', 'DIGITAL_SALE', 'DIGITAL_SALE_REVERSAL'
  ));

-- 3. Exclude REVERSED inventory purchases from shift reconciliation
CREATE OR REPLACE FUNCTION public.rpc_get_shift_reconciliation(p_shift_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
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
  SELECT * INTO v_shift FROM public.shifts WHERE id = p_shift_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Shift tidak ditemukan.';
  END IF;

  SELECT
    COALESCE(total_balance, 0),
    COALESCE(atm_puput, 0),
    COALESCE(cash, 0),
    COALESCE(amanah_bklpk, 0)
  INTO v_opening_total, v_opening_atm, v_opening_cash, v_opening_amanah
  FROM public.shift_balances
  WHERE shift_id = p_shift_id AND snapshot_type = 'OPENING'
  LIMIT 1;

  SELECT
    COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN 1 WHEN status = 'REVERSED' THEN -1 ELSE 0 END), 0)::INTEGER,
    COALESCE(SUM(CASE WHEN status IN ('SUCCESS', 'REVERSED') THEN nominal ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN status IN ('SUCCESS', 'REVERSED') THEN net_fee ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN status IN ('SUCCESS', 'REVERSED') THEN total_balance_delta ELSE 0 END), 0)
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
  WHERE shift_id = p_shift_id AND payment_source = 'CASH' AND status = 'SUCCESS';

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

-- 4. Super Admin-only: Reverse an inventory purchase (restore Store Drawer balance & deduct stock)
CREATE OR REPLACE FUNCTION public.rpc_reverse_inventory_purchase(
  p_purchase_id UUID,
  p_reason TEXT DEFAULT ''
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
  v_pur RECORD;
  v_item RECORD;
  v_prod_name TEXT;
  v_bal RECORD;
  v_new_stock INTEGER;
  v_old_total_val BIGINT;
  v_new_avg_cost BIGINT;
  v_drawer RECORD;
  v_new_drawer_bal BIGINT;
  v_clean_reason TEXT;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  v_clean_reason := COALESCE(NULLIF(trim(p_reason), ''), 'Koreksi / salah input kulakan');

  SELECT * INTO v_pur
  FROM public.inventory_purchases
  WHERE id = p_purchase_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data kulakan stok tidak ditemukan.';
  END IF;

  IF v_role <> 'SUPER_ADMIN' AND (v_role <> 'EMPLOYEE' OR v_pur.branch_id IS DISTINCT FROM v_branch_id) THEN
    RAISE EXCEPTION 'Anda tidak memiliki akses untuk membatalkan kulakan stok cabang ini.';
  END IF;

  IF v_pur.status = 'REVERSED' THEN
    RAISE EXCEPTION 'Kulakan stok ini sudah pernah dibatalkan sebelumnya.';
  END IF;

  -- Deduct stock for every purchased item (ensure stock never goes negative)
  FOR v_item IN
    SELECT * FROM public.inventory_purchase_items WHERE purchase_id = p_purchase_id
  LOOP
    SELECT name INTO v_prod_name FROM public.products WHERE id = v_item.product_id;

    SELECT * INTO v_bal
    FROM public.inventory_balances
    WHERE product_id = v_item.product_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Saldo stok produk % tidak ditemukan.', COALESCE(v_prod_name, v_item.product_id::TEXT);
    END IF;

    v_new_stock := v_bal.stock_base - v_item.quantity_base;
    IF v_new_stock < 0 THEN
      RAISE EXCEPTION 'Stok % tidak mencukupi untuk dikembalikan (sisa stok: %, qty kulakan: %).',
        COALESCE(v_prod_name, 'produk'), v_bal.stock_base, v_item.quantity_base;
    END IF;

    IF v_new_stock > 0 THEN
      v_old_total_val := (v_bal.stock_base::BIGINT * v_bal.avg_cost_base) - v_item.subtotal;
      IF v_old_total_val >= 0 THEN
        v_new_avg_cost := ROUND(v_old_total_val::NUMERIC / v_new_stock::NUMERIC)::BIGINT;
      ELSE
        v_new_avg_cost := COALESCE(NULLIF(v_item.previous_avg_cost_base, 0), v_bal.avg_cost_base);
      END IF;
    ELSE
      v_new_avg_cost := COALESCE(NULLIF(v_item.previous_avg_cost_base, 0), v_bal.avg_cost_base);
    END IF;

    UPDATE public.inventory_balances
    SET stock_base = v_new_stock, avg_cost_base = v_new_avg_cost, updated_at = NOW()
    WHERE id = v_bal.id;

    INSERT INTO public.inventory_movements (
      branch_id, product_id, employee_id, movement_type,
      quantity_base_delta, stock_before, stock_after, unit_cost_base,
      reference_table, reference_id, notes
    ) VALUES (
      v_pur.branch_id, v_item.product_id, v_user_id, 'ADJUSTMENT',
      -v_item.quantity_base, v_bal.stock_base, v_new_stock, v_item.unit_cost_base,
      'inventory_purchases', p_purchase_id, 'Kembalikan kulakan: ' || v_clean_reason
    );
  END LOOP;

  -- Refund Store Drawer if purchase was paid from CASH drawer
  IF v_pur.payment_source = 'CASH' AND v_pur.total_amount > 0 THEN
    INSERT INTO public.store_drawers (branch_id, balance)
    VALUES (v_pur.branch_id, 0)
    ON CONFLICT (branch_id) DO NOTHING;

    SELECT * INTO v_drawer
    FROM public.store_drawers
    WHERE branch_id = v_pur.branch_id
    FOR UPDATE;

    v_new_drawer_bal := v_drawer.balance + v_pur.total_amount;

    UPDATE public.store_drawers
    SET balance = v_new_drawer_bal, updated_at = NOW()
    WHERE branch_id = v_pur.branch_id;

    INSERT INTO public.store_drawer_movements (
      branch_id, employee_id, wallet_type, movement_type, amount_delta,
      balance_before, balance_after, reference_table, reference_id, notes
    ) VALUES (
      v_pur.branch_id, v_user_id, 'CASH_DRAWER', 'PURCHASE_REVERSAL', v_pur.total_amount,
      v_drawer.balance, v_new_drawer_bal, 'inventory_purchases', p_purchase_id,
      'Kembalikan kulakan: ' || v_clean_reason
    );
  END IF;

  UPDATE public.inventory_purchases
  SET status = 'REVERSED',
      reversed_by = v_user_id,
      reversed_at = NOW(),
      reversal_reason = v_clean_reason
  WHERE id = p_purchase_id;

  PERFORM public.internal_write_audit(
    v_user_id, v_pur.branch_id, 'INVENTORY_PURCHASE_REVERSAL', 'inventory_purchases', p_purchase_id,
    jsonb_build_object(
      'total_amount', v_pur.total_amount,
      'payment_source', v_pur.payment_source,
      'reason', v_clean_reason
    )
  );

  RETURN jsonb_build_object(
    'purchase_id', p_purchase_id,
    'refunded_amount', CASE WHEN v_pur.payment_source = 'CASH' THEN v_pur.total_amount ELSE 0 END
  );
END;
$$;
