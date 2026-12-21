import { expect, test } from '@playwright/test';
import { compareCardText } from '../../lib/bonus/card-text';
import { cleanUrl, decodePayload, readNumber, sanitize } from '../../lib/bonus/payload';
import { chooseAccount, type Account } from '../../lib/bonus/pool';
import { countsDown, growsLikeProgress } from '../../lib/bonus/recording';
import { emptyTemplate, parseRequest } from '../../lib/bonus/request';
import type { BonusRequest } from '../../lib/bonus/types';

const TEXT = `/test
Сайт: demo-casino-co
Бонус: Giros: de Bienvenida
Тип: фриспины
Получение: вручную co-1
Игра: sweet-demo
Спины: 10
Номинал: 2.500 COP
Выигрыш: бонус
Вейджер: x35
Срок активации: 3 дня`;
const parse = (t: string) => parseRequest(t, ['demo-casino-co']);

test('reads the request template', () => {
  const { request, errors } = parse(TEXT);
  expect(errors).toEqual([]);
  expect(request).toMatchObject({
    site: 'demo-casino-co', name: 'Giros: de Bienvenida', kind: 'freespins', source: { type: 'manual', account: 'co-1' },
    game: 'sweet-demo', spins: 10, spinValue: 2500, winningsTo: 'bonus', wager: 35, activateHours: 72, keepOnBug: false,
  });
  expect(parse(emptyTemplate('demo-casino-co')).errors).toEqual([]);
});

test('says what is wrong and returns a template to correct', () => {
  const r = parse(TEXT.replace('Вейджер: x35', 'Вейджер: много').replace('Игра: sweet-demo\n', '').replace('demo-casino-co', 'other'));
  expect(r.request).toBeUndefined();
  expect(r.errors.join('\n')).toMatch(/other[\s\S]*Вейджер[\s\S]*Игра/);
  expect(r.template).toContain('Бонус: Giros: de Bienvenida');
  expect(parse(TEXT.replace('Выигрыш: бонус', 'Выигрыш: реальный')).errors).toHaveLength(1);
  expect(parse(`${TEXT}\nСпины: 5`).errors).toHaveLength(1);
});

test('card text: a bug only on a clear contradiction', () => {
  const req = { ...parse(TEXT).request!, maxWin: 50000 } as BonusRequest;
  const levels = (t: string) => compareCardText(t, req, 'es').map((f) => f.level);
  expect(levels('10 giros gratis. Rollover x35. Ganancia máxima: 50.000 COP')).toEqual(['ok', 'ok', 'ok']);
  expect(levels('10 giros gratis. Rollover de 40x. Ganancia máxima 50.000')).toEqual(['ok', 'text', 'ok']);
  // A second number or a number in words is for a person to look at.
  expect(levels('Diez giros gratis o 20 giros y 10 giros. Requisito de apuesta 35 veces.')).toEqual(['warn', 'ok', 'warn']);
  expect(levels('10 giros gratis, rollover x35, ganancia máxima 50.000 {{currency}}')).toContain('text');
});

test('account choice keeps clean accounts for wagering', () => {
  const acc = (id: string, over: Partial<Account> = {}): Account => ({ id, site: 'demo-casino-co', status: 'free', hasRealMoney: false, note: '', ...over });
  const wager = { ...parse(TEXT).request!, source: { type: 'manual' } } as BonusRequest;
  const free = { ...wager, wager: 0 };
  const clean = acc('clean');
  const dirty = acc('dirty', { hasRealMoney: true });
  expect(chooseAccount(wager, [dirty, clean])?.id).toBe('clean');
  expect(chooseAccount(free, [clean, dirty])?.id).toBe('dirty');
  expect(chooseAccount(free, [clean])?.id).toBe('clean');
  // The clean one is only busy: wait. No clean one at all: check what is possible.
  expect(chooseAccount(wager, [dirty, { ...clean, status: 'busy' }])).toBeUndefined();
  expect(chooseAccount(wager, [dirty, { ...clean, status: 'out' }])?.id).toBe('dirty');
  // Given by hand to one account: only that one.
  expect(chooseAccount(parse(TEXT).request!, [clean, acc('co-1', { status: 'cleanup' })])).toBeUndefined();
  expect(chooseAccount(wager, [acc('x', { site: 'other' })])).toBeUndefined();
});

test('reads messages of different games', () => {
  expect(readNumber(decodePayload('tw=1,250.50&c=0.20&l=20&na=s'), 'c*l')).toBeCloseTo(4);
  expect(readNumber(decodePayload('tw=1,250.50&c=0.20&l=20'), 'tw')).toBe(1250.5);
  expect(readNumber(decodePayload('42["result",{"win":300}]'), '[1].win*0.01')).toBeCloseTo(3);
  expect(readNumber(decodePayload('{"a":{"b":[{"c":"7"}]}}'), 'a.b[0].c')).toBe(7);
  expect(readNumber({ a: null }, 'a')).toBeUndefined();
  expect(decodePayload('<html>x=1</html>')).toBeUndefined();
});

test('samples carry no secrets', () => {
  const s = JSON.stringify(sanitize({ token: 'abc', spins: 5, user: { email: 'a@b.co', userId: 12 }, url: 'https://x.example/launch?token=zzz', list: ['eyJhbGci.eyJzdWIi.sig'], sessionId: 'q' }));
  expect(s).not.toMatch(/abc|a@b|zzz|eyJ|"q"|12/);
  expect(s).toContain('"spins":5');
  expect(cleanUrl('https://x.example/bonus/123456/take?x=1')).toBe('https://x.example/bonus/{id}/take');
});

test('finds counters in a recording', () => {
  expect(countsDown([10, 10, 9, 8, 7])).toBe(true);
  expect(countsDown([10, 8, 6, 4])).toBe(false);
  expect(countsDown([3, 2, 3, 2, 3])).toBe(false);
  expect(growsLikeProgress([0, 100, 100, 200], [0, 5, 6, 9])).toBe(true);
  expect(growsLikeProgress([10, 20, 30], [0, 10, 20])).toBe(false); // a clock
  expect(growsLikeProgress([0, 100, 50], [0, 1, 2])).toBe(false);
});
