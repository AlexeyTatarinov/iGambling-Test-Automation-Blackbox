import path from 'node:path';

export const ROOT = path.join(__dirname, '..');
/** Runs, database, working config: everything that is not in git. */
export const DATA = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
export const RUNS = path.join(DATA, 'runs');
