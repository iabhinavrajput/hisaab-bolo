// Tiny JSON-file database. Good enough for a single-thekedar prototype,
// survives restarts through the Docker volume at /app/data.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { usePg, connect, q, serial } from './pg.js';
import { addDays, weekStart, todayISO, balance } from '../src/lib/ledger.js';

const DATA_DIR = process.env.DATA_DIR || path.resolve('data');
const FILE = path.join(DATA_DIR, 'db.json');

export const id = (p = '') => p + crypto.randomBytes(5).toString('hex');

const SEED_WORKERS = [
  { name: 'Ramesh Yadav', nameHi: 'रमेश यादव', rate: 550, language: 'hi', phone: '9876500011' },
  { name: 'Ramesh Kumar', nameHi: 'रमेश कुमार', rate: 500, language: 'bho', phone: '9876500012' },
  { name: 'Suresh Pal', nameHi: 'सुरेश पाल', rate: 550, language: 'hi', phone: '9876500013' },
  { name: 'Pappu', nameHi: 'पप्पू', rate: 450, language: 'bho', phone: '9876500014' },
  { name: 'Shyam Lal', nameHi: 'श्याम लाल', rate: 700, language: 'hi', phone: '9876500015' },
  { name: 'Kamla Devi', nameHi: 'कमला देवी', rate: 450, language: 'hi', phone: '9876500016' },
  { name: 'Salim', nameHi: 'सलीम', rate: 550, language: 'hi', phone: '9876500017' },
  { name: 'Dinesh', nameHi: 'दिनेश', rate: 500, language: 'en', phone: '9876500018' },
];

// Deterministic "random" so every fresh start shows the same demo data.
function rng(seed) {
  let s = seed;
  return () => ((s = (s * 9301 + 49297) % 233280) / 233280);
}

export function seed(today = todayISO()) {
  const db = { version: 1, workers: [], attendance: [], money: [], batches: [], disputes: [], messages: [], settings: { autoMessages: true } };
  const now = new Date().toISOString();
  db.workers = SEED_WORKERS.map((w, i) => ({ id: `w${i + 1}`, ...w, createdAt: now }));
  const r = rng(7);
  const lastMonday = addDays(weekStart(today), -7);
  // last week Mon-Sat + this week up to yesterday
  const days = [];
  for (let d = lastMonday; d < today; d = addDays(d, 1)) {
    const dow = new Date(d + 'T12:00:00').getDay();
    if (dow !== 0) days.push(d);
  }
  for (const d of days) {
    for (const w of db.workers) {
      const x = r();
      const status = x < 0.75 ? 'full' : x < 0.88 ? 'half' : 'absent';
      db.attendance.push({ id: id('a_'), workerId: w.id, date: d, status, batchId: 'seed' });
    }
    if (r() < 0.5) {
      const w = db.workers[Math.floor(r() * db.workers.length)];
      db.money.push({ id: id('m_'), workerId: w.id, date: d, type: 'advance', amount: [200, 300, 500][Math.floor(r() * 3)], batchId: 'seed' });
    }
  }
  // Last Saturday everyone was paid up to then, except early in the week (Sunday to
  // Wednesday), so that the demo never opens with every balance at zero.
  // the demo video's complaint: Ramesh Yadav says he came on Tuesday, the khata says absent
  const tue = [...days].reverse().find((d) => new Date(d + 'T12:00:00').getDay() === 2);
  const r1 = tue && db.attendance.find((a) => a.workerId === 'w1' && a.date === tue);
  if (r1) r1.status = 'absent';
  const lastSat = addDays(lastMonday, 5);
  const thisWeekDays = days.filter((d) => d >= weekStart(today)).length;
  if (lastSat < today && thisWeekDays >= 3) {
    for (const w of db.workers) {
      const due = balance(db, w, lastSat);
      if (due > 0) db.money.push({ id: id('m_'), workerId: w.id, date: lastSat, type: 'payment', amount: due, batchId: 'seed' });
    }
  }
  return db;
}

// Books: "demo" is the pre-filled khata; "k_<16 hex>" is one browser's own, empty at first.
const cache = new Map();
// khatas whose last write failed: memory may be ahead of Postgres
export const stale = new Set();
const refreshing = new Map();
export function refresh(book) {
  if (!usePg || !stale.has(book)) return Promise.resolve();
  // everyone waiting on this khata shares one read, and it runs in the write queue,
  // after every write already queued (so a confirmed save is never replaced by an older copy)
  if (!refreshing.has(book)) {
    refreshing.set(book, serial(async () => {
      if (!stale.has(book)) return;
      const { rows } = await q('select data from khatas where book = $1', [book]);
      if (rows[0]) cache.set(book, rows[0].data); else cache.delete(book);
      stale.delete(book);
    }).finally(() => refreshing.delete(book)));
  }
  return refreshing.get(book);
}
export const isKhata = (book) => /^k_[0-9a-f]{16}$/.test(book);
const fileOf = (book) => (isKhata(book) ? path.join(DATA_DIR, 'khata', `${book}.json`) : FILE);

export const emptyBook = (book) => ({ version: 1, book, workers: [], attendance: [], money: [], batches: [], disputes: [], messages: [], settings: { autoMessages: true } });

// With Postgres every khata is read into memory at start (one row each), so reads stay
// instant; every change is written to Postgres before the API answers.
export async function initStore() {
  if (!usePg) return;
  await connect();
  const { rows } = await q('select book, data from khatas');
  for (const r of rows) cache.set(r.book, r.data);
  if (rows.length) return;
  // First start on Postgres: bring in the khatas from the JSON files, if any.
  const files = [FILE, ...(fs.existsSync(path.join(DATA_DIR, 'khata')) ? fs.readdirSync(path.join(DATA_DIR, 'khata')).filter((f) => /^k_[0-9a-f]{16}\.json$/.test(f)).map((f) => path.join(DATA_DIR, 'khata', f)) : [])];
  let n = 0;
  for (const f of files) {
    if (!fs.existsSync(f)) continue;
    const db = JSON.parse(fs.readFileSync(f, 'utf8'));
    db.book = db.book || (f === FILE ? 'demo' : path.basename(f, '.json'));
    await save(db);
    n++;
  }
  if (n) console.log(`Moved ${n} khata file(s) into Postgres`);
}

export function load(book = 'demo') {
  if (cache.has(book)) return cache.get(book);
  if (usePg) {
    if (isKhata(book)) return emptyBook(book); // written only when something is saved
    // The demo is made in memory; it is written only if someone changes it,
    // so just opening or asking never adds sample data to the database.
    const db = seed();
    cache.set(book, db);
    return db;
  }
  let db;
  try {
    db = JSON.parse(fs.readFileSync(fileOf(book), 'utf8'));
  } catch (e) {
    if (isKhata(book)) {
      if (e.code !== 'ENOENT') throw e; // never replace a real khata we could not read
      return emptyBook(book); // written only when something is saved
    }
    db = seed(); // in memory only, written on the first change (see above)
  }
  cache.set(book, db);
  return db;
}

// Told after every save (realtime updates, see live.js).
let onSaved = () => {};
export const whenSaved = (fn) => { onSaved = fn; };

export function save(db) {
  const book = db.book || 'demo';
  db.book = book;
  cache.set(book, db);
  if (usePg) {
    // the latest copy is written at the moment the write runs
    return serial(() => q('insert into khatas (book, data, updated_at) values ($1, $2, now()) on conflict (book) do update set data = excluded.data, updated_at = now()', [book, JSON.stringify(cache.get(book))]))
      // this write sent the latest copy: Postgres and memory agree again
      .then((r) => { stale.delete(book); onSaved(book); return r; })
      // the change is only in memory: read the khata again from Postgres before it is used
      .catch((e) => { stale.add(book); throw e; });
  }
  const file = fileOf(book);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(db, null, 1));
  fs.renameSync(file + '.tmp', file);
  onSaved(book);
  return Promise.resolve();
}

// Does this khata exist (saved at least once)?
export const exists = (book) => cache.has(book) || (!usePg && fs.existsSync(fileOf(book)));

// Restores the demo khata only.
export async function reset(today) {
  const db = seed(today);
  await save(db);
  return db;
}
