/**
 * Telegram alerts after scheduled runs: only what changed — new failures and
 * fixed ones — compared with the previous result of the same test.
 * Failures marked "ignored" are never reported. Without TELEGRAM_* the
 * message is printed to the log.
 */
import { loadSettings } from '../config/settings';
import { listUsers } from './auth';
import { getDb } from './db';
import { groupByCause } from './explain';
import { withExplain } from './explain-results';
import { errorHeadline } from './results';
import type { RunMeta } from './runner';
import { readEnvFile } from './store';

const VERDICT_LABEL: Record<string, string> = {
  'site-bug': 'site bug',
  'test-bug': 'test bug',
  environment: 'environment',
};

export async function sendTelegram(text: string): Promise<void> {
  const env = { ...process.env, ...readEnvFile() };
  const token = env.TELEGRAM_BOT_TOKEN;
  const chat = env.TELEGRAM_CHAT_ID;
  if (!token || !chat) {
    console.log(text);
    return;
  }
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: chat, text: text.slice(0, 4000), disable_web_page_preview: true }),
  });
  if (!res.ok) throw new Error(`Telegram: ${res.status} ${await res.text()}`);
}

export async function notifyAfterRun(run: RunMeta): Promise<void> {
  if (run.trigger !== 'schedule') return;
  const settings = loadSettings().notify;
  const db = getDb();
  const reportUrl = { ...process.env, ...readEnvFile() }.REPORT_URL;
  const lines: string[] = [];

  if (run.status === 'error' && settings.runErrors) {
    lines.push(`⚠️ ${run.label}: the run did not finish`, ...run.errors.slice(0, 3).map((e) => `• ${errorHeadline(e)}`));
  }

  // Each test of this run with its status in the newest earlier run that had it.
  const rows = db
    .prepare(
      `SELECT r.test_id, r.project, r.title, r.status, r.error, t.verdict,
         (SELECT p.status FROM results p JOIN runs pr ON pr.id = p.run_id
          WHERE p.test_id = r.test_id AND pr.created_at < ? AND p.status != 'skipped'
          ORDER BY pr.created_at DESC LIMIT 1) AS before
       FROM results r LEFT JOIN triage t ON t.test_id = r.test_id
       WHERE r.run_id = ?`,
    )
    .all(run.createdAt, run.id) as any[];
  const active = rows.filter((r) => r.verdict !== 'ignored');
  const fresh = active.filter((r) => r.status === 'failed' && r.before !== 'failed');
  const fixed = active.filter((r) => (r.status === 'passed' || r.status === 'flaky') && r.before === 'failed');

  if (settings.newFailures && fresh.length) {
    lines.push('', `🔴 New failures (${fresh.length}):`);
    // One line per cause, in the admin's language.
    const lang = listUsers().find((u) => u.role === 'admin')?.lang ?? 'en';
    for (const g of groupByCause(withExplain(fresh.map((r) => ({ ...r, id: r.test_id as string }))))) {
      const t = g.tests[0];
      const v = t.verdict ? ` [${VERDICT_LABEL[t.verdict]}]` : '';
      const sites = [...new Set(g.tests.map((x) => String(x.project).split(':')[0]))].join(', ');
      lines.push(`• ${g.explain?.title[lang] ?? t.title}${v}`, `  ${sites}${g.tests.length > 1 ? ` (${g.tests.length})` : ''}`);
    }
  }
  if (settings.fixed && fixed.length) {
    lines.push('', `🟢 Fixed (${fixed.length}):`, ...fixed.map((t) => `• [${t.project}] ${t.title}`));
  }
  if (!lines.length) return;

  const s = run.summary;
  lines.unshift(`🧪 ${run.label}: ${s ? `${s.failed} failed, ${s.passed} passed, ${s.skipped} skipped` : run.status}`);
  if (reportUrl) lines.push('', `${reportUrl.replace(/\/$/, '')}/runs/${run.id}`);
  await sendTelegram(lines.join('\n').replace(/^\n+/, ''));
}
