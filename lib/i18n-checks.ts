import type { Page } from '@playwright/test';
import type { Lang, Site } from '../config/sites';
import { attachJson, expect, test } from './fixtures';
import {
  compareDictionaries,
  detectTextIssues,
  TRANSLATION_URL,
  visibleTextSegments,
  type DictSet,
  type TextIssue,
} from './i18n';
import { attachMarked } from './highlight';
import type { ApiRecorder } from './network';

export const I18N_PAGES = ['', '/promo', '/casino/slots'];

/**
 * page.goto that tolerates the frontend's own client-side redirect
 * ("navigation interrupted by another navigation").
 */
export async function gotoSettled(page: Page, url: string): Promise<void> {
  try {
    await page.goto(url);
  } catch (e) {
    if (!/interrupted by another navigation/i.test(String(e))) throw e;
    test.info().annotations.push({ type: 'redirected', description: `${url} → ${page.url()}` });
  }
  await page.waitForLoadState('load');
}

/** The frontend sometimes re-routes right after load (e.g. /es → /es/); read again once it settles. */
async function readSegments(page: Page): Promise<string[]> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await visibleTextSegments(page);
    } catch (e) {
      if (attempt >= 3 || !/context was destroyed|navigation|not of type 'Node'/i.test(String(e))) throw e;
      await page.waitForLoadState('load');
      await page.waitForTimeout(2000);
    }
  }
}

/** Visible text of the given pages must be in the page's language. */
export async function checkVisibleText(page: Page, site: Site, lang: Lang, paths: string[]): Promise<void> {
  const found: (TextIssue & { page: string })[] = [];
  for (const p of paths) {
    await gotoSettled(page, `/${lang}${p}`);
    await page.waitForTimeout(4000);
    const segments = await readSegments(page);
    const allowed = (t: string) => site.textAllowlist.some((rx) => rx.test(t));
    const here = detectTextIssues(segments, lang).filter((i) => !allowed(i.text));
    found.push(...here.map((i) => ({ ...i, page: `/${lang}${p}` })));
    if (here.length) await attachMarked(page, `${lang}${p.replace(/\W+/g, '-')}`, here.map((i) => i.text));
  }
  await attachJson(`text-issues-${lang}.json`, found);
  expect(found, `untranslated or broken text on /${lang} pages`).toEqual([]);
}

/** Loads the pages in every language and compares the translation dictionaries the frontend receives. */
export async function checkDictionaries(page: Page, recorder: ApiRecorder, site: Site, paths: string[]): Promise<void> {
  test.skip(!site.languages.includes('en'), 'no English reference to compare with');
  for (const lang of site.languages) {
    for (const p of paths) {
      await gotoSettled(page, `/${lang}${p}`);
      await page.waitForTimeout(3000);
    }
  }
  const dicts: DictSet = new Map();
  for (const c of recorder.all(TRANSLATION_URL)) {
    if (c.status >= 400) continue;
    const [, lang, widget] = c.url.match(TRANSLATION_URL)!;
    if (!dicts.has(lang)) dicts.set(lang, new Map());
    dicts.get(lang)!.set(widget, c.body as Record<string, string>);
  }
  test.info().annotations.push({
    type: 'dictionaries',
    description: [...dicts].map(([l, w]) => `${l}: ${w.size}`).join(', '),
  });
  // The frontend (Qwik) loads widgets lazily: some pages fetch no dictionaries at all.
  // Say so instead of passing on nothing.
  test.skip(!dicts.has('en') || dicts.size < 2, 'the frontend loaded no comparable translation dictionaries on these pages');
  const issues = compareDictionaries(dicts, 'en');
  await attachJson('dictionary-issues.json', issues);
  expect.soft(issues.filter((i) => i.severity === 'error'), 'translation dictionary errors').toEqual([]);
}
