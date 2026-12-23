// Numbers for Prometheus: how many requests, how fast, how many failed. They are served on a
// port of their own (METRICS_PORT), never on the app's public port, and only if that is set.
// Labels are route patterns ("/api/workers/:id"), never a khata, a name or a phone number.
import http from 'node:http';
import client from 'prom-client';
import { poolStats } from './pg.js';
import { screenCount } from './live.js';

export const register = new client.Registry();
client.collectDefaultMetrics({ register }); // memory, CPU, event loop

const seconds = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'Time from receiving a request to the end of its answer',
  labelNames: ['method', 'route', 'code'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.2, 0.3, 0.5, 1, 2.5, 5, 10], // 0.3 is the response time goal
  registers: [register],
});

register.registerMetric(new client.Gauge({
  name: 'hisaab_open_screens',
  help: 'Screens connected for realtime changes',
  registers: [],
  collect() { this.set(screenCount()); },
}));

register.registerMetric(new client.Gauge({
  name: 'hisaab_db_connections',
  help: 'Postgres connections of this copy; "waiting" are requests without one',
  labelNames: ['state'],
  registers: [],
  collect() { for (const [state, n] of Object.entries(poolStats())) this.set({ state }, n); },
}));

// The pattern a request matched. Unknown addresses share one label: otherwise anyone could fill
// Prometheus's memory by asking for a million different ones.
function routeOf(req) {
  const p = req.route?.path;
  if (typeof p === 'string') return p;
  return /^\/api(\/|\?|$)/.test(req.originalUrl) ? '/api/other' : 'page';
}

export function observe(req, res, next) {
  const start = process.hrtime.bigint();
  res.on('close', () => {
    const route = routeOf(req);
    if (route === '/api/events') return; // stays open for hours: counted as an open screen instead
    // 499: the visitor left before the answer was complete
    const code = res.writableFinished ? res.statusCode : 499;
    seconds.observe({ method: req.method, route, code }, Number(process.hrtime.bigint() - start) / 1e9);
  });
  next();
}

export function serveMetrics(port) {
  const server = http.createServer(async (req, res) => {
    if (req.method !== 'GET' || req.url !== '/metrics') return res.writeHead(404).end();
    try {
      const text = await register.metrics();
      res.writeHead(200, { 'content-type': register.contentType }).end(text);
    } catch (e) {
      console.error(`Metrics failed: ${e.message}`);
      res.writeHead(500).end();
    }
  });
  return server.listen(port, '0.0.0.0').unref(); // never keeps a stopping app alive
}
