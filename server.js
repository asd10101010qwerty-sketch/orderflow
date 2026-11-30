// OrderFlow — локальный сервер без зависимостей.
// Внутренняя база: data/db.json, фотографии: data/uploads.
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3500;
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const DATA = path.join(ROOT, 'data');
const UPLOADS = path.join(DATA, 'uploads');
const DB_FILE = path.join(DATA, 'db.json');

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
process.on('SIGINT', () => { flushSave(); process.exit(0); });
process.on('SIGTERM', () => { flushSave(); process.exit(0); });

const uid = () => crypto.randomBytes(6).toString('hex');
const now = () => new Date().toISOString();
const str = (v, max = 4000) => (v == null ? '' : String(v)).slice(0, max).trim();
const num = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : 0; };
const photos = (arr) => Array.isArray(arr) ? arr.filter(p => typeof p === 'string' && p.startsWith('/uploads/')).slice(0, 30) : [];
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
const prio = (p) => PRIORITIES.includes(p) ? p : 'normal';
const SIZES = ['small', 'medium', 'large'];
const size = (v) => SIZES.includes(v) ? v : '';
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

function cleanOrder(input, prev) {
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
    price: num(input.price),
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

// ---------- SSE ----------
const clients = new Set();
function broadcast() {
  for (const res of clients) res.write(`event: change\ndata: ${Date.now()}\n\n`);
}
setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 25000);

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
  '.json': 'application/json', '.ico': 'image/x-icon',
};
function serveFile(res, base, rel) {
  const file = path.normalize(path.join(base, rel));
  if (!file.startsWith(base)) { res.writeHead(403); return res.end(); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': base === UPLOADS ? 'public, max-age=31536000' : 'no-cache',
    });
    fs.createReadStream(file).pipe(res);
  });
}

// ---------- API ----------
async function api(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // убираем "api"
  const m = req.method;

  if (m === 'GET' && parts[0] === 'state') return send(res, 200, db);

  if (m === 'GET' && parts[0] === 'events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write('retry: 2000\n\n');
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }

  const body = (m === 'POST' || m === 'PUT') ? await readBody(req) : {};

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
      save(); broadcast();
      return send(res, 200, w);
    }
    if (m === 'DELETE' && parts[1]) {
      db.workers = db.workers.filter(x => x.id !== parts[1]);
      for (const o of db.orders) for (const a of o.actions) {
        a.assignees = a.assignees.filter(x => x.workerId !== parts[1]);
      }
      save(); broadcast();
      return send(res, 200, { ok: true });
    }
  }

  // заказы
  if (parts[0] === 'orders') {
    if (m === 'POST' && !parts[1]) {
      const o = cleanOrder(body);
      db.orders.unshift(o); save(); broadcast();
      return send(res, 200, o);
    }
    const idx = db.orders.findIndex(x => x.id === parts[1]);
    if (idx < 0) return send(res, 404, { error: 'not found' });
    if (m === 'PUT') {
      const o = cleanOrder(body, db.orders[idx]);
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
    const workerId = str(body.workerId, 40);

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

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (url.pathname.startsWith('/uploads/')) return serveFile(res, UPLOADS, decodeURIComponent(url.pathname.slice(9)));
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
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
  console.log('\n  Не закрывайте это окно, пока работаете.\n');
  if (process.env.OF_OPEN) require('child_process').exec(`start "" http://localhost:${PORT}`);
});
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.log(`\n  OrderFlow уже запущен. Открываю http://localhost:${PORT}\n`);
    if (process.env.OF_OPEN) require('child_process').exec(`start "" http://localhost:${PORT}`);
  } else console.error(e);
});
