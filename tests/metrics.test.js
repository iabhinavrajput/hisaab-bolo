import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-metrics-'));
const { app } = await import('../server/index.js');
const { serveMetrics, register } = await import('../server/metrics.js');

const ready = (s) => new Promise((r) => (s.listening ? r() : s.once('listening', r)));
const server = app.listen(0);
const metrics = serveMetrics(0);
await Promise.all([ready(server), ready(metrics)]);
const base = `http://127.0.0.1:${server.address().port}`;
const metricsUrl = `http://127.0.0.1:${metrics.address().port}`;
test.after(async () => { server.close(); server.closeAllConnections(); metrics.close(); metrics.closeAllConnections(); await (await import('../server/pg.js')).close(); });

const read = async () => (await fetch(`${metricsUrl}/metrics`)).text();
// The answer reaches us a moment before the server counts it.
async function until(check) {
  let text;
  for (let i = 0; i < 50; i++) { text = await read(); if (check(text)) return text; await new Promise((r) => setTimeout(r, 20)); }
  assert.fail(`not found in:\n${text.split('\n').filter((l) => l.startsWith('http_request_duration_seconds_count')).join('\n')}`);
}
const counted = (method, route, code) => (text) => text.includes(`http_request_duration_seconds_count{method="${method}",route="${route}",code="${code}"}`);

test('counts requests with their route and answer', async () => {
  await fetch(`${base}/api/state`);
  await fetch(`${base}/api/workers`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  await until(counted('GET', '/api/state', 200));
  await until(counted('POST', '/api/workers', 400));
});

test('no khata, id or unknown address becomes a label', async () => {
  const book = 'k_secretkhata12345678';
  await fetch(`${base}/api/state?phone=9876543210`, { headers: { 'x-book': book } });
  await fetch(`${base}/api/nothing-9876543210`);
  await fetch(`${base}/api/workers/w-9876543210/link`, { method: 'POST' });
  await fetch(`${base}/some/page-9876543210`);
  await until(counted('GET', '/api/other', 404));
  const text = await until((t) => t.includes('route="page"'));
  assert.doesNotMatch(text, /9876543210|secretkhata/);
});

test('an open realtime screen is a gauge, not a slow request', async () => {
  const req = http.get(`${base}/api/events`);
  const res = await new Promise((r) => req.on('response', r));
  await until((t) => /^hisaab_open_screens 1$/m.test(t));
  res.destroy();
  const text = await until((t) => /^hisaab_open_screens 0$/m.test(t));
  assert.doesNotMatch(text, /route="\/api\/events"/);
});

test('database connections are reported when there is a database', async () => {
  await fetch(`${base}/api/state`);
  const text = await read();
  assert.equal(/^hisaab_db_connections\{state="waiting"\} 0$/m.test(text), Boolean(process.env.DATABASE_URL));
});

test('the public port never shows the numbers', async () => {
  assert.doesNotMatch(await (await fetch(`${base}/metrics`)).text(), /http_request_duration_seconds/);
  assert.equal((await fetch(`${metricsUrl}/`)).status, 404);
  assert.equal((await fetch(`${metricsUrl}/metrics`, { method: 'POST' })).status, 404);
});

test('a failure while collecting is an error, not a crash', async (t) => {
  t.mock.method(console, 'error', () => {});
  t.mock.method(register, 'metrics', async () => { throw new Error('test'); });
  assert.equal((await fetch(`${metricsUrl}/metrics`)).status, 500);
});
