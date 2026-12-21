/**
 * Telegram front of the bonus checker: takes requests in the work chat, shows
 * progress, answers in the same thread. Long polling, so no open ports.
 * It can only start, stop and repeat checks; settings are out of its reach.
 */
import fs from 'node:fs';
import { SITES } from '../../config/sites';
import * as pool from './pool';
import { describeRequest, emptyTemplate, parseRequest } from './request';
import { poolText, reportText } from './report-text';
import type { CheckReport } from './types';
import { Worker, type WorkerEvents } from './worker';
import type { RunOptions } from './runner';

export interface BotConfig {
  token: string;
  /** Chats the bot works in. Anywhere else it only tells the ids needed for this list. */
  chats: number[];
  /** Who may send requests; empty = everyone in those chats. */
  users: number[];
  /** Who may release accounts and stop other people's checks. */
  admins: number[];
  api?: string;
  mode?: string;
}

const ids = (v?: string) => (v ?? '').split(/[\s,;]+/).map(Number).filter((n) => Number.isSafeInteger(n) && n !== 0);

export function botConfig(env: Record<string, string | undefined>): BotConfig {
  if (!env.TELEGRAM_BOT_TOKEN) throw new Error('В .env нет TELEGRAM_BOT_TOKEN');
  return { token: env.TELEGRAM_BOT_TOKEN, chats: ids(env.TELEGRAM_BONUS_CHATS), users: ids(env.TELEGRAM_BONUS_USERS), admins: ids(env.TELEGRAM_BONUS_ADMINS), api: env.TELEGRAM_API };
}

type Keyboard = { text: string; callback_data: string }[][];
const html = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Not more often than this per status message: Telegram limits edits. */
const EDIT_EVERY = 12_000;

export class BonusBot {
  readonly worker: Worker;
  private stopped = false;
  private offset = 0;
  private name = '';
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
    if (this.config.chats[0]) await this.send(this.config.chats[0], undefined, `⚠️ ${text}`).catch((e) => this.warn(e));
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
        text: `⏳ №${c.id} «${c.request.name}», аккаунт ${c.account}: ${stage}`,
        reply_markup: { inline_keyboard: [[{ text: 'Отменить проверку', callback_data: `cancel:${c.id}` }]] },
      }).catch((err) => this.warn(err));
    }, wait);
  }

  private async sendReport(c: pool.Check, r: CheckReport): Promise<void> {
    clearTimeout(this.edits.get(c.id)?.timer);
    this.edits.delete(c.id);
    const o = c.origin;
    if (!o) return;
    if (o.message) await this.call('editMessageText', { chat_id: o.chat, message_id: o.message, text: `№${c.id} «${c.request.name}»: проверка закончена, отчёт ниже` }).catch((e) => this.warn(e));
    const keyboard: Keyboard = [[{ text: 'Проверить заново', callback_data: `again:${c.id}` }]];
    if (r.cleanup === 'kept') keyboard.unshift([{ text: 'Отменить бонус и вернуть аккаунт', callback_data: `release:${c.id}` }]);
    await this.send(o.chat, o.thread, reportText(c, r), keyboard);
    const shots = r.shots.filter((f) => fs.existsSync(f)).slice(-4);
    for (const file of shots) {
      const form = new FormData();
      form.set('chat_id', String(o.chat));
      if (o.thread) form.set('message_thread_id', String(o.thread));
      form.set('photo', new Blob([new Uint8Array(fs.readFileSync(file))], { type: 'image/png' }), 'screen.png');
      await this.call('sendPhoto', form, 60_000).catch((e) => this.warn(e));
    }
  }

  private isAdmin = (user: number) => this.config.admins.includes(user);
  private mayAsk = (user: number) => !this.config.users.length || this.config.users.includes(user) || this.isAdmin(user);

  async handle(update: any): Promise<void> {
    if (update.callback_query) return this.onButton(update.callback_query);
    const m = update.message;
    if (!m?.text || !m.from) return;
    const [, command, addressee] = /^\/(\w+)(?:@(\w+))?/.exec(m.text) ?? [];
    if (!command || (addressee && addressee.toLowerCase() !== this.name.toLowerCase())) return;
    const chat: number = m.chat.id;
    const thread: number | undefined = m.is_topic_message ? m.message_thread_id : undefined;
    const reply = (text: string, k?: Keyboard, asHtml?: boolean) => this.send(chat, thread, text, k, asHtml);

    if (command === 'id') return void (await reply(`Чат: ${chat}\nВы: ${m.from.id}`));
    if (!this.config.chats.includes(chat)) return void (await reply('Этот чат не в списке. Команда /id покажет номера для настройки.'));
    if (!this.mayAsk(m.from.id)) return void (await reply('Вас нет в списке тех, кто может отправлять проверки.'));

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
    if (command === 'help' || command === 'start') await reply('/test — проверить бонус\n/pool — тестовые аккаунты\n/release <аккаунт> — отменить бонус и вернуть аккаунт (админы)\n/id — номера чата и пользователя');
  }

  private release(id: string): string {
    const a = pool.getAccount(id);
    if (!a) return `Нет аккаунта «${id}». Есть: ${pool.listAccounts().map((x) => x.id).join(', ')}`;
    if (a.status === 'busy') return 'На аккаунте сейчас идёт проверка.';
    pool.updateAccount(id, { status: 'cleanup', until: undefined, note: 'возврат по просьбе' });
    this.worker.forget(id);
    this.worker.poke();
    return `Отменяю бонус на ${id} и возвращаю аккаунт в пул. Результат покажет /pool.`;
  }

  private async onButton(q: any): Promise<void> {
    const answer = (text?: string, alert = false) => this.call('answerCallbackQuery', { callback_query_id: q.id, text, show_alert: alert });
    const [action, idText] = String(q.data).split(':');
    const check = pool.getCheck(Number(idText));
    const chat = q.message?.chat.id;
    if (!check?.origin || chat !== check.origin.chat || !this.config.chats.includes(chat)) return void (await answer('Проверка не найдена', true));
    if (q.from.id !== check.origin.user && !this.isAdmin(q.from.id)) return void (await answer('Кнопка для автора заявки и админов', true));

    if (action === 'run') {
      if (pool.enqueue(check.id)) {
        const place = pool.listChecks('queued').findIndex((c) => c.id === check.id) + pool.listChecks('running').length;
        await this.call('editMessageText', { chat_id: chat, message_id: q.message.message_id, text: `№${check.id} «${check.request.name}»: принято${place ? `, перед вами в очереди: ${place}` : ''}` }).catch((e) => this.warn(e));
        this.worker.poke();
      }
      return void (await answer());
    }
    if (action === 'cancel') return void (await answer(this.worker.cancel(check.id) ? 'Останавливаю и убираю за собой' : 'Эта проверка уже закончилась'));
    if (action === 'release') {
      const a = check.account ? pool.getAccount(check.account) : undefined;
      return void (await answer(a?.status === 'review' ? this.release(a.id) : 'Аккаунт уже вернулся в пул'));
    }
    if (action === 'again' || action === 'again-yes') {
      // The same bonus given by hand cannot be taken twice: someone has to give the corrected one first.
      if (action === 'again' && check.request.source.type === 'manual') {
        await this.send(chat, check.origin.thread, `Исправленный бонус «${check.request.name}» уже выдан${check.request.source.account ? ` на ${check.request.source.account}` : ''}?`, [[{ text: 'Да, выдан', callback_data: `again-yes:${check.id}` }]]);
        return void (await answer());
      }
      const sent = await this.send(chat, check.origin.thread, `«${check.request.name}»: повторная проверка принята`);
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
    const work = this.worker.loop();
    while (!this.stopped) {
      try {
        const updates = await this.call<any[]>('getUpdates', { offset: this.offset, timeout: 25, allowed_updates: ['message', 'callback_query'] }, 40_000);
        for (const u of updates) {
          this.offset = u.update_id + 1;
          await this.handle(u).catch((e) => this.warn(e));
        }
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
