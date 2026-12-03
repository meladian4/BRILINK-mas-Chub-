import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeftRight,
  ShoppingBag,
  PackagePlus,
  Receipt,
  Boxes,
  ClipboardList,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Wallet,
  Scale,
  FileText,
} from 'lucide-react';
import { EmployeeLayout } from '../../components/EmployeeLayout';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import {
  formatIDR,
  formatNumber,
  jakartaTodayISO,
  jakartaCurrentMonth,
  formatDateTimeID,
} from '../../lib/format';
import type {
  BranchFinancialSummary,
  CashAdjustment,
  FinancialSummaryResponse,
  OptionalAppBalance,
  Shift,
  ShiftBalance,
  ShiftHandover,
  ShiftReconciliation,
} from '../../types/database';

const quickActions = [
  {
    to: '/employee/sales',
    title: 'Penjualan Produk',
    desc: 'Minuman & aksesoris HP',
    icon: ShoppingBag,
    iconBg: 'bg-[#16A34A]/10 text-[#16A34A]',
  },
  {
    to: '/employee/purchases',
    title: 'Pembelian Stok',
    desc: 'Kulakan / stok masuk',
    icon: PackagePlus,
    iconBg: 'bg-[#2563EB]/10 text-[#2563EB]',
  },
  {
    to: '/employee/expenses',
    title: 'Pengeluaran',
    desc: 'Biaya operasional cabang',
    icon: Receipt,
    iconBg: 'bg-[#DC2626]/10 text-[#DC2626]',
  },
  {
    to: '/employee/inventory',
    title: 'Manajemen Stok',
    desc: 'Daftar produk & opname',
    icon: Boxes,
    iconBg: 'bg-[#F59E0B]/15 text-amber-700',
  },
  {
    to: '/employee/shifts',
    title: 'Laporan Shift',
    desc: 'Buka / tutup shift & saldo',
    icon: ClipboardList,
    iconBg: 'bg-[#102A56]/10 text-[#102A56]',
  },
  // Hidden per request: Serah Terima menu card (handover is triggered via shift popup)
  // {
  //   to: '/employee/handover',
  //   title: 'Serah Terima',
  //   desc: 'Konfirmasi saldo 2 orang',
  //   icon: Handshake,
  //   iconBg: 'bg-[#2563EB]/10 text-[#2563EB]',
  // },
  {
    to: '/employee/surplus-minus',
    title: 'Surplus / Minus',
    desc: 'Catat selisih kas & remark',
    icon: Scale,
    iconBg: 'bg-amber-500/15 text-amber-700',
  },
  {
    to: '/employee/final-report',
    title: 'Laporan Akhir',
    desc: 'Laba, setor & bonus bulanan',
    icon: FileText,
    iconBg: 'bg-[#102A56]/10 text-[#102A56]',
  },
];

export function EmployeeHomePage() {
  const { profile } = useAuth();
  const [openShift, setOpenShift] = useState<Shift | null>(null);
  const [pendingHandover, setPendingHandover] = useState<ShiftHandover | null>(null);
  const [todaySummary, setTodaySummary] = useState<BranchFinancialSummary | null>(null);
  const [shiftRecon, setShiftRecon] = useState<ShiftReconciliation | null>(null);
  const [latestAppBalances, setLatestAppBalances] = useState<OptionalAppBalance[]>([]);
  const [openAdjustments, setOpenAdjustments] = useState<CashAdjustment[]>([]);
  const [storeDrawerBalance, setStoreDrawerBalance] = useState(0);
  const [monthlyBranchStats, setMonthlyBranchStats] = useState<{
    totalTx: number;
    totalFee: number;
    totalFeeBri: number;
    grandTotalFee: number;
    accounts: Array<{ employee_id: string; full_name: string; tx_count: number; total_brilink_fee: number }>;
  }>({
    totalTx: 0,
    totalFee: 0,
    totalFeeBri: 0,
    grandTotalFee: 0,
    accounts: [],
  });

  useEffect(() => {
    if (!profile?.branch_id) return;
    const today = jakartaTodayISO();
    const loadDashboard = async () => {
      const [{ data: sh }, { data: ho }, { data: fin }, { data: latestBal }, { data: adj }, { data: drawerRow }] = await Promise.all([
        supabase
          .from('shifts')
          .select('*, employee:user_profiles(full_name, username)')
          .eq('branch_id', profile.branch_id)
          .eq('status', 'OPEN')
          .maybeSingle(),
        supabase
          .from('shift_handover')
          .select(
            '*, outgoing_employee:user_profiles!shift_handover_outgoing_employee_id_fkey(full_name, username)'
          )
          .eq('branch_id', profile.branch_id)
          .eq('status', 'PENDING')
          .order('handed_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase.rpc('rpc_get_financial_summary', {
          p_start_date: today,
          p_end_date: today,
        }),
        supabase
          .from('shift_balances')
          .select('app_balances')
          .eq('branch_id', profile.branch_id)
          .order('recorded_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from('cash_adjustments')
          .select('id, adjustment_type, amount, settled_amount, signed_amount, status')
          .eq('branch_id', profile.branch_id)
          .eq('status', 'OPEN')
          .gte('adjustment_date', `${jakartaCurrentMonth()}-01`),
        supabase
          .from('store_drawers')
          .select('balance')
          .eq('branch_id', profile.branch_id)
          .maybeSingle(),
      ]);
      setStoreDrawerBalance(Number(drawerRow?.balance ?? 0));
      const currentOpen = (sh as Shift) || null;
      setOpenShift(currentOpen);
      setPendingHandover((ho as ShiftHandover) || null);
      const summaryRes = fin as FinancialSummaryResponse | null;
      if (summaryRes?.branches && summaryRes.branches.length > 0) {
        setTodaySummary(summaryRes.branches[0]);
      }
      const balRow = latestBal as Pick<ShiftBalance, 'app_balances'> | null;
      setLatestAppBalances(Array.isArray(balRow?.app_balances) ? balRow.app_balances : []);
      setOpenAdjustments((adj as CashAdjustment[]) || []);

      if (currentOpen) {
        const { data: reconData } = await supabase.rpc('rpc_get_shift_reconciliation', {
          p_shift_id: currentOpen.id,
        });
        setShiftRecon((reconData as ShiftReconciliation) || null);
      } else {
        setShiftRecon(null);
      }

      const { data: monthlyData } = await supabase.rpc('rpc_get_branch_monthly_fee_by_account', {
        p_year_month: jakartaCurrentMonth(),
      });
      const parsedMonthly = monthlyData as {
        branch_total_fee?: number;
        branch_total_fee_bri?: number;
        branch_grand_total_fee?: number;
        accounts?: Array<{ employee_id: string; full_name: string; tx_count: number; total_brilink_fee: number }>;
      } | null;
      const accounts = parsedMonthly?.accounts || [];
      setMonthlyBranchStats({
        totalTx: accounts.reduce((sum, a) => sum + (a.tx_count ?? 0), 0),
        totalFee: parsedMonthly?.branch_total_fee ?? 0,
        totalFeeBri: parsedMonthly?.branch_total_fee_bri ?? 0,
        grandTotalFee:
          parsedMonthly?.branch_grand_total_fee ??
          (parsedMonthly?.branch_total_fee ?? 0) + (parsedMonthly?.branch_total_fee_bri ?? 0),
        accounts: accounts.map((a) => ({
          employee_id: a.employee_id,
          full_name: a.full_name,
          tx_count: a.tx_count ?? 0,
          total_brilink_fee: a.total_brilink_fee ?? 0,
        })),
      });
    };
    loadDashboard();
  }, [profile?.branch_id]);

  const totalBalance = todaySummary?.latest_total_balance ?? 0;

  // Reset per shift: only show active OPEN shift's successful transactions & profits (0 when shifting)
  const displayTxCount = openShift ? (shiftRecon?.total_brilink_tx_count ?? 0) : 0;
  const displayBrilinkProfit = openShift ? (shiftRecon?.total_brilink_net_fee ?? 0) : 0;
  const displayStoreProfit = openShift ? (shiftRecon?.total_product_gross_profit ?? 0) : 0;
  const periodLabel = 'shift ini';

  return (
    <EmployeeLayout title={profile?.branch?.name || 'Beranda Kasir'}>
      <div className="space-y-5">
        {/* Pending Handover Warning (Blocks ALL transactions until approved by incoming employee) */}
        {pendingHandover && (
          <Link
            to="/employee/handover"
            className="flex items-center gap-3 rounded-2xl border border-[#DC2626]/35 bg-[#DC2626]/10 p-4 text-[#7F1D1D] transition active:bg-[#DC2626]/15"
          >
            <AlertTriangle className="h-6 w-6 shrink-0 text-[#DC2626]" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-extrabold">
                Transaksi Dikunci — Serah Terima Shift Belum Disetujui
              </div>
              <div className="text-xs text-[#991B1B]">
                {pendingHandover.outgoing_employee_id === profile?.id
                  ? 'Menunggu karyawan shift berikutnya mengonfirmasi saldo sebelum transaksi dapat dilakukan.'
                  : `Dari ${pendingHandover.outgoing_employee?.full_name} — ketuk untuk cek & setujui saldo.`}
              </div>
            </div>
            <ChevronRight className="h-5 w-5 shrink-0 text-[#DC2626]" />
          </Link>
        )}

        {openShift && profile?.id && openShift.employee_id !== profile.id && (
          <div className="flex items-center gap-3 rounded-2xl border border-slate-300 bg-slate-100 p-4 text-slate-800">
            <AlertTriangle className="h-5 w-5 shrink-0 text-slate-600" />
            <div className="text-xs">
              <div className="text-sm font-extrabold">
                Mode Hanya Baca (Read-Only) — Shift Aktif Dipegang oleh {openShift.employee?.full_name || 'Admin Lain'}
              </div>
              <div className="mt-0.5 text-slate-600">
                Akun Anda sedang tidak memegang shift aktif sehingga tidak dapat melakukan transaksi. Anda tetap dapat melihat beranda, riwayat, dan laporan.
              </div>
            </div>
          </div>
        )}

        {/* Prominent Branch Balance Card (Deep Navy) */}
        <section className="rounded-2xl bg-[#102A56] p-5 text-white shadow-[0_4px_16px_rgba(16,42,86,0.16)]">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5 text-xs font-medium text-blue-200">
                <Wallet className="h-3.5 w-3.5" />
                Total Saldo Cabang Terakhir
              </div>
              <div className="mt-1.5 text-3xl font-extrabold tracking-tight tabular-nums text-white sm:text-4xl">
                {formatIDR(totalBalance)}
              </div>
            </div>
            {openShift ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#16A34A]/20 px-2.5 py-1 text-[11px] font-bold text-emerald-200">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Shift Aktif
              </span>
            ) : (
              <Link
                to="/employee/shifts"
                className="rounded-full bg-[#F59E0B] px-3 py-1 text-[11px] font-bold text-[#102A56]"
              >
                Buka Shift
              </Link>
            )}
          </div>

          <div className="mt-4 grid grid-cols-3 gap-2 border-t border-white/10 pt-3.5 text-xs">
            <div>
              <div className="text-blue-200/80">
                ATM {openShift?.employee?.full_name || profile?.full_name || 'Admin'}
              </div>
              <div className="mt-0.5 font-bold tabular-nums text-white">
                {formatIDR(todaySummary?.latest_atm_puput ?? 0)}
              </div>
            </div>
            <div>
              <div className="text-blue-200/80">Cash / Tunai</div>
              <div className="mt-0.5 font-bold tabular-nums text-white">
                {formatIDR(todaySummary?.latest_cash ?? 0)}
              </div>
            </div>
            <div>
              <div className="text-blue-200/80">Aplikasi Opsional</div>
              <div className="mt-0.5 font-bold tabular-nums text-white">
                {formatIDR(todaySummary?.latest_amanah_bklpk ?? 0)}
              </div>
            </div>
          </div>

          {latestAppBalances.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-2.5 text-[11px]">
              <span className="font-semibold text-blue-200/80">Detail Aplikasi:</span>
              {latestAppBalances.map((app) => (
                <span
                  key={app.id}
                  className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2 py-0.5 font-medium text-white"
                >
                  <span className="text-blue-200">{app.name}:</span>
                  <span className="font-bold tabular-nums">{formatIDR(app.amount)}</span>
                </span>
              ))}
            </div>
          )}

          {openShift && (
            <div className="mt-3 text-[11px] text-blue-200/75">
              Shift dibuka oleh {openShift.employee?.full_name} • {formatDateTimeID(openShift.opened_at)}
            </div>
          )}
        </section>

        {/* BRILink vs Store Metrics */}
        <section className="space-y-2.5">
          <div className="grid grid-cols-3 gap-2.5">
            <div className="fintech-card p-3.5">
              <div className="text-[11px] font-semibold text-slate-500">Transaksi BRILink</div>
              <div className="mt-1.5 text-xl font-extrabold tabular-nums text-[#102A56] sm:text-2xl">
                {formatNumber(displayTxCount)}
              </div>
              <div className="mt-0.5 text-[10px] text-slate-400">Trx {periodLabel}</div>
            </div>
            <div className="fintech-card p-3.5">
              <div className="text-[11px] font-semibold text-slate-500">Laba BRILink</div>
              <div className="mt-1.5 text-lg font-extrabold tabular-nums text-[#2563EB] sm:text-xl">
                {formatIDR(displayBrilinkProfit)}
              </div>
              <div className="mt-0.5 text-[10px] text-slate-400">Fee bersih {periodLabel}</div>
            </div>
            <div className="fintech-card p-3.5">
              <div className="text-[11px] font-semibold text-slate-500">Laba Toko</div>
              <div className="mt-1.5 text-lg font-extrabold tabular-nums text-[#16A34A] sm:text-xl">
                {formatIDR(displayStoreProfit)}
              </div>
              <div className="mt-0.5 text-[10px] text-slate-400">
                Laci: <strong className="text-emerald-700">{formatIDR(storeDrawerBalance)}</strong>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="fintech-card p-3.5">
              <div className="text-[11px] font-semibold text-slate-500">Trx Bulanan Cabang</div>
              <div className="mt-1 text-xl font-extrabold tabular-nums text-[#102A56] sm:text-2xl">
                {formatNumber(monthlyBranchStats.totalTx)}
              </div>
              <div className="mt-1 space-y-0.5 text-[10px] text-slate-500">
                {monthlyBranchStats.accounts.map((acc) => (
                  <div key={acc.employee_id} className="flex items-center justify-between gap-1">
                    <span className="truncate">{acc.full_name}</span>
                    <span className="shrink-0 font-bold tabular-nums text-[#102A56]">
                      {formatNumber(acc.tx_count)} trx
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="fintech-card p-3.5">
              <div className="text-[11px] font-semibold text-slate-500">Fee Bulanan Outlet</div>
              <div className="mt-1 text-lg font-extrabold tabular-nums text-[#16A34A] sm:text-xl">
                {formatIDR(monthlyBranchStats.grandTotalFee)}
              </div>
              <div className="mt-1 space-y-0.5 text-[10px] text-slate-500">
                {monthlyBranchStats.accounts.map((acc) => (
                  <div key={acc.employee_id} className="flex items-center justify-between gap-1">
                    <span className="truncate">{acc.full_name}</span>
                    <span className="shrink-0 font-bold tabular-nums text-[#16A34A]">
                      {formatIDR(acc.total_brilink_fee)}
                    </span>
                  </div>
                ))}
                <div className="flex items-center justify-between gap-1 border-t border-slate-100 pt-0.5">
                  <span className="truncate">Fee BRI</span>
                  <span className="shrink-0 font-bold tabular-nums text-[#2563EB]">
                    {formatIDR(monthlyBranchStats.totalFeeBri)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Highly Accessible Primary CTA: BRILink Transaction */}
        <Link
          to="/employee/brilink"
          className="flex items-center justify-between rounded-2xl bg-[#2563EB] px-5 py-4 text-white shadow-[0_4px_14px_rgba(37,99,235,0.28)] transition hover:bg-[#1D4ED8] active:scale-[0.99]"
        >
          <div className="flex items-center gap-3.5">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-white/15">
              <ArrowLeftRight className="h-6 w-6 text-white" />
            </div>
            <div>
              <div className="text-base font-extrabold tracking-tight">
                Input Transaksi BRILink
              </div>
              <div className="text-xs text-blue-100">
                Tarik tunai, transfer, setor, tagihan, pulsa
              </div>
            </div>
          </div>
          <ChevronRight className="h-5 w-5 shrink-0 text-white/90" />
        </Link>

        {/* Operational Menu Grid */}
        <section>
          <h2 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-500">
            Menu Operasional Cabang
          </h2>
          <div className="grid grid-cols-2 gap-3">
            {quickActions.map((item) => {
              const Icon = item.icon;
              const isSurplusCard = item.to === '/employee/surplus-minus';
              const activeAdjNet = isSurplusCard
                ? openAdjustments.reduce((s, a) => {
                    const rem = Math.max(0, Number(a.amount || 0) - Number(a.settled_amount || 0));
                    return s + (a.adjustment_type === 'MINUS' ? -rem : rem);
                  }, 0)
                : 0;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className="fintech-card flex min-h-[116px] flex-col justify-between p-4 transition active:scale-[0.98] active:bg-[#F3F6FA]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className={`flex h-11 w-11 items-center justify-center rounded-xl ${item.iconBg}`}>
                      <Icon className="h-5 w-5" />
                    </div>
                    {isSurplusCard && openAdjustments.length > 0 && (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold tabular-nums ${
                          activeAdjNet >= 0
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-red-100 text-red-700'
                        }`}
                      >
                        {activeAdjNet >= 0 ? '+' : ''}
                        {formatIDR(activeAdjNet)}
                      </span>
                    )}
                  </div>
                  <div className="mt-3">
                    <div className="text-sm font-bold text-[#102A56]">{item.title}</div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      {isSurplusCard && openAdjustments.length > 0
                        ? `${openAdjustments.length} selisih aktif dari laporan shift`
                        : item.desc}
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        </section>
      </div>
    </EmployeeLayout>
  );
}
