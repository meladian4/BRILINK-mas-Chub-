-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0024: Employee Direct Store Drawer Deposit to Super Admin
-- ============================================================================

-- 1. Restrict Super Admin rpc_adjust_store_drawer to CAPITAL_IN (Isi Modal) only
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
  v_new_balance BIGINT;
BEGIN
  SELECT r.v_user_id, r.v_role INTO v_user_id, v_role FROM public.require_active_user() r;

  IF v_role <> 'SUPER_ADMIN' THEN
    RAISE EXCEPTION 'Hanya Super Admin yang boleh mengisi modal Laci Toko.';
  END IF;

  IF p_movement_type <> 'CAPITAL_IN' THEN
    RAISE EXCEPTION 'Penarikan/setoran kas toko dilakukan oleh cabang dari menu Toko.';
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

  v_new_balance := v_drawer.balance + p_amount;

  UPDATE public.store_drawers
  SET balance = v_new_balance, updated_at = NOW()
  WHERE branch_id = p_branch_id;

  INSERT INTO public.store_drawer_movements (
    branch_id, employee_id, movement_type, amount_delta,
    balance_before, balance_after, reference_table, notes
  ) VALUES (
    p_branch_id, v_user_id, 'CAPITAL_IN', p_amount,
    v_drawer.balance, v_new_balance, 'store_drawers', COALESCE(NULLIF(trim(p_notes), ''), 'Isi modal toko')
  );

  PERFORM public.internal_write_audit(
    v_user_id, p_branch_id, 'STORE_DRAWER_ADJUSTMENT', 'store_drawers', p_branch_id,
    jsonb_build_object(
      'movement_type', 'CAPITAL_IN',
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

-- 2. Employee direct deposit from branch Store Drawer to Super Admin (no approval needed)
CREATE OR REPLACE FUNCTION public.rpc_deposit_store_drawer(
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
  v_new_balance BIGINT;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  IF v_role <> 'EMPLOYEE' OR v_branch_id IS NULL THEN
    RAISE EXCEPTION 'Hanya karyawan cabang yang dapat melakukan setor kas Laci Toko.';
  END IF;

  IF COALESCE(p_amount, 0) <= 0 THEN
    RAISE EXCEPTION 'Nominal setoran harus lebih dari 0.';
  END IF;

  INSERT INTO public.store_drawers (branch_id, balance)
  VALUES (v_branch_id, 0)
  ON CONFLICT (branch_id) DO NOTHING;

  SELECT * INTO v_drawer
  FROM public.store_drawers
  WHERE branch_id = v_branch_id
  FOR UPDATE;

  v_new_balance := v_drawer.balance - p_amount;
  IF v_new_balance < 0 THEN
    RAISE EXCEPTION 'Saldo Laci Toko tidak mencukupi untuk setor (tersedia: Rp %, diminta: Rp %).',
      v_drawer.balance, p_amount;
  END IF;

  UPDATE public.store_drawers
  SET balance = v_new_balance, updated_at = NOW()
  WHERE branch_id = v_branch_id;

  INSERT INTO public.store_drawer_movements (
    branch_id, employee_id, movement_type, amount_delta,
    balance_before, balance_after, reference_table, notes
  ) VALUES (
    v_branch_id, v_user_id, 'CAPITAL_OUT', -p_amount,
    v_drawer.balance, v_new_balance, 'store_drawers',
    COALESCE(NULLIF(trim(p_notes), ''), 'Setor kas toko ke Super Admin')
  );

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id, 'STORE_DRAWER_DEPOSIT', 'store_drawers', v_branch_id,
    jsonb_build_object(
      'amount', p_amount,
      'balance_before', v_drawer.balance,
      'balance_after', v_new_balance,
      'notes', COALESCE(p_notes, '')
    )
  );

  RETURN jsonb_build_object(
    'branch_id', v_branch_id,
    'balance_before', v_drawer.balance,
    'balance_after', v_new_balance
  );
END;
$$;

-- 3. Ensure authenticated role can query store drawer tables and call new RPCs
GRANT SELECT ON public.store_drawers, public.store_drawer_movements TO authenticated;
GRANT EXECUTE ON FUNCTION
  public.rpc_reverse_sale(UUID, TEXT),
  public.rpc_adjust_store_drawer(UUID, TEXT, BIGINT, TEXT),
  public.rpc_deposit_store_drawer(BIGINT, TEXT)
TO authenticated;
