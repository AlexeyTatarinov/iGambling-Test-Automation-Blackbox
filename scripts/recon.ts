/**
 * Recorded manual walkthrough for bonus reconnaissance (stage 0 of the bonus plan).
 * Opens a real browser through the site's proxy with the saved session; you play
 * by hand, the script records everything the bot will later need:
 *
 *   network.jsonl  — every JSON/text response of every page and frame (games included)
 *   ws.jsonl       — WebSocket frames, sent and received, of every page and frame
 *   wallet.jsonl   — each balance response of the site, only when it changed
 *   clicks.jsonl   — where you pressed: the button on the site or the point inside the game
 *   marks.jsonl    — your notes typed in the terminal, each with screenshots
 *   html/          — the page and its frames as they were at each mark
 *   trace.zip      — Playwright trace (screens, DOM, network); open: npx playwright show-trace. Not with --guide: too heavy for long games
 *
 *   npm run recon -- <site-id> <label>          e.g. npm run recon -- my-site freespins
 *   npm run recon -- <site-id> <label> --account=co-1   (an account of the bonus pool)
 *   npm run bonus:record -- <site-id> --account=co-1   asks to do one step at a time (same as --guide); add --kind=freespins|money|crash to skip the first question
 *   npm run recon -- <site-id> <label> --headless --no-proxy --url=<url> --cdp=<port>   (self-test only)
 *
 * In the terminal: type a note and press Enter to mark a step ("activated bonus").
 * Type q and Enter to finish: the login is saved for the bot and report.md is written. Everything goes to data/recon/, which is not in git.
 * The files contain session tokens: never commit or share them as they are.
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { chromium, type Page, type Response } from '@playwright/test';
import { authFile, getSite, proxyFor } from '../config/sites';
import { DATA } from '../lib/paths';
import { Guide, GUIDE_KINDS } from '../lib/bonus/guide';
import { analyzeRecording } from '../lib/bonus/recording';
import { BALANCE_URL } from '../lib/wallet';

const MAX_BODY = 256 * 1024;
/** Games answer with all sorts of content types, so requests made by scripts are kept unless they are media. */
const BINARY = /^(image|audio|video|font)\/|javascript|css|wasm/i;
const SKIP_URL = /\.(js|css|png|jpe?g|gif|webp|svg|woff2?|ttf|mp3|ogg|wav|mp4|ico)(\?|$)/i;

/** Text, not a function: tsx adds a helper to functions that does not exist in the page. */
const PRESS_LISTENER = `addEventListener('pointerdown', (e) => {
  const t = e.target;
  const el = (t && t.closest && t.closest('button,a,[role=button],input,label,canvas,[data-testid],[data-id]')) || t;
  if (!el || !el.getAttribute || !window.__reconPress) return;
  const attr = (n) => el.getAttribute(n) || undefined;
  window.__reconPress({
    frame: location.href.slice(0, 300),
    top: window === window.top,
    x: +(e.clientX / innerWidth).toFixed(4),
    y: +(e.clientY / innerHeight).toFixed(4),
    tag: el.tagName.toLowerCase(),
    text: (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 80),
    id: el.id || undefined,
    testid: attr('data-testid') || attr('data-id'),
    name: attr('name'),
    aria: attr('aria-label'),
    href: (attr('href') || '').slice(0, 200) || undefined,
    cls: (attr('class') || '').slice(0, 150) || undefined,
  });
}, true);`;

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const flags = process.argv.slice(2).filter((a) => a.startsWith('--'));
  const kind = GUIDE_KINDS.find(([k]) => flags.includes(`--kind=${k}`))?.[0];
  const guide = flags.includes('--guide') ? new Guide(kind) : undefined;
  const [siteId, labelRaw = guide ? `guide${kind ? `-${kind}` : ''}` : 'walkthrough'] = args;
  if (!siteId) throw new Error('Usage: npm run recon -- <site-id> <label>');
  const headless = flags.includes('--headless');
  const startUrl = flags.find((f) => f.startsWith('--url='))?.slice(6);
  const cdp = flags.find((f) => f.startsWith('--cdp='))?.slice(6);
  const noProxy = flags.includes('--no-proxy');

  const site = getSite(siteId);
  const account = flags.find((f) => f.startsWith('--account='))?.slice(10);
  if (account !== undefined && !/^[\w-]{2,40}$/.test(account)) throw new Error('Account id: 2–40 letters, digits, - or _');
  const label = labelRaw.replace(/[^\w-]+/g, '-');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const dir = path.join(DATA, 'recon', `${stamp}-${site.id}-${label}`);
  for (const d of ['shots', 'html']) fs.mkdirSync(path.join(dir, d), { recursive: true });

  const t0 = Date.now();
  const ts = () => ({ at: new Date().toISOString(), t: +((Date.now() - t0) / 1000).toFixed(2) });
  const writers = new Map<string, fs.WriteStream>();
  const log = (file: string, row: object) => {
    let w = writers.get(file);
    if (!w) writers.set(file, (w = fs.createWriteStream(path.join(dir, file), { flags: 'a' })));
    w.write(JSON.stringify({ ...ts(), ...row }) + '\n');
  };

  const browser = await chromium.launch({ headless, proxy: noProxy ? undefined : proxyFor(site), args: ['--force-webrtc-ip-handling-policy=disable_non_proxied_udp', ...(cdp ? [`--remote-debugging-port=${cdp}`] : [])] });
  const auth = authFile(account ? { ...site, id: account } : site);
  const context = await browser.newContext({
    locale: site.locale,
    timezoneId: site.timezoneId,
    viewport: site.viewport,
    storageState: fs.existsSync(auth) ? auth : undefined,
  });
  if (!noProxy) {
    console.log('Проверяю прокси...');
    const { assertCountry } = await import('../lib/bonus/runner');
    try {
      if (!proxyFor(site)) throw new Error(`не задан прокси ${site.proxyEnv}`);
      await assertCountry(context, site);
    } catch (e) {
      console.log(`Запись не начата: ${(e as Error).message}`);
      await browser.close();
      process.exit(1);
    }
    console.log(`Прокси работает, страна ${site.geo}.`);
  }
  // The trace keeps form data, so it starts only once the wallet answers: a password typed at login never gets into it.
  let tracing: Promise<unknown> | undefined;

  // Presses in every page and frame: selectors for the site's buttons, fractions of the box for the drawn ones in games.
  // Only presses are kept, never what is typed.
  await context.exposeBinding('__reconPress', (_source, p: object) => log('clicks.jsonl', p));
  await context.addInitScript({ content: PRESS_LISTENER });

  let pageNo = 0;
  const pages = new Map<Page, number>();
  let lastWallet = '';
  let lastWalletBody: unknown;
  let responses = 0;
  let frames = 0;

  const onResponse = (n: number) => async (r: Response) => {
    try {
      const url = r.url();
      if (SKIP_URL.test(url) || url.startsWith('data:')) return;
      const type = r.headers()['content-type'] ?? '';
      const req = r.request();
      if (BINARY.test(type) || !(['xhr', 'fetch', 'eventsource'].includes(req.resourceType()) || /json/i.test(type))) return;
      const raw = await r.body().catch(() => Buffer.alloc(0));
      // Some games answer in a binary format: kept as base64 so that at least its presence is visible.
      let body = raw.subarray(0, 2000).includes(0) ? `base64:${raw.toString('base64')}` : raw.toString('utf8');
      const truncated = body.length > MAX_BODY;
      if (truncated) body = body.slice(0, MAX_BODY);
      let post = req.postData();
      if (post && /passw|senha|contrase/i.test(post)) {
        post = '<removed>';
        body = '<removed: login>';
      }
      log('network.jsonl', {
        page: n,
        frame: r.frame()?.url().slice(0, 300),
        method: req.method(),
        url,
        status: r.status(),
        type,
        post: post && post.length > MAX_BODY ? post.slice(0, MAX_BODY) : post,
        body,
        truncated,
      });
      responses++;
      if (BALANCE_URL.test(url) && r.status() === 200 && body !== lastWallet) {
        lastWallet = body;
        if (!guide) tracing ??= context.tracing.start({ screenshots: true, snapshots: true }).catch((e) => console.log(`Trace: ${e.message}`));
        try {
          lastWalletBody = JSON.parse(body);
        } catch {
          lastWalletBody = body;
        }
        log('wallet.jsonl', { page: n, wallet: lastWalletBody });
        if (!guide) console.log(`  [${ts().t}s] wallet changed`);
      }
    } catch {
      /* page closed while reading */
    }
  };

  const watch = (page: Page) => {
    const n = ++pageNo;
    pages.set(page, n);
    log('marks.jsonl', { kind: 'page-opened', page: n, url: page.url() });
    page.on('response', onResponse(n));
    page.on('websocket', (ws) => {
      log('ws.jsonl', { page: n, event: 'open', url: ws.url() });
      const frame = (dir: 'sent' | 'received') => (d: { payload: string | Buffer }) => {
        const p = typeof d.payload === 'string' ? d.payload : `base64:${d.payload.toString('base64')}`;
        log('ws.jsonl', { page: n, event: dir, url: ws.url(), payload: p.length > MAX_BODY ? p.slice(0, MAX_BODY) : p });
        frames++;
      };
      ws.on('framesent', frame('sent'));
      ws.on('framereceived', frame('received'));
      ws.on('close', () => log('ws.jsonl', { page: n, event: 'close', url: ws.url() }));
    });
    page.on('framenavigated', (f) => log('marks.jsonl', { kind: 'navigated', page: n, main: f === page.mainFrame(), url: f.url().slice(0, 500) }));
    page.on('close', () => pages.delete(page));
  };
  context.on('page', watch);

  const page = await context.newPage();
  await page.goto(startUrl ?? `${site.baseUrl}/${site.defaultLanguage}`).catch((e) => console.log(`Start page: ${e.message}`));

  let markNo = 0;
  const mark = async (text: string) => {
    const no = ++markNo;
    const shots: string[] = [];
    for (const [p, n] of pages) {
      for (const [i, f] of p.frames().entries()) {
        // A game that is busy drawing may never answer: do not hold the player up.
        const html = await Promise.race([f.content().catch(() => ''), new Promise<string>((r) => setTimeout(r, 3000, ''))]);
        if (html) fs.writeFileSync(path.join(dir, 'html', `${String(no).padStart(3, '0')}-page${n}-frame${i}.html`), `<!-- ${f.url().slice(0, 300)} -->\n${html}`);
      }
      const file = `shots/${String(no).padStart(3, '0')}-page${n}.png`;
      await p.screenshot({ path: path.join(dir, file), timeout: 10_000 }).then(() => shots.push(file)).catch(() => undefined);
    }
    log('marks.jsonl', { kind: 'mark', no, text, shots, urls: [...pages].map(([p, n]) => ({ page: n, url: p.url() })), wallet: lastWalletBody });
    console.log(guide ? `  ✓ записано, снимков: ${shots.length}` : `  [${ts().t}s] mark ${no} saved (${shots.length} screenshots)`);
  };

  console.log(`\nRecording to ${dir}`);
  console.log(fs.existsSync(auth) ? 'Saved session loaded.' : 'No saved session: log in in the browser window.');
  if (guide) console.log(`\nБраузер открыт. Делайте шаг в браузере, потом возвращайтесь сюда и нажимайте Enter.\nПо ходу можно написать заметку текстом. Закончить раньше: q и Enter.\n${guide.question()}`);
  else console.log('Type a note + Enter to mark a step. Type q + Enter to finish.\n');

  const rl = readline.createInterface({ input: process.stdin });
  let finishing = false;
  const finish = async () => {
    if (finishing) return;
    finishing = true;
    rl.close();
    console.log('Saving...');
    if (lastWallet) {
      // The wallet answered, so this is a working login: the bot can use it.
      await context
        .storageState()
        .then((state) => {
          fs.mkdirSync(path.dirname(auth), { recursive: true });
          fs.writeFileSync(auth, JSON.stringify(state, null, 2));
          console.log('Login saved for the bot.');
        })
        .catch(() => undefined);
    }
    if (tracing) {
      await tracing;
      await context.tracing.stop({ path: path.join(dir, 'trace.zip') }).catch((e) => console.log(`Trace: ${e.message}`));
    }
    await browser.close().catch(() => undefined);
    await Promise.all([...writers.values()].map((w) => new Promise((res) => w.end(res))));
    fs.writeFileSync(
      path.join(dir, 'summary.json'),
      JSON.stringify({ site: site.id, label, started: new Date(t0).toISOString(), seconds: Math.round((Date.now() - t0) / 1000), marks: markNo, responses, wsFrames: frames }, null, 2),
    );
    try {
      fs.writeFileSync(path.join(dir, 'report.md'), analyzeRecording(dir));
    } catch (e) {
      console.log(`Report: ${(e as Error).message}`);
    }
    console.log(`Done: ${markNo} marks, ${responses} responses, ${frames} WebSocket frames.\n${dir}`);
    process.exit(0);
  };

  let queue = Promise.resolve();
  const later = (job: () => Promise<void>) => (queue = queue.then(job, job));
  rl.on('line', (line) => {
    const text = line.trim();
    if (text === 'q') later(finish);
    else if (guide)
      later(async () => {
        const a = guide.take(line, !!lastWallet);
        if (a.mark) await mark(a.mark);
        console.log(a.say);
        if (a.finish) await finish();
      });
    else if (text) later(() => mark(text));
  });
  rl.on('close', () => later(finish));
  browser.on('disconnected', () => void finish());
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
