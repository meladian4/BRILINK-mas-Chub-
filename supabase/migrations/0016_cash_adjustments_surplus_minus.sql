-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0016: Dedicated Cash Surplus / Minus Log (cash_adjustments)
--                 with Resolution / Settlement ("Tarik / Selesaikan Saldo")
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.cash_adjustments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  shift_id UUID REFERENCES public.shifts(id) ON DELETE SET NULL,
  employee_id UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  adjustment_date DATE NOT NULL DEFAULT public.jakarta_today(),
  adjustment_type TEXT NOT NULL CHECK (adjustment_type IN ('SURPLUS', 'MINUS')),
  amount BIGINT NOT NULL CHECK (amount > 0),
  signed_amount BIGINT GENERATED ALWAYS AS (
    CASE WHEN adjustment_type = 'MINUS' THEN -amount ELSE amount END
  ) STORED,
  remark TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'RESOLVED')),
  resolved_at TIMESTAMPTZ,
  resolved_by UUID REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  resolution_notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cash_adjustments_branch_date
  ON public.cash_adjustments (branch_id, adjustment_date DESC, created_at DESC);

ALTER TABLE public.cash_adjustments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS cash_adjustments_select ON public.cash_adjustments;
CREATE POLICY cash_adjustments_select ON public.cash_adjustments
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR (public.current_user_is_active() AND branch_id = public.current_user_branch_id())
  );

GRANT SELECT ON public.cash_adjustments TO authenticated;

CREATE OR REPLACE FUNCTION public.rpc_create_cash_adjustment(
  p_adjustment_type TEXT,
  p_amount BIGINT,
  p_remark TEXT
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
  v_today DATE := public.jakarta_today();
  v_signed BIGINT;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  IF v_role <> 'EMPLOYEE' OR v_branch_id IS NULL THEN
    RAISE EXCEPTION 'Hanya karyawan cabang yang dapat mencatat surplus / minus kas.';
  END IF;

  IF p_adjustment_type NOT IN ('SURPLUS', 'MINUS') THEN
    RAISE EXCEPTION 'Tipe harus SURPLUS atau MINUS.';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Nominal harus lebih besar dari 0.';
  END IF;

  IF char_length(trim(COALESCE(p_remark, ''))) = 0 THEN
    RAISE EXCEPTION 'Remark / keterangan wajib diisi.';
  END IF;

  SELECT id INTO v_shift_id
  FROM public.shifts
  WHERE branch_id = v_branch_id AND status = 'OPEN'
  LIMIT 1;

  v_signed := CASE WHEN p_adjustment_type = 'MINUS' THEN -p_amount ELSE p_amount END;

  INSERT INTO public.cash_adjustments (
    branch_id, shift_id, employee_id, adjustment_date, adjustment_type, amount, remark, status
  ) VALUES (
    v_branch_id, v_shift_id, v_user_id, v_today, p_adjustment_type, p_amount, trim(p_remark), 'OPEN'
  )
  RETURNING id INTO v_id;

  PERFORM public.internal_write_audit(
    v_user_id, v_branch_id, 'CASH_ADJUSTMENT_CREATED', 'cash_adjustments', v_id,
    jsonb_build_object(
      'adjustment_type', p_adjustment_type,
      'amount', p_amount,
      'signed_amount', v_signed,
      'remark', trim(p_remark)
    )
  );

  RETURN jsonb_build_object(
    'id', v_id,
    'adjustment_type', p_adjustment_type,
    'amount', p_amount,
    'signed_amount', v_signed,
    'status', 'OPEN'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_resolve_cash_adjustment(
  p_adjustment_id UUID,
  p_resolution_notes TEXT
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
  v_adj RECORD;
BEGIN
  SELECT r.v_user_id, r.v_role, r.v_branch_id
    INTO v_user_id, v_role, v_branch_id
  FROM public.require_active_user() r;

  SELECT * INTO v_adj FROM public.cash_adjustments WHERE id = p_adjustment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data surplus / minus tidak ditemukan.';
  END IF;

  IF v_role <> 'SUPER_ADMIN' AND v_adj.branch_id <> v_branch_id THEN
    RAISE EXCEPTION 'Akses ditolak untuk menyelesaikan catatan cabang ini.';
  END IF;

  IF v_adj.status = 'RESOLVED' THEN
    RAISE EXCEPTION 'Catatan ini sudah diselesaikan sebelumnya.';
  END IF;

  IF char_length(trim(COALESCE(p_resolution_notes, ''))) = 0 THEN
    RAISE EXCEPTION 'Keterangan penarikan / penyelesaian wajib diisi.';
  END IF;

  UPDATE public.cash_adjustments
  SET
    status = 'RESOLVED',
    resolved_at = NOW(),
    resolved_by = v_user_id,
    resolution_notes = trim(p_resolution_notes)
  WHERE id = p_adjustment_id;

  PERFORM public.internal_write_audit(
    v_user_id, v_adj.branch_id, 'CASH_ADJUSTMENT_RESOLVED', 'cash_adjustments', p_adjustment_id,
    jsonb_build_object(
      'adjustment_type', v_adj.adjustment_type,
      'amount', v_adj.amount,
      'resolution_notes', trim(p_resolution_notes)
    )
  );

  RETURN jsonb_build_object(
    'id', p_adjustment_id,
    'status', 'RESOLVED'
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_create_cash_adjustment(TEXT, BIGINT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_resolve_cash_adjustment(UUID, TEXT) TO authenticated;
