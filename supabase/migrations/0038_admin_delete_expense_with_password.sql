-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0038: Super Admin delete operational expense with password check
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_admin_delete_expense(
  p_expense_id UUID,
  p_reason TEXT,
  p_password TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_user_id UUID;
  v_role TEXT;
  v_branch_id UUID;
  v_pwd_ok BOOLEAN := FALSE;
  v_reason TEXT := trim(COALESCE(p_reason, ''));
  v_exp RECORD;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  IF v_role <> 'SUPER_ADMIN' THEN
    RAISE EXCEPTION 'Hanya Super Admin yang dapat menggunakan fitur ini.';
  END IF;

  IF char_length(COALESCE(p_password, '')) = 0 THEN
    RAISE EXCEPTION 'Password Super Admin wajib diisi.';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM auth.users u
    WHERE u.id = v_user_id
      AND u.encrypted_password = crypt(p_password, u.encrypted_password)
  ) INTO v_pwd_ok;

  IF NOT v_pwd_ok THEN
    RAISE EXCEPTION 'Password Super Admin salah.';
  END IF;

  IF char_length(v_reason) = 0 THEN
    RAISE EXCEPTION 'Alasan penghapusan pengeluaran wajib diisi.';
  END IF;

  SELECT * INTO v_exp FROM public.expenses WHERE id = p_expense_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data pengeluaran tidak ditemukan.';
  END IF;

  DELETE FROM public.expenses WHERE id = p_expense_id;

  UPDATE public.daily_branch_summaries
  SET
    operational_expenses = GREATEST(0, operational_expenses - v_exp.amount),
    updated_at = NOW()
  WHERE branch_id = v_exp.branch_id AND summary_date = v_exp.expense_date;

  PERFORM public.internal_upsert_monthly_report(v_exp.branch_id, v_exp.expense_date);

  PERFORM public.internal_write_audit(
    v_user_id,
    v_exp.branch_id,
    'EXPENSE_DELETED',
    'expenses',
    p_expense_id,
    jsonb_build_object(
      'description', v_exp.description,
      'amount', v_exp.amount,
      'expense_date', v_exp.expense_date,
      'shift_id', v_exp.shift_id,
      'deleted_by_super_admin', TRUE,
      'reason', v_reason
    )
  );

  RETURN jsonb_build_object(
    'deleted_id', p_expense_id,
    'amount', v_exp.amount
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_admin_delete_expense(UUID, TEXT, TEXT) TO authenticated;
