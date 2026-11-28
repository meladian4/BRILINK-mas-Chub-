import React, { createContext, useContext, useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';

interface OnlineContextValue {
  isOnline: boolean;
}

const OnlineContext = createContext<OnlineContextValue>({ isOnline: true });

export function OnlineProvider({ children }: { children: React.ReactNode }) {
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return (
    <OnlineContext.Provider value={{ isOnline }}>
      {!isOnline && (
        <div
          role="alert"
          className="sticky top-0 z-50 flex items-center justify-center gap-2 bg-[#DC2626] px-4 py-3 text-sm font-semibold text-white shadow-md"
        >
          <WifiOff className="h-5 w-5 shrink-0" />
          <span>
            Koneksi internet terputus! Aplikasi ini wajib online. Pengiriman transaksi dinonaktifkan sampai koneksi kembali.
          </span>
        </div>
      )}
      {children}
    </OnlineContext.Provider>
  );
}

export function useOnline() {
  return useContext(OnlineContext);
}
