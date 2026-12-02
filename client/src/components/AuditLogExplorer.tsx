/*
 * Admin-only audit evidence explorer. The API enforces authorization and validates every filter.
 * CSV downloads are capped server-side and exclude actor email and request-body content.
 */
import { FormEvent, useEffect, useState } from 'react';
import { Download, Filter, RefreshCw, Search } from 'lucide-react';
import api from '../services/api';

type Filters = { q: string; action: string; entityType: string; actorId: string; entityId: string; requestId: string; from: string; to: string };
type AuditItem = {
  _id: string;
  createdAt: string;
  actor?: { _id?: string; name?: string; role?: string } | string;
  action: string;
  entityType: string;
  entityId: string;
  requestId?: string;
  metadata?: Record<string, unknown>;
};
type AuditResponse = { items: AuditItem[]; pagination: { page: number; limit: number; total: number; totalPages: number } };

const emptyFilters: Filters = { q: '', action: '', entityType: '', actorId: '', entityId: '', requestId: '', from: '', to: '' };
const dateBound = (value: string, endOfDay: boolean) => {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day, endOfDay ? 23 : 0, endOfDay ? 59 : 0, endOfDay ? 59 : 0, endOfDay ? 999 : 0).toISOString();
};
const toParams = (filters: Filters) => ({
  ...(filters.q ? { q: filters.q } : {}),
  ...(filters.action ? { action: filters.action } : {}),
  ...(filters.entityType ? { entityType: filters.entityType } : {}),
  ...(filters.actorId ? { actorId: filters.actorId } : {}),
  ...(filters.entityId ? { entityId: filters.entityId } : {}),
  ...(filters.requestId ? { requestId: filters.requestId } : {}),
  ...(filters.from ? { from: dateBound(filters.from, false) } : {}),
  ...(filters.to ? { to: dateBound(filters.to, true) } : {}),
});

const AuditLogExplorer = () => {
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [applied, setApplied] = useState<Filters>(emptyFilters);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AuditResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api.get('/admin/audit-logs', { params: { ...toParams(applied), page, limit: 25 } })
      .then((response) => { if (active) setData(response.data); })
      .catch((requestError) => { if (active) setError(requestError.response?.data?.message || 'Unable to load audit events'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [applied, page]);

  const update = (key: keyof Filters, value: string) => setFilters((current) => ({ ...current, [key]: value }));

  const apply = (event: FormEvent) => {
    event.preventDefault();
    setPage(1);
    setApplied({ ...filters });
  };

  const reset = () => {
    setFilters(emptyFilters);
    setApplied(emptyFilters);
    setPage(1);
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      const response = await api.get('/admin/audit-logs/export', { params: toParams(applied), responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([response.data], { type: 'text/csv;charset=utf-8' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `hireflow-audit-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      setError('CSV export failed. Please retry or narrow the filters.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <section className="space-y-4 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><div className="flex items-center gap-2"><Filter size={18} className="text-violet-600"/><h2 className="font-bold">Audit log explorer</h2></div><p className="mt-1 text-xs text-slate-400">Search, filter and export security-relevant activity · latest first</p></div>
        <button type="button" onClick={() => void exportCsv()} disabled={exporting || loading} className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-3 py-2.5 text-xs font-semibold text-white hover:bg-slate-700 disabled:opacity-50"><Download size={14}/>{exporting ? 'Preparing CSV…' : 'Export CSV'}</button>
      </div>

      <form onSubmit={apply} className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <label className="sm:col-span-2"><span className="mb-1.5 block text-[11px] font-semibold text-slate-500">Search action or entity type</span><span className="relative block"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/><input value={filters.q} onChange={(event) => update('q', event.target.value)} maxLength={80} placeholder="e.g. application.status" className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-violet-400 focus:ring-2 focus:ring-violet-100"/></span></label>
        <label><span className="mb-1.5 block text-[11px] font-semibold text-slate-500">Exact action</span><input value={filters.action} onChange={(event) => update('action', event.target.value)} maxLength={100} placeholder="application.status_changed" className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-violet-400"/></label>
        <label><span className="mb-1.5 block text-[11px] font-semibold text-slate-500">Entity type</span><input value={filters.entityType} onChange={(event) => update('entityType', event.target.value)} maxLength={60} placeholder="Application" className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-violet-400"/></label>
        <label><span className="mb-1.5 block text-[11px] font-semibold text-slate-500">Actor ID</span><input value={filters.actorId} onChange={(event) => update('actorId', event.target.value)} maxLength={24} placeholder="24-character MongoDB ID" className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-violet-400"/></label>
        <label><span className="mb-1.5 block text-[11px] font-semibold text-slate-500">Entity ID</span><input value={filters.entityId} onChange={(event) => update('entityId', event.target.value)} maxLength={24} placeholder="24-character MongoDB ID" className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-violet-400"/></label>
        <label><span className="mb-1.5 block text-[11px] font-semibold text-slate-500">Request correlation ID</span><input value={filters.requestId} onChange={(event) => update('requestId', event.target.value)} maxLength={80} placeholder="Server-generated request ID" className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-violet-400"/></label>
        <label><span className="mb-1.5 block text-[11px] font-semibold text-slate-500">From date (local)</span><input type="date" value={filters.from} onChange={(event) => update('from', event.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-violet-400"/></label>
        <label><span className="mb-1.5 block text-[11px] font-semibold text-slate-500">To date (local)</span><input type="date" value={filters.to} onChange={(event) => update('to', event.target.value)} min={filters.from || undefined} className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-violet-400"/></label>
        <div className="flex items-end gap-2 sm:col-span-2 xl:col-span-4"><button type="submit" className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-violet-700"><Search size={14}/> Apply filters</button><button type="button" onClick={reset} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"><RefreshCw size={13}/> Reset</button></div>
      </form>

      {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>}
      <div className="flex items-center justify-between gap-3"><p className="text-xs text-slate-500">{data ? `${data.pagination.total.toLocaleString()} matching events` : 'Audit events'}</p><p className="text-[11px] text-slate-400">CSV export capped at 5,000 newest matching events</p></div>
      <div className="overflow-x-auto rounded-xl border border-slate-100">
        <table className="w-full min-w-[850px] text-left text-xs">
          <thead className="bg-slate-50 text-slate-500"><tr><th className="px-3 py-3 font-semibold">Timestamp</th><th className="px-3 py-3 font-semibold">Actor</th><th className="px-3 py-3 font-semibold">Action</th><th className="px-3 py-3 font-semibold">Entity</th><th className="px-3 py-3 font-semibold">Entity ID</th><th className="px-3 py-3 font-semibold">Metadata</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {loading && <tr><td colSpan={6} className="px-3 py-10 text-center text-slate-400">Loading audit events…</td></tr>}
            {!loading && data?.items.length === 0 && <tr><td colSpan={6} className="px-3 py-10 text-center text-slate-400">No audit events match these filters.</td></tr>}
            {!loading && data?.items.map((item) => { const actor = typeof item.actor === 'object' ? item.actor : undefined; return <tr key={item._id} className="align-top hover:bg-slate-50/70"><td className="whitespace-nowrap px-3 py-3 text-slate-500">{new Date(item.createdAt).toLocaleString()}</td><td className="px-3 py-3"><p className="font-semibold text-slate-700">{actor?.name || 'Unknown actor'}</p><p className="mt-0.5 text-[10px] text-slate-400">{actor?.role || '—'}</p></td><td className="px-3 py-3 font-mono text-violet-700">{item.action}</td><td className="px-3 py-3 text-slate-600">{item.entityType}</td><td className="max-w-40 truncate px-3 py-3 font-mono text-slate-500" title={item.entityId}>{item.entityId}</td><td className="max-w-64 px-3 py-3"><pre className="max-h-20 overflow-auto whitespace-pre-wrap break-all text-[10px] text-slate-500">{JSON.stringify(item.metadata || {})}</pre></td></tr>; })}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between gap-3"><p className="text-xs text-slate-400">Page {data?.pagination.page ?? page} of {Math.max(1, data?.pagination.totalPages ?? 1)}</p><div className="flex gap-2"><button type="button" onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={page <= 1 || loading} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 disabled:opacity-40">Previous</button><button type="button" onClick={() => setPage((value) => value + 1)} disabled={loading || page >= (data?.pagination.totalPages ?? 1)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 disabled:opacity-40">Next</button></div></div>
    </section>
  );
};

export default AuditLogExplorer;
