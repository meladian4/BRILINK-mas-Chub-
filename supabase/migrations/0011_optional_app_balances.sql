-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0011: Optional Applications & Custom Third-Party Balances
-- ============================================================================

-- 1. Add app_balances column to shift_balances & shift_handover
ALTER TABLE public.shift_balances 
  ADD COLUMN IF NOT EXISTS app_balances JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.shift_handover 
  ADD COLUMN IF NOT EXISTS handed_app_balances JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.shift_handover 
  ADD COLUMN IF NOT EXISTS received_app_balances JSONB DEFAULT '[]'::jsonb;

-- 2. Drop existing functions to allow updated signatures with DEFAULT values
DROP FUNCTION IF EXISTS public.rpc_open_shift(text, bigint, bigint, bigint, text);
DROP FUNCTION IF EXISTS public.rpc_open_shift(text, bigint, bigint, bigint, text, jsonb);

CREATE OR REPLACE FUNCTION public.rpc_open_shift(
  p_shift_type TEXT,
  p_atm_puput BIGINT,
  p_cash BIGINT,
  p_amanah_bklpk BIGINT,
  p_notes TEXT DEFAULT '',
  p_app_balances JSONB DEFAULT '[]'::JSONB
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
    shift_id, branch_id, employee_id, snapshot_type, atm_puput, cash, amanah_bklpk, surplus_shortage, app_balances
  ) VALUES (
    v_shift_id, v_branch_id, v_user_id, 'OPENING', p_atm_puput, p_cash, p_amanah_bklpk, 0, COALESCE(p_app_balances, '[]'::JSONB)
  );

  INSERT INTO public.shift_reports (
    shift_id, branch_id, employee_id, report_date, opening_total_balance, notes
  ) VALUES (
    v_shift_id, v_branch_id, v_user_id, v_today, v_total, COALESCE(p_notes, '')
  );

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id, 'SHIFT_OPENED', 'shifts', v_shift_id,
    jsonb_build_object(
      'shift_type', p_shift_type,
      'atm_puput', p_atm_puput,
      'cash', p_cash,
      'amanah_bklpk', p_amanah_bklpk,
      'total_balance', v_total,
      'app_balances', COALESCE(p_app_balances, '[]'::JSONB)
    )
  );

  RETURN jsonb_build_object('shift_id', v_shift_id, 'opening_total_balance', v_total);
END;
$$;

-- 3. Update rpc_close_shift
DROP FUNCTION IF EXISTS public.rpc_close_shift(uuid, bigint, bigint, bigint, bigint, text, text, text, text, text, text, text, text, text, jsonb, text);
DROP FUNCTION IF EXISTS public.rpc_close_shift(uuid, bigint, bigint, bigint, bigint, text, text, text, text, text, text, text, text, text, jsonb, text, jsonb);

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
  p_notes TEXT DEFAULT '',
  p_app_balances JSONB DEFAULT '[]'::JSONB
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

  -- Record closing balance snapshot with app breakdown
  INSERT INTO public.shift_balances (
    shift_id, branch_id, employee_id, snapshot_type, atm_puput, cash, amanah_bklpk, surplus_shortage, app_balances
  ) VALUES (
    p_shift_id, v_branch_id, v_user_id, 'CLOSING', p_atm_puput, p_cash, p_amanah_bklpk, COALESCE(p_surplus_shortage, 0), COALESCE(p_app_balances, '[]'::JSONB)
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

  -- Auto-transfer closing balance data to shift_handover with app breakdown
  INSERT INTO public.shift_handover (
    branch_id, outgoing_shift_id, outgoing_employee_id, status,
    handed_atm_puput, handed_cash, handed_amanah_bklpk, notes, handed_app_balances
  ) VALUES (
    v_branch_id, p_shift_id, v_user_id, 'PENDING',
    p_atm_puput, p_cash, p_amanah_bklpk, COALESCE(p_notes, ''), COALESCE(p_app_balances, '[]'::JSONB)
  )
  RETURNING id INTO v_handover_id;

  -- Notification: Balance discrepancy (if any)
  IF v_discrepancy <> 0 THEN
    INSERT INTO public.operational_notifications (
      branch_id, notification_type, severity, title, message, reference_table, reference_id
    ) VALUES (
      v_branch_id, 'BALANCE_DISCREPANCY', 'CRITICAL',
      'Selisih Saldo Tutup Shift — ' || v_branch_name,
      'Karyawan melaporkan selisih sebesar Rp' || v_discrepancy || '. Alasan: ' || COALESCE(p_discrepancy_reason, '-'),
      'shift_reports', p_shift_id
    );
  END IF;

  -- Notification: Handover pending
  INSERT INTO public.operational_notifications (
    branch_id, notification_type, severity, title, message, reference_table, reference_id
  ) VALUES (
    v_branch_id, 'UNCONFIRMED_HANDOVER', 'WARNING',
    'Menunggu Serah Terima Shift — ' || v_branch_name,
    'Shift telah ditutup. Menunggu konfirmasi fisik saldo oleh karyawan shift berikutnya.',
    'shift_handover', v_handover_id
  );

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id, 'SHIFT_CLOSED', 'shifts', p_shift_id,
    jsonb_build_object(
      'actual_total', v_actual_total,
      'expected_total', v_expected_closing,
      'discrepancy', v_discrepancy,
      'app_balances', COALESCE(p_app_balances, '[]'::JSONB)
    )
  );

  RETURN jsonb_build_object(
    'shift_id', p_shift_id,
    'actual_closing_balance', v_actual_total,
    'expected_closing_balance', v_expected_closing,
    'discrepancy_amount', v_discrepancy,
    'handover_id', v_handover_id
  );
END;
$$;

-- 4. Update rpc_confirm_handover
DROP FUNCTION IF EXISTS public.rpc_confirm_handover(uuid, bigint, bigint, bigint, text, text);
DROP FUNCTION IF EXISTS public.rpc_confirm_handover(uuid, bigint, bigint, bigint, text, text, jsonb);

CREATE OR REPLACE FUNCTION public.rpc_confirm_handover(
  p_handover_id UUID,
  p_received_atm_puput BIGINT,
  p_received_cash BIGINT,
  p_received_amanah_bklpk BIGINT,
  p_discrepancy_reason TEXT DEFAULT '',
  p_notes TEXT DEFAULT '',
  p_received_app_balances JSONB DEFAULT '[]'::JSONB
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
    received_app_balances = COALESCE(p_received_app_balances, '[]'::JSONB),
    discrepancy_amount = v_discrepancy,
    discrepancy_reason = COALESCE(p_discrepancy_reason, ''),
    confirmed_at = NOW(),
    notes = CASE WHEN char_length(COALESCE(p_notes, '')) > 0 THEN p_notes ELSE notes END
  WHERE id = p_handover_id;

  SELECT name INTO v_branch_name FROM public.branches WHERE id = v_branch_id;

  IF v_discrepancy <> 0 THEN
    INSERT INTO public.operational_notifications (
      branch_id, notification_type, severity, title, message, reference_table, reference_id
    ) VALUES (
      v_branch_id, 'BALANCE_DISCREPANCY', 'CRITICAL',
      'Selisih Serah Terima Shift — ' || v_branch_name,
      'Karyawan penerima melaporkan selisih serah terima sebesar Rp' || v_discrepancy || '. Alasan: ' || COALESCE(p_discrepancy_reason, '-'),
      'shift_handover', p_handover_id
    );
  END IF;

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id, 'SHIFT_HANDOVER_CONFIRMED', 'shift_handover', p_handover_id,
    jsonb_build_object(
      'handed_total', v_ho.handed_total_balance,
      'received_total', v_received_total,
      'discrepancy', v_discrepancy,
      'received_app_balances', COALESCE(p_received_app_balances, '[]'::JSONB)
    )
  );

  RETURN jsonb_build_object(
    'handover_id', p_handover_id,
    'status', 'CONFIRMED',
    'discrepancy_amount', v_discrepancy
  );
END;
$$;
