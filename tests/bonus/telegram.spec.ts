import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';

/** The bot end to end: a made-up Telegram and a made-up casino, its own database. */
const CHAT = -100500;
const AUTHOR = 11;
const STRANGER = 22;
const ADMIN = 33;

test('request → button → check → report, with strangers kept out', async () => {
  test.setTimeout(90_000);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bonus-bot-'));
  Object.assign(process.env, { DATA_DIR: dir, DB_FILE: path.join(dir, 'bot.db') });
  const { DB_FILE } = await import('../../lib/db');
  expect(DB_FILE).toBe(path.join(dir, 'bot.db')); // never the real pool
  const pool = await import('../../lib/bonus/pool');
  const { BonusBot, botConfig } = await import('../../lib/bonus/telegram');
  const { mockSiteConfig, startMockSite } = await import('../../lib/bonus/mock-site');
  const { SITES } = await import('../../config/sites');
  const siteId = SITES[0].id;
  const profile = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'config', 'bonus-profiles.json'), 'utf8'))[0];

  const calls: { method: string; body: any }[] = [];
  const queue: any[] = [];
  let updateId = 1;
  let messageId = 100;
  const telegram = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString('latin1');
    const method = req.url!.split('/').pop()!;
    const body = raw.startsWith('{') ? JSON.parse(Buffer.concat(chunks).toString()) : raw;
    if (method !== 'getUpdates') calls.push({ method, body });
    else if (!queue.length) await new Promise((r) => setTimeout(r, 50));
    const result = method === 'getMe' ? { username: 'demo_bot' } : method === 'getUpdates' ? queue.splice(0) : { message_id: ++messageId };
    res.end(JSON.stringify({ ok: true, result }));
  });
  await new Promise<void>((r) => telegram.listen(0, '127.0.0.1', r));

  const mock = await startMockSite();
  const config = botConfig({ TELEGRAM_BOT_TOKEN: '1:SECRET', TELEGRAM_BONUS_CHATS: String(CHAT), TELEGRAM_BONUS_USERS: String(AUTHOR), TELEGRAM_BONUS_ADMINS: String(ADMIN), TELEGRAM_API: `http://127.0.0.1:${(telegram.address() as AddressInfo).port}` });
  const bot = new BonusBot(config, { site: mockSiteConfig(mock.url), profile, mode: 'bets', timeoutMs: 4000, engine: { pollMs: 100, settleMs: 2000, bets: 2 } });
  pool.addAccount('co-1', siteId);

  const say = (text: string, from = AUTHOR, chat = CHAT) => queue.push({ update_id: updateId++, message: { text, from: { id: from }, chat: { id: chat }, is_topic_message: true, message_thread_id: 7 } });
  const press = (data: string, from = AUTHOR) => queue.push({ update_id: updateId++, callback_query: { id: 'q', data, from: { id: from }, message: { message_id: 1, chat: { id: CHAT } } } });
  const last = (method: string, re: RegExp) => calls.findLast((c) => c.method === method && re.test(JSON.stringify(c.body)));
  const expectCall = (method: string, re: RegExp, timeout = 5000) => expect.poll(() => !!last(method, re), { timeout, message: `${method} ${re}` }).toBe(true);

  const running = bot.start();
  try {
    say('/pool', STRANGER);
    await expectCall('sendMessage', /нет в списке/);
    say('/pool', AUTHOR, -1);
    await expectCall('sendMessage', /чат не в списке/);
    say('just talking');
    say('/test@other_bot');
    say('/test\nСайт: nowhere');
    await expectCall('sendMessage', /не знаю сайт/);

    const text = `/test\nСайт: ${siteId}\nБонус: Giros de Bienvenida\nТип: фриспины\nПолучение: вручную группа\nИгра: sweet-demo\nСпины: 5\nНоминал: 500\nВыигрыш: бонус\nВейджер: 30`;
    say(text);
    await expectCall('sendMessage', /Правильно понял/);
    expect(last('sendMessage', /Правильно понял/)!.body.message_thread_id).toBe(7);
    press('run:1', STRANGER);
    await expectCall('answerCallbackQuery', /для автора заявки/);
    expect(pool.getCheck(1)!.status).toBe('draft');

    press('run:1');
    press('run:1'); // a double press changes nothing
    await expectCall('sendMessage', /Проверено, всё верно/, 40_000);
    await expectCall('sendPhoto', /./);
    expect(pool.getCheck(1)).toMatchObject({ status: 'done', account: 'co-1' });
    expect(pool.getAccount('co-1')).toMatchObject({ status: 'free', hasRealMoney: false });
    expect(pool.listChecks('queued')).toHaveLength(0);

    // Given by hand: asks first, then waits for a new bonus and says that it has not come.
    press('again:1');
    await expectCall('sendMessage', /уже выдан/);
    say('/release co-1');
    await expectCall('sendMessage', /только админы/);

    // A leftover bonus is cancelled on /release, and real money on the account is noticed.
    mock.state.bonuses = [{ id: 'old', name: 'Viejo', state: 'ACTIVE', type: 'money', wager: 1 }];
    mock.state.real = 900;
    say('/release co-1', ADMIN);
    await expect.poll(() => pool.getAccount('co-1'), { timeout: 15_000 }).toMatchObject({ status: 'free', hasRealMoney: true });
    expect(mock.state.bonuses[0].state).toBe('CLOSED');
    say('/pool');
    await expectCall('sendMessage', /обнулите в бэк-офисе/);
    expect(JSON.stringify(calls.map((c) => c.body))).not.toContain('SECRET');
  } finally {
    bot.stop();
    await running;
    await mock.close();
    telegram.closeAllConnections();
    telegram.close();
  }

  // After a crash the account does not stay busy for ever.
  pool.startNow(pool.getCheck(1)!.request, 'co-1');
  expect(pool.recoverAfterRestart()).toHaveLength(1);
  expect(pool.getAccount('co-1')!.status).toBe('cleanup');
});
