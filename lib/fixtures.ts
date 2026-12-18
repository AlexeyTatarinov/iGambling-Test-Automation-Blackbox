import fs from 'node:fs';
import { test as base, expect } from '@playwright/test';
import { loadSettings, testKey } from '../config/settings';
import { authFile, type Site } from '../config/sites';
import { ApiRecorder, ProblemCollector } from './network';

export interface TestOptions {
  site: Site;
  /** Project runs under the saved login of the site's test account. */
  auth: boolean;
}

interface Fixtures {
  recorder: ApiRecorder;
  problems: ProblemCollector;
  /** Skips tests switched off in the web UI (settings.disabledTests). */
  disabledInUi: void;
}

const disabled = new Set(loadSettings().disabledTests);

export const test = base.extend<TestOptions & Fixtures>({
  site: [undefined as unknown as Site, { option: true }],
  auth: [false, { option: true }],

  storageState: async ({ site, auth, storageState }, use, testInfo) => {
    if (!auth) return use(storageState);
    const file = authFile(site);
    if (!fs.existsSync(file)) {
      testInfo.skip(true, `Not logged in on ${site.id}: run "npm run login -- ${site.id}" or set credentials in .env`);
    }
    await use(file);
  },

  disabledInUi: [
    async ({}, use, testInfo) => {
      const key = testKey(testInfo.file, testInfo.titlePath.slice(1));
      testInfo.skip(disabled.has(key), 'Выключен в интерфейсе');
      await use();
    },
    { auto: true },
  ],

  recorder: async ({ page }, use) => {
    await use(new ApiRecorder(page));
  },

  problems: async ({ page, site }, use, testInfo) => {
    const p = new ProblemCollector(page, site);
    await use(p);
    if (p.items.length) {
      await testInfo.attach('page-problems.json', { body: JSON.stringify(p.items, null, 2), contentType: 'application/json' });
    }
  },
});

export { expect };

/** Attaches a screenshot as a file: the JSON report keeps paths only, so a picture passed as a buffer never reaches the web UI. */
export async function attachShot(name: string, png: Buffer): Promise<void> {
  const file = test.info().outputPath(`${name.replace(/[^\w-]+/g, '-')}.png`);
  fs.writeFileSync(file, png);
  await test.info().attach(`${name}.png`, { path: file, contentType: 'image/png' });
}

/** Attaches findings as JSON so they show up in the HTML report. */
export async function attachJson(name: string, data: unknown): Promise<void> {
  await test.info().attach(name, { body: JSON.stringify(data, null, 2), contentType: 'application/json' });
}
