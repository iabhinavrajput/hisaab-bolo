// Accounts for thekedars (phone + PIN) and private links for workers.
// PINs are stored only as scrypt hashes, sessions only as SHA-256 hashes of their tokens.
// With Postgres every question goes to the database, so all copies of the app agree at once
// (a logout, a renewed link, a locked account). Without it: one JSON file next to the khatas.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { usePg, connect, q, tx } from './pg.js';

const DATA_DIR = process.env.DATA_DIR || path.resolve('data');
const FILE = path.join(DATA_DIR, 'accounts.json');
const DAY = 24 * 3600 * 1000;
const SESSION_DAYS = 90;
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;

let cache = null; // the JSON file only
function db() {
  if (cache) return cache;
  try { cache = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) {
    if (e.code !== 'ENOENT') throw e; // never start over on a file we could not read
    cache = { accounts: {}, sessions: {}, links: {} };
  }
  return cache;
}
function persist() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(cache));
  fs.renameSync(FILE + '.tmp', FILE);
}

const fromRow = (r) => r && { name: r.name, phone: r.phone, salt: r.salt, pin: r.pin_hash, book: r.book, fails: r.fails, lockedUntil: Number(r.locked_until) };
const addAccount = (c, a) => c.query('insert into accounts (phone, name, salt, pin_hash, book, fails, locked_until, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing', [a.phone, a.name, a.salt, a.pin, a.book, a.fails || 0, a.lockedUntil || 0, a.createdAt]);

// The first time on Postgres, accounts.json is brought in.
export async function initAuth() {
  if (!usePg) return;
  await connect();
  if (!fs.existsSync(FILE) || (await q('select 1 from accounts limit 1')).rows.length) return;
  const old = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const accounts = Object.values(old.accounts || {});
  await tx(async (c) => {
    for (const a of accounts) await addAccount(c, a);
    for (const [h, x] of Object.entries(old.sessions || {})) if (x.exp > Date.now() && old.accounts?.[x.phone]) await c.query('insert into sessions (token_hash, phone, expires_at) values ($1,$2,$3) on conflict do nothing', [h, x.phone, x.exp]);
    for (const [t, l] of Object.entries(old.links || {})) await c.query('insert into worker_links (token, book, worker_id, created_at) values ($1,$2,$3,$4) on conflict do nothing', [t, l.book, l.workerId, l.createdAt]);
  });
  console.log(`Moved ${accounts.length} account(s) into Postgres`);
}

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const token = () => crypto.randomBytes(24).toString('hex');
const newBook = () => 'k_' + crypto.randomBytes(8).toString('hex');
const hashPin = (pin, salt) => crypto.scryptSync(String(pin), salt, 32).toString('hex');

export const validPhone = (p) => /^[6-9]\d{9}$/.test(String(p || ''));
export const validPin = (p) => /^\d{4,6}$/.test(String(p || ''));

// Is this khata owned by an account? Then it opens only with that account's session.
export async function ownerOf(book) {
  if (usePg) return fromRow((await q('select * from accounts where book = $1', [book])).rows[0]) || null;
  return Object.values(db().accounts).find((a) => a.book === book) || null;
}

const publicAccount = (a) => ({ name: a.name, phone: a.phone, book: a.book });

// c: the open transaction (Postgres only)
async function startSession(a, c) {
  const t = token();
  const now = Date.now();
  const exp = now + SESSION_DAYS * DAY;
  if (usePg) {
    await c.query('delete from sessions where expires_at < $1', [now]);
    await c.query('insert into sessions (token_hash, phone, expires_at) values ($1,$2,$3)', [sha(t), a.phone, exp]);
  } else {
    const { sessions } = db();
    for (const [k, s] of Object.entries(sessions)) if (s.exp < now) delete sessions[k];
    sessions[sha(t)] = { phone: a.phone, exp };
    persist();
  }
  return { token: t, account: publicAccount(a) };
}

export async function signup({ name, phone, pin, claimBook, bookStarted }) {
  if (typeof name !== 'string' || typeof phone !== 'string') return { error: 'name and phone required' };
  name = Array.from(String(name || '').replace(/\u0000/g, '').toWellFormed().replace(/\uFFFD/g, '').trim()).slice(0, 60).join('');
  if (!name) return { error: 'name required' };
  if (!validPhone(phone)) return { error: 'phone must be 10 digits starting with 6-9' };
  if (!validPin(pin)) return { error: 'PIN must be 4 to 6 digits' };
  const taken = { error: 'this phone is already registered', code: 409 };
  if (!usePg && Object.hasOwn(db().accounts, phone)) return taken;
  // keep the khata this browser already started, if nobody owns it
  const book = /^k_[0-9a-f]{16}$/.test(claimBook || '') && await bookStarted(claimBook) && !(await ownerOf(claimBook)) ? claimBook : newBook();
  const salt = crypto.randomBytes(16).toString('hex');
  const a = { name, phone, salt, pin: hashPin(pin, salt), book, fails: 0, lockedUntil: 0, createdAt: new Date().toISOString() };
  if (usePg) {
    return tx(async (c) => {
      if ((await addAccount(c, a)).rowCount) return startSession(a, c);
      // the phone is registered, or another phone took this khata a moment ago
      if ((await c.query('select 1 from accounts where phone = $1', [phone])).rows.length) return taken;
      a.book = newBook();
      return (await addAccount(c, a)).rowCount ? startSession(a, c) : taken;
    });
  }
  const { accounts } = db();
  accounts[phone] = a;
  try { return await startSession(a); } catch (e) { delete accounts[phone]; throw e; } // a failed save leaves no half account
}

const WAIT = { error: 'too many tries, wait 15 minutes', code: 429 };
const WRONG = { error: 'wrong phone or PIN', code: 401 };

// Checks the PIN and counts wrong ones in `a`; the caller saves it.
function tryPin(a, pin) {
  const now = Date.now();
  if (a.lockedUntil > now) return WAIT;
  if (crypto.timingSafeEqual(Buffer.from(hashPin(pin, a.salt), 'hex'), Buffer.from(a.pin, 'hex'))) { a.fails = 0; return null; }
  a.fails = (a.fails || 0) + 1;
  if (a.fails < MAX_FAILS) return WRONG;
  a.fails = 0;
  a.lockedUntil = now + LOCK_MS;
  return WAIT;
}
const noAccount = (pin) => { hashPin(String(pin || ''), 'x'.repeat(32)); return WRONG; }; // same time as a real check

export async function login({ phone, pin }) {
  const p = String(phone || '');
  if (usePg) {
    if (!validPhone(p)) return noAccount(pin);
    return tx(async (c) => {
      // "for update": tries on every copy wait here for each other, so none escapes the count
      const a = fromRow((await c.query('select * from accounts where phone = $1 for update', [p])).rows[0]);
      if (!a) return noAccount(pin);
      const no = tryPin(a, pin);
      await c.query('update accounts set fails = $2, locked_until = $3 where phone = $1', [p, a.fails, a.lockedUntil]);
      return no || startSession(a, c);
    });
  }
  const a = Object.hasOwn(db().accounts, p) ? db().accounts[p] : null;
  if (!a) return noAccount(pin);
  const no = tryPin(a, pin);
  if (!no) return startSession(a);
  persist();
  return no;
}

export async function session(t) {
  if (!t) return null;
  if (usePg) {
    const { rows } = await q('select a.* from sessions s join accounts a using (phone) where s.token_hash = $1 and s.expires_at > $2', [sha(t), Date.now()]);
    return rows[0] ? publicAccount(fromRow(rows[0])) : null;
  }
  const s = db().sessions[sha(t)];
  if (!s || s.exp < Date.now()) return null;
  const a = db().accounts[s.phone];
  return a ? publicAccount(a) : null;
}

export async function logout(t) {
  if (!t) return;
  if (usePg) await q('delete from sessions where token_hash = $1', [sha(t)]);
  else if (db().sessions[sha(t)]) { delete db().sessions[sha(t)]; persist(); }
}

// A private link for one worker: opens only his own hisaab.
// renew: a new link; the old one (maybe forwarded to someone else) stops working.
export async function linkFor(book, workerId, { renew = false } = {}) {
  const t = crypto.randomBytes(12).toString('hex');
  if (usePg) {
    // one row per worker: when two copies make a link at once, both answer with the same one
    const { rows } = await q(`insert into worker_links (token, book, worker_id) values ($1,$2,$3)
      on conflict (book, worker_id) do update set ${renew ? 'token = excluded.token, created_at = now()' : 'token = worker_links.token'} returning token`, [t, book, workerId]);
    return rows[0].token;
  }
  const { links } = db();
  const old = Object.keys(links).find((k) => links[k].book === book && links[k].workerId === workerId);
  if (old && !renew) return old;
  if (old) delete links[old];
  links[t] = { book, workerId, createdAt: new Date().toISOString() };
  persist();
  return t;
}

export async function link(t) {
  if (!t || !/^[0-9a-f]{24}$/.test(t)) return null;
  if (!usePg) return db().links[t] || null;
  const r = (await q('select book, worker_id from worker_links where token = $1', [t])).rows[0];
  return r ? { book: r.book, workerId: r.worker_id } : null;
}
