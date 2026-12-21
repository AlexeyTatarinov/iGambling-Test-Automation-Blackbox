import 'dotenv/config';
import { defineConfig, type Project } from '@playwright/test';
import path from 'node:path';
import { loadSettings } from './config/settings';
import { proxyFor, selectedSites } from './config/sites';
import type { TestOptions } from './lib/fixtures';

const projects: Project<TestOptions>[] = [
  { name: 'unit', testDir: './tests/unit' },
  // The bonus checker against a made-up casino on localhost; no real site is involved.
  { name: 'bonus', testDir: './tests/bonus' },
];

for (const site of selectedSites()) {
  const use = {
    site,
    baseURL: site.baseUrl,
    proxy: proxyFor(site),
    locale: site.locale,
    timezoneId: site.timezoneId,
    viewport: site.viewport,
  };
  projects.push(
    // Pages a visitor sees without logging in.
    { name: `${site.id}:public`, testDir: './tests/public', use },
    // One game per provider: slow and heavy on proxy traffic, so it runs apart from the rest.
    { name: `${site.id}:games`, testDir: './tests/games', use },
    // Logs in with credentials from .env when the saved session is missing or old.
    { name: `${site.id}:setup`, testDir: './tests/setup', testMatch: /.*\.setup\.ts$/, use },
    // Pages and data of the logged-in test account.
    { name: `${site.id}:auth`, testDir: './tests/auth', dependencies: [`${site.id}:setup`], use: { ...use, auth: true } },
  );
}

const settings = loadSettings();
// The web UI gives each run its own folder; a plain `npx playwright test` writes to reports/.
const runDir = process.env.RUN_DIR;
const out = (name: string, fallback: string) => (runDir ? path.join(runDir, name) : fallback);

export default defineConfig<TestOptions>({
  timeout: 240_000,
  expect: { timeout: 15_000 },
  retries: Number(process.env.RETRIES || settings.retries),
  workers: Number(process.env.WORKERS || settings.workers),
  outputDir: out('artifacts', './test-results'),
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: out('html', 'reports/html') }],
    ['json', { outputFile: out('results.json', 'reports/results.json') }],
  ],
  use: {
    // Only on the retry: recording every attempt of every test took gigabytes per run.
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'on-first-retry',
    actionTimeout: 30_000,
    navigationTimeout: 90_000,
  },
  projects,
});
