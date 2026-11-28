import React, { useState } from 'react';
import {
  Lock,
  User,
  WifiOff,
  ShieldAlert,
  ShieldCheck,
  Crown,
  Store,
  CheckCircle2,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useOnline } from '../contexts/OnlineContext';
import { isSupabaseConfigured } from '../lib/supabase';
import { AlertBanner } from '../components/AlertBanner';

const DEV_BRANCH_ACCOUNTS = [
  { username: 'express1', label: 'Express — Admin 1' },
  { username: 'express2', label: 'Express — Admin 2' },
  { username: 'ponokawan1', label: 'Ponokawan — Admin 1' },
  { username: 'ponokawan2', label: 'Ponokawan — Admin 2' },
  { username: 'berkahmakmur1', label: 'Berkah Makmur — Admin 1' },
  { username: 'berkahmakmur2', label: 'Berkah Makmur — Admin 2' },
  { username: 'janakara1', label: 'Janakara — Admin 1' },
  { username: 'janakara2', label: 'Janakara — Admin 2' },
  { username: 'brilia1', label: 'Brilia — Admin 1' },
  { username: 'brilia2', label: 'Brilia — Admin 2' },
  { username: 'arjuna1', label: 'Arjuna — Admin 1' },
  { username: 'arjuna2', label: 'Arjuna — Admin 2' },
  { username: 'damarjaya1', label: 'Damarjaya — Admin 1' },
  { username: 'damarjaya2', label: 'Damarjaya — Admin 2' },
  { username: 'paradise1', label: 'Paradise — Admin 1' },
  { username: 'paradise2', label: 'Paradise — Admin 2' },
];

export function LoginPage() {
  const { signInWithUsername, authError } = useAuth();
  const { isOnline } = useOnline();
  const isDevQuickPortal = false;

  const [selectedBranchUser, setSelectedBranchUser] = useState(DEV_BRANCH_ACCOUNTS[0].username);
  const [showCustomForm, setShowCustomForm] = useState(!isDevQuickPortal);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submittingRole, setSubmittingRole] = useState<'admin' | 'branch' | 'custom' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleQuickLogin = async (targetUsername: string, role: 'admin' | 'branch') => {
    if (!isOnline) {
      setError('Koneksi internet diperlukan untuk masuk.');
      return;
    }
    setSubmittingRole(role);
    setError(null);
    const pw = role === 'admin' ? 'AdminBrilink#2026!' : 'KasirBrilink#2026!';
    const res = await signInWithUsername(targetUsername, pw);
    if (res.error) setError(res.error);
    setSubmittingRole(null);
  };

  const handleCustomSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) {
      setError('Koneksi internet diperlukan untuk masuk.');
      return;
    }
    if (!username.trim() || !password) {
      setError('Username dan password wajib diisi.');
      return;
    }
    setSubmittingRole('custom');
    setError(null);
    const res = await signInWithUsername(username, password);
    if (res.error) setError(res.error);
    setSubmittingRole(null);
  };

  const disabled = submittingRole !== null || !isOnline || !isSupabaseConfigured;

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F3F6FA] px-4 py-10">
      <div className="w-full max-w-4xl">
        {/* Header Branding */}
        <div className="mb-7 text-center">
          <div className="mx-auto flex h-28 w-28 items-center justify-center rounded-full border border-slate-200/80 bg-gradient-to-br from-slate-50 via-slate-200/70 to-slate-300/80 p-4 shadow-sm sm:h-32 sm:w-32">
            <img
              src="/bigbook-logo.png"
              alt="BigBook Apps"
              className="h-full w-full object-contain mix-blend-multiply"
            />
          </div>
          <h1 className="mt-2 text-2xl font-extrabold tracking-tight text-[#102A56] sm:text-3xl">
            BigBook <span className="text-[#2563EB]">Apps</span>
          </h1>
          {/* Hidden per request: subtitle 8 cabang */}
          {isDevQuickPortal && (
            <div className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-[#2563EB]/25 bg-white px-3.5 py-1 text-xs font-semibold text-[#102A56] shadow-xs">
              <ShieldCheck className="h-3.5 w-3.5 text-[#16A34A]" />
              Mode Pengembangan Aktif • Akses Cepat Langsung di Bawah
            </div>
          )}
        </div>

        {/* Warnings / Errors */}
        <div className="mx-auto mb-5 max-w-2xl space-y-3">
          {!isSupabaseConfigured && (
            <div className="rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/10 p-4 text-xs text-amber-950">
              <div className="mb-1 flex items-center gap-1.5 font-bold">
                <ShieldAlert className="h-4 w-4 text-[#F59E0B]" /> Konfigurasi Supabase Belum Diisi
              </div>
              <p>
                Isi <code>VITE_SUPABASE_URL</code> dan <code>VITE_SUPABASE_ANON_KEY</code> di file{' '}
                <code>.env.local</code>.
              </p>
            </div>
          )}

          {(error || authError) && <AlertBanner type="error" message={error || authError || ''} />}

          {!isOnline && (
            <div className="flex items-center gap-2 rounded-xl border border-[#DC2626]/30 bg-[#DC2626]/10 px-3.5 py-3 text-xs font-semibold text-[#DC2626]">
              <WifiOff className="h-4 w-4 shrink-0" />
              Tidak ada koneksi internet. Login hanya tersedia saat online.
            </div>
          )}
        </div>

        {/* Quick-Access Portal Cards (Dev Mode Only) */}
        {isDevQuickPortal && (
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            {/* Card 1: Super Admin */}
            <div className="fintech-card flex flex-col justify-between p-6">
              <div>
                <div className="mb-4 flex items-center justify-between">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#102A56] text-white">
                    <Crown className="h-5 w-5" />
                  </div>
                  <span className="rounded-full border border-[#102A56]/15 bg-[#F3F6FA] px-3 py-1 text-[11px] font-bold tracking-wide text-[#102A56]">
                    OWNER & PIMPINAN
                  </span>
                </div>

                <h2 className="text-lg font-extrabold text-[#102A56]">Dashboard Super Admin</h2>
                <p className="mt-0.5 font-mono text-xs text-slate-500">@superadmin</p>

                <ul className="mt-4 space-y-2 border-t border-slate-100 pt-4 text-xs text-slate-600">
                  <li className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#16A34A]" />
                    Konsolidasi Laba, Fee Puput/Aisha/BRI & Cashback
                  </li>
                  <li className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#16A34A]" />
                    Atur Harga Jual Produk & Pantau Stok 8 Cabang
                  </li>
                  <li className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#16A34A]" />
                    Monitoring Shift, Selisih Saldo & Serah Terima
                  </li>
                  <li className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#16A34A]" />
                    Ekspor Laporan Excel (.xlsx) & PDF + Log Audit
                  </li>
                </ul>
              </div>

              <button
                type="button"
                disabled={disabled}
                onClick={() => handleQuickLogin('superadmin', 'admin')}
                className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-[#102A56] py-3.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#193B75] active:scale-[0.99] disabled:opacity-50"
              >
                {submittingRole === 'admin' ? 'Membuka Super Admin...' : 'Buka Super Admin'}
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>

            {/* Card 2: Terminal Kasir 8 Cabang */}
            <div className="fintech-card flex flex-col justify-between p-6">
              <div>
                <div className="mb-4 flex items-center justify-between">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#2563EB] text-white">
                    <Store className="h-5 w-5" />
                  </div>
                  <span className="rounded-full border border-[#16A34A]/25 bg-[#16A34A]/10 px-3 py-1 text-[11px] font-bold tracking-wide text-[#16A34A]">
                    KASIR 8 CABANG (16 AKUN)
                  </span>
                </div>

                <h2 className="text-lg font-extrabold text-[#102A56]">Terminal Kasir Cabang</h2>
                <div className="mt-2.5">
                  <select
                    value={selectedBranchUser}
                    onChange={(e) => setSelectedBranchUser(e.target.value)}
                    disabled={disabled}
                    className="w-full rounded-xl border border-slate-300 bg-[#F3F6FA] px-3 py-2.5 text-sm font-semibold text-[#102A56] focus:border-[#2563EB] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
                  >
                    {DEV_BRANCH_ACCOUNTS.map((acc) => (
                      <option key={acc.username} value={acc.username}>
                        {acc.label} ({acc.username})
                      </option>
                    ))}
                  </select>
                </div>

                <ul className="mt-4 space-y-2 border-t border-slate-100 pt-4 text-xs text-slate-600">
                  <li className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#16A34A]" />
                    Transaksi BRILink Individual (Berhasil / Gagal / Reversal)
                  </li>
                  <li className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#16A34A]" />
                    Penjualan Minuman & Aksesoris + Pembelian Stok
                  </li>
                  <li className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#16A34A]" />
                    Buka/Tutup Shift, Cek Operasional & Serah Terima 2 Orang
                  </li>
                  <li className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#16A34A]" />
                    Akses Terisolasi Otomatis Khusus Cabang Terpilih
                  </li>
                </ul>
              </div>

              <button
                type="button"
                disabled={disabled}
                onClick={() => handleQuickLogin(selectedBranchUser, 'branch')}
                className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-[#2563EB] py-3.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#1D4ED8] active:scale-[0.99] disabled:opacity-50"
              >
                {submittingRole === 'branch' ? 'Membuka Kasir Cabang...' : 'Buka Kasir Cabang'}
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {/* Collapsible Custom Username & Password Form */}
        {isDevQuickPortal && (
          <div className="mt-6 text-center">
            <button
              type="button"
              onClick={() => setShowCustomForm((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 transition hover:text-[#102A56]"
            >
              Masuk menggunakan username & password kustom
              {showCustomForm ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>
          </div>
        )}

        {showCustomForm && (
          <div className="fintech-card mx-auto mt-4 max-w-md p-6">
            <form onSubmit={handleCustomSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="username" className="block text-sm font-semibold text-[#102A56]">
                  Username
                </label>
                <div className="relative">
                  <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="username"
                    type="text"
                    autoComplete="username"
                    autoCapitalize="none"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Contoh: express1 atau superadmin"
                    className="w-full rounded-xl border border-slate-300 py-3 pl-10 pr-3.5 text-[#102A56] placeholder:text-slate-400 focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
                    disabled={disabled}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="password" className="block text-sm font-semibold text-[#102A56]">
                  Password
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Masukkan password"
                    className="w-full rounded-xl border border-slate-300 py-3 pl-10 pr-10 text-[#102A56] placeholder:text-slate-400 focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
                    disabled={disabled}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Sembunyikan password' : 'Lihat password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-[#102A56]"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={disabled}
                className="w-full rounded-xl bg-[#102A56] py-3.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#193B75] disabled:opacity-50"
              >
                {submittingRole === 'custom' ? 'Memverifikasi...' : 'Masuk ke Sistem'}
              </button>
            </form>
          </div>
        )}

        <p className="mt-6 text-center text-xs text-slate-400">
          BigBook • Zona Waktu Asia/Jakarta (WIB) • Mata Uang IDR
        </p>
      </div>
    </div>
  );
}
