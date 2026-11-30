import { useCallback, useEffect, useState } from 'react';
import { AdminLayout } from '../../components/AdminLayout';
import {
  DateRangeFilter,
  createInitialDateFilter,
  resolveDateRange,
  type DateFilterState,
} from '../../components/DateRangeFilter';
import { supabase } from '../../lib/supabase';
import { formatDateTimeID, formatIDR } from '../../lib/format';
import type { AuditLog, Branch } from '../../types/database';

const PAGE_SIZE_OPTIONS = [25, 50, 100] as const;

function formatPosAccount(acct: unknown, adminName: string) {
  return String(acct || '') === 'AMANAH_BKLPK' ? 'Aplikasi' : `ATM ${adminName}`;
}

function renderAuditSummary(log: AuditLog) {
  const d = (log.details || {}) as Record<string, unknown>;
  const adminName = log.user?.full_name || 'Admin';

  if (log.action === 'BRILINK_TX_EDITED') {
    const before = (d.before || {}) as Record<string, unknown>;
    const after = (d.after || {}) as Record<string, unknown>;
    return (
      <div className="space-y-0.5 text-[11px] leading-relaxed">
        <div className="font-semibold text-amber-900">
          Alasan: {String(d.reason || '-')}
        </div>
        <div className="text-slate-700">
          <strong>{String(after.transaction_type || '-')}</strong> • Nominal:{' '}
          {Number(before.nominal) !== Number(after.nominal) ? (
            <>
              <span className="text-slate-400 line-through">{formatIDR(Number(before.nominal || 0))}</span>{' '}
              → <strong>{formatIDR(Number(after.nominal || 0))}</strong>
            </>
          ) : (
            <strong>{formatIDR(Number(after.nominal || 0))}</strong>
          )}{' '}
          • Fee:{' '}
          {Number(before.net_fee) !== Number(after.net_fee) ? (
            <>
              <span className="text-slate-400 line-through">{formatIDR(Number(before.net_fee || 0))}</span>{' '}
              → <strong className="text-emerald-700">{formatIDR(Number(after.net_fee || 0))}</strong>
            </>
          ) : (
            <strong className="text-emerald-700">{formatIDR(Number(after.net_fee || 0))}</strong>
          )}
        </div>
        <div className="text-slate-500">
          Pos: {formatPosAccount(after.balance_account, adminName)} (
          {String(after.payment_method || '') === 'TRANSFER' ? 'Transfer' : 'Tunai'})
          {after.notes ? ` • Catatan: ${String(after.notes)}` : ''}
        </div>
      </div>
    );
  }

  if (log.action === 'DIGITAL_SALE_EDITED') {
    const before = (d.before || {}) as Record<string, unknown>;
    const after = (d.after || {}) as Record<string, unknown>;
    return (
      <div className="space-y-0.5 text-[11px] leading-relaxed">
        <div className="font-semibold text-amber-900">Alasan: {String(d.reason || '-')}</div>
        <div className="text-slate-700">
          <strong>{String(after.product_name || '-')}</strong> • Modal:{' '}
          {formatIDR(Number(before.cost_price || 0))} → <strong>{formatIDR(Number(after.cost_price || 0))}</strong> • Jual:{' '}
          {formatIDR(Number(before.selling_price || 0))} → <strong>{formatIDR(Number(after.selling_price || 0))}</strong>
        </div>
      </div>
    );
  }

  if (log.action === 'BRILINK_TX_REVERSAL') {
    return (
      <div className="space-y-0.5 text-[11px]">
        <div className="font-semibold text-red-700">Alasan: {String(d.reason || '-')}</div>
        <div className="text-slate-600">
          Fee dibatalkan: <strong className="text-red-700">{formatIDR(Number(d.reversed_net_fee || 0))}</strong>
        </div>
      </div>
    );
  }

  if (log.action === 'SALE_REVERSAL' || log.action === 'DIGITAL_SALE_REVERSAL') {
    return (
      <div className="space-y-0.5 text-[11px]">
        <div className="font-semibold text-red-700">Alasan: {String(d.reason || '-')}</div>
        <div className="text-slate-600">
          Nominal: <strong>{formatIDR(Number(d.total_amount ?? d.selling_price ?? 0))}</strong>
        </div>
      </div>
    );
  }

  if (log.action === 'BRILINK_TX_CREATED' || log.action === 'BRILINK_TX_FAILED') {
    return (
      <div className="space-y-0.5 text-[11px] text-slate-700">
        <div>
          Nominal: <strong>{formatIDR(Number(d.nominal || 0))}</strong> • Fee:{' '}
          <strong className="text-emerald-700">{formatIDR(Number(d.net_fee || 0))}</strong> • Pos:{' '}
          <strong>{formatPosAccount(d.balance_account, adminName)}</strong>
        </div>
        <div className="text-slate-500">
          ATM {adminName}: {formatIDR(Number(d.atm_puput_delta || 0))} • Cash: {formatIDR(Number(d.cash_delta || 0))} • Aplikasi:{' '}
          {formatIDR(Number(d.amanah_bklpk_delta || 0))}
        </div>
      </div>
    );
  }

  if (log.action === 'SHIFT_CLOSED') {
    return (
      <div className="text-[11px] text-slate-700">
        Aktual: <strong>{formatIDR(Number(d.actual_total || 0))}</strong> • Ekspektasi:{' '}
        <strong>{formatIDR(Number(d.expected_total || 0))}</strong> • Selisih:{' '}
        <strong className={Number(d.discrepancy || 0) < 0 ? 'text-red-600' : 'text-emerald-700'}>
          {formatIDR(Number(d.discrepancy || 0))}
        </strong>
      </div>
    );
  }

  if (log.action === 'SHIFT_OPENED') {
    return (
      <div className="text-[11px] text-slate-700">
        Shift {String(d.shift_type || '-')} • ATM {adminName}: <strong>{formatIDR(Number(d.atm_puput || 0))}</strong> • Cash:{' '}
        <strong>{formatIDR(Number(d.cash || 0))}</strong> • Aplikasi: <strong>{formatIDR(Number(d.amanah_bklpk || 0))}</strong>
      </div>
    );
  }

  if (
    log.action === 'STORE_DRAWER_ADJUSTMENT' ||
    log.action === 'STORE_DRAWER_DEPOSIT' ||
    log.action === 'DIGITAL_WALLET_TOPUP'
  ) {
    return (
      <div className="text-[11px] text-slate-700">
        Nominal: <strong>{formatIDR(Number(d.amount || 0))}</strong>
        {d.balance_after !== undefined ? ` • Saldo Akhir: ${formatIDR(Number(d.balance_after || 0))}` : ''}
        {d.notes ? ` • ${String(d.notes)}` : ''}
      </div>
    );
  }

  if (log.action === 'SELLING_PRICE_CHANGED') {
    return (
      <div className="text-[11px] text-slate-700">
        <strong>{String(d.product_name || '-')}</strong>: {formatIDR(Number(d.old_price || 0))} →{' '}
        <strong className="text-emerald-700">{formatIDR(Number(d.new_price || 0))}</strong>
        {d.reason ? ` • Alasan: ${String(d.reason)}` : ''}
      </div>
    );
  }

  const labelMap: Record<string, string> = {
    username: 'Username',
    role: 'Peran',
    amount: 'Nominal',
    total_amount: 'Total',
    reason: 'Alasan',
    remark: 'Keterangan',
    notes: 'Catatan',
    payment_source: 'Sumber Dana',
    atm_puput: `ATM ${adminName}`,
    amanah_bklpk: 'Aplikasi',
  };
  const entries = Object.entries(d)
    .filter(([, v]) => v !== null && v !== '' && typeof v !== 'object')
    .slice(0, 4);
  if (entries.length === 0) return <span className="text-[11px] text-slate-400">-</span>;
  return (
    <div className="text-[11px] text-slate-600">
      {entries.map(([k, v]) => `${labelMap[k] || k}: ${String(v)}`).join(' • ')}
    </div>
  );
}

export function AdminAuditLogsPage() {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState('ALL');
  const [dateFilter, setDateFilter] = useState<DateFilterState>(() => createInitialDateFilter());
  const [mode, setMode] = useState<'REVERSAL_EDIT' | 'REVERSAL_ONLY' | 'ALL'>('REVERSAL_EDIT');
  const [actionFilter, setActionFilter] = useState('');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState<number>(25);
  const [totalCount, setTotalCount] = useState(0);
  const [selectedLog, setSelectedLog] = useState<AuditLog | null>(null);

  useEffect(() => {
    supabase.from('branches').select('*').order('code').then(({ data }) => {
      setBranches((data as Branch[]) || []);
    });
  }, []);

  const loadLogs = useCallback(async () => {
    const { startDate, endDate } = resolveDateRange(dateFilter);
    const startTs = `${startDate}T00:00:00+07:00`;
    const endTs = `${endDate}T23:59:59.999+07:00`;

    if (mode === 'REVERSAL_EDIT') {
      let q = supabase
        .from('audit_logs')
        .select('*, user:user_profiles(full_name, username, role), branch:branches(code, name)')
        .gte('created_at', startTs)
        .lte('created_at', endTs)
        .order('created_at', { ascending: false })
        .limit(500);
      if (branchId !== 'ALL') q = q.eq('branch_id', branchId);
      if (actionFilter.trim()) q = q.ilike('action', `%${actionFilter.trim()}%`);
      const { data } = await q;
      const filtered = ((data as AuditLog[]) || []).filter((l) =>
        /(REVERSAL|CHANGED|EDIT|UPDATE|ADJUST)/i.test(l.action || '')
      );
      setTotalCount(filtered.length);
      const from = page * pageSize;
      setLogs(filtered.slice(from, from + pageSize));
      return;
    }

    const from = page * pageSize;
    const to = from + pageSize - 1;
    let q = supabase
      .from('audit_logs')
      .select('*, user:user_profiles(full_name, username, role), branch:branches(code, name)', {
        count: 'exact',
      })
      .gte('created_at', startTs)
      .lte('created_at', endTs)
      .order('created_at', { ascending: false })
      .range(from, to);
    if (branchId !== 'ALL') q = q.eq('branch_id', branchId);
    if (mode === 'REVERSAL_ONLY') q = q.ilike('action', '%REVERSAL%');
    if (actionFilter.trim()) q = q.ilike('action', `%${actionFilter.trim()}%`);
    const { data, count } = await q;
    setLogs((data as AuditLog[]) || []);
    setTotalCount(count ?? 0);
  }, [branchId, dateFilter, mode, actionFilter, page, pageSize]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  return (
    <AdminLayout title="Log Audit & Riwayat Aktivitas">
      <div className="space-y-4">
        <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <DateRangeFilter
            value={dateFilter}
            onChange={(next) => {
              setDateFilter(next);
              setPage(0);
            }}
            compact
          />
          <div className="flex flex-wrap gap-3">
          <select
            value={branchId}
            onChange={(e) => {
              setBranchId(e.target.value);
              setPage(0);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="ALL">Semua Cabang</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
          <select
            value={mode}
            onChange={(e) => {
              setMode(e.target.value as 'REVERSAL_EDIT' | 'REVERSAL_ONLY' | 'ALL');
              setPage(0);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium"
          >
            <option value="REVERSAL_EDIT">Reversal &amp; Edit Saja</option>
            <option value="REVERSAL_ONLY">Reversal Saja</option>
            <option value="ALL">Semua Aktivitas</option>
          </select>
          <input
            type="text"
            value={actionFilter}
            onChange={(e) => {
              setActionFilter(e.target.value);
              setPage(0);
            }}
            placeholder="Filter aksi (misal: REVERSAL, PRICE, ADJUST)..."
            className="min-w-[240px] flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          </div>
        </div>

        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-semibold">Waktu</th>
                  <th className="px-3 py-3 font-semibold">Pengguna</th>
                  <th className="px-3 py-3 font-semibold">Cabang</th>
                  <th className="px-3 py-3 font-semibold">Aksi</th>
                  <th className="px-3 py-3 font-semibold">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-xs text-slate-500">
                      Belum ada log audit yang sesuai filter.
                    </td>
                  </tr>
                ) : (
                  logs.map((l) => {
                    const isReversal = l.action.includes('REVERSAL');
                    const isEdit =
                      l.action.includes('CHANGED') ||
                      l.action.includes('EDIT') ||
                      l.action.includes('UPDATE') ||
                      l.action.includes('ADJUST');
                    return (
                      <tr
                        key={l.id}
                        onClick={() => setSelectedLog(l)}
                        className="cursor-pointer hover:bg-slate-50"
                        title="Klik untuk lihat detail"
                      >
                        <td className="px-4 py-3 text-slate-600">{formatDateTimeID(l.created_at)}</td>
                        <td className="px-3 py-3">
                          <div className="font-bold text-slate-900">{l.user?.full_name || 'Sistem'}</div>
                          <div className="text-[11px] text-slate-400">@{l.user?.username || '-'}</div>
                        </td>
                        <td className="px-3 py-3">{l.branch?.name || 'Pusat'}</td>
                        <td className="px-3 py-3">
                          <span
                            className={`rounded px-2 py-0.5 font-mono text-[11px] font-bold ${
                              isReversal
                                ? 'bg-red-100 text-red-700'
                                : isEdit
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-slate-100 text-slate-800'
                            }`}
                          >
                            {l.action}
                          </span>
                        </td>
                        <td className="max-w-md px-3 py-3">
                          {renderAuditSummary(l)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Pagination */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm shadow-sm">
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <span>Tampilkan:</span>
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(0);
              }}
              className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-semibold"
            >
              {PAGE_SIZE_OPTIONS.map((sz) => (
                <option key={sz} value={sz}>{sz} / hal</option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-slate-50 disabled:opacity-40"
            >
              Sebelumnya
            </button>
            <span className="text-xs text-slate-600">
              Hal {page + 1} / {Math.max(1, Math.ceil(totalCount / pageSize))} ({totalCount} data)
            </span>
            <button
              type="button"
              disabled={(page + 1) * pageSize >= totalCount}
              onClick={() => setPage((p) => p + 1)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-slate-50 disabled:opacity-40"
            >
              Berikutnya
            </button>
          </div>
        </div>
      </div>

      {selectedLog && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
          onClick={() => setSelectedLog(null)}
        >
          <div
            className="w-full max-w-lg space-y-3 rounded-2xl bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900">Detail Log Audit</h3>
                <p className="text-xs text-slate-500">
                  {formatDateTimeID(selectedLog.created_at)} • {selectedLog.user?.full_name || 'Sistem'} ({selectedLog.branch?.name || 'Pusat'})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedLog(null)}
                className="rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100"
              >
                Tutup
              </button>
            </div>
            <div className="inline-block rounded bg-slate-100 px-2.5 py-1 font-mono text-xs font-bold text-slate-800">
              {selectedLog.action}
            </div>
            {(() => {
              const d = (selectedLog.details || {}) as Record<string, unknown>;
              const before = d.before as Record<string, unknown> | undefined;
              const after = d.after as Record<string, unknown> | undefined;
              if (before && after) {
                const isDigitalEdit = selectedLog.action === 'DIGITAL_SALE_EDITED';
                return (
                  <div className="space-y-2.5 text-xs">
                    {Boolean(d.reason) && (
                      <div className="rounded-lg bg-amber-50 px-3 py-2 font-medium text-amber-900">
                        Alasan: {String(d.reason)}
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3">
                      {isDigitalEdit ? (
                        <>
                          <div className="space-y-1 text-slate-600">
                            <div className="font-bold uppercase text-slate-400">Sebelum</div>
                            <div>Produk: {String(before.product_name || '-')}</div>
                            <div>Modal: {formatIDR(Number(before.cost_price || 0))}</div>
                            <div>Jual: {formatIDR(Number(before.selling_price || 0))}</div>
                            <div>Laba: {formatIDR(Number(before.gross_profit || 0))}</div>
                          </div>
                          <div className="space-y-1 text-slate-900">
                            <div className="font-bold uppercase text-emerald-700">Sesudah</div>
                            <div>Produk: <strong>{String(after.product_name || '-')}</strong></div>
                            <div>Modal: <strong>{formatIDR(Number(after.cost_price || 0))}</strong></div>
                            <div>Jual: <strong>{formatIDR(Number(after.selling_price || 0))}</strong></div>
                            <div>Laba: <strong className="text-emerald-700">{formatIDR(Number(after.gross_profit || 0))}</strong></div>
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="space-y-1 text-slate-600">
                            <div className="font-bold uppercase text-slate-400">Sebelum</div>
                            <div>Jenis: {String(before.transaction_type || '-')}</div>
                            <div>Nominal: {formatIDR(Number(before.nominal || 0))}</div>
                            <div>Admin/Bank: {formatIDR(Number(before.customer_fee || 0))} / {formatIDR(Number(before.external_fee || 0))}</div>
                            <div>Fee Bersih: {formatIDR(Number(before.net_fee || 0))}</div>
                            <div>Pos: {String(before.balance_account || '') === 'AMANAH_BKLPK' ? 'Aplikasi' : `ATM ${selectedLog.user?.full_name || 'Admin'}`} ({String(before.payment_method || '') === 'TRANSFER' ? 'Transfer' : 'Tunai'})</div>
                          </div>
                          <div className="space-y-1 text-slate-900">
                            <div className="font-bold uppercase text-emerald-700">Sesudah</div>
                            <div>Jenis: <strong>{String(after.transaction_type || '-')}</strong></div>
                            <div>Nominal: <strong>{formatIDR(Number(after.nominal || 0))}</strong></div>
                            <div>Admin/Bank: <strong>{formatIDR(Number(after.customer_fee || 0))} / {formatIDR(Number(after.external_fee || 0))}</strong></div>
                            <div>Fee Bersih: <strong className="text-emerald-700">{formatIDR(Number(after.net_fee || 0))}</strong></div>
                            <div>Pos: <strong>{String(after.balance_account || '') === 'AMANAH_BKLPK' ? 'Aplikasi' : `ATM ${selectedLog.user?.full_name || 'Admin'}`} ({String(after.payment_method || '') === 'TRANSFER' ? 'Transfer' : 'Tunai'})</strong></div>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                );
              }
              const adminName = selectedLog.user?.full_name || 'Admin';
              const keyLabels: Record<string, string> = {
                reason: 'Alasan',
                remark: 'Keterangan',
                notes: 'Catatan',
                reversed_net_fee: 'Fee Dibatalkan',
                original_transaction_id: 'ID Transaksi Asli',
                nominal: 'Nominal',
                net_fee: 'Fee Bersih',
                balance_account: 'Pos Saldo',
                atm_puput: `ATM ${adminName}`,
                atm_puput_delta: `Perubahan ATM ${adminName}`,
                cash: 'Cash / Tunai',
                cash_delta: 'Perubahan Cash',
                amanah_bklpk: 'Aplikasi',
                amanah_bklpk_delta: 'Perubahan Aplikasi',
                actual_total: 'Saldo Aktual',
                expected_total: 'Saldo Ekspektasi',
                discrepancy: 'Selisih',
                amount: 'Nominal',
                balance_before: 'Saldo Sebelum',
                balance_after: 'Saldo Sesudah',
                username: 'Username',
                role: 'Peran',
              };
              const formatVal = (k: string, v: unknown) => {
                if (k === 'balance_account') return formatPosAccount(v, adminName);
                if (typeof v === 'number') {
                  if (k.includes('count')) return String(v);
                  return formatIDR(v);
                }
                if (typeof v === 'object' && v !== null) return JSON.stringify(v);
                return String(v ?? '-');
              };
              return (
                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs">
                  {Object.entries(d).map(([k, v]) => (
                    <div key={k} className="flex items-start justify-between gap-3 py-2">
                      <span className="font-semibold text-slate-600">{keyLabels[k] || k}</span>
                      <span className="text-right font-medium text-slate-900 break-all">
                        {formatVal(k, v)}
                      </span>
                    </div>
                  ))}
                </div>
              );
            })()}
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
