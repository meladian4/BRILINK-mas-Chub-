-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0025: Edit BRILink Transaction with Automatic Pos Recalculation
--                 and Full Edit Trail
-- ============================================================================

ALTER TABLE public.brilink_transactions
  ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS edited_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS edit_reason TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS edit_history JSONB NOT NULL DEFAULT '[]'::JSONB;

CREATE OR REPLACE FUNCTION public.rpc_edit_brilink_transaction(
  p_tx_id UUID,
  p_transaction_type_id UUID,
  p_nominal BIGINT,
  p_customer_fee BIGINT,
  p_external_fee BIGINT,
  p_payment_method TEXT,
  p_balance_account TEXT,
  p_reference_number TEXT DEFAULT '',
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
  v_tx RECORD;
  v_old_type_name TEXT;
  v_new_type_name TEXT;
  v_category TEXT;
  v_acct TEXT;
  v_reason TEXT;
  v_net_fee BIGINT;
  v_cash_in BIGINT := 0;
  v_cash_out BIGINT := 0;
  v_balance_delta BIGINT := 0;
  v_non_cash_delta BIGINT := 0;
  v_cash_delta BIGINT := 0;
  v_atm_delta BIGINT := 0;
  v_amanah_delta BIGINT := 0;
  v_before_json JSONB;
  v_after_json JSONB;
  v_history_entry JSONB;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  v_reason := trim(COALESCE(p_edit_reason, ''));
  IF v_reason = '' THEN
    RAISE EXCEPTION 'Alasan edit transaksi wajib diisi.';
  END IF;

  IF p_nominal < 0 OR p_customer_fee < 0 OR p_external_fee < 0 THEN
    RAISE EXCEPTION 'Nilai nominal, biaya admin, dan biaya bank tidak boleh negatif.';
  END IF;

  IF p_payment_method NOT IN ('CASH', 'TRANSFER') THEN
    RAISE EXCEPTION 'Metode pembayaran harus CASH atau TRANSFER.';
  END IF;

  SELECT * INTO v_tx
  FROM public.brilink_transactions
  WHERE id = p_tx_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaksi BRILink tidak ditemukan.';
  END IF;

  IF v_role <> 'SUPER_ADMIN' AND v_tx.branch_id <> v_branch_id THEN
    RAISE EXCEPTION 'Akses ditolak untuk cabang lain.';
  END IF;

  IF v_tx.status <> 'SUCCESS' THEN
    RAISE EXCEPTION 'Hanya transaksi berstatus BERHASIL yang dapat diedit.';
  END IF;

  IF v_tx.edited_at IS NOT NULL THEN
    RAISE EXCEPTION 'Transaksi ini sudah pernah diedit 1 kali dan tidak dapat diedit lagi.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.brilink_reversals WHERE original_transaction_id = p_tx_id
  ) THEN
    RAISE EXCEPTION 'Transaksi yang sudah di-reversal tidak dapat diedit.';
  END IF;

  SELECT full_name INTO v_editor_name FROM public.user_profiles WHERE id = v_user_id;
  SELECT name INTO v_old_type_name FROM public.brilink_transaction_types WHERE id = v_tx.transaction_type_id;
  SELECT name, category INTO v_new_type_name, v_category FROM public.brilink_transaction_types WHERE id = p_transaction_type_id;

  IF v_category IS NULL THEN
    RAISE EXCEPTION 'Jenis transaksi BRILink tidak ditemukan.';
  END IF;

  v_acct := CASE WHEN p_balance_account = 'AMANAH_BKLPK' THEN 'AMANAH_BKLPK' ELSE 'ATM_PUPUT' END;
  v_net_fee := p_customer_fee - p_external_fee;

  IF v_category = 'CASH_OUT' THEN
    IF p_payment_method = 'TRANSFER' THEN
      v_cash_in := 0;
      v_cash_out := p_nominal;
      v_non_cash_delta := p_nominal + p_customer_fee - p_external_fee;
      v_cash_delta := -p_nominal;
    ELSE
      v_cash_in := p_customer_fee;
      v_cash_out := p_nominal;
      v_non_cash_delta := p_nominal - p_external_fee;
      v_cash_delta := -p_nominal + p_customer_fee;
    END IF;
  ELSE
    IF p_payment_method = 'TRANSFER' THEN
      v_cash_in := 0;
      v_cash_out := 0;
      v_non_cash_delta := p_customer_fee - p_external_fee;
      v_cash_delta := 0;
    ELSE
      v_cash_in := p_nominal + p_customer_fee;
      v_cash_out := 0;
      v_cash_delta := p_nominal + p_customer_fee;
      v_non_cash_delta := -(p_nominal + p_external_fee);
    END IF;
  END IF;

  v_balance_delta := v_cash_in - v_cash_out - p_external_fee;

  IF v_acct = 'AMANAH_BKLPK' THEN
    v_amanah_delta := v_non_cash_delta;
  ELSE
    v_atm_delta := v_non_cash_delta;
  END IF;

  v_before_json := jsonb_build_object(
    'transaction_type', COALESCE(v_old_type_name, ''),
    'nominal', v_tx.nominal,
    'customer_fee', v_tx.customer_fee,
    'external_fee', v_tx.external_fee,
    'net_fee', v_tx.net_fee,
    'payment_method', v_tx.payment_method,
    'balance_account', v_tx.balance_account,
    'reference_number', COALESCE(v_tx.reference_number, ''),
    'notes', COALESCE(v_tx.notes, ''),
    'atm_puput_delta', v_tx.atm_puput_delta,
    'cash_delta', v_tx.cash_delta,
    'amanah_bklpk_delta', v_tx.amanah_bklpk_delta
  );

  v_after_json := jsonb_build_object(
    'transaction_type', COALESCE(v_new_type_name, ''),
    'nominal', p_nominal,
    'customer_fee', p_customer_fee,
    'external_fee', p_external_fee,
    'net_fee', v_net_fee,
    'payment_method', p_payment_method,
    'balance_account', v_acct,
    'reference_number', COALESCE(p_reference_number, ''),
    'notes', COALESCE(p_notes, ''),
    'atm_puput_delta', v_atm_delta,
    'cash_delta', v_cash_delta,
    'amanah_bklpk_delta', v_amanah_delta
  );

  v_history_entry := jsonb_build_object(
    'edited_at', NOW(),
    'edited_by', v_user_id,
    'edited_by_name', COALESCE(v_editor_name, 'Admin'),
    'reason', v_reason,
    'before', v_before_json,
    'after', v_after_json
  );

  UPDATE public.brilink_transactions
  SET
    transaction_type_id = p_transaction_type_id,
    nominal = p_nominal,
    customer_fee = p_customer_fee,
    external_fee = p_external_fee,
    net_fee = v_net_fee,
    cash_in = v_cash_in,
    cash_out = v_cash_out,
    balance_delta = v_balance_delta,
    payment_method = p_payment_method,
    balance_account = v_acct,
    atm_puput_delta = v_atm_delta,
    cash_delta = v_cash_delta,
    amanah_bklpk_delta = v_amanah_delta,
    reference_number = COALESCE(p_reference_number, ''),
    notes = COALESCE(p_notes, ''),
    edited_at = NOW(),
    edited_by = v_user_id,
    edit_reason = v_reason,
    edit_history = COALESCE(edit_history, '[]'::JSONB) || jsonb_build_array(v_history_entry)
  WHERE id = p_tx_id;

  -- Sync daily_branch_summaries & monthly_reports with the delta difference
  UPDATE public.daily_branch_summaries
  SET
    brilink_nominal = brilink_nominal + (p_nominal - v_tx.nominal),
    brilink_net_fee = brilink_net_fee + (v_net_fee - v_tx.net_fee),
    updated_at = NOW()
  WHERE branch_id = v_tx.branch_id
    AND summary_date = v_tx.transaction_date;

  PERFORM public.internal_upsert_monthly_report(v_tx.branch_id, v_tx.transaction_date);

  PERFORM public.internal_write_audit(
    v_user_id, v_tx.branch_id, 'BRILINK_TX_EDITED', 'brilink_transactions', p_tx_id,
    jsonb_build_object(
      'reason', v_reason,
      'before', v_before_json,
      'after', v_after_json
    )
  );

  RETURN jsonb_build_object(
    'id', p_tx_id,
    'net_fee', v_net_fee,
    'balance_delta', v_balance_delta,
    'atm_puput_delta', v_atm_delta,
    'cash_delta', v_cash_delta,
    'amanah_bklpk_delta', v_amanah_delta
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_edit_brilink_transaction(
  UUID, UUID, BIGINT, BIGINT, BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT
) TO authenticated;
