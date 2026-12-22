// Two copies of the app on one Postgres, as they run on Kubernetes.
// Whatever one copy saves, the other must know, and nothing may be lost.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

const skip = process.env.DATABASE_URL ? false : 'needs Postgres (DATABASE_URL)';
const SERVER = new URL('../server/index.js', import.meta.url).pathname;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const newBook = () => 'k_' + crypto.randomBytes(8).toString('hex');
const newPhone = () => '9' + String(crypto.randomInt(1e9)).padStart(9, '0');

const freePort = async () => {
  const s = net.createServer().listen(0, '127.0.0.1');
  await once(s, 'listening');
  const { port } = s.address();
  s.close();
  await once(s, 'close');
  return port;
};

const running = new Set();
async function start() {
  const port = await freePort();
  const child = spawn(process.execPath, [SERVER], {
    env: { ...process.env, PORT: String(port), DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'hb-rep-')), OPENAI_API_KEY: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  running.add(child);
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    if (child.exitCode !== null || i > 100) throw new Error(`server did not start: ${log}`);
    try { if ((await fetch(base + '/api/health')).ok) break; } catch { /* not listening yet */ }
    await wait(100);
  }
  const send = async (method, url, body, headers = {}) => {
    const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json() };
  };
  return { child, base, send, log: () => log };
}

// Opens the realtime stream and collects what arrives.
async function listen(copy, headers) {
  const ctrl = new AbortController();
  const res = await fetch(copy.base + '/api/events', { headers, signal: ctrl.signal });
  const out = { status: res.status, text: '', ended: false, close: () => ctrl.abort() };
  (async () => {
    try { for await (const c of res.body.pipeThrough(new TextDecoderStream())) out.text += c; out.ended = true; } catch { /* closed by the test */ }
  })();
  return out;
}

let A, B;
// both at the same moment, as a new Deployment does
test.before(async () => { if (!skip) [A, B] = await Promise.all([start(), start()]); });
test.after(() => { for (const c of running) c.kill('SIGKILL'); });

test('replicas: what one copy saves, the other shows', { skip }, async () => {
  const h = { 'x-book': newBook() };
  await A.send('POST', '/api/workers', { name: 'Mohan', rate: 500 }, h);
  assert.deepEqual((await B.send('GET', '/api/state', null, h)).json.workers.map((w) => w.name), ['Mohan']);
});

test('replicas: 20 saves at the same time through both copies, none is lost', { skip }, async () => {
  const h = { 'x-book': newBook() };
  const out = await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 2 ? A : B).send('POST', '/api/workers', { name: `Worker ${i}`, rate: 500 }, h)));
  assert.ok(out.every((r) => r.status === 200));
  for (const copy of [A, B]) assert.equal((await copy.send('GET', '/api/state', null, h)).json.workers.length, 20);
});

test('replicas: the same payment sent to both copies is saved once', { skip }, async () => {
  const h = { 'x-book': newBook() };
  const w = (await A.send('POST', '/api/workers', { name: 'Mohan', rate: 500 }, h)).json.worker;
  const entry = { date: '2026-12-05', today: '2026-12-05', requestId: 'retry-0001', items: [{ workerId: w.id, advance: 300 }] };
  const out = await Promise.all([A, B, A, B].map((c) => c.send('POST', '/api/batches', entry, h)));
  assert.ok(out.every((r) => r.status === 200)); // the retries are told "already saved"
  assert.equal((await A.send('GET', '/api/state', null, h)).json.money.length, 1);
});

test('replicas: a rejected change leaves nothing behind and frees the khata', { skip }, async () => {
  const h = { 'x-book': newBook() };
  const w = (await A.send('POST', '/api/workers', { name: 'Mohan', rate: 500 }, h)).json.worker;
  assert.equal((await A.send('PATCH', `/api/workers/${w.id}`, { name: 'Changed', rate: 1 }, h)).status, 400);
  assert.equal((await B.send('PATCH', `/api/workers/${w.id}`, { rate: 600 }, h)).status, 200);
  const [now] = (await A.send('GET', '/api/state', null, h)).json.workers;
  assert.deepEqual([now.name, now.rate], ['Mohan', 600]);
});

test('replicas: log in on one copy, use the other; log out on one, out on both', { skip }, async () => {
  const phone = newPhone();
  const up = await A.send('POST', '/api/auth/signup', { name: 'Raju', phone, pin: '4321' });
  assert.equal(up.status, 200);
  const me = { authorization: `Bearer ${up.json.token}` };
  assert.equal((await B.send('GET', '/api/auth/me', null, me)).status, 200);
  assert.equal((await B.send('POST', '/api/auth/login', { phone, pin: '4321' })).status, 200);
  // an owned khata stays closed to someone who only knows its id
  assert.equal((await B.send('GET', '/api/state', null, { 'x-book': up.json.account.book })).status, 401);
  await B.send('POST', '/api/auth/logout', null, me);
  assert.equal((await A.send('GET', '/api/state', null, me)).status, 401);
});

test('replicas: one phone signing up on both copies gets one account', { skip }, async () => {
  const body = { name: 'Raju', phone: newPhone(), pin: '4321' };
  const out = await Promise.all([A, B].map((c) => c.send('POST', '/api/auth/signup', body)));
  assert.deepEqual(out.map((r) => r.status).sort(), [200, 409]);
});

test('replicas: wrong PINs are counted across both copies', { skip }, async () => {
  const phone = newPhone();
  await A.send('POST', '/api/auth/signup', { name: 'Raju', phone, pin: '4321' });
  const out = await Promise.all([A, B, A, B, A, B, A, B].map((c) => c.send('POST', '/api/auth/login', { phone, pin: '0000' })));
  assert.equal(out.filter((r) => r.status === 401).length, 4); // the fifth locks it
  for (const copy of [A, B]) assert.equal((await copy.send('POST', '/api/auth/login', { phone, pin: '4321' })).status, 429);
});

test('replicas: a worker link opens on both copies, and a renewed one closes the old', { skip }, async () => {
  const h = { 'x-book': newBook() };
  const w = (await A.send('POST', '/api/workers', { name: 'Mohan', rate: 500 }, h)).json.worker;
  const [one, two] = await Promise.all([A, B].map((c) => c.send('POST', `/api/workers/${w.id}/link`, null, h)));
  assert.equal(one.json.token, two.json.token);
  assert.equal((await B.send('GET', '/api/state', null, { 'x-worker-link': one.json.token })).status, 200);
  const next = (await B.send('POST', `/api/workers/${w.id}/link`, { renew: true }, h)).json.token;
  assert.equal((await A.send('GET', '/api/state', null, { 'x-worker-link': one.json.token })).status, 404);
  assert.equal((await A.send('GET', '/api/state', null, { 'x-worker-link': next })).status, 200);
});

test('replicas: a screen open on one copy hears a change made on the other', { skip }, async () => {
  const h = { 'x-book': newBook() };
  const other = await listen(B, { 'x-book': newBook() });
  const screen = await listen(B, h);
  await A.send('POST', '/api/workers', { name: 'Mohan', rate: 500 }, h);
  await wait(600);
  assert.ok(screen.text.includes('event: change'));
  assert.ok(!other.text.includes('event: change'));
  screen.close();
  other.close();
});

test('SIGTERM: open screens are closed and the server exits cleanly', async () => {
  const copy = await start();
  const screen = await listen(copy, { 'x-book': newBook() });
  assert.equal(screen.status, 200);
  const t = Date.now();
  copy.child.kill('SIGTERM');
  const [code, signal] = await once(copy.child, 'exit');
  assert.deepEqual([code, signal], [0, null], copy.log());
  assert.ok(Date.now() - t < 5000);
  await wait(50);
  assert.equal(screen.ended, true);
});
