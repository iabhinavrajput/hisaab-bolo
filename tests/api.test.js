import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-'));
delete process.env.OPENAI_API_KEY;
const { app } = await import('../server/index.js');
const { balance } = await import('../src/lib/ledger.js');
const { reset } = await import('../server/store.js');
await reset('2026-11-28'); // fixed "today", so the seed never depends on the real date

const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
const call = async (method, url, body) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json() };
};
test.after(async () => { server.close(); await (await import('../server/pg.js')).close(); });

test('health: deep check reports storage', async () => {
  const { json } = await call('GET', '/api/health?deep=1');
  assert.equal(json.ok, true);
  assert.equal(json.storage, process.env.DATABASE_URL ? 'postgres' : 'files');
  if (process.env.DATABASE_URL) assert.equal(json.db, 'ok');
});

test('starts with seeded workers and no AI key', async () => {
  const { json } = await call('GET', '/api/state');
  assert.equal(json.workers.length, 8);
  assert.equal(json.ai.enabled, false);
  const p = await call('POST', '/api/parse', { text: 'Ramesh aaya' });
  assert.equal(p.status, 501);
  assert.equal(p.json.error, 'key not set');
});

test('save, message, undo', async () => {
  const date = '2026-11-28';
  const { json } = await call('POST', '/api/batches', {
    date, today: date, transcript: 'test',
    items: [{ workerId: 'w3', status: 'half' }, { workerId: 'w4', status: 'full', advance: 500 }],
  });
  const att = json.state.attendance.filter((a) => a.date === date);
  assert.equal(att.length, 2);
  assert.ok(json.state.money.some((m) => m.workerId === 'w4' && m.amount === 500 && m.date === date));
  assert.ok(json.state.messages.some((m) => m.workerId === 'w4' && m.text.includes('₹500')));
  const u = await call('POST', '/api/undo');
  assert.equal(u.status, 200);
  assert.equal(u.json.state.attendance.filter((a) => a.date === date).length, 0);
  assert.ok(!u.json.state.money.some((m) => m.date === date));
});

test('dispute accepted adds a full day', async () => {
  const st = (await call('GET', '/api/state')).json;
  const gone = st.attendance.find((a) => a.status === 'absent');
  const before = balance(st, st.workers.find((w) => w.id === gone.workerId));
  const d = await call('POST', '/api/disputes', { workerId: gone.workerId, date: gone.date, claim: 'main aaya tha' });
  assert.equal((await call('POST', '/api/disputes', { workerId: gone.workerId, date: gone.date, claim: 'phir se' })).json.skipped, 'alreadyOpen');
  const r = await call('POST', `/api/disputes/${d.json.dispute.id}`, { action: 'accept' });
  assert.equal(r.json.dispute.status, 'accepted');
  assert.equal(r.json.state.attendance.find((a) => a.workerId === gone.workerId && a.date === gone.date).status, 'full');
  const w = r.json.state.workers.find((x) => x.id === gone.workerId);
  assert.equal(balance(r.json.state, w), before + w.rate);
  assert.equal((await call('POST', '/api/disputes', { workerId: gone.workerId, date: gone.date })).json.skipped, 'alreadyFull');
});

test('settle pays everyone to zero', async () => {
  const r = await call('POST', '/api/settle', { workerIds: 'all', date: '2026-11-28' });
  assert.equal(r.status, 200);
  const db = r.json.state;
  for (const w of db.workers) assert.ok(balance(db, w) <= 0, w.name);
});

test('validates input', async () => {
  assert.equal((await call('POST', '/api/workers', { name: 'X', rate: 5 })).status, 400);
  assert.equal((await call('POST', '/api/batches', { date: 'bad', items: [] })).status, 400);
  const ok = await call('POST', '/api/workers', { name: 'Gopal', rate: 500, phone: '9876543210' });
  assert.equal(ok.status, 200);
});

test('own khata starts empty and is separate from the demo', async () => {
  const req = async (book, method, url, body) => (await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-book': book }, body: body ? JSON.stringify(body) : undefined }));
  const a = 'k_00000000000000aa';
  const b = 'k_00000000000000bb';
  assert.equal((await (await req(a, 'GET', '/api/state')).json()).workers.length, 0);
  const demoBefore = (await (await req('demo', 'GET', '/api/state')).json()).workers.length;
  const w = (await (await req(a, 'POST', '/api/workers', { name: 'Mohan', rate: 500 })).json()).worker;
  const s = await (await req(a, 'POST', '/api/batches', { date: '2026-11-28', today: '2026-11-28', items: [{ workerId: w.id, status: 'full' }] })).json();
  assert.equal(s.state.attendance.length, 1);
  assert.equal((await (await req(b, 'GET', '/api/state')).json()).workers.length, 0);
  assert.equal((await (await req('demo', 'GET', '/api/state')).json()).workers.length, demoBefore);
  assert.equal((await req(a, 'POST', '/api/reset', {})).status, 400);
  if (!process.env.DATABASE_URL) {
    assert.ok(fs.existsSync(path.join(process.env.DATA_DIR, 'khata', `${a}.json`)));
    assert.ok(!fs.existsSync(path.join(process.env.DATA_DIR, 'khata', `${b}.json`)));
  } else {
    const { q } = await import('../server/pg.js');
    assert.equal((await q('select count(*)::int n from khatas where book = $1', [a])).rows[0].n, 1);
    assert.equal((await q('select count(*)::int n from khatas where book = $1', [b])).rows[0].n, 0);
  }
  // a strange book name can never become a file path: it is just the demo
  assert.equal((await (await req('../../etc/passwd', 'GET', '/api/state')).json()).workers.length, demoBefore);
});


test('every kind of complaint makes the right correction', async () => {
  const book = 'k_00000000000000cc';
  const req = async (method, url, body) => {
    const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-book': book }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json() };
  };
  const today = '2026-11-28';
  const w = (await req('POST', '/api/workers', { name: 'Mohan', rate: 400 })).json.worker;
  const bal = async () => { const st = (await req('GET', '/api/state')).json; return balance(st, st.workers[0]); };
  const enter = (item, date = today) => req('POST', '/api/batches', { date, today, items: [{ workerId: w.id, ...item }] });
  const claim = async (body, answer) => {
    const d = await req('POST', '/api/disputes', { workerId: w.id, date: today, claim: 'x', ...body });
    return d.json.skipped ? d : req('POST', `/api/disputes/${d.json.dispute.id}`, { action: 'accept', today, ...answer });
  };
  await enter({ status: 'full', otHours: 2 });
  assert.equal(await bal(), 400 + 200); // 2 hours at double rate
  await enter({ deduction: 100, advance: 200 });
  assert.equal(await bal(), 300);
  await claim({ kind: 'deduction', amount: 100 });
  assert.equal(await bal(), 400);
  await claim({ kind: 'advance', amount: 200 });
  assert.equal(await bal(), 600);
  assert.equal((await claim({ kind: 'advance', amount: 0 })).status, 400); // never guess an amount
  await claim({ kind: 'overtime', hours: 1 });
  assert.equal(await bal(), 700);
  await claim({ kind: 'advance_request', amount: 300 });
  assert.equal(await bal(), 400);
  await enter({ status: 'half' }, '2026-11-27');
  assert.equal(await bal(), 600);
  assert.equal((await claim({ kind: 'attendance', date: '2026-11-27' })).json.skipped, 'isHalf');
  await claim({ kind: 'fullday', date: '2026-11-27' });
  assert.equal(await bal(), 800);
  await enter({ status: 'absent' }, '2026-11-26');
  await claim({ kind: 'attendance', date: '2026-11-26' }, { half: true });
  assert.equal(await bal(), 1000);
  for (const kind of ['leave', 'injury', 'general']) {
    const r = await claim({ kind });
    assert.equal(r.status, 200, kind);
    assert.ok(r.json.state.messages.at(-1).text.length > 10, kind);
  }
  // "पैसे नहीं मिले" with no amount: accepting needs the amount, never a silent "मान ली"
  assert.equal((await claim({ kind: 'payment' })).status, 400);
  assert.equal(await bal(), 1000);
  const no = await claim({ kind: 'rate', amount: 900 }, { action: 'reject' });
  assert.equal(no.json.state.workers[0].rate, 400);
  assert.equal(await bal(), 1000);
  assert.equal((await req('POST', '/api/disputes', { workerId: w.id, date: today, kind: 'nonsense' })).status, 400);
});

test('a new rate never changes wages already earned', async () => {
  const book = 'k_00000000000000dd';
  const req = async (method, url, body) => (await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-book': book }, body: body ? JSON.stringify(body) : undefined })).json();
  const w = (await req('POST', '/api/workers', { name: 'Mohan', rate: 400 })).worker;
  const day = (date) => req('POST', '/api/batches', { date, today: date, items: [{ workerId: w.id, status: 'full' }] });
  await day('2026-11-20');
  let s = (await req('PATCH', `/api/workers/${w.id}`, { rate: 600 })).state;
  assert.equal(balance(s, s.workers[0]), 400);
  s = (await day('2026-11-28')).state;
  assert.equal(balance(s, s.workers[0]), 1000);
  // a rate complaint accepted applies from this week (Monday 23 Nov) only
  const d = (await req('POST', '/api/disputes', { workerId: w.id, date: '2026-11-28', kind: 'rate', amount: 700 })).dispute;
  s = (await req('POST', `/api/disputes/${d.id}`, { action: 'accept', today: '2026-11-28' })).state;
  assert.equal(balance(s, s.workers[0]), 400 + 700);
});

test('work closed: nobody is absent, undo brings it back', async () => {
  const items = ['w1', 'w2'].map((workerId) => ({ workerId, status: 'closed' }));
  const r = await call('POST', '/api/batches', { date: '2026-11-29', today: '2026-11-29', items });
  assert.ok(r.json.state.attendance.filter((a) => a.date === '2026-11-29').every((a) => a.status === 'closed'));
  const u = await call('POST', '/api/undo');
  assert.equal(u.json.state.attendance.filter((a) => a.date === '2026-11-29').length, 0);
});

test('demo has balances to show on every day of the week', async () => {
  const { seed } = await import('../server/store.js');
  for (let d = 23; d <= 30; d++) {
    const db = seed(`2026-11-${d}`);
    assert.ok(db.workers.every((w) => balance(db, w) > 0), `2026-11-${d}`);
  }
});

test('a worker who left is still paid', async () => {
  const h = { 'content-type': 'application/json', 'x-book': 'k_00000000000000ee' };
  const req = async (method, url, body) => (await fetch(base + url, { method, headers: h, body: JSON.stringify(body) })).json();
  const w = (await req('POST', '/api/workers', { name: 'Mohan', rate: 400 })).worker;
  await req('POST', '/api/batches', { date: '2026-11-28', today: '2026-11-28', items: [{ workerId: w.id, status: 'full' }] });
  await req('PATCH', `/api/workers/${w.id}`, { inactive: true });
  const s = (await req('POST', '/api/settle', { workerIds: 'all', date: '2026-11-28' })).state;
  assert.equal(balance(s, s.workers[0]), 0);
});

test('thekedar login: own khata, PIN lockout, worker link sees only himself', async () => {
  const send = async (method, url, body, headers = {}) => {
    const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json() };
  };
  // a khata started before signing up is kept
  const old = 'k_00000000000000ff';
  await send('POST', '/api/workers', { name: 'Mohan', rate: 500 }, { 'x-book': old });
  const up = await send('POST', '/api/auth/signup', { name: 'Raju', phone: '9876500099', pin: '4321', claimBook: old });
  assert.equal(up.status, 200);
  assert.equal(up.json.account.book, old);
  assert.equal((await send('POST', '/api/auth/signup', { name: 'X', phone: '9876500099', pin: '1111' })).status, 409);
  assert.equal((await send('POST', '/api/auth/signup', { name: 'X', phone: '12345', pin: '1111' })).status, 400);
  const me = { authorization: `Bearer ${up.json.token}` };
  const st = await send('GET', '/api/state', null, me);
  assert.equal(st.json.workers[0].name, 'Mohan');
  assert.equal(st.json.account.name, 'Raju');
  // once owned, the khata no longer opens by its id alone
  assert.equal((await send('GET', '/api/state', null, { 'x-book': old })).status, 401);
  // a second worker, and a link for the first
  const w2 = (await send('POST', '/api/workers', { name: 'Sohan', rate: 450 }, me)).json.worker;
  await send('POST', '/api/batches', { date: '2026-12-05', today: '2026-12-05', items: [{ workerId: st.json.workers[0].id, status: 'full' }, { workerId: w2.id, status: 'full', advance: 200 }] }, me);
  const link = (await send('POST', `/api/workers/${st.json.workers[0].id}/link`, null, me)).json.token;
  assert.equal((await send('POST', `/api/workers/${st.json.workers[0].id}/link`, null, me)).json.token, link); // same link every time
  const wl = { 'x-worker-link': link };
  const ws = (await send('GET', '/api/state', null, wl)).json;
  assert.deepEqual(ws.workers.map((w) => w.name), ['Mohan']);
  assert.ok(ws.attendance.every((a) => a.workerId === st.json.workers[0].id) && ws.money.length === 0 && ws.batches.length === 0);
  assert.equal(ws.account, null);
  // the link can complain only as himself, and can change nothing else
  const d = await send('POST', '/api/disputes', { workerId: w2.id, date: '2026-12-04', kind: 'attendance', claim: 'aaya tha' }, wl);
  assert.equal(d.json.dispute.workerId, st.json.workers[0].id);
  for (const [m, u, b] of [['POST', '/api/batches', { date: '2026-12-05', items: [{ workerId: w2.id, status: 'absent' }] }], ['POST', '/api/settle', {}], ['POST', `/api/disputes/${d.json.dispute.id}`, { action: 'accept' }], ['PATCH', `/api/workers/${w2.id}`, { rate: 50 }], ['POST', '/api/undo'], ['POST', '/api/reset']]) {
    assert.equal((await send(m, u, b, wl)).status, 403, u);
  }
  assert.equal((await send('GET', '/api/state', null, { 'x-worker-link': 'f'.repeat(24) })).status, 404);
  // wrong PIN five times locks the account for a while, even with the right PIN
  for (let i = 0; i < 4; i++) assert.equal((await send('POST', '/api/auth/login', { phone: '9876500099', pin: '0000' })).status, 401);
  assert.equal((await send('POST', '/api/auth/login', { phone: '9876500099', pin: '0000' })).status, 429);
  assert.equal((await send('POST', '/api/auth/login', { phone: '9876500099', pin: '4321' })).status, 429);
  // logging out ends the session
  await send('POST', '/api/auth/logout', null, me);
  assert.equal((await send('GET', '/api/state', null, me)).status, 401);
  // the PIN is never stored as it is
  const raw = process.env.DATABASE_URL
    ? JSON.stringify((await (await import('../server/pg.js')).q('select a.*, s.* from accounts a left join sessions s using (phone)')).rows)
    : fs.readFileSync(path.join(process.env.DATA_DIR, 'accounts.json'), 'utf8');
  assert.ok(!raw.includes('"4321"') && !raw.includes(up.json.token));
});

test('realtime: open screens hear about changes, a worker link only for his khata', async () => {
  const listen = async (headers) => {
    const ctrl = new AbortController();
    const res = await fetch(base + '/api/events', { headers, signal: ctrl.signal });
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    const got = [];
    (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; got.push(value); } } catch { /* closed */ } })();
    return { status: res.status, got, close: () => ctrl.abort() };
  };
  const h = (b) => ({ 'content-type': 'application/json', 'x-book': b });
  const A = 'k_000000000000a1a1', B = 'k_000000000000b2b2';
  const w = (await (await fetch(base + '/api/workers', { method: 'POST', headers: h(A), body: JSON.stringify({ name: 'Mohan', rate: 500 }) })).json()).worker;
  const onA = await listen(h(A));
  const onB = await listen(h(B));
  assert.equal(onA.status, 200);
  await fetch(base + '/api/batches', { method: 'POST', headers: h(A), body: JSON.stringify({ date: '2026-12-05', items: [{ workerId: w.id, status: 'full' }] }) });
  await new Promise((r) => setTimeout(r, 400));
  assert.ok(onA.got.join('').includes('event: change'), 'A hears its own khata');
  assert.ok(!onB.got.join('').includes('event: change'), 'B hears nothing');
  const tok = (await (await fetch(base + `/api/workers/${w.id}/link`, { method: 'POST', headers: h(A) })).json()).token;
  const onW = await listen({ 'x-worker-link': tok });
  assert.equal(onW.status, 200);
  await fetch(base + '/api/messages', { method: 'POST', headers: h(A), body: JSON.stringify({ workerId: w.id, direction: 'out', text: 'hello' }) });
  await new Promise((r) => setTimeout(r, 400));
  assert.ok(onW.got.join('').includes('event: change'), 'the worker hears it');
  for (const l of [onA, onB, onW]) l.close();
});

test('reading the demo never writes sample data', async () => {
  const fresh = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-demo-'));
  const { execFileSync } = await import('node:child_process');
  // a separate process with an empty data folder: ask the demo, then look for files
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    process.env.DATA_DIR = ${JSON.stringify(fresh)};
    const { app } = await import(${JSON.stringify(new URL('../server/index.js', import.meta.url).href)});
    const s = app.listen(0);
    const b = 'http://127.0.0.1:' + s.address().port;
    await fetch(b + '/api/state');
    await fetch(b + '/api/parse', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"text":"x"}' });
    s.close();
  `], { env: { ...process.env, DATABASE_URL: '', OPENAI_API_KEY: '' } });
  assert.deepEqual(fs.readdirSync(fresh), []);
});

test('AI ears: no key means "key not set", and the state says it cannot hear', async () => {
  const { json } = await call('GET', '/api/state');
  assert.equal(json.ai.hear, false);
  const r = await fetch(base + '/api/hear', { method: 'POST', headers: { 'content-type': 'audio/wav', 'x-book': 'demo' }, body: new Uint8Array(8000) });
  assert.equal(r.status, 501);
});
