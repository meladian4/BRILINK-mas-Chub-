import { useCallback, useEffect, useState } from 'react';
import { ShoppingBag, Plus, Minus, Trash2, FileDown } from 'lucide-react';
import { EmployeeLayout } from '../../components/EmployeeLayout';
import { AlertBanner } from '../../components/AlertBanner';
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
import { formatIDR, formatDateTimeID, jakartaTodayISO, jakartaCurrentMonth, createIdempotencyKey } from '../../lib/format';
import { exportProductSalesShiftPDF } from '../../lib/exportReports';
import type { ProductWithDetails, ShiftReconciliation } from '../../types/database';

interface CartItem {
  product: ProductWithDetails;
  quantity: number;
  sellingPrice: number;
}

interface SaleRow {
  id: string;
  total_amount: number;
  total_gross_profit: number;
  sold_at: string;
  notes: string;
  employee?: { full_name: string } | null;
  items?: Array<{
    quantity: number;
    subtotal: number;
    product?: { name: string } | null;
  }>;
}

export function ProductSalesPage() {
  const { profile } = useAuth();
  const { isOnline } = useOnline();
  const gate = useShiftGate();

  const [products, setProducts] = useState<ProductWithDetails[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [notes, setNotes] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => createIdempotencyKey('sale'));
  const [submitting, setSubmitting] = useState(false);
  const [todaySales, setTodaySales] = useState<SaleRow[]>([]);
  const [dateFilter, setDateFilter] = useState<DateFilterState>(() => createInitialDateFilter());
  const [periodCashPurchases, setPeriodCashPurchases] = useState(0);
  const [openShiftInfo, setOpenShiftInfo] = useState<{
    id: string;
    shift_type: string;
    opened_at: string;
    employee?: { full_name: string } | null;
  } | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  const loadData = useCallback(async () => {
    if (!profile?.branch_id) return;
    const { startDate, endDate } = resolveDateRange(dateFilter);
    const [{ data: prods }, { data: sales }, { data: purchases }, { data: openShiftRow }] = await Promise.all([
      supabase
        .from('products')
        .select(
          '*, category:product_categories(id, name, report_group), base_unit:product_units!products_base_unit_id_fkey(id, code, name), selling_unit:product_units!products_selling_unit_id_fkey(id, code, name), inventory_balances(stock_base, avg_cost_base, total_value), product_prices(selling_price, updated_at)'
        )
        .eq('branch_id', profile.branch_id)
        .eq('is_active', true)
        .order('name', { ascending: true }),
      supabase
        .from('sales')
        .select(
          'id, total_amount, total_gross_profit, sold_at, notes, employee:user_profiles(full_name), items:sale_items(quantity, subtotal, product:products(name))'
        )
        .eq('branch_id', profile.branch_id)
        .gte('sale_date', startDate)
        .lte('sale_date', endDate)
        .order('sold_at', { ascending: false }),
      supabase
        .from('inventory_purchases')
        .select('total_amount')
        .eq('branch_id', profile.branch_id)
        .eq('payment_source', 'CASH')
        .gte('purchase_date', startDate)
        .lte('purchase_date', endDate),
      supabase
        .from('shifts')
        .select('id, shift_type, opened_at, employee:user_profiles(full_name)')
        .eq('branch_id', profile.branch_id)
        .eq('status', 'OPEN')
        .order('opened_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);
    setProducts((prods as ProductWithDetails[]) || []);
    setTodaySales((sales as unknown as SaleRow[]) || []);
    const cashSum = ((purchases as Array<{ total_amount: number }>) || []).reduce(
      (sum, p) => sum + Number(p.total_amount || 0),
      0
    );
    setPeriodCashPurchases(cashSum);
    if (openShiftRow?.id) {
      setOpenShiftInfo(openShiftRow as unknown as {
        id: string;
        shift_type: string;
        opened_at: string;
        employee?: { full_name: string } | null;
      });
    } else {
      setOpenShiftInfo(null);
    }
  }, [profile?.branch_id, dateFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const addToCart = (product: ProductWithDetails) => {
    const price = product.product_prices?.[0]?.selling_price;
    if (!price || price <= 0) return;
    setCart((prev) => {
      const existing = prev.find((c) => c.product.id === product.id);
      if (existing) {
        return prev.map((c) =>
          c.product.id === product.id ? { ...c, quantity: c.quantity + 1 } : c
        );
      }
      return [...prev, { product, quantity: 1, sellingPrice: price }];
    });
  };

  const updateQty = (productId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) =>
          c.product.id === productId ? { ...c, quantity: c.quantity + delta } : c
        )
        .filter((c) => c.quantity > 0)
    );
  };

  const cartTotal = cart.reduce((sum, c) => sum + c.quantity * c.sellingPrice, 0);

  const handleCheckout = async () => {
    if (!isOnline || cart.length === 0) return;
    setSubmitting(true);
    setFeedback(null);

    const { error } = await supabase.rpc('rpc_create_sale', {
      p_items: cart.map((c) => ({
        product_id: c.product.id,
        unit_id: c.product.selling_unit_id,
        quantity: c.quantity,
      })),
      p_notes: notes.trim(),
      p_idempotency_key: idempotencyKey,
    });

    if (error) {
      setFeedback({ type: 'error', msg: error.message });
    } else {
      setFeedback({
        type: 'success',
        msg: `Penjualan berhasil dicatat (${formatIDR(cartTotal)}). Stok otomatis berkurang.`,
      });
      setCart([]);
      setNotes('');
      setIdempotencyKey(createIdempotencyKey('sale'));
      await loadData();
    }
    setSubmitting(false);
  };

  const rangeInfo = resolveDateRange(dateFilter);
  const periodTotalSales = todaySales.reduce((sum, s) => sum + Number(s.total_amount || 0), 0);
  const periodGrossProfit = todaySales.reduce((sum, s) => sum + Number(s.total_gross_profit || 0), 0);

  const handleExportSalesShiftPDF = () => {
    if (!profile?.branch_id) return;
    setExportingPdf(true);

    const saleRows: [string, string, string, string, string][] = todaySales.map((s) => {
      const itemText =
        s.items && s.items.length > 0
          ? s.items.map((it) => `${it.product?.name || 'Produk'} x${it.quantity}`).join(', ')
          : s.notes || 'Penjualan Produk';
      return [
        formatDateTimeID(s.sold_at),
        s.employee?.full_name || '-',
        itemText,
        formatIDR(s.total_amount),
        formatIDR(s.total_gross_profit),
      ];
    });

    exportProductSalesShiftPDF({
      branchName: profile.branch?.name || 'Outlet BRILink',
      shiftLabel: rangeInfo.label,
      employeeName: openShiftInfo?.employee?.full_name || profile.full_name || 'Admin',
      openedAt: openShiftInfo ? formatDateTimeID(openShiftInfo.opened_at) : rangeInfo.startDate,
      printedAt: formatDateTimeID(new Date().toISOString()),
      totalSales: formatIDR(periodTotalSales),
      totalGrossProfit: formatIDR(periodGrossProfit),
      totalCashPurchases: formatIDR(periodCashPurchases),
      saleRows,
      filename: `laporan-penjualan-produk-${rangeInfo.startDate}-sd-${rangeInfo.endDate}`,
    });
    setExportingPdf(false);
  };

  return (
    <EmployeeLayout title="Penjualan Produk">
      <div className="space-y-5">
        <ShiftGateBanner gate={gate} />
        <div className="space-y-2 rounded-xl border border-emerald-200/80 bg-emerald-50/50 p-3.5 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-900">
                Ringkasan Toko (Minuman & Aksesoris)
              </span>
              <div className="text-[11px] font-medium text-emerald-800/80">
                Periode: {rangeInfo.label}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                Terpisah dari BRILink
              </span>
              <button
                type="button"
                disabled={exportingPdf}
                onClick={handleExportSalesShiftPDF}
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-600 bg-white px-2.5 py-1 text-[11px] font-bold text-emerald-700 transition hover:bg-emerald-50 disabled:opacity-50"
              >
                <FileDown className="h-3.5 w-3.5" />
                {exportingPdf ? 'Menyiapkan...' : 'Cetak PDF'}
              </button>
            </div>
          </div>
          <DateRangeFilter value={dateFilter} onChange={setDateFilter} compact />
          <div className="flex justify-between text-xs pt-1">
            <span className="text-slate-600">Penjualan Produk (Minuman/Aksesoris)</span>
            <span className="font-semibold tabular-nums text-emerald-700">
              {formatIDR(periodTotalSales)}
            </span>
          </div>
          <div className="flex justify-between text-xs">
            <span className="text-slate-600">Laba Kotor Toko ({rangeInfo.label})</span>
            <span className="font-bold tabular-nums text-emerald-700">
              {formatIDR(periodGrossProfit)}
            </span>
          </div>
          <div className="flex justify-between text-xs">
            <span className="text-slate-600">Pembelian Stok Toko (Tunai)</span>
            <span className="font-semibold tabular-nums text-slate-700">
              {formatIDR(periodCashPurchases)}
            </span>
          </div>
        </div>
        {feedback && (
          <AlertBanner
            type={feedback.type}
            message={feedback.msg}
            onDismiss={() => setFeedback(null)}
          />
        )}

        {/* Product Grid */}
        <div className="space-y-2.5">
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500">
            Pilih Produk Cabang
          </h2>
          {products.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white py-8 text-center text-sm text-slate-500">
              Belum ada produk di cabang ini.
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5">
              {products.map((p) => {
                const stock = p.inventory_balances?.[0]?.stock_base ?? 0;
                const price = p.product_prices?.[0]?.selling_price ?? 0;
                const canSell = price > 0 && stock > 0;
                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={!canSell}
                    onClick={() => addToCart(p)}
                    className={`flex flex-col justify-between rounded-xl border p-3.5 text-left transition ${
                      canSell
                        ? 'border-slate-200 bg-white shadow-sm active:scale-[0.98] active:bg-emerald-50'
                        : 'border-slate-200 bg-slate-100 opacity-65'
                    }`}
                  >
                    <div>
                      <div className="text-sm font-bold text-slate-900">{p.name}</div>
                      <div className="text-xs text-slate-500">{p.category?.name}</div>
                    </div>
                    <div className="mt-3 flex items-end justify-between">
                      <span className={`text-sm font-bold tabular-nums ${price > 0 ? 'text-emerald-700' : 'text-amber-700'}`}>
                        {price > 0 ? formatIDR(price) : 'Harga belum diatur'}
                      </span>
                      <span className="text-xs font-medium text-slate-600">Stok: {stock}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Cart */}
        {cart.length > 0 && (
          <div className="space-y-3 rounded-2xl border border-emerald-300 bg-white p-5 shadow-sm">
            <div className="flex items-center gap-2 text-base font-bold text-slate-900">
              <ShoppingBag className="h-5 w-5 text-emerald-600" /> Keranjang Penjualan
            </div>
            <div className="divide-y divide-slate-100">
              {cart.map((c) => (
                <div key={c.product.id} className="flex items-center justify-between py-2.5 text-sm">
                  <div>
                    <div className="font-semibold text-slate-900">{c.product.name}</div>
                    <div className="text-xs text-slate-500">
                      {formatIDR(c.sellingPrice)} × {c.quantity} ={' '}
                      <strong>{formatIDR(c.sellingPrice * c.quantity)}</strong>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => updateQty(c.product.id, -1)}
                      className="rounded-lg border border-slate-300 p-1.5"
                    >
                      {c.quantity === 1 ? <Trash2 className="h-4 w-4 text-red-600" /> : <Minus className="h-4 w-4" />}
                    </button>
                    <span className="w-6 text-center font-bold tabular-nums">{c.quantity}</span>
                    <button
                      type="button"
                      onClick={() => updateQty(c.product.id, 1)}
                      className="rounded-lg border border-slate-300 p-1.5"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Catatan penjualan (opsional)"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />

            <div className="flex items-center justify-between rounded-xl border border-[#16A34A]/25 bg-[#16A34A]/10 px-4 py-3.5">
              <span className="font-bold text-[#102A56]">TOTAL BAYAR</span>
              <span className="text-2xl font-extrabold tabular-nums text-[#16A34A]">
                {formatIDR(cartTotal)}
              </span>
            </div>

            <button
              type="button"
              disabled={submitting || !isOnline || !gate.canTransact}
              onClick={handleCheckout}
              className="w-full rounded-xl bg-[#16A34A] py-4 text-base font-extrabold text-white transition hover:bg-[#15803D] disabled:opacity-50"
            >
              {submitting ? 'Memproses Penjualan...' : 'Simpan Penjualan'}
            </button>
          </div>
        )}

        {/* Sales History by Date / Month / Custom */}
        {(() => {
          const range = resolveDateRange(dateFilter);
          const periodTotal = todaySales.reduce((sum, s) => sum + Number(s.total_amount || 0), 0);
          const periodProfit = todaySales.reduce((sum, s) => sum + Number(s.total_gross_profit || 0), 0);
          return (
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Penjualan — {range.label}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {todaySales.length} transaksi • Omzet:{' '}
                    <strong className="text-[#102A56]">{formatIDR(periodTotal)}</strong> • Laba Kotor:{' '}
                    <strong className="text-emerald-700">{formatIDR(periodProfit)}</strong>
                  </p>
                </div>
              </div>
              {todaySales.length === 0 ? (
                <p className="text-sm text-slate-500">
                  Belum ada penjualan produk pada periode {range.label}.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 text-sm">
                  {todaySales.map((s) => (
                    <div key={s.id} className="flex items-start justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <div className="font-semibold tabular-nums text-slate-900">
                          {formatIDR(s.total_amount)}
                        </div>
                        {s.items && s.items.length > 0 && (
                          <div className="mt-0.5 text-xs font-medium text-slate-700">
                            {s.items.map((it) => `${it.product?.name || 'Produk'} ×${it.quantity}`).join(', ')}
                          </div>
                        )}
                        <div className="text-xs text-slate-500">
                          {formatDateTimeID(s.sold_at)} • {s.employee?.full_name}
                          {s.notes ? ` • ${s.notes}` : ''}
                        </div>
                      </div>
                      <span className="shrink-0 text-xs font-semibold text-emerald-700">
                        Laba Kotor: {formatIDR(s.total_gross_profit)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })()}
      </div>
    </EmployeeLayout>
  );
}
