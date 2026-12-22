// Pings the live app every few minutes so Render's free plan does not put it to sleep.
// Each ping also touches the database (/api/health?deep=1).
//
//   node scripts/keep-alive.mjs                       # https://hisaab-bolo.onrender.com, every 10 min
//   KEEPALIVE_URL=https://other.onrender.com node scripts/keep-alive.mjs
//   node scripts/keep-alive.mjs --once                # one ping, exit 1 if it failed
//
// It works only while the computer running it is on. For a ping that never stops,
// use a free monitor such as UptimeRobot or cron-job.org (see README).

const BASE = (process.env.KEEPALIVE_URL || 'https://hisaab-bolo.onrender.com').replace(/\/$/, '');
const EVERY_MIN = Number(process.env.KEEPALIVE_MINUTES || 10); // Render sleeps after 15 idle minutes
const URL = `${BASE}/api/health?deep=1`;

// Text from the server goes into the log: keep it on one line, without control characters.
const clean = (s) => String(s).replace(/[^\x20-\x7E]+/g, ' ').slice(0, 80);

async function ping() {
  const t0 = Date.now();
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      // waking a sleeping service can take about a minute
      const res = await fetch(URL, { signal: AbortSignal.timeout(90000) });
      const body = await res.text();
      const line = `${new Date().toLocaleString('en-IN')}  ${res.status}  ${((Date.now() - t0) / 1000).toFixed(1)}s  ${clean(body)}`;
      if (res.ok) { console.log(line); return true; }
      console.error(line);
    } catch (e) {
      console.error(`${new Date().toLocaleString('en-IN')}  attempt ${attempt} failed: ${clean(e.message)}`);
    }
    await new Promise((r) => setTimeout(r, 10000));
  }
  return false;
}

if (process.argv.includes('--once')) {
  process.exit((await ping()) ? 0 : 1);
}
console.log(`Pinging ${URL} every ${EVERY_MIN} minutes. Stop with Ctrl+C.`);
await ping();
setInterval(ping, EVERY_MIN * 60 * 1000);
