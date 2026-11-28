import { AlertCircle, CheckCircle2, Info, AlertTriangle } from 'lucide-react';

interface AlertBannerProps {
  type: 'success' | 'error' | 'warning' | 'info';
  message: string;
  onDismiss?: () => void;
}

const styles = {
  success: 'bg-[#16A34A]/10 border-[#16A34A]/25 text-[#14532D]',
  error: 'bg-[#DC2626]/10 border-[#DC2626]/25 text-[#7F1D1D]',
  warning: 'bg-[#F59E0B]/15 border-[#F59E0B]/30 text-amber-950',
  info: 'bg-[#2563EB]/10 border-[#2563EB]/25 text-[#102A56]',
};

const iconColors = {
  success: 'text-[#16A34A]',
  error: 'text-[#DC2626]',
  warning: 'text-[#F59E0B]',
  info: 'text-[#2563EB]',
};

const icons = {
  success: CheckCircle2,
  error: AlertCircle,
  warning: AlertTriangle,
  info: Info,
};

export function AlertBanner({ type, message, onDismiss }: AlertBannerProps) {
  const Icon = icons[type];
  return (
    <div
      role="status"
      className={`flex items-start gap-3 rounded-xl border px-4 py-3 text-sm ${styles[type]}`}
    >
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconColors[type]}`} />
      <span className="flex-1 font-medium leading-snug">{message}</span>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="text-xs font-bold underline opacity-75 hover:opacity-100"
        >
          Tutup
        </button>
      )}
    </div>
  );
}
