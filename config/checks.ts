import fs from 'node:fs';
import { configFile } from './paths';

/** A page check written in the UI, without code: open a page and assert what it shows. */
export interface CustomCheck {
  id: string;
  name: string;
  enabled: boolean;
  /** true = run under the test account (auth projects). */
  auth: boolean;
  /** Site ids; empty = every site. */
  sites: string[];
  /** Languages; empty = every language of the site. */
  langs: string[];
  /** Path after the language prefix: "" = home, "/promo". */
  path: string;
  expectStatus?: number;
  /** Text that must be on the page (case-insensitive). */
  mustContain: string[];
  /** Text that must not be on the page, e.g. "undefined", "NaN", "{{". */
  mustNotContain: string[];
  /** CSS selectors that must be visible. */
  visibleSelectors: string[];
  /** No JS exceptions, console errors or failed requests to the site. */
  noErrors: boolean;
  /** Page must be loaded (load event) within this time. */
  maxLoadSeconds?: number;
  note?: string;
}

export const CHECKS_FILE = configFile('checks.json');

export function loadChecks(): CustomCheck[] {
  if (!fs.existsSync(CHECKS_FILE)) return [];
  return JSON.parse(fs.readFileSync(CHECKS_FILE, 'utf8')) as CustomCheck[];
}
