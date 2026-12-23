// Postgres, used when DATABASE_URL is set. Without it the app keeps its JSON files.
// Each thekedar's khata is one row (JSONB); accounts, sessions and worker links are tables.
// Several copies of the app may share one database (Kubernetes replicas), so nothing here
// is remembered between requests: Postgres is the only place that knows the truth.
import pg from 'pg';
import crypto from 'node:crypto';

const URL = process.env.DATABASE_URL || '';
export const usePg = Boolean(URL);

let pool = null;

const SCHEMA = `
create table if not exists khatas (
  book text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
create table if not exists accounts (
  phone text primary key,
  name text not null,
  salt text not null,
  pin_hash text not null,
  book text not null unique,
  fails int not null default 0,
  locked_until bigint not null default 0,
  created_at timestamptz not null default now()
);
create table if not exists sessions (
  token_hash text primary key,
  phone text not null references accounts(phone) on delete cascade,
  expires_at bigint not null
);
create table if not exists worker_links (
  token text primary key,
  book text not null,
  worker_id text not null,
  created_at timestamptz not null default now(),
  unique (book, worker_id)
);`;

// The database may still be starting (docker compose): try for about 30 seconds.
export async function connect() {
  if (!usePg || pool) return;
  // a stuck database answers with an error, it never hangs every later write
  pool = new pg.Pool({ connectionString: URL, max: 5, connectionTimeoutMillis: 5000, query_timeout: 10000, statement_timeout: 10000 });
  // An idle connection can drop (database restarted). Log it; the pool makes a new one.
  // Without this handler the whole app would crash.
  pool.on('error', (e) => console.error(`Postgres connection dropped: ${e.message}`));
  for (let i = 0; ; i++) {
    try { await pool.query('select 1'); break; } catch (e) {
      if (i >= 30) throw new Error(`cannot reach Postgres: ${e.message}`);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  // Copies starting at the same moment take turns: "create table if not exists" run twice at
  // once fails in Postgres.
  await tx(async (c) => {
    await c.query("select pg_advisory_xact_lock(hashtextextended('schema', 0))");
    await c.query(SCHEMA);
  });
}

export const q = (text, params) => pool.query(text, params);
export const poolStats = () => (pool ? { busy: pool.totalCount - pool.idleCount, idle: pool.idleCount, waiting: pool.waitingCount } : {});

// A transaction on its own connection. A connection that failed is thrown away, not reused.
export async function begin() {
  const c = await pool.connect();
  let broken = null;
  const onError = (e) => { broken = e; }; // without a listener a dropped connection ends the app
  c.on('error', onError);
  const end = async (sql) => {
    try { await c.query(sql); } catch (e) { broken = e; throw e; } finally { c.off('error', onError); c.release(broken || undefined); }
  };
  try {
    await c.query('begin');
    // a copy that hangs in the middle gives its locks back after 10 seconds
    await c.query("select set_config('idle_in_transaction_session_timeout', '10000', true)");
  } catch (e) { c.off('error', onError); c.release(e); throw e; }
  return { query: (text, params) => c.query(text, params), commit: () => end('commit'), rollback: () => end('rollback').catch(() => {}) };
}

export async function tx(fn) {
  const c = await begin();
  let out;
  try { out = await fn(c); } catch (e) { await c.rollback(); throw e; }
  await c.commit();
  return out;
}

// Messages between the copies (LISTEN/NOTIFY): "this khata changed".
const CHANNEL = 'khata_changed';
const ME = crypto.randomBytes(6).toString('hex');
export const announce = (c, book) => c.query('select pg_notify($1, $2)', [CHANNEL, `${ME}:${book}`]);

let listener = null;
let closing = false;
// onBook: another copy saved this khata. onGap: messages may have been missed while disconnected.
export async function listen(onBook, onGap, wait = 1000, first = true) {
  if (!usePg || closing) return;
  const c = new pg.Client({ connectionString: URL, keepAlive: true, connectionTimeoutMillis: 5000 });
  let over = false;
  const again = (why) => {
    if (over) return;
    over = true;
    if (listener === c) listener = null;
    c.end().catch(() => {});
    if (closing) return;
    console.error(`Realtime connection dropped: ${why}`);
    setTimeout(() => listen(onBook, onGap, Math.min(wait * 2, 30000), false), wait).unref();
  };
  c.on('error', (e) => again(e.message));
  c.on('end', () => again('closed'));
  c.on('notification', (m) => {
    const [from, book] = String(m.payload).split(':');
    if (from !== ME) onBook(book);
  });
  try {
    await c.connect();
    await c.query(`listen ${CHANNEL}`);
    if (over || closing) return void c.end().catch(() => {});
    listener = c;
    wait = 1000;
    if (!first) onGap();
  } catch (e) { again(e.message); }
}

export async function close() {
  closing = true;
  const [c, p] = [listener, pool];
  listener = pool = null;
  await Promise.all([c?.end().catch(() => {}), p?.end()]);
}
