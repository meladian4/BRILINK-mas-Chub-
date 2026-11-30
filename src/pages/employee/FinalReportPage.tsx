import { useCallback, useEffect, useMemo, useState } from 'react';
import { FileDown } from 'lucide-react';
import { EmployeeLayout } from '../../components/EmployeeLayout';
import { CurrencyInput } from '../../components/CurrencyInput';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import {
  formatIDR,
  formatNumber,
  formatDateID,
  formatDateTimeID,
  jakartaCurrentMonth,
  getMonthDateRange,
} from '../../lib/format';
import {
  exportFinalMonthlyReportPDF,
  exportOpenSurplusMinusPDF,
  type PDFKeyValueRow,
} from '../../lib/exportReports';
import type { CashAdjustment, Expense } from '../../types/database';

interface MonthlyAccountFee {
  employee_id: string;
  username: string;
  full_name: string;
  default_shift: string | null;
  tx_count: number;
  total_brilink_fee: number;
}

interface BranchMonthlySummary {
  branch_id: string;
  year_month: string;
  branch_total_fee: number;
  branch_total_fee_bri: number;
  branch_total_cashback?: number;
  accounts: MonthlyAccountFee[];
}

const MONTH_NAMES_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

function formatMonthTitleID(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return `${MONTH_NAMES_ID[(m || 1) - 1] || ym} ${y || ''}`.trim();
}

function getDaysInYearMonth(ym: string): number {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return 30;
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function FinalReportPage() {
  const { profile } = useAuth();
  const [selectedMonth, setSelectedMonth] = useState(jakartaCurrentMonth());
  const [summary, setSummary] = useState<BranchMonthlySummary | null>(null);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [openAdjustments, setOpenAdjustments] = useState<CashAdjustment[]>([]);
  const [loading, setLoading] = useState(true);

  const [cashbackApp, setCashbackApp] = useState(0);
  const [adminTf, setAdminTf] = useState(4000);
  const [bonusPerTx, setBonusPerTx] = useState(300);
  const [daysInMonth, setDaysInMonth] = useState(() => getDaysInYearMonth(jakartaCurrentMonth()));

  const loadData = useCallback(async () => {
    if (!profile?.branch_id) return;
    setLoading(true);
    const { startDate, endDate } = getMonthDateRange(selectedMonth);
    const [{ data: monthlyRes }, { data: expRes }, { data: adjRes }] = await Promise.all([
      supabase.rpc('rpc_get_branch_monthly_fee_by_account', {
        p_year_month: selectedMonth,
      }),
      supabase
        .from('expenses')
        .select('*, category:expense_categories(name), employee:user_profiles(full_name)')
        .eq('branch_id', profile.branch_id)
        .gte('expense_date', startDate)
        .lte('expense_date', endDate)
        .order('expense_date', { ascending: true })
        .order('created_at', { ascending: true }),
      supabase
        .from('cash_adjustments')
        .select('id, adjustment_type, amount, settled_amount, adjustment_date, remark, status, employee:user_profiles!cash_adjustments_employee_id_fkey(full_name)')
        .eq('branch_id', profile.branch_id)
        .eq('status', 'OPEN')
        .gte('adjustment_date', startDate)
        .lte('adjustment_date', endDate)
        .order('adjustment_date', { ascending: true })
        .order('created_at', { ascending: true }),
    ]);

    const parsed = (monthlyRes as BranchMonthlySummary) || null;
    setSummary(parsed);
    setCashbackApp(Number(parsed?.branch_total_cashback ?? 0));
    setExpenses((expRes as Expense[]) || []);
    setOpenAdjustments((adjRes as CashAdjustment[]) || []);
    setDaysInMonth(getDaysInYearMonth(selectedMonth));
    setLoading(false);
  }, [profile?.branch_id, selectedMonth]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const branchName = profile?.branch?.name || 'Outlet';
  const monthLabel = formatMonthTitleID(selectedMonth);

  const calc = useMemo(() => {
    const accounts = summary?.accounts || [];
    const accCount = Math.max(1, accounts.length);
    const feeBri = Number(summary?.branch_total_fee_bri ?? 0);
    const totalExtraFee = feeBri + cashbackApp;
    const splitPerAdmin = Math.round(totalExtraFee / accCount);

    const accountRows = accounts.map((acc) => {
      const baseFee = Number(acc.total_brilink_fee || 0);
      const totalWithSplit = baseFee + splitPerAdmin;
      const bonus = Number(acc.tx_count || 0) * bonusPerTx;
      const dailyProfit = Math.round(totalWithSplit / Math.max(1, daysInMonth));
      return {
        ...acc,
        baseFee,
        totalWithSplit,
        bonus,
        dailyProfit,
      };
    });

    const totalAdminBase = accountRows.reduce((s, a) => s + a.baseFee, 0);
    const totalBranchProfit = totalAdminBase + totalExtraFee;
    const totalExpenses = expenses.reduce((s, e) => s + Number(e.amount || 0), 0);

    const openAdjItems = openAdjustments.map((a) => {
      const remaining = Math.max(0, Number(a.amount || 0) - Number(a.settled_amount || 0));
      const signedRemaining = a.adjustment_type === 'MINUS' ? -remaining : remaining;
      return { ...a, remaining, signedRemaining };
    });
    const totalOpenAdjNet = openAdjItems.reduce((s, a) => s + a.signedRemaining, 0);

    const remainingDeposit = totalBranchProfit - totalExpenses - adminTf + totalOpenAdjNet;
    const dailyBranchProfit = Math.round(totalBranchProfit / Math.max(1, daysInMonth));

    return {
      accountRows,
      feeBri,
      totalExtraFee,
      splitPerAdmin,
      totalBranchProfit,
      totalExpenses,
      openAdjItems,
      totalOpenAdjNet,
      remainingDeposit,
      dailyBranchProfit,
    };
  }, [summary, expenses, openAdjustments, cashbackApp, adminTf, bonusPerTx, daysInMonth]);

  const handleExportPDF = () => {
    const profitRows: PDFKeyValueRow[] = [
      ...calc.accountRows.map((a) => ({
        label: `Laba ${a.full_name} (Fee Admin BRILink)`,
        value: formatIDR(a.baseFee),
        tone: 'navy' as const,
      })),
      {
        label: `Fee BRI (${formatIDR(calc.feeBri)}) + Cashback (${formatIDR(cashbackApp)}) ÷ ${Math.max(1, calc.accountRows.length)}`,
        value: formatIDR(calc.splitPerAdmin),
        tone: 'blue',
      },
      ...calc.accountRows.map((a, idx) => ({
        label: `Total Laba ${a.full_name} (Fee Admin + Bagi ${Math.max(1, calc.accountRows.length)})`,
        value: formatIDR(a.totalWithSplit),
        tone: 'navy' as const,
        bold: true,
        dividerBefore: idx === 0,
      })),
      {
        label: `Laba ${branchName} BRILink (Total Outlet)`,
        value: formatIDR(calc.totalBranchProfit),
        tone: 'emerald',
        bold: true,
        dividerBefore: true,
      },
    ];

    const expenseRows: [string, string, string][] = expenses.map((e) => [
      e.description,
      `${formatDateID(e.expense_date)} • ${e.category?.name || 'Operasional'}`,
      formatIDR(e.amount),
    ]);

    const bonusRows: PDFKeyValueRow[] = calc.accountRows.map((a) => ({
      label: `Transaksi ${a.full_name} (${formatNumber(a.tx_count)} trx × ${formatIDR(bonusPerTx)})`,
      value: formatIDR(a.bonus),
      tone: 'navy',
      bold: true,
    }));

    const dailyProfitRows: PDFKeyValueRow[] = [
      ...calc.accountRows.map((a) => ({
        label: `Laba harian ${a.full_name}`,
        value: formatIDR(a.dailyProfit),
        tone: 'navy' as const,
      })),
      {
        label: `Laba harian ${branchName}`,
        value: formatIDR(calc.dailyBranchProfit),
        tone: 'emerald',
        bold: true,
        dividerBefore: true,
      },
    ];

    const openAdjustmentRows: [string, string, string][] = calc.openAdjItems.map((a) => [
      a.remark || '-',
      `${formatDateID(a.adjustment_date)} • ${a.adjustment_type}`,
      `${a.signedRemaining >= 0 ? '+' : ''}${formatIDR(a.signedRemaining)}`,
    ]);
    const openAdjustmentNetText =
      calc.openAdjItems.length > 0
        ? `${calc.totalOpenAdjNet >= 0 ? '+' : ''}${formatIDR(calc.totalOpenAdjNet)}`
        : undefined;
    const adjFormulaPart =
      calc.totalOpenAdjNet !== 0
        ? ` ${calc.totalOpenAdjNet >= 0 ? '+' : '-'} ${formatIDR(Math.abs(calc.totalOpenAdjNet))} (Gantungan)`
        : '';

    exportFinalMonthlyReportPDF({
      branchName,
      monthLabel,
      daysInMonth,
      printedAt: formatDateID(new Date().toISOString().slice(0, 10)),
      profitRows,
      totalBranchProfitText: formatIDR(calc.totalBranchProfit),
      expenseTotalText: formatIDR(calc.totalExpenses),
      expenseRows,
      openAdjustmentRows,
      openAdjustmentNetText,
      depositFormulaText: `${formatIDR(calc.totalBranchProfit)} - ${formatIDR(calc.totalExpenses)} - ${formatIDR(adminTf)}${adjFormulaPart}`,
      depositTotalText: formatIDR(calc.remainingDeposit),
      bonusRows,
      dailyProfitRows,
      filename: `laporan-akhir-${branchName.toLowerCase().replace(/\s+/g, '-')}-${selectedMonth}`,
    });
  };

  const handleExportOpenSurplusMinusPDF = () => {
    if (!summary) return;
    let totalSurplus = 0;
    let totalMinus = 0;
    const rows = openAdjustments.map((adj, idx) => {
      const amt = Number(adj.amount || 0);
      const settled = Number(adj.settled_amount || 0);
      const remaining = Math.max(0, amt - settled);
      if (adj.adjustment_type === 'SURPLUS') totalSurplus += remaining;
      else totalMinus += remaining;
      return [
        idx + 1,
        formatDateID(adj.adjustment_date),
        adj.adjustment_type === 'SURPLUS' ? 'SURPLUS' : 'MINUS',
        adj.employee?.full_name || '-',
        adj.remark || '-',
        formatIDR(amt),
        formatIDR(settled),
        formatIDR(remaining),
      ];
    });
    const net = totalSurplus - totalMinus;

    exportOpenSurplusMinusPDF({
      branchName,
      monthLabel,
      printedAt: formatDateTimeID(new Date().toISOString()),
      totalSurplusText: formatIDR(totalSurplus),
      totalMinusText: formatIDR(totalMinus),
      netText: `${net >= 0 ? '+' : '-'}${formatIDR(Math.abs(net))}`,
      rows,
      filename: `laporan-surplus-minus-${branchName.toLowerCase().replace(/\s+/g, '-')}-${selectedMonth}`,
    });
  };

  return (
    <EmployeeLayout title="Laporan Akhir Bulanan">
      <div className="space-y-4">
        {/* Filter & Adjustable Parameters */}
        <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-[#102A56]">
                Laporan Akhir — {branchName}
              </h2>
              <p className="text-xs text-slate-500">
                Rekap laba per akun admin, pembagian Fee BRI &amp; cashback, pengeluaran bulanan, dan sisa setor.
              </p>
            </div>
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value || jakartaCurrentMonth())}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-[#102A56]"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <CurrencyInput
              label="Cashback Aplikasi (BKLPK / Lainnya)"
              value={cashbackApp}
              onChange={setCashbackApp}
              helperText="Otomatis dari catatan fee (bisa diedit manual)"
            />
            <CurrencyInput
              label="Biaya Admin Transfer Setor"
              value={adminTf}
              onChange={setAdminTf}
              helperText="Default Rp4.000 (pengurang sisa laba disetor)"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <CurrencyInput
              label="Bonus per Transaksi"
              value={bonusPerTx}
              onChange={setBonusPerTx}
            />
            <div className="space-y-1">
              <label className="block text-sm font-medium text-slate-700">Jumlah Hari Bulan Ini</label>
              <input
                type="number"
                min={28}
                max={31}
                value={daysInMonth}
                onChange={(e) => setDaysInMonth(Math.max(1, Number(e.target.value) || 30))}
                className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-bold tabular-nums"
              />
            </div>
          </div>
        </div>

        {loading ? (
          <div className="rounded-2xl border border-slate-200 bg-white py-10 text-center text-sm text-slate-500">
            Menghitung laporan akhir {monthLabel}...
          </div>
        ) : (
          <>
            {/* 1. Rincian Laba & Pembagian Admin */}
            <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm text-sm">
              <div className="text-xs font-bold uppercase tracking-wider text-[#102A56]">
                1. Rincian Laba &amp; Pembagian Fee Admin ({monthLabel})
              </div>
              {calc.accountRows.map((a) => (
                <div key={a.employee_id} className="flex justify-between text-xs">
                  <span className="text-slate-600">Laba {a.full_name} (Fee Admin BRILink)</span>
                  <span className="font-bold tabular-nums text-[#102A56]">{formatIDR(a.baseFee)}</span>
                </div>
              ))}
              <div className="flex justify-between text-xs">
                <span className="text-slate-600">
                  Fee BRI ({formatIDR(calc.feeBri)}) + Cashback ({formatIDR(cashbackApp)}) ÷{' '}
                  {Math.max(1, calc.accountRows.length)}
                </span>
                <span className="font-bold tabular-nums text-[#2563EB]">
                  {formatIDR(calc.splitPerAdmin)}
                </span>
              </div>
              <div className="space-y-1 border-t border-slate-200 pt-2">
                {calc.accountRows.map((a) => (
                  <div key={`tot-${a.employee_id}`} className="flex justify-between text-xs font-bold text-[#102A56]">
                    <span>Total Laba {a.full_name}</span>
                    <span className="tabular-nums">{formatIDR(a.totalWithSplit)}</span>
                  </div>
                ))}
              </div>
              <div className="flex justify-between border-t border-slate-300 pt-2 text-sm font-extrabold text-[#16A34A]">
                <span>Laba {branchName} BRILink (Total Outlet)</span>
                <span className="tabular-nums">{formatIDR(calc.totalBranchProfit)}</span>
              </div>
            </div>

            {/* 2. Rincian Pengeluaran Sebulan */}
            <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-[#102A56]">
                  2. Rincian Pengeluaran Sebulan ({expenses.length} item)
                </span>
                <span className="text-xs font-extrabold tabular-nums text-[#DC2626]">
                  Total: {formatIDR(calc.totalExpenses)}
                </span>
              </div>
              {expenses.length === 0 ? (
                <p className="text-xs text-slate-500">Belum ada pengeluaran tercatat pada bulan ini.</p>
              ) : (
                <div className="divide-y divide-slate-100 rounded-xl border border-slate-100 bg-slate-50 px-3 text-xs">
                  {expenses.map((e) => (
                    <div key={e.id} className="flex items-center justify-between py-2">
                      <div>
                        <div className="font-semibold text-slate-800">{e.description}</div>
                        <div className="text-[11px] text-slate-400">
                          {formatDateID(e.expense_date)} • {e.category?.name || 'Operasional'}
                        </div>
                      </div>
                      <span className="font-bold tabular-nums text-[#DC2626]">
                        {formatIDR(e.amount)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Gantungan Surplus / Minus Belum Diselesaikan */}
            {calc.openAdjItems.length > 0 && (
              <div className="space-y-2 rounded-2xl border border-amber-300 bg-amber-50/70 p-4 shadow-sm">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-amber-900">
                    Gantungan Surplus / Minus Belum Diselesaikan ({calc.openAdjItems.length})
                  </span>
                  <span
                    className={`text-xs font-extrabold tabular-nums ${
                      calc.totalOpenAdjNet >= 0 ? 'text-emerald-700' : 'text-[#DC2626]'
                    }`}
                  >
                    Net: {calc.totalOpenAdjNet >= 0 ? '+' : ''}
                    {formatIDR(calc.totalOpenAdjNet)}
                  </span>
                </div>
                <div className="divide-y divide-amber-200/70 rounded-xl border border-amber-200 bg-white px-3 text-xs">
                  {calc.openAdjItems.map((a) => (
                    <div key={a.id} className="flex items-center justify-between py-2">
                      <div>
                        <div className="font-semibold text-slate-800">{a.remark}</div>
                        <div className="text-[11px] text-slate-400">
                          {formatDateID(a.adjustment_date)} • {a.adjustment_type}
                        </div>
                      </div>
                      <span
                        className={`font-bold tabular-nums ${
                          a.signedRemaining >= 0 ? 'text-emerald-700' : 'text-[#DC2626]'
                        }`}
                      >
                        {a.signedRemaining >= 0 ? '+' : ''}
                        {formatIDR(a.signedRemaining)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 3. Sisa Laba yang Disetor */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-300 bg-emerald-50 p-4 shadow-sm">
              <div>
                <div className="text-sm font-extrabold text-emerald-950">
                  3. Sisa Laba yang Disetor
                </div>
                <div className="text-xs text-emerald-800">
                  {formatIDR(calc.totalBranchProfit)} - {formatIDR(calc.totalExpenses)} - {formatIDR(adminTf)}
                  {calc.totalOpenAdjNet !== 0 && (
                    <span>
                      {' '}
                      {calc.totalOpenAdjNet >= 0 ? '+' : '-'} {formatIDR(Math.abs(calc.totalOpenAdjNet))} (Gantungan)
                    </span>
                  )}
                </div>
              </div>
              <div className="text-xl font-extrabold tabular-nums text-[#16A34A]">
                {formatIDR(calc.remainingDeposit)}
              </div>
            </div>

            {/* 4. Bonus Transaksi & 5. Laba Harian */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm text-xs">
                <div className="font-bold uppercase tracking-wider text-[#102A56]">
                  4. Bonus Transaksi
                </div>
                {calc.accountRows.map((a) => (
                  <div key={`bon-${a.employee_id}`} className="flex justify-between">
                    <span className="text-slate-600">
                      {a.full_name} ({formatNumber(a.tx_count)} × {formatIDR(bonusPerTx)})
                    </span>
                    <span className="font-bold tabular-nums text-[#102A56]">{formatIDR(a.bonus)}</span>
                  </div>
                ))}
              </div>

              <div className="space-y-1.5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm text-xs">
                <div className="font-bold uppercase tracking-wider text-[#102A56]">
                  5. Laba Harian (÷ {daysInMonth} hari)
                </div>
                {calc.accountRows.map((a) => (
                  <div key={`day-${a.employee_id}`} className="flex justify-between">
                    <span className="text-slate-600">Laba harian {a.full_name}</span>
                    <span className="font-bold tabular-nums text-[#102A56]">
                      {formatIDR(a.dailyProfit)}
                    </span>
                  </div>
                ))}
                <div className="flex justify-between border-t border-slate-200 pt-1.5 font-extrabold text-[#16A34A]">
                  <span>Laba harian {branchName}</span>
                  <span className="tabular-nums">{formatIDR(calc.dailyBranchProfit)}</span>
                </div>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={handleExportOpenSurplusMinusPDF}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-amber-400 bg-amber-50 py-3.5 text-sm font-extrabold text-amber-900 hover:bg-amber-100"
              >
                <FileDown className="h-4 w-4" />
                Cetak PDF Surplus / Minus Belum Selesai ({openAdjustments.length} item)
              </button>
              <button
                type="button"
                onClick={handleExportPDF}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#102A56] py-3.5 text-sm font-extrabold text-white hover:bg-[#193B75]"
              >
                <FileDown className="h-4 w-4" />
                Cetak PDF Laporan Akhir
              </button>
            </div>
          </>
        )}
      </div>
    </EmployeeLayout>
  );
}
