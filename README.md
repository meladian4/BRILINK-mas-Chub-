# BRILink Multi-Branch Management System (8 Cabang)

Sistem manajemen operasional dan keuangan berbasis web (PWA) untuk bisnis BRILink dengan **8 cabang independen**, **16 akun karyawan** (2 shift/cabang), dan **1 akun Super Admin** (total 17 akun).

## Fitur Utama
- **Autentikasi Individu & RLS Ketat**: Login menggunakan username & password (tanpa PIN / akun bersama). Isolasi data per cabang ditegakkan langsung di level PostgreSQL Row Level Security (RLS) dan `SECURITY DEFINER` RPC.
- **Online-Only PWA**: Dioptimalkan untuk browser Android karyawan. Pengiriman transaksi otomatis dinonaktifkan jika koneksi internet terputus.
- **Transaksi BRILink Individual**: Mendukung jenis layanan yang dapat dikonfigurasi, pemisahan nominal/biaya admin/biaya bank, status `SUCCESS`, `FAILED`, dan `REVERSAL` (immutability + proteksi idempotency).
- **Manajemen Saldo & Shift**: Pencatatan ATM Puput, Cash, dan Amanah/BKLPK saat buka & tutup shift, rekonsiliasi saldo otomatis, deteksi selisih wajib penjelasan, pemeriksaan operasional (EDC, CCTV, FLIP, Lingkungan), serta **Serah Terima Shift 2 Orang**.
- **Akumulasi Fee Terpisah**: Fee Puput, Fee Aisha (terpisah & gabungan), Fee BRI, Cashback BKLPK (klasifikasi keuangan dapat dikonfigurasi), dan Fee Credibook.
- **Pengeluaran & Persediaan Terpisah**: Pembelian stok dicatat sebagai aset persediaan dengan perhitungan **Moving Weighted Average Cost**; HPP (COGS) diakui saat penjualan. Hanya Super Admin yang dapat mengatur/mengubah harga jual (dengan riwayat harga).
- **Dashboard Super Admin Real-Time & Ekspor**: KPI konsolidasi 8 cabang, grafik perbandingan, notifikasi kritis khusus (selisih saldo & serah terima belum dikonfirmasi), log audit, serta ekspor **Excel (.xlsx)** dan **PDF**.

## Panduan Setup & Deployment (Supabase)

### 1. Jalankan Migrasi Database
Di Supabase SQL Editor (atau via Supabase CLI), jalankan file migrasi berikut secara berurutan:
1. `supabase/migrations/0001_core_schema.sql`
2. `supabase/migrations/0002_rls_policies.sql`
3. `supabase/migrations/0003_financial_rpcs.sql`
4. `supabase/migrations/0004_reporting_views.sql`
5. `supabase/migrations/0005_seed_data.sql`

### 2. Deploy Edge Function `manage-employee`
Digunakan oleh Super Admin untuk membuat akun karyawan baru tanpa mengekspos `SUPABASE_SERVICE_ROLE_KEY` ke frontend:
```bash
supabase functions deploy manage-employee
```

### 3. Buat 17 Akun Awal (1 Super Admin + 16 Karyawan)
Siapkan `SUPABASE_URL` dan `SUPABASE_SERVICE_ROLE_KEY` hanya di terminal lokal (jangan pernah commit ke Git):
```bash
SUPABASE_URL=https://<project>.supabase.co \
SUPABASE_SERVICE_ROLE_KEY=<service-role-key> \
npm run seed:accounts
```
Akun default yang dibuat:
- Super Admin: `superadmin`
- Karyawan Cabang 1–8: `cab1_pagi`, `cab1_sore` ... `cab8_pagi`, `cab8_sore`

Segera ganti password default setelah login pertama.

### 4. Konfigurasi Frontend `.env.local`
Salin `.env.example` menjadi `.env.local`:
```bash
cp .env.example .env.local
```
Isi `VITE_SUPABASE_URL` dan `VITE_SUPABASE_ANON_KEY`.

### 5. Menjalankan & Pengujian
```bash
npm run dev        # Jalankan mode development
npm run test       # Jalankan unit test kalkulasi keuangan (Vitest)
npm run typecheck  # Pemeriksaan TypeScript strict
npm run build      # Build produksi PWA
```

## Strategi Backup Database (Rekomendasi Produksi)
- Aktifkan **Daily Automated Backups** & **Point-in-Time Recovery (PITR)** di Supabase Pro untuk volume ~1.600 transaksi/hari (~48.000/bulan).
- Jadwalkan ekspor `pg_dump` mingguan ke penyimpanan cloud terenkripsi terpisah.
