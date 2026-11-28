import { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCircle2, AlertTriangle } from 'lucide-react';
import { AdminLayout } from '../../components/AdminLayout';
import { supabase } from '../../lib/supabase';
import { formatDateTimeID } from '../../lib/format';
import type { OperationalNotification } from '../../types/database';

export function AdminNotificationsPage() {
  const [items, setItems] = useState<OperationalNotification[]>([]);
  const [showResolved, setShowResolved] = useState(false);

  const loadNotifications = useCallback(async () => {
    let q = supabase
      .from('operational_notifications')
      .select('*, branch:branches(code, name)')
      .order('created_at', { ascending: false })
      .limit(100);
    if (!showResolved) q = q.eq('is_resolved', false);
    const { data } = await q;
    setItems((data as OperationalNotification[]) || []);
  }, [showResolved]);

  useEffect(() => {
    loadNotifications();
  }, [loadNotifications]);

  const markResolved = async (id: string) => {
    await supabase
      .from('operational_notifications')
      .update({ is_read: true, is_resolved: true, resolved_at: new Date().toISOString() })
      .eq('id', id);
    await loadNotifications();
  };

  return (
    <AdminLayout title="Notifikasi Penting">
      <div className="space-y-4">
        <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs text-slate-600">
            Sistem hanya mengirim notifikasi untuk 2 kejadian kritis: <strong>Selisih Saldo Shift</strong> dan <strong>Serah Terima Shift Belum Dikonfirmasi</strong>.
          </div>
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={showResolved}
              onChange={(e) => setShowResolved(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300"
            />
            Tampilkan yang sudah selesai
          </label>
        </div>

        {items.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white py-12 text-slate-500">
            <Bell className="mb-2 h-8 w-8 text-slate-300" />
            <p className="text-sm font-medium">Tidak ada notifikasi aktif saat ini.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {items.map((n) => (
              <div
                key={n.id}
                className={`rounded-2xl border p-4 shadow-sm ${
                  n.is_resolved
                    ? 'border-slate-200 bg-white opacity-75'
                    : n.severity === 'CRITICAL'
                    ? 'border-red-300 bg-red-50'
                    : 'border-amber-300 bg-amber-50'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <AlertTriangle
                      className={`mt-0.5 h-5 w-5 shrink-0 ${
                        n.severity === 'CRITICAL' ? 'text-red-600' : 'text-amber-600'
                      }`}
                    />
                    <div>
                      <div className="text-sm font-bold text-slate-900">{n.title}</div>
                      <p className="mt-0.5 text-xs text-slate-700">{n.message}</p>
                      <div className="mt-1.5 text-[11px] text-slate-500">
                        {n.branch?.name} • {formatDateTimeID(n.created_at)}
                      </div>
                    </div>
                  </div>

                  {!n.is_resolved && (
                    <button
                      type="button"
                      onClick={() => markResolved(n.id)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-slate-800 shadow-sm hover:bg-slate-100"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> Tandai Selesai
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
