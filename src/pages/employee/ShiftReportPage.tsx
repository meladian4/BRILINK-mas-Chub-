import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ClipboardCheck, LockOpen, History, AlertTriangle, Receipt, Plus, FileDown, Trash2 } from 'lucide-react';
import { EmployeeLayout } from '../../components/EmployeeLayout';
import { CurrencyInput } from '../../components/CurrencyInput';
import { AlertBanner } from '../../components/AlertBanner';
import { StatusBadge } from '../../components/StatusBadge';
import { ShiftGateBanner } from '../../components/ShiftGateBanner';
import {
  DateRangeFilter,
  createInitialDateFilter,
  resolveDateRange,
  type DateFilterState,
} from '../../components/DateRangeFilter';
import { useShiftGate } from '../../hooks/useShiftGate';
import { OptionalAppBalancesInput } from '../../components/OptionalAppBalancesInput';
import { ShiftGreetingModal, type ShiftGreetingData } from '../../components/ShiftGreetingModal';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useOnline } from '../../contexts/OnlineContext';
import {
  formatIDR,
  formatDateTimeID,
  jakartaCurrentMonth,
  jakartaTodayISO,
  getMonthDateRange,
} from '../../lib/format';
import { calculateBalanceTotal } from '../../lib/finance';
import { exportCloseShiftPDF, exportToPDF, type PDFKeyValueRow } from '../../lib/exportReports';
import type {
  Expense,
  FeeSource,
  OperationalCheckStatus,
  OptionalAppBalance,
  Shift,
  ShiftBalance,
  ShiftHandover,
  ShiftReconciliation,
  ShiftType,
} from '../../types/database';

interface MonthlyAccountFee {
  employee_id: string;
  username: string;
  full_name: string;
  default_shift: string | null;
  tx_count: number;
  total_brilink_fee: number;
}

interface BranchMonthlyFeeSummary {
  branch_id: string;
  year_month: string;
  branch_total_fee: number;
  branch_total_fee_bri: number;
  branch_grand_total_fee: number;
  accounts: MonthlyAccountFee[];
}

export function ShiftReportPage() {
  const { profile } = useAuth();
  const { isOnline } = useOnline();
  const gate = useShiftGate();

  const [tab, setTab] = useState<'active' | 'history'>('active');
  const [openShift, setOpenShift] = useState<Shift | null>(null);
  const [recon, setRecon] = useState<ShiftReconciliation | null>(null);
  const [shiftExpenses, setShiftExpenses] = useState<Expense[]>([]);
  const [monthlyFeeSummary, setMonthlyFeeSummary] = useState<BranchMonthlyFeeSummary | null>(null);
  const [todayFeeAccounts, setTodayFeeAccounts] = useState<MonthlyAccountFee[]>([]);
  const [savedTodayFeeBri, setSavedTodayFeeBri] = useState(0);
  const [todaySurplusReports, setTodaySurplusReports] = useState<
    Array<{ id: string; surplus_shortage: number; employee?: { full_name: string } | null }>
  >([]);
  const [feeSources, setFeeSources] = useState<FeeSource[]>([]);
  const [history, setHistory] = useState<Shift[]>([]);
  const [historyDateFilter, setHistoryDateFilter] = useState<DateFilterState>(() => ({
    ...createInitialDateFilter(),
    mode: 'MONTHLY',
  }));
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [exportingTxPdf, setExportingTxPdf] = useState(false);
  const [printedTxPdf, setPrintedTxPdf] = useState(false);
  const [printedShiftPdf, setPrintedShiftPdf] = useState(false);
  const [greetingModal, setGreetingModal] = useState<ShiftGreetingData | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  useEffect(() => {
    if (!openShift?.id) {
      setPrintedTxPdf(false);
      setPrintedShiftPdf(false);
      return;
    }
    try {
      setPrintedTxPdf(localStorage.getItem(`bb_shift_tx_pdf_${openShift.id}`) === '1');
      setPrintedShiftPdf(localStorage.getItem(`bb_shift_report_pdf_${openShift.id}`) === '1');
    } catch {
      setPrintedTxPdf(false);
      setPrintedShiftPdf(false);
    }
  }, [openShift?.id]);

  // Open Shift form
  const [shiftType, setShiftType] = useState<ShiftType>(profile?.default_shift || 'MORNING');
  const [openAtm, setOpenAtm] = useState(0);
  const [openCash, setOpenCash] = useState(0);
  const [openApps, setOpenApps] = useState<OptionalAppBalance[]>([]);
  const [openAppsFromPrev, setOpenAppsFromPrev] = useState(false);
  const [prefillSource, setPrefillSource] = useState<string | null>(null);
  const [savedBranchAppNames, setSavedBranchAppNames] = useState<string[]>([]);
  const [openNotes, setOpenNotes] = useState('');

  // Close Shift form
  const [closeAtm, setCloseAtm] = useState(0);
  const [closeCash, setCloseCash] = useState(0);
  const [closeApps, setCloseApps] = useState<OptionalAppBalance[]>([]);
  const [surplusType, setSurplusType] = useState<'SURPLUS' | 'MINUS'>('SURPLUS');
  const [surplusAmount, setSurplusAmount] = useState(0);
  const [surplusRemark, setSurplusRemark] = useState('');
  const [showSurplusPanel, setShowSurplusPanel] = useState(false);
  const [discrepancyItems, setDiscrepancyItems] = useState<Array<{ id: string; amount: number; reason: string }>>([]);
  const [feeAmounts, setFeeAmounts] = useState<Record<string, number>>({});
  const [edcStatus, setEdcStatus] = useState<OperationalCheckStatus>('NORMAL');
  const [edcNotes, setEdcNotes] = useState('');
  const [cctvStatus, setCctvStatus] = useState<OperationalCheckStatus>('NORMAL');
  const [cctvNotes, setCctvNotes] = useState('');
  const [flipStatus, setFlipStatus] = useState<OperationalCheckStatus>('NORMAL');
  const [flipNotes, setFlipNotes] = useState('');
  const [envStatus, setEnvStatus] = useState<OperationalCheckStatus>('NORMAL');
  const [envNotes, setEnvNotes] = useState('');
  const [closeNotes, setCloseNotes] = useState('');

  const loadData = useCallback(async () => {
    if (!profile?.branch_id) return;
    setLoading(true);

    const [{ data: sh }, { data: fs }, { data: hist }, { data: ho }] = await Promise.all([
      supabase
        .from('shifts')
        .select('*, employee:user_profiles(full_name, username), shift_balances(*)')
        .eq('branch_id', profile.branch_id)
        .eq('status', 'OPEN')
        .maybeSingle(),
      supabase
        .from('fee_sources')
        .select('*')
        .eq('is_active', true)
        .order('sort_order', { ascending: true }),
      supabase
        .from('shifts')
        .select('*, employee:user_profiles(full_name, username), shift_reports(*), shift_balances(*), operational_checks(*)')
        .eq('branch_id', profile.branch_id)
        .order('opened_at', { ascending: false })
        .limit(20),
      supabase
        .from('shift_handover')
        .select('*')
        .eq('branch_id', profile.branch_id)
        .order('handed_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    const currentOpen = (sh as Shift) || null;
    const histList = (hist as Shift[]) || [];
    const latestHandover = (ho as ShiftHandover) || null;
    setOpenShift(currentOpen);
    setFeeSources((fs as FeeSource[]) || []);
    setHistory(histList);

    // Collect all unique optional app names previously used by this branch
    // and find the most recent balance snapshot for auto-filling the next shift
    const uniqueNamesMap = new Map<string, string>();
    let latestSnapshot: ShiftBalance | null = null;
    for (const shiftItem of histList) {
      const balances = (shiftItem.shift_balances as ShiftBalance[] | undefined) || [];
      const orderedBals = [
        ...balances.filter((b) => b.snapshot_type === 'CLOSING'),
        ...balances.filter((b) => b.snapshot_type === 'OPENING'),
      ];
      for (const bal of orderedBals) {
        if (!latestSnapshot) {
          latestSnapshot = bal;
        }
        if (Array.isArray(bal.app_balances) && bal.app_balances.length > 0) {
          for (const a of bal.app_balances) {
            const clean = a.name?.trim();
            if (clean && !uniqueNamesMap.has(clean.toLowerCase())) {
              uniqueNamesMap.set(clean.toLowerCase(), clean);
            }
          }
        }
      }
    }
    setSavedBranchAppNames(Array.from(uniqueNamesMap.values()));

    if (currentOpen) {
      setOpenAppsFromPrev(false);
      setPrefillSource(null);
      // Pre-fill closeApps from opening shift balances if present
      const openingBal = (currentOpen.shift_balances as ShiftBalance[] | undefined)?.find(
        (b) => b.snapshot_type === 'OPENING'
      );
      if (openingBal?.app_balances && Array.isArray(openingBal.app_balances) && openingBal.app_balances.length > 0) {
        setCloseApps(openingBal.app_balances.map((a) => ({ ...a, amount: 0 })));
      } else if (Number(openingBal?.amanah_bklpk) > 0) {
        setCloseApps([{ id: 'amanah', name: 'Amanah / BKLPK', amount: 0 }]);
      }

      const todayIso = jakartaTodayISO();
      const { startDate, endDate } = getMonthDateRange(jakartaCurrentMonth());
      const [
        { data: reconData },
        { data: expData },
        { data: monthlyFeeData },
        { data: todayTxData },
        { data: todayFeeRecData },
        { data: todayReportData },
      ] = await Promise.all([
        supabase.rpc('rpc_get_shift_reconciliation', {
          p_shift_id: currentOpen.id,
        }),
        supabase
          .from('expenses')
          .select('*, category:expense_categories(name), employee:user_profiles(full_name)')
          .eq('branch_id', profile.branch_id)
          .gte('expense_date', startDate)
          .lte('expense_date', endDate)
          .order('expense_date', { ascending: false })
          .order('created_at', { ascending: false }),
        supabase.rpc('rpc_get_branch_monthly_fee_by_account', {}),
        supabase
          .from('brilink_transactions')
          .select('employee_id, net_fee, status, employee:user_profiles(full_name, username)')
          .eq('branch_id', profile.branch_id)
          .eq('transaction_date', todayIso),
        supabase
          .from('fee_records')
          .select('amount, fee_source:fee_sources(code)')
          .eq('branch_id', profile.branch_id)
          .eq('record_date', todayIso),
        supabase
          .from('cash_adjustments')
          .select('id, adjustment_type, amount, settled_amount, remark, employee:user_profiles(full_name)')
          .eq('branch_id', profile.branch_id)
          .eq('status', 'OPEN')
          .eq('adjustment_date', todayIso)
          .order('created_at', { ascending: false }),
      ]);
      setRecon((reconData as ShiftReconciliation) || null);
      setShiftExpenses((expData as Expense[]) || []);
      setMonthlyFeeSummary((monthlyFeeData as BranchMonthlyFeeSummary) || null);

      const accMap = new Map<string, MonthlyAccountFee>();
      for (const tx of (todayTxData as unknown as Array<{
        employee_id: string;
        net_fee: number;
        status: string;
        employee?: { full_name: string; username: string } | null;
      }>) || []) {
        if (tx.status !== 'SUCCESS' && tx.status !== 'REVERSAL') continue;
        const existing = accMap.get(tx.employee_id) || {
          employee_id: tx.employee_id,
          full_name: tx.employee?.full_name || 'Admin',
          username: tx.employee?.username || '-',
          default_shift: null,
          tx_count: 0,
          total_brilink_fee: 0,
        };
        existing.tx_count += tx.status === 'SUCCESS' ? 1 : -1;
        existing.total_brilink_fee += Number(tx.net_fee || 0);
        accMap.set(tx.employee_id, existing);
      }
      setTodayFeeAccounts(
        Array.from(accMap.values()).sort((a, b) => b.total_brilink_fee - a.total_brilink_fee)
      );

      const feeBriSum = ((todayFeeRecData as unknown as Array<{
        amount: number;
        fee_source?: { code: string } | null;
      }>) || [])
        .filter((fr) => fr.fee_source?.code === 'FEE_BRI')
        .reduce((sum, fr) => sum + Number(fr.amount || 0), 0);
      setSavedTodayFeeBri(feeBriSum);

      setTodaySurplusReports(
        ((todayReportData as unknown as Array<{
          id: string;
          adjustment_type: 'SURPLUS' | 'MINUS';
          amount: number;
          settled_amount: number;
          remark: string;
          employee?: { full_name: string } | null;
        }>) || [])
          .map((ca) => {
            const rem = Math.max(0, Number(ca.amount || 0) - Number(ca.settled_amount || 0));
            const signed = ca.adjustment_type === 'SURPLUS' ? rem : -rem;
            return {
              id: ca.id,
              surplus_shortage: signed,
              employee: {
                full_name: `${ca.employee?.full_name || 'Admin'}${ca.remark ? ` • ${ca.remark}` : ''}`,
              },
            };
          })
          .filter((r) => r.surplus_shortage !== 0)
      );
    } else {
      setRecon(null);
      setShiftExpenses([]);
      setTodayFeeAccounts([]);
      setSavedTodayFeeBri(0);
      setTodaySurplusReports([]);

      // Auto-populate opening balances ONLY from same-month previous shift; new month starts at Rp0 for fresh capital input
      const currentMonth = jakartaCurrentMonth();
      const toJakartaMonth = (iso?: string | null) =>
        iso
          ? new Intl.DateTimeFormat('en-CA', {
              timeZone: 'Asia/Jakarta',
              year: 'numeric',
              month: '2-digit',
            }).format(new Date(iso))
          : '';
      const latestHandoverMonth = toJakartaMonth(latestHandover?.handed_at);
      const latestSnapshotMonth = toJakartaMonth(latestSnapshot?.recorded_at);

      if (latestHandover && latestHandoverMonth === currentMonth) {
        const isConfirmed = latestHandover.status === 'CONFIRMED';
        const prevAtm = Number(
          isConfirmed
            ? (latestHandover.received_atm_puput ?? latestHandover.handed_atm_puput ?? 0)
            : (latestHandover.handed_atm_puput ?? 0)
        );
        const prevCash = Number(
          isConfirmed
            ? (latestHandover.received_cash ?? latestHandover.handed_cash ?? 0)
            : (latestHandover.handed_cash ?? 0)
        );
        const rawApps =
          isConfirmed && Array.isArray(latestHandover.received_app_balances) && latestHandover.received_app_balances.length > 0
            ? latestHandover.received_app_balances
            : Array.isArray(latestHandover.handed_app_balances) && latestHandover.handed_app_balances.length > 0
              ? latestHandover.handed_app_balances
              : [];
        const fallbackAppTotal = Number(
          isConfirmed
            ? (latestHandover.received_amanah_bklpk ?? latestHandover.handed_amanah_bklpk ?? 0)
            : (latestHandover.handed_amanah_bklpk ?? 0)
        );

        const mappedApps: OptionalAppBalance[] =
          rawApps.length > 0
            ? rawApps
                .filter((a) => a.name && a.name.trim() !== '')
                .map((a, idx) => ({
                  id: `prev_${idx}_${a.name.toLowerCase().replace(/\s+/g, '_')}`,
                  name: a.name.trim(),
                  amount: Number(a.amount || 0),
                }))
            : fallbackAppTotal > 0
              ? [{ id: 'prev_amanah', name: 'Amanah / BKLPK', amount: fallbackAppTotal }]
              : [];

        setOpenAtm(prevAtm);
        setOpenCash(prevCash);
        setOpenApps(mappedApps);
        setOpenAppsFromPrev(mappedApps.length > 0);
        setPrefillSource(isConfirmed ? 'serah terima shift sebelumnya' : 'saldo tutup shift sebelumnya');
      } else if (latestSnapshot && latestSnapshotMonth === currentMonth) {
        const prevAtm = Number(latestSnapshot.atm_puput ?? 0);
        const prevCash = Number(latestSnapshot.cash ?? 0);
        const rawApps = Array.isArray(latestSnapshot.app_balances) ? latestSnapshot.app_balances : [];
        const mappedApps: OptionalAppBalance[] =
          rawApps.length > 0
            ? rawApps
                .filter((a) => a.name && a.name.trim() !== '')
                .map((a, idx) => ({
                  id: `prev_${idx}_${a.name.toLowerCase().replace(/\s+/g, '_')}`,
                  name: a.name.trim(),
                  amount: Number(a.amount || 0),
                }))
            : Number(latestSnapshot.amanah_bklpk ?? 0) > 0
              ? [{ id: 'prev_amanah', name: 'Amanah / BKLPK', amount: Number(latestSnapshot.amanah_bklpk) }]
              : [];

        setOpenAtm(prevAtm);
        setOpenCash(prevCash);
        setOpenApps(mappedApps);
        setOpenAppsFromPrev(mappedApps.length > 0);
        setPrefillSource('saldo shift sebelumnya');
      } else {
        setOpenAtm(0);
        setOpenCash(0);
        setOpenApps([]);
        setOpenAppsFromPrev(false);
        setPrefillSource(null);
      }
    }
    setLoading(false);
  }, [profile?.branch_id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openAppTotal = openApps.reduce((acc, a) => acc + (Number(a.amount) || 0), 0);
  const openTotal = calculateBalanceTotal({
    atmPuput: openAtm,
    cash: openCash,
    optionalAppTotal: openAppTotal,
  });

  const surplusShortage =
    surplusAmount === 0
      ? 0
      : surplusType === 'MINUS'
        ? -Math.abs(surplusAmount)
        : Math.abs(surplusAmount);

  const closeAppTotal = closeApps.reduce((acc, a) => acc + (Number(a.amount) || 0), 0);
  const closeTotals = calculateBalanceTotal({
    atmPuput: closeAtm,
    cash: closeCash,
    optionalAppTotal: closeAppTotal,
    surplusShortage,
  });

  const feeBriSource = feeSources.find((fs) => fs.code === 'FEE_BRI');
  const cashbackBklpkSource = feeSources.find((fs) => fs.code === 'CASHBACK_BKLPK');
  const feeBriAmount = feeBriSource ? (feeAmounts[feeBriSource.id] || 0) : 0;
  const cashbackBklpkAmount = cashbackBklpkSource ? (feeAmounts[cashbackBklpkSource.id] || 0) : 0;
  const manualFeeAdditions = feeSources
    .filter((fs) => fs.code !== 'FEE_PUPUT')
    .reduce((sum, fs) => sum + (feeAmounts[fs.id] || 0), 0);
  const expectedClosingWithFeeBri = (recon?.expected_closing_balance ?? 0) + manualFeeAdditions;
  const discrepancy = recon ? closeTotals.totalBalance - expectedClosingWithFeeBri : 0;
  const absDiscrepancy = Math.abs(discrepancy);
  const discrepancyAllocated = discrepancyItems.reduce(
    (sum, item) => sum + Math.max(0, Number(item.amount || 0)),
    0
  );
  const discrepancyRemaining = absDiscrepancy - discrepancyAllocated;
  const validDiscrepancyItems = discrepancyItems.filter(
    (item) => Number(item.amount || 0) > 0 && item.reason.trim() !== ''
  );
  const combinedDiscrepancyReason = validDiscrepancyItems
    .map((item) => `${formatIDR(item.amount)}: ${item.reason.trim()}`)
    .join('; ');

  useEffect(() => {
    if (discrepancy === 0) {
      setDiscrepancyItems((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    const targetAbs = Math.abs(discrepancy);
    setDiscrepancyItems((prev) => {
      if (prev.length === 0) {
        return [{ id: 'disc-1', amount: targetAbs, reason: '' }];
      }
      if (prev.length === 1 && !prev[0].reason.trim() && prev[0].amount !== targetAbs) {
        return [{ ...prev[0], amount: targetAbs }];
      }
      return prev;
    });
  }, [discrepancy]);

  const validateDiscrepancyItems = (): string | null => {
    if (discrepancy === 0) return null;
    if (discrepancyItems.length === 0 || discrepancyAllocated !== absDiscrepancy) {
      return `Total rincian selisih (${formatIDR(discrepancyAllocated)}) harus sama dengan nilai selisih saldo (${formatIDR(absDiscrepancy)}).`;
    }
    const hasInvalidRow = discrepancyItems.some(
      (item) => Number(item.amount || 0) <= 0 || !item.reason.trim()
    );
    if (hasInvalidRow) {
      return 'Setiap baris rincian selisih wajib memiliki nominal lebih dari Rp0 dan keterangan penyebabnya.';
    }
    return null;
  };

  const handleExportTransactionPDF = async () => {
    if (!openShift) return;
    setExportingTxPdf(true);
    const { data, error } = await supabase
      .from('brilink_transactions')
      .select('*, transaction_type:brilink_transaction_types(name)')
      .eq('shift_id', openShift.id)
      .order('transaction_at', { ascending: false });

    setExportingTxPdf(false);
    if (error) {
      setFeedback({ type: 'error', msg: `Gagal memuat transaksi BRILink: ${error.message}` });
      return;
    }

    const list = (data as Array<{
      transaction_at: string;
      reference_number: string | null;
      nominal: number;
      customer_fee: number;
      external_fee: number;
      net_fee: number;
      status: string;
      transaction_type?: { name: string } | null;
    }>) || [];

    const successList = list.filter((tx) => tx.status === 'SUCCESS');
    const totalNominal = successList.reduce((sum, tx) => sum + Number(tx.nominal || 0), 0);
    const totalNetFee = successList.reduce((sum, tx) => sum + Number(tx.net_fee || 0), 0);

    const rows: (string | number)[][] =
      list.length > 0
        ? list.map((tx) => [
            formatDateTimeID(tx.transaction_at),
            tx.transaction_type?.name || '-',
            tx.reference_number || '-',
            formatIDR(tx.nominal),
            formatIDR(tx.customer_fee),
            formatIDR(tx.external_fee),
            formatIDR(tx.net_fee),
            tx.status,
          ])
        : [['Belum ada transaksi BRILink pada shift ini', '-', '-', '-', '-', '-', '-', '-']];

    const branchName = profile?.branch?.name || 'Outlet BRILink';
    const adminName = openShift.employee?.full_name || profile?.full_name || 'Admin';
    const ym = monthlyFeeSummary?.year_month || jakartaCurrentMonth();

    exportToPDF({
      title: `LAPORAN TRANSAKSI BRILINK — ${branchName}`,
      subtitle: `Admin: ${adminName} • Dibuka: ${formatDateTimeID(openShift.opened_at)}`,
      summaryText: `TOTAL BERHASIL: ${successList.length} trx   •   Total Nominal: ${formatIDR(totalNominal)}   •   Total Fee Bersih: ${formatIDR(totalNetFee)}`,
      orientation: 'portrait',
      compact: true,
      filename: `laporan-transaksi-brilink-${ym}`,
      headers: ['Waktu', 'Layanan', 'No. Ref', 'Nominal', 'Admin', 'Pot. Bank', 'Fee Bersih', 'Status'],
      rows,
    });

    setPrintedTxPdf(true);
    try {
      localStorage.setItem(`bb_shift_tx_pdf_${openShift.id}`, '1');
    } catch {
      // Ignore storage errors on restricted browsers
    }
  };

  const handleExportCloseShiftPDF = () => {
    if (!openShift) return;
    if (closeAtm <= 0 && closeCash <= 0 && closeAppTotal <= 0) {
      const warningMsg =
        'Peringatan Keamanan: Nominal pada "1. Modal akhir" belum diisi. Harap lengkapi nominal Modal akhir terlebih dahulu sebelum mencetak PDF Laporan Shift.';
      setFeedback({ type: 'error', msg: warningMsg });
      window.alert(`⚠️ ${warningMsg}`);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const discrepancyError = validateDiscrepancyItems();
    if (discrepancyError) {
      const discrepancyMsg = `Peringatan Keamanan: Terdeteksi Selisih Saldo (${discrepancy > 0 ? '+' : ''}${formatIDR(discrepancy)}). ${discrepancyError}`;
      setFeedback({ type: 'error', msg: discrepancyMsg });
      window.alert(`⚠️ ${discrepancyMsg}`);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const ym = monthlyFeeSummary?.year_month || jakartaCurrentMonth();
    const adminName = openShift.employee?.full_name || profile?.full_name || 'Admin';
    const branchName = profile?.branch?.name || 'Outlet BRILink';

    const reconciliationRows: PDFKeyValueRow[] = recon
      ? [
          {
            label: recon.resolved_adjustment_effect
              ? `Modal Awal (termasuk penyesuaian ${recon.resolved_adjustment_effect >= 0 ? '+' : ''}${formatIDR(recon.resolved_adjustment_effect)})`
              : 'Modal Awal',
            value: formatIDR(recon.opening_total_balance),
            tone: 'navy',
          },
          {
            label: `Fee admin Shift ini (${recon.total_brilink_tx_count} trx)`,
            value: `${recon.net_brilink_cash_flow >= 0 ? '+' : ''}${formatIDR(recon.net_brilink_cash_flow)}`,
            tone: recon.net_brilink_cash_flow >= 0 ? 'emerald' : 'red',
          },
          { label: 'Pengeluaran Operasional (Shift Ini)', value: `-${formatIDR(recon.total_expenses)}`, tone: 'red' },
          ...(feeBriAmount > 0
            ? [{ label: 'Fee BRI', value: `+${formatIDR(feeBriAmount)}`, tone: 'blue' as const }]
            : []),
          {
            label: 'Saldo Seharusnya (Expected)',
            value: formatIDR(expectedClosingWithFeeBri),
            tone: 'blue',
            bold: true,
            dividerBefore: true,
          },
        ]
      : [];

    const storeSummaryRows: PDFKeyValueRow[] = recon
      ? [
          { label: 'Penjualan Produk (Minuman/Aksesoris)', value: formatIDR(recon.total_product_sales), tone: 'emerald' },
          {
            label: 'Laba Kotor Toko (Shift Ini)',
            value: formatIDR(recon.total_product_gross_profit ?? 0),
            tone: 'emerald',
            bold: true,
          },
          { label: 'Pembelian Stok Toko (Tunai)', value: formatIDR(recon.total_cash_purchases), tone: 'slate' },
        ]
      : [];

    const closingBalanceRows: PDFKeyValueRow[] = [
      { label: `ATM ${adminName} (Akhir)`, value: formatIDR(closeAtm), tone: 'navy' },
      { label: 'Cash / Tunai (Akhir)', value: formatIDR(closeCash), tone: 'navy' },
      ...closeApps
        .filter((a) => a.name.trim() !== '')
        .map((a) => ({ label: a.name, value: formatIDR(a.amount), tone: 'navy' as const })),
      ...(surplusShortage !== 0
        ? [
            {
              label: 'Surplus / Minus Tambahan',
              value: `${surplusShortage >= 0 ? '+' : ''}${formatIDR(surplusShortage)}`,
              tone: (surplusShortage >= 0 ? 'emerald' : 'red') as 'emerald' | 'red',
            },
          ]
        : []),
      {
        label: 'Total modal akhir',
        value: formatIDR(closeTotals.totalBalance),
        tone: 'navy',
        bold: true,
        dividerBefore: true,
      },
      { label: 'TOTAL MODAL DILAPORKAN', value: formatIDR(closeTotals.totalReportedBalance), tone: 'blue', bold: true },
      ...(discrepancy !== 0
        ? [
            {
              label: `Selisih Saldo${validDiscrepancyItems.length === 1 ? ` (${validDiscrepancyItems[0].reason.trim()})` : ''}`,
              value: `${discrepancy > 0 ? '+' : ''}${formatIDR(discrepancy)}`,
              tone: 'red' as const,
              bold: true,
            },
            ...(validDiscrepancyItems.length > 1
              ? validDiscrepancyItems.map((item) => ({
                  label: `  • ${item.reason.trim()}`,
                  value: `${discrepancy > 0 ? '+' : '-'}${formatIDR(item.amount)}`,
                  tone: 'red' as const,
                }))
              : []),
          ]
        : []),
    ];

    const totalExpensesMonth = shiftExpenses.reduce((sum, ex) => sum + Number(ex.amount || 0), 0);
    const expenseRows: [string, string, string][] = shiftExpenses.map((ex) => [
      ex.description,
      `${ex.employee?.full_name || adminName} • ${ex.category?.name || 'Operasional'}`,
      `-${formatIDR(ex.amount)}`,
    ]);

    const operationalChecks: [string, string, string][] = [
      ['Mesin EDC', edcStatus === 'NORMAL' ? 'Normal' : 'Bermasalah', edcNotes.trim() || '-'],
      ['CCTV', cctvStatus === 'NORMAL' ? 'Normal' : 'Bermasalah', cctvNotes.trim() || '-'],
      ['Aplikasi Lain', flipStatus === 'NORMAL' ? 'Normal' : 'Bermasalah', flipNotes.trim() || '-'],
      ['LINGKUNGAN OUTLET', envStatus === 'NORMAL' ? 'Normal' : 'Bermasalah', envNotes.trim() || '-'],
    ];

    const todayIso = jakartaTodayISO();
    const todayTotalBrilinkFee = todayFeeAccounts.reduce((sum, acc) => sum + acc.total_brilink_fee, 0);
    const todayTotalFeeBri = savedTodayFeeBri + feeBriAmount;
    const todaySavedSurplus = todaySurplusReports.reduce((sum, r) => sum + Number(r.surplus_shortage || 0), 0);
    const hasClosingInput = closeAtm > 0 || closeCash > 0 || closeAppTotal > 0;
    const activeShiftDiscrepancy = hasClosingInput ? discrepancy : 0;
    const todayTotalSurplus = todaySavedSurplus + activeShiftDiscrepancy + surplusShortage;

    const todayFeeRows: [string, string, string][] = todayFeeAccounts.map((acc) => [
      `${acc.full_name} (@${acc.username})`,
      `${acc.tx_count} trx berhasil`,
      `+${formatIDR(acc.total_brilink_fee)}`,
    ]);

    const todaySummaryRows: PDFKeyValueRow[] = [
      { label: 'Total Fee BRILink Hari Ini', value: `+${formatIDR(todayTotalBrilinkFee)}`, tone: 'emerald' },
      {
        label: `Fee BRI Hari Ini${feeBriAmount > 0 ? ' (+ input shift ini)' : ''}`,
        value: `+${formatIDR(todayTotalFeeBri)}`,
        tone: 'blue',
      },
      ...todaySurplusReports.map((r) => ({
        label: `Surplus / Minus (${r.employee?.full_name || 'Shift Sebelumnya'})`,
        value: `${r.surplus_shortage > 0 ? '+' : ''}${formatIDR(r.surplus_shortage)}`,
        tone: (r.surplus_shortage > 0 ? 'emerald' : 'red') as 'emerald' | 'red',
      })),
      ...(activeShiftDiscrepancy !== 0
        ? validDiscrepancyItems.length > 1
          ? validDiscrepancyItems.map((item) => ({
              label: `Selisih Saldo Shift Ini (${item.reason.trim()})`,
              value: `${activeShiftDiscrepancy > 0 ? '+' : '-'}${formatIDR(item.amount)}`,
              tone: (activeShiftDiscrepancy > 0 ? 'emerald' : 'red') as 'emerald' | 'red',
            }))
          : [
              {
                label: `Selisih Saldo Shift Ini${combinedDiscrepancyReason ? ` (${validDiscrepancyItems[0]?.reason.trim() || combinedDiscrepancyReason})` : ''}`,
                value: `${activeShiftDiscrepancy > 0 ? '+' : ''}${formatIDR(activeShiftDiscrepancy)}`,
                tone: (activeShiftDiscrepancy > 0 ? 'emerald' : 'red') as 'emerald' | 'red',
              },
            ]
        : []),
      ...(surplusShortage !== 0
        ? [
            {
              label: `Surplus / Minus Shift Ini${surplusRemark.trim() ? ` (${surplusRemark.trim()})` : ''}`,
              value: `${surplusShortage > 0 ? '+' : ''}${formatIDR(surplusShortage)}`,
              tone: (surplusShortage > 0 ? 'emerald' : 'red') as 'emerald' | 'red',
            },
          ]
        : []),
      {
        label: 'Total Surplus / Minus Cabang (Hari Ini)',
        value: `${todayTotalSurplus > 0 ? '+' : ''}${formatIDR(todayTotalSurplus)}`,
        tone: todayTotalSurplus > 0 ? 'emerald' : todayTotalSurplus < 0 ? 'red' : 'slate',
        bold: true,
        dividerBefore: true,
      },
    ];

    const monthlyFeeAccounts: [string, string, string][] = (monthlyFeeSummary?.accounts || []).map((acc) => [
      `${acc.full_name} (@${acc.username})`,
      `${acc.tx_count} trx berhasil`,
      `+${formatIDR(acc.total_brilink_fee)}`,
    ]);

    const totalFeeBriMonth = (monthlyFeeSummary?.branch_total_fee_bri || 0) + feeBriAmount;
    const grandTotalFee = (monthlyFeeSummary?.branch_total_fee || 0) + totalFeeBriMonth;
    const monthlyFeeSummaryRows: PDFKeyValueRow[] = monthlyFeeSummary
      ? [
          { label: 'Total Laba BRILink Outlet', value: `+${formatIDR(monthlyFeeSummary.branch_total_fee)}`, tone: 'navy' },
          {
            label: `Total fee BRI${feeBriAmount > 0 ? ' (+ input shift ini)' : ''}`,
            value: `+${formatIDR(totalFeeBriMonth)}`,
            tone: 'blue',
          },
          {
            label: 'FEE FINAL OUTLET',
            value: `+${formatIDR(grandTotalFee)}`,
            tone: 'emerald',
            bold: true,
            dividerBefore: true,
          },
        ]
      : [];

    exportCloseShiftPDF({
      branchName,
      shiftLabel: 'Shift Aktif',
      employeeName: adminName,
      openedAt: formatDateTimeID(openShift.opened_at),
      printedAt: formatDateTimeID(new Date().toISOString()),
      yearMonth: ym,
      reconciliationRows,
      storeSummaryRows: [],
      closingBalanceRows,
      expenseTotalLabel: formatIDR(totalExpensesMonth),
      expenseRows,
      operationalChecks,
      todayDateLabel: todayIso,
      todayFeeAccounts: todayFeeRows,
      todaySummaryRows,
      monthlyFeeAccounts,
      monthlyFeeSummaryRows,
      filename: `laporan-tutup-shift-${ym}`,
    });

    setPrintedShiftPdf(true);
    try {
      localStorage.setItem(`bb_shift_report_pdf_${openShift.id}`, '1');
    } catch {
      // Ignore storage errors on restricted browsers
    }
  };

  const handleOpenShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) return;
    if (openTotal.totalBalance <= 0) {
      setFeedback({
        type: 'error',
        msg: 'Total saldo awal tidak boleh Rp0. Silakan isi manual Saldo ATM, Cash, dan Aplikasi terlebih dahulu.',
      });
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    const { error } = await supabase.rpc('rpc_open_shift', {
      p_shift_type: shiftType,
      p_atm_puput: openAtm,
      p_cash: openCash,
      p_amanah_bklpk: openAppTotal,
      p_notes: openNotes.trim(),
      p_app_balances: openApps.filter((a) => a.name.trim() !== ''),
    });
    if (error) {
      setFeedback({ type: 'error', msg: error.message });
    } else {
      setFeedback({ type: 'success', msg: 'Shift berhasil dibuka dan saldo awal tercatat.' });
      setGreetingModal({
        mode: 'OPEN',
        employeeName: profile?.full_name || 'Admin',
        branchName: profile?.branch?.name || 'Outlet BRILink',
        shiftLabel: shiftType === 'MORNING' ? 'Shift Pagi' : 'Shift Siang',
        openingBalance: openTotal.totalBalance,
        openedTimeLabel: new Date().toLocaleTimeString('id-ID', {
          hour: '2-digit',
          minute: '2-digit',
          timeZone: 'Asia/Jakarta',
        }) + ' WIB',
      });
      setOpenAtm(0);
      setOpenCash(0);
      setOpenApps([]);
      setOpenNotes('');
      await loadData();
    }
    setSubmitting(false);
  };

  const handleCloseShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline || !openShift) return;
    if (!printedTxPdf || !printedShiftPdf) {
      const missing = [
        !printedTxPdf && 'PDF Laporan Transaksi',
        !printedShiftPdf && 'PDF Laporan Shift',
      ]
        .filter(Boolean)
        .join(' dan ');
      const printMsg = `Wajib cetak laporan terlebih dahulu sebelum tutup shift! Belum dicetak: ${missing}.`;
      setFeedback({ type: 'error', msg: printMsg });
      window.alert(`⚠️ ${printMsg}`);
      return;
    }
    const discrepancyError = validateDiscrepancyItems();
    if (discrepancyError) {
      setFeedback({
        type: 'error',
        msg: discrepancyError,
      });
      return;
    }

    setSubmitting(true);
    setFeedback(null);

    const autoAdminFeeIds = new Set(
      feeSources.filter((fs) => fs.code === 'FEE_PUPUT').map((fs) => fs.id)
    );
    const feeItems = Object.entries(feeAmounts)
      .filter(([id, amt]) => amt !== 0 && !autoAdminFeeIds.has(id))
      .map(([fee_source_id, amount]) => ({ fee_source_id, amount }));

    const surplusRemarkPrefix =
      surplusShortage !== 0 || surplusRemark.trim()
        ? `[${surplusType === 'MINUS' ? 'Minus' : 'Surplus'} ${surplusShortage >= 0 ? '+' : ''}${formatIDR(surplusShortage)}${surplusRemark.trim() ? `: ${surplusRemark.trim()}` : ''}]`
        : '';
    const combinedCloseNotes = [surplusRemarkPrefix, closeNotes.trim()].filter(Boolean).join(' • ');

    const { error } = await supabase.rpc('rpc_close_shift', {
      p_shift_id: openShift.id,
      p_atm_puput: closeAtm,
      p_cash: closeCash,
      p_amanah_bklpk: closeAppTotal,
      p_surplus_shortage: surplusShortage,
      p_discrepancy_reason: combinedDiscrepancyReason,
      p_edc_status: edcStatus,
      p_edc_notes: edcNotes.trim(),
      p_cctv_status: cctvStatus,
      p_cctv_notes: cctvNotes.trim(),
      p_flip_status: flipStatus,
      p_flip_notes: flipNotes.trim(),
      p_environment_status: envStatus,
      p_environment_notes: envNotes.trim(),
      p_fee_items: feeItems,
      p_notes: combinedCloseNotes,
      p_app_balances: closeApps.filter((a) => a.name.trim() !== ''),
      p_discrepancy_items:
        discrepancy !== 0
          ? validDiscrepancyItems.map((item) => ({
              amount: item.amount,
              reason: item.reason.trim(),
            }))
          : [],
    });

    if (error) {
      setFeedback({ type: 'error', msg: error.message });
    } else {
      try {
        localStorage.removeItem(`bb_shift_tx_pdf_${openShift.id}`);
        localStorage.removeItem(`bb_shift_report_pdf_${openShift.id}`);
      } catch {
        // Ignore storage errors
      }
      setFeedback({
        type: 'success',
        msg: 'Laporan tutup shift berhasil disimpan! Saldo otomatis diteruskan ke layar Serah Terima Shift.',
      });
      setGreetingModal({
        mode: 'CLOSE',
        employeeName: profile?.full_name || openShift.employee?.full_name || 'Admin',
        branchName: profile?.branch?.name || 'Outlet BRILink',
        txCount: recon?.total_brilink_tx_count ?? 0,
        netFee: recon?.total_brilink_net_fee ?? 0,
        discrepancy,
      });
      setCloseAtm(0);
      setCloseCash(0);
      setCloseApps([]);
      setSurplusType('SURPLUS');
      setSurplusAmount(0);
      setSurplusRemark('');
      setShowSurplusPanel(false);
      setDiscrepancyItems([]);
      setFeeAmounts({});
      setCloseNotes('');
      await loadData();
    }
    setSubmitting(false);
  };

  return (
    <EmployeeLayout title="Laporan Shift & Saldo">
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-200/80 p-1">
          <button
            type="button"
            onClick={() => setTab('active')}
            className={`flex items-center justify-center gap-2 rounded-lg py-2.5 text-sm font-bold ${
              tab === 'active' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600'
            }`}
          >
            <ClipboardCheck className="h-4 w-4" /> Shift Aktif
          </button>
          <button
            type="button"
            onClick={() => setTab('history')}
            className={`flex items-center justify-center gap-2 rounded-lg py-2.5 text-sm font-bold ${
              tab === 'history' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600'
            }`}
          >
            <History className="h-4 w-4" /> Riwayat Shift
          </button>
        </div>

        {feedback && (
          <AlertBanner
            type={feedback.type}
            message={feedback.msg}
            onDismiss={() => setFeedback(null)}
          />
        )}

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Memuat data shift...</div>
        ) : tab === 'active' ? (
          !openShift ? (
            /* OPEN SHIFT FORM */
            <form
              onSubmit={handleOpenShift}
              className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <div className="flex items-center gap-2 text-base font-bold text-slate-900">
                <LockOpen className="h-5 w-5 text-blue-600" /> Buka Shift Baru
              </div>
              {gate.hasPendingHandover && <ShiftGateBanner gate={gate} />}

              {prefillSource ? (
                <div className="rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs text-blue-900">
                  Nominal saldo awal otomatis diisi dari <strong>{prefillSource}</strong>. Periksa kembali fisik uang &amp; saldo sebelum membuka shift.
                </div>
              ) : (
                <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-900">
                  Awal bulan baru / belum ada saldo shift bulan ini: silakan isi manual <strong>Saldo ATM, Cash, dan Aplikasi</strong> sebelum membuka shift (tidak boleh Rp0).
                </div>
              )}

              <div className="space-y-3">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Saldo Utama (Wajib)
                </div>
                <CurrencyInput
                  label={`Saldo ATM ${profile?.full_name || 'Admin'} (Awal)`}
                  value={openAtm}
                  onChange={setOpenAtm}
                  required
                />
                <CurrencyInput label="Saldo Cash / Tunai (Awal)" value={openCash} onChange={setOpenCash} required />
              </div>

              <OptionalAppBalancesInput
                apps={openApps}
                onChange={(next) => {
                  setOpenApps(next);
                  setOpenAppsFromPrev(false);
                }}
                savedAppNames={savedBranchAppNames}
                isFromPreviousShift={openAppsFromPrev}
                title="Aplikasi Opsional / Tambahan"
              />

              <div className="flex items-center justify-between rounded-2xl bg-[#102A56] p-4 text-white">
                <span className="text-xs font-bold uppercase tracking-wider text-blue-200">
                  TOTAL SALDO AWAL
                </span>
                <span className="text-2xl font-extrabold tabular-nums text-white">
                  {formatIDR(openTotal.totalBalance)}
                </span>
              </div>

              <div className="space-y-1">
                <label className="block text-sm font-medium text-slate-700">Catatan Pembukaan (Opsional)</label>
                <input
                  type="text"
                  value={openNotes}
                  onChange={(e) => setOpenNotes(e.target.value)}
                  placeholder="Catatan kondisi awal shift..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={submitting || !isOnline || gate.hasPendingHandover || openTotal.totalBalance <= 0}
                className="w-full rounded-xl bg-blue-600 py-3.5 text-base font-bold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {submitting ? 'Membuka Shift...' : 'Buka Shift & Simpan Saldo Awal'}
              </button>
            </form>
          ) : (
            /* CLOSE SHIFT FORM */
            <form onSubmit={handleCloseShift} className="space-y-5">
              {/* Live Reconciliation Summary */}
              {recon && (
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div className="mb-3 flex items-center justify-between">
                    <div>
                      <div className="text-base font-bold text-slate-900">
                        Shift Sedang Aktif
                      </div>
                      <div className="text-xs text-slate-500">
                        Dibuka: {formatDateTimeID(openShift.opened_at)} oleh {openShift.employee?.full_name}
                      </div>
                    </div>
                    <StatusBadge status="OPEN" />
                  </div>

                  <div className="space-y-1.5 rounded-xl bg-slate-50 p-3.5 text-sm">
                    <div className="mb-1 text-[11px] font-bold uppercase tracking-wider text-[#102A56]">
                      Rekonsiliasi Saldo BRILink
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">
                        Modal Awal
                        {Boolean(recon.resolved_adjustment_effect) && (
                          <span className="ml-1 text-[11px] font-semibold text-blue-600">
                            (termasuk surplus/minus {(recon.resolved_adjustment_effect ?? 0) >= 0 ? '+' : ''}
                            {formatIDR(recon.resolved_adjustment_effect ?? 0)})
                          </span>
                        )}
                      </span>
                      <span className="font-semibold tabular-nums">{formatIDR(recon.opening_total_balance)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">
                        Fee admin Shift ini ({recon.total_brilink_tx_count} trx)
                      </span>
                      <span className={`font-bold tabular-nums ${recon.net_brilink_cash_flow >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                        {recon.net_brilink_cash_flow >= 0 ? '+' : ''}{formatIDR(recon.net_brilink_cash_flow)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Pengeluaran Operasional (Shift Ini)</span>
                      <span className="font-semibold tabular-nums text-red-700">
                        -{formatIDR(recon.total_expenses)}
                      </span>
                    </div>
                    {feeBriAmount > 0 && (
                      <div className="flex justify-between">
                        <span className="text-slate-600">Tambahan Fee BRI (Manual)</span>
                        <span className="font-bold tabular-nums text-[#2563EB]">
                          +{formatIDR(feeBriAmount)}
                        </span>
                      </div>
                    )}
                    {cashbackBklpkAmount > 0 && (
                      <div className="flex justify-between">
                        <span className="text-slate-600">Tambahan Cashback BKLPK</span>
                        <span className="font-bold tabular-nums text-[#2563EB]">
                          +{formatIDR(cashbackBklpkAmount)}
                        </span>
                      </div>
                    )}
                    <div className="mt-2 flex justify-between border-t border-slate-200 pt-2 text-base font-bold">
                      <span className="text-[#102A56]">Saldo Seharusnya (Expected)</span>
                      <span className="tabular-nums text-[#2563EB]">
                        {formatIDR(expectedClosingWithFeeBri)}
                      </span>
                    </div>

                    {feeBriSource && (
                      <div className="mt-3 border-t border-slate-200 pt-3">
                        <CurrencyInput
                          label="Fee BRI (Isi Manual)"
                          value={feeAmounts[feeBriSource.id] || 0}
                          onChange={(val) =>
                            setFeeAmounts((prev) => ({ ...prev, [feeBriSource.id]: val }))
                          }
                          helperText="Otomatis menambah Saldo Seharusnya (Expected) & tercatat ke Fee BRI"
                        />
                      </div>
                    )}
                  </div>

                  {/* Itemized Expenses Recorded During This Shift */}
                  <div className="mt-4 rounded-xl border border-slate-200 bg-white p-3.5">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#102A56]">
                        <Receipt className="h-3.5 w-3.5 text-[#DC2626]" />
                        Rincian Pengeluaran Shift Ini ({shiftExpenses.length})
                      </span>
                      <Link
                        to="/employee/expenses"
                        className="inline-flex items-center gap-1 rounded-lg bg-[#DC2626]/10 px-2.5 py-1 text-[11px] font-bold text-[#DC2626] hover:bg-[#DC2626]/20"
                      >
                        <Plus className="h-3 w-3" /> Catat Pengeluaran
                      </Link>
                    </div>
                    {shiftExpenses.length === 0 ? (
                      <p className="text-xs text-slate-400">
                        Belum ada pengeluaran operasional yang dicatat pada shift ini.
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-100 text-xs">
                        {shiftExpenses.map((ex) => (
                          <div key={ex.id} className="flex items-center justify-between py-2">
                            <div>
                              <div className="font-semibold text-[#102A56]">{ex.description}</div>
                              <div className="text-[11px] text-slate-500">{ex.category?.name}</div>
                            </div>
                            <span className="font-bold tabular-nums text-[#DC2626]">
                              -{formatIDR(ex.amount)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Actual Closing Balances */}
              <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <h3 className="text-base font-bold text-slate-900">1. Modal akhir</h3>
                <div className="space-y-3">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Saldo Utama (Wajib)
                  </div>
                  <CurrencyInput
                    label={`ATM ${openShift?.employee?.full_name || profile?.full_name || 'Admin'} (Akhir)`}
                    value={closeAtm}
                    onChange={setCloseAtm}
                    required
                  />
                  <CurrencyInput label="Cash / Tunai (Akhir)" value={closeCash} onChange={setCloseCash} required />
                </div>

                <OptionalAppBalancesInput
                  apps={closeApps}
                  onChange={setCloseApps}
                  savedAppNames={savedBranchAppNames}
                  title="Aplikasi Opsional / Tambahan (Akhir)"
                />

                {showSurplusPanel ? (
                  <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-slate-900">
                        Surplus / Minus Tambahan (Opsional)
                      </span>
                      <div className="flex items-center gap-2">
                        {surplusAmount > 0 && (
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums ${
                              surplusType === 'MINUS'
                                ? 'bg-red-100 text-red-700'
                                : 'bg-emerald-100 text-emerald-700'
                            }`}
                          >
                            {surplusType === 'MINUS' ? '-' : '+'}
                            {formatIDR(surplusAmount)}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => setShowSurplusPanel(false)}
                          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100"
                        >
                          Tutup
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setSurplusType('SURPLUS')}
                        className={`rounded-xl border py-2.5 text-xs font-bold transition ${
                          surplusType === 'SURPLUS'
                            ? 'border-emerald-600 bg-emerald-600 text-white shadow-xs'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        + Surplus (Lebih)
                      </button>
                      <button
                        type="button"
                        onClick={() => setSurplusType('MINUS')}
                        className={`rounded-xl border py-2.5 text-xs font-bold transition ${
                          surplusType === 'MINUS'
                            ? 'border-red-600 bg-red-600 text-white shadow-xs'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        − Minus (Kurang)
                      </button>
                    </div>

                    <CurrencyInput
                      label={surplusType === 'MINUS' ? 'Nominal Minus (Kurang)' : 'Nominal Surplus (Lebih)'}
                      value={surplusAmount}
                      onChange={(v) => setSurplusAmount(Math.abs(v))}
                    />

                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-slate-700">
                        Remark / Keterangan {surplusType === 'MINUS' ? 'Minus' : 'Surplus'} (Opsional)
                      </label>
                      <input
                        type="text"
                        value={surplusRemark}
                        onChange={(e) => setSurplusRemark(e.target.value)}
                        placeholder={
                          surplusType === 'MINUS'
                            ? 'Contoh: Kurang kembalian pelanggan / selisih pecahan...'
                            : 'Contoh: Lebih uang kembalian / tips pelanggan...'
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                      />
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowSurplusPanel(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-dashed border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 transition hover:border-blue-300 hover:bg-blue-50/60 hover:text-blue-700"
                  >
                    <Plus className="h-3.5 w-3.5" /> Tambah Surplus / Minus Tambahan (Opsional)
                    {surplusAmount > 0 && (
                      <span
                        className={`ml-1 rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums ${
                          surplusType === 'MINUS'
                            ? 'bg-red-100 text-red-700'
                            : 'bg-emerald-100 text-emerald-700'
                        }`}
                      >
                        {surplusType === 'MINUS' ? '-' : '+'}
                        {formatIDR(surplusAmount)}
                      </span>
                    )}
                  </button>
                )}

                <div className="space-y-1.5 rounded-xl bg-slate-100 p-3.5 text-sm">
                  <div className="flex justify-between">
                    <span className="font-medium text-slate-700">Total modal akhir</span>
                    <span className="font-bold tabular-nums text-slate-900">
                      {formatIDR(closeTotals.totalBalance)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="font-medium text-slate-700">TOTAL MODAL DILAPORKAN</span>
                    <span className="font-bold tabular-nums text-blue-800">
                      {formatIDR(closeTotals.totalReportedBalance)}
                    </span>
                  </div>
                </div>

                {discrepancy !== 0 && (
                  <div className="space-y-3 rounded-xl border border-red-300 bg-red-50 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-sm font-bold text-red-800">
                        <AlertTriangle className="h-4 w-4 shrink-0" />
                        Terdeteksi Selisih Saldo ({discrepancy > 0 ? 'Surplus' : 'Minus'}):{' '}
                        {discrepancy > 0 ? '+' : ''}
                        {formatIDR(discrepancy)}
                      </div>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums ${
                          discrepancyRemaining === 0
                            ? 'bg-emerald-100 text-emerald-800'
                            : discrepancyRemaining > 0
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-red-200 text-red-900'
                        }`}
                      >
                        {discrepancyRemaining === 0
                          ? 'Total rincian sudah pas'
                          : discrepancyRemaining > 0
                            ? `Sisa belum dirinci: ${formatIDR(discrepancyRemaining)}`
                            : `Kelebihan rincian: ${formatIDR(Math.abs(discrepancyRemaining))}`}
                      </span>
                    </div>
                    <p className="text-xs text-red-700">
                      Rincikan penyebab selisih agar totalnya pas <strong>{formatIDR(absDiscrepancy)}</strong>. Setiap baris akan dicatat terpisah di menu Surplus / Minus agar bisa diselesaikan masing-masing.
                    </p>

                    <div className="space-y-2">
                      {discrepancyItems.map((item, idx) => (
                        <div
                          key={item.id}
                          className="grid grid-cols-1 gap-2 rounded-lg border border-red-200 bg-white p-2.5 sm:grid-cols-[180px_1fr_auto] sm:items-end"
                        >
                          <div>
                            <CurrencyInput
                              label={`Nominal #${idx + 1}`}
                              value={item.amount}
                              onChange={(val) =>
                                setDiscrepancyItems((prev) =>
                                  prev.map((row) => (row.id === item.id ? { ...row, amount: val } : row))
                                )
                              }
                              placeholder="Nominal"
                            />
                          </div>
                          <div className="space-y-1.5">
                            <label className="block text-sm font-semibold text-[#102A56]">
                              Penyebab Selisih <span className="text-[#DC2626]">*</span>
                            </label>
                            <input
                              type="text"
                              value={item.reason}
                              onChange={(e) =>
                                setDiscrepancyItems((prev) =>
                                  prev.map((row) =>
                                    row.id === item.id ? { ...row, reason: e.target.value } : row
                                  )
                                )
                              }
                              placeholder={
                                idx === 0
                                  ? 'Contoh: Salah TF ke atas nama Budi'
                                  : 'Contoh: Belum ditemukan'
                              }
                              className="w-full rounded-xl border border-red-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-800 focus:border-red-400 focus:outline-none"
                            />
                          </div>
                          {discrepancyItems.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setDiscrepancyItems((prev) => prev.filter((row) => row.id !== item.id))
                              }
                              title="Hapus baris rincian"
                              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-red-200 text-red-600 hover:bg-red-100"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>

                    {discrepancyRemaining > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setDiscrepancyItems((prev) => [
                            ...prev,
                            {
                              id: `disc-${Date.now()}-${prev.length + 1}`,
                              amount: discrepancyRemaining,
                              reason: '',
                            },
                          ])
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-bold text-red-700 hover:bg-red-100"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Tambah Rincian ({formatIDR(discrepancyRemaining)})
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Independent Fee Source Entries */}
              <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-bold text-[#102A56]">
                    2. Catatan Akumulasi Fee per Sumber (Opsional)
                  </h3>
                  {recon && (
                    <span className="rounded-lg bg-[#16A34A]/10 px-2.5 py-1 text-xs font-bold tabular-nums text-[#16A34A]">
                      Fee Transaksi Shift: +{formatIDR(recon.total_brilink_net_fee)}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500">
                  Fee transaksi BRILink sudah otomatis dan Fee BRI dicatat di box Rekonsiliasi Saldo BRILink. Gunakan kolom di bawah ini untuk Cashback BKLPK atau sumber lainnya.
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {feeSources
                    .filter((fs) => fs.code !== 'FEE_BRI')
                    .map((fs) => {
                    if (fs.code === 'FEE_PUPUT') {
                      const autoFee = recon?.total_brilink_net_fee ?? 0;
                      return (
                        <div key={fs.id} className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <label className="block text-sm font-semibold text-[#102A56]">
                              Fee {profile?.full_name || 'Admin'}
                            </label>
                            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                              Otomatis
                            </span>
                          </div>
                          <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5">
                            <span className="text-xs font-medium text-emerald-800">Rp</span>
                            <span className="text-base font-extrabold tabular-nums text-[#102A56]">
                              {formatIDR(autoFee).replace(/^Rp\s?/, '')}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500">
                            Diambil otomatis dari keuntungan transaksi BRILink shift ini.
                          </p>
                        </div>
                      );
                    }
                    return (
                      <CurrencyInput
                        key={fs.id}
                        label={fs.name}
                        value={feeAmounts[fs.id] || 0}
                        onChange={(val) =>
                          setFeeAmounts((prev) => ({ ...prev, [fs.id]: val }))
                        }
                      />
                    );
                  })}
                </div>
              </div>

              {/* 3. Akumulasi Total Pengeluaran (Otomatis dari Akun Admin) */}
              {(() => {
                const totalShiftExpenses = shiftExpenses.reduce((sum, ex) => sum + Number(ex.amount || 0), 0);
                const expensesByAdmin = shiftExpenses.reduce<
                  Record<string, { adminName: string; total: number; items: Expense[] }>
                >((acc, ex) => {
                  const key = ex.employee_id || 'unknown';
                  const adminName = ex.employee?.full_name || profile?.full_name || 'Admin';
                  if (!acc[key]) {
                    acc[key] = { adminName, total: 0, items: [] };
                  }
                  acc[key].total += Number(ex.amount || 0);
                  acc[key].items.push(ex);
                  return acc;
                }, {});
                const adminGroups = Object.values(expensesByAdmin);

                return (
                  <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-base font-bold text-[#102A56]">
                          3. Akumulasi Total Pengeluaran
                        </h3>
                        <p className="text-xs text-slate-500">
                          Diambil otomatis dari rekap bulanan pengeluaran cabang ({jakartaCurrentMonth()}).
                        </p>
                      </div>
                      <Link
                        to="/employee/expenses"
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#DC2626]/10 px-2.5 py-1.5 text-xs font-bold text-[#DC2626] hover:bg-[#DC2626]/20"
                      >
                        <Plus className="h-3.5 w-3.5" /> Catat Pengeluaran
                      </Link>
                    </div>

                    {/* Auto-accumulated Total Field */}
                    <div className="space-y-1">
                      <label className="block text-xs font-semibold text-slate-600">
                        Total Akumulasi Pengeluaran Bulan Ini ({jakartaCurrentMonth()})
                      </label>
                      <div className="flex items-center justify-between rounded-xl border border-red-200 bg-red-50/70 px-4 py-3">
                        <span className="text-xs font-semibold text-red-700">
                          {shiftExpenses.length} transaksi pengeluaran tercatat
                        </span>
                        <span className="text-lg font-extrabold tabular-nums text-[#DC2626]">
                          {formatIDR(totalShiftExpenses)}
                        </span>
                      </div>
                    </div>

                    {/* Detailed Breakdown per Admin Account */}
                    {adminGroups.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-3.5 text-center text-xs text-slate-500">
                        Belum ada data pengeluaran dari akun{' '}
                        <strong className="text-slate-700">{profile?.full_name || 'Admin'}</strong> pada shift ini.
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {adminGroups.map((group) => (
                          <div
                            key={group.adminName}
                            className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50/60"
                          >
                            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-100/80 px-3.5 py-2 text-xs">
                              <span className="font-bold text-[#102A56]">
                                Akun: {group.adminName} ({group.items.length} item)
                              </span>
                              <span className="font-extrabold tabular-nums text-[#DC2626]">
                                -{formatIDR(group.total)}
                              </span>
                            </div>
                            <div className="divide-y divide-slate-200/70 bg-white px-3.5 text-xs">
                              {group.items.map((ex) => (
                                <div key={ex.id} className="flex items-center justify-between py-2.5">
                                  <div className="min-w-0 pr-3">
                                    <div className="font-semibold text-slate-800">{ex.description}</div>
                                    <div className="text-[11px] text-slate-500">
                                      {ex.category?.name || 'Operasional'} • {formatDateTimeID(ex.created_at)}
                                      {ex.notes ? ` • ${ex.notes}` : ''}
                                    </div>
                                  </div>
                                  <span className="shrink-0 font-bold tabular-nums text-[#DC2626]">
                                    -{formatIDR(ex.amount)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Operational Checks */}
              <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <h3 className="text-base font-bold text-slate-900">4. Pemeriksaan Operasional</h3>
                {[
                  { label: 'Mesin EDC', status: edcStatus, setStatus: setEdcStatus, notes: edcNotes, setNotes: setEdcNotes },
                  { label: 'CCTV', status: cctvStatus, setStatus: setCctvStatus, notes: cctvNotes, setNotes: setCctvNotes },
                  { label: 'Aplikasi Lain', status: flipStatus, setStatus: setFlipStatus, notes: flipNotes, setNotes: setFlipNotes },
                  { label: 'LINGKUNGAN OUTLET', status: envStatus, setStatus: setEnvStatus, notes: envNotes, setNotes: setEnvNotes },
                ].map((item) => (
                  <div key={item.label} className="space-y-1.5 rounded-xl border border-slate-200 p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-slate-800">{item.label}</span>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => item.setStatus('NORMAL')}
                          className={`rounded-lg px-3 py-1 text-xs font-bold ${
                            item.status === 'NORMAL'
                              ? 'bg-emerald-600 text-white'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          Normal
                        </button>
                        <button
                          type="button"
                          onClick={() => item.setStatus('PROBLEM')}
                          className={`rounded-lg px-3 py-1 text-xs font-bold ${
                            item.status === 'PROBLEM'
                              ? 'bg-red-600 text-white'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          Bermasalah
                        </button>
                      </div>
                    </div>
                    {item.status === 'PROBLEM' && (
                      <input
                        type="text"
                        value={item.notes}
                        onChange={(e) => item.setNotes(e.target.value)}
                        placeholder={`Jelaskan kendala ${item.label}...`}
                        className="w-full rounded-lg border border-red-300 px-3 py-2 text-xs"
                        required
                      />
                    )}
                  </div>
                ))}
              </div>

              {/* FEE HARI INI PER ADMIN, FEE BRI HARI INI & SURPLUS / MINUS CABANG */}
              {(() => {
                const todayTotalBrilinkFee = todayFeeAccounts.reduce((sum, acc) => sum + acc.total_brilink_fee, 0);
                const todayTotalFeeBri = savedTodayFeeBri + feeBriAmount;
                const todaySavedSurplus = todaySurplusReports.reduce(
                  (sum, r) => sum + Number(r.surplus_shortage || 0),
                  0
                );
                const hasClosingInput = closeAtm > 0 || closeCash > 0 || closeAppTotal > 0;
                const activeShiftDiscrepancy = hasClosingInput ? discrepancy : 0;
                const todayTotalSurplus = todaySavedSurplus + activeShiftDiscrepancy + surplusShortage;
                return (
                  <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-base font-bold text-[#102A56]">
                          FEE HARI INI PER ADMIN &amp; SURPLUS / MINUS ({jakartaTodayISO()})
                        </h3>
                        <p className="text-xs text-slate-500">
                          Rekap laba BRILink per akun admin, Fee BRI, dan Surplus/Minus cabang hari ini.
                        </p>
                      </div>
                      <span className="rounded-lg bg-emerald-50 px-3 py-1.5 text-xs font-extrabold tabular-nums text-emerald-700">
                        Total Fee Hari Ini: +{formatIDR(todayTotalBrilinkFee + todayTotalFeeBri)}
                      </span>
                    </div>

                    {todayFeeAccounts.length === 0 ? (
                      <div className="rounded-xl border border-slate-200 bg-[#F3F6FA]/70 px-3.5 py-3 text-xs text-slate-500">
                        Belum ada transaksi BRILink hari ini.
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-[#F3F6FA]/70 px-3.5">
                        {todayFeeAccounts.map((acc) => (
                          <div key={acc.employee_id} className="flex items-center justify-between py-3 text-sm">
                            <div>
                              <div className="font-bold text-[#102A56]">{acc.full_name}</div>
                              <div className="text-xs text-slate-500">
                                @{acc.username} • {acc.tx_count} trx berhasil hari ini
                              </div>
                            </div>
                            <span className="text-base font-extrabold tabular-nums text-[#16A34A]">
                              +{formatIDR(acc.total_brilink_fee)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm">
                      <div className="flex items-center justify-between text-slate-600">
                        <span>Total Fee BRILink Hari Ini</span>
                        <span className="font-bold tabular-nums text-[#16A34A]">
                          +{formatIDR(todayTotalBrilinkFee)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-slate-600">
                        <span>
                          Fee BRI Hari Ini
                          {feeBriAmount > 0 ? ' (+ input shift ini)' : ''}
                        </span>
                        <span className="font-bold tabular-nums text-[#2563EB]">
                          +{formatIDR(todayTotalFeeBri)}
                        </span>
                      </div>
                      {todaySurplusReports.map((r) => (
                        <div key={r.id} className="flex items-center justify-between text-xs text-slate-600">
                          <span>Surplus / Minus ({r.employee?.full_name || 'Shift Sebelumnya'})</span>
                          <span
                            className={`font-bold tabular-nums ${
                              r.surplus_shortage >= 0 ? 'text-emerald-700' : 'text-red-600'
                            }`}
                          >
                            {r.surplus_shortage > 0 ? '+' : ''}
                            {formatIDR(r.surplus_shortage)}
                          </span>
                        </div>
                      ))}
                      {activeShiftDiscrepancy !== 0 &&
                        (validDiscrepancyItems.length > 1 ? (
                          validDiscrepancyItems.map((item) => (
                            <div key={item.id} className="flex items-center justify-between text-xs text-slate-600">
                              <span>Selisih Saldo Shift Ini ({item.reason.trim()})</span>
                              <span
                                className={`font-bold tabular-nums ${
                                  activeShiftDiscrepancy >= 0 ? 'text-emerald-700' : 'text-red-600'
                                }`}
                              >
                                {activeShiftDiscrepancy > 0 ? '+' : '-'}
                                {formatIDR(item.amount)}
                              </span>
                            </div>
                          ))
                        ) : (
                          <div className="flex items-center justify-between text-xs text-slate-600">
                            <span>
                              Selisih Saldo Shift Ini
                              {validDiscrepancyItems[0]?.reason.trim()
                                ? ` (${validDiscrepancyItems[0].reason.trim()})`
                                : ''}
                            </span>
                            <span
                              className={`font-bold tabular-nums ${
                                activeShiftDiscrepancy >= 0 ? 'text-emerald-700' : 'text-red-600'
                              }`}
                            >
                              {activeShiftDiscrepancy > 0 ? '+' : ''}
                              {formatIDR(activeShiftDiscrepancy)}
                            </span>
                          </div>
                        ))}
                      {surplusShortage !== 0 && (
                        <div className="flex items-center justify-between text-xs text-slate-600">
                          <span>
                            Surplus / Minus Shift Ini
                            {surplusRemark.trim() ? ` (${surplusRemark.trim()})` : ''}
                          </span>
                          <span
                            className={`font-bold tabular-nums ${
                              surplusShortage >= 0 ? 'text-emerald-700' : 'text-red-600'
                            }`}
                          >
                            {surplusShortage > 0 ? '+' : ''}
                            {formatIDR(surplusShortage)}
                          </span>
                        </div>
                      )}
                      <div className="flex items-center justify-between border-t border-slate-200 pt-2 font-extrabold text-[#102A56]">
                        <span>Surplus / Minus Cabang (Hari Ini)</span>
                        <span
                          className={`text-base tabular-nums ${
                            todayTotalSurplus > 0
                              ? 'text-emerald-700'
                              : todayTotalSurplus < 0
                                ? 'text-red-600'
                                : 'text-slate-700'
                          }`}
                        >
                          {todayTotalSurplus > 0 ? '+' : ''}
                          {formatIDR(todayTotalSurplus)}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* 5. AKUMULASI FEE BULANAN OUTLET (Laba BRILink per Akun Admin) */}
              {monthlyFeeSummary && (
                <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-base font-bold text-[#102A56]">
                        5. AKUMULASI FEE BULANAN OUTLET ({monthlyFeeSummary.year_month})
                      </h3>
                      <p className="text-xs text-slate-500">
                        Dihitung otomatis dari Laba BRILink masing-masing akun di {profile?.branch?.name || 'cabang ini'}.
                      </p>
                    </div>
                    <span className="rounded-lg bg-[#2563EB]/10 px-3 py-1.5 text-xs font-extrabold tabular-nums text-[#2563EB]">
                      Total Keseluruhan: {formatIDR(monthlyFeeSummary.branch_total_fee + (monthlyFeeSummary.branch_total_fee_bri || 0) + feeBriAmount)}
                    </span>
                  </div>

                  <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-[#F3F6FA]/70 px-3.5">
                    {monthlyFeeSummary.accounts.map((acc) => (
                      <div key={acc.employee_id} className="flex items-center justify-between py-3 text-sm">
                        <div>
                          <div className="font-bold text-[#102A56]">{acc.full_name}</div>
                          <div className="text-xs text-slate-500">
                            @{acc.username} • {acc.tx_count} trx berhasil
                          </div>
                        </div>
                        <span className="text-base font-extrabold tabular-nums text-[#16A34A]">
                          +{formatIDR(acc.total_brilink_fee)}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm">
                    <div className="flex items-center justify-between text-slate-600">
                      <span>Total Laba BRILink Outlet</span>
                      <span className="font-bold tabular-nums text-[#102A56]">
                        +{formatIDR(monthlyFeeSummary.branch_total_fee)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-slate-600">
                      <span>
                        Total fee BRI
                        {feeBriAmount > 0 ? ' (+ input shift ini)' : ''}
                      </span>
                      <span className="font-bold tabular-nums text-[#2563EB]">
                        +{formatIDR((monthlyFeeSummary.branch_total_fee_bri || 0) + feeBriAmount)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between border-t border-slate-200 pt-2 font-extrabold text-[#102A56]">
                      <span>FEE FINAL OUTLET</span>
                      <span className="text-base tabular-nums text-[#16A34A]">
                        +{formatIDR(monthlyFeeSummary.branch_total_fee + (monthlyFeeSummary.branch_total_fee_bri || 0) + feeBriAmount)}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <button
                    type="button"
                    disabled={exportingTxPdf}
                    onClick={handleExportTransactionPDF}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl border-2 border-[#2563EB] bg-white py-4 text-base font-extrabold text-[#2563EB] shadow-sm transition hover:bg-blue-50 disabled:opacity-50"
                  >
                    <FileDown className="h-5 w-5" />
                    {exportingTxPdf ? 'Menyiapkan PDF...' : 'Cetak PDF Laporan Transaksi'}
                  </button>
                  <button
                    type="button"
                    onClick={handleExportCloseShiftPDF}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl border-2 border-[#102A56] bg-white py-4 text-base font-extrabold text-[#102A56] shadow-sm transition hover:bg-slate-50"
                  >
                    <FileDown className="h-5 w-5" />
                    Cetak PDF Laporan Shift
                  </button>
                </div>
                {printedTxPdf && printedShiftPdf ? (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-800">
                    ✓ PDF Laporan Transaksi & Laporan Shift sudah dicetak — siap tutup shift.
                  </div>
                ) : (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                    <p className="font-bold">Wajib cetak kedua PDF laporan sebelum Tutup Shift:</p>
                    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 font-semibold">
                      <span className={printedTxPdf ? 'text-emerald-700' : 'text-amber-800'}>
                        {printedTxPdf ? '✓' : '•'} PDF Laporan Transaksi {printedTxPdf ? '(Sudah)' : '(Belum)'}
                      </span>
                      <span className={printedShiftPdf ? 'text-emerald-700' : 'text-amber-800'}>
                        {printedShiftPdf ? '✓' : '•'} PDF Laporan Shift {printedShiftPdf ? '(Sudah)' : '(Belum)'}
                      </span>
                    </div>
                  </div>
                )}
                {openShift && profile?.id && openShift.employee_id !== profile.id && (
                  <div className="rounded-xl border border-slate-300 bg-slate-100 px-3.5 py-2.5 text-xs font-semibold text-slate-800">
                    Mode Hanya Baca (Read-Only): Shift aktif dipegang oleh{' '}
                    <strong>{openShift.employee?.full_name || 'Admin Lain'}</strong>. Hanya akun pembuka shift yang dapat menutup shift ini.
                  </div>
                )}
                <button
                  type="submit"
                  disabled={submitting || !isOnline || Boolean(openShift && profile?.id && openShift.employee_id !== profile.id)}
                  className="w-full rounded-xl bg-[#102A56] py-4 text-base font-extrabold text-white shadow-sm transition hover:bg-[#193B75] disabled:opacity-50"
                >
                  {submitting ? 'Menyimpan Laporan...' : 'Tutup Shift & Kirim ke Serah Terima'}
                </button>
              </div>
            </form>
          )
        ) : (
          /* SHIFT HISTORY */
          (() => {
            const range = resolveDateRange(historyDateFilter);
            const filteredHistory = history.filter((s) => {
              const d = s.shift_date || (s.opened_at || '').slice(0, 10);
              return d >= range.startDate && d <= range.endDate;
            });
            return (
              <div className="space-y-3">
                <DateRangeFilter value={historyDateFilter} onChange={setHistoryDateFilter} />
                {filteredHistory.length === 0 ? (
                  <div className="rounded-2xl border border-slate-200 bg-white py-10 text-center text-sm text-slate-500">
                    Belum ada riwayat shift pada periode {range.label}.
                  </div>
                ) : (
                  filteredHistory.map((s) => {
                const rep = s.shift_reports?.[0];
                const closingBal = s.shift_balances?.find((b) => b.snapshot_type === 'CLOSING');
                return (
                  <div key={s.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                    <div className="flex items-start justify-between">
                      <div>
                        <div className="text-sm font-bold text-slate-900">
                          Shift — {s.shift_date}
                        </div>
                        <div className="text-xs text-slate-500">
                          {s.employee?.full_name} • Buka: {formatDateTimeID(s.opened_at)}
                        </div>
                      </div>
                      <StatusBadge status={s.status} />
                    </div>
                    {rep && (
                      <div className="mt-3 grid grid-cols-2 gap-2 rounded-lg bg-[#F3F6FA] p-3 text-xs sm:grid-cols-5">
                        <div>
                          <div className="text-slate-500">Saldo Awal</div>
                          <div className="font-bold tabular-nums text-[#102A56]">{formatIDR(rep.opening_total_balance)}</div>
                        </div>
                        <div>
                          <div className="text-slate-500">Saldo Akhir</div>
                          <div className="font-bold tabular-nums text-[#102A56]">{formatIDR(rep.actual_closing_balance)}</div>
                        </div>
                        <div>
                          <div className="text-slate-500">Pengeluaran</div>
                          <div className="font-bold tabular-nums text-[#DC2626]">{formatIDR(rep.total_expenses)}</div>
                        </div>
                        <div>
                          <div className="text-slate-500">Selisih</div>
                          <div className={`font-bold tabular-nums ${rep.discrepancy_amount !== 0 ? 'text-[#DC2626]' : 'text-[#16A34A]'}`}>
                            {formatIDR(rep.discrepancy_amount)}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-500">Fee BRILink</div>
                          <div className="font-bold tabular-nums text-[#2563EB]">{formatIDR(rep.total_brilink_net_fee)}</div>
                        </div>
                      </div>
                    )}
                    {closingBal && (
                      <div className="mt-2 text-xs text-slate-600">
                        ATM {s.employee?.full_name || 'Admin'}: {formatIDR(closingBal.atm_puput)} • Cash: {formatIDR(closingBal.cash)} • Aplikasi: {formatIDR(closingBal.amanah_bklpk)}
                        {closingBal.app_balances && Array.isArray(closingBal.app_balances) && closingBal.app_balances.length > 0 && (
                          <span className="text-slate-400"> ({closingBal.app_balances.map((a) => `${a.name}: ${formatIDR(a.amount)}`).join(', ')})</span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
            );
          })()
        )}
      </div>
      <ShiftGreetingModal data={greetingModal} onClose={() => setGreetingModal(null)} />
    </EmployeeLayout>
  );
}
