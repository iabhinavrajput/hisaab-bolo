// API client with an offline queue: a daily entry spoken without internet is
// kept on the phone and sent when the connection comes back.
const QKEY = 'hb_offline_queue';

const readQ = () => { try { return JSON.parse(localStorage.getItem(QKEY) || '[]'); } catch { return []; } };
const writeQ = (q) => { try { localStorage.setItem(QKEY, JSON.stringify(q)); } catch { /* storage may be blocked */ } };

// The khata in use, sent with every request: 'demo' or this browser's own.
let book = 'demo';
export const setBook = (b) => { book = b; };

const KKEY = 'hb_khata';
let ownId = null;
export function ownKhata() {
  try { ownId = ownId || localStorage.getItem(KKEY); } catch { /* storage may be blocked */ }
  if (!ownId) {
    ownId = 'k_' + [...crypto.getRandomValues(new Uint8Array(8))].map((x) => x.toString(16).padStart(2, '0')).join('');
    try { localStorage.setItem(KKEY, ownId); } catch { /* lasts until the tab closes */ }
  }
  return ownId;
}

// A logged-in thekedar's session, and a worker's private link, both kept on the phone.
const AKEY = 'hb_auth';
let auth = null;
try { auth = localStorage.getItem(AKEY); } catch { /* storage may be blocked */ }
export const getAuth = () => auth;
export function setAuth(t) {
  auth = t || null;
  try { if (auth) localStorage.setItem(AKEY, auth); else localStorage.removeItem(AKEY); } catch { /* ignore */ }
}
let workerLink = null;
export const setWorkerLink = (t) => { workerLink = t; };

export const queuedCount = () => readQ().length;

const headersFor = (inBook, body) => ({
  'x-book': inBook,
  // a worker's link never carries the thekedar's login, even on the same phone
  ...(auth && inBook !== 'demo' && !workerLink ? { authorization: `Bearer ${auth}` } : {}),
  ...(workerLink ? { 'x-worker-link': workerLink } : {}),
  ...(body ? { 'content-type': 'application/json' } : {}),
});

// Realtime: calls onChange whenever this khata changes on any phone. Reconnects by itself.
// Returns a function that closes it.
export function liveUpdates(onChange, onStatus = () => {}) {
  const ctrl = new AbortController();
  const inBook = book;
  let wait = 1000;
  (async () => {
    while (!ctrl.signal.aborted) {
      try {
        const res = await fetch('/api/events', { headers: headersFor(inBook), signal: ctrl.signal });
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        onStatus(true);
        wait = 1000;
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let buf = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += value;
          const parts = buf.split('\n\n');
          buf = parts.pop();
          if (parts.some((p) => p.includes('event: change'))) onChange();
        }
      } catch { /* offline or server restarting */ }
      if (ctrl.signal.aborted) break;
      onStatus(false);
      await new Promise((r) => setTimeout(r, wait));
      wait = Math.min(wait * 2, 15000);
    }
  })();
  return () => ctrl.abort();
}

export async function api(method, url, body, inBook = book) {
  const res = await fetch(url, {
    method,
    headers: headersFor(inBook, body),
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

// Save an entry; if the network is down, queue it instead of losing it.
export async function saveBatch(body) {
  try {
    return await api('POST', '/api/batches', body);
  } catch (e) {
    if (e instanceof TypeError || !navigator.onLine) {
      writeQ([...readQ(), { body, book, at: Date.now() }]);
      return { queued: true };
    }
    throw e;
  }
}

export async function flushQueue() {
  const q = readQ();
  if (!q.length) return null;
  let last = null;
  const left = [];
  for (const item of q) {
    const to = item.book || 'demo';
    try { const r = await api('POST', '/api/batches', item.body, to); if (to === book) last = r; } catch (e) { if (e instanceof TypeError) left.push(item); }
  }
  writeQ(left);
  return last;
}
