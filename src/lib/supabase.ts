/**
 * Local Node.js + PostgreSQL API Client (Drop-in Replacement for Supabase Client)
 * Connects directly to /api/* (Express + PostgreSQL 16 with full RLS enforcement).
 * Zero Supabase Cloud dependency — ready for local development & self-hosted VPS deployment.
 */

const TOKEN_KEY = 'brilink_local_jwt';

export type AuthSession = {
  access_token: string;
  user: { id: string; email: string };
};

type AuthListener = (event: string, session: AuthSession | null) => void;
const authListeners = new Set<AuthListener>();

function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function setToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

function notifyAuth(event: string, session: AuthSession | null) {
  for (const cb of authListeners) {
    cb(event, session);
  }
}

async function apiFetch(path: string, init?: RequestInit) {
  const token = getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(path, { ...init, headers });
  const json = await res.json().catch(() => ({ error: { message: 'Invalid server response' } }));
  return json;
}

class QueryBuilder {
  private table: string;
  private action: 'select' | 'update' | 'insert' = 'select';
  private selectCols = '*';
  private filters: { op: string; col: string; val: unknown }[] = [];
  private orders: { col: string; ascending: boolean }[] = [];
  private rangeVal?: [number, number];
  private limitVal?: number;
  private countMode?: string;
  private headOnly = false;
  private singleMode = false;
  private maybeSingleMode = false;
  private payload?: Record<string, unknown>;

  constructor(table: string) {
    this.table = table;
  }

  select(columns = '*', opts?: { count?: string; head?: boolean }) {
    this.action = 'select';
    this.selectCols = columns;
    if (opts?.count) this.countMode = opts.count;
    if (opts?.head) this.headOnly = opts.head;
    return this;
  }

  update(payload: Record<string, unknown>) {
    this.action = 'update';
    this.payload = payload;
    return this;
  }

  insert(payload: Record<string, unknown>) {
    this.action = 'insert';
    this.payload = payload;
    return this;
  }

  eq(col: string, val: unknown) {
    this.filters.push({ op: 'eq', col, val });
    return this;
  }

  gte(col: string, val: unknown) {
    this.filters.push({ op: 'gte', col, val });
    return this;
  }

  lte(col: string, val: unknown) {
    this.filters.push({ op: 'lte', col, val });
    return this;
  }

  ilike(col: string, val: unknown) {
    this.filters.push({ op: 'ilike', col, val });
    return this;
  }

  in(col: string, val: unknown[]) {
    this.filters.push({ op: 'in', col, val });
    return this;
  }

  order(col: string, opts?: { ascending?: boolean }) {
    this.orders.push({ col, ascending: opts?.ascending ?? true });
    return this;
  }

  range(from: number, to: number) {
    this.rangeVal = [from, to];
    return this;
  }

  limit(n: number) {
    this.limitVal = n;
    return this;
  }

  single() {
    this.singleMode = true;
    return this.execute();
  }

  maybeSingle() {
    this.maybeSingleMode = true;
    return this.execute();
  }

  private async execute() {
    return apiFetch('/api/query', {
      method: 'POST',
      body: JSON.stringify({
        table: this.table,
        action: this.action,
        select: this.selectCols,
        filters: this.filters,
        orders: this.orders,
        range: this.rangeVal,
        limit: this.limitVal,
        count: this.countMode,
        head: this.headOnly,
        single: this.singleMode,
        maybeSingle: this.maybeSingleMode,
        payload: this.payload,
      }),
    });
  }

  then<TResult1 = unknown, TResult2 = never>(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    onfulfilled?: ((value: { data: any; count?: number | null; error: { message: string } | null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ) {
    return this.execute().then(onfulfilled, onrejected);
  }
}

class LocalChannel {
  private handlers: { table: string; cb: () => void }[] = [];
  private es: EventSource | null = null;

  on(_event: string, filter: { event?: string; schema?: string; table?: string; filter?: string }, cb: () => void) {
    this.handlers.push({ table: filter.table || '*', cb });
    return this;
  }

  subscribe() {
    if (typeof EventSource === 'undefined') return this;
    this.es = new EventSource('/api/events');
    this.es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data) as { table?: string };
        for (const h of this.handlers) {
          if (h.table === '*' || h.table === msg.table) h.cb();
        }
      } catch {
        // ignore malformed event
      }
    };
    return this;
  }

  unsubscribe() {
    if (this.es) {
      this.es.close();
      this.es = null;
    }
  }
}

export const isSupabaseConfigured = true;

export const supabase = {
  auth: {
    async getSession() {
      const token = getToken();
      if (!token) return { data: { session: null }, error: null };
      return apiFetch('/api/auth/session');
    },

    onAuthStateChange(cb: AuthListener) {
      authListeners.add(cb);
      return {
        data: {
          subscription: {
            unsubscribe: () => {
              authListeners.delete(cb);
            },
          },
        },
      };
    },

    async signInWithPassword({ email, password }: { email: string; password: string }) {
      const res = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      if (!res.error && res.data?.session?.access_token) {
        setToken(res.data.session.access_token);
        notifyAuth('SIGNED_IN', res.data.session);
      }
      return res;
    },

    async signOut() {
      await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
      setToken(null);
      notifyAuth('SIGNED_OUT', null);
      return { error: null };
    },

    async updateUser({ password }: { password: string }) {
      return apiFetch('/api/auth/password', {
        method: 'POST',
        body: JSON.stringify({ password }),
      });
    },
  },

  from(table: string) {
    return new QueryBuilder(table);
  },

  async rpc(fnName: string, params?: Record<string, unknown>) {
    return apiFetch(`/api/rpc/${fnName}`, {
      method: 'POST',
      body: JSON.stringify(params || {}),
    });
  },

  functions: {
    async invoke(fnName: string, opts?: { body?: Record<string, unknown> }) {
      const res = await apiFetch(`/api/functions/${fnName}`, {
        method: 'POST',
        body: JSON.stringify(opts?.body || {}),
      });
      if (res.error) return { data: { error: res.error }, error: { message: res.error } };
      return { data: res.data, error: null };
    },
  },

  channel(_name: string) {
    return new LocalChannel();
  },

  removeChannel(ch: LocalChannel) {
    ch.unsubscribe();
  },
};

export function usernameToEmail(username: string): string {
  return `${username.trim().toLowerCase()}@brilink.local`;
}
