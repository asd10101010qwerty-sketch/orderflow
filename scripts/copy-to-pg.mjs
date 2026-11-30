// Копирует встроенную базу с компьютера (data/pglite) в базу хостинга (DATABASE_URL из .env.local).
//   npm run copy-to-host
// Перед запуском остановите сайт на компьютере: встроенную базу может открыть только один процесс.
// Повторный запуск дублей не создаёт: существующие записи пропускаются.
import path from 'node:path';
import fs from 'node:fs';
import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { SCHEMA, DATA_DIR } from '../lib/db.js';

if (!process.env.DATABASE_URL) { console.log('Нет DATABASE_URL: добавьте строку из Vercel (Storage → Neon → .env.local) в файл .env.local'); process.exit(1); }
const dir = path.join(DATA_DIR, 'pglite');
if (!fs.existsSync(dir)) { console.log('Встроенной базы нет:', dir); process.exit(1); }

const TABLES = [
  ['users', 'login'], ['workers', 'id'], ['orders', 'id'], ['files', 'id'], ['chats', 'id'],
  ['messages', 'seq'], ['reads', 'chat_id, login'], ['presence', 'login'], ['meta', 'k'],
];
const JSONB = { users: ['profile'], workers: ['doc'], orders: ['doc'], chats: ['members'], messages: ['photos'] };

const lite = new PGlite(dir);
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
try {
  await pool.query(SCHEMA);
  for (const [table, key] of TABLES) {
    const rows = (await lite.query(`select * from ${table}`)).rows;
    let added = 0;
    for (const r of rows) {
      const cols = Object.keys(r);
      const vals = cols.map(c => (JSONB[table] || []).includes(c) ? JSON.stringify(r[c]) : r[c] instanceof Uint8Array ? Buffer.from(r[c]) : r[c]);
      const ph = cols.map((c, i) => (JSONB[table] || []).includes(c) ? `$${i + 1}::jsonb` : `$${i + 1}`);
      const res = await pool.query(`insert into ${table} (${cols.join(', ')}) values (${ph.join(', ')}) on conflict (${key}) do nothing`, vals);
      added += res.rowCount;
    }
    console.log(`${table.padEnd(9)} ${rows.length} в базе на компьютере, добавлено ${added}`);
  }
  // номера сообщений продолжаются после перенесённых
  await pool.query(`select setval(pg_get_serial_sequence('messages', 'seq'), greatest((select coalesce(max(seq), 0) from messages), 1))`);
  console.log('Готово.');
} finally {
  await lite.close();
  await pool.end();
}
