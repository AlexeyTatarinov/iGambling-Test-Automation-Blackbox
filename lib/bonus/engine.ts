/**
 * One bonus check: take → compare terms → activate → free spins → first wagering
 * bets → clean up. Knows nothing about a particular site: that is the driver's job.
 */
import type { Lang } from '../../config/sites';
import { CURRENCY_DECIMALS } from '../money';
import { cardWager, compareCardText } from './card-text';
import { gameKey } from './profile';
import { titleOf } from './request';
import { Stop, type BonusDriver, type BonusInstance, type BonusRequest, type CheckReport, type Finding, type Mode, type Round, type Shot, type Spot, type Verdict, type Wallet } from './types';

export interface EngineOptions {
  mode: Mode;
  currency: string;
  lang: Lang;
  /** Bonus instances already used by earlier checks on this account. */
  seen?: Set<string>;
  /** How long to wait for a bonus given by hand. */
  arriveMs?: number;
  /** How long the wallet and the bonus may lag behind the game. */
  settleMs?: number;
  pollMs?: number;
  bets?: number;
  maxMinutes?: number;
  signal?: AbortSignal;
  onStage?: (stage: string) => void;
  onInstance?: (id: string) => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const norm = (s: string) => s.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();

export function verdictOf(findings: Finding[], stop?: Stop): Verdict {
  // A bug that was seen stays a bug, whatever ended the check.
  if (findings.some((f) => f.level === 'bug')) return 'bonus-bug';
  if (stop && stop.verdict !== 'partial') return stop.verdict;
  if (findings.some((f) => f.level === 'text')) return 'text-bug';
  if (stop || findings.some((f) => f.level === 'partial')) return 'partial';
  return 'passed';
}

export async function runCheck(driver: BonusDriver, req: BonusRequest, o: EngineOptions): Promise<CheckReport> {
  const started = Date.now();
  const deadline = started + (o.maxMinutes ?? 20) * 60_000;
  const poll = o.pollMs ?? 3000;
  const settle = o.settleMs ?? 30_000;
  const unit = 10 ** -(CURRENCY_DECIMALS[o.currency] ?? 2);
  /** One smallest unit of tolerance: providers and the platform round differently. */
  const same = (a: number, b: number) => Math.abs(a - b) <= unit * 1.0001;
  const round = (x: number) => Math.round(x / unit) * unit;
  const show = (x: number) => String(+x.toFixed(2));

  const findings: Finding[] = [];
  const add = (level: Finding['level'], text: string, seen?: string) => void findings.push({ level, text, seen });
  const shots: Shot[] = [];
  const shoot = async (name: string) => {
    const file = await driver.screenshot(name).catch(() => undefined);
    if (file) shots.push({ file });
  };
  /** A picture for a bug, with the place framed. No spot = the bug is inside the game. */
  const shootBug = async (note: string, spot?: Spot) => {
    const file = await driver.screenshot(`bug-${shots.length + 1}`, spot).catch(() => undefined);
    if (file) shots.push({ file, note });
  };
  const bug = async (text: string, spot?: Spot) => {
    add('bug', text);
    await shootBug(text, spot);
  };
  const BALANCE: Spot = { at: 'balance' };
  const card = (bonus: BonusInstance, text?: string): Spot => ({ at: 'card', bonus, text });
  const guard = () => {
    if (o.signal?.aborted) throw new Stop('stopped', 'проверку отменили');
    if (Date.now() > deadline) throw new Stop('stopped', 'вышло время на проверку');
  };
  /** Polls until the condition holds; returns the last value either way. */
  const until = async <T>(read: () => Promise<T>, ok: (v: T) => boolean, ms: number): Promise<T> => {
    const end = Date.now() + ms;
    for (;;) {
      guard();
      const v = await read();
      if (ok(v) || Date.now() >= end) return v;
      await sleep(poll);
    }
  };

  let before: Wallet | undefined;
  let after: Wallet | undefined;
  let mine: BonusInstance | undefined;
  let touched = false;
  let known = new Set<string>();
  let stop: Stop | undefined;
  const read = async (id: string) => (await driver.bonuses()).find((b) => b.id === id);
  /** Bonuses this check started: ours, and a separate one some platforms create for the winnings. */
  const ours = (b: BonusInstance) => b.id === mine?.id || !known.has(b.id);

  try {
    o.onStage?.('смотрю аккаунт');
    guard();
    before = await driver.wallet();
    const existing = await driver.bonuses();
    const active = existing.find((b) => b.status === 'active');
    if (active) throw new Stop('not-verified', `на аккаунте уже активен бонус «${active.name}», отмените его и повторите`);

    // ---- take ----
    o.onStage?.('жду бонус');
    // The node ID is exact, a name can be shared by a bonus and its older copy. Not every site passes the ID on.
    const byId = (b: BonusInstance) => (req.nodeId && b.nodeId !== undefined ? b.nodeId === req.nodeId : !!req.name && norm(b.name) === norm(req.name));
    const fits = (b: BonusInstance) => byId(b) && b.status !== 'closed' && !o.seen?.has(b.id);
    if (req.source.type !== 'manual' && !existing.some(fits)) {
      if (o.mode === 'read') throw new Stop('partial', 'включён режим «только смотреть»: промокод и участие в акции расходуют бонус, поэтому бот их не нажимал');
      touched = true;
      known = new Set(existing.map((b) => b.id));
      const refusal = await driver.claim(req);
      if (refusal) {
        await shoot('refused');
        throw new Stop('not-verified', `сайт отказал в бонусе: «${refusal.slice(0, 200)}»`);
      }
    }
    const list = await until(() => driver.bonuses(), (l) => l.some(fits), req.source.type === 'manual' ? (o.arriveMs ?? 120_000) : settle);
    mine = list.find(fits);
    if (!mine) {
      await shoot('no-bonus');
      const others = list.filter((b) => b.status === 'available').map((b) => `«${b.name}»`);
      if (!req.name && list.length && list.every((b) => b.nodeId === undefined)) throw new Stop('not-verified', 'сайт не показывает ID ноды, по одному ID бонус не найти: добавьте в заявку название с карточки');
      throw new Stop('not-verified', `бонус ${titleOf(req)} не пришёл на аккаунт${others.length ? `; есть другие: ${others.join(', ')}` : ''}`);
    }
    known = new Set(list.map((b) => b.id));
    add('ok', `бонус «${mine.name}» есть на аккаунте${req.nodeId && mine.nodeId ? `, ID ноды ${mine.nodeId}` : ''}`);
    if (req.nodeId && mine.nodeId === undefined) add('warn', 'сайт не показывает ID ноды, бонус найден по названию');
    if (req.name && norm(mine.name) !== norm(req.name)) add('text', `название на карточке «${mine.name}», а в заявке «${req.name}»`, mine.name);

    // ---- terms ----
    o.onStage?.('сверяю условия');
    compareTerms(mine, req, same, add);
    const text = await driver.cardText(mine);
    await shoot('card');
    if (text) findings.push(...compareCardText(text, req, o.lang));
    else add('warn', 'текст карточки не читается: в профиле сайта не указано, где он');
    for (const f of findings.filter((x) => x.level === 'bug' || x.level === 'text').slice(0, 6)) await shootBug(f.text, card(mine, f.seen));
    if (req.kind === 'coins' || req.kind === 'freebet') throw new Stop('partial', 'для этого типа бонуса пока сверяются только условия');
    if (o.mode === 'read') throw new Stop('partial', 'режим «только смотреть»: сверены условия, бонус не активирован');

    // ---- activate ----
    // From here on the bonus is spent; a look in the read mode leaves it for a later check.
    o.onInstance?.(mine.id);
    if (mine.status !== 'active') {
      o.onStage?.('активирую');
      guard();
      touched = true;
      await driver.activate(mine);
      const id = mine.id;
      const now = await until(() => read(id), (b) => b?.status === 'active', settle);
      await shoot('activated');
      if (now?.status !== 'active') {
        await bug('после активации бонус не стал активным', card(mine));
        throw new Stop('partial', 'бонус не активировался');
      }
      mine = now;
      add('ok', 'бонус активирован');
    }
    touched = true;
    const activated = await driver.wallet();
    if (!same(activated.real, before.real)) await bug(`при активации реальный баланс изменился: ${show(before.real)} → ${show(activated.real)}`, BALANCE);

    // ---- what is credited ----
    let credited: number;
    if (req.kind === 'freespins') {
      credited = await playFreeSpins(activated);
      if (credited === 0) throw new Stop('partial', 'фриспины ничего не выиграли, отыгрывать нечего: перевыдайте бонус, чтобы проверить вейджер');
    } else {
      const w = await until(() => driver.wallet(), (x) => same(x.bonus - before!.bonus, req.amount!), settle);
      credited = w.bonus - before.bonus;
      if (same(credited, req.amount!)) add('ok', `на бонусный счёт пришло ${show(credited)}`);
      else await bug(`на бонусный счёт пришло ${show(credited)}, а в заявке ${show(req.amount!)}`, BALANCE);
      if (credited <= 0) throw new Stop('partial', 'бонусных денег нет, отыгрывать нечего');
    }

    // ---- wagering ----
    if (req.wager > 0) await checkWagering(credited);
    else {
      const extra = (await driver.bonuses()).find((b) => b.status === 'active' && ours(b) && (b.wagerTarget ?? 0) > 0);
      if (extra) await bug(`бонус должен быть без вейджера, а сайт требует отыграть ${show(extra.wagerTarget!)}`, card(extra));
      else add('ok', 'вейджера нет, как и должно быть');
    }
  } catch (e) {
    stop = e instanceof Stop ? e : new Stop('not-verified', `проверка прервалась: ${(e as Error).message.split('\n')[0].slice(0, 200)}`);
    if (!(e instanceof Stop)) await shoot('error');
  }

  // ---- clean up: always, also after a failure ----
  let cleanup: CheckReport['cleanup'] = 'not-needed';
  const buggy = findings.some((f) => f.level === 'bug');
  if (touched) {
    o.onStage?.('убираю за собой');
    if (buggy && req.keepOnBug) {
      cleanup = 'kept';
      await driver.closeGame().catch(() => {});
    } else {
      cleanup = (await cleanUp(driver, ours, { pollMs: poll, waitMs: settle })) ? 'clean' : 'failed';
    }
  }
  after = await driver.wallet().catch(() => undefined);
  if (cleanup === 'clean' && after && before && after.bonus > before.bonus + unit) {
    add('warn', `после отмены бонуса на бонусном счёте осталось ${show(after.bonus - before.bonus)}`);
  }

  return {
    verdict: verdictOf(findings, stop),
    reason: stop?.message,
    findings,
    instanceId: mine?.id,
    before,
    after,
    shots,
    cleanup,
    seconds: Math.round((Date.now() - started) / 1000),
  };

  async function playFreeSpins(start: Wallet): Promise<number> {
    o.onStage?.('кручу фриспины');
    const total = req.spins!;
    const opened = await driver.openGame(req.game!);
    if (opened.spinsLeft === undefined && (start.real > 0 || o.mode !== 'bets')) {
      // Pressing spin outside the free spins mode would bet the account's own money.
      throw new Stop('not-verified', 'игра не сообщила о фриспинах до первого спина, крутить вслепую нельзя: ставка могла уйти с баланса');
    }
    if (opened.spinsLeft !== undefined && opened.spinsLeft !== total) await bug(`игра показывает ${opened.spinsLeft} фриспинов, а в заявке ${total}`);
    if (opened.spinsLeft === 0) throw new Stop('partial', 'игра открылась без фриспинов');

    let left = opened.spinsLeft ?? total;
    const count = left;
    let won = 0;
    let wrongValue = false;
    for (let i = 1; i <= count; i++) {
      guard();
      const r = await driver.playRound();
      won = r.win + won;
      if (r.spinsLeft === undefined) throw new Stop('not-verified', `спин ${i}: игра не прислала остаток фриспинов`);
      if (r.spinsLeft !== left - 1) {
        await bug(`спин ${i}: осталось ${r.spinsLeft} фриспинов, а должно быть ${left - 1}`);
        // The counter is broken: more presses could turn into real bets.
        throw new Stop('partial', 'счётчик фриспинов сломан, дальше не крутил');
      }
      left = r.spinsLeft;
      if (!wrongValue && req.spinValue && r.bet !== undefined && !same(r.bet, req.spinValue)) {
        wrongValue = true;
        await bug(`номинал спина ${show(r.bet)}, а в заявке ${show(req.spinValue)}`);
      }
      // Reading the wallet reloads a page of the site: often enough to notice a wrong bet early, not on every spin.
      if (i > 2 && i % 5 && i < count) continue;
      const w = await driver.wallet();
      if (w.real < start.real - unit) {
        await bug(`спин ${i}: списаны реальные деньги, ${show(start.real)} → ${show(w.real)}`, BALANCE);
        throw new Stop('stopped', 'фриспин списал реальные деньги');
      }
      if (w.bonus < start.bonus - unit) await bug(`спин ${i}: списаны бонусные деньги, ${show(start.bonus)} → ${show(w.bonus)}`, BALANCE);
      if (i === 1) await shoot('first-spin');
    }
    add('ok', `прокручено ${count} фриспинов, счётчик уменьшался правильно`);
    await shoot('last-spin');
    await driver.closeGame();

    o.onStage?.('сверяю выигрыш');
    won = round(won);
    const expected = req.maxWin ? Math.min(won, req.maxWin) : won;
    const to = req.winningsTo!;
    const other = to === 'real' ? 'bonus' : 'real';
    const label = { real: 'реальный', bonus: 'бонусный' };
    const w = await until(() => driver.wallet(), (x) => same(x[to] - start[to], expected), settle);
    const got = w[to] - start[to];
    const wrong = w[other] - start[other];
    const capped = expected < won ? ` (выиграно ${show(won)}, потолок ${show(req.maxWin!)})` : '';
    const wrongMoney: string[] = [];
    if (same(got, expected)) add('ok', expected ? `выигрыш ${show(expected)} пришёл на ${label[to]} счёт${capped}` : 'фриспины закончились без выигрыша');
    else wrongMoney.push(`на ${label[to]} счёт пришло ${show(got)}, а должно ${show(expected)}${capped}`);
    if (Math.abs(wrong) > unit) wrongMoney.push(`${label[other]} счёт изменился на ${show(wrong)}, хотя выигрыш должен идти на ${label[to]}`);
    for (const text of wrongMoney) add('bug', text);
    if (wrongMoney.length) await shootBug(wrongMoney.join('\n'), BALANCE);
    return Math.max(0, got);
  }

  /** What the card says about the multiplier now that wagering has started. */
  async function compareShownWager(b: BonusInstance): Promise<void> {
    const seen = await driver
      .cardText(b)
      .then((t) => (t ? cardWager(t) : undefined))
      .catch(() => undefined);
    const wrongAlready = findings.some((f) => f.level === 'text' && f.text.startsWith('текст карточки: вейджер'));
    if (seen === undefined || wrongAlready) return;
    // It could not be read before the spins; now it can.
    const i = findings.findIndex((f) => f.level === 'warn' && f.text.includes('«вейджер»'));
    if (i >= 0) findings.splice(i, 1);
    if (seen.value === req.wager) return add('ok', `на карточке после начала отыгрыша: вейджер x${seen.value}`);
    const text = `на карточке после начала отыгрыша: вейджер x${seen.value}, а в заявке x${req.wager}`;
    add('text', text, seen.seen);
    await shootBug(text, card(b, seen.seen));
  }

  async function checkWagering(credited: number): Promise<void> {
    o.onStage?.('проверяю вейджер');
    const target = credited * req.wager;
    const find = async () => {
      const l = (await driver.bonuses()).filter((b) => b.status === 'active' && ours(b) && (b.wagerTarget ?? 0) > 0);
      return l.find((b) => b.id === mine!.id) ?? l[0];
    };
    const w = await until(find, Boolean, settle);
    await shoot('wager');
    if (!w) {
      await bug(`вейджер не создан: на счёт пришло ${show(credited)}, отыграть нужно ${show(target)}`, card(mine!));
      return;
    }
    // The base may be off by one unit of rounding, and the multiplier scales that.
    if (Math.abs(w.wagerTarget! - target) <= unit * (req.wager + 1)) add('ok', `вейджер ${show(w.wagerTarget!)} = ${show(credited)} × ${req.wager}`);
    else await bug(`вейджер ${show(w.wagerTarget!)}, а должен быть ${show(credited)} × ${req.wager} = ${show(target)}`, card(w));
    await compareShownWager(w);
    if (w.wagerProgress === undefined) throw new Stop('partial', 'сайт не отдаёт прогресс отыгрыша');
    if (!same(w.wagerProgress, 0)) await bug(`отыгрыш начинается с ${show(w.wagerProgress)}, а не с нуля`, card(w));

    if (o.mode !== 'bets') throw new Stop('partial', 'ставки отыгрыша выключены в настройках: вейджер создан, но его движение не проверено');
    let wallet = await driver.wallet();
    if (wallet.real > 0) throw new Stop('partial', 'ставки отыгрыша пропущены: на аккаунте есть реальные деньги, а они списываются первыми');
    const games = driver.referenceGames().filter((g) => !req.maxBet || g.bet <= req.maxBet);
    if (!games.length) throw new Stop('partial', 'нет подходящей эталонной игры для ставок отыгрыша');
    const game = games.find((g) => g.bet <= wallet.bonus + unit);
    if (!game) throw new Stop('partial', `на ставку отыгрыша не хватает суммы: на бонусном счёте ${show(wallet.bonus)}`);

    o.onStage?.('делаю ставки отыгрыша');
    const opened = await driver.openGame(game.slug);
    if (opened.spinsLeft) throw new Stop('not-verified', 'эталонная игра открылась с фриспинами, ставку проверить нельзя');
    let progress = w.wagerProgress;
    let done = 0;
    for (let i = 1; i <= (o.bets ?? 5); i++) {
      guard();
      if (wallet.bonus < game.bet - unit) {
        add(done ? 'ok' : 'partial', `бонусные деньги кончились после ${done} ставок`);
        break;
      }
      const r: Round = await driver.playRound();
      const bet = r.bet ?? game.bet;
      const expected = { bonus: wallet.bonus - bet + r.win, progress: progress + (bet * game.contribution) / 100 };
      const now = await until(() => driver.wallet(), (x) => same(x.bonus, expected.bonus), settle);
      if (!same(now.real, 0)) {
        await bug(`ставка ${i}: реальный счёт изменился на ${show(now.real)}, хотя ставка была с бонусного`, BALANCE);
        throw new Stop('stopped', 'реальный баланс изменился во время проверки');
      }
      if (!same(bet, game.bet)) throw new Stop('stopped', `игра поставила ${show(bet)} вместо ${show(game.bet)}`);
      if (!same(now.bonus, expected.bonus)) {
        await bug(`ставка ${i}: на бонусном счёте ${show(now.bonus)}, а должно быть ${show(expected.bonus)} (ставка ${show(bet)}, выигрыш ${show(r.win)})`, BALANCE);
        return;
      }
      const state = await until(() => read(w.id), (b) => !b || b.status === 'closed' || same(b.wagerProgress ?? -1, expected.progress), settle);
      if (!state || state.status === 'closed') {
        done++;
        add('ok', `сайт закрыл бонус после ${i}-й ставки: деньги кончились или отыгрыш завершён`);
        break;
      }
      if (!same(state.wagerProgress ?? -1, expected.progress)) {
        await bug(`отыгрыш сломан на ставке ${i}: прогресс ${show(state.wagerProgress ?? 0)}, а должен быть ${show(expected.progress)}`, card(state));
        return;
      }
      progress = state.wagerProgress!;
      wallet = now;
      done++;
    }
    await shoot('wager-progress');
    if (done) add('ok', `отыгрыш идёт правильно: подтверждено ставок — ${done}`);
  }
}

function compareTerms(b: BonusInstance, req: BonusRequest, same: (a: number, b: number) => boolean, add: (l: Finding['level'], t: string) => void): void {
  const missing: string[] = [];
  const num = (what: string, got: number | undefined, want: number | undefined) => {
    if (want === undefined) return;
    if (got === undefined) missing.push(what);
    else if (same(got, want)) add('ok', `${what}: ${want}`);
    else add('bug', `${what}: на сайте ${got}, а в заявке ${want}`);
  };
  num('фриспинов', b.spinsTotal, req.spins);
  num('номинал спина', b.spinValue, req.spinValue);
  num('сумма бонуса', b.amount, req.amount);
  num('вейджер', b.wagerMultiplier, req.wager);
  num('макс. выигрыш', b.maxWin, req.maxWin);
  if (req.game && b.game && gameKey(b.game) !== gameKey(req.game)) add('bug', `игра: на сайте «${b.game}», а в заявке «${req.game}»`);
  else if (req.game && !b.game) missing.push('игра');
  const time = (what: string, at: string | undefined, hours: number | undefined) => {
    if (!hours) return;
    if (!at) return void missing.push(what);
    const left = (new Date(at).getTime() - Date.now()) / 3_600_000;
    // The bonus may have been given up to a day before the check, and an end-of-day deadline adds up to a day.
    if (left > hours + 24 || left < hours - 24) add('bug', `${what}: осталось ${Math.round(left)} ч, а в заявке ${hours} ч`);
    else add('ok', `${what}: ${hours} ч`);
  };
  time('срок активации', b.activateBy, req.activateHours);
  time('срок отыгрыша', b.wagerBy, req.wagerHours);
  if (missing.length) add('warn', `сайт не отдаёт отдельными полями: ${missing.join(', ')}`);
}

/** Closes the game, waits for open bets and cancels what the check started. A bonus the platform closed itself needs nothing. */
export async function cleanUp(driver: BonusDriver, ours: (b: BonusInstance) => boolean, { pollMs = 3000, waitMs = 30_000 } = {}): Promise<boolean> {
  try {
    await driver.closeGame();
    const active = async () => (await driver.bonuses()).filter((b) => b.status === 'active' && ours(b));
    if (!(await active()).length) return true;
    const end = Date.now() + waitMs;
    while ((await driver.wallet()).pending > 0 && Date.now() < end) await sleep(pollMs);
    for (let attempt = 1; attempt <= 3; attempt++) {
      for (const b of await active()) await driver.cancel(b).catch(() => {});
      await sleep(pollMs);
      if (!(await active()).length) return true;
    }
  } catch {
    // Reported as a failed clean-up: the worker tries again later.
  }
  return false;
}
