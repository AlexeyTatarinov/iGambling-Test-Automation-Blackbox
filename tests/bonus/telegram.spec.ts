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
const FUNDER = 44;

test('request → button → check → report, with strangers kept out', async () => {
  test.setTimeout(180_000);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bonus-bot-'));
  Object.assign(process.env, { DATA_DIR: dir, DB_FILE: path.join(dir, 'bot.db') });
  const { DB_FILE } = await import('../../lib/db');
  expect(DB_FILE).toBe(path.join(dir, 'bot.db')); // never the real pool
  const pool = await import('../../lib/bonus/pool');
  const { BonusBot, botConfig } = await import('../../lib/bonus/telegram');
  const { mockBonus, mockSiteConfig, startMockSite } = await import('../../lib/bonus/mock-site');
  const { SITES } = await import('../../config/sites');
  const siteId = SITES[0].id;
  const profile = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'config', 'bonus-profiles.json'), 'utf8'))[0];

  const calls: { method: string; body: any; id: number }[] = [];
  const queue: any[] = [];
  let updateId = 1;
  let messageId = 100;
  const telegram = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString('latin1');
    const method = req.url!.split('/').pop()!;
    const body = raw.startsWith('{') ? JSON.parse(Buffer.concat(chunks).toString()) : raw;
    const id = ++messageId;
    if (method !== 'getUpdates') calls.push({ method, body, id });
    else if (!queue.length) await new Promise((r) => setTimeout(r, 50));
    const result = method === 'getMe' ? { username: 'demo_bot' } : method === 'getUpdates' ? queue.splice(0) : { message_id: id };
    res.end(JSON.stringify({ ok: true, result }));
  });
  await new Promise<void>((r) => telegram.listen(0, '127.0.0.1', r));

  const mock = await startMockSite();
  const config = botConfig({ TELEGRAM_BOT_TOKEN: '1:SECRET', TELEGRAM_BONUS_CHATS: String(CHAT), TELEGRAM_BONUS_USERS: String(AUTHOR), TELEGRAM_BONUS_ADMINS: String(ADMIN), TELEGRAM_BONUS_FUNDERS: String(FUNDER), TELEGRAM_API: `http://127.0.0.1:${(telegram.address() as AddressInfo).port}` });
  const bot = new BonusBot(config, { site: mockSiteConfig(mock.url), profile, mode: 'bets', timeoutMs: 4000, engine: { pollMs: 100, settleMs: 2000, bets: 2 } });
  pool.addAccount('co-1', siteId, '700100');

  const topic = (chat: number) => (chat === CHAT ? { is_topic_message: true, message_thread_id: 7 } : {});
  const say = (text: string, from = AUTHOR, chat = CHAT, replyTo?: number) => queue.push({ update_id: updateId++, message: { text, from: { id: from }, chat: { id: chat }, ...topic(chat), reply_to_message: replyTo && { message_id: replyTo } } });
  const press = (data: string, from = AUTHOR) => queue.push({ update_id: updateId++, callback_query: { id: 'q', data, from: { id: from }, message: { message_id: 1, chat: { id: CHAT } } } });
  /** Presses a button of the newest question by its label. */
  const tap = async (question: RegExp, label: string, chat = AUTHOR, from = AUTHOR) => {
    const find = () => calls.findLast((c) => c.method === 'sendMessage' && c.body.chat_id === chat && c.body.reply_markup && question.test(c.body.text));
    await expect.poll(() => !!find(), { timeout: 5000, message: String(question) }).toBe(true);
    const c = find()!;
    const button = c.body.reply_markup.inline_keyboard.flat().find((b: any) => b.text === label);
    queue.push({ update_id: updateId++, callback_query: { id: 'q', data: button.callback_data, from: { id: from }, message: { message_id: c.id, chat: { id: chat }, ...topic(chat) } } });
  };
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

    // The same through the dialogue, in private: nothing is accepted from people outside the list.
    say('/start', STRANGER, STRANGER);
    await expectCall('sendMessage', /Вас нет в списке/);
    mock.state.bonuses = [mockBonus({ id: 'second', nodeId: '4242' })];
    mock.state.defects.add('wager-multiplier');
    say('/start', AUTHOR, AUTHOR);
    await tap(/Какой тип бонуса/, 'Фриспины');
    if (SITES.length > 1) await tap(/На каком сайте/, siteId);
    await expectCall('sendMessage', /ID promotion-ноды/);
    say('4242', AUTHOR, AUTHOR);
    await tap(/называется на карточке/, 'Пропустить');
    await tap(/получит бонус/, 'Выдан вручную');
    await tap(/тестовый аккаунт выдан/, 'co-1 (ID 700100)');
    await expectCall('sendMessage', /В какой игре/);
    say('Sweet Demo', AUTHOR, AUTHOR);
    await expectCall('sendMessage', /Сколько фриспинов/);
    say('пять', AUTHOR, AUTHOR);
    await expectCall('sendMessage', /нужно число[\s\S]*Сколько фриспинов/);
    say('5', AUTHOR, AUTHOR);
    await tap(/Номинал/, 'Пропустить');
    await expectCall('sendMessage', /множитель вейджера/);
    say('30', AUTHOR, AUTHOR);
    await tap(/потолок выигрыша/, 'Нет');
    await tap(/Проверяем это/, 'Запустить');
    await expect.poll(() => pool.getCheck(2)?.status, { timeout: 30_000 }).toBe('done');
    expect(pool.getCheck(2)).toMatchObject({ request: { nodeId: '4242', spins: 5, wager: 30, winningsTo: 'bonus' }, report: { verdict: 'bonus-bug' } });
    // A private request goes on in the work chat, and its author gets the result in private as well.
    const heard = (method: string, chat: number, re: RegExp) => calls.some((c) => c.method === method && c.body.chat_id === chat && re.test(c.body.text));
    expect(heard('sendMessage', CHAT, /Заявка №2 из лички[\s\S]*user\?id=11/)).toBe(true);
    expect(heard('editMessageText', AUTHOR, /№2 .*отправлено в рабочий чат/)).toBe(true);
    await expect.poll(() => heard('sendMessage', AUTHOR, /Снимки и кнопки — в рабочем чате/)).toBe(true);
    // The bug comes with a picture that says what is wrong on it.
    const captions = () => calls.filter((c) => c.method === 'sendPhoto').map((c) => Buffer.from(c.body, 'latin1').toString());
    await expect.poll(() => captions().some((c) => c.includes('🔴 вейджер 140000, а должен быть')), { timeout: 5000 }).toBe(true);

    // In the group: other people's buttons and talk are not answers, a reply to the question is.
    say('/start');
    await tap(/Какой тип бонуса/, 'Фрибет', CHAT, STRANGER);
    await expectCall('answerCallbackQuery', /не действует/);
    await tap(/Какой тип бонуса/, 'Фрибет', CHAT);
    if (SITES.length > 1) await tap(/На каком сайте/, siteId, CHAT);
    await expectCall('sendMessage', /ID promotion-ноды[^"]*ответьте на это сообщение/);
    const asked = last('sendMessage', /ID promotion-ноды/)!.id;
    say('обед в 13:00');
    say('777', AUTHOR, CHAT, asked);
    await expect.poll(() => calls.filter((c) => /называется на карточке/.test(JSON.stringify(c.body)) && c.method === 'sendMessage' && c.body.chat_id === CHAT).length).toBe(1);
    expect(last('sendMessage', /без пробелов/)).toBeUndefined();
    say('/cancel');
    await expectCall('sendMessage', /Заявка отменена/);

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

    // A deposit bonus: the bot calls the person who credits, does not take their word for it, then checks.
    mock.state.real = 0;
    mock.state.defects.clear();
    mock.state.bonuses = [mockBonus({ id: 'dep', name: 'Bono Depósito', type: 'money', state: 'ACTIVE', percent: 150, wager: 35, spins: undefined, spinValue: undefined, game: undefined })];
    const deposit = `/test\nСайт: ${siteId}\nБонус: Bono Depósito\nТип: деньги\nПолучение: депозит co-1\nДепозит: 700\nПроцент: 150\nВейджер: 35`;
    say(deposit);
    await tap(/Правильно понял[\s\S]*Bono Dep/, 'Запустить', CHAT);
    await expectCall('sendMessage', /нужен депозит 700[\s\S]*ID игрока 700100[\s\S]*tg:\/\/user\?id=44/);
    const asks = () => calls.filter((c) => c.method === 'sendMessage' && /нужен депозит/.test(c.body.text)).length;
    const dep = pool.listChecks('funding')[0].id;
    // The account is kept for this check: neither a release nor another request may take it.
    say('/release co-1', ADMIN);
    await expectCall('sendMessage', /держит депозит/);
    expect(pool.accountsFor()).toHaveLength(0);
    say(deposit);
    await expect.poll(() => calls.filter((c) => c.method === 'sendMessage' && /Правильно понял[\s\S]*Bono Dep/.test(c.body.text)).length, { timeout: 5000 }).toBe(2);
    await tap(/Правильно понял[\s\S]*Bono Dep/, 'Запустить', CHAT);
    await expectCall('editMessageText', /уже идёт или ждёт денег/);
    const before = calls.length;
    await tap(/нужен депозит/, 'Начислено', CHAT, STRANGER);
    await expect.poll(() => calls.slice(before).some((c) => /для автора заявки/.test(JSON.stringify(c.body)))).toBe(true);
    await tap(/нужен депозит/, 'Начислено', CHAT, FUNDER);
    await expect.poll(asks, { timeout: 20_000 }).toBe(2);
    expect(last('sendMessage', /нужен депозит/)!.body.text).toContain('депозита на сайте не видно');
    expect(pool.getCheck(dep)!.status).toBe('funding');
    mock.credit(700);
    await tap(/не видно/, 'Начислено', CHAT, FUNDER);
    await expect.poll(() => pool.getCheck(dep)!.report?.verdict, { timeout: 40_000 }).toBe('passed');
    expect(pool.reservedFor('co-1')).toBeUndefined();
    expect(pool.getAccount('co-1')).toMatchObject({ status: 'free', hasRealMoney: true });

    // A deposit asked for in private: the person who credits is called in the work chat, the author can take it back.
    say(deposit, AUTHOR, AUTHOR);
    await tap(/Правильно понял[\s\S]*Bono Dep/, 'Запустить');
    await expect.poll(() => pool.listChecks('funding').length).toBe(1);
    const [own] = pool.listChecks('funding');
    await expect.poll(() => heard('sendMessage', CHAT, new RegExp(`№${own.id} [\\s\\S]*нужен депозит[\\s\\S]*user\\?id=44`))).toBe(true);
    expect(heard('sendMessage', AUTHOR, /нужен депозит/)).toBe(false);
    const stop = (from: number, chat: number) => queue.push({ update_id: updateId++, callback_query: { id: 'q', data: `stop:${own.id}`, from: { id: from }, message: { message_id: 1, chat: { id: chat } } } });
    const refused = calls.length;
    stop(STRANGER, STRANGER);
    await expect.poll(() => calls.slice(refused).some((c) => /не найдена/.test(JSON.stringify(c.body)))).toBe(true);
    expect(pool.getCheck(own.id)!.status).toBe('funding');
    stop(AUTHOR, AUTHOR);
    await expect.poll(() => heard('editMessageText', CHAT, new RegExp(`№${own.id} .*заявка отменена`))).toBe(true);
    expect(pool.reservedFor('co-1')).toBeUndefined();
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
