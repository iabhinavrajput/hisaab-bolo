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
reset('2026-11-28'); // fixed "today", so the seed never depends on the real date

const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
const call = async (method, url, body) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json() };
};
test.after(() => server.close());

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
  assert.ok(fs.existsSync(path.join(process.env.DATA_DIR, 'khata', `${a}.json`)));
  assert.ok(!fs.existsSync(path.join(process.env.DATA_DIR, 'khata', `${b}.json`)));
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
  for (const kind of ['leave', 'injury', 'general', 'payment']) {
    const r = await claim({ kind });
    assert.equal(r.status, 200, kind);
    assert.ok(r.json.state.messages.at(-1).text.length > 10, kind);
  }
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
