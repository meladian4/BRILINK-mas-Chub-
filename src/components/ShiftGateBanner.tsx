import { Link } from 'react-router-dom';
import { Lock, ArrowRight } from 'lucide-react';
import type { ShiftGateState } from '../hooks/useShiftGate';

export function ShiftGateBanner({ gate }: { gate: ShiftGateState }) {
  if (gate.loading || gate.canTransact) return null;

  if (gate.hasPendingHandover) {
    return (
      <div className="flex flex-col gap-3 rounded-2xl border border-[#DC2626]/30 bg-[#DC2626]/10 p-4 text-[#7F1D1D] sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <Lock className="mt-0.5 h-5 w-5 shrink-0 text-[#DC2626]" />
          <div>
            <div className="text-sm font-extrabold">
              Transaksi Dikunci — Serah Terima Shift Belum Disetujui
            </div>
            <p className="mt-0.5 text-xs leading-relaxed">
              Karyawan shift berikutnya harus menyetujui (approve) saldo di menu Serah Terima Shift terlebih dahulu sebelum cabang dapat melakukan transaksi apa pun.
            </p>
          </div>
        </div>
        <Link
          to="/employee/handover"
          className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#DC2626] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#B91C1C]"
        >
          Serah Terima Shift <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>
    );
  }

  if (gate.hasOpenShift && !gate.isShiftOwner) {
    return (
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-300 bg-slate-100 p-4 text-slate-800 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <Lock className="mt-0.5 h-5 w-5 shrink-0 text-slate-600" />
          <div>
            <div className="text-sm font-extrabold">
              Mode Hanya Baca (Read-Only) — Shift Aktif Dipegang oleh {gate.activeShiftOwnerName || 'Admin Lain'}
            </div>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
              Akun Anda sedang tidak memegang shift aktif sehingga tidak dapat melakukan transaksi. Anda tetap dapat melihat beranda, riwayat, dan laporan.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-[#F59E0B]/40 bg-[#F59E0B]/10 p-4 text-amber-950 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-3">
        <Lock className="mt-0.5 h-5 w-5 shrink-0 text-[#F59E0B]" />
        <div>
          <div className="text-sm font-extrabold">Belum Ada Shift Aktif</div>
          <p className="mt-0.5 text-xs leading-relaxed">
            Silakan buka shift terlebih dahulu dan catat saldo awal sebelum melakukan transaksi.
          </p>
        </div>
      </div>
      <Link
        to="/employee/shifts"
        className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#102A56] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#193B75]"
      >
        Buka Shift <ArrowRight className="h-3.5 w-3.5" />
      </Link>
    </div>
  );
}
