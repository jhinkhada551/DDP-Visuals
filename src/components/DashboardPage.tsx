import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft, CalendarDays, CheckCircle2, FolderOpen, KeyRound, LayoutDashboard, LogOut,
  Mail, Play, RefreshCw, Save, Trash2, XCircle,
} from 'lucide-react';
import { Brand } from './Brand';
import { useUser } from '../userStore';
import { useStudio, normalizeProject } from '../store';
import { generateThumbnail } from '../thumbnail';
import {
  deleteUserProject, getUserProject, listUserProjects, saveUserProject, userChangePassword, userConfirm,
} from '../api';

type ProjectItem = { id: string; name: string; updatedAt: number; thumbnail: string | null };

export function DashboardPage() {
  const user = useUser(s => s.user);
  const loading = useUser(s => s.loading);
  const error = useUser(s => s.error);
  const login = useUser(s => s.login);
  const register = useUser(s => s.register);
  const logout = useUser(s => s.logout);
  const clearError = useUser(s => s.clearError);

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [form, setForm] = useState({ username: '', email: '', password: '' });
  const [msg, setMsg] = useState('');
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pw, setPw] = useState({ current: '', next: '' });

  const refreshProjects = useCallback(async () => {
    setProjectsLoading(true);
    try {
      const r = await listUserProjects();
      setProjects(r.projects || []);
    } catch {
      // One retry covers a cold server/database connection.
      try {
        await new Promise((resolve) => window.setTimeout(resolve, 1200));
        const r = await listUserProjects();
        setProjects(r.projects || []);
      } catch { /* keep whatever was already loaded */ }
    } finally {
      setProjectsLoading(false);
    }
  }, []);

  useEffect(() => {
    document.title = 'My Dashboard — DD PROD VISUALS';
    const h = window.location.hash || '';
    const m = h.match(/[?&]token=([^&]+)/);
    if (h.startsWith('#/confirm') && m) {
      userConfirm(decodeURIComponent(m[1]))
        .then(r => { setMsg(r.message || 'Email confirmed. You can log in now.'); window.location.hash = '#/dashboard'; })
        .catch(e => setMsg(e?.message || 'Confirmation failed'));
    }
  }, []);

  useEffect(() => { if (user) void refreshProjects(); }, [user, refreshProjects]);

  const submitAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('');
    clearError();
    try {
      if (mode === 'register') {
        const r = await register(form.username.trim(), form.password, form.email.trim());
        setMsg(r.message || 'Account created.');
        if (!r.needsConfirmation) setForm({ username: '', email: '', password: '' });
      } else {
        await login(form.username.trim(), form.password);
        setForm({ username: '', email: '', password: '' });
        setMsg('Login successful.');
      }
    } catch (e: any) {
      setMsg(e?.message || 'Authentication failed');
    }
  };

  const saveCurrent = async () => {
    setBusy(true); setMsg('');
    try {
      const p = useStudio.getState().project;
      const thumb = await generateThumbnail(p).catch(() => null);
      // Upsert by name so repeated saves update instead of piling up copies.
      const existing = projects.find(x => x.name === p.name);
      await saveUserProject({ id: existing?.id, name: p.name, project: p, thumbnail: thumb });
      await refreshProjects();
      setMsg(existing ? 'Project updated.' : 'Current studio project saved.');
    } catch (e: any) { setMsg(e?.message || 'Save failed'); }
    finally { setBusy(false); }
  };

  const openProject = async (id: string) => {
    setBusy(true); setMsg('');
    try {
      const r = await getUserProject(id);
      const normalized = normalizeProject({ ...r.project.project, id: `prj_${Date.now().toString(36)}` });
      useStudio.setState(s => ({
        project: normalized,
        past: [...s.past, JSON.parse(JSON.stringify(s.project))].slice(-60),
        future: [],
        selectedId: null,
        toast: `Opened ${normalized.name}`,
      }));
      window.location.hash = '#/studio';
    } catch (e: any) { setMsg(e?.message || 'Open failed'); }
    finally { setBusy(false); }
  };

  const removeProject = async (id: string) => {
    if (!confirm('Delete this saved project?')) return;
    setBusy(true);
    try { await deleteUserProject(id); await refreshProjects(); setMsg('Project deleted.'); }
    catch (e: any) { setMsg(e?.message || 'Delete failed'); }
    finally { setBusy(false); }
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setMsg('');
    try {
      await userChangePassword(pw.current, pw.next);
      setPw({ current: '', next: '' });
      setMsg('Password updated. Other sessions were signed out.');
    } catch (e: any) { setMsg(e?.message || 'Could not change password'); }
    finally { setBusy(false); }
  };

  if (!user) {
    return (
      <div className="admin-page">
        <div className="admin-card admin-card--login">
          <Brand />
          <h1>My Dashboard</h1>
          <p>{mode === 'login' ? 'Log in to open your saved projects and studio workspace.' : 'Create a free account to save projects to the cloud.'}</p>
          {(msg || error) && <div className={`admin-${error ? 'error' : 'success'}`}>{msg || error}</div>}
          <form onSubmit={submitAuth} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <label>Username<input value={form.username} onChange={e => setForm({ ...form, username: e.target.value })} autoComplete="username" autoFocus /></label>
            {mode === 'register' && <label>Email<input type="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} autoComplete="email" /></label>}
            <label>Password<input type="password" value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></label>
            <div className="admin-row">
              <button className="btn" type="submit" disabled={loading}>{loading ? 'Please wait...' : (mode === 'login' ? 'Login' : 'Create Account')}</button>
              <a className="btn btn--ghost" href="#/"><ArrowLeft size={14} /> Site</a>
            </div>
          </form>
          <button className="link-btn" type="button" onClick={() => { setMode(m => m === 'login' ? 'register' : 'login'); setMsg(''); clearError(); }}>
            {mode === 'login' ? 'Need an account? Create one' : 'Already have an account? Login'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="dashboard-page">
      <div className="dashboard-shell">
        <header className="admin-header">
          <div><Brand /><span className="admin-badge"><LayoutDashboard size={12} /> MY DASHBOARD</span></div>
          <div className="admin-row">
            <a className="btn btn--ghost btn--sm" href="#/studio"><Play size={14} /> Studio</a>
            <a className="btn btn--ghost btn--sm" href="#/"><ArrowLeft size={14} /> Site</a>
            <button className="btn btn--ghost btn--sm" onClick={() => void logout()}><LogOut size={14} /> Logout</button>
          </div>
        </header>

        {msg && <div className={`admin-${/fail|error|incorrect|invalid|could not/i.test(msg) ? 'error' : 'success'}`}>{msg}</div>}

        <section className="dashboard-hero">
          <div className="dashboard-avatar">{user.username.slice(0, 1).toUpperCase()}</div>
          <div>
            <h1>{user.username}</h1>
            <p>Welcome back. Everything you save in the studio shows up here.</p>
            <div className="dashboard-meta">
              <span><Mail size={13} /> {user.email || 'no email on file'}</span>
              <span>{user.emailVerified === false ? <XCircle size={13} /> : <CheckCircle2 size={13} />} {user.emailVerified === false ? 'Email unverified' : 'Account active'}</span>
              {user.createdAt ? <span><CalendarDays size={13} /> Member since {new Date(user.createdAt).toLocaleDateString()}</span> : null}
            </div>
          </div>
        </section>

        <section className="admin-stats">
          <div className="admin-stat-card"><span>Saved Projects</span><strong>{projectsLoading ? '…' : projects.length}</strong></div>
          <div className="admin-stat-card"><span>Account</span><strong className="admin-stat-text">{user.emailVerified === false ? 'Unverified' : 'Active'}</strong></div>
          <div className="admin-stat-card"><span>User ID</span><strong className="admin-stat-text">{user.id.slice(0, 12)}</strong></div>
          <div className="admin-stat-card"><span>Role</span><strong className="admin-stat-text">USER</strong></div>
        </section>

        <section className="admin-section">
          <div className="admin-section-head">
            <h2><FolderOpen size={16} /> My Projects ({projects.length})</h2>
            <div className="admin-row">
              <button className="btn btn--ghost btn--sm" onClick={() => void refreshProjects()} disabled={projectsLoading}><RefreshCw size={14} /> Refresh</button>
              <button className="btn btn--sm" onClick={() => void saveCurrent()} disabled={busy}><Save size={14} /> Save Current Project</button>
            </div>
          </div>
          <div className="dashboard-projects">
            {projectsLoading && projects.length === 0 && <div className="admin-empty">Loading your projects…</div>}
            {!projectsLoading && projects.length === 0 && <div className="admin-empty">No saved projects yet. Build something in the studio, then save it here.</div>}
            {projects.map(p => (
              <article className="dashboard-project" key={p.id}>
                {p.thumbnail ? <img src={p.thumbnail} alt="" loading="lazy" /> : <div className="dashboard-project__empty"><LayoutDashboard size={24} /></div>}
                <div className="dashboard-project__body">
                  <strong>{p.name}</strong>
                  <span>{new Date(p.updatedAt).toLocaleString()}</span>
                  <div className="admin-row">
                    <button className="btn btn--sm" onClick={() => void openProject(p.id)} disabled={busy}>Open</button>
                    <button className="btn btn--ghost btn--sm" onClick={() => void removeProject(p.id)} disabled={busy}><Trash2 size={14} /></button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className="admin-section">
          <h2><KeyRound size={16} /> Change Password</h2>
          <form className="admin-form admin-form--row" onSubmit={changePassword}>
            <input type="password" placeholder="Current password" value={pw.current} onChange={e => setPw({ ...pw, current: e.target.value })} autoComplete="current-password" />
            <input type="password" placeholder="New password (min 6)" value={pw.next} onChange={e => setPw({ ...pw, next: e.target.value })} autoComplete="new-password" />
            <button className="btn btn--sm" type="submit" disabled={busy || !pw.current || pw.next.length < 6}><KeyRound size={14} /> Update Password</button>
          </form>
        </section>
      </div>
    </div>
  );
}
