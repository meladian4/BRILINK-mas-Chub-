-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0032: Deactivate / Archive Products (Single or Bulk) by Branch Admin
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_deactivate_products(
  p_product_ids UUID[]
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
  v_count INTEGER := 0;
  v_non_zero RECORD;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  IF p_product_ids IS NULL OR COALESCE(array_length(p_product_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'Pilih minimal satu produk untuk dihapus.';
  END IF;

  IF v_role <> 'SUPER_ADMIN' AND (v_role <> 'EMPLOYEE' OR v_branch_id IS NULL) THEN
    RAISE EXCEPTION 'Anda tidak memiliki akses untuk menghapus produk.';
  END IF;

  SELECT p.name, ib.stock_base INTO v_non_zero
  FROM public.products p
  JOIN public.inventory_balances ib ON ib.product_id = p.id
  WHERE p.id = ANY(p_product_ids)
    AND p.is_active = TRUE
    AND (v_role = 'SUPER_ADMIN' OR p.branch_id = v_branch_id)
    AND ib.stock_base > 0
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'Produk "%" masih memiliki sisa stok (%). Kembalikan kulakan atau kosongkan stok ke 0 terlebih dahulu sebelum menghapus.',
      v_non_zero.name, v_non_zero.stock_base;
  END IF;

  UPDATE public.products
  SET is_active = FALSE,
      updated_at = NOW()
  WHERE id = ANY(p_product_ids)
    AND is_active = TRUE
    AND (v_role = 'SUPER_ADMIN' OR branch_id = v_branch_id);

  GET DIAGNOSTICS v_count = ROW_COUNT;

  IF v_count = 0 THEN
    RAISE EXCEPTION 'Produk tidak ditemukan atau sudah dinonaktifkan.';
  END IF;

  PERFORM public.internal_write_audit(
    v_user_id,
    v_branch_id,
    'PRODUCT_DEACTIVATE',
    'products',
    p_product_ids[1],
    jsonb_build_object('count', v_count, 'product_ids', p_product_ids)
  );

  RETURN jsonb_build_object('deactivated_count', v_count);
END;
$$;
