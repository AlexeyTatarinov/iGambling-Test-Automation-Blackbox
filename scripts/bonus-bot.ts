/**
 * Telegram bot of the bonus checker with its queue: npm run bonus:bot
 * Settings in .env: TELEGRAM_BOT_TOKEN, TELEGRAM_BONUS_CHATS, TELEGRAM_BONUS_USERS,
 * TELEGRAM_BONUS_ADMINS, TELEGRAM_BONUS_FUNDERS (ids, comma separated; /id in a chat shows them), BONUS_MODE.
 */
import 'dotenv/config';
import { currentMode } from '../lib/bonus/runner';
import { BonusBot, botConfig } from '../lib/bonus/telegram';
import { readEnvFile } from '../lib/store';

const MODES = { read: 'только смотреть', spins: 'активация и фриспины, без ставок', bets: 'фриспины и ставки отыгрыша' };

async function main(): Promise<void> {
  const bot = new BonusBot(botConfig({ ...process.env, ...readEnvFile() }));
  console.log(`Режим: ${MODES[currentMode()]}.`);
  process.once('SIGINT', () => {
    console.log('Останавливаю: идущая проверка закончит уборку…');
    bot.stop();
  });
  await bot.start();
  process.exit(0);
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
