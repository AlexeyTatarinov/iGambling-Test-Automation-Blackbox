/**
 * Sends a test message to Telegram, to check the bot token and chat id.
 *   npm run notify -- "текст"
 * Alerts after runs are sent by lib/runner.ts.
 */
import 'dotenv/config';
import { sendTelegram } from '../lib/notify';

sendTelegram(process.argv[2] ?? '✅ iGambling QA: проверка связи').catch((e) => {
  console.error(e);
  process.exit(1);
});
