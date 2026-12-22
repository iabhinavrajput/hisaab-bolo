// Where the khatas are kept: Postgres when DATABASE_URL is set, otherwise JSON files
// (one copy of the app only; they survive restarts through the Docker volume at /app/data).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { usePg, connect, q, begin, tx, announce } from './pg.js';
import { addDays, weekStart, todayISO, balance } from '../src/lib/ledger.js';

const DATA_DIR = process.env.DATA_DIR || path.resolve('data');
const FILE = path.join(DATA_DIR, 'db.json');

export const id = (p = '') => p + crypto.randomBytes(5).toString('hex');

const SEED_WORKERS = [
  { name: 'Ramesh Yadav', nameHi: 'रमेश यादव', rate: 550, language: 'hi', phone: '9876500011' },
  { name: 'Ramesh Kumar', nameHi: 'रमेश कुमार', rate: 500, language: 'hi', phone: '9876500012' },
  { name: 'Suresh Pal', nameHi: 'सुरेश पाल', rate: 550, language: 'hi', phone: '9876500013' },
  { name: 'Pappu', nameHi: 'पप्पू', rate: 450, language: 'hi', phone: '9876500014' },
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
const cache = new Map(); // JSON files only
export const isKhata = (book) => /^k_[0-9a-f]{16}$/.test(book);
const fileOf = (book) => (isKhata(book) ? path.join(DATA_DIR, 'khata', `${book}.json`) : FILE);

export const emptyBook = (book) => ({ version: 1, book, workers: [], attendance: [], money: [], batches: [], disputes: [], messages: [], settings: { autoMessages: true } });

// With Postgres each request reads its khata fresh and keeps it here until it is answered.
// A request that changes the khata first takes that khata's lock, so two copies of the app
// (or two requests in one copy) never save over each other.
const request = new AsyncLocalStorage(); // { book, db, tx }
const LOCK = 'select pg_advisory_xact_lock(hashtextextended($1, 0))';
const UPSERT = 'insert into khatas (book, data, updated_at) values ($1, $2, now()) on conflict (book) do update set data = excluded.data, updated_at = now()';

// Requests of one khata wait here first, so a busy khata uses one connection, not all of them.
const queues = new Map();
async function turn(book) {
  const before = queues.get(book);
  let done;
  const mine = new Promise((r) => { done = r; });
  queues.set(book, mine);
  await before;
  return () => { if (queues.get(book) === mine) queues.delete(book); done(); };
}

const read = async (c, book) => (await c.query('select data from khatas where book = $1', [book])).rows[0]?.data || fresh(book);

// Opens a khata for one request and runs next() inside it. `res` tells when the request is over.
export async function open(book, { write = false }, res, next) {
  if (!usePg) return next();
  if (!write) return request.run({ book, db: await read({ query: q }, book), tx: null }, next);
  const leave = await turn(book);
  const ctx = { book, db: null, tx: null };
  try {
    ctx.tx = await begin();
    await ctx.tx.query(LOCK, [book]);
    ctx.db = await read(ctx.tx, book); // after the lock: sees the last save of every copy
  } catch (e) {
    await ctx.tx?.rollback();
    leave();
    throw e;
  }
  ctx.leave = leave;
  // answered without saving (a rejected request), or the phone went away before the save
  const over = () => { if (ctx.tx) { const t = ctx.tx; ctx.tx = null; t.rollback().then(leave); } };
  res.on('close', over);
  if (res.destroyed) over();
  return request.run(ctx, next);
}

export async function initStore() {
  if (!usePg) return;
  await connect();
  if ((await q('select 1 from khatas limit 1')).rows.length) return;
  // First start on Postgres: bring in the khatas from the JSON files, if any.
  const files = [FILE, ...(fs.existsSync(path.join(DATA_DIR, 'khata')) ? fs.readdirSync(path.join(DATA_DIR, 'khata')).filter((f) => /^k_[0-9a-f]{16}\.json$/.test(f)).map((f) => path.join(DATA_DIR, 'khata', f)) : [])];
  let n = 0;
  for (const f of files) {
    if (!fs.existsSync(f)) continue;
    const db = JSON.parse(fs.readFileSync(f, 'utf8'));
    db.book = db.book || (f === FILE ? 'demo' : path.basename(f, '.json'));
    // never over a khata that another copy has already brought in
    n += (await q('insert into khatas (book, data) values ($1, $2) on conflict (book) do nothing', [db.book, JSON.stringify(db)])).rowCount;
  }
  if (n) console.log(`Moved ${n} khata file(s) into Postgres`);
}

// A khata nobody has saved yet. The demo is made in memory and written only if someone
// changes it, so just opening or asking never adds sample data to the database.
let demo = null; // the same sample for the whole day, not new ids on every look
function fresh(book) {
  if (isKhata(book)) return emptyBook(book);
  const day = todayISO();
  if (demo?.day !== day) demo = { day, db: seed(day) };
  return structuredClone(demo.db);
}

export function load(book = 'demo') {
  if (usePg) {
    const ctx = request.getStore();
    if (ctx?.book !== book) throw new Error(`khata ${book} is not open in this request`);
    return ctx.db;
  }
  if (cache.has(book)) return cache.get(book);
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

export async function save(db) {
  const book = db.book || 'demo';
  db.book = book;
  if (usePg) {
    const ctx = request.getStore();
    const write = async (c) => { await c.query(UPSERT, [book, JSON.stringify(db)]); await announce(c, book); };
    if (!ctx) await tx(async (c) => { await c.query(LOCK, [book]); await write(c); }); // outside a request
    else {
      const t = ctx.tx;
      if (!t || ctx.book !== book) throw new Error(`khata ${book} is not open for writing`);
      ctx.tx = null; // from here the save finishes even if the phone goes away
      try {
        try { await write(t); } catch (e) { await t.rollback(); throw e; }
        await t.commit();
      } finally { ctx.leave(); }
    }
    onSaved(book);
    return;
  }
  cache.set(book, db);
  const file = fileOf(book);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(db, null, 1));
  fs.renameSync(file + '.tmp', file);
  onSaved(book);
}

// Has this khata been started (at least one worker saved)?
export async function started(book) {
  if (usePg) return (await q("select 1 from khatas where book = $1 and jsonb_array_length(data->'workers') > 0", [book])).rows.length > 0;
  return (cache.has(book) || fs.existsSync(fileOf(book))) && load(book).workers.length > 0;
}

// Restores the demo khata only.
export async function reset(today) {
  const db = seed(today);
  await save(db);
  return db;
}
