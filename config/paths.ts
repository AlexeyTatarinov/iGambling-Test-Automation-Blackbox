import fs from 'node:fs';
import path from 'node:path';

/**
 * Two places for configuration:
 * - config/*.json in the repository: demo defaults that show the format;
 * - CONFIG_DIR (default data/config, not in git): the working copy the web UI edits.
 * A file missing from CONFIG_DIR is copied from the defaults on first use.
 */
export const DEFAULTS_DIR = __dirname;
export const CONFIG_DIR = process.env.CONFIG_DIR
  ? path.resolve(process.env.CONFIG_DIR)
  : path.join(__dirname, '..', 'data', 'config');

export function configFile(name: string): string {
  const file = path.join(CONFIG_DIR, name);
  if (!fs.existsSync(file)) {
    const fallback = path.join(DEFAULTS_DIR, name);
    if (!fs.existsSync(fallback)) return file;
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    fs.copyFileSync(fallback, file);
  }
  return file;
}
