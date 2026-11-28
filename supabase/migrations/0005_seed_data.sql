-- ============================================================================
-- BRILINK MULTI-BRANCH MANAGEMENT SYSTEM
-- Migration 0005: Initial Master & Reference Data (8 Branches + Config)
-- ============================================================================

-- 8 Independent Branches
INSERT INTO public.branches (code, name, address) VALUES
  ('CAB-01', 'Express', 'Cabang Express'),
  ('CAB-02', 'Ponokawan', 'Cabang Ponokawan'),
  ('CAB-03', 'Berkah Makmur', 'Cabang Berkah Makmur'),
  ('CAB-04', 'Janakara', 'Cabang Janakara'),
  ('CAB-05', 'Brilia', 'Cabang Brilia'),
  ('CAB-06', 'Arjuna', 'Cabang Arjuna'),
  ('CAB-07', 'Damarjaya', 'Cabang Damarjaya'),
  ('CAB-08', 'Paradise', 'Cabang Paradise')
ON CONFLICT (code) DO NOTHING;

-- Configurable BRILink Transaction Types
INSERT INTO public.brilink_transaction_types (code, name, category, flow_direction, default_customer_fee, default_external_fee, sort_order) VALUES
  ('TARIK_TUNAI', 'Tarik Tunai', 'CASH_OUT', 'OUTFLOW', 5000, 0, 10),
  ('TRANSFER_BRI', 'Transfer Sesama BRI', 'TRANSFER', 'INFLOW', 5000, 0, 20),
  ('TRANSFER_BANK_LAIN', 'Transfer Antar Bank', 'TRANSFER', 'INFLOW', 10000, 3000, 30),
  ('SETOR_TUNAI', 'Setor Tunai', 'CASH_IN', 'INFLOW', 5000, 0, 40),
  ('TAGIHAN_LISTRIK', 'Tagihan Listrik (PLN)', 'BILL_PAYMENT', 'INFLOW', 3500, 1500, 50),
  ('TAGIHAN_PDAM', 'Tagihan Air (PDAM)', 'BILL_PAYMENT', 'INFLOW', 3500, 1500, 60),
  ('TAGIHAN_INTERNET', 'Tagihan Internet / WiFi', 'BILL_PAYMENT', 'INFLOW', 3500, 1500, 70),
  ('PULSA_DATA', 'Pulsa & Paket Data', 'DIGITAL', 'INFLOW', 2000, 0, 80),
  ('TOKEN_LISTRIK', 'Token Listrik (PLN)', 'DIGITAL', 'INFLOW', 3000, 1000, 90),
  ('TOPUP_EWALLET', 'Top-Up E-Wallet (DANA/OVO/GoPay/ShopeePay)', 'DIGITAL', 'INFLOW', 3000, 1000, 100),
  ('LAYANAN_LAIN', 'Layanan Lainnya', 'OTHER', 'NEUTRAL', 5000, 0, 110)
ON CONFLICT (code) DO NOTHING;

-- Independent Fee Sources (Fee Puput & Fee Aisha kept separate, linked by group_code 'PUPUT_AISHA' for combined view)
INSERT INTO public.fee_sources (code, name, group_code, financial_classification, sort_order) VALUES
  ('FEE_PUPUT', 'Fee Puput', 'PUPUT_AISHA', 'OPERATING_INCOME', 10),
  ('FEE_AISHA', 'Fee Aisha', 'PUPUT_AISHA', 'OPERATING_INCOME', 20),
  ('FEE_BRI', 'Fee BRI', '', 'OPERATING_INCOME', 30),
  ('CASHBACK_BKLPK', 'Cashback BKLPK', '', 'OPERATING_INCOME', 40),
  ('FEE_CREDIBOOK', 'Fee Credibook', '', 'OPERATING_INCOME', 50)
ON CONFLICT (code) DO NOTHING;

-- Operational Expense Categories
INSERT INTO public.expense_categories (code, name, sort_order) VALUES
  ('INTERNET_WIFI', 'Internet / WiFi', 10),
  ('LISTRIK', 'Listrik', 20),
  ('AIR_PDAM', 'Air / PDAM', 30),
  ('AIR_GALON', 'Air Minum / Galon', 40),
  ('KEBERSIHAN', 'Perlengkapan Kebersihan', 50),
  ('TRANSPORTASI', 'Transportasi', 60),
  ('ADMIN_TRANSFER', 'Biaya Admin Transfer', 70),
  ('OPERASIONAL_LAIN', 'Pengeluaran Operasional Lainnya', 80)
ON CONFLICT (code) DO NOTHING;

-- Product Categories
INSERT INTO public.product_categories (code, name, report_group, sort_order) VALUES
  ('MINUMAN', 'Minuman', 'BEVERAGE', 10),
  ('AKSESORIS_HP', 'Seluler & Aksesoris HP', 'ACCESSORIES', 20),
  ('LAINNYA', 'Produk Lainnya', 'OTHER', 30)
ON CONFLICT (code) DO NOTHING;

-- Product Units
INSERT INTO public.product_units (code, name) VALUES
  ('PCS', 'Pcs / Buah'),
  ('BOTOL', 'Botol'),
  ('CUP', 'Gelas / Cup'),
  ('PACK', 'Pack / Bungkus'),
  ('DUS', 'Dus / Karton'),
  ('BOX', 'Box / Kotak'),
  ('LUSIN', 'Lusin')
ON CONFLICT (code) DO NOTHING;
