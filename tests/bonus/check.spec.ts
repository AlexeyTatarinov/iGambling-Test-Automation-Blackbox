import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Browser } from '@playwright/test';
import { PNG } from 'pngjs';
import { runCheck } from '../../lib/bonus/engine';
import { mockBonus, mockSiteConfig, startMockSite, type Defect, type MockState } from '../../lib/bonus/mock-site';
import type { BonusProfile } from '../../lib/bonus/profile';
import type { BonusRequest, CheckReport, Mode } from '../../lib/bonus/types';
import { WebDriver } from '../../lib/bonus/web-driver';

/** The whole check in a real browser against the made-up casino: a good bonus passes, each planted defect is named. */
test.describe.configure({ mode: 'parallel' });

const PROFILE = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'config', 'bonus-profiles.json'), 'utf8'))[0] as BonusProfile;
const REQ: BonusRequest = {
  site: 'demo-casino-co', name: 'Giros de Bienvenida', kind: 'freespins', source: { type: 'manual' }, game: 'sweet-demo',
  spins: 5, spinValue: 500, winningsTo: 'bonus', wager: 30,
};
const MONEY: BonusRequest = { site: REQ.site, name: 'Bono Extra', kind: 'money', source: { type: 'manual' }, amount: 1000, wager: 10 };
const moneyBonus = (over = {}) => mockBonus({ name: 'Bono Extra', type: 'money', amount: 1000, wager: 10, spins: undefined, spinValue: undefined, game: undefined, ...over });

interface Options {
  mode?: Mode;
  signal?: AbortSignal;
  onStage?: (s: string) => void;
  /** Folder for the pictures when one test runs two checks. */
  dir?: string;
  /** Deposit a person has credited before the check. */
  credit?: number;
}

async function check(browser: Browser, req: BonusRequest, site: Partial<Omit<MockState, 'defects'>> & { defects?: Defect[] }, { dir = '', credit, ...o }: Options = {}): Promise<CheckReport & { state: MockState }> {
  const mock = await startMockSite(site);
  if (credit) mock.credit(credit);
  const context = await browser.newContext({ viewport: { width: 800, height: 860 } });
  try {
    const driver = new WebDriver(context, mockSiteConfig(mock.url), PROFILE, test.info().outputPath(dir), 4000);
    await driver.open();
    const report = await runCheck(driver, req, { mode: 'bets', currency: 'COP', lang: 'es', pollMs: 100, settleMs: 1500, arriveMs: 800, bets: 3, ...o });
    return { ...report, state: mock.state };
  } finally {
    await context.close();
    await mock.close();
  }
}
const bugs = (r: CheckReport) => r.findings.filter((f) => f.level === 'bug').map((f) => f.text).join('\n');

test('a correct free spins bonus passes and is removed afterwards', async ({ browser }) => {
  const r = await check(browser, REQ, {});
  expect(r.findings.filter((f) => f.level !== 'ok')).toEqual([]);
  expect(r.shots.filter((s) => s.note)).toEqual([]);
  expect(r).toMatchObject({ verdict: 'passed', cleanup: 'clean', after: { real: 0, bonus: 0 } });
  expect(r.state.betCount).toBe(3);
});

const DEFECTS: [Defect, RegExp][] = [
  ['wager-multiplier', /вейджер 140000, а должен быть 4000 × 30/],
  ['progress-stuck', /отыгрыш сломан: ставок сделано 3, прогресс 0, а должен быть 300/],
  ['counter-stuck', /спин 1: осталось 5/],
  ['winnings-to-real', /на бонусный счёт пришло 0, а должно 4000[\s\S]*реальный счёт изменился на 4000/],
  ['spin-value', /номинал спина 200, а в заявке 500/],
];
for (const [defect, expected] of DEFECTS) {
  test(`reports a planted defect: ${defect}`, async ({ browser }) => {
    const r = await check(browser, REQ, { defects: [defect] });
    expect(r.verdict).toBe('bonus-bug');
    expect(bugs(r)).toMatch(expected);
    expect(r.cleanup).toBe('clean');
  });
}

test('a wrong card text is a text bug, not a bonus bug', async ({ browser }) => {
  const r = await check(browser, REQ, { defects: ['card-text'] });
  expect(r.verdict).toBe('text-bug');
});

/** Size of the red frame on a picture, 0 × 0 without one. */
function frameOn(file: string): { width: number; height: number } {
  const { data, width } = PNG.sync.read(fs.readFileSync(file));
  let [left, top, right, bottom] = [Infinity, Infinity, -1, -1];
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] !== 255 || data[i + 1] !== 0 || data[i + 2] !== 40) continue;
    const x = (i / 4) % width;
    const y = Math.floor(i / 4 / width);
    [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x), Math.max(bottom, y)];
  }
  return right < 0 ? { width: 0, height: 0 } : { width: right - left, height: bottom - top };
}

test('bugs get a picture with a red frame and a note, other pictures get none', async ({ browser }) => {
  const [text, money] = await Promise.all((['card-text', 'winnings-to-real'] as const).map((d) => check(browser, REQ, { defects: [d] }, { dir: d })));
  const [wrong] = text.shots.filter((s) => s.note);
  expect(wrong.note).toContain('вейджер 20, а в заявке 30');
  // Around the words, not the whole 800 px wide card.
  const words = frameOn(wrong.file);
  expect(words.width).toBeGreaterThan(100);
  expect(words.width).toBeLessThan(300);
  expect(words.height).toBeLessThan(50);
  expect(frameOn(text.shots.findLast((s) => !s.note)!.file)).toEqual({ width: 0, height: 0 });

  expect(money.shots.find((s) => s.note)!.note).toContain('реальный счёт изменился на 4000');
  expect((frameOn(money.shots.find((s) => s.note)!.file)).width).toBeGreaterThan(300);
});

test('finds the bonus by the CRM node ID among cards with the same name', async ({ browser }) => {
  const bonuses = [mockBonus({ id: 'old', nodeId: '100', spins: 3 }), mockBonus({ id: 'new', nodeId: '200' })];
  const r = await check(browser, { ...REQ, name: '', nodeId: '200' }, { bonuses });
  expect(r).toMatchObject({ verdict: 'passed', instanceId: 'new' });
  // The site does not pass the ID on: say so instead of "has not come".
  const noId = await check(browser, { ...REQ, name: '', nodeId: '200' }, {});
  expect(noId.reason).toContain('добавьте в заявку название');
});

test('reads the multiplier from the card after the free spins', async ({ browser }) => {
  const good = await check(browser, REQ, { bonuses: [mockBonus({ lateWager: 30 })] });
  expect(good.verdict).toBe('passed');
  expect(good.findings.filter((f) => f.level !== 'ok')).toEqual([]);
  const wrong = await check(browser, REQ, { bonuses: [mockBonus({ lateWager: 40 })] });
  expect(wrong.verdict).toBe('text-bug');
  expect(wrong.findings.map((f) => f.text).join()).toContain('вейджер x40, а в заявке x30');
});

test('a bonus without wagering closes itself: the clean-up does not fail', async ({ browser }) => {
  const r = await check(browser, { ...REQ, wager: 0, winningsTo: 'real', maxWin: 3000 }, { real: 700, bonuses: [mockBonus({ wager: 0, maxWin: 3000 })] });
  expect(bugs(r)).toBe('');
  expect(r).toMatchObject({ verdict: 'passed', cleanup: 'clean', before: { real: 700 }, after: { real: 3700 } });
});

test('nothing won: partial, no false bug', async ({ browser }) => {
  const r = await check(browser, REQ, { wins: [0] });
  expect(r).toMatchObject({ verdict: 'partial', cleanup: 'clean' });
  expect(r.reason).toContain('ничего не выиграли');
});

test('real money on the account is never bet', async ({ browser }) => {
  const r = await check(browser, REQ, { real: 5000 });
  expect(r.verdict).toBe('partial');
  expect(r.reason).toContain('реальные деньги');
  expect(r.state).toMatchObject({ real: 5000, betCount: 0 });
});

test('stops when a free spin takes real money', async ({ browser }) => {
  const r = await check(browser, REQ, { real: 5000, defects: ['real-debited'] });
  expect(bugs(r)).toContain('списаны реальные деньги');
  expect(r.state.real).toBe(4500);
});

test('does not press spin when the game shows no free spins', async ({ browser }) => {
  const r = await check(browser, REQ, { real: 5000, defects: ['no-free-spins-mode'] });
  expect(r.verdict).toBe('not-verified');
  expect(r.state.bonuses[0].won ?? 0).toBe(0);
});

test('bonus money: credited, wagering counted; small balance is not a bug', async ({ browser }) => {
  const r = await check(browser, MONEY, { bonuses: [moneyBonus()] });
  expect(bugs(r)).toBe('');
  expect(r.verdict).toBe('passed');
  const small = await check(browser, { ...MONEY, amount: 50 }, { bonuses: [moneyBonus({ amount: 50 })] });
  expect(small.verdict).toBe('partial');
  expect(small.reason).toContain('не хватает');
});

const DEPOSIT: BonusRequest = { site: REQ.site, name: 'Bono Depósito', kind: 'money', source: { type: 'deposit', account: 'co-1' }, deposit: 700, percent: 150, amount: 1050, wager: 35 };
const depositBonus = (over = {}) => mockBonus({ name: 'Bono Depósito', type: 'money', state: 'ACTIVE', percent: 150, wager: 35, spins: undefined, spinValue: undefined, game: undefined, ...over });

test('deposit bonus: credited, wagered with real money first, progress arrives late', async ({ browser }) => {
  const r = await check(browser, DEPOSIT, { bonuses: [depositBonus()], lagMs: 2500 }, { credit: 700 });
  expect(bugs(r)).toBe('');
  expect(r).toMatchObject({ verdict: 'passed', cleanup: 'clean' });
  expect(r.findings.map((f) => f.text).join()).toMatch(/бонус 1050 начислен[\s\S]*36750 = 1050 × 35[\s\S]*подтверждено ставок — 3[\s\S]*осталось 550 реальных/);
});

test('deposit bonus played to the end: the rest is written off and the site closes it', async ({ browser }) => {
  const r = await check(browser, { ...DEPOSIT, deposit: 70, amount: 105 }, { bonuses: [depositBonus()], lagMs: 1500 }, { credit: 70 });
  expect(bugs(r)).toBe('');
  expect(r).toMatchObject({ verdict: 'passed', cleanup: 'clean', after: { real: 0, bonus: 0 } });
  expect(r.findings.map((f) => f.text).join()).toMatch(/остаток 75 меньше ставки[\s\S]*сам закрыл бонус/);
});

test('deposit bonus: no money, wrong bonus, money that is not for the check', async ({ browser }) => {
  const [none, wrong, extra, look] = await Promise.all([
    check(browser, DEPOSIT, { bonuses: [depositBonus()] }, { dir: 'none' }),
    check(browser, DEPOSIT, { bonuses: [depositBonus()], defects: ['deposit-bonus'] }, { dir: 'wrong', credit: 700 }),
    check(browser, DEPOSIT, { bonuses: [depositBonus()], real: 300 }, { dir: 'extra', credit: 700 }),
    check(browser, DEPOSIT, { bonuses: [depositBonus()] }, { dir: 'look', credit: 700, mode: 'read' }),
  ]);
  expect(none).toMatchObject({ unfunded: true, verdict: 'not-verified', cleanup: 'not-needed' });
  expect(bugs(wrong)).toContain('начислен бонус 525, а должен быть 1050');
  expect(extra.reason).toContain('Чужие деньги бот не ставит');
  expect(extra.state).toMatchObject({ real: 1000, betCount: 0 });
  // Looking places no bets and leaves the bonus alone.
  expect(look).toMatchObject({ verdict: 'partial', cleanup: 'not-needed', state: { betCount: 0, real: 700 } });
  expect(look.state.bonuses[0].state).toBe('ACTIVE');
});

test('modes: "read" touches nothing, "spins" places no bets', async ({ browser }) => {
  const read = await check(browser, REQ, {}, { mode: 'read' });
  expect(read).toMatchObject({ verdict: 'partial', cleanup: 'not-needed' });
  expect(read.state.bonuses[0].state).toBe('AVAILABLE');
  const spins = await check(browser, REQ, {}, { mode: 'spins' });
  expect(spins.verdict).toBe('partial');
  expect(spins.state.betCount).toBe(0);
});

test('promo code: accepted, or the site refusal is quoted', async ({ browser }) => {
  const promo = (code: string): BonusRequest => ({ ...REQ, name: 'Bono DEMO10', source: { type: 'promocode', code } });
  expect((await check(browser, promo('DEMO10'), { bonuses: [] })).verdict).toBe('passed');
  const no = await check(browser, promo('WRONG'), { bonuses: [] });
  expect(no.verdict).toBe('not-verified');
  expect(no.reason).toContain('El código no existe');
});

test('missing bonus, foreign active bonus, blocked cancel', async ({ browser }) => {
  const missing = await check(browser, { ...REQ, name: 'Otro' }, {});
  expect(missing.reason).toContain('не пришёл');
  const foreign = await check(browser, REQ, { bonuses: [mockBonus({ id: 'x', name: 'Viejo', state: 'ACTIVE' }), mockBonus()] });
  expect(foreign).toMatchObject({ verdict: 'not-verified', cleanup: 'not-needed' });
  expect((await check(browser, REQ, { defects: ['cancel-blocked'] })).cleanup).toBe('failed');
});

test('keeps the bonus for a person to look at when asked', async ({ browser }) => {
  const r = await check(browser, { ...REQ, keepOnBug: true }, { defects: ['wager-multiplier'] });
  expect(r.cleanup).toBe('kept');
  expect(r.state.bonuses[0].state).toBe('ACTIVE');
});

test('cancelled in the middle: stops and still cleans up', async ({ browser }) => {
  const abort = new AbortController();
  const r = await check(browser, REQ, {}, { signal: abort.signal, onStage: (s) => s === 'кручу фриспины' && abort.abort() });
  expect(r).toMatchObject({ verdict: 'stopped', cleanup: 'clean' });
  expect(r.state.bonuses[0].state).toBe('CLOSED');
});
