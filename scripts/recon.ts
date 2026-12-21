/**
 * Recorded manual walkthrough for bonus reconnaissance (stage 0 of the bonus plan).
 * Opens a real browser through the site's proxy with the saved session; you play
 * by hand, the script records everything the bot will later need:
 *
 *   network.jsonl  — every JSON/text response of every page and frame (games included)
 *   ws.jsonl       — WebSocket frames, sent and received, of every page and frame
 *   wallet.jsonl   — each balance response of the site, only when it changed
 *   marks.jsonl    — your notes typed in the terminal, each with screenshots
 *   trace.zip      — Playwright trace (screens, DOM, network); open: npx playwright show-trace
 *
 *   npm run recon -- <site-id> <label>          e.g. npm run recon -- my-site freespins
 *   npm run recon -- <site-id> <label> --headless --url=<url>   (self-test only)
 *
 * In the terminal: type a note and press Enter to mark a step ("activated bonus").
 * Type q and Enter to finish. Everything goes to data/recon/, which is not in git.
 * The files contain session tokens: never commit or share them as they are.
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { chromium, type Page, type Response } from '@playwright/test';
import { authFile, getSite, proxyFor } from '../config/sites';
import { DATA } from '../lib/paths';
import { BALANCE_URL } from '../lib/wallet';

const MAX_BODY = 256 * 1024;
const TEXTUAL = /json|text\/plain|xml/i;
const SKIP_URL = /\.(js|css|png|jpe?g|gif|webp|svg|woff2?|ttf|mp3|ogg|wav|mp4|ico)(\?|$)/i;

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const flags = process.argv.slice(2).filter((a) => a.startsWith('--'));
  const [siteId, labelRaw = 'walkthrough'] = args;
  if (!siteId) throw new Error('Usage: npm run recon -- <site-id> <label>');
  const headless = flags.includes('--headless');
  const startUrl = flags.find((f) => f.startsWith('--url='))?.slice(6);
  const noProxy = flags.includes('--no-proxy');

  const site = getSite(siteId);
  const label = labelRaw.replace(/[^\w-]+/g, '-');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const dir = path.join(DATA, 'recon', `${stamp}-${site.id}-${label}`);
  fs.mkdirSync(path.join(dir, 'shots'), { recursive: true });

  const t0 = Date.now();
  const ts = () => ({ at: new Date().toISOString(), t: +((Date.now() - t0) / 1000).toFixed(2) });
  const writers = new Map<string, fs.WriteStream>();
  const log = (file: string, row: object) => {
    let w = writers.get(file);
    if (!w) writers.set(file, (w = fs.createWriteStream(path.join(dir, file), { flags: 'a' })));
    w.write(JSON.stringify({ ...ts(), ...row }) + '\n');
  };

  const browser = await chromium.launch({ headless, proxy: noProxy ? undefined : proxyFor(site) });
  const auth = authFile(site);
  const context = await browser.newContext({
    locale: site.locale,
    timezoneId: site.timezoneId,
    viewport: site.viewport,
    storageState: fs.existsSync(auth) ? auth : undefined,
  });
  await context.tracing.start({ screenshots: true, snapshots: true });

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
      if (!TEXTUAL.test(type)) return;
      const req = r.request();
      let body = await r.text().catch(() => '');
      const truncated = body.length > MAX_BODY;
      if (truncated) body = body.slice(0, MAX_BODY);
      const post = req.postData();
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
        try {
          lastWalletBody = JSON.parse(body);
        } catch {
          lastWalletBody = body;
        }
        log('wallet.jsonl', { page: n, wallet: lastWalletBody });
        console.log(`  [${ts().t}s] wallet changed`);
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
      const file = `shots/${String(no).padStart(3, '0')}-page${n}.png`;
      await p.screenshot({ path: path.join(dir, file) }).then(() => shots.push(file)).catch(() => undefined);
    }
    log('marks.jsonl', { kind: 'mark', no, text, shots, urls: [...pages].map(([p, n]) => ({ page: n, url: p.url() })), wallet: lastWalletBody });
    console.log(`  [${ts().t}s] mark ${no} saved (${shots.length} screenshots)`);
  };

  console.log(`\nRecording to ${dir}`);
  console.log(fs.existsSync(auth) ? 'Saved session loaded.' : 'No saved session: log in in the browser window.');
  console.log('Type a note + Enter to mark a step. Type q + Enter to finish.\n');

  const rl = readline.createInterface({ input: process.stdin });
  let finishing = false;
  const finish = async () => {
    if (finishing) return;
    finishing = true;
    rl.close();
    console.log('Saving...');
    await context.tracing.stop({ path: path.join(dir, 'trace.zip') }).catch((e) => console.log(`Trace: ${e.message}`));
    await browser.close().catch(() => undefined);
    await Promise.all([...writers.values()].map((w) => new Promise((res) => w.end(res))));
    fs.writeFileSync(
      path.join(dir, 'summary.json'),
      JSON.stringify({ site: site.id, label, started: new Date(t0).toISOString(), seconds: Math.round((Date.now() - t0) / 1000), marks: markNo, responses, wsFrames: frames }, null, 2),
    );
    console.log(`Done: ${markNo} marks, ${responses} responses, ${frames} WebSocket frames.\n${dir}`);
    process.exit(0);
  };

  let queue = Promise.resolve();
  const later = (job: () => Promise<void>) => (queue = queue.then(job, job));
  rl.on('line', (line) => {
    const text = line.trim();
    if (text === 'q') later(finish);
    else if (text) later(() => mark(text));
  });
  rl.on('close', () => later(finish));
  browser.on('disconnected', () => void finish());
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
