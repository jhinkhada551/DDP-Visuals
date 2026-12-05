import { useEffect, useRef, useState } from 'react';
import { LogIn, LogOut, User, FolderOpen, Save, Trash2, LayoutDashboard } from 'lucide-react';
import { useUser } from '../userStore';
import { deleteUserProject, getUserProject, listUserProjects, saveUserProject, userConfirm } from '../api';
import { useStudio, normalizeProject } from '../store';
import { generateThumbnail } from '../thumbnail';

export function UserAuth() {
  const user = useUser(s => s.user);
  const loading = useUser(s => s.loading);
  const error = useUser(s => s.error);
  const login = useUser(s => s.login);
  const register = useUser(s => s.register);
  const logout = useUser(s => s.logout);
  const clearError = useUser(s => s.clearError);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [projects, setProjects] = useState<Array<{ id: string; name: string; updatedAt: number; thumbnail: string | null }>>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);

  const refreshProjects = async () => {
    try { const r = await listUserProjects(); setProjects(r.projects || []); } catch {}
  };

  useEffect(() => { if (projectsOpen && user) void refreshProjects(); }, [projectsOpen, user]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('mousedown', onDown); };
  }, [open]);

  useEffect(() => {
    const h = window.location.hash || '';
    const m = h.match(/[?&]token=([^&]+)/);
    if (h.startsWith('#/confirm') && m) {
      const token = decodeURIComponent(m[1]);
      setOpen(true); setMode('login'); setMsg('Confirming email...');
      userConfirm(token).then(r => { setMsg(r.message || 'Email confirmed. You can now log in.'); window.location.hash = '#/'; })
        .catch(e => setMsg(e?.message || 'Confirmation failed'));
    }
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('');
    try {
      if (mode === 'register') {
        const r = await register(username.trim(), password, email.trim());
        setMsg(r.message || 'Account created. Check your email to confirm your account.');
        if (!r.needsConfirmation) { setTimeout(() => { setOpen(false); setUsername(''); setPassword(''); setEmail(''); setMsg(''); }, 700); }
      } else {
        await login(username.trim(), password);
        setMsg('Login successful!');
        setTimeout(() => { setOpen(false); setUsername(''); setPassword(''); setEmail(''); setMsg(''); }, 700);
      }
    } catch (e: any) { setMsg(e?.message || (mode === 'register' ? 'Registration failed' : 'Invalid username or password')); }
  };

  const saveCurrent = async () => {
    if (!user) { setOpen(true); return; }
    setBusy(true); setMsg('');
    try {
      const p = useStudio.getState().project;
      const thumb = await generateThumbnail(p).catch(() => null);
      await saveUserProject({ name: p.name, project: p, thumbnail: thumb });
      await refreshProjects();
      setMsg('Saved to your projects');
    } catch (e: any) { setMsg(e?.message || 'Save failed'); }
    finally { setBusy(false); }
  };

  const openProject = async (id: string) => {
    setBusy(true); setMsg('');
    try {
      const r = await getUserProject(id);
      const normalized = normalizeProject({ ...r.project.project, id: `prj_${Date.now().toString(36)}` });
      useStudio.setState(s => ({ project: normalized, past: [...s.past, JSON.parse(JSON.stringify(s.project))].slice(-60), future: [], selectedId: null, toast: `Opened ${normalized.name}` }));
      setProjectsOpen(false);
    } catch (e: any) { setMsg(e?.message || 'Open failed'); }
    finally { setBusy(false); }
  };

  const removeProject = async (id: string) => {
    if (!confirm('Delete this saved project?')) return;
    setBusy(true);
    try { await deleteUserProject(id); await refreshProjects(); } catch (e: any) { setMsg(e?.message || 'Delete failed'); }
    finally { setBusy(false); }
  };

  return (
    <>
      {user ? (
        <div className="user-auth">
          <a className="btn btn--ghost btn--sm" href="#/dashboard" title="My dashboard"><LayoutDashboard size={14} /> Dashboard</a>
          <button className="btn btn--ghost btn--sm" onClick={() => setProjectsOpen(true)} title="My projects"><FolderOpen size={14} /> Projects</button>
          <button className="btn btn--ghost btn--sm" onClick={() => void saveCurrent()} disabled={busy} title="Save to my projects"><Save size={14} /></button>
          <span className="user-chip"><User size={13} /> {user.username}</span>
          <a className="icon-btn" href="#/dashboard" title="My dashboard"><LayoutDashboard size={14} /></a>
          <button className="icon-btn" onClick={() => void logout()} title="Logout"><LogOut size={14} /></button>
        </div>
      ) : (
        <div className="user-auth" ref={wrapRef} style={{ position: 'relative' }}>
          <button className="btn btn--ghost btn--sm" onClick={() => { clearError(); setMsg(''); setOpen(v => !v); }}><LogIn size={14} /> Login</button>
          {open && (
            <div className="login-popover">
              <div className="login-popover__title">{mode === 'login' ? 'Login' : 'Create Account'}</div>
              {(msg || error) && <div className={`login-popover__error ${(msg === 'Login successful!' || msg?.includes('Check your email') || msg?.includes('confirmed')) ? 'login-popover__success' : ''}`}>{msg || error}</div>}
              <form onSubmit={submit} className="login-popover__form">
                <input value={username} onChange={e => setUsername(e.target.value)} placeholder="Username" autoComplete="username" autoFocus />
                {mode === 'register' && <input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="Email" autoComplete="email" />}
                <input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
                <button className="btn btn--sm" type="submit" disabled={loading}>{loading ? '...' : (mode === 'login' ? 'Login' : 'Create Account')}</button>
              </form>
              <button className="link-btn" style={{ marginTop: 8, fontSize: 12, color: '#9aa', background: 'none', border: 'none', cursor: 'pointer' }} onClick={() => { setMode(m => m === 'login' ? 'register' : 'login'); setMsg(''); clearError(); }}>
                {mode === 'login' ? 'Need an account? Create one' : 'Already have an account? Login'}
              </button>
            </div>
          )}
        </div>
      )}

      {projectsOpen && user && (
        <div className="modal-backdrop" onClick={() => setProjectsOpen(false)}>
          <div className="modal-card" style={{ width: 'min(760px,100%)' }} onClick={e => e.stopPropagation()}>
            <h2>My Projects</h2>
            <p className="modal-sub">Your saved project history. Reopen any project anytime.</p>
            {msg && <div className="admin-error" style={{ background: 'rgba(80,200,120,.12)', borderColor: 'rgba(80,200,120,.3)', color: '#b7f0c8' }}>{msg}</div>}
            <div className="admin-row" style={{ marginBottom: 12 }}>
              <button className="btn btn--sm" onClick={() => void saveCurrent()} disabled={busy}><Save size={14} /> Save Current Project</button>
              <button className="btn btn--ghost btn--sm" onClick={() => void refreshProjects()} disabled={busy}>Refresh</button>
            </div>
            <div className="admin-list" style={{ maxHeight: '55vh', overflow: 'auto' }}>
              {projects.length === 0 && <div className="admin-empty">No saved projects yet.</div>}
              {projects.map(p => (
                <div className="admin-item" key={p.id}>
                  {p.thumbnail ? <img src={p.thumbnail} alt="" className="admin-thumb" /> : <div className="admin-thumb admin-thumb--empty">No thumb</div>}
                  <div className="admin-item__body">
                    <strong>{p.name}</strong>
                    <span>{new Date(p.updatedAt).toLocaleString()}</span>
                  </div>
                  <div className="admin-row">
                    <button className="btn btn--sm" onClick={() => void openProject(p.id)} disabled={busy}>Open</button>
                    <button className="btn btn--ghost btn--sm" onClick={() => void removeProject(p.id)} disabled={busy}><Trash2 size={14} /></button>
                  </div>
                </div>
              ))}
            </div>
            <div className="modal-actions"><button className="btn btn--ghost" onClick={() => setProjectsOpen(false)}>Close</button></div>
          </div>
        </div>
      )}
    </>
  );
}