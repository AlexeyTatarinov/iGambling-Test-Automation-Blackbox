/**
 * Web UI: runs, reports, defects, tests, sites and settings.
 *
 *   npm run ui      → http://127.0.0.1:8090
 *
 * HOST / PORT pick the address. On a server set UI_PASSWORD (login: UI_USER,
 * default "admin") and keep it behind HTTPS or a VPN: the reports contain
 * screenshots of the test account.
 */
import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import cron from 'node-cron';
import { loadSettings, type Settings } from '../config/settings';
import { authFile, loadSites, readSiteFile } from '../config/sites';
import { boundaryDeposits, expectedBonus, type DepositBonusRule } from '../lib/bonus-math';
import { getCatalog, invalidateCatalog } from '../lib/catalog';
import { testStates } from '../lib/defects';
import { sendTelegram } from '../lib/notify';
import { listRuns, readLog, readMeta, readRunTests, runPath, runs, RUNS } from '../lib/runner';
import { nextRuns, projectsFor, runSchedule, startScheduler } from '../lib/scheduler';
import {
  configHistory,
  editableEnvKeys,
  isConfigName,
  readConfig,
  readEnvFile,
  readHistoryFile,
  setTriage,
  writeConfig,
  writeEnvKeys,
  type Verdict,
} from '../lib/store';

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 8090);
const USER = process.env.UI_USER || 'admin';
const PASSWORD = process.env.UI_PASSWORD || '';
const local = ['127.0.0.1', 'localhost', '::1'].includes(HOST);

if (!local && !PASSWORD) {
  console.error(`HOST=${HOST} открывает интерфейс в сеть: задайте UI_PASSWORD в .env`);
  process.exit(1);
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));

app.use((req: Request, res: Response, next: NextFunction) => {
  if (!PASSWORD) return next();
  const [scheme, encoded] = (req.headers.authorization ?? '').split(' ');
  const [u, p] = scheme === 'Basic' && encoded ? Buffer.from(encoded, 'base64').toString().split(/:(.*)/s) : [];
  const same = (a = '', b = '') => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
  if (same(u, USER) && same(p, PASSWORD)) return next();
  res.set('WWW-Authenticate', 'Basic realm="iGambling QA"').status(401).send('Нужен логин');
});

const api = express.Router();
const wrap =
  (fn: (req: Request, res: Response) => unknown) =>
  async (req: Request, res: Response) => {
    try {
      const out = await fn(req, res);
      if (!res.headersSent) res.json(out ?? { ok: true });
    } catch (e) {
      res.status(400).json({ error: (e as Error).message });
    }
  };

// ---------- overview ----------

function sessions() {
  return loadSites().map((s) => {
    const f = authFile(s);
    const at = fs.existsSync(f) ? fs.statSync(f).mtime.toISOString() : undefined;
    const env = { ...process.env, ...readEnvFile() };
    const p = s.id.toUpperCase().replace(/[^A-Z0-9]/g, '_');
    return { site: s.id, savedAt: at, autoLogin: !!(env[`${p}_EMAIL`] && env[`${p}_PASSWORD`]) };
  });
}

api.get(
  '/status',
  wrap(() => ({
    active: runs.active,
    queued: runs.queued,
    schedules: schedulerOn ? nextRuns() : nextRuns().map((s) => ({ ...s, next: undefined })),
    schedulerOn,
    sessions: sessions(),
    sites: loadSites().map((s) => ({ id: s.id, baseUrl: s.baseUrl, geo: s.geo, currency: s.currency, languages: s.languages, proxy: !!({ ...process.env, ...readEnvFile() })[s.proxyEnv] })),
    serverTime: new Date().toISOString(),
  })),
);

// ---------- runs ----------

api.get('/runs', wrap((req) => listRuns().slice(0, Number(req.query.limit) || 100)));

api.post(
  '/runs',
  wrap((req) => {
    const b = req.body as { projects?: string[]; kinds?: string[]; sites?: string[]; targets?: string[]; grep?: string; label?: string };
    const projects = b.projects?.length ? b.projects : projectsFor(b.kinds ?? [], b.sites ?? []);
    const targets = (b.targets ?? []).filter((t) => /^tests\/[\w/.-]+\.ts(:\d+)?$/.test(t));
    return runs.enqueue({
      projects,
      targets,
      grep: b.grep?.trim() || undefined,
      label: b.label?.trim() || 'Ручной запуск',
      trigger: 'manual',
    });
  }),
);

api.get(
  '/runs/:id',
  wrap((req) => {
    const meta = readMeta(String(req.params.id));
    if (!meta) throw new Error('Прогон не найден');
    return { meta, tests: readRunTests(meta.id) };
  }),
);

api.get('/runs/:id/log', wrap((req) => readLog(String(req.params.id), Number(req.query.from) || 0)));

api.post(
  '/runs/:id/stop',
  wrap((req) => {
    if (!runs.stop(String(req.params.id))) throw new Error('Прогон уже завершён');
  }),
);

api.delete(
  '/runs/:id',
  wrap((req) => {
    const meta = readMeta(String(req.params.id));
    if (!meta) throw new Error('Прогон не найден');
    if (meta.status === 'running' || meta.status === 'queued') throw new Error('Сначала остановите прогон');
    fs.rmSync(runPath(meta.id), { recursive: true, force: true });
  }),
);

api.post(
  '/schedules/:id/run',
  wrap((req) => {
    const s = loadSettings().schedules.find((x) => x.id === req.params.id);
    if (!s) throw new Error('Расписание не найдено');
    return runSchedule(s);
  }),
);

// ---------- defects and triage ----------

api.get('/tests/state', wrap(() => testStates()));

api.put(
  '/triage',
  wrap((req) => {
    const { id, verdict, note, link } = req.body as { id: string; verdict: Verdict | null; note?: string; link?: string };
    if (!id) throw new Error('Нет id теста');
    if (verdict && !['site-bug', 'test-bug', 'environment', 'ignored'].includes(verdict)) throw new Error('Неизвестный вердикт');
    setTriage(id, verdict ? { verdict, note: note ?? '', link: link || undefined } : null);
  }),
);

// ---------- tests catalog ----------

api.get(
  '/catalog',
  wrap(async (req) => {
    if (req.query.refresh) invalidateCatalog();
    return getCatalog();
  }),
);

// ---------- config ----------

api.get(
  '/config/:name',
  wrap((req) => {
    const name = String(req.params.name);
    if (!isConfigName(name)) throw new Error('Неизвестный конфиг');
    return readConfig(name);
  }),
);

api.put(
  '/config/:name',
  wrap((req) => {
    const name = String(req.params.name);
    if (!isConfigName(name)) throw new Error('Неизвестный конфиг');
    if (name === 'settings') {
      for (const s of (req.body as Settings).schedules ?? []) {
        if (!cron.validate(s.cron)) throw new Error(`Расписание «${s.name}»: неверное cron-выражение ${s.cron}`);
      }
    }
    writeConfig(name, req.body);
    invalidateCatalog();
    if (name === 'settings' && schedulerOn) startScheduler();
  }),
);

api.get(
  '/config/:name/history',
  wrap((req) => {
    const name = String(req.params.name);
    if (!isConfigName(name)) throw new Error('Неизвестный конфиг');
    return configHistory(name);
  }),
);

api.get(
  '/config/:name/history/:file',
  wrap((req) => {
    const name = String(req.params.name);
    if (!isConfigName(name)) throw new Error('Неизвестный конфиг');
    return readHistoryFile(name, String(req.params.file));
  }),
);

// ---------- .env (write-only) ----------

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
      if (!allowed.has(k)) throw new Error(`Ключ ${k} нельзя менять из интерфейса`);
      if (/[\r\n]/.test(v)) throw new Error(`${k}: значение в одну строку`);
      if (k.startsWith('PROXY_') && v) {
        try {
          const u = new URL(v);
          if (!/^(https?|socks5):$/.test(u.protocol)) throw new Error();
        } catch {
          throw new Error(`${k}: формат http://user:pass@host:port или socks5://host:port`);
        }
      }
    }
    writeEnvKeys(values);
    invalidateCatalog();
  }),
);

api.post(
  '/telegram/test',
  wrap(async () => {
    await sendTelegram('✅ iGambling QA: проверка связи из интерфейса');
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

app.use('/api', api);
// Run folders: HTML reports, screenshots, traces, videos.
app.use('/files/runs', express.static(RUNS, { index: ['index.html'], fallthrough: false }));
app.use(express.static(path.join(__dirname, 'public')));

// SCHEDULER=off: only manual runs (handy when working on a local copy).
const schedulerOn = process.env.SCHEDULER !== 'off';
if (schedulerOn) startScheduler();
app.listen(PORT, HOST, () => {
  console.log(`iGambling QA UI: http://${HOST}:${PORT}${PASSWORD ? ' (с паролем)' : ''}${schedulerOn ? '' : ', расписание выключено'}`);
});
