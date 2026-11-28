-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0003: Atomic Financial & Operational PostgreSQL RPCs
-- All financial math uses integer BIGINT IDR. Server derives branch_id & user_id.
-- ============================================================================

-- Internal audit logger
CREATE OR REPLACE FUNCTION public.internal_write_audit(
  p_user_id UUID,
  p_branch_id UUID,
  p_action TEXT,
  p_entity_table TEXT,
  p_entity_id UUID,
  p_details JSONB DEFAULT '{}'::JSONB
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.audit_logs (user_id, branch_id, action, entity_table, entity_id, details)
  VALUES (p_user_id, p_branch_id, p_action, p_entity_table, p_entity_id, COALESCE(p_details, '{}'::JSONB));
END;
$$;

-- Helper to get authenticated active employee context
CREATE OR REPLACE FUNCTION public.require_active_user(
  OUT v_user_id UUID,
  OUT v_role TEXT,
  OUT v_branch_id UUID
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_active BOOLEAN;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Autentikasi diperlukan.';
  END IF;

  SELECT role, branch_id, is_active
    INTO v_role, v_branch_id, v_active
  FROM public.user_profiles
  WHERE id = v_user_id;

  IF NOT FOUND OR v_active IS NOT TRUE THEN
    RAISE EXCEPTION 'Akun tidak aktif atau tidak ditemukan.';
  END IF;
END;
$$;

-- ============================================================================
-- 1. LOG AUTH EVENTS (LOGIN / LOGOUT)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_log_auth_event(
  p_action TEXT,
  p_details JSONB DEFAULT '{}'::JSONB
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_branch UUID;
BEGIN
  IF v_uid IS NULL THEN RETURN; END IF;
  IF p_action NOT IN ('LOGIN', 'LOGOUT', 'PASSWORD_CHANGED') THEN
    RAISE EXCEPTION 'Aksi audit tidak valid.';
  END IF;
  SELECT branch_id INTO v_branch FROM public.user_profiles WHERE id = v_uid;
  PERFORM public.internal_write_audit(v_uid, v_branch, p_action, 'user_profiles', v_uid, p_details);
END;
$$;

-- ============================================================================
-- 2. CREATE BRILINK TRANSACTION (INDIVIDUAL, IDEMPOTENT, IMMUTABLE)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_create_brilink_transaction(
  p_transaction_type_id UUID,
  p_nominal BIGINT,
  p_customer_fee BIGINT,
  p_external_fee BIGINT,
  p_cash_in BIGINT,
  p_cash_out BIGINT,
  p_payment_method TEXT,
  p_status TEXT,
  p_reference_number TEXT DEFAULT '',
  p_failure_reason TEXT DEFAULT '',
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
  v_existing_id UUID;
  v_tx_id UUID;
  v_net_fee BIGINT;
  v_balance_delta BIGINT;
  v_tx_date DATE := public.jakarta_today();
  v_idem TEXT;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  IF v_role <> 'EMPLOYEE' OR v_branch_id IS NULL THEN
    RAISE EXCEPTION 'Hanya karyawan cabang yang dapat mencatat transaksi BRILink.';
  END IF;

  IF p_status NOT IN ('SUCCESS', 'FAILED') THEN
    RAISE EXCEPTION 'Status transaksi awal harus SUCCESS atau FAILED.';
  END IF;

  IF p_status = 'FAILED' AND char_length(trim(COALESCE(p_failure_reason, ''))) = 0 THEN
    RAISE EXCEPTION 'Alasan kegagalan wajib diisi untuk transaksi FAILED.';
  END IF;

  IF p_nominal < 0 OR p_customer_fee < 0 OR p_external_fee < 0 OR p_cash_in < 0 OR p_cash_out < 0 THEN
    RAISE EXCEPTION 'Nilai nominal, biaya, dan kas tidak boleh negatif.';
  END IF;

  v_idem := COALESCE(NULLIF(trim(p_idempotency_key), ''), gen_random_uuid()::TEXT);

  -- Idempotency check
  SELECT id INTO v_existing_id FROM public.brilink_transactions WHERE idempotency_key = v_idem;
  IF v_existing_id IS NOT NULL THEN
    RETURN jsonb_build_object('id', v_existing_id, 'duplicate', TRUE);
  END IF;

  -- Attach to active open shift if present
  SELECT id INTO v_shift_id
  FROM public.shifts
  WHERE branch_id = v_branch_id AND status = 'OPEN'
  LIMIT 1;

  IF p_status = 'SUCCESS' THEN
    v_net_fee := p_customer_fee - p_external_fee;
    v_balance_delta := p_cash_in - p_cash_out - p_external_fee;
  ELSE
    -- Failed transactions never count as income or balance movement
    v_net_fee := 0;
    v_balance_delta := 0;
  END IF;

  INSERT INTO public.brilink_transactions (
    branch_id, shift_id, employee_id, transaction_type_id, reference_number,
    nominal, customer_fee, external_fee, net_fee, cash_in, cash_out, balance_delta,
    payment_method, status, failure_reason, notes, idempotency_key, transaction_date
  ) VALUES (
    v_branch_id, v_shift_id, v_user_id, p_transaction_type_id, COALESCE(p_reference_number, ''),
    p_nominal, p_customer_fee, p_external_fee, v_net_fee, p_cash_in, p_cash_out, v_balance_delta,
    p_payment_method, p_status, COALESCE(p_failure_reason, ''), COALESCE(p_notes, ''), v_idem, v_tx_date
  )
  RETURNING id INTO v_tx_id;

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id,
    CASE WHEN p_status = 'FAILED' THEN 'BRILINK_TX_FAILED' ELSE 'BRILINK_TX_CREATED' END,
    'brilink_transactions', v_tx_id,
    jsonb_build_object(
      'nominal', p_nominal, 'customer_fee', p_customer_fee, 'external_fee', p_external_fee,
      'net_fee', v_net_fee, 'balance_delta', v_balance_delta, 'status', p_status
    )
  );

  RETURN jsonb_build_object('id', v_tx_id, 'duplicate', FALSE, 'net_fee', v_net_fee, 'balance_delta', v_balance_delta);
END;
$$;

-- ============================================================================
-- 3. REVERSE BRILINK TRANSACTION (PRESERVES ORIGINAL RECORD)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_reverse_brilink_transaction(
  p_original_tx_id UUID,
  p_reason TEXT,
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
  v_orig RECORD;
  v_shift_id UUID;
  v_rev_tx_id UUID;
  v_idem TEXT;
  v_existing_id UUID;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  IF char_length(trim(COALESCE(p_reason, ''))) = 0 THEN
    RAISE EXCEPTION 'Alasan reversal wajib diisi.';
  END IF;

  v_idem := COALESCE(NULLIF(trim(p_idempotency_key), ''), gen_random_uuid()::TEXT);
  SELECT id INTO v_existing_id FROM public.brilink_transactions WHERE idempotency_key = v_idem;
  IF v_existing_id IS NOT NULL THEN
    RETURN jsonb_build_object('reversal_transaction_id', v_existing_id, 'duplicate', TRUE);
  END IF;

  SELECT * INTO v_orig
  FROM public.brilink_transactions
  WHERE id = p_original_tx_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaksi asli tidak ditemukan.';
  END IF;

  IF v_role <> 'SUPER_ADMIN' AND v_orig.branch_id <> v_branch_id THEN
    RAISE EXCEPTION 'Akses ditolak: transaksi bukan milik cabang Anda.';
  END IF;

  IF v_orig.status <> 'SUCCESS' THEN
    RAISE EXCEPTION 'Hanya transaksi berstatus SUCCESS yang dapat di-reversal.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.brilink_reversals WHERE original_transaction_id = p_original_tx_id) THEN
    RAISE EXCEPTION 'Transaksi ini sudah pernah di-reversal.';
  END IF;

  SELECT id INTO v_shift_id
  FROM public.shifts
  WHERE branch_id = v_orig.branch_id AND status = 'OPEN'
  LIMIT 1;

  -- Create immutable REVERSAL transaction negating original financial impact
  INSERT INTO public.brilink_transactions (
    branch_id, shift_id, employee_id, transaction_type_id, reference_number,
    nominal, customer_fee, external_fee, net_fee, cash_in, cash_out, balance_delta,
    payment_method, status, failure_reason, notes, idempotency_key, transaction_date
  ) VALUES (
    v_orig.branch_id, v_shift_id, v_user_id, v_orig.transaction_type_id, v_orig.reference_number,
    v_orig.nominal, v_orig.customer_fee, v_orig.external_fee, -v_orig.net_fee,
    v_orig.cash_out, v_orig.cash_in, -v_orig.balance_delta,
    v_orig.payment_method, 'REVERSAL', p_reason,
    'Reversal dari transaksi ' || v_orig.id::TEXT, v_idem, public.jakarta_today()
  )
  RETURNING id INTO v_rev_tx_id;

  INSERT INTO public.brilink_reversals (
    branch_id, original_transaction_id, reversal_transaction_id,
    employee_id, reason, reversed_net_fee, reversed_balance_delta
  ) VALUES (
    v_orig.branch_id, v_orig.id, v_rev_tx_id,
    v_user_id, p_reason, -v_orig.net_fee, -v_orig.balance_delta
  );

  PERFORM public.internal_write_audit(
    v_user_id, v_orig.branch_id, 'BRILINK_TX_REVERSAL', 'brilink_reversals', v_rev_tx_id,
    jsonb_build_object('original_transaction_id', v_orig.id, 'reason', p_reason, 'reversed_net_fee', -v_orig.net_fee)
  );

  RETURN jsonb_build_object('reversal_transaction_id', v_rev_tx_id, 'duplicate', FALSE);
END;
$$;

-- ============================================================================
-- 4. OPEN SHIFT
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_open_shift(
  p_shift_type TEXT,
  p_atm_puput BIGINT,
  p_cash BIGINT,
  p_amanah_bklpk BIGINT,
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
  v_shift_id UUID;
  v_today DATE := public.jakarta_today();
  v_total BIGINT;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  IF v_role <> 'EMPLOYEE' OR v_branch_id IS NULL THEN
    RAISE EXCEPTION 'Hanya karyawan cabang yang dapat membuka shift.';
  END IF;

  IF p_shift_type NOT IN ('MORNING', 'AFTERNOON') THEN
    RAISE EXCEPTION 'Tipe shift tidak valid.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.shifts WHERE branch_id = v_branch_id AND status = 'OPEN') THEN
    RAISE EXCEPTION 'Masih ada shift yang sedang aktif (OPEN) di cabang ini. Tutup shift sebelumnya terlebih dahulu.';
  END IF;

  v_total := p_atm_puput + p_cash + p_amanah_bklpk;

  INSERT INTO public.shifts (branch_id, employee_id, shift_date, shift_type, status, opening_notes)
  VALUES (v_branch_id, v_user_id, v_today, p_shift_type, 'OPEN', COALESCE(p_notes, ''))
  RETURNING id INTO v_shift_id;

  INSERT INTO public.shift_balances (
    shift_id, branch_id, employee_id, snapshot_type, atm_puput, cash, amanah_bklpk, surplus_shortage
  ) VALUES (
    v_shift_id, v_branch_id, v_user_id, 'OPENING', p_atm_puput, p_cash, p_amanah_bklpk, 0
  );

  INSERT INTO public.shift_reports (
    shift_id, branch_id, employee_id, report_date, opening_total_balance, notes
  ) VALUES (
    v_shift_id, v_branch_id, v_user_id, v_today, v_total, COALESCE(p_notes, '')
  );

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id, 'SHIFT_OPENED', 'shifts', v_shift_id,
    jsonb_build_object('shift_type', p_shift_type, 'atm_puput', p_atm_puput, 'cash', p_cash, 'amanah_bklpk', p_amanah_bklpk, 'total_balance', v_total)
  );

  RETURN jsonb_build_object('shift_id', v_shift_id, 'opening_total_balance', v_total);
END;
$$;

-- ============================================================================
-- 5. LIVE SHIFT RECONCILIATION PREVIEW (SERVER-SIDE CALCULATION)
-- ============================================================================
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
  v_tx_count INTEGER := 0;
  v_tx_nominal BIGINT := 0;
  v_tx_net_fee BIGINT := 0;
  v_tx_balance_delta BIGINT := 0;
  v_sales_total BIGINT := 0;
  v_expenses_total BIGINT := 0;
  v_cash_purchases_total BIGINT := 0;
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

  SELECT COALESCE(total_balance, 0) INTO v_opening_total
  FROM public.shift_balances
  WHERE shift_id = p_shift_id AND snapshot_type = 'OPENING';

  SELECT
    COUNT(*) FILTER (WHERE status = 'SUCCESS'),
    COALESCE(SUM(nominal) FILTER (WHERE status = 'SUCCESS'), 0),
    COALESCE(SUM(net_fee) FILTER (WHERE status IN ('SUCCESS', 'REVERSAL')), 0),
    COALESCE(SUM(balance_delta) FILTER (WHERE status IN ('SUCCESS', 'REVERSAL')), 0)
  INTO v_tx_count, v_tx_nominal, v_tx_net_fee, v_tx_balance_delta
  FROM public.brilink_transactions
  WHERE shift_id = p_shift_id;

  SELECT COALESCE(SUM(total_amount), 0) INTO v_sales_total
  FROM public.sales
  WHERE shift_id = p_shift_id;

  SELECT COALESCE(SUM(amount), 0) INTO v_expenses_total
  FROM public.expenses
  WHERE shift_id = p_shift_id;

  SELECT COALESCE(SUM(total_amount), 0) INTO v_cash_purchases_total
  FROM public.inventory_purchases
  WHERE shift_id = p_shift_id AND payment_source = 'CASH';

  v_expected_closing := v_opening_total + v_tx_balance_delta + v_sales_total - v_expenses_total - v_cash_purchases_total;

  RETURN jsonb_build_object(
    'shift_id', p_shift_id,
    'opening_total_balance', v_opening_total,
    'total_brilink_tx_count', v_tx_count,
    'total_brilink_nominal', v_tx_nominal,
    'total_brilink_net_fee', v_tx_net_fee,
    'net_brilink_cash_flow', v_tx_balance_delta,
    'total_product_sales', v_sales_total,
    'total_expenses', v_expenses_total,
    'total_cash_purchases', v_cash_purchases_total,
    'expected_closing_balance', v_expected_closing
  );
END;
$$;

-- ============================================================================
-- 6. CLOSE SHIFT (RECONCILIATION, CHECKS, FEES, HANDOVER & NOTIFICATIONS)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_close_shift(
  p_shift_id UUID,
  p_atm_puput BIGINT,
  p_cash BIGINT,
  p_amanah_bklpk BIGINT,
  p_surplus_shortage BIGINT DEFAULT 0,
  p_discrepancy_reason TEXT DEFAULT '',
  p_edc_status TEXT DEFAULT 'NORMAL',
  p_edc_notes TEXT DEFAULT '',
  p_cctv_status TEXT DEFAULT 'NORMAL',
  p_cctv_notes TEXT DEFAULT '',
  p_flip_status TEXT DEFAULT 'NORMAL',
  p_flip_notes TEXT DEFAULT '',
  p_environment_status TEXT DEFAULT 'NORMAL',
  p_environment_notes TEXT DEFAULT '',
  p_fee_items JSONB DEFAULT '[]'::JSONB,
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
  v_shift RECORD;
  v_branch_name TEXT;
  v_recon JSONB;
  v_opening_total BIGINT;
  v_expected_closing BIGINT;
  v_actual_total BIGINT;
  v_total_reported BIGINT;
  v_discrepancy BIGINT;
  v_handover_id UUID;
  v_fee_item JSONB;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  SELECT * INTO v_shift FROM public.shifts WHERE id = p_shift_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Shift tidak ditemukan.';
  END IF;

  IF v_role <> 'EMPLOYEE' OR v_shift.branch_id <> v_branch_id THEN
    RAISE EXCEPTION 'Akses ditolak untuk menutup shift cabang ini.';
  END IF;

  IF v_shift.status <> 'OPEN' THEN
    RAISE EXCEPTION 'Shift ini sudah ditutup.';
  END IF;

  SELECT name INTO v_branch_name FROM public.branches WHERE id = v_branch_id;

  v_recon := public.rpc_get_shift_reconciliation(p_shift_id);
  v_opening_total := (v_recon->>'opening_total_balance')::BIGINT;
  v_expected_closing := (v_recon->>'expected_closing_balance')::BIGINT;
  v_actual_total := p_atm_puput + p_cash + p_amanah_bklpk;
  v_total_reported := v_actual_total + COALESCE(p_surplus_shortage, 0);
  v_discrepancy := v_actual_total - v_expected_closing;

  IF v_discrepancy <> 0 AND char_length(trim(COALESCE(p_discrepancy_reason, ''))) = 0 THEN
    RAISE EXCEPTION 'Terdapat selisih saldo sebesar Rp%. Penjelasan selisih wajib diisi.', v_discrepancy;
  END IF;

  -- Record closing balance snapshot
  INSERT INTO public.shift_balances (
    shift_id, branch_id, employee_id, snapshot_type, atm_puput, cash, amanah_bklpk, surplus_shortage
  ) VALUES (
    p_shift_id, v_branch_id, v_user_id, 'CLOSING', p_atm_puput, p_cash, p_amanah_bklpk, COALESCE(p_surplus_shortage, 0)
  );

  -- Record operational checks
  INSERT INTO public.operational_checks (
    shift_id, branch_id, employee_id,
    edc_status, edc_notes, cctv_status, cctv_notes,
    flip_status, flip_notes, environment_status, environment_notes
  ) VALUES (
    p_shift_id, v_branch_id, v_user_id,
    p_edc_status, COALESCE(p_edc_notes, ''), p_cctv_status, COALESCE(p_cctv_notes, ''),
    p_flip_status, COALESCE(p_flip_notes, ''), p_environment_status, COALESCE(p_environment_notes, '')
  );

  -- Record independent fee source entries from closing report
  FOR v_fee_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_fee_items, '[]'::JSONB))
  LOOP
    IF COALESCE((v_fee_item->>'amount')::BIGINT, 0) <> 0 THEN
      INSERT INTO public.fee_records (
        branch_id, shift_id, employee_id, fee_source_id, record_date, amount, notes, source_reference_type, source_reference_id
      ) VALUES (
        v_branch_id, p_shift_id, v_user_id,
        (v_fee_item->>'fee_source_id')::UUID,
        v_shift.shift_date,
        (v_fee_item->>'amount')::BIGINT,
        COALESCE(v_fee_item->>'notes', 'Laporan tutup shift'),
        'SHIFT_REPORT', p_shift_id
      );
    END IF;
  END LOOP;

  -- Update shift_reports summary
  UPDATE public.shift_reports SET
    expected_closing_balance = v_expected_closing,
    actual_closing_balance = v_actual_total,
    discrepancy_amount = v_discrepancy,
    discrepancy_reason = COALESCE(p_discrepancy_reason, ''),
    surplus_shortage = COALESCE(p_surplus_shortage, 0),
    total_reported_balance = v_total_reported,
    total_brilink_tx_count = (v_recon->>'total_brilink_tx_count')::INTEGER,
    total_brilink_nominal = (v_recon->>'total_brilink_nominal')::BIGINT,
    total_brilink_net_fee = (v_recon->>'total_brilink_net_fee')::BIGINT,
    total_product_sales = (v_recon->>'total_product_sales')::BIGINT,
    total_expenses = (v_recon->>'total_expenses')::BIGINT,
    total_cash_purchases = (v_recon->>'total_cash_purchases')::BIGINT,
    notes = COALESCE(p_notes, ''),
    updated_at = NOW()
  WHERE shift_id = p_shift_id;

  -- Close shift
  UPDATE public.shifts SET
    status = 'CLOSED',
    closed_at = NOW(),
    closing_notes = COALESCE(p_notes, ''),
    updated_at = NOW()
  WHERE id = p_shift_id;

  -- Auto-transfer closing balance data to shift_handover (PENDING incoming confirmation)
  INSERT INTO public.shift_handover (
    branch_id, outgoing_shift_id, outgoing_employee_id, status,
    handed_atm_puput, handed_cash, handed_amanah_bklpk, notes
  ) VALUES (
    v_branch_id, p_shift_id, v_user_id, 'PENDING',
    p_atm_puput, p_cash, p_amanah_bklpk, COALESCE(p_notes, '')
  )
  RETURNING id INTO v_handover_id;

  -- Notification 1: Balance discrepancy (only if discrepancy != 0)
  IF v_discrepancy <> 0 THEN
    INSERT INTO public.operational_notifications (
      branch_id, notification_type, severity, title, message, reference_table, reference_id
    ) VALUES (
      v_branch_id, 'BALANCE_DISCREPANCY', 'CRITICAL',
      'Selisih Saldo Tutup Shift — ' || v_branch_name,
      'Terdapat selisih saldo Rp' || v_discrepancy::TEXT || ' pada shift ' || v_shift.shift_type || ' (' || v_shift.shift_date::TEXT || '). Alasan: ' || p_discrepancy_reason,
      'shifts', p_shift_id
    );
  END IF;

  -- Notification 2: Unconfirmed shift handover (resolved once incoming employee confirms)
  INSERT INTO public.operational_notifications (
    branch_id, notification_type, severity, title, message, reference_table, reference_id
  ) VALUES (
    v_branch_id, 'UNCONFIRMED_HANDOVER', 'WARNING',
    'Serah Terima Shift Belum Dikonfirmasi — ' || v_branch_name,
    'Shift ' || v_shift.shift_type || ' (' || v_shift.shift_date::TEXT || ') telah ditutup dengan total saldo Rp' || v_actual_total::TEXT || ' dan menunggu konfirmasi karyawan shift berikutnya.',
    'shift_handover', v_handover_id
  );

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id, 'SHIFT_CLOSED', 'shifts', p_shift_id,
    jsonb_build_object(
      'expected_closing', v_expected_closing, 'actual_closing', v_actual_total,
      'discrepancy', v_discrepancy, 'handover_id', v_handover_id
    )
  );

  RETURN jsonb_build_object(
    'shift_id', p_shift_id,
    'handover_id', v_handover_id,
    'expected_closing_balance', v_expected_closing,
    'actual_closing_balance', v_actual_total,
    'discrepancy_amount', v_discrepancy
  );
END;
$$;

-- ============================================================================
-- 7. CONFIRM SHIFT HANDOVER (STRICT TWO-PERSON CONFIRMATION)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_confirm_handover(
  p_handover_id UUID,
  p_received_atm_puput BIGINT,
  p_received_cash BIGINT,
  p_received_amanah_bklpk BIGINT,
  p_discrepancy_reason TEXT DEFAULT '',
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
  v_ho RECORD;
  v_branch_name TEXT;
  v_received_total BIGINT;
  v_discrepancy BIGINT;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  SELECT * INTO v_ho FROM public.shift_handover WHERE id = p_handover_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data serah terima tidak ditemukan.';
  END IF;

  IF v_role <> 'EMPLOYEE' OR v_ho.branch_id <> v_branch_id THEN
    RAISE EXCEPTION 'Akses ditolak: serah terima bukan untuk cabang Anda.';
  END IF;

  IF v_ho.status <> 'PENDING' THEN
    RAISE EXCEPTION 'Serah terima ini sudah dikonfirmasi.';
  END IF;

  IF v_ho.outgoing_employee_id = v_user_id THEN
    RAISE EXCEPTION 'Konfirmasi serah terima harus dilakukan oleh karyawan shift berikutnya (bukan karyawan yang menutup shift).';
  END IF;

  v_received_total := p_received_atm_puput + p_received_cash + p_received_amanah_bklpk;
  v_discrepancy := v_received_total - v_ho.handed_total_balance;

  IF v_discrepancy <> 0 AND char_length(trim(COALESCE(p_discrepancy_reason, ''))) = 0 THEN
    RAISE EXCEPTION 'Saldo diterima berbeda Rp% dari saldo diserahkan. Penjelasan wajib diisi.', v_discrepancy;
  END IF;

  UPDATE public.shift_handover SET
    incoming_employee_id = v_user_id,
    status = 'CONFIRMED',
    received_atm_puput = p_received_atm_puput,
    received_cash = p_received_cash,
    received_amanah_bklpk = p_received_amanah_bklpk,
    discrepancy_amount = v_discrepancy,
    discrepancy_reason = COALESCE(p_discrepancy_reason, ''),
    confirmed_at = NOW(),
    notes = CASE WHEN char_length(trim(COALESCE(p_notes, ''))) > 0 THEN COALESCE(notes, '') || ' | Penerima: ' || p_notes ELSE notes END
  WHERE id = p_handover_id;

  UPDATE public.shifts SET status = 'HANDED_OVER', updated_at = NOW()
  WHERE id = v_ho.outgoing_shift_id;

  -- Resolve unconfirmed handover notification
  UPDATE public.operational_notifications
  SET is_resolved = TRUE, resolved_at = NOW()
  WHERE notification_type = 'UNCONFIRMED_HANDOVER'
    AND reference_id = p_handover_id
    AND is_resolved = FALSE;

  -- If handover has discrepancy, notify Super Admin
  IF v_discrepancy <> 0 THEN
    SELECT name INTO v_branch_name FROM public.branches WHERE id = v_branch_id;
    INSERT INTO public.operational_notifications (
      branch_id, notification_type, severity, title, message, reference_table, reference_id
    ) VALUES (
      v_branch_id, 'BALANCE_DISCREPANCY', 'CRITICAL',
      'Selisih Saldo Serah Terima — ' || v_branch_name,
      'Selisih saldo saat serah terima sebesar Rp' || v_discrepancy::TEXT || '. Alasan: ' || p_discrepancy_reason,
      'shift_handover', p_handover_id
    );
  END IF;

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id, 'HANDOVER_CONFIRMED', 'shift_handover', p_handover_id,
    jsonb_build_object(
      'handed_total', v_ho.handed_total_balance,
      'received_total', v_received_total,
      'discrepancy', v_discrepancy
    )
  );

  RETURN jsonb_build_object('handover_id', p_handover_id, 'status', 'CONFIRMED', 'discrepancy_amount', v_discrepancy);
END;
$$;

-- ============================================================================
-- 8. CREATE OPERATIONAL EXPENSE (SEPARATE FROM INVENTORY PURCHASES)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_create_expense(
  p_category_id UUID,
  p_description TEXT,
  p_amount BIGINT,
  p_expense_date DATE DEFAULT NULL,
  p_notes TEXT DEFAULT '',
  p_receipt_url TEXT DEFAULT '',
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
  v_id UUID;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  IF v_role <> 'EMPLOYEE' OR v_branch_id IS NULL THEN
    RAISE EXCEPTION 'Hanya karyawan cabang yang dapat mencatat pengeluaran operasional.';
  END IF;

  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'Jumlah pengeluaran harus lebih dari 0.';
  END IF;

  v_idem := COALESCE(NULLIF(trim(p_idempotency_key), ''), gen_random_uuid()::TEXT);
  SELECT id INTO v_existing_id FROM public.expenses WHERE idempotency_key = v_idem;
  IF v_existing_id IS NOT NULL THEN
    RETURN jsonb_build_object('id', v_existing_id, 'duplicate', TRUE);
  END IF;

  SELECT id INTO v_shift_id FROM public.shifts WHERE branch_id = v_branch_id AND status = 'OPEN' LIMIT 1;

  INSERT INTO public.expenses (
    branch_id, shift_id, employee_id, category_id, expense_date,
    description, amount, notes, receipt_url, idempotency_key
  ) VALUES (
    v_branch_id, v_shift_id, v_user_id, p_category_id, COALESCE(p_expense_date, public.jakarta_today()),
    trim(p_description), p_amount, COALESCE(p_notes, ''), COALESCE(p_receipt_url, ''), v_idem
  )
  RETURNING id INTO v_id;

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id, 'EXPENSE_CREATED', 'expenses', v_id,
    jsonb_build_object('description', trim(p_description), 'amount', p_amount)
  );

  RETURN jsonb_build_object('id', v_id, 'duplicate', FALSE);
END;
$$;

-- ============================================================================
-- 9. CREATE FEE RECORD (INDEPENDENT FEE SOURCES)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_create_fee_record(
  p_fee_source_id UUID,
  p_amount BIGINT,
  p_record_date DATE DEFAULT NULL,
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
  v_shift_id UUID;
  v_id UUID;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  IF v_role <> 'EMPLOYEE' OR v_branch_id IS NULL THEN
    RAISE EXCEPTION 'Hanya karyawan cabang yang dapat mencatat akumulasi fee.';
  END IF;

  SELECT id INTO v_shift_id FROM public.shifts WHERE branch_id = v_branch_id AND status = 'OPEN' LIMIT 1;

  INSERT INTO public.fee_records (
    branch_id, shift_id, employee_id, fee_source_id, record_date, amount, notes, source_reference_type
  ) VALUES (
    v_branch_id, v_shift_id, v_user_id, p_fee_source_id, COALESCE(p_record_date, public.jakarta_today()),
    p_amount, COALESCE(p_notes, ''), 'MANUAL'
  )
  RETURNING id INTO v_id;

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id, 'FEE_RECORD_CREATED', 'fee_records', v_id,
    jsonb_build_object('fee_source_id', p_fee_source_id, 'amount', p_amount)
  );

  RETURN jsonb_build_object('id', v_id);
END;
$$;

-- ============================================================================
-- 10. CREATE PRODUCT (BRANCH-SCOPED WITH FLEXIBLE UNITS)
-- ============================================================================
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
  p_sku TEXT DEFAULT ''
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

  INSERT INTO public.products (
    branch_id, category_id, sku, name, description,
    base_unit_id, purchase_unit_id, selling_unit_id, min_stock_base, created_by
  ) VALUES (
    v_branch_id, p_category_id, COALESCE(p_sku, ''), trim(p_name), COALESCE(p_description, ''),
    p_base_unit_id, p_purchase_unit_id, p_selling_unit_id, GREATEST(0, COALESCE(p_min_stock_base, 0)), v_user_id
  )
  RETURNING id INTO v_product_id;

  -- Register unit conversions (upsert to handle when purchase/selling unit equals base unit)
  INSERT INTO public.product_unit_conversions (product_id, from_unit_id, to_base_multiplier)
  VALUES (v_product_id, p_base_unit_id, 1)
  ON CONFLICT (product_id, from_unit_id) DO NOTHING;

  INSERT INTO public.product_unit_conversions (product_id, from_unit_id, to_base_multiplier)
  VALUES (v_product_id, p_purchase_unit_id, p_purchase_to_base_multiplier)
  ON CONFLICT (product_id, from_unit_id) DO UPDATE SET to_base_multiplier = EXCLUDED.to_base_multiplier;

  INSERT INTO public.product_unit_conversions (product_id, from_unit_id, to_base_multiplier)
  VALUES (v_product_id, p_selling_unit_id, p_selling_to_base_multiplier)
  ON CONFLICT (product_id, from_unit_id) DO UPDATE SET to_base_multiplier = EXCLUDED.to_base_multiplier;

  -- Initialize zero inventory balance
  INSERT INTO public.inventory_balances (branch_id, product_id, stock_base, avg_cost_base)
  VALUES (v_branch_id, v_product_id, 0, 0);

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id, 'PRODUCT_CREATED', 'products', v_product_id,
    jsonb_build_object('name', trim(p_name), 'purchase_multiplier', p_purchase_to_base_multiplier, 'selling_multiplier', p_selling_to_base_multiplier)
  );

  RETURN jsonb_build_object('product_id', v_product_id);
END;
$$;

-- ============================================================================
-- 11. RECORD INVENTORY PURCHASE (MOVING WEIGHTED AVERAGE COST)
-- ============================================================================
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
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  IF v_role <> 'EMPLOYEE' OR v_branch_id IS NULL THEN
    RAISE EXCEPTION 'Hanya karyawan cabang yang dapat mencatat pembelian stok.';
  END IF;

  IF p_payment_source NOT IN ('CASH', 'NON_CASH') THEN
    RAISE EXCEPTION 'Sumber pembayaran tidak valid.';
  END IF;

  IF jsonb_array_length(COALESCE(p_items, '[]'::JSONB)) = 0 THEN
    RAISE EXCEPTION 'Minimal satu item produk diperlukan.';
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

    -- Lock inventory balance row
    SELECT * INTO v_bal
    FROM public.inventory_balances
    WHERE product_id = v_product.id
    FOR UPDATE;

    v_new_stock := v_bal.stock_base + v_qty_base;

    -- Moving Weighted Average Cost (integer IDR rounded half-away-from-zero)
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

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id, 'INVENTORY_PURCHASE', 'inventory_purchases', v_purchase_id,
    jsonb_build_object('total_amount', v_total_amount, 'payment_source', p_payment_source)
  );

  RETURN jsonb_build_object('purchase_id', v_purchase_id, 'total_amount', v_total_amount, 'duplicate', FALSE);
END;
$$;

-- ============================================================================
-- 12. RECORD STOCK ADJUSTMENT (DAMAGE, LOSS, ADJUSTMENT)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_record_stock_adjustment(
  p_product_id UUID,
  p_movement_type TEXT,
  p_quantity_base_delta INTEGER,
  p_notes TEXT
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
  v_bal RECORD;
  v_allow_neg BOOLEAN;
  v_delta INTEGER;
  v_new_stock INTEGER;
  v_mov_id UUID;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  IF p_movement_type NOT IN ('DAMAGE', 'LOSS', 'ADJUSTMENT') THEN
    RAISE EXCEPTION 'Tipe pergerakan stok harus DAMAGE, LOSS, atau ADJUSTMENT.';
  END IF;

  IF char_length(trim(COALESCE(p_notes, ''))) = 0 THEN
    RAISE EXCEPTION 'Catatan/alasan penyesuaian stok wajib diisi.';
  END IF;

  SELECT * INTO v_product FROM public.products WHERE id = p_product_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Produk tidak ditemukan.';
  END IF;

  IF v_role <> 'SUPER_ADMIN' AND v_product.branch_id <> v_branch_id THEN
    RAISE EXCEPTION 'Akses ditolak: produk bukan milik cabang Anda.';
  END IF;

  SELECT allow_negative_stock INTO v_allow_neg FROM public.branches WHERE id = v_product.branch_id;

  -- DAMAGE and LOSS are always negative deltas
  IF p_movement_type IN ('DAMAGE', 'LOSS') THEN
    v_delta := -ABS(p_quantity_base_delta);
  ELSE
    v_delta := p_quantity_base_delta;
  END IF;

  IF v_delta = 0 THEN
    RAISE EXCEPTION 'Jumlah penyesuaian tidak boleh 0.';
  END IF;

  SELECT * INTO v_bal FROM public.inventory_balances WHERE product_id = p_product_id FOR UPDATE;
  v_new_stock := v_bal.stock_base + v_delta;

  IF v_new_stock < 0 AND v_allow_neg IS NOT TRUE THEN
    RAISE EXCEPTION 'Stok tidak mencukupi (tersedia: %, perubahan: %). Stok negatif tidak diizinkan.', v_bal.stock_base, v_delta;
  END IF;

  UPDATE public.inventory_balances
  SET stock_base = v_new_stock, updated_at = NOW()
  WHERE id = v_bal.id;

  INSERT INTO public.inventory_movements (
    branch_id, product_id, employee_id, movement_type,
    quantity_base_delta, stock_before, stock_after, unit_cost_base,
    reference_table, reference_id, notes
  ) VALUES (
    v_product.branch_id, p_product_id, v_user_id, p_movement_type,
    v_delta, v_bal.stock_base, v_new_stock, v_bal.avg_cost_base,
    'products', p_product_id, trim(p_notes)
  )
  RETURNING id INTO v_mov_id;

  PERFORM public.internal_write_audit(
    v_user_id, v_product.branch_id, 'STOCK_' || p_movement_type, 'inventory_movements', v_mov_id,
    jsonb_build_object('product_id', p_product_id, 'delta', v_delta, 'stock_after', v_new_stock, 'notes', trim(p_notes))
  );

  RETURN jsonb_build_object('movement_id', v_mov_id, 'stock_after', v_new_stock);
END;
$$;

-- ============================================================================
-- 13. SET PRODUCT SELLING PRICE (SUPER ADMIN ONLY + PRICE HISTORY)
-- ============================================================================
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

  IF v_role <> 'SUPER_ADMIN' THEN
    RAISE EXCEPTION 'Hanya Super Admin yang berwenang mengatur atau mengubah harga jual.';
  END IF;

  IF p_new_price < 0 THEN
    RAISE EXCEPTION 'Harga jual tidak boleh negatif.';
  END IF;

  SELECT * INTO v_product FROM public.products WHERE id = p_product_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Produk tidak ditemukan.';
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
    jsonb_build_object('product_name', v_product.name, 'old_price', v_old_price, 'new_price', p_new_price, 'reason', COALESCE(p_reason, ''))
  );

  RETURN jsonb_build_object('product_id', p_product_id, 'old_price', v_old_price, 'new_price', p_new_price);
END;
$$;

-- ============================================================================
-- 14. CREATE PRODUCT SALE (USES DB SELLING PRICE + WEIGHTED AVG COST COGS)
-- ============================================================================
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
    total_amount, total_cogs, total_gross_profit, notes, idempotency_key
  ) VALUES (
    v_branch_id, v_shift_id, v_user_id, public.jakarta_today(),
    0, 0, 0, COALESCE(p_notes, ''), v_idem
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

    -- Fetch authoritative selling price from DB (employees CANNOT supply price)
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

    -- Selling price is per selling unit; COGS uses moving weighted average cost in base units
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

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id, 'PRODUCT_SALE', 'sales', v_sale_id,
    jsonb_build_object('total_amount', v_total_amount, 'total_cogs', v_total_cogs, 'total_gross_profit', v_total_gp)
  );

  RETURN jsonb_build_object(
    'sale_id', v_sale_id,
    'total_amount', v_total_amount,
    'total_cogs', v_total_cogs,
    'total_gross_profit', v_total_gp,
    'duplicate', FALSE
  );
END;
$$;

-- ============================================================================
-- 15. SUPER ADMIN: TOGGLE EMPLOYEE ACTIVE STATUS
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_toggle_user_active(
  p_target_user_id UUID,
  p_is_active BOOLEAN
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_role TEXT;
  v_target RECORD;
BEGIN
  SELECT r.v_user_id, r.v_role INTO v_user_id, v_role FROM public.require_active_user() r;
  IF v_role <> 'SUPER_ADMIN' THEN
    RAISE EXCEPTION 'Hanya Super Admin yang dapat mengaktifkan/menonaktifkan akun.';
  END IF;

  SELECT * INTO v_target FROM public.user_profiles WHERE id = p_target_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Akun tidak ditemukan.';
  END IF;

  IF v_target.id = v_user_id THEN
    RAISE EXCEPTION 'Super Admin tidak dapat menonaktifkan akunnya sendiri.';
  END IF;

  UPDATE public.user_profiles SET is_active = p_is_active, updated_at = NOW()
  WHERE id = p_target_user_id;

  PERFORM public.internal_write_audit(
    v_user_id, v_target.branch_id,
    CASE WHEN p_is_active THEN 'ACCOUNT_ACTIVATED' ELSE 'ACCOUNT_DEACTIVATED' END,
    'user_profiles', p_target_user_id,
    jsonb_build_object('username', v_target.username, 'is_active', p_is_active)
  );
END;
$$;
