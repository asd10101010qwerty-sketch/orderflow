// Живые обновления.
// С Pusher (переменные PUSHER_APP_ID, PUSHER_KEY, PUSHER_SECRET, PUSHER_CLUSTER) — у каждой учётной записи
// свой канал с секретным именем: события чата получают только участники.
// Без Pusher на своём компьютере — поток событий /api/events из этого же процесса.
// Без Pusher на Vercel — страница сама опрашивает сервер раз в несколько секунд.
import crypto from 'node:crypto';
import { q } from './db.js';
import { now } from './util.js';

const P = {
  id: process.env.PUSHER_APP_ID, key: process.env.PUSHER_KEY,
  secret: process.env.PUSHER_SECRET, cluster: process.env.PUSHER_CLUSTER || 'eu',
};
export const pusherOn = () => !!(P.id && P.key && P.secret);
export function clientConfig(user) {
  if (pusherOn()) return { mode: 'pusher', key: P.key, cluster: P.cluster, channel: 'of-' + user.rt };
  // OF_RT_MODE=poll|sse — принудительно (для проверки режима хостинга на своём компьютере)
  const forced = ['poll', 'sse'].includes(process.env.OF_RT_MODE) ? process.env.OF_RT_MODE : null;
  return { mode: forced || (process.env.VERCEL ? 'poll' : 'sse') };
}

// ---------- поток событий в этом процессе ----------
const G = globalThis.__ofbus ||= { clients: new Map() }; // контроллер -> логин
export function addClient(login, ctrl) { G.clients.set(ctrl, login); }
export function removeClient(ctrl) { G.clients.delete(ctrl); }
const enc = new TextEncoder();
function localSend(logins, event, data) {
  const set = logins ? new Set(logins) : null;
  const chunk = enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  for (const [ctrl, login] of G.clients) {
    if (set && !set.has(login)) continue;
    try { ctrl.enqueue(chunk); } catch { G.clients.delete(ctrl); }
  }
}
setInterval(() => { const c = enc.encode(': ping\n\n'); for (const ctrl of G.clients.keys()) { try { ctrl.enqueue(c); } catch { G.clients.delete(ctrl); } } }, 25000).unref?.();

// ---------- Pusher (REST API, без сторонних пакетов) ----------
async function pusherTrigger(channels, event, data) {
  let body = JSON.stringify(data);
  // ограничение Pusher — 10 КБ на событие: большое сообщение отправляем без содержимого, страница дозагрузит его сама
  if (body.length > 9000 && data.message) body = JSON.stringify({ ...data, message: undefined });
  for (let i = 0; i < channels.length; i += 90) {
    const payload = JSON.stringify({ name: event, channels: channels.slice(i, i + 90), data: body });
    const md5 = crypto.createHash('md5').update(payload).digest('hex');
    const params = `auth_key=${P.key}&auth_timestamp=${Math.floor(Date.now() / 1000)}&auth_version=1.0&body_md5=${md5}`;
    const pathName = `/apps/${P.id}/events`;
    const sig = crypto.createHmac('sha256', P.secret).update(`POST\n${pathName}\n${params}`).digest('hex');
    try {
      const r = await fetch(`https://api-${P.cluster}.pusher.com${pathName}?${params}&auth_signature=${sig}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload,
      });
      if (!r.ok) console.error('Pusher:', r.status, await r.text().catch(() => ''));
    } catch (e) { console.error('Pusher:', e.message); }
  }
}

// Счётчик изменений в базе: его видят все копии сайта (Vercel и компьютер), даже без Pusher.
const V = globalThis.__ofver ||= { known: null, timer: null };
async function bumpVersion() {
  const r = await q(`insert into meta (k, v) values ('ver', '1') on conflict (k) do update set v = (meta.v::bigint + 1)::text returning v`);
  V.known = r[0].v;
}
export async function currentVersion() {
  const r = await q(`select v from meta where k = 'ver'`);
  return r[0] ? r[0].v : '0';
}
// Сайт на своём компьютере: изменения, сделанные в другой копии сайта (например, на Vercel), рассылаются своим страницам.
if (!V.timer) {
  V.timer = setInterval(async () => {
    if (pusherOn() || process.env.VERCEL || !G.clients.size) return;
    try {
      const v = await currentVersion();
      if (V.known !== null && v !== V.known) localSend(null, 'sync', { ver: v });
      V.known = v;
    } catch { /* база временно недоступна — попробуем через 2 секунды */ }
  }, 2000);
  V.timer.unref?.();
}

// logins = null — всем
export async function publish(logins, event, data) {
  if (event === 'change' || (event === 'chat' && data.type !== 'typing')) await bumpVersion().catch(() => {});
  if (pusherOn()) {
    const rows = logins
      ? await q('select rt from users where login = any($1) and not disabled', [logins])
      : await q('select rt from users where not disabled');
    if (rows.length) await pusherTrigger(rows.map(r => 'of-' + r.rt), event, data);
    return;
  }
  localSend(logins, event, data);
}
export const broadcastChange = () => publish(null, 'change', { at: Date.now() });

// при потоке событий «в сети» = есть открытое подключение
const ON = globalThis.__ofon ||= new Map();
export async function markOnline(login, up) {
  const n = (ON.get(login) || 0) + (up ? 1 : -1);
  if (n > 0) ON.set(login, n); else ON.delete(login);
  if (up && n === 1) {
    await q('insert into presence (login, last_seen) values ($1, now()) on conflict (login) do update set last_seen = now()', [login]).catch(() => {});
    await publish(null, 'presence', { id: login, online: true, lastSeen: now() }).catch(() => {});
  }
  if (!up && n <= 0) {
    await q('insert into presence (login, last_seen) values ($1, now()) on conflict (login) do update set last_seen = now()', [login]).catch(() => {});
    await publish(null, 'presence', { id: login, online: false, lastSeen: now() }).catch(() => {});
  }
}
export const sseOnline = (login) => ON.has(login);
