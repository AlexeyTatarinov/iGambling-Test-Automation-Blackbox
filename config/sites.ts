import fs from 'node:fs';
import path from 'node:path';
import { normalizeProxy } from '../lib/proxy';
import { configFile } from './paths';

export type Lang = 'es' | 'pt' | 'en';
export const ALL_LANGS: Lang[] = ['es', 'pt', 'en'];

export interface Site {
  /** Unique id; also names the Playwright projects and the env keys for credentials. */
  id: string;
  /** Brand name as the platform uses it (e.g. in `override-language=es-<BRAND>`). */
  brand: string;
  baseUrl: string;
  /** Mirror domains checked for availability and parity with baseUrl. */
  mirrors: string[];
  geo: 'BR' | 'AR' | 'CO' | 'MX' | 'CL';
  /** Currency of the test account used on this site. */
  currency: string;
  languages: Lang[];
  defaultLanguage: Lang;
  locale: string;
  timezoneId: string;
  /** Name of the env var holding the proxy for this GEO. */
  proxyEnv: string;
  viewport: { width: number; height: number };
  /** Paths (without the language prefix) that must answer 200. '' = home. */
  routes: string[];
  /** Console / network noise that is not ours to fix. Matched against "kind url text". */
  ignoredProblems: RegExp[];
  /** Text that is not translated on purpose: provider and promo brand names. */
  textAllowlist: RegExp[];
  /** Game slugs from config/games.json that this site does not offer. */
  disabledGames?: string[];
}

/** Sites as stored in config/sites.json (edited from the web UI). Patterns are "/source/flags" strings. */
export interface SiteFile {
  common: { ignoredProblems: string[]; textAllowlist: string[] };
  sites: (Omit<Site, 'ignoredProblems' | 'textAllowlist'> & {
    enabled?: boolean;
    ignoredProblems?: string[];
    textAllowlist?: string[];
  })[];
}

export const SITES_FILE = configFile('sites.json');

/** "/abc/i" -> /abc/i; a string without slashes is taken as the pattern itself. */
export function parsePattern(text: string): RegExp {
  const m = /^\/(.*)\/([a-z]*)$/s.exec(text);
  return m ? new RegExp(m[1], m[2]) : new RegExp(text);
}

export function readSiteFile(): SiteFile {
  return JSON.parse(fs.readFileSync(SITES_FILE, 'utf8')) as SiteFile;
}

/** Enabled sites, with the common ignore and allow lists added to each. */
export function loadSites(): Site[] {
  const file = readSiteFile();
  return file.sites
    .filter((s) => s.enabled !== false)
    .map(({ enabled: _enabled, ...s }) => ({
      ...s,
      ignoredProblems: [...file.common.ignoredProblems, ...(s.ignoredProblems ?? [])].map(parsePattern),
      textAllowlist: [...file.common.textAllowlist, ...(s.textAllowlist ?? [])].map(parsePattern),
    }));
}

export const SITES: Site[] = loadSites();

export function selectedSites(): Site[] {
  const wanted = (process.env.SITES ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!wanted.length) return SITES;
  const unknown = wanted.filter((id) => !SITES.some((s) => s.id === id));
  if (unknown.length) throw new Error(`Unknown site id(s) in SITES: ${unknown.join(', ')}`);
  return SITES.filter((s) => wanted.includes(s.id));
}

export function getSite(id: string): Site {
  const site = SITES.find((s) => s.id === id);
  if (!site) throw new Error(`Unknown site "${id}". Known: ${SITES.map((s) => s.id).join(', ')}`);
  return site;
}

/** DEMO_CASINO_CO for demo-casino-co: prefix for <PREFIX>_EMAIL / <PREFIX>_PASSWORD. */
export function envPrefix(site: Site): string {
  return site.id.toUpperCase().replace(/[^A-Z0-9]/g, '_');
}

export function authFile(site: Site): string {
  const dir = process.env.AUTH_DIR ? path.resolve(process.env.AUTH_DIR) : path.join(__dirname, '..', '.auth');
  return path.join(dir, `${site.id}.json`);
}

/** Playwright proxy settings from e.g. PROXY_CO=http://user:pass@host:port. */
export function proxyFor(site: Site): { server: string; username?: string; password?: string } | undefined {
  const raw = process.env[site.proxyEnv]?.trim();
  if (!raw) return undefined;
  const u = new URL(normalizeProxy(raw));
  return {
    server: `${u.protocol}//${u.host}`,
    username: u.username ? decodeURIComponent(u.username) : undefined,
    password: u.password ? decodeURIComponent(u.password) : undefined,
  };
}
