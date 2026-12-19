/** Rules about page addresses, kept apart from the tests so they can be unit-tested. */

const segments = (url: string) => new URL(url).pathname.split('/').filter(Boolean);

/**
 * True when a request for an inner page ended on a home page ("/" or "/es"):
 * the site hides missing pages behind a redirect that answers 200.
 */
export function endedOnHome(requestedPath: string, finalUrl: string, langs: string[]): boolean {
  const isHome = (s: string[]) => !s.length || (s.length === 1 && langs.includes(s[0]));
  return !isHome(requestedPath.split('/').filter(Boolean)) && isHome(segments(finalUrl));
}

export interface Hreflang {
  lang: string;
  href: string;
}

/** The language an address belongs to, by its first path segment; undefined when it has none. */
export function langOfUrl(url: string, langs: string[]): string | undefined {
  const first = segments(url)[0]?.toLowerCase();
  return langs.find((l) => l === first);
}

/** Problems that can be seen from the tags alone; whether the addresses open is checked by the test. */
export function hreflangProblems(tags: Hreflang[], langs: string[]): string[] {
  const out: string[] = [];
  const base = (code: string) => code.toLowerCase().split(/[-_]/)[0];
  for (const lang of langs) if (!tags.some((t) => base(t.lang) === lang)) out.push(`${lang}: no tag`);
  const seen = new Map<string, string>();
  for (const { lang, href } of tags) {
    if (!/^https?:\/\//i.test(href) || !URL.canParse(href)) {
      out.push(`${lang}: not a full address: ${href || '(empty)'}`);
      continue;
    }
    const other = seen.get(lang.toLowerCase());
    if (other && other !== href) out.push(`${lang}: two addresses: ${other} and ${href}`);
    seen.set(lang.toLowerCase(), href);
    const actual = langOfUrl(href, langs);
    if (lang.toLowerCase() !== 'x-default' && actual && actual !== base(lang)) out.push(`${lang}: leads to the ${actual} version: ${href}`);
  }
  return out;
}
