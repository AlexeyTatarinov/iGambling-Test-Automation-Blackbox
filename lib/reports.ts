/**
 * Bug reports for people outside the tool: Excel (data) and PDF (to read).
 * Both contain confirmed bugs only, in the reader's language.
 */
import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { chromium } from '@playwright/test';
import { bugEvidence, dailyStats, listBugs, runsWithBugCounts, type Bug } from './bugs';
import type { Lang } from './auth';
import { explanationText, groupByCause } from './explain';
import { withExplain } from './explain-results';
import { RUNS } from './paths';

const T = {
  ru: {
    title: 'Отчёт о багах', generated: 'Сформирован', open: 'Открыто', fixed: 'Исправлено', reopened: 'Вернулись', closed: 'Закрыто',
    total: 'Всего багов', runs: 'Проверок за 30 дней', bug: 'Баг', severity: 'Важность', status: 'Статус', firstSeen: 'Впервые',
    lastSeen: 'Последний раз', regressions: 'Возвратов', tests: 'Тестов', description: 'Описание', date: 'Дата', run: 'Проверка',
    found: 'Найдено багов', howTo: 'Как проверить', present: 'Есть', absent: 'Нет', history: 'История багов', chart: 'Открытые баги по дням', evidence: 'Скриншот',
    sev: { critical: 'критичный', high: 'высокий', medium: 'средний', low: 'низкий' },
    st: { open: 'открыт', fixed: 'исправлен', reopened: 'вернулся', closed: 'закрыт' },
  },
  uk: {
    title: 'Звіт про баги', generated: 'Сформовано', open: 'Відкрито', fixed: 'Виправлено', reopened: 'Повернулися', closed: 'Закрито',
    total: 'Усього багів', runs: 'Перевірок за 30 днів', bug: 'Баг', severity: 'Важливість', status: 'Статус', firstSeen: 'Уперше',
    lastSeen: 'Востаннє', regressions: 'Повернень', tests: 'Тестів', description: 'Опис', date: 'Дата', run: 'Перевірка',
    found: 'Знайдено багів', howTo: 'Як перевірити', present: 'Є', absent: 'Немає', history: 'Історія багів', chart: 'Відкриті баги по днях', evidence: 'Скриншот',
    sev: { critical: 'критичний', high: 'високий', medium: 'середній', low: 'низький' },
    st: { open: 'відкритий', fixed: 'виправлений', reopened: 'повернувся', closed: 'закритий' },
  },
  en: {
    title: 'Bug report', generated: 'Generated', open: 'Open', fixed: 'Fixed', reopened: 'Reopened', closed: 'Closed',
    total: 'Total bugs', runs: 'Checks in 30 days', bug: 'Bug', severity: 'Severity', status: 'Status', firstSeen: 'First seen',
    lastSeen: 'Last seen', regressions: 'Regressions', tests: 'Tests', description: 'Description', date: 'Date', run: 'Check',
    found: 'Bugs found', howTo: 'How to check', present: 'Present', absent: 'Absent', history: 'Bug timeline', chart: 'Open bugs per day', evidence: 'Screenshot',
    sev: { critical: 'critical', high: 'high', medium: 'medium', low: 'low' },
    st: { open: 'open', fixed: 'fixed', reopened: 'reopened', closed: 'closed' },
  },
};

const LOCALE: Record<Lang, string> = { ru: 'ru-RU', uk: 'uk-UA', en: 'en-GB' };
const fmt = (iso: string | undefined, lang: Lang) =>
  iso ? new Date(iso).toLocaleString(LOCALE[lang], { dateStyle: 'medium', timeStyle: 'short' }) : '—';

/** How to see the bug by hand, from its latest failing checks. */
function howTo(bug: Bug, lang: Lang): string {
  const groups = groupByCause(withExplain(bugEvidence(bug)));
  return groups.flatMap((g) => (g.explain ? [explanationText(g.explain, lang)] : [])).join('\n\n');
}

const reportBugs = () => listBugs().filter((b) => !b.closed);

export async function excelReport(lang: Lang): Promise<Buffer> {
  const t = T[lang];
  const bugs = reportBugs();
  const wb = new ExcelJS.Workbook();
  wb.creator = 'iGambling Test Automation';
  wb.created = new Date();
  const header = (ws: ExcelJS.Worksheet) => {
    ws.getRow(1).font = { bold: true };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFF4FF' } };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  };

  const b = wb.addWorksheet(t.bug);
  b.columns = [
    { header: '#', key: 'id', width: 6 },
    { header: t.bug, key: 'title', width: 50 },
    { header: t.severity, key: 'severity', width: 12 },
    { header: t.status, key: 'status', width: 14 },
    { header: t.firstSeen, key: 'first', width: 20 },
    { header: t.lastSeen, key: 'last', width: 20 },
    { header: t.regressions, key: 'reg', width: 12 },
    { header: t.tests, key: 'tests', width: 8 },
    { header: t.description, key: 'desc', width: 70 },
    { header: t.howTo, key: 'how', width: 90 },
  ];
  for (const x of bugs) {
    const row = b.addRow({
      id: x.id, title: x.title, severity: t.sev[x.severity], status: t.st[x.status], first: fmt(x.firstSeen, lang),
      last: fmt(x.lastSeen, lang), reg: x.regressions, tests: x.testIds.length, desc: x.description, how: howTo(x, lang),
    });
    const color = { open: 'FFFEF3F2', reopened: 'FFFFFAEB', fixed: 'FFECFDF3', closed: 'FFF2F4F7' }[x.status];
    row.getCell('status').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
    for (const k of ['desc', 'how']) row.getCell(k).alignment = { wrapText: true, vertical: 'top' };
  }
  header(b);

  const r = wb.addWorksheet(t.run);
  r.columns = [
    { header: t.date, key: 'at', width: 22 },
    { header: t.run, key: 'label', width: 40 },
    { header: t.found, key: 'bugs', width: 14 },
  ];
  for (const x of runsWithBugCounts(500)) r.addRow({ at: fmt(x.at, lang), label: x.label, bugs: x.bugs });
  header(r);

  // Bug × check matrix: where each bug was present, and where it came back.
  const h = wb.addWorksheet(t.history);
  const runIds = [...new Set(bugs.flatMap((x) => x.timeline.map((p) => p.runId)))];
  const at = new Map(bugs.flatMap((x) => x.timeline.map((p) => [p.runId, p.at] as const)));
  runIds.sort((a, c) => at.get(a)!.localeCompare(at.get(c)!));
  h.columns = [{ header: t.bug, key: 'bug', width: 40 }, ...runIds.map((id) => ({ header: fmt(at.get(id), lang), key: id, width: 16 }))];
  for (const x of bugs) {
    const row = h.addRow({ bug: `#${x.id} ${x.title}` });
    for (const p of x.timeline) {
      const cell = row.getCell(p.runId);
      cell.value = p.present ? (p.regression ? `${t.present} ↺` : t.present) : t.absent;
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: p.present ? (p.regression ? 'FFFEDF89' : 'FFFECDCA') : 'FFD1FADF' } };
    }
  }
  header(h);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function chartSvg(days: ReturnType<typeof dailyStats>): string {
  const w = 720, h = 160, pad = 24;
  const max = Math.max(1, ...days.map((d) => d.open));
  const bw = (w - pad) / days.length;
  const bars = days
    .map((d, i) => {
      const bh = (d.open / max) * (h - pad);
      const x = pad + i * bw;
      const re = d.reopened ? `<circle cx="${x + bw / 2}" cy="${h - pad - bh - 6}" r="3" fill="#dc6803"/>` : '';
      return `<rect x="${x + 1}" y="${h - pad - bh}" width="${bw - 2}" height="${bh}" rx="2" fill="#d92d20" opacity=".85"/>${re}
        ${i % 5 === 0 ? `<text x="${x}" y="${h - 6}" font-size="9" fill="#667085">${d.day.slice(5)}</text>` : ''}`;
    })
    .join('');
  return `<svg viewBox="0 0 ${w} ${h}" width="100%"><text x="0" y="10" font-size="9" fill="#667085">${max}</text>
    <line x1="${pad}" y1="${h - pad}" x2="${w}" y2="${h - pad}" stroke="#e4e7ec"/>${bars}</svg>`;
}

function evidenceHtml(bug: Bug): string {
  const ev = bugEvidence(bug);
  for (const r of ev) {
    const pics = r.attachments.filter((a) => a.contentType === 'image/png');
    const img = pics.find((a) => a.name.startsWith('found-')) ?? pics[0];
    if (!img) continue;
    const file = path.join(RUNS, r.runId, img.path);
    if (!fs.existsSync(file)) continue;
    const data = fs.readFileSync(file).toString('base64');
    const boxes = r.annotations
      .filter((a) => a.attachmentId === img.id)
      .map((a) => `<div class="box${a.y < 0.06 ? ' below' : ''}" style="left:${a.x * 100}%;top:${a.y * 100}%;width:${a.w * 100}%;height:${a.h * 100}%"><span>${esc(a.note)}</span></div>`)
      .join('');
    return `<div class="shot"><img src="data:image/png;base64,${data}">${boxes}</div>`;
  }
  return '';
}

function bugText(b: Bug, lang: Lang): string {
  const how = howTo(b, lang);
  // A bug created from a failure already has this text as its description.
  const own = b.description && !(how && b.description.includes(how.slice(0, 80))) ? `<pre>${esc(b.description)}</pre>` : '';
  return own + (how ? `<pre>${esc(how)}</pre>` : '');
}

export async function pdfReport(lang: Lang): Promise<Buffer> {
  const t = T[lang];
  const bugs = reportBugs();
  const days = dailyStats(listBugs(), 30);
  const count = (s: Bug['status']) => bugs.filter((b) => b.status === s).length;
  const color = { open: '#d92d20', reopened: '#dc6803', fixed: '#079455', closed: '#667085' };
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    body { font-family: "Segoe UI", Inter, Arial, sans-serif; color: #101828; font-size: 12px; margin: 0; }
    h1 { font-size: 22px; margin: 0 0 4px; } h2 { font-size: 15px; margin: 24px 0 8px; }
    .muted { color: #667085; } .kpis { display: flex; gap: 10px; margin: 16px 0; }
    .kpi { flex: 1; border: 1px solid #e4e7ec; border-radius: 8px; padding: 10px 12px; }
    .kpi b { display: block; font-size: 22px; margin-top: 4px; }
    table { width: 100%; border-collapse: collapse; } th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #e4e7ec; vertical-align: top; }
    th { color: #667085; font-weight: 500; font-size: 11px; }
    .pill { display: inline-block; padding: 1px 8px; border-radius: 99px; color: #fff; font-size: 11px; }
    .bug { page-break-inside: avoid; border: 1px solid #e4e7ec; border-radius: 8px; padding: 12px 14px; margin-bottom: 12px; }
    .dots { display: flex; gap: 2px; margin: 6px 0; } .dots i { width: 9px; height: 9px; border-radius: 2px; }
    .shot { position: relative; margin-top: 8px; width: 62%; break-inside: avoid; } .shot img { width: 100%; border: 1px solid #e4e7ec; border-radius: 6px; }
    .box { position: absolute; border: 3px solid #d92d20; border-radius: 4px; background: rgba(217,45,32,.08); }
    .box.below span { top: auto; bottom: -20px; }
    .box span { position: absolute; top: -20px; left: -3px; background: #d92d20; color: #fff; font-size: 10px; padding: 1px 6px; border-radius: 4px; white-space: nowrap; }
    pre { white-space: pre-wrap; font-family: inherit; margin: 6px 0 0; }
  </style></head><body>
    <h1>${t.title}</h1><div class="muted">${t.generated}: ${fmt(new Date().toISOString(), lang)}</div>
    <div class="kpis">
      <div class="kpi">${t.open}<b style="color:${color.open}">${count('open')}</b></div>
      <div class="kpi">${t.reopened}<b style="color:${color.reopened}">${count('reopened')}</b></div>
      <div class="kpi">${t.fixed}<b style="color:${color.fixed}">${count('fixed')}</b></div>
      <div class="kpi">${t.runs}<b>${days.reduce((a, d) => a + d.runs, 0)}</b></div>
    </div>
    <h2>${t.chart}</h2>${chartSvg(days)}
    <h2>${t.total}: ${bugs.length}</h2>
    <table><tr><th>#</th><th>${t.bug}</th><th>${t.severity}</th><th>${t.status}</th><th>${t.firstSeen}</th><th>${t.regressions}</th></tr>
    ${bugs
      .map((b) => `<tr><td>${b.id}</td><td>${esc(b.title)}</td><td>${t.sev[b.severity]}</td>
        <td><span class="pill" style="background:${color[b.status]}">${t.st[b.status]}</span></td><td>${fmt(b.firstSeen, lang)}</td><td>${b.regressions}</td></tr>`)
      .join('')}</table>
    ${bugs
      .map(
        (b) => `<div class="bug"><b>#${b.id} ${esc(b.title)}</b> <span class="pill" style="background:${color[b.status]}">${t.st[b.status]}</span>
        <div class="muted">${t.severity}: ${t.sev[b.severity]} · ${t.firstSeen}: ${fmt(b.firstSeen, lang)} · ${t.lastSeen}: ${fmt(b.lastSeen, lang)}</div>
        <div class="dots">${b.timeline.slice(-40).map((p) => `<i style="background:${p.present ? (p.regression ? color.reopened : color.open) : color.fixed}"></i>`).join('')}</div>
        ${bugText(b, lang)}${evidenceHtml(b)}</div>`,
      )
      .join('')}
  </body></html>`;

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    return await page.pdf({ format: 'A4', printBackground: true, margin: { top: '16mm', bottom: '16mm', left: '14mm', right: '14mm' } });
  } finally {
    await browser.close();
  }
}
