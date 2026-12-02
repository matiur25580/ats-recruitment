/*
 * Admin-only operational view of the transactional audit outbox.
 * Displays aggregate queue health and bounded failure diagnostics; never exposes event payloads.
 */
import { useCallback, useEffect, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Clock3, RefreshCw, ShieldAlert } from 'lucide-react';
import api from '../services/api';

type Operations = {
  generatedAt: string;
  counts: { pending: number; processing: number; delivered: number; dead: number };
  pendingAgeSeconds: number;
  processingAgeSeconds: number;
  latestDeliveryAt: string | null;
  alerts: { code: string; severity: 'critical' | 'warning'; message: string }[];
  recentDeadLetters: { action: string; attempts: number; lastErrorCode: string; createdAt: string }[];
};

const duration = (seconds: number) => {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
};

const AuditOperationsPanel = () => {
  const [data, setData] = useState<Operations | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const response = await api.get('/admin/audit-operations');
      setData(response.data);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, 30_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const metrics = data ? [
    { label: 'Pending', value: data.counts.pending, detail: `Oldest ${duration(data.pendingAgeSeconds)}`, icon: Clock3, tone: 'amber' },
    { label: 'Processing', value: data.counts.processing, detail: `Oldest lease ${duration(data.processingAgeSeconds)}`, icon: Activity, tone: 'blue' },
    { label: 'Delivered', value: data.counts.delivered, detail: data.latestDeliveryAt ? `Last ${new Date(data.latestDeliveryAt).toLocaleString()}` : 'No delivery yet', icon: CheckCircle2, tone: 'green' },
    { label: 'Dead letter', value: data.counts.dead, detail: 'Operator review required', icon: ShieldAlert, tone: 'rose' },
  ] : [];

  return (
    <section className="space-y-4 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><div className="flex items-center gap-2"><Activity size={18} className="text-violet-600"/><h2 className="font-bold">Audit pipeline operations</h2></div><p className="mt-1 text-xs text-slate-400">Queue health, retry pressure and delivery signals · refreshes every 30 seconds</p></div>
        <button type="button" onClick={() => void refresh()} disabled={loading} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"><RefreshCw size={14} className={loading ? 'animate-spin' : ''}/> Refresh</button>
      </div>
      {failed && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">Operational metrics are temporarily unavailable. Check API/database health and retry.</p>}
      {!data && loading && <p className="py-8 text-center text-sm text-slate-400">Loading audit pipeline metrics…</p>}
      {data && <>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {metrics.map((item) => { const Icon = item.icon; return <article key={item.label} className="rounded-xl border border-slate-100 bg-slate-50/70 p-4"><div className="flex items-center justify-between"><p className="text-xs font-semibold text-slate-500">{item.label}</p><Icon size={17} className={item.tone === 'amber' ? 'text-amber-600' : item.tone === 'blue' ? 'text-blue-600' : item.tone === 'green' ? 'text-emerald-600' : 'text-rose-600'}/></div><p className="mt-2 text-2xl font-extrabold tabular-nums text-slate-900">{item.value.toLocaleString()}</p><p className="mt-1 truncate text-[11px] text-slate-400">{item.detail}</p></article>; })}
        </div>
        <div className="space-y-2">
          <h3 className="text-sm font-bold text-slate-800">Operational alerts</h3>
          {data.alerts.length ? data.alerts.map((alert) => <div key={alert.code} role="status" className={`flex items-start gap-3 rounded-xl border px-4 py-3 text-sm ${alert.severity === 'critical' ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-amber-200 bg-amber-50 text-amber-800'}`}><AlertTriangle size={17} className="mt-0.5 shrink-0"/><div><p className="font-bold">{alert.severity === 'critical' ? 'Critical' : 'Warning'} · {alert.code.replaceAll('_', ' ')}</p><p className="mt-0.5 text-xs leading-5">{alert.message}</p></div></div>) : <p className="flex items-center gap-2 rounded-xl bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800"><CheckCircle2 size={17}/> No active audit pipeline alerts.</p>}
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between gap-3"><h3 className="text-sm font-bold text-slate-800">Recent dead-letter events</h3><span className="text-[11px] text-slate-400">Metadata only</span></div>
          {data.recentDeadLetters.length ? <div className="overflow-x-auto rounded-xl border border-slate-100"><table className="w-full min-w-[520px] text-left text-xs"><thead className="bg-slate-50 text-slate-500"><tr><th className="px-3 py-2.5 font-semibold">Action</th><th className="px-3 py-2.5 font-semibold">Attempts</th><th className="px-3 py-2.5 font-semibold">Error code</th><th className="px-3 py-2.5 font-semibold">Created</th></tr></thead><tbody className="divide-y divide-slate-100">{data.recentDeadLetters.map((event, index) => <tr key={`${event.createdAt}-${index}`}><td className="px-3 py-2.5 font-medium text-slate-700">{event.action}</td><td className="px-3 py-2.5 tabular-nums">{event.attempts}</td><td className="px-3 py-2.5 font-mono text-slate-500">{event.lastErrorCode}</td><td className="px-3 py-2.5 text-slate-500">{new Date(event.createdAt).toLocaleString()}</td></tr>)}</tbody></table></div> : <p className="rounded-xl border border-dashed border-slate-200 px-4 py-6 text-center text-xs text-slate-400">No dead-letter events recorded.</p>}
        </div>
        <p className="text-right text-[10px] text-slate-400">Snapshot generated {new Date(data.generatedAt).toLocaleTimeString()}</p>
      </>}
    </section>
  );
};

export default AuditOperationsPanel;
