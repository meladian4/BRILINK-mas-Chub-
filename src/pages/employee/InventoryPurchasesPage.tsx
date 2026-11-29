import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { PackagePlus, Wallet } from 'lucide-react';
import { EmployeeLayout } from '../../components/EmployeeLayout';
import { CurrencyInput } from '../../components/CurrencyInput';
import { AlertBanner } from '../../components/AlertBanner';
import { ShiftGateBanner } from '../../components/ShiftGateBanner';
import { useShiftGate } from '../../hooks/useShiftGate';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useOnline } from '../../contexts/OnlineContext';
import { formatIDR, jakartaTodayISO, createIdempotencyKey } from '../../lib/format';
import { calculateWeightedAverageCost } from '../../lib/finance';
import type { ProductWithDetails } from '../../types/database';

export function InventoryPurchasesPage() {
  const { profile } = useAuth();
  const { isOnline } = useOnline();
  const gate = useShiftGate();

  const [products, setProducts] = useState<ProductWithDetails[]>([]);
  const [selectedProductId, setSelectedProductId] = useState('');
  const [unitId, setUnitId] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [unitPrice, setUnitPrice] = useState(0);
  const [supplierName, setSupplierName] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(jakartaTodayISO());
  const [paymentSource, setPaymentSource] = useState<'CASH' | 'NON_CASH'>('CASH');
  const [notes, setNotes] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => createIdempotencyKey('pur'));
  const [submitting, setSubmitting] = useState(false);
  const [storeDrawerBalance, setStoreDrawerBalance] = useState(0);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  const loadProducts = useCallback(async () => {
    if (!profile?.branch_id) return;
    const [{ data }, { data: drawerRow }] = await Promise.all([
      supabase
        .from('products')
        .select(
          '*, base_unit:product_units!products_base_unit_id_fkey(id, code, name), purchase_unit:product_units!products_purchase_unit_id_fkey(id, code, name), inventory_balances(stock_base, avg_cost_base, total_value), product_unit_conversions(from_unit_id, to_base_multiplier)'
        )
        .eq('branch_id', profile.branch_id)
        .eq('is_active', true)
        .order('name', { ascending: true }),
      supabase
        .from('store_drawers')
        .select('balance')
        .eq('branch_id', profile.branch_id)
        .maybeSingle(),
    ]);

    const list = (data as ProductWithDetails[]) || [];
    setProducts(list);
    setStoreDrawerBalance(Number(drawerRow?.balance ?? 0));
    if (list.length > 0 && !selectedProductId) {
      setSelectedProductId(list[0].id);
      setUnitId(list[0].purchase_unit_id);
    }
  }, [profile?.branch_id, selectedProductId]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  const selectedProduct = products.find((p) => p.id === selectedProductId);

  const unitOptions = useMemo(() => {
    if (!selectedProduct) return [];
    const map = new Map<string, { id: string; name: string; multiplier: number }>();
    if (selectedProduct.base_unit) {
      map.set(selectedProduct.base_unit.id, {
        id: selectedProduct.base_unit.id,
        name: selectedProduct.base_unit.name,
        multiplier: 1,
      });
    }
    if (selectedProduct.purchase_unit) {
      const conv = selectedProduct.product_unit_conversions?.find(
        (c) => c.from_unit_id === selectedProduct.purchase_unit?.id
      );
      map.set(selectedProduct.purchase_unit.id, {
        id: selectedProduct.purchase_unit.id,
        name: selectedProduct.purchase_unit.name,
        multiplier: conv?.to_base_multiplier ?? 1,
      });
    }
    return Array.from(map.values());
  }, [selectedProduct]);

  const activeMult = unitOptions.find((u) => u.id === unitId)?.multiplier ?? 1;
  const qtyBase = Math.max(1, quantity) * activeMult;
  const subtotal = Math.max(1, quantity) * unitPrice;

  const wacPreview = useMemo(() => {
    if (!selectedProduct || quantity <= 0) return null;
    const bal = selectedProduct.inventory_balances?.[0];
    return calculateWeightedAverageCost({
      existingStockBase: bal?.stock_base ?? 0,
      existingAvgCostBase: bal?.avg_cost_base ?? 0,
      addedQtyBase: qtyBase,
      purchaseSubtotal: subtotal,
    });
  }, [selectedProduct, quantity, qtyBase, subtotal]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline || !selectedProduct || quantity <= 0 || unitPrice <= 0) {
      setFeedback({ type: 'error', msg: 'Lengkapi produk, jumlah beli, dan harga beli.' });
      return;
    }

    setSubmitting(true);
    setFeedback(null);

    const { error } = await supabase.rpc('rpc_record_inventory_purchase', {
      p_supplier_name: supplierName.trim(),
      p_purchase_date: purchaseDate,
      p_payment_source: paymentSource,
      p_notes: notes.trim(),
      p_items: [
        {
          product_id: selectedProduct.id,
          unit_id: unitId || selectedProduct.purchase_unit_id,
          quantity,
          unit_price: unitPrice,
        },
      ],
      p_idempotency_key: idempotencyKey,
    });

    if (error) {
      setFeedback({ type: 'error', msg: error.message });
    } else {
      setFeedback({
        type: 'success',
        msg: `Pembelian stok ${selectedProduct.name} (+${qtyBase} ${selectedProduct.base_unit?.name}) berhasil dicatat sebagai aset persediaan!`,
      });
      setQuantity(1);
      setUnitPrice(0);
      setSupplierName('');
      setNotes('');
      setIdempotencyKey(createIdempotencyKey('pur'));
      await loadProducts();
    }
    setSubmitting(false);
  };

  return (
    <EmployeeLayout title="Pembelian Stok Cabang">
      <div className="space-y-4">
        <ShiftGateBanner gate={gate} />

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <Wallet className="h-5 w-5 text-emerald-700" />
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-emerald-900">
                Saldo Laci Modal Toko
              </div>
              <div className="text-[11px] text-emerald-800/80">
                Pengisian modal laci hanya dapat dilakukan oleh Super Admin.
              </div>
            </div>
          </div>
          <div className="text-lg font-extrabold tabular-nums text-emerald-800">
            {formatIDR(storeDrawerBalance)}
          </div>
        </div>

        <AlertBanner
          type="info"
          message="Pembelian stok dicatat sebagai aset persediaan (bukan biaya operasional langsung). Harga pokok dihitung otomatis dengan metode Moving Weighted Average Cost."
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
            <PackagePlus className="h-5 w-5 text-indigo-600" /> Catat Kulakan / Pembelian Stok
          </div>

          <div className="space-y-1">
            <label className="block text-sm font-medium text-slate-700">Pilih Produk *</label>
            <select
              value={selectedProductId}
              onChange={(e) => {
                const pid = e.target.value;
                setSelectedProductId(pid);
                const found = products.find((p) => p.id === pid);
                if (found) setUnitId(found.purchase_unit_id);
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-medium"
            >
              {products.length === 0 && <option value="">Belum ada produk (buat di Manajemen Stok)</option>}
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} (Stok: {p.inventory_balances?.[0]?.stock_base ?? 0} {p.base_unit?.name})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="block text-sm font-medium text-slate-700">Satuan Beli</label>
              <select
                value={unitId}
                onChange={(e) => setUnitId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
              >
                {unitOptions.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} (×{u.multiplier})
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="block text-sm font-medium text-slate-700">Jumlah Beli</label>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                placeholder="0"
                value={quantity === 0 ? '' : quantity}
                onChange={(e) =>
                  setQuantity(e.target.value === '' ? 0 : Math.max(0, Math.floor(Number(e.target.value) || 0)))
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-semibold"
              />
            </div>
          </div>

          <CurrencyInput
            label={`Harga Beli per ${unitOptions.find((u) => u.id === unitId)?.name || 'Satuan'}`}
            value={unitPrice}
            onChange={setUnitPrice}
            required
          />

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="block text-sm font-medium text-slate-700">Tanggal Beli</label>
              <input
                type="date"
                value={purchaseDate}
                onChange={(e) => setPurchaseDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-sm font-medium text-slate-700">Sumber Dana</label>
              <select
                value={paymentSource}
                onChange={(e) => setPaymentSource(e.target.value as 'CASH' | 'NON_CASH')}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
              >
                <option value="CASH">Ambil dari Laci Toko (Potong Saldo Laci)</option>
                <option value="NON_CASH">Tanpa Potong Laci (Transfer / Modal Luar)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="block text-sm font-medium text-slate-700">Supplier (Opsional)</label>
              <input
                type="text"
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
                placeholder="Nama toko / agen"
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-sm font-medium text-slate-700">Catatan (Opsional)</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Catatan pembelian"
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
              />
            </div>
          </div>

          {wacPreview && selectedProduct && (
            <div className="rounded-xl border border-[#2563EB]/20 bg-[#F3F6FA] p-4 text-sm">
              <div className="mb-2 text-xs font-bold uppercase text-[#102A56]">
                Simulasi Weighted Average Cost
              </div>
              <div className="grid grid-cols-2 gap-y-1.5">
                <span className="text-slate-600">Total Pembelian</span>
                <span className="text-right text-base font-extrabold tabular-nums text-[#102A56]">{formatIDR(subtotal)}</span>
                <span className="text-slate-600">Penambahan Stok</span>
                <span className="text-right font-semibold tabular-nums text-[#102A56]">
                  +{qtyBase} {selectedProduct.base_unit?.name} (Total: {wacPreview.newStockBase})
                </span>
                <span className="text-slate-600">Modal Rata-rata Baru / {selectedProduct.base_unit?.name}</span>
                <span className="text-right text-base font-extrabold tabular-nums text-[#2563EB]">
                  {formatIDR(wacPreview.newAvgCostBase)}
                </span>
              </div>
            </div>
          )}

          {paymentSource === 'CASH' && subtotal > storeDrawerBalance && (
            <AlertBanner
              type="error"
              message={`Saldo Laci Toko tidak mencukupi (tersedia ${formatIDR(storeDrawerBalance)}, dibutuhkan ${formatIDR(subtotal)}). Pilih "Tanpa Potong Laci" atau hubungi Super Admin untuk isi modal.`}
            />
          )}

          <button
            type="submit"
            disabled={
              submitting ||
              !isOnline ||
              !selectedProduct ||
              !gate.canTransact ||
              (paymentSource === 'CASH' && subtotal > storeDrawerBalance)
            }
            className="w-full rounded-xl bg-[#2563EB] py-3.5 text-base font-bold text-white transition hover:bg-[#1D4ED8] disabled:opacity-50"
          >
            {submitting ? 'Menyimpan...' : 'Simpan Pembelian Stok'}
          </button>
        </form>
      </div>
    </EmployeeLayout>
  );
}
