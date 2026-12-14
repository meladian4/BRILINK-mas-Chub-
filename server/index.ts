import express from 'express';
import { Pool, type PoolClient } from 'pg';
import jwt from 'jsonwebtoken';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.API_PORT || 4000);
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  throw new Error('Missing required environment variable: JWT_SECRET');
}

const pool = new Pool({
  host: process.env.PGHOST || '127.0.0.1',
  port: Number(process.env.PGPORT || 5433),
  user: process.env.PGUSER || 'postgres',
  password: process.env.PGPASSWORD || '',
  database: process.env.PGDATABASE || 'brilink_local',
  max: 20,
});

// Cast BIGINT (OID 20) to JS number cleanly & keep DATE (OID 1082) as plain 'YYYY-MM-DD' string
import pg from 'pg';
pg.types.setTypeParser(20, (val: string) => Number.parseInt(val, 10));
pg.types.setTypeParser(1082, (val: string) => val);

const bus = new EventEmitter();
bus.setMaxListeners(100);

const app = express();
app.use(express.json({ limit: '2mb' }));

const MAINTENANCE_FLAG_PATH = path.resolve(process.cwd(), '.maintenance');
const MAINTENANCE_MESSAGE =
  'Server sedang dalam pemeliharaan (maintenance). Mohon tunggu beberapa saat dan coba lagi.';

function isMaintenanceActive(): boolean {
  return process.env.MAINTENANCE_MODE === '1' || existsSync(MAINTENANCE_FLAG_PATH);
}

app.get('/api/maintenance', (_req, res) => {
  res.json({
    maintenance: isMaintenanceActive(),
    message: MAINTENANCE_MESSAGE,
  });
});

app.use((req, res, next) => {
  if (
    isMaintenanceActive() &&
    req.path !== '/api/health' &&
    req.path !== '/api/maintenance'
  ) {
    return res.status(503).json({
      maintenance: true,
      data: null,
      error: { message: MAINTENANCE_MESSAGE },
    });
  }
  return next();
});

// Allowed tables & RPCs (strict allowlist prevents SQL injection)
const ALLOWED_TABLES = new Set([
  'branches', 'user_profiles', 'employee_assignments', 'shifts', 'shift_reports',
  'shift_balances', 'shift_handover', 'operational_checks', 'brilink_transaction_types',
  'brilink_transactions', 'brilink_reversals', 'fee_sources', 'fee_records',
  'expense_categories', 'expenses', 'product_categories', 'product_units', 'products',
  'product_unit_conversions', 'inventory_balances', 'inventory_purchases',
  'inventory_purchase_items', 'inventory_movements', 'product_prices',
  'product_price_history', 'sales', 'sale_items', 'operational_notifications',
  'audit_logs', 'monthly_reports', 'daily_branch_summaries', 'cash_adjustments',
  'cash_adjustment_settlements', 'store_drawers', 'store_drawer_movements', 'digital_sales',
]);

const ALLOWED_RPCS = new Set([
  'rpc_log_auth_event', 'rpc_create_brilink_transaction', 'rpc_edit_brilink_transaction', 'rpc_reverse_brilink_transaction',
  'rpc_open_shift', 'rpc_get_shift_reconciliation', 'rpc_close_shift', 'rpc_confirm_handover',
  'rpc_create_expense', 'rpc_delete_expense', 'rpc_admin_delete_expense', 'rpc_create_fee_record', 'rpc_create_product', 'rpc_deactivate_products',
  'rpc_record_inventory_purchase', 'rpc_reverse_inventory_purchase', 'rpc_record_stock_adjustment', 'rpc_set_product_price',
  'rpc_create_sale', 'rpc_reverse_sale', 'rpc_adjust_store_drawer', 'rpc_deposit_store_drawer',
  'rpc_topup_digital_wallet', 'rpc_create_digital_sale', 'rpc_edit_digital_sale', 'rpc_reverse_digital_sale',
  'rpc_toggle_user_active', 'rpc_get_financial_summary',
  'rpc_get_db_monitoring_stats', 'rpc_create_cash_adjustment', 'rpc_resolve_cash_adjustment', 'rpc_admin_eliminate_cash_adjustment',
  'rpc_get_branch_monthly_fee_by_account',
]);

function isSafeIdent(s: string): boolean {
  return /^[a-z_][a-z0-9_]*$/.test(s);
}

interface AuthUser {
  id: string;
  email: string;
}

function getBearerUser(req: express.Request): AuthUser | null {
  const hdr = req.headers.authorization || '';
  if (!hdr.startsWith('Bearer ')) return null;
  const token = hdr.slice(7).trim();
  if (!token) return null;
  try {
    return jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] }) as AuthUser;
  } catch {
    return null;
  }
}

async function withUserDb<T>(userId: string, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE authenticated');
    await client.query("SELECT set_config('app.current_user_id', $1, true)", [userId]);
    const res = await fn(client);
    await client.query('COMMIT');
    return res;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Relation metadata for PostgREST-style nested selects
type RelDef = { table: string; localCol: string; foreignCol: string; many: boolean };
const RELATIONS: Record<string, Record<string, RelDef>> = {
  user_profiles: {
    branch: { table: 'branches', localCol: 'branch_id', foreignCol: 'id', many: false },
  },
  shifts: {
    branch: { table: 'branches', localCol: 'branch_id', foreignCol: 'id', many: false },
    employee: { table: 'user_profiles', localCol: 'employee_id', foreignCol: 'id', many: false },
    shift_balances: { table: 'shift_balances', localCol: 'id', foreignCol: 'shift_id', many: true },
    shift_reports: { table: 'shift_reports', localCol: 'id', foreignCol: 'shift_id', many: true },
    operational_checks: { table: 'operational_checks', localCol: 'id', foreignCol: 'shift_id', many: true },
  },
  shift_handover: {
    branch: { table: 'branches', localCol: 'branch_id', foreignCol: 'id', many: false },
    outgoing_employee: { table: 'user_profiles', localCol: 'outgoing_employee_id', foreignCol: 'id', many: false },
    incoming_employee: { table: 'user_profiles', localCol: 'incoming_employee_id', foreignCol: 'id', many: false },
  },
  shift_balances: {
    branch: { table: 'branches', localCol: 'branch_id', foreignCol: 'id', many: false },
    employee: { table: 'user_profiles', localCol: 'employee_id', foreignCol: 'id', many: false },
  },
  shift_reports: {
    branch: { table: 'branches', localCol: 'branch_id', foreignCol: 'id', many: false },
    employee: { table: 'user_profiles', localCol: 'employee_id', foreignCol: 'id', many: false },
  },
  brilink_transactions: {
    branch: { table: 'branches', localCol: 'branch_id', foreignCol: 'id', many: false },
    transaction_type: { table: 'brilink_transaction_types', localCol: 'transaction_type_id', foreignCol: 'id', many: false },
    employee: { table: 'user_profiles', localCol: 'employee_id', foreignCol: 'id', many: false },
    reversal: { table: 'brilink_reversals', localCol: 'id', foreignCol: 'original_transaction_id', many: true },
  },
  fee_records: {
    branch: { table: 'branches', localCol: 'branch_id', foreignCol: 'id', many: false },
    fee_source: { table: 'fee_sources', localCol: 'fee_source_id', foreignCol: 'id', many: false },
    employee: { table: 'user_profiles', localCol: 'employee_id', foreignCol: 'id', many: false },
  },
  expenses: {
    branch: { table: 'branches', localCol: 'branch_id', foreignCol: 'id', many: false },
    category: { table: 'expense_categories', localCol: 'category_id', foreignCol: 'id', many: false },
    employee: { table: 'user_profiles', localCol: 'employee_id', foreignCol: 'id', many: false },
  },
  products: {
    branch: { table: 'branches', localCol: 'branch_id', foreignCol: 'id', many: false },
    category: { table: 'product_categories', localCol: 'category_id', foreignCol: 'id', many: false },
    base_unit: { table: 'product_units', localCol: 'base_unit_id', foreignCol: 'id', many: false },
    purchase_unit: { table: 'product_units', localCol: 'purchase_unit_id', foreignCol: 'id', many: false },
    selling_unit: { table: 'product_units', localCol: 'selling_unit_id', foreignCol: 'id', many: false },
    inventory_balances: { table: 'inventory_balances', localCol: 'id', foreignCol: 'product_id', many: true },
    product_prices: { table: 'product_prices', localCol: 'id', foreignCol: 'product_id', many: true },
    product_unit_conversions: { table: 'product_unit_conversions', localCol: 'id', foreignCol: 'product_id', many: true },
  },
  inventory_movements: {
    product: { table: 'products', localCol: 'product_id', foreignCol: 'id', many: false },
    employee: { table: 'user_profiles', localCol: 'employee_id', foreignCol: 'id', many: false },
  },
  product_price_history: {
    product: { table: 'products', localCol: 'product_id', foreignCol: 'id', many: false },
    branch: { table: 'branches', localCol: 'branch_id', foreignCol: 'id', many: false },
    changer: { table: 'user_profiles', localCol: 'changed_by', foreignCol: 'id', many: false },
  },
  sales: {
    branch: { table: 'branches', localCol: 'branch_id', foreignCol: 'id', many: false },
    employee: { table: 'user_profiles', localCol: 'employee_id', foreignCol: 'id', many: false },
    items: { table: 'sale_items', localCol: 'id', foreignCol: 'sale_id', many: true },
  },
  sale_items: {
    sale: { table: 'sales', localCol: 'sale_id', foreignCol: 'id', many: false },
    product: { table: 'products', localCol: 'product_id', foreignCol: 'id', many: false },
  },
  operational_notifications: {
    branch: { table: 'branches', localCol: 'branch_id', foreignCol: 'id', many: false },
  },
  audit_logs: {
    user: { table: 'user_profiles', localCol: 'user_id', foreignCol: 'id', many: false },
    branch: { table: 'branches', localCol: 'branch_id', foreignCol: 'id', many: false },
  },
  store_drawer_movements: {
    branch: { table: 'branches', localCol: 'branch_id', foreignCol: 'id', many: false },
    employee: { table: 'user_profiles', localCol: 'employee_id', foreignCol: 'id', many: false },
  },
  digital_sales: {
    branch: { table: 'branches', localCol: 'branch_id', foreignCol: 'id', many: false },
    employee: { table: 'user_profiles', localCol: 'employee_id', foreignCol: 'id', many: false },
  },
  inventory_purchases: {
    branch: { table: 'branches', localCol: 'branch_id', foreignCol: 'id', many: false },
    employee: { table: 'user_profiles', localCol: 'employee_id', foreignCol: 'id', many: false },
  },
  inventory_purchase_items: {
    purchase: { table: 'inventory_purchases', localCol: 'purchase_id', foreignCol: 'id', many: false },
    product: { table: 'products', localCol: 'product_id', foreignCol: 'id', many: false },
    unit: { table: 'product_units', localCol: 'unit_id', foreignCol: 'id', many: false },
  },
  cash_adjustments: {
    branch: { table: 'branches', localCol: 'branch_id', foreignCol: 'id', many: false },
    employee: { table: 'user_profiles', localCol: 'employee_id', foreignCol: 'id', many: false },
    settlements: { table: 'cash_adjustment_settlements', localCol: 'id', foreignCol: 'adjustment_id', many: true },
  },
  cash_adjustment_settlements: {
    adjustment: { table: 'cash_adjustments', localCol: 'adjustment_id', foreignCol: 'id', many: false },
    employee: { table: 'user_profiles', localCol: 'employee_id', foreignCol: 'id', many: false },
  },
};

function parseNestedSelects(selectStr: string): string[] {
  const aliases: string[] = [];
  // Matches patterns like: alias:table!fk(...) or table(...)
  const regex = /([a-z_][a-z0-9_]*)(?::[a-z_][a-z0-9_]*(?:![a-z0-9_]+)?)?\s*\([^)]*\)/gi;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(selectStr)) !== null) {
    aliases.push(m[1]);
  }
  return aliases;
}

// ============================================================================
// AUTH ROUTES
// ============================================================================
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 15;

function isLoginRateLimited(key: string): boolean {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    return false;
  }
  entry.count += 1;
  return entry.count > LOGIN_MAX_ATTEMPTS;
}

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};
    const cleanEmail = String(email || '').trim().toLowerCase();
    const rateKey = `${req.ip || 'unknown'}:${cleanEmail}`;
    if (isLoginRateLimited(rateKey)) {
      return res.status(429).json({ error: { message: 'Terlalu banyak percobaan login. Coba lagi dalam beberapa menit.' } });
    }
    const { rows } = await pool.query(
      `SELECT u.id, u.email, p.is_active
       FROM auth.users u
       LEFT JOIN public.user_profiles p ON p.id = u.id
       WHERE u.email = $1 AND u.encrypted_password = crypt($2, u.encrypted_password)`,
      [cleanEmail, String(password || '')]
    );

    if (rows.length === 0) {
      return res.status(401).json({ error: { message: 'Username atau password salah.' } });
    }
    if (rows[0].is_active === false) {
      return res.status(403).json({ error: { message: 'Akun Anda telah dinonaktifkan oleh Super Admin.' } });
    }

    loginAttempts.delete(rateKey);
    const user: AuthUser = { id: rows[0].id, email: rows[0].email };
    const access_token = jwt.sign(user, JWT_SECRET, { expiresIn: '7d', algorithm: 'HS256' });
    return res.json({ data: { user, session: { access_token, user } }, error: null });
  } catch (err) {
    return res.status(500).json({ error: { message: String(err) } });
  }
});

app.get('/api/auth/session', (req, res) => {
  const user = getBearerUser(req);
  if (!user) return res.json({ data: { session: null }, error: null });
  const hdr = req.headers.authorization || '';
  const access_token = hdr.startsWith('Bearer ') ? hdr.slice(7) : '';
  return res.json({ data: { session: { access_token, user } }, error: null });
});

app.post('/api/auth/password', async (req, res) => {
  const user = getBearerUser(req);
  if (!user) return res.status(401).json({ error: { message: 'Unauthorized' } });
  const newPassword = String(req.body?.password || '');
  if (newPassword.length < 8) {
    return res.status(400).json({ error: { message: 'Password baru minimal 8 karakter.' } });
  }
  await pool.query(
    `UPDATE auth.users SET encrypted_password = crypt($1, gen_salt('bf')), updated_at = NOW() WHERE id = $2`,
    [newPassword, user.id]
  );
  return res.json({ data: { user }, error: null });
});

app.post('/api/auth/logout', (_req, res) => {
  return res.json({ error: null });
});

// ============================================================================
// REALTIME SSE (LOCAL PUSH NOTIFICATIONS)
// ============================================================================
app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const onChange = (payload: { table: string }) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };
  bus.on('change', onChange);
  req.on('close', () => bus.off('change', onChange));
});

// ============================================================================
// RPC ENDPOINT
// ============================================================================
app.post('/api/rpc/:fn', async (req, res) => {
  const user = getBearerUser(req);
  if (!user) return res.status(401).json({ data: null, error: { message: 'Autentikasi diperlukan.' } });

  const fnName = req.params.fn;
  if (!ALLOWED_RPCS.has(fnName)) {
    return res.status(400).json({ data: null, error: { message: `RPC tidak dikenal: ${fnName}` } });
  }

  try {
    const params = req.body && typeof req.body === 'object' ? req.body : {};
    const keys = Object.keys(params).filter((k) => params[k] !== undefined);
    for (const k of keys) {
      if (!isSafeIdent(k)) {
        return res.status(400).json({ data: null, error: { message: `Parameter tidak valid: ${k}` } });
      }
    }

    const placeholders = keys.map((k, idx) => {
      const val = params[k];
      if (val !== null && typeof val === 'object') {
        return `${k} => $${idx + 1}::jsonb`;
      }
      return `${k} => $${idx + 1}`;
    });
    const values = keys.map((k) => {
      const val = params[k];
      if (val !== null && typeof val === 'object') return JSON.stringify(val);
      return val;
    });

    const sql = `SELECT public.${fnName}(${placeholders.join(', ')}) AS result`;
    const result = await withUserDb(user.id, async (client) => {
      const r = await client.query(sql, values);
      return r.rows[0]?.result ?? null;
    });

    // Notify realtime listeners on mutating RPCs
    if (!fnName.startsWith('rpc_get_')) {
      bus.emit('change', { table: 'daily_branch_summaries' });
      if (fnName.includes('shift') || fnName.includes('handover')) {
        bus.emit('change', { table: 'shifts' });
        bus.emit('change', { table: 'shift_handover' });
        bus.emit('change', { table: 'operational_notifications' });
      }
    }

    return res.json({ data: result, error: null });
  } catch (err: unknown) {
    const pgErr = err as { message?: string; code?: string };
    return res.status(400).json({ data: null, error: { message: pgErr.message || String(err), code: pgErr.code } });
  }
});

// ============================================================================
// STRUCTURED TABLE QUERY ENDPOINT (RLS-ENFORCED)
// ============================================================================
app.post('/api/query', async (req, res) => {
  const user = getBearerUser(req);
  if (!user) return res.status(401).json({ data: null, error: { message: 'Autentikasi diperlukan.' } });

  const {
    table,
    action = 'select',
    select = '*',
    filters = [],
    orders = [],
    range,
    limit,
    count: countMode,
    head = false,
    single = false,
    maybeSingle = false,
    payload,
  } = req.body || {};

  if (!ALLOWED_TABLES.has(table)) {
    return res.status(400).json({ data: null, error: { message: `Tabel tidak dikenal: ${table}` } });
  }

  try {
    const output = await withUserDb(user.id, async (client) => {
      const whereParts: string[] = [];
      const values: unknown[] = [];

      for (const f of filters as { op: string; col: string; val: unknown }[]) {
        if (!isSafeIdent(f.col)) throw new Error(`Kolom filter tidak valid: ${f.col}`);
        values.push(f.val);
        const idx = values.length;
        if (f.op === 'eq') whereParts.push(`"${f.col}" = $${idx}`);
        else if (f.op === 'gte') whereParts.push(`"${f.col}" >= $${idx}`);
        else if (f.op === 'lte') whereParts.push(`"${f.col}" <= $${idx}`);
        else if (f.op === 'ilike') whereParts.push(`"${f.col}" ILIKE $${idx}`);
        else if (f.op === 'in') {
          if (!Array.isArray(f.val)) throw new Error('Nilai filter IN harus berupa array.');
          whereParts.push(`"${f.col}" = ANY($${idx})`);
        }
        else throw new Error(`Operator tidak didukung: ${f.op}`);
      }
      const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';

      if (action === 'update') {
        const cols = Object.keys(payload || {});
        if (cols.length === 0) throw new Error('Payload update kosong.');
        const setParts = cols.map((c) => {
          if (!isSafeIdent(c)) throw new Error(`Kolom update tidak valid: ${c}`);
          values.push(payload[c]);
          return `"${c}" = $${values.length}`;
        });
        const updSql = `UPDATE public."${table}" SET ${setParts.join(', ')} ${whereSql} RETURNING *`;
        const r = await client.query(updSql, values);
        bus.emit('change', { table });
        return { data: r.rows, count: r.rowCount };
      }

      if (action === 'insert') {
        const cols = Object.keys(payload || {});
        if (cols.length === 0) throw new Error('Payload insert kosong.');
        const colNames = cols.map((c) => {
          if (!isSafeIdent(c)) throw new Error(`Kolom insert tidak valid: ${c}`);
          return `"${c}"`;
        });
        const ph = cols.map((c) => {
          values.push(payload[c]);
          return `$${values.length}`;
        });
        const insSql = `INSERT INTO public."${table}" (${colNames.join(', ')}) VALUES (${ph.join(', ')}) RETURNING *`;
        const r = await client.query(insSql, values);
        bus.emit('change', { table });
        return { data: r.rows, count: r.rowCount };
      }

      // SELECT
      let totalCount: number | null = null;
      if (countMode === 'exact') {
        const countSql = ['SELECT COUNT(*)::INTEGER AS c FROM public."', table, '" ', whereSql].join('');
        const cr = await client.query(countSql, values);
        totalCount = cr.rows[0]?.c ?? 0;
        if (head) return { data: null, count: totalCount };
      }

      const orderParts = (orders as { col: string; ascending: boolean }[]).map((o) => {
        if (!isSafeIdent(o.col)) throw new Error(`Kolom order tidak valid: ${o.col}`);
        return `"${o.col}" ${o.ascending ? 'ASC' : 'DESC'}`;
      });
      const orderSql = orderParts.length > 0 ? `ORDER BY ${orderParts.join(', ')}` : '';

      let limitSql = '';
      if (Array.isArray(range) && range.length === 2) {
        const [from, to] = range;
        const fromNum = Number(from);
        const toNum = Number(to);
        if (!Number.isFinite(fromNum) || !Number.isFinite(toNum)) {
          throw new Error('Parameter range tidak valid.');
        }
        const lim = Math.max(0, Math.trunc(toNum) - Math.trunc(fromNum) + 1);
        const off = Math.max(0, Math.trunc(fromNum));
        values.push(lim, off);
        limitSql = `LIMIT $${values.length - 1} OFFSET $${values.length}`;
      } else if (typeof limit === 'number' && Number.isFinite(limit)) {
        values.push(Math.max(0, Math.trunc(limit)));
        limitSql = `LIMIT $${values.length}`;
      }

      const selectSql = ['SELECT * FROM public."', table, '" ', whereSql, ' ', orderSql, ' ', limitSql].join('');
      const r = await client.query(selectSql, values);
      const rows = r.rows as Record<string, unknown>[];

      // Resolve nested relations cleanly (batched IN queries — zero N+1!)
      const relAliases = parseNestedSelects(String(select || '*'));
      const tableRels = RELATIONS[table] || {};
      for (const alias of relAliases) {
        const def = tableRels[alias];
        if (!def || rows.length === 0) continue;
        const keys = Array.from(new Set(rows.map((row) => row[def.localCol]).filter((v) => v != null)));
        if (keys.length === 0) {
          for (const row of rows) row[alias] = def.many ? [] : null;
          continue;
        }
        const relSql = ['SELECT * FROM public."', def.table, '" WHERE "', def.foreignCol, '" = ANY($1)'].join('');
        const relRes = await client.query(relSql, [keys]);
        const map = new Map<unknown, Record<string, unknown>[]>();
        for (const rr of relRes.rows) {
          const k = rr[def.foreignCol];
          if (!map.has(k)) map.set(k, []);
          map.get(k)!.push(rr);
        }
        for (const row of rows) {
          const list = map.get(row[def.localCol]) || [];
          row[alias] = def.many ? list : list[0] ?? null;
        }
      }

      if (single) {
        if (rows.length !== 1) throw new Error('Data tidak ditemukan.');
        return { data: rows[0], count: totalCount };
      }
      if (maybeSingle) {
        return { data: rows[0] ?? null, count: totalCount };
      }
      return { data: rows, count: totalCount };
    });

    return res.json({ data: output.data, count: output.count, error: null });
  } catch (err: unknown) {
    const pgErr = err as { message?: string; code?: string };
    return res.status(400).json({ data: null, count: null, error: { message: pgErr.message || String(err), code: pgErr.code } });
  }
});

// ============================================================================
// SUPER ADMIN EMPLOYEE PROVISIONING (LOCAL REPLACEMENT FOR EDGE FUNCTION)
// ============================================================================
app.post('/api/functions/manage-employee', async (req, res) => {
  const user = getBearerUser(req);
  if (!user) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const caller = await pool.query(
      `SELECT role, is_active FROM public.user_profiles WHERE id = $1`,
      [user.id]
    );
    if (!caller.rows[0] || caller.rows[0].role !== 'SUPER_ADMIN' || !caller.rows[0].is_active) {
      return res.status(403).json({ error: 'Hanya Super Admin yang berwenang.' });
    }

    const { action } = req.body || {};
    if (action === 'create') {
      const { username, password, full_name, branch_id, default_shift, phone } = req.body;
      const cleanUsername = String(username || '').trim().toLowerCase();
      if (!/^[a-z0-9._-]{3,32}$/.test(cleanUsername)) {
        return res.status(400).json({ error: 'Username harus 3-32 karakter (huruf kecil, angka, titik, garis bawah).' });
      }
      if (!password || String(password).length < 8) {
        return res.status(400).json({ error: 'Password minimal 8 karakter.' });
      }
      if (!branch_id) {
        return res.status(400).json({ error: 'Cabang wajib dipilih untuk karyawan.' });
      }

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const uRes = await client.query(
          `INSERT INTO auth.users (email, encrypted_password) VALUES ($1, crypt($2, gen_salt('bf'))) RETURNING id`,
          [`${cleanUsername}@brilink.local`, String(password)]
        );
        const newId = uRes.rows[0].id;
        await client.query(
          `INSERT INTO public.user_profiles (id, username, full_name, role, branch_id, default_shift, phone, is_active)
           VALUES ($1, $2, $3, 'EMPLOYEE', $4, $5, $6, TRUE)`,
          [newId, cleanUsername, String(full_name || cleanUsername).trim(), branch_id, default_shift || 'MORNING', String(phone || '').trim()]
        );
        await client.query(
          `INSERT INTO public.employee_assignments (user_id, branch_id, shift_type, is_active) VALUES ($1, $2, $3, TRUE)`,
          [newId, branch_id, default_shift || 'MORNING']
        );
        await client.query(
          `INSERT INTO public.audit_logs (user_id, branch_id, action, entity_table, entity_id, details)
           VALUES ($1, $2, 'EMPLOYEE_CREATED', 'user_profiles', $3, $4::jsonb)`,
          [user.id, branch_id, newId, JSON.stringify({ username: cleanUsername, full_name, default_shift })]
        );
        await client.query('COMMIT');
        return res.json({ data: { id: newId, username: cleanUsername }, error: null });
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      } finally {
        client.release();
      }
    }

    if (action === 'reset_password') {
      const { user_id, new_password } = req.body;
      if (!user_id || !new_password || String(new_password).length < 8) {
        return res.status(400).json({ error: 'Password baru minimal 8 karakter.' });
      }
      await pool.query(
        `UPDATE auth.users SET encrypted_password = crypt($1, gen_salt('bf')), updated_at = NOW() WHERE id = $2`,
        [String(new_password), user_id]
      );
      return res.json({ data: { ok: true }, error: null });
    }

    if (action === 'update_credentials') {
      const { user_id, username, full_name, new_password } = req.body;
      if (!user_id) {
        return res.status(400).json({ error: 'ID akun wajib diisi.' });
      }
      const cleanUsername = String(username || '').trim().toLowerCase();
      if (!/^[a-z0-9._-]{3,32}$/.test(cleanUsername)) {
        return res.status(400).json({ error: 'Username harus 3-32 karakter (huruf kecil, angka, titik, garis bawah).' });
      }
      if (new_password && String(new_password).length < 8) {
        return res.status(400).json({ error: 'Password baru minimal 8 karakter.' });
      }

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const targetRes = await client.query(
          `SELECT id, username, branch_id, role FROM public.user_profiles WHERE id = $1`,
          [user_id]
        );
        const targetRow = targetRes.rows[0];
        if (!targetRow) {
          throw new Error('Akun tidak ditemukan.');
        }

        const dupRes = await client.query(
          `SELECT id FROM public.user_profiles WHERE LOWER(username) = $1 AND id <> $2`,
          [cleanUsername, user_id]
        );
        if (dupRes.rows.length > 0) {
          throw new Error(`Username @${cleanUsername} sudah digunakan akun lain.`);
        }

        await client.query(
          `UPDATE public.user_profiles
           SET username = $1,
               full_name = COALESCE(NULLIF(trim($2), ''), full_name),
               updated_at = NOW()
           WHERE id = $3`,
          [cleanUsername, String(full_name || ''), user_id]
        );

        if (new_password && String(new_password).length >= 8) {
          await client.query(
            `UPDATE auth.users
             SET email = $1,
                 encrypted_password = crypt($2, gen_salt('bf')),
                 updated_at = NOW()
             WHERE id = $3`,
            [`${cleanUsername}@brilink.local`, String(new_password), user_id]
          );
        } else {
          await client.query(
            `UPDATE auth.users
             SET email = $1,
                 updated_at = NOW()
             WHERE id = $2`,
            [`${cleanUsername}@brilink.local`, user_id]
          );
        }

        await client.query(
          `INSERT INTO public.audit_logs (user_id, branch_id, action, entity_table, entity_id, details)
           VALUES ($1, $2, 'EMPLOYEE_CREDENTIALS_UPDATED', 'user_profiles', $3, $4::jsonb)`,
          [
            user.id,
            targetRow.branch_id,
            user_id,
            JSON.stringify({
              old_username: targetRow.username,
              new_username: cleanUsername,
              password_changed: Boolean(new_password && String(new_password).length >= 8),
            }),
          ]
        );

        await client.query('COMMIT');
        return res.json({ data: { ok: true, username: cleanUsername }, error: null });
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      } finally {
        client.release();
      }
    }

    return res.status(400).json({ error: 'Aksi tidak dikenal.' });
  } catch (err: unknown) {
    const pgErr = err as { message?: string };
    return res.status(400).json({ error: pgErr.message || String(err) });
  }
});

app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true, mode: 'local-postgresql', port: PORT });
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e) });
  }
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[BRILink Local API] Running on http://127.0.0.1:${PORT} (PostgreSQL 127.0.0.1:${process.env.PGPORT || 5433}/brilink_local)`);
});
