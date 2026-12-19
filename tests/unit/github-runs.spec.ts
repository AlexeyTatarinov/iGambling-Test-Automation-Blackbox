import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { runIdFromArtifact } from '../../lib/github-runs';
import { readResults } from '../../lib/results';

test('a run made on Linux keeps its attachments after the move', ({}, info) => {
  const dir = info.outputPath('run');
  fs.mkdirSync(dir, { recursive: true });
  const made = '/home/runner/work/out';
  fs.writeFileSync(
    path.join(dir, 'results.json'),
    JSON.stringify({
      suites: [
        {
          title: 'public/web.spec.ts',
          specs: [
            {
              title: 'home page',
              file: 'public/web.spec.ts',
              line: 1,
              tests: [
                {
                  projectName: 'demo-casino-co:public',
                  status: 'unexpected',
                  annotations: [],
                  results: [{ status: 'failed', duration: 5, retry: 0, attachments: [{ name: 'screenshot', contentType: 'image/png', path: `${made}/artifacts/a/shot.png` }] }],
                },
              ],
            },
          ],
        },
      ],
    }),
  );
  expect(readResults(dir, made).tests[0].attachments[0].path).toBe('artifacts/a/shot.png');
});

test('only run artifacts are imported', () => {
  expect(runIdFromArtifact('qa-run-123456-1')).toBe('gh-123456-1');
  expect(runIdFromArtifact('qa-run-123456-1-co-games')).toBe('gh-123456-1-co-games');
  expect(runIdFromArtifact('qa-run-123456-1-')).toBeUndefined();
  expect(runIdFromArtifact('qa-run-../../x')).toBeUndefined();
  expect(runIdFromArtifact('something-else')).toBeUndefined();
});
