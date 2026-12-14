import { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';

export function MaintenanceBanner() {
  const [maintenance, setMaintenance] = useState(false);
  const [message, setMessage] = useState(
    'Server sedang dalam pemeliharaan (maintenance). Mohon tunggu sebentar sebelum login atau menyimpan transaksi.'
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
      role="alert"
      className="sticky top-0 z-[100] border-b border-amber-400 bg-amber-500 px-4 py-2.5 text-center text-xs font-bold text-slate-950 shadow-md sm:text-sm"
    >
      <div className="mx-auto flex max-w-5xl items-center justify-center gap-2">
        <AlertTriangle className="h-4 w-4 shrink-0" />
        <span>{message}</span>
      </div>
    </div>
  );
}
