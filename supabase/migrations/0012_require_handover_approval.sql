-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0012: Block All Transactions & New Shifts Until Pending Handover Is Approved
-- ============================================================================

CREATE OR REPLACE FUNCTION public.trg_enforce_handover_and_open_shift()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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

  -- 2. For operational/financial transactions, require an active OPEN shift
  IF TG_TABLE_NAME <> 'shifts' THEN
    IF NEW.shift_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.shifts
      WHERE id = NEW.shift_id AND branch_id = NEW.branch_id AND status = 'OPEN'
    ) THEN
      RAISE EXCEPTION 'Belum ada shift aktif. Buka shift terlebih dahulu sebelum melakukan transaksi.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_shifts_handover ON public.shifts;
CREATE TRIGGER trg_guard_shifts_handover
  BEFORE INSERT ON public.shifts
  FOR EACH ROW EXECUTE FUNCTION public.trg_enforce_handover_and_open_shift();

DROP TRIGGER IF EXISTS trg_guard_brilink_tx_handover ON public.brilink_transactions;
CREATE TRIGGER trg_guard_brilink_tx_handover
  BEFORE INSERT ON public.brilink_transactions
  FOR EACH ROW EXECUTE FUNCTION public.trg_enforce_handover_and_open_shift();

DROP TRIGGER IF EXISTS trg_guard_sales_handover ON public.sales;
CREATE TRIGGER trg_guard_sales_handover
  BEFORE INSERT ON public.sales
  FOR EACH ROW EXECUTE FUNCTION public.trg_enforce_handover_and_open_shift();

DROP TRIGGER IF EXISTS trg_guard_purchases_handover ON public.inventory_purchases;
CREATE TRIGGER trg_guard_purchases_handover
  BEFORE INSERT ON public.inventory_purchases
  FOR EACH ROW EXECUTE FUNCTION public.trg_enforce_handover_and_open_shift();

DROP TRIGGER IF EXISTS trg_guard_expenses_handover ON public.expenses;
CREATE TRIGGER trg_guard_expenses_handover
  BEFORE INSERT ON public.expenses
  FOR EACH ROW EXECUTE FUNCTION public.trg_enforce_handover_and_open_shift();

DROP TRIGGER IF EXISTS trg_guard_fee_records_handover ON public.fee_records;
CREATE TRIGGER trg_guard_fee_records_handover
  BEFORE INSERT ON public.fee_records
  FOR EACH ROW EXECUTE FUNCTION public.trg_enforce_handover_and_open_shift();
