import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  ArrowLeftRight,
  Clock,
  Tag,
  Users,
  Bell,
  FileSpreadsheet,
  Settings,
  LogOut,
  Menu,
  X,
  Building2,
  TrendingUp,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';

const navItems = [
  { to: '/admin', label: 'Dashboard Konsolidasi', icon: LayoutDashboard },
  { to: '/admin/evaluation', label: 'Evaluasi', icon: TrendingUp },
  { to: '/admin/transactions', label: 'Transaksi BRILink', icon: ArrowLeftRight },
  { to: '/admin/shifts', label: 'Shift & Serah Terima', icon: Clock },
  { to: '/admin/prices', label: 'Harga Jual & Stok', icon: Tag },
  { to: '/admin/reports', label: 'Laporan & Ekspor', icon: FileSpreadsheet },
  { to: '/admin/employees', label: 'Akun Karyawan (17)', icon: Users },
  { to: '/admin/notifications', label: 'Notifikasi Penting', icon: Bell, badge: true },
  // Hidden per request: Log Audit menu
  // { to: '/admin/audit', label: 'Log Audit', icon: ShieldCheck },
  { to: '/admin/settings', label: 'Konfigurasi & Monitor', icon: Settings },
];

export function AdminLayout({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  const { profile, signOut } = useAuth();
  const location = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    const fetchUnread = async () => {
      const { count } = await supabase
        .from('operational_notifications')
        .select('id', { count: 'exact', head: true })
        .eq('is_resolved', false);
      setUnreadCount(count ?? 0);
    };
    fetchUnread();

    const channel = supabase
      .channel('admin-notifications-badge')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'operational_notifications' },
        () => fetchUnread()
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  const SidebarContent = (
    <div className="flex h-full flex-col bg-[#102A56] text-slate-100">
      <div className="flex items-center justify-between border-b border-white/10 px-5 py-5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-slate-200/80 bg-gradient-to-br from-slate-50 via-slate-200/70 to-slate-300/80 p-1 shadow-sm">
            <img
              src="/bigbook-logo.png"
              alt="BigBook"
              className="h-full w-full object-contain mix-blend-multiply"
            />
          </div>
          <div>
            <div className="text-sm font-extrabold tracking-tight text-white">BigBook Pusat</div>
            <div className="mt-0.5 flex items-center gap-1 text-xs text-blue-200/90">
              <Building2 className="h-3 w-3" /> 8 Cabang Terkelola
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setDrawerOpen(false)}
          className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 lg:hidden"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = location.pathname === item.to;
          return (
            <Link
              key={item.to}
              to={item.to}
              onClick={() => setDrawerOpen(false)}
              className={`flex items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
                active
                  ? 'bg-[#2563EB] font-semibold text-white shadow-sm'
                  : 'text-slate-200/90 hover:bg-white/10 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-3">
                <Icon className="h-4 w-4 shrink-0" />
                {item.label}
              </span>
              {item.badge && unreadCount > 0 && (
                <span className="rounded-full bg-[#DC2626] px-2 py-0.5 text-xs font-bold text-white">
                  {unreadCount}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      <div className="border-t border-white/10 p-4">
        <div className="mb-3 rounded-xl bg-white/5 px-3 py-2.5 text-xs text-blue-100">
          <div className="font-bold text-white">{profile?.full_name}</div>
          <div className="mt-0.5 opacity-80">@{profile?.username} • Super Admin</div>
        </div>
        <button
          type="button"
          onClick={() => signOut()}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-white/10 px-3 py-2.5 text-xs font-semibold text-white transition hover:bg-[#DC2626]"
        >
          <LogOut className="h-4 w-4" /> Keluar
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F3F6FA]">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 lg:block">{SidebarContent}</aside>

      {/* Mobile Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="w-72 max-w-[85vw]">{SidebarContent}</div>
          <div
            className="flex-1 bg-[#102A56]/40 backdrop-blur-[1px]"
            onClick={() => setDrawerOpen(false)}
          />
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-200/80 bg-white px-4 py-3.5 lg:px-8">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="rounded-xl border border-slate-200 p-2 text-[#102A56] hover:bg-[#F3F6FA] lg:hidden"
              aria-label="Buka menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <h1 className="text-lg font-extrabold tracking-tight text-[#102A56]">{title}</h1>
          </div>
          <Link
            to="/admin/notifications"
            className="relative flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-[#102A56] transition hover:bg-[#F3F6FA]"
          >
            <Bell className="h-4 w-4 text-[#2563EB]" />
            <span className="hidden sm:inline">Notifikasi</span>
            {unreadCount > 0 && (
              <span className="rounded-full bg-[#DC2626] px-1.5 py-0.5 text-[11px] font-bold text-white">
                {unreadCount}
              </span>
            )}
          </Link>
        </header>

        <main className="flex-1 p-4 lg:p-8">{children}</main>
      </div>
    </div>
  );
}
