import { useCallback, useEffect, useState } from 'react';
import { Activity, Database, RefreshCw, Building2, Plus, ShieldCheck, Eye, EyeOff, ChevronDown, ChevronUp, ChevronLeft, ChevronRight, Receipt, Trash2 } from 'lucide-react';
import { AdminLayout } from '../../components/AdminLayout';
import { AlertBanner } from '../../components/AlertBanner';
import { CurrencyInput } from '../../components/CurrencyInput';
import { supabase } from '../../lib/supabase';
import { useOnline } from '../../contexts/OnlineContext';
import { formatDateID, formatDateTimeID, formatIDR, formatNumber, getMonthDateRange, jakartaCurrentMonth } from '../../lib/format';
import type { Branch, FeeClassification, FeeSource } from '../../types/database';

interface DbMonitoringStats {
  active_connections: number;
  idle_connections: number;
  max_connections: number;
  cache_hit_ratio_pct: number;
  database_size: string;
  tables: {
    table_name: string;
    estimated_rows: number;
    total_size: string;
    index_size: string;
  }[];
  measured_at: string;
}

export function AdminSettingsPage() {
  const { isOnline } = useOnline();
  const [feeSources, setFeeSources] = useState<FeeSource[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [dbStats, setDbStats] = useState<DbMonitoringStats | null>(null);
  const [apiLatencyMs, setApiLatencyMs] = useState<number | null>(null);
  const [loadingStats, setLoadingStats] = useState(false);
  const [showAddBranch, setShowAddBranch] = useState(false);
  const [newBranchCode, setNewBranchCode] = useState('');
  const [newBranchName, setNewBranchName] = useState('');
  const [newBranchAddress, setNewBranchAddress] = useState('');
  const [savingBranch, setSavingBranch] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  // Surplus / Minus Elimination (Super Admin)
  const ADJ_PAGE_SIZE = 10;
  const [adjPanelOpen, setAdjPanelOpen] = useState(false);
  const [adjMonth, setAdjMonth] = useState(jakartaCurrentMonth());
  const [adjBranchFilter, setAdjBranchFilter] = useState('ALL');
  const [adjStatusFilter, setAdjStatusFilter] = useState<'OPEN' | 'ALL'>('OPEN');
  const [adjPage, setAdjPage] = useState(0);
  const [adjTotal, setAdjTotal] = useState(0);
  const [adjLoading, setAdjLoading] = useState(false);
  const [adjRows, setAdjRows] = useState<
    Array<{
      id: string;
      branch_id: string;
      branch_name: string;
      branch_code: string;
      adjustment_date: string;
      adjustment_type: 'SURPLUS' | 'MINUS';
      status: 'OPEN' | 'RESOLVED';
      amount: number;
      settled_amount: number;
      remaining: number;
      remark: string;
      resolution_notes: string;
      resolved_at: string | null;
      employee_name: string;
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

  // Operational Expense Deletion (Super Admin)
  const EXP_PAGE_SIZE = 10;
  const [expPanelOpen, setExpPanelOpen] = useState(false);
  const [expMonth, setExpMonth] = useState(jakartaCurrentMonth());
  const [expBranchFilter, setExpBranchFilter] = useState('ALL');
  const [expPage, setExpPage] = useState(0);
  const [expTotal, setExpTotal] = useState(0);
  const [expLoading, setExpLoading] = useState(false);
  const [expRows, setExpRows] = useState<
    Array<{
      id: string;
      branch_id: string;
      branch_code: string;
      branch_name: string;
      expense_date: string;
      description: string;
      amount: number;
      category_name: string;
      employee_name: string;
      shift_status: string;
    }>
  >([]);
  const [expDeleteTargetId, setExpDeleteTargetId] = useState<string | null>(null);
  const [expDeleteReason, setExpDeleteReason] = useState('');
  const [expDeletePassword, setExpDeletePassword] = useState('');
  const [showExpPassword, setShowExpPassword] = useState(false);
  const [expDeleting, setExpDeleting] = useState(false);
  const [expDeleteError, setExpDeleteError] = useState<string | null>(null);

  const loadMonitoring = useCallback(async () => {
    setLoadingStats(true);
    const t0 = performance.now();
    const { data } = await supabase.rpc('rpc_get_db_monitoring_stats');
    setApiLatencyMs(Math.round(performance.now() - t0));
    if (data) setDbStats(data as DbMonitoringStats);
    setLoadingStats(false);
  }, []);

  const loadData = useCallback(async () => {
    const [{ data: fs }, { data: br }] = await Promise.all([
      supabase.from('fee_sources').select('*').order('sort_order'),
      supabase.from('branches').select('*').order('code'),
    ]);
    setFeeSources((fs as FeeSource[]) || []);
    setBranches((br as Branch[]) || []);
  }, []);

  const loadAdjustments = useCallback(async () => {
    setAdjLoading(true);
    const { startDate, endDate } = getMonthDateRange(adjMonth);
    const from = adjPage * ADJ_PAGE_SIZE;
    const to = from + ADJ_PAGE_SIZE - 1;
    let q = supabase
      .from('cash_adjustments')
      .select(
        'id, branch_id, adjustment_date, adjustment_type, status, amount, settled_amount, remark, resolution_notes, resolved_at, branch:branches(code, name), employee:user_profiles!cash_adjustments_employee_id_fkey(full_name)',
        { count: 'exact' }
      )
      .gte('adjustment_date', startDate)
      .lte('adjustment_date', endDate)
      .order('created_at', { ascending: false })
      .range(from, to);

    if (adjBranchFilter !== 'ALL') {
      q = q.eq('branch_id', adjBranchFilter);
    }
    if (adjStatusFilter === 'OPEN') {
      q = q.eq('status', 'OPEN');
    }

    const { data, count } = await q;
    const mapped = (
      (data as unknown as Array<{
        id: string;
        branch_id: string;
        adjustment_date: string;
        adjustment_type: 'SURPLUS' | 'MINUS';
        status: 'OPEN' | 'RESOLVED';
        amount: number;
        settled_amount: number;
        remark: string;
        resolution_notes?: string | null;
        resolved_at?: string | null;
        branch?: { code: string; name: string } | null;
        employee?: { full_name: string } | null;
      }>) || []
    ).map((row) => {
      const rem = Math.max(0, Number(row.amount || 0) - Number(row.settled_amount || 0));
      return {
        id: row.id,
        branch_id: row.branch_id,
        branch_code: row.branch?.code || '-',
        branch_name: row.branch?.name || 'Cabang',
        adjustment_date: row.adjustment_date,
        adjustment_type: row.adjustment_type,
        status: row.status,
        amount: Number(row.amount || 0),
        settled_amount: Number(row.settled_amount || 0),
        remaining: rem,
        remark: row.remark || '-',
        resolution_notes: row.resolution_notes || '',
        resolved_at: row.resolved_at || null,
        employee_name: row.employee?.full_name || 'Admin',
      };
    });
    setAdjRows(mapped);
    setAdjTotal(count ?? 0);
    setAdjLoading(false);
  }, [adjMonth, adjPage, adjBranchFilter, adjStatusFilter]);

  useEffect(() => {
    loadData();
    loadMonitoring();
  }, [loadData, loadMonitoring]);

  useEffect(() => {
    loadAdjustments();
  }, [loadAdjustments]);

  const loadExpenses = useCallback(async () => {
    setExpLoading(true);
    const { startDate, endDate } = getMonthDateRange(expMonth);
    const from = expPage * EXP_PAGE_SIZE;
    const to = from + EXP_PAGE_SIZE - 1;
    let q = supabase
      .from('expenses')
      .select(
        'id, branch_id, expense_date, description, amount, branch:branches(code, name), category:expense_categories(name), employee:user_profiles(full_name), shift:shifts(status)',
        { count: 'exact' }
      )
      .gte('expense_date', startDate)
      .lte('expense_date', endDate)
      .order('expense_date', { ascending: false })
      .order('created_at', { ascending: false })
      .range(from, to);

    if (expBranchFilter !== 'ALL') {
      q = q.eq('branch_id', expBranchFilter);
    }

    const { data, count } = await q;
    const mapped = (
      (data as unknown as Array<{
        id: string;
        branch_id: string;
        expense_date: string;
        description: string;
        amount: number;
        branch?: { code: string; name: string } | null;
        category?: { name: string } | null;
        employee?: { full_name: string } | null;
        shift?: { status: string } | null;
      }>) || []
    ).map((row) => ({
      id: row.id,
      branch_id: row.branch_id,
      branch_code: row.branch?.code || '-',
      branch_name: row.branch?.name || 'Cabang',
      expense_date: row.expense_date,
      description: row.description,
      amount: Number(row.amount || 0),
      category_name: row.category?.name || 'Operasional',
      employee_name: row.employee?.full_name || 'Admin',
      shift_status: row.shift?.status || '-',
    }));
    setExpRows(mapped);
    setExpTotal(count ?? 0);
    setExpLoading(false);
  }, [expMonth, expPage, expBranchFilter]);

  useEffect(() => {
    loadExpenses();
  }, [loadExpenses]);

  const updateFeeClassification = async (id: string, cls: FeeClassification) => {
    if (!isOnline) return;
    const { error } = await supabase
      .from('fee_sources')
      .update({ financial_classification: cls })
      .eq('id', id);
    if (error) setFeedback({ type: 'error', msg: error.message });
    else {
      setFeedback({ type: 'success', msg: 'Klasifikasi keuangan sumber fee diperbarui.' });
      await loadData();
    }
  };

  const toggleNegativeStock = async (branch: Branch) => {
    if (!isOnline) return;
    const { error } = await supabase
      .from('branches')
      .update({ allow_negative_stock: !branch.allow_negative_stock })
      .eq('id', branch.id);
    if (error) setFeedback({ type: 'error', msg: error.message });
    else {
      setFeedback({ type: 'success', msg: `Kebijakan stok negatif ${branch.name} diperbarui.` });
      await loadData();
    }
  };

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) return;
    const cleanCode = newBranchCode.trim().toUpperCase();
    const cleanName = newBranchName.trim();
    if (!cleanCode || !cleanName) {
      setFeedback({ type: 'error', msg: 'Kode cabang dan nama cabang wajib diisi.' });
      return;
    }
    setSavingBranch(true);
    setFeedback(null);
    const { error } = await supabase.from('branches').insert({
      code: cleanCode,
      name: cleanName,
      address: newBranchAddress.trim(),
      is_active: true,
    });
    if (error) {
      setFeedback({ type: 'error', msg: error.message });
    } else {
      setFeedback({
        type: 'success',
        msg: `Cabang baru ${cleanCode} — ${cleanName} berhasil ditambahkan! Silakan buat akun kasirnya di menu Akun Karyawan.`,
      });
      setNewBranchCode('');
      setNewBranchName('');
      setNewBranchAddress('');
      setShowAddBranch(false);
      await loadData();
    }
    setSavingBranch(false);
  };

  return (
    <AdminLayout title="Konfigurasi Sistem & Monitoring Performa">
      <div className="space-y-6">
        {feedback && (
          <AlertBanner type={feedback.type} message={feedback.msg} onDismiss={() => setFeedback(null)} />
        )}

        {/* Super Admin Surplus / Minus Elimination (Collapsible) */}
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <button
            type="button"
            onClick={() => setAdjPanelOpen((v) => !v)}
            className="flex w-full flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-left transition hover:bg-slate-50"
          >
            <div className="flex flex-wrap items-center gap-2.5">
              <ShieldCheck className="h-5 w-5 shrink-0 text-blue-600" />
              <span className="text-base font-bold text-slate-900">
                Koreksi &amp; Eliminasi Surplus / Minus
              </span>
              {(() => {
                const activeCount = adjRows.filter((r) => r.status === 'OPEN').length;
                return (
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                      activeCount > 0
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-emerald-100 text-emerald-700'
                    }`}
                  >
                    {activeCount} Aktif
                  </span>
                );
              })()}
            </div>
            <span className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700">
              {adjPanelOpen ? (
                <>
                  Tutup Panel <ChevronUp className="h-3.5 w-3.5" />
                </>
              ) : (
                <>
                  Buka Panel <ChevronDown className="h-3.5 w-3.5" />
                </>
              )}
            </span>
          </button>

          {adjPanelOpen && (
            <div className="space-y-4 border-t border-slate-200 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-slate-500">
                  Tindakan khusus Super Admin (wajib verifikasi password) untuk menutup selisih antar-shift secara administratif atau menyesuaikan saldo shift.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="month"
                    value={adjMonth}
                    onChange={(e) => {
                      setAdjMonth(e.target.value || jakartaCurrentMonth());
                      setAdjPage(0);
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
                  />
                  <select
                    value={adjBranchFilter}
                    onChange={(e) => {
                      setAdjBranchFilter(e.target.value);
                      setAdjPage(0);
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
                  >
                    <option value="ALL">Semua Cabang</option>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.code} — {b.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={adjStatusFilter}
                    onChange={(e) => {
                      setAdjStatusFilter(e.target.value as 'OPEN' | 'ALL');
                      setAdjPage(0);
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
                  >
                    <option value="OPEN">Aktif Saja</option>
                    <option value="ALL">Semua (Aktif &amp; Selesai)</option>
                  </select>
                  <button
                    type="button"
                    onClick={loadAdjustments}
                disabled={adjLoading}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${adjLoading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
          </div>

          {adjRows.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-5 text-center text-xs text-slate-500">
              {adjLoading
                ? 'Memuat daftar surplus / minus...'
                : adjStatusFilter === 'OPEN'
                  ? 'Tidak ada Surplus / Minus yang aktif saat ini.'
                  : 'Belum ada data Surplus / Minus.'}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-slate-50">
              {adjRows.map((adj) => (
                <div key={adj.id} className="space-y-2.5 px-4 py-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-800">
                          {adj.branch_code} • {adj.branch_name}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                            adj.status === 'OPEN'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-emerald-100 text-emerald-700'
                          }`}
                        >
                          {adj.status === 'OPEN' ? 'Aktif' : 'Selesai'}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                            adj.adjustment_type === 'SURPLUS'
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-red-100 text-red-700'
                          }`}
                        >
                          {adj.adjustment_type}
                        </span>
                        <span className="font-bold text-slate-900">{adj.remark}</span>
                      </div>
                      <div className="text-slate-500">
                        {formatDateID(adj.adjustment_date)} • oleh {adj.employee_name} • Awal:{' '}
                        {adj.adjustment_type === 'SURPLUS' ? '+' : '-'}
                        {formatIDR(adj.amount)}
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5 text-right tabular-nums">
                      <div
                        className={`text-sm font-extrabold ${
                          adj.status === 'RESOLVED'
                            ? 'text-slate-500'
                            : adj.adjustment_type === 'SURPLUS'
                              ? 'text-emerald-700'
                              : 'text-red-600'
                        }`}
                      >
                        {adj.status === 'OPEN'
                          ? `Sisa ${adj.adjustment_type === 'SURPLUS' ? '+' : '-'}${formatIDR(adj.remaining)}`
                          : 'Rp0 (Lunas)'}
                      </div>
                      {adj.status === 'OPEN' && elimTargetId !== adj.id && (
                        <button
                          type="button"
                          disabled={!isOnline}
                          onClick={() => {
                            setElimTargetId(adj.id);
                            setElimMode('ADMIN');
                            setElimAmount(adj.remaining);
                            setElimNotes('');
                            setElimPassword('');
                            setShowElimPassword(false);
                            setElimError(null);
                          }}
                          className="rounded-lg bg-[#102A56] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#1e3a8a] disabled:opacity-50"
                        >
                          Eliminasi
                        </button>
                      )}
                    </div>
                  </div>

                  {elimTargetId === adj.id && (
                    <div className="space-y-2.5 rounded-xl border border-slate-300 bg-white p-3.5">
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
                              if (elimAmount <= 0 || elimAmount > adj.remaining) {
                                setElimError(`Nominal harus antara Rp1 dan ${formatIDR(adj.remaining)}.`);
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
                              setFeedback({
                                type: 'success',
                                msg: `Item ${adj.adjustment_type} (${formatIDR(elimAmount)}) di ${adj.branch_name} berhasil dieliminasi.`,
                              });
                              await loadAdjustments();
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

                  {adj.status === 'RESOLVED' && adj.resolution_notes && (
                    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-600">
                      <span className="font-semibold text-slate-800">Penyelesaian:</span> {adj.resolution_notes}
                      {adj.resolved_at && (
                        <span className="ml-2 text-[10px] text-slate-400">
                          • {formatDateTimeID(adj.resolved_at)}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

              {adjTotal > ADJ_PAGE_SIZE && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-600">
                  <span>
                    Menampilkan {adjPage * ADJ_PAGE_SIZE + 1}–
                    {Math.min((adjPage + 1) * ADJ_PAGE_SIZE, adjTotal)} dari {adjTotal} data
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={adjPage === 0 || adjLoading}
                      onClick={() => setAdjPage((p) => Math.max(0, p - 1))}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                      Prev
                    </button>
                    <span className="px-2 font-bold tabular-nums">
                      Hal {adjPage + 1} / {Math.max(1, Math.ceil(adjTotal / ADJ_PAGE_SIZE))}
                    </span>
                    <button
                      type="button"
                      disabled={(adjPage + 1) * ADJ_PAGE_SIZE >= adjTotal || adjLoading}
                      onClick={() => setAdjPage((p) => p + 1)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      Next
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Super Admin Operational Expense Deletion (Collapsible) */}
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <button
            type="button"
            onClick={() => setExpPanelOpen((v) => !v)}
            className="flex w-full flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-left transition hover:bg-slate-50"
          >
            <div className="flex flex-wrap items-center gap-2.5">
              <Receipt className="h-5 w-5 shrink-0 text-rose-600" />
              <span className="text-base font-bold text-slate-900">
                Koreksi &amp; Hapus Pengeluaran Operasional
              </span>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-700">
                {expTotal} Data
              </span>
            </div>
            <span className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700">
              {expPanelOpen ? (
                <>
                  Tutup Panel <ChevronUp className="h-3.5 w-3.5" />
                </>
              ) : (
                <>
                  Buka Panel <ChevronDown className="h-3.5 w-3.5" />
                </>
              )}
            </span>
          </button>

          {expPanelOpen && (
            <div className="space-y-4 border-t border-slate-200 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-slate-500">
                  Hapus pengeluaran yang salah input (termasuk dari shift yang sudah ditutup) dengan verifikasi password Super Admin.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="month"
                    value={expMonth}
                    onChange={(e) => {
                      setExpMonth(e.target.value || jakartaCurrentMonth());
                      setExpPage(0);
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
                  />
                  <select
                    value={expBranchFilter}
                    onChange={(e) => {
                      setExpBranchFilter(e.target.value);
                      setExpPage(0);
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
                  >
                    <option value="ALL">Semua Cabang</option>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.code} — {b.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={loadExpenses}
                    disabled={expLoading}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${expLoading ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                </div>
              </div>

              {expRows.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-5 text-center text-xs text-slate-500">
                  {expLoading ? 'Memuat data pengeluaran...' : 'Tidak ada pengeluaran pada bulan ini.'}
                </div>
              ) : (
                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-slate-50">
                  {expRows.map((exp) => (
                    <div key={exp.id} className="space-y-2.5 px-4 py-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-800">
                              {exp.branch_code} • {exp.branch_name}
                            </span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                exp.shift_status === 'OPEN'
                                  ? 'bg-emerald-100 text-emerald-700'
                                  : 'bg-slate-200 text-slate-600'
                              }`}
                            >
                              {exp.shift_status === 'OPEN' ? 'Shift Aktif' : 'Shift Ditutup'}
                            </span>
                            <span className="font-bold text-slate-900">{exp.description}</span>
                          </div>
                          <div className="text-slate-500">
                            {formatDateID(exp.expense_date)} • {exp.category_name} • oleh {exp.employee_name}
                          </div>
                        </div>

                        <div className="flex items-center gap-2.5 text-right tabular-nums">
                          <div className="text-sm font-extrabold text-rose-700">
                            -{formatIDR(exp.amount)}
                          </div>
                          {expDeleteTargetId !== exp.id && (
                            <button
                              type="button"
                              disabled={!isOnline}
                              onClick={() => {
                                setExpDeleteTargetId(exp.id);
                                setExpDeleteReason('');
                                setExpDeletePassword('');
                                setShowExpPassword(false);
                                setExpDeleteError(null);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] font-bold text-red-700 hover:bg-red-100 disabled:opacity-50"
                            >
                              <Trash2 className="h-3 w-3" />
                              Hapus
                            </button>
                          )}
                        </div>
                      </div>

                      {expDeleteTargetId === exp.id && (
                        <div className="space-y-2.5 rounded-xl border border-red-200 bg-white p-3.5">
                          <div className="flex items-center gap-1.5 text-xs font-bold text-red-700">
                            <Trash2 className="h-4 w-4" />
                            Konfirmasi Hapus Pengeluaran (Super Admin)
                          </div>
                          <div className="space-y-1.5">
                            <label className="block text-sm font-semibold text-[#102A56]">
                              Alasan Hapus <span className="text-[#DC2626]">*</span>
                            </label>
                            <input
                              type="text"
                              value={expDeleteReason}
                              onChange={(e) => setExpDeleteReason(e.target.value)}
                              placeholder="Contoh: Salah input pengeluaran, seharusnya tarik tunai / mutasi modal"
                              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-800 focus:border-red-500 focus:outline-none"
                            />
                          </div>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
                            <div className="space-y-1.5">
                              <label className="block text-sm font-semibold text-[#102A56]">
                                Password Super Admin <span className="text-[#DC2626]">*</span>
                              </label>
                              <div className="relative">
                                <input
                                  type={showExpPassword ? 'text' : 'password'}
                                  value={expDeletePassword}
                                  onChange={(e) => setExpDeletePassword(e.target.value)}
                                  placeholder="Masukkan password akun Super Admin..."
                                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 pr-10 text-sm text-slate-800 focus:border-red-500 focus:outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={() => setShowExpPassword((v) => !v)}
                                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                                  aria-label={showExpPassword ? 'Sembunyikan password' : 'Lihat password'}
                                >
                                  {showExpPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                                </button>
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={expDeleting}
                                onClick={() => {
                                  setExpDeleteTargetId(null);
                                  setExpDeleteError(null);
                                  setExpDeletePassword('');
                                }}
                                className="rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                              >
                                Batal
                              </button>
                              <button
                                type="button"
                                disabled={expDeleting}
                                onClick={async () => {
                                  if (!expDeleteReason.trim()) {
                                    setExpDeleteError('Alasan penghapusan wajib diisi.');
                                    return;
                                  }
                                  if (!expDeletePassword) {
                                    setExpDeleteError('Password Super Admin wajib diisi.');
                                    return;
                                  }
                                  setExpDeleting(true);
                                  setExpDeleteError(null);
                                  const { error: rpcErr } = await supabase.rpc('rpc_admin_delete_expense', {
                                    p_expense_id: exp.id,
                                    p_reason: expDeleteReason.trim(),
                                    p_password: expDeletePassword,
                                  });
                                  setExpDeleting(false);
                                  if (rpcErr) {
                                    setExpDeleteError(rpcErr.message);
                                    return;
                                  }
                                  setExpDeleteTargetId(null);
                                  setExpDeleteReason('');
                                  setExpDeletePassword('');
                                  setFeedback({
                                    type: 'success',
                                    msg: `Pengeluaran "${exp.description}" (${formatIDR(exp.amount)}) di ${exp.branch_name} berhasil dihapus.`,
                                  });
                                  await loadExpenses();
                                }}
                                className="rounded-xl bg-red-600 px-3.5 py-2.5 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-60"
                              >
                                {expDeleting ? 'Menghapus...' : 'Konfirmasi Hapus'}
                              </button>
                            </div>
                          </div>
                          {expDeleteError && (
                            <div className="rounded-lg bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                              {expDeleteError}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {expTotal > EXP_PAGE_SIZE && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-600">
                  <span>
                    Menampilkan {expPage * EXP_PAGE_SIZE + 1}–
                    {Math.min((expPage + 1) * EXP_PAGE_SIZE, expTotal)} dari {expTotal} data
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={expPage === 0 || expLoading}
                      onClick={() => setExpPage((p) => Math.max(0, p - 1))}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                      Prev
                    </button>
                    <span className="px-2 font-bold tabular-nums">
                      Hal {expPage + 1} / {Math.max(1, Math.ceil(expTotal / EXP_PAGE_SIZE))}
                    </span>
                    <button
                      type="button"
                      disabled={(expPage + 1) * EXP_PAGE_SIZE >= expTotal || expLoading}
                      onClick={() => setExpPage((p) => p + 1)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      Next
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Database & Performance Monitoring */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
                <Activity className="h-5 w-5 text-blue-600" /> Monitoring Database & Performa (Target 576rb Trx/Tahun)
              </h2>
              <p className="text-xs text-slate-500">
                Pantau koneksi PostgreSQL, cache hit ratio, waktu respons API, dan ukuran indeks tabel utama.
              </p>
            </div>
            <button
              type="button"
              onClick={loadMonitoring}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingStats ? 'animate-spin' : ''}`} /> Perbarui Metrik
            </button>
          </div>

          {dbStats && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-xl bg-slate-50 p-3">
                  <div className="text-xs text-slate-500">Koneksi DB (Aktif / Idle)</div>
                  <div className="mt-1 text-lg font-bold tabular-nums text-slate-900">
                    {dbStats.active_connections} / {dbStats.idle_connections}{' '}
                    <span className="text-xs font-normal text-slate-500">(max {dbStats.max_connections})</span>
                  </div>
                </div>
                <div className="rounded-xl bg-emerald-50 p-3">
                  <div className="text-xs text-emerald-800">Buffer Cache Hit Ratio</div>
                  <div className="mt-1 text-lg font-bold tabular-nums text-emerald-700">
                    {dbStats.cache_hit_ratio_pct}%
                  </div>
                </div>
                <div className="rounded-xl bg-blue-50 p-3">
                  <div className="text-xs text-blue-800">API Response Time</div>
                  <div className="mt-1 text-lg font-bold tabular-nums text-blue-700">
                    {apiLatencyMs ?? '-'} ms
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 p-3">
                  <div className="text-xs text-slate-500">Ukuran Total Database</div>
                  <div className="mt-1 flex items-center gap-1.5 text-lg font-bold text-slate-900">
                    <Database className="h-4 w-4 text-slate-500" /> {dbStats.database_size}
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Tabel</th>
                      <th className="px-3 py-2 text-right font-semibold">Estimasi Baris</th>
                      <th className="px-3 py-2 text-right font-semibold">Ukuran Total</th>
                      <th className="px-3 py-2 text-right font-semibold">Ukuran Indeks</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {dbStats.tables.map((t) => (
                      <tr key={t.table_name}>
                        <td className="px-3 py-2 font-mono font-semibold text-slate-800">{t.table_name}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatNumber(t.estimated_rows)}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-600">{t.total_size}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-blue-700">{t.index_size}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Fee Source Classification */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="mb-1 text-base font-bold text-slate-900">
            Klasifikasi Keuangan Sumber Fee & Cashback
          </h2>
          <p className="mb-4 text-xs text-slate-500">
            Atur bagaimana setiap sumber fee (termasuk Cashback BKLPK) dihitung dalam Total Gross Operating Income.
          </p>
          <div className="divide-y divide-slate-100">
            {feeSources.map((fs) => (
              <div key={fs.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                <div>
                  <div className="font-bold text-slate-900">{fs.name}</div>
                  <div className="text-xs text-slate-500">Kode: {fs.code}</div>
                </div>
                <select
                  value={fs.financial_classification}
                  onChange={(e) => updateFeeClassification(fs.id, e.target.value as FeeClassification)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold"
                >
                  <option value="OPERATING_INCOME">OPERATING_INCOME (Masuk Laba Operasional)</option>
                  <option value="OTHER_INCOME">OTHER_INCOME (Pendapatan Lain-lain)</option>
                  <option value="NON_INCOME">NON_INCOME (Bukan Pendapatan / Titipan)</option>
                </select>
              </div>
            ))}
          </div>
        </div>

        {/* Add New Branch & Negative Stock Policy */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
                <Building2 className="h-5 w-5 text-blue-600" /> Manajemen Cabang ({branches.length} Outlet)
              </h2>
              <p className="text-xs text-slate-500">
                Tambah cabang baru atau atur kebijakan stok negatif per cabang.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                if (!showAddBranch && !newBranchCode) {
                  setNewBranchCode(`CAB-${String(branches.length + 1).padStart(2, '0')}`);
                }
                setShowAddBranch((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#1D4ED8]"
            >
              <Plus className="h-4 w-4" /> Tambah Cabang Baru
            </button>
          </div>

          {showAddBranch && (
            <form
              onSubmit={handleCreateBranch}
              className="mb-4 grid grid-cols-1 gap-3 rounded-xl border border-blue-200 bg-blue-50/50 p-4 sm:grid-cols-3"
            >
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Kode Cabang *</label>
                <input
                  type="text"
                  required
                  value={newBranchCode}
                  onChange={(e) => setNewBranchCode(e.target.value)}
                  placeholder="CAB-09"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm uppercase"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Nama Cabang / Outlet *</label>
                <input
                  type="text"
                  required
                  value={newBranchName}
                  onChange={(e) => setNewBranchName(e.target.value)}
                  placeholder="Contoh: Srikandi"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Alamat (Opsional)</label>
                <input
                  type="text"
                  value={newBranchAddress}
                  onChange={(e) => setNewBranchAddress(e.target.value)}
                  placeholder="Alamat outlet"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 sm:col-span-3">
                <button
                  type="button"
                  onClick={() => setShowAddBranch(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingBranch || !isOnline}
                  className="rounded-lg bg-[#102A56] px-4 py-2 text-xs font-bold text-white hover:bg-[#193B75] disabled:opacity-50"
                >
                  {savingBranch ? 'Menyimpan...' : 'Simpan Cabang Baru'}
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {branches.map((b) => (
              <div
                key={b.id}
                className="flex items-center justify-between rounded-xl border border-slate-200 px-4 py-3 text-sm"
              >
                <div>
                  <div className="font-bold text-slate-900">{b.name}</div>
                  <div className="text-xs text-slate-500">{b.code}</div>
                </div>
                <button
                  type="button"
                  onClick={() => toggleNegativeStock(b)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-bold ${
                    b.allow_negative_stock
                      ? 'bg-amber-100 text-amber-900'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {b.allow_negative_stock ? 'Diizinkan' : 'Dilarang (Aman)'}
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </AdminLayout>
  );
}
