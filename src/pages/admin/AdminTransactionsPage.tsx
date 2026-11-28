import { useCallback, useEffect, useState } from 'react';
import { AdminLayout } from '../../components/AdminLayout';
import { StatusBadge } from '../../components/StatusBadge';
import { supabase } from '../../lib/supabase';
import { formatIDR, formatDateTimeID, jakartaTodayISO } from '../../lib/format';
import type { Branch, BrilinkTransaction, BrilinkTransactionType } from '../../types/database';

const PAGE_SIZE_OPTIONS = [25, 50, 100] as const;

export function AdminTransactionsPage() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [types, setTypes] = useState<BrilinkTransactionType[]>([]);
  const [rows, setRows] = useState<BrilinkTransaction[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState<number>(25);
  const [loading, setLoading] = useState(true);

  const [branchId, setBranchId] = useState('ALL');
  const [typeId, setTypeId] = useState('ALL');
  const [status, setStatus] = useState('ALL');
  const [startDate, setStartDate] = useState(jakartaTodayISO());
  const [endDate, setEndDate] = useState(jakartaTodayISO());

  useEffect(() => {
    Promise.all([
      supabase.from('branches').select('*').order('code'),
      supabase.from('brilink_transaction_types').select('*').order('sort_order'),
    ]).then(([{ data: b }, { data: t }]) => {
      setBranches((b as Branch[]) || []);
      setTypes((t as BrilinkTransactionType[]) || []);
    });
  }, []);

  const loadRows = useCallback(async () => {
    setLoading(true);
    let q = supabase
      .from('brilink_transactions')
      .select(
        '*, branch:branches(code, name), transaction_type:brilink_transaction_types(code, name, category), employee:user_profiles(full_name, username)',
        { count: 'exact' }
      )
      .gte('transaction_date', startDate)
      .lte('transaction_date', endDate)
      .order('transaction_at', { ascending: false })
      .range(page * pageSize, (page + 1) * pageSize - 1);

    if (branchId !== 'ALL') q = q.eq('branch_id', branchId);
    if (typeId !== 'ALL') q = q.eq('transaction_type_id', typeId);
    if (status !== 'ALL') q = q.eq('status', status);

    const { data, count } = await q;
    setRows((data as BrilinkTransaction[]) || []);
    setTotalCount(count ?? 0);
    setLoading(false);
  }, [startDate, endDate, branchId, typeId, status, page, pageSize]);

  useEffect(() => {
    loadRows();
  }, [loadRows]);

  return (
    <AdminLayout title="Semua Transaksi BRILink">
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2.5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-5">
          <input
            type="date"
            value={startDate}
            onChange={(e) => { setStartDate(e.target.value); setPage(0); }}
            className="rounded-lg border border-slate-300 px-2.5 py-2 text-sm"
          />
          <input
            type="date"
            value={endDate}
            onChange={(e) => { setEndDate(e.target.value); setPage(0); }}
            className="rounded-lg border border-slate-300 px-2.5 py-2 text-sm"
          />
          <select
            value={branchId}
            onChange={(e) => { setBranchId(e.target.value); setPage(0); }}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm"
          >
            <option value="ALL">Semua Cabang</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
          <select
            value={typeId}
            onChange={(e) => { setTypeId(e.target.value); setPage(0); }}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm"
          >
            <option value="ALL">Semua Layanan</option>
            {types.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
          <select
            value={status}
            onChange={(e) => { setStatus(e.target.value); setPage(0); }}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm"
          >
            <option value="ALL">Semua Status</option>
            <option value="SUCCESS">Berhasil</option>
            <option value="FAILED">Gagal</option>
            <option value="REVERSAL">Reversal</option>
          </select>
        </div>

        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-semibold">Waktu</th>
                  <th className="px-3 py-3 font-semibold">Cabang / Kasir</th>
                  <th className="px-3 py-3 font-semibold">Layanan</th>
                  <th className="px-3 py-3 text-right font-semibold">Nominal</th>
                  <th className="px-3 py-3 text-right font-semibold">Admin / Bank</th>
                  <th className="px-3 py-3 text-right font-semibold">Fee Bersih</th>
                  <th className="px-3 py-3 font-semibold">Status</th>
                  <th className="px-3 py-3 font-semibold">Catatan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-slate-500">Memuat data...</td>
                  </tr>
                ) : rows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-slate-500">Tidak ada transaksi ditemukan.</td>
                  </tr>
                ) : (
                  rows.map((tx) => (
                    <tr key={tx.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 text-slate-600">{formatDateTimeID(tx.transaction_at)}</td>
                      <td className="px-3 py-3">
                        <div className="font-bold text-slate-900">{tx.branch?.name}</div>
                        <div className="text-slate-500">{tx.employee?.full_name}</div>
                      </td>
                      <td className="px-3 py-3 font-medium text-slate-900">
                        {tx.transaction_type?.name}
                        {tx.reference_number && <div className="text-[11px] text-slate-400">Ref: {tx.reference_number}</div>}
                      </td>
                      <td className="px-3 py-3 text-right font-semibold tabular-nums">{formatIDR(tx.nominal)}</td>
                      <td className="px-3 py-3 text-right tabular-nums text-slate-600">
                        {formatIDR(tx.customer_fee)} / {formatIDR(tx.external_fee)}
                      </td>
                      <td className={`px-3 py-3 text-right font-bold tabular-nums ${tx.net_fee < 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                        {formatIDR(tx.net_fee)}
                      </td>
                      <td className="px-3 py-3"><StatusBadge status={tx.status} /></td>
                      <td className="px-3 py-3 text-slate-600">
                        {tx.failure_reason || tx.notes || '-'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-4 py-3 text-xs">
            <div className="flex items-center gap-2 text-slate-600">
              <span>Baris per halaman:</span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(0);
                }}
                className="rounded-lg border border-slate-300 bg-white px-2 py-1 font-semibold"
              >
                {PAGE_SIZE_OPTIONS.map((sz) => (
                  <option key={sz} value={sz}>{sz}</option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page === 0}
                onClick={() => setPage((p) => p - 1)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 font-semibold disabled:opacity-40"
              >
                Sebelumnya
              </button>
              <span className="text-slate-600">
                Halaman {page + 1} dari {Math.max(1, Math.ceil(totalCount / pageSize))} ({totalCount} transaksi)
              </span>
              <button
                type="button"
                disabled={(page + 1) * pageSize >= totalCount}
                onClick={() => setPage((p) => p + 1)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 font-semibold disabled:opacity-40"
              >
                Berikutnya
              </button>
            </div>
          </div>
        </div>
      </div>
    </AdminLayout>
  );
}
