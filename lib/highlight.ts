import type { Page } from '@playwright/test';
import { attachShot } from './fixtures';

/**
 * Screenshot of the current page with red frames around the elements that show
 * the given texts, scrolled to the first one. Attached as "found-<name>.png".
 */
export async function attachMarked(page: Page, name: string, texts: string[]): Promise<void> {
  try {
    const n = await page.evaluate((wanted) => {
      const norm = (s: string | null) => (s ?? '').replace(/\s+/g, ' ').trim();
      const set = new Set(wanted.map(norm));
      const hits: HTMLElement[] = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let t = walker.nextNode(); t && hits.length < 10; t = walker.nextNode()) {
        const el = t.parentElement;
        if (!el || !set.has(norm(t.textContent))) continue;
        const r = el.getBoundingClientRect();
        if (r.width && r.height) hits.push(el);
      }
      hits[0]?.scrollIntoView({ block: 'center', behavior: 'instant' });
      for (const el of hits) {
        const r = el.getBoundingClientRect();
        const box = document.createElement('div');
        box.className = 'qa-mark';
        box.style.cssText = `position:fixed;z-index:2147483647;pointer-events:none;border:3px solid #f00;border-radius:4px;left:${r.left - 6}px;top:${r.top - 6}px;width:${r.width + 12}px;height:${r.height + 12}px`;
        document.documentElement.append(box);
      }
      return hits.length;
    }, texts);
    if (n) await attachShot(`found-${name}`, await page.screenshot());
    await page.evaluate(() => document.querySelectorAll('.qa-mark').forEach((e) => e.remove()));
  } catch {
    // A page that navigates away meanwhile only costs the picture, not the check.
  }
}

/** Saves proxy traffic where pictures and videos do not matter for the check. */
export async function skipMedia(page: Page): Promise<void> {
  await page.route('**/*', (r) => (['image', 'media', 'font'].includes(r.request().resourceType()) ? r.abort() : r.fallback()));
}
