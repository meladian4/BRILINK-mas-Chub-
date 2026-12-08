import React, { useCallback, useEffect, useState } from 'react';
import { Receipt, PlusCircle, Trash2 } from 'lucide-react';
import { EmployeeLayout } from '../../components/EmployeeLayout';
import { CurrencyInput } from '../../components/CurrencyInput';
import { AlertBanner } from '../../components/AlertBanner';
import { ShiftGateBanner } from '../../components/ShiftGateBanner';
import { useShiftGate } from '../../hooks/useShiftGate';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useOnline } from '../../contexts/OnlineContext';
import {
  formatIDR,
  formatDateID,
  jakartaTodayISO,
  jakartaCurrentMonth,
  getMonthDateRange,
  createIdempotencyKey,
} from '../../lib/format';
import type { Expense, ExpenseCategory } from '../../types/database';

export function ExpensesPage() {
  const { profile } = useAuth();
  const { isOnline } = useOnline();
  const gate = useShiftGate();

  const [categories, setCategories] = useState<ExpenseCategory[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [categoryId, setCategoryId] = useState('');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState(0);
  const [expenseDate, setExpenseDate] = useState(jakartaTodayISO());
  const [notes, setNotes] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => createIdempotencyKey('exp'));
  const [submitting, setSubmitting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Expense | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);
  const [selectedMonth, setSelectedMonth] = useState(jakartaCurrentMonth());

  const loadExpenses = useCallback(async () => {
    if (!profile?.branch_id) return;
    const { startDate, endDate } = getMonthDateRange(selectedMonth);
    const { data } = await supabase
      .from('expenses')
      .select('*, category:expense_categories(name), employee:user_profiles(full_name), shift:shifts(status)')
      .eq('branch_id', profile.branch_id)
      .gte('expense_date', startDate)
      .lte('expense_date', endDate)
      .order('expense_date', { ascending: false })
      .order('created_at', { ascending: false });
    setExpenses((data as Expense[]) || []);
  }, [profile?.branch_id, selectedMonth]);

  useEffect(() => {
    supabase
      .from('expense_categories')
      .select('*')
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
      .then(({ data }) => {
        const list = (data as ExpenseCategory[]) || [];
        setCategories(list);
        if (list.length > 0) setCategoryId(list[0].id);
      });
  }, []);

  useEffect(() => {
    loadExpenses();
  }, [loadExpenses]);

  const monthlyTotal = expenses.reduce((sum, e) => sum + e.amount, 0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) return;
    if (!categoryId || !description.trim() || amount <= 0) {
      setFeedback({ type: 'error', msg: 'Lengkapi kategori, keterangan, dan nominal (> 0).' });
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    const { error } = await supabase.rpc('rpc_create_expense', {
      p_category_id: categoryId,
      p_description: description.trim(),
      p_amount: amount,
      p_expense_date: expenseDate,
      p_notes: notes.trim(),
      p_receipt_url: '',
      p_idempotency_key: idempotencyKey,
    });

    if (error) {
      setFeedback({ type: 'error', msg: error.message });
    } else {
      setFeedback({ type: 'success', msg: `Pengeluaran operasional ${formatIDR(amount)} tersimpan.` });
      setDescription('');
      setAmount(0);
      setNotes('');
      setIdempotencyKey(createIdempotencyKey('exp'));
      await loadExpenses();
    }
    setSubmitting(false);
  };

  const handleDeleteExpense = async () => {
    if (!deleteTarget || !isOnline) return;
    setDeleting(true);
    setFeedback(null);
    const { error } = await supabase.rpc('rpc_delete_expense', {
      p_expense_id: deleteTarget.id,
      p_reason: deleteReason.trim(),
    });
    if (error) {
      setFeedback({ type: 'error', msg: error.message });
    } else {
      setFeedback({
        type: 'success',
        msg: `Pengeluaran "${deleteTarget.description}" (${formatIDR(deleteTarget.amount)}) berhasil dihapus.`,
      });
      setDeleteTarget(null);
      setDeleteReason('');
      await loadExpenses();
    }
    setDeleting(false);
  };

  return (
    <EmployeeLayout title="Pengeluaran Operasional">
      <div className="space-y-5">
        <ShiftGateBanner gate={gate} />
        <AlertBanner
          type="info"
          message="Menu ini khusus biaya operasional (listrik, WiFi, galon, dll). Untuk belanja/kulakan stok minuman & aksesoris, gunakan menu Pembelian Stok."
        />

        {feedback && (
          <AlertBanner
            type={feedback.type}
            message={feedback.msg}
            onDismiss={() => setFeedback(null)}
          />
        )}

        <form
          onSubmit={handleSubmit}
          className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
        >
          <div className="flex items-center gap-2 text-base font-bold text-slate-900">
            <PlusCircle className="h-5 w-5 text-rose-600" /> Catat Pengeluaran Baru
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="block text-sm font-medium text-slate-700">Kategori</label>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="block text-sm font-medium text-slate-700">Tanggal</label>
              <input
                type="date"
                value={expenseDate}
                onChange={(e) => setExpenseDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-sm font-medium text-slate-700">
              Keterangan <span className="text-red-600">*</span>
            </label>
            <input
              type="text"
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Contoh: Beli 2 galon air minum"
              className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
            />
          </div>

          <CurrencyInput label="Nominal Pengeluaran" value={amount} onChange={setAmount} required />

          <div className="space-y-1">
            <label className="block text-sm font-medium text-slate-700">Catatan (Opsional)</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Catatan tambahan"
              className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
            />
          </div>

          <button
            type="submit"
            disabled={submitting || !isOnline || !gate.canTransact}
            className="w-full rounded-xl bg-[#DC2626] py-3.5 text-base font-bold text-white transition hover:bg-[#B91C1C] disabled:opacity-50"
          >
            {submitting ? 'Menyimpan...' : 'Simpan Pengeluaran'}
          </button>
        </form>

        {/* Monthly Accumulation Summary */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Receipt className="h-4 w-4 text-rose-600" /> Akumulasi Bulanan Cabang
            </div>
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-medium"
            />
          </div>

          <div className="mb-4 flex items-center justify-between rounded-xl border border-[#DC2626]/20 bg-[#DC2626]/10 px-4 py-3.5">
            <span className="text-sm font-semibold text-[#7F1D1D]">Total Pengeluaran ({selectedMonth})</span>
            <span className="text-xl font-extrabold tabular-nums text-[#DC2626]">
              {formatIDR(monthlyTotal)}
            </span>
          </div>

          {expenses.length === 0 ? (
            <p className="py-4 text-center text-sm text-slate-500">Belum ada pengeluaran pada bulan ini.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {expenses.map((exp) => {
                const shiftStatus = (exp as Expense & { shift?: { status?: string } | null }).shift?.status;
                const canDelete = shiftStatus === 'OPEN';
                return (
                <div key={exp.id} className="flex items-start justify-between gap-3 py-3 text-sm">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900">{exp.description}</div>
                    <div className="text-xs text-slate-500">
                      {exp.category?.name} • {formatDateID(exp.expense_date)} • {exp.employee?.full_name}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <div className="font-bold tabular-nums text-rose-700">{formatIDR(exp.amount)}</div>
                    {canDelete ? (
                      <button
                        type="button"
                        disabled={!isOnline}
                        onClick={() => {
                          setDeleteTarget(exp);
                          setDeleteReason('');
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-bold text-red-700 transition hover:bg-red-100 disabled:opacity-50"
                      >
                        <Trash2 className="h-3 w-3" />
                        Hapus
                      </button>
                    ) : (
                      <span
                        title="Pengeluaran dari shift yang sudah ditutup hanya dapat dihapus oleh Super Admin"
                        className="rounded-lg border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500"
                      >
                        Shift ditutup
                      </span>
                    )}
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex items-center gap-2 text-base font-bold text-red-700">
              <Trash2 className="h-5 w-5" />
              Hapus Pengeluaran Operasional
            </div>
            <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-700 space-y-1">
              <div>
                Keterangan: <strong className="text-slate-900">{deleteTarget.description}</strong>
              </div>
              <div>
                Nominal: <strong className="text-rose-700">{formatIDR(deleteTarget.amount)}</strong> • {formatDateID(deleteTarget.expense_date)}
              </div>
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-slate-700">
                Alasan Hapus (Opsional)
              </label>
              <input
                type="text"
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
                placeholder="Contoh: Salah input / duplikat"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="flex-1 rounded-xl border border-slate-300 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deleting || !isOnline}
                onClick={handleDeleteExpense}
                className="flex-1 rounded-xl bg-red-600 py-2.5 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {deleting ? 'Menghapus...' : 'Konfirmasi Hapus'}
              </button>
            </div>
          </div>
        </div>
      )}
    </EmployeeLayout>
  );
}
