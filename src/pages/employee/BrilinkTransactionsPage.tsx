import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RotateCcw, PlusCircle, History, Search, CheckCircle2, Pencil } from 'lucide-react';
import { EmployeeLayout } from '../../components/EmployeeLayout';
import { CurrencyInput } from '../../components/CurrencyInput';
import { AlertBanner } from '../../components/AlertBanner';
import { StatusBadge } from '../../components/StatusBadge';
import { ShiftGateBanner } from '../../components/ShiftGateBanner';
import {
  DateRangeFilter,
  createInitialDateFilter,
  resolveDateRange,
  type DateFilterState,
} from '../../components/DateRangeFilter';
import { useShiftGate } from '../../hooks/useShiftGate';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useOnline } from '../../contexts/OnlineContext';
import {
  formatIDR,
  formatDateTimeID,
  jakartaTodayISO,
  createIdempotencyKey,
} from '../../lib/format';
import { calculateBrilinkTx } from '../../lib/finance';
import type {
  BrilinkTransaction,
  BrilinkTransactionType,
  PaymentMethod,
} from '../../types/database';

const PAGE_SIZE_OPTIONS = [25, 50, 100] as const;

export function BrilinkTransactionsPage() {
  const { profile } = useAuth();
  const { isOnline } = useOnline();
  const gate = useShiftGate();

  const [tab, setTab] = useState<'input' | 'history'>('input');
  const [types, setTypes] = useState<BrilinkTransactionType[]>([]);
  const [selectedTypeId, setSelectedTypeId] = useState('');
  const [nominal, setNominal] = useState(0);
  const [customerFee, setCustomerFee] = useState(0);
  const [externalFee, setExternalFee] = useState(0);
  const [cashIn, setCashIn] = useState(0);
  const [cashOut, setCashOut] = useState(0);
  const paymentMethod: PaymentMethod = 'CASH';
  const balanceAccount: 'ATM_PUPUT' | 'AMANAH_BKLPK' = 'ATM_PUPUT';
  const [status, setStatus] = useState<'SUCCESS' | 'FAILED'>('SUCCESS');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [failureReason, setFailureReason] = useState('');
  const [notes, setNotes] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => createIdempotencyKey('tx'));
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);
  const [successModal, setSuccessModal] = useState<{
    typeName: string;
    nominal: number;
    customerFee: number;
    externalFee: number;
    netFee: number;
    status: 'SUCCESS' | 'FAILED';
  } | null>(null);

  // History state
  const [transactions, setTransactions] = useState<BrilinkTransaction[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [dateFilter, setDateFilter] = useState<DateFilterState>(() => createInitialDateFilter());
  const [filterStatus, setFilterStatus] = useState<string>('ALL');
  const [searchRef, setSearchRef] = useState('');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState<number>(25);
  const [totalCount, setTotalCount] = useState(0);

  // Reversal modal state
  const [reversalTarget, setReversalTarget] = useState<BrilinkTransaction | null>(null);
  const [reversalReason, setReversalReason] = useState('');
  const [reversing, setReversing] = useState(false);

  // Edit modal & Edit detail trail modal state
  const [editTarget, setEditTarget] = useState<BrilinkTransaction | null>(null);
  const [editTypeId, setEditTypeId] = useState('');
  const [editNominal, setEditNominal] = useState(0);
  const [editCustomerFee, setEditCustomerFee] = useState(0);
  const [editExternalFee, setEditExternalFee] = useState(0);
  const [editPaymentMethod, setEditPaymentMethod] = useState<PaymentMethod>('CASH');
  const [editBalanceAccount, setEditBalanceAccount] = useState<'ATM_PUPUT' | 'AMANAH_BKLPK'>('ATM_PUPUT');
  const [editRefNumber, setEditRefNumber] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editReason, setEditReason] = useState('');
  const [editing, setEditing] = useState(false);
  const [detailTarget, setDetailTarget] = useState<BrilinkTransaction | null>(null);

  useEffect(() => {
    supabase
      .from('brilink_transaction_types')
      .select('*')
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
      .then(({ data }) => {
        const list = (data as BrilinkTransactionType[]) || [];
        setTypes(list);
        if (list.length > 0) {
          setSelectedTypeId(list[0].id);
          setCustomerFee(list[0].default_customer_fee);
          setExternalFee(list[0].default_external_fee);
        }
      });
  }, []);

  // Auto-compute standard cash_in and cash_out
  useEffect(() => {
    setCashIn(nominal + customerFee);
    setCashOut(nominal);
  }, [nominal, customerFee]);

  const handleTypeChange = (typeId: string) => {
    setSelectedTypeId(typeId);
    const found = types.find((t) => t.id === typeId);
    if (found) {
      setCustomerFee(found.default_customer_fee);
      setExternalFee(found.default_external_fee);
    }
  };

  const selectedType = types.find((t) => t.id === selectedTypeId);

  const preview = useMemo(() => {
    const base = calculateBrilinkTx({
      nominal,
      customerFee,
      externalFee,
      cashIn,
      cashOut,
      status,
    });
    if (status !== 'SUCCESS') {
      return { ...base, nonCashDelta: 0, cashDelta: 0 };
    }
    const isCashOut = selectedType?.category === 'CASH_OUT';
    let nonCashDelta = 0;
    let cashDelta = 0;
    if (isCashOut) {
      nonCashDelta = nominal - externalFee;
      cashDelta = -nominal + customerFee;
    } else {
      cashDelta = nominal + customerFee;
      nonCashDelta = -(nominal + externalFee);
    }
    return { ...base, nonCashDelta, cashDelta };
  }, [nominal, customerFee, externalFee, cashIn, cashOut, status, selectedType?.category]);

  const loadHistory = useCallback(async () => {
    if (!profile?.branch_id || !profile?.id) return;
    setLoadingList(true);
    let query = supabase
      .from('brilink_transactions')
      .select(
        '*, transaction_type:brilink_transaction_types(code, name, category), employee:user_profiles(full_name, username), reversal:brilink_reversals!brilink_reversals_original_transaction_id_fkey(id, reason, created_at)',
        { count: 'exact' }
      )
      .eq('branch_id', profile.branch_id)
      .eq('employee_id', profile.id)
      .order('transaction_at', { ascending: false })
      .range(page * pageSize, (page + 1) * pageSize - 1);

    const { startDate, endDate } = resolveDateRange(dateFilter);
    query = query.gte('transaction_date', startDate).lte('transaction_date', endDate);
    if (filterStatus !== 'ALL') query = query.eq('status', filterStatus);
    if (searchRef.trim()) query = query.ilike('reference_number', `%${searchRef.trim()}%`);

    const { data, count } = await query;
    setTransactions((data as BrilinkTransaction[]) || []);
    setTotalCount(count ?? 0);
    setLoadingList(false);
  }, [profile?.branch_id, profile?.id, dateFilter, filterStatus, searchRef, page, pageSize]);

  useEffect(() => {
    if (tab === 'history') loadHistory();
  }, [tab, loadHistory]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) {
      setFeedback({ type: 'error', msg: 'Tidak ada koneksi internet. Transaksi tidak dapat dikirim.' });
      return;
    }
    if (!selectedTypeId) {
      setFeedback({ type: 'error', msg: 'Pilih jenis transaksi.' });
      return;
    }
    if (status === 'FAILED' && !failureReason.trim()) {
      setFeedback({ type: 'error', msg: 'Alasan kegagalan wajib diisi untuk transaksi GAGAL.' });
      return;
    }

    setSubmitting(true);
    setFeedback(null);

    const { error } = await supabase.rpc('rpc_create_brilink_transaction', {
      p_transaction_type_id: selectedTypeId,
      p_nominal: nominal,
      p_customer_fee: customerFee,
      p_external_fee: externalFee,
      p_cash_in: cashIn,
      p_cash_out: cashOut,
      p_payment_method: paymentMethod,
      p_status: status,
      p_reference_number: referenceNumber.trim(),
      p_failure_reason: failureReason.trim(),
      p_notes: notes.trim(),
      p_idempotency_key: idempotencyKey,
      p_balance_account: balanceAccount,
    });

    if (error) {
      setFeedback({ type: 'error', msg: error.message });
    } else {
      setSuccessModal({
        typeName: selectedType?.name || 'Transaksi BRILink',
        nominal,
        customerFee,
        externalFee,
        netFee: preview.netFee,
        status,
      });
      setNominal(0);
      setReferenceNumber('');
      setFailureReason('');
      setNotes('');
      setStatus('SUCCESS');
      setIdempotencyKey(createIdempotencyKey('tx'));
    }
    setSubmitting(false);
  };

  const handleConfirmReversal = async () => {
    if (!reversalTarget || !reversalReason.trim()) return;
    setReversing(true);
    setFeedback(null);

    const { error } = await supabase.rpc('rpc_reverse_brilink_transaction', {
      p_original_tx_id: reversalTarget.id,
      p_reason: reversalReason.trim(),
      p_idempotency_key: createIdempotencyKey('rev'),
    });

    if (error) {
      setFeedback({ type: 'error', msg: error.message });
    } else {
      setFeedback({
        type: 'success',
        msg: 'Reversal berhasil dicatat. Transaksi asli tetap tersimpan utuh.',
      });
      setReversalTarget(null);
      setReversalReason('');
      loadHistory();
    }
    setReversing(false);
  };

  const openEditModal = (tx: BrilinkTransaction) => {
    setEditTarget(tx);
    setEditTypeId(tx.transaction_type_id);
    setEditNominal(tx.nominal);
    setEditCustomerFee(tx.customer_fee);
    setEditExternalFee(tx.external_fee);
    setEditPaymentMethod(tx.payment_method);
    setEditBalanceAccount(tx.balance_account === 'AMANAH_BKLPK' ? 'AMANAH_BKLPK' : 'ATM_PUPUT');
    setEditRefNumber(tx.reference_number || '');
    setEditNotes(tx.notes || '');
    setEditReason('');
  };

  const handleConfirmEdit = async () => {
    if (!editTarget || !editReason.trim()) return;
    setEditing(true);
    setFeedback(null);

    const { error } = await supabase.rpc('rpc_edit_brilink_transaction', {
      p_tx_id: editTarget.id,
      p_transaction_type_id: editTypeId,
      p_nominal: editNominal,
      p_customer_fee: editCustomerFee,
      p_external_fee: editExternalFee,
      p_payment_method: editPaymentMethod,
      p_balance_account: editBalanceAccount,
      p_reference_number: editRefNumber.trim(),
      p_notes: editNotes.trim(),
      p_edit_reason: editReason.trim(),
    });

    if (error) {
      setFeedback({ type: 'error', msg: error.message });
    } else {
      setFeedback({
        type: 'success',
        msg: 'Transaksi BRILink berhasil diedit. Saldo masing-masing pos & jejak audit sudah diperbarui.',
      });
      setEditTarget(null);
      setEditReason('');
      loadHistory();
    }
    setEditing(false);
  };

  const formatPosLabel = (acct: unknown, method: unknown, adminName: string) => {
    const pos = String(acct || '') === 'AMANAH_BKLPK' ? 'Aplikasi' : `ATM ${adminName}`;
    const pay = String(method || '') === 'TRANSFER' ? 'Transfer' : 'Tunai';
    return `${pos} (${pay})`;
  };

  return (
    <EmployeeLayout title="Transaksi BRILink">
      <div className="space-y-4">
        {/* Tabs */}
        <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-200/80 p-1">
          <button
            type="button"
            onClick={() => setTab('input')}
            className={`flex items-center justify-center gap-2 rounded-lg py-2.5 text-sm font-bold transition ${
              tab === 'input' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600'
            }`}
          >
            <PlusCircle className="h-4 w-4" /> Input Transaksi
          </button>
          <button
            type="button"
            onClick={() => setTab('history')}
            className={`flex items-center justify-center gap-2 rounded-lg py-2.5 text-sm font-bold transition ${
              tab === 'history' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600'
            }`}
          >
            <History className="h-4 w-4" /> Riwayat Akun
          </button>
        </div>

        {feedback && (
          <AlertBanner
            type={feedback.type}
            message={feedback.msg}
            onDismiss={() => setFeedback(null)}
          />
        )}

        {tab === 'input' ? (
          <form
            onSubmit={handleSubmit}
            className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <ShiftGateBanner gate={gate} />
            <div className="space-y-1">
              <label className="block text-sm font-medium text-slate-700">
                Jenis Layanan BRILink <span className="text-red-600">*</span>
              </label>
              <select
                value={selectedTypeId}
                onChange={(e) => handleTypeChange(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-medium text-slate-900"
              >
                {types.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>

            <CurrencyInput
              label={selectedType?.category === 'CASH_OUT' ? 'Nominal Tarik Tunai' : 'Nominal Transaksi'}
              value={nominal}
              onChange={setNominal}
              required
              helperText={
                selectedType?.category === 'CASH_OUT'
                  ? 'Jumlah uang yang ditarik pelanggan'
                  : 'Jumlah uang yang ditransfer / dibayarkan'
              }
            />

            <div className="grid grid-cols-2 gap-3">
              <CurrencyInput
                label="Biaya Admin"
                value={customerFee}
                onChange={setCustomerFee}
                required
                helperText="Tarif admin ke pelanggan"
              />
              <CurrencyInput
                label="Potongan Bank / Aplikasi"
                value={externalFee}
                onChange={setExternalFee}
                helperText="Umumnya Rp0 – Rp3.000"
              />
            </div>

            {externalFee > customerFee && (
              <AlertBanner
                type="warning"
                message={`Perhatian: Potongan Bank (${formatIDR(externalFee)}) lebih besar dari Biaya Admin (${formatIDR(customerFee)}). Cek kembali apakah kelebihan angka nol!`}
              />
            )}

            {/* Status Transaksi */}
            <div className="space-y-1.5">
              <label className="block text-sm font-semibold text-[#102A56]">Status Transaksi</label>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setStatus('SUCCESS')}
                  className={`rounded-xl border py-2.5 text-sm font-bold transition ${
                    status === 'SUCCESS'
                      ? 'border-[#16A34A] bg-[#16A34A] text-white'
                      : 'border-slate-300 bg-white text-slate-600'
                  }`}
                >
                  BERHASIL
                </button>
                <button
                  type="button"
                  onClick={() => setStatus('FAILED')}
                  className={`rounded-xl border py-2.5 text-sm font-bold transition ${
                    status === 'FAILED'
                      ? 'border-[#DC2626] bg-[#DC2626] text-white'
                      : 'border-slate-300 bg-white text-slate-600'
                  }`}
                >
                  GAGAL
                </button>
              </div>
            </div>

            {status === 'FAILED' && (
              <div className="space-y-1">
                <label className="block text-sm font-medium text-red-700">
                  Alasan Kegagalan <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  value={failureReason}
                  onChange={(e) => setFailureReason(e.target.value)}
                  placeholder="Contoh: Jaringan EDC timeout / saldo pelanggan kurang"
                  className="w-full rounded-lg border border-red-300 px-3 py-2.5 text-sm"
                  required
                />
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="block text-sm font-medium text-slate-700">
                  No. Referensi (Opsional)
                </label>
                <input
                  type="text"
                  value={referenceNumber}
                  onChange={(e) => setReferenceNumber(e.target.value)}
                  placeholder="No. struk / referensi"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-sm font-medium text-slate-700">
                  Catatan (Opsional)
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Catatan tambahan"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                />
              </div>
            </div>

            {/* Live Calculation Summary */}
            <div className="rounded-2xl border border-[#2563EB]/20 bg-[#F3F6FA] p-4">
              <div className="mb-3 text-xs font-bold uppercase tracking-wider text-[#102A56]">
                Ringkasan Perhitungan Otomatis
              </div>
              <div className="grid grid-cols-2 gap-y-2 text-sm">
                <span className="text-slate-600">Nominal Transaksi</span>
                <span className="text-right font-bold tabular-nums text-[#102A56]">
                  {formatIDR(nominal)}
                </span>
                <span className="text-slate-600">Biaya Admin</span>
                <span className="text-right font-semibold tabular-nums text-slate-700">
                  {formatIDR(customerFee)}
                </span>
                <span className="text-slate-600">Potongan Bank / Aplikasi</span>
                <span className="text-right font-semibold tabular-nums text-[#DC2626]">
                  -{formatIDR(externalFee)}
                </span>
                <span className="border-t border-slate-200 pt-2 font-semibold text-[#102A56]">
                  Keuntungan (Fee Bersih)
                </span>
                <span className="border-t border-slate-200 pt-2 text-right text-lg font-extrabold tabular-nums text-[#16A34A]">
                  {formatIDR(preview.netFee)}
                </span>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting || !isOnline || !gate.canTransact}
              className="w-full rounded-xl bg-[#2563EB] py-4 text-base font-extrabold text-white shadow-sm transition hover:bg-[#1D4ED8] active:scale-[0.99] disabled:opacity-50"
            >
              {submitting ? 'Menyimpan...' : 'Simpan Transaksi BRILink'}
            </button>
          </form>
        ) : (
          <div className="space-y-3">
            {/* Filters */}
            <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
              <DateRangeFilter
                value={dateFilter}
                onChange={(next) => {
                  setDateFilter(next);
                  setPage(0);
                }}
                compact
              />
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={filterStatus}
                  onChange={(e) => {
                    setFilterStatus(e.target.value);
                    setPage(0);
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm"
                >
                  <option value="ALL">Semua Status</option>
                  <option value="SUCCESS">Berhasil</option>
                  <option value="FAILED">Gagal</option>
                  <option value="REVERSAL">Reversal</option>
                </select>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchRef}
                    onChange={(e) => {
                      setSearchRef(e.target.value);
                      setPage(0);
                    }}
                    placeholder="Cari no. ref..."
                    className="w-full rounded-lg border border-slate-300 py-2 pl-8 pr-2.5 text-sm"
                  />
                </div>
              </div>
            </div>

            {/* Transaction Cards */}
            {loadingList ? (
              <div className="py-10 text-center text-sm text-slate-500">Memuat transaksi...</div>
            ) : transactions.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white py-10 text-center text-sm text-slate-500">
                Belum ada transaksi untuk filter ini.
              </div>
            ) : (
              <div className="space-y-2.5">
                {transactions.map((tx) => {
                  const alreadyReversed = Boolean(tx.reversal && tx.reversal.length > 0);
                  const formatPosLabel = (acct: unknown, method: unknown, adminName: string) => {
    const pos = String(acct || '') === 'AMANAH_BKLPK' ? 'Aplikasi' : `ATM ${adminName}`;
    const pay = String(method || '') === 'TRANSFER' ? 'Transfer' : 'Tunai';
    return `${pos} (${pay})`;
  };

  return (
                    <div
                      key={tx.id}
                      className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-sm font-bold text-slate-900">
                            {tx.transaction_type?.name || 'Transaksi'}
                          </div>
                          <div className="text-xs text-slate-500">
                            {formatDateTimeID(tx.transaction_at)} • {tx.employee?.full_name}
                            {tx.reference_number ? ` • Ref: ${tx.reference_number}` : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {tx.edited_at && (
                            <button
                              type="button"
                              onClick={() => setDetailTarget(tx)}
                              className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-bold text-amber-800 transition hover:bg-amber-200"
                            >
                              <History className="h-3 w-3" />
                              DIEDIT • Lihat Detail
                            </button>
                          )}
                          <StatusBadge status={tx.status} />
                        </div>
                      </div>

                      <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-2.5 text-xs">
                        <div>
                          <div className="text-slate-500">Nominal</div>
                          <div className="font-bold tabular-nums text-slate-900">
                            {formatIDR(tx.nominal)}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-500">Admin / Bank</div>
                          <div className="font-semibold tabular-nums text-slate-700">
                            {formatIDR(tx.customer_fee)} / {formatIDR(tx.external_fee)}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-slate-500">Fee Bersih</div>
                          <div
                            className={`font-bold tabular-nums ${
                              tx.net_fee < 0 ? 'text-red-700' : 'text-emerald-700'
                            }`}
                          >
                            {formatIDR(tx.net_fee)}
                          </div>
                        </div>
                      </div>

                      {(tx.failure_reason || tx.notes) && (
                        <div className="mt-2 text-xs text-slate-600">
                          {tx.failure_reason && (
                            <span className="font-medium text-red-700">
                              Alasan: {tx.failure_reason}.{' '}
                            </span>
                          )}
                          {tx.notes}
                        </div>
                      )}

                      {tx.status === 'SUCCESS' && !alreadyReversed && (
                        <div className="mt-3 flex justify-end gap-2">
                          {!tx.edited_at && (
                            <button
                              type="button"
                              onClick={() => openEditModal(tx)}
                              disabled={!isOnline}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-50"
                            >
                              <Pencil className="h-3.5 w-3.5" /> Edit
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setReversalTarget(tx);
                              setReversalReason('');
                            }}
                            disabled={!isOnline}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                          >
                            <RotateCcw className="h-3.5 w-3.5" /> Catat Reversal
                          </button>
                        </div>
                      )}
                      {alreadyReversed && (
                        <div className="mt-2 text-right text-xs font-semibold text-amber-800">
                          Sudah di-reversal ({tx.reversal?.[0]?.reason})
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Server-side Pagination (25 / 50 / 100) */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-sm">
                  <div className="flex items-center gap-2 text-xs text-slate-600">
                    <span>Tampilkan:</span>
                    <select
                      value={pageSize}
                      onChange={(e) => {
                        setPageSize(Number(e.target.value));
                        setPage(0);
                      }}
                      className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-semibold"
                    >
                      {PAGE_SIZE_OPTIONS.map((sz) => (
                        <option key={sz} value={sz}>{sz} / hal</option>
                      ))}
                    </select>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={page === 0}
                      onClick={() => setPage((p) => Math.max(0, p - 1))}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium disabled:opacity-40"
                    >
                      Sebelumnya
                    </button>
                    <span className="text-xs text-slate-600">
                      Hal {page + 1} / {Math.max(1, Math.ceil(totalCount / pageSize))} ({totalCount} data)
                    </span>
                    <button
                      type="button"
                      disabled={(page + 1) * pageSize >= totalCount}
                      onClick={() => setPage((p) => p + 1)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium disabled:opacity-40"
                    >
                      Berikutnya
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Success Pop-up Modal */}
      {successModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#102A56]/60 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 text-center shadow-2xl">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-[#16A34A]/15 text-[#16A34A]">
              <CheckCircle2 className="h-8 w-8" />
            </div>
            <h3 className="text-lg font-extrabold text-[#102A56]">
              {successModal.status === 'SUCCESS'
                ? 'Transaksi Berhasil Disimpan!'
                : 'Transaksi Gagal Dicatat'}
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              {successModal.typeName} • Nominal{' '}
              <strong className="tabular-nums text-[#102A56]">
                {formatIDR(successModal.nominal)}
              </strong>
            </p>

            {successModal.status === 'SUCCESS' && (
              <div className="mt-4 space-y-2 rounded-xl bg-[#F3F6FA] p-3.5 text-left text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-600">Biaya Admin</span>
                  <span className="font-bold tabular-nums text-[#102A56]">
                    {formatIDR(successModal.customerFee)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Potongan Bank</span>
                  <span className="font-bold tabular-nums text-[#DC2626]">
                    -{formatIDR(successModal.externalFee)}
                  </span>
                </div>
                <div className="flex justify-between border-t border-slate-200 pt-2 text-sm">
                  <span className="font-bold text-[#102A56]">Fee Bersih</span>
                  <span className="font-extrabold tabular-nums text-[#16A34A]">
                    +{formatIDR(successModal.netFee)}
                  </span>
                </div>
              </div>
            )}

            <div className="mt-5 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setSuccessModal(null);
                  setTab('history');
                }}
                className="rounded-xl border border-slate-300 bg-white py-2.5 text-xs font-bold text-[#102A56] hover:bg-[#F3F6FA]"
              >
                Lihat Riwayat
              </button>
              <button
                type="button"
                onClick={() => setSuccessModal(null)}
                className="rounded-xl bg-[#2563EB] py-2.5 text-xs font-extrabold text-white hover:bg-[#1D4ED8]"
              >
                Input Lagi
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reversal Modal */}
      {reversalTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">Konfirmasi Reversal Transaksi</h3>
            <p className="mt-1 text-xs text-slate-600">
              Transaksi asli ({reversalTarget.transaction_type?.name} —{' '}
              {formatIDR(reversalTarget.nominal)}) tidak akan dihapus. Sistem akan mencatat entri
              REVERSAL baru untuk membatalkan dampak keuangannya.
            </p>
            <div className="mt-4 space-y-1">
              <label className="block text-sm font-medium text-slate-700">
                Alasan Reversal <span className="text-red-600">*</span>
              </label>
              <textarea
                rows={3}
                value={reversalReason}
                onChange={(e) => setReversalReason(e.target.value)}
                placeholder="Jelaskan alasan pengembalian/reversal transaksi..."
                className="w-full rounded-lg border border-slate-300 p-2.5 text-sm"
              />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReversalTarget(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={reversing || !reversalReason.trim() || !isOnline}
                onClick={handleConfirmReversal}
                className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-bold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {reversing ? 'Memproses...' : 'Simpan Reversal'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Transaction Modal */}
      {editTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/60 p-4">
          <div className="w-full max-w-md space-y-3 rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex items-center gap-2 text-base font-bold text-slate-900">
              <Pencil className="h-4 w-4 text-blue-600" />
              Edit Transaksi BRILink
            </div>
            <p className="text-xs text-slate-500">
              Saldo ATM, Cash, dan Aplikasi akan otomatis dihitung ulang sesuai angka baru. Perubahan tercatat di Log Audit.
            </p>
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-slate-700">Jenis Transaksi</label>
              <select
                value={editTypeId}
                onChange={(e) => setEditTypeId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {types.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            </div>
            <CurrencyInput label="Nominal Transaksi" value={editNominal} onChange={setEditNominal} required />
            <div className="grid grid-cols-2 gap-2.5">
              <CurrencyInput label="Biaya Admin" value={editCustomerFee} onChange={setEditCustomerFee} />
              <CurrencyInput label="Biaya Bank" value={editExternalFee} onChange={setEditExternalFee} />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-700">Metode Bayar</label>
                <select
                  value={editPaymentMethod}
                  onChange={(e) => setEditPaymentMethod(e.target.value as PaymentMethod)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="CASH">Tunai (Cash)</option>
                  <option value="TRANSFER">Transfer</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-700">Pos Saldo</label>
                <select
                  value={editBalanceAccount}
                  onChange={(e) => setEditBalanceAccount(e.target.value as 'ATM_PUPUT' | 'AMANAH_BKLPK')}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="ATM_PUPUT">ATM</option>
                  <option value="AMANAH_BKLPK">Aplikasi</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-700">No. Referensi</label>
                <input
                  type="text"
                  value={editRefNumber}
                  onChange={(e) => setEditRefNumber(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-700">Catatan</label>
                <input
                  type="text"
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-slate-700">
                Alasan Edit <span className="text-red-600">*</span>
              </label>
              <input
                type="text"
                value={editReason}
                onChange={(e) => setEditReason(e.target.value)}
                placeholder="Contoh: Salah ketik nominal / salah pilih pos"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs">
              <span className="text-slate-600">Fee Bersih Baru</span>
              <strong className="tabular-nums text-emerald-700">
                {formatIDR(editCustomerFee - editExternalFee)}
              </strong>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={editing || !editReason.trim() || !isOnline}
                onClick={handleConfirmEdit}
                className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {editing ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Trail Detail Modal */}
      {detailTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/60 p-4">
          <div className="w-full max-w-lg space-y-3 rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-base font-bold text-slate-900">
                <History className="h-4 w-4 text-amber-600" />
                Detail Jejak Edit Transaksi
              </h3>
              <button
                type="button"
                onClick={() => setDetailTarget(null)}
                className="rounded-lg px-2 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-100"
              >
                Tutup
              </button>
            </div>
            <div className="max-h-[65vh] space-y-3 overflow-y-auto pr-1">
              {(detailTarget.edit_history && detailTarget.edit_history.length > 0
                ? [...detailTarget.edit_history].reverse()
                : [
                    {
                      edited_at: detailTarget.edited_at || detailTarget.transaction_at,
                      edited_by_name: detailTarget.employee?.full_name || '-',
                      reason: detailTarget.edit_reason || '-',
                      before: {},
                      after: {},
                    },
                  ]
              ).map((entry, idx) => (
                <div key={idx} className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/40 p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="font-bold text-slate-900">
                      {entry.edited_by_name || 'Karyawan'}
                    </span>
                    <span className="text-slate-500">{formatDateTimeID(entry.edited_at)}</span>
                  </div>
                  <div className="font-medium text-amber-900">Alasan: {entry.reason}</div>
                  {entry.before && entry.after && Object.keys(entry.before).length > 0 && (
                    <div className="grid grid-cols-2 gap-2 rounded-lg bg-white p-2.5 text-[11px]">
                      <div className="space-y-0.5 text-slate-500">
                        <div className="font-bold uppercase text-slate-400">Sebelum</div>
                        <div>Jenis: {String(entry.before.transaction_type || '-')}</div>
                        <div>Nominal: {formatIDR(Number(entry.before.nominal || 0))}</div>
                        <div>Admin/Bank: {formatIDR(Number(entry.before.customer_fee || 0))} / {formatIDR(Number(entry.before.external_fee || 0))}</div>
                        <div>Fee Bersih: {formatIDR(Number(entry.before.net_fee || 0))}</div>
                        <div>Pos: {formatPosLabel(entry.before.balance_account, entry.before.payment_method, detailTarget.employee?.full_name || profile?.full_name || 'Admin')}</div>
                      </div>
                      <div className="space-y-0.5 text-slate-800">
                        <div className="font-bold uppercase text-emerald-700">Sesudah</div>
                        <div>Jenis: <strong>{String(entry.after.transaction_type || '-')}</strong></div>
                        <div>Nominal: <strong>{formatIDR(Number(entry.after.nominal || 0))}</strong></div>
                        <div>Admin/Bank: <strong>{formatIDR(Number(entry.after.customer_fee || 0))} / {formatIDR(Number(entry.after.external_fee || 0))}</strong></div>
                        <div>Fee Bersih: <strong className="text-emerald-700">{formatIDR(Number(entry.after.net_fee || 0))}</strong></div>
                        <div>Pos: <strong>{formatPosLabel(entry.after.balance_account, entry.after.payment_method, detailTarget.employee?.full_name || profile?.full_name || 'Admin')}</strong></div>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </EmployeeLayout>
  );
}
