import { LogOut, Building2, User } from 'lucide-react';
import { EmployeeLayout } from '../../components/EmployeeLayout';
import { useAuth } from '../../contexts/AuthContext';

export function EmployeeAccountPage() {
  const { profile, signOut } = useAuth();

  return (
    <EmployeeLayout title="Akun Saya">
      <div className="space-y-5">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="mb-4 text-base font-bold text-slate-900">Informasi Akun & Cabang</h2>
          <div className="space-y-3 text-sm">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <span className="flex items-center gap-2 text-slate-500">
                <User className="h-4 w-4" /> Nama Lengkap
              </span>
              <span className="font-semibold text-slate-900">{profile?.full_name}</span>
            </div>
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <span className="text-slate-500">Username</span>
              <span className="font-mono font-semibold text-slate-900">@{profile?.username}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 text-slate-500">
                <Building2 className="h-4 w-4" /> Cabang Terdaftar
              </span>
              <span className="font-semibold text-blue-700">
                {profile?.branch?.code} — {profile?.branch?.name}
              </span>
            </div>
          </div>
        </div>

        {/* Hidden per request: Ganti Password managed by Super Admin */}

        <button
          type="button"
          onClick={() => signOut()}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50 py-3.5 text-sm font-bold text-red-700 hover:bg-red-100"
        >
          <LogOut className="h-5 w-5" /> Keluar dari Aplikasi
        </button>
      </div>
    </EmployeeLayout>
  );
}
