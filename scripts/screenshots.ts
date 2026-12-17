/**
 * Screenshots of the demo for the README: start `npm run demo`, then
 *   npx tsx scripts/screenshots.ts
 * Writes docs/screenshots/*.png.
 */
import path from 'node:path';
import { chromium, type Browser } from '@playwright/test';

const BASE = process.env.DEMO_URL || 'http://127.0.0.1:8095';
const OUT = path.join(__dirname, '..', 'docs', 'screenshots');

async function session(browser: Browser, user: string, password: string, lang: string, viewport: { width: number; height: number }, mobile = false) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2, isMobile: mobile, hasTouch: mobile });
  const login = await context.request.post(`${BASE}/api/auth/login`, { data: { username: user, password } });
  if (!login.ok()) throw new Error(`login ${user}: ${login.status()}`);
  await context.request.put(`${BASE}/api/auth/me`, { data: { lang } });
  return context.newPage();
}

async function shot(page: Awaited<ReturnType<typeof session>>, url: string, file: string, opts: { full?: boolean; scrollTo?: string } = {}) {
  await page.goto(`${BASE}${url}`);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(800); // chart animation
  if (opts.scrollTo) await page.locator(opts.scrollTo).first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(OUT, file), fullPage: opts.full });
  console.log(file);
}

async function main() {
  const browser = await chromium.launch();
  try {
    const viewer = await session(browser, 'viewer', 'demo-viewer-2026', 'en', { width: 1280, height: 860 });
    await shot(viewer, '/', 'dashboard.png');
    await shot(viewer, '/', 'dashboard-full.png', { full: true });
    await shot(viewer, '/bugs/5', 'bug.png', { full: true });

    const phone = await session(browser, 'viewer', 'demo-viewer-2026', 'uk', { width: 390, height: 844 }, true);
    await shot(phone, '/', 'mobile-dashboard.png');
    await shot(phone, '/bugs/2', 'mobile-bug.png');

    const admin = await session(browser, 'admin', 'demo-admin-2026', 'ru', { width: 1280, height: 860 });
    await shot(admin, '/triage', 'admin-triage.png');
    await shot(admin, '/runs', 'admin-runs.png');
    await shot(admin, '/bonuses', 'admin-bonuses.png');
    await viewer.context().request.put(`${BASE}/api/auth/me`, { data: { lang: 'en' } });
    await admin.context().request.put(`${BASE}/api/auth/me`, { data: { lang: 'en' } });
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
