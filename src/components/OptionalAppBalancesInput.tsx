import { useState } from 'react';
import { Smartphone, Plus, Trash2 } from 'lucide-react';
import { CurrencyInput } from './CurrencyInput';
import { formatIDR } from '../lib/format';
import type { OptionalAppBalance } from '../types/database';

export const PRESET_APPS = [
  'Amanah / BKLPK',
  'Flip',
  'DANA Bisnis',
  'OVO',
  'GoPay',
  'ShopeePay',
  'LinkAja',
];

interface OptionalAppBalancesInputProps {
  apps: OptionalAppBalance[];
  onChange: (apps: OptionalAppBalance[]) => void;
  savedAppNames?: string[];
  isFromPreviousShift?: boolean;
  title?: string;
  description?: string;
  amountLabelPrefix?: string;
  readonly?: boolean;
}

export function OptionalAppBalancesInput({
  apps,
  onChange,
  savedAppNames = [],
  isFromPreviousShift = false,
  title = 'Aplikasi Opsional / Tambahan',
  description = 'Aplikasi yang pernah diinput otomatis menjadi rujukan default pada buka shift berikutnya.',
  readonly = false,
}: OptionalAppBalancesInputProps) {
  const [customNameInput, setCustomNameInput] = useState('');
  const [showAddPanel, setShowAddPanel] = useState(false);

  const totalAmount = apps.reduce((sum, app) => sum + (Number(app.amount) || 0), 0);

  const handleAddApp = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (apps.some((a) => a.name.toLowerCase() === trimmed.toLowerCase())) {
      setCustomNameInput('');
      setShowAddPanel(false);
      return;
    }
    const newApp: OptionalAppBalance = {
      id: `app_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      name: trimmed,
      amount: 0,
    };
    onChange([...apps, newApp]);
    setCustomNameInput('');
    setShowAddPanel(false);
  };

  const handleRemove = (id: string) => {
    onChange(apps.filter((a) => a.id !== id));
  };

  const handleAmountChange = (id: string, amount: number) => {
    onChange(apps.map((a) => (a.id === id ? { ...a, amount } : a)));
  };

  const handleNameChange = (id: string, name: string) => {
    onChange(apps.map((a) => (a.id === id ? { ...a, name } : a)));
  };

  // Merge branch's previously used app names first, then built-in presets (deduplicated)
  const allSuggestions = Array.from(
    new Map(
      [...savedAppNames, ...PRESET_APPS].map((n) => [n.trim().toLowerCase(), n.trim()])
    ).values()
  ).filter((name) => name && !apps.some((a) => a.name.toLowerCase() === name.toLowerCase()));

  return (
    <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-2">
          <Smartphone className="h-4 w-4 shrink-0 text-blue-600" />
          <h4 className="text-sm font-bold text-slate-900">{title}</h4>
          <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-600">
            Opsional
          </span>
        </div>
        {isFromPreviousShift && apps.length > 0 && (
          <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-[10px] font-bold text-blue-700">
            Default dari shift sebelumnya
          </span>
        )}
      </div>
      <p className="text-xs text-slate-500">{description}</p>

      {/* Active Apps List (Compact & Easy to Edit) */}
      {apps.length > 0 && (
        <div className="space-y-2.5">
          {apps.map((app) => (
            <div
              key={app.id}
              className="rounded-xl border border-slate-200 bg-white p-3 shadow-xs"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                {readonly ? (
                  <span className="text-xs font-bold text-slate-800">{app.name}</span>
                ) : (
                  <input
                    type="text"
                    value={app.name}
                    onChange={(e) => handleNameChange(app.id, e.target.value)}
                    placeholder="Nama aplikasi..."
                    className="min-w-0 flex-1 rounded-lg border border-transparent bg-slate-50 px-2 py-1 text-xs font-bold text-slate-800 transition hover:border-slate-200 focus:border-blue-400 focus:bg-white focus:outline-none"
                  />
                )}
                {!readonly && (
                  <button
                    type="button"
                    onClick={() => handleRemove(app.id)}
                    className="shrink-0 rounded-lg p-1.5 text-slate-400 transition hover:bg-red-50 hover:text-red-600"
                    title="Hapus aplikasi ini"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {readonly ? (
                <div className="text-sm font-bold tabular-nums text-slate-900">
                  {formatIDR(app.amount)}
                </div>
              ) : (
                <CurrencyInput
                  label=""
                  value={app.amount}
                  onChange={(val) => handleAmountChange(app.id, val)}
                />
              )}
            </div>
          ))}
        </div>
      )}

      {/* Collapsible Add App Section (Hidden by default) */}
      {!readonly && (
        showAddPanel ? (
          <div className="space-y-2.5 rounded-xl border border-dashed border-slate-300 bg-white p-3">
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={customNameInput}
                onChange={(e) => setCustomNameInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddApp(customNameInput);
                  }
                }}
                placeholder="Ketik nama aplikasi baru (cth: Shopee, Flip, DANA)..."
                className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                autoFocus
              />
              <button
                type="button"
                onClick={() => handleAddApp(customNameInput)}
                disabled={!customNameInput.trim()}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-blue-600 px-3 py-2 text-xs font-bold text-white transition hover:bg-blue-700 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" /> Tambah
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAddPanel(false);
                  setCustomNameInput('');
                }}
                className="shrink-0 rounded-lg border border-slate-200 px-2.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100"
              >
                Tutup
              </button>
            </div>

            {allSuggestions.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold text-slate-400">Pilih cepat:</span>
                {allSuggestions.slice(0, 6).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => handleAddApp(preset)}
                    className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50/70 px-2.5 py-1 text-[11px] font-bold text-blue-700 transition hover:bg-blue-100"
                  >
                    <Plus className="h-3 w-3" /> {preset}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setShowAddPanel(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-dashed border-slate-300 bg-white px-3 py-2 text-xs font-bold text-blue-700 transition hover:border-blue-300 hover:bg-blue-50/60"
          >
            <Plus className="h-3.5 w-3.5" /> Tambah Aplikasi Lain
          </button>
        )
      )}

      {/* Subtotal */}
      {apps.length > 0 && (
        <div className="flex items-center justify-between rounded-xl bg-blue-50/80 px-3 py-2 text-xs font-bold text-blue-900">
          <span>Subtotal Saldo Aplikasi Opsional ({apps.length})</span>
          <span className="text-sm tabular-nums text-blue-700">{formatIDR(totalAmount)}</span>
        </div>
      )}
    </div>
  );
}
