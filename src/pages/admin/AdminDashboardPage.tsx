import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  Legend,
  CartesianGrid,
} from 'recharts';
import {
  ArrowLeftRight,
  Banknote,
  ShoppingBag,
  CupSoda,
  Receipt,
  TrendingUp,
  Boxes,
  RefreshCw,
} from 'lucide-react';
import { AdminLayout } from '../../components/AdminLayout';
import { StatusBadge } from '../../components/StatusBadge';
import { supabase } from '../../lib/supabase';
import {
  formatIDR,
  formatNumber,
  jakartaTodayISO,
  jakartaCurrentMonth,
  getMonthDateRange,
} from '../../lib/format';
import type { Branch, FinancialSummaryResponse } from '../../types/database';

export function AdminDashboardPage() {
  const [mode, setMode] = useState<'today' | 'month' | 'custom'>('today');
  const [selectedMonth, setSelectedMonth] = useState(jakartaCurrentMonth());
  const [startDate, setStartDate] = useState(jakartaTodayISO());
  const [endDate, setEndDate] = useState(jakartaTodayISO());
  const [selectedBranchId, setSelectedBranchId] = useState<string>('ALL');
  const [branchesList, setBranchesList] = useState<Branch[]>([]);
  const [summary, setSummary] = useState<FinancialSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [responseMs, setResponseMs] = useState<number | null>(null);

  const effectiveRange = useMemo(() => {
    if (mode === 'today') {
      const today = jakartaTodayISO();
      return { start: today, end: today };
    }
    if (mode === 'month') {
      const r = getMonthDateRange(selectedMonth);
      return { start: r.startDate, end: r.endDate };
    }
    return { start: startDate, end: endDate };
  }, [mode, selectedMonth, startDate, endDate]);

  useEffect(() => {
    supabase
      .from('branches')
      .select('*')
      .eq('is_active', true)
      .order('code')
      .then(({ data }) => setBranchesList((data as Branch[]) || []));
  }, []);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    const t0 = performance.now();
    const { data } = await supabase.rpc('rpc_get_financial_summary', {
      p_start_date: effectiveRange.start,
      p_end_date: effectiveRange.end,
      p_branch_id: selectedBranchId === 'ALL' ? null : selectedBranchId,
    });
    setResponseMs(Math.round(performance.now() - t0));
    if (data) setSummary(data as FinancialSummaryResponse);
    setLoading(false);
  }, [effectiveRange.start, effectiveRange.end, selectedBranchId]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  // Optimized Realtime: subscribe ONLY to pre-aggregated daily_branch_summaries & shift status
  useEffect(() => {
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRefresh = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        loadSummary();
      }, 500);
    };

    const branchFilter = selectedBranchId !== 'ALL' ? `branch_id=eq.${selectedBranchId}` : undefined;
    const channel = supabase
      .channel(`superadmin-summary-${selectedBranchId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'daily_branch_summaries', filter: branchFilter },
        scheduleRefresh
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'shifts', filter: branchFilter },
        scheduleRefresh
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'shift_handover', filter: branchFilter },
        scheduleRefresh
      )
      .subscribe();

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      supabase.removeChannel(channel);
    };
  }, [loadSummary, selectedBranchId]);

  const totals = useMemo(() => {
    const rows = summary?.branches || [];
    return rows.reduce(
      (acc, r) => ({
        txCount: acc.txCount + r.brilink_tx_count,
        txNominal: acc.txNominal + r.brilink_nominal,
        brilinkNetFee: acc.brilinkNetFee + r.brilink_net_fee,
        feeSourcesOp: acc.feeSourcesOp + r.fee_sources_operating,
        accSales: acc.accSales + r.accessories_sales,
        accGp: acc.accGp + r.accessories_gross_profit,
        bevSales: acc.bevSales + r.beverage_sales,
        bevGp: acc.bevGp + r.beverage_gross_profit,
        otherGp: acc.otherGp + r.other_gross_profit,
        expenses: acc.expenses + r.operational_expenses,
        grossIncome: acc.grossIncome + r.total_gross_operating_income,
        netProfit: acc.netProfit + r.estimated_net_profit,
        stockValue: acc.stockValue + r.stock_value,
        totalBranchBalance: acc.totalBranchBalance + r.latest_total_balance,
      }),
      {
        txCount: 0,
        txNominal: 0,
        brilinkNetFee: 0,
        feeSourcesOp: 0,
        accSales: 0,
        accGp: 0,
        bevSales: 0,
        bevGp: 0,
        otherGp: 0,
        expenses: 0,
        grossIncome: 0,
        netProfit: 0,
        stockValue: 0,
        totalBranchBalance: 0,
      }
    );
  }, [summary]);

  const brilinkGrossFee = totals.brilinkNetFee + totals.feeSourcesOp;
  const brilinkNetProfit = brilinkGrossFee - totals.expenses;
  const storeProfit = totals.accGp + totals.bevGp + totals.otherGp;
  const storeSales = totals.accSales + totals.bevSales;

  const feeSources = summary?.fee_sources || [];
  const totalFeeSources = feeSources.reduce((s, f) => s + f.total_amount, 0);

  const chartData = (summary?.branches || []).map((b) => ({
    name: b.branch_code,
    FeeBRILink: b.brilink_net_fee + b.fee_sources_operating,
    LabaProduk: b.accessories_gross_profit + b.beverage_gross_profit + b.other_gross_profit,
    Pengeluaran: b.operational_expenses,
  }));

  return (
    <AdminLayout title="Dashboard Konsolidasi 8 Cabang">
      <div className="space-y-6">
        {/* Clean Filter Bar */}
        <div className="fintech-card flex flex-wrap items-center gap-3 p-4">
          <div className="flex rounded-xl bg-[#F3F6FA] p-1 text-xs font-bold">
            {[
              { id: 'today', label: 'Hari Ini' },
              { id: 'month', label: 'Bulanan' },
              { id: 'custom', label: 'Rentang' },
            ].map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setMode(m.id as typeof mode)}
                className={`rounded-lg px-3.5 py-1.5 transition ${
                  mode === m.id
                    ? 'bg-[#102A56] text-white shadow-sm'
                    : 'text-slate-600 hover:text-[#102A56]'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {mode === 'month' && (
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-[#102A56]"
            />
          )}

          {mode === 'custom' && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-[#102A56]"
              />
              <span className="text-xs font-medium text-slate-500">s/d</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-[#102A56]"
              />
            </div>
          )}

          <select
            value={selectedBranchId}
            onChange={(e) => setSelectedBranchId(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-sm font-semibold text-[#102A56]"
          >
            <option value="ALL">Semua Cabang (8 Cabang)</option>
            {branchesList.map((b) => (
              <option key={b.id} value={b.id}>
                {b.code} — {b.name}
              </option>
            ))}
          </select>

          <div className="ml-auto flex items-center gap-2">
            {responseMs !== null && (
              <span className="rounded-lg bg-[#16A34A]/10 px-2.5 py-1 text-[11px] font-bold tabular-nums text-[#16A34A]">
                API {responseMs} ms
              </span>
            )}
            <button
              type="button"
              onClick={loadSummary}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-bold text-[#102A56] hover:bg-[#F3F6FA]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Segarkan
            </button>
          </div>
        </div>

        {/* Executive Primary Financial Highlights (Prominent Tabular Figures) */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="rounded-2xl bg-[#102A56] p-6 text-white shadow-[0_4px_16px_rgba(16,42,86,0.14)]">
            <div className="flex items-center justify-between text-xs font-semibold text-blue-200">
              <span>LABA BERSIH BRILINK</span>
              <TrendingUp className="h-4 w-4 text-emerald-300" />
            </div>
            <div className="mt-2.5 text-3xl font-extrabold tracking-tight tabular-nums text-white">
              {formatIDR(brilinkNetProfit)}
            </div>
            <div className="mt-2 flex items-center justify-between border-t border-white/10 pt-2.5 text-xs text-blue-100/90">
              <span>Fee BRILink: {formatIDR(brilinkGrossFee)}</span>
              <span className="text-red-200">Biaya: -{formatIDR(totals.expenses)}</span>
            </div>
          </div>

          <div className="fintech-card p-6">
            <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-500">
              <span>Laba Toko (Produk)</span>
              <span className="rounded-lg bg-[#16A34A]/10 p-1.5 text-[#16A34A]">
                <ShoppingBag className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-2.5 text-3xl font-extrabold tracking-tight tabular-nums text-[#16A34A]">
              {formatIDR(storeProfit)}
            </div>
            <div className="mt-2 text-xs text-slate-500">
              Omzet Toko: <strong className="tabular-nums text-[#102A56]">{formatIDR(storeSales)}</strong> •{' '}
              <span className="font-semibold text-emerald-700">Terpisah dari BRILink</span>
            </div>
          </div>

          <div className="fintech-card p-6">
            <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-500">
              <span>Total Saldo Seluruh Cabang</span>
              <span className="rounded-lg bg-[#102A56]/10 p-1.5 text-[#102A56]">
                <Banknote className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-2.5 text-3xl font-extrabold tracking-tight tabular-nums text-[#102A56]">
              {formatIDR(totals.totalBranchBalance)}
            </div>
            <div className="mt-2 text-xs text-slate-500">
              Nilai Aset Persediaan Stok:{' '}
              <strong className="tabular-nums text-[#102A56]">{formatIDR(totals.stockValue)}</strong>
            </div>
          </div>
        </div>

        {/* Secondary KPI Row */}
        <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-5">
          {[
            {
              label: 'Transaksi BRILink',
              value: formatNumber(totals.txCount),
              sub: `Nominal ${formatIDR(totals.txNominal)}`,
              icon: ArrowLeftRight,
              valColor: 'text-[#102A56]',
              iconBg: 'bg-[#2563EB]/10 text-[#2563EB]',
            },
            {
              label: 'Penjualan Aksesoris',
              value: formatIDR(totals.accSales),
              sub: `Laba Kotor ${formatIDR(totals.accGp)}`,
              icon: ShoppingBag,
              valColor: 'text-[#16A34A]',
              iconBg: 'bg-[#16A34A]/10 text-[#16A34A]',
            },
            {
              label: 'Penjualan Minuman',
              value: formatIDR(totals.bevSales),
              sub: `Laba Kotor ${formatIDR(totals.bevGp)}`,
              icon: CupSoda,
              valColor: 'text-[#16A34A]',
              iconBg: 'bg-[#16A34A]/10 text-[#16A34A]',
            },
            {
              label: 'Biaya Operasional',
              value: formatIDR(totals.expenses),
              sub: 'Di luar kulakan stok',
              icon: Receipt,
              valColor: 'text-[#DC2626]',
              iconBg: 'bg-[#DC2626]/10 text-[#DC2626]',
            },
            {
              label: 'Aset Persediaan',
              value: formatIDR(totals.stockValue),
              sub: 'Weighted Avg Cost',
              icon: Boxes,
              valColor: 'text-[#102A56]',
              iconBg: 'bg-[#F59E0B]/15 text-amber-700',
            },
          ].map((k) => {
            const Icon = k.icon;
            return (
              <div key={k.label} className="fintech-card p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-500">{k.label}</span>
                  <span className={`rounded-lg p-1.5 ${k.iconBg}`}>
                    <Icon className="h-4 w-4" />
                  </span>
                </div>
                <div className={`mt-2 text-xl font-extrabold tabular-nums ${k.valColor}`}>
                  {k.value}
                </div>
                <div className="mt-1 truncate text-[11px] font-medium text-slate-500">{k.sub}</div>
              </div>
            );
          })}
        </div>

        {/* Independent Fee Sources + Restrained Fintech Chart */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <div className="fintech-card p-5">
            <h2 className="mb-3.5 text-sm font-extrabold text-[#102A56]">
              Akumulasi Fee per Sumber (Terpisah)
            </h2>
            <div className="space-y-2.5 text-sm">
              {feeSources.map((fs) => (
                <div
                  key={fs.fee_source_id}
                  className="flex items-center justify-between border-b border-slate-100 pb-2.5"
                >
                  <div>
                    <div className="font-semibold text-[#102A56]">{fs.name}</div>
                    <div className="text-[11px] text-slate-400">{fs.financial_classification}</div>
                  </div>
                  <span className="text-base font-bold tabular-nums text-[#102A56]">
                    {formatIDR(fs.total_amount)}
                  </span>
                </div>
              ))}
              <div className="flex items-center justify-between rounded-xl bg-[#102A56] px-3.5 py-3 text-xs font-bold text-white">
                <span>Total Akumulasi Sumber Fee</span>
                <span className="text-sm tabular-nums">{formatIDR(totalFeeSources)}</span>
              </div>
            </div>
          </div>

          <div className="fintech-card p-5 lg:col-span-2">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-extrabold text-[#102A56]">
                Perbandingan Kinerja Keuangan 8 Cabang
              </h2>
              <span className="text-xs text-slate-400">Dalam Rupiah (IDR)</span>
            </div>
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#475569' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    formatter={(val) => formatIDR(Number(val))}
                    contentStyle={{
                      borderRadius: '12px',
                      border: '1px solid #E2E8F0',
                      boxShadow: '0 4px 12px rgba(16,42,86,0.08)',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar dataKey="FeeBRILink" name="Fee BRILink" fill="#102A56" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="LabaProduk" name="Laba Produk" fill="#16A34A" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="Pengeluaran" name="Biaya Operasional" fill="#DC2626" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>

        {/* 8-Branch Overview — Desktop Table + Mobile Cards */}
        <div className="fintech-card overflow-hidden">
          <div className="border-b border-slate-200 px-5 py-4">
            <h2 className="text-sm font-extrabold text-[#102A56]">
              Ringkasan Kinerja Cabang 1 — Cabang 8
            </h2>
          </div>

          {/* Mobile Card List (no horizontal scroll on phone) */}
          <div className="divide-y divide-slate-100 md:hidden">
            {(summary?.branches || []).map((b) => (
              <div key={b.branch_id} className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-extrabold text-[#102A56]">{b.branch_name}</div>
                    <div className="text-xs text-slate-500">
                      {b.branch_code} • {formatNumber(b.brilink_tx_count)} transaksi
                    </div>
                  </div>
                  {b.active_shift_status ? (
                    <StatusBadge status={b.active_shift_status} />
                  ) : (
                    <span className="text-xs text-slate-400">Belum buka</span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2.5 rounded-xl bg-[#F3F6FA] p-3 text-xs">
                  <div>
                    <div className="text-slate-500">Laba BRILink</div>
                    <div
                      className={`text-sm font-extrabold tabular-nums ${
                        b.brilink_net_fee + b.fee_sources_operating - b.operational_expenses >= 0
                          ? 'text-[#2563EB]'
                          : 'text-[#DC2626]'
                      }`}
                    >
                      {formatIDR(b.brilink_net_fee + b.fee_sources_operating - b.operational_expenses)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Laba Toko</div>
                    <div className="text-sm font-extrabold tabular-nums text-[#16A34A]">
                      {formatIDR(b.accessories_gross_profit + b.beverage_gross_profit + b.other_gross_profit)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Saldo Terakhir</div>
                    <div className="font-bold tabular-nums text-[#102A56]">
                      {formatIDR(b.latest_total_balance)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Biaya Operasional</div>
                    <div className="font-bold tabular-nums text-[#DC2626]">
                      {formatIDR(b.operational_expenses)}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop Table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[920px] text-left text-xs">
              <thead className="bg-[#F3F6FA] text-slate-600">
                <tr>
                  <th className="px-5 py-3.5 font-bold">Cabang</th>
                  <th className="px-3 py-3.5 text-right font-bold">Trx BRILink</th>
                  <th className="px-3 py-3.5 text-right font-bold">Fee BRILink</th>
                  <th className="px-3 py-3.5 text-right font-bold">Biaya Ops</th>
                  <th className="px-3 py-3.5 text-right font-bold">Laba BRILink</th>
                  <th className="px-3 py-3.5 text-right font-bold">Laba Toko</th>
                  <th className="px-3 py-3.5 text-right font-bold">Saldo Terakhir</th>
                  <th className="px-3 py-3.5 text-right font-bold">Nilai Stok</th>
                  <th className="px-4 py-3.5 font-bold">Shift / Handover</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(summary?.branches || []).map((b) => {
                  const branchBrilinkProfit =
                    b.brilink_net_fee + b.fee_sources_operating - b.operational_expenses;
                  const branchStoreProfit =
                    b.accessories_gross_profit + b.beverage_gross_profit + b.other_gross_profit;
                  return (
                  <tr key={b.branch_id} className="transition hover:bg-[#F3F6FA]/60">
                    <td className="px-5 py-3.5">
                      <div className="text-sm font-bold text-[#102A56]">{b.branch_name}</div>
                      <div className="text-[11px] text-slate-500">{b.branch_code}</div>
                    </td>
                    <td className="px-3 py-3.5 text-right text-sm font-bold tabular-nums text-[#102A56]">
                      {formatNumber(b.brilink_tx_count)}
                    </td>
                    <td className="px-3 py-3.5 text-right text-sm font-bold tabular-nums text-[#2563EB]">
                      {formatIDR(b.brilink_net_fee + b.fee_sources_operating)}
                    </td>
                    <td className="px-3 py-3.5 text-right text-sm font-semibold tabular-nums text-[#DC2626]">
                      {formatIDR(b.operational_expenses)}
                    </td>
                    <td
                      className={`px-3 py-3.5 text-right text-sm font-extrabold tabular-nums ${
                        branchBrilinkProfit >= 0 ? 'text-[#2563EB]' : 'text-[#DC2626]'
                      }`}
                    >
                      {formatIDR(branchBrilinkProfit)}
                    </td>
                    <td className="px-3 py-3.5 text-right text-sm font-extrabold tabular-nums text-[#16A34A]">
                      {formatIDR(branchStoreProfit)}
                    </td>
                    <td className="px-3 py-3.5 text-right text-sm font-bold tabular-nums text-[#102A56]">
                      {formatIDR(b.latest_total_balance)}
                    </td>
                    <td className="px-3 py-3.5 text-right tabular-nums">
                      <div className="font-semibold text-[#102A56]">{formatIDR(b.stock_value)}</div>
                      {b.low_stock_count > 0 && (
                        <span className="text-[11px] font-bold text-[#F59E0B]">
                          {b.low_stock_count} stok tipis
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex flex-col items-start gap-1">
                        {b.active_shift_status ? (
                          <StatusBadge status={b.active_shift_status} />
                        ) : (
                          <span className="text-slate-400">Belum buka</span>
                        )}
                        {b.active_shift_type && (
                          <span className="text-[11px] text-slate-500">
                            Shift Aktif
                          </span>
                        )}
                        {b.pending_handovers > 0 && (
                          <span className="rounded-md bg-[#F59E0B]/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                            {b.pending_handovers} serah terima pending
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </AdminLayout>
  );
}
