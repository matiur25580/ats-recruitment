import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Laptop, LogOut, RefreshCw, ShieldCheck, Smartphone, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import api, { setAccessToken } from '../services/api';

type SessionItem = {
  id: string;
  userAgent: string;
  lastUsedAt: string;
  createdAt: string;
  expiresAt: string;
  current: boolean;
};

const formatDate = (value: string) => new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium', timeStyle: 'short',
}).format(new Date(value));

const Sessions = () => {
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const navigate = useNavigate();

  const loadSessions = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.get('/auth/sessions');
      setSessions(response.data);
    } catch {
      toast.error('Unable to load active sessions.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadSessions(); }, [loadSessions]);

  const revoke = async (session: SessionItem) => {
    setBusyId(session.id);
    try {
      await api.delete(`/auth/sessions/${session.id}`);
      if (session.current) {
        setAccessToken(null);
        localStorage.removeItem('user');
        toast.success('This session has been signed out.');
        navigate('/login', { replace: true });
        return;
      }
      toast.success('Session revoked.');
      await loadSessions();
    } catch {
      toast.error('Unable to revoke this session.');
    } finally {
      setBusyId('');
    }
  };

  const logout = async () => {
    try { await api.post('/auth/logout'); } catch { /* local credentials are cleared even if the network is unavailable */ }
    setAccessToken(null);
    localStorage.removeItem('user');
    navigate('/login', { replace: true });
  };

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 sm:px-6">
      <div className="mx-auto max-w-4xl">
        <Link to="/dashboard" className="inline-flex items-center gap-2 text-sm font-semibold text-slate-500 hover:text-slate-900"><ArrowLeft size={16}/> Back to dashboard</Link>
        <div className="mt-7 flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-violet-700"><ShieldCheck size={19}/><span className="text-sm font-semibold">Account security</span></div>
            <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-950">Active sessions</h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">Review devices signed in to your HireFlow account and revoke sessions you no longer recognize.</p>
          </div>
          <button onClick={() => void loadSessions()} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-100"><RefreshCw size={15}/> Refresh</button>
        </div>

        <section className="mt-7 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
            <h2 className="font-semibold text-slate-900">Signed-in devices</h2>
            <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">{sessions.length} active</span>
          </div>
          {loading ? <p className="px-5 py-10 text-center text-sm text-slate-500">Loading sessions…</p> :
            sessions.length === 0 ? <p className="px-5 py-10 text-center text-sm text-slate-500">No active sessions found.</p> :
            <ul className="divide-y divide-slate-100">
              {sessions.map((session) => (
                <li key={session.id} className="flex flex-col gap-4 px-5 py-5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-violet-50 text-violet-700"><Laptop size={20}/></span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold text-slate-900">{session.userAgent}</p>
                        {session.current && <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">This device</span>}
                      </div>
                      <p className="mt-1 text-xs text-slate-500">Last active: {formatDate(session.lastUsedAt)}</p>
                      <p className="mt-1 text-xs text-slate-400">Expires: {formatDate(session.expiresAt)}</p>
                    </div>
                  </div>
                  <button disabled={busyId === session.id} onClick={() => void revoke(session)} className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-rose-200 px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"><Trash2 size={15}/>{session.current ? 'Sign out this device' : 'Revoke session'}</button>
                </li>
              ))}
            </ul>
          }
        </section>
        <div className="mt-5 flex justify-end">
          <button onClick={() => void logout()} className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white hover:bg-slate-700"><LogOut size={16}/> Sign out this device</button>
        </div>
      </div>
    </main>
  );
};

export default Sessions;
