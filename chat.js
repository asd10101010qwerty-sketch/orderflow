// Чат OrderFlow: общий чат, личные переписки и группы.
// Хранение: <папка данных>/chat.json. Живые события уходят только участникам чата.
const fs = require('fs');
const path = require('path');

const GENERAL = 'general';
const MAX_TEXT = 4000;
const PAGE = 60;

module.exports = function createChat(ctx) {
  // ctx: { DATA, activeUsers(), personOf(user), push(logins, event, data), pushAll(event, data), str, photos, uid, now, readJson, writeJson }
  const FILE = path.join(ctx.DATA, 'chat.json');
  const store = ctx.readJson(FILE, {});
  store.chats ||= [];
  store.messages ||= [];
  store.reads ||= {};
  store.seen ||= {};
  store.seq ||= store.messages.reduce((m, x) => Math.max(m, x.seq || 0), 0);
  if (!store.chats.some(c => c.id === GENERAL)) store.chats.unshift({ id: GENERAL, type: 'general', title: '', members: [], createdBy: '', createdAt: ctx.now() });

  let timer = null;
  const save = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; ctx.writeJson(FILE, store); }, 80);
  };
  const flush = () => { if (timer) { clearTimeout(timer); timer = null; ctx.writeJson(FILE, store); } };

  // ---------- кто в сети ----------
  const online = new Map(); // login -> число открытых подключений
  function connected(login) {
    const n = (online.get(login) || 0) + 1;
    online.set(login, n);
    if (n === 1) ctx.pushAll('presence', { id: login, online: true, lastSeen: store.seen[login] || null });
  }
  function disconnected(login) {
    const n = (online.get(login) || 1) - 1;
    if (n > 0) return online.set(login, n);
    online.delete(login);
    store.seen[login] = ctx.now(); save();
    ctx.pushAll('presence', { id: login, online: false, lastSeen: store.seen[login] });
  }

  // ---------- доступ ----------
  const activeLogins = () => ctx.activeUsers().map(u => u.login);
  const membersOf = (c) => c.type === 'general' ? activeLogins() : c.members.filter(l => activeLogins().includes(l));
  const canSee = (c, login) => c.type === 'general' || c.members.includes(login);
  const isBoss = (u) => u.role === 'director' || u.role === 'deputy';
  const canManage = (c, u) => c.type === 'group' && (c.createdBy === u.login || u.role === 'director');

  function people() {
    return ctx.activeUsers().map(u => ({ ...ctx.personOf(u), id: u.login, role: u.role, online: online.has(u.login), lastSeen: store.seen[u.login] || null }));
  }
  const pub = (m) => m.deleted ? { id: m.id, chatId: m.chatId, seq: m.seq, from: m.from, deleted: true, createdAt: m.createdAt } : m;
  function chatInfo(c, login) {
    const msgs = store.messages.filter(m => m.chatId === c.id && !m.deleted);
    const last = msgs[msgs.length - 1] || null;
    const reads = store.reads[c.id] || {};
    const mine = reads[login] || 0;
    // для галочек: самое дальнее прочтение среди остальных участников
    const othersRead = Object.entries(reads).filter(([l]) => l !== login).reduce((m, [, s]) => Math.max(m, s), 0);
    return {
      id: c.id, type: c.type, title: c.title, members: membersOf(c), createdBy: c.createdBy, createdAt: c.createdAt,
      last: last ? pub(last) : null,
      unread: msgs.filter(m => m.seq > mine && m.from !== login).length,
      myRead: mine, othersRead,
    };
  }
  const findChat = (id) => store.chats.find(c => c.id === id);
  const directKey = (a, b) => [a, b].sort().join('|');
  const notify = (c, type, data) => ctx.push(membersOf(c), 'chat', { type, chatId: c.id, ...data });
  const notifyChats = (logins) => ctx.push(logins, 'chat', { type: 'chats' });

  // ---------- запросы /api/chat/... ----------
  async function handle(m, parts, user, body, send, url) {
    const me = user.login;
    const forbid = () => send(403, { error: 'forbidden' });
    const bad = (e) => send(400, { error: e });

    // список чатов и людей
    if (m === 'GET' && !parts[0]) {
      const list = store.chats.filter(c => canSee(c, me)).map(c => chatInfo(c, me));
      return send(200, { me, people: people(), chats: list });
    }
    // личная переписка: найти или создать
    if (m === 'POST' && parts[0] === 'direct') {
      const other = ctx.activeUsers().find(u => u.login === String(body.with || ''));
      if (!other || other.login === me) return bad('bad user');
      const key = directKey(me, other.login);
      let c = store.chats.find(x => x.type === 'direct' && x.key === key);
      if (!c) {
        c = { id: ctx.uid(), type: 'direct', key, title: '', members: [me, other.login], createdBy: me, createdAt: ctx.now() };
        store.chats.push(c); save();
      }
      return send(200, chatInfo(c, me));
    }
    // новая группа: директор или зам
    if (m === 'POST' && parts[0] === 'groups') {
      if (!isBoss(user)) return forbid();
      const title = ctx.str(body.title, 80);
      if (!title) return bad('title required');
      const valid = activeLogins();
      const members = [...new Set([me, ...(Array.isArray(body.members) ? body.members : []).map(String)])].filter(l => valid.includes(l));
      const c = { id: ctx.uid(), type: 'group', title, members, createdBy: me, createdAt: ctx.now() };
      store.chats.push(c); save();
      notifyChats(members);
      return send(200, chatInfo(c, me));
    }

    const c = findChat(parts[0]);
    if (!c || !canSee(c, me)) return send(404, { error: 'not found' });

    // изменить или удалить группу
    if (!parts[1] && (m === 'PUT' || m === 'DELETE')) {
      if (!canManage(c, user)) return forbid();
      const before = membersOf(c);
      if (m === 'DELETE') {
        store.chats = store.chats.filter(x => x !== c);
        store.messages = store.messages.filter(x => x.chatId !== c.id);
        delete store.reads[c.id];
        save(); notifyChats(before);
        return send(200, { ok: true });
      }
      if (body.title != null) c.title = ctx.str(body.title, 80) || c.title;
      if (Array.isArray(body.members)) {
        const valid = activeLogins();
        c.members = [...new Set([c.createdBy, ...body.members.map(String)])].filter(l => valid.includes(l) || l === c.createdBy);
      }
      save(); notifyChats([...new Set([...before, ...membersOf(c)])]);
      return send(200, chatInfo(c, me));
    }
    // выйти из группы
    if (m === 'POST' && parts[1] === 'leave') {
      if (c.type !== 'group') return bad('not a group');
      if (c.createdBy === me) return bad('creator');
      c.members = c.members.filter(l => l !== me);
      save(); notifyChats([me, ...membersOf(c)]);
      return send(200, { ok: true });
    }

    // сообщения: страница истории (до seq)
    if (m === 'GET' && parts[1] === 'messages') {
      const before = Number(url.searchParams.get('before')) || Infinity;
      const all = store.messages.filter(x => x.chatId === c.id && x.seq < before);
      const page = all.slice(-PAGE);
      return send(200, { messages: page.map(pub), hasMore: all.length > page.length, reads: store.reads[c.id] || {} });
    }
    // новое сообщение
    if (m === 'POST' && parts[1] === 'messages' && !parts[2]) {
      const text = ctx.str(body.text, MAX_TEXT);
      const ph = ctx.photos(body.photos).slice(0, 10);
      if (!text && !ph.length) return bad('empty');
      const reply = body.replyTo && store.messages.find(x => x.id === body.replyTo && x.chatId === c.id && !x.deleted);
      const msg = { id: ctx.uid(), chatId: c.id, seq: ++store.seq, from: me, text, photos: ph, replyTo: reply ? reply.id : null, createdAt: ctx.now(), editedAt: null };
      store.messages.push(msg);
      (store.reads[c.id] ||= {})[me] = msg.seq; // своё сообщение прочитано
      save();
      notify(c, 'msg', { message: msg });
      return send(200, msg);
    }
    // изменить / удалить сообщение
    if (parts[1] === 'messages' && parts[2] && (m === 'PUT' || m === 'DELETE')) {
      const msg = store.messages.find(x => x.id === parts[2] && x.chatId === c.id && !x.deleted);
      if (!msg) return send(404, { error: 'not found' });
      if (m === 'PUT') {
        if (msg.from !== me) return forbid();
        const text = ctx.str(body.text, MAX_TEXT);
        if (!text && !msg.photos.length) return bad('empty');
        msg.text = text; msg.editedAt = ctx.now();
        save(); notify(c, 'edit', { message: msg });
        return send(200, msg);
      }
      if (msg.from !== me && user.role !== 'director') return forbid();
      msg.deleted = true; msg.text = ''; msg.photos = []; msg.replyTo = null;
      save(); notify(c, 'del', { message: pub(msg) });
      return send(200, { ok: true });
    }
    // прочитано до seq
    if (m === 'POST' && parts[1] === 'read') {
      const seq = Math.min(Number(body.seq) || 0, store.seq);
      const r = (store.reads[c.id] ||= {});
      if (seq > (r[me] || 0)) { r[me] = seq; save(); notify(c, 'read', { login: me, seq }); }
      return send(200, { ok: true });
    }
    // печатает…
    if (m === 'POST' && parts[1] === 'typing') {
      ctx.push(membersOf(c).filter(l => l !== me), 'chat', { type: 'typing', chatId: c.id, login: me });
      return send(200, { ok: true });
    }
    return send(404, { error: 'not found' });
  }

  return { handle, connected, disconnected, flush, isOnline: (l) => online.has(l) };
};
