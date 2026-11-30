// База данных OrderFlow.
// На хостинге (Vercel) — Postgres по DATABASE_URL (например, Neon).
// На своём компьютере без DATABASE_URL — встроенный PGlite (Postgres в одном процессе), файлы в папке data/pglite.
import path from 'node:path';
import fs from 'node:fs';

export const SCHEMA = `
create table if not exists users (
  login text primary key, role text not null, salt text not null, hash text not null,
  worker_id text, disabled boolean not null default false, profile jsonb not null default '{}'::jsonb,
  rt text not null, created_at timestamptz not null default now());
create table if not exists sessions (token_hash text primary key, login text not null, exp bigint not null, media text);
create index if not exists sessions_media on sessions(media);
create table if not exists login_fails (ip text not null, at bigint not null);
create index if not exists login_fails_ip on login_fails(ip);
create table if not exists workers (id text primary key, num int not null, doc jsonb not null);
create table if not exists orders (id text primary key, number int not null unique, doc jsonb not null, created_at timestamptz not null default now());
create table if not exists files (id text primary key, mime text not null, data bytea, url text, created_at timestamptz not null default now());
create table if not exists chats (id text primary key, type text not null, key text unique, title text not null default '',
  members jsonb not null default '[]'::jsonb, created_by text not null default '', created_at timestamptz not null default now());
create table if not exists messages (seq bigserial primary key, id text not null unique, chat_id text not null, from_login text not null,
  kind text not null default 'text', text text not null default '', photos jsonb not null default '[]'::jsonb, reply_to text, order_id text,
  created_at timestamptz not null default now(), edited_at timestamptz, deleted boolean not null default false);
create index if not exists messages_chat on messages(chat_id, seq);
create table if not exists reads (chat_id text not null, login text not null, seq bigint not null, primary key (chat_id, login));
create table if not exists presence (login text primary key, last_seen timestamptz not null);
create table if not exists meta (k text primary key, v text not null);
insert into chats (id, type) values ('general', 'general') on conflict do nothing;
alter table messages add column if not exists reactions jsonb not null default '{}'::jsonb;
create table if not exists stock_categories (id text primary key, name text not null, created_at timestamptz not null default now());
create table if not exists stock_items (id text primary key, name text not null, category_id text, unit text not null default '',
  qty numeric not null default 0, min_qty numeric not null default 0, note text not null default '',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table if not exists stock_moves (id text primary key, item_id text not null, item_name text not null, delta numeric not null,
  qty_after numeric not null, note text not null default '', by_login text not null, created_at timestamptz not null default now());
create index if not exists stock_moves_at on stock_moves (created_at desc);
`;

export const DATA_DIR = process.env.OF_DATA ? path.resolve(process.env.OF_DATA) : path.join(process.cwd(), 'data');
export const usingPglite = () => !process.env.DATABASE_URL;

// Один экземпляр на процесс (в режиме разработки модули перезагружаются — храним в globalThis).
const G = globalThis.__ofdb ||= { ready: null, kind: null, pool: null, lite: null };

async function open() {
  if (process.env.DATABASE_URL) {
    const { default: pg } = await import('pg');
    G.kind = 'pg';
    G.pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      max: Number(process.env.OF_DB_POOL) || 3,
      // шифрование и проверка сертификата; режим можно задать в самой строке (sslmode=...)
      ...(/sslmode=/.test(process.env.DATABASE_URL) || /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL) ? {} : { ssl: true }),
    });
    await G.pool.query(SCHEMA);
  } else {
    if (process.env.VERCEL) throw new Error('DATABASE_URL не задан: подключите базу Postgres (Vercel → Storage → Neon)');
    const { PGlite } = await import('@electric-sql/pglite');
    const dir = path.join(DATA_DIR, 'pglite');
    fs.mkdirSync(dir, { recursive: true });
    G.kind = 'lite';
    G.lite = new PGlite(dir);
    await G.lite.exec(SCHEMA);
  }
}
export function ready() {
  if (!G.ready) G.ready = open().catch((e) => { G.ready = null; throw e; });
  return G.ready;
}

// q(sql, params) -> rows
export async function q(sql, params = []) {
  await ready();
  if (G.kind === 'pg') return (await G.pool.query(sql, params)).rows;
  return (await G.lite.query(sql, params)).rows;
}
export async function one(sql, params = []) { return (await q(sql, params))[0] || null; }

// Транзакция: fn получает свою функцию q для запросов внутри транзакции.
export async function tx(fn) {
  await ready();
  if (G.kind === 'pg') {
    const c = await G.pool.connect();
    try {
      await c.query('begin');
      const r = await fn(async (sql, params = []) => (await c.query(sql, params)).rows);
      await c.query('commit');
      return r;
    } catch (e) { await c.query('rollback').catch(() => {}); throw e; }
    finally { c.release(); }
  }
  return G.lite.transaction(async (t) => fn(async (sql, params = []) => (await t.query(sql, params)).rows));
}

export async function close() {
  if (G.pool) await G.pool.end();
  if (G.lite) await G.lite.close();
  Object.assign(G, { ready: null, kind: null, pool: null, lite: null });
}
