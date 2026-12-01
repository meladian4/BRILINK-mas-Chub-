import { useCallback, useEffect, useState } from 'react';
import { Wallet, ArrowUpCircle, RotateCcw } from 'lucide-react';
import { AdminLayout } from '../../components/AdminLayout';
import { CurrencyInput } from '../../components/CurrencyInput';
import { AlertBanner } from '../../components/AlertBanner';
import { supabase } from '../../lib/supabase';
import { useOnline } from '../../contexts/OnlineContext';
import { formatIDR, formatDateTimeID } from '../../lib/format';
import type { Branch } from '../../types/database';

interface StoreDrawerRow {
  branch_id: string;
  balance: number;
  digital_wallet_balance?: number;
  updated_at: string;
}

interface StoreDrawerMovementRow {
  id: string;
  branch_id: string;
  wallet_type?: 'CASH_DRAWER' | 'DIGITAL_WALLET';
  movement_type:
    | 'CAPITAL_IN'
    | 'CAPITAL_OUT'
    | 'SALE'
    | 'SALE_REVERSAL'
    | 'PURCHASE'
    | 'PURCHASE_REVERSAL'
    | 'DIGITAL_TOPUP'
    | 'DIGITAL_SALE'
    | 'DIGITAL_SALE_REVERSAL';
  amount_delta: number;
  balance_before: number;
  balance_after: number;
  reference_table?: string;
  reference_id?: string | null;
  notes: string;
  created_at: string;
  branch?: { name: string } | null;
  employee?: { full_name: string } | null;
}

export function AdminPricesStockPage() {
  const { isOnline } = useOnline();
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState('ALL');
  const [drawers, setDrawers] = useState<StoreDrawerRow[]>([]);
  const [drawerMovements, setDrawerMovements] = useState<StoreDrawerMovementRow[]>([]);
  const [movPage, setMovPage] = useState(0);
  const [movPageSize, setMovPageSize] = useState<number>(25);
  const [movTotalCount, setMovTotalCount] = useState(0);
  const [drawerModal, setDrawerModal] = useState<{
    branch: Branch;
    type: 'CAPITAL_IN' | 'CAPITAL_OUT';
    currentBalance: number;
  } | null>(null);
  const [drawerAmount, setDrawerAmount] = useState(0);
  const [drawerNotes, setDrawerNotes] = useState('');
  const [savingDrawer, setSavingDrawer] = useState(false);
  const [reversedPurchaseIds, setReversedPurchaseIds] = useState<Set<string>>(new Set());
  const [reverseTarget, setReverseTarget] = useState<StoreDrawerMovementRow | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [reversingPurchase, setReversingPurchase] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  useEffect(() => {
    supabase.from('branches').select('*').order('code').then(({ data }) => {
      setBranches((data as Branch[]) || []);
    });
  }, []);

  const loadData = useCallback(async () => {
    const from = movPage * movPageSize;
    const to = from + movPageSize - 1;
    let dq = supabase.from('store_drawers').select('branch_id, balance, digital_wallet_balance, updated_at');
    let dmq = supabase
      .from('store_drawer_movements')
      .select('*, branch:branches(name), employee:user_profiles(full_name)', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(from, to);

    if (branchId !== 'ALL') {
      dq = dq.eq('branch_id', branchId);
      dmq = dmq.eq('branch_id', branchId);
    }

    const [{ data: d }, { data: dm, count }] = await Promise.all([dq, dmq]);
    const movList = (dm as unknown as StoreDrawerMovementRow[]) || [];
    setDrawers((d as StoreDrawerRow[]) || []);
    setDrawerMovements(movList);
    setMovTotalCount(count ?? 0);

    const purchaseIds = Array.from(
      new Set(
        movList
          .filter((m) => m.movement_type === 'PURCHASE' && m.reference_table === 'inventory_purchases' && m.reference_id)
          .map((m) => m.reference_id as string)
      )
    );
    if (purchaseIds.length > 0) {
      const { data: purRows } = await supabase
        .from('inventory_purchases')
        .select('id, status')
        .in('id', purchaseIds);
      const revSet = new Set(
        ((purRows as Array<{ id: string; status: string }>) || [])
          .filter((r) => r.status === 'REVERSED')
          .map((r) => r.id)
      );
      setReversedPurchaseIds(revSet);
    } else {
      setReversedPurchaseIds(new Set());
    }
  }, [branchId, movPage, movPageSize]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleSaveDrawer = async () => {
    if (!drawerModal || !isOnline || drawerAmount <= 0) return;
    setSavingDrawer(true);
    setFeedback(null);
    const { error } = await supabase.rpc('rpc_adjust_store_drawer', {
      p_branch_id: drawerModal.branch.id,
      p_movement_type: drawerModal.type,
      p_amount: drawerAmount,
      p_notes: drawerNotes.trim(),
    });
    if (error) {
      setFeedback({ type: 'error', msg: error.message });
    } else {
      setFeedback({
        type: 'success',
        msg: `${drawerModal.type === 'CAPITAL_IN' ? 'Pengisian modal' : 'Penarikan kas'} Laci Toko ${drawerModal.branch.name} sebesar ${formatIDR(drawerAmount)} berhasil dicatat.`,
      });
      setDrawerModal(null);
      setDrawerAmount(0);
      setDrawerNotes('');
      await loadData();
    }
    setSavingDrawer(false);
  };

  const handleReversePurchase = async () => {
    if (!reverseTarget?.reference_id || !isOnline || !reverseReason.trim()) return;
    setReversingPurchase(true);
    setFeedback(null);
    const { error } = await supabase.rpc('rpc_reverse_inventory_purchase', {
      p_purchase_id: reverseTarget.reference_id,
      p_reason: reverseReason.trim(),
    });
    if (error) {
      setFeedback({ type: 'error', msg: error.message });
    } else {
      setFeedback({
        type: 'success',
        msg: `Kulakan stok (${reverseTarget.branch?.name || ''}) sebesar ${formatIDR(Math.abs(reverseTarget.amount_delta))} berhasil dikembalikan ke Laci Modal Toko & stok barang disesuaikan.`,
      });
      setReverseTarget(null);
      setReverseReason('');
      await loadData();
    }
    setReversingPurchase(false);
  };

  const visibleBranches = branchId === 'ALL' ? branches : branches.filter((b) => b.id === branchId);

  return (
    <AdminLayout title="Manajemen Harga Jual & Stok (8 Cabang)">
      <div className="space-y-5">
        {feedback && (
          <AlertBanner type={feedback.type} message={feedback.msg} onDismiss={() => setFeedback(null)} />
        )}

        <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs text-slate-600">
            Kelola modal Laci Modal Toko per cabang dan pantau riwayat mutasi serta perubahan harga jual.
          </div>
          <select
            value={branchId}
            onChange={(e) => {
              setBranchId(e.target.value);
              setMovPage(0);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium"
          >
            <option value="ALL">Semua 8 Cabang</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
        </div>

        {/* Laci Modal Toko (Super Admin Only Capital Controls) */}
        <div className="space-y-3 rounded-2xl border border-emerald-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Wallet className="h-4 w-4 text-emerald-600" />
                Laci Modal Toko (Terpisah dari BRILink)
              </h3>
              <p className="text-xs text-slate-500">
                Hanya Super Admin yang dapat mengisi modal Laci Toko. Penjualan toko otomatis menambah saldo; kulakan tunai &amp; setor kas ke Super Admin memotong saldo.
              </p>
            </div>
            <div className="flex flex-wrap gap-4 text-right">
              <div>
                <div className="text-[11px] font-semibold uppercase text-slate-500">Total Laci Modal</div>
                <div className="text-lg font-extrabold tabular-nums text-emerald-700">
                  {formatIDR(drawers.reduce((sum, d) => sum + Number(d.balance || 0), 0))}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-semibold uppercase text-slate-500">Total Dompet Digital</div>
                <div className="text-lg font-extrabold tabular-nums text-indigo-700">
                  {formatIDR(drawers.reduce((sum, d) => sum + Number(d.digital_wallet_balance || 0), 0))}
                </div>
              </div>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {visibleBranches.map((b) => {
              const drawer = drawers.find((d) => d.branch_id === b.id);
              const bal = Number(drawer?.balance ?? 0);
              const digBal = Number(drawer?.digital_wallet_balance ?? 0);
              return (
                <div key={b.id} className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-800">{b.name}</span>
                    <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-bold text-slate-700">
                      {b.code}
                    </span>
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-500">Laci Modal</span>
                      <span className="text-sm font-extrabold tabular-nums text-emerald-700">{formatIDR(bal)}</span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-500">Dompet Digital</span>
                      <span className="text-sm font-extrabold tabular-nums text-indigo-700">{formatIDR(digBal)}</span>
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      disabled={!isOnline}
                      onClick={() => {
                        setDrawerModal({ branch: b, type: 'CAPITAL_IN', currentBalance: bal });
                        setDrawerAmount(0);
                        setDrawerNotes('');
                      }}
                      className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-600 px-2 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <ArrowUpCircle className="h-3.5 w-3.5" /> Isi Modal
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Store Drawer Movement History */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-900">
            <Wallet className="h-4 w-4 text-emerald-600" /> Riwayat Mutasi Laci Modal Toko
          </h3>
          {drawerMovements.length === 0 ? (
            <p className="text-xs text-slate-500">Belum ada mutasi Laci Modal Toko.</p>
          ) : (
            <div className="divide-y divide-slate-100 text-xs">
              {drawerMovements.map((m) => {
                const labelMap: Record<StoreDrawerMovementRow['movement_type'], string> = {
                  CAPITAL_IN: 'Isi Modal (Super Admin)',
                  CAPITAL_OUT: 'Setor ke Super Admin',
                  SALE: 'Penjualan Toko',
                  SALE_REVERSAL: 'Reversal Penjualan',
                  PURCHASE: 'Kulakan Stok (Laci)',
                  PURCHASE_REVERSAL: 'Kembalikan Kulakan (Laci)',
                  DIGITAL_TOPUP: 'Isi Dompet Digital',
                  DIGITAL_SALE: 'Penjualan Digital',
                  DIGITAL_SALE_REVERSAL: 'Reversal Penjualan Digital',
                };
                const isPlus = m.amount_delta >= 0;
                const isDigital = m.wallet_type === 'DIGITAL_WALLET';
                return (
                  <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div>
                      <span
                        className={`mr-1.5 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                          isDigital ? 'bg-indigo-100 text-indigo-700' : 'bg-emerald-100 text-emerald-700'
                        }`}
                      >
                        {isDigital ? 'Dompet Digital' : 'Laci Modal'}
                      </span>
                      <span className="font-bold text-slate-900">{labelMap[m.movement_type]}</span>{' '}
                      <span className="text-slate-500">({m.branch?.name})</span>
                      <div className="text-slate-500">
                        {formatDateTimeID(m.created_at)} • oleh {m.employee?.full_name || '-'}
                        {m.notes ? ` • ${m.notes}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-3 text-right tabular-nums">
                      <div>
                        <div className={`font-bold ${isPlus ? 'text-emerald-700' : 'text-red-600'}`}>
                          {isPlus ? '+' : ''}{formatIDR(m.amount_delta)}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Saldo: {formatIDR(m.balance_after)}
                        </div>
                      </div>
                      {m.movement_type === 'PURCHASE' &&
                        m.reference_table === 'inventory_purchases' &&
                        m.reference_id &&
                        (reversedPurchaseIds.has(m.reference_id) ? (
                          <span className="rounded-lg bg-slate-100 px-2 py-1 text-[10px] font-semibold text-slate-500">
                            Dikembalikan
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={!isOnline}
                            onClick={() => {
                              setReverseTarget(m);
                              setReverseReason('');
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                          >
                            <RotateCcw className="h-3 w-3" /> Kembalikan
                          </button>
                        ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {movTotalCount > 0 && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-sm">
              <div className="flex items-center gap-2 text-xs text-slate-600">
                <span>Tampilkan:</span>
                <select
                  value={movPageSize}
                  onChange={(e) => {
                    setMovPageSize(Number(e.target.value));
                    setMovPage(0);
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-semibold"
                >
                  {[25, 50, 100].map((sz) => (
                    <option key={sz} value={sz}>{sz} / hal</option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={movPage === 0}
                  onClick={() => setMovPage((p) => Math.max(0, p - 1))}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-slate-50 disabled:opacity-40"
                >
                  Sebelumnya
                </button>
                <span className="text-xs text-slate-600">
                  Hal {movPage + 1} / {Math.max(1, Math.ceil(movTotalCount / movPageSize))} ({movTotalCount} data)
                </span>
                <button
                  type="button"
                  disabled={(movPage + 1) * movPageSize >= movTotalCount}
                  onClick={() => setMovPage((p) => p + 1)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-slate-50 disabled:opacity-40"
                >
                  Berikutnya
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {drawerModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">
              {drawerModal.type === 'CAPITAL_IN' ? 'Isi Modal Laci Toko' : 'Tarik Kas Laci Toko'} — {drawerModal.branch.name}
            </h3>
            <p className="text-xs text-slate-500">
              Saldo Laci Toko saat ini: <strong className="text-emerald-700">{formatIDR(drawerModal.currentBalance)}</strong>
            </p>
            <CurrencyInput
              label={drawerModal.type === 'CAPITAL_IN' ? 'Nominal Tambah Modal' : 'Nominal Tarik Kas'}
              value={drawerAmount}
              onChange={setDrawerAmount}
              required
            />
            <div className="space-y-1">
              <label className="block text-sm font-medium text-slate-700">Catatan / Keterangan (Opsional)</label>
              <input
                type="text"
                value={drawerNotes}
                onChange={(e) => setDrawerNotes(e.target.value)}
                placeholder={drawerModal.type === 'CAPITAL_IN' ? 'Contoh: Modal awal toko' : 'Contoh: Setor kas toko ke owner'}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDrawerModal(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={savingDrawer || !isOnline || drawerAmount <= 0}
                onClick={handleSaveDrawer}
                className={`rounded-lg px-4 py-2 text-sm font-bold text-white disabled:opacity-50 ${
                  drawerModal.type === 'CAPITAL_IN'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-slate-800 hover:bg-slate-900'
                }`}
              >
                {savingDrawer ? 'Menyimpan...' : 'Simpan'}
              </button>
            </div>
          </div>
        </div>
      )}

      {reverseTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">
              Kembalikan Kulakan Stok — {reverseTarget.branch?.name || ''}
            </h3>
            <p className="text-xs text-slate-600">
              Saldo Laci Modal Toko akan ditambah kembali sebesar{' '}
              <strong className="text-emerald-700">+{formatIDR(Math.abs(reverseTarget.amount_delta))}</strong>{' '}
              dan stok barang dari kulakan ini akan dikurangi kembali.
            </p>
            <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
              <div>
                {formatDateTimeID(reverseTarget.created_at)} • oleh {reverseTarget.employee?.full_name || '-'}
              </div>
              {reverseTarget.notes && <div className="mt-0.5 font-medium text-slate-800">{reverseTarget.notes}</div>}
            </div>
            <div className="space-y-1">
              <label className="block text-sm font-medium text-slate-700">Alasan Pengembalian *</label>
              <input
                type="text"
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
                placeholder="Contoh: Salah input nominal / qty kulakan"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                required
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReverseTarget(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={reversingPurchase || !isOnline || !reverseReason.trim()}
                onClick={handleReversePurchase}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {reversingPurchase ? 'Memproses...' : 'Kembalikan ke Laci & Kurangi Stok'}
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
