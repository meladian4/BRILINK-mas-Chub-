import { formatDateID, getMonthDateRange, jakartaCurrentMonth, jakartaTodayISO } from '../lib/format';

export type DateFilterMode = 'DAILY' | 'MONTHLY' | 'CUSTOM';

export interface DateFilterState {
  mode: DateFilterMode;
  dailyDate: string;
  month: string;
  customStart: string;
  customEnd: string;
}

export function createInitialDateFilter(): DateFilterState {
  const today = jakartaTodayISO();
  return {
    mode: 'DAILY',
    dailyDate: today,
    month: jakartaCurrentMonth(),
    customStart: today,
    customEnd: today,
  };
}

export function resolveDateRange(filter: DateFilterState): {
  startDate: string;
  endDate: string;
  label: string;
} {
  if (filter.mode === 'MONTHLY') {
    const ym = filter.month || jakartaCurrentMonth();
    const { startDate, endDate } = getMonthDateRange(ym);
    return { startDate, endDate, label: `Bulan ${ym}` };
  }
  if (filter.mode === 'CUSTOM') {
    const start = filter.customStart || jakartaTodayISO();
    const endRaw = filter.customEnd || start;
    const end = endRaw >= start ? endRaw : start;
    return {
      startDate: start,
      endDate: end,
      label: start === end ? formatDateID(start) : `${formatDateID(start)} – ${formatDateID(end)}`,
    };
  }
  const day = filter.dailyDate || jakartaTodayISO();
  return {
    startDate: day,
    endDate: day,
    label: day === jakartaTodayISO() ? `Hari Ini (${formatDateID(day)})` : formatDateID(day),
  };
}

interface DateRangeFilterProps {
  value: DateFilterState;
  onChange: (next: DateFilterState) => void;
  compact?: boolean;
}

export function DateRangeFilter({ value, onChange, compact = false }: DateRangeFilterProps) {
  const setMode = (mode: DateFilterMode) => onChange({ ...value, mode });

  return (
    <div className={`flex flex-wrap items-center gap-2 ${compact ? '' : 'rounded-xl border border-slate-200 bg-white p-2.5'}`}>
      <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs font-bold">
        {([
          { id: 'DAILY', label: 'Harian' },
          { id: 'MONTHLY', label: 'Bulanan' },
          { id: 'CUSTOM', label: 'Custom' },
        ] as const).map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => setMode(m.id)}
            className={`rounded-md px-2.5 py-1 transition ${
              value.mode === m.id
                ? 'bg-white text-[#102A56] shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>

      {value.mode === 'DAILY' && (
        <input
          type="date"
          value={value.dailyDate}
          onChange={(e) =>
            onChange({ ...value, dailyDate: e.target.value || jakartaTodayISO() })
          }
          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
        />
      )}

      {value.mode === 'MONTHLY' && (
        <input
          type="month"
          value={value.month}
          onChange={(e) =>
            onChange({ ...value, month: e.target.value || jakartaCurrentMonth() })
          }
          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
        />
      )}

      {value.mode === 'CUSTOM' && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <input
            type="date"
            value={value.customStart}
            onChange={(e) => {
              const start = e.target.value || jakartaTodayISO();
              onChange({
                ...value,
                customStart: start,
                customEnd: value.customEnd < start ? start : value.customEnd,
              });
            }}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
          />
          <span className="font-medium text-slate-400">s/d</span>
          <input
            type="date"
            value={value.customEnd}
            min={value.customStart}
            onChange={(e) =>
              onChange({ ...value, customEnd: e.target.value || value.customStart })
            }
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
          />
        </div>
      )}
    </div>
  );
}
