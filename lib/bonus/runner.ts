/** Runs one check in a real browser and keeps the account pool in order. */
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext } from '@playwright/test';
import { authFile, getSite, proxyFor, type Site } from '../../config/sites';
import { readEnvFile } from '../store';
import { DATA } from '../paths';
import { cleanUp, runCheck, type EngineOptions } from './engine';
import { finishCheck, getAccount, LOOKING, markSeen, seenInstances, updateAccount, type Account, type Check } from './pool';
import { getProfile, type BonusProfile } from './profile';
import { Stop, type CheckReport, type Mode } from './types';
import { WebDriver } from './web-driver';

export const REVIEW_HOURS = 2;

const isLocal = (url: string) => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(url).hostname);

/** BONUS_MODE in .env: read (default), spins or bets. */
export function currentMode(): Mode {
  const v = { ...process.env, ...readEnvFile() }.BONUS_MODE?.trim();
  return v === 'spins' || v === 'bets' ? v : 'read';
}

export interface RunOptions {
  site?: Site;
  profile?: BonusProfile;
  mode?: Mode;
  signal?: AbortSignal;
  onStage?: (stage: string) => void;
  engine?: Partial<EngineOptions>;
  headless?: boolean;
  timeoutMs?: number;
}

/** The first page visited is not the casino: without the right country the site is not touched at all. */
export async function assertCountry(context: BrowserContext, site: Site): Promise<void> {
  const page = await context.newPage();
  try {
    const res = await page.goto('https://www.cloudflare.com/cdn-cgi/trace', { timeout: 45_000 });
    const country = /^loc=(\w+)/m.exec((await res?.text()) ?? '')?.[1];
    if (country !== site.geo) throw new Stop('stopped', `прокси выходит из страны ${country ?? '?'}, а нужна ${site.geo}; на сайт бот не заходил`);
  } catch (e) {
    throw e instanceof Stop ? e : new Stop('stopped', 'прокси не отвечает; на сайт бот не заходил');
  } finally {
    await page.close();
  }
}

async function openSession(account: Account, o: RunOptions, shotsDir: string): Promise<{ browser: Browser; driver: WebDriver; site: Site }> {
  const site = o.site ?? getSite(account.site);
  const profile = o.profile ?? getProfile(site.id);
  const local = isLocal(site.baseUrl);
  const proxy = local ? undefined : proxyFor(site);
  if (!local && !proxy) throw new Stop('stopped', `не задан прокси ${site.proxyEnv}; без него бот на сайт не заходит`);
  const session = authFile({ ...site, id: account.id });
  if (!local && !fs.existsSync(session)) throw new Stop('not-verified', `нет сохранённого входа для «${account.id}»: npm run login -- ${site.id} --account=${account.id}`);

  // WebRTC would otherwise reveal the real address past the proxy.
  const browser = await chromium.launch({ headless: o.headless ?? true, proxy, args: ['--force-webrtc-ip-handling-policy=disable_non_proxied_udp'] });
  try {
    const context = await browser.newContext({
      locale: site.locale,
      timezoneId: site.timezoneId,
      viewport: site.viewport,
      storageState: fs.existsSync(session) ? session : undefined,
    });
    if (!local) await assertCountry(context, site);
    const driver = new WebDriver(context, site, profile, shotsDir, o.timeoutMs);
    await driver.open();
    return { browser, driver, site };
  } catch (e) {
    await browser.close();
    throw e;
  }
}

/** Runs a check that takeNext() has given an account, saves the report and releases the account. */
export async function executeCheck(check: Check, account: Account, o: RunOptions = {}): Promise<CheckReport> {
  const started = Date.now();
  const dir = path.join(DATA, 'bonus', String(check.id));
  fs.mkdirSync(dir, { recursive: true });
  let browser: Browser | undefined;
  let report: CheckReport;
  try {
    const s = await openSession(account, o, dir);
    browser = s.browser;
    report = await runCheck(s.driver, check.request, {
      mode: o.mode ?? currentMode(),
      currency: s.site.currency,
      lang: s.site.defaultLanguage,
      seen: seenInstances(account.id),
      signal: o.signal,
      onStage: o.onStage,
      onInstance: (id) => markSeen(account.id, id, check.id),
      ...o.engine,
    });
  } catch (e) {
    const stop = e instanceof Stop ? e : new Stop('not-verified', `браузер не запустился или сайт не открылся: ${(e as Error).message.split('\n')[0].slice(0, 200)}`);
    report = { verdict: stop.verdict, reason: stop.message, findings: [], shots: [], cleanup: 'not-needed', seconds: Math.round((Date.now() - started) / 1000) };
  } finally {
    await browser?.close().catch(() => {});
  }
  finishCheck(check.id, report);
  fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify({ request: check.request, account: account.id, ...report }, null, 2));
  releaseAccount(account.id, report);
  return report;
}

function releaseAccount(id: string, r: CheckReport): void {
  // Unknown balance: keep the mark the account had.
  const hasRealMoney = r.after ? r.after.real > 0 : getAccount(id)!.hasRealMoney;
  if (r.cleanup === 'kept') {
    updateAccount(id, { status: 'review', hasRealMoney, until: new Date(Date.now() + REVIEW_HOURS * 3_600_000).toISOString(), note: 'бонус оставлен для разбора' });
  } else if (r.cleanup === 'failed') updateAccount(id, { status: 'cleanup', hasRealMoney, until: undefined, note: 'бонус не удалось отменить' });
  else updateAccount(id, { status: 'free', hasRealMoney, until: undefined, note: '' });
}

/**
 * Looks into an idle account without opening a game: refreshes the real money
 * mark (the owner clears balances by hand) and, when asked, removes a bonus left behind.
 */
export async function refreshAccount(id: string, clean: boolean, o: RunOptions = {}): Promise<{ ok: boolean; message: string }> {
  const account = getAccount(id);
  if (!account) return { ok: false, message: `нет аккаунта «${id}»` };
  if (account.status === 'busy' || account.status === 'out') return { ok: false, message: 'аккаунт сейчас занят или выведен' };
  const back = account.status;
  updateAccount(id, { status: 'busy', note: clean ? 'уборка' : LOOKING });
  const dir = path.join(DATA, 'bonus', 'accounts');
  fs.mkdirSync(dir, { recursive: true });
  let browser: Browser | undefined;
  try {
    const s = await openSession(account, o, dir);
    browser = s.browser;
    // An account of the pool is only used by the bot, so every active bonus on it is a leftover.
    const cleaned = clean ? await cleanUp(s.driver, () => true, { pollMs: o.engine?.pollMs, waitMs: o.engine?.settleMs }) : undefined;
    const wallet = await s.driver.wallet();
    const status = cleaned === undefined ? back : cleaned ? 'free' : 'cleanup';
    updateAccount(id, { status, hasRealMoney: wallet.real > 0, until: status === 'free' ? undefined : account.until, note: status === 'free' ? '' : account.note });
    return { ok: cleaned !== false, message: cleaned === false ? 'бонус не удалось отменить' : `реальных денег: ${wallet.real}` };
  } catch (e) {
    updateAccount(id, { status: back, note: account.note });
    return { ok: false, message: (e as Error).message.split('\n')[0].slice(0, 200) };
  } finally {
    await browser?.close().catch(() => {});
  }
}
