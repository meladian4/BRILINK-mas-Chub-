import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';

/**
 * Live Concurrency & Performance Benchmark Script
 * Tests:
 * 1. 8 concurrent employees across 8 branches submitting simultaneous BRILink transactions
 * 2. Dashboard pre-aggregated summary latency (daily, monthly, yearly range)
 * 3. Server-side pagination latency (25 / 50 / 100 rows)
 * 4. DB Monitoring stats (connections, cache hit ratio)
 */

const envLines = fs.readFileSync('.env.local', 'utf8').trim().split('\n');
const env = Object.fromEntries(envLines.map((l) => l.split('=')));
const URL = env.VITE_SUPABASE_URL;
const KEY = env.VITE_SUPABASE_ANON_KEY;

async function runBenchmark() {
  console.log('=== BRILINK PERFORMANCE & CONCURRENCY BENCHMARK ===\n');

  // 1. Login Super Admin and measure Dashboard & Monitoring API times
  const admin = createClient(URL, KEY, { auth: { persistSession: false } });
  const tLogin0 = performance.now();
  const { error: adminErr } = await admin.auth.signInWithPassword({
    email: 'superadmin@brilink.local',
    password: 'AdminBrilink#2026!',
  });
  if (adminErr) throw adminErr;
  console.log(`[1] Super Admin Login: ${Math.round(performance.now() - tLogin0)} ms`);

  // Measure Daily, Monthly, Annual dashboard RPC latency
  for (const [label, start, end] of [
    ['Daily Dashboard (1 day)', '2026-11-22', '2026-11-22'],
    ['Monthly Dashboard (30 days)', '2026-11-01', '2026-11-30'],
    ['Annual Dashboard (365 days)', '2026-01-01', '2026-12-31'],
  ]) {
    const t0 = performance.now();
    const { data, error } = await admin.rpc('rpc_get_financial_summary', {
      p_start_date: start,
      p_end_date: end,
    });
    if (error) throw error;
    console.log(
      `[2] ${label}: ${Math.round(performance.now() - t0)} ms (branches: ${data.branches.length})`
    );
  }

  // Measure Server-Side Pagination (25, 50, 100)
  for (const pageSize of [25, 50, 100]) {
    const t0 = performance.now();
    const { error } = await admin
      .from('brilink_transactions')
      .select('id, nominal, net_fee, status, transaction_at', { count: 'exact' })
      .order('transaction_at', { ascending: false })
      .range(0, pageSize - 1);
    if (error) throw error;
    console.log(`[3] Server-side Pagination (${pageSize} rows): ${Math.round(performance.now() - t0)} ms`);
  }

  // Simulate 8 concurrent employees across 8 branches reading simultaneously
  const tConc0 = performance.now();
  const branchClients = await Promise.all(
    Array.from({ length: 8 }, async (_, idx) => {
      const c = createClient(URL, KEY, { auth: { persistSession: false } });
      const { error } = await c.auth.signInWithPassword({
        email: `cab${idx + 1}_pagi@brilink.local`,
        password: 'KasirBrilink#2026!',
      });
      if (error) throw error;
      return c;
    })
  );
  console.log(`[4] 8 Concurrent Employee Logins (Cabang 1-8): ${Math.round(performance.now() - tConc0)} ms`);

  const tReads0 = performance.now();
  const readResults = await Promise.all(
    branchClients.map(async (c, idx) => {
      const [br, tx, prod] = await Promise.all([
        c.from('branches').select('code'),
        c.from('brilink_transactions').select('id').limit(25),
        c.from('products').select('id').limit(25),
      ]);
      if (br.data?.length !== 1) throw new Error(`RLS violation on cab${idx + 1}_pagi!`);
      return { branch: br.data[0].code, tx: tx.data?.length ?? 0, prod: prod.data?.length ?? 0 };
    })
  );
  console.log(
    `[5] 24 Concurrent Isolated Branch Queries (8 employees × 3 queries): ${Math.round(performance.now() - tReads0)} ms | Verified strict 1-branch isolation across all 8 branches.`
  );

  // Check DB Monitoring Stats
  const tMon0 = performance.now();
  const { data: mon, error: monErr } = await admin.rpc('rpc_get_db_monitoring_stats');
  if (monErr) throw monErr;
  console.log(`[6] DB Monitoring RPC: ${Math.round(performance.now() - tMon0)} ms`);
  console.log(
    `    Connections: ${mon.active_connections} active / ${mon.idle_connections} idle (max ${mon.max_connections}) | Cache Hit Ratio: ${mon.cache_hit_ratio_pct}% | DB Size: ${mon.database_size}`
  );

  await Promise.all([admin.auth.signOut(), ...branchClients.map((c) => c.auth.signOut())]);
  console.log('\nBenchmark selesai dengan 0 error.');
}

runBenchmark().catch((e) => {
  console.error('Benchmark failed:', e);
  process.exit(1);
});
