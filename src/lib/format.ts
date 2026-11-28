// Integer IDR formatting and Asia/Jakarta date utilities

const idrFormatter = new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const numberFormatter = new Intl.NumberFormat('id-ID', {
  maximumFractionDigits: 0,
});

export function formatIDR(value: number | null | undefined): string {
  const intVal = Math.trunc(Number(value ?? 0));
  if (!Number.isFinite(intVal)) return 'Rp0';
  return idrFormatter.format(intVal).replace(/\u00a0/g, '');
}

export function formatNumber(value: number | null | undefined): string {
  const intVal = Math.trunc(Number(value ?? 0));
  if (!Number.isFinite(intVal)) return '0';
  return numberFormatter.format(intVal);
}

/**
 * Parses a user-entered IDR string (e.g. "1.000.000" or "5000") strictly to an integer.
 */
export function parseIDR(raw: string): number {
  const cleaned = raw.replace(/[^\d-]/g, '');
  if (!cleaned || cleaned === '-') return 0;
  const parsed = Number.parseInt(cleaned, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function jakartaTodayISO(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

export function jakartaCurrentMonth(): string {
  return jakartaTodayISO().slice(0, 7); // YYYY-MM
}

export function getMonthDateRange(yearMonth: string): { startDate: string; endDate: string } {
  const [yStr, mStr] = yearMonth.split('-');
  const year = Number.parseInt(yStr, 10);
  const month = Number.parseInt(mStr, 10);
  const lastDay = new Date(year, month, 0).getDate();
  return {
    startDate: `${year}-${String(month).padStart(2, '0')}-01`,
    endDate: `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
  };
}

export function formatDateTimeID(iso: string | null | undefined): string {
  if (!iso) return '-';
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

export function formatDateID(isoDate: string | null | undefined): string {
  if (!isoDate) return '-';
  const d = isoDate.length === 10 ? new Date(`${isoDate}T00:00:00+07:00`) : new Date(isoDate);
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

export function createIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${rand}`;
}

export function shiftTypeLabel(type: string | null | undefined): string {
  if (type === 'MORNING') return 'Shift Pagi';
  if (type === 'AFTERNOON') return 'Shift Sore';
  return '-';
}
