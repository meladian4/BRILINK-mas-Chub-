-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0037:
--   1. Lock cross-shift expense deletion for EMPLOYEE (only active OPEN shift
--      expenses can be deleted by employees; SUPER_ADMIN can always delete).
--   2. Add rpc_admin_eliminate_cash_adjustment with Super Admin password check
--      and dual mode ('ADMIN' without balance effect vs 'BALANCE' normal).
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
  v_shift_status TEXT;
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

  IF v_role <> 'SUPER_ADMIN' THEN
    SELECT status INTO v_shift_status FROM public.shifts WHERE id = v_exp.shift_id;
    IF v_shift_status IS DISTINCT FROM 'OPEN' THEN
      RAISE EXCEPTION 'Pengeluaran dari shift yang sudah ditutup tidak dapat dihapus oleh karyawan. Hubungi Super Admin untuk koreksi.';
    END IF;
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

-- 2. Super Admin Cash Adjustment Elimination (with password verification)
CREATE OR REPLACE FUNCTION public.rpc_admin_eliminate_cash_adjustment(
  p_adjustment_id UUID,
  p_mode TEXT,
  p_settled_amount BIGINT,
  p_notes TEXT,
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
  v_adj RECORD;
  v_mode TEXT := upper(trim(COALESCE(p_mode, 'ADMIN')));
  v_notes TEXT := trim(COALESCE(p_notes, ''));
  v_remaining BIGINT;
  v_settle_amt BIGINT;
  v_new_settled BIGINT;
  v_new_status TEXT;
  v_open_shift_id UUID;
  v_balance_effect BIGINT := 0;
  v_settlement_id UUID;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  IF v_role <> 'SUPER_ADMIN' THEN
    RAISE EXCEPTION 'Hanya Super Admin yang dapat melakukan eliminasi ini.';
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

  IF v_mode NOT IN ('ADMIN', 'BALANCE') THEN
    RAISE EXCEPTION 'Mode eliminasi tidak valid.';
  END IF;

  IF char_length(v_notes) = 0 THEN
    RAISE EXCEPTION 'Catatan Super Admin wajib diisi.';
  END IF;

  SELECT * INTO v_adj FROM public.cash_adjustments WHERE id = p_adjustment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data surplus / minus tidak ditemukan.';
  END IF;

  v_remaining := v_adj.amount - COALESCE(v_adj.settled_amount, 0);
  IF v_adj.status = 'RESOLVED' OR v_remaining <= 0 THEN
    RAISE EXCEPTION 'Catatan selisih ini sudah selesai sepenuhnya.';
  END IF;

  v_settle_amt := COALESCE(p_settled_amount, v_remaining);
  IF v_settle_amt <= 0 THEN
    RAISE EXCEPTION 'Nominal eliminasi harus lebih besar dari Rp0.';
  END IF;

  IF v_settle_amt > v_remaining THEN
    RAISE EXCEPTION 'Nominal eliminasi (Rp%) melebihi sisa selisih (Rp%).', v_settle_amt, v_remaining;
  END IF;

  IF v_mode = 'BALANCE' THEN
    SELECT id INTO v_open_shift_id
    FROM public.shifts
    WHERE branch_id = v_adj.branch_id AND status = 'OPEN'
    LIMIT 1;

    v_balance_effect := CASE
      WHEN v_adj.adjustment_type = 'SURPLUS' THEN -v_settle_amt
      ELSE v_settle_amt
    END;

    INSERT INTO public.cash_adjustment_settlements (
      adjustment_id, branch_id, shift_id, employee_id, adjustment_type, amount, notes
    ) VALUES (
      p_adjustment_id, v_adj.branch_id, v_open_shift_id, v_user_id, v_adj.adjustment_type, v_settle_amt, v_notes
    )
    RETURNING id INTO v_settlement_id;
  END IF;

  v_new_settled := COALESCE(v_adj.settled_amount, 0) + v_settle_amt;
  v_new_status := CASE WHEN v_new_settled >= v_adj.amount THEN 'RESOLVED' ELSE 'OPEN' END;

  UPDATE public.cash_adjustments
  SET
    settled_amount = v_new_settled,
    status = v_new_status,
    resolved_at = CASE WHEN v_new_status = 'RESOLVED' THEN NOW() ELSE resolved_at END,
    resolved_by = CASE WHEN v_new_status = 'RESOLVED' THEN v_user_id ELSE resolved_by END,
    resolved_shift_id = CASE WHEN v_new_status = 'RESOLVED' AND v_mode = 'BALANCE' THEN v_open_shift_id ELSE resolved_shift_id END,
    resolution_notes = CASE
      WHEN v_mode = 'ADMIN' THEN '[Eliminasi Admin] ' || v_notes
      ELSE v_notes
    END
  WHERE id = p_adjustment_id;

  PERFORM public.internal_write_audit(
    v_user_id,
    v_adj.branch_id,
    CASE WHEN v_mode = 'ADMIN' THEN 'CASH_ADJUSTMENT_ELIMINATED' ELSE 'CASH_ADJUSTMENT_SETTLED' END,
    'cash_adjustments',
    p_adjustment_id,
    jsonb_build_object(
      'adjustment_type', v_adj.adjustment_type,
      'mode', v_mode,
      'settled_amount', v_settle_amt,
      'remaining_amount', v_adj.amount - v_new_settled,
      'balance_effect', v_balance_effect,
      'status', v_new_status,
      'notes', v_notes
    )
  );

  RETURN jsonb_build_object(
    'id', p_adjustment_id,
    'mode', v_mode,
    'settled_amount', v_settle_amt,
    'remaining_amount', v_adj.amount - v_new_settled,
    'status', v_new_status,
    'balance_effect', v_balance_effect
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_admin_eliminate_cash_adjustment(UUID, TEXT, BIGINT, TEXT, TEXT) TO authenticated;
