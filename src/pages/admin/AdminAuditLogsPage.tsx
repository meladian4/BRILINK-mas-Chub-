import { useCallback, useEffect, useState } from 'react';
import { AdminLayout } from '../../components/AdminLayout';
import { supabase } from '../../lib/supabase';
import { formatDateTimeID } from '../../lib/format';
import type { AuditLog, Branch } from '../../types/database';

export function AdminAuditLogsPage() {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState('ALL');
  const [mode, setMode] = useState<'REVERSAL_EDIT' | 'REVERSAL_ONLY' | 'ALL'>('REVERSAL_EDIT');
  const [actionFilter, setActionFilter] = useState('');

  useEffect(() => {
    supabase.from('branches').select('*').order('code').then(({ data }) => {
      setBranches((data as Branch[]) || []);
    });
  }, []);

  const loadLogs = useCallback(async () => {
    let q = supabase
      .from('audit_logs')
      .select('*, user:user_profiles(full_name, username, role), branch:branches(code, name)')
      .order('created_at', { ascending: false })
      .limit(mode === 'ALL' ? 100 : 300);
    if (branchId !== 'ALL') q = q.eq('branch_id', branchId);
    if (mode === 'REVERSAL_ONLY') {
      q = q.ilike('action', '%REVERSAL%');
    }
    if (actionFilter.trim()) q = q.ilike('action', `%${actionFilter.trim()}%`);
    const { data } = await q;
    let rows = (data as AuditLog[]) || [];
    if (mode === 'REVERSAL_EDIT') {
      rows = rows.filter((l) =>
        /(REVERSAL|CHANGED|EDIT|UPDATE|ADJUST)/i.test(l.action || '')
      );
    }
    setLogs(rows.slice(0, 100));
  }, [branchId, mode, actionFilter]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  return (
    <AdminLayout title="Log Audit & Riwayat Aktivitas">
      <div className="space-y-4">
        <div className="flex flex-wrap gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <select
            value={branchId}
            onChange={(e) => setBranchId(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="ALL">Semua Cabang</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value as 'REVERSAL_EDIT' | 'REVERSAL_ONLY' | 'ALL')}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium"
          >
            <option value="REVERSAL_EDIT">Reversal &amp; Edit Saja</option>
            <option value="REVERSAL_ONLY">Reversal Saja</option>
            <option value="ALL">Semua Aktivitas</option>
          </select>
          <input
            type="text"
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            placeholder="Filter aksi (misal: REVERSAL, PRICE, ADJUST)..."
            className="min-w-[240px] flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>

        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-semibold">Waktu</th>
                  <th className="px-3 py-3 font-semibold">Pengguna</th>
                  <th className="px-3 py-3 font-semibold">Cabang</th>
                  <th className="px-3 py-3 font-semibold">Aksi</th>
                  <th className="px-3 py-3 font-semibold">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-xs text-slate-500">
                      Belum ada log audit yang sesuai filter.
                    </td>
                  </tr>
                ) : (
                  logs.map((l) => {
                    const isReversal = l.action.includes('REVERSAL');
                    const isEdit =
                      l.action.includes('CHANGED') ||
                      l.action.includes('EDIT') ||
                      l.action.includes('UPDATE') ||
                      l.action.includes('ADJUST');
                    return (
                      <tr key={l.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 text-slate-600">{formatDateTimeID(l.created_at)}</td>
                        <td className="px-3 py-3">
                          <div className="font-bold text-slate-900">{l.user?.full_name || 'Sistem'}</div>
                          <div className="text-[11px] text-slate-400">@{l.user?.username || '-'}</div>
                        </td>
                        <td className="px-3 py-3">{l.branch?.name || 'Pusat'}</td>
                        <td className="px-3 py-3">
                          <span
                            className={`rounded px-2 py-0.5 font-mono text-[11px] font-bold ${
                              isReversal
                                ? 'bg-red-100 text-red-700'
                                : isEdit
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-slate-100 text-slate-800'
                            }`}
                          >
                            {l.action}
                          </span>
                        </td>
                        <td className="max-w-md break-all px-3 py-3 font-mono text-[11px] text-slate-600">
                          {JSON.stringify(l.details)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </AdminLayout>
  );
}
