import { useCallback, useEffect, useState } from 'react';
import { Tag, History } from 'lucide-react';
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

    if (branchId !== 'ALL') {
      pq = pq.eq('branch_id', branchId);
      hq = hq.eq('branch_id', branchId);
    }

    const [{ data: p }, { data: h }] = await Promise.all([pq, hq]);
    setProducts((p as ProductWithDetails[]) || []);
    setHistory((h as unknown as PriceHistoryRow[]) || []);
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
    </AdminLayout>
  );
}
