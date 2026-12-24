/**
 * Telegram front of the bonus checker: takes requests in the work chat, shows
 * progress, answers in the same thread. Long polling, so no open ports.
 * It can only start, stop and repeat checks; settings are out of its reach.
 */
import fs from 'node:fs';
import { SITES } from '../../config/sites';
import * as pool from './pool';
import { loadProfiles } from './profile';
import { depositAccount, describeRequest, emptyTemplate, parseRequest, titleOf } from './request';
import { pickShots, poolText, reportText } from './report-text';
import type { CheckReport } from './types';
import { Wizard } from './wizard';
import { Worker, type WorkerEvents } from './worker';
import type { RunOptions } from './runner';

export interface BotConfig {
  token: string;
  /** Group chats the bot works in. In private it talks to listed users only. */
  chats: number[];
  /** Who may send requests; empty = everyone in those chats. */
  users: number[];
  /** Who may release accounts and stop other people's checks. */
  admins: number[];
  /** Who credits deposits in the CRM: called by name when a check needs money. The bot itself cannot credit. */
  funders: number[];
  api?: string;
  mode?: string;
}

const ids = (v?: string) => (v ?? '').split(/[\s,;]+/).map(Number).filter((n) => Number.isSafeInteger(n) && n !== 0);

export function botConfig(env: Record<string, string | undefined>): BotConfig {
  if (!env.TELEGRAM_BOT_TOKEN) throw new Error('В .env нет TELEGRAM_BOT_TOKEN');
  return { token: env.TELEGRAM_BOT_TOKEN, chats: ids(env.TELEGRAM_BONUS_CHATS), users: ids(env.TELEGRAM_BONUS_USERS), admins: ids(env.TELEGRAM_BONUS_ADMINS), funders: ids(env.TELEGRAM_BONUS_FUNDERS), api: env.TELEGRAM_API };
}

type Keyboard = { text: string; callback_data: string }[][];
const html = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Not more often than this per status message: Telegram limits edits. */
const EDIT_EVERY = 12_000;
/** An unfinished dialogue is forgotten after this. */
const DIALOGUE_MS = 60 * 60_000;
/** A deposit nobody has credited in this time: the account is needed for other checks. */
const FUNDING_MS = 24 * 60 * 60_000;

interface Dialogue {
  wizard: Wizard;
  chat: number;
  thread?: number;
  user: number;
  /** Message with the current question: only its buttons work. */
  message?: number;
}

export class BonusBot {
  readonly worker: Worker;
  private stopped = false;
  private offset = 0;
  private name = '';
  private readonly dialogues = new Map<string, Dialogue>();
  private readonly edits = new Map<number, { at: number; timer?: NodeJS.Timeout }>();

  constructor(private readonly config: BotConfig, run: RunOptions = {}) {
    const events: WorkerEvents = {
      started: (c) => this.status(c, 'начинаю', true),
      stage: (c, s) => this.status(c, s),
      finished: (c, r) => void this.sendReport(c, r).catch((e) => this.warn(e)),
      account: (text) => void this.tellAdmins(text),
    };
    this.worker = new Worker(events, run);
  }

  private warn(e: unknown): void {
    console.error(`Telegram: ${(e as Error).message.replaceAll(this.config.token, '<token>')}`);
  }

  private async call<T = any>(method: string, body: object | FormData, timeoutMs = 30_000): Promise<T> {
    const form = body instanceof FormData;
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(`${this.config.api ?? 'https://api.telegram.org'}/bot${this.config.token}/${method}`, {
        method: 'POST',
        ...(form ? { body } : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const out: any = await res.json();
      if (out.ok) return out.result;
      const wait = out.parameters?.retry_after;
      if (wait && attempt < 3) await new Promise((r) => setTimeout(r, wait * 1000));
      else throw new Error(`${method}: ${out.error_code} ${out.description}`);
    }
  }

  private send(chat: number, thread: number | undefined, text: string, keyboard?: Keyboard, asHtml = false): Promise<{ message_id: number }> {
    return this.call('sendMessage', {
      chat_id: chat,
      message_thread_id: thread,
      text: text.slice(0, 4000),
      parse_mode: asHtml ? 'HTML' : undefined,
      link_preview_options: { is_disabled: true },
      reply_markup: keyboard && { inline_keyboard: keyboard },
    });
  }

  private async tellAdmins(text: string): Promise<void> {
    const to = this.config.chats[0] ?? this.config.admins[0];
    if (to) await this.send(to, undefined, `⚠️ ${text}`).catch((e) => this.warn(e));
  }

  /** Progress in the status message of a check; intermediate steps may be skipped. */
  private status(c: pool.Check, stage: string, now = false): void {
    const o = c.origin;
    if (!o?.message) return;
    const e = this.edits.get(c.id) ?? { at: 0 };
    this.edits.set(c.id, e);
    clearTimeout(e.timer);
    const wait = now ? 0 : Math.max(0, e.at + EDIT_EVERY - Date.now());
    e.timer = setTimeout(() => {
      e.at = Date.now();
      this.call('editMessageText', {
        chat_id: o.chat,
        message_id: o.message,
        text: `⏳ №${c.id} ${titleOf(c.request)}, аккаунт ${c.account}: ${stage}`,
        reply_markup: { inline_keyboard: [[{ text: 'Отменить проверку', callback_data: `cancel:${c.id}` }]] },
      }).catch((err) => this.warn(err));
    }, wait);
  }

  private async sendReport(c: pool.Check, r: CheckReport): Promise<void> {
    clearTimeout(this.edits.get(c.id)?.timer);
    this.edits.delete(c.id);
    const o = c.origin;
    if (!o) return;
    if (r.unfunded) return this.askMoney(c, r.reason);
    if (o.message) await this.call('editMessageText', { chat_id: o.chat, message_id: o.message, text: `№${c.id} ${titleOf(c.request)}: проверка закончена, отчёт ниже` }).catch((e) => this.warn(e));
    const keyboard: Keyboard = [[{ text: 'Проверить заново', callback_data: `again:${c.id}` }]];
    if (r.cleanup === 'kept') keyboard.unshift([{ text: 'Отменить бонус и вернуть аккаунт', callback_data: `release:${c.id}` }]);
    if (o.from) await this.send(o.from, undefined, `${reportText(c, r)}\n\nСнимки и кнопки — в рабочем чате.`).catch((e) => this.warn(e));
    await this.send(o.chat, o.thread, reportText(c, r), keyboard);
    for (const { file, note } of pickShots(r.shots.filter((s) => fs.existsSync(s.file)))) {
      const form = new FormData();
      form.set('chat_id', String(o.chat));
      if (o.thread) form.set('message_thread_id', String(o.thread));
      if (note) form.set('caption', `🔴 ${note}`.slice(0, 1000));
      form.set('photo', new Blob([new Uint8Array(fs.readFileSync(file))], { type: 'image/png' }), 'screen.png');
      await this.call('sendPhoto', form, 60_000).catch((e) => this.warn(e));
    }
  }

  private isAdmin = (user: number) => this.config.admins.includes(user);
  private isListed = (user: number) => this.config.users.includes(user) || this.isAdmin(user);
  private mayAsk = (user: number) => !this.config.users.length || this.isListed(user);
  /** Positive chat id = a private chat, and it equals the user's id. */
  private mayUse = (chat: number, user: number) => this.config.chats.includes(chat) || (chat === user && this.isListed(user));

  // ---------- the dialogue ----------

  private async startDialogue(chat: number, thread: number | undefined, user: number): Promise<void> {
    const wizard = new Wizard({
      sites: SITES.map((s) => s.id),
      accounts: (site) => pool.listAccounts(site).filter((a) => a.status !== 'out'),
      games: (site) => loadProfiles().find((p) => p.site === site)?.games.map((g) => g.slug) ?? [],
    });
    const d: Dialogue = { wizard, chat, thread, user };
    this.dialogues.set(this.dialogueKey(chat, thread, user), d);
    await this.askNext(d);
  }

  private dialogueKey = (chat: number, thread: number | undefined, user: number) => `${chat}:${thread ?? 0}:${user}`;

  private dialogue(chat: number, thread: number | undefined, user: number): Dialogue | undefined {
    const key = this.dialogueKey(chat, thread, user);
    const d = this.dialogues.get(key);
    if (d && Date.now() - d.wizard.touched > DIALOGUE_MS) this.dialogues.delete(key);
    return this.dialogues.get(key);
  }

  private async askNext(d: Dialogue, problem?: string): Promise<void> {
    const q = d.wizard.question();
    if (!q) return this.confirm(d);
    const rows: Keyboard = [];
    q.options.forEach((o, i) => {
      if (i % 2 === 0) rows.push([]);
      rows.at(-1)!.push({ text: o.label, callback_data: `w:${i}` });
    });
    // In a group the bot only sees replies to its own messages.
    const hint = q.typed && d.chat !== d.user ? '\n(ответьте на это сообщение)' : '';
    const sent = await this.send(d.chat, d.thread, `${problem ? `${problem}\n\n` : ''}${q.text}${hint}`, rows.length ? rows : undefined);
    d.message = sent.message_id;
  }

  private async confirm(d: Dialogue): Promise<void> {
    const { request, errors } = d.wizard.result();
    const fix = { text: 'Исправить', callback_data: 'w:fix' };
    const drop = { text: 'Отмена', callback_data: 'w:drop' };
    if (!request) {
      const sent = await this.send(d.chat, d.thread, `Не сходится:\n${errors.map((e) => `• ${e}`).join('\n')}`, [[fix, drop]]);
      d.message = sent.message_id;
      return;
    }
    const sent = await this.send(d.chat, d.thread, `Проверяем это?\n\n${describeRequest(request)}`, [[{ text: 'Запустить', callback_data: 'w:go' }], [fix, drop]]);
    d.message = sent.message_id;
  }

  private async onDialogueButton(q: any, answer: (text?: string, alert?: boolean) => Promise<unknown>): Promise<void> {
    const m = q.message;
    const thread = m.is_topic_message ? m.message_thread_id : undefined;
    const d = this.dialogue(m.chat.id, thread, q.from.id);
    if (!d || d.message !== m.message_id) return void (await answer('Эта кнопка уже не действует. Начать заново: /start', true));
    await answer();
    const what = String(q.data).slice(2);
    const close = (text: string) => this.call('editMessageText', { chat_id: d.chat, message_id: m.message_id, text }).catch((e) => this.warn(e));
    const forget = () => this.dialogues.delete(this.dialogueKey(d.chat, d.thread, d.user));

    if (what === 'drop') {
      forget();
      return void (await close('Отменено. Начать заново: /start'));
    }
    if (what === 'fix') {
      const rows: Keyboard = d.wizard.editable().map((s) => [{ text: s.title, callback_data: `w:edit-${s.key}` }]);
      const sent = await this.send(d.chat, d.thread, 'Что исправить?', rows);
      d.message = sent.message_id;
      return;
    }
    if (what.startsWith('edit-')) {
      d.wizard.reopen(what.slice(5));
      return this.askNext(d);
    }
    if (what === 'go') {
      const { request } = d.wizard.result();
      if (!request) return;
      forget();
      const check = pool.createCheck(request, 'draft', { chat: d.chat, thread: d.thread, user: d.user, message: m.message_id });
      return this.launch(check, m.message_id);
    }
    const question = d.wizard.question();
    const option = question?.options[Number(what)];
    if (!question || !option) return;
    d.wizard.answer(option.value, true);
    await close(`${question.text}\n— ${option.label}`);
    await this.askNext(d);
  }

  /** Puts a confirmed check into the queue and says so in its message. */
  private async launch(check: pool.Check, message: number): Promise<void> {
    if (check.status !== 'draft') return;
    const problem = this.depositProblem(check);
    if (problem) {
      const retry: Keyboard = [[{ text: 'Попробовать снова', callback_data: `run:${check.id}` }]];
      return void (await this.call('editMessageText', { chat_id: check.origin!.chat, message_id: message, text: `№${check.id} ${titleOf(check.request)}: ${problem}`, reply_markup: { inline_keyboard: retry } }).catch((e) => this.warn(e)));
    }
    const waits = !!depositAccount(check.request) && !check.request.funded;
    const moved = await this.toWorkChat(check, message, waits);
    if (moved) [check, message] = [moved, moved.origin!.message!];
    if (waits) {
      if (!pool.awaitMoney(check.id)) return;
      await this.call('editMessageText', { chat_id: check.origin!.chat, message_id: message, text: `№${check.id} ${titleOf(check.request)}: жду начисления, подробности ниже` }).catch((e) => this.warn(e));
      return this.askMoney(check);
    }
    if (pool.enqueue(check.id)) await this.accepted(check, message);
  }

  /**
   * A request made in private goes on in the work chat: the people who credit deposits see it only there.
   * undefined = it stays where it is.
   */
  private async toWorkChat(check: pool.Check, message: number, waits: boolean): Promise<pool.Check | undefined> {
    const o = check.origin!;
    const work = this.config.chats[0];
    if (o.chat !== o.user || !work) return undefined;
    const title = `№${check.id} ${titleOf(check.request)}`;
    try {
      await this.send(work, undefined, `Заявка №${check.id} из лички, <a href="tg://user?id=${o.user}">автор</a>\n\n${html(describeRequest(check.request))}`, undefined, true);
      const status = await this.send(work, undefined, title);
      pool.setOrigin(check.id, { chat: work, user: o.user, message: status.message_id, from: o.chat });
    } catch (e) {
      this.warn(e);
      await this.send(o.chat, undefined, `${title}: не смог написать в рабочий чат, заявка остаётся здесь`).catch((err) => this.warn(err));
      return undefined;
    }
    const text = `${title}: отправлено в рабочий чат${waits ? ', жду начисления' : ''}. Отчёт пришлю и сюда`;
    await this.call('editMessageText', { chat_id: o.chat, message_id: message, text, reply_markup: { inline_keyboard: [[{ text: 'Отменить', callback_data: `stop:${check.id}` }]] } }).catch((e) => this.warn(e));
    return pool.getCheck(check.id);
  }

  /** Why a check with a deposit cannot start: its account must be free and not promised to another check. */
  private depositProblem(check: pool.Check): string | undefined {
    const id = depositAccount(check.request);
    if (!id) return undefined;
    const a = pool.getAccount(id);
    if (!a || a.site !== check.site) return `аккаунта «${id}» этого сайта нет в списке бота (/pool)`;
    const other = pool.reservedFor(id);
    if (other) return `на аккаунте ${id} уже идёт или ждёт денег проверка №${other.id}`;
    return a.status === 'free' || (a.status === 'busy' && a.note === pool.LOOKING) ? undefined : `аккаунт ${id} сейчас не свободен (/pool)`;
  }

  /** Asks a person to credit the deposit: the bot has no access to that and only looks at the balance. */
  private async askMoney(check: pool.Check, problem?: string): Promise<void> {
    const o = check.origin!;
    const r = check.request;
    const a = pool.getAccount(depositAccount(r)!);
    // A new message, not an edit: edits do not notify anyone.
    const who = (this.config.funders.length ? this.config.funders : [o.user]).map((id, i) => `<a href="tg://user?id=${id}">${this.config.funders.length ? `начисляющий${this.config.funders.length > 1 ? ` ${i + 1}` : ''}` : 'автор заявки'}</a>`);
    const lines = [
      problem ? `⚠️ ${problem}.` : undefined,
      `💰 №${check.id} ${titleOf(r)}: нужен депозит ${r.deposit}`,
      `Аккаунт: ${a?.id}${a?.playerId ? `, ID игрока ${a.playerId}` : ''} (${check.site})`,
      '',
      `1. Проверьте, что бонус на аккаунте активен, а баланс — 0${a?.hasRealMoney ? '. Сейчас там остались реальные деньги, сначала уберите их' : ''}.`,
      `2. Начислите ${r.deposit} в CRM как депозит. Бонус ${r.amount} не начисляйте: его должен добавить сам сайт.`,
      '3. Нажмите «Начислено». Бот сам проверит баланс на сайте.',
    ].filter((l) => l !== undefined);
    const sent = await this.send(o.chat, o.thread, `${html(lines.join('\n'))}\n\n${who.join(', ')}`, [[{ text: 'Начислено', callback_data: `money:${check.id}` }, { text: 'Отменить заявку', callback_data: `nomoney:${check.id}` }]], true);
    pool.setOrigin(check.id, { ...o, message: sent.message_id });
  }

  /** Requests whose deposit never came give the account back. */
  private async dropStale(): Promise<void> {
    for (const c of pool.staleFunding(FUNDING_MS)) {
      if (!pool.dropFunding(c.id) || !c.origin) continue;
      const text = `№${c.id} ${titleOf(c.request)}: за сутки депозит не начислили, заявка закрыта`;
      await this.send(c.origin.chat, c.origin.thread, text).catch((e) => this.warn(e));
      if (c.origin.from) await this.send(c.origin.from, undefined, text).catch((e) => this.warn(e));
    }
  }

  private async accepted(check: pool.Check, message: number): Promise<void> {
    const place = pool.listChecks('queued').findIndex((c) => c.id === check.id) + pool.listChecks('running').length;
    const none = pool.listAccounts(check.site).every((a) => a.status === 'out');
    const note = none ? '. Но в пуле нет ни одного аккаунта этого сайта, проверка будет ждать' : place ? `, перед вами в очереди: ${place}` : '';
    await this.call('editMessageText', { chat_id: check.origin!.chat, message_id: message, text: `№${check.id} ${titleOf(check.request)}: принято${note}` }).catch((e) => this.warn(e));
    this.worker.poke();
  }

  async handle(update: any): Promise<void> {
    if (update.callback_query) return this.onButton(update.callback_query);
    const m = update.message;
    if (!m?.text || !m.from) return;
    const [, command, addressee] = /^\/(\w+)(?:@(\w+))?/.exec(m.text) ?? [];
    if (addressee && addressee.toLowerCase() !== this.name.toLowerCase()) return;
    const chat: number = m.chat.id;
    const thread: number | undefined = m.is_topic_message ? m.message_thread_id : undefined;
    if (!command) {
      const d = this.dialogue(chat, thread, m.from.id);
      // In a group only a reply to the question is an answer: people talk there about other things too.
      if (!d || (chat !== m.from.id && m.reply_to_message?.message_id !== d.message) || !d.wizard.question()) return;
      return this.askNext(d, d.wizard.answer(m.text));
    }
    const reply = (text: string, k?: Keyboard, asHtml?: boolean) => this.send(chat, thread, text, k, asHtml);

    if (command === 'id') return void (await reply(`Чат: ${chat}\nВы: ${m.from.id}`));
    if (!this.mayUse(chat, m.from.id)) return void (await reply(chat === m.from.id ? 'Вас нет в списке. Передайте админу свой номер, его покажет /id.' : 'Этот чат не в списке. Команда /id покажет номера для настройки.'));
    if (chat !== m.from.id && !this.mayAsk(m.from.id)) return void (await reply('Вас нет в списке тех, кто может отправлять проверки.'));

    if (command === 'start' || command === 'new') return this.startDialogue(chat, thread, m.from.id);
    if (command === 'cancel') return void (await reply(this.dialogues.delete(this.dialogueKey(chat, thread, m.from.id)) ? 'Заявка отменена.' : 'Нечего отменять.'));
    if (command === 'pool') return void (await reply(poolText(pool.listAccounts())));
    if (command === 'release') {
      if (!this.isAdmin(m.from.id)) return void (await reply('Возвращать аккаунты могут только админы.'));
      return void (await reply(this.release(m.text.split(/\s+/)[1] ?? '')));
    }
    if (command === 'test') {
      const parsed = parseRequest(m.text.replace(/^\/test(@\w+)?/, ''), SITES.map((s) => s.id));
      const empty = m.text.trim().split('\n').length === 1;
      if (empty) return void (await reply(`Скопируйте, заполните и отправьте:\n<pre>${html(emptyTemplate(SITES[0]?.id))}</pre>`, undefined, true));
      if (!parsed.request) {
        return void (await reply(`Исправьте и отправьте снова:\n${html(parsed.errors.map((e) => `• ${e}`).join('\n'))}\n<pre>${html(parsed.template)}</pre>`, undefined, true));
      }
      const origin: pool.Origin = { chat, thread, user: m.from.id };
      const check = pool.createCheck(parsed.request, 'draft', origin);
      const sent = await reply(`Правильно понял?\n\n${describeRequest(parsed.request)}`, [[{ text: 'Запустить', callback_data: `run:${check.id}` }]]);
      return pool.setOrigin(check.id, { ...origin, message: sent.message_id });
    }
    if (command === 'help') await reply('/start — проверить бонус, бот задаст вопросы\n/cancel — бросить заполнение\n/test — то же одним сообщением, по шаблону\n/pool — тестовые аккаунты\n/release <аккаунт> — отменить бонус и вернуть аккаунт (админы)\n/id — номера чата и пользователя');
  }

  private release(id: string): string {
    const a = pool.getAccount(id);
    if (!a) return `Нет аккаунта «${id}». Есть: ${pool.listAccounts().map((x) => x.id).join(', ')}`;
    const waits = pool.reservedFor(id);
    if (waits) return `Аккаунт держит депозит для проверки №${waits.id}. Сначала отмените её.`;
    if (a.status === 'busy') return 'На аккаунте сейчас идёт проверка.';
    pool.updateAccount(id, { status: 'cleanup', until: undefined, note: 'возврат по просьбе' });
    this.worker.forget(id);
    this.worker.poke();
    return `Отменяю бонус на ${id} и возвращаю аккаунт в пул. Результат покажет /pool.`;
  }

  private async onButton(q: any): Promise<void> {
    const answer = (text?: string, alert = false) => this.call('answerCallbackQuery', { callback_query_id: q.id, text, show_alert: alert });
    if (!q.message) return void (await answer());
    if (String(q.data).startsWith('w:')) return this.onDialogueButton(q, answer);
    const [action, idText] = String(q.data).split(':');
    const check = pool.getCheck(Number(idText));
    const chat = q.message?.chat.id;
    const inPrivate = action === 'stop' && !!chat && chat === check?.origin?.from;
    if (!check?.origin || (chat !== check.origin.chat && !inPrivate) || !this.mayUse(chat, q.from.id)) return void (await answer('Проверка не найдена', true));
    const funder = ['money', 'nomoney'].includes(action) && this.config.funders.includes(q.from.id);
    if (q.from.id !== check.origin.user && !this.isAdmin(q.from.id) && !funder) return void (await answer('Кнопка для автора заявки и админов', true));

    if (action === 'run') {
      await this.launch(check, q.message.message_id);
      return void (await answer());
    }
    if (action === 'money') {
      if (!pool.moneyIn(check.id)) return void (await answer('Эта заявка уже не ждёт денег', true));
      await answer('Проверяю баланс на сайте');
      return this.accepted(check, q.message.message_id);
    }
    if (action === 'nomoney' || (action === 'stop' && check.status === 'funding')) {
      if (!pool.dropFunding(check.id)) return void (await answer('Эта заявка уже не ждёт денег', true));
      await answer();
      const { chat: home, message, from } = check.origin;
      const text = `№${check.id} ${titleOf(check.request)}: заявка отменена`;
      await this.call('editMessageText', { chat_id: home, message_id: inPrivate ? message : q.message.message_id, text }).catch((e) => this.warn(e));
      if (inPrivate) await this.call('editMessageText', { chat_id: chat, message_id: q.message.message_id, text }).catch((e) => this.warn(e));
      else if (from) await this.send(from, undefined, text).catch((e) => this.warn(e));
      return;
    }
    if (action === 'stop' && check.status === 'queued') return void (await answer('Проверка ещё в очереди. Остановить её можно, когда она начнётся', true));
    if (action === 'cancel' || action === 'stop') return void (await answer(this.worker.cancel(check.id) ? 'Останавливаю и убираю за собой' : 'Эта проверка уже закончилась'));
    if (action === 'release') {
      const a = check.account ? pool.getAccount(check.account) : undefined;
      return void (await answer(a?.status === 'review' ? this.release(a.id) : 'Аккаунт уже вернулся в пул'));
    }
    if (action === 'again' && depositAccount(check.request)) {
      // The last deposit is spent and the bonus cancelled: both are needed again.
      const sent = await this.send(chat, check.origin.thread, `${titleOf(check.request)}: повторная проверка`);
      const next = pool.createCheck({ ...check.request, funded: false }, 'draft', { ...check.origin, message: sent.message_id });
      await answer();
      return this.launch(next, sent.message_id);
    }
    if (action === 'again' || action === 'again-yes') {
      // The same bonus given by hand cannot be taken twice: someone has to give the corrected one first.
      if (action === 'again' && check.request.source.type === 'manual') {
        await this.send(chat, check.origin.thread, `Исправленный бонус ${titleOf(check.request)} уже выдан${check.request.source.account ? ` на ${check.request.source.account}` : ''}?`, [[{ text: 'Да, выдан', callback_data: `again-yes:${check.id}` }]]);
        return void (await answer());
      }
      const sent = await this.send(chat, check.origin.thread, `${titleOf(check.request)}: повторная проверка принята`);
      pool.createCheck(check.request, 'queued', { ...check.origin, message: sent.message_id });
      this.worker.poke();
      return void (await answer());
    }
    await answer();
  }

  async start(): Promise<void> {
    const me = await this.call<{ username: string }>('getMe', {});
    this.name = me.username;
    console.log(`Бот @${me.username} работает. Чатов в списке: ${this.config.chats.length}.`);
    if (!this.config.chats.length) console.log('Добавьте бота в рабочий чат, напишите там /id и впишите номер чата в TELEGRAM_BONUS_CHATS.');
    for (const c of pool.recoverAfterRestart()) if (c.origin) await this.sendReport(pool.getCheck(c.id)!, pool.getCheck(c.id)!.report!).catch((e) => this.warn(e));
    await this.call('setMyCommands', { commands: [{ command: 'start', description: 'Проверить бонус' }, { command: 'pool', description: 'Тестовые аккаунты' }, { command: 'cancel', description: 'Бросить заполнение' }, { command: 'help', description: 'Все команды' }] }).catch((e) => this.warn(e));
    const work = this.worker.loop();
    while (!this.stopped) {
      try {
        const updates = await this.call<any[]>('getUpdates', { offset: this.offset, timeout: 25, allowed_updates: ['message', 'callback_query'] }, 40_000);
        for (const u of updates) {
          this.offset = u.update_id + 1;
          await this.handle(u).catch((e) => this.warn(e));
        }
        await this.dropStale();
      } catch (e) {
        if (this.stopped) break;
        this.warn(e);
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
    await work;
  }

  /** The running check stops and cleans up first. */
  stop(): void {
    this.stopped = true;
    this.worker.stop();
  }
}
