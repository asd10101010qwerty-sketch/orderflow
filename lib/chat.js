// Чат: общий чат, личные переписки и группы. События уходят только участникам чата.
import { q, one, tx } from './db.js';
import { uid, str, photos } from './util.js';
import { publish, pusherOn, sseOnline } from './realtime.js';

const GENERAL = 'general';
const MAX_TEXT = 4000;
const PAGE = 60;
const ONLINE_MS = 150000; // без потока событий «в сети» — если страница отмечалась последние 2,5 минуты
const J = (v) => JSON.stringify(v);

const iso = (d) => d ? new Date(d).toISOString() : null;
const msgOut = (r) => r.deleted
  ? { id: r.id, chatId: r.chat_id, seq: Number(r.seq), from: r.from_login, deleted: true, createdAt: iso(r.created_at) }
  : { id: r.id, chatId: r.chat_id, seq: Number(r.seq), from: r.from_login, kind: r.kind, text: r.text, photos: r.photos || [], replyTo: r.reply_to, orderId: r.order_id, createdAt: iso(r.created_at), editedAt: iso(r.edited_at), reactions: r.reactions || {} };
const MSG_COLS = 'seq::int as seq, id, chat_id, from_login, kind, text, photos, reply_to, order_id, created_at, edited_at, deleted, reactions';
// реакции: у одного человека на сообщении одна реакция; только из этого списка
export const REACTIONS = ['❤️', '👍', '😂', '😮', '😢', '🔥', '🙏', '👏'];

const activeUsers = () => q('select login, role, worker_id, profile from users where not disabled order by created_at');
async function membersOf(c) {
  const act = (await activeUsers()).map(u => u.login);
  return c.type === 'general' ? act : (c.members || []).filter(l => act.includes(l));
}
const canSee = (c, login) => c.type === 'general' || (c.members || []).includes(login);
const isBoss = (u) => u.role === 'director' || u.role === 'deputy';
const canManage = (c, u) => c.type === 'group' && (c.created_by === u.login || u.role === 'director');
async function notify(c, type, data) { await publish(await membersOf(c), 'chat', { type, chatId: c.id, ...data }); }
const notifyChats = (logins) => publish(logins, 'chat', { type: 'chats' });

async function people() {
  const users = await activeUsers();
  const workers = new Map((await q('select id, doc from workers')).map(r => [r.id, r.doc]));
  const seen = new Map((await q('select login, last_seen from presence')).map(r => [r.login, new Date(r.last_seen).getTime()]));
  const sse = !pusherOn() && !process.env.VERCEL;
  return users.map(u => {
    const w = u.role === 'worker' && workers.get(u.worker_id);
    const p = u.profile || {};
    const base = w ? { name: w.name || '', avatar: w.avatar || '', about: w.position || '', num: w.num, workerId: w.id } : { name: p.name || '', avatar: p.avatar || '', about: p.about || '' };
    const last = seen.get(u.login);
    return { ...base, id: u.login, role: u.role, online: sse ? sseOnline(u.login) : !!last && Date.now() - last < ONLINE_MS, lastSeen: last ? new Date(last).toISOString() : null };
  });
}
async function chatInfo(c, login) {
  const last = await one(`select ${MSG_COLS} from messages where chat_id = $1 and not deleted order by seq desc limit 1`, [c.id]);
  const reads = await q('select login, seq::int as seq from reads where chat_id = $1', [c.id]);
  const mine = (reads.find(r => r.login === login) || {}).seq || 0;
  const othersRead = reads.filter(r => r.login !== login).reduce((m, r) => Math.max(m, r.seq), 0);
  const unread = (await one('select count(*)::int as n from messages where chat_id = $1 and seq > $2 and from_login <> $3 and not deleted', [c.id, mine, login])).n;
  return {
    id: c.id, type: c.type, title: c.title, members: await membersOf(c), createdBy: c.created_by, createdAt: iso(c.created_at),
    last: last ? msgOut(last) : null, unread, myRead: mine, othersRead,
  };
}
const findChat = (id) => one('select * from chats where id = $1', [id]);
const directKey = (a, b) => [a, b].sort().join('|');

async function insertMessage(t, m) {
  const r = (await t(`insert into messages (id, chat_id, from_login, kind, text, photos, reply_to, order_id) values ($1, $2, $3, $4, $5, $6::jsonb, $7, $8) returning ${MSG_COLS}`,
    [uid(), m.chatId, m.from, m.kind || 'text', m.text || '', J(m.photos || []), m.replyTo || null, m.orderId || null]))[0];
  await t('insert into reads (chat_id, login, seq) values ($1, $2, $3) on conflict (chat_id, login) do update set seq = greatest(reads.seq, excluded.seq)', [m.chatId, m.from, r.seq]);
  return msgOut(r);
}

// Новый заказ — карточкой в общий чат; шаги заказа в ней работают как опрос.
export async function postOrderMessage(order, login) {
  const msg = await tx((t) => insertMessage(t, { chatId: GENERAL, from: login, kind: 'order', text: order.title, orderId: order.id }));
  await notify({ id: GENERAL, type: 'general' }, 'msg', { message: msg });
  return msg;
}

const res = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

export async function chatApi(m, parts, user, body, url) {
  const me = user.login;
  const forbid = () => res(403, { error: 'forbidden' });
  const bad = (e) => res(400, { error: e });

  // список чатов и людей
  if (m === 'GET' && !parts[0]) {
    const chats = (await q('select * from chats order by created_at')).filter(c => canSee(c, me));
    const list = [];
    for (const c of chats) list.push(await chatInfo(c, me));
    return res(200, { me, people: await people(), chats: list, now: new Date().toISOString() });
  }
  // личная переписка: найти или создать (в списке она появится после первого сообщения)
  if (m === 'POST' && parts[0] === 'direct') {
    const other = await one('select login from users where login = $1 and not disabled', [String(body.with || '')]);
    if (!other || other.login === me) return bad('bad user');
    const key = directKey(me, other.login);
    let c = await one('select * from chats where key = $1', [key]);
    if (!c) {
      await q(`insert into chats (id, type, key, members, created_by) values ($1, 'direct', $2, $3::jsonb, $4) on conflict (key) do nothing`, [uid(), key, J([me, other.login]), me]);
      c = await one('select * from chats where key = $1', [key]);
    }
    return res(200, await chatInfo(c, me));
  }
  // новая группа: директор или зам
  if (m === 'POST' && parts[0] === 'groups') {
    if (!isBoss(user)) return forbid();
    const title = str(body.title, 80);
    if (!title) return bad('title required');
    const valid = (await activeUsers()).map(u => u.login);
    const members = [...new Set([me, ...(Array.isArray(body.members) ? body.members : []).map(String)])].filter(l => valid.includes(l));
    const id = uid();
    await q(`insert into chats (id, type, title, members, created_by) values ($1, 'group', $2, $3::jsonb, $4)`, [id, title, J(members), me]);
    await notifyChats(members);
    return res(200, await chatInfo(await findChat(id), me));
  }

  const c = await findChat(parts[0]);
  if (!c || !canSee(c, me)) return res(404, { error: 'not found' });

  // изменить или удалить группу
  if (!parts[1] && (m === 'PUT' || m === 'DELETE')) {
    if (!canManage(c, user)) return forbid();
    const before = await membersOf(c);
    if (m === 'DELETE') {
      await tx(async (t) => {
        await t('delete from messages where chat_id = $1', [c.id]);
        await t('delete from reads where chat_id = $1', [c.id]);
        await t('delete from chats where id = $1', [c.id]);
      });
      await notifyChats(before);
      return res(200, { ok: true });
    }
    const title = body.title != null ? (str(body.title, 80) || c.title) : c.title;
    let members = c.members;
    if (Array.isArray(body.members)) {
      const valid = (await activeUsers()).map(u => u.login);
      members = [...new Set([c.created_by, ...body.members.map(String)])].filter(l => valid.includes(l) || l === c.created_by);
    }
    await q('update chats set title = $2, members = $3::jsonb where id = $1', [c.id, title, J(members)]);
    const nc = await findChat(c.id);
    await notifyChats([...new Set([...before, ...(await membersOf(nc))])]);
    return res(200, await chatInfo(nc, me));
  }
  // выйти из группы
  if (m === 'POST' && parts[1] === 'leave') {
    if (c.type !== 'group') return bad('not a group');
    if (c.created_by === me) return bad('creator');
    await q('update chats set members = $2::jsonb where id = $1', [c.id, J(c.members.filter(l => l !== me))]);
    await notifyChats([me, ...(await membersOf(c)).filter(l => l !== me)]);
    return res(200, { ok: true });
  }

  // сообщения: страница истории (до seq) или новые (после seq)
  if (m === 'GET' && parts[1] === 'messages') {
    const after = Number(url.searchParams.get('after'));
    if (after) {
      const rows = await q(`select ${MSG_COLS} from messages where chat_id = $1 and seq > $2 order by seq limit 200`, [c.id, after]);
      return res(200, { messages: rows.map(msgOut) });
    }
    const before = Number(url.searchParams.get('before')) || 2147483647;
    const rows = (await q(`select ${MSG_COLS} from messages where chat_id = $1 and seq < $2 order by seq desc limit $3`, [c.id, before, PAGE + 1])).reverse();
    const hasMore = rows.length > PAGE;
    const page = hasMore ? rows.slice(1) : rows;
    const reads = Object.fromEntries((await q('select login, seq::int as seq from reads where chat_id = $1', [c.id])).map(r => [r.login, r.seq]));
    return res(200, { messages: page.map(msgOut), hasMore, reads });
  }
  // новое сообщение
  if (m === 'POST' && parts[1] === 'messages' && !parts[2]) {
    const text = str(body.text, MAX_TEXT);
    const ph = photos(body.photos).slice(0, 10);
    if (!text && !ph.length) return bad('empty');
    const reply = body.replyTo ? await one('select id from messages where id = $1 and chat_id = $2 and not deleted', [String(body.replyTo), c.id]) : null;
    const msg = await tx((t) => insertMessage(t, { chatId: c.id, from: me, text, photos: ph, replyTo: reply ? reply.id : null }));
    await notify(c, 'msg', { message: msg });
    return res(200, msg);
  }
  // изменить / удалить сообщение
  if (parts[1] === 'messages' && parts[2] && (m === 'PUT' || m === 'DELETE')) {
    const r = await one(`select ${MSG_COLS} from messages where id = $1 and chat_id = $2 and not deleted`, [parts[2], c.id]);
    if (!r) return res(404, { error: 'not found' });
    if (m === 'PUT') {
      if (r.from_login !== me || r.kind !== 'text') return forbid();
      const text = str(body.text, MAX_TEXT);
      if (!text && !(r.photos || []).length) return bad('empty');
      const u = await one(`update messages set text = $2, edited_at = now() where id = $1 returning ${MSG_COLS}`, [r.id, text]);
      const msg = msgOut(u);
      await notify(c, 'edit', { message: msg });
      return res(200, msg);
    }
    if (r.from_login !== me && user.role !== 'director') return forbid();
    const u = await one(`update messages set deleted = true, text = '', photos = '[]'::jsonb, reply_to = null where id = $1 returning ${MSG_COLS}`, [r.id]);
    await notify(c, 'del', { message: msgOut(u) });
    return res(200, { ok: true });
  }
  // реакция на сообщение: та же — снять, другая — заменить
  if (m === 'POST' && parts[1] === 'messages' && parts[2] && parts[3] === 'react') {
    const emoji = String(body.emoji || '');
    if (!REACTIONS.includes(emoji)) return bad('bad reaction');
    const out = await tx(async (t) => {
      const r = (await t('select reactions from messages where id = $1 and chat_id = $2 and not deleted for update', [parts[2], c.id]))[0];
      if (!r) return null;
      const re = r.reactions || {};
      const had = (re[emoji] || []).includes(me);
      for (const k of Object.keys(re)) { re[k] = re[k].filter(l => l !== me); if (!re[k].length) delete re[k]; }
      if (!had) re[emoji] = [...(re[emoji] || []), me];
      await t('update messages set reactions = $2::jsonb where id = $1', [parts[2], J(re)]);
      return re;
    });
    if (!out) return res(404, { error: 'not found' });
    await notify(c, 'react', { messageId: parts[2], reactions: out, login: me });
    return res(200, { reactions: out });
  }
  // прочитано до seq
  if (m === 'POST' && parts[1] === 'read') {
    const top = (await one('select coalesce(max(seq), 0)::int as s from messages where chat_id = $1', [c.id])).s;
    const seq = Math.min(Math.floor(Number(body.seq) || 0), top);
    const prev = await one('select seq::int as seq from reads where chat_id = $1 and login = $2', [c.id, me]);
    if (seq > (prev ? prev.seq : 0)) {
      await q('insert into reads (chat_id, login, seq) values ($1, $2, $3) on conflict (chat_id, login) do update set seq = greatest(reads.seq, excluded.seq)', [c.id, me, seq]);
      await notify(c, 'read', { login: me, seq });
    }
    return res(200, { ok: true });
  }
  // печатает…
  if (m === 'POST' && parts[1] === 'typing') {
    await publish((await membersOf(c)).filter(l => l !== me), 'chat', { type: 'typing', chatId: c.id, login: me });
    return res(200, { ok: true });
  }
  return res(404, { error: 'not found' });
}
