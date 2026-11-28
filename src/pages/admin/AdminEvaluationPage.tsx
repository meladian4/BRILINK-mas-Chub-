import { useCallback, useEffect, useMemo, useState } from 'react';
import { TrendingUp, TrendingDown, Minus, FileDown } from 'lucide-react';
import { AdminLayout } from '../../components/AdminLayout';
import { supabase } from '../../lib/supabase';
import { formatIDR, formatNumber, formatDateID, jakartaTodayISO } from '../../lib/format';
import { exportToPDF } from '../../lib/exportReports';
import type { FinancialSummaryResponse } from '../../types/database';

type EvalMode = 'vs_last_month' | 'same_day' | 'today_vs_month_end' | 'mtd' | 'day_to_day' | 'custom';
type SortMode = 'fee_desc' | 'fee_asc' | 'tx_desc' | 'code_asc';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function getDaysInMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

function shiftDateISO(iso: string, deltaDays: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

function computePresetDates(mode: Exclude<EvalMode, 'custom'>, todayISO: string) {
  const [y, m, d] = todayISO.split('-').map(Number);
  const prevYear = m === 1 ? y - 1 : y;
  const prevMonth = m === 1 ? 12 : m - 1;
  const prevMonthDays = getDaysInMonth(prevYear, prevMonth);
  const clampedDay = Math.min(d, prevMonthDays);

  const curMonthStart = `${y}-${pad2(m)}-01`;
  const prevMonthStart = `${prevYear}-${pad2(prevMonth)}-01`;
  const prevMonthEnd = `${prevYear}-${pad2(prevMonth)}-${pad2(prevMonthDays)}`;
  const prevClampedDay = `${prevYear}-${pad2(prevMonth)}-${pad2(clampedDay)}`;

  if (mode === 'same_day') {
    return {
      curStart: todayISO,
      curEnd: todayISO,
      prevStart: prevClampedDay,
      prevEnd: prevClampedDay,
    };
  }
  if (mode === 'today_vs_month_end') {
    return {
      curStart: todayISO,
      curEnd: todayISO,
      prevStart: prevMonthEnd,
      prevEnd: prevMonthEnd,
    };
  }
  if (mode === 'vs_last_month') {
    return {
      curStart: curMonthStart,
      curEnd: todayISO,
      prevStart: prevMonthStart,
      prevEnd: prevMonthEnd,
    };
  }
  if (mode === 'day_to_day') {
    const yesterday = shiftDateISO(todayISO, -1);
    return {
      curStart: todayISO,
      curEnd: todayISO,
      prevStart: yesterday,
      prevEnd: yesterday,
    };
  }
  // default: 'mtd'
  return {
    curStart: curMonthStart,
    curEnd: todayISO,
    prevStart: prevMonthStart,
    prevEnd: prevClampedDay,
  };
}

function formatPct(diff: number, prev: number): string {
  if (prev === 0) return diff > 0 ? '+100%' : diff < 0 ? '-100%' : '0%';
  const pct = (diff / prev) * 100;
  return `${pct > 0 ? '+' : ''}${pct.toFixed(1)}%`;
}

export function AdminEvaluationPage() {
  const todayISO = jakartaTodayISO();
  const dayNum = Number(todayISO.split('-')[2]);

  const [mode, setMode] = useState<EvalMode>('vs_last_month');
  const [sortBy, setSortBy] = useState<SortMode>('fee_desc');

  const initialDates = computePresetDates('vs_last_month', todayISO);
  const [curStart, setCurStart] = useState(initialDates.curStart);
  const [curEnd, setCurEnd] = useState(initialDates.curEnd);
  const [prevStart, setPrevStart] = useState(initialDates.prevStart);
  const [prevEnd, setPrevEnd] = useState(initialDates.prevEnd);

  const [curSummary, setCurSummary] = useState<FinancialSummaryResponse | null>(null);
  const [prevSummary, setPrevSummary] = useState<FinancialSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const selectPreset = (nextMode: EvalMode) => {
    setMode(nextMode);
    if (nextMode !== 'custom') {
      const d = computePresetDates(nextMode, todayISO);
      setCurStart(d.curStart);
      setCurEnd(d.curEnd);
      setPrevStart(d.prevStart);
      setPrevEnd(d.prevEnd);
    }
  };

  const loadEvaluation = useCallback(async () => {
    setLoading(true);
    const safeCurEnd = curEnd >= curStart ? curEnd : curStart;
    const safePrevEnd = prevEnd >= prevStart ? prevEnd : prevStart;
    const [{ data: curRes }, { data: prevRes }] = await Promise.all([
      supabase.rpc('rpc_get_financial_summary', {
        p_start_date: curStart,
        p_end_date: safeCurEnd,
      }),
      supabase.rpc('rpc_get_financial_summary', {
        p_start_date: prevStart,
        p_end_date: safePrevEnd,
      }),
    ]);
    setCurSummary((curRes as FinancialSummaryResponse) || null);
    setPrevSummary((prevRes as FinancialSummaryResponse) || null);
    setLoading(false);
  }, [curStart, curEnd, prevStart, prevEnd]);

  useEffect(() => {
    loadEvaluation();
  }, [loadEvaluation]);

  const rows = useMemo(() => {
    const curList = curSummary?.branches || [];
    const prevMap = new Map(
      (prevSummary?.branches || []).map((b) => [b.branch_id, b])
    );

    const combined = curList.map((cur) => {
      const prev = prevMap.get(cur.branch_id);
      const curTx = Number(cur.brilink_tx_count || 0);
      const prevTx = Number(prev?.brilink_tx_count || 0);
      const curFee = Number(cur.brilink_net_fee || 0) + Number(cur.fee_sources_operating || 0);
      const prevFee = Number(prev?.brilink_net_fee || 0) + Number(prev?.fee_sources_operating || 0);
      return {
        branchId: cur.branch_id,
        branchCode: cur.branch_code,
        branchName: cur.branch_name,
        curTx,
        prevTx,
        txDiff: curTx - prevTx,
        curFee,
        prevFee,
        feeDiff: curFee - prevFee,
      };
    });

    return combined.sort((a, b) => {
      if (sortBy === 'fee_asc') return a.feeDiff - b.feeDiff;
      if (sortBy === 'tx_desc') return b.txDiff - a.txDiff;
      if (sortBy === 'code_asc') return a.branchCode.localeCompare(b.branchCode);
      return b.feeDiff - a.feeDiff;
    });
  }, [curSummary, prevSummary, sortBy]);

  const totals = useMemo(() => {
    const curTx = rows.reduce((s, r) => s + r.curTx, 0);
    const prevTx = rows.reduce((s, r) => s + r.prevTx, 0);
    const curFee = rows.reduce((s, r) => s + r.curFee, 0);
    const prevFee = rows.reduce((s, r) => s + r.prevFee, 0);
    return {
      curTx,
      prevTx,
      txDiff: curTx - prevTx,
      curFee,
      prevFee,
      feeDiff: curFee - prevFee,
    };
  }, [rows]);

  const maxFee = useMemo(
    () => Math.max(...rows.flatMap((r) => [r.curFee, r.prevFee]), 1),
    [rows]
  );

  const curLabel =
    curStart === curEnd
      ? formatDateID(curStart)
      : `${formatDateID(curStart)} – ${formatDateID(curEnd)}`;
  const prevLabel =
    prevStart === prevEnd
      ? formatDateID(prevStart)
      : `${formatDateID(prevStart)} – ${formatDateID(prevEnd)}`;

  const handleExportPDF = () => {
    exportToPDF({
      title: 'EVALUASI PERFORMA CABANG — BIGBOOK APPS',
      subtitle: `Periode Utama: ${curLabel}   vs   Pembanding: ${prevLabel}`,
      summaryText: `Total Trx: ${totals.curTx} vs ${totals.prevTx} (${totals.txDiff >= 0 ? '+' : ''}${totals.txDiff} / ${formatPct(totals.txDiff, totals.prevTx)})   •   Laba Fee: ${formatIDR(totals.curFee)} vs ${formatIDR(totals.prevFee)} (${totals.feeDiff >= 0 ? '+' : ''}${formatIDR(totals.feeDiff)} / ${formatPct(totals.feeDiff, totals.prevFee)})`,
      orientation: 'portrait',
      compact: true,
      filename: `evaluasi-cabang-${curStart}-vs-${prevStart}`,
      headers: ['Cabang', 'Trx Ini', 'Trx Lalu', 'Selisih Trx', 'Fee Ini', 'Fee Lalu', 'Tumbuh / Minus'],
      rows: rows.map((r) => [
        `${r.branchCode} ${r.branchName}`,
        r.curTx,
        r.prevTx,
        `${r.txDiff >= 0 ? '+' : ''}${r.txDiff} (${formatPct(r.txDiff, r.prevTx)})`,
        formatIDR(r.curFee),
        formatIDR(r.prevFee),
        `${r.feeDiff >= 0 ? '+' : ''}${formatIDR(r.feeDiff)} (${formatPct(r.feeDiff, r.prevFee)})`,
      ]),
    });
  };

  return (
    <AdminLayout title="Evaluasi Performa Cabang">
      <div className="space-y-4">
        {/* Preset & Custom Controls */}
        <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#102A56]">
                Perbandingan Pertumbuhan Transaksi &amp; Laba Fee Cabang
              </h2>
              <p className="text-xs text-slate-500">
                Periode Utama: <strong className="text-[#102A56]">{curLabel}</strong> vs Pembanding:{' '}
                <strong className="text-slate-700">{prevLabel}</strong>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortMode)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
              >
                <option value="fee_desc">Urutkan: Pertumbuhan Fee Tertinggi</option>
                <option value="fee_asc">Urutkan: Paling Minus</option>
                <option value="tx_desc">Urutkan: Pertumbuhan Trx Tertinggi</option>
                <option value="code_asc">Urutkan: Kode Cabang</option>
              </select>
              <button
                type="button"
                onClick={handleExportPDF}
                disabled={loading || rows.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#102A56] bg-white px-3 py-1.5 text-xs font-bold text-[#102A56] hover:bg-slate-50 disabled:opacity-50"
              >
                <FileDown className="h-3.5 w-3.5" /> Export PDF
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {([
              { id: 'vs_last_month', label: 'Bulan Ini vs Akhir Bulan Lalu' },
              { id: 'same_day', label: `Tgl ${dayNum} Ini vs Tgl ${dayNum} Lalu` },
              { id: 'today_vs_month_end', label: 'Hari Ini vs Akhir Bulan Kemarin' },
              { id: 'custom', label: 'Custom Tanggal' },
            ] as const).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => selectPreset(item.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                  mode === item.id
                    ? 'bg-[#2563EB] text-white shadow-xs'
                    : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {mode === 'custom' && (
            <div className="grid grid-cols-1 gap-3 rounded-xl border border-blue-200 bg-blue-50/50 p-3 sm:grid-cols-2">
              <div className="space-y-1">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#102A56]">
                  Periode Utama
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="date"
                    value={curStart}
                    onChange={(e) => setCurStart(e.target.value || todayISO)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold"
                  />
                  <span className="text-xs text-slate-400">s/d</span>
                  <input
                    type="date"
                    value={curEnd}
                    min={curStart}
                    onChange={(e) => setCurEnd(e.target.value || curStart)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  Periode Pembanding
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="date"
                    value={prevStart}
                    onChange={(e) => setPrevStart(e.target.value || todayISO)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold"
                  />
                  <span className="text-xs text-slate-400">s/d</span>
                  <input
                    type="date"
                    value={prevEnd}
                    min={prevStart}
                    onChange={(e) => setPrevEnd(e.target.value || prevStart)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Consolidated Summary Cards */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500">Total Transaksi (8 Cabang)</span>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                  totals.txDiff > 0
                    ? 'bg-emerald-100 text-emerald-700'
                    : totals.txDiff < 0
                    ? 'bg-red-100 text-red-700'
                    : 'bg-slate-100 text-slate-600'
                }`}
              >
                {totals.txDiff > 0 ? (
                  <TrendingUp className="h-3.5 w-3.5" />
                ) : totals.txDiff < 0 ? (
                  <TrendingDown className="h-3.5 w-3.5" />
                ) : (
                  <Minus className="h-3.5 w-3.5" />
                )}
                {totals.txDiff > 0 ? 'TUMBUH' : totals.txDiff < 0 ? 'MINUS' : 'STABIL'}{' '}
                {formatPct(totals.txDiff, totals.prevTx)}
              </span>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-2xl font-extrabold tabular-nums text-[#102A56]">
                {formatNumber(totals.curTx)} trx
              </span>
              <span className="text-xs text-slate-400">vs {formatNumber(totals.prevTx)} trx</span>
            </div>
            <div
              className={`mt-1 text-xs font-semibold ${
                totals.txDiff >= 0 ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {totals.txDiff >= 0 ? '+' : ''}
              {formatNumber(totals.txDiff)} transaksi
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500">Total Laba Fee Cabang</span>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                  totals.feeDiff > 0
                    ? 'bg-emerald-100 text-emerald-700'
                    : totals.feeDiff < 0
                    ? 'bg-red-100 text-red-700'
                    : 'bg-slate-100 text-slate-600'
                }`}
              >
                {totals.feeDiff > 0 ? (
                  <TrendingUp className="h-3.5 w-3.5" />
                ) : totals.feeDiff < 0 ? (
                  <TrendingDown className="h-3.5 w-3.5" />
                ) : (
                  <Minus className="h-3.5 w-3.5" />
                )}
                {totals.feeDiff > 0 ? 'TUMBUH' : totals.feeDiff < 0 ? 'MINUS' : 'STABIL'}{' '}
                {formatPct(totals.feeDiff, totals.prevFee)}
              </span>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-2xl font-extrabold tabular-nums text-[#102A56]">
                {formatIDR(totals.curFee)}
              </span>
              <span className="text-xs text-slate-400">vs {formatIDR(totals.prevFee)}</span>
            </div>
            <div
              className={`mt-1 text-xs font-semibold ${
                totals.feeDiff >= 0 ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {totals.feeDiff >= 0 ? '+' : ''}
              {formatIDR(totals.feeDiff)}
            </div>
          </div>
        </div>

        {/* Visual Bar Chart */}
        <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Grafik Perbandingan Laba Fee per Cabang
            </span>
            <div className="flex items-center gap-3 text-xs text-slate-500">
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2.5 w-2.5 rounded-xs bg-[#2563EB]" /> Periode Utama
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2.5 w-2.5 rounded-xs bg-slate-300" /> Pembanding
              </span>
            </div>
          </div>
          {loading ? (
            <div className="py-6 text-center text-xs text-slate-500">Memuat data evaluasi...</div>
          ) : (
            <div className="space-y-2">
              {rows.map((r) => (
                <div key={r.branchId} className="grid grid-cols-12 items-center gap-2 text-xs">
                  <div className="col-span-3 truncate font-semibold text-[#102A56]">
                    {r.branchName}
                  </div>
                  <div className="col-span-7 space-y-1">
                    <div
                      className="h-2 rounded-full bg-[#2563EB] transition-all"
                      style={{ width: `${((r.curFee / maxFee) * 100).toFixed(1)}%` }}
                    />
                    <div
                      className="h-2 rounded-full bg-slate-200 transition-all"
                      style={{ width: `${((r.prevFee / maxFee) * 100).toFixed(1)}%` }}
                    />
                  </div>
                  <div
                    className={`col-span-2 text-right font-bold tabular-nums ${
                      r.feeDiff >= 0 ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {formatPct(r.feeDiff, r.prevFee)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Branch Table */}
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-semibold">Cabang</th>
                  <th className="px-3 py-3 text-right font-semibold">Trx (Ini / Lalu)</th>
                  <th className="px-3 py-3 text-right font-semibold">Selisih Trx</th>
                  <th className="px-3 py-3 text-right font-semibold">Laba Fee (Ini / Lalu)</th>
                  <th className="px-4 py-3 text-right font-semibold">Tumbuh / Minus</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.branchId} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-bold text-[#102A56]">
                      {r.branchCode} — {r.branchName}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      <span className="font-bold text-[#102A56]">{formatNumber(r.curTx)}</span>
                      <span className="text-slate-400"> / {formatNumber(r.prevTx)}</span>
                    </td>
                    <td
                      className={`px-3 py-3 text-right font-bold tabular-nums ${
                        r.txDiff >= 0 ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {r.txDiff > 0 ? '+' : ''}
                      {formatNumber(r.txDiff)} ({formatPct(r.txDiff, r.prevTx)})
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      <div className="font-bold text-[#102A56]">{formatIDR(r.curFee)}</div>
                      <div className="text-slate-400">vs {formatIDR(r.prevFee)}</div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <span
                        className={`inline-block rounded-full px-2.5 py-0.5 font-bold tabular-nums ${
                          r.feeDiff >= 0
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-red-100 text-red-700'
                        }`}
                      >
                        {r.feeDiff >= 0 ? '+' : ''}
                        {formatIDR(r.feeDiff)} ({formatPct(r.feeDiff, r.prevFee)})
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </AdminLayout>
  );
}
