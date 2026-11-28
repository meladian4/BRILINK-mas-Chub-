interface StatusBadgeProps {
  status: string;
}

const badgeMap: Record<string, { label: string; className: string }> = {
  SUCCESS: { label: 'BERHASIL', className: 'bg-[#16A34A]/10 text-[#16A34A] border-[#16A34A]/25' },
  FAILED: { label: 'GAGAL', className: 'bg-[#DC2626]/10 text-[#DC2626] border-[#DC2626]/25' },
  REVERSAL: { label: 'REVERSAL', className: 'bg-[#F59E0B]/15 text-amber-800 border-[#F59E0B]/30' },
  OPEN: { label: 'SHIFT AKTIF', className: 'bg-[#2563EB]/10 text-[#2563EB] border-[#2563EB]/25' },
  CLOSED: { label: 'MENUNGGU SERAH TERIMA', className: 'bg-[#F59E0B]/15 text-amber-800 border-[#F59E0B]/30' },
  HANDED_OVER: { label: 'SELESAI', className: 'bg-[#16A34A]/10 text-[#16A34A] border-[#16A34A]/25' },
  PENDING: { label: 'MENUNGGU KONFIRMASI', className: 'bg-[#F59E0B]/15 text-amber-800 border-[#F59E0B]/30' },
  CONFIRMED: { label: 'TERKONFIRMASI', className: 'bg-[#16A34A]/10 text-[#16A34A] border-[#16A34A]/25' },
  NORMAL: { label: 'NORMAL', className: 'bg-[#16A34A]/10 text-[#16A34A] border-[#16A34A]/25' },
  PROBLEM: { label: 'BERMASALAH', className: 'bg-[#DC2626]/10 text-[#DC2626] border-[#DC2626]/25' },
  PURCHASE: { label: 'BELI STOK', className: 'bg-[#2563EB]/10 text-[#2563EB] border-[#2563EB]/25' },
  SALE: { label: 'TERJUAL', className: 'bg-[#16A34A]/10 text-[#16A34A] border-[#16A34A]/25' },
  DAMAGE: { label: 'RUSAK', className: 'bg-[#DC2626]/10 text-[#DC2626] border-[#DC2626]/25' },
  LOSS: { label: 'HILANG', className: 'bg-[#DC2626]/10 text-[#DC2626] border-[#DC2626]/25' },
  ADJUSTMENT: { label: 'PENYESUAIAN', className: 'bg-slate-100 text-[#102A56] border-slate-300' },
};

export function StatusBadge({ status }: StatusBadgeProps) {
  const cfg = badgeMap[status] ?? {
    label: status,
    className: 'bg-slate-100 text-slate-700 border-slate-200',
  };
  return (
    <span
      className={`inline-flex items-center rounded-lg border px-2.5 py-0.5 text-[11px] font-bold tracking-wide ${cfg.className}`}
    >
      {cfg.label}
    </span>
  );
}
