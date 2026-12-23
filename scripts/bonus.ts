/**
 * Bonus checker from the terminal.
 *
 *   npm run bonus -- demo [--show] [--defect=wager-multiplier]   made-up casino on this computer
 *   npm run bonus -- template                       empty request
 *   npm run bonus -- check request.txt [--show]     one real check, right now
 *   npm run bonus -- accounts                       the pool
 *   npm run bonus -- add <account> <site> [player ID]   add a test account (then: npm run login -- <site> --account=<account>)
 *   npm run bonus -- id <account> <player ID>       the player's number on the site, needed to credit deposits
 *   npm run bonus -- set <account> free|out         mark an account by hand
 *   npm run bonus -- refresh <account>              re-read real money after clearing it in the back office
 *   npm run bonus -- clean <account>                cancel leftover bonuses
 *
 * How far it goes on a real site is set by BONUS_MODE in .env: read (default), spins, bets.
 */
import 'dotenv/config';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const flag = (name: string) => process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));

async function demo(): Promise<void> {
  // Its own folder: the demo must not touch the real pool. Set before the modules that read it load.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bonus-demo-'));
  Object.assign(process.env, { DATA_DIR: dir, DB_FILE: path.join(dir, 'demo.db') });
  const { mockSiteConfig, startMockSite } = await import('../lib/bonus/mock-site');
  const { addAccount, createCheck, listAccounts } = await import('../lib/bonus/pool');
  const { parseRequest } = await import('../lib/bonus/request');
  const { poolText, reportText } = await import('../lib/bonus/report-text');
  const { Worker } = await import('../lib/bonus/worker');
  const profile = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'bonus-profiles.json'), 'utf8'))[0];

  const defect = flag('defect')?.split('=')[1];
  const mock = await startMockSite({ defects: defect ? [defect as any] : [] });
  const text = ['Сайт: demo-casino-co', 'Бонус: Giros de Bienvenida', 'Тип: фриспины', 'Получение: вручную группа', 'Игра: sweet-demo', 'Спины: 5', 'Номинал: 500', 'Выигрыш: бонус', 'Вейджер: 30'].join('\n');
  const { request } = parseRequest(text, ['demo-casino-co']);
  addAccount('demo-1', 'demo-casino-co');
  createCheck(request!, 'queued');
  const worker = new Worker(
    { stage: (_c, s) => console.log(`… ${s}`), finished: (c, r) => console.log(`\n${reportText(c, r)}\n`) },
    { site: mockSiteConfig(mock.url), profile, mode: 'bets', headless: !flag('show'), engine: { pollMs: 200, settleMs: 4000 } },
  );
  await worker.step();
  console.log(poolText(listAccounts()));
  console.log(`\nСнимки экрана: ${path.join(dir, 'bonus', '1')}`);
  await mock.close();
}

async function main(): Promise<void> {
  const [command, a, b, c] = args;
  if (command === 'demo') return demo();

  const pool = await import('../lib/bonus/pool');
  const { emptyTemplate, parseRequest } = await import('../lib/bonus/request');
  const { poolText, reportText } = await import('../lib/bonus/report-text');
  const { currentMode, executeCheck, refreshAccount } = await import('../lib/bonus/runner');
  const { getSite, SITES } = await import('../config/sites');
  const headless = !flag('show');

  switch (command) {
    case 'template':
      return console.log(emptyTemplate(SITES[0]?.id));
    case 'accounts':
      return console.log(poolText(pool.listAccounts()));
    case 'add':
      if (!a || !b) throw new Error('npm run bonus -- add <account> <site> [player ID]');
      pool.addAccount(a, getSite(b).id, c);
      return console.log(`Добавлен. Теперь войдите: npm run login -- ${b} --account=${a}`);
    case 'id':
      if (!a || !b) throw new Error('npm run bonus -- id <account> <player ID>');
      pool.updateAccount(a, { playerId: b });
      return console.log(poolText(pool.listAccounts()));
    case 'set':
      if (b !== 'free' && b !== 'out') throw new Error('npm run bonus -- set <account> free|out');
      pool.updateAccount(a, { status: b, until: undefined, note: '' });
      return console.log(poolText(pool.listAccounts()));
    case 'refresh':
    case 'clean':
      console.log((await refreshAccount(a, command === 'clean', { headless })).message);
      return console.log(poolText(pool.listAccounts()));
    case 'check': {
      const parsed = parseRequest(fs.readFileSync(a, 'utf8').replace(/^\uFEFF/, ''), SITES.map((s) => s.id));
      if (!parsed.request) throw new Error(`Заявка с ошибками:\n- ${parsed.errors.join('\n- ')}\n\n${parsed.template}`);
      const account = pool.chooseAccount(parsed.request, pool.accountsFor());
      if (!account) throw new Error(`Нет подходящего свободного аккаунта.\n${poolText(pool.listAccounts())}`);
      const check = pool.startNow(parsed.request, account.id);
      console.log(`Проверка №${check.id}, аккаунт ${account.id}, режим ${currentMode()}`);
      const abort = new AbortController();
      process.once('SIGINT', () => (console.log('Останавливаю и убираю за собой…'), abort.abort()));
      const report = await executeCheck(check, account, { headless, signal: abort.signal, onStage: (s) => console.log(`… ${s}`) });
      return console.log(`\n${reportText(check, report)}`);
    }
    default:
      console.log('Команды: demo, template, check <файл>, accounts, add, id, set, refresh, clean');
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error((e as Error).message);
    process.exit(1);
  },
);
