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

export const queuedCount = () => readQ().length;

export async function api(method, url, body, inBook = book) {
  const res = await fetch(url, {
    method,
    headers: { 'x-book': inBook, ...(body ? { 'content-type': 'application/json' } : {}) },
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
