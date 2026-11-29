import { useCallback, useEffect, useState } from 'react';
import { Tag, History, Wallet, ArrowUpCircle, ArrowDownCircle } from 'lucide-react';
import { AdminLayout } from '../../components/AdminLayout';
import { CurrencyInput } from '../../components/CurrencyInput';
import { AlertBanner } from '../../components/AlertBanner';
import { supabase } from '../../lib/supabase';
import { useOnline } from '../../contexts/OnlineContext';
import { formatIDR, formatDateTimeID } from '../../lib/format';
import type { Branch, ProductWithDetails } from '../../types/database';

interface PriceHistoryRow {
  id: string;
  old_price: number | null;
  new_price: number;
  reason: string;
  changed_at: string;
  product?: { name: string } | null;
  branch?: { name: string } | null;
  changer?: { full_name: string } | null;
}

interface StoreDrawerRow {
  branch_id: string;
  balance: number;
  updated_at: string;
}

interface StoreDrawerMovementRow {
  id: string;
  branch_id: string;
  movement_type: 'CAPITAL_IN' | 'CAPITAL_OUT' | 'SALE' | 'SALE_REVERSAL' | 'PURCHASE';
  amount_delta: number;
  balance_before: number;
  balance_after: number;
  notes: string;
  created_at: string;
  branch?: { name: string } | null;
  employee?: { full_name: string } | null;
}

export function AdminPricesStockPage() {
  const { isOnline } = useOnline();
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState('ALL');
  const [products, setProducts] = useState<ProductWithDetails[]>([]);
  const [history, setHistory] = useState<PriceHistoryRow[]>([]);
  const [editTarget, setEditTarget] = useState<ProductWithDetails | null>(null);
  const [newPrice, setNewPrice] = useState(0);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [drawers, setDrawers] = useState<StoreDrawerRow[]>([]);
  const [drawerMovements, setDrawerMovements] = useState<StoreDrawerMovementRow[]>([]);
  const [drawerModal, setDrawerModal] = useState<{
    branch: Branch;
    type: 'CAPITAL_IN' | 'CAPITAL_OUT';
    currentBalance: number;
  } | null>(null);
  const [drawerAmount, setDrawerAmount] = useState(0);
  const [drawerNotes, setDrawerNotes] = useState('');
  const [savingDrawer, setSavingDrawer] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  useEffect(() => {
    supabase.from('branches').select('*').order('code').then(({ data }) => {
      setBranches((data as Branch[]) || []);
    });
  }, []);

  const loadData = useCallback(async () => {
    let pq = supabase
      .from('products')
      .select(
        '*, branch:branches(code, name), category:product_categories(id, name, report_group), base_unit:product_units!products_base_unit_id_fkey(id, code, name), selling_unit:product_units!products_selling_unit_id_fkey(id, code, name), inventory_balances(stock_base, avg_cost_base, total_value), product_prices(selling_price, updated_at)'
      )
      .order('name');

    let hq = supabase
      .from('product_price_history')
      .select('*, product:products(name), branch:branches(name), changer:user_profiles(full_name)')
      .order('changed_at', { ascending: false })
      .limit(30);

    let dq = supabase.from('store_drawers').select('branch_id, balance, updated_at');
    let dmq = supabase
      .from('store_drawer_movements')
      .select('*, branch:branches(name), employee:user_profiles(full_name)')
      .order('created_at', { ascending: false })
      .limit(25);

    if (branchId !== 'ALL') {
      pq = pq.eq('branch_id', branchId);
      hq = hq.eq('branch_id', branchId);
      dq = dq.eq('branch_id', branchId);
      dmq = dmq.eq('branch_id', branchId);
    }

    const [{ data: p }, { data: h }, { data: d }, { data: dm }] = await Promise.all([pq, hq, dq, dmq]);
    setProducts((p as ProductWithDetails[]) || []);
    setHistory((h as unknown as PriceHistoryRow[]) || []);
    setDrawers((d as StoreDrawerRow[]) || []);
    setDrawerMovements((dm as unknown as StoreDrawerMovementRow[]) || []);
  }, [branchId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleSavePrice = async () => {
    if (!editTarget || !isOnline) return;
    setSaving(true);
    setFeedback(null);
    const { error } = await supabase.rpc('rpc_set_product_price', {
      p_product_id: editTarget.id,
      p_new_price: newPrice,
      p_reason: reason.trim(),
    });
    if (error) {
      setFeedback({ type: 'error', msg: error.message });
    } else {
      setFeedback({
        type: 'success',
        msg: `Harga jual "${editTarget.name}" (${editTarget.branch?.name}) diperbarui menjadi ${formatIDR(newPrice)}.`,
      });
      setEditTarget(null);
      setReason('');
      await loadData();
    }
    setSaving(false);
  };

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

  const visibleBranches = branchId === 'ALL' ? branches : branches.filter((b) => b.id === branchId);

  return (
    <AdminLayout title="Manajemen Harga Jual & Stok (8 Cabang)">
      <div className="space-y-5">
        {feedback && (
          <AlertBanner type={feedback.type} message={feedback.msg} onDismiss={() => setFeedback(null)} />
        )}

        <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs text-slate-600">
            Hanya Super Admin yang dapat mengatur atau mengubah harga jual per cabang. Semua perubahan tercatat pada riwayat harga.
          </div>
          <select
            value={branchId}
            onChange={(e) => setBranchId(e.target.value)}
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
                Hanya Super Admin yang dapat mengisi atau menarik modal Laci Toko. Penjualan toko otomatis menambah saldo; kulakan tunai dari laci otomatis memotong saldo.
              </p>
            </div>
            <div className="text-right">
              <div className="text-[11px] font-semibold uppercase text-slate-500">Total Saldo Laci Toko</div>
              <div className="text-lg font-extrabold tabular-nums text-emerald-700">
                {formatIDR(drawers.reduce((sum, d) => sum + Number(d.balance || 0), 0))}
              </div>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {visibleBranches.map((b) => {
              const bal = Number(drawers.find((d) => d.branch_id === b.id)?.balance ?? 0);
              return (
                <div key={b.id} className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-800">{b.name}</span>
                    <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-bold text-slate-700">
                      {b.code}
                    </span>
                  </div>
                  <div className="text-base font-extrabold tabular-nums text-emerald-700">
                    {formatIDR(bal)}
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
                    <button
                      type="button"
                      disabled={!isOnline || bal <= 0}
                      onClick={() => {
                        setDrawerModal({ branch: b, type: 'CAPITAL_OUT', currentBalance: bal });
                        setDrawerAmount(0);
                        setDrawerNotes('');
                      }}
                      className="flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                    >
                      <ArrowDownCircle className="h-3.5 w-3.5" /> Tarik
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-semibold">Cabang</th>
                  <th className="px-3 py-3 font-semibold">Produk / Kategori</th>
                  <th className="px-3 py-3 text-right font-semibold">Stok</th>
                  <th className="px-3 py-3 text-right font-semibold">Modal Rata-rata</th>
                  <th className="px-3 py-3 text-right font-semibold">Nilai Stok</th>
                  <th className="px-3 py-3 text-right font-semibold">Harga Jual</th>
                  <th className="px-3 py-3 text-right font-semibold">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {products.map((p) => {
                  const bal = p.inventory_balances?.[0];
                  const price = p.product_prices?.[0]?.selling_price ?? 0;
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

  const visibleBranches = branchId === 'ALL' ? branches : branches.filter((b) => b.id === branchId);

  return (
                    <tr key={p.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-bold text-slate-800">{p.branch?.name}</td>
                      <td className="px-3 py-3">
                        <div className="font-bold text-slate-900">{p.name}</div>
                        <div className="text-[11px] text-slate-500">{p.category?.name}</div>
                      </td>
                      <td className="px-3 py-3 text-right font-semibold tabular-nums">
                        {bal?.stock_base ?? 0} {p.base_unit?.name}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">{formatIDR(bal?.avg_cost_base ?? 0)}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{formatIDR(bal?.total_value ?? 0)}</td>
                      <td className={`px-3 py-3 text-right font-bold tabular-nums ${price > 0 ? 'text-emerald-700' : 'text-amber-700'}`}>
                        {price > 0 ? formatIDR(price) : 'Belum diatur'}
                      </td>
                      <td className="px-3 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setEditTarget(p);
                            setNewPrice(price);
                            setReason('');
                          }}
                          className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                        >
                          <Tag className="h-3.5 w-3.5" /> Atur Harga
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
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
                  CAPITAL_OUT: 'Tarik Kas (Super Admin)',
                  SALE: 'Penjualan Toko',
                  SALE_REVERSAL: 'Reversal Penjualan',
                  PURCHASE: 'Kulakan Stok (Laci)',
                };
                const isPlus = m.amount_delta >= 0;
                return (
                  <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div>
                      <span className="font-bold text-slate-900">{labelMap[m.movement_type]}</span>{' '}
                      <span className="text-slate-500">({m.branch?.name})</span>
                      <div className="text-slate-500">
                        {formatDateTimeID(m.created_at)} • oleh {m.employee?.full_name || '-'}
                        {m.notes ? ` • ${m.notes}` : ''}
                      </div>
                    </div>
                    <div className="text-right tabular-nums">
                      <div className={`font-bold ${isPlus ? 'text-emerald-700' : 'text-red-600'}`}>
                        {isPlus ? '+' : ''}{formatIDR(m.amount_delta)}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Saldo: {formatIDR(m.balance_after)}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Price Change History */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-900">
            <History className="h-4 w-4 text-blue-600" /> Riwayat Perubahan Harga Jual
          </h3>
          <div className="divide-y divide-slate-100 text-xs">
            {history.map((h) => (
              <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div>
                  <span className="font-bold text-slate-900">{h.product?.name}</span> ({h.branch?.name})
                  <div className="text-slate-500">
                    {formatDateTimeID(h.changed_at)} • oleh {h.changer?.full_name}
                    {h.reason ? ` • Alasan: ${h.reason}` : ''}
                  </div>
                </div>
                <div className="font-bold tabular-nums">
                  <span className="text-slate-400 line-through">{formatIDR(h.old_price ?? 0)}</span> →{' '}
                  <span className="text-emerald-700">{formatIDR(h.new_price)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {editTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">
              Atur Harga Jual — {editTarget.name}
            </h3>
            <p className="text-xs text-slate-500">
              Cabang: <strong>{editTarget.branch?.name}</strong> • Modal Rata-rata:{' '}
              <strong>{formatIDR(editTarget.inventory_balances?.[0]?.avg_cost_base ?? 0)}</strong>
            </p>
            <CurrencyInput label="Harga Jual Baru" value={newPrice} onChange={setNewPrice} required />
            <div className="space-y-1">
              <label className="block text-sm font-medium text-slate-700">Alasan Perubahan (Opsional)</label>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Contoh: Penyesuaian harga supplier"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={saving || !isOnline}
                onClick={handleSavePrice}
                className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {saving ? 'Menyimpan...' : 'Simpan Harga'}
              </button>
            </div>
          </div>
        </div>
      )}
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
    </AdminLayout>
  );
}
