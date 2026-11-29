import { useCallback, useEffect, useState } from 'react';
import { Activity, Database, RefreshCw, Building2, Plus } from 'lucide-react';
import { AdminLayout } from '../../components/AdminLayout';
import { AlertBanner } from '../../components/AlertBanner';
import { supabase } from '../../lib/supabase';
import { useOnline } from '../../contexts/OnlineContext';
import { formatNumber } from '../../lib/format';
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

  useEffect(() => {
    loadData();
    loadMonitoring();
  }, [loadData, loadMonitoring]);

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
