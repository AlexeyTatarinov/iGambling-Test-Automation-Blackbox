/**
 * Fills demo-data/ with believable history: 30 days of checks on two demo sites,
 * confirmed bugs (open, fixed, and ones that came back), triage and screenshots
 * of a made-up casino page with the problems marked. Used by scripts/demo.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { createUser } from '../lib/auth';
import { addAnnotation, saveBug, setTriage, type Severity, type Verdict } from '../lib/bugs';
import { getDb, tx } from '../lib/db';
import { RUNS } from '../lib/paths';

const SITES = ['demo-casino-co', 'demo-casino-br'] as const;
const DAYS = 30;

// Deterministic randomness: the demo looks the same on every machine.
let seed = 42;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32);

interface TestDef {
  kind: 'public' | 'auth';
  file: string;
  title: string;
  error: string;
  sites?: readonly string[];
}

/** Same shape as a Playwright "expected []" diff, so lib/explain.ts can read it. */
function found(message: string, items: Record<string, string>[]): string {
  const body = items.flatMap((o) => ['+   Object {', ...Object.entries(o).map(([k, v]) => `+     "${k}": ${JSON.stringify(v)},`), '+   },']);
  return [`Error: ${message}`, '', '- Array []', '+ Array [', ...body, '+ ]'].join('\n');
}

const TESTS: TestDef[] = [
  ...['es', 'en', 'pt'].map((l) => ({
    kind: 'public' as const,
    file: 'tests/public/web.spec.ts',
    title: `home page /${l} loads without errors`,
    error: found('failed requests to the site', [{ kind: 'http-error', text: '404', url: 'https://demo-casino.example/static/fonts/display-bold.woff2' }]),
  })),
  {
    kind: 'public',
    file: 'tests/public/web.spec.ts',
    title: 'no amount is missing next to a currency (home page)',
    error: found('currency shown without an amount', [{ code: 'COP', context: 'ID 48••••••2 COP' }, { code: 'COP', context: 'ID 71••••••5 COP' }]),
  },
  { kind: 'public', file: 'tests/public/web.spec.ts', title: 'unknown URL answers 404', error: 'Error: /es/qa-check-missing-page answered 303 → redirects to /es/' },
  {
    kind: 'public',
    file: 'tests/public/web.spec.ts',
    title: 'hreflang alternates are declared',
    error: 'Error: locator.evaluateAll: Execution context was destroyed, most likely because of a navigation',
  },
  ...['es', 'en', 'pt'].map((l) => ({
    kind: 'public' as const,
    file: 'tests/public/i18n.spec.ts',
    title: `visible text is in ${l} (logged out)`,
    error: found(`untranslated or broken text on /${l} pages`, [{ page: `/${l}/promo`, problem: `looks like en, page language is ${l}`, text: 'and claim your reward today!' }]),
  })),
  { kind: 'public', file: 'tests/public/mirrors.spec.ts', title: 'mirrors are up and serve the same site', error: 'Error: https://mirror.demo-casino.example <title> differs from the main site\n\nReceived: "November promo"' },
  ...['Pragmatic Play', '3 Oaks', 'TaDa'].map((p) => ({
    kind: 'public' as const,
    file: 'tests/public/games-demo.spec.ts',
    title: `demo: ${p} – ${p.toLowerCase().replace(/\W+/g, '-')}-demo`,
    error: 'Error: game iframe did not appear',
  })),
  {
    kind: 'auth',
    file: 'tests/auth/balance.spec.ts',
    title: 'header balance equals the wallet API',
    error: 'Error: header shows "120.000 COP", API available = 95500',
  },
  { kind: 'auth', file: 'tests/auth/balance.spec.ts', title: 'money amounts use one format across the page', error: 'Error: thousands separators mixed on the page: {".":["1.000 COP"],",":["1,000 COP"]}' },
  {
    kind: 'auth',
    file: 'tests/auth/promotions.spec.ts',
    title: 'offers match the account currency and are well-formed',
    error: found('offers', [{ id: '1201', problem: 'title shows ARS, account currency is COP', title: 'Apuesta gratis 5.000 ARS' }, { id: '1202', problem: 'title shows ARS, account currency is COP', title: 'Giros gratis 2.000 ARS' }]),
  },
  { kind: 'auth', file: 'tests/auth/bonus.spec.ts', title: 'welcome bonus is credited as in the T&C', error: 'Error: expected bonus 50.000 COP, got 45.000 COP' },
];

const key = (t: TestDef) => `${t.file.replace(/^tests\//, '')} › ${t.title}`;
const testId = (site: string, t: TestDef) => `${site}:${t.kind}|${key(t)}`;
const find = (title: string) => TESTS.find((t) => t.title === title)!;

/** Days ago (inclusive ranges) when each bug is present. */
interface BugDef {
  title: string;
  severity: Severity;
  description: string;
  tests: { site: string; title: string }[];
  present: [number, number][];
  shot: string;
  /** data-mark of the element to highlight on the screenshot. */
  mark: { target: string; note: string };
  closed?: boolean;
}

const BUGS: BugDef[] = [
  {
    title: 'Latest winners show a currency without the amount',
    severity: 'high',
    description:
      'Home page, "Latest winners" strip: some cards show only "COP" with no amount.\nSteps: open /es, look at the strip under the banner.\nExpected: every win has an amount.',
    tests: SITES.map((site) => ({ site, title: 'no amount is missing next to a currency (home page)' })),
    present: [[25, 0]],
    shot: 'home',
    mark: { target: 'winners', note: 'No amount, only the currency' },
  },
  {
    title: 'English sentence on the Portuguese promo page',
    severity: 'medium',
    description: '/pt/promo ends the hero text with "and claim your reward today!" in English.',
    tests: [{ site: 'demo-casino-br', title: 'visible text is in pt (logged out)' }],
    present: [
      [20, 12],
      [5, 0],
    ],
    shot: 'promo',
    mark: { target: 'english', note: 'English text on /pt' },
  },
  {
    title: 'Header balance differs from the wallet after a deposit',
    severity: 'critical',
    description: 'After a deposit the header kept the old balance until a page reload.',
    tests: [{ site: 'demo-casino-co', title: 'header balance equals the wallet API' }],
    present: [[14, 9]],
    shot: 'balance',
    mark: { target: 'balance', note: 'Old balance: wallet says 95.500' },
  },
  {
    title: 'Font file returns 404 on every page',
    severity: 'low',
    description: 'GET /static/fonts/display-bold.woff2 → 404 on all pages and languages.',
    tests: SITES.flatMap((site) => ['es', 'en', 'pt'].map((l) => ({ site, title: `home page /${l} loads without errors` }))),
    present: [[30, 0]],
    shot: 'home',
    mark: { target: 'title', note: 'Title falls back to a system font' },
  },
  {
    title: 'Free bet offers in ARS on a COP account',
    severity: 'high',
    description: 'Promotions list offers in Argentine pesos to a Colombian account.',
    tests: [{ site: 'demo-casino-co', title: 'offers match the account currency and are well-formed' }],
    present: [
      [28, 22],
      [16, 13],
      [3, 0],
    ],
    shot: 'offers',
    mark: { target: 'ars', note: 'ARS on a COP account' },
  },
  {
    title: 'Unknown pages redirect to the home page instead of 404',
    severity: 'medium',
    description: 'Any unknown path answers 303 → /es/ (soft 404): search engines index the home page under random URLs.',
    tests: [{ site: 'demo-casino-co', title: 'unknown URL answers 404' }],
    present: [[30, 0]],
    shot: 'notfound',
    mark: { target: 'url', note: 'Unknown URL shows the home page' },
  },
  {
    title: 'Mirror shows last month’s banner',
    severity: 'low',
    description: 'The mirror serves a cached home page. Agreed with the team: not a bug, mirrors are cached for 30 days.',
    tests: [{ site: 'demo-casino-co', title: 'mirrors are up and serve the same site' }],
    present: [[24, 18]],
    shot: 'home',
    mark: { target: 'title', note: 'Old banner' },
    closed: true,
  },
];

/** Failures that are not site bugs. */
const OTHER: { site: string; title: string; verdict: Verdict; note: string; failing: (day: number) => boolean }[] = [
  { site: 'demo-casino-co', title: 'hreflang alternates are declared', verdict: 'test-bug', note: 'The page navigates while the test reads <link> tags; wait for load first.', failing: (d) => d <= 6 },
  // Not reviewed yet: what the admin sees on the Failures page.
  { site: 'demo-casino-co', title: 'money amounts use one format across the page', verdict: 'site-bug', note: '', failing: (d) => d <= 1 },
  { site: 'demo-casino-br', title: 'welcome bonus is credited as in the T&C', verdict: 'site-bug', note: '', failing: (d) => d === 0 },
  { site: 'demo-casino-br', title: 'demo: TaDa – tada-demo', verdict: 'environment', note: 'The provider blocks the proxy IP range now and then.', failing: (d) => d % 4 === 1 },
];

const isPresent = (b: BugDef, daysAgo: number) => b.present.some(([from, to]) => daysAgo <= from && daysAgo >= to);

export async function seedDemo(dir: string): Promise<void> {
  console.log('Building demo data…');
  writeConfig(dir);
  const shots = await makeScreenshots(path.join(RUNS, '_shots'));
  const db = getDb();

  createUser('viewer', 'demo-viewer-2026', 'viewer', 'en');

  const bugIds = BUGS.map((b) => {
    const id = saveBug(null, { title: b.title, description: b.description, severity: b.severity, closed: b.closed });
    for (const t of b.tests) setTriage(testId(t.site, find(t.title)), { verdict: 'site-bug', bugId: id });
    return id;
  });
  for (const o of OTHER) if (o.note) setTriage(testId(o.site, find(o.title)), { verdict: o.verdict, note: o.note });

  const insRun = db.prepare(`INSERT INTO runs (id,label,trigger,schedule_id,projects,targets,status,created_at,started_at,finished_at,exit_code,
    passed,failed,flaky,skipped,total,duration,errors,has_html) VALUES (?,?,?,?,?,'[]',?,?,?,?,?,?,?,?,?,?,?,'[]',0)`);
  const insRes = db.prepare(`INSERT INTO results (run_id,test_id,project,site,kind,key,file,line,title,status,duration,retries,error,skip_reason)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,NULL)`);
  const insAtt = db.prepare('INSERT INTO attachments (run_id,test_id,name,content_type,path) VALUES (?,?,?,?,?)');
  const lastShot = new Map<number, number>(); // bug index → attachment id in its latest present run

  const now = new Date();
  now.setUTCMinutes(0, 0, 0);
  tx(() => {
    for (let daysAgo = DAYS; daysAgo >= 0; daysAgo--) {
      for (const hour of [6, 18]) {
        const start = new Date(now);
        start.setUTCDate(start.getUTCDate() - daysAgo);
        start.setUTCHours(hour, 15, 0, 0);
        if (start > new Date()) continue;
        const id = `${start.toISOString().replace(/[-:]/g, '').slice(0, 13).replace('T', '-')}15-demo`;
        let passed = 0, failed = 0, flaky = 0;
        const projects = SITES.flatMap((s) => [`${s}:public`, `${s}:auth`]);
        const rows: { tid: string; t: TestDef; site: string; line: number; status: 'passed' | 'failed' | 'flaky'; bugIdx: number }[] = [];
        TESTS.forEach((t, line) => {
          for (const site of SITES) {
            const bugIdx = BUGS.findIndex((b) => b.tests.some((x) => x.site === site && x.title === t.title));
            const other = OTHER.find((o) => o.site === site && o.title === t.title);
            let status: 'passed' | 'failed' | 'flaky' = 'passed';
            if (bugIdx >= 0 && isPresent(BUGS[bugIdx], daysAgo)) status = 'failed';
            else if (other?.failing(daysAgo)) status = 'failed';
            else if (rnd() < 0.03) status = 'flaky';
            if (status === 'failed') failed++;
            else if (status === 'flaky') flaky++;
            else passed++;
            rows.push({ tid: testId(site, t), t, site, line, status, bugIdx });
          }
        });
        const duration = Math.round(260_000 + rnd() * 90_000);
        // The run first: results reference it.
        insRun.run(id, hour === 6 ? 'Morning check · all sites' : 'Evening check · all sites', 'schedule', hour === 6 ? 'morning' : 'evening',
          JSON.stringify(projects), failed ? 'failed' : 'passed', start.toISOString(), start.toISOString(),
          new Date(start.getTime() + duration).toISOString(), failed ? 1 : 0, passed, failed, flaky, 0, passed + failed + flaky, duration);
        for (const { tid, t, site, line, status, bugIdx } of rows) {
          insRes.run(id, tid, `${site}:${t.kind}`, site, t.kind, key(t), t.file, 10 + line * 7, t.title, status,
            Math.round(2000 + rnd() * 9000), status === 'passed' ? 0 : 1, status === 'failed' ? t.error : null);
          if (status === 'failed' && bugIdx >= 0) {
            const r = insAtt.run(id, tid, 'screenshot', 'image/png', `../_shots/${BUGS[bugIdx].shot}.png`);
            if (BUGS[bugIdx].tests[0].site === site && BUGS[bugIdx].tests[0].title === t.title) lastShot.set(bugIdx, Number(r.lastInsertRowid));
          }
        }
      }
    }
  });

  BUGS.forEach((b, i) => {
    const att = lastShot.get(i);
    const box = shots.marks[b.shot]?.[b.mark.target];
    if (att && box) addAnnotation(bugIds[i], { attachmentId: att, ...box, note: b.mark.note });
  });
  console.log(`Demo data ready: ${DAYS + 1} days, ${BUGS.length} bugs, screenshots in ${shots.dir}`);
}

function writeConfig(dir: string) {
  const cfg = path.join(dir, 'config');
  fs.mkdirSync(cfg, { recursive: true });
  const defaults = path.join(__dirname, '..', 'config');
  for (const f of ['sites.json', 'games.json', 'bonus-rules.json', 'checks.json', 'settings.json']) {
    fs.copyFileSync(path.join(defaults, f), path.join(cfg, f));
  }
  const sites = JSON.parse(fs.readFileSync(path.join(cfg, 'sites.json'), 'utf8'));
  for (const s of sites.sites) s.enabled = true;
  fs.writeFileSync(path.join(cfg, 'sites.json'), JSON.stringify(sites, null, 2));
  const settings = JSON.parse(fs.readFileSync(path.join(cfg, 'settings.json'), 'utf8'));
  settings.schedules = [
    { id: 'morning', name: 'Morning check', cron: '15 6 * * *', kinds: ['public', 'auth'], sites: [], enabled: true },
    { id: 'evening', name: 'Evening check', cron: '15 18 * * *', kinds: ['public', 'auth'], sites: [], enabled: true },
  ];
  fs.writeFileSync(path.join(cfg, 'settings.json'), JSON.stringify(settings, null, 2));
}

// ---------- screenshots of a made-up casino ----------

const PAGE = (body: string) => `<!doctype html><html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; } body { margin: 0; width: 760px; background: #0d1117; color: #e6edf3; font-family: "Segoe UI", Arial, sans-serif; }
  header { display: flex; align-items: center; justify-content: space-between; padding: 14px 22px; background: #161b22; }
  .logo { font-weight: 800; font-size: 20px; letter-spacing: .04em; color: #7ee787; } .logo span { color: #e6edf3; }
  .btns { display: flex; gap: 8px; align-items: center; } .btn { padding: 8px 14px; border-radius: 18px; font-size: 13px; font-weight: 600; border: 1px solid #30363d; }
  .btn.g { background: #7ee787; color: #0d1117; border: 0; } .bal { font-weight: 700; color: #7ee787; padding: 6px 12px; border: 1px solid #238636; border-radius: 16px; }
  .hero { margin: 18px 22px; height: 210px; border-radius: 16px; padding: 28px; background: linear-gradient(120deg, #1f6feb, #8957e5 60%, #db61a2); }
  .hero h1 { font-family: Georgia, serif; font-size: 34px; margin: 0 0 8px; } .hero p { margin: 0; font-size: 16px; opacity: .9; }
  h2 { font-size: 16px; margin: 22px 22px 10px; }
  .row { display: flex; gap: 10px; padding: 0 22px; } .card { flex: 1; background: #161b22; border-radius: 12px; padding: 12px; display: flex; gap: 10px; align-items: center; }
  .thumb { width: 46px; height: 46px; border-radius: 10px; background: linear-gradient(135deg, #f0883e, #db61a2); flex: none; }
  .thumb.b { background: linear-gradient(135deg, #3fb950, #1f6feb); } .thumb.c { background: linear-gradient(135deg, #a371f7, #f778ba); }
  .name { font-size: 13px; } .amt { color: #7ee787; font-weight: 700; font-size: 14px; margin-top: 3px; }
  .grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 10px; padding: 0 22px 22px; } .tile { height: 120px; border-radius: 12px; background: linear-gradient(160deg, #30363d, #21262d); }
  .offer { margin: 0 22px 12px; background: #161b22; border-radius: 12px; padding: 16px; display: flex; justify-content: space-between; align-items: center; }
  .offer b { font-size: 16px; } .offer .v { color: #f0883e; font-weight: 800; font-size: 18px; }
  .addr { margin: 10px 22px; padding: 8px 12px; background: #161b22; border-radius: 8px; font-family: Consolas, monospace; font-size: 13px; color: #8b949e; }
</style></head><body>${body}</body></html>`;

const HEADER = (balance?: string) =>
  `<header><div class="logo">DEMO<span>CASINO</span></div><div class="btns">${
    balance ? `<span class="bal" data-mark="balance">${balance}</span><span class="btn">Perfil</span>` : '<span class="btn">Entrar</span><span class="btn g">Registrarse</span>'
  }</div></header>`;

const WINNERS = `<h2>Últimos ganadores</h2><div class="row" data-mark="winners">
  <div class="card"><div class="thumb"></div><div><div class="name">Golden Reels</div><div class="amt">76.600 COP</div></div></div>
  <div class="card"><div class="thumb b"></div><div><div class="name">Fortune Tiger 500</div><div class="amt">COP</div></div></div>
  <div class="card"><div class="thumb c"></div><div><div class="name">Mega Fruits</div><div class="amt">COP</div></div></div></div>`;
const TILES = `<h2>Slots</h2><div class="grid">${'<div class="tile"></div>'.repeat(10)}</div>`;

const SCREENS: Record<string, string> = {
  home: PAGE(`${HEADER()}<div class="hero"><h1 data-mark="title">Paquete de bienvenida</h1><p>Hasta 1.000.000 COP en tus primeros depósitos</p></div>${WINNERS}${TILES}`),
  promo: PAGE(`${HEADER()}<div class="hero" style="height:150px"><h1>Promoções</h1><p>Deposite hoje <span data-mark="english">and claim your reward today!</span></p></div>
    <div class="offer"><b>Bônus de boas-vindas 100%</b><span class="v">até R$ 1.500</span></div>
    <div class="offer"><b>Giros grátis às sextas</b><span class="v">50 giros</span></div>${TILES}`),
  balance: PAGE(`${HEADER('120.000 COP')}<div class="hero" style="height:150px"><h1>Depósito exitoso</h1><p>Se acreditaron 24.500 COP a tu cuenta</p></div>${WINNERS}${TILES}`),
  offers: PAGE(`${HEADER('95.500 COP')}<h2>Tus ofertas</h2>
    <div data-mark="ars"><div class="offer"><b>Apuesta gratis</b><span class="v">5.000 ARS</span></div>
    <div class="offer"><b>Giros gratis en Mega Fruits</b><span class="v">2.000 ARS</span></div></div>
    <div class="offer"><b>Cashback semanal</b><span class="v">10%</span></div>${TILES}`),
  notfound: PAGE(`<div class="addr" data-mark="url">https://demo-casino.example/es/esta-pagina-no-existe</div>${HEADER()}
    <div class="hero"><h1 data-mark="title">Paquete de bienvenida</h1><p>Hasta 1.000.000 COP en tus primeros depósitos</p></div>${WINNERS}`),
};

type Box = { x: number; y: number; w: number; h: number };

/** Renders each screen and measures its data-mark elements, as fractions of the image. */
async function makeScreenshots(dir: string): Promise<{ dir: string; marks: Record<string, Record<string, Box>> }> {
  fs.mkdirSync(dir, { recursive: true });
  const marks: Record<string, Record<string, Box>> = {};
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 760, height: 900 } });
    for (const [name, html] of Object.entries(SCREENS)) {
      await page.setContent(html);
      await page.screenshot({ path: path.join(dir, `${name}.png`) });
      marks[name] = await page.evaluate(() => {
        const out: Record<string, { x: number; y: number; w: number; h: number }> = {};
        const W = window.innerWidth, H = window.innerHeight, pad = 6;
        document.querySelectorAll<HTMLElement>('[data-mark]').forEach((el) => {
          const r = el.getBoundingClientRect();
          const x = Math.max(0, r.left - pad), y = Math.max(0, r.top - pad);
          out[el.dataset.mark!] = { x: x / W, y: y / H, w: Math.min(W - x, r.width + 2 * pad) / W, h: Math.min(H - y, r.height + 2 * pad) / H };
        });
        return out;
      });
    }
  } finally {
    await browser.close();
  }
  return { dir, marks };
}
