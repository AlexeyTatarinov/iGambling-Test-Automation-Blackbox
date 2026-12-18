import fs from 'node:fs';
import { configFile } from './paths';

/** What to run on a schedule: kinds of projects on some (or all) sites. */
export interface Schedule {
  id: string;
  name: string;
  /** Cron expression in server time. */
  cron: string;
  kinds: ('public' | 'games' | 'auth' | 'unit')[];
  /** Site ids; empty = all enabled sites. */
  sites: string[];
  enabled: boolean;
}

export interface Settings {
  workers: number;
  retries: number;
  /** How many past runs (with screenshots and reports) to keep. */
  keepRuns: number;
  schedules: Schedule[];
  /** Test keys ("public/web.spec.ts › title") switched off in the UI: they are reported as skipped. */
  disabledTests: string[];
  notify: { newFailures: boolean; fixed: boolean; runErrors: boolean };
}

export const SETTINGS_FILE = configFile('settings.json');

export const DEFAULT_SETTINGS: Settings = {
  workers: 2,
  retries: 1,
  keepRuns: 60,
  schedules: [],
  disabledTests: [],
  notify: { newFailures: true, fixed: true, runErrors: true },
};

export function loadSettings(): Settings {
  if (!fs.existsSync(SETTINGS_FILE)) return DEFAULT_SETTINGS;
  const raw = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) as Partial<Settings>;
  return { ...DEFAULT_SETTINGS, ...raw, notify: { ...DEFAULT_SETTINGS.notify, ...raw.notify } };
}

/** Same key the UI shows for a test: file under tests/ plus its title path. */
export function testKey(file: string, titles: string[]): string {
  const rel = file.replace(/\\/g, '/').replace(/^.*?tests\//, '');
  return [rel, ...titles].join(' › ');
}
