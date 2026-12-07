-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0036: Support multi-item discrepancy breakdown on rpc_close_shift
--                 so each surplus/minus cause can be tracked & settled separately
-- ============================================================================

DROP FUNCTION IF EXISTS public.rpc_close_shift(
  UUID, BIGINT, BIGINT, BIGINT, BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT, JSONB
);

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
  p_app_balances JSONB DEFAULT '[]'::JSONB,
  p_discrepancy_items JSONB DEFAULT '[]'::JSONB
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
  v_manual_fee_additions BIGINT := 0;
  v_expected_closing BIGINT;
  v_actual_total BIGINT;
  v_total_reported BIGINT;
  v_discrepancy BIGINT;
  v_handover_id UUID;
  v_fee_item JSONB;
  v_discrepancy_item JSONB;
  v_discrepancy_item_count INTEGER := 0;
  v_discrepancy_items_total BIGINT := 0;
  v_item_amount BIGINT;
  v_item_reason TEXT;
  v_effective_reason TEXT := trim(COALESCE(p_discrepancy_reason, ''));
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

  -- Sum all manual fee additions (Fee BRI, Cashback BKLPK, etc. — excluding auto FEE_PUPUT)
  SELECT COALESCE(SUM((item->>'amount')::BIGINT), 0)
    INTO v_manual_fee_additions
  FROM jsonb_array_elements(COALESCE(p_fee_items, '[]'::JSONB)) AS item
  JOIN public.fee_sources fs ON fs.id = (item->>'fee_source_id')::UUID
  WHERE fs.code <> 'FEE_PUPUT';

  v_recon := public.rpc_get_shift_reconciliation(p_shift_id);
  v_opening_total := (v_recon->>'opening_total_balance')::BIGINT;
  v_expected_closing := (v_recon->>'expected_closing_balance')::BIGINT + COALESCE(v_manual_fee_additions, 0);
  v_actual_total := p_atm_puput + p_cash + p_amanah_bklpk;
  v_total_reported := v_actual_total + COALESCE(p_surplus_shortage, 0);
  v_discrepancy := v_actual_total - v_expected_closing;

  IF v_discrepancy <> 0 THEN
    IF jsonb_typeof(COALESCE(p_discrepancy_items, '[]'::JSONB)) = 'array' THEN
      v_discrepancy_item_count := jsonb_array_length(COALESCE(p_discrepancy_items, '[]'::JSONB));
    END IF;

    IF v_discrepancy_item_count > 0 THEN
      FOR v_discrepancy_item IN SELECT * FROM jsonb_array_elements(p_discrepancy_items)
      LOOP
        v_item_amount := COALESCE((v_discrepancy_item->>'amount')::BIGINT, 0);
        v_item_reason := trim(COALESCE(v_discrepancy_item->>'reason', ''));

        IF v_item_amount <= 0 THEN
          RAISE EXCEPTION 'Setiap rincian selisih harus memiliki nominal lebih dari Rp0.';
        END IF;

        IF char_length(v_item_reason) = 0 THEN
          RAISE EXCEPTION 'Setiap rincian selisih wajib memiliki keterangan/penyebab.';
        END IF;

        v_discrepancy_items_total := v_discrepancy_items_total + v_item_amount;
      END LOOP;

      IF v_discrepancy_items_total <> ABS(v_discrepancy) THEN
        RAISE EXCEPTION 'Total rincian selisih (Rp%) harus sama dengan nilai selisih saldo (Rp%).', v_discrepancy_items_total, ABS(v_discrepancy);
      END IF;

      SELECT string_agg('Rp' || ((item->>'amount')::BIGINT)::TEXT || ': ' || trim(item->>'reason'), '; ')
        INTO v_effective_reason
      FROM jsonb_array_elements(p_discrepancy_items) AS item;
    ELSIF char_length(v_effective_reason) = 0 THEN
      RAISE EXCEPTION 'Terdapat selisih saldo sebesar Rp%. Penjelasan selisih wajib diisi.', v_discrepancy;
    END IF;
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
    discrepancy_reason = COALESCE(v_effective_reason, ''),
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

  -- Auto-record discrepancy into cash_adjustments (Surplus / Minus card), 1 row per split item
  IF v_discrepancy <> 0 THEN
    IF v_discrepancy_item_count > 0 THEN
      FOR v_discrepancy_item IN SELECT * FROM jsonb_array_elements(p_discrepancy_items)
      LOOP
        INSERT INTO public.cash_adjustments (
          branch_id, shift_id, employee_id, adjustment_date, adjustment_type, amount, remark, status
        ) VALUES (
          v_branch_id,
          p_shift_id,
          v_user_id,
          v_shift.shift_date,
          CASE WHEN v_discrepancy > 0 THEN 'SURPLUS' ELSE 'MINUS' END,
          (v_discrepancy_item->>'amount')::BIGINT,
          trim(v_discrepancy_item->>'reason'),
          'OPEN'
        );
      END LOOP;
    ELSE
      INSERT INTO public.cash_adjustments (
        branch_id, shift_id, employee_id, adjustment_date, adjustment_type, amount, remark, status
      ) VALUES (
        v_branch_id,
        p_shift_id,
        v_user_id,
        v_shift.shift_date,
        CASE WHEN v_discrepancy > 0 THEN 'SURPLUS' ELSE 'MINUS' END,
        ABS(v_discrepancy),
        COALESCE(NULLIF(v_effective_reason, ''), 'Selisih tutup shift'),
        'OPEN'
      );
    END IF;

    INSERT INTO public.operational_notifications (
      branch_id, notification_type, severity, title, message, reference_table, reference_id
    ) VALUES (
      v_branch_id, 'BALANCE_DISCREPANCY', 'CRITICAL',
      'Selisih Saldo Tutup Shift — ' || v_branch_name,
      'Karyawan melaporkan selisih sebesar Rp' || v_discrepancy || '. Rincian: ' || COALESCE(NULLIF(v_effective_reason, ''), '-'),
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
      'discrepancy_items', COALESCE(p_discrepancy_items, '[]'::JSONB),
      'manual_fee_additions', v_manual_fee_additions,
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
