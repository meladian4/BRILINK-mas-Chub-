import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';

/**
 * Seed 17 Individual Accounts:
 * - 1 Super Admin (username: superadmin)
 * - 16 Employees (2 per branch: pagi & sore, e.g., cab1_pagi, cab1_sore ... cab8_pagi, cab8_sore)
 *
 * Usage:
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... DEFAULT_ADMIN_PASSWORD=... DEFAULT_EMPLOYEE_PASSWORD=... npx tsx scripts/seed-accounts.ts
 *
 * NEVER commit SUPABASE_SERVICE_ROLE_KEY or real passwords to Git!
 */

const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const adminPassword = process.env.DEFAULT_ADMIN_PASSWORD || 'AdminBrilink#2026!';
const employeePassword = process.env.DEFAULT_EMPLOYEE_PASSWORD || 'KasirBrilink#2026!';

if (!supabaseUrl || !serviceRoleKey) {
  console.error('Error: SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY wajib diisi via environment variables.');
  process.exit(1);
}

const admin = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function ensureUser(params: {
  username: string;
  password: string;
  full_name: string;
  role: 'SUPER_ADMIN' | 'EMPLOYEE';
  branch_id: string | null;
  default_shift: 'MORNING' | 'AFTERNOON' | null;
}) {
  const email = `${params.username}@brilink.local`;

  // Check if profile already exists
  const { data: existingProfile } = await admin
    .from('user_profiles')
    .select('id, username')
    .eq('username', params.username)
    .maybeSingle();

  if (existingProfile) {
    console.log(`[SKIP] Akun "${params.username}" sudah ada.`);
    return;
  }

  const { data: created, error: authErr } = await admin.auth.admin.createUser({
    email,
    password: params.password,
    email_confirm: true,
  });

  if (authErr || !created.user) {
    console.error(`[FAIL] Auth user "${params.username}":`, authErr?.message);
    return;
  }

  const { error: profErr } = await admin.from('user_profiles').insert({
    id: created.user.id,
    username: params.username,
    full_name: params.full_name,
    role: params.role,
    branch_id: params.branch_id,
    default_shift: params.default_shift,
    is_active: true,
  });

  if (profErr) {
    console.error(`[FAIL] Profile "${params.username}":`, profErr.message);
    await admin.auth.admin.deleteUser(created.user.id);
    return;
  }

  if (params.role === 'EMPLOYEE' && params.branch_id && params.default_shift) {
    await admin.from('employee_assignments').insert({
      user_id: created.user.id,
      branch_id: params.branch_id,
      shift_type: params.default_shift,
      is_active: true,
    });
  }

  console.log(`[OK] Akun "${params.username}" (${params.role}) berhasil dibuat.`);
}

async function main() {
  console.log('Memulai pembuatan 17 akun BRILink...');

  // 1. Super Admin
  await ensureUser({
    username: 'superadmin',
    password: adminPassword,
    full_name: 'Super Admin BRILink',
    role: 'SUPER_ADMIN',
    branch_id: null,
    default_shift: null,
  });

  // 2. Fetch 8 branches
  const { data: branches, error } = await admin
    .from('branches')
    .select('id, code, name')
    .order('code', { ascending: true });

  if (error || !branches || branches.length === 0) {
    console.error('Gagal mengambil data cabang. Pastikan migrasi 0001-0005 sudah dijalankan.');
    process.exit(1);
  }

  let idx = 1;
  for (const branch of branches) {
    await ensureUser({
      username: `cab${idx}_pagi`,
      password: employeePassword,
      full_name: `Karyawan Pagi ${branch.name}`,
      role: 'EMPLOYEE',
      branch_id: branch.id,
      default_shift: 'MORNING',
    });

    await ensureUser({
      username: `cab${idx}_sore`,
      password: employeePassword,
      full_name: `Karyawan Sore ${branch.name}`,
      role: 'EMPLOYEE',
      branch_id: branch.id,
      default_shift: 'AFTERNOON',
    });
    idx++;
  }

  console.log('Selesai! Total 17 akun (1 Super Admin + 16 Karyawan) siap digunakan.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
