// API OrderFlow: /api/... Права проверяются здесь, а не только в интерфейсе.
import { q, one, tx } from './db.js';
import {
  uid, now, str, num, photos, prio, size, hex, avatarVal, normLogin, hashPw, checkPw,
  tokenHash, randomToken, HttpError, fail, ROLES,
} from './util.js';
import { publish, broadcastChange, clientConfig, addClient, removeClient, markOnline, currentVersion } from './realtime.js';
import { saveDataUrl } from './files.js';
import { chatApi, postOrderMessage } from './chat.js';
import { stockApi } from './stock.js';
import { cleanSheet } from './sheet.js';
import { importLegacyIfEmpty } from './legacy.js';
import crypto from 'node:crypto';

const J = (v) => JSON.stringify(v); // jsonb-параметр

const SESSION_DAYS = 30;
const FAIL_LIMIT = 8, FAIL_WINDOW = 15 * 60 * 1000;
const TRUST_PROXY = process.env.OF_TRUST_PROXY === '1' || !!process.env.VERCEL;

// ---------- ответы ----------
export const json = (status, obj, headers = {}) => new Response(JSON.stringify(obj), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
});
const isHttps = (req) => req.url.startsWith('https:') || (TRUST_PROXY && /^https/i.test(req.headers.get('x-forwarded-proto') || ''));
const sessionCookie = (req, token, maxAge) => `of_s=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${isHttps(req) ? '; Secure' : ''}`;
const clientIp = (req) => (req.headers.get('x-real-ip') || String(req.headers.get('x-forwarded-for') || '').split(',')[0]).trim() || 'local';

// ---------- первый запуск ----------
const G = globalThis.__ofapi ||= { boot: null, tickets: new Map() };
export function boot() {
  if (!G.boot) G.boot = (async () => {
    await importLegacyIfEmpty();
    const login = normLogin(process.env.OF_ADMIN_LOGIN || ''), pw = process.env.OF_ADMIN_PASSWORD || '';
    if (login && pw && !(await one('select 1 as x from users limit 1'))) {
      await createUser(login, pw, 'director');
      console.log('  Создан директор из OF_ADMIN_LOGIN:', login);
    }
  })().catch((e) => { G.boot = null; throw e; });
  return G.boot;
}

// ---------- учётные записи ----------
export async function createUser(login, pw, role) {
  const salt = crypto.randomBytes(16).toString('hex');
  const ex = await one('select login from users where login = $1', [login]);
  if (ex) {
    await q('update users set salt = $2, hash = $3, role = $4, disabled = false where login = $1', [login, salt, hashPw(pw, salt), role]);
    await q('delete from sessions where login = $1', [login]);
    return 'updated';
  }
  await q('insert into users (login, role, salt, hash, rt) values ($1, $2, $3, $4, $5)', [login, role, salt, hashPw(pw, salt), randomToken(18)]);
  return 'created';
}
const userRow = (login) => one('select * from users where login = $1', [login]);
export async function ensureWorkerFor(u) {
  if (u.role !== 'worker') return null;
  let w = u.worker_id && await one('select doc from workers where id = $1', [u.worker_id]);
  if (w) return w.doc;
  return tx(async (t) => {
    const n = (await t('select coalesce(max(num), 0) + 1 as n from workers'))[0].n;
    const doc = { id: uid(), num: Number(n), name: '', position: '', phone: /^\d+$/.test(u.login) ? u.login : '', createdAt: now() };
    await t('insert into workers (id, num, doc) values ($1, $2, $3::jsonb)', [doc.id, doc.num, J(doc)]);
    await t('update users set worker_id = $2 where login = $1', [u.login, doc.id]);
    u.worker_id = doc.id;
    return doc;
  });
}
const meInfo = (u, w) => ({ login: u.login, role: u.role, workerId: w ? w.id : null, profile: u.profile || { name: '', about: '', avatar: '' }, rt: clientConfig(u) });

// ---------- сессии ----------
function requestToken(req) {
  const auth = /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.get('authorization') || '');
  if (auth) return auth[1];
  const m = /(?:^|;\s*)of_s=([A-Za-z0-9_-]+)/.exec(req.headers.get('cookie') || '');
  return m ? m[1] : null;
}
async function liveUser(login) {
  if (!login) return null;
  const u = await userRow(login);
  return u && !u.disabled ? u : null;
}
export async function sessionUser(req) {
  const tok = requestToken(req);
  if (!tok) return null;
  const s = await one('select login, exp from sessions where token_hash = $1', [tokenHash(tok)]);
  return s && Number(s.exp) > Date.now() ? liveUser(s.login) : null;
}
// фото в отдельном приложении: /uploads/x.jpg?k=<ключ>
export async function mediaUser(url) {
  const k = url.searchParams.get('k');
  if (!k) return null;
  const s = await one('select login, exp from sessions where media = $1', [tokenHash(k)]);
  return s && Number(s.exp) > Date.now() ? liveUser(s.login) : null;
}
async function newSession(u) {
  const token = randomToken(32), mediaKey = randomToken(24);
  await q('insert into sessions (token_hash, login, exp, media) values ($1, $2, $3, $4)', [tokenHash(token), u.login, Date.now() + SESSION_DAYS * 864e5, tokenHash(mediaKey)]);
  await q('delete from sessions where exp < $1', [Date.now()]);
  return { token, mediaKey };
}
// одноразовые билеты для потока событий в отдельном приложении (EventSource не шлёт заголовки)
function newTicket(u) {
  const t = randomToken(24);
  G.tickets.set(tokenHash(t), { login: u.login, exp: Date.now() + 60000 });
  return t;
}
async function ticketUser(url) {
  const t = url.searchParams.get('ticket');
  if (!t) return null;
  const h = tokenHash(t), rec = G.tickets.get(h);
  G.tickets.delete(h);
  return rec && rec.exp > Date.now() ? liveUser(rec.login) : null;
}

// ---------- защита от подбора пароля ----------
async function tooManyFails(ip) {
  await q('delete from login_fails where at < $1', [Date.now() - FAIL_WINDOW]);
  const r = await one('select count(*)::int as n from login_fails where ip = $1', [ip]);
  return r.n >= FAIL_LIMIT;
}

// ---------- данные ----------
async function loadState() {
  const workers = (await q('select doc from workers order by num')).map(r => r.doc);
  const orders = (await q('select doc from orders order by created_at desc, number desc')).map(r => r.doc);
  return { workers, orders };
}
// деньги (цены, оплаты, доходы) видят и меняют директор и заместитель
const seesMoney = (u) => u.role === 'director' || u.role === 'deputy';
// без денег: цена, оплаты и способ оплаты из заказного листа
const withoutMoney = (d) => ({ ...d, orders: d.orders.map(({ price, payments, ...o }) => {
  if (o.sheet && o.sheet.payMethod) { const { payMethod, ...sheet } = o.sheet; return { ...o, sheet }; }
  return o;
}) });

function cleanAction(input, prev) {
  return {
    id: prev ? prev.id : uid(),
    title: str(input.title, 200) || 'Без названия',
    description: str(input.description),
    note: str(input.note),
    quantity: num(input.quantity),
    unit: str(input.unit, 30),
    workersNeeded: Math.max(0, Math.round(num(input.workersNeeded))),
    deadline: str(input.deadline, 30),
    priority: prio(input.priority),
    photos: photos(input.photos),
    // рабочее состояние сохраняется при редактировании
    status: prev ? prev.status : 'open',
    assignees: prev ? prev.assignees : [],
    finishedBy: prev ? prev.finishedBy : null,
    finishedAt: prev ? prev.finishedAt : null,
    finishComment: prev ? prev.finishComment : '',
    finishPhotos: prev ? prev.finishPhotos : [],
    createdAt: prev ? prev.createdAt : now(),
  };
}
const orderColorsIn = (input) => Array.isArray(input.colors)
  ? [...new Set(input.colors.map(hex).filter(Boolean))].slice(0, 10)
  : (hex(input.color) ? [hex(input.color)] : []);
// canMoney: менять цену может только директор; оплаты меняются отдельными запросами.
function cleanOrder(input, prev, canMoney, number) {
  const prevActions = prev ? prev.actions : [];
  const actions = (Array.isArray(input.actions) ? input.actions : []).slice(0, 200)
    .map(a => cleanAction(a, prevActions.find(p => p.id === a.id)));
  return {
    id: prev ? prev.id : uid(),
    number: prev ? prev.number : number,
    title: str(input.title, 200) || 'Без названия',
    client: str(input.client, 200),
    contact: str(input.contact, 200),
    address: str(input.address, 300),
    quantity: num(input.quantity),
    unit: str(input.unit, 30),
    price: canMoney ? Math.max(0, num(input.price)) : (prev ? prev.price || 0 : 0),
    payments: prev && Array.isArray(prev.payments) ? prev.payments : [],
    deadline: str(input.deadline, 30),
    priority: prio(input.priority),
    // несколько цветов (до 10); color — первый из них, для совместимости со старыми заказами
    colors: orderColorsIn(input),
    color: orderColorsIn(input)[0] || '',
    colorName: str(input.colorName, 60),
    size: size(input.size),
    description: str(input.description),
    note: str(input.note),
    photos: photos(input.photos),
    // заказной лист: разделы бумажного бланка
    sheet: cleanSheet(input.sheet),
    actions,
    createdBy: str(input.createdBy, 20) || (prev ? prev.createdBy : 'director'),
    createdAt: prev ? prev.createdAt : now(),
    updatedAt: now(),
  };
}
// изменить один заказ под блокировкой строки
async function withOrder(id, fn) {
  return tx(async (t) => {
    const row = (await t('select doc from orders where id = $1 for update', [id]))[0];
    if (!row) fail(404, 'not found');
    const res = await fn(row.doc, t);
    await t('update orders set doc = $2::jsonb where id = $1', [id, J(row.doc)]);
    return res;
  });
}

async function readBody(req, limit = 25 * 1024 * 1024) {
  const len = Number(req.headers.get('content-length') || 0);
  if (len > limit) fail(413, 'too large');
  const text = await req.text();
  if (text.length > limit) fail(413, 'too large');
  if (!text) return {};
  try { return JSON.parse(text); } catch { fail(400, 'bad json'); }
}

// ---------- обработчик ----------
export async function handleApi(req, parts) {
  try {
    await boot();
    return await route(req, parts);
  } catch (e) {
    if (e instanceof HttpError) return json(e.status, e.body);
    console.error(e);
    return json(500, { error: 'server error' });
  }
}

async function route(req, parts) {
  const m = req.method;
  const url = new URL(req.url);
  const ip = clientIp(req);

  if (m === 'GET' && parts[0] === 'health') return json(200, { ok: true });

  // вход
  if (m === 'POST' && parts[0] === 'login') {
    if (await tooManyFails(ip)) return json(429, { error: 'too_many' });
    const body = await readBody(req, 4096);
    const u = await userRow(normLogin(body.login));
    // для несуществующего логина тоже считаем хеш, чтобы время ответа не выдавало, есть ли такой логин
    const ok = u ? checkPw(u, body.password || '') : (hashPw(body.password || '', 'x'), false);
    if (!ok || u.disabled) { await q('insert into login_fails (ip, at) values ($1, $2)', [ip, Date.now()]); return json(401, { error: 'bad_credentials' }); }
    await q('delete from login_fails where ip = $1', [ip]);
    const w = await ensureWorkerFor(u);
    const sess = await newSession(u);
    // сайту — cookie, недоступная скриптам; отдельному приложению — токен в ответе
    if (body.client === 'app') return json(200, { ...meInfo(u, w), token: sess.token, mediaKey: sess.mediaKey });
    return json(200, meInfo(u, w), { 'Set-Cookie': sessionCookie(req, sess.token, SESSION_DAYS * 86400) });
  }
  if (m === 'POST' && parts[0] === 'logout') {
    const tok = requestToken(req);
    if (tok) await q('delete from sessions where token_hash = $1', [tokenHash(tok)]);
    return json(200, { ok: true }, { 'Set-Cookie': sessionCookie(req, '', 0) });
  }

  // всё остальное — только после входа (поток событий отдельного приложения — по билету)
  const user = await sessionUser(req) || (m === 'GET' && parts[0] === 'events' ? await ticketUser(url) : null);
  if (!user) return json(401, { error: 'auth_required' });
  const boss = user.role === 'director' || user.role === 'deputy';
  const forbid = () => json(403, { error: 'forbidden' });

  if (m === 'POST' && parts[0] === 'events-ticket') return json(200, { ticket: newTicket(user) });
  if (m === 'GET' && parts[0] === 'me') return json(200, meInfo(user, await ensureWorkerFor(user)));
  // номер последнего изменения: страница без постоянного подключения сверяется с ним раз в 3 секунды
  if (m === 'GET' && parts[0] === 'sync') return json(200, { ver: await currentVersion() });
  // «в сети»: страница отмечается раз в минуту
  if (m === 'POST' && parts[0] === 'ping') {
    const prev = await one('select last_seen from presence where login = $1', [user.login]);
    await q('insert into presence (login, last_seen) values ($1, now()) on conflict (login) do update set last_seen = now()', [user.login]);
    if (!prev || Date.now() - new Date(prev.last_seen).getTime() > 150000) await publish(null, 'presence', { id: user.login, online: true, lastSeen: now() });
    return json(200, { ok: true });
  }
  // свой профиль: работник меняет свою карточку, руководство — профиль своей учётной записи
  if (m === 'PUT' && parts[0] === 'profile') {
    const body = await readBody(req, 64 * 1024);
    const next = { name: str(body.name, 80), about: str(body.about, 300), avatar: avatarVal(body.avatar) };
    if (user.role === 'worker') {
      const w = await ensureWorkerFor(user);
      await q('update workers set doc = $2::jsonb where id = $1', [w.id, J({ ...w, ...next, position: str(body.position, 80) })]);
      await broadcastChange();
    } else {
      await q('update users set profile = $2::jsonb where login = $1', [user.login, J(next)]);
      user.profile = next;
    }
    await publish(null, 'chat', { type: 'chats' }); // новое имя и аватар в чате
    return json(200, meInfo(user, await ensureWorkerFor(user)));
  }
  if (m === 'GET' && parts[0] === 'state') {
    const st = await loadState();
    return json(200, seesMoney(user) ? st : withoutMoney(st));
  }
  if (m === 'GET' && parts[0] === 'events') return eventStream(req, user);

  if (parts[0] === 'chat') {
    const body = (m === 'POST' || m === 'PUT') ? await readBody(req) : {};
    return chatApi(m, parts.slice(1), user, body, url);
  }
  // склад — директор и заместитель
  if (parts[0] === 'stock') {
    const body = (m === 'POST' || m === 'PUT') ? await readBody(req, 64 * 1024) : {};
    return stockApi(m, parts.slice(1), user, body, json);
  }

  const body = (m === 'POST' || m === 'PUT') ? await readBody(req) : {};

  // фото
  if (m === 'POST' && parts[0] === 'upload') {
    const u = await saveDataUrl(body.data);
    return u ? json(200, { url: u }) : json(400, { error: 'bad image' });
  }

  // новая учётная запись работника: только логин и пароль, остальное работник заполнит сам в профиле
  if (m === 'POST' && parts[0] === 'accounts') {
    if (!boss) return forbid();
    const login = normLogin(body.login);
    const pw = typeof body.password === 'string' ? body.password : '';
    if (login.length < 3 || !/^[a-z0-9._@-]+$/.test(login)) return json(400, { error: 'bad_login' });
    if (pw.length < 6 || pw.length > 200) return json(400, { error: 'bad_password' });
    // существующую запись не трогаем: иначе можно сменить пароль чужому человеку
    if (await userRow(login)) return json(409, { error: 'login_taken' });
    try { await createUser(login, pw, 'worker'); }
    catch (e) { if (e && e.code === '23505') return json(409, { error: 'login_taken' }); throw e; }
    const w = await ensureWorkerFor(await userRow(login));
    await broadcastChange();
    await publish(null, 'chat', { type: 'chats' });
    return json(200, { login, workerId: w.id });
  }

  // работники
  if (parts[0] === 'workers') {
    if (!boss) return forbid();
    if (m === 'DELETE' && user.role !== 'director') return forbid();
    if (m === 'POST' && !parts[1]) {
      const name = str(body.name, 80);
      if (!name && !body.auto) return json(400, { error: 'name required' });
      const w = await tx(async (t) => {
        const n = (await t('select coalesce(max(num), 0) + 1 as n from workers'))[0].n;
        const doc = { id: uid(), num: Number(n), name, position: str(body.position, 80), phone: str(body.phone, 40), createdAt: now() };
        await t('insert into workers (id, num, doc) values ($1, $2, $3::jsonb)', [doc.id, doc.num, J(doc)]);
        return doc;
      });
      await broadcastChange();
      return json(200, w);
    }
    if (m === 'PUT' && parts[1]) {
      const row = await one('select doc from workers where id = $1', [parts[1]]);
      if (!row) return json(404, { error: 'not found' });
      const w = row.doc;
      if (body.name != null) w.name = str(body.name, 80) || w.name;
      if (body.position != null) w.position = str(body.position, 80);
      if (body.phone != null) w.phone = str(body.phone, 40);
      if (body.about != null) w.about = str(body.about, 300);
      if (body.avatar != null) w.avatar = avatarVal(body.avatar);
      await q('update workers set doc = $2::jsonb where id = $1', [w.id, J(w)]);
      await broadcastChange();
      return json(200, w);
    }
    if (m === 'DELETE' && parts[1]) {
      const id = parts[1];
      await q('delete from workers where id = $1', [id]);
      for (const u of await q('select login from users where worker_id = $1', [id])) {
        await q('update users set disabled = true where login = $1', [u.login]);
        await q('delete from sessions where login = $1', [u.login]);
      }
      for (const r of await q('select id from orders')) {
        await withOrder(r.id, (o) => { for (const a of o.actions) a.assignees = a.assignees.filter(x => x.workerId !== id); });
      }
      await broadcastChange();
      return json(200, { ok: true });
    }
  }

  // заказы
  if (parts[0] === 'orders') {
    if (!boss) return forbid();
    if (m === 'DELETE' && user.role !== 'director') return forbid();
    const canMoney = seesMoney(user);
    if (m === 'POST' && !parts[1]) {
      const o = await tx(async (t) => {
        const n = (await t('select coalesce(max(number), 0) + 1 as n from orders'))[0].n;
        const doc = cleanOrder(body, null, canMoney, Number(n));
        await t('insert into orders (id, number, doc, created_at) values ($1, $2, $3::jsonb, $4)', [doc.id, doc.number, J(doc), doc.createdAt]);
        return doc;
      });
      await postOrderMessage(o, user.login); // карточка заказа с опросом по шагам — в общий чат
      await broadcastChange();
      return json(200, o);
    }
    const id = parts[1];
    // оплаты по заказу — директор и заместитель
    if (parts[2] === 'payments') {
      if (!seesMoney(user)) return forbid();
      if (m === 'POST' && !parts[3]) {
        const amount = Math.round(num(body.amount));
        if (!(amount > 0) || amount > 1e12) return json(400, { error: 'bad amount' });
        const p = {
          id: uid(), amount,
          date: /^\d{4}-\d{2}-\d{2}$/.test(body.date || '') ? body.date : now().slice(0, 10),
          method: ['cash', 'card', 'transfer'].includes(body.method) ? body.method : 'cash',
          note: str(body.note, 300), createdAt: now(),
        };
        await withOrder(id, (o) => { o.payments = [...(o.payments || []), p]; o.updatedAt = now(); });
        await broadcastChange();
        return json(200, p);
      }
      if (m === 'DELETE' && parts[3]) {
        await withOrder(id, (o) => {
          const before = (o.payments || []).length;
          o.payments = (o.payments || []).filter(p => p.id !== parts[3]);
          if (o.payments.length === before) fail(404, 'not found');
          o.updatedAt = now();
        });
        await broadcastChange();
        return json(200, { ok: true });
      }
      return json(404, { error: 'not found' });
    }
    if (m === 'PUT' && id) {
      let out;
      await withOrder(id, (prev) => {
        out = cleanOrder(body, prev, canMoney);
        for (const k of Object.keys(prev)) delete prev[k];
        Object.assign(prev, out);
      });
      await broadcastChange();
      return json(200, out);
    }
    if (m === 'DELETE' && id) {
      const r = await q('delete from orders where id = $1 returning id', [id]);
      if (!r.length) return json(404, { error: 'not found' });
      await broadcastChange();
      await publish(null, 'chat', { type: 'chats' });
      return json(200, { ok: true });
    }
    return json(404, { error: 'not found' });
  }

  // действия (шаги заказа)
  if (parts[0] === 'actions' && parts[1] && m === 'POST') {
    const op = parts[2];
    if (op === 'reopen' && !boss) return forbid();
    if (op !== 'reopen' && user.role !== 'worker') return forbid();
    const workerId = user.worker_id; // не из тела запроса: работник не может отметить за другого
    const found = await one(`select id from orders where doc->'actions' @> $1::jsonb`, [JSON.stringify([{ id: parts[1] }])]);
    if (!found) return json(404, { error: 'not found' });
    let action;
    await withOrder(found.id, async (order, t) => {
      action = order.actions.find(x => x.id === parts[1]);
      if (!action) fail(404, 'not found');
      if (op === 'join') {
        if (!(await t('select 1 as x from workers where id = $1', [workerId])).length) fail(400, 'unknown worker');
        if (action.status === 'done') fail(409, 'already done');
        if (!action.assignees.some(x => x.workerId === workerId)) {
          action.assignees.push({ workerId, startedAt: now() });
          action.status = 'progress';
        }
      } else if (op === 'leave') {
        action.assignees = action.assignees.filter(x => x.workerId !== workerId);
        if (action.status !== 'done') action.status = action.assignees.length ? 'progress' : 'open';
      } else if (op === 'finish') {
        if (action.status === 'done') fail(409, 'already done');
        if (!action.assignees.some(x => x.workerId === workerId)) action.assignees.push({ workerId, startedAt: now() });
        action.status = 'done';
        action.finishedBy = workerId;
        action.finishedAt = now();
        action.finishComment = str(body.comment);
        action.finishPhotos = photos(body.photos);
      } else if (op === 'reopen') {
        action.status = action.assignees.length ? 'progress' : 'open';
        action.finishedBy = null;
        action.finishedAt = null;
        action.finishComment = '';
        action.finishPhotos = [];
      } else fail(404, 'unknown op');
      order.updatedAt = now();
    });
    await broadcastChange();
    return json(200, action);
  }

  return json(404, { error: 'not found' });
}

// ---------- поток событий (на своём компьютере, без Pusher) ----------
function eventStream(req, user) {
  let ctrlRef;
  const stream = new ReadableStream({
    start(ctrl) {
      ctrlRef = ctrl;
      ctrl.enqueue(new TextEncoder().encode('retry: 2000\n\n'));
      addClient(user.login, ctrl);
      markOnline(user.login, true);
      req.signal.addEventListener('abort', () => { removeClient(ctrl); markOnline(user.login, false); try { ctrl.close(); } catch {} });
    },
    cancel() { removeClient(ctrlRef); markOnline(user.login, false); },
  });
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive' } });
}
export { ROLES };
