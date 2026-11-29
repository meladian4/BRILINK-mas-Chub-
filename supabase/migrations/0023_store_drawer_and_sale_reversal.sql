-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0023: Store Cash Drawer (Laci Modal Toko) & Store Sale Reversal
-- ============================================================================

-- 1. Store Cash Drawers (1 drawer per branch, completely separate from BRILink)
CREATE TABLE IF NOT EXISTS public.store_drawers (
  branch_id UUID PRIMARY KEY REFERENCES public.branches(id) ON DELETE CASCADE,
  balance BIGINT NOT NULL DEFAULT 0 CHECK (balance >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.store_drawer_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  employee_id UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  movement_type TEXT NOT NULL CHECK (
    movement_type IN ('CAPITAL_IN', 'CAPITAL_OUT', 'SALE', 'SALE_REVERSAL', 'PURCHASE')
  ),
  amount_delta BIGINT NOT NULL,
  balance_before BIGINT NOT NULL,
  balance_after BIGINT NOT NULL,
  reference_table TEXT DEFAULT '',
  reference_id UUID,
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_store_drawer_movements_branch_time
  ON public.store_drawer_movements(branch_id, created_at DESC);

-- Seed drawers for all existing branches
INSERT INTO public.store_drawers (branch_id, balance)
SELECT id, 0 FROM public.branches
ON CONFLICT (branch_id) DO NOTHING;

-- Auto-create drawer when a new branch is created
CREATE OR REPLACE FUNCTION public.trg_auto_create_store_drawer()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.store_drawers (branch_id, balance)
  VALUES (NEW.id, 0)
  ON CONFLICT (branch_id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_branch_store_drawer ON public.branches;
CREATE TRIGGER trg_branch_store_drawer
  AFTER INSERT ON public.branches
  FOR EACH ROW EXECUTE FUNCTION public.trg_auto_create_store_drawer();

-- RLS Policies
ALTER TABLE public.store_drawers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.store_drawer_movements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "store_drawers_select" ON public.store_drawers;
CREATE POLICY "store_drawers_select" ON public.store_drawers FOR SELECT TO authenticated
  USING (public.current_user_role() = 'SUPER_ADMIN' OR branch_id = public.current_user_branch_id());

DROP POLICY IF EXISTS "store_drawer_movements_select" ON public.store_drawer_movements;
CREATE POLICY "store_drawer_movements_select" ON public.store_drawer_movements FOR SELECT TO authenticated
  USING (public.current_user_role() = 'SUPER_ADMIN' OR branch_id = public.current_user_branch_id());

-- 2. Add reversal tracking columns to sales
ALTER TABLE public.sales
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'SUCCESS' CHECK (status IN ('SUCCESS', 'REVERSED')),
  ADD COLUMN IF NOT EXISTS reversed_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reversed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reversal_reason TEXT DEFAULT '';

-- 3. Super Admin-only: Top-up / Withdraw Store Drawer Capital
CREATE OR REPLACE FUNCTION public.rpc_adjust_store_drawer(
  p_branch_id UUID,
  p_movement_type TEXT,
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
  v_drawer RECORD;
  v_delta BIGINT;
  v_new_balance BIGINT;
BEGIN
  SELECT r.v_user_id, r.v_role INTO v_user_id, v_role FROM public.require_active_user() r;

  IF v_role <> 'SUPER_ADMIN' THEN
    RAISE EXCEPTION 'Hanya Super Admin yang boleh mengisi atau menarik modal Laci Toko.';
  END IF;

  IF p_movement_type NOT IN ('CAPITAL_IN', 'CAPITAL_OUT') THEN
    RAISE EXCEPTION 'Tipe mutasi modal harus CAPITAL_IN atau CAPITAL_OUT.';
  END IF;

  IF COALESCE(p_amount, 0) <= 0 THEN
    RAISE EXCEPTION 'Nominal harus lebih dari 0.';
  END IF;

  INSERT INTO public.store_drawers (branch_id, balance)
  VALUES (p_branch_id, 0)
  ON CONFLICT (branch_id) DO NOTHING;

  SELECT * INTO v_drawer
  FROM public.store_drawers
  WHERE branch_id = p_branch_id
  FOR UPDATE;

  v_delta := CASE WHEN p_movement_type = 'CAPITAL_IN' THEN p_amount ELSE -p_amount END;
  v_new_balance := v_drawer.balance + v_delta;

  IF v_new_balance < 0 THEN
    RAISE EXCEPTION 'Saldo Laci Toko tidak mencukupi untuk penarikan (tersedia: Rp %, diminta: Rp %).',
      v_drawer.balance, p_amount;
  END IF;

  UPDATE public.store_drawers
  SET balance = v_new_balance, updated_at = NOW()
  WHERE branch_id = p_branch_id;

  INSERT INTO public.store_drawer_movements (
    branch_id, employee_id, movement_type, amount_delta,
    balance_before, balance_after, reference_table, notes
  ) VALUES (
    p_branch_id, v_user_id, p_movement_type, v_delta,
    v_drawer.balance, v_new_balance, 'store_drawers', COALESCE(NULLIF(trim(p_notes), ''), '')
  );

  PERFORM public.internal_write_audit(
    v_user_id, p_branch_id, 'STORE_DRAWER_ADJUSTMENT', 'store_drawers', p_branch_id,
    jsonb_build_object(
      'movement_type', p_movement_type,
      'amount', p_amount,
      'balance_before', v_drawer.balance,
      'balance_after', v_new_balance,
      'notes', COALESCE(p_notes, '')
    )
  );

  RETURN jsonb_build_object(
    'branch_id', p_branch_id,
    'balance_before', v_drawer.balance,
    'balance_after', v_new_balance
  );
END;
$$;

-- 4. Update rpc_create_sale so every store sale adds to Store Drawer
CREATE OR REPLACE FUNCTION public.rpc_create_sale(
  p_items JSONB,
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
  v_allow_neg BOOLEAN;
  v_idem TEXT;
  v_existing_id UUID;
  v_sale_id UUID;
  v_total_amount BIGINT := 0;
  v_total_cogs BIGINT := 0;
  v_total_gp BIGINT := 0;
  v_item JSONB;
  v_product RECORD;
  v_bal RECORD;
  v_price BIGINT;
  v_unit_id UUID;
  v_qty INTEGER;
  v_mult INTEGER;
  v_qty_base INTEGER;
  v_subtotal BIGINT;
  v_cogs BIGINT;
  v_gp BIGINT;
  v_new_stock INTEGER;
  v_drawer RECORD;
  v_new_drawer_bal BIGINT;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  IF v_role <> 'EMPLOYEE' OR v_branch_id IS NULL THEN
    RAISE EXCEPTION 'Hanya karyawan cabang yang dapat mencatat penjualan produk.';
  END IF;

  IF jsonb_array_length(COALESCE(p_items, '[]'::JSONB)) = 0 THEN
    RAISE EXCEPTION 'Minimal satu produk harus dipilih.';
  END IF;

  v_idem := COALESCE(NULLIF(trim(p_idempotency_key), ''), gen_random_uuid()::TEXT);
  SELECT id INTO v_existing_id FROM public.sales WHERE idempotency_key = v_idem;
  IF v_existing_id IS NOT NULL THEN
    RETURN jsonb_build_object('sale_id', v_existing_id, 'duplicate', TRUE);
  END IF;

  SELECT allow_negative_stock INTO v_allow_neg FROM public.branches WHERE id = v_branch_id;
  SELECT id INTO v_shift_id FROM public.shifts WHERE branch_id = v_branch_id AND status = 'OPEN' LIMIT 1;

  INSERT INTO public.sales (
    branch_id, shift_id, employee_id, sale_date,
    total_amount, total_cogs, total_gross_profit, notes, idempotency_key, status
  ) VALUES (
    v_branch_id, v_shift_id, v_user_id, public.jakarta_today(),
    0, 0, 0, COALESCE(p_notes, ''), v_idem, 'SUCCESS'
  )
  RETURNING id INTO v_sale_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    SELECT p.*, pc.report_group
      INTO v_product
    FROM public.products p
    JOIN public.product_categories pc ON pc.id = p.category_id
    WHERE p.id = (v_item->>'product_id')::UUID AND p.branch_id = v_branch_id AND p.is_active = TRUE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Produk tidak ditemukan atau tidak aktif di cabang Anda.';
    END IF;

    SELECT selling_price INTO v_price FROM public.product_prices WHERE product_id = v_product.id;
    IF v_price IS NULL OR v_price <= 0 THEN
      RAISE EXCEPTION 'Harga jual untuk produk "%" belum ditetapkan oleh Super Admin.', v_product.name;
    END IF;

    v_unit_id := COALESCE((v_item->>'unit_id')::UUID, v_product.selling_unit_id);
    v_qty := (v_item->>'quantity')::INTEGER;
    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'Jumlah jual harus lebih dari 0.';
    END IF;

    SELECT to_base_multiplier INTO v_mult
    FROM public.product_unit_conversions
    WHERE product_id = v_product.id AND from_unit_id = v_unit_id;
    v_mult := COALESCE(v_mult, 1);

    v_qty_base := v_qty * v_mult;

    SELECT * INTO v_bal FROM public.inventory_balances WHERE product_id = v_product.id FOR UPDATE;
    v_new_stock := v_bal.stock_base - v_qty_base;

    IF v_new_stock < 0 AND v_allow_neg IS NOT TRUE THEN
      RAISE EXCEPTION 'Stok "%" tidak mencukupi (tersedia: %, dibutuhkan: %).', v_product.name, v_bal.stock_base, v_qty_base;
    END IF;

    v_subtotal := v_qty::BIGINT * v_price;
    v_cogs := v_qty_base::BIGINT * v_bal.avg_cost_base;
    v_gp := v_subtotal - v_cogs;

    UPDATE public.inventory_balances
    SET stock_base = v_new_stock, updated_at = NOW()
    WHERE id = v_bal.id;

    INSERT INTO public.sale_items (
      sale_id, branch_id, product_id, category_group, unit_id,
      quantity, multiplier, quantity_base,
      selling_price_snapshot, avg_cost_snapshot, subtotal, cogs, gross_profit
    ) VALUES (
      v_sale_id, v_branch_id, v_product.id, v_product.report_group, v_unit_id,
      v_qty, v_mult, v_qty_base,
      v_price, v_bal.avg_cost_base, v_subtotal, v_cogs, v_gp
    );

    INSERT INTO public.inventory_movements (
      branch_id, product_id, employee_id, movement_type,
      quantity_base_delta, stock_before, stock_after, unit_cost_base,
      reference_table, reference_id, notes
    ) VALUES (
      v_branch_id, v_product.id, v_user_id, 'SALE',
      -v_qty_base, v_bal.stock_base, v_new_stock, v_bal.avg_cost_base,
      'sales', v_sale_id, COALESCE(p_notes, '')
    );

    v_total_amount := v_total_amount + v_subtotal;
    v_total_cogs := v_total_cogs + v_cogs;
    v_total_gp := v_total_gp + v_gp;
  END LOOP;

  UPDATE public.sales SET
    total_amount = v_total_amount,
    total_cogs = v_total_cogs,
    total_gross_profit = v_total_gp
  WHERE id = v_sale_id;

  -- Add sale revenue into branch Store Drawer
  INSERT INTO public.store_drawers (branch_id, balance)
  VALUES (v_branch_id, 0)
  ON CONFLICT (branch_id) DO NOTHING;

  SELECT * INTO v_drawer
  FROM public.store_drawers
  WHERE branch_id = v_branch_id
  FOR UPDATE;

  v_new_drawer_bal := v_drawer.balance + v_total_amount;

  UPDATE public.store_drawers
  SET balance = v_new_drawer_bal, updated_at = NOW()
  WHERE branch_id = v_branch_id;

  INSERT INTO public.store_drawer_movements (
    branch_id, employee_id, movement_type, amount_delta,
    balance_before, balance_after, reference_table, reference_id, notes
  ) VALUES (
    v_branch_id, v_user_id, 'SALE', v_total_amount,
    v_drawer.balance, v_new_drawer_bal, 'sales', v_sale_id, COALESCE(p_notes, 'Penjualan toko')
  );

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id, 'PRODUCT_SALE', 'sales', v_sale_id,
    jsonb_build_object(
      'total_amount', v_total_amount,
      'total_cogs', v_total_cogs,
      'total_gross_profit', v_total_gp,
      'store_drawer_after', v_new_drawer_bal
    )
  );

  RETURN jsonb_build_object(
    'sale_id', v_sale_id,
    'total_amount', v_total_amount,
    'total_cogs', v_total_cogs,
    'total_gross_profit', v_total_gp,
    'store_drawer_balance', v_new_drawer_bal,
    'duplicate', FALSE
  );
END;
$$;

-- 5. Reversal for store product sales (restores stock + deducts Store Drawer + updates summaries)
CREATE OR REPLACE FUNCTION public.rpc_reverse_sale(
  p_sale_id UUID,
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
  v_sale RECORD;
  v_drawer RECORD;
  v_new_drawer_bal BIGINT;
  v_item RECORD;
  v_bal RECORD;
  v_new_stock INTEGER;
  v_reason TEXT;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  v_reason := trim(COALESCE(p_reason, ''));
  IF v_reason = '' THEN
    RAISE EXCEPTION 'Keterangan / alasan reversal penjualan wajib diisi.';
  END IF;

  SELECT * INTO v_sale FROM public.sales WHERE id = p_sale_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaksi penjualan tidak ditemukan.';
  END IF;

  IF v_role <> 'SUPER_ADMIN' AND v_sale.branch_id <> v_branch_id THEN
    RAISE EXCEPTION 'Akses ditolak untuk cabang lain.';
  END IF;

  IF v_sale.status = 'REVERSED' THEN
    RAISE EXCEPTION 'Penjualan ini sudah pernah di-reversal sebelumnya.';
  END IF;

  -- Lock & verify store drawer has enough balance for reversal
  INSERT INTO public.store_drawers (branch_id, balance)
  VALUES (v_sale.branch_id, 0)
  ON CONFLICT (branch_id) DO NOTHING;

  SELECT * INTO v_drawer
  FROM public.store_drawers
  WHERE branch_id = v_sale.branch_id
  FOR UPDATE;

  v_new_drawer_bal := v_drawer.balance - v_sale.total_amount;
  IF v_new_drawer_bal < 0 THEN
    RAISE EXCEPTION 'Saldo Laci Toko tidak mencukupi untuk reversal penjualan ini (tersedia: Rp %, dibutuhkan: Rp %).',
      v_drawer.balance, v_sale.total_amount;
  END IF;

  -- Restore stock and decrement daily branch summaries for each sale item
  FOR v_item IN
    SELECT * FROM public.sale_items WHERE sale_id = p_sale_id
  LOOP
    SELECT * INTO v_bal
    FROM public.inventory_balances
    WHERE product_id = v_item.product_id
    FOR UPDATE;

    v_new_stock := v_bal.stock_base + v_item.quantity_base;

    UPDATE public.inventory_balances
    SET stock_base = v_new_stock, updated_at = NOW()
    WHERE id = v_bal.id;

    INSERT INTO public.inventory_movements (
      branch_id, product_id, employee_id, movement_type,
      quantity_base_delta, stock_before, stock_after, unit_cost_base,
      reference_table, reference_id, notes
    ) VALUES (
      v_sale.branch_id, v_item.product_id, v_user_id, 'ADJUSTMENT',
      v_item.quantity_base, v_bal.stock_base, v_new_stock, v_item.avg_cost_snapshot,
      'sales', v_sale.id, 'Reversal penjualan: ' || v_reason
    );

    UPDATE public.daily_branch_summaries
    SET
      accessories_sales = accessories_sales - CASE WHEN v_item.category_group = 'ACCESSORIES' THEN v_item.subtotal ELSE 0 END,
      accessories_cogs = accessories_cogs - CASE WHEN v_item.category_group = 'ACCESSORIES' THEN v_item.cogs ELSE 0 END,
      accessories_gross_profit = accessories_gross_profit - CASE WHEN v_item.category_group = 'ACCESSORIES' THEN v_item.gross_profit ELSE 0 END,
      beverage_sales = beverage_sales - CASE WHEN v_item.category_group = 'BEVERAGE' THEN v_item.subtotal ELSE 0 END,
      beverage_cogs = beverage_cogs - CASE WHEN v_item.category_group = 'BEVERAGE' THEN v_item.cogs ELSE 0 END,
      beverage_gross_profit = beverage_gross_profit - CASE WHEN v_item.category_group = 'BEVERAGE' THEN v_item.gross_profit ELSE 0 END,
      other_sales = other_sales - CASE WHEN v_item.category_group = 'OTHER' THEN v_item.subtotal ELSE 0 END,
      other_gross_profit = other_gross_profit - CASE WHEN v_item.category_group = 'OTHER' THEN v_item.gross_profit ELSE 0 END,
      updated_at = NOW()
    WHERE branch_id = v_sale.branch_id AND summary_date = v_sale.sale_date;
  END LOOP;

  PERFORM public.internal_upsert_monthly_report(v_sale.branch_id, v_sale.sale_date);

  UPDATE public.sales
  SET
    status = 'REVERSED',
    reversed_by = v_user_id,
    reversed_at = NOW(),
    reversal_reason = v_reason
  WHERE id = p_sale_id;

  UPDATE public.store_drawers
  SET balance = v_new_drawer_bal, updated_at = NOW()
  WHERE branch_id = v_sale.branch_id;

  INSERT INTO public.store_drawer_movements (
    branch_id, employee_id, movement_type, amount_delta,
    balance_before, balance_after, reference_table, reference_id, notes
  ) VALUES (
    v_sale.branch_id, v_user_id, 'SALE_REVERSAL', -v_sale.total_amount,
    v_drawer.balance, v_new_drawer_bal, 'sales', v_sale.id, 'Reversal: ' || v_reason
  );

  PERFORM public.internal_write_audit(
    v_user_id, v_sale.branch_id, 'SALE_REVERSAL', 'sales', v_sale.id,
    jsonb_build_object(
      'total_amount', v_sale.total_amount,
      'reason', v_reason,
      'store_drawer_after', v_new_drawer_bal
    )
  );

  RETURN jsonb_build_object(
    'sale_id', v_sale.id,
    'status', 'REVERSED',
    'store_drawer_balance', v_new_drawer_bal
  );
END;
$$;

-- 6. Update rpc_record_inventory_purchase to enforce sufficient Store Drawer balance on CASH
CREATE OR REPLACE FUNCTION public.rpc_record_inventory_purchase(
  p_supplier_name TEXT,
  p_purchase_date DATE,
  p_payment_source TEXT,
  p_notes TEXT,
  p_items JSONB,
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
  v_purchase_id UUID;
  v_total_amount BIGINT := 0;
  v_item JSONB;
  v_product RECORD;
  v_bal RECORD;
  v_unit_id UUID;
  v_qty INTEGER;
  v_mult INTEGER;
  v_qty_base INTEGER;
  v_unit_price BIGINT;
  v_subtotal BIGINT;
  v_unit_cost_base BIGINT;
  v_new_stock INTEGER;
  v_new_avg_cost BIGINT;
  v_drawer RECORD;
  v_new_drawer_bal BIGINT;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  IF v_role <> 'EMPLOYEE' OR v_branch_id IS NULL THEN
    RAISE EXCEPTION 'Hanya karyawan cabang yang dapat mencatat pembelian stok.';
  END IF;

  IF p_payment_source NOT IN ('CASH', 'NON_CASH') THEN
    RAISE EXCEPTION 'Sumber dana harus CASH atau NON_CASH.';
  END IF;

  IF jsonb_array_length(COALESCE(p_items, '[]'::JSONB)) = 0 THEN
    RAISE EXCEPTION 'Minimal satu item pembelian harus diisi.';
  END IF;

  v_idem := COALESCE(NULLIF(trim(p_idempotency_key), ''), gen_random_uuid()::TEXT);
  SELECT id INTO v_existing_id FROM public.inventory_purchases WHERE idempotency_key = v_idem;
  IF v_existing_id IS NOT NULL THEN
    RETURN jsonb_build_object('purchase_id', v_existing_id, 'duplicate', TRUE);
  END IF;

  SELECT id INTO v_shift_id FROM public.shifts WHERE branch_id = v_branch_id AND status = 'OPEN' LIMIT 1;

  INSERT INTO public.inventory_purchases (
    branch_id, shift_id, employee_id, supplier_name, purchase_date,
    payment_source, total_amount, notes, idempotency_key
  ) VALUES (
    v_branch_id, v_shift_id, v_user_id, COALESCE(p_supplier_name, ''),
    COALESCE(p_purchase_date, public.jakarta_today()), p_payment_source, 0,
    COALESCE(p_notes, ''), v_idem
  )
  RETURNING id INTO v_purchase_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    SELECT * INTO v_product
    FROM public.products
    WHERE id = (v_item->>'product_id')::UUID AND branch_id = v_branch_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Produk tidak ditemukan pada cabang Anda.';
    END IF;

    v_unit_id := (v_item->>'unit_id')::UUID;
    v_qty := (v_item->>'quantity')::INTEGER;
    v_unit_price := (v_item->>'unit_price')::BIGINT;

    IF v_qty <= 0 OR v_unit_price < 0 THEN
      RAISE EXCEPTION 'Jumlah beli harus > 0 dan harga beli tidak boleh negatif.';
    END IF;

    SELECT to_base_multiplier INTO v_mult
    FROM public.product_unit_conversions
    WHERE product_id = v_product.id AND from_unit_id = v_unit_id;

    IF v_mult IS NULL THEN
      IF v_unit_id = v_product.base_unit_id THEN
        v_mult := 1;
      ELSE
        RAISE EXCEPTION 'Konversi satuan tidak ditemukan untuk produk %.', v_product.name;
      END IF;
    END IF;

    v_qty_base := v_qty * v_mult;
    v_subtotal := v_qty::BIGINT * v_unit_price;
    v_unit_cost_base := ROUND(v_subtotal::NUMERIC / v_qty_base)::BIGINT;

    SELECT * INTO v_bal
    FROM public.inventory_balances
    WHERE product_id = v_product.id
    FOR UPDATE;

    v_new_stock := v_bal.stock_base + v_qty_base;

    IF v_new_stock > 0 THEN
      v_new_avg_cost := ROUND(
        ((GREATEST(0, v_bal.stock_base)::BIGINT * v_bal.avg_cost_base) + v_subtotal)::NUMERIC
        / (GREATEST(0, v_bal.stock_base) + v_qty_base)::NUMERIC
      )::BIGINT;
    ELSE
      v_new_avg_cost := v_unit_cost_base;
    END IF;

    UPDATE public.inventory_balances
    SET stock_base = v_new_stock, avg_cost_base = v_new_avg_cost, updated_at = NOW()
    WHERE id = v_bal.id;

    INSERT INTO public.inventory_purchase_items (
      purchase_id, branch_id, product_id, unit_id, quantity, multiplier,
      quantity_base, unit_price, subtotal, unit_cost_base,
      previous_avg_cost_base, new_avg_cost_base
    ) VALUES (
      v_purchase_id, v_branch_id, v_product.id, v_unit_id, v_qty, v_mult,
      v_qty_base, v_unit_price, v_subtotal, v_unit_cost_base,
      v_bal.avg_cost_base, v_new_avg_cost
    );

    INSERT INTO public.inventory_movements (
      branch_id, product_id, employee_id, movement_type,
      quantity_base_delta, stock_before, stock_after, unit_cost_base,
      reference_table, reference_id, notes
    ) VALUES (
      v_branch_id, v_product.id, v_user_id, 'PURCHASE',
      v_qty_base, v_bal.stock_base, v_new_stock, v_unit_cost_base,
      'inventory_purchases', v_purchase_id, COALESCE(p_notes, '')
    );

    v_total_amount := v_total_amount + v_subtotal;
  END LOOP;

  UPDATE public.inventory_purchases SET total_amount = v_total_amount WHERE id = v_purchase_id;

  -- If paid from Store Drawer (CASH), balance MUST be sufficient
  IF p_payment_source = 'CASH' THEN
    INSERT INTO public.store_drawers (branch_id, balance)
    VALUES (v_branch_id, 0)
    ON CONFLICT (branch_id) DO NOTHING;

    SELECT * INTO v_drawer
    FROM public.store_drawers
    WHERE branch_id = v_branch_id
    FOR UPDATE;

    v_new_drawer_bal := v_drawer.balance - v_total_amount;
    IF v_new_drawer_bal < 0 THEN
      RAISE EXCEPTION 'Saldo Laci Toko tidak mencukupi (tersedia: Rp %, dibutuhkan: Rp %). Pilih sumber dana Non-Laci atau hubungi Super Admin untuk isi modal.',
        v_drawer.balance, v_total_amount;
    END IF;

    UPDATE public.store_drawers
    SET balance = v_new_drawer_bal, updated_at = NOW()
    WHERE branch_id = v_branch_id;

    INSERT INTO public.store_drawer_movements (
      branch_id, employee_id, movement_type, amount_delta,
      balance_before, balance_after, reference_table, reference_id, notes
    ) VALUES (
      v_branch_id, v_user_id, 'PURCHASE', -v_total_amount,
      v_drawer.balance, v_new_drawer_bal, 'inventory_purchases', v_purchase_id,
      COALESCE(NULLIF(trim(p_supplier_name), ''), NULLIF(trim(p_notes), ''), 'Pembelian stok tunai')
    );
  END IF;

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id, 'INVENTORY_PURCHASE', 'inventory_purchases', v_purchase_id,
    jsonb_build_object('total_amount', v_total_amount, 'payment_source', p_payment_source)
  );

  RETURN jsonb_build_object('purchase_id', v_purchase_id, 'total_amount', v_total_amount, 'duplicate', FALSE);
END;
$$;

-- 7. Exclude REVERSED sales from shift reconciliation summary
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
  v_opening_adjustments BIGINT := 0;
  v_tx_count INTEGER := 0;
  v_tx_nominal BIGINT := 0;
  v_tx_net_fee BIGINT := 0;
  v_tx_balance_delta BIGINT := 0;
  v_tx_atm_delta BIGINT := 0;
  v_tx_cash_delta BIGINT := 0;
  v_tx_app_delta BIGINT := 0;
  v_sales_total BIGINT := 0;
  v_sales_gross_profit BIGINT := 0;
  v_expenses_total BIGINT := 0;
  v_cash_purchases_total BIGINT := 0;
  v_resolved_adj_total BIGINT := 0;
  v_resolved_adj_atm BIGINT := 0;
  v_resolved_adj_cash BIGINT := 0;
  v_resolved_adj_app BIGINT := 0;
  v_expected_closing BIGINT := 0;
  v_expected_atm BIGINT := 0;
  v_expected_cash BIGINT := 0;
  v_expected_app BIGINT := 0;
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

  SELECT COALESCE(SUM(
    CASE
      WHEN adjustment_type = 'SURPLUS' THEN amount
      WHEN adjustment_type = 'SHORTAGE' THEN -amount
      ELSE 0
    END
  ), 0)
  INTO v_opening_adjustments
  FROM public.cash_adjustments
  WHERE shift_id = p_shift_id
    AND adjustment_source = 'OPENING_DIFF';

  SELECT
    COUNT(*) FILTER (WHERE status = 'SUCCESS')
      - COUNT(*) FILTER (WHERE status = 'REVERSED'),
    COALESCE(SUM(nominal) FILTER (WHERE status = 'SUCCESS'), 0)
      - COALESCE(SUM(nominal) FILTER (WHERE status = 'REVERSED'), 0),
    COALESCE(SUM(net_fee) FILTER (WHERE status IN ('SUCCESS', 'REVERSAL')), 0),
    COALESCE(SUM(balance_delta) FILTER (WHERE status IN ('SUCCESS', 'REVERSAL')), 0),
    COALESCE(SUM(atm_delta) FILTER (WHERE status IN ('SUCCESS', 'REVERSAL')), 0),
    COALESCE(SUM(cash_delta) FILTER (WHERE status IN ('SUCCESS', 'REVERSAL')), 0),
    COALESCE(SUM(app_delta) FILTER (WHERE status IN ('SUCCESS', 'REVERSAL')), 0)
  INTO v_tx_count, v_tx_nominal, v_tx_net_fee, v_tx_balance_delta,
       v_tx_atm_delta, v_tx_cash_delta, v_tx_app_delta
  FROM public.brilink_transactions
  WHERE shift_id = p_shift_id;

  SELECT
    COALESCE(SUM(total_amount), 0),
    COALESCE(SUM(total_gross_profit), 0)
  INTO v_sales_total, v_sales_gross_profit
  FROM public.sales
  WHERE shift_id = p_shift_id AND status = 'SUCCESS';

  SELECT COALESCE(SUM(amount), 0) INTO v_expenses_total
  FROM public.expenses
  WHERE shift_id = p_shift_id;

  SELECT COALESCE(SUM(total_amount), 0) INTO v_cash_purchases_total
  FROM public.inventory_purchases
  WHERE shift_id = p_shift_id AND payment_source = 'CASH';

  SELECT
    COALESCE(SUM(
      CASE
        WHEN ca.adjustment_type = 'SHORTAGE' THEN s.amount
        WHEN ca.adjustment_type = 'SURPLUS' THEN -s.amount
        ELSE 0
      END
    ), 0),
    COALESCE(SUM(
      CASE
        WHEN s.target_account = 'ATM' THEN (CASE WHEN ca.adjustment_type = 'SHORTAGE' THEN s.amount ELSE -s.amount END)
        ELSE 0
      END
    ), 0),
    COALESCE(SUM(
      CASE
        WHEN s.target_account = 'CASH' THEN (CASE WHEN ca.adjustment_type = 'SHORTAGE' THEN s.amount ELSE -s.amount END)
        ELSE 0
      END
    ), 0),
    COALESCE(SUM(
      CASE
        WHEN s.target_account = 'APP' THEN (CASE WHEN ca.adjustment_type = 'SHORTAGE' THEN s.amount ELSE -s.amount END)
        ELSE 0
      END
    ), 0)
  INTO v_resolved_adj_total, v_resolved_adj_atm, v_resolved_adj_cash, v_resolved_adj_app
  FROM public.cash_adjustment_settlements s
  JOIN public.cash_adjustments ca ON ca.id = s.cash_adjustment_id
  WHERE s.shift_id = p_shift_id;

  v_expected_closing := v_opening_total + v_opening_adjustments + v_tx_balance_delta - v_expenses_total + v_resolved_adj_total;
  v_expected_atm     := v_opening_atm + v_tx_atm_delta + v_resolved_adj_atm;
  v_expected_cash    := v_opening_cash + v_tx_cash_delta - v_expenses_total + v_resolved_adj_cash;
  v_expected_app     := v_opening_amanah + v_tx_app_delta + v_resolved_adj_app;

  RETURN jsonb_build_object(
    'shift_id', p_shift_id,
    'opening_total_balance', v_opening_total,
    'opening_atm_puput', v_opening_atm,
    'opening_cash', v_opening_cash,
    'opening_amanah_bklpk', v_opening_amanah,
    'opening_adjustments_net', v_opening_adjustments,
    'total_brilink_tx_count', v_tx_count,
    'total_brilink_nominal', v_tx_nominal,
    'total_brilink_net_fee', v_tx_net_fee,
    'net_brilink_cash_flow', v_tx_balance_delta,
    'atm_delta', v_tx_atm_delta,
    'cash_delta', v_tx_cash_delta,
    'app_delta', v_tx_app_delta,
    'total_product_sales', v_sales_total,
    'total_product_gross_profit', v_sales_gross_profit,
    'total_expenses', v_expenses_total,
    'total_cash_purchases', v_cash_purchases_total,
    'resolved_adjustments_net', v_resolved_adj_total,
    'expected_closing_balance', v_expected_closing,
    'expected_atm_puput', v_expected_atm,
    'expected_cash', v_expected_cash,
    'expected_amanah_bklpk', v_expected_app
  );
END;
$$;
