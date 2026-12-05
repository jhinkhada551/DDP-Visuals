import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  CheckCircle2, Clock, ExternalLink, FolderKanban, KeyRound, Layers, LayoutDashboard,
  LogOut, RefreshCw, Shield, Trash2, UserPlus, Users, XCircle,
} from 'lucide-react';
import { useStudio, normalizeProject } from '../store';
import {
  adminApprove, adminCreate, adminCreateUser, adminDelete, adminDeleteUser, adminListProjects, adminListUsers,
  adminLogin, adminReject, adminResetPassword, adminSetVerified, adminUpdate, fetchAllTemplates, fetchStats,
  type AdminProject, type AdminUser, type CommunityTemplate, type PendingTemplate,
} from '../api';
import { generateThumbnail } from '../thumbnail';
import { Brand } from './Brand';

const TOKEN_KEY = 'ddpv.admin.token';

type Tab = 'overview' | 'users' | 'templates' | 'pending';

const EMPTY_FORM = { name: '', creator: 'DJ ROTBART', description: '' };

export function AdminPage() {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY) || '');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<Tab>('overview');

  const [online, setOnline] = useState(0);
  const [statsLoading, setStatsLoading] = useState(false);
  const [stats, setStats] = useState({ totalUsers: 0, totalVisitors: 0, totalProjects: 0 });
  const [templates, setTemplates] = useState<CommunityTemplate[]>([]);
  const [pending, setPending] = useState<PendingTemplate[]>([]);
  const [usage, setUsage] = useState<Record<string, number>>({});
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [projects, setProjects] = useState<AdminProject[]>([]);

  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [projectJson, setProjectJson] = useState('');
  const [newUser, setNewUser] = useState({ username: '', email: '', password: '' });

  const logout = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY);
    setToken('');
    setUsers([]);
    setProjects([]);
    setTemplates([]);
    setPending([]);
  }, []);

  const refresh = useCallback(async (t = token) => {
    if (!t) return;
    setBusy(true);
    setStatsLoading(true);
    setError('');
    try {
      const data = await fetchAllTemplates(t);
      setTemplates(data.templates || []);
      setPending(data.pending || []);
      setUsage(data.usage || {});
      setOnline(data.online || 0);

      const [usersRes, projectsRes, statsRes] = await Promise.allSettled([
        adminListUsers(t),
        adminListProjects(t),
        fetchStats(),
      ]);
      if (usersRes.status === 'fulfilled') setUsers(usersRes.value.users || []);
      if (projectsRes.status === 'fulfilled') setProjects(projectsRes.value.projects || []);
      if (statsRes.status === 'fulfilled') {
        setStats({
          totalUsers: statsRes.value.totalUsers || 0,
          totalVisitors: statsRes.value.totalVisitors || 0,
          totalProjects: statsRes.value.totalProjects || 0,
        });
      }
    } catch (e: any) {
      const msg = e?.message || 'Failed to load';
      setError(msg === 'Failed to fetch' ? 'Cannot reach server API. Make sure the server is running (npm start).' : msg);
      if (String(msg).toLowerCase().includes('auth') || String(msg).includes('401')) logout();
    } finally { setBusy(false); setStatsLoading(false); }
  }, [token, logout]);

  useEffect(() => { if (token) void refresh(token); }, [token, refresh]);

  const doLogin = async () => {
    setBusy(true); setError('');
    try {
      const r = await adminLogin(username.trim(), password);
      localStorage.setItem(TOKEN_KEY, r.token);
      setUsername('');
      setPassword('');
      setToken(r.token);
    } catch (e: any) {
      const msg = e?.message || 'Login failed';
      if (msg === 'Failed to fetch') {
        setError('Cannot reach server API. Start the server with: npm start, then open the app on that server URL.');
      } else if (msg.includes('404') || msg.includes('405')) {
        setError(`Server API not reachable (${msg.includes('405') ? '405' : '404'}). Run the Node server (node server.js) so /api/* routes are handled.`);
      } else {
        setError(msg);
      }
    } finally { setBusy(false); }
  };

  const flash = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(''), 3200);
  };

  const readProjectFile = async (file: File) => {
    const text = await file.text();
    setProjectJson(text);
    try {
      const p = JSON.parse(text);
      if (p?.name && !form.name) setForm(f => ({ ...f, name: p.name }));
    } catch {}
  };

  const parseProject = () => {
    try { return normalizeProject(JSON.parse(projectJson)); } catch { return null; }
  };

  const createTemplate = async () => {
    const project = parseProject();
    if (!project || !form.name.trim()) { setError('Name and valid project JSON required'); return; }
    setBusy(true); setError('');
    try {
      const thumbnail = await generateThumbnail(project);
      await adminCreate(token, { name: form.name.trim(), creator: form.creator.trim() || 'Admin', description: form.description.trim(), project, thumbnail });
      setForm(EMPTY_FORM); setProjectJson(''); setEditId(null);
      await refresh();
      flash('Template published.');
    } catch (e: any) { setError(e.message || 'Create failed'); }
    finally { setBusy(false); }
  };

  const saveEdit = async () => {
    if (!editId) return;
    const project = projectJson.trim() ? parseProject() : undefined;
    if (projectJson.trim() && !project) { setError('Invalid project JSON'); return; }
    setBusy(true); setError('');
    try {
      const thumbnail = project ? await generateThumbnail(project) : undefined;
      await adminUpdate(token, editId, { name: form.name.trim(), creator: form.creator.trim(), description: form.description.trim(), ...(project ? { project } : {}), ...(thumbnail !== undefined ? { thumbnail } : {}) });
      setEditId(null); setProjectJson('');
      await refresh();
      flash('Template updated.');
    } catch (e: any) { setError(e.message || 'Update failed'); }
    finally { setBusy(false); }
  };

  const startEdit = (t: CommunityTemplate) => {
    setEditId(t.id);
    setForm({ name: t.name, creator: t.creator || '', description: t.description || '' });
    setProjectJson(JSON.stringify(t.project, null, 2));
    setTab('templates');
  };

  const approve = async (id: string) => { setBusy(true); try { await adminApprove(token, id); await refresh(); flash('Template approved.'); } catch (e: any) { setError(e.message); } finally { setBusy(false); } };
  const reject = async (id: string) => { setBusy(true); try { await adminReject(token, id); await refresh(); flash('Template rejected.'); } catch (e: any) { setError(e.message); } finally { setBusy(false); } };
  const del = async (id: string) => { if (!confirm('Delete this template?')) return; setBusy(true); try { await adminDelete(token, id); await refresh(); flash('Template deleted.'); } catch (e: any) { setError(e.message); } finally { setBusy(false); } };

  const regenThumb = async (t: CommunityTemplate) => {
    setBusy(true); setError('');
    try { const thumbnail = await generateThumbnail(t.project); await adminUpdate(token, t.id, { thumbnail }); await refresh(); flash('Thumbnail regenerated.'); }
    catch (e: any) { setError(e.message || 'Thumbnail failed'); } finally { setBusy(false); }
  };

  const createUser = async () => {
    if (!newUser.username.trim() || !newUser.password.trim()) { setError('Username and password required'); return; }
    setBusy(true); setError('');
    try {
      await adminCreateUser(token, newUser.username.trim(), newUser.password, newUser.email.trim() || undefined);
      setNewUser({ username: '', email: '', password: '' });
      await refresh();
      flash('User account created.');
    } catch (e: any) { setError(e?.message || 'Failed to create user'); }
    finally { setBusy(false); }
  };

  const resetUserPassword = async (u: AdminUser) => {
    const next = window.prompt(`New password for "${u.username}" (min 4 characters):`, '');
    if (next === null) return;
    if (next.length < 4) { setError('Password must be at least 4 characters'); return; }
    setBusy(true); setError('');
    try { await adminResetPassword(token, u.id, next); flash(`Password reset for ${u.username}. Sessions signed out.`); }
    catch (e: any) { setError(e?.message || 'Failed to reset password'); }
    finally { setBusy(false); }
  };

  const toggleVerified = async (u: AdminUser) => {
    setBusy(true); setError('');
    try { await adminSetVerified(token, u.id, !u.emailVerified); await refresh(); flash(`${u.username} marked ${u.emailVerified ? 'unverified' : 'verified'}.`); }
    catch (e: any) { setError(e?.message || 'Failed to update user'); }
    finally { setBusy(false); }
  };

  const deleteUser = async (u: AdminUser) => {
    if (!confirm(`Delete user "${u.username}" and all of their saved projects? This cannot be undone.`)) return;
    setBusy(true); setError('');
    try { await adminDeleteUser(token, u.id); await refresh(); flash(`Deleted user ${u.username}.`); }
    catch (e: any) { setError(e?.message || 'Failed to delete user'); }
    finally { setBusy(false); }
  };

  const useCurrentProject = () => {
    const p = useStudio.getState().project;
    setProjectJson(JSON.stringify(p, null, 2));
    if (!form.name) setForm(f => ({ ...f, name: p.name }));
  };

  const totalUses = useMemo(() => Object.values(usage).reduce((a, b) => a + b, 0), [usage]);

  if (!token) {
    return (
      <div className="admin-page">
        <div className="admin-card admin-card--login">
          <Brand />
          <h1>Admin Access</h1>
          <p>Sign in to manage users, templates and site activity.</p>
          {error && <div className="admin-error">{error}</div>}
          <form onSubmit={(e) => { e.preventDefault(); void doLogin(); }} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <label>Username<input value={username} onChange={e => setUsername(e.target.value)} autoComplete="username" autoFocus /></label>
            <label>Password<input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" /></label>
            <div className="admin-row">
              <button className="btn" type="submit" disabled={busy}>{busy ? 'Signing in...' : 'Login'}</button>
              <a className="btn btn--ghost" href="#/">Back to site</a>
            </div>
          </form>
          <small className="admin-hint">Recovery login: <code>rotbart01</code> / <code>rotbart01</code></small>
        </div>
      </div>
    );
  }

  const navItems: Array<{ id: Tab; label: string; icon: ReactNode; count?: number }> = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard size={15} /> },
    { id: 'users', label: 'Users', icon: <Users size={15} />, count: users.length },
    { id: 'templates', label: 'Templates', icon: <Layers size={15} />, count: templates.length },
    { id: 'pending', label: 'Pending', icon: <Clock size={15} />, count: pending.length },
  ];

  return (
    <div className="admin-page">
      <div className="admin-shell">
        <header className="admin-header">
          <div><Brand /><span className="admin-badge"><Shield size={12} /> ADMIN DASHBOARD</span></div>
          <div className="admin-row">
            <button className="btn btn--ghost btn--sm" onClick={() => refresh()} disabled={busy}><RefreshCw size={14} /> Refresh</button>
            <a className="btn btn--ghost btn--sm" href="#/"><ExternalLink size={14} /> Site</a>
            <button className="btn btn--ghost btn--sm" onClick={logout}><LogOut size={14} /> Logout</button>
          </div>
        </header>

        <nav className="admin-tabs" aria-label="Admin sections">
          {navItems.map(item => (
            <button key={item.id} className={`admin-tab ${tab === item.id ? 'is-active' : ''}`} onClick={() => setTab(item.id)}>
              {item.icon}<span>{item.label}</span>{typeof item.count === 'number' ? <em>{item.count}</em> : null}
            </button>
          ))}
        </nav>

        {error && <div className="admin-error">{error}</div>}
        {notice && <div className="admin-success">{notice}</div>}

        {tab === 'overview' && (
          <>
            <section className="admin-stats admin-stats--wide">
              <div className="admin-stat-card"><span>Online Now</span><strong>{online}</strong></div>
              <div className="admin-stat-card"><span>Users</span><strong>{statsLoading ? '…' : (stats.totalUsers || users.length)}</strong></div>
              <div className="admin-stat-card"><span>Saved Projects</span><strong>{statsLoading ? '…' : (stats.totalProjects || projects.length)}</strong></div>
              <div className="admin-stat-card"><span>Published</span><strong>{templates.length}</strong></div>
              <div className="admin-stat-card"><span>Pending</span><strong>{pending.length}</strong></div>
              <div className="admin-stat-card"><span>Template Uses</span><strong>{totalUses}</strong></div>
              <div className="admin-stat-card"><span>Total Visitors</span><strong>{statsLoading ? '…' : stats.totalVisitors}</strong></div>
            </section>

            <div className="admin-overview-grid">
              <section className="admin-section">
                <h2><Users size={16} /> Newest Users</h2>
                <div className="admin-list">
                  {busy && users.length === 0 && <div className="admin-empty">Loading accounts…</div>}
                  {!busy && users.length === 0 && <div className="admin-empty">No users yet. Create one in the Users tab.</div>}
                  {users.slice(0, 6).map(u => (
                    <div className="admin-item" key={u.id} style={{ gridTemplateColumns: '1fr auto' }}>
                      <div className="admin-item__body">
                        <strong>{u.username}</strong>
                        <span>{u.email || 'no email'} · joined {new Date(u.createdAt).toLocaleDateString()}</span>
                        <small>{u.projectCount} saved project{u.projectCount === 1 ? '' : 's'}</small>
                      </div>
                      <span className={`admin-badge ${u.emailVerified ? 'admin-badge--ok' : 'admin-badge--warn'}`}>{u.emailVerified ? 'VERIFIED' : 'UNVERIFIED'}</span>
                    </div>
                  ))}
                </div>
              </section>

              <section className="admin-section">
                <h2><FolderKanban size={16} /> Recent Projects</h2>
                <div className="admin-list">
                  {projects.length === 0 && <div className="admin-empty">No saved user projects yet.</div>}
                  {projects.slice(0, 6).map(p => (
                    <div className="admin-item" key={p.id} style={{ gridTemplateColumns: '1fr auto' }}>
                      <div className="admin-item__body">
                        <strong>{p.name}</strong>
                        <span>by {p.username}</span>
                        <small>{new Date(p.updatedAt).toLocaleString()}</small>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          </>
        )}

        {tab === 'users' && (
          <section className="admin-section">
            <h2><Users size={16} /> User Accounts ({users.length})</h2>
            <div className="admin-form admin-form--row" style={{ marginBottom: 16 }}>
              <input placeholder="Username" value={newUser.username} onChange={e => setNewUser({ ...newUser, username: e.target.value })} />
              <input placeholder="Email (optional)" type="email" value={newUser.email} onChange={e => setNewUser({ ...newUser, email: e.target.value })} />
              <input placeholder="Password" type="password" value={newUser.password} onChange={e => setNewUser({ ...newUser, password: e.target.value })} />
              <button className="btn btn--sm" onClick={createUser} disabled={busy}><UserPlus size={14} /> Create User</button>
            </div>
            <div className="admin-list">
              {busy && users.length === 0 && <div className="admin-empty">Loading accounts…</div>}
              {!busy && users.length === 0 && <div className="admin-empty">No users yet.</div>}
              {users.map(u => (
                <div className="admin-item" key={u.id} style={{ gridTemplateColumns: '1fr auto' }}>
                  <div className="admin-user">
                    <span className="admin-avatar">{u.username.slice(0, 1).toUpperCase()}</span>
                    <div className="admin-item__body">
                      <strong>{u.username}</strong>
                      <span>{u.email || 'no email'} · joined {new Date(u.createdAt).toLocaleString()}</span>
                      <small>{u.projectCount} project{u.projectCount === 1 ? '' : 's'} · ID {u.id}</small>
                    </div>
                  </div>
                  <div className="admin-row">
                    <span className={`admin-badge ${u.emailVerified ? 'admin-badge--ok' : 'admin-badge--warn'}`}>{u.emailVerified ? 'VERIFIED' : 'UNVERIFIED'}</span>
                    <button className="btn btn--ghost btn--sm" onClick={() => toggleVerified(u)} disabled={busy}>{u.emailVerified ? <XCircle size={14} /> : <CheckCircle2 size={14} />} {u.emailVerified ? 'Unverify' : 'Verify'}</button>
                    <button className="btn btn--ghost btn--sm" onClick={() => resetUserPassword(u)} disabled={busy}><KeyRound size={14} /> Password</button>
                    <button className="btn btn--ghost btn--sm admin-danger" onClick={() => deleteUser(u)} disabled={busy}><Trash2 size={14} /> Delete</button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {tab === 'templates' && (
          <>
            <section className="admin-section">
              <h2><Layers size={16} /> {editId ? 'Edit Template' : 'Create Template'}</h2>
              <div className="admin-form">
                <label>Name<input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></label>
                <label>Creator<input value={form.creator} onChange={e => setForm({ ...form, creator: e.target.value })} /></label>
                <label>Description<input value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} /></label>
                <label>Project JSON
                  <textarea value={projectJson} onChange={e => setProjectJson(e.target.value)} rows={8} placeholder="Paste project JSON or load file..." />
                </label>
                <div className="admin-row">
                  <input type="file" accept=".json,application/json" onChange={e => { const f = e.target.files?.[0]; if (f) void readProjectFile(f); e.currentTarget.value = ''; }} />
                  <button className="btn btn--ghost btn--sm" onClick={useCurrentProject} type="button">Use Current Studio Project</button>
                </div>
                <div className="admin-row">
                  {editId ? (
                    <>
                      <button className="btn" onClick={saveEdit} disabled={busy}>{busy ? '...' : 'Save Edit'}</button>
                      <button className="btn btn--ghost" onClick={() => { setEditId(null); setProjectJson(''); }} disabled={busy}>Cancel</button>
                    </>
                  ) : (
                    <button className="btn" onClick={createTemplate} disabled={busy}>{busy ? '...' : 'Create & Publish'}</button>
                  )}
                </div>
              </div>
            </section>

            <section className="admin-section">
              <h2>Published Templates ({templates.length})</h2>
              <div className="admin-list">
                {templates.length === 0 && <div className="admin-empty">No published community templates.</div>}
                {templates.map(t => (
                  <div className="admin-item" key={t.id}>
                    {t.thumbnail ? <img src={t.thumbnail} alt="" className="admin-thumb" /> : <div className="admin-thumb admin-thumb--empty">No thumb</div>}
                    <div className="admin-item__body">
                      <strong>{t.name}</strong>
                      <span>by {t.creator} · uses: {usage[t.id] || 0}</span>
                      <small>{t.description}</small>
                    </div>
                    <div className="admin-row">
                      <button className="btn btn--ghost btn--sm" onClick={() => startEdit(t)} disabled={busy}>Edit</button>
                      <button className="btn btn--ghost btn--sm" onClick={() => regenThumb(t)} disabled={busy}>Thumbnail</button>
                      <button className="btn btn--ghost btn--sm" onClick={() => del(t.id)} disabled={busy}>Delete</button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}

        {tab === 'pending' && (
          <section className="admin-section">
            <h2><Clock size={16} /> Pending Approvals ({pending.length})</h2>
            <div className="admin-list">
              {pending.length === 0 && <div className="admin-empty">No pending templates.</div>}
              {pending.map(p => (
                <div className="admin-item" key={p.id}>
                  {p.thumbnail ? <img src={p.thumbnail} alt="" className="admin-thumb" /> : <div className="admin-thumb admin-thumb--empty">No thumb</div>}
                  <div className="admin-item__body">
                    <strong>{p.name}</strong>
                    <span>by {p.creator}</span>
                    <small>{p.description}</small>
                  </div>
                  <div className="admin-row">
                    <button className="btn btn--sm" onClick={() => approve(p.id)} disabled={busy}>Approve</button>
                    <button className="btn btn--ghost btn--sm" onClick={() => reject(p.id)} disabled={busy}>Reject</button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
