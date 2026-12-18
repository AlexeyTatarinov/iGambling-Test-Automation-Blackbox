/**
 * Files the web UI reads and writes: config/*.json (with a backup of every
 * previous version), the triage of failures, and the .env keys the UI may set.
 */
import fs from 'node:fs';
import path from 'node:path';
import { configFile } from '../config/paths';
import { parsePattern } from '../config/sites';

import { DATA, ROOT } from './paths';

export { DATA, ROOT };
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

/** Throws a readable message when the value is not usable. */
export function validateConfig(name: ConfigName, value: any): void {
  const fail = (msg: string) => {
    throw new Error(msg);
  };
  const patterns = (list: unknown, where: string) => {
    if (!Array.isArray(list)) fail(`${where}: a list is expected`);
    for (const p of list as string[]) {
      try {
        parsePattern(p);
      } catch (e) {
        fail(`${where}: invalid pattern ${p}: ${(e as Error).message}`);
      }
    }
  };
  const uniqueIds = (list: { id?: string; slug?: string }[], field: 'id' | 'slug', what: string) => {
    const seen = new Set<string>();
    for (const item of list) {
      const id = item[field];
      if (!id || typeof id !== 'string') fail(`${what}: an item has no ${field}`);
      if (seen.has(id!)) fail(`${what}: ${field} "${id}" is used twice`);
      seen.add(id!);
    }
  };

  switch (name) {
    case 'sites': {
      if (!value?.common || !Array.isArray(value.sites)) fail('Fields common and sites are required');
      patterns(value.common.ignoredProblems, 'Common ignored problems');
      patterns(value.common.textAllowlist, 'Common translation allowlist');
      uniqueIds(value.sites, 'id', 'Sites');
      for (const s of value.sites) {
        if (!/^[a-z0-9-]+$/.test(s.id)) fail(`Site ${s.id}: id may contain only a-z, 0-9 and dashes`);
        try {
          new URL(s.baseUrl);
        } catch {
          fail(`Site ${s.id}: invalid URL ${s.baseUrl}`);
        }
        for (const m of s.mirrors ?? []) {
          try {
            new URL(m);
          } catch {
            fail(`Site ${s.id}: invalid mirror URL ${m}`);
          }
        }
        if (!Array.isArray(s.languages) || !s.languages.length) fail(`Site ${s.id}: at least one language is required`);
        if (!s.languages.includes(s.defaultLanguage)) fail(`Site ${s.id}: the default language must be one of its languages`);
        if (!/^[A-Z]{3}$/.test(s.currency)) fail(`Site ${s.id}: currency must be three capital letters (COP)`);
        try {
          new Intl.DateTimeFormat('en', { timeZone: s.timezoneId });
        } catch {
          fail(`Site ${s.id}: unknown time zone ${s.timezoneId}`);
        }
        patterns(s.ignoredProblems ?? [], `Site ${s.id}, ignored problems`);
        patterns(s.textAllowlist ?? [], `Site ${s.id}, translation allowlist`);
      }
      break;
    }
    case 'games': {
      if (!Array.isArray(value)) fail('A list of games is expected');
      uniqueIds(value, 'slug', 'Games');
      for (const g of value) {
        if (!g.provider) fail(`Game ${g.slug}: provider is required`);
        if (!['slots', 'live-casino', 'instant-games'].includes(g.section)) fail(`Game ${g.slug}: unknown section ${g.section}`);
        for (const f of ['tapToStart', 'spin'] as const) {
          const p = g[f];
          if (p && !(Array.isArray(p) && p.length === 2 && p.every((n: number) => n >= 0 && n <= 1))) {
            fail(`Game ${g.slug}: ${f} must be two fractions from 0 to 1, e.g. [0.5, 0.5]`);
          }
        }
      }
      break;
    }
    case 'bonus-rules': {
      if (!Array.isArray(value)) fail('A list of rules is expected');
      uniqueIds(value, 'id', 'Bonus rules');
      for (const r of value) {
        if (!(r.matchPercent > 0)) fail(`Bonus ${r.id}: match percent must be above 0`);
        if (!(r.wager?.multiplier >= 0) || !['bonus', 'deposit+bonus'].includes(r.wager?.base)) {
          fail(`Bonus ${r.id}: wager needs multiplier and base ("bonus" or "deposit+bonus")`);
        }
      }
      break;
    }
    case 'checks': {
      if (!Array.isArray(value)) fail('A list of checks is expected');
      uniqueIds(value, 'id', 'Checks');
      for (const c of value) {
        if (!c.name) fail(`Check ${c.id}: name is required`);
        if (typeof c.path !== 'string' || (c.path && !c.path.startsWith('/'))) fail(`Check ${c.name}: path must start with / or be empty`);
        for (const sel of c.visibleSelectors ?? []) if (!sel.trim()) fail(`Check ${c.name}: empty selector`);
      }
      break;
    }
    case 'settings': {
      if (!(value.workers >= 1 && value.workers <= 16)) fail('Workers: 1 to 16');
      if (!(value.retries >= 0 && value.retries <= 3)) fail('Retries: 0 to 3');
      if (!(value.keepRuns >= 10)) fail('Keep runs: at least 10');
      uniqueIds(value.schedules ?? [], 'id', 'Schedules');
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
  if (!file.startsWith(`${name}--`) || file.includes('/') || file.includes('\\')) throw new Error('Invalid file');
  return JSON.parse(fs.readFileSync(path.join(HISTORY, file), 'utf8'));
}

// ---------- .env: write-only from the UI ----------

/** ENV_FILE points the demo (and tests) at another file. */
const ENV_FILE = process.env.ENV_FILE ? path.resolve(process.env.ENV_FILE) : path.join(ROOT, '.env');

/** Keys the UI may set. Values are never sent back to the browser. ALLOW_REAL_SPINS is deliberately absent. */
export function editableEnvKeys(siteIds: string[]): { key: string; group: string; secret: boolean }[] {
  const keys = [
    ...['BR', 'AR', 'CO', 'MX', 'CL'].map((g) => ({ key: `PROXY_${g}`, group: 'proxy', secret: true })),
    ...siteIds.flatMap((id) => {
      const p = id.toUpperCase().replace(/[^A-Z0-9]/g, '_');
      return [
        { key: `${p}_EMAIL`, group: 'accounts', secret: false },
        { key: `${p}_PASSWORD`, group: 'accounts', secret: true },
      ];
    }),
    { key: 'TELEGRAM_BOT_TOKEN', group: 'telegram', secret: true },
    { key: 'TELEGRAM_CHAT_ID', group: 'telegram', secret: false },
    { key: 'REPORT_URL', group: 'telegram', secret: false },
    // Runs made on GitHub's servers (lib/github-runs.ts).
    { key: 'GITHUB_RUNS_REPO', group: 'github', secret: false },
    { key: 'GITHUB_RUNS_TOKEN', group: 'github', secret: true },
    // Bug trackers: only stored for now, the integrations are stubs (lib/integrations.ts).
    { key: 'CLICKUP_TOKEN', group: 'integrations', secret: true },
    { key: 'CLICKUP_LIST_ID', group: 'integrations', secret: false },
    { key: 'JIRA_URL', group: 'integrations', secret: false },
    { key: 'JIRA_EMAIL', group: 'integrations', secret: false },
    { key: 'JIRA_TOKEN', group: 'integrations', secret: true },
    { key: 'JIRA_PROJECT', group: 'integrations', secret: false },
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
