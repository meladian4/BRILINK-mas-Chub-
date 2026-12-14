import { useCallback, useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { AdminLayout } from '../../components/AdminLayout';
import { StatusBadge } from '../../components/StatusBadge';
import { supabase } from '../../lib/supabase';
import {
  formatIDR,
  formatDateTimeID,
  getMonthDateRange,
  jakartaCurrentMonth,
  jakartaTodayISO,
} from '../../lib/format';
import type { Branch, BrilinkTransaction, BrilinkTransactionType } from '../../types/database';

const PAGE_SIZE_OPTIONS = [25, 50, 100] as const;

interface StoreTxRow {
  id: string;
  kind: 'FISIK' | 'DIGITAL';
  branch_id: string;
  branch_code: string;
  branch_name: string;
  employee_name: string;
  sold_at: string;
  items_summary: string;
  items_list: Array<{ name: string; quantity: number; subtotal: number }>;
  omzet: number;
  hpp: number;
  laba: number;
  status: string;
  notes: string;
}

export function AdminTransactionsPage() {
  const [activeTab, setActiveTab] = useState<'brilink' | 'store'>('brilink');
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

  // Store Transactions state
  const [storeDateMode, setStoreDateMode] = useState<'today' | 'month' | 'range'>('month');
  const [storeMonth, setStoreMonth] = useState(jakartaCurrentMonth());
  const [storeStartDate, setStoreStartDate] = useState(jakartaTodayISO());
  const [storeEndDate, setStoreEndDate] = useState(jakartaTodayISO());
  const [storeBranchId, setStoreBranchId] = useState('ALL');
  const [storeKindFilter, setStoreKindFilter] = useState<'ALL' | 'FISIK' | 'DIGITAL'>('ALL');
  const [storeStatusFilter, setStoreStatusFilter] = useState<'ALL' | 'SUCCESS' | 'REVERSED'>('ALL');
  const [storeSortBy, setStoreSortBy] = useState<'newest' | 'oldest' | 'omzet_desc' | 'laba_desc' | 'branch_asc'>('newest');
  const [storePage, setStorePage] = useState(0);
  const [storePageSize, setStorePageSize] = useState<number>(25);
  const [storeLoading, setStoreLoading] = useState(false);
  const [storeRows, setStoreRows] = useState<StoreTxRow[]>([]);
  const [detailStoreRow, setDetailStoreRow] = useState<StoreTxRow | null>(null);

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

  const storeRange = useMemo(() => {
    if (storeDateMode === 'today') {
      const today = jakartaTodayISO();
      return { start: today, end: today };
    }
    if (storeDateMode === 'month') {
      const r = getMonthDateRange(storeMonth);
      return { start: r.startDate, end: r.endDate };
    }
    return { start: storeStartDate, end: storeEndDate };
  }, [storeDateMode, storeMonth, storeStartDate, storeEndDate]);

  const loadStoreRows = useCallback(async () => {
    setStoreLoading(true);
    let sq = supabase
      .from('sales')
      .select(
        'id, branch_id, sale_date, sold_at, total_amount, total_gross_profit, notes, status, reversal_reason, branch:branches(code, name), employee:user_profiles(full_name)'
      )
      .gte('sale_date', storeRange.start)
      .lte('sale_date', storeRange.end)
      .order('sold_at', { ascending: false })
      .limit(1000);

    let dq = supabase
      .from('digital_sales')
      .select(
        'id, branch_id, sale_date, sold_at, product_name, cost_price, selling_price, gross_profit, notes, status, reversal_reason, branch:branches(code, name), employee:user_profiles(full_name)'
      )
      .gte('sale_date', storeRange.start)
      .lte('sale_date', storeRange.end)
      .order('sold_at', { ascending: false })
      .limit(1000);

    if (storeBranchId !== 'ALL') {
      sq = sq.eq('branch_id', storeBranchId);
      dq = dq.eq('branch_id', storeBranchId);
    }
    if (storeStatusFilter !== 'ALL') {
      sq = sq.eq('status', storeStatusFilter);
      dq = dq.eq('status', storeStatusFilter);
    }

    const [{ data: salesData }, { data: digitalData }] = await Promise.all([
      storeKindFilter === 'DIGITAL' ? Promise.resolve({ data: [] }) : sq,
      storeKindFilter === 'FISIK' ? Promise.resolve({ data: [] }) : dq,
    ]);

    const baseSales =
      (salesData as unknown as Array<{
        id: string;
        branch_id: string;
        sold_at: string;
        total_amount: number;
        total_gross_profit: number;
        notes?: string | null;
        status: string;
        reversal_reason?: string | null;
        branch?: { code: string; name: string } | null;
        employee?: { full_name: string } | null;
      }>) || [];

    const saleIds = baseSales.map((s) => s.id).filter(Boolean);
    const itemsBySaleId = new Map<string, string>();
    const itemListBySaleId = new Map<string, Array<{ name: string; quantity: number; subtotal: number }>>();
    if (saleIds.length > 0) {
      const { data: itemRows } = await supabase
        .from('sale_items')
        .select('sale_id, quantity, subtotal, product:products(name)')
        .in('sale_id', saleIds);
      const grouped = new Map<string, string[]>();
      const groupedList = new Map<string, Array<{ name: string; quantity: number; subtotal: number }>>();
      for (const it of (itemRows as unknown as Array<{
        sale_id: string;
        quantity: number;
        subtotal: number;
        product?: { name: string } | null;
      }>) || []) {
        const pName = it.product?.name || 'Produk';
        const arr = grouped.get(it.sale_id) || [];
        arr.push(`${it.quantity}x ${pName}`);
        grouped.set(it.sale_id, arr);

        const listArr = groupedList.get(it.sale_id) || [];
        listArr.push({ name: pName, quantity: Number(it.quantity || 0), subtotal: Number(it.subtotal || 0) });
        groupedList.set(it.sale_id, listArr);
      }
      for (const [sid, arr] of grouped.entries()) {
        itemsBySaleId.set(sid, arr.join(', '));
      }
      for (const [sid, listArr] of groupedList.entries()) {
        itemListBySaleId.set(sid, listArr);
      }
    }

    const fisikRows: StoreTxRow[] = baseSales.map((s) => {
      const omzet = Number(s.total_amount || 0);
      const laba = Number(s.total_gross_profit || 0);
      return {
        id: `f-${s.id}`,
        kind: 'FISIK',
        branch_id: s.branch_id,
        branch_code: s.branch?.code || '-',
        branch_name: s.branch?.name || 'Cabang',
        employee_name: s.employee?.full_name || 'Admin',
        sold_at: s.sold_at,
        items_summary: itemsBySaleId.get(s.id) || 'Penjualan Produk Toko',
        items_list: itemListBySaleId.get(s.id) || [],
        omzet,
        hpp: Math.max(0, omzet - laba),
        laba,
        status: s.status,
        notes: s.reversal_reason || s.notes || '-',
      };
    });

    const digitalRows: StoreTxRow[] = (
      (digitalData as unknown as Array<{
        id: string;
        branch_id: string;
        sold_at: string;
        product_name: string;
        cost_price: number;
        selling_price: number;
        gross_profit: number;
        notes?: string | null;
        status: string;
        reversal_reason?: string | null;
        branch?: { code: string; name: string } | null;
        employee?: { full_name: string } | null;
      }>) || []
    ).map((d) => ({
      id: `d-${d.id}`,
      kind: 'DIGITAL',
      branch_id: d.branch_id,
      branch_code: d.branch?.code || '-',
      branch_name: d.branch?.name || 'Cabang',
      employee_name: d.employee?.full_name || 'Admin',
      sold_at: d.sold_at,
      items_summary: `${d.product_name} (Digital)`,
      items_list: [{ name: `${d.product_name} (Digital)`, quantity: 1, subtotal: Number(d.selling_price || 0) }],
      omzet: Number(d.selling_price || 0),
      hpp: Number(d.cost_price || 0),
      laba: Number(d.gross_profit || 0),
      status: d.status,
      notes: d.reversal_reason || d.notes || '-',
    }));

    setStoreRows([...fisikRows, ...digitalRows]);
    setStoreLoading(false);
  }, [storeRange.start, storeRange.end, storeBranchId, storeKindFilter, storeStatusFilter]);

  useEffect(() => {
    if (activeTab === 'store') {
      loadStoreRows();
    }
  }, [activeTab, loadStoreRows]);

  const sortedStoreRows = useMemo(() => {
    const copy = [...storeRows];
    copy.sort((a, b) => {
      if (storeSortBy === 'oldest') return new Date(a.sold_at).getTime() - new Date(b.sold_at).getTime();
      if (storeSortBy === 'omzet_desc') return b.omzet - a.omzet;
      if (storeSortBy === 'laba_desc') return b.laba - a.laba;
      if (storeSortBy === 'branch_asc') {
        const cmp = a.branch_code.localeCompare(b.branch_code);
        return cmp !== 0 ? cmp : new Date(b.sold_at).getTime() - new Date(a.sold_at).getTime();
      }
      return new Date(b.sold_at).getTime() - new Date(a.sold_at).getTime();
    });
    return copy;
  }, [storeRows, storeSortBy]);

  const storeTotals = useMemo(() => {
    const valid = sortedStoreRows.filter((r) => r.status === 'SUCCESS');
    return {
      count: valid.length,
      omzet: valid.reduce((s, r) => s + r.omzet, 0),
      hpp: valid.reduce((s, r) => s + r.hpp, 0),
      laba: valid.reduce((s, r) => s + r.laba, 0),
    };
  }, [sortedStoreRows]);

  const pagedStoreRows = useMemo(() => {
    const from = storePage * storePageSize;
    return sortedStoreRows.slice(from, from + storePageSize);
  }, [sortedStoreRows, storePage, storePageSize]);

  return (
    <AdminLayout title={activeTab === 'brilink' ? 'Semua Transaksi BRILink' : 'Detail & Total Transaksi Toko'}>
      <div className="space-y-4">
        <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 text-xs font-bold">
          <button
            type="button"
            onClick={() => setActiveTab('brilink')}
            className={`rounded-lg px-4 py-2 transition ${
              activeTab === 'brilink' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Transaksi BRILink
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('store')}
            className={`rounded-lg px-4 py-2 transition ${
              activeTab === 'store' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Transaksi Toko
          </button>
        </div>

        {activeTab === 'brilink' ? (
        <>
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
        </>
        ) : (
        <div className="space-y-4">
          {/* Store Filter & Sort Bar */}
          <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => { setStoreDateMode('today'); setStorePage(0); }}
                  className={`rounded-md px-3 py-1.5 ${storeDateMode === 'today' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600'}`}
                >
                  Hari Ini
                </button>
                <button
                  type="button"
                  onClick={() => { setStoreDateMode('month'); setStorePage(0); }}
                  className={`rounded-md px-3 py-1.5 ${storeDateMode === 'month' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600'}`}
                >
                  Per Bulan
                </button>
                <button
                  type="button"
                  onClick={() => { setStoreDateMode('range'); setStorePage(0); }}
                  className={`rounded-md px-3 py-1.5 ${storeDateMode === 'range' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600'}`}
                >
                  Rentang Tanggal
                </button>
              </div>

              {storeDateMode === 'month' && (
                <input
                  type="month"
                  value={storeMonth}
                  onChange={(e) => {
                    setStoreMonth(e.target.value || jakartaCurrentMonth());
                    setStorePage(0);
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
                />
              )}

              {storeDateMode === 'range' && (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="date"
                    value={storeStartDate}
                    onChange={(e) => { setStoreStartDate(e.target.value); setStorePage(0); }}
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                  <span className="text-xs text-slate-400">s/d</span>
                  <input
                    type="date"
                    value={storeEndDate}
                    onChange={(e) => { setStoreEndDate(e.target.value); setStorePage(0); }}
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <select
                value={storeBranchId}
                onChange={(e) => { setStoreBranchId(e.target.value); setStorePage(0); }}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700"
              >
                <option value="ALL">Semua Cabang</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>{b.code} — {b.name}</option>
                ))}
              </select>
              <select
                value={storeKindFilter}
                onChange={(e) => { setStoreKindFilter(e.target.value as 'ALL' | 'FISIK' | 'DIGITAL'); setStorePage(0); }}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700"
              >
                <option value="ALL">Semua Produk (Fisik &amp; Digital)</option>
                <option value="FISIK">Produk Fisik Saja</option>
                <option value="DIGITAL">Produk Digital Saja</option>
              </select>
              <select
                value={storeStatusFilter}
                onChange={(e) => { setStoreStatusFilter(e.target.value as 'ALL' | 'SUCCESS' | 'REVERSED'); setStorePage(0); }}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700"
              >
                <option value="ALL">Semua Status</option>
                <option value="SUCCESS">Berhasil (SUCCESS)</option>
                <option value="REVERSED">Reversal</option>
              </select>
              <select
                value={storeSortBy}
                onChange={(e) => { setStoreSortBy(e.target.value as typeof storeSortBy); setStorePage(0); }}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700"
              >
                <option value="newest">Urut: Terbaru</option>
                <option value="oldest">Urut: Terlama</option>
                <option value="omzet_desc">Urut: Omzet Terbesar</option>
                <option value="laba_desc">Urut: Laba Terbesar</option>
                <option value="branch_asc">Urut: Cabang (A–Z)</option>
              </select>
            </div>
          </div>

          {/* Store KPI Summary */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xs text-slate-500">Total Transaksi Toko</div>
              <div className="mt-1 text-lg font-extrabold tabular-nums text-slate-900">
                {storeTotals.count} trx
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xs text-slate-500">Total Omzet Toko</div>
              <div className="mt-1 text-lg font-extrabold tabular-nums text-blue-700">
                {formatIDR(storeTotals.omzet)}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xs text-slate-500">Total Modal (HPP)</div>
              <div className="mt-1 text-lg font-extrabold tabular-nums text-slate-700">
                {formatIDR(storeTotals.hpp)}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xs text-slate-500">Total Laba Toko</div>
              <div className="mt-1 text-lg font-extrabold tabular-nums text-emerald-700">
                +{formatIDR(storeTotals.laba)}
              </div>
            </div>
          </div>

          {/* Store Transactions Table */}
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-left text-xs">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Waktu</th>
                    <th className="px-3 py-3 font-semibold">Cabang / Kasir</th>
                    <th className="px-3 py-3 font-semibold">Tipe</th>
                    <th className="px-3 py-3 font-semibold">Detail Barang</th>
                    <th className="px-3 py-3 text-right font-semibold">Omzet</th>
                    <th className="px-3 py-3 text-right font-semibold">Modal (HPP)</th>
                    <th className="px-3 py-3 text-right font-semibold">Laba</th>
                    <th className="px-3 py-3 font-semibold">Status</th>
                    <th className="px-3 py-3 font-semibold">Catatan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {storeLoading ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-slate-500">Memuat transaksi toko...</td>
                    </tr>
                  ) : pagedStoreRows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-slate-500">Tidak ada transaksi toko pada periode ini.</td>
                    </tr>
                  ) : (
                    pagedStoreRows.map((row) => (
                      <tr
                        key={row.id}
                        onClick={() => setDetailStoreRow(row)}
                        className={`cursor-pointer hover:bg-slate-50 ${row.status === 'REVERSED' ? 'opacity-60' : ''}`}
                      >
                        <td className="px-4 py-3 text-slate-600">{formatDateTimeID(row.sold_at)}</td>
                        <td className="px-3 py-3">
                          <div className="font-bold text-slate-900">{row.branch_code} • {row.branch_name}</div>
                          <div className="text-slate-500">{row.employee_name}</div>
                        </td>
                        <td className="px-3 py-3">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                              row.kind === 'FISIK' ? 'bg-blue-100 text-blue-700' : 'bg-purple-100 text-purple-700'
                            }`}
                          >
                            {row.kind === 'FISIK' ? 'Fisik' : 'Digital'}
                          </span>
                        </td>
                        <td className="px-3 py-3 font-medium text-slate-900">{row.items_summary}</td>
                        <td className="px-3 py-3 text-right font-semibold tabular-nums">{formatIDR(row.omzet)}</td>
                        <td className="px-3 py-3 text-right tabular-nums text-slate-600">{formatIDR(row.hpp)}</td>
                        <td className="px-3 py-3 text-right font-bold tabular-nums text-emerald-700">
                          +{formatIDR(row.laba)}
                        </td>
                        <td className="px-3 py-3"><StatusBadge status={row.status} /></td>
                        <td className="px-3 py-3 text-slate-600">{row.notes}</td>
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
                  value={storePageSize}
                  onChange={(e) => {
                    setStorePageSize(Number(e.target.value));
                    setStorePage(0);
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
                  disabled={storePage === 0}
                  onClick={() => setStorePage((p) => p - 1)}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 font-semibold disabled:opacity-40"
                >
                  Sebelumnya
                </button>
                <span className="text-slate-600">
                  Halaman {storePage + 1} dari {Math.max(1, Math.ceil(sortedStoreRows.length / storePageSize))} ({sortedStoreRows.length} data)
                </span>
                <button
                  type="button"
                  disabled={(storePage + 1) * storePageSize >= sortedStoreRows.length}
                  onClick={() => setStorePage((p) => p + 1)}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 font-semibold disabled:opacity-40"
                >
                  Berikutnya
                </button>
              </div>
            </div>
          </div>
        </div>
        )}
      </div>

      {detailStoreRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-5 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-extrabold text-[#102A56]">
                    Detail Transaksi Toko — {detailStoreRow.branch_code} • {detailStoreRow.branch_name}
                  </h3>
                  <StatusBadge status={detailStoreRow.status} />
                </div>
                <p className="mt-0.5 text-xs text-slate-500">
                  Kasir: <strong>{detailStoreRow.employee_name}</strong> • {formatDateTimeID(detailStoreRow.sold_at)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailStoreRow(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Tutup"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-bold text-[#102A56]">Rincian Barang / Produk</div>
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-slate-50">
                {detailStoreRow.items_list.length > 0 ? (
                  detailStoreRow.items_list.map((it, idx) => (
                    <div key={idx} className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                      <span className="font-semibold text-slate-800">
                        {it.quantity}x {it.name}
                      </span>
                      <span className="font-bold tabular-nums text-slate-900">{formatIDR(it.subtotal)}</span>
                    </div>
                  ))
                ) : (
                  <div className="px-3.5 py-2.5 text-xs text-slate-600">{detailStoreRow.items_summary}</div>
                )}
              </div>
            </div>

            <div className="space-y-1.5 rounded-xl border border-slate-200 bg-white p-3.5 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-600">Tipe Produk</span>
                <span className="font-bold text-slate-900">
                  {detailStoreRow.kind === 'FISIK' ? 'Produk Fisik' : 'Produk Digital'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Total Omzet</span>
                <span className="font-bold tabular-nums text-blue-700">{formatIDR(detailStoreRow.omzet)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Total Modal (HPP)</span>
                <span className="font-semibold tabular-nums text-slate-700">{formatIDR(detailStoreRow.hpp)}</span>
              </div>
              <div className="flex justify-between border-t border-slate-100 pt-1.5">
                <span className="font-bold text-slate-800">Laba Kotor</span>
                <span className="font-extrabold tabular-nums text-emerald-700">+{formatIDR(detailStoreRow.laba)}</span>
              </div>
              {detailStoreRow.notes && detailStoreRow.notes !== '-' && (
                <div className="rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-600">
                  Catatan: {detailStoreRow.notes}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
