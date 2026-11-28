-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0013: Auto-Open Incoming Shift Immediately Upon Handover Confirmation
-- ============================================================================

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
  v_out_shift RECORD;
  v_branch_name TEXT;
  v_received_total BIGINT;
  v_discrepancy BIGINT;
  v_next_shift_type TEXT;
  v_default_shift TEXT;
  v_new_shift_id UUID;
  v_today DATE := public.jakarta_today();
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

  -- 1. Confirm handover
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

  -- 2. Mark outgoing shift as HANDED_OVER & resolve unconfirmed notification
  UPDATE public.shifts SET status = 'HANDED_OVER', updated_at = NOW()
  WHERE id = v_ho.outgoing_shift_id AND status = 'CLOSED';

  UPDATE public.operational_notifications
  SET is_resolved = TRUE, resolved_at = NOW()
  WHERE notification_type = 'UNCONFIRMED_HANDOVER'
    AND reference_id = p_handover_id
    AND is_resolved = FALSE;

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

  -- 3. Automatically open the incoming shift using the confirmed balances
  IF NOT EXISTS (SELECT 1 FROM public.shifts WHERE branch_id = v_branch_id AND status = 'OPEN') THEN
    SELECT default_shift INTO v_default_shift FROM public.user_profiles WHERE id = v_user_id;
    SELECT shift_type INTO v_out_shift FROM public.shifts WHERE id = v_ho.outgoing_shift_id;

    v_next_shift_type := COALESCE(
      v_default_shift,
      CASE WHEN v_out_shift.shift_type = 'MORNING' THEN 'AFTERNOON' ELSE 'MORNING' END
    );

    INSERT INTO public.shifts (branch_id, employee_id, shift_date, shift_type, status, opening_notes)
    VALUES (v_branch_id, v_user_id, v_today, v_next_shift_type, 'OPEN', 'Otomatis dibuka dari serah terima shift')
    RETURNING id INTO v_new_shift_id;

    INSERT INTO public.shift_balances (
      shift_id, branch_id, employee_id, snapshot_type,
      atm_puput, cash, amanah_bklpk, app_balances, surplus_shortage
    ) VALUES (
      v_new_shift_id, v_branch_id, v_user_id, 'OPENING',
      p_received_atm_puput, p_received_cash, p_received_amanah_bklpk,
      COALESCE(p_received_app_balances, '[]'::JSONB), 0
    );

    INSERT INTO public.shift_reports (
      shift_id, branch_id, employee_id, report_date, opening_total_balance, notes
    ) VALUES (
      v_new_shift_id, v_branch_id, v_user_id, v_today, v_received_total, 'Otomatis dibuka dari serah terima shift'
    );

    UPDATE public.shift_handover
    SET incoming_shift_id = v_new_shift_id
    WHERE id = p_handover_id;

    PERFORM public.internal_write_audit(
      v_user_id, v_branch_id, 'SHIFT_OPENED', 'shifts', v_new_shift_id,
      jsonb_build_object(
        'shift_type', v_next_shift_type,
        'atm_puput', p_received_atm_puput,
        'cash', p_received_cash,
        'amanah_bklpk', p_received_amanah_bklpk,
        'total_balance', v_received_total,
        'auto_opened_from_handover', p_handover_id
      )
    );
  END IF;

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id, 'SHIFT_HANDOVER_CONFIRMED', 'shift_handover', p_handover_id,
    jsonb_build_object(
      'handed_total', v_ho.handed_total_balance,
      'received_total', v_received_total,
      'discrepancy', v_discrepancy,
      'received_app_balances', COALESCE(p_received_app_balances, '[]'::JSONB),
      'auto_opened_shift_id', v_new_shift_id
    )
  );

  RETURN jsonb_build_object(
    'handover_id', p_handover_id,
    'status', 'CONFIRMED',
    'discrepancy_amount', v_discrepancy,
    'new_shift_id', v_new_shift_id
  );
END;
$$;
