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
  X,
  Users,
  Eye,
  EyeOff,
  ShieldCheck,
} from 'lucide-react';
import { AdminLayout } from '../../components/AdminLayout';
import { CurrencyInput } from '../../components/CurrencyInput';
import { StatusBadge } from '../../components/StatusBadge';
import { supabase } from '../../lib/supabase';
import {
  formatIDR,
  formatNumber,
  formatDateID,
  formatDateTimeID,
  jakartaTodayISO,
  jakartaCurrentMonth,
  getMonthDateRange,
} from '../../lib/format';
import type { Branch, BranchFinancialSummary, FinancialSummaryResponse } from '../../types/database';

export function AdminDashboardPage() {
  const [mode, setMode] = useState<'today' | 'month' | 'custom'>('today');
  const [selectedMonth, setSelectedMonth] = useState(jakartaCurrentMonth());
  const [startDate, setStartDate] = useState(jakartaTodayISO());
  const [endDate, setEndDate] = useState(jakartaTodayISO());
  const [selectedBranchId, setSelectedBranchId] = useState<string>('ALL');
  const [branchesList, setBranchesList] = useState<Branch[]>([]);
  const [summary, setSummary] = useState<FinancialSummaryResponse | null>(null);
  const [surplusByBranch, setSurplusByBranch] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [responseMs, setResponseMs] = useState<number | null>(null);
  const [branchDetailTarget, setBranchDetailTarget] = useState<BranchFinancialSummary | null>(null);
  const [branchDetailLoading, setBranchDetailLoading] = useState(false);
  const [branchAdminRows, setBranchAdminRows] = useState<
    Array<{
      employee_id: string;
      full_name: string;
      username: string;
      tx_count: number;
      total_nominal: number;
      total_fee: number;
      surplus_shortage: number;
    }>
  >([]);
  const [branchFeeBriTotal, setBranchFeeBriTotal] = useState(0);
  const [branchOpenAdjustments, setBranchOpenAdjustments] = useState<
    Array<{
      id: string;
      adjustment_date: string;
      adjustment_type: 'SURPLUS' | 'MINUS';
      status: 'OPEN' | 'RESOLVED';
      amount: number;
      remaining: number;
      remark: string;
      resolution_notes?: string;
      resolved_at?: string | null;
      employee_name: string;
      settlements: Array<{
        id: string;
        notes: string;
        balance_effect: number;
        settled_at: string;
        employee_name: string;
      }>;
    }>
  >([]);
  const [elimTargetId, setElimTargetId] = useState<string | null>(null);
  const [elimMode, setElimMode] = useState<'ADMIN' | 'BALANCE'>('ADMIN');
  const [elimAmount, setElimAmount] = useState(0);
  const [elimNotes, setElimNotes] = useState('');
  const [elimPassword, setElimPassword] = useState('');
  const [showElimPassword, setShowElimPassword] = useState(false);
  const [elimSubmitting, setElimSubmitting] = useState(false);
  const [elimError, setElimError] = useState<string | null>(null);
  const [branchExpenseRows, setBranchExpenseRows] = useState<
    Array<{
      id: string;
      expense_date: string;
      description: string;
      amount: number;
      category_name: string;
      employee_name: string;
    }>
  >([]);
  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [expenseModalLoading, setExpenseModalLoading] = useState(false);
  const [expenseModalRows, setExpenseModalRows] = useState<
    Array<{
      id: string;
      expense_date: string;
      description: string;
      amount: number;
      branch_name: string;
      category_name: string;
      employee_name: string;
    }>
  >([]);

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
    let caQuery = supabase
      .from('cash_adjustments')
      .select('branch_id, adjustment_type, amount, settled_amount')
      .eq('status', 'OPEN')
      .gte('adjustment_date', effectiveRange.start)
      .lte('adjustment_date', effectiveRange.end);
    if (selectedBranchId !== 'ALL') {
      caQuery = caQuery.eq('branch_id', selectedBranchId);
    }
    const [{ data }, { data: caData }] = await Promise.all([
      supabase.rpc('rpc_get_financial_summary', {
        p_start_date: effectiveRange.start,
        p_end_date: effectiveRange.end,
        p_branch_id: selectedBranchId === 'ALL' ? null : selectedBranchId,
      }),
      caQuery,
    ]);
    setResponseMs(Math.round(performance.now() - t0));
    if (data) setSummary(data as FinancialSummaryResponse);
    const sMap: Record<string, number> = {};
    for (const row of (caData as Array<{
      branch_id: string;
      adjustment_type: 'SURPLUS' | 'MINUS';
      amount: number;
      settled_amount: number;
    }>) || []) {
      const rem = Math.max(0, Number(row.amount || 0) - Number(row.settled_amount || 0));
      const signed = row.adjustment_type === 'SURPLUS' ? rem : -rem;
      sMap[row.branch_id] = (sMap[row.branch_id] || 0) + signed;
    }
    setSurplusByBranch(sMap);
    setLoading(false);
  }, [effectiveRange.start, effectiveRange.end, selectedBranchId]);

  const openBranchDetail = async (b: BranchFinancialSummary) => {
    setBranchDetailTarget(b);
    setBranchDetailLoading(true);
    setBranchAdminRows([]);
    setBranchFeeBriTotal(0);
    setBranchOpenAdjustments([]);
    setBranchExpenseRows([]);
    setElimTargetId(null);
    setElimError(null);
    setElimPassword('');

    const [{ data: txData }, { data: caOpenData }, { data: frData }, { data: expData }] = await Promise.all([
      supabase
        .from('brilink_transactions')
        .select('employee_id, nominal, net_fee, status, employee:user_profiles(full_name, username)')
        .eq('branch_id', b.branch_id)
        .gte('transaction_date', effectiveRange.start)
        .lte('transaction_date', effectiveRange.end),
      supabase
        .from('cash_adjustments')
        .select('id, employee_id, adjustment_date, adjustment_type, status, amount, settled_amount, remark, resolution_notes, resolved_at, employee:user_profiles!cash_adjustments_employee_id_fkey(full_name, username)')
        .eq('branch_id', b.branch_id)
        .gte('adjustment_date', effectiveRange.start)
        .lte('adjustment_date', effectiveRange.end)
        .order('created_at', { ascending: false }),
      supabase
        .from('fee_records')
        .select('amount, fee_source:fee_sources(code)')
        .eq('branch_id', b.branch_id)
        .gte('record_date', effectiveRange.start)
        .lte('record_date', effectiveRange.end),
      supabase
        .from('expenses')
        .select('id, expense_date, description, amount, category:expense_categories(name), employee:user_profiles(full_name)')
        .eq('branch_id', b.branch_id)
        .gte('expense_date', effectiveRange.start)
        .lte('expense_date', effectiveRange.end)
        .order('expense_date', { ascending: false })
        .order('created_at', { ascending: false }),
    ]);

    const adminMap = new Map<
      string,
      {
        employee_id: string;
        full_name: string;
        username: string;
        tx_count: number;
        total_nominal: number;
        total_fee: number;
        surplus_shortage: number;
      }
    >();

    for (const tx of (txData as unknown as Array<{
      employee_id: string;
      nominal: number;
      net_fee: number;
      status: string;
      employee?: { full_name: string; username: string } | null;
    }>) || []) {
      if (tx.status !== 'SUCCESS' && tx.status !== 'REVERSAL') continue;
      const row = adminMap.get(tx.employee_id) || {
        employee_id: tx.employee_id,
        full_name: tx.employee?.full_name || 'Admin',
        username: tx.employee?.username || '-',
        tx_count: 0,
        total_nominal: 0,
        total_fee: 0,
        surplus_shortage: 0,
      };
      row.tx_count += tx.status === 'SUCCESS' ? 1 : -1;
      row.total_nominal += Number(tx.nominal || 0);
      row.total_fee += Number(tx.net_fee || 0);
      adminMap.set(tx.employee_id, row);
    }

    const adjRows = (caOpenData as unknown as Array<{
      id: string;
      employee_id: string;
      adjustment_date: string;
      adjustment_type: 'SURPLUS' | 'MINUS';
      status: 'OPEN' | 'RESOLVED';
      amount: number;
      settled_amount: number;
      remark: string;
      resolution_notes?: string | null;
      resolved_at?: string | null;
      employee?: { full_name: string; username: string } | null;
    }>) || [];
    const adjIds = adjRows.map((a) => a.id).filter(Boolean);
    const settlementsByAdj = new Map<
      string,
      Array<{
        id: string;
        notes: string;
        balance_effect: number;
        settled_at: string;
        employee_name: string;
      }>
    >();
    if (adjIds.length > 0) {
      const { data: stRows } = await supabase
        .from('cash_adjustment_settlements')
        .select('id, adjustment_id, notes, balance_effect, settled_at, employee:user_profiles(full_name)')
        .in('adjustment_id', adjIds)
        .order('settled_at', { ascending: true });
      for (const st of (stRows as unknown as Array<{
        id: string;
        adjustment_id: string;
        notes: string;
        balance_effect: number;
        settled_at: string;
        employee?: { full_name: string } | null;
      }>) || []) {
        const list = settlementsByAdj.get(st.adjustment_id) || [];
        list.push({
          id: st.id,
          notes: st.notes || '-',
          balance_effect: Number(st.balance_effect || 0),
          settled_at: st.settled_at,
          employee_name: st.employee?.full_name || 'Admin',
        });
        settlementsByAdj.set(st.adjustment_id, list);
      }
    }

    const openAdjList: Array<{
      id: string;
      adjustment_date: string;
      adjustment_type: 'SURPLUS' | 'MINUS';
      status: 'OPEN' | 'RESOLVED';
      amount: number;
      remaining: number;
      remark: string;
      resolution_notes?: string;
      resolved_at?: string | null;
      employee_name: string;
      settlements: Array<{
        id: string;
        notes: string;
        balance_effect: number;
        settled_at: string;
        employee_name: string;
      }>;
    }> = [];

    for (const ca of adjRows) {
      const rem = Math.max(0, Number(ca.amount || 0) - Number(ca.settled_amount || 0));
      const signed = ca.adjustment_type === 'SURPLUS' ? rem : -rem;
      const initialSigned = ca.adjustment_type === 'SURPLUS' ? Number(ca.amount || 0) : -Number(ca.amount || 0);
      openAdjList.push({
        id: ca.id,
        adjustment_date: ca.adjustment_date,
        adjustment_type: ca.adjustment_type,
        status: ca.status,
        amount: initialSigned,
        remaining: signed,
        remark: ca.remark || '-',
        resolution_notes: ca.resolution_notes || '',
        resolved_at: ca.resolved_at || null,
        employee_name: ca.employee?.full_name || 'Admin',
        settlements: settlementsByAdj.get(ca.id) || [],
      });
      if (ca.status === 'OPEN' && signed !== 0) {
        const row = adminMap.get(ca.employee_id);
        if (row) {
          row.surplus_shortage += signed;
        }
      }
    }

    const briSum = ((frData as unknown as Array<{ amount: number; fee_source?: { code: string } | null }>) || [])
      .filter((r) => r.fee_source?.code === 'FEE_BRI')
      .reduce((s, r) => s + Number(r.amount || 0), 0);

    setBranchAdminRows(Array.from(adminMap.values()).sort((a, b2) => b2.total_fee - a.total_fee));
    setBranchOpenAdjustments(openAdjList);
    setBranchFeeBriTotal(briSum);
    setBranchExpenseRows(
      ((expData as unknown as Array<{
        id: string;
        expense_date: string;
        description: string;
        amount: number;
        category?: { name: string } | null;
        employee?: { full_name: string } | null;
      }>) || []).map((ex) => ({
        id: ex.id,
        expense_date: ex.expense_date,
        description: ex.description,
        amount: Number(ex.amount || 0),
        category_name: ex.category?.name || 'Operasional',
        employee_name: ex.employee?.full_name || '-',
      }))
    );
    setBranchDetailLoading(false);
  };

  const openExpenseBreakdown = async () => {
    setExpenseModalOpen(true);
    setExpenseModalLoading(true);
    setExpenseModalRows([]);
    let q = supabase
      .from('expenses')
      .select('id, expense_date, description, amount, branch:branches(name), category:expense_categories(name), employee:user_profiles(full_name)')
      .gte('expense_date', effectiveRange.start)
      .lte('expense_date', effectiveRange.end)
      .order('expense_date', { ascending: false })
      .order('created_at', { ascending: false });
    if (selectedBranchId !== 'ALL') {
      q = q.eq('branch_id', selectedBranchId);
    }
    const { data } = await q;
    setExpenseModalRows(
      ((data as unknown as Array<{
        id: string;
        expense_date: string;
        description: string;
        amount: number;
        branch?: { name: string } | null;
        category?: { name: string } | null;
        employee?: { full_name: string } | null;
      }>) || []).map((ex) => ({
        id: ex.id,
        expense_date: ex.expense_date,
        description: ex.description,
        amount: Number(ex.amount || 0),
        branch_name: ex.branch?.name || '-',
        category_name: ex.category?.name || 'Operasional',
        employee_name: ex.employee?.full_name || '-',
      }))
    );
    setExpenseModalLoading(false);
  };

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
              sub: 'Klik untuk lihat rincian',
              icon: Receipt,
              valColor: 'text-[#DC2626]',
              iconBg: 'bg-[#DC2626]/10 text-[#DC2626]',
              onClick: openExpenseBreakdown,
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
              <div
                key={k.label}
                onClick={k.onClick}
                className={`fintech-card p-4 ${k.onClick ? 'cursor-pointer transition hover:ring-2 hover:ring-red-200' : ''}`}
              >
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
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
            <h2 className="text-sm font-extrabold text-[#102A56]">
              Ringkasan Kinerja Cabang 1 — Cabang 8
            </h2>
            <span className="text-[11px] font-medium text-slate-500">
              Ketuk / klik cabang untuk lihat detail cabang &amp; per admin
            </span>
          </div>

          {/* Mobile Card List (no horizontal scroll on phone) */}
          <div className="divide-y divide-slate-100 md:hidden">
            {(summary?.branches || []).map((b) => {
              const branchSurplus = surplusByBranch[b.branch_id] || 0;
              return (
              <div
                key={b.branch_id}
                onClick={() => openBranchDetail(b)}
                className="cursor-pointer space-y-3 p-4 transition active:bg-slate-50"
              >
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
                  <div className="col-span-2 flex items-center justify-between border-t border-slate-200/80 pt-2">
                    <span className="text-slate-500">Surplus / Minus</span>
                    <span
                      className={`font-extrabold tabular-nums ${
                        branchSurplus > 0
                          ? 'text-emerald-700'
                          : branchSurplus < 0
                            ? 'text-red-600'
                            : 'text-slate-500'
                      }`}
                    >
                      {branchSurplus > 0 ? '+' : ''}
                      {formatIDR(branchSurplus)}
                    </span>
                  </div>
                </div>
              </div>
              );
            })}
          </div>

          {/* Desktop Table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[980px] text-left text-xs">
              <thead className="bg-[#F3F6FA] text-slate-600">
                <tr>
                  <th className="px-5 py-3.5 font-bold">Cabang</th>
                  <th className="px-3 py-3.5 text-right font-bold">Trx BRILink</th>
                  <th className="px-3 py-3.5 text-right font-bold">Fee BRILink</th>
                  <th className="px-3 py-3.5 text-right font-bold">Biaya Ops</th>
                  <th className="px-3 py-3.5 text-right font-bold">Laba BRILink</th>
                  <th className="px-3 py-3.5 text-right font-bold">Laba Toko</th>
                  <th className="px-3 py-3.5 text-right font-bold">Saldo Terakhir</th>
                  <th className="px-3 py-3.5 text-right font-bold">Surplus / Minus</th>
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
                  const branchSurplus = surplusByBranch[b.branch_id] || 0;
                  return (
                  <tr
                    key={b.branch_id}
                    onClick={() => openBranchDetail(b)}
                    className="cursor-pointer transition hover:bg-[#F3F6FA]/80"
                  >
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
                    <td
                      className={`px-3 py-3.5 text-right text-sm font-bold tabular-nums ${
                        branchSurplus > 0
                          ? 'text-emerald-700'
                          : branchSurplus < 0
                            ? 'text-red-600'
                            : 'text-slate-400'
                      }`}
                    >
                      {branchSurplus > 0 ? '+' : ''}
                      {formatIDR(branchSurplus)}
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

      {/* Modal Detail Cabang & Per Admin */}
      {branchDetailTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-[#102A56]">
                  Detail Cabang — {branchDetailTarget.branch_name} ({branchDetailTarget.branch_code})
                </h3>
                <p className="text-xs text-slate-500">
                  Periode:{' '}
                  {effectiveRange.start === effectiveRange.end
                    ? effectiveRange.start
                    : `${effectiveRange.start} s/d ${effectiveRange.end}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBranchDetailTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Tutup"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {(() => {
              const b = branchDetailTarget;
              const bBrilinkProfit = b.brilink_net_fee + b.fee_sources_operating - b.operational_expenses;
              const bStoreProfit = b.accessories_gross_profit + b.beverage_gross_profit + b.other_gross_profit;
              const bSurplus = surplusByBranch[b.branch_id] || 0;
              return (
                <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs sm:grid-cols-4">
                  <div>
                    <div className="text-slate-500">Trx BRILink</div>
                    <div className="text-sm font-extrabold tabular-nums text-[#102A56]">
                      {formatNumber(b.brilink_tx_count)} trx
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Fee BRILink</div>
                    <div className="text-sm font-extrabold tabular-nums text-[#2563EB]">
                      {formatIDR(b.brilink_net_fee + b.fee_sources_operating)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Laba BRILink</div>
                    <div className={`text-sm font-extrabold tabular-nums ${bBrilinkProfit >= 0 ? 'text-[#2563EB]' : 'text-red-600'}`}>
                      {formatIDR(bBrilinkProfit)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Laba Toko</div>
                    <div className="text-sm font-extrabold tabular-nums text-[#16A34A]">
                      {formatIDR(bStoreProfit)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Biaya Ops</div>
                    <div className="font-bold tabular-nums text-red-600">{formatIDR(b.operational_expenses)}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Fee BRI</div>
                    <div className="font-bold tabular-nums text-[#2563EB]">
                      {branchDetailLoading ? '...' : formatIDR(branchFeeBriTotal)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Saldo Terakhir</div>
                    <div className="font-bold tabular-nums text-[#102A56]">{formatIDR(b.latest_total_balance)}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Surplus / Minus</div>
                    <div
                      className={`font-extrabold tabular-nums ${
                        bSurplus > 0 ? 'text-emerald-700' : bSurplus < 0 ? 'text-red-600' : 'text-slate-600'
                      }`}
                    >
                      {bSurplus > 0 ? '+' : ''}
                      {formatIDR(bSurplus)}
                    </div>
                  </div>
                </div>
              );
            })()}

            <div className="space-y-2">
              <h4 className="flex items-center gap-1.5 text-sm font-bold text-[#102A56]">
                <Users className="h-4 w-4 text-[#2563EB]" /> Rincian Per Admin Cabang
              </h4>
              {branchDetailLoading ? (
                <div className="rounded-xl border border-slate-200 py-8 text-center text-xs text-slate-500">
                  Memuat data per admin...
                </div>
              ) : branchAdminRows.length === 0 ? (
                <div className="rounded-xl border border-slate-200 py-8 text-center text-xs text-slate-500">
                  Belum ada transaksi admin pada periode ini.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                  {branchAdminRows.map((adm) => (
                    <div key={adm.employee_id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
                      <div>
                        <div className="text-sm font-bold text-[#102A56]">{adm.full_name}</div>
                        <div className="text-slate-500">
                          @{adm.username} • {formatNumber(adm.tx_count)} trx • Nominal {formatIDR(adm.total_nominal)}
                        </div>
                      </div>
                      <div className="text-right tabular-nums">
                        <div className="text-sm font-extrabold text-[#16A34A]">
                          +{formatIDR(adm.total_fee)}
                        </div>
                        {adm.surplus_shortage !== 0 && (
                          <div
                            className={`text-[11px] font-bold ${
                              adm.surplus_shortage > 0 ? 'text-emerald-700' : 'text-red-600'
                            }`}
                          >
                            {adm.surplus_shortage > 0 ? 'Surplus +' : 'Minus '}
                            {formatIDR(adm.surplus_shortage)}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {branchOpenAdjustments.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-sm font-bold text-[#102A56]">
                  Rincian Surplus / Minus &amp; Penyelesaian ({branchOpenAdjustments.length})
                </h4>
                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-slate-50">
                  {branchOpenAdjustments.map((adj) => (
                    <div key={adj.id} className="space-y-2 px-4 py-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                adj.status === 'OPEN'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-emerald-100 text-emerald-700'
                              }`}
                            >
                              {adj.status === 'OPEN' ? 'Aktif' : 'Selesai'}
                            </span>
                            <span className="font-bold text-slate-900">{adj.remark}</span>
                          </div>
                          <div className="mt-0.5 text-slate-500">
                            {formatDateID(adj.adjustment_date)} • oleh {adj.employee_name} • Awal:{' '}
                            {adj.amount > 0 ? '+' : ''}
                            {formatIDR(adj.amount)}
                          </div>
                        </div>
                        <div className="flex items-center gap-2.5 text-right tabular-nums">
                          <div
                            className={`text-sm font-extrabold ${
                              adj.remaining > 0
                                ? 'text-emerald-700'
                                : adj.remaining < 0
                                  ? 'text-red-600'
                                  : 'text-slate-500'
                            }`}
                          >
                            {adj.status === 'OPEN'
                              ? `Sisa ${adj.remaining > 0 ? '+' : ''}${formatIDR(adj.remaining)}`
                              : 'Rp0 (Lunas)'}
                          </div>
                          {adj.status === 'OPEN' && elimTargetId !== adj.id && (
                            <button
                              type="button"
                              onClick={() => {
                                setElimTargetId(adj.id);
                                setElimMode('ADMIN');
                                setElimAmount(Math.abs(adj.remaining));
                                setElimNotes('');
                                setElimPassword('');
                                setShowElimPassword(false);
                                setElimError(null);
                              }}
                              className="rounded-lg bg-[#102A56] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#1e3a8a]"
                            >
                              Eliminasi
                            </button>
                          )}
                        </div>
                      </div>
                      {elimTargetId === adj.id && (
                        <div className="space-y-2.5 rounded-xl border border-slate-300 bg-white p-3">
                          <div className="flex items-center gap-1.5 text-xs font-bold text-[#102A56]">
                            <ShieldCheck className="h-4 w-4 text-blue-600" />
                            Konfirmasi Eliminasi Super Admin
                          </div>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <label
                              className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2 text-[11px] ${
                                elimMode === 'ADMIN'
                                  ? 'border-blue-600 bg-blue-50/70'
                                  : 'border-slate-200 bg-slate-50'
                              }`}
                            >
                              <input
                                type="radio"
                                name={`elim-mode-${adj.id}`}
                                checked={elimMode === 'ADMIN'}
                                onChange={() => setElimMode('ADMIN')}
                                className="mt-0.5"
                              />
                              <span>
                                <strong className="block text-slate-900">Eliminasi Administratif</strong>
                                <span className="text-slate-500">Tutup selisih tanpa ubah saldo shift</span>
                              </span>
                            </label>
                            <label
                              className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2 text-[11px] ${
                                elimMode === 'BALANCE'
                                  ? 'border-blue-600 bg-blue-50/70'
                                  : 'border-slate-200 bg-slate-50'
                              }`}
                            >
                              <input
                                type="radio"
                                name={`elim-mode-${adj.id}`}
                                checked={elimMode === 'BALANCE'}
                                onChange={() => setElimMode('BALANCE')}
                                className="mt-0.5"
                              />
                              <span>
                                <strong className="block text-slate-900">Sesuaikan Saldo Shift</strong>
                                <span className="text-slate-500">Dana ditarik / disetor ke laci shift</span>
                              </span>
                            </label>
                          </div>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 sm:items-end">
                            <div>
                              <CurrencyInput
                                label="Nominal"
                                value={elimAmount}
                                onChange={setElimAmount}
                              />
                            </div>
                            <div className="space-y-1.5 sm:col-span-2">
                              <label className="block text-sm font-semibold text-[#102A56]">
                                Catatan Super Admin <span className="text-[#DC2626]">*</span>
                              </label>
                              <input
                                type="text"
                                value={elimNotes}
                                onChange={(e) => setElimNotes(e.target.value)}
                                placeholder="Contoh: Dana sudah kembali ke saldo real, tutup administratif"
                                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-800 focus:border-blue-500 focus:outline-none"
                              />
                            </div>
                          </div>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
                            <div className="space-y-1.5">
                              <label className="block text-sm font-semibold text-[#102A56]">
                                Password Super Admin <span className="text-[#DC2626]">*</span>
                              </label>
                              <div className="relative">
                                <input
                                  type={showElimPassword ? 'text' : 'password'}
                                  value={elimPassword}
                                  onChange={(e) => setElimPassword(e.target.value)}
                                  placeholder="Masukkan password akun Super Admin..."
                                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 pr-10 text-sm text-slate-800 focus:border-blue-500 focus:outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={() => setShowElimPassword((v) => !v)}
                                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                                  aria-label={showElimPassword ? 'Sembunyikan password' : 'Lihat password'}
                                >
                                  {showElimPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                                </button>
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={elimSubmitting}
                                onClick={() => {
                                  setElimTargetId(null);
                                  setElimError(null);
                                  setElimPassword('');
                                }}
                                className="rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                              >
                                Batal
                              </button>
                              <button
                                type="button"
                                disabled={elimSubmitting}
                                onClick={async () => {
                                  if (!elimNotes.trim()) {
                                    setElimError('Catatan Super Admin wajib diisi.');
                                    return;
                                  }
                                  if (!elimPassword) {
                                    setElimError('Password Super Admin wajib diisi.');
                                    return;
                                  }
                                  if (elimAmount <= 0 || elimAmount > Math.abs(adj.remaining)) {
                                    setElimError(`Nominal harus antara Rp1 dan ${formatIDR(Math.abs(adj.remaining))}.`);
                                    return;
                                  }
                                  setElimSubmitting(true);
                                  setElimError(null);
                                  const { error: rpcErr } = await supabase.rpc('rpc_admin_eliminate_cash_adjustment', {
                                    p_adjustment_id: adj.id,
                                    p_mode: elimMode,
                                    p_settled_amount: elimAmount,
                                    p_notes: elimNotes.trim(),
                                    p_password: elimPassword,
                                  });
                                  setElimSubmitting(false);
                                  if (rpcErr) {
                                    setElimError(rpcErr.message);
                                    return;
                                  }
                                  setElimTargetId(null);
                                  setElimPassword('');
                                  setElimNotes('');
                                  await loadSummary();
                                  if (branchDetailTarget) {
                                    await openBranchDetail(branchDetailTarget);
                                  }
                                }}
                                className="rounded-xl bg-red-600 px-3.5 py-2.5 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-60"
                              >
                                {elimSubmitting ? 'Memproses...' : 'Konfirmasi Eliminasi'}
                              </button>
                            </div>
                          </div>
                          {elimError && (
                            <div className="rounded-lg bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                              {elimError}
                            </div>
                          )}
                        </div>
                      )}
                      {adj.settlements.length === 0 && adj.status === 'RESOLVED' && adj.resolution_notes && (
                        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px]">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <span className="font-semibold text-slate-700">Penyelesaian:</span>{' '}
                              {adj.resolution_notes}
                              {adj.resolved_at && (
                                <div className="text-[10px] text-slate-400">
                                  Super Admin • {formatDateTimeID(adj.resolved_at)}
                                </div>
                              )}
                            </div>
                            <span className="shrink-0 font-bold tabular-nums text-slate-500">
                              Efek Saldo: Rp0
                            </span>
                          </div>
                        </div>
                      )}
                      {adj.settlements.length > 0 && (
                        <div className="space-y-1 rounded-lg border border-slate-200 bg-white px-3 py-2">
                          {adj.settlements.map((st) => (
                            <div key={st.id} className="flex items-start justify-between gap-2 text-[11px]">
                              <div>
                                <span className="font-semibold text-slate-700">Penyelesaian:</span>{' '}
                                {st.notes}
                                <div className="text-[10px] text-slate-400">
                                  {st.employee_name} • {formatDateTimeID(st.settled_at)}
                                </div>
                              </div>
                              <span
                                className={`shrink-0 font-bold tabular-nums ${
                                  st.balance_effect >= 0 ? 'text-emerald-700' : 'text-red-600'
                                }`}
                              >
                                {st.balance_effect >= 0 ? '+' : ''}
                                {formatIDR(st.balance_effect)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {branchExpenseRows.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-sm font-bold text-[#102A56]">
                  Rincian Pengeluaran Operasional ({branchExpenseRows.length})
                </h4>
                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                  {branchExpenseRows.map((ex) => (
                    <div key={ex.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs">
                      <div>
                        <div className="font-bold text-slate-900">{ex.description}</div>
                        <div className="text-slate-500">
                          {formatDateID(ex.expense_date)} • {ex.category_name} • oleh {ex.employee_name}
                        </div>
                      </div>
                      <span className="font-extrabold tabular-nums text-red-600">
                        -{formatIDR(ex.amount)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setBranchDetailTarget(null)}
                className="rounded-xl bg-[#102A56] px-4 py-2 text-xs font-bold text-white hover:bg-[#193B75]"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Rincian Biaya Operasional */}
      {expenseModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-[#102A56]">
                  Rincian Biaya Operasional —{' '}
                  {selectedBranchId === 'ALL'
                    ? 'Semua Cabang'
                    : branchesList.find((b) => b.id === selectedBranchId)?.name || 'Cabang'}
                </h3>
                <p className="text-xs text-slate-500">
                  Periode:{' '}
                  {effectiveRange.start === effectiveRange.end
                    ? formatDateID(effectiveRange.start)
                    : `${formatDateID(effectiveRange.start)} s/d ${formatDateID(effectiveRange.end)}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExpenseModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Tutup"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {expenseModalLoading ? (
              <div className="rounded-xl border border-slate-200 py-8 text-center text-xs text-slate-500">
                Memuat rincian pengeluaran...
              </div>
            ) : expenseModalRows.length === 0 ? (
              <div className="rounded-xl border border-slate-200 py-8 text-center text-xs text-slate-500">
                Tidak ada pengeluaran operasional pada periode ini.
              </div>
            ) : (
              <>
                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                  {expenseModalRows.map((ex) => (
                    <div key={ex.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
                      <div>
                        <div className="font-bold text-slate-900">{ex.description}</div>
                        <div className="text-slate-500">
                          {selectedBranchId === 'ALL' ? `${ex.branch_name} • ` : ''}
                          {formatDateID(ex.expense_date)} • {ex.category_name} • oleh {ex.employee_name}
                        </div>
                      </div>
                      <span className="text-sm font-extrabold tabular-nums text-red-600">
                        -{formatIDR(ex.amount)}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-extrabold text-red-800">
                  <span>Total Pengeluaran ({expenseModalRows.length} item)</span>
                  <span className="tabular-nums">
                    -{formatIDR(expenseModalRows.reduce((s, r) => s + r.amount, 0))}
                  </span>
                </div>
              </>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setExpenseModalOpen(false)}
                className="rounded-xl bg-[#102A56] px-4 py-2 text-xs font-bold text-white hover:bg-[#193B75]"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
