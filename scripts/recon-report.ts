/**
 * Writes report.md for a recorded walkthrough again.
 *   npm run recon:report                 the latest recording
 *   npm run recon:report -- <folder>     another one, a name inside data/recon/
 */
import fs from 'node:fs';
import path from 'node:path';
import { analyzeRecording } from '../lib/bonus/recording';
import { DATA } from '../lib/paths';

const root = path.join(DATA, 'recon');
const name = process.argv[2] ?? (fs.existsSync(root) ? fs.readdirSync(root).sort().at(-1) : undefined);
if (!name) {
  console.error('No recordings yet: npm run recon -- <site> <label>');
  process.exit(1);
}
const dir = path.join(root, name);
fs.writeFileSync(path.join(dir, 'report.md'), analyzeRecording(dir));
console.log(path.join(dir, 'report.md'));
