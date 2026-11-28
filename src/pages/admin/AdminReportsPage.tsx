import { useEffect, useState } from 'react';
import { FileSpreadsheet, FileText } from 'lucide-react';
import { AdminLayout } from '../../components/AdminLayout';
import { AlertBanner } from '../../components/AlertBanner';
import { supabase } from '../../lib/supabase';
import {
  formatIDR,
  formatDateTimeID,
  jakartaTodayISO,
  jakartaCurrentMonth,
  getMonthDateRange,
} from '../../lib/format';
import { exportToExcel, exportToPDF, type ExportTablePayload } from '../../lib/exportReports';
import type { Branch, FinancialSummaryResponse } from '../../types/database';

type ReportType =
  | 'CONSOLIDATED_PROFIT'
  | 'BRILINK_TX'
  | 'FEES'
  | 'BALANCES'
  | 'SHIFTS'
  | 'HANDOVERS'
  | 'EXPENSES'
  | 'INVENTORY'
  | 'PRODUCT_SALES';

const reportOptions: { id: ReportType; label: string; desc: string }[] = [
  { id: 'CONSOLIDATED_PROFIT', label: 'Laporan Laba Cabang & Konsolidasi', desc: 'BRILink net fee, laba aksesoris, laba minuman, biaya ops, estimasi laba bersih' },
  { id: 'BRILINK_TX', label: 'Laporan Transaksi BRILink', desc: 'Rincian transaksi individual, nominal, admin, bank cost, fee bersih, status' },
  { id: 'FEES', label: 'Laporan Akumulasi Fee', desc: 'Fee Puput, Fee Aisha, Fee BRI, Cashback BKLPK, Fee Credibook' },
  { id: 'BALANCES', label: 'Laporan Saldo (Opening & Closing)', desc: 'ATM Admin, Cash, Aplikasi Opsional, Total Saldo & Surplus/Kurang' },
  { id: 'SHIFTS', label: 'Laporan Shift & Selisih', desc: 'Rekonsiliasi saldo akhir, selisih, dan penjelasan' },
  { id: 'HANDOVERS', label: 'Laporan Serah Terima Shift', desc: 'Konfirmasi dua karyawan beserta waktu dan selisih' },
  { id: 'EXPENSES', label: 'Laporan Pengeluaran Operasional', desc: 'Biaya operasional per cabang & kategori (non-stok)' },
  { id: 'INVENTORY', label: 'Laporan Stok & Nilai Persediaan', desc: 'Stok saat ini, Weighted Average Cost, nilai aset, harga jual' },
  { id: 'PRODUCT_SALES', label: 'Laporan Penjualan Produk', desc: 'Penjualan minuman & aksesoris, HPP (COGS), dan laba kotor' },
];

export function AdminReportsPage() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [periodMode, setPeriodMode] = useState<'range' | 'month' | 'year'>('month');
  const [startDate, setStartDate] = useState(jakartaTodayISO());
  const [endDate, setEndDate] = useState(jakartaTodayISO());
  const [month, setMonth] = useState(jakartaCurrentMonth());
  const [year, setYear] = useState(jakartaTodayISO().slice(0, 4));
  const [branchId, setBranchId] = useState('ALL');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  useEffect(() => {
    supabase.from('branches').select('*').order('code').then(({ data }) => {
      setBranches((data as Branch[]) || []);
    });
  }, []);

  const getRange = () => {
    if (periodMode === 'month') {
      const r = getMonthDateRange(month);
      return { start: r.startDate, end: r.endDate };
    }
    if (periodMode === 'year') {
      return { start: `${year}-01-01`, end: `${year}-12-31` };
    }
    return { start: startDate, end: endDate };
  };

  const buildPayload = async (type: ReportType): Promise<ExportTablePayload> => {
    const { start, end } = getRange();
    const branchLabel =
      branchId === 'ALL'
        ? 'Semua 8 Cabang'
        : branches.find((b) => b.id === branchId)?.name || 'Cabang';
    const subtitle = `Periode: ${start} s/d ${end} | Cakupan: ${branchLabel}`;
    const fileSuffix = `${start}_${end}`;

    if (type === 'CONSOLIDATED_PROFIT') {
      const { data } = await supabase.rpc('rpc_get_financial_summary', {
        p_start_date: start,
        p_end_date: end,
        p_branch_id: branchId === 'ALL' ? null : branchId,
      });
      const res = data as FinancialSummaryResponse;
      return {
        title: 'Laporan Laba BRILink & Laba Toko (Terpisah)',
        subtitle,
        filename: `laporan_laba_konsolidasi_${fileSuffix}`,
        headers: [
          'Cabang',
          'Jml Trx BRILink',
          'Fee BRILink',
          'Fee Sumber Lain',
          'Biaya Ops',
          'Laba Bersih BRILink',
          'Laba Aksesoris',
          'Laba Minuman',
          'Total Laba Toko',
        ],
        rows: (res?.branches || []).map((b) => {
          const brilinkNetProfit = b.brilink_net_fee + b.fee_sources_operating - b.operational_expenses;
          const storeProfit = b.accessories_gross_profit + b.beverage_gross_profit + b.other_gross_profit;
          return [
            b.branch_name,
            b.brilink_tx_count,
            formatIDR(b.brilink_net_fee),
            formatIDR(b.fee_sources_operating),
            formatIDR(b.operational_expenses),
            formatIDR(brilinkNetProfit),
            formatIDR(b.accessories_gross_profit),
            formatIDR(b.beverage_gross_profit),
            formatIDR(storeProfit),
          ];
        }),
      };
    }

    if (type === 'BRILINK_TX') {
      let q = supabase
        .from('brilink_transactions')
        .select('*, branch:branches(name), transaction_type:brilink_transaction_types(name), employee:user_profiles(full_name)')
        .gte('transaction_date', start)
        .lte('transaction_date', end)
        .order('transaction_at', { ascending: false })
        .limit(5000);
      if (branchId !== 'ALL') q = q.eq('branch_id', branchId);
      const { data } = await q;
      return {
        title: 'Laporan Transaksi BRILink',
        subtitle,
        filename: `laporan_transaksi_brilink_${fileSuffix}`,
        headers: ['Waktu', 'Cabang', 'Kasir', 'Layanan', 'Nominal', 'Admin', 'Biaya Bank', 'Fee Bersih', 'Status'],
        rows: (data || []).map((r: Record<string, unknown>) => [
          formatDateTimeID(String(r.transaction_at)),
          (r.branch as { name?: string })?.name || '-',
          (r.employee as { full_name?: string })?.full_name || '-',
          (r.transaction_type as { name?: string })?.name || '-',
          formatIDR(Number(r.nominal)),
          formatIDR(Number(r.customer_fee)),
          formatIDR(Number(r.external_fee)),
          formatIDR(Number(r.net_fee)),
          String(r.status),
        ]),
      };
    }

    if (type === 'FEES') {
      let q = supabase
        .from('fee_records')
        .select('*, branch:branches(name), fee_source:fee_sources(name, financial_classification), employee:user_profiles(full_name)')
        .gte('record_date', start)
        .lte('record_date', end)
        .order('record_date', { ascending: false });
      if (branchId !== 'ALL') q = q.eq('branch_id', branchId);
      const { data } = await q;
      return {
        title: 'Laporan Akumulasi Fee per Sumber',
        subtitle,
        filename: `laporan_fee_${fileSuffix}`,
        headers: ['Tanggal', 'Cabang', 'Sumber Fee', 'Klasifikasi', 'Nominal', 'Kasir', 'Catatan'],
        rows: (data || []).map((r: Record<string, unknown>) => [
          String(r.record_date),
          (r.branch as { name?: string })?.name || '-',
          (r.fee_source as { name?: string })?.name || '-',
          (r.fee_source as { financial_classification?: string })?.financial_classification || '-',
          formatIDR(Number(r.amount)),
          (r.employee as { full_name?: string })?.full_name || '-',
          String(r.notes || ''),
        ]),
      };
    }

    if (type === 'BALANCES') {
      let q = supabase
        .from('shift_balances')
        .select('*, branch:branches(name), employee:user_profiles(full_name)')
        .gte('recorded_at', `${start}T00:00:00+07:00`)
        .lte('recorded_at', `${end}T23:59:59+07:00`)
        .order('recorded_at', { ascending: false });
      if (branchId !== 'ALL') q = q.eq('branch_id', branchId);
      const { data } = await q;
      return {
        title: 'Laporan Saldo Cabang (Opening & Closing)',
        subtitle,
        filename: `laporan_saldo_${fileSuffix}`,
        headers: ['Waktu', 'Cabang', 'Tipe', 'ATM Admin', 'Cash', 'Aplikasi Opsional', 'Total Saldo', 'Total Dilaporkan'],
        rows: (data || []).map((r: Record<string, unknown>) => [
          formatDateTimeID(String(r.recorded_at)),
          (r.branch as { name?: string })?.name || '-',
          String(r.snapshot_type),
          formatIDR(Number(r.atm_puput)),
          formatIDR(Number(r.cash)),
          formatIDR(Number(r.amanah_bklpk)),
          formatIDR(Number(r.total_balance)),
          formatIDR(Number(r.total_reported_balance)),
        ]),
      };
    }

    if (type === 'SHIFTS') {
      let q = supabase
        .from('shift_reports')
        .select('*, branch:branches(name), employee:user_profiles(full_name)')
        .gte('report_date', start)
        .lte('report_date', end)
        .order('report_date', { ascending: false });
      if (branchId !== 'ALL') q = q.eq('branch_id', branchId);
      const { data } = await q;
      return {
        title: 'Laporan Shift & Rekonsiliasi',
        subtitle,
        filename: `laporan_shift_${fileSuffix}`,
        headers: ['Tanggal', 'Cabang', 'Kasir', 'Saldo Awal', 'Expected', 'Aktual Akhir', 'Selisih', 'Penjelasan Selisih'],
        rows: (data || []).map((r: Record<string, unknown>) => [
          String(r.report_date),
          (r.branch as { name?: string })?.name || '-',
          (r.employee as { full_name?: string })?.full_name || '-',
          formatIDR(Number(r.opening_total_balance)),
          formatIDR(Number(r.expected_closing_balance)),
          formatIDR(Number(r.actual_closing_balance)),
          formatIDR(Number(r.discrepancy_amount)),
          String(r.discrepancy_reason || '-'),
        ]),
      };
    }

    if (type === 'HANDOVERS') {
      let q = supabase
        .from('shift_handover')
        .select('*, branch:branches(name), outgoing_employee:user_profiles!shift_handover_outgoing_employee_id_fkey(full_name), incoming_employee:user_profiles!shift_handover_incoming_employee_id_fkey(full_name)')
        .gte('handed_at', `${start}T00:00:00+07:00`)
        .lte('handed_at', `${end}T23:59:59+07:00`)
        .order('handed_at', { ascending: false });
      if (branchId !== 'ALL') q = q.eq('branch_id', branchId);
      const { data } = await q;
      return {
        title: 'Laporan Serah Terima Shift',
        subtitle,
        filename: `laporan_serah_terima_${fileSuffix}`,
        headers: ['Cabang', 'Diserahkan Oleh', 'Diterima Oleh', 'Saldo Diserahkan', 'Saldo Diterima', 'Selisih', 'Status'],
        rows: (data || []).map((r: Record<string, unknown>) => [
          (r.branch as { name?: string })?.name || '-',
          (r.outgoing_employee as { full_name?: string })?.full_name || '-',
          (r.incoming_employee as { full_name?: string })?.full_name || '-',
          formatIDR(Number(r.handed_total_balance)),
          formatIDR(Number(r.received_total_balance || 0)),
          formatIDR(Number(r.discrepancy_amount)),
          String(r.status),
        ]),
      };
    }

    if (type === 'EXPENSES') {
      let q = supabase
        .from('expenses')
        .select('*, branch:branches(name), category:expense_categories(name), employee:user_profiles(full_name)')
        .gte('expense_date', start)
        .lte('expense_date', end)
        .order('expense_date', { ascending: false });
      if (branchId !== 'ALL') q = q.eq('branch_id', branchId);
      const { data } = await q;
      return {
        title: 'Laporan Pengeluaran Operasional',
        subtitle,
        filename: `laporan_pengeluaran_${fileSuffix}`,
        headers: ['Tanggal', 'Cabang', 'Kategori', 'Keterangan', 'Nominal', 'Kasir'],
        rows: (data || []).map((r: Record<string, unknown>) => [
          String(r.expense_date),
          (r.branch as { name?: string })?.name || '-',
          (r.category as { name?: string })?.name || '-',
          String(r.description),
          formatIDR(Number(r.amount)),
          (r.employee as { full_name?: string })?.full_name || '-',
        ]),
      };
    }

    if (type === 'INVENTORY') {
      let q = supabase
        .from('products')
        .select('*, branch:branches(name), category:product_categories(name), inventory_balances(stock_base, avg_cost_base, total_value), product_prices(selling_price)')
        .order('name');
      if (branchId !== 'ALL') q = q.eq('branch_id', branchId);
      const { data } = await q;
      return {
        title: 'Laporan Stok & Nilai Persediaan',
        subtitle,
        filename: `laporan_stok_${fileSuffix}`,
        headers: ['Cabang', 'Produk', 'Kategori', 'Stok', 'Modal Rata-rata', 'Nilai Aset Stok', 'Harga Jual'],
        rows: (data || []).map((r: Record<string, unknown>) => {
          const bal = (r.inventory_balances as { stock_base?: number; avg_cost_base?: number; total_value?: number }[])?.[0];
          const pr = (r.product_prices as { selling_price?: number }[])?.[0];
          return [
            (r.branch as { name?: string })?.name || '-',
            String(r.name),
            (r.category as { name?: string })?.name || '-',
            bal?.stock_base ?? 0,
            formatIDR(bal?.avg_cost_base ?? 0),
            formatIDR(bal?.total_value ?? 0),
            formatIDR(pr?.selling_price ?? 0),
          ];
        }),
      };
    }

    // PRODUCT_SALES
    let q = supabase
      .from('sales')
      .select('*, branch:branches(name), employee:user_profiles(full_name)')
      .gte('sale_date', start)
      .lte('sale_date', end)
      .order('sold_at', { ascending: false });
    if (branchId !== 'ALL') q = q.eq('branch_id', branchId);
    const { data } = await q;
    return {
      title: 'Laporan Penjualan Produk Retail',
      subtitle,
      filename: `laporan_penjualan_produk_${fileSuffix}`,
      headers: ['Waktu', 'Cabang', 'Kasir', 'Total Penjualan', 'HPP (COGS)', 'Laba Kotor', 'Catatan'],
      rows: (data || []).map((r: Record<string, unknown>) => [
        formatDateTimeID(String(r.sold_at)),
        (r.branch as { name?: string })?.name || '-',
        (r.employee as { full_name?: string })?.full_name || '-',
        formatIDR(Number(r.total_amount)),
        formatIDR(Number(r.total_cogs)),
        formatIDR(Number(r.total_gross_profit)),
        String(r.notes || '-'),
      ]),
    };
  };

  const handleExport = async (type: ReportType, format: 'excel' | 'pdf') => {
    setBusyId(`${type}-${format}`);
    setFeedback(null);
    try {
      const payload = await buildPayload(type);
      if (format === 'excel') exportToExcel(payload);
      else exportToPDF(payload);
      setFeedback({ type: 'success', msg: `Ekspor ${format.toUpperCase()} "${payload.title}" berhasil diunduh.` });
    } catch (err) {
      setFeedback({ type: 'error', msg: `Gagal mengekspor laporan: ${String(err)}` });
    }
    setBusyId(null);
  };

  return (
    <AdminLayout title="Laporan & Ekspor Excel / PDF">
      <div className="space-y-5">
        {feedback && (
          <AlertBanner type={feedback.type} message={feedback.msg} onDismiss={() => setFeedback(null)} />
        )}

        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex rounded-lg bg-slate-100 p-1 text-xs font-bold">
            {[
              { id: 'month', label: 'Bulanan' },
              { id: 'range', label: 'Harian / Rentang' },
              { id: 'year', label: 'Tahunan' },
            ].map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setPeriodMode(m.id as typeof periodMode)}
                className={`rounded-md px-3 py-1.5 ${periodMode === m.id ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600'}`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {periodMode === 'month' && (
            <input
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
          )}
          {periodMode === 'year' && (
            <input
              type="number"
              min={2020}
              max={2099}
              value={year}
              onChange={(e) => setYear(e.target.value)}
              className="w-28 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
          )}
          {periodMode === 'range' && (
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
              />
              <span className="text-xs text-slate-500">s/d</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
              />
            </div>
          )}

          <select
            value={branchId}
            onChange={(e) => setBranchId(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium"
          >
            <option value="ALL">Semua 8 Cabang</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{b.code} — {b.name}</option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {reportOptions.map((r) => (
            <div
              key={r.id}
              className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <div>
                <h3 className="text-sm font-bold text-slate-900">{r.label}</h3>
                <p className="mt-1 text-xs text-slate-500">{r.desc}</p>
              </div>
              <div className="mt-4 flex gap-2">
                <button
                  type="button"
                  disabled={busyId !== null}
                  onClick={() => handleExport(r.id, 'excel')}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#16A34A] px-3 py-2.5 text-xs font-bold text-white transition hover:bg-[#15803D] disabled:opacity-50"
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  {busyId === `${r.id}-excel` ? 'Mengekspor...' : 'Export Excel (.xlsx)'}
                </button>
                <button
                  type="button"
                  disabled={busyId !== null}
                  onClick={() => handleExport(r.id, 'pdf')}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#102A56] px-3 py-2.5 text-xs font-bold text-white transition hover:bg-[#193B75] disabled:opacity-50"
                >
                  <FileText className="h-4 w-4" />
                  {busyId === `${r.id}-pdf` ? 'Mengekspor...' : 'Export PDF'}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </AdminLayout>
  );
}
