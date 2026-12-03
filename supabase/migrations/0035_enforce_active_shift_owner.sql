-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0035: Enforce Read-Only Mode for Non-Active Shift Accounts
-- ============================================================================

CREATE OR REPLACE FUNCTION public.trg_enforce_handover_and_open_shift()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_open_shift RECORD;
BEGIN
  -- 1. Block if there is ANY unconfirmed (PENDING) shift handover for this branch
  IF EXISTS (
    SELECT 1 FROM public.shift_handover
    WHERE branch_id = NEW.branch_id AND status = 'PENDING'
  ) THEN
    IF TG_TABLE_NAME = 'shifts' THEN
      RAISE EXCEPTION 'Serah terima shift sebelumnya belum disetujui (approved). Konfirmasi serah terima shift terlebih dahulu sebelum membuka shift baru.';
    ELSE
      RAISE EXCEPTION 'Transaksi dikunci: serah terima shift sebelumnya belum disetujui (approved). Selesaikan konfirmasi serah terima shift terlebih dahulu.';
    END IF;
  END IF;

  -- 2. For operational/financial transactions, require an active OPEN shift owned by NEW.employee_id
  IF TG_TABLE_NAME <> 'shifts' THEN
    IF NEW.shift_id IS NULL THEN
      RAISE EXCEPTION 'Belum ada shift aktif. Buka shift terlebih dahulu sebelum melakukan transaksi.';
    END IF;

    SELECT * INTO v_open_shift
    FROM public.shifts
    WHERE id = NEW.shift_id AND branch_id = NEW.branch_id AND status = 'OPEN'
    LIMIT 1;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Belum ada shift aktif. Buka shift terlebih dahulu sebelum melakukan transaksi.';
    END IF;

    IF v_open_shift.employee_id <> NEW.employee_id THEN
      RAISE EXCEPTION 'Akun Anda sedang tidak memegang shift aktif (Mode Baca-Saja). Hanya akun pembuka shift aktif yang dapat melakukan transaksi.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_digital_sales_handover ON public.digital_sales;
CREATE TRIGGER trg_guard_digital_sales_handover
  BEFORE INSERT ON public.digital_sales
  FOR EACH ROW EXECUTE FUNCTION public.trg_enforce_handover_and_open_shift();
