/**
 * Users, passwords and sessions.
 *   admin  — everything: runs, triage, bugs, configuration, secrets.
 *   viewer — the dashboard: confirmed bugs, their evidence, reports.
 * Passwords are hashed with scrypt; sessions are random tokens kept as hashes.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getDb } from './db';
import { DATA } from './paths';

export type Role = 'admin' | 'viewer';
export type Lang = 'ru' | 'uk' | 'en';
export const LANGS: Lang[] = ['ru', 'uk', 'en'];

export interface User {
  id: number;
  username: string;
  role: Role;
  lang: Lang;
  createdAt: string;
}

const SESSION_DAYS = 30;

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 32);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

function checkPassword(password: string, stored: string): boolean {
  const [, salt, hash] = stored.split('$');
  if (!salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = crypto.scryptSync(password, Buffer.from(salt, 'base64'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const toUser = (r: any): User => ({ id: r.id, username: r.username, role: r.role, lang: r.lang, createdAt: r.created_at });

export function listUsers(): User[] {
  return getDb().prepare('SELECT * FROM users ORDER BY role, username').all().map(toUser);
}

function validate(username: string, password: string | undefined, role: Role): void {
  if (!/^[\w.@-]{3,40}$/.test(username)) throw new Error('Username: 3–40 letters, digits, . _ @ -');
  if (password !== undefined && password.length < 10) throw new Error('Password: at least 10 characters');
  if (role !== 'admin' && role !== 'viewer') throw new Error('Unknown role');
}

export function createUser(username: string, password: string, role: Role, lang: Lang = 'ru'): User {
  validate(username, password, role);
  const r = getDb()
    .prepare('INSERT INTO users (username,password_hash,role,lang,created_at) VALUES (?,?,?,?,?)')
    .run(username, hashPassword(password), role, lang, new Date().toISOString());
  return toUser(getDb().prepare('SELECT * FROM users WHERE id = ?').get(Number(r.lastInsertRowid)));
}

export function updateUser(id: number, patch: { password?: string; lang?: Lang; role?: Role }): void {
  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as any;
  if (!user) throw new Error('User not found');
  if (patch.password !== undefined) {
    validate(user.username, patch.password, user.role);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(patch.password), id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
  }
  if (patch.lang) {
    if (!LANGS.includes(patch.lang)) throw new Error('Unknown language');
    db.prepare('UPDATE users SET lang = ? WHERE id = ?').run(patch.lang, id);
  }
  if (patch.role && patch.role !== user.role) {
    validate(user.username, undefined, patch.role);
    if (user.role === 'admin' && adminCount() === 1) throw new Error('The last admin cannot lose the role');
    db.prepare('UPDATE users SET role = ? WHERE id = ?').run(patch.role, id);
  }
}

const adminCount = () => (getDb().prepare(`SELECT COUNT(*) AS n FROM users WHERE role = 'admin'`).get() as any).n as number;

export function deleteUser(id: number): void {
  const u = getDb().prepare('SELECT role FROM users WHERE id = ?').get(id) as any;
  if (!u) return;
  if (u.role === 'admin' && adminCount() === 1) throw new Error('The last admin cannot be deleted');
  getDb().prepare('DELETE FROM users WHERE id = ?').run(id);
}

/** Returns a session token, or undefined when the login is wrong. */
export function login(username: string, password: string): { token: string; user: User } | undefined {
  const row = getDb().prepare('SELECT * FROM users WHERE username = ?').get(username) as any;
  // Hash anyway, so a wrong username takes as long as a wrong password.
  const ok = row ? checkPassword(password, row.password_hash) : (checkPassword(password, hashPassword('x')), false);
  if (!ok) return undefined;
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  getDb().prepare('INSERT INTO sessions (token_hash,user_id,expires_at) VALUES (?,?,?)').run(sha(token), row.id, expires);
  getDb().prepare('DELETE FROM sessions WHERE expires_at < ?').run(new Date().toISOString());
  return { token, user: toUser(row) };
}

export function userBySession(token: string | undefined): User | undefined {
  if (!token) return undefined;
  const row = getDb()
    .prepare('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?')
    .get(sha(token), new Date().toISOString());
  return row ? toUser(row) : undefined;
}

export function logout(token: string | undefined): void {
  if (token) getDb().prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token));
}

/**
 * First start: creates the admin from ADMIN_USER / ADMIN_PASSWORD, or with a
 * generated password written to data/initial-admin-password.txt.
 */
export function ensureAdmin(): void {
  if (adminCount() > 0) return;
  const username = process.env.ADMIN_USER || 'admin';
  let password = process.env.ADMIN_PASSWORD || '';
  if (!password) {
    password = crypto.randomBytes(12).toString('base64url');
    const file = path.join(DATA, 'initial-admin-password.txt');
    fs.writeFileSync(file, `${username}\n${password}\n`, { mode: 0o600 });
    console.log(`Admin "${username}" created. Password: ${file} (change it in Settings and delete the file).`);
  }
  createUser(username, password, 'admin');
}

export function audit(username: string | undefined, action: string, details?: unknown): void {
  getDb()
    .prepare('INSERT INTO audit (at,username,action,details) VALUES (?,?,?,?)')
    .run(new Date().toISOString(), username ?? null, action, details === undefined ? null : JSON.stringify(details));
}
