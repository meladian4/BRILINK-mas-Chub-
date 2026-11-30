-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0027: Store Digital Wallet (Dompet Digital Toko) & Manual Digital Sales
-- ============================================================================

-- 1. Add digital_wallet_balance to store_drawers (1 combined digital wallet per branch)
ALTER TABLE public.store_drawers
  ADD COLUMN IF NOT EXISTS digital_wallet_balance BIGINT NOT NULL DEFAULT 0 CHECK (digital_wallet_balance >= 0);

-- 2. Extend store_drawer_movements to support both CASH_DRAWER & DIGITAL_WALLET
ALTER TABLE public.store_drawer_movements
  ADD COLUMN IF NOT EXISTS wallet_type TEXT NOT NULL DEFAULT 'CASH_DRAWER'
  CHECK (wallet_type IN ('CASH_DRAWER', 'DIGITAL_WALLET'));

ALTER TABLE public.store_drawer_movements
  DROP CONSTRAINT IF EXISTS store_drawer_movements_movement_type_check;

ALTER TABLE public.store_drawer_movements
  ADD CONSTRAINT store_drawer_movements_movement_type_check
  CHECK (movement_type IN (
    'CAPITAL_IN', 'CAPITAL_OUT', 'SALE', 'SALE_REVERSAL', 'PURCHASE',
    'DIGITAL_TOPUP', 'DIGITAL_SALE', 'DIGITAL_SALE_REVERSAL'
  ));

-- 3. Digital Sales table (manual product name, modal from digital wallet, selling price to cash drawer)
CREATE TABLE IF NOT EXISTS public.digital_sales (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  shift_id UUID REFERENCES public.shifts(id) ON DELETE SET NULL,
  employee_id UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  sale_date DATE NOT NULL DEFAULT public.jakarta_today(),
  product_name TEXT NOT NULL,
  cost_price BIGINT NOT NULL CHECK (cost_price >= 0),
  selling_price BIGINT NOT NULL CHECK (selling_price >= 0),
  gross_profit BIGINT GENERATED ALWAYS AS (selling_price - cost_price) STORED,
  notes TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'SUCCESS' CHECK (status IN ('SUCCESS', 'REVERSED')),
  reversed_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  reversed_at TIMESTAMPTZ,
  reversal_reason TEXT DEFAULT '',
  idempotency_key TEXT NOT NULL UNIQUE,
  sold_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_digital_sales_branch_date
  ON public.digital_sales(branch_id, sale_date DESC, sold_at DESC);
CREATE INDEX IF NOT EXISTS idx_digital_sales_shift
  ON public.digital_sales(shift_id);

ALTER TABLE public.digital_sales ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "digital_sales_select" ON public.digital_sales;
CREATE POLICY "digital_sales_select" ON public.digital_sales FOR SELECT TO authenticated
  USING (public.current_user_role() = 'SUPER_ADMIN' OR branch_id = public.current_user_branch_id());

GRANT SELECT ON public.digital_sales TO authenticated;

-- 4. RPC: Top-up Dompet Digital Toko from Laci Modal Toko (CASH_DRAWER)
CREATE OR REPLACE FUNCTION public.rpc_topup_digital_wallet(
  p_amount BIGINT,
  p_notes TEXT DEFAULT ''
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
  v_drawer RECORD;
  v_new_cash BIGINT;
  v_new_digital BIGINT;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  IF v_role <> 'EMPLOYEE' OR v_branch_id IS NULL THEN
    RAISE EXCEPTION 'Hanya karyawan cabang yang dapat mengisi saldo Dompet Digital dari Laci Toko.';
  END IF;

  IF COALESCE(p_amount, 0) <= 0 THEN
    RAISE EXCEPTION 'Nominal pengisian Dompet Digital harus lebih dari 0.';
  END IF;

  INSERT INTO public.store_drawers (branch_id, balance, digital_wallet_balance)
  VALUES (v_branch_id, 0, 0)
  ON CONFLICT (branch_id) DO NOTHING;

  SELECT * INTO v_drawer
  FROM public.store_drawers
  WHERE branch_id = v_branch_id
  FOR UPDATE;

  v_new_cash := v_drawer.balance - p_amount;
  IF v_new_cash < 0 THEN
    RAISE EXCEPTION 'Saldo Laci Modal Toko tidak mencukupi (tersedia: Rp %, dibutuhkan: Rp %).',
      v_drawer.balance, p_amount;
  END IF;

  v_new_digital := v_drawer.digital_wallet_balance + p_amount;

  UPDATE public.store_drawers
  SET
    balance = v_new_cash,
    digital_wallet_balance = v_new_digital,
    updated_at = NOW()
  WHERE branch_id = v_branch_id;

  INSERT INTO public.store_drawer_movements (
    branch_id, employee_id, wallet_type, movement_type, amount_delta,
    balance_before, balance_after, reference_table, notes
  ) VALUES
  (
    v_branch_id, v_user_id, 'CASH_DRAWER', 'DIGITAL_TOPUP', -p_amount,
    v_drawer.balance, v_new_cash, 'store_drawers',
    COALESCE(NULLIF(trim(p_notes), ''), 'Pindah saldo ke Dompet Digital Toko')
  ),
  (
    v_branch_id, v_user_id, 'DIGITAL_WALLET', 'DIGITAL_TOPUP', p_amount,
    v_drawer.digital_wallet_balance, v_new_digital, 'store_drawers',
    COALESCE(NULLIF(trim(p_notes), ''), 'Isi saldo Dompet Digital dari Laci Toko')
  );

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id, 'DIGITAL_WALLET_TOPUP', 'store_drawers', v_branch_id,
    jsonb_build_object(
      'amount', p_amount,
      'cash_drawer_after', v_new_cash,
      'digital_wallet_after', v_new_digital,
      'notes', COALESCE(p_notes, '')
    )
  );

  RETURN jsonb_build_object(
    'cash_drawer_balance', v_new_cash,
    'digital_wallet_balance', v_new_digital
  );
END;
$$;

-- 5. RPC: Record Manual Digital Sale (deducts Dompet Digital, adds Selling Price to Laci Modal Toko)
CREATE OR REPLACE FUNCTION public.rpc_create_digital_sale(
  p_product_name TEXT,
  p_cost_price BIGINT,
  p_selling_price BIGINT,
  p_notes TEXT DEFAULT '',
  p_idempotency_key TEXT DEFAULT NULL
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
  v_shift_id UUID;
  v_idem TEXT;
  v_existing_id UUID;
  v_sale_id UUID;
  v_today DATE := public.jakarta_today();
  v_product_name TEXT;
  v_gp BIGINT;
  v_drawer RECORD;
  v_new_cash BIGINT;
  v_new_digital BIGINT;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  IF v_role <> 'EMPLOYEE' OR v_branch_id IS NULL THEN
    RAISE EXCEPTION 'Hanya karyawan cabang yang dapat mencatat penjualan digital.';
  END IF;

  v_product_name := trim(COALESCE(p_product_name, ''));
  IF v_product_name = '' THEN
    RAISE EXCEPTION 'Nama produk digital wajib diisi.';
  END IF;

  IF COALESCE(p_cost_price, 0) <= 0 OR COALESCE(p_selling_price, 0) <= 0 THEN
    RAISE EXCEPTION 'Harga modal dan harga jual harus lebih dari 0.';
  END IF;

  v_idem := COALESCE(NULLIF(trim(p_idempotency_key), ''), gen_random_uuid()::TEXT);
  SELECT id INTO v_existing_id FROM public.digital_sales WHERE idempotency_key = v_idem;
  IF v_existing_id IS NOT NULL THEN
    RETURN jsonb_build_object('digital_sale_id', v_existing_id, 'duplicate', TRUE);
  END IF;

  INSERT INTO public.store_drawers (branch_id, balance, digital_wallet_balance)
  VALUES (v_branch_id, 0, 0)
  ON CONFLICT (branch_id) DO NOTHING;

  SELECT * INTO v_drawer
  FROM public.store_drawers
  WHERE branch_id = v_branch_id
  FOR UPDATE;

  v_new_digital := v_drawer.digital_wallet_balance - p_cost_price;
  IF v_new_digital < 0 THEN
    RAISE EXCEPTION 'Saldo Dompet Digital Toko tidak mencukupi (tersedia: Rp %, dibutuhkan: Rp %). Silakan isi saldo Dompet Digital dari Laci Toko terlebih dahulu.',
      v_drawer.digital_wallet_balance, p_cost_price;
  END IF;

  v_new_cash := v_drawer.balance + p_selling_price;
  v_gp := p_selling_price - p_cost_price;

  SELECT id INTO v_shift_id FROM public.shifts WHERE branch_id = v_branch_id AND status = 'OPEN' LIMIT 1;

  INSERT INTO public.digital_sales (
    branch_id, shift_id, employee_id, sale_date, product_name,
    cost_price, selling_price, notes, status, idempotency_key
  ) VALUES (
    v_branch_id, v_shift_id, v_user_id, v_today, v_product_name,
    p_cost_price, p_selling_price, COALESCE(p_notes, ''), 'SUCCESS', v_idem
  )
  RETURNING id INTO v_sale_id;

  UPDATE public.store_drawers
  SET
    balance = v_new_cash,
    digital_wallet_balance = v_new_digital,
    updated_at = NOW()
  WHERE branch_id = v_branch_id;

  INSERT INTO public.store_drawer_movements (
    branch_id, employee_id, wallet_type, movement_type, amount_delta,
    balance_before, balance_after, reference_table, reference_id, notes
  ) VALUES
  (
    v_branch_id, v_user_id, 'DIGITAL_WALLET', 'DIGITAL_SALE', -p_cost_price,
    v_drawer.digital_wallet_balance, v_new_digital, 'digital_sales', v_sale_id,
    v_product_name || CASE WHEN trim(COALESCE(p_notes, '')) <> '' THEN ' • ' || trim(p_notes) ELSE '' END
  ),
  (
    v_branch_id, v_user_id, 'CASH_DRAWER', 'DIGITAL_SALE', p_selling_price,
    v_drawer.balance, v_new_cash, 'digital_sales', v_sale_id,
    v_product_name || CASE WHEN trim(COALESCE(p_notes, '')) <> '' THEN ' • ' || trim(p_notes) ELSE '' END
  );

  -- Merge digital sales & profit into Store Profit (daily_branch_summaries.other_sales / other_gross_profit)
  INSERT INTO public.daily_branch_summaries (
    branch_id, summary_date, other_sales, other_gross_profit, updated_at
  ) VALUES (
    v_branch_id, v_today, p_selling_price, v_gp, NOW()
  )
  ON CONFLICT (branch_id, summary_date) DO UPDATE SET
    other_sales = daily_branch_summaries.other_sales + EXCLUDED.other_sales,
    other_gross_profit = daily_branch_summaries.other_gross_profit + EXCLUDED.other_gross_profit,
    updated_at = NOW();

  PERFORM public.internal_upsert_monthly_report(v_branch_id, v_today);

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id, 'DIGITAL_SALE', 'digital_sales', v_sale_id,
    jsonb_build_object(
      'product_name', v_product_name,
      'cost_price', p_cost_price,
      'selling_price', p_selling_price,
      'gross_profit', v_gp,
      'cash_drawer_after', v_new_cash,
      'digital_wallet_after', v_new_digital
    )
  );

  RETURN jsonb_build_object(
    'digital_sale_id', v_sale_id,
    'gross_profit', v_gp,
    'cash_drawer_balance', v_new_cash,
    'digital_wallet_balance', v_new_digital,
    'duplicate', FALSE
  );
END;
$$;

-- 6. RPC: Reverse Digital Sale
CREATE OR REPLACE FUNCTION public.rpc_reverse_digital_sale(
  p_digital_sale_id UUID,
  p_reason TEXT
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
  v_reason TEXT;
  v_ds RECORD;
  v_drawer RECORD;
  v_new_cash BIGINT;
  v_new_digital BIGINT;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  v_reason := trim(COALESCE(p_reason, ''));
  IF v_reason = '' THEN
    RAISE EXCEPTION 'Keterangan / alasan reversal penjualan digital wajib diisi.';
  END IF;

  SELECT * INTO v_ds FROM public.digital_sales WHERE id = p_digital_sale_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaksi penjualan digital tidak ditemukan.';
  END IF;

  IF v_role <> 'SUPER_ADMIN' AND v_ds.branch_id <> v_branch_id THEN
    RAISE EXCEPTION 'Akses ditolak untuk cabang lain.';
  END IF;

  IF v_ds.status = 'REVERSED' THEN
    RAISE EXCEPTION 'Penjualan digital ini sudah di-reversal sebelumnya.';
  END IF;

  SELECT * INTO v_drawer
  FROM public.store_drawers
  WHERE branch_id = v_ds.branch_id
  FOR UPDATE;

  v_new_cash := v_drawer.balance - v_ds.selling_price;
  IF v_new_cash < 0 THEN
    RAISE EXCEPTION 'Saldo Laci Modal Toko tidak mencukupi untuk reversal penjualan digital ini (tersedia: Rp %, dibutuhkan: Rp %).',
      v_drawer.balance, v_ds.selling_price;
  END IF;

  v_new_digital := v_drawer.digital_wallet_balance + v_ds.cost_price;

  UPDATE public.digital_sales
  SET
    status = 'REVERSED',
    reversed_by = v_user_id,
    reversed_at = NOW(),
    reversal_reason = v_reason
  WHERE id = p_digital_sale_id;

  UPDATE public.store_drawers
  SET
    balance = v_new_cash,
    digital_wallet_balance = v_new_digital,
    updated_at = NOW()
  WHERE branch_id = v_ds.branch_id;

  INSERT INTO public.store_drawer_movements (
    branch_id, employee_id, wallet_type, movement_type, amount_delta,
    balance_before, balance_after, reference_table, reference_id, notes
  ) VALUES
  (
    v_ds.branch_id, v_user_id, 'DIGITAL_WALLET', 'DIGITAL_SALE_REVERSAL', v_ds.cost_price,
    v_drawer.digital_wallet_balance, v_new_digital, 'digital_sales', v_ds.id,
    'Reversal ' || v_ds.product_name || ': ' || v_reason
  ),
  (
    v_ds.branch_id, v_user_id, 'CASH_DRAWER', 'DIGITAL_SALE_REVERSAL', -v_ds.selling_price,
    v_drawer.balance, v_new_cash, 'digital_sales', v_ds.id,
    'Reversal ' || v_ds.product_name || ': ' || v_reason
  );

  UPDATE public.daily_branch_summaries
  SET
    other_sales = other_sales - v_ds.selling_price,
    other_gross_profit = other_gross_profit - v_ds.gross_profit,
    updated_at = NOW()
  WHERE branch_id = v_ds.branch_id AND summary_date = v_ds.sale_date;

  PERFORM public.internal_upsert_monthly_report(v_ds.branch_id, v_ds.sale_date);

  PERFORM public.internal_write_audit(
    v_user_id, v_ds.branch_id, 'DIGITAL_SALE_REVERSAL', 'digital_sales', v_ds.id,
    jsonb_build_object(
      'product_name', v_ds.product_name,
      'cost_price', v_ds.cost_price,
      'selling_price', v_ds.selling_price,
      'reason', v_reason
    )
  );

  RETURN jsonb_build_object(
    'digital_sale_id', v_ds.id,
    'status', 'REVERSED',
    'cash_drawer_balance', v_new_cash,
    'digital_wallet_balance', v_new_digital
  );
END;
$$;

-- 7. Include digital_sales profit & sales into rpc_get_shift_reconciliation (Laba Toko)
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
    COALESCE(SUM(balance_delta) FILTER (WHERE status IN ('SUCCESS', 'REVERSAL')), 0)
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

GRANT EXECUTE ON FUNCTION
  public.rpc_topup_digital_wallet(BIGINT, TEXT),
  public.rpc_create_digital_sale(TEXT, BIGINT, BIGINT, TEXT, TEXT),
  public.rpc_reverse_digital_sale(UUID, TEXT)
TO authenticated;
