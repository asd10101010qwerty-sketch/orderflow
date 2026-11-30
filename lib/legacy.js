// Перенос данных прежней версии (data/db.json, users.json, chat.json, uploads/) в базу.
// На своём компьютере срабатывает сам при первом запуске; для хостинга — npm run import-data.
import fs from 'node:fs';
import path from 'node:path';
import { q, one, tx, DATA_DIR, usingPglite } from './db.js';
import { randomToken } from './util.js';
import { saveFile } from './files.js';

const J = (v) => JSON.stringify(v);
const readJson = (file, fallback) => { try { return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback; } catch { return fallback; } };

export async function importLegacy(dir = DATA_DIR, log = () => {}) {
  const db = readJson(path.join(dir, 'db.json'), null);
  const users = (readJson(path.join(dir, 'users.json'), { users: [] }).users) || [];
  const chat = readJson(path.join(dir, 'chat.json'), null);
  if (!db && !users.length) return { skipped: true };
  const stat = { users: 0, workers: 0, orders: 0, chats: 0, messages: 0, files: 0 };

  await tx(async (t) => {
    for (const u of users) {
      await t(`insert into users (login, role, salt, hash, worker_id, disabled, profile, rt, created_at)
               values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, coalesce($9::timestamptz, now())) on conflict (login) do nothing`,
        [u.login, u.role, u.salt, u.hash, u.workerId || null, !!u.disabled, J(u.profile || {}), randomToken(18), u.createdAt || null]);
      stat.users++;
    }
    for (const w of (db && db.workers) || []) {
      await t('insert into workers (id, num, doc) values ($1, $2, $3::jsonb) on conflict (id) do nothing', [w.id, w.num || 0, J(w)]);
      stat.workers++;
    }
    for (const o of (db && db.orders) || []) {
      await t('insert into orders (id, number, doc, created_at) values ($1, $2, $3::jsonb, coalesce($4::timestamptz, now())) on conflict (id) do nothing', [o.id, o.number, J(o), o.createdAt || null]);
      stat.orders++;
    }
    if (chat) {
      for (const c of chat.chats || []) {
        if (c.id === 'general') continue;
        await t(`insert into chats (id, type, key, title, members, created_by, created_at) values ($1, $2, $3, $4, $5::jsonb, $6, coalesce($7::timestamptz, now())) on conflict do nothing`,
          [c.id, c.type, c.key || null, c.title || '', J(c.members || []), c.createdBy || '', c.createdAt || null]);
        stat.chats++;
      }
      // сообщения получают новые номера по порядку; прочтения пересчитываются по ним
      const map = new Map();
      for (const m of (chat.messages || []).slice().sort((a, b) => (a.seq || 0) - (b.seq || 0))) {
        const r = (await t(`insert into messages (id, chat_id, from_login, kind, text, photos, reply_to, created_at, edited_at, deleted)
          values ($1, $2, $3, 'text', $4, $5::jsonb, $6, coalesce($7::timestamptz, now()), $8, $9) on conflict (id) do nothing returning seq::int as seq`,
          [m.id, m.chatId, m.from, m.text || '', J(m.photos || []), m.replyTo || null, m.createdAt || null, m.editedAt || null, !!m.deleted]))[0];
        if (r) { map.set(m.seq, r.seq); stat.messages++; }
      }
      for (const [chatId, rs] of Object.entries(chat.reads || {})) {
        for (const [login, seq] of Object.entries(rs)) {
          // ближайшее перенесённое сообщение не новее прочитанного
          let best = 0; for (const [o, n] of map) if (o <= seq && n > best) best = n;
          if (best) await t('insert into reads (chat_id, login, seq) values ($1, $2, $3) on conflict do nothing', [chatId, login, best]);
        }
      }
      for (const [login, at] of Object.entries(chat.seen || {})) {
        await t('insert into presence (login, last_seen) values ($1, $2) on conflict do nothing', [login, at]);
      }
    }
  });

  const up = path.join(dir, 'uploads');
  if (fs.existsSync(up)) {
    for (const name of fs.readdirSync(up)) {
      if (!/^[\w.-]+\.(jpg|jpeg|png|webp|svg)$/i.test(name)) continue;
      if (await one('select 1 as x from files where id = $1', [name])) continue;
      await saveFile(name, fs.readFileSync(path.join(up, name)));
      stat.files++;
    }
  }
  await q(`insert into meta (k, v) values ('legacy_imported', $1) on conflict (k) do update set v = excluded.v`, [new Date().toISOString()]);
  log(stat);
  return stat;
}

// Свой компьютер: база пустая, а рядом лежат данные прежней версии — переносим один раз.
export async function importLegacyIfEmpty() {
  if (!usingPglite()) return;
  if (await one(`select 1 as x from meta where k = 'legacy_imported'`)) return;
  if (await one('select 1 as x from users limit 1')) return;
  const st = await importLegacy(DATA_DIR, (s) => console.log('  Перенесены данные прежней версии:', JSON.stringify(s)));
  if (st.skipped) await q(`insert into meta (k, v) values ('legacy_imported', 'none') on conflict do nothing`);
}
