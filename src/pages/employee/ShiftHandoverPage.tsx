import React, { useCallback, useEffect, useState } from 'react';
import { Handshake, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { EmployeeLayout } from '../../components/EmployeeLayout';
import { CurrencyInput } from '../../components/CurrencyInput';
import { AlertBanner } from '../../components/AlertBanner';
import { StatusBadge } from '../../components/StatusBadge';
import { OptionalAppBalancesInput } from '../../components/OptionalAppBalancesInput';
import { ShiftGreetingModal, type ShiftGreetingData } from '../../components/ShiftGreetingModal';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useOnline } from '../../contexts/OnlineContext';
import { formatIDR, formatDateTimeID } from '../../lib/format';
import type { ShiftHandover, OptionalAppBalance } from '../../types/database';

export function ShiftHandoverPage() {
  const { profile } = useAuth();
  const { isOnline } = useOnline();

  const [handovers, setHandovers] = useState<ShiftHandover[]>([]);
  const [loading, setLoading] = useState(true);
  const [activePending, setActivePending] = useState<ShiftHandover | null>(null);
  const [recAtm, setRecAtm] = useState(0);
  const [recCash, setRecCash] = useState(0);
  const [recApps, setRecApps] = useState<OptionalAppBalance[]>([]);
  const [discrepancyReason, setDiscrepancyReason] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);
  const [greetingModal, setGreetingModal] = useState<ShiftGreetingData | null>(null);

  const loadHandovers = useCallback(async () => {
    if (!profile?.branch_id) return;
    setLoading(true);
    const { data } = await supabase
      .from('shift_handover')
      .select(
        '*, outgoing_employee:user_profiles!shift_handover_outgoing_employee_id_fkey(full_name, username), incoming_employee:user_profiles!shift_handover_incoming_employee_id_fkey(full_name, username)'
      )
      .eq('branch_id', profile.branch_id)
      .order('handed_at', { ascending: false })
      .limit(20);

    const list = (data as ShiftHandover[]) || [];
    setHandovers(list);
    const pending = list.find((h) => h.status === 'PENDING') || null;
    setActivePending(pending);
    if (pending) {
      // Pre-fill with outgoing closing balances to avoid duplicate manual entry
      setRecAtm(pending.handed_atm_puput);
      setRecCash(pending.handed_cash);
      if (pending.handed_app_balances && Array.isArray(pending.handed_app_balances) && pending.handed_app_balances.length > 0) {
        setRecApps(pending.handed_app_balances);
      } else if (Number(pending.handed_amanah_bklpk) > 0) {
        setRecApps([{ id: 'amanah', name: 'Amanah / BKLPK', amount: pending.handed_amanah_bklpk }]);
      } else {
        setRecApps([]);
      }
    }
    setLoading(false);
  }, [profile?.branch_id]);

  useEffect(() => {
    loadHandovers();
  }, [loadHandovers]);

  const recAppTotal = recApps.reduce((sum, a) => sum + (Number(a.amount) || 0), 0);
  const receivedTotal = recAtm + recCash + recAppTotal;
  const discrepancy = activePending ? receivedTotal - activePending.handed_total_balance : 0;
  const isOutgoingEmployee = activePending?.outgoing_employee_id === profile?.id;

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePending || !isOnline) return;
    if (discrepancy !== 0 && !discrepancyReason.trim()) {
      setFeedback({ type: 'error', msg: 'Penjelasan selisih saldo wajib diisi.' });
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    const { error } = await supabase.rpc('rpc_confirm_handover', {
      p_handover_id: activePending.id,
      p_received_atm_puput: recAtm,
      p_received_cash: recCash,
      p_received_amanah_bklpk: recAppTotal,
      p_discrepancy_reason: discrepancyReason.trim(),
      p_notes: notes.trim(),
      p_received_app_balances: recApps.filter((a) => a.name.trim() !== ''),
    });

    if (error) {
      setFeedback({ type: 'error', msg: error.message });
    } else {
      setFeedback({
        type: 'success',
        msg: 'Serah terima shift dikonfirmasi & shift baru otomatis aktif! Anda langsung dapat melakukan transaksi.',
      });
      setGreetingModal({
        mode: 'OPEN',
        employeeName: profile?.full_name || 'Admin',
        branchName: profile?.branch?.name || 'Outlet BRILink',
        shiftLabel: 'Serah Terima Shift',
        openingBalance: receivedTotal,
        openedTimeLabel:
          new Date().toLocaleTimeString('id-ID', {
            hour: '2-digit',
            minute: '2-digit',
            timeZone: 'Asia/Jakarta',
          }) + ' WIB',
      });
      setDiscrepancyReason('');
      setNotes('');
      await loadHandovers();
    }
    setSubmitting(false);
  };

  return (
    <EmployeeLayout title="Serah Terima Shift">
      <div className="space-y-5">
        {feedback && (
          <AlertBanner
            type={feedback.type}
            message={feedback.msg}
            onDismiss={() => setFeedback(null)}
          />
        )}

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">Memuat data serah terima...</div>
        ) : activePending ? (
          <div className="rounded-2xl border border-amber-300 bg-white p-5 shadow-sm">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2 text-base font-bold text-slate-900">
                <Handshake className="h-5 w-5 text-amber-600" /> Menunggu Konfirmasi
              </div>
              <StatusBadge status="PENDING" />
            </div>

            <div className="mb-4 rounded-xl bg-amber-50 p-3.5 text-sm">
              <div className="mb-1 text-xs font-bold uppercase text-amber-900">
                Diserahkan oleh: {activePending.outgoing_employee?.full_name} ({formatDateTimeID(activePending.handed_at)})
              </div>
              <div className="grid grid-cols-3 gap-2 pt-1 text-xs">
                <div>
                  <div className="text-slate-600">ATM {activePending.outgoing_employee?.full_name || 'Admin'}</div>
                  <div className="font-bold tabular-nums">{formatIDR(activePending.handed_atm_puput)}</div>
                </div>
                <div>
                  <div className="text-slate-600">Cash</div>
                  <div className="font-bold tabular-nums">{formatIDR(activePending.handed_cash)}</div>
                </div>
                <div>
                  <div className="text-slate-600">Aplikasi Opsional</div>
                  <div className="font-bold tabular-nums">{formatIDR(activePending.handed_amanah_bklpk)}</div>
                </div>
              </div>
              {activePending.handed_app_balances && activePending.handed_app_balances.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1 text-[11px] text-amber-900 border-t border-amber-200/60 pt-2">
                  <span className="font-semibold mr-1">Rincian Aplikasi:</span>
                  {activePending.handed_app_balances.map((a) => (
                    <span key={a.id} className="rounded bg-amber-100 px-1.5 py-0.5 font-medium">
                      {a.name}: {formatIDR(a.amount)}
                    </span>
                  ))}
                </div>
              )}
              <div className="mt-2 flex justify-between border-t border-amber-200 pt-2 font-bold text-amber-950">
                <span>Total Saldo Diserahkan</span>
                <span className="tabular-nums">{formatIDR(activePending.handed_total_balance)}</span>
              </div>
            </div>

            {isOutgoingEmployee ? (
              <AlertBanner
                type="info"
                message="Anda adalah karyawan yang menutup shift ini. Konfirmasi serah terima harus dilakukan oleh karyawan shift berikutnya (konfirmasi 2 orang)."
              />
            ) : (
              <form onSubmit={handleConfirm} className="space-y-4">
                <p className="text-xs text-slate-600">
                  Nilai di bawah sudah terisi otomatis dari laporan tutup shift. Periksa fisik kas & saldo, ubah hanya jika ditemukan perbedaan.
                </p>

                <div className="space-y-3">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Saldo Utama (Wajib)
                  </div>
                  <CurrencyInput
                    label={`ATM ${profile?.full_name || 'Admin'} Diterima`}
                    value={recAtm}
                    onChange={setRecAtm}
                    required
                  />
                  <CurrencyInput label="Cash Diterima" value={recCash} onChange={setRecCash} required />
                </div>

                <OptionalAppBalancesInput
                  apps={recApps}
                  onChange={setRecApps}
                  title="Aplikasi Opsional Diterima"
                  amountLabelPrefix="Diterima"
                />

                <div className="flex justify-between rounded-xl bg-slate-100 p-3.5 text-sm font-bold">
                  <span>Total Saldo Diterima</span>
                  <span className="tabular-nums text-blue-800">{formatIDR(receivedTotal)}</span>
                </div>

                {discrepancy !== 0 && (
                  <div className="space-y-2 rounded-xl border border-red-300 bg-red-50 p-4">
                    <div className="flex items-center gap-2 text-sm font-bold text-red-800">
                      <AlertTriangle className="h-4 w-4" />
                      Selisih Serah Terima: {discrepancy > 0 ? '+' : ''}
                      {formatIDR(discrepancy)}
                    </div>
                    <textarea
                      rows={2}
                      required
                      value={discrepancyReason}
                      onChange={(e) => setDiscrepancyReason(e.target.value)}
                      placeholder="WAJIB: Jelaskan perbedaan saldo yang diterima..."
                      className="w-full rounded-lg border border-red-300 bg-white p-2.5 text-sm"
                    />
                  </div>
                )}

                <div className="space-y-1">
                  <label className="block text-sm font-medium text-slate-700">Catatan Penerima (Opsional)</label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Contoh: Saldo fisik sesuai"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting || !isOnline}
                  className="w-full rounded-xl bg-[#16A34A] py-4 text-base font-extrabold text-white transition hover:bg-[#15803D] disabled:opacity-50"
                >
                  {submitting ? 'Mengonfirmasi...' : 'Konfirmasi Terima Saldo & Buka Shift'}
                </button>
              </form>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-900">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
            <span className="text-sm font-medium">
              Tidak ada serah terima shift yang tertunda saat ini.
            </span>
          </div>
        )}

        {/* Handover History */}
        <div className="space-y-2.5">
          <h3 className="text-sm font-bold uppercase tracking-wider text-slate-500">
            Riwayat Serah Terima Cabang
          </h3>
          {handovers.filter((h) => h.status === 'CONFIRMED').map((h) => (
            <div key={h.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-start justify-between">
                <div className="text-xs text-slate-600">
                  <div>
                    <span className="font-semibold text-slate-900">{h.outgoing_employee?.full_name}</span>{' '}
                    →{' '}
                    <span className="font-semibold text-slate-900">{h.incoming_employee?.full_name}</span>
                  </div>
                  <div className="mt-0.5 text-slate-500">
                    Terkonfirmasi: {formatDateTimeID(h.confirmed_at)}
                  </div>
                </div>
                <StatusBadge status={h.status} />
              </div>
              <div className="mt-2.5 flex justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs">
                <span>Saldo Diterima: <strong>{formatIDR(h.received_total_balance)}</strong></span>
                <span className={h.discrepancy_amount !== 0 ? 'font-bold text-red-700' : 'text-emerald-700'}>
                  Selisih: {formatIDR(h.discrepancy_amount)}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
      <ShiftGreetingModal data={greetingModal} onClose={() => setGreetingModal(null)} />
    </EmployeeLayout>
  );
}
