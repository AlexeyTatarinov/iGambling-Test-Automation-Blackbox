import { expect, test } from '@playwright/test';
import { explain, explanationText, groupByCause, vendorReport } from '../../lib/explain';

const site = { id: 'demo', baseUrl: 'https://demo.example', geo: 'CO', currency: 'COP', defaultLanguage: 'es' };
const diff = (msg: string, o: Record<string, string>) =>
  [`Error: ${msg}`, '', '- Array []', '+ Array [', '+   Object {', ...Object.entries(o).map(([k, v]) => `+     "${k}": ${JSON.stringify(v)},`), '+   },', '+ ]'].join('\n');
const run = (title: string, error: string, project = 'demo:public') => explain({ title, error, project }, site);

test('explain: one missing font on several pages is one cause', () => {
  const font = { kind: 'http-error', text: '404', url: 'https://demo.example/fonts/a.woff2' };
  const tests = [
    { id: '1', explain: run('home page /es loads without errors', diff('failed requests to the site', font)) },
    { id: '2', explain: run('home page /pt loads without errors', diff('failed requests to the site', font)) },
    { id: '3', explain: run('check: Promo [es]', diff('errors on https://demo.example/es/promo', font)) },
  ];
  const groups = groupByCause(tests);
  expect(groups).toHaveLength(1);
  expect(groups[0].explain!.likely).toBe('site');
  expect(groups[0].explain!.where).toEqual(['https://demo.example/es', 'https://demo.example/pt', 'https://demo.example/es/promo']);
  expect(groups[0].explain!.title.en).toContain('a.woff2');
});

test('explain: timeouts are not blamed on the site', () => {
  for (const e of ['TimeoutError: page.goto: Timeout 60000ms exceeded.', 'Error: page.goto: net::ERR_TIMED_OUT', 'Error: Execution context was destroyed, most likely because of a navigation']) {
    expect(run('hreflang alternates are declared', e).likely, e).toBe('env');
  }
  expect(run('demo: TaDa – tada-x', 'Error: game iframe did not appear').likely).toBe('env');
  expect(run('demo: TaDa – tada-x', 'Error: the game froze the page: no answer for 45 s')).toMatchObject({ cause: 'game:tada-x:frozen', likely: 'env' });
});

test('explain: a login window over demo games is one cause', () => {
  const e = ['a', 'b'].map((s) => ({ id: s, explain: run(`demo: TaDa – ${s}`, 'Error: the site asks to log in to play the game', 'demo:games') }));
  expect(groupByCause(e)).toHaveLength(1);
  expect(groupByCause(e)[0].explain!.where).toHaveLength(2);
});

test('explain: offers in a wrong currency', () => {
  const e = run('offers match the account currency and are well-formed', diff('x', { id: '7', problem: 'title shows ARS, account currency is COP', title: '1500  ARS bet' }), 'demo:auth');
  expect(e.title.en).toBe('Bonus offers in the wrong currency: ARS instead of COP');
  expect(e.found).toEqual(['1500 ARS bet (id 7)']);
});

test('explain: the platform text is English only and has steps', () => {
  const e = run('visible text is in pt (logged out)', diff('untranslated or broken text on /pt pages', { page: '/pt/promo', problem: 'looks like en, page language is pt', text: 'and get bonuses!' }));
  const text = vendorReport(e);
  expect(text).toContain('Steps to reproduce');
  expect(text).toContain('https://demo.example/pt/promo');
  expect(text).not.toMatch(/[а-яё]/i);
  expect(explanationText(e, 'uk')).toContain('Як перевірити');
});

test('explain: an unknown failure still gets a readable card', () => {
  const e = run('something new', 'Error: boom');
  expect(e.likely).toBe('check');
  expect(e.actual.en).toBe('Error: boom');
});

test('explain: a missing page hidden behind a redirect, and wrong hreflang tags', () => {
  const list = (...x: string[]) => ['Error: x', '', '- Array []', '+ Array [', ...x.map((v) => `+   ${JSON.stringify(v)},`), '+ ]'].join('\n');
  const page = run('key pages /es/* answer 200', list('/es/promo → /es/ (home page)'));
  expect(page.title.en).toBe('The home page opens instead of /es/promo');
  expect(page.where).toEqual(['https://demo.example/es/promo']);
  const mixed = run('key pages /es/* answer 200', list('500 /es/login', '/es/promo → /es/ (home page)'));
  expect(mixed.title.en).toContain('/es/login');
  expect(mixed.found).toHaveLength(2);
  const tags = run('hreflang alternates are declared', list('en: no tag'));
  expect(tags.found).toEqual(['en: no tag']);
  expect(run('hreflang alternates are declared', 'Error: the page has no hreflang tags').cause).toBe('hreflang');
});
