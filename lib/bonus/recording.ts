/**
 * Reads a recorded walkthrough (npm run recon) and points at what a site profile
 * needs: which addresses carry bonuses and rounds, which fields count free spins
 * down or wagering up, how the wallet moved between the player's notes, which
 * buttons were pressed. The report has no tokens or personal data in it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { FIAT_CODES } from '../money';
import { BALANCE_URL } from '../wallet';
import { cleanUrl, decodePayload, sanitize } from './payload';

interface Row {
  t: number;
  [k: string]: any;
}

const rows = (dir: string, file: string): Row[] => {
  const f = path.join(dir, file);
  if (!fs.existsSync(f)) return [];
  return fs
    .readFileSync(f, 'utf8')
    .split('\n')
    .filter(Boolean)
    .flatMap((l) => {
      try {
        return [JSON.parse(l)];
      } catch {
        return []; // the last line may be cut off when the window was closed
      }
    });
};

export interface Series {
  source: string;
  path: string;
  values: number[];
  times: number[];
}

/** Every number of a message by its path; items of a list are told apart by their id when they have one. */
export function numbersOf(value: unknown, prefix = '', out: [string, number][] = [], depth = 0): [string, number][] {
  if (depth > 8 || out.length > 3000) return out;
  if (typeof value === 'number') out.push([prefix, value]);
  else if (typeof value === 'string' && /^-?\d{1,12}(,\d{3})*(\.\d+)?$/.test(value)) out.push([prefix, Number(value.replace(/,/g, ''))]);
  else if (Array.isArray(value)) value.slice(0, 100).forEach((v, i) => numbersOf(v, `${prefix}[${v && typeof v === 'object' && v.id !== undefined ? `id=${String(v.id).slice(0, 12)}` : i}]`, out, depth + 1));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) numbersOf(v, prefix ? `${prefix}.${k}` : k, out, depth + 1);
  return out;
}

const changes = (v: number[]) => v.filter((x, i) => i === 0 || x !== v[i - 1]);

/** Counts down one by one, at least three times: free spins left. */
export function countsDown(values: number[]): boolean {
  let run = 0;
  const v = changes(values);
  for (let i = 1; i < v.length; i++) {
    run = Number.isInteger(v[i]) && v[i] >= 0 && v[i - 1] - v[i] === 1 ? run + 1 : 0;
    if (run >= 3) return true;
  }
  return false;
}

/** Only grows, from a small number of steps, and is not a clock: wagering progress. */
export function growsLikeProgress(values: number[], times: number[]): boolean {
  const v = changes(values);
  if (v.length < 3 || v.some((x, i) => x < 0 || (i > 0 && x <= v[i - 1]))) return false;
  if (v[0] > 1e9) return false; // timestamps and ids
  const seconds = times[times.length - 1] - times[0];
  const grown = values[values.length - 1] - values[0];
  return seconds <= 0 || Math.abs(grown - seconds) > Math.max(2, seconds * 0.05);
}

/** Where a value the player typed in a note ("id 12345") occurs in the data: finds the field with the CRM node ID. */
export function findValue(value: unknown, wanted: string, prefix = '', out: string[] = []): string[] {
  if (out.length > 20) return out;
  if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) findValue(v, wanted, Array.isArray(value) ? `${prefix}[]` : prefix ? `${prefix}.${k}` : k, out);
  } else if (value !== null && value !== undefined && String(value).toLowerCase() === wanted.toLowerCase()) out.push(prefix);
  return out;
}

const KEYWORD = /bonus|wager|rollover|free.?(spin|round|bet)|spins?\b|promo|campaign|reward|coin|mission|turnover|contribut/i;

export function analyzeRecording(dir: string): string {
  const net = rows(dir, 'network.jsonl');
  const ws = rows(dir, 'ws.jsonl');
  const marks = rows(dir, 'marks.jsonl').filter((m) => m.kind === 'mark');
  const wallet = rows(dir, 'wallet.jsonl');
  const clicks = rows(dir, 'clicks.jsonl');

  const wantedIds = [...new Set(marks.flatMap((m) => [...String(m.text).matchAll(/\bid(?:\s+(?:ноды|бонуса|node))?[\s:#№=]+([\w-]{2,64})/gi)].map((x) => x[1])))];
  const idHits = new Map<string, Set<string>>(wantedIds.map((id) => [id, new Set()]));
  const series = new Map<string, Series>();
  const groups = new Map<string, { n: number; readable: number; keys: Set<string>; sample?: unknown }>();
  const take = (source: string, raw: string, t: number) => {
    const g = groups.get(source) ?? { n: 0, readable: 0, keys: new Set<string>() };
    groups.set(source, g);
    g.n++;
    const body = decodePayload(raw);
    if (body === undefined) return;
    g.readable++;
    g.sample ??= body;
    for (const [id, hits] of idHits) for (const p of findValue(body, id)) if (hits.size < 20) hits.add(`\`${p}\` — ${source}`);
    for (const [p, v] of numbersOf(body)) {
      const key = `${source} ${p}`;
      const s = series.get(key) ?? { source, path: p, values: [], times: [] };
      series.set(key, s);
      s.values.push(v);
      s.times.push(t);
    }
    for (const m of JSON.stringify(body).matchAll(/"([\w.-]{2,40})":/g)) if (KEYWORD.test(m[1])) g.keys.add(m[1]);
  };
  for (const r of net) take(`${r.method} ${cleanUrl(r.url)}`, r.body ?? '', r.t);
  for (const r of ws) if (r.event === 'received') take(`WebSocket ${cleanUrl(r.url)}`, r.payload ?? '', r.t);

  const list = (s: Series[]) => (s.length ? s.slice(0, 25).map((x) => `- \`${x.path}\` — ${changes(x.values).slice(0, 12).join(' → ')}\n  ${x.source}`) : ['- не найдено']);
  const all = [...series.values()].filter((s) => !BALANCE_URL.test(s.source));
  const down = all.filter((s) => countsDown(s.values));
  const up = all.filter((s) => growsLikeProgress(s.values, s.times)).sort((a, b) => Number(KEYWORD.test(b.path)) - Number(KEYWORD.test(a.path)));

  const out: string[] = ['# Разбор записи', '', `Ответов: ${net.length}, сообщений WebSocket: ${ws.filter((r) => r.event === 'received').length}, отметок: ${marks.length}, нажатий: ${clicks.length}.`];

  out.push('', '## Ход проверки: отметки, кошелёк, нажатия', '');
  const events: { t: number; text: string }[] = [];
  for (const m of marks) events.push({ t: m.t, text: `**${m.text}**` });
  let prev: Record<string, number> = {};
  for (const w of wallet) {
    for (const [cur, b] of Object.entries<any>(w.wallet ?? {})) {
      if (!FIAT_CODES.includes(cur)) continue;
      const diff: string[] = [];
      for (const [k, v] of Object.entries(b)) {
        if (typeof v !== 'number') continue;
        const id = `${cur}.${k}`;
        if (prev[id] !== v && (prev[id] !== undefined || v !== 0)) diff.push(`${k} ${prev[id] ?? 0} → ${v}`);
        prev = { ...prev, [id]: v };
      }
      if (diff.length) events.push({ t: w.t, text: `кошелёк ${cur}: ${diff.join(', ')}` });
    }
  }
  for (const c of clicks) {
    const where = c.tag === 'canvas' || !c.top ? `внутри окна ${cleanUrl(c.frame)}, точка [${c.x}, ${c.y}]` : `${c.tag}${c.id ? `#${c.id}` : ''}${c.testid ? ` [${c.testid}]` : ''} «${c.text || c.aria || c.name || ''}»`;
    events.push({ t: c.t, text: `нажатие: ${where}` });
  }
  events.sort((a, b) => a.t - b.t);
  out.push(...(events.length ? events.map((e) => `- ${e.t} с — ${e.text}`) : ['- пусто']));

  for (const [id, hits] of idHits) out.push('', `## Где встретился ID ${id}`, '', ...(hits.size ? [...hits].map((h) => `- ${h}`) : ['- нигде: сайт этот ID не отдаёт']));

  out.push('', '## Похоже на остаток фриспинов (уменьшается на 1)', '', ...list(down));
  out.push('', '## Похоже на прогресс отыгрыша (только растёт)', '', ...list(up));

  out.push('', '## Адреса, где есть слова о бонусах', '');
  const hot = [...groups].filter(([, g]) => g.keys.size).sort((a, b) => b[1].keys.size - a[1].keys.size).slice(0, 25);
  for (const [src, g] of hot) out.push(`- ${src} — ${g.n} шт.; поля: ${[...g.keys].slice(0, 25).join(', ')}`);
  if (!hot.length) out.push('- не найдено');

  out.push('', '## Все адреса с данными', '');
  for (const [src, g] of [...groups].sort((a, b) => b[1].n - a[1].n).slice(0, 80)) {
    out.push(`- ${src} — ${g.n} шт.${g.readable ? '' : ', формат не читается (двоичный или зашифрованный)'}`);
  }

  out.push('', '## Образцы ответов (без токенов и личных данных)', '');
  const interesting = new Set([...down, ...up.slice(0, 10)].map((s) => s.source).concat(hot.slice(0, 10).map(([s]) => s)));
  for (const src of interesting) {
    out.push(`### ${src}`, '', '```json', JSON.stringify(sanitize(groups.get(src)?.sample), null, 1).slice(0, 4000), '```', '');
  }
  return out.join('\n');
}
