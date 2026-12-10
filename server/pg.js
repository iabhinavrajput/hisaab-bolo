// Postgres, used when DATABASE_URL is set. Without it the app keeps its JSON files.
// Each thekedar's khata is one row (JSONB); accounts, sessions and worker links are tables.
import pg from 'pg';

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
  await pool.query(SCHEMA);
}

export const q = (text, params) => pool.query(text, params);

// Writes run one after another, so an older write can never land after a newer one.
let chain = Promise.resolve();
export function serial(fn) {
  const run = chain.then(fn);
  chain = run.catch(() => {});
  return run;
}

export async function close() { if (pool) { await pool.end(); pool = null; } }
