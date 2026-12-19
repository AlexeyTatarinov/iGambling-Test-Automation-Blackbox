import type { Frame, Locator, Page } from '@playwright/test';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import type { GameCheck } from '../config/games';
import { attachShot, expect, test } from './fixtures';

export const UNAVAILABLE = /no disponible|indispon[ií]vel|not available|unavailable/i;
export const DEMO_BUTTON = /demo/i;
export const REAL_BUTTON = /^(jugar|jogar|play)$/i;

/** Share of pixels that differ between two PNG screenshots of the same size (0..1). */
export function diffRatio(a: Buffer, b: Buffer): number {
  const pa = PNG.sync.read(a);
  const pb = PNG.sync.read(b);
  if (pa.width !== pb.width || pa.height !== pb.height) return 1;
  const changed = pixelmatch(pa.data, pb.data, null, pa.width, pa.height, { threshold: 0.15 });
  return changed / (pa.width * pa.height);
}

export async function openGamePage(page: Page, lang: string, game: GameCheck): Promise<void> {
  await page.goto(`/${lang}/casino/${game.section}/game/${game.slug}`);
  const unavailable = page.getByText(UNAVAILABLE).first();
  const launch = page.getByRole('button', { name: game.demo ? DEMO_BUTTON : REAL_BUTTON }).first();
  await expect(unavailable.or(launch)).toBeVisible({ timeout: 60_000 });
  expect(await unavailable.isVisible(), `"${game.slug}" page says the game is unavailable`).toBe(false);
}

/** Waits until the main page has not navigated for `quietMs`: the site reloads itself once or twice after opening. */
async function settled(page: Page, quietMs = 5000, maxMs = 40_000): Promise<void> {
  let last = Date.now();
  const onNav = (f: Frame) => {
    if (f === page.mainFrame()) last = Date.now();
  };
  page.on('framenavigated', onNav);
  const end = Date.now() + maxMs;
  while (Date.now() - last < quietMs && Date.now() < end) await page.waitForTimeout(250);
  page.off('framenavigated', onNav);
}

/**
 * Presses the launch button and waits for the game. A reload of the page closes
 * the game, so wait for the page to settle first and press again if it happens anyway.
 */
export async function launchGame(page: Page, button: RegExp): Promise<Locator> {
  await settled(page);
  const launch = page.getByRole('button', { name: button }).first();
  const frame = page.locator(GAME_FRAME).first();
  let presses = 0;
  for (; presses < 4 && !(await answered(frame.isVisible())); ) {
    presses++;
    await launch.click();
    await frame.waitFor({ state: 'visible', timeout: 30_000 }).catch(() => {});
  }
  if (presses > 1) test.info().annotations.push({ type: 'launch', description: `the game opened after ${presses} presses` });
  return gameFrame(page);
}

const GAME_FRAME = 'iframe[data-id="casino-game-iframe"], iframe[src*="launch"], iframe[src*="game"]';

export async function gameFrame(page: Page): Promise<Locator> {
  const frame = page.locator(GAME_FRAME).first();
  await expect(frame, 'game iframe did not appear').toBeVisible({ timeout: 30_000 });
  test.info().annotations.push({ type: 'launch-url', description: ((await frame.getAttribute('src')) ?? '').slice(0, 300) });
  return frame;
}

/** A hung game blocks the page, and some Playwright calls then wait until the test itself times out. */
export async function answered<T>(action: Promise<T>, ms = 45_000): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`the game froze the page: no answer for ${ms / 1000} s`)), ms);
  });
  try {
    return await Promise.race([action, late]);
  } finally {
    clearTimeout(timer);
    action.catch(() => {}); // it may still fail after the test has moved on
  }
}

async function clickAt(page: Page, frame: Locator, [fx, fy]: [number, number]): Promise<void> {
  const box = await answered(frame.boundingBox());
  if (!box) throw new Error('game iframe has no size');
  await answered(page.mouse.click(box.x + box.width * fx, box.y + box.height * fy));
}

const LOGIN_DIALOG = /se requiere autorizaci[oó]n|autoriza[cç][aã]o necess[aá]ria|authori[sz]ation (is )?required/i;

/** The site may cover a running demo with a "log in to continue" window: say so instead of "the game is stuck". */
async function assertNoLoginDialog(page: Page): Promise<void> {
  const dialog = page.getByText(LOGIN_DIALOG).first();
  if (!(await answered(dialog.isVisible()))) return;
  await attachShot('login-window', await page.screenshot({ animations: 'allow' }));
  throw new Error('the site asks to log in to play the game');
}

/** Screenshot of the iframe area. Element screenshots wait for the element to stop animating, which a game never does. */
async function shot(page: Page, frame: Locator): Promise<Buffer> {
  await assertNoLoginDialog(page);
  const box = await frame.boundingBox({ timeout: 5000 }).catch(() => null);
  if (!box) throw new Error('the game closed by itself after it had opened');
  return answered(page.screenshot({ clip: box, animations: 'allow' }));
}

/**
 * Checks that a launched game finished loading and reacts to input: a tap must
 * change the picture (a stuck loader does not), and a spin must change the reels.
 * A game that does not react gets more chances after further waits (slow CDN / proxy).
 */
export async function exerciseGame(page: Page, frame: Locator, game: GameCheck): Promise<void> {
  const info = test.info();
  await page.waitForTimeout((game.loadSeconds ?? 25) * 1000);

  let loaded: Buffer = Buffer.alloc(0);
  let started: Buffer = Buffer.alloc(0);
  let tapChange = 0;
  for (let attempt = 1; attempt <= 5 && tapChange <= 0.03; attempt++) {
    if (attempt > 1) await page.waitForTimeout(20_000);
    loaded = await shot(page, frame);
    await clickAt(page, frame, game.tapToStart ?? [0.5, 0.5]);
    await page.waitForTimeout(4000);
    started = await shot(page, frame);
    tapChange = diffRatio(loaded, started);
    info.annotations.push({ type: 'tap-change', description: `attempt ${attempt}: ${(tapChange * 100).toFixed(1)}% of pixels` });
  }
  await attachShot('1-before-tap', loaded);
  await attachShot('2-after-tap', started);
  expect(tapChange, 'game did not react to a tap: stuck on the loading screen?').toBeGreaterThan(0.03);

  if (!game.spin) {
    info.annotations.push({ type: 'needs-calibration', description: 'no spin coordinates: spin not checked' });
    return;
  }
  await clickAt(page, frame, game.spin);
  await page.waitForTimeout(5000);
  const spun = await shot(page, frame);
  await attachShot('3-after-spin', spun);
  const spinChange = diffRatio(started, spun);
  info.annotations.push({ type: 'spin-change', description: `${(spinChange * 100).toFixed(1)}% of pixels` });
  expect(spinChange, 'reels did not change after pressing spin').toBeGreaterThan(0.05);
}
