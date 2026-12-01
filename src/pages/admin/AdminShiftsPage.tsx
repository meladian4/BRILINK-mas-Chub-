import { useCallback, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { AdminLayout } from '../../components/AdminLayout';
import { StatusBadge } from '../../components/StatusBadge';
import { supabase } from '../../lib/supabase';
import { formatIDR, formatDateTimeID } from '../../lib/format';
import type { Branch, Shift, ShiftBalance, ShiftHandover } from '../../types/database';

export function AdminShiftsPage() {
  const [tab, setTab] = useState<'shifts' | 'handovers'>('shifts');
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState('ALL');
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [handovers, setHandovers] = useState<ShiftHandover[]>([]);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState<number>(25);
  const [shiftsTotal, setShiftsTotal] = useState(0);
  const [handoversTotal, setHandoversTotal] = useState(0);
  const [detailShift, setDetailShift] = useState<Shift | null>(null);

  useEffect(() => {
    supabase.from('branches').select('*').order('code').then(({ data }) => {
      setBranches((data as Branch[]) || []);
    });
  }, []);

  const loadData = useCallback(async () => {
    const from = page * pageSize;
    const to = from + pageSize - 1;
    let sq = supabase
      .from('shifts')
      .select(
        '*, branch:branches(code, name), employee:user_profiles(full_name, username), shift_reports(*), shift_balances(*), operational_checks(*)',
        { count: 'exact' }
      )
      .order('opened_at', { ascending: false })
      .range(from, to);

    let hq = supabase
      .from('shift_handover')
      .select(
        '*, branch:branches(code, name), outgoing_employee:user_profiles!shift_handover_outgoing_employee_id_fkey(full_name, username), incoming_employee:user_profiles!shift_handover_incoming_employee_id_fkey(full_name, username)',
        { count: 'exact' }
      )
      .order('handed_at', { ascending: false })
      .range(from, to);

    if (branchId !== 'ALL') {
      sq = sq.eq('branch_id', branchId);
      hq = hq.eq('branch_id', branchId);
    }

    const [{ data: sData, count: sCount }, { data: hData, count: hCount }] = await Promise.all([sq, hq]);
    setShifts((sData as Shift[]) || []);
    setHandovers((hData as ShiftHandover[]) || []);
    setShiftsTotal(sCount ?? 0);
    setHandoversTotal(hCount ?? 0);
  }, [branchId, page, pageSize]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  return (
    <AdminLayout title="Monitoring Shift & Serah Terima">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex rounded-lg bg-slate-100 p-1 text-xs font-bold">
            <button
              type="button"
              onClick={() => {
                setTab('shifts');
                setPage(0);
              }}
              className={`rounded-md px-4 py-1.5 ${tab === 'shifts' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600'}`}
            >
              Laporan Shift & Saldo
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('handovers');
                setPage(0);
              }}
              className={`rounded-md px-4 py-1.5 ${tab === 'handovers' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600'}`}
            >
              Serah Terima (2 Orang)
            </button>
          </div>
          <select
            value={branchId}
            onChange={(e) => {
              setBranchId(e.target.value);
              setPage(0);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
          >
            <option value="ALL">Semua 8 Cabang</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
        </div>

        {tab === 'shifts' ? (
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[960px] text-left text-xs">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Cabang / Shift</th>
                    <th className="px-3 py-3 font-semibold">Karyawan</th>
                    <th className="px-3 py-3 text-right font-semibold">Saldo Awal</th>
                    <th className="px-3 py-3 text-right font-semibold">Expected</th>
                    <th className="px-3 py-3 text-right font-semibold">Aktual Akhir</th>
                    <th className="px-3 py-3 text-right font-semibold">Selisih</th>
                    <th className="px-3 py-3 font-semibold">Cek Operasional</th>
                    <th className="px-3 py-3 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {shifts.map((s) => {
                    const rep = s.shift_reports?.[0];
                    const chk = s.operational_checks?.[0];
                    return (
                      <tr
                        key={s.id}
                        onClick={() => setDetailShift(s)}
                        className="cursor-pointer transition hover:bg-slate-50"
                      >
                        <td className="px-4 py-3">
                          <div className="font-bold text-slate-900">{s.branch?.name}</div>
                          <div className="text-slate-500">{s.shift_date}</div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="font-medium text-slate-800">{s.employee?.full_name}</div>
                          <div className="text-[11px] text-slate-400">{formatDateTimeID(s.opened_at)}</div>
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">{formatIDR(rep?.opening_total_balance)}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{formatIDR(rep?.expected_closing_balance)}</td>
                        <td className="px-3 py-3 text-right font-semibold tabular-nums">{formatIDR(rep?.actual_closing_balance)}</td>
                        <td className="px-3 py-3 text-right">
                          <div className={`font-bold tabular-nums ${(rep?.discrepancy_amount ?? 0) !== 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                            {formatIDR(rep?.discrepancy_amount)}
                          </div>
                          {rep?.discrepancy_reason && (
                            <div className="max-w-[180px] truncate text-[11px] text-red-600" title={rep.discrepancy_reason}>
                              {rep.discrepancy_reason}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 text-[11px]">
                          {chk ? (
                            <div className="space-y-0.5">
                              <div>EDC: <strong>{chk.edc_status}</strong> • CCTV: <strong>{chk.cctv_status}</strong></div>
                              <div>FLIP: <strong>{chk.flip_status}</strong> • Lingk: <strong>{chk.environment_status}</strong></div>
                            </div>
                          ) : '-'}
                        </td>
                        <td className="px-3 py-3"><StatusBadge status={s.status} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-left text-xs">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Cabang</th>
                    <th className="px-3 py-3 font-semibold">Menyerahkan</th>
                    <th className="px-3 py-3 font-semibold">Menerima</th>
                    <th className="px-3 py-3 text-right font-semibold">Saldo Diserahkan</th>
                    <th className="px-3 py-3 text-right font-semibold">Saldo Diterima</th>
                    <th className="px-3 py-3 text-right font-semibold">Selisih</th>
                    <th className="px-3 py-3 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {handovers.map((h) => (
                    <tr key={h.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-bold text-slate-900">{h.branch?.name}</td>
                      <td className="px-3 py-3">
                        <div className="font-medium">{h.outgoing_employee?.full_name}</div>
                        <div className="text-[11px] text-slate-400">{formatDateTimeID(h.handed_at)}</div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-medium">{h.incoming_employee?.full_name || 'Menunggu...'}</div>
                        <div className="text-[11px] text-slate-400">{formatDateTimeID(h.confirmed_at)}</div>
                      </td>
                      <td className="px-3 py-3 text-right font-semibold tabular-nums">{formatIDR(h.handed_total_balance)}</td>
                      <td className="px-3 py-3 text-right font-semibold tabular-nums">
                        {h.status === 'CONFIRMED' ? formatIDR(h.received_total_balance) : '-'}
                      </td>
                      <td className={`px-3 py-3 text-right font-bold tabular-nums ${h.discrepancy_amount !== 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                        {formatIDR(h.discrepancy_amount)}
                      </td>
                      <td className="px-3 py-3"><StatusBadge status={h.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {(() => {
          const activeTotal = tab === 'shifts' ? shiftsTotal : handoversTotal;
          if (activeTotal === 0) return null;
          return (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm shadow-sm">
              <div className="flex items-center gap-2 text-xs text-slate-600">
                <span>Tampilkan:</span>
                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setPage(0);
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-semibold"
                >
                  {[25, 50, 100].map((sz) => (
                    <option key={sz} value={sz}>{sz} / hal</option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page === 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-slate-50 disabled:opacity-40"
                >
                  Sebelumnya
                </button>
                <span className="text-xs text-slate-600">
                  Hal {page + 1} / {Math.max(1, Math.ceil(activeTotal / pageSize))} ({activeTotal} data)
                </span>
                <button
                  type="button"
                  disabled={(page + 1) * pageSize >= activeTotal}
                  onClick={() => setPage((p) => p + 1)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-slate-50 disabled:opacity-40"
                >
                  Berikutnya
                </button>
              </div>
            </div>
          );
        })()}
      </div>

      {detailShift && (() => {
        const balances = (detailShift.shift_balances as ShiftBalance[] | undefined) || [];
        const opening = balances.find((b) => b.snapshot_type === 'OPENING');
        const closing = balances.find((b) => b.snapshot_type === 'CLOSING');
        const rep = detailShift.shift_reports?.[0];
        const chk = detailShift.operational_checks?.[0];

        const renderBalanceBox = (title: string, bal: ShiftBalance | undefined, emptyText: string) => {
          if (!bal) {
            return (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-500">
                <div className="mb-1 font-bold text-slate-800">{title}</div>
                {emptyText}
              </div>
            );
          }
          const apps = Array.isArray(bal.app_balances) ? bal.app_balances : [];
          return (
            <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
              <div className="mb-1.5 font-bold text-[#102A56]">{title}</div>
              <div className="flex justify-between">
                <span className="text-slate-600">ATM / Rekening</span>
                <span className="font-semibold tabular-nums text-slate-900">{formatIDR(bal.atm_puput)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Cash / Tunai</span>
                <span className="font-semibold tabular-nums text-slate-900">{formatIDR(bal.cash)}</span>
              </div>
              {apps.length > 0 ? (
                apps.map((a, i) => (
                  <div key={`${a.name}-${i}`} className="flex justify-between">
                    <span className="text-slate-600">{a.name}</span>
                    <span className="font-semibold tabular-nums text-slate-900">{formatIDR(a.amount)}</span>
                  </div>
                ))
              ) : (
                <div className="flex justify-between">
                  <span className="text-slate-600">Aplikasi</span>
                  <span className="font-semibold tabular-nums text-slate-900">{formatIDR(bal.amanah_bklpk)}</span>
                </div>
              )}
              <div className="flex justify-between border-t border-slate-200 pt-1.5 font-extrabold text-[#102A56]">
                <span>Total</span>
                <span className="tabular-nums">{formatIDR(bal.total_balance)}</span>
              </div>
            </div>
          );
        };

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
            <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 shadow-xl space-y-4">
              <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-extrabold text-[#102A56]">
                      Detail Shift — {detailShift.branch?.name}
                    </h3>
                    <StatusBadge status={detailShift.status} />
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Admin: <strong>{detailShift.employee?.full_name}</strong> • Dibuka:{' '}
                    {formatDateTimeID(detailShift.opened_at)}
                    {detailShift.closed_at ? ` • Ditutup: ${formatDateTimeID(detailShift.closed_at)}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDetailShift(null)}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  aria-label="Tutup"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {renderBalanceBox('Modal Awal (OPENING)', opening, 'Belum ada data modal awal.')}
                {renderBalanceBox('Modal Akhir (CLOSING)', closing, 'Shift masih aktif / belum ditutup.')}
              </div>

              {rep && (
                <div className="space-y-1.5 rounded-xl border border-slate-200 bg-white p-3.5 text-xs">
                  <div className="font-bold text-[#102A56]">Rekonsiliasi Tutup Shift</div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Transaksi BRILink ({rep.total_brilink_tx_count} trx)</span>
                    <span className="font-semibold tabular-nums text-emerald-700">
                      +{formatIDR(rep.total_brilink_net_fee)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Saldo Seharusnya (Expected)</span>
                    <span className="font-bold tabular-nums text-slate-900">
                      {formatIDR(rep.expected_closing_balance)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Selisih Saldo</span>
                    <span
                      className={`font-extrabold tabular-nums ${
                        rep.discrepancy_amount !== 0 ? 'text-red-600' : 'text-emerald-700'
                      }`}
                    >
                      {rep.discrepancy_amount > 0 ? '+' : ''}
                      {formatIDR(rep.discrepancy_amount)}
                    </span>
                  </div>
                  {rep.discrepancy_reason && (
                    <div className="rounded-lg bg-red-50 px-2.5 py-1.5 text-[11px] font-medium text-red-700">
                      Alasan selisih: {rep.discrepancy_reason}
                    </div>
                  )}
                </div>
              )}

              {chk && (
                <div className="space-y-1 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
                  <div className="font-bold text-[#102A56]">Pemeriksaan Operasional</div>
                  <div>EDC: <strong>{chk.edc_status}</strong>{chk.edc_notes ? ` (${chk.edc_notes})` : ''}</div>
                  <div>CCTV: <strong>{chk.cctv_status}</strong>{chk.cctv_notes ? ` (${chk.cctv_notes})` : ''}</div>
                  <div>Aplikasi Lain: <strong>{chk.flip_status}</strong>{chk.flip_notes ? ` (${chk.flip_notes})` : ''}</div>
                  <div>Lingkungan: <strong>{chk.environment_status}</strong>{chk.environment_notes ? ` (${chk.environment_notes})` : ''}</div>
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setDetailShift(null)}
                  className="rounded-xl bg-[#102A56] px-4 py-2 text-xs font-bold text-white hover:bg-[#193B75]"
                >
                  Tutup
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </AdminLayout>
  );
}
