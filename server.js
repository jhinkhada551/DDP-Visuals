import express from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import puppeteer from 'puppeteer-core';
import nodemailer from 'nodemailer';
import { initDb, q, dbReady } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 200 * 1024 * 1024 } });
const PORT = Number(process.env.PORT || 4177);
const DIST = process.env.PUBLIC_DIR ? path.resolve(process.env.PUBLIC_DIR) : path.join(__dirname, 'dist');
const DATA_FILE = process.env.DATA_DIR
  ? path.join(path.resolve(process.env.DATA_DIR), 'templates-data.json')
  : path.join(__dirname, 'data', 'templates-data.json');

// The remote MySQL host is slow at returning large text columns (thumbnails,
// project JSON), so keep decoded copies in memory. They are tiny and this
// makes repeat dashboard loads instant. Caches are invalidated on save/delete.
const projectThumbCache = new Map(); // id -> { buf, mime }
const projectDataCache = new Map(); // id -> { item, ts }

// Wait for the database instead of returning 503 on a cold start / first login.
let dbInitPromise = null;
function ensureDb() {
  if (dbReady()) return Promise.resolve(true);
  if (!dbInitPromise) {
    dbInitPromise = initDb()
      .then(() => {
        console.log('[db] ready');
        return true;
      })
      .catch((err) => {
        console.error('[db] init failed:', err.message);
        dbInitPromise = null;
        return false;
      });
  }
  return dbInitPromise;
}

async function dbAvailable(res) {
  const ok = await ensureDb();
  if (!ok || !dbReady()) {
    res.status(503).json({ error: 'Database not ready. Check the server log and DB settings.' });
    return false;
  }
  return true;
}

app.disable('x-powered-by');
app.set('trust proxy', true);

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  // Windows
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Google\\Chrome\\Application\\chrome.exe') : null,
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  // Linux (containers)
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/snap/bin/chromium',
  // macOS
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
].filter(Boolean);

function findChrome() {
  for (const p of CHROME_CANDIDATES) {
    if (p && existsSync(p)) return p;
  }
  return null;
}

function uid(prefix = 'tpl') {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}${Date.now().toString(36).slice(-3)}`;
}

function appBaseUrl(req) {
  const env = process.env.APP_URL || process.env.PUBLIC_URL;
  if (env) return env.replace(/\/$/, '');
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https');
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost');
  return `${proto}://${host}`;
}

async function sendEmail({ to, subject, text, html }) {
  const from = process.env.EMAIL_FROM || process.env.SMTP_FROM || 'no-reply@ddprodvisuals.app';
  // SMTP
  if (process.env.SMTP_HOST) {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: String(process.env.SMTP_SECURE || '').toLowerCase() === 'true',
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '' } : undefined,
    });
    await transporter.sendMail({ from, to, subject, text, html });
    return { ok: true, provider: 'smtp' };
  }
  // Generic HTTP email API (Wasmer/custom)
  const apiUrl = process.env.EMAIL_API_URL || process.env.WASMER_EMAIL_API_URL;
  if (apiUrl) {
    const r = await fetch(apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(process.env.EMAIL_API_KEY ? { Authorization: `Bearer ${process.env.EMAIL_API_KEY}` } : {}) },
      body: JSON.stringify({ from, to, subject, text, html }),
    });
    if (!r.ok) throw new Error(`Email API ${r.status}`);
    return { ok: true, provider: 'http' };
  }
  console.log('[email:fallback]', { to, subject, text });
  return { ok: false, provider: 'log' };
}

async function loadData() {
  try {
    const raw = await fs.readFile(DATA_FILE, 'utf8');
    const d = JSON.parse(raw);
    return { templates: [], pending: [], usage: {}, adminSessions: {}, online: {}, users: [], userSessions: {}, userProjects: {}, ...d };
  } catch {
    return {
      templates: [],
      pending: [],
      usage: {},
      adminSessions: {},
      online: {},
      users: [],
      userSessions: {},
      userProjects: {},
    };
  }
}

async function saveData(data) {
  await fs.mkdir(path.dirname(DATA_FILE), { recursive: true });
  await fs.writeFile(DATA_FILE, JSON.stringify(data, null, 2), 'utf8');
}

const onlineById = new Map();
function cleanupOnline() {
  const now = Date.now();
  for (const [id, t] of onlineById.entries()) {
    if (now - t > 30000) onlineById.delete(id);
  }
}
setInterval(cleanupOnline, 10000);

app.use(express.json({ limit: '50mb' }));

app.get('/api/health', (_req, res) => {
  cleanupOnline();
  res.json({ ok: true, serverExport: !!findChrome(), chrome: findChrome(), online: onlineById.size });
});

app.post('/api/presence', async (req, res) => {
  const id = String(req.body?.id || '').slice(0, 128);
  if (id) onlineById.set(id, Date.now());
  cleanupOnline();
  let totalVisitors = 0;
  await ensureDb();
  if (dbReady() && id) {
    try {
      const now = Date.now();
      await q(
        `INSERT INTO visitors(id, first_seen, last_seen) VALUES ($1,$2,$3)
         ON DUPLICATE KEY UPDATE last_seen = VALUES(last_seen)`,
        [id, now, now],
      );
      const r = await q('SELECT COUNT(*) AS c FROM visitors');
      totalVisitors = Number(r.rows[0]?.c || 0);
    } catch (e) { console.error('[presence] db', e.message); }
  }
  res.json({ ok: true, online: onlineById.size, totalVisitors });
});

app.get('/api/stats', async (_req, res) => {
  cleanupOnline();
  let totalVisitors = 0;
  let totalUsers = 0;
  let totalProjects = 0;
  await ensureDb();
  if (dbReady()) {
    const [visitors, users, projects] = await Promise.allSettled([
      q('SELECT COUNT(*) AS c FROM visitors'),
      q('SELECT COUNT(*) AS c FROM users'),
      q('SELECT COUNT(*) AS c FROM user_projects'),
    ]);
    if (visitors.status === 'fulfilled') totalVisitors = Number(visitors.value.rows[0]?.c || 0);
    if (users.status === 'fulfilled') totalUsers = Number(users.value.rows[0]?.c || 0);
    if (projects.status === 'fulfilled') totalProjects = Number(projects.value.rows[0]?.c || 0);
    for (const r of [visitors, users, projects]) {
      if (r.status === 'rejected') console.error('[stats]', r.reason?.message || r.reason);
    }
  }
  res.json({ ok: true, online: onlineById.size, totalVisitors, totalUsers, totalProjects });
});

async function checkAdminDb(username, password) {
  const ready = await ensureDb();
  if (!ready || !dbReady()) return { ok: false, reason: 'db-not-ready' };
  const u = String(username || '').trim();
  const p = String(password || '');
  const passwordMatches = (stored) => {
    if (stored == null) return false;
    const value = String(stored);
    if (value === p) return true;
    // Support scrypt-hashed admin passwords as well as legacy plain ones.
    if (value.includes(':') && verifyPassword(p, value)) return true;
    return false;
  };
  try {
    const r = await q('SELECT * FROM admin LIMIT 50');
    for (const row of r.rows) {
      // Case 1: column named as username contains password
      for (const [k, v] of Object.entries(row)) {
        if (String(k).toLowerCase() === u.toLowerCase() && passwordMatches(v)) return { ok: true };
      }
      // Case 2: common username/password columns
      const uname = row.username ?? row.user ?? row.name ?? row.login;
      const pw = row.password ?? row.pass ?? row.pwd;
      if (uname != null && String(uname).toLowerCase() === u.toLowerCase() && passwordMatches(pw)) return { ok: true };
    }
    // Case 3: username might be a table name with password column (as described)
    if (/^[a-zA-Z0-9_]+$/.test(u)) {
      try {
        const t = await q(`SELECT * FROM \`${u}\` LIMIT 20`);
        for (const row of t.rows) {
          for (const v of Object.values(row)) if (passwordMatches(v)) return { ok: true };
        }
      } catch {}
    }
  } catch (e) {
    return { ok: false, reason: e.message };
  }
  return { ok: false, reason: 'no-match' };
}

app.post('/api/admin/login', async (req, res) => {
  const { username, password } = req.body || {};
  const u = String(username || '').trim();
  const p = String(password || '');

  // Give the pool a chance to finish connecting so the dashboard loads populated.
  await ensureDb();

  // Built-in recovery account + optional env override, always works.
  const envUser = String(process.env.ADMIN_USERNAME || '').trim();
  const envPass = String(process.env.ADMIN_PASSWORD || '');
  let allowed = (u === 'rotbart01' && p === 'rotbart01')
    || (u === 'admin' && p === 'rotbart01')
    || (envUser && envPass && u === envUser && p === envPass);

  // Try DB if available
  if (!allowed) {
    const dbCheck = await checkAdminDb(u, p);
    if (dbCheck.ok) allowed = true;
    if (!allowed && dbCheck.reason && dbCheck.reason !== 'no-match' && dbCheck.reason !== 'db-not-ready') {
      console.warn('[admin-login-db]', dbCheck.reason);
    }
  }

  if (allowed) {
    const token = crypto.randomBytes(24).toString('hex');
    const data = await loadData();
    data.adminSessions = data.adminSessions || {};
    // clean expired admin sessions while we are here
    const now = Date.now();
    for (const [t, exp] of Object.entries(data.adminSessions)) {
      if (!exp || Number(exp) < now) delete data.adminSessions[t];
    }
    data.adminSessions[token] = now + 1000 * 60 * 60 * 8;
    await saveData(data);
    res.json({ ok: true, token });
  } else {
    res.status(401).json({ error: 'Invalid admin username or password' });
  }
});

async function requireAdmin(req, res, next) {
  const token = String(req.headers['x-admin-token'] || '');
  const data = await loadData();
  const exp = data.adminSessions?.[token];
  if (!exp || Date.now() > exp) {
    res.status(401).json({ error: 'Admin auth required' });
    return;
  }
  req._adminData = data;
  req._adminToken = token;
  next();
}

app.get('/api/admin/users', requireAdmin, async (_req, res) => {
  if (!(await dbAvailable(res))) return;
  try {
    const r = await q(
      `SELECT u.id, u.username, u.email, u.created_at, u.email_verified,
              (SELECT COUNT(*) FROM user_projects p WHERE p.user_id = u.id) AS project_count
       FROM users u
       ORDER BY u.created_at DESC
       LIMIT 500`,
    );
    res.json({
      users: r.rows.map((u) => ({
        id: u.id,
        username: u.username,
        email: u.email || null,
        createdAt: Number(u.created_at),
        emailVerified: Number(u.email_verified) === 1,
        projectCount: Number(u.project_count || 0),
      })),
    });
  } catch (e) { console.error('[admin users]', e); res.status(500).json({ error: 'Failed to load users' }); }
});

app.get('/api/admin/projects', requireAdmin, async (_req, res) => {
  if (!(await dbAvailable(res))) return;
  try {
    const r = await q(
      `SELECT p.id, p.name, p.updated_at, p.user_id, u.username
       FROM user_projects p
       LEFT JOIN users u ON u.id = p.user_id
       ORDER BY p.updated_at DESC
       LIMIT 300`,
    );
    res.json({
      projects: r.rows.map((p) => ({
        id: p.id,
        name: p.name,
        updatedAt: Number(p.updated_at),
        userId: p.user_id,
        username: p.username || 'deleted user',
      })),
    });
  } catch (e) { console.error('[admin projects]', e); res.status(500).json({ error: 'Failed to load projects' }); }
});

app.post('/api/admin/users/create', requireAdmin, async (req, res) => {
  if (!(await dbAvailable(res))) return;
  const { username, password, email } = req.body || {};
  const u = String(username || '').trim().toLowerCase();
  const p = String(password || '');
  const em = String(email || '').trim().toLowerCase() || null;
  if (!/^[a-z0-9_-]{3,24}$/.test(u)) { res.status(400).json({ error: 'Username must be 3-24 chars: letters, numbers, _ -' }); return; }
  if (p.length < 4) { res.status(400).json({ error: 'Password must be at least 4 characters' }); return; }
  if (em && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) { res.status(400).json({ error: 'Valid email required' }); return; }
  try {
    const exists = await q('SELECT id FROM users WHERE username=$1 OR (email IS NOT NULL AND email=$2)', [u, em]);
    if (exists.rows[0]) { res.status(409).json({ error: 'Username or email already taken' }); return; }
    const id = uid('usr');
    await q('INSERT INTO users(id, username, email, password, email_verified, created_at) VALUES ($1,$2,$3,$4,1,$5)', [id, u, em, hashPassword(p), Date.now()]);
    res.json({ ok: true, user: { id, username: u, email: em, emailVerified: true, projectCount: 0, createdAt: Date.now() } });
  } catch (e) { console.error('[admin create user]', e); res.status(500).json({ error: 'Failed to create user' }); }
});

app.post('/api/admin/users/:id/password', requireAdmin, async (req, res) => {
  if (!(await dbAvailable(res))) return;
  const id = String(req.params.id || '');
  const password = String((req.body || {}).password || '');
  if (password.length < 4) { res.status(400).json({ error: 'Password must be at least 4 characters' }); return; }
  try {
    const r = await q('UPDATE users SET password=$1 WHERE id=$2', [hashPassword(password), id]);
    if (!r.rowCount) { res.status(404).json({ error: 'User not found' }); return; }
    await q('DELETE FROM user_sessions WHERE user_id=$1', [id]);
    res.json({ ok: true });
  } catch (e) { console.error('[admin reset password]', e); res.status(500).json({ error: 'Failed to reset password' }); }
});

app.post('/api/admin/users/:id/verify', requireAdmin, async (req, res) => {
  if (!(await dbAvailable(res))) return;
  const id = String(req.params.id || '');
  const verified = (req.body || {}).verified !== false;
  try {
    const r = await q('UPDATE users SET email_verified=$1, confirm_token=NULL, confirm_exp=NULL WHERE id=$2', [verified ? 1 : 0, id]);
    if (!r.rowCount) { res.status(404).json({ error: 'User not found' }); return; }
    if (!verified) await q('DELETE FROM user_sessions WHERE user_id=$1', [id]);
    res.json({ ok: true, emailVerified: verified });
  } catch (e) { console.error('[admin verify user]', e); res.status(500).json({ error: 'Failed to update user' }); }
});

app.delete('/api/admin/users/:id', requireAdmin, async (req, res) => {
  if (!(await dbAvailable(res))) return;
  const id = String(req.params.id || '');
  if (!id) { res.status(400).json({ error: 'User id required' }); return; }
  try {
    await q('DELETE FROM user_sessions WHERE user_id=$1', [id]);
    const owned = await q('SELECT id FROM user_projects WHERE user_id=$1', [id]);
    await q('DELETE FROM user_projects WHERE user_id=$1', [id]);
    for (const row of owned.rows) { projectThumbCache.delete(row.id); projectDataCache.delete(row.id); }
    const r = await q('DELETE FROM users WHERE id=$1', [id]);
    if (!r.rowCount) { res.status(404).json({ error: 'User not found' }); return; }
    res.json({ ok: true });
  } catch (e) { console.error('[admin delete user]', e); res.status(500).json({ error: 'Failed to delete user' }); }
});

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}
function verifyPassword(password, stored) {
  const [salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  const test = crypto.scryptSync(String(password), salt, 64).toString('hex');
  try { return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(test, 'hex')); } catch { return false; }
}
async function getUserFromReq(req) {
  const token = String(req.headers['x-user-token'] || req.query?.token || '');
  if (!token) return null;
  const ready = await ensureDb();
  if (!ready || !dbReady()) return null;
  try {
    const s = await q('SELECT user_id, exp FROM user_sessions WHERE token=$1', [token]);
    const session = s.rows[0];
    if (!session || Date.now() > Number(session.exp)) return null;
    const u = await q('SELECT id, username, email, email_verified, created_at FROM users WHERE id=$1', [session.user_id]);
    const user = u.rows[0];
    if (!user) return null;
    return { token, user: { id: user.id, username: user.username, email: user.email || null, emailVerified: Number(user.email_verified) === 1, createdAt: Number(user.created_at) } };
  } catch (e) { console.error('[auth]', e.message); return null; }
}

async function startUserSession(userId) {
  const token = crypto.randomBytes(24).toString('hex');
  await q('INSERT INTO user_sessions(token, user_id, exp) VALUES ($1,$2,$3)', [token, userId, Date.now() + 1000 * 60 * 60 * 24 * 30]);
  return token;
}

app.post('/api/user/register', async (req, res) => {
  if (!(await dbAvailable(res))) return;
  const { username, password, email } = req.body || {};
  const u = String(username || '').trim().toLowerCase();
  const p = String(password || '');
  const em = String(email || '').trim().toLowerCase();
  if (!/^[a-z0-9_-]{3,24}$/.test(u)) { res.status(400).json({ error: 'Username must be 3-24 chars: letters, numbers, _ -' }); return; }
  if (p.length < 6) { res.status(400).json({ error: 'Password must be at least 6 characters' }); return; }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) { res.status(400).json({ error: 'Valid email required' }); return; }
  try {
    const exists = await q('SELECT id FROM users WHERE username=$1 OR email=$2', [u, em]);
    if (exists.rows[0]) { res.status(409).json({ error: 'Username or email already in use' }); return; }
    const id = uid('usr');
    const confirmToken = crypto.randomBytes(24).toString('hex');
    const confirmExp = Date.now() + 1000 * 60 * 60 * 24;
    await q('INSERT INTO users(id, username, email, password, email_verified, confirm_token, confirm_exp, created_at) VALUES ($1,$2,$3,$4,0,$5,$6,$7)', [id, u, em, hashPassword(p), confirmToken, confirmExp, Date.now()]);
    const base = appBaseUrl(req);
    const confirmUrl = `${base}/#/confirm?token=${encodeURIComponent(confirmToken)}`;
    let mail = { ok: false, provider: 'log' };
    try {
      mail = await sendEmail({
        to: em,
        subject: 'Confirm your DD PROD VISUALS account',
        text: `Confirm your account: ${confirmUrl}\n\nThis link expires in 24 hours.`,
        html: `<p>Confirm your DD PROD VISUALS account:</p><p><a href="${confirmUrl}">${confirmUrl}</a></p><p>This link expires in 24 hours.</p>`,
      });
    } catch (mailErr) {
      console.error('[register-mail]', mailErr.message);
    }
    // No email transport configured: don't lock the new user out. Verify + log them in.
    if (!mail.ok) {
      await q('UPDATE users SET email_verified=1, confirm_token=NULL, confirm_exp=NULL WHERE id=$1', [id]);
      const token = await startUserSession(id);
      res.json({
        ok: true,
        needsConfirmation: false,
        token,
        user: { id, username: u, email: em, emailVerified: true, createdAt: Date.now() },
        message: 'Account created. You are logged in.',
      });
      return;
    }
    res.json({ ok: true, needsConfirmation: true, message: 'Account created. Check your email to confirm your account.' });
  } catch (e) { console.error('[register]', e); res.status(500).json({ error: 'Registration failed' }); }
});

app.post('/api/user/confirm', async (req, res) => {
  if (!(await dbAvailable(res))) return;
  const token = String((req.body || {}).token || req.query.token || '');
  if (!token) { res.status(400).json({ error: 'Token required' }); return; }
  try {
    const r = await q('SELECT id, confirm_exp FROM users WHERE confirm_token=$1', [token]);
    const user = r.rows[0];
    if (!user) { res.status(400).json({ error: 'Invalid or expired confirmation link' }); return; }
    if (Number(user.confirm_exp || 0) < Date.now()) { res.status(400).json({ error: 'Confirmation link expired' }); return; }
    await q('UPDATE users SET email_verified=1, confirm_token=NULL, confirm_exp=NULL WHERE id=$1', [user.id]);
    res.json({ ok: true, message: 'Email confirmed. You can now log in.' });
  } catch (e) { console.error('[confirm]', e); res.status(500).json({ error: 'Confirmation failed' }); }
});

app.post('/api/user/login', async (req, res) => {
  if (!(await dbAvailable(res))) return;
  const { username, password } = req.body || {};
  const u = String(username || '').trim().toLowerCase();
  const p = String(password || '');
  try {
    const r = await q('SELECT id, username, password, email_verified, email, created_at FROM users WHERE username=$1', [u]);
    const user = r.rows[0];
    if (!user || !verifyPassword(p, user.password)) { res.status(401).json({ error: 'Invalid username or password' }); return; }
    const verified = Number(user.email_verified) === 1 || !user.email;
    if (!verified) { res.status(403).json({ error: 'Please confirm your email before logging in.' }); return; }
    const token = await startUserSession(user.id);
    res.json({
      ok: true,
      token,
      user: {
        id: user.id,
        username: user.username,
        email: user.email || null,
        emailVerified: Number(user.email_verified) === 1,
        createdAt: Number(user.created_at),
      },
    });
  } catch (e) { console.error('[login]', e); res.status(500).json({ error: 'Login failed' }); }
});

app.post('/api/user/password', async (req, res) => {
  const auth = await getUserFromReq(req);
  if (!auth) { res.status(401).json({ error: 'Not logged in' }); return; }
  const { currentPassword, newPassword } = req.body || {};
  const np = String(newPassword || '');
  if (np.length < 6) { res.status(400).json({ error: 'New password must be at least 6 characters' }); return; }
  try {
    const r = await q('SELECT password FROM users WHERE id=$1', [auth.user.id]);
    const stored = r.rows[0]?.password;
    if (!stored || !verifyPassword(String(currentPassword || ''), stored)) { res.status(401).json({ error: 'Current password is incorrect' }); return; }
    await q('UPDATE users SET password=$1 WHERE id=$2', [hashPassword(np), auth.user.id]);
    await q('DELETE FROM user_sessions WHERE user_id=$1 AND token<>$2', [auth.user.id, auth.token]);
    res.json({ ok: true });
  } catch (e) { console.error('[change password]', e); res.status(500).json({ error: 'Failed to change password' }); }
});

app.get('/api/user/me', async (req, res) => {
  const auth = await getUserFromReq(req);
  if (!auth) { res.status(401).json({ error: 'Not logged in' }); return; }
  res.json({ ok: true, user: auth.user });
});

app.post('/api/user/logout', async (req, res) => {
  const auth = await getUserFromReq(req);
  if (auth && dbReady()) { try { await q('DELETE FROM user_sessions WHERE token=$1', [auth.token]); } catch {} }
  res.json({ ok: true });
});

app.get('/api/user/projects', async (req, res) => {
  const auth = await getUserFromReq(req);
  if (!auth) { res.status(401).json({ error: 'Not logged in' }); return; }
  try {
    // Do NOT select the LONGTEXT thumbnail here: it is the slowest column on
    // the remote host. Thumbnails stream lazily from the endpoint below.
    const r = await q('SELECT id, name, updated_at FROM user_projects WHERE user_id=$1 ORDER BY updated_at DESC LIMIT 50', [auth.user.id]);
    res.json({
      projects: r.rows.map(p => ({
        id: p.id,
        name: p.name,
        updatedAt: Number(p.updated_at),
        thumbnail: `/api/user/projects/${encodeURIComponent(p.id)}/thumbnail?token=${encodeURIComponent(auth.token)}`,
      })),
    });
  } catch (e) { console.error('[projects]', e); res.status(500).json({ error: 'Failed to load projects' }); }
});

app.get('/api/user/projects/:id/thumbnail', async (req, res) => {
  const auth = await getUserFromReq(req);
  if (!auth) { res.status(401).end(); return; }
  const id = String(req.params.id || '');
  const cached = projectThumbCache.get(id);
  if (cached) { res.set('Content-Type', cached.mime); res.set('Cache-Control', 'private, max-age=86400'); res.end(cached.buf); return; }
  try {
    const r = await q('SELECT thumbnail FROM user_projects WHERE id=$1 AND user_id=$2', [id, auth.user.id]);
    const raw = r.rows[0]?.thumbnail;
    if (!raw) { res.status(404).end(); return; }
    let buf; let mime = 'image/jpeg';
    const m = /^data:([^;]+);base64,([\s\S]*)$/.exec(String(raw));
    if (m) { mime = m[1]; buf = Buffer.from(m[2], 'base64'); }
    else { buf = Buffer.from(String(raw), 'binary'); }
    projectThumbCache.set(id, { buf, mime });
    res.set('Content-Type', mime);
    res.set('Cache-Control', 'private, max-age=86400');
    res.end(buf);
  } catch (e) { console.error('[thumb]', e); res.status(500).end(); }
});

app.post('/api/user/projects', async (req, res) => {
  const auth = await getUserFromReq(req);
  if (!auth) { res.status(401).json({ error: 'Not logged in' }); return; }
  const { id, name, project, thumbnail } = req.body || {};
  if (!project) { res.status(400).json({ error: 'project required' }); return; }
  const pid = String(id || uid('uprj'));
  const pname = String(name || project.name || 'Untitled');
  const now = Date.now();
  try {
    await q(
      `INSERT INTO user_projects(id, user_id, name, project, thumbnail, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON DUPLICATE KEY UPDATE
         name=VALUES(name),
         project=VALUES(project),
         thumbnail=COALESCE(VALUES(thumbnail), thumbnail),
         updated_at=VALUES(updated_at)`,
      [pid, auth.user.id, pname, JSON.stringify(project), thumbnail || null, now]
    );
    projectDataCache.delete(pid);
    if (thumbnail && /^data:([^;]+);base64,/.test(String(thumbnail))) {
      const m = /^data:([^;]+);base64,([\s\S]*)$/.exec(String(thumbnail));
      if (m) projectThumbCache.set(pid, { buf: Buffer.from(m[2], 'base64'), mime: m[1] });
    }
    res.json({ ok: true, project: { id: pid, name: pname, updatedAt: now, thumbnail: thumbnail || null } });
  } catch (e) { console.error('[save project]', e); res.status(500).json({ error: 'Failed to save project' }); }
});

app.get('/api/user/projects/:id', async (req, res) => {
  const auth = await getUserFromReq(req);
  if (!auth) { res.status(401).json({ error: 'Not logged in' }); return; }
  const id = String(req.params.id || '');
  const cached = projectDataCache.get(id);
  if (cached) { res.json({ project: cached.item }); return; }
  try {
    const r = await q('SELECT id, name, project, updated_at FROM user_projects WHERE id=$1 AND user_id=$2', [id, auth.user.id]);
    const item = r.rows[0];
    if (!item) { res.status(404).json({ error: 'Not found' }); return; }
    const proj = typeof item.project === 'string' ? JSON.parse(item.project) : item.project;
    const payload = {
      id: item.id,
      name: item.name,
      project: proj,
      thumbnail: `/api/user/projects/${encodeURIComponent(item.id)}/thumbnail?token=${encodeURIComponent(auth.token)}`,
      updatedAt: Number(item.updated_at),
    };
    projectDataCache.set(id, { item: payload, ts: Date.now() });
    res.json({ project: payload });
  } catch (e) { console.error('[get project]', e); res.status(500).json({ error: 'Failed to load project' }); }
});

app.delete('/api/user/projects/:id', async (req, res) => {
  const auth = await getUserFromReq(req);
  if (!auth) { res.status(401).json({ error: 'Not logged in' }); return; }
  const id = String(req.params.id || '');
  try {
    await q('DELETE FROM user_projects WHERE id=$1 AND user_id=$2', [id, auth.user.id]);
    projectThumbCache.delete(id);
    projectDataCache.delete(id);
    res.json({ ok: true });
  }
  catch (e) { console.error('[del project]', e); res.status(500).json({ error: 'Failed to delete project' }); }
});

app.get('/api/templates', async (_req, res) => {
  const data = await loadData();
  const usage = data.usage || {};
  const templates = (data.templates || []).filter(t => t.approved !== false);
  templates.sort((a, b) => (usage[b.id] || 0) - (usage[a.id] || 0));
  res.json({ templates, usage });
});

app.get('/api/templates/all', requireAdmin, (req, res) => {
  const data = req._adminData;
  res.json({ templates: data.templates || [], pending: data.pending || [], usage: data.usage || {}, online: onlineById.size });
});

app.post('/api/templates/publish', async (req, res) => {
  const auth = await getUserFromReq(req);
  if (!auth) { res.status(401).json({ error: 'Login required to publish templates' }); return; }
  const { name, creator, description, project, thumbnail } = req.body || {};
  if (!name || !project) {
    res.status(400).json({ error: 'name and project required' });
    return;
  }
  const data = await loadData();
  const id = uid('pub');
  data.pending = data.pending || [];
  data.pending.push({ id, name, creator: String(creator || auth.user.username), description: description || '', project, thumbnail: thumbnail || null, createdAt: Date.now(), userId: auth.user.id });
  await saveData(data);
  res.json({ ok: true, id });
});

app.post('/api/templates/:id/use', async (req, res) => {
  const id = String(req.params.id || '');
  const data = await loadData();
  data.usage = data.usage || {};
  data.usage[id] = (data.usage[id] || 0) + 1;
  await saveData(data);
  res.json({ ok: true, count: data.usage[id] });
});

app.post('/api/templates/:id/approve', requireAdmin, async (req, res) => {
  const id = String(req.params.id || '');
  const data = req._adminData;
  data.pending = data.pending || [];
  const idx = data.pending.findIndex(p => p.id === id);
  if (idx < 0) { res.status(404).json({ error: 'Not found' }); return; }
  const item = data.pending.splice(idx, 1)[0];
  data.templates = data.templates || [];
  data.templates.push({
    id: uid('tpl'),
    name: item.name,
    creator: item.creator,
    description: item.description,
    project: item.project,
    thumbnail: item.thumbnail,
    approved: true,
    publishedAt: Date.now(),
  });
  await saveData(data);
  res.json({ ok: true });
});

app.post('/api/templates/:id/reject', requireAdmin, async (req, res) => {
  const id = String(req.params.id || '');
  const data = req._adminData;
  data.pending = (data.pending || []).filter(p => p.id !== id);
  await saveData(data);
  res.json({ ok: true });
});

app.post('/api/templates/:id/delete', requireAdmin, async (req, res) => {
  const id = String(req.params.id || '');
  const data = req._adminData;
  data.templates = (data.templates || []).filter(t => t.id !== id);
  await saveData(data);
  res.json({ ok: true });
});

app.post('/api/templates/create', requireAdmin, async (req, res) => {
  const { name, creator, description, project, thumbnail } = req.body || {};
  if (!name || !project) { res.status(400).json({ error: 'name, project required' }); return; }
  const data = req._adminData;
  data.templates = data.templates || [];
  data.templates.push({
    id: uid('tpl'),
    name,
    creator: creator || 'Admin',
    description: description || '',
    project,
    thumbnail: thumbnail || null,
    approved: true,
    publishedAt: Date.now(),
  });
  await saveData(data);
  res.json({ ok: true });
});

app.post('/api/templates/:id/update', requireAdmin, async (req, res) => {
  const id = String(req.params.id || '');
  const { name, creator, description, project, thumbnail } = req.body || {};
  const data = req._adminData;
  const t = (data.templates || []).find(x => x.id === id);
  if (!t) { res.status(404).json({ error: 'Not found' }); return; }
  if (name !== undefined) t.name = name;
  if (creator !== undefined) t.creator = creator;
  if (description !== undefined) t.description = description;
  if (project !== undefined) t.project = project;
  if (thumbnail !== undefined) t.thumbnail = thumbnail;
  await saveData(data);
  res.json({ ok: true });
});

// Export endpoint (existing)
app.post('/api/export', upload.single('audio'), async (req, res) => {
  const chrome = findChrome();
  if (!chrome) {
    res.status(503).json({ error: 'No Chrome/Edge found on server for server-side export.' });
    return;
  }
  let project, settings;
  try {
    project = JSON.parse(req.body.project || '{}');
    settings = JSON.parse(req.body.settings || '{}');
  } catch {
    res.status(400).json({ error: 'Invalid project or settings JSON.' });
    return;
  }
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dd-export-'));
  const audioFile = req.file ? path.join(tmpDir, `audio${path.extname(req.file.originalname) || '.bin'}`) : null;
  if (audioFile && req.file) await fs.writeFile(audioFile, req.file.buffer);
  let browser;
  try {
    browser = await puppeteer.launch({
      executablePath: chrome,
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--autoplay-policy=no-user-gesture-required'],
    });
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 720 });
    const baseUrl = `http://127.0.0.1:${PORT}`;
    await page.goto(baseUrl, { waitUntil: 'networkidle2', timeout: 60000 });
    await page.waitForFunction(() => !!window.__DD_EXPORT__, { timeout: 60000 });
    let audioDataUrl = null;
    if (audioFile && req.file) {
      const b64 = req.file.buffer.toString('base64');
      audioDataUrl = `data:${req.file.mimetype || 'application/octet-stream'};base64,${b64}`;
    }
    const result = await page.evaluate(async ({ project, settings, audioDataUrl }) => {
      return await window.__DD_EXPORT__(project, settings, audioDataUrl);
    }, { project, settings, audioDataUrl });
    if (!result || !result.dataBase64) throw new Error(result?.error || 'Server export failed.');
    const buf = Buffer.from(result.dataBase64, 'base64');
    res.setHeader('Content-Type', result.mime || 'video/mp4');
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename || 'export.mp4'}"`);
    res.send(buf);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  } finally {
    if (browser) await browser.close().catch(() => {});
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
});

// Unknown API routes must return JSON, never the SPA shell.
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API route not found' });
});

// Serve the built Vite client (dist/) and fall back to index.html for client-side routes.
if (existsSync(path.join(DIST, 'index.html'))) {
  app.use(
    express.static(DIST, {
      index: false,
      setHeaders(res, filePath) {
        if (/[\\/]assets[\\/]/.test(filePath)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    }),
  );
  app.get(/^(?!\/api(?:\/|$)).*/, (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(DIST, 'index.html'));
  });
} else {
  app.get('/', (_req, res) => {
    res
      .status(503)
      .type('text')
      .send(`Client build not found at ${DIST}. Run "npm run build" first, then "npm start".`);
  });
}

// Central error handler so the API always answers with JSON.
app.use((err, _req, res, _next) => {
  console.error('[server-error]', err);
  if (res.headersSent) return;
  res.status(err?.status || 500).json({ error: err?.message || 'Internal server error' });
});

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`DD PROD VISUALS server running on http://0.0.0.0:${PORT}`);
  console.log(`Client: ${existsSync(path.join(DIST, 'index.html')) ? DIST : 'NOT BUILT (run npm run build)'}`);
  console.log(`Chrome: ${findChrome() || 'not found'}`);
});

// Kick off DB init immediately; requests that need it wait via ensureDb().
void ensureDb();

function shutdown(signal) {
  console.log(`[server] ${signal} received, shutting down`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 8000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));