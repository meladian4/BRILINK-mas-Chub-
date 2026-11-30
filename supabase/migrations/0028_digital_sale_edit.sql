-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0028: Edit Digital Sale (Max 1x) with Automatic Drawer & Profit Sync
-- ============================================================================

ALTER TABLE public.digital_sales
  ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS edited_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS edit_reason TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS edit_history JSONB NOT NULL DEFAULT '[]'::JSONB;

CREATE OR REPLACE FUNCTION public.rpc_edit_digital_sale(
  p_digital_sale_id UUID,
  p_product_name TEXT,
  p_cost_price BIGINT,
  p_selling_price BIGINT,
  p_notes TEXT DEFAULT '',
  p_edit_reason TEXT DEFAULT ''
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
  v_editor_name TEXT;
  v_ds RECORD;
  v_drawer RECORD;
  v_product_name TEXT;
  v_reason TEXT;
  v_new_cash BIGINT;
  v_new_digital BIGINT;
  v_new_gp BIGINT;
  v_before_json JSONB;
  v_after_json JSONB;
  v_history_entry JSONB;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  v_reason := trim(COALESCE(p_edit_reason, ''));
  IF v_reason = '' THEN
    RAISE EXCEPTION 'Alasan edit penjualan digital wajib diisi.';
  END IF;

  v_product_name := trim(COALESCE(p_product_name, ''));
  IF v_product_name = '' THEN
    RAISE EXCEPTION 'Nama produk digital wajib diisi.';
  END IF;

  IF COALESCE(p_cost_price, 0) <= 0 OR COALESCE(p_selling_price, 0) <= 0 THEN
    RAISE EXCEPTION 'Harga modal dan harga jual harus lebih dari 0.';
  END IF;

  SELECT * INTO v_ds FROM public.digital_sales WHERE id = p_digital_sale_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaksi penjualan digital tidak ditemukan.';
  END IF;

  IF v_role <> 'SUPER_ADMIN' AND v_ds.branch_id <> v_branch_id THEN
    RAISE EXCEPTION 'Akses ditolak untuk cabang lain.';
  END IF;

  IF v_ds.status <> 'SUCCESS' THEN
    RAISE EXCEPTION 'Hanya penjualan digital berstatus BERHASIL yang dapat diedit.';
  END IF;

  IF v_ds.edited_at IS NOT NULL THEN
    RAISE EXCEPTION 'Penjualan digital ini sudah pernah diedit 1 kali dan tidak dapat diedit lagi.';
  END IF;

  SELECT * INTO v_drawer
  FROM public.store_drawers
  WHERE branch_id = v_ds.branch_id
  FOR UPDATE;

  v_new_digital := v_drawer.digital_wallet_balance + v_ds.cost_price - p_cost_price;
  IF v_new_digital < 0 THEN
    RAISE EXCEPTION 'Saldo Dompet Digital Toko tidak mencukupi untuk perubahan harga modal ini (tersedia: Rp %, dibutuhkan tambahan: Rp %).',
      v_drawer.digital_wallet_balance, GREATEST(0, p_cost_price - v_ds.cost_price);
  END IF;

  v_new_cash := v_drawer.balance - v_ds.selling_price + p_selling_price;
  IF v_new_cash < 0 THEN
    RAISE EXCEPTION 'Saldo Laci Modal Toko tidak mencukupi untuk penyesuaian harga jual ini.';
  END IF;

  v_new_gp := p_selling_price - p_cost_price;
  SELECT full_name INTO v_editor_name FROM public.user_profiles WHERE id = v_user_id;

  v_before_json := jsonb_build_object(
    'product_name', v_ds.product_name,
    'cost_price', v_ds.cost_price,
    'selling_price', v_ds.selling_price,
    'gross_profit', v_ds.gross_profit,
    'notes', COALESCE(v_ds.notes, '')
  );

  v_after_json := jsonb_build_object(
    'product_name', v_product_name,
    'cost_price', p_cost_price,
    'selling_price', p_selling_price,
    'gross_profit', v_new_gp,
    'notes', COALESCE(p_notes, '')
  );

  v_history_entry := jsonb_build_object(
    'edited_at', NOW(),
    'edited_by', v_user_id,
    'edited_by_name', COALESCE(v_editor_name, 'Admin'),
    'reason', v_reason,
    'before', v_before_json,
    'after', v_after_json
  );

  UPDATE public.store_drawers
  SET
    balance = v_new_cash,
    digital_wallet_balance = v_new_digital,
    updated_at = NOW()
  WHERE branch_id = v_ds.branch_id;

  UPDATE public.digital_sales
  SET
    product_name = v_product_name,
    cost_price = p_cost_price,
    selling_price = p_selling_price,
    notes = COALESCE(p_notes, ''),
    edited_at = NOW(),
    edited_by = v_user_id,
    edit_reason = v_reason,
    edit_history = COALESCE(edit_history, '[]'::JSONB) || jsonb_build_array(v_history_entry)
  WHERE id = p_digital_sale_id;

  UPDATE public.daily_branch_summaries
  SET
    other_sales = other_sales + (p_selling_price - v_ds.selling_price),
    other_gross_profit = other_gross_profit + (v_new_gp - v_ds.gross_profit),
    updated_at = NOW()
  WHERE branch_id = v_ds.branch_id AND summary_date = v_ds.sale_date;

  PERFORM public.internal_upsert_monthly_report(v_ds.branch_id, v_ds.sale_date);

  PERFORM public.internal_write_audit(
    v_user_id, v_ds.branch_id, 'DIGITAL_SALE_EDITED', 'digital_sales', v_ds.id,
    jsonb_build_object(
      'reason', v_reason,
      'before', v_before_json,
      'after', v_after_json,
      'cash_drawer_after', v_new_cash,
      'digital_wallet_after', v_new_digital
    )
  );

  RETURN jsonb_build_object(
    'digital_sale_id', v_ds.id,
    'cash_drawer_balance', v_new_cash,
    'digital_wallet_balance', v_new_digital,
    'gross_profit', v_new_gp
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_edit_digital_sale(
  UUID, TEXT, BIGINT, BIGINT, TEXT, TEXT
) TO authenticated;
