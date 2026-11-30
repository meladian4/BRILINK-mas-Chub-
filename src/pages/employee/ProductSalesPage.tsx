import { useCallback, useEffect, useState } from 'react';
import { ShoppingBag, Plus, Minus, Trash2, FileDown, RotateCcw, Wallet, ArrowUpRight, History, Search, Smartphone } from 'lucide-react';
import { EmployeeLayout } from '../../components/EmployeeLayout';
import { AlertBanner } from '../../components/AlertBanner';
import { CurrencyInput } from '../../components/CurrencyInput';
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
  status?: 'SUCCESS' | 'REVERSED';
  reversal_reason?: string | null;
  reversed_at?: string | null;
  employee?: { full_name: string } | null;
  items?: Array<{
    quantity: number;
    subtotal: number;
    product?: { name: string } | null;
  }>;
}

interface DigitalSaleRow {
  id: string;
  product_name: string;
  cost_price: number;
  selling_price: number;
  gross_profit: number;
  notes: string;
  status: 'SUCCESS' | 'REVERSED';
  reversal_reason?: string | null;
  sold_at: string;
  employee?: { full_name: string } | null;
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
  const [storeDrawerBalance, setStoreDrawerBalance] = useState(0);
  const [reversalTarget, setReversalTarget] = useState<SaleRow | null>(null);
  const [reversalReason, setReversalReason] = useState('');
  const [reversing, setReversing] = useState(false);
  const [depositOpen, setDepositOpen] = useState(false);
  const [depositAmount, setDepositAmount] = useState(0);
  const [depositNotes, setDepositNotes] = useState('');
  const [depositing, setDepositing] = useState(false);
  const [activeTab, setActiveTab] = useState<'catalog' | 'digital' | 'history'>('catalog');
  const [productSearch, setProductSearch] = useState('');
  const [salesPage, setSalesPage] = useState(0);
  const [salesPageSize, setSalesPageSize] = useState<number>(25);
  const [digitalWalletBalance, setDigitalWalletBalance] = useState(0);
  const [digitalSales, setDigitalSales] = useState<DigitalSaleRow[]>([]);
  const [topupOpen, setTopupOpen] = useState(false);
  const [topupAmount, setTopupAmount] = useState(0);
  const [topupNotes, setTopupNotes] = useState('');
  const [toppingUp, setToppingUp] = useState(false);
  const [digProductName, setDigProductName] = useState('');
  const [digCostPrice, setDigCostPrice] = useState(0);
  const [digSellingPrice, setDigSellingPrice] = useState(0);
  const [digNotes, setDigNotes] = useState('');
  const [digIdempotencyKey, setDigIdempotencyKey] = useState(() => createIdempotencyKey('dsale'));
  const [digSubmitting, setDigSubmitting] = useState(false);
  const [digReversalTarget, setDigReversalTarget] = useState<DigitalSaleRow | null>(null);
  const [digReversalReason, setDigReversalReason] = useState('');
  const [digReversing, setDigReversing] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  const loadData = useCallback(async () => {
    if (!profile?.branch_id) return;
    const { startDate, endDate } = resolveDateRange(dateFilter);
    const [{ data: prods }, { data: sales }, { data: purchases }, { data: openShiftRow }, { data: drawerRow }, { data: digSales }] = await Promise.all([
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
          'id, total_amount, total_gross_profit, sold_at, notes, status, reversal_reason, reversed_at, employee:user_profiles(full_name), items:sale_items(quantity, subtotal, product:products(name))'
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
      supabase
        .from('store_drawers')
        .select('balance, digital_wallet_balance')
        .eq('branch_id', profile.branch_id)
        .maybeSingle(),
      supabase
        .from('digital_sales')
        .select('id, product_name, cost_price, selling_price, gross_profit, notes, status, reversal_reason, sold_at, employee:user_profiles(full_name)')
        .eq('branch_id', profile.branch_id)
        .gte('sale_date', startDate)
        .lte('sale_date', endDate)
        .order('sold_at', { ascending: false }),
    ]);
    setProducts((prods as ProductWithDetails[]) || []);
    setTodaySales((sales as unknown as SaleRow[]) || []);
    setDigitalSales((digSales as unknown as DigitalSaleRow[]) || []);
    setStoreDrawerBalance(Number(drawerRow?.balance ?? 0));
    setDigitalWalletBalance(Number(drawerRow?.digital_wallet_balance ?? 0));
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

  const handleReverseSale = async () => {
    if (!reversalTarget || !isOnline) return;
    if (!reversalReason.trim()) {
      setFeedback({ type: 'error', msg: 'Keterangan / alasan reversal wajib diisi.' });
      return;
    }
    setReversing(true);
    setFeedback(null);
    const { error } = await supabase.rpc('rpc_reverse_sale', {
      p_sale_id: reversalTarget.id,
      p_reason: reversalReason.trim(),
    });
    if (error) {
      setFeedback({ type: 'error', msg: error.message });
    } else {
      setFeedback({
        type: 'success',
        msg: `Reversal penjualan ${formatIDR(reversalTarget.total_amount)} berhasil. Stok barang & saldo Laci Toko sudah disesuaikan.`,
      });
      setReversalTarget(null);
      setReversalReason('');
      await loadData();
    }
    setReversing(false);
  };

  const handleDepositToAdmin = async () => {
    if (!isOnline || depositAmount <= 0) return;
    setDepositing(true);
    setFeedback(null);
    const { error } = await supabase.rpc('rpc_deposit_store_drawer', {
      p_amount: depositAmount,
      p_notes: depositNotes.trim(),
    });
    if (error) {
      setFeedback({ type: 'error', msg: error.message });
    } else {
      setFeedback({
        type: 'success',
        msg: `Setoran kas toko ke Super Admin sebesar ${formatIDR(depositAmount)} berhasil dicatat. Saldo Laci Toko sudah diperbarui.`,
      });
      setDepositOpen(false);
      setDepositAmount(0);
      setDepositNotes('');
      await loadData();
    }
    setDepositing(false);
  };

  const handleTopupDigitalWallet = async () => {
    if (!isOnline || topupAmount <= 0) return;
    setToppingUp(true);
    setFeedback(null);
    const { error } = await supabase.rpc('rpc_topup_digital_wallet', {
      p_amount: topupAmount,
      p_notes: topupNotes.trim(),
    });
    if (error) {
      setFeedback({ type: 'error', msg: error.message });
    } else {
      setFeedback({
        type: 'success',
        msg: `Isi saldo Dompet Digital dari Laci Toko sebesar ${formatIDR(topupAmount)} berhasil.`,
      });
      setTopupOpen(false);
      setTopupAmount(0);
      setTopupNotes('');
      await loadData();
    }
    setToppingUp(false);
  };

  const handleCreateDigitalSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline || !digProductName.trim() || digCostPrice <= 0 || digSellingPrice <= 0) {
      setFeedback({ type: 'error', msg: 'Lengkapi nama produk, harga modal, dan harga jual.' });
      return;
    }
    setDigSubmitting(true);
    setFeedback(null);
    const { error } = await supabase.rpc('rpc_create_digital_sale', {
      p_product_name: digProductName.trim(),
      p_cost_price: digCostPrice,
      p_selling_price: digSellingPrice,
      p_notes: digNotes.trim(),
      p_idempotency_key: digIdempotencyKey,
    });
    if (error) {
      setFeedback({ type: 'error', msg: error.message });
    } else {
      setFeedback({
        type: 'success',
        msg: `Penjualan digital "${digProductName.trim()}" (${formatIDR(digSellingPrice)}) berhasil! Laci Toko bertambah & Dompet Digital terpotong.`,
      });
      setDigProductName('');
      setDigCostPrice(0);
      setDigSellingPrice(0);
      setDigNotes('');
      setDigIdempotencyKey(createIdempotencyKey('dsale'));
      await loadData();
    }
    setDigSubmitting(false);
  };

  const handleReverseDigitalSale = async () => {
    if (!digReversalTarget || !isOnline || !digReversalReason.trim()) return;
    setDigReversing(true);
    setFeedback(null);
    const { error } = await supabase.rpc('rpc_reverse_digital_sale', {
      p_digital_sale_id: digReversalTarget.id,
      p_reason: digReversalReason.trim(),
    });
    if (error) {
      setFeedback({ type: 'error', msg: error.message });
    } else {
      setFeedback({
        type: 'success',
        msg: `Reversal penjualan digital "${digReversalTarget.product_name}" berhasil. Saldo Dompet Digital & Laci Toko sudah disesuaikan.`,
      });
      setDigReversalTarget(null);
      setDigReversalReason('');
      await loadData();
    }
    setDigReversing(false);
  };

  const rangeInfo = resolveDateRange(dateFilter);
  const activeSales = todaySales.filter((s) => s.status !== 'REVERSED');
  const activeDigitalSales = digitalSales.filter((s) => s.status !== 'REVERSED');
  const periodProductOnlySales = activeSales.reduce((sum, s) => sum + Number(s.total_amount || 0), 0);
  const periodProductOnlyProfit = activeSales.reduce((sum, s) => sum + Number(s.total_gross_profit || 0), 0);
  const periodDigitalSales = activeDigitalSales.reduce((sum, s) => sum + Number(s.selling_price || 0), 0);
  const periodDigitalProfit = activeDigitalSales.reduce((sum, s) => sum + Number(s.gross_profit || 0), 0);
  const periodTotalSales = periodProductOnlySales + periodDigitalSales;
  const periodGrossProfit = periodProductOnlyProfit + periodDigitalProfit;

  const handleExportSalesShiftPDF = () => {
    if (!profile?.branch_id) return;
    setExportingPdf(true);

    const saleRows: [string, string, string, string, string][] = activeSales.map((s) => {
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
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-1">
            <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-900">
              <Wallet className="h-3.5 w-3.5 text-emerald-700" />
              Saldo Laci Modal Toko (Saat Ini)
            </span>
            <div className="flex items-center gap-2">
              <span className="font-extrabold tabular-nums text-emerald-800">
                {formatIDR(storeDrawerBalance)}
              </span>
              <button
                type="button"
                disabled={!isOnline || storeDrawerBalance <= 0}
                onClick={() => {
                  setDepositOpen(true);
                  setDepositAmount(0);
                  setDepositNotes('');
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-bold text-white transition hover:bg-emerald-800 disabled:opacity-50"
              >
                <ArrowUpRight className="h-3 w-3" />
                Setor ke Super Admin
              </button>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-1">
            <span className="inline-flex items-center gap-1.5 font-semibold text-indigo-900">
              <Smartphone className="h-3.5 w-3.5 text-indigo-600" />
              Saldo Dompet Digital Toko
            </span>
            <div className="flex items-center gap-2">
              <span className="font-extrabold tabular-nums text-indigo-700">
                {formatIDR(digitalWalletBalance)}
              </span>
              <button
                type="button"
                disabled={!isOnline || storeDrawerBalance <= 0}
                onClick={() => {
                  setTopupOpen(true);
                  setTopupAmount(0);
                  setTopupNotes('');
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-bold text-white transition hover:bg-indigo-700 disabled:opacity-50"
              >
                <Plus className="h-3 w-3" />
                Isi dari Laci
              </button>
            </div>
          </div>
          <div className="flex justify-between text-xs pt-1">
            <span className="text-slate-600">Penjualan Produk &amp; Digital</span>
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

        {/* Tabs: Pilih Produk Cabang vs Jual Digital vs Riwayat Penjualan */}
        <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-slate-200/80 p-1">
          <button
            type="button"
            onClick={() => setActiveTab('catalog')}
            className={`flex items-center justify-center gap-1.5 rounded-lg py-2.5 text-xs sm:text-sm font-bold transition ${
              activeTab === 'catalog' ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-600'
            }`}
          >
            <ShoppingBag className="h-4 w-4 shrink-0" /> Produk
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('digital')}
            className={`flex items-center justify-center gap-1.5 rounded-lg py-2.5 text-xs sm:text-sm font-bold transition ${
              activeTab === 'digital' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600'
            }`}
          >
            <Smartphone className="h-4 w-4 shrink-0" /> Jual Digital
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`flex items-center justify-center gap-1.5 rounded-lg py-2.5 text-xs sm:text-sm font-bold transition ${
              activeTab === 'history' ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-600'
            }`}
          >
            <History className="h-4 w-4 shrink-0" /> Penjualan ({activeSales.length})
          </button>
        </div>

        {activeTab === 'catalog' ? (
          <>
            {/* Product Grid */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500">
              Pilih Produk Cabang
            </h2>
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={productSearch}
              onChange={(e) => setProductSearch(e.target.value)}
              placeholder="Cari nama produk atau kategori..."
              className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-9 pr-3 text-sm"
            />
          </div>
          {(() => {
            const q = productSearch.trim().toLowerCase();
            const filteredProducts = q
              ? products.filter(
                  (p) =>
                    p.name.toLowerCase().includes(q) ||
                    (p.category?.name || '').toLowerCase().includes(q)
                )
              : products;
            if (filteredProducts.length === 0) {
              return (
                <div className="rounded-2xl border border-slate-200 bg-white py-8 text-center text-sm text-slate-500">
                  {products.length === 0
                    ? 'Belum ada produk di cabang ini.'
                    : `Produk "${productSearch}" tidak ditemukan.`}
                </div>
              );
            }
            return (
              <div className="grid grid-cols-2 gap-2.5">
                {filteredProducts.map((p) => {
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
            );
          })()}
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
          </>
        ) : activeTab === 'digital' ? (
          <div className="space-y-4">
            <form
              onSubmit={handleCreateDigitalSale}
              className="space-y-3.5 rounded-2xl border border-indigo-200 bg-white p-5 shadow-sm"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-base font-bold text-slate-900">
                  <Smartphone className="h-5 w-5 text-indigo-600" /> Penjualan Produk Digital
                </div>
                <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-bold text-indigo-700">
                  Dompet: {formatIDR(digitalWalletBalance)}
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Harga modal memotong <strong>Dompet Digital Toko</strong>; harga jual otomatis masuk ke <strong>Laci Modal Toko</strong> dan laba masuk ke <strong>Laba Toko</strong>.
              </p>
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-700">
                  Nama Produk / Voucher Digital *
                </label>
                <input
                  type="text"
                  value={digProductName}
                  onChange={(e) => setDigProductName(e.target.value)}
                  placeholder="Contoh: Voucher Kuota 10GB / Pulsa 50rb / Topup Game"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                  required
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <CurrencyInput
                  label="Harga Modal (Potong Dompet Digital)"
                  value={digCostPrice}
                  onChange={setDigCostPrice}
                  required
                />
                <CurrencyInput
                  label="Harga Jual (Masuk Laci Toko)"
                  value={digSellingPrice}
                  onChange={setDigSellingPrice}
                  required
                />
              </div>
              <input
                type="text"
                value={digNotes}
                onChange={(e) => setDigNotes(e.target.value)}
                placeholder="Catatan / Nomor tujuan (opsional)"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              {digCostPrice > digitalWalletBalance && (
                <AlertBanner
                  type="error"
                  message={`Saldo Dompet Digital tidak cukup (tersedia ${formatIDR(digitalWalletBalance)}, dibutuhkan ${formatIDR(digCostPrice)}). Klik "Isi dari Laci" di atas.`}
                />
              )}
              <div className="flex items-center justify-between rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-3 text-sm">
                <span className="font-semibold text-indigo-900">Estimasi Laba Toko</span>
                <span
                  className={`text-lg font-extrabold tabular-nums ${
                    digSellingPrice - digCostPrice >= 0 ? 'text-emerald-700' : 'text-red-600'
                  }`}
                >
                  {formatIDR(digSellingPrice - digCostPrice)}
                </span>
              </div>
              <button
                type="submit"
                disabled={
                  digSubmitting ||
                  !isOnline ||
                  !gate.canTransact ||
                  !digProductName.trim() ||
                  digCostPrice <= 0 ||
                  digSellingPrice <= 0 ||
                  digCostPrice > digitalWalletBalance
                }
                className="w-full rounded-xl bg-indigo-600 py-3.5 text-base font-extrabold text-white transition hover:bg-indigo-700 disabled:opacity-50"
              >
                {digSubmitting ? 'Menyimpan...' : 'Simpan Penjualan Digital'}
              </button>
            </form>

            {/* Digital Sales History */}
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Riwayat Penjualan Digital — {rangeInfo.label}
                </h3>
                <p className="text-xs text-slate-500">
                  {activeDigitalSales.length} transaksi aktif • Omzet:{' '}
                  <strong className="text-[#102A56]">{formatIDR(periodDigitalSales)}</strong> • Laba:{' '}
                  <strong className="text-emerald-700">{formatIDR(periodDigitalProfit)}</strong>
                </p>
              </div>
              {digitalSales.length === 0 ? (
                <p className="text-sm text-slate-500">
                  Belum ada penjualan digital pada periode {rangeInfo.label}.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 text-sm">
                  {digitalSales.map((d) => {
                    const isRev = d.status === 'REVERSED';
                    return (
                      <div key={d.id} className={`flex items-start justify-between gap-3 py-2.5 ${isRev ? 'opacity-70' : ''}`}>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`font-bold ${isRev ? 'line-through text-slate-400' : 'text-slate-900'}`}>
                              {d.product_name}
                            </span>
                            {isRev && (
                              <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-700">
                                REVERSAL
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-600 tabular-nums">
                            Jual: <strong>{formatIDR(d.selling_price)}</strong> • Modal: {formatIDR(d.cost_price)}
                          </div>
                          <div className="text-xs text-slate-500">
                            {formatDateTimeID(d.sold_at)} • {d.employee?.full_name}
                            {d.notes ? ` • ${d.notes}` : ''}
                          </div>
                          {isRev && d.reversal_reason && (
                            <div className="mt-1 text-xs font-medium text-red-600">
                              Keterangan Reversal: {d.reversal_reason}
                            </div>
                          )}
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1.5">
                          <span className={`text-xs font-semibold ${isRev ? 'line-through text-slate-400' : 'text-emerald-700'}`}>
                            Laba: {formatIDR(d.gross_profit)}
                          </span>
                          {!isRev && (
                            <button
                              type="button"
                              disabled={!isOnline}
                              onClick={() => {
                                setDigReversalTarget(d);
                                setDigReversalReason('');
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-bold text-red-700 transition hover:bg-red-100 disabled:opacity-50"
                            >
                              <RotateCcw className="h-3 w-3" />
                              Reversal
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : (
        /* Sales History by Date / Month / Custom */
        (() => {
          const range = resolveDateRange(dateFilter);
          return (
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Penjualan — {range.label}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {activeSales.length} transaksi aktif • Omzet:{' '}
                    <strong className="text-[#102A56]">{formatIDR(periodTotalSales)}</strong> • Laba Kotor:{' '}
                    <strong className="text-emerald-700">{formatIDR(periodGrossProfit)}</strong>
                  </p>
                </div>
              </div>
              {todaySales.length === 0 ? (
                <p className="text-sm text-slate-500">
                  Belum ada penjualan produk pada periode {range.label}.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 text-sm">
                  {todaySales
                    .slice(salesPage * salesPageSize, (salesPage + 1) * salesPageSize)
                    .map((s) => {
                    const isReversed = s.status === 'REVERSED';
                    return (
                      <div key={s.id} className={`flex items-start justify-between gap-3 py-2.5 ${isReversed ? 'opacity-70' : ''}`}>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`font-semibold tabular-nums ${isReversed ? 'line-through text-slate-400' : 'text-slate-900'}`}>
                              {formatIDR(s.total_amount)}
                            </span>
                            {isReversed && (
                              <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-700">
                                REVERSAL
                              </span>
                            )}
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
                          {isReversed && s.reversal_reason && (
                            <div className="mt-1 text-xs font-medium text-red-600">
                              Keterangan Reversal: {s.reversal_reason}
                            </div>
                          )}
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1.5">
                          <span className={`text-xs font-semibold ${isReversed ? 'line-through text-slate-400' : 'text-emerald-700'}`}>
                            Laba Kotor: {formatIDR(s.total_gross_profit)}
                          </span>
                          {!isReversed && (
                            <button
                              type="button"
                              disabled={!isOnline}
                              onClick={() => {
                                setReversalTarget(s);
                                setReversalReason('');
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-bold text-red-700 transition hover:bg-red-100 disabled:opacity-50"
                            >
                              <RotateCcw className="h-3 w-3" />
                              Reversal
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {todaySales.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-sm">
                  <div className="flex items-center gap-2 text-xs text-slate-600">
                    <span>Tampilkan:</span>
                    <select
                      value={salesPageSize}
                      onChange={(e) => {
                        setSalesPageSize(Number(e.target.value));
                        setSalesPage(0);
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
                      disabled={salesPage === 0}
                      onClick={() => setSalesPage((p) => Math.max(0, p - 1))}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium disabled:opacity-40"
                    >
                      Sebelumnya
                    </button>
                    <span className="text-xs text-slate-600">
                      Hal {salesPage + 1} / {Math.max(1, Math.ceil(todaySales.length / salesPageSize))} ({todaySales.length} data)
                    </span>
                    <button
                      type="button"
                      disabled={(salesPage + 1) * salesPageSize >= todaySales.length}
                      onClick={() => setSalesPage((p) => p + 1)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium disabled:opacity-40"
                    >
                      Berikutnya
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })()
        )}

        {reversalTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-xl">
              <div className="flex items-center gap-2 text-base font-bold text-red-700">
                <RotateCcw className="h-5 w-5" />
                Reversal Penjualan Toko
              </div>
              <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-700 space-y-1">
                <div>
                  Nominal: <strong className="text-slate-900">{formatIDR(reversalTarget.total_amount)}</strong>
                </div>
                {reversalTarget.items && reversalTarget.items.length > 0 && (
                  <div>
                    Barang: {reversalTarget.items.map((it) => `${it.product?.name || 'Produk'} ×${it.quantity}`).join(', ')}
                  </div>
                )}
                <div className="text-amber-700 font-medium pt-1">
                  Stok barang akan dikembalikan dan saldo Laci Toko akan dipotong kembali sebesar {formatIDR(reversalTarget.total_amount)}.
                </div>
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-700">
                  Keterangan / Alasan Reversal *
                </label>
                <input
                  type="text"
                  value={reversalReason}
                  onChange={(e) => setReversalReason(e.target.value)}
                  placeholder="Contoh: Salah pilih barang / salah jumlah"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setReversalTarget(null);
                    setReversalReason('');
                  }}
                  className="flex-1 rounded-xl border border-slate-300 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={reversing || !reversalReason.trim() || !isOnline}
                  onClick={handleReverseSale}
                  className="flex-1 rounded-xl bg-red-600 py-2.5 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {reversing ? 'Memproses...' : 'Konfirmasi Reversal'}
                </button>
              </div>
            </div>
          </div>
        )}
        {depositOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-xl">
              <div className="flex items-center gap-2 text-base font-bold text-emerald-800">
                <Wallet className="h-5 w-5" />
                Setor Kas Laci Toko ke Super Admin
              </div>
              <div className="rounded-xl bg-emerald-50 p-3 text-xs text-emerald-900">
                Saldo Laci Toko tersedia:{' '}
                <strong className="text-sm tabular-nums">{formatIDR(storeDrawerBalance)}</strong>
              </div>
              <CurrencyInput
                label="Nominal Setoran"
                value={depositAmount}
                onChange={setDepositAmount}
                required
              />
              {depositAmount > storeDrawerBalance && (
                <p className="text-xs font-semibold text-red-600">
                  Nominal setoran melebihi saldo Laci Toko yang tersedia.
                </p>
              )}
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-700">
                  Catatan Setoran (Opsional)
                </label>
                <input
                  type="text"
                  value={depositNotes}
                  onChange={(e) => setDepositNotes(e.target.value)}
                  placeholder="Contoh: Setor hasil penjualan toko minggu ini"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setDepositOpen(false)}
                  className="flex-1 rounded-xl border border-slate-300 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={
                    depositing ||
                    !isOnline ||
                    depositAmount <= 0 ||
                    depositAmount > storeDrawerBalance
                  }
                  onClick={handleDepositToAdmin}
                  className="flex-1 rounded-xl bg-emerald-700 py-2.5 text-sm font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  {depositing ? 'Menyimpan...' : 'Setor Sekarang'}
                </button>
              </div>
            </div>
          </div>
        )}
        {topupOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-xl">
              <div className="flex items-center gap-2 text-base font-bold text-indigo-800">
                <Smartphone className="h-5 w-5" />
                Isi Dompet Digital dari Laci Toko
              </div>
              <div className="rounded-xl bg-indigo-50 p-3 text-xs text-indigo-900 space-y-1">
                <div>
                  Saldo Laci Modal Toko tersedia:{' '}
                  <strong className="tabular-nums">{formatIDR(storeDrawerBalance)}</strong>
                </div>
                <div>
                  Saldo Dompet Digital saat ini:{' '}
                  <strong className="tabular-nums">{formatIDR(digitalWalletBalance)}</strong>
                </div>
              </div>
              <CurrencyInput
                label="Nominal Pindah ke Dompet Digital"
                value={topupAmount}
                onChange={setTopupAmount}
                required
              />
              {topupAmount > storeDrawerBalance && (
                <p className="text-xs font-semibold text-red-600">
                  Nominal melebihi saldo Laci Modal Toko yang tersedia.
                </p>
              )}
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-700">
                  Catatan (Opsional)
                </label>
                <input
                  type="text"
                  value={topupNotes}
                  onChange={(e) => setTopupNotes(e.target.value)}
                  placeholder="Contoh: Isi saldo aplikasi voucher"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setTopupOpen(false)}
                  className="flex-1 rounded-xl border border-slate-300 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={
                    toppingUp ||
                    !isOnline ||
                    topupAmount <= 0 ||
                    topupAmount > storeDrawerBalance
                  }
                  onClick={handleTopupDigitalWallet}
                  className="flex-1 rounded-xl bg-indigo-600 py-2.5 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {toppingUp ? 'Memproses...' : 'Isi Sekarang'}
                </button>
              </div>
            </div>
          </div>
        )}

        {digReversalTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-xl">
              <div className="flex items-center gap-2 text-base font-bold text-red-700">
                <RotateCcw className="h-5 w-5" />
                Reversal Penjualan Digital
              </div>
              <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-700 space-y-1">
                <div>
                  Produk: <strong className="text-slate-900">{digReversalTarget.product_name}</strong>
                </div>
                <div>
                  Harga Jual: <strong>{formatIDR(digReversalTarget.selling_price)}</strong> • Modal:{' '}
                  <strong>{formatIDR(digReversalTarget.cost_price)}</strong>
                </div>
                <div className="text-amber-700 font-medium pt-1">
                  Saldo Dompet Digital akan dikembalikan +{formatIDR(digReversalTarget.cost_price)} dan Laci Toko dipotong -{formatIDR(digReversalTarget.selling_price)}.
                </div>
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-700">
                  Keterangan / Alasan Reversal *
                </label>
                <input
                  type="text"
                  value={digReversalReason}
                  onChange={(e) => setDigReversalReason(e.target.value)}
                  placeholder="Contoh: Salah input nominal / transaksi gagal"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDigReversalTarget(null);
                    setDigReversalReason('');
                  }}
                  className="flex-1 rounded-xl border border-slate-300 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={digReversing || !digReversalReason.trim() || !isOnline}
                  onClick={handleReverseDigitalSale}
                  className="flex-1 rounded-xl bg-red-600 py-2.5 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {digReversing ? 'Memproses...' : 'Konfirmasi Reversal'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </EmployeeLayout>
  );
}
