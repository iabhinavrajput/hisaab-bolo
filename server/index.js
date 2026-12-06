import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { load, save, reset, id, isKhata, initStore, exists, whenSaved } from './store.js';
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
app.use(express.json({ limit: '200kb' }));
app.set('trust proxy', 1); // behind Render or another proxy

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
    req.book = wl.book;
    req.onlyWorker = wl.workerId;
    return next();
  }
  if (bearer(req) && !req.path.startsWith('/auth/')) return bad(res, 'please log in again', 401);
  req.book = isKhata(b) ? b : 'demo';
  if (req.book !== 'demo' && ownerOf(req.book)) return bad(res, 'please log in', 401);
  next();
});

// A worker's link can only read his own hisaab and talk to the thekedar.
const WORKER_ROUTES = new Set(['GET /api/state', 'GET /api/events', 'POST /api/messages', 'POST /api/disputes']);
app.use('/api', (req, res, next) => {
  if (!req.onlyWorker) return next();
  if (!WORKER_ROUTES.has(`${req.method} ${req.baseUrl}${req.path}`)) return bad(res, 'not allowed with a worker link', 403);
  if (req.method === 'POST') req.body = { ...(req.body || {}), workerId: req.onlyWorker };
  if (req.path === '/messages') req.body.direction = req.body.direction === 'out' ? 'out' : 'in';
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
const isDate = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
const money = (n) => Math.max(0, Math.round(Number(n) || 0));

function pushMessage(db, workerId, direction, text, lang, extra = {}) {
  const m = { id: id('msg_'), workerId, direction, text, lang, at: new Date().toISOString(), ...extra };
  db.messages.push(m);
  return m;
}

// /api/health?deep=1 also asks the database, so a keep-alive ping keeps both awake.
app.get('/api/health', async (req, res) => {
  const out = { ok: true, storage: usePg ? 'postgres' : 'files' };
  if (req.query.deep && usePg) {
    try { await q('select 1'); out.db = 'ok'; } catch (e) { return res.status(503).json({ ok: false, storage: 'postgres', db: e.message }); }
  }
  res.json(out);
});

const authReply = (res, out) => (out.error ? bad(res, out.error, out.code || 400) : res.json(out));
app.post('/api/auth/signup', async (req, res) => authReply(res, await signup({ ...req.body, claimBook: req.body?.claimBook, bookExists: (b) => exists(b) && load(b).workers.length > 0 })));
app.post('/api/auth/login', async (req, res) => authReply(res, await login(req.body || {})));
app.post('/api/auth/logout', async (req, res) => { await logout(bearer(req)); res.json({ ok: true }); });
app.get('/api/auth/me', (req, res) => (req.account ? res.json({ account: req.account }) : bad(res, 'not logged in', 401)));

// The thekedar sends this link to a worker on WhatsApp.
app.post('/api/workers/:id/link', async (req, res) => {
  const db = load(req.book);
  if (!db.workers.some((w) => w.id === req.params.id)) return bad(res, 'worker not found', 404);
  res.json({ token: await linkFor(req.book, req.params.id) });
});

app.get('/api/state', (req, res) => res.json(state(load(req.book), req)));

// TEMPORARY: where does the internet think this server is? (to debug the Gemini
// "User location is not supported" error on Render). Shows country, city and network
// from two lookup services; never the IP address itself. Remove after use.
app.get('/api/debug/where', async (_req, res) => {
  const look = async (url, pick) => {
    try { const r = await fetch(url, { signal: AbortSignal.timeout(8000) }); return pick(await r.json()); } catch (e) { return { error: e.message }; }
  };
  res.json({
    ipinfo: await look('https://ipinfo.io/json', (j) => ({ country: j.country, region: j.region, city: j.city, network: j.org })),
    ipapi: await look('https://ipapi.co/json/', (j) => ({ country: j.country_code, region: j.region, city: j.city, network: j.org })),
  });
});

// Realtime: open this and get an event whenever this khata changes.
app.get('/api/events', (req, res) => subscribe(req, res));

app.post('/api/workers', async (req, res) => {
  const db = load(req.book);
  const { name, nameHi = '', phone = '', rate, language = 'hi' } = req.body || {};
  if (!name || typeof name !== 'string' || !name.trim()) return bad(res, 'name required');
  const r = money(rate);
  if (r < 50 || r > 10000) return bad(res, 'daily rate must be between 50 and 10000');
  if (phone && !/^\d{10}$/.test(phone)) return bad(res, 'phone must be 10 digits');
  const w = { id: id('w_'), name: name.trim().slice(0, 60), nameHi: String(nameHi).trim().slice(0, 60), phone, rate: r, language: ['hi', 'bho', 'en'].includes(language) ? language : 'hi', createdAt: new Date().toISOString() };
  db.workers.push(w);
  await save(db);
  res.json({ worker: w, state: state(db, req) });
});

app.patch('/api/workers/:id', async (req, res) => {
  const db = load(req.book);
  const w = db.workers.find((x) => x.id === req.params.id);
  if (!w) return bad(res, 'worker not found', 404);
  const { name, nameHi, phone, rate, language, inactive } = req.body || {};
  if (name) w.name = String(name).slice(0, 60);
  if (nameHi !== undefined) w.nameHi = String(nameHi).slice(0, 60);
  if (phone !== undefined) { if (phone && !/^\d{10}$/.test(phone)) return bad(res, 'phone must be 10 digits'); w.phone = phone; }
  if (rate !== undefined) {
    const r = money(rate);
    if (r < 50 || r > 10000) return bad(res, 'daily rate must be between 50 and 10000');
    if (r !== w.rate) changeRate(db, w, r);
  }
  if (language && ['hi', 'bho', 'en'].includes(language)) w.language = language;
  if (inactive !== undefined) w.inactive = Boolean(inactive);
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
  const { date, transcript = '', items = [], today = todayISO(), kind = 'daily' } = body;
  if (!isDate(date)) return { error: 'date required (YYYY-MM-DD)' };
  if (!Array.isArray(items) || items.length === 0) return { error: 'nothing to save' };
  const batch = { id: id('b_'), date, transcript: String(transcript).slice(0, 2000), kind, createdAt: new Date().toISOString(), changes: [], undone: false };
  const touched = new Map();
  for (const it of items) {
    const w = db.workers.find((x) => x.id === it.workerId);
    if (!w) continue;
    if (['full', 'half', 'absent', 'closed'].includes(it.status)) {
      const existing = db.attendance.find((a) => a.workerId === w.id && a.date === date);
      batch.changes.push({ type: 'attendance', workerId: w.id, prev: existing ? { ...existing } : null });
      if (existing) Object.assign(existing, { status: it.status, batchId: batch.id, editedAt: batch.createdAt });
      else db.attendance.push({ id: id('a_'), workerId: w.id, date, status: it.status, batchId: batch.id });
      const rec = attendanceOn(db, w.id, date);
      const otHours = Math.min(16, Math.max(0, Number(it.otHours) || 0));
      const extra = Math.min(2, Math.max(0, Number(it.extra) || 0)) + otDays(db, otHours);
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
      if (idx >= 0) {
        if (ch.prev) db.attendance[idx] = ch.prev;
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
  const ids = workerIds === 'all' ? db.workers.map((w) => w.id) : workerIds; // also those who left but are owed money
  const items = [];
  for (const wid of ids) {
    const w = db.workers.find((x) => x.id === wid);
    if (!w) continue;
    const due = balance(db, w);
    if (due > 0) items.push({ workerId: w.id, payment: due });
  }
  if (!items.length) return bad(res, 'nothing due', 409);
  const out = await saveBatch(db, { date, items, kind: 'settle', today: date, transcript: req.body.transcript || 'settlement' }, req);
  if (out.error) return bad(res, out.error);
  res.json(out);
});

app.post('/api/disputes', async (req, res) => {
  const db = load(req.book);
  const { workerId, date, claim = '', transcript = '', kind = 'attendance' } = req.body || {};
  const w = db.workers.find((x) => x.id === workerId);
  if (!w) return bad(res, 'worker not found', 404);
  if (!isDate(date)) return bad(res, 'date required');
  if (!DISPUTE_KINDS.includes(kind)) return bad(res, 'unknown kind');
  const amount = money(req.body.amount);
  const hours = Math.min(16, Math.max(0, Number(req.body.hours) || 0));
  if (db.disputes.some((x) => x.status === 'open' && x.workerId === workerId && x.date === date && (x.kind || 'attendance') === kind && (x.amount || 0) === amount)) {
    return res.json({ skipped: 'alreadyOpen', state: state(db, req) });
  }
  const rec = attendanceOn(db, workerId, date);
  if ((kind === 'attendance' || kind === 'fullday') && rec?.status === 'full') return res.json({ skipped: 'alreadyFull', state: state(db, req) });
  if (kind === 'attendance' && rec?.status === 'half') return res.json({ skipped: 'isHalf', state: state(db, req) });
  const d = { id: id('d_'), workerId, date, kind, amount, hours, claim: String(claim || transcript).slice(0, 500), status: 'open', createdAt: new Date().toISOString() };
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
  const today = req.body?.today || todayISO();
  const w = db.workers.find((x) => x.id === d.workerId);
  const kind = d.kind || 'attendance';
  const amount = money(req.body?.amount) || d.amount || 0;
  const hours = Math.min(16, Math.max(0, Number(req.body?.hours) || d.hours || 0));
  const half = kind === 'attendance' && req.body?.half === true;
  if (accept && ['advance', 'deduction', 'rate', 'advance_request'].includes(kind) && !amount) return bad(res, 'amount required');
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
  if (!String(text).trim()) return bad(res, 'empty message');
  const m = pushMessage(db, workerId, direction === 'out' ? 'out' : 'in', String(text).slice(0, 1000), lang, { kind });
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
if (fs.existsSync(DIST)) {
  app.use(express.static(DIST, { index: false, maxAge: '1h' }));
  app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(DIST, 'index.html')));
} else {
  app.get('/', (_req, res) => res.type('html').send('<h1>Hisaab Bolo API is running</h1><p>Run <code>npm run build</code> to build the app UI.</p>'));
}

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: 'server error' });
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  app.listen(PORT, '0.0.0.0', () => {
    // no khata is created at start: the demo is made only if someone opens it
    console.log(`Hisaab Bolo running on http://localhost:${PORT}  (AI parser: ${llmEnabled() ? 'on' : 'key not set, using built-in parser'})`);
  });
}
