import React, { useCallback, useEffect, useState } from 'react';
import { Boxes, Plus, AlertTriangle, History, Tag, Trash2, Search, CheckSquare, X } from 'lucide-react';
import { EmployeeLayout } from '../../components/EmployeeLayout';
import { CurrencyInput } from '../../components/CurrencyInput';
import { AlertBanner } from '../../components/AlertBanner';
import { StatusBadge } from '../../components/StatusBadge';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useOnline } from '../../contexts/OnlineContext';
import { formatIDR, formatDateTimeID } from '../../lib/format';
import type {
  ProductCategory,
  ProductUnit,
  ProductWithDetails,
} from '../../types/database';

interface MovementRow {
  id: string;
  movement_type: string;
  quantity_base_delta: number;
  stock_before: number;
  stock_after: number;
  unit_cost_base: number;
  notes: string;
  created_at: string;
  product?: { name: string } | null;
  employee?: { full_name: string } | null;
}

export function InventoryManagementPage() {
  const { profile } = useAuth();
  const { isOnline } = useOnline();

  const [tab, setTab] = useState<'stock' | 'add' | 'adjust' | 'movements'>('stock');
  const [products, setProducts] = useState<ProductWithDetails[]>([]);
  const [stockSearch, setStockSearch] = useState('');
  const [stockPage, setStockPage] = useState(0);
  const [stockPageSize, setStockPageSize] = useState<number>(25);
  const [bulkMode, setBulkMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [deletingProducts, setDeletingProducts] = useState(false);
  const [movPage, setMovPage] = useState(0);
  const [movPageSize, setMovPageSize] = useState<number>(25);
  const [movTotalCount, setMovTotalCount] = useState(0);
  const [loadingMovements, setLoadingMovements] = useState(false);
  const [categories, setCategories] = useState<ProductCategory[]>([]);
  const [units, setUnits] = useState<ProductUnit[]>([]);
  const [movements, setMovements] = useState<MovementRow[]>([]);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Add Product form
  const [prodName, setProdName] = useState('');
  const [prodDesc, setProdDesc] = useState('');
  const [catId, setCatId] = useState('');
  const [baseUnitId, setBaseUnitId] = useState('');
  const [useBulkUnit, setUseBulkUnit] = useState(false);
  const [purchaseUnitId, setPurchaseUnitId] = useState('');
  const [purchaseMult, setPurchaseMult] = useState(24);
  const [initialPrice, setInitialPrice] = useState(0);
  const [initialPurchasePrice, setInitialPurchasePrice] = useState(0);
  const [minStock, setMinStock] = useState(5);

  // Price edit modal (branch self-pricing)
  const [priceTarget, setPriceTarget] = useState<ProductWithDetails | null>(null);
  const [editPrice, setEditPrice] = useState(0);
  const [editPriceReason, setEditPriceReason] = useState('');

  // Adjustment form
  const [adjSearch, setAdjSearch] = useState('');
  const [adjProductId, setAdjProductId] = useState('');
  const [adjType, setAdjType] = useState<'DAMAGE' | 'LOSS' | 'ADJUSTMENT'>('DAMAGE');
  const [adjQty, setAdjQty] = useState(1);
  const [adjNotes, setAdjNotes] = useState('');

  const loadProducts = useCallback(async () => {
    if (!profile?.branch_id) return;
    const { data } = await supabase
      .from('products')
      .select(
        '*, category:product_categories(id, name, report_group), base_unit:product_units!products_base_unit_id_fkey(id, code, name), purchase_unit:product_units!products_purchase_unit_id_fkey(id, code, name), selling_unit:product_units!products_selling_unit_id_fkey(id, code, name), inventory_balances(stock_base, avg_cost_base, total_value), product_prices(selling_price, updated_at), product_unit_conversions(from_unit_id, to_base_multiplier)'
      )
      .eq('branch_id', profile.branch_id)
      .eq('is_active', true)
      .order('name', { ascending: true });

    const list = (data as ProductWithDetails[]) || [];
    setProducts(list);
    if (list.length > 0 && !adjProductId) setAdjProductId(list[0].id);
  }, [profile?.branch_id, adjProductId]);

  const loadMovements = useCallback(async () => {
    if (!profile?.branch_id) return;
    setLoadingMovements(true);
    const from = movPage * movPageSize;
    const to = from + movPageSize - 1;
    const { data, count } = await supabase
      .from('inventory_movements')
      .select('*, product:products(name), employee:user_profiles(full_name)', { count: 'exact' })
      .eq('branch_id', profile.branch_id)
      .order('created_at', { ascending: false })
      .range(from, to);
    setMovements((data as MovementRow[]) || []);
    setMovTotalCount(count ?? 0);
    setLoadingMovements(false);
  }, [profile?.branch_id, movPage, movPageSize]);

  useEffect(() => {
    Promise.all([
      supabase.from('product_categories').select('*').eq('is_active', true).order('sort_order'),
      supabase.from('product_units').select('*').order('name'),
    ]).then(([{ data: cats }, { data: u }]) => {
      const catList = (cats as ProductCategory[]) || [];
      const unitList = (u as ProductUnit[]) || [];
      setCategories(catList);
      setUnits(unitList);
      if (catList.length > 0) setCatId(catList[0].id);
      const pcs = unitList.find((x) => x.code === 'PCS') || unitList[0];
      const dus = unitList.find((x) => x.code === 'DUS') || pcs;
      if (pcs) setBaseUnitId(pcs.id);
      if (dus) setPurchaseUnitId(dus.id);
    });
  }, []);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  useEffect(() => {
    if (tab === 'movements') loadMovements();
  }, [tab, loadMovements]);

  const handleAddProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline || !prodName.trim()) return;
    setSubmitting(true);
    setFeedback(null);
    const effectivePurchaseUnitId = useBulkUnit ? purchaseUnitId : baseUnitId;
    const effectivePurchaseMult =
      useBulkUnit && purchaseUnitId !== baseUnitId ? Math.max(1, purchaseMult) : 1;

    const { error } = await supabase.rpc('rpc_create_product', {
      p_category_id: catId,
      p_name: prodName.trim(),
      p_description: prodDesc.trim(),
      p_base_unit_id: baseUnitId,
      p_purchase_unit_id: effectivePurchaseUnitId,
      p_purchase_to_base_multiplier: effectivePurchaseMult,
      p_selling_unit_id: baseUnitId,
      p_selling_to_base_multiplier: 1,
      p_min_stock_base: Math.max(0, minStock),
      p_sku: '',
      p_selling_price: Math.max(0, initialPrice),
      p_purchase_price: Math.max(0, initialPurchasePrice),
    });

    if (error) {
      setFeedback({ type: 'error', msg: error.message });
    } else {
      setFeedback({
        type: 'success',
        msg: `Produk "${prodName.trim()}" berhasil ditambahkan untuk cabang Anda${initialPrice > 0 ? ` dengan harga jual ${formatIDR(initialPrice)}` : ''}.`,
      });
      setProdName('');
      setProdDesc('');
      setUseBulkUnit(false);
      setPurchaseMult(24);
      setInitialPrice(0);
      setInitialPurchasePrice(0);
      await loadProducts();
      setTab('stock');
    }
    setSubmitting(false);
  };

  const handleSavePrice = async () => {
    if (!priceTarget || !isOnline) return;
    setSubmitting(true);
    setFeedback(null);
    const { error } = await supabase.rpc('rpc_set_product_price', {
      p_product_id: priceTarget.id,
      p_new_price: Math.max(0, editPrice),
      p_reason: editPriceReason.trim(),
    });
    if (error) {
      setFeedback({ type: 'error', msg: error.message });
    } else {
      setFeedback({
        type: 'success',
        msg: `Harga jual "${priceTarget.name}" diperbarui menjadi ${formatIDR(editPrice)}.`,
      });
      setPriceTarget(null);
      setEditPriceReason('');
      await loadProducts();
    }
    setSubmitting(false);
  };

  const handleAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline || !adjProductId || !adjNotes.trim()) return;
    setSubmitting(true);
    setFeedback(null);
    const { error } = await supabase.rpc('rpc_record_stock_adjustment', {
      p_product_id: adjProductId,
      p_movement_type: adjType,
      p_quantity_base_delta: adjQty,
      p_notes: adjNotes.trim(),
    });
    if (error) {
      setFeedback({ type: 'error', msg: error.message });
    } else {
      setFeedback({ type: 'success', msg: 'Pergerakan stok berhasil dicatat.' });
      setAdjQty(1);
      setAdjNotes('');
      await loadProducts();
    }
    setSubmitting(false);
  };

  const handleDeactivateProducts = async (ids: string[], label: string) => {
    if (!isOnline || ids.length === 0) return;
    const confirmed = window.confirm(
      `Hapus ${label} dari daftar produk aktif?\n\nProduk akan disembunyikan dari menu Jual, Kulakan, dan Stok, sementara riwayat transaksi lama tetap aman.`
    );
    if (!confirmed) return;

    setDeletingProducts(true);
    setFeedback(null);
    const { error } = await supabase.rpc('rpc_deactivate_products', {
      p_product_ids: ids,
    });
    if (error) {
      setFeedback({ type: 'error', msg: error.message });
    } else {
      setFeedback({
        type: 'success',
        msg: `${ids.length} produk berhasil dihapus dari daftar aktif.`,
      });
      setSelectedIds(new Set());
      setBulkMode(false);
      await loadProducts();
    }
    setDeletingProducts(false);
  };

  return (
    <EmployeeLayout title="Manajemen Stok Cabang">
      <div className="space-y-4">
        <div className="grid grid-cols-4 gap-1.5 rounded-xl bg-slate-200/80 p-1 text-xs font-bold">
          {[
            { id: 'stock', label: 'Stok', icon: Boxes },
            { id: 'add', label: 'Tambah', icon: Plus },
            { id: 'adjust', label: 'Rusak/Adj', icon: AlertTriangle },
            { id: 'movements', label: 'Riwayat', icon: History },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id as typeof tab)}
                className={`flex flex-col items-center gap-1 rounded-lg py-2 ${
                  tab === t.id ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600'
                }`}
              >
                <Icon className="h-4 w-4" />
                {t.label}
              </button>
            );
          })}
        </div>

        {feedback && (
          <AlertBanner
            type={feedback.type}
            message={feedback.msg}
            onDismiss={() => setFeedback(null)}
          />
        )}

        {tab === 'stock' && (() => {
          const q = stockSearch.trim().toLowerCase();
          const filteredProducts = q
            ? products.filter(
                (p) =>
                  p.name.toLowerCase().includes(q) ||
                  (p.category?.name || '').toLowerCase().includes(q)
              )
            : products;
          const zeroStockIds = filteredProducts
            .filter((p) => (p.inventory_balances?.[0]?.stock_base ?? 0) <= 0)
            .map((p) => p.id);
          const totalStockPages = Math.max(1, Math.ceil(filteredProducts.length / stockPageSize));
          const safeStockPage = Math.min(stockPage, totalStockPages - 1);
          const pagedProducts = filteredProducts.slice(
            safeStockPage * stockPageSize,
            (safeStockPage + 1) * stockPageSize
          );

          return (
          <div className="space-y-2.5">
            {products.length > 0 && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={stockSearch}
                      onChange={(e) => {
                        setStockSearch(e.target.value);
                        setStockPage(0);
                      }}
                      placeholder="Cari produk atau kategori..."
                      className="w-full rounded-xl border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setBulkMode((prev) => !prev);
                      setSelectedIds(new Set());
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition ${
                      bulkMode
                        ? 'border-blue-600 bg-blue-50 text-blue-700'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <CheckSquare className="h-3.5 w-3.5" />
                    {bulkMode ? 'Selesai Pilih' : 'Pilih Banyak'}
                  </button>
                </div>

                {bulkMode && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50/70 px-3 py-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedIds(new Set(zeroStockIds))}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Pilih Stok 0 ({zeroStockIds.length})
                      </button>
                      {selectedIds.size > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedIds(new Set())}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-600 hover:bg-slate-50"
                        >
                          Batal Pilih
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={!isOnline || deletingProducts || selectedIds.size === 0}
                      onClick={() =>
                        handleDeactivateProducts(
                          Array.from(selectedIds),
                          `${selectedIds.size} produk terpilih`
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-3 py-1.5 font-bold text-white hover:bg-red-700 disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {deletingProducts ? 'Menghapus...' : `Hapus Terpilih (${selectedIds.size})`}
                    </button>
                  </div>
                )}
              </div>
            )}

            {filteredProducts.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white py-10 text-center text-sm text-slate-500">
                {products.length === 0
                  ? 'Belum ada produk di cabang ini. Ketuk tab "Tambah" untuk membuat produk baru.'
                  : 'Tidak ada produk yang cocok dengan pencarian.'}
              </div>
            ) : (
              pagedProducts.map((p) => {
                const bal = p.inventory_balances?.[0];
                const price = p.product_prices?.[0]?.selling_price;
                const isLow = (bal?.stock_base ?? 0) <= p.min_stock_base && p.min_stock_base > 0;
                const isChecked = selectedIds.has(p.id);
                return (
                  <div
                    key={p.id}
                    onClick={() => {
                      if (!bulkMode || (bal?.stock_base ?? 0) > 0) return;
                      setSelectedIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(p.id)) next.delete(p.id);
                        else next.add(p.id);
                        return next;
                      });
                    }}
                    className={`rounded-xl border bg-white p-4 shadow-sm ${
                      bulkMode && (bal?.stock_base ?? 0) <= 0 ? 'cursor-pointer' : ''
                    } ${isChecked ? 'border-red-400 ring-1 ring-red-300' : 'border-slate-200'}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5">
                        {bulkMode && (
                          <input
                            type="checkbox"
                            checked={isChecked}
                            disabled={(bal?.stock_base ?? 0) > 0}
                            onChange={() => {}}
                            title={(bal?.stock_base ?? 0) > 0 ? 'Stok harus 0 untuk dihapus' : undefined}
                            className="mt-1 h-4 w-4 accent-red-600 disabled:opacity-40"
                          />
                        )}
                        <div>
                          <div className="text-sm font-bold text-slate-900">{p.name}</div>
                          <div className="text-xs text-slate-500">{p.category?.name}</div>
                        </div>
                      </div>
                      {isLow && (
                        <span className="rounded-md bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">
                          Stok Menipis
                        </span>
                      )}
                    </div>
                    <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-2.5 text-xs">
                      <div>
                        <div className="text-slate-500">Stok Saat Ini</div>
                        <div className="font-bold tabular-nums text-slate-900">
                          {bal?.stock_base ?? 0} {p.base_unit?.name}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Modal Rata-rata</div>
                        <div className="font-semibold tabular-nums text-slate-700">
                          {formatIDR(bal?.avg_cost_base ?? 0)}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-slate-500">Harga Jual</div>
                        <div className={`font-bold tabular-nums ${price ? 'text-[#16A34A]' : 'text-amber-700'}`}>
                          {price ? formatIDR(price) : 'Belum diatur'}
                        </div>
                      </div>
                    </div>
                    {!bulkMode && (
                      <div className="mt-2.5 flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setPriceTarget(p);
                            setEditPrice(price ?? 0);
                            setEditPriceReason('');
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#2563EB]/25 bg-[#2563EB]/10 px-3 py-1.5 text-xs font-bold text-[#2563EB] hover:bg-[#2563EB]/20"
                        >
                          <Tag className="h-3.5 w-3.5" /> {price ? 'Ubah Harga' : 'Atur Harga'}
                        </button>
                        <button
                          type="button"
                          disabled={!isOnline || deletingProducts || (bal?.stock_base ?? 0) > 0}
                          title={(bal?.stock_base ?? 0) > 0 ? 'Kosongkan stok ke 0 terlebih dahulu untuk menghapus' : undefined}
                          onClick={() => handleDeactivateProducts([p.id], `produk "${p.name}"`)}
                          className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-bold text-red-700 hover:bg-red-100 disabled:opacity-40"
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Hapus
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {filteredProducts.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm shadow-sm">
                <div className="flex items-center gap-2 text-xs text-slate-600">
                  <span>Tampilkan:</span>
                  <select
                    value={stockPageSize}
                    onChange={(e) => {
                      setStockPageSize(Number(e.target.value));
                      setStockPage(0);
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
                    disabled={safeStockPage === 0}
                    onClick={() => setStockPage((p) => Math.max(0, p - 1))}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-slate-50 disabled:opacity-40"
                  >
                    Sebelumnya
                  </button>
                  <span className="text-xs text-slate-600">
                    Hal {safeStockPage + 1} / {totalStockPages} ({filteredProducts.length} produk)
                  </span>
                  <button
                    type="button"
                    disabled={safeStockPage + 1 >= totalStockPages}
                    onClick={() => setStockPage((p) => p + 1)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-slate-50 disabled:opacity-40"
                  >
                    Berikutnya
                  </button>
                </div>
              </div>
            )}
          </div>
          );
        })()}

        {tab === 'add' && (
          <form
            onSubmit={handleAddProduct}
            className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <h3 className="text-base font-bold text-[#102A56]">Tambah Produk Cabang Baru</h3>
            <p className="text-xs text-slate-500">
              Produk & harga jual berlaku khusus untuk cabang Anda sendiri.
            </p>

            <div className="space-y-1">
              <label className="block text-sm font-medium text-slate-700">Nama Produk *</label>
              <input
                type="text"
                required
                value={prodName}
                onChange={(e) => setProdName(e.target.value)}
                placeholder="Contoh: Teh Pucuk 350ml / Kabel Data Type-C"
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-sm font-medium text-slate-700">Kategori</label>
              <select
                value={catId}
                onChange={(e) => setCatId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-sm font-semibold text-[#102A56]">
                Satuan Jual (Eceran)
              </label>
              <select
                value={baseUnitId}
                onChange={(e) => setBaseUnitId(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-medium text-[#102A56]"
              >
                {units.map((u) => (
                  <option key={u.id} value={u.id}>{u.name}</option>
                ))}
              </select>
              <p className="text-xs text-slate-500">
                Satuan per biji saat dijual ke pelanggan (misal: Pcs / Botol).
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-[#F3F6FA] p-3.5">
              <label className="flex cursor-pointer items-center gap-2.5 text-sm font-semibold text-[#102A56]">
                <input
                  type="checkbox"
                  checked={useBulkUnit}
                  onChange={(e) => setUseBulkUnit(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-[#2563EB]"
                />
                Kulakan pakai satuan besar (Dus / Karton / Box)
              </label>

              {useBulkUnit && (
                <div className="mt-3 grid grid-cols-2 gap-3 border-t border-slate-200 pt-3">
                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-[#102A56]">
                      Satuan Kulakan
                    </label>
                    <select
                      value={purchaseUnitId}
                      onChange={(e) => setPurchaseUnitId(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm"
                    >
                      {units.map((u) => (
                        <option key={u.id} value={u.id}>{u.name}</option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-[#102A56]">
                      Isi per Satuan Besar
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={purchaseMult}
                      onChange={(e) => setPurchaseMult(Math.max(1, Number(e.target.value)))}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm font-bold tabular-nums"
                    />
                  </div>
                  <p className="col-span-2 text-xs text-slate-500">
                    Contoh: <strong>1 {units.find((u) => u.id === purchaseUnitId)?.name || 'Dus'}</strong> ={' '}
                    <strong>{purchaseMult} {units.find((u) => u.id === baseUnitId)?.name || 'Pcs'}</strong>
                  </p>
                </div>
              )}
            </div>

            <CurrencyInput
              label="Harga Beli / Kulakan (per Satuan Eceran)"
              value={initialPurchasePrice}
              onChange={setInitialPurchasePrice}
              helperText="Opsional: harga modal beli per satuan eceran (Pcs / Botol)."
            />

            <CurrencyInput
              label="Harga Jual Cabang (per Satuan Eceran)"
              value={initialPrice}
              onChange={setInitialPrice}
              helperText="Bisa langsung diisi sekarang atau diatur nanti di daftar stok."
            />

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-sm font-semibold text-[#102A56]">
                  Batas Stok Menipis
                </label>
                <input
                  type="number"
                  min={0}
                  value={minStock}
                  onChange={(e) => setMinStock(Math.max(0, Number(e.target.value)))}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold tabular-nums"
                />
                <p className="text-[11px] text-slate-500">Peringatan jika sisa ≤ angka ini</p>
              </div>
              <div className="space-y-1">
                <label className="block text-sm font-semibold text-[#102A56]">
                  Catatan (Opsional)
                </label>
                <input
                  type="text"
                  value={prodDesc}
                  onChange={(e) => setProdDesc(e.target.value)}
                  placeholder="Info tambahan"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting || !isOnline}
              className="w-full rounded-xl bg-[#2563EB] py-3.5 text-base font-extrabold text-white transition hover:bg-[#1D4ED8] disabled:opacity-50"
            >
              {submitting ? 'Menyimpan...' : 'Simpan Produk Baru'}
            </button>
          </form>
        )}

        {tab === 'adjust' && (() => {
          const aq = adjSearch.trim().toLowerCase();
          const filteredAdjProducts = aq
            ? products.filter((p) => p.name.toLowerCase().includes(aq))
            : products;
          return (
          <form
            onSubmit={handleAdjust}
            className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <h3 className="text-base font-bold text-slate-900">Catat Rusak / Hilang / Penyesuaian Stok</h3>
            <div className="space-y-1">
              <label className="block text-sm font-medium text-slate-700">Produk</label>
              <div className="overflow-hidden rounded-lg border border-slate-300 bg-white focus-within:border-blue-500 focus-within:ring-1 focus-within:ring-blue-500">
                <div className="relative border-b border-slate-200 bg-slate-50/70">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={adjSearch}
                    onChange={(e) => {
                      const val = e.target.value;
                      setAdjSearch(val);
                      const q = val.trim().toLowerCase();
                      const matches = q
                        ? products.filter((p) => p.name.toLowerCase().includes(q))
                        : products;
                      if (matches.length > 0 && !matches.some((p) => p.id === adjProductId)) {
                        setAdjProductId(matches[0].id);
                      }
                    }}
                    placeholder="Cari nama produk..."
                    className="w-full bg-transparent py-2 pl-9 pr-8 text-sm focus:outline-none"
                  />
                  {adjSearch && (
                    <button
                      type="button"
                      onClick={() => setAdjSearch('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                      aria-label="Hapus pencarian"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
                <select
                  value={adjProductId}
                  onChange={(e) => setAdjProductId(e.target.value)}
                  className="w-full bg-white px-3 py-2.5 text-sm font-medium focus:outline-none"
                >
                  {products.length === 0 && <option value="">Belum ada produk</option>}
                  {products.length > 0 && filteredAdjProducts.length === 0 && (
                    <option value="">Tidak ada produk cocok dengan &quot;{adjSearch}&quot;</option>
                  )}
                  {filteredAdjProducts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} (Stok: {p.inventory_balances?.[0]?.stock_base ?? 0} {p.base_unit?.name})
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-sm font-medium text-slate-700">Jenis</label>
                <select
                  value={adjType}
                  onChange={(e) => setAdjType(e.target.value as typeof adjType)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
                >
                  <option value="DAMAGE">Barang Rusak (Kurangi)</option>
                  <option value="LOSS">Barang Hilang (Kurangi)</option>
                  <option value="ADJUSTMENT">Penyesuaian Opname (+/-)</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="block text-sm font-medium text-slate-700">Jumlah (Satuan Dasar)</label>
                <input
                  type="number"
                  value={adjQty}
                  onChange={(e) => setAdjQty(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                />
              </div>
            </div>
            <div className="space-y-1">
              <label className="block text-sm font-medium text-slate-700">Alasan / Catatan *</label>
              <input
                type="text"
                required
                value={adjNotes}
                onChange={(e) => setAdjNotes(e.target.value)}
                placeholder="Contoh: Botol pecah saat penataan / hasil stok opname"
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={submitting || !isOnline || products.length === 0}
              className="w-full rounded-xl bg-[#F59E0B] py-3.5 text-base font-extrabold text-[#102A56] transition hover:bg-[#D97706] hover:text-white disabled:opacity-50"
            >
              {submitting ? 'Menyimpan...' : 'Simpan Pergerakan Stok'}
            </button>
          </form>
          );
        })()}

        {tab === 'movements' && (
          <div className="space-y-2.5">
            {loadingMovements ? (
              <div className="rounded-2xl border border-slate-200 bg-white py-10 text-center text-sm text-slate-500">
                Memuat riwayat pergerakan stok...
              </div>
            ) : movements.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white py-10 text-center text-sm text-slate-500">
                Belum ada riwayat pergerakan stok.
              </div>
            ) : (
              movements.map((m) => (
              <div key={m.id} className="rounded-xl border border-slate-200 bg-white p-3.5 text-sm shadow-sm">
                <div className="flex items-start justify-between">
                  <div>
                    <div className="font-bold text-slate-900">{m.product?.name}</div>
                    <div className="text-xs text-slate-500">
                      {formatDateTimeID(m.created_at)} • {m.employee?.full_name}
                    </div>
                  </div>
                  <StatusBadge status={m.movement_type} />
                </div>
                <div className="mt-2 flex justify-between text-xs text-slate-700">
                  <span>
                    Perubahan:{' '}
                    <strong className={m.quantity_base_delta >= 0 ? 'text-emerald-700' : 'text-red-700'}>
                      {m.quantity_base_delta >= 0 ? '+' : ''}
                      {m.quantity_base_delta}
                    </strong>{' '}
                    ({m.stock_before} → {m.stock_after})
                  </span>
                  <span>HPP: {formatIDR(m.unit_cost_base)}</span>
                </div>
                {m.notes && <div className="mt-1 text-xs text-slate-500">{m.notes}</div>}
              </div>
              ))
            )}

            {movTotalCount > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm shadow-sm">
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
                    disabled={movPage === 0 || loadingMovements}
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
                    disabled={(movPage + 1) * movPageSize >= movTotalCount || loadingMovements}
                    onClick={() => setMovPage((p) => p + 1)}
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

      {/* Modal Atur Harga Jual Cabang */}
      {priceTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#102A56]/50 p-4">
          <div className="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-xl">
            <h3 className="text-base font-extrabold text-[#102A56]">
              Atur Harga Jual — {priceTarget.name}
            </h3>
            <p className="text-xs text-slate-500">
              Modal Rata-rata saat ini:{' '}
              <strong className="tabular-nums text-[#102A56]">
                {formatIDR(priceTarget.inventory_balances?.[0]?.avg_cost_base ?? 0)}
              </strong>
            </p>
            <CurrencyInput
              label={`Harga Jual per ${priceTarget.selling_unit?.name || 'Satuan'}`}
              value={editPrice}
              onChange={setEditPrice}
              required
            />
            <div className="space-y-1">
              <label className="block text-sm font-semibold text-[#102A56]">
                Catatan Perubahan (Opsional)
              </label>
              <input
                type="text"
                value={editPriceReason}
                onChange={(e) => setEditPriceReason(e.target.value)}
                placeholder="Contoh: Penyesuaian harga kulakan"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPriceTarget(null)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={submitting || !isOnline}
                onClick={handleSavePrice}
                className="rounded-xl bg-[#2563EB] px-4 py-2 text-sm font-bold text-white hover:bg-[#1D4ED8] disabled:opacity-50"
              >
                {submitting ? 'Menyimpan...' : 'Simpan Harga'}
              </button>
            </div>
          </div>
        </div>
      )}
    </EmployeeLayout>
  );
}
