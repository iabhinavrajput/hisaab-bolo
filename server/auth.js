// Accounts for thekedars (phone + PIN) and private links for workers.
// Kept in one JSON file next to the khatas. PINs are stored only as scrypt hashes,
// sessions only as SHA-256 hashes of their tokens.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { usePg, connect, q, serial } from './pg.js';

const DATA_DIR = process.env.DATA_DIR || path.resolve('data');
const FILE = path.join(DATA_DIR, 'accounts.json');
const DAY = 24 * 3600 * 1000;
const SESSION_DAYS = 90;
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;

let cache = null;
function db() {
  if (cache) return cache;
  try { cache = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) {
    if (e.code !== 'ENOENT') throw e; // never start over on a file we could not read
    cache = { accounts: {}, sessions: {}, links: {} };
  }
  return cache;
}
// Saves a change. With Postgres: the given statements, in order. Without: the whole file.
function persist(...stmts) {
  if (usePg) return serial(async () => { for (const [sql, params] of stmts) await q(sql, params); });
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(cache));
  fs.renameSync(FILE + '.tmp', FILE);
  return Promise.resolve();
}
const putAccount = (a) => ['insert into accounts (phone, name, salt, pin_hash, book, fails, locked_until, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (phone) do update set name = excluded.name, fails = excluded.fails, locked_until = excluded.locked_until', [a.phone, a.name, a.salt, a.pin, a.book, a.fails || 0, a.lockedUntil || 0, a.createdAt]];

// With Postgres everything is read into memory at start; the first time, accounts.json is brought in.
export async function initAuth() {
  if (!usePg) return;
  await connect();
  cache = { accounts: {}, sessions: {}, links: {} };
  const acc = (await q('select * from accounts')).rows;
  for (const r of acc) cache.accounts[r.phone] = { name: r.name, phone: r.phone, salt: r.salt, pin: r.pin_hash, book: r.book, fails: r.fails, lockedUntil: Number(r.locked_until), createdAt: new Date(r.created_at).toISOString() };
  for (const r of (await q('select * from sessions where expires_at > $1', [Date.now()])).rows) cache.sessions[r.token_hash] = { phone: r.phone, exp: Number(r.expires_at) };
  for (const r of (await q('select * from worker_links')).rows) cache.links[r.token] = { book: r.book, workerId: r.worker_id, createdAt: new Date(r.created_at).toISOString() };
  if (acc.length || !fs.existsSync(FILE)) return;
  const old = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const stmts = [];
  for (const a of Object.values(old.accounts || {})) { cache.accounts[a.phone] = a; stmts.push(putAccount(a)); }
  for (const [h, x] of Object.entries(old.sessions || {})) if (x.exp > Date.now() && cache.accounts[x.phone]) { cache.sessions[h] = x; stmts.push(['insert into sessions values ($1,$2,$3) on conflict do nothing', [h, x.phone, x.exp]]); }
  for (const [t, l] of Object.entries(old.links || {})) { cache.links[t] = l; stmts.push(['insert into worker_links (token, book, worker_id, created_at) values ($1,$2,$3,$4) on conflict do nothing', [t, l.book, l.workerId, l.createdAt]]); }
  await persist(...stmts);
  console.log(`Moved ${Object.keys(old.accounts || {}).length} account(s) into Postgres`);
}

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const token = () => crypto.randomBytes(24).toString('hex');
const newBook = () => 'k_' + crypto.randomBytes(8).toString('hex');
const hashPin = (pin, salt) => crypto.scryptSync(String(pin), salt, 32).toString('hex');

export const validPhone = (p) => /^[6-9]\d{9}$/.test(String(p || ''));
export const validPin = (p) => /^\d{4,6}$/.test(String(p || ''));

// Is this khata owned by an account? Then it opens only with that account's session.
export const ownerOf = (book) => Object.values(db().accounts).find((a) => a.book === book) || null;

async function startSession(a, ...before) {
  const t = token();
  const d = db();
  const now = Date.now();
  for (const [k, s] of Object.entries(d.sessions)) if (s.exp < now) delete d.sessions[k];
  const exp = now + SESSION_DAYS * DAY;
  d.sessions[sha(t)] = { phone: a.phone, exp };
  await persist(...before, ['delete from sessions where expires_at < $1', [now]], ['insert into sessions (token_hash, phone, expires_at) values ($1,$2,$3)', [sha(t), a.phone, exp]]);
  return { token: t, account: publicAccount(a) };
}
const publicAccount = (a) => ({ name: a.name, phone: a.phone, book: a.book });

export async function signup({ name, phone, pin, claimBook, bookExists }) {
  const d = db();
  if (typeof name !== 'string' || typeof phone !== 'string') return { error: 'name and phone required' };
  name = Array.from(String(name || '').replace(/\u0000/g, '').toWellFormed().replace(/\uFFFD/g, '').trim()).slice(0, 60).join('');
  if (!name) return { error: 'name required' };
  if (!validPhone(phone)) return { error: 'phone must be 10 digits starting with 6-9' };
  if (!validPin(pin)) return { error: 'PIN must be 4 to 6 digits' };
  if (Object.hasOwn(d.accounts, phone)) return { error: 'this phone is already registered', code: 409 };
  // keep the khata this browser already started, if nobody owns it
  const book = /^k_[0-9a-f]{16}$/.test(claimBook || '') && bookExists(claimBook) && !ownerOf(claimBook) ? claimBook : newBook();
  const salt = crypto.randomBytes(16).toString('hex');
  const a = { name, phone, salt, pin: hashPin(pin, salt), book, fails: 0, lockedUntil: 0, createdAt: new Date().toISOString() };
  d.accounts[phone] = a;
  try { return await startSession(a, putAccount(a)); } catch (e) { delete d.accounts[phone]; throw e; } // a failed save leaves no half account
}

export async function login({ phone, pin }) {
  const p = String(phone || '');
  const a = Object.hasOwn(db().accounts, p) ? db().accounts[p] : null;
  const now = Date.now();
  if (!a) { hashPin(String(pin || ''), 'x'.repeat(32)); return { error: 'wrong phone or PIN', code: 401 }; } // same time as a real check
  if (a.lockedUntil > now) return { error: 'too many tries, wait 15 minutes', code: 429 };
  const ok = crypto.timingSafeEqual(Buffer.from(hashPin(pin, a.salt), 'hex'), Buffer.from(a.pin, 'hex'));
  if (!ok) {
    a.fails = (a.fails || 0) + 1;
    if (a.fails >= MAX_FAILS) { a.fails = 0; a.lockedUntil = now + LOCK_MS; }
    await persist(putAccount(a));
    return { error: a.lockedUntil > now ? 'too many tries, wait 15 minutes' : 'wrong phone or PIN', code: a.lockedUntil > now ? 429 : 401 };
  }
  a.fails = 0;
  return startSession(a, putAccount(a));
}

export function session(t) {
  if (!t) return null;
  const s = db().sessions[sha(t)];
  if (!s || s.exp < Date.now()) return null;
  const a = db().accounts[s.phone];
  return a ? publicAccount(a) : null;
}

export async function logout(t) {
  if (t && db().sessions[sha(t)]) { delete db().sessions[sha(t)]; await persist(['delete from sessions where token_hash = $1', [sha(t)]]); }
}

// A private link for one worker: opens only his own hisaab.
export async function linkFor(book, workerId, { renew = false } = {}) {
  const d = db();
  const found = Object.entries(d.links).find(([, l]) => l.book === book && l.workerId === workerId);
  if (found && !renew) return found[0];
  // a new link: the old one (maybe forwarded to someone else) stops working
  for (const [t, l] of Object.entries(d.links)) if (l.book === book && l.workerId === workerId) { delete d.links[t]; await persist(['delete from worker_links where token = $1', [t]]); }
  const t = crypto.randomBytes(12).toString('hex');
  d.links[t] = { book, workerId, createdAt: new Date().toISOString() };
  await persist(['insert into worker_links (token, book, worker_id, created_at) values ($1,$2,$3,$4)', [t, book, workerId, d.links[t].createdAt]]);
  return t;
}

export const link = (t) => (t && /^[0-9a-f]{24}$/.test(t) ? db().links[t] || null : null);
