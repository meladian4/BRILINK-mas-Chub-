import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { PackagePlus, Wallet, History, RotateCcw, Search, X } from 'lucide-react';
import { EmployeeLayout } from '../../components/EmployeeLayout';
import { CurrencyInput } from '../../components/CurrencyInput';
import { AlertBanner } from '../../components/AlertBanner';
import { ShiftGateBanner } from '../../components/ShiftGateBanner';
import { useShiftGate } from '../../hooks/useShiftGate';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useOnline } from '../../contexts/OnlineContext';
import { formatIDR, formatDateTimeID, jakartaTodayISO, createIdempotencyKey } from '../../lib/format';
import { calculateWeightedAverageCost } from '../../lib/finance';
import type { ProductWithDetails } from '../../types/database';

interface PurchaseHistoryRow {
  id: string;
  supplier_name: string;
  purchase_date: string;
  payment_source: 'CASH' | 'NON_CASH';
  total_amount: number;
  notes: string;
  status?: 'SUCCESS' | 'REVERSED';
  reversal_reason?: string | null;
  created_at: string;
  employee?: { full_name: string } | null;
  items?: Array<{
    quantity: number;
    unit_price: number;
    subtotal: number;
    product?: { name: string } | null;
    unit?: { name: string } | null;
  }>;
}

export function InventoryPurchasesPage() {
  const { profile } = useAuth();
  const { isOnline } = useOnline();
  const gate = useShiftGate();

  const [products, setProducts] = useState<ProductWithDetails[]>([]);
  const [productSearch, setProductSearch] = useState('');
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
  const [activeTab, setActiveTab] = useState<'form' | 'history'>('form');
  const [purchaseHistory, setPurchaseHistory] = useState<PurchaseHistoryRow[]>([]);
  const [purPage, setPurPage] = useState(0);
  const [purPageSize, setPurPageSize] = useState<number>(25);
  const [purTotalCount, setPurTotalCount] = useState(0);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [reverseTarget, setReverseTarget] = useState<PurchaseHistoryRow | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [reversing, setReversing] = useState(false);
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

  const loadHistory = useCallback(async () => {
    if (!profile?.branch_id) return;
    setLoadingHistory(true);
    const from = purPage * purPageSize;
    const to = from + purPageSize - 1;
    const { data: purData, count } = await supabase
      .from('inventory_purchases')
      .select(
        'id, supplier_name, purchase_date, payment_source, total_amount, notes, status, reversal_reason, created_at, employee:user_profiles(full_name)',
        { count: 'exact' }
      )
      .eq('branch_id', profile.branch_id)
      .order('created_at', { ascending: false })
      .range(from, to);

    setPurTotalCount(count ?? 0);
    const basePurchases = (purData as unknown as PurchaseHistoryRow[]) || [];
    const purIds = basePurchases.map((p) => p.id).filter(Boolean);
    if (purIds.length > 0) {
      const { data: itemRows } = await supabase
        .from('inventory_purchase_items')
        .select('purchase_id, quantity, unit_price, subtotal, product:products(name), unit:product_units(name)')
        .in('purchase_id', purIds);
      const itemsByPur = new Map<string, PurchaseHistoryRow['items']>();
      for (const row of (itemRows as unknown as Array<{
        purchase_id: string;
        quantity: number;
        unit_price: number;
        subtotal: number;
        product?: { name: string } | null;
        unit?: { name: string } | null;
      }>) || []) {
        const arr = itemsByPur.get(row.purchase_id) || [];
        arr.push({
          quantity: row.quantity,
          unit_price: row.unit_price,
          subtotal: row.subtotal,
          product: row.product ?? null,
          unit: row.unit ?? null,
        });
        itemsByPur.set(row.purchase_id, arr);
      }
      setPurchaseHistory(
        basePurchases.map((p) => ({
          ...p,
          items: itemsByPur.get(p.id) || [],
        }))
      );
    } else {
      setPurchaseHistory([]);
    }
    setLoadingHistory(false);
  }, [profile?.branch_id, purPage, purPageSize]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  useEffect(() => {
    if (activeTab === 'history') {
      loadHistory();
    }
  }, [activeTab, loadHistory]);

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return products;
    return products.filter((p) => p.name.toLowerCase().includes(q));
  }, [products, productSearch]);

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

  const handleReversePurchase = async () => {
    if (!reverseTarget || !isOnline || !reverseReason.trim()) return;
    setReversing(true);
    setFeedback(null);
    const { error } = await supabase.rpc('rpc_reverse_inventory_purchase', {
      p_purchase_id: reverseTarget.id,
      p_reason: reverseReason.trim(),
    });
    if (error) {
      setFeedback({ type: 'error', msg: error.message });
    } else {
      setFeedback({
        type: 'success',
        msg:
          reverseTarget.payment_source === 'CASH'
            ? `Kulakan stok sebesar ${formatIDR(reverseTarget.total_amount)} berhasil dikembalikan ke Laci Modal Toko & stok barang dikurangi kembali.`
            : `Kulakan stok sebesar ${formatIDR(reverseTarget.total_amount)} berhasil dibatalkan & stok barang dikurangi kembali.`,
      });
      setReverseTarget(null);
      setReverseReason('');
      await Promise.all([loadProducts(), loadHistory()]);
    }
    setReversing(false);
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

        <div className="flex gap-2 rounded-xl border border-slate-200 bg-white p-1.5 shadow-sm">
          <button
            type="button"
            onClick={() => setActiveTab('form')}
            className={`flex flex-1 items-center justify-center gap-2 rounded-lg py-2.5 text-sm font-bold transition ${
              activeTab === 'form' ? 'bg-[#102A56] text-white shadow-sm' : 'text-slate-600 hover:bg-slate-50'
            }`}
          >
            <PackagePlus className="h-4 w-4" />
            Catat Kulakan
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('history');
              setPurPage(0);
            }}
            className={`flex flex-1 items-center justify-center gap-2 rounded-lg py-2.5 text-sm font-bold transition ${
              activeTab === 'history' ? 'bg-[#102A56] text-white shadow-sm' : 'text-slate-600 hover:bg-slate-50'
            }`}
          >
            <History className="h-4 w-4" />
            Riwayat Kulakan
          </button>
        </div>

        {activeTab === 'form' && (
        <form
          onSubmit={handleSubmit}
          className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
        >
          <div className="flex items-center gap-2 text-base font-bold text-slate-900">
            <PackagePlus className="h-5 w-5 text-indigo-600" /> Catat Kulakan / Pembelian Stok
          </div>

          <div className="space-y-1">
            <label className="block text-sm font-medium text-slate-700">Pilih Produk *</label>
            <div className="overflow-hidden rounded-lg border border-slate-300 bg-white focus-within:border-blue-500 focus-within:ring-1 focus-within:ring-blue-500">
              <div className="relative border-b border-slate-200 bg-slate-50/70">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={productSearch}
                  onChange={(e) => {
                    const val = e.target.value;
                    setProductSearch(val);
                    const q = val.trim().toLowerCase();
                    const matches = q
                      ? products.filter((p) => p.name.toLowerCase().includes(q))
                      : products;
                    if (matches.length > 0 && !matches.some((p) => p.id === selectedProductId)) {
                      setSelectedProductId(matches[0].id);
                      setUnitId(matches[0].purchase_unit_id);
                    }
                  }}
                  placeholder="Cari nama produk..."
                  className="w-full bg-transparent py-2 pl-9 pr-8 text-sm focus:outline-none"
                />
                {productSearch && (
                  <button
                    type="button"
                    onClick={() => setProductSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    aria-label="Hapus pencarian"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
              <select
                value={selectedProductId}
                onChange={(e) => {
                  const pid = e.target.value;
                  setSelectedProductId(pid);
                  const found = products.find((p) => p.id === pid);
                  if (found) setUnitId(found.purchase_unit_id);
                }}
                className="w-full bg-white px-3 py-2.5 text-sm font-medium focus:outline-none"
              >
                {products.length === 0 && <option value="">Belum ada produk (buat di Manajemen Stok)</option>}
                {products.length > 0 && filteredProducts.length === 0 && (
                  <option value="">Tidak ada produk cocok dengan &quot;{productSearch}&quot;</option>
                )}
                {filteredProducts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} (Stok: {p.inventory_balances?.[0]?.stock_base ?? 0} {p.base_unit?.name})
                  </option>
                ))}
              </select>
            </div>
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
        )}

        {/* Riwayat Kulakan Stok Cabang */}
        {activeTab === 'history' && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-900">
            <History className="h-4 w-4 text-indigo-600" /> Riwayat Kulakan Stok Cabang
          </h3>
          {loadingHistory ? (
            <p className="text-xs text-slate-500">Memuat riwayat kulakan...</p>
          ) : purchaseHistory.length === 0 ? (
            <p className="text-xs text-slate-500">Belum ada riwayat kulakan stok di cabang ini.</p>
          ) : (
            <div className="divide-y divide-slate-100 text-xs">
              {purchaseHistory.map((p) => {
                const isReversed = p.status === 'REVERSED';
                const itemSummary =
                  p.items && p.items.length > 0
                    ? p.items
                        .map((it) => `${it.product?.name || 'Produk'} ×${it.quantity} ${it.unit?.name || ''}`.trim())
                        .join(', ')
                    : 'Kulakan Stok';
                return (
                  <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                            p.payment_source === 'CASH'
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {p.payment_source === 'CASH' ? 'Laci Toko' : 'Non-Laci'}
                        </span>
                        <span className={`font-bold ${isReversed ? 'line-through text-slate-400' : 'text-slate-900'}`}>
                          {itemSummary}
                        </span>
                      </div>
                      <div className="mt-0.5 text-slate-500">
                        {formatDateTimeID(p.created_at)} • oleh {p.employee?.full_name || '-'}
                        {p.supplier_name ? ` • ${p.supplier_name}` : ''}
                        {p.notes ? ` • ${p.notes}` : ''}
                      </div>
                      {isReversed && p.reversal_reason && (
                        <div className="mt-0.5 text-[11px] font-medium text-amber-700">
                          Dikembalikan: {p.reversal_reason}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-3 text-right tabular-nums">
                      <div className={`font-bold ${isReversed ? 'line-through text-slate-400' : 'text-red-600'}`}>
                        {formatIDR(p.total_amount)}
                      </div>
                      {isReversed ? (
                        <span className="rounded-lg bg-slate-100 px-2 py-1 text-[10px] font-semibold text-slate-500">
                          Dikembalikan
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={!isOnline}
                          onClick={() => {
                            setReverseTarget(p);
                            setReverseReason('');
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                        >
                          <RotateCcw className="h-3 w-3" /> Kembalikan
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {purTotalCount > 0 && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-sm">
              <div className="flex items-center gap-2 text-xs text-slate-600">
                <span>Tampilkan:</span>
                <select
                  value={purPageSize}
                  onChange={(e) => {
                    setPurPageSize(Number(e.target.value));
                    setPurPage(0);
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
                  disabled={purPage === 0 || loadingHistory}
                  onClick={() => setPurPage((p) => Math.max(0, p - 1))}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-slate-50 disabled:opacity-40"
                >
                  Sebelumnya
                </button>
                <span className="text-xs text-slate-600">
                  Hal {purPage + 1} / {Math.max(1, Math.ceil(purTotalCount / purPageSize))} ({purTotalCount} data)
                </span>
                <button
                  type="button"
                  disabled={(purPage + 1) * purPageSize >= purTotalCount || loadingHistory}
                  onClick={() => setPurPage((p) => p + 1)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-slate-50 disabled:opacity-40"
                >
                  Berikutnya
                </button>
              </div>
            </div>
          )}
        </div>
        )}
      </div>

      {reverseTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">Kembalikan Kulakan Stok</h3>
            <p className="text-xs text-slate-600">
              {reverseTarget.payment_source === 'CASH' ? (
                <>
                  Saldo Laci Modal Toko akan ditambah kembali sebesar{' '}
                  <strong className="text-emerald-700">+{formatIDR(reverseTarget.total_amount)}</strong> dan stok barang
                  dari kulakan ini akan dikurangi kembali.
                </>
              ) : (
                <>
                  Kulakan Non-Laci sebesar <strong>{formatIDR(reverseTarget.total_amount)}</strong> akan dibatalkan dan
                  stok barang dari kulakan ini akan dikurangi kembali.
                </>
              )}
            </p>
            <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
              <div className="font-semibold text-slate-800">
                {reverseTarget.items && reverseTarget.items.length > 0
                  ? reverseTarget.items
                      .map((it) => `${it.product?.name || 'Produk'} ×${it.quantity} ${it.unit?.name || ''}`.trim())
                      .join(', ')
                  : 'Kulakan Stok'}
              </div>
              <div className="mt-0.5">
                {formatDateTimeID(reverseTarget.created_at)} • oleh {reverseTarget.employee?.full_name || '-'}
              </div>
            </div>
            <div className="space-y-1">
              <label className="block text-sm font-medium text-slate-700">Alasan Pengembalian *</label>
              <input
                type="text"
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
                placeholder="Contoh: Salah input nominal / jumlah beli"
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
                disabled={reversing || !isOnline || !reverseReason.trim()}
                onClick={handleReversePurchase}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {reversing ? 'Memproses...' : 'Kembalikan & Kurangi Stok'}
              </button>
            </div>
          </div>
        </div>
      )}
    </EmployeeLayout>
  );
}
