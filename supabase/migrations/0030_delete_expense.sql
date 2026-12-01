-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0030: Delete Operational Expense with Summary Sync & Audit Log
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_delete_expense(
  p_expense_id UUID,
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
  v_exp RECORD;
  v_reason TEXT;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  SELECT * INTO v_exp FROM public.expenses WHERE id = p_expense_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data pengeluaran tidak ditemukan.';
  END IF;

  IF v_role <> 'SUPER_ADMIN' AND v_exp.branch_id <> v_branch_id THEN
    RAISE EXCEPTION 'Akses ditolak untuk cabang lain.';
  END IF;

  v_reason := trim(COALESCE(p_reason, ''));

  DELETE FROM public.expenses WHERE id = p_expense_id;

  UPDATE public.daily_branch_summaries
  SET
    operational_expenses = GREATEST(0, operational_expenses - v_exp.amount),
    updated_at = NOW()
  WHERE branch_id = v_exp.branch_id AND summary_date = v_exp.expense_date;

  PERFORM public.internal_upsert_monthly_report(v_exp.branch_id, v_exp.expense_date);

  PERFORM public.internal_write_audit(
    v_user_id, v_exp.branch_id, 'EXPENSE_DELETED', 'expenses', p_expense_id,
    jsonb_build_object(
      'description', v_exp.description,
      'amount', v_exp.amount,
      'expense_date', v_exp.expense_date,
      'reason', COALESCE(NULLIF(v_reason, ''), 'Dihapus dari menu Pengeluaran')
    )
  );

  RETURN jsonb_build_object(
    'deleted_id', p_expense_id,
    'amount', v_exp.amount
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_delete_expense(UUID, TEXT) TO authenticated;
