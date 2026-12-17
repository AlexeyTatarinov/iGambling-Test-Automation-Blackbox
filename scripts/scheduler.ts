/**
 * Scheduled runs without the web UI (the UI server runs the same schedules itself).
 *   npm run schedule            keeps running
 *   npm run schedule -- --once  runs every enabled schedule once, then exits
 */
import 'dotenv/config';
import { loadSettings } from '../config/settings';
import { runs } from '../lib/runner';
import { runSchedule, startScheduler } from '../lib/scheduler';

if (process.argv.includes('--once')) {
  for (const s of loadSettings().schedules.filter((x) => x.enabled)) runSchedule(s);
  const timer = setInterval(() => {
    if (!runs().active && !runs().queued.length) {
      clearInterval(timer);
      process.exit(0);
    }
  }, 2000);
} else {
  startScheduler();
  console.log('Scheduler started:', loadSettings().schedules.filter((s) => s.enabled).map((s) => `${s.name} "${s.cron}"`).join(', '));
}
