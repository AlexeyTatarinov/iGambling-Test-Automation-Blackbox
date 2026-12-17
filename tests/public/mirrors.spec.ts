import { expect, test } from '../../lib/fixtures';

const titleOf = (html: string) => html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() ?? '';

test('mirrors are up and serve the same site', async ({ request, site }) => {
  test.skip(!site.mirrors.length, `no mirrors configured for ${site.id}`);
  const main = await request.get(`/${site.defaultLanguage}`);
  const mainTitle = titleOf(await main.text());

  for (const mirror of site.mirrors) {
    const res = await request.get(`${mirror.replace(/\/$/, '')}/${site.defaultLanguage}`, { maxRedirects: 5 });
    expect.soft(res.status(), `${mirror} status`).toBe(200);
    expect.soft(titleOf(await res.text()), `${mirror} <title> differs from the main site`).toBe(mainTitle);
    test.info().annotations.push({ type: 'mirror', description: `${mirror} → ${res.url()} (${res.status()})` });
  }
});
