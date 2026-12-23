// Realtime: every open screen of a khata is told when that khata changes (Server-Sent Events).
// The screen then fetches the new state itself, so a worker's link still sees only his own data.
const listeners = new Map(); // book -> Set of open responses

// Limits that a real crew never reaches: 80 screens per khata (40 workers on two phones),
// 3 per worker link, 30 per address and 2000 in all. Over a limit a new screen is refused;
// nobody already connected is ever pushed off.
const MAX_BOOK = 80, MAX_LINK = 3, MAX_IP = 30, MAX_IP_ALL = 200, MAX_ALL = 2000;
let total = 0;
const perIp = new Map();
const perLink = new Map();
export function subscribe(req, res) {
  const ip = req.ip || req.socket?.remoteAddress || '?';
  const set = listeners.get(req.book) || new Set();
  // the per-address limit is for anonymous screens only: a thekedar or a worker link sharing
  // one phone hotspot or carrier address is never refused because of it
  const anon = !req.account && !req.onlyWorker;
  if (total >= MAX_ALL || set.size >= MAX_BOOK || (anon && (perIp.get(ip) || 0) >= MAX_IP) || (perIp.get(ip) || 0) >= MAX_IP_ALL || (req.onlyWorker && (perLink.get(req.onlyWorker) || 0) >= MAX_LINK)) {
    return res.status(429).json({ error: 'too many open screens' });
  }
  res.set({ 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
  res.flushHeaders();
  res.write('retry: 3000\n\n');
  listeners.set(req.book, set);
  set.add(res);
  total++;
  perIp.set(ip, (perIp.get(ip) || 0) + 1);
  if (req.onlyWorker) perLink.set(req.onlyWorker, (perLink.get(req.onlyWorker) || 0) + 1);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000); // keeps proxies from closing it
  req.on('close', () => {
    clearInterval(ping);
    if (set.delete(res)) total--;
    perIp.set(ip, Math.max(0, (perIp.get(ip) || 1) - 1));
    if (!perIp.get(ip)) perIp.delete(ip);
    if (req.onlyWorker) { perLink.set(req.onlyWorker, Math.max(0, (perLink.get(req.onlyWorker) || 1) - 1)); if (!perLink.get(req.onlyWorker)) perLink.delete(req.onlyWorker); }
    if (!set.size) listeners.delete(req.book);
  });
}

// Called after a khata is saved. Several saves close together send one message.
const pending = new Map();
export function changed(book) {
  if (!listeners.has(book) || pending.has(book)) return;
  pending.set(book, setTimeout(() => {
    pending.delete(book);
    for (const res of listeners.get(book) || []) res.write(`event: change\ndata: ${Date.now()}\n\n`);
  }, 150));
}

// Changes may have been missed (the link to the other copies dropped): every screen looks again.
export const changedAll = () => { for (const book of listeners.keys()) changed(book); };

// The server is stopping: end every stream, so that the screens reconnect to another copy.
export function closeScreens() {
  for (const set of listeners.values()) for (const res of set) res.end();
}

export const screenCount = () => total;
export const openScreens = (book) => listeners.get(book)?.size || 0;
