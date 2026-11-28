import React, { useCallback, useEffect, useState } from 'react';
import { UserPlus, Power, KeyRound, Eye, EyeOff, X } from 'lucide-react';
import { AdminLayout } from '../../components/AdminLayout';
import { AlertBanner } from '../../components/AlertBanner';
import { supabase } from '../../lib/supabase';
import { useOnline } from '../../contexts/OnlineContext';
import type { Branch, ShiftType, UserProfile } from '../../types/database';

export function AdminEmployeesPage() {
  const { isOnline } = useOnline();
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [branchId, setBranchId] = useState('');
  const [shift] = useState<ShiftType>('MORNING');
  const [phone, setPhone] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [filterBranchId, setFilterBranchId] = useState<string>('ALL');
  const [editTarget, setEditTarget] = useState<UserProfile | null>(null);
  const [editUsername, setEditUsername] = useState('');
  const [editFullName, setEditFullName] = useState('');
  const [editPassword, setEditPassword] = useState('');
  const [showEditPassword, setShowEditPassword] = useState(false);
  const [savingCreds, setSavingCreds] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  const loadData = useCallback(async () => {
    const [{ data: u }, { data: b }] = await Promise.all([
      supabase
        .from('user_profiles')
        .select('*, branch:branches(id, code, name)')
        .order('role', { ascending: false })
        .order('username', { ascending: true }),
      supabase.from('branches').select('*').order('code'),
    ]);
    setUsers((u as UserProfile[]) || []);
    const bList = (b as Branch[]) || [];
    setBranches(bList);
    if (bList.length > 0 && !branchId) setBranchId(bList[0].id);
  }, [branchId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleToggleActive = async (target: UserProfile) => {
    if (!isOnline) return;
    const { error } = await supabase.rpc('rpc_toggle_user_active', {
      p_target_user_id: target.id,
      p_is_active: !target.is_active,
    });
    if (error) {
      setFeedback({ type: 'error', msg: error.message });
    } else {
      setFeedback({
        type: 'success',
        msg: `Akun @${target.username} berhasil ${!target.is_active ? 'diaktifkan' : 'dinonaktifkan'}.`,
      });
      await loadData();
    }
  };

  const handleCreateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) return;
    setSubmitting(true);
    setFeedback(null);

    const { data, error } = await supabase.functions.invoke('manage-employee', {
      body: {
        action: 'create',
        username: username.trim().toLowerCase(),
        password,
        full_name: fullName.trim(),
        branch_id: branchId,
        default_shift: shift,
        phone: phone.trim(),
      },
    });

    if (error || data?.error) {
      setFeedback({
        type: 'error',
        msg: data?.error || error?.message || 'Gagal membuat akun. Pastikan Edge Function manage-employee sudah di-deploy.',
      });
    } else {
      setFeedback({
        type: 'success',
        msg: `Akun karyawan @${username.trim().toLowerCase()} berhasil dibuat.`,
      });
      setUsername('');
      setFullName('');
      setPassword('');
      setPhone('');
      setShowCreate(false);
      await loadData();
    }
    setSubmitting(false);
  };

  const openEditCredentials = (target: UserProfile) => {
    setEditTarget(target);
    setEditUsername(target.username);
    setEditFullName(target.full_name);
    setEditPassword('');
    setShowEditPassword(false);
    setFeedback(null);
  };

  const handleUpdateCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline || !editTarget) return;
    setSavingCreds(true);
    setFeedback(null);

    const { data, error } = await supabase.functions.invoke('manage-employee', {
      body: {
        action: 'update_credentials',
        user_id: editTarget.id,
        username: editUsername.trim().toLowerCase(),
        full_name: editFullName.trim(),
        new_password: editPassword.trim() || undefined,
      },
    });

    if (error || data?.error) {
      setFeedback({
        type: 'error',
        msg: data?.error || error?.message || 'Gagal memperbarui username/password.',
      });
    } else {
      setFeedback({
        type: 'success',
        msg: `Kredensial akun @${editUsername.trim().toLowerCase()} berhasil diperbarui${editPassword.trim() ? ' (termasuk password baru)' : ''}.`,
      });
      setEditTarget(null);
      setEditPassword('');
      await loadData();
    }
    setSavingCreds(false);
  };

  const filteredUsers =
    filterBranchId === 'ALL' ? users : users.filter((u) => u.branch_id === filterBranchId);

  return (
    <AdminLayout title="Manajemen Akun Karyawan & Admin">
      <div className="space-y-4">
        {feedback && (
          <AlertBanner type={feedback.type} message={feedback.msg} onDismiss={() => setFeedback(null)} />
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center gap-3 text-sm text-slate-700">
            <span>
              Total akun: <strong>{filteredUsers.length}</strong>
            </span>
            <select
              value={filterBranchId}
              onChange={(e) => setFilterBranchId(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
            >
              <option value="ALL">Semua Cabang / Toko</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.code} — {b.name}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700"
          >
            <UserPlus className="h-4 w-4" /> Tambah Akun Karyawan
          </button>
        </div>

        {showCreate && (
          <form
            onSubmit={handleCreateEmployee}
            className="grid grid-cols-1 gap-3 rounded-2xl border border-blue-200 bg-white p-5 shadow-sm sm:grid-cols-2"
          >
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700">Username *</label>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Contoh: cab1_pagi"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700">Nama Lengkap *</label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Nama karyawan"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700">Password Awal (min. 8 karakter) *</label>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700">Cabang *</label>
              <select
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>{b.code} — {b.name}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700">No. HP (Opsional)</label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 sm:col-span-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting || !isOnline}
                className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                {submitting ? 'Membuat...' : 'Buat Akun'}
              </button>
            </div>
          </form>
        )}

        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-semibold">Username</th>
                  <th className="px-3 py-3 font-semibold">Nama Lengkap</th>
                  <th className="px-3 py-3 font-semibold">Peran</th>
                  <th className="px-3 py-3 font-semibold">Cabang</th>
                  <th className="px-3 py-3 font-semibold">Status</th>
                  <th className="px-3 py-3 text-right font-semibold">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredUsers.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono font-bold text-slate-900">@{u.username}</td>
                    <td className="px-3 py-3 font-medium text-slate-800">{u.full_name}</td>
                    <td className="px-3 py-3">
                      <span className={`rounded px-2 py-0.5 text-[11px] font-bold ${u.role === 'SUPER_ADMIN' ? 'bg-indigo-100 text-indigo-800' : 'bg-slate-100 text-slate-700'}`}>
                        {u.role}
                      </span>
                    </td>
                    <td className="px-3 py-3">{u.branch ? `${u.branch.code} — ${u.branch.name}` : 'Semua Cabang'}</td>
                    <td className="px-3 py-3">
                      <span className={`rounded px-2 py-0.5 text-[11px] font-bold ${u.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}`}>
                        {u.is_active ? 'AKTIF' : 'NONAKTIF'}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right">
                      {u.role !== 'SUPER_ADMIN' && (
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditCredentials(u)}
                            disabled={!isOnline}
                            className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-100"
                          >
                            <KeyRound className="h-3.5 w-3.5" />
                            Ubah Akun
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleActive(u)}
                            disabled={!isOnline}
                            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                              u.is_active
                                ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                                : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                            }`}
                          >
                            <Power className="h-3.5 w-3.5" />
                            {u.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {editTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
            <form
              onSubmit={handleUpdateCredentials}
              className="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-xl"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-base font-bold text-[#102A56]">
                    Ubah Username &amp; Password Admin Cabang
                  </h3>
                  <p className="text-xs text-slate-500">
                    {editTarget.branch ? `${editTarget.branch.code} — ${editTarget.branch.name}` : 'Cabang'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditTarget(null)}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Username *</label>
                <input
                  type="text"
                  required
                  value={editUsername}
                  onChange={(e) => setEditUsername(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm font-semibold"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Nama Lengkap *</label>
                <input
                  type="text"
                  required
                  value={editFullName}
                  onChange={(e) => setEditFullName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">
                  Password Baru (kosongkan jika tidak diubah, min. 8 karakter)
                </label>
                <div className="relative">
                  <input
                    type={showEditPassword ? 'text' : 'password'}
                    minLength={8}
                    value={editPassword}
                    onChange={(e) => setEditPassword(e.target.value)}
                    placeholder="Isi password baru..."
                    className="w-full rounded-lg border border-slate-300 py-2 pl-3 pr-10 text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowEditPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  >
                    {showEditPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditTarget(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingCreds || !isOnline}
                  className="rounded-lg bg-[#102A56] px-4 py-2 text-xs font-bold text-white hover:bg-[#193B75] disabled:opacity-50"
                >
                  {savingCreds ? 'Menyimpan...' : 'Simpan Perubahan'}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
