import { useCallback, useEffect, useState } from 'react';
import { Scale, History, CheckCircle2, ArrowDownUp } from 'lucide-react';
import { EmployeeLayout } from '../../components/EmployeeLayout';
import { CurrencyInput } from '../../components/CurrencyInput';
import { AlertBanner } from '../../components/AlertBanner';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useOnline } from '../../contexts/OnlineContext';
import { formatIDR, formatDateTimeID, jakartaCurrentMonth } from '../../lib/format';
import type { CashAdjustment } from '../../types/database';

export function SurplusMinusPage() {
  const { profile } = useAuth();
  const { isOnline } = useOnline();

  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);
  const [items, setItems] = useState<CashAdjustment[]>([]);
  const [loading, setLoading] = useState(true);

  // Resolve / settle state (supports custom / partial amount)
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [settleAmount, setSettleAmount] = useState(0);
  const [resolutionNotes, setResolutionNotes] = useState('');
  const [resolvingSubmit, setResolvingSubmit] = useState(false);

  const loadData = useCallback(async () => {
    if (!profile?.branch_id) return;
    setLoading(true);
    const { data } = await supabase
      .from('cash_adjustments')
      .select(
        '*, employee:user_profiles!cash_adjustments_employee_id_fkey(full_name), resolver:user_profiles!cash_adjustments_resolved_by_fkey(full_name), settlements:cash_adjustment_settlements(*, employee:user_profiles(full_name))'
      )
      .eq('branch_id', profile.branch_id)
      .gte('adjustment_date', `${jakartaCurrentMonth()}-01`)
      .order('created_at', { ascending: false })
      .limit(50);

    setItems((data as CashAdjustment[]) || []);
    setLoading(false);
  }, [profile?.branch_id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Active (OPEN) remaining balances available for settlement / withdrawal
  const openItems = items.filter((i) => i.status === 'OPEN');
  const activeSurplus = openItems
    .filter((i) => i.adjustment_type === 'SURPLUS')
    .reduce((sum, i) => sum + Math.max(0, Number(i.amount || 0) - Number(i.settled_amount || 0)), 0);
  const activeMinus = openItems
    .filter((i) => i.adjustment_type === 'MINUS')
    .reduce((sum, i) => sum + Math.max(0, Number(i.amount || 0) - Number(i.settled_amount || 0)), 0);
  const netActive = activeSurplus - activeMinus;

  const handleResolve = async (item: CashAdjustment) => {
    if (!isOnline) return;
    const remaining = Math.max(0, Number(item.amount || 0) - Number(item.settled_amount || 0));
    if (settleAmount <= 0) {
      setFeedback({ type: 'error', msg: 'Nominal penyelesaian harus lebih dari Rp0.' });
      return;
    }
    if (settleAmount > remaining) {
      setFeedback({
        type: 'error',
        msg: `Nominal (${formatIDR(settleAmount)}) melebihi sisa selisih (${formatIDR(remaining)}).`,
      });
      return;
    }
    if (!resolutionNotes.trim()) {
      setFeedback({ type: 'error', msg: 'Isi keterangan penarikan / penyelesaian terlebih dahulu.' });
      return;
    }
    setResolvingSubmit(true);
    setFeedback(null);

    const { error } = await supabase.rpc('rpc_resolve_cash_adjustment', {
      p_adjustment_id: item.id,
      p_resolution_notes: resolutionNotes.trim(),
      p_settled_amount: settleAmount,
    });

    if (error) {
      setFeedback({ type: 'error', msg: error.message });
    } else {
      const isSurplus = item.adjustment_type === 'SURPLUS';
      setFeedback({
        type: 'success',
        msg: `${isSurplus ? 'Penarikan surplus' : 'Penutupan minus'} sebesar ${formatIDR(settleAmount)} berhasil dicatat (${isSurplus ? 'saldo berkurang' : 'saldo bertambah'} ${formatIDR(settleAmount)}).`,
      });
      setResolvingId(null);
      setSettleAmount(0);
      setResolutionNotes('');
      await loadData();
    }
    setResolvingSubmit(false);
  };

  return (
    <EmployeeLayout title="Surplus / Minus Kas">
      <div className="space-y-4">
        {feedback && (
          <AlertBanner
            type={feedback.type}
            message={feedback.msg}
            onDismiss={() => setFeedback(null)}
          />
        )}

        {/* Active (Unresolved) Summary Strip */}
        <div className="grid grid-cols-3 gap-2.5">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
            <div className="text-[11px] font-semibold text-emerald-800">Saldo Surplus Aktif</div>
            <div className="mt-1 text-sm font-extrabold tabular-nums text-emerald-700 sm:text-base">
              +{formatIDR(activeSurplus)}
            </div>
          </div>
          <div className="rounded-xl border border-red-200 bg-red-50/70 p-3">
            <div className="text-[11px] font-semibold text-red-800">Minus Belum Tutup</div>
            <div className="mt-1 text-sm font-extrabold tabular-nums text-red-700 sm:text-base">
              -{formatIDR(activeMinus)}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3">
            <div className="text-[11px] font-semibold text-slate-500">Selisih Bersih Aktif</div>
            <div
              className={`mt-1 text-sm font-extrabold tabular-nums sm:text-base ${
                netActive > 0
                  ? 'text-emerald-700'
                  : netActive < 0
                    ? 'text-red-700'
                    : 'text-[#102A56]'
              }`}
            >
              {netActive > 0 ? '+' : ''}
              {formatIDR(netActive)}
            </div>
          </div>
        </div>

        {/* History List with Custom-Amount Settlement Action */}
        <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-sm font-bold text-[#102A56]">
                <History className="h-4 w-4 text-slate-500" />
                Daftar Surplus / Minus dari Laporan Shift ({items.length})
              </div>
              <p className="mt-0.5 text-xs text-slate-500">
                Data tercatat otomatis setiap ada selisih saat tutup shift. Anda dapat menginput nominal penyelesaian sebagian maupun penuh.
              </p>
            </div>
            <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-600">
              {openItems.length} aktif
            </span>
          </div>

          {loading ? (
            <div className="py-6 text-center text-xs text-slate-400">Memuat riwayat...</div>
          ) : items.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 py-8 text-center text-xs text-slate-400">
              <Scale className="mx-auto mb-2 h-6 w-6 text-slate-300" />
              Belum ada selisih surplus atau minus dari laporan shift pada cabang ini.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {items.map((item) => {
                const isSurplus = item.adjustment_type === 'SURPLUS';
                const settledAmt = Number(item.settled_amount || 0);
                const remaining = Math.max(0, Number(item.amount || 0) - settledAmt);
                const isResolved = item.status === 'RESOLVED' || remaining <= 0;
                const isResolvingThis = resolvingId === item.id;
                const settlements = Array.isArray(item.settlements) ? item.settlements : [];

                return (
                  <div key={item.id} className="space-y-2.5 py-3.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                              isSurplus
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-red-100 text-red-800'
                            }`}
                          >
                            {isSurplus ? 'Surplus' : 'Minus'}
                          </span>
                          {isResolved ? (
                            <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                              <CheckCircle2 className="h-3 w-3 text-emerald-600" /> Selesai / Ditarik
                            </span>
                          ) : settledAmt > 0 ? (
                            <span className="rounded-md bg-blue-100 px-2 py-0.5 text-[10px] font-bold text-blue-800">
                              Sebagian ({formatIDR(settledAmt)} selesai)
                            </span>
                          ) : (
                            <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                              Aktif
                            </span>
                          )}
                          {item.shift_id && (
                            <span className="rounded-md bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-700">
                              Laporan Shift
                            </span>
                          )}
                          <span className="text-xs font-semibold text-slate-700">
                            {item.employee?.full_name || 'Admin'}
                          </span>
                        </div>
                        <p className="mt-1 text-sm font-medium text-slate-900">{item.remark}</p>
                        <div className="mt-0.5 text-[11px] text-slate-400">
                          {formatDateTimeID(item.created_at)}
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div
                          className={`text-sm font-extrabold tabular-nums ${
                            isResolved
                              ? 'text-slate-400 line-through'
                              : isSurplus
                                ? 'text-emerald-600'
                                : 'text-red-600'
                          }`}
                        >
                          {isSurplus ? '+' : '-'}
                          {formatIDR(isResolved ? item.amount : remaining)}
                        </div>
                        {!isResolved && settledAmt > 0 && (
                          <div className="text-[10px] text-slate-400 tabular-nums">
                            dari total {formatIDR(item.amount)}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Settlement History Entries */}
                    {settlements.length > 0 ? (
                      <div className="space-y-1.5 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
                        {settlements.map((s) => (
                          <div key={s.id} className="flex items-start justify-between gap-2">
                            <div>
                              <span className="font-semibold text-slate-700">Penyelesaian:</span>{' '}
                              {s.notes}
                              <span className="block text-[10px] text-slate-400">
                                {s.employee?.full_name || 'Admin'} • {formatDateTimeID(s.settled_at)}
                              </span>
                            </div>
                            <span
                              className={`shrink-0 font-bold tabular-nums ${
                                s.balance_effect >= 0 ? 'text-emerald-700' : 'text-red-700'
                              }`}
                            >
                              {s.balance_effect >= 0 ? '+' : ''}
                              {formatIDR(s.balance_effect)}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : isResolved && item.resolution_notes ? (
                      <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
                        <span className="font-semibold text-slate-700">Penyelesaian:</span>{' '}
                        {item.resolution_notes}
                        {item.resolved_at && (
                          <span className="block text-[10px] text-slate-400">
                            Diselesaikan oleh {item.resolver?.full_name || 'Admin'} •{' '}
                            {formatDateTimeID(item.resolved_at)}
                          </span>
                        )}
                      </div>
                    ) : null}

                    {/* Action: Custom-amount Settlement Form */}
                    {!isResolved &&
                      (isResolvingThis ? (
                        <div className="space-y-3 rounded-xl border border-blue-200 bg-blue-50/50 p-3.5">
                          <CurrencyInput
                            label={
                              isSurplus
                                ? `Nominal Penarikan Surplus (Maks. ${formatIDR(remaining)})`
                                : `Nominal Penutupan Minus (Maks. ${formatIDR(remaining)})`
                            }
                            value={settleAmount}
                            onChange={(v) => setSettleAmount(Math.abs(v))}
                            required
                            helperText={
                              isSurplus
                                ? 'Nominal ini akan mengurangi Saldo Cash & Total Saldo Cabang'
                                : 'Nominal ini akan menambah Saldo Cash & Total Saldo Cabang'
                            }
                          />

                          <div className="space-y-1">
                            <label className="block text-xs font-semibold text-[#102A56]">
                              Keterangan Penarikan / Penyelesaian Selisih *
                            </label>
                            <input
                              type="text"
                              value={resolutionNotes}
                              onChange={(e) => setResolutionNotes(e.target.value)}
                              placeholder={
                                isSurplus
                                  ? 'Contoh: Diambil customer / ditarik untuk tutup minus...'
                                  : 'Contoh: Sudah ditemukan / ditombok kasir...'
                              }
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs focus:border-blue-500 focus:outline-none"
                            />
                          </div>

                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setResolvingId(null);
                                setSettleAmount(0);
                                setResolutionNotes('');
                              }}
                              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
                            >
                              Batal
                            </button>
                            <button
                              type="button"
                              disabled={
                                resolvingSubmit ||
                                !resolutionNotes.trim() ||
                                settleAmount <= 0 ||
                                settleAmount > remaining
                              }
                              onClick={() => handleResolve(item)}
                              className="rounded-lg bg-[#102A56] px-3.5 py-1.5 text-xs font-bold text-white hover:bg-[#193B75] disabled:opacity-50"
                            >
                              {resolvingSubmit ? 'Memproses...' : 'Konfirmasi Tarik / Selesai'}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setResolvingId(item.id);
                            setSettleAmount(remaining);
                            setResolutionNotes('');
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-1.5 text-xs font-bold text-blue-700 transition hover:bg-blue-100"
                        >
                          <ArrowDownUp className="h-3.5 w-3.5" />
                          {isSurplus ? 'Tarik Saldo Surplus / Selesaikan' : 'Tutup Minus / Selesaikan'}
                        </button>
                      ))}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </EmployeeLayout>
  );
}
