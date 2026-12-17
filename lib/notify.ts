/**
 * Telegram alerts after scheduled runs: only what changed — new failures and
 * fixed ones — compared with the last earlier run of the same test.
 * Failures marked "ignored" in the UI are never reported. Without TELEGRAM_*
 * the message is printed to the log.
 */
import { loadSettings } from '../config/settings';
import { errorHeadline, type TestResult } from './results';
import type { RunMeta } from './runner';
import { readRunTests } from './runner';
import { readEnvFile, readTriage } from './store';

const VERDICT_LABEL: Record<string, string> = {
  'site-bug': 'баг сайта',
  'test-bug': 'баг теста',
  environment: 'окружение',
};

/** Status of a test in the newest run before `before` that contains it. */
export function previousStatus(id: string, before: RunMeta, history: RunMeta[], cache = new Map<string, TestResult[]>()) {
  for (const run of history) {
    if (run.createdAt >= before.createdAt || !run.summary) continue;
    if (!run.projects.includes(id.split('|')[0])) continue;
    if (!cache.has(run.id)) cache.set(run.id, readRunTests(run.id));
    const t = cache.get(run.id)!.find((x) => x.id === id);
    if (t) return t.status;
  }
  return undefined;
}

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

export async function notifyAfterRun(run: RunMeta, tests: TestResult[], history: RunMeta[]): Promise<void> {
  if (run.trigger !== 'schedule') return;
  const settings = loadSettings().notify;
  const triage = readTriage();
  const reportUrl = { ...process.env, ...readEnvFile() }.REPORT_URL;
  const lines: string[] = [];

  if (run.status === 'error' && settings.runErrors) {
    lines.push(`⚠️ ${run.label}: прогон не завершился`, ...(run.errors ?? []).slice(0, 3).map((e) => `• ${errorHeadline(e)}`));
  }

  const cache = new Map<string, TestResult[]>();
  const fresh: TestResult[] = [];
  const fixed: TestResult[] = [];
  for (const t of tests) {
    if (triage[t.id]?.verdict === 'ignored') continue;
    const before = previousStatus(t.id, run, history, cache);
    if (t.status === 'failed' && before !== 'failed') fresh.push(t);
    if ((t.status === 'passed' || t.status === 'flaky') && before === 'failed') fixed.push(t);
  }

  if (settings.newFailures && fresh.length) {
    lines.push('', `🔴 Новые падения (${fresh.length}):`);
    for (const t of fresh) {
      const v = triage[t.id] ? ` [${VERDICT_LABEL[triage[t.id].verdict]}]` : '';
      lines.push(`• [${t.project}] ${t.title}${v}`, `  ${errorHeadline(t.error)}`);
    }
  }
  if (settings.fixed && fixed.length) {
    lines.push('', `🟢 Починилось (${fixed.length}):`, ...fixed.map((t) => `• [${t.project}] ${t.title}`));
  }
  if (!lines.length) return;

  const s = run.summary;
  lines.unshift(`🧪 ${run.label}: ${s ? `${s.failed} падает, ${s.passed} ок, ${s.skipped} пропущено` : run.status}`);
  if (reportUrl) lines.push('', `${reportUrl.replace(/\/$/, '')}/#/runs/${run.id}`);
  await sendTelegram(lines.join('\n').replace(/^\n+/, ''));
}
