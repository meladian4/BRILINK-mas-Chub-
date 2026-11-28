-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0009: Real-Time Per-Account Balance Tracking (ATM Puput, Cash, Amanah/BKLPK)
-- Automatically updates live ATM Puput, Cash, and Amanah/BKLPK on every BRILink tx,
-- product sale, operational expense, and cash inventory purchase during an open shift.
-- ============================================================================

-- 1. Add per-account delta columns to brilink_transactions
ALTER TABLE public.brilink_transactions
  ADD COLUMN IF NOT EXISTS balance_account TEXT NOT NULL DEFAULT 'ATM_PUPUT'
    CHECK (balance_account IN ('ATM_PUPUT', 'AMANAH_BKLPK')),
  ADD COLUMN IF NOT EXISTS atm_puput_delta BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cash_delta BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS amanah_bklpk_delta BIGINT NOT NULL DEFAULT 0;

-- 2. Backfill existing SUCCESS/REVERSAL transactions so current open shift balances immediately reflect them
UPDATE public.brilink_transactions tx
SET
  atm_puput_delta = CASE
    WHEN tx.status = 'FAILED' THEN 0
    WHEN tx.status = 'REVERSAL' THEN
      CASE
        WHEN tt.category = 'CASH_OUT' THEN -(tx.nominal - tx.external_fee)
        ELSE (tx.nominal + tx.external_fee)
      END
    WHEN tt.category = 'CASH_OUT' THEN
      CASE WHEN tx.payment_method = 'TRANSFER' THEN (tx.nominal + tx.customer_fee - tx.external_fee)
           ELSE (tx.nominal - tx.external_fee) END
    ELSE
      CASE WHEN tx.payment_method = 'TRANSFER' THEN (tx.customer_fee - tx.external_fee)
           ELSE -(tx.nominal + tx.external_fee) END
  END,
  cash_delta = CASE
    WHEN tx.status = 'FAILED' THEN 0
    WHEN tx.status = 'REVERSAL' THEN
      CASE
        WHEN tt.category = 'CASH_OUT' THEN (tx.nominal - tx.customer_fee)
        ELSE -(tx.nominal + tx.customer_fee)
      END
    WHEN tt.category = 'CASH_OUT' THEN
      CASE WHEN tx.payment_method = 'TRANSFER' THEN -tx.nominal
           ELSE (-tx.nominal + tx.customer_fee) END
    ELSE
      CASE WHEN tx.payment_method = 'TRANSFER' THEN 0
           ELSE (tx.nominal + tx.customer_fee) END
  END,
  amanah_bklpk_delta = 0
FROM public.brilink_transaction_types tt
WHERE tt.id = tx.transaction_type_id
  AND tx.atm_puput_delta = 0
  AND tx.cash_delta = 0
  AND tx.amanah_bklpk_delta = 0
  AND tx.nominal > 0;

-- 3. Update rpc_create_brilink_transaction to compute per-account deltas atomically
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
  p_idempotency_key TEXT DEFAULT NULL,
  p_balance_account TEXT DEFAULT 'ATM_PUPUT'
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
  v_category TEXT;
  v_acct TEXT;
  v_non_cash_delta BIGINT := 0;
  v_cash_delta BIGINT := 0;
  v_atm_delta BIGINT := 0;
  v_amanah_delta BIGINT := 0;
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

  v_acct := CASE WHEN p_balance_account = 'AMANAH_BKLPK' THEN 'AMANAH_BKLPK' ELSE 'ATM_PUPUT' END;

  SELECT category INTO v_category FROM public.brilink_transaction_types WHERE id = p_transaction_type_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Jenis transaksi BRILink tidak ditemukan.';
  END IF;

  v_idem := COALESCE(NULLIF(trim(p_idempotency_key), ''), gen_random_uuid()::TEXT);
  SELECT id INTO v_existing_id FROM public.brilink_transactions WHERE idempotency_key = v_idem;
  IF v_existing_id IS NOT NULL THEN
    RETURN jsonb_build_object('id', v_existing_id, 'duplicate', TRUE);
  END IF;

  SELECT id INTO v_shift_id
  FROM public.shifts
  WHERE branch_id = v_branch_id AND status = 'OPEN'
  LIMIT 1;

  IF p_status = 'SUCCESS' THEN
    v_net_fee := p_customer_fee - p_external_fee;
    v_balance_delta := p_cash_in - p_cash_out - p_external_fee;

    IF v_category = 'CASH_OUT' THEN
      -- Tarik Tunai: saldo ATM/Amanah BERTAMBAH, Cash BERKURANG
      IF p_payment_method = 'TRANSFER' THEN
        -- Pelanggan gesek/transfer nominal + admin, terima cash utuh sebesar nominal
        v_non_cash_delta := p_nominal + p_customer_fee - p_external_fee;
        v_cash_delta := -p_nominal;
      ELSE
        -- Pelanggan gesek nominal, biaya admin dibayar tunai / dipotong dari uang tunai
        v_non_cash_delta := p_nominal - p_external_fee;
        v_cash_delta := -p_nominal + p_customer_fee;
      END IF;
    ELSE
      -- Transfer, Setor Tunai, Tagihan, Pulsa, Token, E-Wallet: Cash BERTAMBAH, ATM/Amanah BERKURANG
      IF p_payment_method = 'TRANSFER' THEN
        v_non_cash_delta := p_customer_fee - p_external_fee;
        v_cash_delta := 0;
      ELSE
        v_cash_delta := p_nominal + p_customer_fee;
        v_non_cash_delta := -(p_nominal + p_external_fee);
      END IF;
    END IF;

    IF v_acct = 'AMANAH_BKLPK' THEN
      v_amanah_delta := v_non_cash_delta;
    ELSE
      v_atm_delta := v_non_cash_delta;
    END IF;
  ELSE
    v_net_fee := 0;
    v_balance_delta := 0;
    v_atm_delta := 0;
    v_cash_delta := 0;
    v_amanah_delta := 0;
  END IF;

  INSERT INTO public.brilink_transactions (
    branch_id, shift_id, employee_id, transaction_type_id, reference_number,
    nominal, customer_fee, external_fee, net_fee, cash_in, cash_out, balance_delta,
    payment_method, balance_account, atm_puput_delta, cash_delta, amanah_bklpk_delta,
    status, failure_reason, notes, idempotency_key, transaction_date
  ) VALUES (
    v_branch_id, v_shift_id, v_user_id, p_transaction_type_id, COALESCE(p_reference_number, ''),
    p_nominal, p_customer_fee, p_external_fee, v_net_fee, p_cash_in, p_cash_out, v_balance_delta,
    p_payment_method, v_acct, v_atm_delta, v_cash_delta, v_amanah_delta,
    p_status, COALESCE(p_failure_reason, ''), COALESCE(p_notes, ''), v_idem, v_tx_date
  )
  RETURNING id INTO v_tx_id;

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id,
    CASE WHEN p_status = 'FAILED' THEN 'BRILINK_TX_FAILED' ELSE 'BRILINK_TX_CREATED' END,
    'brilink_transactions', v_tx_id,
    jsonb_build_object(
      'nominal', p_nominal, 'net_fee', v_net_fee, 'balance_account', v_acct,
      'atm_puput_delta', v_atm_delta, 'cash_delta', v_cash_delta, 'amanah_bklpk_delta', v_amanah_delta,
      'status', p_status
    )
  );

  RETURN jsonb_build_object(
    'id', v_tx_id, 'duplicate', FALSE, 'net_fee', v_net_fee, 'balance_delta', v_balance_delta,
    'atm_puput_delta', v_atm_delta, 'cash_delta', v_cash_delta, 'amanah_bklpk_delta', v_amanah_delta
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_create_brilink_transaction(UUID, BIGINT, BIGINT, BIGINT, BIGINT, BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;

-- 4. Update rpc_reverse_brilink_transaction to negate per-account deltas too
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
  v_user_id UUID; v_role TEXT; v_branch_id UUID; v_orig RECORD; v_shift_id UUID; v_rev_tx_id UUID; v_idem TEXT; v_existing_id UUID;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id INTO v_user_id, v_role, v_branch_id FROM public.require_active_user() r;
  IF char_length(trim(COALESCE(p_reason, ''))) = 0 THEN RAISE EXCEPTION 'Alasan reversal wajib diisi.'; END IF;
  v_idem := COALESCE(NULLIF(trim(p_idempotency_key), ''), gen_random_uuid()::TEXT);
  SELECT id INTO v_existing_id FROM public.brilink_transactions WHERE idempotency_key = v_idem;
  IF v_existing_id IS NOT NULL THEN RETURN jsonb_build_object('reversal_transaction_id', v_existing_id, 'duplicate', TRUE); END IF;

  SELECT * INTO v_orig FROM public.brilink_transactions WHERE id = p_original_tx_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Transaksi asli tidak ditemukan.'; END IF;
  IF v_role <> 'SUPER_ADMIN' AND v_orig.branch_id <> v_branch_id THEN RAISE EXCEPTION 'Akses ditolak: transaksi bukan milik cabang Anda.'; END IF;
  IF v_orig.status <> 'SUCCESS' THEN RAISE EXCEPTION 'Hanya transaksi berstatus SUCCESS yang dapat di-reversal.'; END IF;
  IF EXISTS (SELECT 1 FROM public.brilink_reversals WHERE original_transaction_id = p_original_tx_id) THEN RAISE EXCEPTION 'Transaksi ini sudah pernah di-reversal.'; END IF;

  SELECT id INTO v_shift_id FROM public.shifts WHERE branch_id = v_orig.branch_id AND status = 'OPEN' LIMIT 1;

  INSERT INTO public.brilink_transactions (
    branch_id, shift_id, employee_id, transaction_type_id, reference_number,
    nominal, customer_fee, external_fee, net_fee, cash_in, cash_out, balance_delta,
    payment_method, balance_account, atm_puput_delta, cash_delta, amanah_bklpk_delta,
    status, failure_reason, notes, idempotency_key, transaction_date
  ) VALUES (
    v_orig.branch_id, v_shift_id, v_user_id, v_orig.transaction_type_id, v_orig.reference_number,
    v_orig.nominal, v_orig.customer_fee, v_orig.external_fee, -v_orig.net_fee,
    v_orig.cash_out, v_orig.cash_in, -v_orig.balance_delta,
    v_orig.payment_method, v_orig.balance_account, -v_orig.atm_puput_delta, -v_orig.cash_delta, -v_orig.amanah_bklpk_delta,
    'REVERSAL', p_reason, 'Reversal dari transaksi ' || v_orig.id::TEXT, v_idem, public.jakarta_today()
  ) RETURNING id INTO v_rev_tx_id;

  INSERT INTO public.brilink_reversals (
    branch_id, original_transaction_id, reversal_transaction_id, employee_id, reason, reversed_net_fee, reversed_balance_delta
  ) VALUES (v_orig.branch_id, v_orig.id, v_rev_tx_id, v_user_id, p_reason, -v_orig.net_fee, -v_orig.balance_delta);

  PERFORM public.internal_write_audit(
    v_user_id, v_orig.branch_id, 'BRILINK_TX_REVERSAL', 'brilink_reversals', v_rev_tx_id,
    jsonb_build_object('original_transaction_id', v_orig.id, 'reason', p_reason, 'reversed_net_fee', -v_orig.net_fee)
  );
  RETURN jsonb_build_object('reversal_transaction_id', v_rev_tx_id, 'duplicate', FALSE);
END;
$$;

-- 5. Update rpc_get_financial_summary to compute LIVE ATM Puput, Cash & Amanah/BKLPK during OPEN shifts
CREATE OR REPLACE FUNCTION public.rpc_get_financial_summary(
  p_start_date DATE,
  p_end_date DATE,
  p_branch_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID; v_role TEXT; v_user_branch UUID; v_effective_branch UUID;
  v_branches_json JSONB; v_fee_sources_json JSONB;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id INTO v_user_id, v_role, v_user_branch FROM public.require_active_user() r;
  IF v_role = 'SUPER_ADMIN' THEN v_effective_branch := p_branch_id; ELSE v_effective_branch := v_user_branch; END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.branch_code), '[]'::JSONB) INTO v_branches_json
  FROM (
    SELECT
      b.id AS branch_id, b.code AS branch_code, b.name AS branch_name,
      COALESCE(ds.brilink_tx_count, 0)::INTEGER AS brilink_tx_count,
      COALESCE(ds.brilink_nominal, 0)::BIGINT AS brilink_nominal,
      COALESCE(ds.brilink_net_fee, 0)::BIGINT AS brilink_net_fee,
      COALESCE(ds.fee_sources_operating, 0)::BIGINT AS fee_sources_operating,
      COALESCE(ds.fee_sources_other, 0)::BIGINT AS fee_sources_other,
      COALESCE(ds.accessories_sales, 0)::BIGINT AS accessories_sales,
      COALESCE(ds.accessories_cogs, 0)::BIGINT AS accessories_cogs,
      COALESCE(ds.accessories_gross_profit, 0)::BIGINT AS accessories_gross_profit,
      COALESCE(ds.beverage_sales, 0)::BIGINT AS beverage_sales,
      COALESCE(ds.beverage_cogs, 0)::BIGINT AS beverage_cogs,
      COALESCE(ds.beverage_gross_profit, 0)::BIGINT AS beverage_gross_profit,
      COALESCE(ds.other_sales, 0)::BIGINT AS other_sales,
      COALESCE(ds.other_gross_profit, 0)::BIGINT AS other_gross_profit,
      COALESCE(ds.operational_expenses, 0)::BIGINT AS operational_expenses,
      (COALESCE(ds.brilink_net_fee, 0) + COALESCE(ds.fee_sources_operating, 0) + COALESCE(ds.accessories_gross_profit, 0) + COALESCE(ds.beverage_gross_profit, 0) + COALESCE(ds.other_gross_profit, 0))::BIGINT AS total_gross_operating_income,
      (COALESCE(ds.brilink_net_fee, 0) + COALESCE(ds.fee_sources_operating, 0) + COALESCE(ds.accessories_gross_profit, 0) + COALESCE(ds.beverage_gross_profit, 0) + COALESCE(ds.other_gross_profit, 0) - COALESCE(ds.operational_expenses, 0))::BIGINT AS estimated_net_profit,
      COALESCE(inv.stock_value, 0)::BIGINT AS stock_value,
      COALESCE(inv.low_stock_count, 0)::INTEGER AS low_stock_count,
      (COALESCE(live_bal.atm_puput, 0) + COALESCE(live_bal.cash, 0) + COALESCE(live_bal.amanah_bklpk, 0))::BIGINT AS latest_total_balance,
      COALESCE(live_bal.atm_puput, 0)::BIGINT AS latest_atm_puput,
      COALESCE(live_bal.cash, 0)::BIGINT AS latest_cash,
      COALESCE(live_bal.amanah_bklpk, 0)::BIGINT AS latest_amanah_bklpk,
      sh.active_shift_type, sh.active_shift_status, COALESCE(ho.pending_handovers, 0)::INTEGER AS pending_handovers
    FROM public.branches b
    LEFT JOIN LATERAL (
      SELECT SUM(brilink_tx_count) AS brilink_tx_count, SUM(brilink_nominal) AS brilink_nominal, SUM(brilink_net_fee) AS brilink_net_fee,
             SUM(fee_sources_operating) AS fee_sources_operating, SUM(fee_sources_other) AS fee_sources_other,
             SUM(accessories_sales) AS accessories_sales, SUM(accessories_cogs) AS accessories_cogs, SUM(accessories_gross_profit) AS accessories_gross_profit,
             SUM(beverage_sales) AS beverage_sales, SUM(beverage_cogs) AS beverage_cogs, SUM(beverage_gross_profit) AS beverage_gross_profit,
             SUM(other_sales) AS other_sales, SUM(other_gross_profit) AS other_gross_profit, SUM(operational_expenses) AS operational_expenses
      FROM public.daily_branch_summaries WHERE branch_id = b.id AND summary_date BETWEEN p_start_date AND p_end_date
    ) ds ON TRUE
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM(ib.total_value), 0)::BIGINT AS stock_value,
             COUNT(*) FILTER (WHERE ib.stock_base <= p.min_stock_base AND p.min_stock_base > 0)::INTEGER AS low_stock_count
      FROM public.inventory_balances ib JOIN public.products p ON p.id = ib.product_id WHERE ib.branch_id = b.id AND p.is_active = TRUE
    ) inv ON TRUE
    LEFT JOIN LATERAL (
      SELECT id AS shift_id, shift_type AS active_shift_type, status AS active_shift_status
      FROM public.shifts WHERE branch_id = b.id ORDER BY opened_at DESC LIMIT 1
    ) sh ON TRUE
    LEFT JOIN LATERAL (
      SELECT
        COALESCE(sb.atm_puput, 0) + CASE WHEN sh.active_shift_status = 'OPEN' THEN COALESCE(stx.atm_d, 0) ELSE 0 END AS atm_puput,
        COALESCE(sb.cash, 0) + CASE WHEN sh.active_shift_status = 'OPEN' THEN (COALESCE(stx.cash_d, 0) + COALESCE(ss.sales_tot, 0) - COALESCE(se.exp_tot, 0) - COALESCE(sp.pur_tot, 0)) ELSE 0 END AS cash,
        COALESCE(sb.amanah_bklpk, 0) + CASE WHEN sh.active_shift_status = 'OPEN' THEN COALESCE(stx.amanah_d, 0) ELSE 0 END AS amanah_bklpk
      FROM (
        SELECT atm_puput, cash, amanah_bklpk
        FROM public.shift_balances
        WHERE branch_id = b.id
        ORDER BY recorded_at DESC
        LIMIT 1
      ) sb
      LEFT JOIN LATERAL (
        SELECT
          COALESCE(SUM(atm_puput_delta) FILTER (WHERE status IN ('SUCCESS', 'REVERSAL')), 0)::BIGINT AS atm_d,
          COALESCE(SUM(cash_delta) FILTER (WHERE status IN ('SUCCESS', 'REVERSAL')), 0)::BIGINT AS cash_d,
          COALESCE(SUM(amanah_bklpk_delta) FILTER (WHERE status IN ('SUCCESS', 'REVERSAL')), 0)::BIGINT AS amanah_d
        FROM public.brilink_transactions WHERE shift_id = sh.shift_id
      ) stx ON TRUE
      LEFT JOIN LATERAL (
        SELECT COALESCE(SUM(total_amount), 0)::BIGINT AS sales_tot FROM public.sales WHERE shift_id = sh.shift_id
      ) ss ON TRUE
      LEFT JOIN LATERAL (
        SELECT COALESCE(SUM(amount), 0)::BIGINT AS exp_tot FROM public.expenses WHERE shift_id = sh.shift_id
      ) se ON TRUE
      LEFT JOIN LATERAL (
        SELECT COALESCE(SUM(total_amount), 0)::BIGINT AS pur_tot FROM public.inventory_purchases WHERE shift_id = sh.shift_id AND payment_source = 'CASH'
      ) sp ON TRUE
    ) live_bal ON TRUE
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::INTEGER AS pending_handovers FROM public.shift_handover WHERE branch_id = b.id AND status = 'PENDING'
    ) ho ON TRUE
    WHERE b.is_active = TRUE AND (v_effective_branch IS NULL OR b.id = v_effective_branch)
  ) t;

  SELECT COALESCE(jsonb_agg(row_to_json(f) ORDER BY f.sort_order), '[]'::JSONB) INTO v_fee_sources_json
  FROM (
    SELECT fs.id AS fee_source_id, fs.code, fs.name, fs.group_code, fs.financial_classification, fs.sort_order, COALESCE(SUM(fr.amount), 0)::BIGINT AS total_amount
    FROM public.fee_sources fs
    LEFT JOIN public.fee_records fr ON fr.fee_source_id = fs.id AND fr.record_date BETWEEN p_start_date AND p_end_date AND (v_effective_branch IS NULL OR fr.branch_id = v_effective_branch)
    WHERE fs.is_active = TRUE
    GROUP BY fs.id, fs.code, fs.name, fs.group_code, fs.financial_classification, fs.sort_order
  ) f;

  RETURN jsonb_build_object('start_date', p_start_date, 'end_date', p_end_date, 'branches', v_branches_json, 'fee_sources', v_fee_sources_json);
END;
$$;
