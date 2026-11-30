import { useCallback, useEffect, useState } from 'react';
import { AdminLayout } from '../../components/AdminLayout';
import { StatusBadge } from '../../components/StatusBadge';
import { supabase } from '../../lib/supabase';
import { formatIDR, formatDateTimeID } from '../../lib/format';
import type { Branch, Shift, ShiftHandover } from '../../types/database';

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
                      <tr key={s.id} className="hover:bg-slate-50">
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
    </AdminLayout>
  );
}
