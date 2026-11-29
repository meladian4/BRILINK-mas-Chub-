-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0022: Include branch_total_cashback (CASHBACK_BKLPK) in monthly branch fee RPC
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_get_branch_monthly_fee_by_account(
  p_year_month TEXT DEFAULT NULL,
  p_branch_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_role TEXT;
  v_user_branch UUID;
  v_effective_branch UUID;
  v_ym TEXT;
  v_start_date DATE;
  v_end_date DATE;
  v_accounts JSONB;
  v_branch_total BIGINT := 0;
  v_branch_fee_bri BIGINT := 0;
  v_branch_cashback BIGINT := 0;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_user_branch
  FROM public.require_active_user() r;

  IF v_role = 'SUPER_ADMIN' THEN
    v_effective_branch := COALESCE(p_branch_id, v_user_branch);
  ELSE
    v_effective_branch := v_user_branch;
  END IF;

  IF v_effective_branch IS NULL THEN
    RAISE EXCEPTION 'Cabang tidak ditemukan.';
  END IF;

  v_ym := COALESCE(NULLIF(trim(p_year_month), ''), to_char(public.jakarta_today(), 'YYYY-MM'));
  v_start_date := to_date(v_ym || '-01', 'YYYY-MM-DD');
  v_end_date := (v_start_date + INTERVAL '1 month - 1 day')::DATE;

  SELECT
    COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.default_shift ASC, t.username ASC), '[]'::JSONB),
    COALESCE(SUM(t.total_brilink_fee), 0)::BIGINT
  INTO v_accounts, v_branch_total
  FROM (
    SELECT
      u.id AS employee_id,
      u.username,
      u.full_name,
      u.default_shift,
      COALESCE(
        GREATEST(0,
          COUNT(tx.id) FILTER (WHERE tx.status = 'SUCCESS')
          - COUNT(tx.id) FILTER (WHERE tx.status = 'REVERSAL')
        ),
        0
      )::INTEGER AS tx_count,
      COALESCE(SUM(tx.net_fee) FILTER (WHERE tx.status IN ('SUCCESS', 'REVERSAL')), 0)::BIGINT AS total_brilink_fee
    FROM public.user_profiles u
    LEFT JOIN public.brilink_transactions tx
      ON tx.employee_id = u.id
      AND tx.branch_id = v_effective_branch
      AND tx.transaction_date BETWEEN v_start_date AND v_end_date
    WHERE u.branch_id = v_effective_branch
      AND u.role = 'EMPLOYEE'
      AND u.is_active = TRUE
    GROUP BY u.id, u.username, u.full_name, u.default_shift
  ) t;

  SELECT
    COALESCE(SUM(fr.amount) FILTER (WHERE fs.code = 'FEE_BRI'), 0)::BIGINT,
    COALESCE(SUM(fr.amount) FILTER (WHERE fs.code = 'CASHBACK_BKLPK'), 0)::BIGINT
  INTO v_branch_fee_bri, v_branch_cashback
  FROM public.fee_records fr
  JOIN public.fee_sources fs ON fs.id = fr.fee_source_id
  WHERE fr.branch_id = v_effective_branch
    AND fs.code IN ('FEE_BRI', 'CASHBACK_BKLPK')
    AND fr.record_date BETWEEN v_start_date AND v_end_date;

  RETURN jsonb_build_object(
    'branch_id', v_effective_branch,
    'year_month', v_ym,
    'start_date', v_start_date,
    'end_date', v_end_date,
    'branch_total_fee', v_branch_total,
    'branch_total_fee_bri', v_branch_fee_bri,
    'branch_total_cashback', v_branch_cashback,
    'branch_grand_total_fee', v_branch_total + v_branch_fee_bri,
    'accounts', v_accounts
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_get_branch_monthly_fee_by_account(TEXT, UUID) TO authenticated;
