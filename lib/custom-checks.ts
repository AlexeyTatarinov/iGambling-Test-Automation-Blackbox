import type { Page } from '@playwright/test';
import type { CustomCheck } from '../config/checks';
import { loadChecks } from '../config/checks';
import type { Lang, Site } from '../config/sites';
import { expect, test } from './fixtures';
import type { ProblemCollector } from './network';

async function runCheck(page: Page, problems: ProblemCollector, site: Site, lang: string, check: CustomCheck) {
  const started = Date.now();
  const res = await page.goto(`/${lang}${check.path}`, { waitUntil: 'load' });
  const loadMs = Date.now() - started;
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});

  expect.soft(res?.status(), 'HTTP status').toBe(check.expectStatus ?? 200);
  if (check.maxLoadSeconds) {
    expect.soft(loadMs / 1000, `load time, s (limit ${check.maxLoadSeconds})`).toBeLessThanOrEqual(check.maxLoadSeconds);
  }
  const text = (await page.locator('body').innerText()).toLowerCase();
  for (const t of check.mustContain) expect.soft(text, `page must contain "${t}"`).toContain(t.toLowerCase());
  for (const t of check.mustNotContain) expect.soft(text, `page must not contain "${t}"`).not.toContain(t.toLowerCase());
  for (const sel of check.visibleSelectors) {
    await expect.soft(page.locator(sel).first(), `visible: ${sel}`).toBeVisible();
  }
  if (check.noErrors) {
    expect.soft(problems.items, `errors on ${site.baseUrl}/${lang}${check.path}`).toEqual([]);
  }
}

/** Enabled checks for public (auth=false) or logged-in (auth=true) projects, one entry per language. */
export function customChecks(auth: boolean): { check: CustomCheck; lang: Lang }[] {
  return loadChecks()
    .filter((c) => c.enabled && c.auth === auth)
    .flatMap((check) => (check.langs.length ? (check.langs as Lang[]) : (['es', 'pt', 'en'] as Lang[])).map((lang) => ({ check, lang })));
}

/** Body of one check test. Declared in tests/{public,auth}/custom.spec.ts so reports point at the spec file. */
export async function customCheckTest(
  { page, site, problems }: { page: Page; site: Site; problems: ProblemCollector },
  check: CustomCheck,
  lang: Lang,
): Promise<void> {
  test.skip(check.sites.length > 0 && !check.sites.includes(site.id), `not for ${site.id}`);
  test.skip(!site.languages.includes(lang), `${site.id} has no ${lang}`);
  if (check.note) test.info().annotations.push({ type: 'note', description: check.note });
  await runCheck(page, problems, site, lang, check);
}
