import type { Locator, Page } from '@playwright/test';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import type { GameCheck } from '../config/games';
import { expect, test } from './fixtures';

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
  await expect(unavailable.or(launch)).toBeVisible({ timeout: 30_000 });
  expect(await unavailable.isVisible(), `"${game.slug}" page says the game is unavailable`).toBe(false);
}

export async function gameFrame(page: Page): Promise<Locator> {
  const frame = page.locator('iframe[src*="launch"], iframe[src*="game"]').first();
  await expect(frame, 'game iframe did not appear').toBeVisible({ timeout: 30_000 });
  test.info().annotations.push({ type: 'launch-url', description: ((await frame.getAttribute('src')) ?? '').slice(0, 300) });
  return frame;
}

async function clickAt(page: Page, frame: Locator, [fx, fy]: [number, number]): Promise<void> {
  const box = await frame.boundingBox();
  if (!box) throw new Error('game iframe has no size');
  await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
}

/** Screenshot of the iframe area. Element screenshots wait for the element to stop animating, which a game never does. */
async function shot(page: Page, frame: Locator): Promise<Buffer> {
  const box = await frame.boundingBox();
  if (!box) throw new Error('game iframe has no size');
  return page.screenshot({ clip: box, animations: 'allow' });
}

/**
 * Checks that a launched game finished loading and reacts to input: a tap must
 * change the picture (a stuck loader does not), and a spin must change the reels.
 * A game that does not react gets one more chance after a further wait (slow CDN / proxy).
 */
export async function exerciseGame(page: Page, frame: Locator, game: GameCheck): Promise<void> {
  const info = test.info();
  await page.waitForTimeout((game.loadSeconds ?? 25) * 1000);

  let loaded: Buffer = Buffer.alloc(0);
  let started: Buffer = Buffer.alloc(0);
  let tapChange = 0;
  for (let attempt = 1; attempt <= 2 && tapChange <= 0.03; attempt++) {
    if (attempt > 1) await page.waitForTimeout(15_000);
    loaded = await shot(page, frame);
    await clickAt(page, frame, game.tapToStart ?? [0.5, 0.5]);
    await page.waitForTimeout(4000);
    started = await shot(page, frame);
    tapChange = diffRatio(loaded, started);
    info.annotations.push({ type: 'tap-change', description: `attempt ${attempt}: ${(tapChange * 100).toFixed(1)}% of pixels` });
  }
  await info.attach('1-before-tap.png', { body: loaded, contentType: 'image/png' });
  await info.attach('2-after-tap.png', { body: started, contentType: 'image/png' });
  expect(tapChange, 'game did not react to a tap: stuck on the loading screen?').toBeGreaterThan(0.03);

  if (!game.spin) {
    info.annotations.push({ type: 'needs-calibration', description: 'no spin coordinates: spin not checked' });
    return;
  }
  await clickAt(page, frame, game.spin);
  await page.waitForTimeout(5000);
  const spun = await shot(page, frame);
  await info.attach('3-after-spin.png', { body: spun, contentType: 'image/png' });
  const spinChange = diffRatio(started, spun);
  info.annotations.push({ type: 'spin-change', description: `${(spinChange * 100).toFixed(1)}% of pixels` });
  expect(spinChange, 'reels did not change after pressing spin').toBeGreaterThan(0.05);
}
