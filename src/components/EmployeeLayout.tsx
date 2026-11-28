import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Building2,
  ClipboardList,
  Handshake,
  Home,
  ShoppingBag,
  UserCircle,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useOnline } from '../contexts/OnlineContext';
import { supabase } from '../lib/supabase';
import { formatIDR, formatDateTimeID } from '../lib/format';
import type { ShiftHandover } from '../types/database';

interface EmployeeLayoutProps {
  title?: string;
  children: React.ReactNode;
}

const bottomNav = [
  { to: '/employee', label: 'Beranda', icon: Home },
  { to: '/employee/sales', label: 'Jual', icon: ShoppingBag },
  { to: '/employee/brilink', label: 'BRILink', icon: ArrowLeftRight, primary: true },
  { to: '/employee/shifts', label: 'Shift', icon: ClipboardList },
  { to: '/employee/account', label: 'Akun', icon: UserCircle },
];

export function EmployeeLayout({ title, children }: EmployeeLayoutProps) {
  const { profile } = useAuth();
  const { isOnline } = useOnline();
  const location = useLocation();
  const navigate = useNavigate();
  const isHome = location.pathname === '/employee';
  const isHandoverPage = location.pathname === '/employee/handover';
  const isAccountPage = location.pathname === '/employee/account';

  const [pendingHandover, setPendingHandover] = useState<ShiftHandover | null>(null);

  useEffect(() => {
    if (!profile?.branch_id) return;
    const fetchPending = async () => {
      const { data } = await supabase
        .from('shift_handover')
        .select(
          '*, outgoing_employee:user_profiles!shift_handover_outgoing_employee_id_fkey(full_name, username)'
        )
        .eq('branch_id', profile.branch_id)
        .eq('status', 'PENDING')
        .order('handed_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      setPendingHandover((data as ShiftHandover) || null);
    };
    fetchPending();

    const channel = supabase
      .channel(`emp-handover-popup-${profile.branch_id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'shift_handover' },
        () => fetchPending()
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [profile?.branch_id, location.pathname]);

  const showHandoverModal =
    Boolean(pendingHandover) &&
    pendingHandover?.outgoing_employee_id !== profile?.id &&
    !isHandoverPage &&
    !isAccountPage;

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#F3F6FA] pb-28">
      {/* Deep Navy Top Bar */}
      <header className="sticky top-0 z-30 bg-[#102A56] text-white shadow-sm">
        <div className="mx-auto flex max-w-2xl items-center justify-between px-4 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            {!isHome ? (
              <Link
                to="/employee"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10 text-white active:bg-white/20"
                aria-label="Kembali ke Beranda"
              >
                <ArrowLeft className="h-5 w-5" />
              </Link>
            ) : (
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-slate-200/80 bg-gradient-to-br from-slate-50 via-slate-200/70 to-slate-300/80 p-1 shadow-sm">
                <img
                  src="/bigbook-logo.png"
                  alt="BigBook"
                  className="h-full w-full object-contain mix-blend-multiply"
                />
              </div>
            )}
            <div className="min-w-0">
              <h1 className="truncate text-base font-bold leading-tight text-white">
                {title || 'BRILink Kasir'}
              </h1>
              <div className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-blue-100/90">
                <Building2 className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate font-medium">{profile?.branch?.name ?? 'Cabang'}</span>
                <span className="opacity-60">•</span>
                <span className="truncate">{profile?.full_name}</span>
              </div>
            </div>
          </div>

          <span
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
              isOnline
                ? 'bg-[#16A34A]/20 text-emerald-200'
                : 'bg-[#DC2626]/30 text-red-100'
            }`}
          >
            {isOnline ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
            {isOnline ? 'Online' : 'Offline'}
          </span>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-2xl px-4 py-5">{children}</main>

      {/* Auto Pop-up Konfirmasi Serah Terima Shift */}
      {showHandoverModal && pendingHandover && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#102A56]/65 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#F59E0B]/15 text-[#F59E0B]">
              <Handshake className="h-7 w-7" />
            </div>
            <h2 className="text-center text-lg font-extrabold text-[#102A56]">
              Konfirmasi Serah Terima Shift
            </h2>
            <p className="mt-1 text-center text-xs text-slate-600">
              Shift sebelumnya ditutup oleh{' '}
              <strong className="text-[#102A56]">
                {pendingHandover.outgoing_employee?.full_name}
              </strong>{' '}
              ({formatDateTimeID(pendingHandover.handed_at)}).
            </p>

            <div className="mt-4 space-y-2 rounded-xl border border-[#F59E0B]/30 bg-[#F59E0B]/10 p-3.5 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-600">ATM Diserahkan</span>
                <span className="font-bold tabular-nums text-[#102A56]">
                  {formatIDR(pendingHandover.handed_atm_puput)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Cash Diserahkan</span>
                <span className="font-bold tabular-nums text-[#102A56]">
                  {formatIDR(pendingHandover.handed_cash)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Aplikasi Opsional</span>
                <span className="font-bold tabular-nums text-[#102A56]">
                  {formatIDR(pendingHandover.handed_amanah_bklpk)}
                </span>
              </div>
              <div className="flex justify-between border-t border-[#F59E0B]/30 pt-2 text-sm">
                <span className="font-bold text-[#102A56]">Total Saldo</span>
                <span className="font-extrabold tabular-nums text-[#102A56]">
                  {formatIDR(pendingHandover.handed_total_balance)}
                </span>
              </div>
            </div>

            <p className="mt-3 rounded-lg bg-[#DC2626]/10 px-3 py-2 text-center text-[11px] font-semibold text-[#DC2626]">
              Transaksi & buka shift dikunci sampai serah terima ini disetujui.
            </p>

            <div className="mt-5">
              <button
                type="button"
                onClick={() => navigate('/employee/handover')}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#2563EB] py-3.5 text-sm font-extrabold text-white shadow-sm hover:bg-[#1D4ED8]"
              >
                Cek & Setujui Sekarang <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clean Android Mobile Bottom Navigation */}
      <nav
        aria-label="Navigasi Utama Kasir"
        className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white shadow-[0_-2px_12px_rgba(16,42,86,0.06)]"
      >
        <div className="mx-auto grid max-w-2xl grid-cols-5 items-end px-1 pt-1.5">
          {bottomNav.map((item) => {
            const Icon = item.icon;
            const active = location.pathname === item.to;
            if (item.primary) {
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className="flex flex-col items-center justify-center pb-1"
                >
                  <span
                    className={`-mt-5 flex h-12 w-12 items-center justify-center rounded-2xl shadow-md transition active:scale-95 ${
                      active
                        ? 'bg-[#102A56] text-white ring-4 ring-white'
                        : 'bg-[#2563EB] text-white ring-4 ring-white'
                    }`}
                  >
                    <Icon className="h-6 w-6" />
                  </span>
                  <span
                    className={`mt-1 text-[11px] font-bold ${
                      active ? 'text-[#102A56]' : 'text-[#2563EB]'
                    }`}
                  >
                    {item.label}
                  </span>
                </Link>
              );
            }
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`flex min-h-[52px] flex-col items-center justify-center gap-0.5 rounded-xl py-1 text-[11px] font-semibold transition active:bg-[#F3F6FA] ${
                  active ? 'text-[#2563EB]' : 'text-slate-500'
                }`}
              >
                <Icon className={`h-5 w-5 ${active ? 'text-[#2563EB]' : 'text-slate-400'}`} />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
