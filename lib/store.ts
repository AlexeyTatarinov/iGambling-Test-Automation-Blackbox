/**
 * Files the web UI reads and writes: config/*.json (with a backup of every
 * previous version), the triage of failures, and the .env keys the UI may set.
 */
import fs from 'node:fs';
import path from 'node:path';
import { configFile } from '../config/paths';
import { parsePattern } from '../config/sites';

export const ROOT = path.join(__dirname, '..');
export const DATA = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
const HISTORY = path.join(DATA, 'config-history');

export const CONFIG_NAMES = ['sites', 'games', 'bonus-rules', 'checks', 'settings'] as const;
export type ConfigName = (typeof CONFIG_NAMES)[number];

export function isConfigName(name: string): name is ConfigName {
  return (CONFIG_NAMES as readonly string[]).includes(name);
}

const configPath = (name: ConfigName) => configFile(`${name}.json`);

export function readConfig<T = unknown>(name: ConfigName): T {
  return JSON.parse(fs.readFileSync(configPath(name), 'utf8')) as T;
}

/** Throws a message in Russian when the value is not usable. */
export function validateConfig(name: ConfigName, value: any): void {
  const fail = (msg: string) => {
    throw new Error(msg);
  };
  const patterns = (list: unknown, where: string) => {
    if (!Array.isArray(list)) fail(`${where}: нужен список`);
    for (const p of list as string[]) {
      try {
        parsePattern(p);
      } catch (e) {
        fail(`${where}: неверный шаблон ${p}: ${(e as Error).message}`);
      }
    }
  };
  const uniqueIds = (list: { id?: string; slug?: string }[], field: 'id' | 'slug', what: string) => {
    const seen = new Set<string>();
    for (const item of list) {
      const id = item[field];
      if (!id || typeof id !== 'string') fail(`${what}: у элемента нет поля ${field}`);
      if (seen.has(id!)) fail(`${what}: ${field} «${id}» встречается дважды`);
      seen.add(id!);
    }
  };

  switch (name) {
    case 'sites': {
      if (!value?.common || !Array.isArray(value.sites)) fail('Нужны поля common и sites');
      patterns(value.common.ignoredProblems, 'Общие игнорируемые ошибки');
      patterns(value.common.textAllowlist, 'Общие исключения перевода');
      uniqueIds(value.sites, 'id', 'Сайты');
      for (const s of value.sites) {
        if (!/^[a-z0-9-]+$/.test(s.id)) fail(`Сайт ${s.id}: id только из латиницы, цифр и дефиса`);
        try {
          new URL(s.baseUrl);
        } catch {
          fail(`Сайт ${s.id}: неверный адрес ${s.baseUrl}`);
        }
        for (const m of s.mirrors ?? []) {
          try {
            new URL(m);
          } catch {
            fail(`Сайт ${s.id}: неверный адрес зеркала ${m}`);
          }
        }
        if (!Array.isArray(s.languages) || !s.languages.length) fail(`Сайт ${s.id}: нужен хотя бы один язык`);
        if (!s.languages.includes(s.defaultLanguage)) fail(`Сайт ${s.id}: основной язык должен быть в списке языков`);
        if (!/^[A-Z]{3}$/.test(s.currency)) fail(`Сайт ${s.id}: валюта — три заглавные буквы (COP)`);
        try {
          new Intl.DateTimeFormat('en', { timeZone: s.timezoneId });
        } catch {
          fail(`Сайт ${s.id}: неизвестный часовой пояс ${s.timezoneId}`);
        }
        patterns(s.ignoredProblems ?? [], `Сайт ${s.id}, игнорируемые ошибки`);
        patterns(s.textAllowlist ?? [], `Сайт ${s.id}, исключения перевода`);
      }
      break;
    }
    case 'games': {
      if (!Array.isArray(value)) fail('Нужен список игр');
      uniqueIds(value, 'slug', 'Игры');
      for (const g of value) {
        if (!g.provider) fail(`Игра ${g.slug}: не указан провайдер`);
        if (!['slots', 'live-casino', 'instant-games'].includes(g.section)) fail(`Игра ${g.slug}: неизвестный раздел ${g.section}`);
        for (const f of ['tapToStart', 'spin'] as const) {
          const p = g[f];
          if (p && !(Array.isArray(p) && p.length === 2 && p.every((n: number) => n >= 0 && n <= 1))) {
            fail(`Игра ${g.slug}: ${f} — две доли от 0 до 1, например [0.5, 0.5]`);
          }
        }
      }
      break;
    }
    case 'bonus-rules': {
      if (!Array.isArray(value)) fail('Нужен список правил');
      uniqueIds(value, 'id', 'Бонусы');
      for (const r of value) {
        if (!(r.matchPercent > 0)) fail(`Бонус ${r.id}: процент должен быть больше 0`);
        if (!(r.wager?.multiplier >= 0) || !['bonus', 'deposit+bonus'].includes(r.wager?.base)) {
          fail(`Бонус ${r.id}: вейджер — multiplier и base ("bonus" или "deposit+bonus")`);
        }
      }
      break;
    }
    case 'checks': {
      if (!Array.isArray(value)) fail('Нужен список проверок');
      uniqueIds(value, 'id', 'Проверки');
      for (const c of value) {
        if (!c.name) fail(`Проверка ${c.id}: нет названия`);
        if (typeof c.path !== 'string' || (c.path && !c.path.startsWith('/'))) fail(`Проверка ${c.name}: путь начинается с / или пустой`);
        for (const sel of c.visibleSelectors ?? []) if (!sel.trim()) fail(`Проверка ${c.name}: пустой селектор`);
      }
      break;
    }
    case 'settings': {
      if (!(value.workers >= 1 && value.workers <= 16)) fail('Потоков: от 1 до 16');
      if (!(value.retries >= 0 && value.retries <= 3)) fail('Повторов: от 0 до 3');
      if (!(value.keepRuns >= 10)) fail('Хранить прогонов: не меньше 10');
      uniqueIds(value.schedules ?? [], 'id', 'Расписания');
      break;
    }
  }
}

/** Validates, keeps the old version in data/config-history, writes the new one. */
export function writeConfig(name: ConfigName, value: unknown): void {
  validateConfig(name, value);
  const file = configPath(name);
  fs.mkdirSync(HISTORY, { recursive: true });
  if (fs.existsSync(file)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    fs.copyFileSync(file, path.join(HISTORY, `${name}--${stamp}.json`));
  }
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

export function configHistory(name: ConfigName): { file: string; at: string; size: number }[] {
  if (!fs.existsSync(HISTORY)) return [];
  return fs
    .readdirSync(HISTORY)
    .filter((f) => f.startsWith(`${name}--`))
    .map((f) => {
      const st = fs.statSync(path.join(HISTORY, f));
      return { file: f, at: st.mtime.toISOString(), size: st.size };
    })
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 50);
}

export function readHistoryFile(name: ConfigName, file: string): unknown {
  if (!file.startsWith(`${name}--`) || file.includes('/') || file.includes('\\')) throw new Error('Неверный файл');
  return JSON.parse(fs.readFileSync(path.join(HISTORY, file), 'utf8'));
}

// ---------- triage: what a failure is ----------

export type Verdict = 'site-bug' | 'test-bug' | 'environment' | 'ignored';

export interface TriageEntry {
  verdict: Verdict;
  note: string;
  /** Link to the ticket sent to the platform, if any. */
  link?: string;
  updatedAt: string;
}

const TRIAGE = path.join(DATA, 'triage.json');

export function readTriage(): Record<string, TriageEntry> {
  return fs.existsSync(TRIAGE) ? JSON.parse(fs.readFileSync(TRIAGE, 'utf8')) : {};
}

export function setTriage(id: string, entry: Omit<TriageEntry, 'updatedAt'> | null): void {
  const all = readTriage();
  if (entry) all[id] = { ...entry, updatedAt: new Date().toISOString() };
  else delete all[id];
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(TRIAGE, JSON.stringify(all, null, 2));
}

// ---------- .env: write-only from the UI ----------

const ENV_FILE = path.join(ROOT, '.env');

/** Keys the UI may set. Values are never sent back to the browser. ALLOW_REAL_SPINS is deliberately absent. */
export function editableEnvKeys(siteIds: string[]): { key: string; group: string; secret: boolean }[] {
  const keys = [
    ...['BR', 'AR', 'CO', 'MX', 'CL'].map((g) => ({ key: `PROXY_${g}`, group: 'Прокси', secret: true })),
    ...siteIds.flatMap((id) => {
      const p = id.toUpperCase().replace(/[^A-Z0-9]/g, '_');
      return [
        { key: `${p}_EMAIL`, group: 'Тестовые аккаунты', secret: false },
        { key: `${p}_PASSWORD`, group: 'Тестовые аккаунты', secret: true },
      ];
    }),
    { key: 'TELEGRAM_BOT_TOKEN', group: 'Telegram', secret: true },
    { key: 'TELEGRAM_CHAT_ID', group: 'Telegram', secret: false },
    { key: 'REPORT_URL', group: 'Telegram', secret: false },
  ];
  return keys;
}

export function readEnvFile(): Record<string, string> {
  if (!fs.existsSync(ENV_FILE)) return {};
  const out: Record<string, string> = {};
  for (const line of fs.readFileSync(ENV_FILE, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

/** Sets or clears keys in .env, keeping comments and other lines. */
export function writeEnvKeys(values: Record<string, string>): void {
  const lines = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, 'utf8').split(/\r?\n/) : [];
  const left = new Map(Object.entries(values));
  const next = lines.map((line) => {
    const m = /^\s*([A-Z0-9_]+)\s*=/.exec(line);
    if (m && left.has(m[1])) {
      const v = left.get(m[1])!;
      left.delete(m[1]);
      return `${m[1]}=${v}`;
    }
    return line;
  });
  for (const [k, v] of left) next.push(`${k}=${v}`);
  fs.writeFileSync(ENV_FILE, next.join('\n').replace(/\n*$/, '\n'));
}
