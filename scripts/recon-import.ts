/**
 * Takes a walkthrough recorded in an ordinary Chrome and writes the same report as npm run recon.
 *   npm run recon:import -- <site-id> <label>
 *
 * Put into data/recon-in/ the files from DevTools → Network → Export HAR (one or
 * several of the same walkthrough) and the screenshots. The originals stay where they are.
 */
import fs from 'node:fs';
import path from 'node:path';
import { getSite } from '../config/sites';
import { importHar } from '../lib/bonus/har';
import { analyzeRecording } from '../lib/bonus/recording';
import { DATA } from '../lib/paths';

const [siteId, label = 'chrome'] = process.argv.slice(2);
try {
  const site = getSite(siteId ?? '');
  const inbox = path.join(DATA, 'recon-in');
  fs.mkdirSync(inbox, { recursive: true });
  const files = fs.readdirSync(inbox).map((file) => ({ file, at: fs.statSync(path.join(inbox, file)).mtimeMs }));
  const hars = files.filter((f) => /\.har$/i.test(f.file));
  if (!hars.length) throw new Error(`Нет файла .har в папке ${inbox}`);
  const shots = files.filter((f) => /\.(png|jpe?g)$/i.test(f.file));
  const r = importHar(hars.map((h) => JSON.parse(fs.readFileSync(path.join(inbox, h.file), 'utf8'))), shots);

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const dir = path.join(DATA, 'recon', `${stamp}-${site.id}-${label.replace(/[^\w-]+/g, '-')}`);
  fs.mkdirSync(path.join(dir, 'shots'), { recursive: true });
  for (const s of shots) fs.copyFileSync(path.join(inbox, s.file), path.join(dir, 'shots', s.file));
  for (const k of ['network', 'ws', 'wallet', 'marks'] as const) fs.writeFileSync(path.join(dir, `${k}.jsonl`), r[k].map((x) => JSON.stringify(x) + '\n').join(''));
  fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify({ site: site.id, label, source: hars.map((h) => h.file), seconds: r.seconds, marks: r.marks.length, responses: r.network.length, wsFrames: r.ws.length, empty: r.empty }, null, 2));
  fs.writeFileSync(path.join(dir, 'report.md'), analyzeRecording(dir));
  console.log(`Ответов: ${r.network.length} (без текста: ${r.empty}), сообщений игр: ${r.ws.length}, изменений кошелька: ${r.wallet.length}, снимков: ${shots.length}, длилось ${r.seconds} с.`);
  if (r.hadLogin) console.log(`ВНИМАНИЕ: в записи есть вход с паролем. В разбор он не попал, сами файлы .har лучше удалить.`);
  console.log(path.join(dir, 'report.md'));
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
