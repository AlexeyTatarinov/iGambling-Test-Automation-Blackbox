/** Drives a real browser by the site's profile. Reads data from the site's own traffic, never calls its API. */
import path from 'node:path';
import type { BrowserContext, Locator, Page } from '@playwright/test';
import { parsePattern, type Site } from '../../config/sites';
import { BALANCE_URL, type WalletResponse } from '../wallet';
import { decodePayload, getPath, readNumber, readText } from './payload';
import { fill, gameKey, type BonusProfile, type GameProfile, type ProviderProfile, type Step } from './profile';
import { Stop, type BonusDriver, type BonusInstance, type BonusRequest, type Round, type Spot, type Wallet } from './types';

interface Seen {
  at: number;
  body: unknown;
}

const matches = (body: unknown, cond: Record<string, string> = {}) => Object.entries(cond).every(([p, v]) => readText(body, p) === v);
const CAPTCHA = /captcha-delivery\.com|geo\.captcha|\/recaptcha\/api2\/bframe|hcaptcha\.com\/captcha/;

export class WebDriver implements BonusDriver {
  private page!: Page;
  private gamePage?: Page;
  private game?: { profile: GameProfile; provider: ProviderProfile; frame: Locator };
  private walletSeen?: Seen;
  private bonusesSeen?: Seen;
  /** Finished rounds the game reported and nobody has read yet: some games spin by themselves. */
  private rounds: Round[] = [];
  private initSpins?: number;
  private crashed = false;
  /** Bonus whose card has been opened since the page was loaded. */
  private cardOpen?: string;
  private readonly bonusUrl: RegExp;

  constructor(
    private readonly context: BrowserContext,
    private readonly site: Site,
    private readonly profile: BonusProfile,
    private readonly shotsDir: string,
    private readonly timeoutMs = 45_000,
  ) {
    this.bonusUrl = parsePattern(profile.bonuses.url);
  }

  async open(): Promise<void> {
    this.page = await this.context.newPage();
    this.page.on('response', async (r) => {
      const url = r.url();
      const wallet = BALANCE_URL.test(url);
      if ((!wallet && !this.bonusUrl.test(url)) || !r.ok()) return;
      const at = Date.now();
      const body = await r.json().catch(() => undefined);
      if (body === undefined) return;
      if (wallet) this.walletSeen = { at, body };
      else this.bonusesSeen = { at, body };
    });
    await this.refresh();
  }

  private url(p: string, vars: Record<string, string | undefined> = {}): string {
    return new URL(fill(p, { lang: this.site.defaultLanguage, ...vars }), this.site.baseUrl).href;
  }

  /** Loads the bonus page again and waits for a fresh wallet and bonus list. */
  private async refresh(): Promise<void> {
    const since = Date.now();
    this.cardOpen = undefined;
    await this.page.goto(this.url(this.profile.bonuses.page), { waitUntil: 'domcontentloaded', timeout: this.timeoutMs * 2 });
    const end = since + this.timeoutMs;
    while (!((this.walletSeen?.at ?? 0) >= since && (this.bonusesSeen?.at ?? 0) >= since)) {
      if (this.page.frames().some((f) => CAPTCHA.test(f.url()))) throw new Stop('stopped', 'сайт показал капчу; бот её не обходит');
      if (Date.now() > end) {
        const what = (this.walletSeen?.at ?? 0) < since ? 'кошелёк' : 'список бонусов';
        throw new Stop('not-verified', `сайт не отдал ${what}: вероятно, вход устарел, войдите заново (npm run login)`);
      }
      await this.page.waitForTimeout(150);
    }
  }

  async wallet(): Promise<Wallet> {
    await this.refresh();
    const w = (this.walletSeen!.body as WalletResponse)[this.site.currency];
    const read = (p: string) => {
      const n = w && readNumber(w, p);
      if (n === undefined) throw new Stop('not-verified', `в кошельке нет поля ${this.site.currency}.${p}`);
      return n;
    };
    const { real, bonus, pending } = this.profile.wallet;
    return { real: read(real), bonus: read(bonus), pending: read(pending) };
  }

  async bonuses(): Promise<BonusInstance[]> {
    await this.refresh();
    const { list, fields: f, statuses } = this.profile.bonuses;
    const body = this.bonusesSeen!.body;
    const items = list ? getPath(body, list) : body;
    if (!Array.isArray(items)) throw new Stop('not-verified', 'список бонусов на сайте изменил формат: обновите профиль');
    return items.map((it) => {
      const num = (p?: string) => (p ? readNumber(it, p) : undefined);
      const text = (p?: string) => (p ? readText(it, p) : undefined);
      const target = num(f.wagerTarget);
      const remaining = num(f.wagerRemaining);
      return {
        id: text(f.id) ?? '',
        nodeId: text(f.nodeId),
        name: text(f.name) ?? '',
        status: statuses[text(f.status) ?? ''] ?? 'unknown',
        game: text(f.game),
        spinsTotal: num(f.spinsTotal),
        spinsLeft: num(f.spinsLeft),
        spinValue: num(f.spinValue),
        amount: num(f.amount),
        wagerMultiplier: num(f.wagerMultiplier),
        wagerTarget: target,
        wagerProgress: num(f.wagerProgress) ?? (target !== undefined && remaining !== undefined ? target - remaining : undefined),
        maxWin: num(f.maxWin),
        activateBy: text(f.activateBy),
        wagerBy: text(f.wagerBy),
      };
    });
  }

  private async run(steps: Step[] | undefined, what: string, vars: Record<string, string | undefined>): Promise<void> {
    if (!steps?.length) throw new Stop('not-verified', `в профиле сайта не описано, как ${what}`);
    for (const s of steps) {
      if ('goto' in s) await this.page.goto(this.url(s.goto, vars), { waitUntil: 'domcontentloaded' });
      else if ('pause' in s) await this.page.waitForTimeout(s.pause);
      else if ('fill' in s) await this.page.locator(fill(s.fill, vars)).first().fill((s.value ?? '').replace(/\{(\w+)\}/g, (a, k) => vars[k] ?? a), { timeout: 15_000 });
      else if ('waitFor' in s) await this.page.locator(fill(s.waitFor, vars)).first().waitFor({ timeout: 15_000 });
      else {
        const el = this.page.locator(fill(s.click, vars)).first();
        if (s.optional) await el.click({ timeout: 3000 }).catch(() => {});
        else await el.click({ timeout: 15_000 });
      }
    }
  }

  async claim(req: BonusRequest): Promise<string | undefined> {
    const a = this.profile.actions;
    const vars = { name: req.name, code: req.source.type === 'promocode' ? req.source.code : undefined };
    if (req.source.type === 'promocode') await this.run(a.promocode, 'ввести промокод', vars);
    else await this.run(a.promotion, 'участвовать в акции', vars);
    if (!a.refusal) return undefined;
    const box = this.page.locator(a.refusal).first();
    await box.waitFor({ timeout: 3000 }).catch(() => {});
    return (await box.isVisible()) ? (await box.innerText()).trim() : undefined;
  }

  async cardText(b: BonusInstance): Promise<string | undefined> {
    const box = await this.openCard(b);
    return box && (await box.isVisible()) ? box.innerText() : undefined;
  }

  private async openCard(b: BonusInstance): Promise<Locator | undefined> {
    const card = this.profile.card;
    if (!card) return undefined;
    const vars = { id: b.id, name: b.name };
    const box = this.page.locator(fill(card.text, vars)).first();
    // Still open: the steps would press the same buttons again.
    if (this.cardOpen === b.id) return box;
    if (card.steps?.length) await this.run(card.steps, 'открыть карточку', vars);
    this.cardOpen = b.id;
    await box.waitFor({ timeout: 10_000 }).catch(() => {});
    return box;
  }

  activate(b: BonusInstance): Promise<void> {
    return this.act('activate', 'активировать бонус', b);
  }

  cancel(b: BonusInstance): Promise<void> {
    return this.act('cancel', 'отменить бонус', b);
  }

  private async act(action: 'activate' | 'cancel', what: string, b: BonusInstance): Promise<void> {
    this.cardOpen = undefined;
    await this.run(this.profile.actions[action], what, { id: b.id, name: b.name });
    // Let the request behind the last button finish before the page is loaded again.
    await this.page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
  }

  referenceGames() {
    return this.profile.games
      .filter((g) => g.reference)
      .map((g) => ({ slug: g.slug, ...g.reference! }))
      .sort((a, b) => a.bet - b.bet);
  }

  async openGame(slug: string): Promise<{ spinsLeft?: number }> {
    await this.closeGame();
    const profile = this.profile.games.find((g) => gameKey(g.slug) === gameKey(slug));
    if (!profile) throw new Stop('not-verified', `игра «${slug}» не описана в профиле сайта: нужна запись прохода с ней`);
    const provider = this.profile.providers.find((p) => p.name === profile.provider);
    if (!provider) throw new Stop('not-verified', `провайдер «${profile.provider}» не описан в профиле сайта`);
    this.rounds = [];
    this.initSpins = undefined;
    this.crashed = false;

    // A page of its own: the bonus page is reloaded while the game stays open.
    const page = (this.gamePage = await this.context.newPage());
    const url = parsePattern(provider.url);
    page.on('crash', () => (this.crashed = true));
    page.on('response', async (r) => {
      if (url.test(r.url())) this.onMessage(provider, await r.text().catch(() => ''));
    });
    page.on('websocket', (ws) => {
      if (url.test(ws.url())) ws.on('framereceived', (d) => this.onMessage(provider, d.payload.toString()));
    });

    await page.goto(this.url(this.profile.game.url, { game: profile.slug, section: profile.section ?? 'slots' }), { waitUntil: 'domcontentloaded', timeout: this.timeoutMs * 2 });
    if (this.profile.game.launch) await page.locator(this.profile.game.launch).first().click({ timeout: this.timeoutMs });
    const frame = page.locator(this.profile.game.frame).first();
    await frame.waitFor({ timeout: this.timeoutMs }).catch(() => {
      throw new Stop('not-verified', `игра «${slug}» не открылась`);
    });
    this.game = { profile, provider, frame };
    await page.waitForTimeout((profile.loadSeconds ?? 25) * 1000);
    for (const t of profile.prepare ?? []) await this.tap(t);
    return { spinsLeft: this.initSpins };
  }

  private onMessage(p: ProviderProfile, raw: string): void {
    const body = decodePayload(raw);
    if (body === undefined) return;
    const spinsLeft = p.fields.spinsLeft ? readNumber(body, p.fields.spinsLeft) : undefined;
    if (this.initSpins === undefined && spinsLeft !== undefined && !this.rounds.length && matches(body, p.init)) this.initSpins = spinsLeft;
    const win = readNumber(body, p.fields.win);
    if (win === undefined || !matches(body, p.round)) return;
    this.rounds.push({ win, spinsLeft, bet: p.fields.bet ? readNumber(body, p.fields.bet) : undefined });
  }

  private async tap({ tap: [fx, fy], pauseMs = 500 }: { tap: [number, number]; pauseMs?: number }): Promise<void> {
    const box = await this.game!.frame.boundingBox({ timeout: 10_000 });
    if (!box) throw new Stop('not-verified', 'игра закрылась сама');
    await this.gamePage!.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    await this.gamePage!.waitForTimeout(pauseMs);
  }

  async playRound(): Promise<Round> {
    if (!this.game) throw new Error('no game is open');
    // Pressed once only: a late answer after a second press would be an extra bet.
    if (!this.rounds.length) for (const t of this.game.profile.round) await this.tap(t);
    const end = Date.now() + this.timeoutMs;
    while (!this.rounds.length) {
      if (this.crashed) throw new Stop('not-verified', 'игра уронила браузер: вероятно, не хватило памяти');
      if (Date.now() > end) throw new Stop('not-verified', 'игра не ответила на нажатие: возможно, она просит сделать выбор или кнопка сместилась');
      await new Promise((r) => setTimeout(r, 100));
    }
    return this.rounds.shift()!;
  }

  async closeGame(): Promise<void> {
    const page = this.gamePage;
    this.game = undefined;
    this.gamePage = undefined;
    await page?.close().catch(() => {});
  }

  async screenshot(name: string, spot?: Spot): Promise<string | undefined> {
    // The card and the balance are on the site's page, even while a game is open.
    const page = spot ? this.page : (this.gamePage ?? this.page);
    if (!page) return undefined;
    const file = path.join(this.shotsDir, `${name}.png`);
    // A picture without the frame is still better than none.
    if (spot) await this.frame(spot).catch(() => {});
    try {
      await page.screenshot({ path: file, timeout: 15_000 });
    } finally {
      if (spot) await page.evaluate(() => document.getElementById('qa-frame')?.remove()).catch(() => {});
    }
    return file;
  }

  /** Draws a red frame just outside the place, so that it covers nothing. */
  private async frame(spot: Spot): Promise<void> {
    const { shown } = this.profile.wallet;
    const box = spot.at === 'card' ? await this.openCard(spot.bonus) : shown ? this.page.locator(shown).first() : undefined;
    if (!box) return;
    await box.waitFor({ timeout: 5000 });
    // The data has arrived, the page may still be drawing it.
    await this.page.waitForTimeout(300);
    // No named functions inside: tsx would add a helper that does not exist on the page.
    await box.evaluate((el, text) => {
      let place: Element | Range = el;
      if (text) {
        // Compared without spaces and case: the words may be split between elements or shown in capitals.
        const chars: { node: Node; at: number; c: string }[] = [];
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const node = walker.currentNode;
          if (!node.parentElement?.checkVisibility()) continue;
          const s = node.nodeValue ?? '';
          for (let at = 0; at < s.length; at++) if (s[at].trim()) chars.push({ node, at, c: s[at].toLowerCase()[0] });
        }
        const want = Array.from(text.replace(/\s+/g, '').split(''), (c) => c.toLowerCase()[0]).join('');
        const from = chars.map((x) => x.c).join('').indexOf(want);
        if (want && from >= 0) {
          const last = chars[from + want.length - 1];
          place = document.createRange();
          place.setStart(chars[from].node, chars[from].at);
          place.setEnd(last.node, last.at + 1);
        }
      }
      (place instanceof Range ? place.startContainer.parentElement! : place).scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const r = place.getBoundingClientRect();
      const left = Math.max(1, r.left - 7);
      const top = Math.max(1, r.top - 7);
      const mark = document.createElement('div');
      mark.id = 'qa-frame';
      Object.assign(mark.style, {
        position: 'fixed', left: `${left}px`, top: `${top}px`, right: 'auto', bottom: 'auto', margin: '0', padding: '0', boxSizing: 'border-box',
        width: `${Math.min(innerWidth - 1, r.right + 7) - left}px`, height: `${Math.min(innerHeight - 1, r.bottom + 7) - top}px`,
        border: '3px solid rgb(255, 0, 40)', borderRadius: '6px', background: 'transparent', pointerEvents: 'none', zIndex: '2147483647',
      });
      document.body.append(mark);
      // Above the site's own pop-ups.
      if (mark.showPopover) {
        mark.popover = 'manual';
        mark.showPopover();
      }
    }, spot.at === 'card' ? spot.text : undefined);
  }
}
