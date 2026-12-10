import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { load, save, reset, id, isKhata, initStore, exists, whenSaved, stale, refresh } from './store.js';
import { subscribe, changed } from './live.js';
import { usePg, q } from './pg.js';
import { llmEnabled, llmParse } from './llm.js';
import { signup, login, logout, session, ownerOf, linkFor, link, initAuth } from './auth.js';

// Postgres (if DATABASE_URL is set) is ready before the first request.
await initStore();
await initAuth();
whenSaved(changed);
import { dailyMessage, workerReply, balance, todayISO, weekSummary, weekStart, attendanceOn, DISPUTE_KINDS } from '../src/lib/ledger.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(__dirname, '../dist');
const PORT = Number(process.env.PORT || 3000);

export const app = express();
app.disable('x-powered-by');
app.use((_req, res, next) => { res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin' }); next(); });
app.use(express.json({ limit: '200kb' }));
// Behind Render (or a proxy named in TRUST_PROXY) the client address comes from X-Forwarded-For.
// Reached directly (docker compose on :3000) that header is not trusted, so it cannot be faked.
const TRUST = process.env.TRUST_PROXY ?? (process.env.RENDER ? '1' : '');
app.set('trust proxy', /^\d+$/.test(TRUST) ? Number(TRUST) : TRUST === 'true' ? true : TRUST || false);

// Which khata a request works in:
//   a logged-in thekedar: his own khata (Authorization: Bearer <session>)
//   a worker's private link: only that worker, in that khata (x-worker-link)
//   otherwise x-book: the demo, or a browser's own khata that no account owns yet
const bearer = (req) => (req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
app.use('/api', (req, res, next) => {
  const acc = session(bearer(req));
  const wl = link(req.get('x-worker-link'));
  const b = String(req.get('x-book') || '');
  if (acc) { req.book = acc.book; req.account = acc; return next(); }
  if (req.get('x-worker-link')) {
    if (!wl) return bad(res, 'this link is not valid', 404);
    const wdb = load(wl.book);
    if (!wdb.workers.some((w) => w.id === wl.workerId && !w.inactive)) return bad(res, 'this link is not valid', 404);
    req.book = wl.book;
    req.onlyWorker = wl.workerId;
    return next();
  }
  if (bearer(req) && !req.path.startsWith('/auth/')) return bad(res, 'please log in again', 401);
  req.book = isKhata(b) ? b : 'demo';
  if (req.book !== 'demo' && ownerOf(req.book)) return bad(res, 'please log in', 401);
  next();
});

// After a failed Postgres write, read the khata again before using it (no half-saved money)
app.use('/api', async (req, res, next) => {
  if (!req.book || !stale.has(req.book)) return next();
  try { await refresh(req.book); next(); } catch { bad(res, 'database not reachable, try again', 503); }
});

// A worker's link can only read his own hisaab and talk to the thekedar.
const WORKER_ROUTES = new Set(['GET /api/state', 'GET /api/events', 'POST /api/messages', 'POST /api/disputes']);
app.use('/api', (req, res, next) => {
  if (!req.onlyWorker) return next();
  if (!WORKER_ROUTES.has(`${req.method} ${req.baseUrl}${req.path}`)) return bad(res, 'not allowed with a worker link', 403);
  if (req.method === 'POST') req.body = { ...(req.body || {}), workerId: req.onlyWorker };
  if (req.path === '/messages') { req.body.direction = req.body.direction === 'out' ? 'out' : 'in'; req.body.kind = req.body.direction === 'out' ? 'auto' : 'query'; }
  next();
});

// What a request may see. A worker's link sees only his own records.
const state = (db, req) => {
  const only = req?.onlyWorker;
  const mine = (x) => !only || x.workerId === only;
  return {
    workers: db.workers.filter((w) => !only || w.id === only),
    attendance: db.attendance.filter(mine),
    money: db.money.filter(mine),
    disputes: db.disputes.filter(mine),
    messages: db.messages.filter(mine).slice(-400),
    batches: only ? [] : db.batches.slice(-20).map(({ changes, ...b }) => b),
    settings: db.settings,
    ai: { enabled: llmEnabled() },
    storage: usePg ? 'postgres' : 'files',
    account: req?.account || null,
    workerLink: Boolean(only),
  };
};

const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
// Text kept safe for Postgres JSONB: no NUL, no lone surrogate, cut by whole characters (an emoji is never halved)
const clean = (v, n) => Array.from(String(v ?? '').replace(/\u0000/g, '').toWellFormed().replace(/\uFFFD/g, '')).slice(0, n).join('');
// A real calendar day (no 30 Feb), not after tomorrow (a phone's clock can be a day ahead).
const isDate = (d, daysAhead = 1.5) => {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const x = new Date(d + 'T12:00:00Z');
  if (Number.isNaN(x.getTime()) || x.toISOString().slice(0, 10) !== d) return false;
  return x.getTime() <= Date.now() + daysAhead * 24 * 3600 * 1000 && d >= '2000-01-01';
};
const MAX_MONEY = 10000000; // ₹1 crore: anything more is a mistake
const money = (n) => {
  if (typeof n !== 'number' && !(typeof n === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(n))) return 0; // true, [300], {} are not amounts
  const v = Math.round(Number(n) || 0);
  return Number.isFinite(v) ? Math.max(0, v) : Infinity;
};
const negative = (...xs) => xs.some((x) => typeof x === 'number' && x < 0);
const tooBig = (...xs) => xs.some((x) => money(x) > MAX_MONEY);

function pushMessage(db, workerId, direction, text, lang, extra = {}) {
  const m = { id: id('msg_'), workerId, direction, text, lang, at: new Date().toISOString(), ...extra };
  db.messages.push(m);
  return m;
}

// /api/health?deep=1 also asks the database, so a keep-alive ping keeps both awake.
app.get('/api/health', async (req, res) => {
  const out = { ok: true, storage: usePg ? 'postgres' : 'files' };
  if (req.query.deep && usePg) {
    try { await q('select 1'); out.db = 'ok'; } catch { return res.status(503).json({ ok: false, storage: 'postgres', db: 'not reachable' }); }
  }
  res.json(out);
});

const authReply = (res, out) => (out.error ? bad(res, out.error, out.code || 400) : res.json(out));
const signups = new Map(); // address -> times of recent signups
app.post('/api/auth/signup', async (req, res, next) => {
  const ip = req.ip || '?';
  if (['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip)) return next(); // this computer (tests, a local demo)
  const recent = (signups.get(ip) || []).filter((t) => Date.now() - t < 3600 * 1000);
  if (recent.length >= 5) return bad(res, 'too many new khatas from here, try later', 429);
  signups.set(ip, recent);
  res.on('finish', () => { if (res.statusCode === 200) signups.set(ip, [...(signups.get(ip) || []), Date.now()]); });
  next();
});
app.post('/api/auth/signup', async (req, res) => authReply(res, await signup({ ...req.body, claimBook: req.body?.claimBook, bookExists: (b) => exists(b) && load(b).workers.length > 0 })));
app.post('/api/auth/login', async (req, res) => authReply(res, await login(req.body || {})));
app.post('/api/auth/logout', async (req, res) => { await logout(bearer(req)); res.json({ ok: true }); });
app.get('/api/auth/me', (req, res) => (req.account ? res.json({ account: req.account }) : bad(res, 'not logged in', 401)));

// The thekedar sends this link to a worker on WhatsApp.
app.post('/api/workers/:id/link', async (req, res) => {
  const db = load(req.book);
  if (!db.workers.some((w) => w.id === req.params.id)) return bad(res, 'worker not found', 404);
  res.json({ token: await linkFor(req.book, req.params.id, { renew: req.body?.renew === true }) });
});

app.get('/api/state', (req, res) => res.json(state(load(req.book), req)));

// Realtime: open this and get an event whenever this khata changes.
app.get('/api/events', (req, res) => subscribe(req, res));

app.post('/api/workers', async (req, res) => {
  const db = load(req.book);
  const { name, nameHi = '', phone = '', rate, language = 'hi' } = req.body || {};
  if (!name || typeof name !== 'string' || !name.trim()) return bad(res, 'name required');
  const r = money(rate);
  if (r < 50 || r > 10000) return bad(res, 'daily rate must be between 50 and 10000');
  if (phone && (typeof phone !== 'string' || !/^[6-9]\d{9}$/.test(phone))) return bad(res, 'phone must be 10 digits starting with 6-9');
  if (typeof nameHi !== 'string') return bad(res, 'nameHi must be text');
  const again = db.workers.find((x) => x.name.toLowerCase() === clean(name.trim(), 60).toLowerCase() && x.rate === r && !x.inactive && Date.now() - new Date(x.createdAt).getTime() < 120000);
  if (again) return res.json({ worker: again, state: state(db, req), repeat: true }); // a retry after a timeout
  const w = { id: id('w_'), name: clean(name.trim(), 60), nameHi: clean(String(nameHi).trim(), 60), phone, rate: r, language: ['hi', 'bho', 'en'].includes(language) ? language : 'hi', createdAt: new Date().toISOString() };
  db.workers.push(w);
  await save(db);
  res.json({ worker: w, state: state(db, req) });
});

app.patch('/api/workers/:id', async (req, res) => {
  const db = load(req.book);
  const w = db.workers.find((x) => x.id === req.params.id);
  if (!w) return bad(res, 'worker not found', 404);
  const { name, nameHi, phone, rate, language, inactive } = req.body || {};
  if (name !== undefined) { if (typeof name !== 'string' || !name.trim()) return bad(res, 'name required'); w.name = clean(name.trim(), 60); }
  if (nameHi !== undefined) { if (typeof nameHi !== 'string') return bad(res, 'nameHi must be text'); w.nameHi = clean(nameHi.trim(), 60); }
  if (phone !== undefined) { if (phone && (typeof phone !== 'string' || !/^[6-9]\d{9}$/.test(phone))) return bad(res, 'phone must be 10 digits starting with 6-9'); w.phone = phone; }
  if (rate !== undefined) {
    const r = money(rate);
    if (r < 50 || r > 10000) return bad(res, 'daily rate must be between 50 and 10000');
    if (r !== w.rate) changeRate(db, w, r);
  }
  if (language && ['hi', 'bho', 'en'].includes(language)) w.language = language;
  if (inactive !== undefined) { if (typeof inactive !== 'boolean') return bad(res, 'inactive must be true or false'); w.inactive = inactive; }
  await save(db);
  res.json({ worker: w, state: state(db, req) });
});

// Save one confirmed voice entry: attendance for a date + any money given.
app.post('/api/batches', async (req, res) => {
  const out = await saveBatch(load(req.book), req.body || {}, req);
  if (out.error) return bad(res, out.error);
  res.json(out);
});

// A new rate must not change wages already earned: keep the old rate on old records.
function changeRate(db, w, rate, from = '9999-12-31') {
  for (const a of db.attendance) {
    if (a.workerId !== w.id) continue;
    if (a.date >= from) a.rate = rate;
    else a.rate = a.rate ?? w.rate;
  }
  w.rate = rate;
}

const otDays = (db, hours) => (hours / 8) * (db.settings.otRate || 2);

async function saveBatch(db, body, req) {
  const { date, transcript = '', items = [], kind = 'daily' } = body;
  const today = isDate(body.today) ? body.today : todayISO();
  if (!['daily', 'settle', 'voice', 'manual'].includes(kind) || typeof transcript !== 'string') return { error: 'bad entry' };
  // the same entry sent again (a retry after a timeout, the offline queue): already saved, say so
  const requestId = typeof body.requestId === 'string' && /^[\w-]{8,64}$/.test(body.requestId) ? body.requestId : null;
  const done = requestId && db.batches.find((b) => b.requestId === requestId);
  if (done) return { batch: { id: done.id, date: done.date, createdAt: done.createdAt }, state: state(db, req), repeat: true, ...(done.undone ? { undone: true } : {}) };
  if (!isDate(date)) return { error: 'date required (YYYY-MM-DD)' };
  if (!Array.isArray(items) || items.length === 0) return { error: 'nothing to save' };
  if (items.some((it) => it && typeof it === 'object' && tooBig(it.advance, it.payment, it.deduction))) return { error: 'amount too large' };
  if (items.some((it) => it && typeof it === 'object' && negative(it.advance, it.payment, it.deduction))) return { error: 'amount must not be negative' };
  const batch = { id: id('b_'), date, transcript: clean(transcript, 2000), kind, createdAt: new Date().toISOString(), changes: [], undone: false, ...(requestId ? { requestId } : {}) };
  const touched = new Map();
  for (const it of items) {
    if (!it || typeof it !== 'object') continue;
    const w = db.workers.find((x) => x.id === it.workerId);
    if (!w) continue;
    if (['full', 'half', 'absent', 'closed'].includes(it.status)) {
      const existing = db.attendance.find((a) => a.workerId === w.id && a.date === date);
      batch.changes.push({ type: 'attendance', workerId: w.id, prev: existing ? { ...existing, rate: existing.rate ?? w.rate } : null });
      if (existing) Object.assign(existing, { status: it.status, batchId: batch.id, editedAt: batch.createdAt });
      else db.attendance.push({ id: id('a_'), workerId: w.id, date, status: it.status, batchId: batch.id });
      const rec = attendanceOn(db, w.id, date);
      // "1 घंटा और ओवरटाइम": added to what was saved earlier that day
      const before = existing && it.otAdd === true ? Number(existing.otHours) || 0 : 0;
      const otHours = Math.min(16, before + Math.max(0, Number(it.otHours) || 0));
      // with "और", the day's earlier extra hazri stays; only the overtime part is recomputed
      const keptHazri = existing && it.otAdd === true ? Math.max(0, (Number(existing.extra) || 0) - otDays(db, Number(existing.otHours) || 0)) : 0;
      const extra = Math.min(2, Math.max(0, Number(it.extra) || 0) + keptHazri) + otDays(db, otHours);
      if (it.status === 'absent' || it.status === 'closed') { delete rec.extra; delete rec.otHours; }
      else if (extra > 0) Object.assign(rec, { extra, otHours });
    }
    for (const type of ['advance', 'payment', 'deduction']) {
      const amt = money(it[type]);
      if (amt > 0) {
        const m = { id: id('m_'), workerId: w.id, date, type, amount: amt, batchId: batch.id };
        db.money.push(m);
        batch.changes.push({ type: 'money', id: m.id });
      }
    }
    touched.set(w.id, it);
  }
  if (!batch.changes.length) return { error: 'nothing to save' };
  db.batches.push(batch);
  if (db.settings.autoMessages) {
    for (const [wid, it] of touched) {
      const w = db.workers.find((x) => x.id === wid);
      const msg = kind === 'settle' && it.payment
        ? workerReply(db, w, 'slip', today, { amount: it.payment })
        : dailyMessage(db, w, date, it, today);
      pushMessage(db, wid, 'out', msg.text, msg.lang, { batchId: batch.id, kind });
    }
  }
  await save(db);
  return { batch: { id: batch.id, date, createdAt: batch.createdAt }, state: state(db, req) };
}

// Undo the last save (within 24 hours). Old values come back exactly.
app.post('/api/undo', async (req, res) => {
  const db = load(req.book);
  const batch = [...db.batches].reverse().find((b) => !b.undone);
  if (!batch) return bad(res, 'nothing to undo', 404);
  if (Date.now() - new Date(batch.createdAt).getTime() > 24 * 3600 * 1000) return bad(res, 'last entry is older than 24 hours', 409);
  for (const ch of [...batch.changes].reverse()) {
    if (ch.type === 'money') db.money = db.money.filter((m) => m.id !== ch.id);
    if (ch.type === 'attendance') {
      const idx = db.attendance.findIndex((a) => a.workerId === ch.workerId && a.date === batch.date);
      // a complaint accepted after this save changed the day: keep that
      if (idx >= 0 && db.attendance[idx].disputeId && (db.attendance[idx].editedAt || '') > batch.createdAt) continue;
      if (idx >= 0) {
        // the restored day keeps the rate it was priced at
        if (ch.prev) db.attendance[idx] = { ...ch.prev, rate: ch.prev.rate ?? db.attendance[idx].rate };
        else db.attendance.splice(idx, 1);
      }
    }
  }
  db.messages = db.messages.filter((m) => m.batchId !== batch.id);
  batch.undone = true;
  batch.undoneAt = new Date().toISOString();
  await save(db);
  res.json({ undone: { id: batch.id, date: batch.date }, state: state(db, req) });
});

// Saturday settlement: pay each worker's full balance.
app.post('/api/settle', async (req, res) => {
  const db = load(req.book);
  const { workerIds = 'all', date = todayISO() } = req.body || {};
  if (!isDate(date)) return bad(res, 'bad date');
  if (workerIds !== 'all' && !(Array.isArray(workerIds) && workerIds.every((x) => typeof x === 'string'))) return bad(res, 'workerIds must be "all" or a list');
  const ids = workerIds === 'all' ? db.workers.map((w) => w.id) : [...new Set(workerIds)]; // one payment per person // also those who left but are owed money
  const items = [];
  for (const wid of ids) {
    const w = db.workers.find((x) => x.id === wid);
    if (!w) continue;
    const due = balance(db, w);
    if (due > 0) items.push({ workerId: w.id, payment: due });
  }
  if (!items.length) return bad(res, 'nothing due', 409);
  const out = await saveBatch(db, { date, items, kind: 'settle', today: date, transcript: req.body?.transcript || 'settlement' }, req);
  if (out.error) return bad(res, out.error);
  res.json(out);
});

app.post('/api/disputes', async (req, res) => {
  const db = load(req.book);
  const { workerId, date, claim = '', transcript = '', kind = 'attendance' } = req.body || {};
  const w = db.workers.find((x) => x.id === workerId);
  if (!w) return bad(res, 'worker not found', 404);
  // a leave is asked for a day still to come (up to a month ahead)
  if (!isDate(date, kind === 'leave' ? 32 : 1.5)) return bad(res, 'date required');
  if (!DISPUTE_KINDS.includes(kind)) return bad(res, 'unknown kind');
  if (tooBig(req.body.amount)) return bad(res, 'amount too large');
  if (kind !== 'injury' && db.disputes.filter((x) => x.workerId === workerId && x.status === 'open').length >= 10) return bad(res, 'too many open complaints', 429);
  if (kind === 'injury' && db.disputes.filter((x) => x.workerId === workerId && x.status === 'open' && x.kind === 'injury').length >= 3) return bad(res, 'too many open complaints', 429);
  const amount = money(req.body.amount);
  const hours = Math.min(16, Math.max(0, Number(req.body.hours) || 0));
  if (db.disputes.some((x) => x.status === 'open' && x.workerId === workerId && x.date === date && (x.kind || 'attendance') === kind && (x.amount || 0) === amount)) {
    return res.json({ skipped: 'alreadyOpen', state: state(db, req) });
  }
  const rec = attendanceOn(db, workerId, date);
  if ((kind === 'attendance' || kind === 'fullday') && rec?.status === 'full') return res.json({ skipped: 'alreadyFull', state: state(db, req) });
  if (kind === 'attendance' && rec?.status === 'half') return res.json({ skipped: 'isHalf', state: state(db, req) });
  const d = { id: id('d_'), workerId, date, kind, amount, hours, claim: clean(claim || transcript, 500), status: 'open', createdAt: new Date().toISOString() };
  db.disputes.push(d);
  await save(db);
  res.json({ dispute: d, state: state(db, req) });
});

app.post('/api/disputes/:id', async (req, res) => {
  const db = load(req.book);
  const d = db.disputes.find((x) => x.id === req.params.id);
  if (!d) return bad(res, 'dispute not found', 404);
  if (d.status !== 'open') return bad(res, 'already answered', 409);
  const accept = req.body?.action === 'accept';
  const today = isDate(req.body?.today) ? req.body.today : todayISO();
  if (tooBig(req.body?.amount)) return bad(res, 'amount too large');
  if (!['accept', 'reject'].includes(req.body?.action)) return bad(res, 'action must be accept or reject');
  const w = db.workers.find((x) => x.id === d.workerId);
  const kind = d.kind || 'attendance';
  const amount = money(req.body?.amount) || d.amount || 0;
  const hours = Math.min(16, Math.max(0, Number(req.body?.hours) || d.hours || 0));
  const half = kind === 'attendance' && req.body?.half === true;
  if (accept && ['advance', 'deduction', 'rate', 'advance_request', 'payment'].includes(kind) && !amount) return bad(res, 'amount required');
  if (accept && kind === 'rate' && (amount < 50 || amount > 10000)) return bad(res, 'daily rate must be between 50 and 10000');
  if (accept && kind === 'overtime' && !hours) return bad(res, 'hours required');
  d.status = accept ? 'accepted' : 'rejected';
  d.answeredAt = new Date().toISOString();
  // Accepting does the right correction for each kind of complaint.
  const setDay = (status) => {
    const existing = attendanceOn(db, d.workerId, d.date);
    if (existing) Object.assign(existing, { status, editedAt: d.answeredAt, disputeId: d.id });
    else db.attendance.push({ id: id('a_'), workerId: d.workerId, date: d.date, status, disputeId: d.id });
    return attendanceOn(db, d.workerId, d.date);
  };
  const addMoney = (type) => db.money.push({ id: id('m_'), workerId: w.id, date: today, type, amount, disputeId: d.id });
  if (accept) {
    if (kind === 'attendance' || kind === 'fullday') setDay(half ? 'half' : 'full');
    else if (kind === 'overtime') {
      const rec = attendanceOn(db, w.id, d.date);
      const day = rec && rec.status !== 'absent' && rec.status !== 'closed' ? rec : setDay('full');
      day.extra = (day.extra || 0) + otDays(db, hours);
      day.otHours = (day.otHours || 0) + hours;
      Object.assign(day, { editedAt: d.answeredAt, disputeId: d.id }); // an undo of an older entry keeps it
    } else if (['advance', 'deduction', 'payment'].includes(kind)) { if (amount) addMoney('credit'); }
    else if (kind === 'advance_request') addMoney('advance');
    else if (kind === 'rate') changeRate(db, w, amount, weekStart(today));
  }
  const msg = workerReply(db, w, accept ? 'disputeOk' : 'disputeNo', today, { date: d.date, kind, amount, hours, half });
  pushMessage(db, w.id, 'out', msg.text, msg.lang, { kind: 'dispute' });
  await save(db);
  res.json({ dispute: d, state: state(db, req) });
});

// Log a worker's voice question and the app's spoken answer (the simulated WhatsApp thread).
app.post('/api/messages', async (req, res) => {
  const db = load(req.book);
  const { workerId, direction = 'in', text = '', lang = 'hi', kind = 'query' } = req.body || {};
  if (!db.workers.find((x) => x.id === workerId)) return bad(res, 'worker not found', 404);
  if (typeof text !== 'string' || !text.trim()) return bad(res, 'empty message');
  if (!['hi', 'bho', 'en'].includes(lang) || !['query', 'auto', 'reply', 'dispute', 'daily', 'settle'].includes(kind)) return bad(res, 'bad message');
  // a link cannot flood the thread: 200 messages a day per worker
  const day = new Date().toISOString().slice(0, 10);
  if (req.onlyWorker && direction === 'out') {
    const lastOfHis = [...db.messages].reverse().find((m) => m.workerId === workerId);
    if (!lastOfHis || lastOfHis.direction !== 'in') return bad(res, 'a reply needs a question first', 429);
  }
  // a link may add at most 400 messages a day (its own questions and the app's replies together)
  if (req.onlyWorker && db.messages.filter((m) => m.workerId === workerId && (m.direction === 'in' || m.kind === 'auto') && m.at.startsWith(day)).length >= 400) return bad(res, 'too many messages today', 429);
  const m = pushMessage(db, workerId, direction === 'out' ? 'out' : 'in', clean(text, 1000), lang, { kind });
  await save(db);
  res.json({ message: m, state: state(db, req) });
});

app.post('/api/settings', async (req, res) => {
  const db = load(req.book);
  if (typeof req.body?.autoMessages === 'boolean') db.settings.autoMessages = req.body.autoMessages;
  if ([1, 2].includes(req.body?.otRate)) db.settings.otRate = req.body.otRate;
  await save(db);
  res.json({ state: state(db, req) });
});

app.post('/api/reset', async (req, res) => {
  if (req.book !== 'demo') return bad(res, 'only the demo khata can be reset');
  const db = await reset(isDate(req.body?.today) ? req.body.today : todayISO());
  res.json({ state: state(db, req) });
});

app.post('/api/parse', async (req, res) => {
  if (!llmEnabled()) return res.status(501).json({ error: 'key not set' });
  try {
    const db = load(req.book);
    const out = await llmParse(String(req.body?.text || ''), db.workers.filter((w) => !w.inactive));
    res.json(out);
  } catch (e) {
    res.status(e.status || 502).json({ error: e.message });
  }
});

app.get('/api/workers/:id/week', (req, res) => {
  const db = load(req.book);
  const w = db.workers.find((x) => x.id === req.params.id);
  if (!w) return bad(res, 'worker not found', 404);
  res.json(weekSummary(db, w, isDate(req.query.date) ? req.query.date : todayISO()));
});

// Frontend
app.use('/api', (_req, res) => bad(res, 'not found', 404)); // an unknown API route is JSON, not an HTML page

if (fs.existsSync(DIST)) {
  app.use(express.static(DIST, { index: false, maxAge: '1h' }));
  app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(DIST, 'index.html')));
} else {
  app.get('/', (_req, res) => res.type('html').send('<h1>Hisaab Bolo API is running</h1><p>Run <code>npm run build</code> to build the app UI.</p>'));
}

app.use((err, _req, res, _next) => {
  // bad JSON, a body too large: the sender's mistake, not a server error
  if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: err.status === 413 ? 'too large' : 'bad request' });
  console.error(err);
  res.status(500).json({ error: 'server error' });
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  app.listen(PORT, '0.0.0.0', () => {
    // no khata is created at start: the demo is made only if someone opens it
    console.log(`Hisaab Bolo running on http://localhost:${PORT}  (AI parser: ${llmEnabled() ? 'on' : 'key not set, using built-in parser'})`);
  });
}
