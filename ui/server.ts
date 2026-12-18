/**
 * Web server: JSON API + the React app (built into ui/dist).
 *
 *   npm run ui      → http://127.0.0.1:8090
 *
 * Two roles:
 *   admin  — runs, triage, bugs, tests, sites, games, bonuses, settings, users;
 *   viewer — dashboard of confirmed bugs, their evidence and the PDF / Excel reports.
 * Access rules live here, on the server; the app only hides what a role cannot use.
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import cron from 'node-cron';
import { loadSettings, type Settings } from '../config/settings';
import { authFile, loadSites, readSiteFile } from '../config/sites';
import { withExplain } from '../lib/explain-results';
import { normalizeProxy } from '../lib/proxy';
import {
  audit,
  createUser,
  deleteUser,
  ensureAdmin,
  listUsers,
  login,
  logout,
  updateUser,
  userBySession,
  type Lang,
  type Role,
  type User,
} from '../lib/auth';
import { boundaryDeposits, expectedBonus, type DepositBonusRule } from '../lib/bonus-math';
import {
  addAnnotation,
  bugEvidence,
  dailyStats,
  deleteAnnotation,
  deleteBug,
  getBug,
  listBugs,
  runsWithBugCounts,
  saveBug,
  setTriage,
  testStates,
  viewerCanSee,
  type Verdict,
} from '../lib/bugs';
import { getCatalog, invalidateCatalog } from '../lib/catalog';
import { getDb } from '../lib/db';
import { fetchGithubRuns } from '../lib/github-runs';
import { trackerStatus, TRACKERS } from '../lib/integrations';
import { sendTelegram } from '../lib/notify';
import { excelReport, pdfReport } from '../lib/reports';
import { deleteRun, listRuns, readLog, readMeta, readRunTests, runs, RUNS } from '../lib/runner';
import { nextRuns, projectsFor, runSchedule, startScheduler } from '../lib/scheduler';
import {
  configHistory,
  editableEnvKeys,
  isConfigName,
  readConfig,
  readEnvFile,
  readHistoryFile,
  writeConfig,
  writeEnvKeys,
} from '../lib/store';

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 8090);
/** Behind HTTPS (reverse proxy): cookies only over HTTPS. */
const SECURE_COOKIES = process.env.SECURE_COOKIES === '1';
// SCHEDULER=off: only manual runs (handy when working on a local copy).
const schedulerOn = process.env.SCHEDULER !== 'off';
const DIST = path.join(__dirname, 'dist');
const COOKIE = 'qa_session';

getDb();
ensureAdmin();

const app = express();
app.disable('x-powered-by');
// Whose X-Forwarded-For to believe. In Docker the reverse proxy on the host is seen as a private address.
app.set('trust proxy', process.env.TRUST_PROXY || 'loopback');
app.get('/api/health', (_req, res) => {
  getDb().prepare('SELECT 1').get();
  res.json({ ok: true });
});
app.use(express.json({ limit: '4mb' }));
app.use((_req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'SAMEORIGIN' });
  next();
});

// ---------- session ----------

type Req = Request & { user?: User; token?: string };

function cookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
}

app.use((req: Req, _res, next) => {
  req.token = cookie(req, COOKIE);
  req.user = userBySession(req.token);
  next();
});

const signedIn = (req: Req, res: Response, next: NextFunction) =>
  req.user ? next() : res.status(401).json({ error: 'Sign in required' });
const adminOnly = (req: Req, res: Response, next: NextFunction) =>
  req.user?.role === 'admin' ? next() : res.status(403).json({ error: 'Admins only' });

const wrap =
  (fn: (req: Req, res: Response) => unknown) =>
  async (req: Req, res: Response) => {
    try {
      const out = await fn(req, res);
      if (!res.headersSent) res.json(out ?? { ok: true });
    } catch (e) {
      const err = e as Error & { status?: number };
      res.status(err.status ?? 400).json({ error: err.message });
    }
  };
const num = (v: unknown) => {
  const n = Number(v);
  if (!Number.isInteger(n)) throw new Error('Invalid id');
  return n;
};

// Simple brute-force brake: 10 failed logins per IP per 15 minutes.
const failures = new Map<string, { n: number; until: number }>();

const api = express.Router();

api.post(
  '/auth/login',
  wrap((req, res) => {
    const ip = req.ip ?? '';
    const f = failures.get(ip);
    if (f && f.n >= 10 && f.until > Date.now()) throw Object.assign(new Error('Too many attempts, try again later'), { status: 429 });
    const { username, password } = req.body as { username?: string; password?: string };
    const out = login(String(username ?? ''), String(password ?? ''));
    if (!out) {
      failures.set(ip, { n: (f && f.until > Date.now() ? f.n : 0) + 1, until: Date.now() + 15 * 60e3 });
      throw Object.assign(new Error('Wrong username or password'), { status: 401 });
    }
    failures.delete(ip);
    audit(out.user.username, 'login');
    res.cookie(COOKIE, out.token, { httpOnly: true, sameSite: 'lax', secure: SECURE_COOKIES, maxAge: 30 * 864e5, path: '/' });
    return out.user;
  }),
);

api.post(
  '/auth/logout',
  wrap((req, res) => {
    logout(req.token);
    res.clearCookie(COOKIE, { path: '/' });
  }),
);

api.get('/auth/me', signedIn, wrap((req) => req.user));

api.put(
  '/auth/me',
  signedIn,
  wrap((req) => {
    const { lang, password, currentPassword } = req.body as { lang?: Lang; password?: string; currentPassword?: string };
    if (password !== undefined) {
      if (!login(req.user!.username, String(currentPassword ?? ''))) throw new Error('Current password is wrong');
      audit(req.user!.username, 'password.change');
    }
    updateUser(req.user!.id, { lang, password });
  }),
);

// ---------- viewer + admin: confirmed bugs ----------

const viewerBug = (b: ReturnType<typeof listBugs>[number]) => b;

api.get(
  '/dashboard',
  signedIn,
  wrap((req) => {
    const all = listBugs();
    const visible = req.user!.role === 'admin' ? all : all.filter((b) => !b.closed);
    const tz = loadSites()[0]?.timezoneId ?? 'UTC';
    return {
      days: dailyStats(all, Number(req.query.days) || 30, tz),
      bugs: visible.map(viewerBug),
      runs: runsWithBugCounts(Number(req.query.runs) || 40),
      sites: loadSites().map((s) => ({ id: s.id, geo: s.geo, baseUrl: req.user!.role === 'admin' ? s.baseUrl : undefined })),
    };
  }),
);

api.get(
  '/bugs/:id',
  signedIn,
  wrap((req) => {
    const bug = getBug(num(req.params.id));
    if (!bug || (bug.closed && req.user!.role !== 'admin')) throw Object.assign(new Error('Bug not found'), { status: 404 });
    const evidence = withExplain(bugEvidence(bug)).map((r) => ({
      explain: r.explain,
      title: r.title,
      project: r.project,
      runId: r.runId,
      error: req.user!.role === 'admin' ? r.error : undefined,
      attachments: r.attachments.filter((a) => req.user!.role === 'admin' || /^(image|video)\//.test(a.contentType)),
      annotations: r.annotations,
    }));
    return { bug, evidence };
  }),
);

/** Screenshots, videos and traces by id; viewers only get evidence of confirmed bugs. */
api.get('/attachments/:id', signedIn, (req: Req, res: Response) => {
  const id = Number(req.params.id);
  const a = getDb().prepare('SELECT * FROM attachments WHERE id = ?').get(id) as any;
  if (!a || (req.user!.role !== 'admin' && !viewerCanSee(id))) return res.status(404).json({ error: 'Not found' });
  const file = path.resolve(RUNS, a.run_id, a.path);
  if (!file.startsWith(path.resolve(RUNS)) || !fs.existsSync(file)) return res.status(404).json({ error: 'File is gone' });
  res.type(a.content_type);
  res.set('Cache-Control', 'private, max-age=86400');
  res.sendFile(file);
});

api.get('/reports/bugs.xlsx', signedIn, async (req: Req, res: Response) => {
  try {
    const buf = await excelReport(langOf(req));
    res.attachment(`bugs-${new Date().toISOString().slice(0, 10)}.xlsx`).type('xlsx').send(buf);
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

api.get('/reports/bugs.pdf', signedIn, async (req: Req, res: Response) => {
  try {
    const buf = await pdfReport(langOf(req));
    res.attachment(`bugs-${new Date().toISOString().slice(0, 10)}.pdf`).type('pdf').send(buf);
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

function langOf(req: Req): Lang {
  const q = String(req.query.lang ?? '');
  return (['ru', 'uk', 'en'].includes(q) ? q : req.user!.lang) as Lang;
}

// ---------- admin only from here ----------

api.use(signedIn, adminOnly);

function sessions() {
  const env = { ...process.env, ...readEnvFile() };
  return loadSites().map((s) => {
    const f = authFile(s);
    const at = fs.existsSync(f) ? fs.statSync(f).mtime.toISOString() : undefined;
    const p = s.id.toUpperCase().replace(/[^A-Z0-9]/g, '_');
    return { site: s.id, savedAt: at, autoLogin: !!(env[`${p}_EMAIL`] && env[`${p}_PASSWORD`]) };
  });
}

api.get(
  '/status',
  wrap(() => {
    const env = { ...process.env, ...readEnvFile() };
    return {
      active: runs().active,
      queued: runs().queued,
      schedules: schedulerOn ? nextRuns() : nextRuns().map((s) => ({ ...s, next: undefined })),
      schedulerOn,
      sessions: sessions(),
      sites: loadSites().map((s) => ({
        id: s.id, baseUrl: s.baseUrl, geo: s.geo, currency: s.currency, languages: s.languages, proxy: !!env[s.proxyEnv],
      })),
      trackers: trackerStatus(),
      serverTime: new Date().toISOString(),
    };
  }),
);

// runs

api.get('/runs', wrap((req) => listRuns(Number(req.query.limit) || 100)));

api.post(
  '/runs',
  wrap((req) => {
    const b = req.body as { projects?: string[]; kinds?: string[]; sites?: string[]; targets?: string[]; grep?: string; label?: string };
    const projects = b.projects?.length ? b.projects : projectsFor(b.kinds ?? [], b.sites ?? []);
    const targets = (b.targets ?? []).filter((t) => /^tests\/[\w/.-]+\.ts(:\d+)?$/.test(t));
    const run = runs().enqueue({ projects, targets, grep: b.grep?.trim() || undefined, label: b.label?.trim() || 'Manual run', trigger: 'manual' });
    audit(req.user!.username, 'run.start', { id: run.id, projects });
    return run;
  }),
);

/** Downloads finished runs from the private GitHub repository. */
api.post(
  '/runs/github',
  wrap(async (req) => {
    const out = await fetchGithubRuns();
    if (out.imported.length) audit(req.user!.username, 'run.import', { ids: out.imported });
    return out;
  }),
);

api.get(
  '/runs/:id',
  wrap((req) => {
    const meta = readMeta(String(req.params.id));
    if (!meta) throw Object.assign(new Error('Run not found'), { status: 404 });
    return { meta, tests: withExplain(readRunTests(meta.id)) };
  }),
);

api.get('/runs/:id/log', wrap((req) => readLog(String(req.params.id), Number(req.query.from) || 0)));

api.post(
  '/runs/:id/stop',
  wrap((req) => {
    if (!runs().stop(String(req.params.id))) throw new Error('The run has already finished');
    audit(req.user!.username, 'run.stop', { id: req.params.id });
  }),
);

api.delete(
  '/runs/:id',
  wrap((req) => {
    const meta = readMeta(String(req.params.id));
    if (!meta) throw Object.assign(new Error('Run not found'), { status: 404 });
    if (meta.status === 'running' || meta.status === 'queued') throw new Error('Stop the run first');
    deleteRun(meta.id);
    audit(req.user!.username, 'run.delete', { id: meta.id });
  }),
);

api.post(
  '/schedules/:id/run',
  wrap((req) => {
    const s = loadSettings().schedules.find((x) => x.id === req.params.id);
    if (!s) throw new Error('Schedule not found');
    return runSchedule(s);
  }),
);

// tests, triage, bugs

api.get('/tests/state', wrap(() => withExplain(testStates())));

api.put(
  '/triage',
  wrap((req) => {
    const { id, verdict, note, link, bugId } = req.body as { id: string; verdict: Verdict | null; note?: string; link?: string; bugId?: number };
    if (!id) throw new Error('Test id is missing');
    if (verdict && !['site-bug', 'test-bug', 'environment', 'ignored'].includes(verdict)) throw new Error('Unknown verdict');
    if (bugId != null && !getBug(bugId)) throw new Error('Bug not found');
    setTriage(id, verdict ? { verdict, note, link, bugId } : null);
    audit(req.user!.username, 'triage', { id, verdict, bugId });
  }),
);

api.get('/bugs', wrap(() => listBugs()));

api.post(
  '/bugs',
  wrap((req) => {
    const { testIds = [], ...input } = req.body as { testIds?: string[]; title: string; description?: string; severity?: any };
    const id = saveBug(null, input);
    for (const t of testIds) setTriage(t, { verdict: 'site-bug', bugId: id });
    audit(req.user!.username, 'bug.create', { id, testIds });
    return getBug(id);
  }),
);

api.put(
  '/bugs/:id',
  wrap((req) => {
    const id = num(req.params.id);
    if (!getBug(id)) throw Object.assign(new Error('Bug not found'), { status: 404 });
    saveBug(id, req.body);
    audit(req.user!.username, 'bug.update', { id });
    return getBug(id);
  }),
);

api.delete(
  '/bugs/:id',
  wrap((req) => {
    deleteBug(num(req.params.id));
    audit(req.user!.username, 'bug.delete', { id: req.params.id });
  }),
);

api.post('/bugs/:id/annotations', wrap((req) => ({ id: addAnnotation(num(req.params.id), req.body) })));
api.delete('/annotations/:id', wrap((req) => deleteAnnotation(num(req.params.id))));

api.post(
  '/bugs/:id/tracker/:tracker',
  wrap(async (req) => {
    const bug = getBug(num(req.params.id));
    const tracker = TRACKERS.find((t) => t.id === req.params.tracker);
    if (!bug || !tracker) throw Object.assign(new Error('Not found'), { status: 404 });
    return tracker.createIssue(bug);
  }),
);

// catalog and config

api.get(
  '/catalog',
  wrap(async (req) => {
    if (req.query.refresh) invalidateCatalog();
    return getCatalog();
  }),
);

api.get(
  '/config/:name',
  wrap((req) => {
    const name = String(req.params.name);
    if (!isConfigName(name)) throw new Error('Unknown config');
    return readConfig(name);
  }),
);

api.put(
  '/config/:name',
  wrap((req) => {
    const name = String(req.params.name);
    if (!isConfigName(name)) throw new Error('Unknown config');
    if (name === 'settings') {
      for (const s of (req.body as Settings).schedules ?? []) {
        if (!cron.validate(s.cron)) throw new Error(`Schedule "${s.name}": invalid cron expression ${s.cron}`);
      }
    }
    writeConfig(name, req.body);
    invalidateCatalog();
    if (name === 'settings' && schedulerOn) startScheduler();
    audit(req.user!.username, 'config.write', { name });
  }),
);

api.get(
  '/config/:name/history',
  wrap((req) => {
    const name = String(req.params.name);
    if (!isConfigName(name)) throw new Error('Unknown config');
    return configHistory(name);
  }),
);

api.get(
  '/config/:name/history/:file',
  wrap((req) => {
    const name = String(req.params.name);
    if (!isConfigName(name)) throw new Error('Unknown config');
    return readHistoryFile(name, String(req.params.file));
  }),
);

api.post(
  '/bonus/preview',
  wrap((req) => {
    const { rule, currency, deposits } = req.body as { rule: DepositBonusRule; currency: string; deposits?: number[] };
    const list = [...new Set([...(deposits ?? []), ...boundaryDeposits(rule, currency)])].sort((a, b) => a - b);
    return list.map((deposit) => ({ deposit, ...expectedBonus(rule, deposit, currency) }));
  }),
);

// .env: write-only

api.get(
  '/env',
  wrap(() => {
    const env = { ...process.env, ...readEnvFile() };
    const ids = readSiteFile().sites.map((s) => s.id);
    return editableEnvKeys(ids).map((k) => ({ ...k, set: !!env[k.key], value: k.secret ? undefined : env[k.key] ?? '' }));
  }),
);

api.put(
  '/env',
  wrap((req) => {
    const ids = readSiteFile().sites.map((s) => s.id);
    const allowed = new Set(editableEnvKeys(ids).map((k) => k.key));
    const values = req.body as Record<string, string>;
    for (const [k, v] of Object.entries(values)) {
      if (!allowed.has(k)) throw new Error(`${k} cannot be changed from the UI`);
      if (/[\r\n]/.test(v)) throw new Error(`${k}: one line only`);
      if (k.startsWith('PROXY_') && v) {
        try {
          values[k] = normalizeProxy(v);
        } catch {
          throw new Error(`${k}: use host:port:user:pass, http://user:pass@host:port or socks5://host:port (no login)`);
        }
      }
    }
    writeEnvKeys(values);
    invalidateCatalog();
    audit(req.user!.username, 'env.write', { keys: Object.keys(values) });
  }),
);

api.post('/telegram/test', wrap(() => sendTelegram('✅ iGambling QA: test message from the UI')));

// users

api.get('/users', wrap(() => listUsers()));
api.post(
  '/users',
  wrap((req) => {
    const { username, password, role, lang } = req.body as { username: string; password: string; role: Role; lang?: Lang };
    const u = createUser(username, password, role, lang);
    audit(req.user!.username, 'user.create', { username, role });
    return u;
  }),
);
api.put(
  '/users/:id',
  wrap((req) => {
    updateUser(num(req.params.id), req.body);
    audit(req.user!.username, 'user.update', { id: req.params.id, fields: Object.keys(req.body) });
  }),
);
api.delete(
  '/users/:id',
  wrap((req) => {
    if (num(req.params.id) === req.user!.id) throw new Error('You cannot delete yourself');
    deleteUser(num(req.params.id));
    audit(req.user!.username, 'user.delete', { id: req.params.id });
  }),
);
api.get('/audit', wrap(() => getDb().prepare('SELECT * FROM audit ORDER BY id DESC LIMIT 300').all()));

app.use('/api', api);
app.use('/api', (_req, res) => res.status(404).json({ error: 'Unknown endpoint' }));

// Playwright HTML reports of whole runs: admin only.
app.use('/files/runs', (req: Req, res, next) => (req.user?.role === 'admin' ? next() : res.status(403).send('Admins only')));
app.use('/files/runs', express.static(RUNS, { index: ['index.html'], fallthrough: false }));

// The React app; every other path is a client-side route.
if (fs.existsSync(DIST)) {
  app.use(express.static(DIST, { index: false }));
  app.get(/.*/, (_req, res) => res.sendFile(path.join(DIST, 'index.html')));
} else {
  app.get('/', (_req, res) => res.send('The web app is not built yet: run "npm run build:web" (or "npm run dev:web" for development).'));
}

if (schedulerOn) startScheduler();
app.listen(PORT, HOST, () => {
  console.log(`iGambling QA: http://${HOST}:${PORT}${schedulerOn ? '' : ' (scheduler off)'}`);
});
