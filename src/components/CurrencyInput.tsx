import React from 'react';
import { formatNumber, parseIDR } from '../lib/format';

interface CurrencyInputProps {
  label: string;
  value: number;
  onChange: (val: number) => void;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  allowNegative?: boolean;
  helperText?: string;
  id?: string;
}

export function CurrencyInput({
  label,
  value,
  onChange,
  placeholder = '0',
  required = false,
  disabled = false,
  allowNegative = false,
  helperText,
  id,
}: CurrencyInputProps) {
  const displayValue = value === 0 ? '' : formatNumber(value);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    if (allowNegative && raw === '-') {
      onChange(0);
      return;
    }
    const parsed = parseIDR(raw);
    onChange(allowNegative ? parsed : Math.max(0, parsed));
  };

  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-semibold text-[#102A56]">
        {label} {required && <span className="text-[#DC2626]">*</span>}
      </label>
      <div className="relative flex items-center">
        <span className="pointer-events-none absolute left-3.5 text-sm font-bold text-slate-400">
          Rp
        </span>
        <input
          id={id}
          type="text"
          inputMode={allowNegative ? 'text' : 'numeric'}
          value={displayValue}
          onChange={handleChange}
          placeholder={placeholder}
          disabled={disabled}
          className="w-full rounded-xl border border-slate-300 bg-white py-3 pl-11 pr-3.5 text-right text-lg font-bold tabular-nums text-[#102A56] placeholder:font-normal placeholder:text-slate-400 focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 disabled:bg-[#F3F6FA] disabled:text-slate-500"
        />
      </div>
      {helperText && <p className="text-xs text-slate-500">{helperText}</p>}
    </div>
  );
}
