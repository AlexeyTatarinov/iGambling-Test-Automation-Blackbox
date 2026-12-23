import { expect, test } from '@playwright/test';
import { importHar } from '../../lib/bonus/har';

const T0 = Date.parse('2026-01-01T00:00:00Z');
const entry = (s: number, url: string, text: string, over: Record<string, unknown> = {}) => ({
  startedDateTime: new Date(T0 + s * 1000).toISOString(), time: 100, _resourceType: 'fetch',
  request: { method: 'GET', url: `https://casino.test${url}` }, response: { status: 200, content: { mimeType: 'application/json', text } }, ...over,
});

test('a Chrome recording becomes the same files, without the login', () => {
  const r = importHar(
    [{ log: { entries: [entry(5, '/lost', 'saved earlier')] } }, { log: { entries: [
      entry(9, '/apg/v0/wallet/v1/account/balance', '{"COP":{"bonusCasino":500}}'),
      entry(0, '/api/login', '{"token":"SECRET"}', { request: { method: 'POST', url: 'https://casino.test/api/login', postData: { text: '{"password":"SECRET"}' } } }),
      entry(1, '/apg/v0/wallet/v1/account/balance', '{"COP":{"bonusCasino":0}}'),
      entry(2, '/apg/v0/wallet/v1/account/balance', '{"COP":{"bonusCasino":0}}'),
      entry(3, '/logo.png', 'x'),
      entry(4, '/round', Buffer.from('fs=4&tw=10').toString('base64'), { response: { status: 200, content: { mimeType: 'text/plain', text: Buffer.from('fs=4&tw=10').toString('base64'), encoding: 'base64' } } }),
      entry(5, '/lost', ''),
      { ...entry(6, '/ws', ''), _webSocketMessages: [{ type: 'send', time: T0 / 1000 + 7, opcode: 1, data: '{"bet":1}' }, { type: 'receive', time: T0 / 1000 + 8, opcode: 1, data: '{"win":2}' }] },
      entry(5.5, '/gone', ''),
    ] } }],
    [{ file: '2 активирован.png', at: T0 + 6000 }, { file: '1 карточка.png', at: T0 + 2000 }],
  );
  expect(JSON.stringify(r)).not.toContain('SECRET');
  expect(r).toMatchObject({ hadLogin: true, empty: 1, seconds: 9 });
  expect(r.network).toHaveLength(7);
  expect(r.network).toContainEqual(expect.objectContaining({ body: 'saved earlier' }));
  expect(r.network).toContainEqual(expect.objectContaining({ body: 'fs=4&tw=10', t: 4.1 }));
  expect(r.wallet.map((w: any) => w.wallet.COP.bonusCasino)).toEqual([0, 500]);
  expect(r.ws).toMatchObject([{ event: 'sent', t: 7 }, { event: 'received', payload: '{"win":2}' }]);
  expect(r.marks).toMatchObject([{ text: '1 карточка', t: 2 }, { text: '2 активирован', t: 6 }]);
  expect(() => importHar([{ log: { entries: [] } }])).toThrow('пустой');
});
