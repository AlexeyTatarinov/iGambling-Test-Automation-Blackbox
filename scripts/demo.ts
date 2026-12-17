/**
 * Demo mode: the web UI over generated data, with no real site and no secrets.
 *
 *   npm run demo            → http://127.0.0.1:8095
 *   npm run demo -- --reset   rebuild the demo data
 *
 * Everything lives in demo-data/ (database, screenshots, config, an empty .env).
 * The data: two demo sites, 30 days of scheduled checks and a handful of site bugs,
 * some fixed, some open and some that came back after a fix.
 * Logins: admin / demo-admin-2026 and viewer / demo-viewer-2026 (local demo only).
 */
import fs from 'node:fs';
import path from 'node:path';

const DEMO = path.join(__dirname, '..', 'demo-data');
if (process.argv.includes('--reset')) fs.rmSync(DEMO, { recursive: true, force: true });
fs.mkdirSync(DEMO, { recursive: true });
if (!fs.existsSync(path.join(DEMO, '.env'))) fs.writeFileSync(path.join(DEMO, '.env'), '');

Object.assign(process.env, {
  DATA_DIR: DEMO,
  CONFIG_DIR: path.join(DEMO, 'config'),
  ENV_FILE: path.join(DEMO, '.env'),
  DOTENV_CONFIG_PATH: path.join(DEMO, '.env'),
  SCHEDULER: 'off',
  PORT: process.env.DEMO_PORT || '8095',
  ADMIN_USER: 'admin',
  ADMIN_PASSWORD: 'demo-admin-2026',
});

async function main() {
  const fresh = !fs.existsSync(path.join(DEMO, 'qa.db'));
  if (fresh) {
    const { seedDemo } = await import('./demo-seed');
    await seedDemo(DEMO);
  }
  await import('../ui/server');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
