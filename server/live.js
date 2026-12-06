// Realtime: every open screen of a khata is told when that khata changes (Server-Sent Events).
// The screen then fetches the new state itself, so a worker's link still sees only his own data.
const listeners = new Map(); // book -> Set of open responses

export function subscribe(req, res) {
  res.set({ 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
  res.flushHeaders();
  res.write('retry: 3000\n\n');
  const set = listeners.get(req.book) || new Set();
  listeners.set(req.book, set);
  set.add(res);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000); // keeps proxies from closing it
  req.on('close', () => {
    clearInterval(ping);
    set.delete(res);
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

export const openScreens = (book) => listeners.get(book)?.size || 0;
