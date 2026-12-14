import { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';

export function MaintenanceBanner() {
  const [maintenance, setMaintenance] = useState(false);
  const [message, setMessage] = useState(
    'Server sedang dalam pemeliharaan (maintenance). Mohon tunggu beberapa saat dan coba lagi.'
  );

  useEffect(() => {
    let cancelled = false;

    const checkStatus = async () => {
      try {
        const res = await fetch('/api/maintenance', { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { maintenance?: boolean; message?: string };
        if (cancelled) return;
        setMaintenance(Boolean(data?.maintenance));
        if (data?.message) setMessage(data.message);
      } catch {
        // Ignore transient network errors during restart
      }
    };

    checkStatus();
    const timer = window.setInterval(checkStatus, 15000);
    const onFocus = () => {
      checkStatus();
    };
    window.addEventListener('focus', onFocus);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  if (!maintenance) return null;

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/75 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-md space-y-4 rounded-2xl border border-amber-300 bg-white p-6 text-center shadow-2xl">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-100 text-amber-600">
          <AlertTriangle className="h-7 w-7" />
        </div>
        <div className="space-y-1.5">
          <h2 className="text-lg font-extrabold text-[#102A56]">
            Server Sedang Dalam Pemeliharaan
          </h2>
          <p className="text-sm text-slate-600">{message}</p>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-800">
          Jangan lupa bersyukur hari ini dan ibadahnya jangan ditinggal 🤲
        </div>
        <p className="text-xs text-slate-400">
          Tampilan ini akan otomatis tertutup begitu pemeliharaan selesai.
        </p>
      </div>
    </div>
  );
}
