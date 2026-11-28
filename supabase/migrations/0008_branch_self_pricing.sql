-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0008: Allow Each Branch Employee to Set Selling Price for Their Own Branch
-- Full audit trail (product_price_history + audit_logs) preserved for Super Admin.
-- ============================================================================

-- 1. Update rpc_set_product_price: Super Admin (all branches) OR Employee (own branch only)
CREATE OR REPLACE FUNCTION public.rpc_set_product_price(
  p_product_id UUID,
  p_new_price BIGINT,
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
  v_product RECORD;
  v_old_price BIGINT;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  IF p_new_price < 0 THEN
    RAISE EXCEPTION 'Harga jual tidak boleh negatif.';
  END IF;

  SELECT * INTO v_product FROM public.products WHERE id = p_product_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Produk tidak ditemukan.';
  END IF;

  -- Strict branch isolation: employee can ONLY update price for their own branch
  IF v_role <> 'SUPER_ADMIN' AND v_product.branch_id <> v_branch_id THEN
    RAISE EXCEPTION 'Akses ditolak: Anda hanya dapat mengatur harga jual untuk produk cabang Anda sendiri.';
  END IF;

  SELECT selling_price INTO v_old_price FROM public.product_prices WHERE product_id = p_product_id;

  INSERT INTO public.product_prices (branch_id, product_id, selling_price, updated_by, updated_at)
  VALUES (v_product.branch_id, p_product_id, p_new_price, v_user_id, NOW())
  ON CONFLICT (product_id) DO UPDATE
    SET selling_price = EXCLUDED.selling_price,
        updated_by = EXCLUDED.updated_by,
        updated_at = NOW();

  INSERT INTO public.product_price_history (
    branch_id, product_id, old_price, new_price, changed_by, reason
  ) VALUES (
    v_product.branch_id, p_product_id, v_old_price, p_new_price, v_user_id, COALESCE(p_reason, '')
  );

  PERFORM public.internal_write_audit(
    v_user_id, v_product.branch_id, 'SELLING_PRICE_CHANGED', 'product_prices', p_product_id,
    jsonb_build_object(
      'product_name', v_product.name,
      'old_price', v_old_price,
      'new_price', p_new_price,
      'changed_by_role', v_role,
      'reason', COALESCE(p_reason, '')
    )
  );

  RETURN jsonb_build_object('product_id', p_product_id, 'old_price', v_old_price, 'new_price', p_new_price);
END;
$$;

-- 2. Update rpc_create_product: support optional initial selling price set by branch employee
CREATE OR REPLACE FUNCTION public.rpc_create_product(
  p_category_id UUID,
  p_name TEXT,
  p_description TEXT,
  p_base_unit_id UUID,
  p_purchase_unit_id UUID,
  p_purchase_to_base_multiplier INTEGER,
  p_selling_unit_id UUID,
  p_selling_to_base_multiplier INTEGER,
  p_min_stock_base INTEGER DEFAULT 0,
  p_sku TEXT DEFAULT '',
  p_selling_price BIGINT DEFAULT 0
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
  v_product_id UUID;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  IF v_role <> 'EMPLOYEE' OR v_branch_id IS NULL THEN
    RAISE EXCEPTION 'Hanya karyawan cabang yang dapat menambahkan produk cabang.';
  END IF;

  IF p_purchase_to_base_multiplier <= 0 OR p_selling_to_base_multiplier <= 0 THEN
    RAISE EXCEPTION 'Konversi satuan harus lebih besar dari 0.';
  END IF;

  IF COALESCE(p_selling_price, 0) < 0 THEN
    RAISE EXCEPTION 'Harga jual tidak boleh negatif.';
  END IF;

  INSERT INTO public.products (
    branch_id, category_id, sku, name, description,
    base_unit_id, purchase_unit_id, selling_unit_id, min_stock_base, created_by
  ) VALUES (
    v_branch_id, p_category_id, COALESCE(p_sku, ''), trim(p_name), COALESCE(p_description, ''),
    p_base_unit_id, p_purchase_unit_id, p_selling_unit_id, GREATEST(0, COALESCE(p_min_stock_base, 0)), v_user_id
  )
  RETURNING id INTO v_product_id;

  INSERT INTO public.product_unit_conversions (product_id, from_unit_id, to_base_multiplier)
  VALUES (v_product_id, p_base_unit_id, 1)
  ON CONFLICT (product_id, from_unit_id) DO NOTHING;

  INSERT INTO public.product_unit_conversions (product_id, from_unit_id, to_base_multiplier)
  VALUES (v_product_id, p_purchase_unit_id, p_purchase_to_base_multiplier)
  ON CONFLICT (product_id, from_unit_id) DO UPDATE SET to_base_multiplier = EXCLUDED.to_base_multiplier;

  INSERT INTO public.product_unit_conversions (product_id, from_unit_id, to_base_multiplier)
  VALUES (v_product_id, p_selling_unit_id, p_selling_to_base_multiplier)
  ON CONFLICT (product_id, from_unit_id) DO UPDATE SET to_base_multiplier = EXCLUDED.to_base_multiplier;

  INSERT INTO public.inventory_balances (branch_id, product_id, stock_base, avg_cost_base)
  VALUES (v_branch_id, v_product_id, 0, 0);

  IF COALESCE(p_selling_price, 0) > 0 THEN
    INSERT INTO public.product_prices (branch_id, product_id, selling_price, updated_by, updated_at)
    VALUES (v_branch_id, v_product_id, p_selling_price, v_user_id, NOW());

    INSERT INTO public.product_price_history (branch_id, product_id, old_price, new_price, changed_by, reason)
    VALUES (v_branch_id, v_product_id, NULL, p_selling_price, v_user_id, 'Harga jual awal saat tambah produk');
  END IF;

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id, 'PRODUCT_CREATED', 'products', v_product_id,
    jsonb_build_object(
      'name', trim(p_name),
      'purchase_multiplier', p_purchase_to_base_multiplier,
      'selling_multiplier', p_selling_to_base_multiplier,
      'initial_selling_price', COALESCE(p_selling_price, 0)
    )
  );

  RETURN jsonb_build_object('product_id', v_product_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_create_product(UUID, TEXT, TEXT, UUID, UUID, INTEGER, UUID, INTEGER, INTEGER, TEXT, BIGINT) TO authenticated;
