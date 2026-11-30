// OrderFlow — локальный сервер без зависимостей.
// Внутренняя база: data/db.json, фотографии: data/uploads,
// учётные записи: data/users.json (пароли только в виде хешей scrypt), сессии: data/sessions.json,
// чат: data/chat.json (см. chat.js).
//
// Управление входом (из папки проекта):
//   node server.js add-user <логин> <пароль> <director|deputy|worker>   — добавить или сменить пароль
//   node server.js remove-user <логин>
//   node server.js list-users
//
// Настройки через переменные окружения (для хостинга):
//   PORT                порт (по умолчанию 3500)
//   OF_DATA             папка данных, например /data на постоянном диске хостинга
//   OF_ADMIN_LOGIN, OF_ADMIN_PASSWORD   создать директора при первом запуске, если учётных записей нет
//   OF_ALLOWED_ORIGINS  адреса отдельного мобильного приложения через запятую (CORS), например https://localhost
//   OF_TRUST_PROXY=1    сервер стоит за прокси хостинга: брать IP клиента из X-Forwarded-For
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3500;
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const DATA = process.env.OF_DATA ? path.resolve(process.env.OF_DATA) : path.join(ROOT, 'data');
const UPLOADS = path.join(DATA, 'uploads');
const DB_FILE = path.join(DATA, 'db.json');
const USERS_FILE = path.join(DATA, 'users.json');
const SESS_FILE = path.join(DATA, 'sessions.json');

fs.mkdirSync(UPLOADS, { recursive: true });

// ---------- база данных ----------
let db = { workers: [], orders: [] };
try {
  if (fs.existsSync(DB_FILE)) db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
} catch (e) {
  console.error('Не удалось прочитать db.json, создаю резервную копию', e.message);
  try { fs.copyFileSync(DB_FILE, DB_FILE + '.broken-' + Date.now()); } catch {}
}
db.workers ||= [];
db.orders ||= [];

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, DB_FILE);
  }, 50);
}
function flushSave() {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}
process.on('SIGINT', () => { flushSave(); chat.flush(); process.exit(0); });
process.on('SIGTERM', () => { flushSave(); chat.flush(); process.exit(0); });

const uid = () => crypto.randomBytes(6).toString('hex');
const now = () => new Date().toISOString();
const str = (v, max = 4000) => (v == null ? '' : String(v)).slice(0, max).trim();
const num = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : 0; };

// ---------- учётные записи ----------
const ROLES = ['director', 'deputy', 'worker'];
const readJson = (file, fallback) => { try { return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback; } catch (e) { console.error('Не удалось прочитать', path.basename(file), e.message); return fallback; } };
const writeJson = (file, obj) => { const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(obj, null, 2)); fs.renameSync(tmp, file); };
let users = readJson(USERS_FILE, { users: [] }).users || [];
const saveUsers = () => writeJson(USERS_FILE, { users });
function bootstrapAdmin() {
  const login = (process.env.OF_ADMIN_LOGIN || '').trim().toLowerCase(), pw = process.env.OF_ADMIN_PASSWORD || '';
  if (users.length || !login || !pw) return;
  const salt = crypto.randomBytes(16).toString('hex');
  users.push({ login, role: 'director', salt, hash: hashPw(pw, salt), workerId: null, createdAt: now() });
  saveUsers();
  console.log('  Создан директор из OF_ADMIN_LOGIN:', login);
}
// Логин без учёта регистра; телефон можно вводить с пробелами, скобками и кодом +998.
function normLogin(v) {
  let s = String(v == null ? '' : v).trim().toLowerCase();
  if (/^[\d\s+()-]+$/.test(s)) { s = s.replace(/\D/g, ''); if (s.length === 12 && s.startsWith('998')) s = s.slice(3); }
  return s.slice(0, 60);
}
const hashPw = (pw, salt) => crypto.scryptSync(String(pw), salt, 64).toString('hex');
function checkPw(user, pw) {
  const a = Buffer.from(hashPw(pw, user.salt), 'hex'), b = Buffer.from(user.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const findUser = (login) => users.find(u => u.login === normLogin(login));
// У каждого входа работника есть карточка в списке работников.
function ensureWorkerFor(user) {
  if (user.role !== 'worker') return null;
  let w = db.workers.find(x => x.id === user.workerId);
  if (!w) {
    const n = db.workers.reduce((m, x) => Math.max(m, x.num || 0), 0) + 1;
    w = { id: uid(), num: n, name: '', position: '', phone: /^\d+$/.test(user.login) ? user.login : '', createdAt: now() };
    db.workers.push(w); user.workerId = w.id; saveUsers(); save();
  }
  return w;
}

const meInfo = (u, w) => ({ login: u.login, role: u.role, workerId: w ? w.id : null, profile: u.profile || { name: '', about: '', avatar: '' } });

// ---------- сессии (в файле хранится только хеш токена) ----------
const SESSION_DAYS = 30;
const tokenHash = (t) => crypto.createHash('sha256').update(t).digest('hex');
let sessions = readJson(SESS_FILE, {});
const saveSessions = () => writeJson(SESS_FILE, sessions);
function dropExpired() {
  let changed = false;
  for (const [k, v] of Object.entries(sessions)) if (v.exp < Date.now()) { delete sessions[k]; changed = true; }
  if (changed) saveSessions();
}
dropExpired();
bootstrapAdmin();
function newSession(user) {
  const token = crypto.randomBytes(32).toString('base64url');
  const mediaKey = crypto.randomBytes(24).toString('base64url');
  sessions[tokenHash(token)] = { login: user.login, exp: Date.now() + SESSION_DAYS * 864e5, media: tokenHash(mediaKey) };
  saveSessions();
  return { token, mediaKey };
}
function requestToken(req) {
  const auth = /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.authorization || '');
  if (auth) return auth[1];
  const m = /(?:^|;\s*)of_s=([A-Za-z0-9_-]+)/.exec(req.headers.cookie || '');
  return m ? m[1] : null;
}
const liveUser = (s) => { if (!s || s.exp < Date.now()) return null; const u = findUser(s.login); return u && !u.disabled ? u : null; };
// Возвращает пользователя текущего запроса или null.
function sessionUser(req) {
  const tok = requestToken(req);
  return tok ? liveUser(sessions[tokenHash(tok)]) : null;
}
// Фото в мобильном приложении: /uploads/x.jpg?k=<mediaKey>
function mediaUser(url) {
  const k = url.searchParams.get('k');
  if (!k) return null;
  const h = tokenHash(k);
  return liveUser(Object.values(sessions).find(s => s.media === h));
}
// Живые обновления в мобильном приложении: EventSource не шлёт заголовки,
// поэтому приложение берёт одноразовый билет на 60 секунд.
const tickets = new Map(); // хеш билета -> { login, exp }
function newTicket(user) {
  const t = crypto.randomBytes(24).toString('base64url');
  tickets.set(tokenHash(t), { login: user.login, exp: Date.now() + 60000 });
  return t;
}
function ticketUser(url) {
  const t = url.searchParams.get('ticket');
  if (!t) return null;
  const h = tokenHash(t), rec = tickets.get(h);
  tickets.delete(h);
  return liveUser(rec);
}
setInterval(() => { for (const [k, v] of tickets) if (v.exp < Date.now()) tickets.delete(k); }, 60000).unref();
const isHttps = (req) => req.socket.encrypted || (TRUST_PROXY && /^https/i.test(req.headers['x-forwarded-proto'] || ''));
const sessionCookie = (req, token, maxAge) => `of_s=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${isHttps(req) ? '; Secure' : ''}`;
const TRUST_PROXY = process.env.OF_TRUST_PROXY === '1';
const clientIp = (req) => (TRUST_PROXY && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || '';
function dropSessionsOf(login) {
  for (const [k, v] of Object.entries(sessions)) if (v.login === login) delete sessions[k];
  saveSessions();
}

// ---------- защита от подбора пароля ----------
const FAIL_LIMIT = 8, FAIL_WINDOW = 15 * 60 * 1000;
const fails = new Map(); // ip -> [время неудачных попыток]
function tooManyFails(ip) {
  const list = (fails.get(ip) || []).filter(t => Date.now() - t < FAIL_WINDOW);
  fails.set(ip, list);
  return list.length >= FAIL_LIMIT;
}
const noteFail = (ip) => fails.set(ip, [...(fails.get(ip) || []), Date.now()]);

// ---------- команды управления входом ----------
if (['add-user', 'remove-user', 'list-users'].includes(process.argv[2])) {
  const [cmd, rawLogin, pw, role] = process.argv.slice(2);
  const login = normLogin(rawLogin);
  if (cmd === 'list-users') {
    for (const u of users) console.log(`${u.login.padEnd(16)} ${u.role}${u.disabled ? ' (отключён)' : ''}`);
  } else if (cmd === 'add-user') {
    if (!login || !pw || !ROLES.includes(role)) { console.log('Использование: node server.js add-user <логин> <пароль> <director|deputy|worker>'); process.exit(1); }
    const salt = crypto.randomBytes(16).toString('hex');
    const u = findUser(login);
    if (u) { Object.assign(u, { salt, hash: hashPw(pw, salt), role, disabled: false }); dropSessionsOf(login); console.log('Пароль обновлён:', login); }
    else { users.push({ login, role, salt, hash: hashPw(pw, salt), workerId: null, createdAt: now() }); console.log('Добавлен:', login, role); }
    saveUsers();
  } else if (cmd === 'remove-user') {
    users = users.filter(u => u.login !== login); saveUsers(); dropSessionsOf(login); console.log('Удалён:', login);
  }
  process.exit(0);
}
const photos = (arr) => Array.isArray(arr) ? arr.filter(p => typeof p === 'string' && p.startsWith('/uploads/')).slice(0, 30) : [];
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
const prio = (p) => PRIORITIES.includes(p) ? p : 'normal';
const SIZES = ['small', 'medium', 'large'];
const size = (v) => SIZES.includes(v) ? v : '';
// Должен совпадать со списком AVATARS в public/app.js.
const AVATAR_PRESETS = ['hammer', 'wrench', 'ruler', 'scissors', 'paintbrush', 'sofa', 'truck', 'helmet', 'star', 'heart', 'leaf', 'zap'];
const avatarVal = (v) => {
  if (typeof v !== 'string' || !v) return '';
  if (v.startsWith('p:') && AVATAR_PRESETS.includes(v.slice(2))) return v;
  return photos([v])[0] || '';
};
const hex = (v) => /^#[0-9a-f]{6}$/i.test(v || '') ? v.toLowerCase() : '';

function findAction(actionId) {
  for (const o of db.orders) {
    const a = o.actions.find(x => x.id === actionId);
    if (a) return { order: o, action: a };
  }
  return null;
}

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

// canMoney: менять цену может только директор; оплаты меняются отдельными запросами.
function cleanOrder(input, prev, canMoney) {
  const prevActions = prev ? prev.actions : [];
  const actions = (Array.isArray(input.actions) ? input.actions : []).slice(0, 200)
    .map(a => cleanAction(a, prevActions.find(p => p.id === a.id)));
  return {
    id: prev ? prev.id : uid(),
    number: prev ? prev.number : (db.orders.reduce((m, o) => Math.max(m, o.number || 0), 0) + 1),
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
    color: hex(input.color),
    colorName: str(input.colorName, 60),
    size: size(input.size),
    description: str(input.description),
    note: str(input.note),
    photos: photos(input.photos),
    actions,
    createdBy: str(input.createdBy, 20) || (prev ? prev.createdBy : 'director'),
    createdAt: prev ? prev.createdAt : now(),
    updatedAt: now(),
  };
}

// Цена и оплаты видит только директор.
function withoutMoney(d) {
  return { ...d, orders: d.orders.map(({ price, payments, ...o }) => o) };
}

// ---------- SSE ----------
const clients = new Map(); // ответ -> логин
function broadcast() {
  for (const res of clients.keys()) res.write(`event: change\ndata: ${Date.now()}\n\n`);
}
// событие только для этих учётных записей (сообщения чата не уходят посторонним)
function pushTo(logins, event, data) {
  const set = new Set(logins), line = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const [res, login] of clients) if (set.has(login)) res.write(line);
}
function pushAll(event, data) {
  const line = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients.keys()) res.write(line);
}
setInterval(() => { for (const res of clients.keys()) res.write(': ping\n\n'); }, 25000);

// ---------- чат ----------
// имя и аватар для чата: у работника — из карточки, у руководства — из профиля учётной записи
function personOf(u) {
  if (u.role === 'worker') {
    const w = ensureWorkerFor(u);
    return { name: w.name || '', avatar: w.avatar || '', about: w.position || '', num: w.num, workerId: w.id };
  }
  const p = u.profile || {};
  return { name: p.name || '', avatar: p.avatar || '', about: p.about || '' };
}
const chat = require('./chat')({
  DATA, str, photos, uid, now, readJson, writeJson, personOf,
  activeUsers: () => users.filter(u => !u.disabled),
  push: pushTo, pushAll,
});

// ---------- HTTP helpers ----------
function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req, limit = 25 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(new Error('too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch { reject(new Error('bad json')); }
    });
    req.on('error', reject);
  });
}
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.json': 'application/json', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.apk': 'application/vnd.android.package-archive',
};
function serveFile(res, base, rel) {
  const file = path.normalize(path.join(base, rel));
  if (!file.startsWith(base)) { res.writeHead(403); return res.end(); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('Not found'); }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': base === UPLOADS ? 'private, max-age=31536000' : 'no-cache',
      ...(ext === '.apk' ? { 'Content-Disposition': 'attachment; filename="OrderFlow.apk"' } : {}),
    });
    fs.createReadStream(file).pipe(res);
  });
}

// ---------- API ----------
async function api(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // убираем "api"
  const m = req.method;
  const ip = clientIp(req);

  if (m === 'GET' && parts[0] === 'health') return send(res, 200, { ok: true });

  // вход
  if (m === 'POST' && parts[0] === 'login') {
    if (tooManyFails(ip)) return send(res, 429, { error: 'too_many' });
    const body = await readBody(req, 4096);
    const u = findUser(body.login);
    // для несуществующего логина тоже считаем хеш, чтобы время ответа не выдавало, есть ли такой логин
    const ok = u ? checkPw(u, body.password || '') : (hashPw(body.password || '', 'x'), false);
    if (!ok || u.disabled) { noteFail(ip); return send(res, 401, { error: 'bad_credentials' }); }
    fails.delete(ip);
    const w = ensureWorkerFor(u);
    const sess = newSession(u);
    // сайту — cookie, недоступная скриптам; мобильному приложению — токен в ответе
    if (body.client === 'app') return send(res, 200, { ...meInfo(u, w), token: sess.token, mediaKey: sess.mediaKey });
    res.setHeader('Set-Cookie', sessionCookie(req, sess.token, SESSION_DAYS * 86400));
    return send(res, 200, meInfo(u, w));
  }
  if (m === 'POST' && parts[0] === 'logout') {
    const tok = requestToken(req);
    if (tok && sessions[tokenHash(tok)]) { delete sessions[tokenHash(tok)]; saveSessions(); }
    res.setHeader('Set-Cookie', sessionCookie(req, '', 0));
    return send(res, 200, { ok: true });
  }

  // всё остальное — только после входа (живые обновления приложения — по билету)
  const user = sessionUser(req) || (m === 'GET' && parts[0] === 'events' ? ticketUser(url) : null);
  if (!user) return send(res, 401, { error: 'auth_required' });
  const boss = user.role === 'director' || user.role === 'deputy';
  const forbid = () => send(res, 403, { error: 'forbidden' });

  if (m === 'POST' && parts[0] === 'events-ticket') return send(res, 200, { ticket: newTicket(user) });
  if (m === 'GET' && parts[0] === 'me') {
    return send(res, 200, meInfo(user, ensureWorkerFor(user)));
  }
  // свой профиль: работник меняет свою карточку, руководство — профиль своей учётной записи
  if (m === 'PUT' && parts[0] === 'profile') {
    const body = await readBody(req, 64 * 1024);
    const next = { name: str(body.name, 80), about: str(body.about, 300), avatar: avatarVal(body.avatar) };
    if (user.role === 'worker') {
      const w = ensureWorkerFor(user);
      Object.assign(w, next, { position: str(body.position, 80) });
      save(); broadcast();
    } else {
      user.profile = next; saveUsers();
    }
    pushAll('chat', { type: 'chats' }); // новое имя и аватар в чате
    return send(res, 200, meInfo(user, ensureWorkerFor(user)));
  }
  if (m === 'GET' && parts[0] === 'state') return send(res, 200, user.role === 'director' ? db : withoutMoney(db));

  if (m === 'GET' && parts[0] === 'events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write('retry: 2000\n\n');
    clients.set(res, user.login);
    chat.connected(user.login);
    req.on('close', () => { clients.delete(res); chat.disconnected(user.login); });
    return;
  }

  const body = (m === 'POST' || m === 'PUT') ? await readBody(req) : {};

  // чат
  if (parts[0] === 'chat') return chat.handle(m, parts.slice(1), user, body, (code, obj) => send(res, code, obj), url);

  // фото
  if (m === 'POST' && parts[0] === 'upload') {
    const match = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(body.data || '');
    if (!match) return send(res, 400, { error: 'bad image' });
    const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
    const name = `${Date.now()}-${uid()}.${ext}`;
    fs.writeFileSync(path.join(UPLOADS, name), Buffer.from(match[2], 'base64'));
    return send(res, 200, { url: '/uploads/' + name });
  }

  // работники
  if (parts[0] === 'workers') {
    if (!boss) return forbid();
    if (m === 'DELETE' && user.role !== 'director') return forbid();
    if (m === 'POST' && !parts[1]) {
      const name = str(body.name, 80);
      if (!name && !body.auto) return send(res, 400, { error: 'name required' });
      const num = db.workers.reduce((m, x) => Math.max(m, x.num || 0), 0) + 1;
      const w = { id: uid(), num, name, position: str(body.position, 80), phone: str(body.phone, 40), createdAt: now() };
      db.workers.push(w); save(); broadcast();
      return send(res, 200, w);
    }
    if (m === 'PUT' && parts[1]) {
      const w = db.workers.find(x => x.id === parts[1]);
      if (!w) return send(res, 404, { error: 'not found' });
      if (body.name != null) w.name = str(body.name, 80) || w.name;
      if (body.position != null) w.position = str(body.position, 80);
      if (body.phone != null) w.phone = str(body.phone, 40);
      if (body.about != null) w.about = str(body.about, 300);
      if (body.avatar != null) w.avatar = avatarVal(body.avatar);
      save(); broadcast();
      return send(res, 200, w);
    }
    if (m === 'DELETE' && parts[1]) {
      db.workers = db.workers.filter(x => x.id !== parts[1]);
      for (const u of users) if (u.workerId === parts[1]) { u.disabled = true; dropSessionsOf(u.login); }
      saveUsers();
      for (const o of db.orders) for (const a of o.actions) {
        a.assignees = a.assignees.filter(x => x.workerId !== parts[1]);
      }
      save(); broadcast();
      return send(res, 200, { ok: true });
    }
  }

  // заказы
  if (parts[0] === 'orders') {
    if (!boss) return forbid();
    if (m === 'DELETE' && user.role !== 'director') return forbid();
    if (m === 'POST' && !parts[1]) {
      const o = cleanOrder(body, null, user.role === 'director');
      db.orders.unshift(o); save(); broadcast();
      return send(res, 200, o);
    }
    const idx = db.orders.findIndex(x => x.id === parts[1]);
    if (idx < 0) return send(res, 404, { error: 'not found' });
    // оплаты по заказу — только директор
    if (parts[2] === 'payments') {
      if (user.role !== 'director') return forbid();
      const order = db.orders[idx];
      if (!Array.isArray(order.payments)) order.payments = [];
      if (m === 'POST' && !parts[3]) {
        const amount = Math.round(num(body.amount));
        if (!(amount > 0) || amount > 1e12) return send(res, 400, { error: 'bad amount' });
        const p = {
          id: uid(), amount,
          date: /^\d{4}-\d{2}-\d{2}$/.test(body.date || '') ? body.date : now().slice(0, 10),
          method: ['cash', 'card', 'transfer'].includes(body.method) ? body.method : 'cash',
          note: str(body.note, 300), createdAt: now(),
        };
        order.payments.push(p); order.updatedAt = now();
        save(); broadcast();
        return send(res, 200, p);
      }
      if (m === 'DELETE' && parts[3]) {
        const before = order.payments.length;
        order.payments = order.payments.filter(p => p.id !== parts[3]);
        if (order.payments.length === before) return send(res, 404, { error: 'not found' });
        order.updatedAt = now();
        save(); broadcast();
        return send(res, 200, { ok: true });
      }
      return send(res, 404, { error: 'not found' });
    }
    if (m === 'PUT') {
      const o = cleanOrder(body, db.orders[idx], user.role === 'director');
      db.orders[idx] = o; save(); broadcast();
      return send(res, 200, o);
    }
    if (m === 'DELETE') {
      db.orders.splice(idx, 1); save(); broadcast();
      return send(res, 200, { ok: true });
    }
  }

  // действия
  if (parts[0] === 'actions' && parts[1] && m === 'POST') {
    const found = findAction(parts[1]);
    if (!found) return send(res, 404, { error: 'not found' });
    const { order, action } = found;
    const op = parts[2];
    if (op === 'reopen' && !boss) return forbid();
    if (op !== 'reopen' && user.role !== 'worker') return forbid();
    const workerId = user.workerId; // не из тела запроса: работник не может отметить за другого

    if (op === 'join') {
      if (!db.workers.some(w => w.id === workerId)) return send(res, 400, { error: 'unknown worker' });
      if (action.status === 'done') return send(res, 409, { error: 'already done' });
      if (!action.assignees.some(x => x.workerId === workerId)) {
        action.assignees.push({ workerId, startedAt: now() });
        action.status = 'progress';
      }
    } else if (op === 'leave') {
      action.assignees = action.assignees.filter(x => x.workerId !== workerId);
      if (action.status !== 'done') action.status = action.assignees.length ? 'progress' : 'open';
    } else if (op === 'finish') {
      if (action.status === 'done') return send(res, 409, { error: 'already done' });
      if (!action.assignees.some(x => x.workerId === workerId)) {
        action.assignees.push({ workerId, startedAt: now() });
      }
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
    } else {
      return send(res, 404, { error: 'unknown op' });
    }
    order.updatedAt = now();
    save(); broadcast();
    return send(res, 200, action);
  }

  return send(res, 404, { error: 'not found' });
}

const ALLOWED_ORIGINS = (process.env.OF_ALLOWED_ORIGINS || '').split(',').map(x => x.trim()).filter(Boolean);
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    // CORS только для явно разрешённых адресов приложения; вход там по токену, без cookie
    const origin = req.headers.origin;
    if (origin && ALLOWED_ORIGINS.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      res.setHeader('Access-Control-Max-Age', '86400');
      if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    }
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (url.pathname.startsWith('/uploads/')) {
      if (!sessionUser(req) && !mediaUser(url)) { res.writeHead(401); return res.end(); }
      return serveFile(res, UPLOADS, decodeURIComponent(url.pathname.slice(9)));
    }
    // страницы приложения (/work/orders, /workers, ...) — без расширения: отдаём оболочку, путь разбирает app.js
    const rel = url.pathname === '/' || !path.extname(url.pathname) ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
    return serveFile(res, PUBLIC, rel);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(res, 500, { error: e.message });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  const ips = Object.values(os.networkInterfaces()).flat()
    .filter(i => i && i.family === 'IPv4' && !i.internal).map(i => i.address);
  console.log('\n  OrderFlow запущен');
  console.log(`  Этот компьютер:   http://localhost:${PORT}`);
  for (const ip of ips) console.log(`  Телефоны в сети:  http://${ip}:${PORT}`);
  if (!users.length) console.log('\n  ВНИМАНИЕ: нет ни одной учётной записи. Добавьте директора:\n  node server.js add-user <логин> <пароль> director');
  console.log('\n  Не закрывайте это окно, пока работаете.\n');
  if (process.env.OF_OPEN) require('child_process').exec(`start "" http://localhost:${PORT}`);
});
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.log(`\n  OrderFlow уже запущен. Открываю http://localhost:${PORT}\n`);
    if (process.env.OF_OPEN) require('child_process').exec(`start "" http://localhost:${PORT}`);
  } else console.error(e);
});
