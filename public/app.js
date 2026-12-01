/* OrderFlow — клиентская часть (vanilla JS) */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const S = {
  db: { workers: [], orders: [] },
  role: null, workerId: null, login: '', profile: { name: '', about: '', avatar: '' },
  authChecked: false, loginErr: '', showPw: false,
  installOpen: location.pathname === '/install' || location.hash === '#install', installPlat: null, apk: null, installEvt: null,
  lang: localStorage.getItem('of_lang') || 'ru',
  view: null, orderId: null, orderNum: null, chatId: null, period: 'month',
  prio: 'all', sort: 'new', gi: 0, taskFilter: 'all', q: '',
  online: false, loaded: false,
  prev: {},
};
if (!I18N[S.lang]) S.lang = 'ru';
localStorage.removeItem('of_role'); localStorage.removeItem('of_worker');

/* ---------- утилиты ---------- */
const t = (k) => (I18N[S.lang] && I18N[S.lang][k]) ?? I18N.ru[k] ?? k;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const loc = () => LOCALES[S.lang] || 'ru-RU';
function safeFmt(fn, fallback) { try { return fn(); } catch { return fallback; } }
const pad = (n) => String(n).padStart(2, '0');
const todayYMD = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const isOverdue = (ymd) => !!ymd && ymd < todayYMD();
const fmtD = (ymd) => ymd ? safeFmt(() => new Date(ymd + 'T00:00').toLocaleDateString(loc(), { day: 'numeric', month: 'short', year: 'numeric' }), ymd) : '';
const fmtDT = (iso) => iso ? safeFmt(() => new Date(iso).toLocaleString(loc(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }), iso) : '';
function fmtTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (d.toDateString() === new Date().toDateString()) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return fmtDT(iso);
}
const fmtNum = (n) => safeFmt(() => Number(n).toLocaleString(loc()), String(n));

const W = (id) => S.db.workers.find(w => w.id === id);
const allActions = () => S.db.orders.flatMap(o => o.actions.map((a, idx) => ({ o, a, idx })));
function findAct(id) { return allActions().find(x => x.a.id === id); }
function orderStatus(o) {
  const a = o.actions;
  if (!a.length) return 'new';
  if (a.every(x => x.status === 'done')) return 'done';
  if (a.some(x => x.status !== 'open')) return 'progress';
  return 'new';
}
const isMine = (a) => a.assignees.some(x => x.workerId === S.workerId);
const myActive = () => allActions().filter(x => x.a.status !== 'done' && isMine(x.a));
const myDone = () => allActions().filter(x => x.a.status === 'done' && isMine(x.a));
function workingPeople(list) {
  const ids = new Set();
  list.forEach(({ a }) => { if (a.status !== 'done') a.assignees.forEach(x => ids.add(x.workerId)); });
  return [...ids].map(W).filter(Boolean);
}
function hue(s) { let h = 0; for (const c of s || '') h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
const initials = (n) => (n || '?').trim().split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase();
const nm = (w) => w ? (w.name || `${t('role_worker')} ${w.num || ''}`.trim()) : '';
// Готовые аватары: иконка на цветном круге. Список ключей совпадает с AVATAR_PRESETS в server.js.
const AVATARS = [['hammer', '#b45309'], ['wrench', '#475569'], ['ruler', '#0f766e'], ['scissors', '#be185d'], ['paintbrush', '#7c3aed'], ['sofa', '#1f5c4b'],
  ['truck', '#1d4ed8'], ['helmet', '#ca8a04'], ['star', '#c2410c'], ['heart', '#dc2626'], ['leaf', '#15803d'], ['zap', '#4338ca']];
function avatarFace(av, fallback) {
  if (av && av.startsWith('/uploads/')) return { cls: 'photo', style: '', html: `<img src="${esc(media(av))}" alt="" loading="lazy">` };
  const pre = av && av.startsWith('p:') && AVATARS.find(a => a[0] === av.slice(2));
  if (pre) return { cls: 'pre', style: `--av:${pre[1]}`, html: icon(pre[0]) };
  return { cls: '', style: '', html: fallback };
}
const avatar = (w, cls = '') => {
  if (!w) return '';
  const f = avatarFace(w.avatar, w.name ? esc(initials(w.name)) : (w.num || '?'));
  return `<span class="avatar ${cls} ${f.cls}" style="--h:${hue(w.id + (w.num || w.name))};${f.style}" title="${esc(nm(w))}">${f.html}</span>`;
};
// аватар директора / зама (их профиль хранится в учётной записи)
function bossAvatar(cls = '') {
  const pr = S.profile || {};
  const f = avatarFace(pr.avatar, pr.name ? esc(initials(pr.name)) : icon(S.role === 'director' ? 'crown' : 'shield'));
  return `<span class="avatar ${cls} ${f.cls}" style="--h:${S.role === 'director' ? 245 : 200};${f.style}">${f.html}</span>`;
}
const myAvatar = (cls = '') => S.role === 'worker' ? avatar(W(S.workerId), cls) : bossAvatar(cls);
const myName = () => S.role === 'worker' ? nm(W(S.workerId)) : (S.profile.name || t('role_' + S.role));
function avatarStack(ws, max = 5) {
  if (!ws.length) return '';
  const extra = ws.length - max;
  return `<div class="stack">${ws.slice(0, max).map(w => avatar(w, 'sm')).join('')}${extra > 0 ? `<span class="avatar sm more">+${extra}</span>` : ''}</div>`;
}
const badge = (cls, text, ic) => `<span class="badge ${cls}">${ic ? icon(ic) : '<span class="dot"></span>'}${text}</span>`;
function statusBadge(st, forAction) {
  if (st === 'done') return badge('st-done', forAction ? t('st_actionDone') : t('st_done'), 'check');
  if (st === 'progress') return `<span class="badge st-progress live-dot"><span class="dot"></span>${t('st_progress')}</span>`;
  return forAction ? badge('st-open', t('st_open')) : badge('st-new', t('st_new'));
}
const prioBadge = (p) => p && p !== 'normal' ? `<span class="badge pr-${p}">${icon(p === 'urgent' ? 'zap' : 'flag')}${t('p_' + p)}</span>` : '';
const gallery = (arr, group, sm) => arr && arr.length ? `<div class="gallery ${sm ? 'sm' : ''}">${arr.map(u => `<img src="${esc(media(u))}" loading="lazy" alt="" data-act="lightbox" data-src="${esc(u)}" data-group="${esc(group)}">`).join('')}</div>` : '';
const isBoss = () => S.role === 'director' || S.role === 'deputy';
// цены, оплаты и доходы — директор и заместитель
const seesMoney = isBoss;

/* ---------- API ---------- */
// В мобильном приложении config.js задаёт адрес сервера; вход там по токену, а не по cookie.
const API_BASE = ((window.OF_CONFIG && window.OF_CONFIG.apiBase) || '').replace(/\/$/, '');
const APP_MODE = !!API_BASE;
const auth = {
  get token() { return APP_MODE ? localStorage.getItem('of_token') || '' : ''; },
  get mediaKey() { return APP_MODE ? localStorage.getItem('of_media') || '' : ''; },
  set(token, mediaKey) { localStorage.setItem('of_token', token); localStorage.setItem('of_media', mediaKey); },
  clear() { localStorage.removeItem('of_token'); localStorage.removeItem('of_media'); },
};
// Адрес фото: в приложении — полный, с ключом доступа (тег <img> не умеет слать заголовки).
const media = (u) => APP_MODE && u && u.startsWith('/uploads/') ? `${API_BASE}${u}?k=${encodeURIComponent(auth.mediaKey)}` : u;
async function api(method, url, body) {
  const headers = body ? { 'Content-Type': 'application/json' } : {};
  if (auth.token) headers.Authorization = 'Bearer ' + auth.token;
  const r = await fetch(API_BASE + '/api' + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && url !== '/login' && S.role) { sessionEnded(); }
  if (!r.ok) { const e = new Error(j.error || r.status); e.status = r.status; throw e; }
  return j;
}
function sessionEnded() {
  auth.clear();
  S.role = null; S.workerId = null; S.view = null;
  render(false);
  toast(t('sessionEnded'), 'info');
}
// Проверяет cookie сессии при открытии приложения.
async function checkAuth() {
  try {
    const me = await api('GET', '/me');
    Object.assign(S, { role: me.role, workerId: me.workerId, login: me.login, profile: me.profile, rt: me.rt });
  } catch { /* 401 — нужен вход; сервер недоступен — тоже показываем вход */ }
  S.authChecked = true;
  render(false);
  if (S.role) startData();
}
let started = false;
function startData() {
  load(false);
  loadChats();
  if (!started) { started = true; connect(); }
}
let loadSeq = 0;
async function load(calm = true) {
  const my = ++loadSeq;
  try {
    // склад грузится вместе с заказами — только у руководства
    const [data] = await Promise.all([api('GET', '/state'), loadStockData()]);
    if (my !== loadSeq) return;
    S.db = data; S.loaded = true;
    if (S.role) render(calm);
  } catch { /* сервер недоступен — индикатор покажет */ }
}
let loadTimer = null;
function scheduleLoad() { clearTimeout(loadTimer); loadTimer = setTimeout(() => load(true), 120); }
// Живые обновления: Pusher (на хостинге), поток событий (на своём компьютере) или опрос раз в несколько секунд.
const onChange = () => scheduleLoad();
function rtEvent(name, data) {
  if (name === 'change') onChange();
  else if (name === 'chat') { try { chatEvent(data); } catch (err) { console.error(err); } }
  else if (name === 'presence') { try { presenceEvent(data); } catch {} }
  else if (name === 'sync') onSync();
}
// что-то изменилось в другой копии сайта — обновить данные, список чатов и открытую переписку
function onSync() {
  scheduleLoad();
  loadChats();
  if (S.view === 'chat' && S.chatId && typeof refreshChat === 'function') refreshChat(S.chatId);
}
function rtUp() { if (!S.online) { S.online = true; updateLive(); } scheduleLoad(); loadChats(); }
function rtDown() { if (S.online) { S.online = false; updateLive(); } }
function connect() {
  const rt = S.rt || { mode: 'sse' };
  if (rt.mode === 'pusher') return connectPusher(rt);
  if (rt.mode === 'poll') return connectPoll();
  return connectSse();
}
async function connectSse() {
  let url = API_BASE + '/api/events';
  if (APP_MODE) {
    try { url += '?ticket=' + encodeURIComponent((await api('POST', '/events-ticket')).ticket); }
    catch { rtDown(); setTimeout(connectSse, 5000); return; }
  }
  const es = new EventSource(url);
  es.onopen = rtUp;
  for (const ev of ['change', 'chat', 'presence', 'sync']) es.addEventListener(ev, (e) => { let d = {}; try { d = JSON.parse(e.data); } catch {} rtEvent(ev, d); });
  es.onerror = () => {
    rtDown();
    // билет одноразовый: при обрыве приложение берёт новый (сайт переподключается сам)
    if (APP_MODE) { es.close(); setTimeout(connectSse, 3000); }
  };
}
// Pusher: свой канал с секретным именем у каждой учётной записи; протокол — обычный WebSocket, без библиотек.
function connectPusher(rt, wait = 1000) {
  let ws;
  try { ws = new WebSocket(`wss://ws-${rt.cluster}.pusher.com/app/${rt.key}?protocol=7&client=orderflow&version=1.0`); }
  catch { setTimeout(() => connectPusher(rt, Math.min(wait * 2, 30000)), wait); return; }
  let alive = null;
  const beat = () => { clearTimeout(alive); alive = setTimeout(() => ws.close(), 150000); };
  ws.onmessage = (m) => {
    beat();
    let msg; try { msg = JSON.parse(m.data); } catch { return; }
    const data = typeof msg.data === 'string' ? (() => { try { return JSON.parse(msg.data); } catch { return {}; } })() : (msg.data || {});
    if (msg.event === 'pusher:connection_established') { ws.send(JSON.stringify({ event: 'pusher:subscribe', data: { channel: rt.channel } })); wait = 1000; }
    else if (msg.event === 'pusher_internal:subscription_succeeded') rtUp();
    else if (msg.event === 'pusher:ping') ws.send(JSON.stringify({ event: 'pusher:pong', data: {} }));
    else if (msg.event === 'pusher:error') console.error('Pusher', data);
    else if (msg.channel === rt.channel) rtEvent(msg.event, data);
  };
  ws.onclose = () => { clearTimeout(alive); rtDown(); setTimeout(() => connectPusher(rt, Math.min(wait * 2, 30000)), wait); };
  ws.onerror = () => { try { ws.close(); } catch {} };
  startPing();
}
// Без Pusher на хостинге: опрос, пока страница открыта на экране.
// раз в 3 секунды сверяемся с номером последнего изменения; всё загружаем, только если он сменился
function connectPoll() {
  let ver = null;
  const tick = async () => {
    if (document.visibilityState === 'visible' && S.role) {
      try {
        const r = await api('GET', '/sync');
        if (!S.online) { S.online = true; updateLive(); }
        if (ver !== null && r.ver !== ver) onSync();
        ver = r.ver;
      } catch { rtDown(); }
    }
    setTimeout(tick, 3000);
  };
  tick();
  // вернулись на вкладку — сразу сверить
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.role) onSync(); });
  startPing();
}
// «в сети» без постоянного подключения — отметка раз в минуту, пока страница открыта
let pingStarted = false;
function startPing() {
  if (pingStarted) return;
  pingStarted = true;
  const ping = () => { if (S.role && document.visibilityState === 'visible') api('POST', '/ping').catch(() => {}); };
  ping();
  setInterval(ping, 60000);
  document.addEventListener('visibilitychange', ping);
}
// страховка: раз в минуту сверить данные, даже если событие потерялось
setInterval(() => { if (S.role && document.visibilityState === 'visible') { scheduleLoad(); loadChats(); } }, 60000);

/* ---------- рендер ---------- */
function render(calm = false) {
  const app = $('#app');
  document.documentElement.lang = S.lang;
  // сохраняем значения и фокус полей при живом обновлении
  const vals = {};
  $$('input[id], textarea[id]', app).forEach(el => { if (el.type !== 'file') vals[el.id] = el.value; });
  const ae = document.activeElement;
  const focus = ae && ae.id && app.contains(ae) ? { id: ae.id, s: ae.selectionStart, e: ae.selectionEnd } : null;

  app.classList.toggle('calm', !!calm);
  const chatScroll = chatSaveScroll();
  const morph = calm ? captureMorph(app) : null;
  app.innerHTML = view();
  if (S.role && S.loaded && !S.installOpen) syncUrl(false);

  for (const [id, v] of Object.entries(vals)) { const el = document.getElementById(id); if (el && app.contains(el)) el.value = v; }
  if (focus) { const el = document.getElementById(focus.id); if (el) { el.focus(); try { el.setSelectionRange(focus.s, focus.e); } catch {} } }
  afterRender(calm);
  applyMorph(morph, app);
  markLoaded(app);
  chatAfterRender(chatScroll);
  document.body.classList.toggle('drawer-lock', !!S.drawer && !!$('#drawer'));
}
/* ---------- плавные изменения данных ---------- */
// Полоски (data-wkey) и числа (data-ckey) при обновлении данных не перескакивают, а плавно доезжают от старого значения.
function captureMorph(root = document) {
  const w = {}, c = {};
  // берём то, что сейчас видно на экране (а не конечное значение): если перерисовка случится посреди анимации, она продолжится без скачка
  $$('[data-wkey]', root).forEach(el => {
    const p = el.parentElement && el.parentElement.getBoundingClientRect().width;
    w[el.dataset.wkey] = p ? (el.getBoundingClientRect().width / p * 100).toFixed(2) + '%' : el.style.width;
  });
  $$('[data-ckey]', root).forEach(el => { const v = Number(String(el.textContent).replace(/[^\d-]/g, '')); c[el.dataset.ckey] = Number.isFinite(v) ? v : Number(el.dataset.count) || 0; });
  return { w, c };
}
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function applyMorph(m, root = document) {
  if (!m || reduceMotion()) return;
  $$('[data-wkey]', root).forEach(el => {
    const old = m.w[el.dataset.wkey];
    if (old == null || Math.abs(parseFloat(old) - parseFloat(el.style.width)) < 0.5) return;
    const to = el.style.width;
    el.style.animation = 'none';
    el.style.transition = 'none';
    el.style.width = old;
    void el.offsetWidth;
    el.style.transition = 'width .7s cubic-bezier(.16, 1, .3, 1)';
    el.style.width = to;
  });
  $$('[data-ckey]', root).forEach(el => {
    const from = m.c[el.dataset.ckey], to = Number(el.dataset.count) || 0;
    if (from == null || from === to) return;
    tweenNum(el, from, to, 700);
    el.classList.remove('num-bump'); void el.offsetWidth; el.classList.add('num-bump');
  });
}
function tweenNum(el, from, to, dur) {
  const start = performance.now();
  const step = (now) => {
    const p = Math.min(1, (now - start) / dur), e = 1 - Math.pow(1 - p, 3);
    el.textContent = fmtNum(Math.round(from + (to - from) * e));
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
// фото проявляются, когда загрузились
const FADE_IMG = '.oc-media img, .pg-main img, .pg-thumb img, .tg-photos img, .tg-ocard-img, .gallery img, .avatar.photo img, .up-item img';
function markLoaded(root = document) {
  $$(FADE_IMG, root).forEach(i => { if (i.complete) i.classList.add('ld'); });
}
for (const ev of ['load', 'error']) document.addEventListener(ev, (e) => { if (e.target.tagName === 'IMG') e.target.classList.add('ld'); }, true);
function afterRender(calm) {
  $$('.seg').forEach(seg => placeThumb(seg, true));
  if (!calm) countUp();
  else $$('[data-count]').forEach(el => { el.textContent = fmtNum(el.dataset.count); });
  // запоминаем статусы для подсветки изменений
  S.prev = {};
  allActions().forEach(({ a }) => { S.prev[a.id] = a.status; });
}
function placeThumb(seg, instant) {
  const on = $('.on', seg), th = $('.thumb', seg);
  if (!on || !th) return;
  if (instant) th.style.transition = 'none';
  th.style.left = on.offsetLeft + 'px';
  th.style.width = on.offsetWidth + 'px';
  if (instant) { th.offsetWidth; th.style.transition = ''; }
}
function countUp() {
  $$('[data-count]').forEach(el => {
    const to = Number(el.dataset.count) || 0;
    const start = performance.now(), dur = 900;
    const step = (now) => {
      const p = Math.min(1, (now - start) / dur);
      const e = 1 - Math.pow(1 - p, 3);
      el.textContent = fmtNum(Math.round(to * e));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}
function updateLive() {
  $$('.live').forEach(el => {
    el.classList.toggle('off', !S.online);
    el.innerHTML = `<i></i><span>${S.online ? t('live') : t('offline')}</span>`;
  });
}

// заготовка страницы, пока грузятся данные
function skeletonHtml() {
  const card = `<div class="sk-card"><div class="sk sk-img"></div><div class="sk sk-line w60"></div><div class="sk sk-line w90"></div><div class="sk sk-line w40"></div></div>`;
  return `<div class="skel" aria-busy="true" aria-label="${t('loading')}">
    <div class="skel-top"><div class="sk sk-dot"></div><div class="sk sk-line w30"></div></div>
    <div class="skel-page"><div class="sk sk-title"></div><div class="sk sk-line w45"></div>
      <div class="skel-grid">${card.repeat(4)}</div></div></div>`;
}
function view() {
  const spinner = S.role ? skeletonHtml() : `<div class="landing boot"><span class="brand-mark boot-mark">${icon('logo')}</span></div>`;
  if (S.installOpen && !APP_MODE) return viewInstall();
  if (!S.authChecked) return spinner;
  if (!S.role) return viewLogin();
  if (!S.loaded) return spinner;
  return viewShell();
}

/* ---------- общие элементы ---------- */
const langSeg = () => `<div class="seg">${['ru', 'uz', 'en'].map(l => `<button class="${S.lang === l ? 'on' : ''}" data-act="lang" data-v="${l}">${l.toUpperCase()}</button>`).join('')}<span class="thumb"></span></div>`;
const themeBtn = () => `<button class="icon-btn theme-btn" data-act="theme" title="${t('theme')}">${icon(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon')}</button>`;
const liveHtml = () => `<div class="live ${S.online ? '' : 'off'}"><i></i><span>${S.online ? t('live') : t('offline')}</span></div>`;
const brand = () => `<div class="brand"><span class="brand-mark">${icon('logo')}</span><span>OrderFlow</span></div>`;
function emptyState(ic, title, sub, btn = '') {
  return `<div class="empty anim"><div class="empty-ic">${icon(ic)}</div><h3>${title}</h3><p>${sub}</p>${btn}</div>`;
}

/* ---------- вход ---------- */
function viewLogin() {
  return `<div class="landing">
    <div class="landing-top">${brand()}<div style="display:flex;gap:10px">${langSeg()}${themeBtn()}</div></div>
    <form class="login-card anim" id="login-form" novalidate>
      <div class="login-mark">${icon('lock')}</div>
      <h1>${t('loginTitle')}</h1>
      <p class="muted">${t('loginSub')}</p>
      <div class="field"><label for="lg-login">${t('loginLabel')}</label>
        <input class="input" id="lg-login" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="${t('loginPh')}" aria-describedby="lg-err" required></div>
      <div class="field"><label for="lg-pass">${t('password')}</label>
        <div class="pw-wrap"><input class="input" id="lg-pass" name="password" type="${S.showPw ? 'text' : 'password'}" autocomplete="current-password" aria-describedby="lg-err" required>
          <button type="button" class="pw-eye" data-act="toggle-pw" aria-label="${S.showPw ? t('hidePw') : t('showPw')}" aria-pressed="${S.showPw}">${icon(S.showPw ? 'eyeOff' : 'eye')}</button></div></div>
      <div class="login-err" id="lg-err" role="alert">${S.loginErr ? icon('alert') + esc(S.loginErr) : ''}</div>
      <button class="btn btn-primary btn-lg login-btn" type="submit">${t('signIn')}</button>
      ${APP_MODE ? '' : `<button type="button" class="login-install" data-act="install-open">${icon('smartphone')}${t('installApp')}</button>`}
    </form>
  </div>`;
}
/* ---------- установка приложения ---------- */
const platform = () => {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'pc';
};
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const canInstallPwa = () => window.isSecureContext;
// Есть ли на сервере APK (кладётся в public/download/orderflow.apk после сборки).
async function checkApk() {
  try {
    const r = await fetch('/download/orderflow.apk', { method: 'HEAD', cache: 'no-store' });
    S.apk = r.ok ? { size: Number(r.headers.get('content-length')) || 0 } : false;
  } catch { S.apk = false; }
  if (S.installOpen) render(true);
}
const steps = (list) => `<ol class="inst-steps">${list.map((x, i) => `<li><span class="n">${i + 1}</span><span>${x}</span></li>`).join('')}</ol>`;
const note = (ic, text, cls = '') => `<div class="inst-note ${cls}">${icon(ic)}<span>${text}</span></div>`;
function installAndroid() {
  if (isStandalone()) return note('checkCircle', t('alreadyInstalled'), 'ok');
  if (S.apk === null) return `<div class="inst-loading"><span class="spinner"></span></div>`;
  if (S.apk) {
    const mb = S.apk.size ? ` · ${(S.apk.size / 1048576).toFixed(1)} ${t('mb')}` : '';
    return `<a class="btn btn-primary btn-lg inst-main" href="/download/orderflow.apk" download="OrderFlow.apk">${icon('download')}${t('apkDownload')}</a>
      <p class="inst-meta">OrderFlow.apk${mb}</p>
      ${steps([t('apkStep1'), t('apkStep2'), t('apkStep3'), t('apkStep4')])}
      ${note('shield', t('apkNote'))}`;
  }
  // APK ещё нет — установка из браузера (Chrome)
  return `${note('info', t('apkMissing'))}
    ${S.installEvt ? `<button class="btn btn-primary btn-lg inst-main" data-act="pwa-install">${icon('download')}${t('pwaInstall')}</button>` : ''}
    <h3 class="inst-h">${t('pwaAndroidTitle')}</h3>
    ${steps([t('pwaAndroid1'), t('pwaAndroid2'), t('pwaAndroid3')])}
    ${canInstallPwa() ? '' : note('alert', t('httpsNeeded'), 'warn')}`;
}
function installIos() {
  if (isStandalone()) return note('checkCircle', t('alreadyInstalled'), 'ok');
  const notSafari = platform() === 'ios' && /CriOS|FxiOS|EdgiOS|YaBrowser/.test(navigator.userAgent);
  return `${notSafari ? note('alert', t('iosNotSafari'), 'warn') : ''}
    ${steps([t('iosStep1'), `${t('iosStep2')} <span class="inst-ic">${icon('share')}</span>`, `${t('iosStep3')} <span class="inst-ic">${icon('squarePlus')}</span>`, t('iosStep4')])}
    ${note('info', t('iosLater'))}`;
}
function installPc() {
  return `<p class="inst-text">${t('pcText')}</p>
    <div class="inst-url"><code id="inst-url">${esc(location.origin)}</code>
      <button class="btn" data-act="copy-url">${icon('copy')}${t('copy')}</button></div>
    ${note('info', t('pcBookmark'))}`;
}
function viewInstall() {
  const mine = platform();
  const cur = S.installPlat || mine;
  const tabs = [['android', 'smartphone', t('plat_android')], ['ios', 'smartphone', t('plat_ios')], ['pc', 'monitor', t('plat_pc')]];
  const body = cur === 'android' ? installAndroid() : cur === 'ios' ? installIos() : installPc();
  return `<div class="landing install-page">
    <div class="landing-top"><button class="btn btn-ghost" data-act="install-close">${icon('back')}${t('back')}</button><div style="display:flex;gap:10px">${langSeg()}${themeBtn()}</div></div>
    <div class="install anim">
      <div class="inst-head"><img src="icons/icon-192.png" alt="" width="56" height="56"><div><h1>${t('installTitle')}</h1><p class="muted">${t('installSub')}</p></div></div>
      <div class="inst-tabs" role="tablist">${tabs.map(([k, ic, label]) => `<button role="tab" aria-selected="${cur === k}" class="${cur === k ? 'on' : ''}" data-act="install-plat" data-v="${k}">${icon(ic)}<span>${label}</span>${k === mine ? `<small>${t('yourDevice')}</small>` : ''}</button>`).join('')}</div>
      <div class="inst-body" role="tabpanel">${body}</div>
    </div>
  </div>`;
}
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); S.installEvt = e; if (S.installOpen) render(true); });
addEventListener('appinstalled', () => { S.installEvt = null; toast(t('alreadyInstalled')); });
// кнопки «назад / вперёд» браузера
addEventListener('popstate', () => {
  const open = location.pathname === '/install';
  if (open !== S.installOpen) { S.installOpen = open; if (open) checkApk(); }
  const from = depthOf();
  if (!open) Object.assign(S, routeFromUrl(), { q: '' });
  $$('.modal-back').forEach(b => b._close && b._close());
  if (open || S.installOpen !== open) { render(false); window.scrollTo({ top: 0 }); return; }
  const to = depthOf();
  navTransition((smooth) => { render(smooth); window.scrollTo({ top: 0 }); }, to < from ? 'back' : to > from ? 'fwd' : 'fade');
});

async function submitLogin(form) {
  const login = $('#lg-login', form), pass = $('#lg-pass', form), btn = $('.login-btn', form);
  const showErr = (msg, el) => {
    S.loginErr = msg;
    $('#lg-err', form).innerHTML = icon('alert') + esc(msg);
    [login, pass].forEach(x => x.classList.toggle('err', x === el || !el));
    (el || pass).focus();
  };
  if (!login.value.trim()) return showErr(t('fillBoth'), login);
  if (!pass.value) return showErr(t('fillBoth'), pass);
  busy(btn, true);
  try {
    const me = await api('POST', '/login', { login: login.value, password: pass.value, client: APP_MODE ? 'app' : undefined });
    if (APP_MODE) auth.set(me.token, me.mediaKey);
    Object.assign(S, { role: me.role, workerId: me.workerId, login: me.login, profile: me.profile, rt: me.rt, loginErr: '', showPw: false, ...routeFromUrl(), loaded: false });
    render(false);
    startData();
  } catch (err) {
    busy(btn, false);
    pass.value = '';
    showErr(err.status === 429 ? t('tooManyTries') : err.status === 401 ? t('badCreds') : t('error') + ': ' + err.message, err.status === 401 || err.status === 429 ? null : pass);
  }
}

/* ---------- адреса страниц ---------- */
// Каждый раздел — свой адрес: /work, /work/orders, /work/orders/12, /workers, /cabinet, /admin ...
const ROUTES = { work: '/work', orders: '/work/orders', workers: '/workers', chat: '/chat', cabinet: '/cabinet', tasks: '/tasks', history: '/history', admin: '/admin', stock: '/stock' };
const ROLE_VIEWS = {
  worker: ['orders', 'order', 'tasks', 'chat', 'cabinet', 'history'],
  deputy: ['work', 'orders', 'order', 'workers', 'stock', 'chat', 'cabinet', 'admin'],
  director: ['work', 'orders', 'order', 'workers', 'stock', 'chat', 'cabinet', 'admin'],
};
function routeFromUrl() {
  if (APP_MODE) return { view: null, orderNum: null, chatId: null };
  const p = location.pathname.replace(/\/+$/, '') || '/';
  const m = /^\/work\/orders\/(\d+)$/.exec(p);
  if (m) return { view: 'order', orderNum: Number(m[1]), orderId: null, chatId: null };
  const c = /^\/chat\/([a-z0-9]+)$/.exec(p);
  if (c) return { view: 'chat', chatId: c[1], orderNum: null, orderId: null };
  return { view: Object.keys(ROUTES).find(k => ROUTES[k] === p) || null, orderNum: null, orderId: null, chatId: null };
}
// открытый заказ: по id (переход из списка) или по номеру из адреса
function curOrder() {
  let o = S.orderId && S.db.orders.find(x => x.id === S.orderId);
  if (!o && S.orderNum) { o = S.db.orders.find(x => x.number === S.orderNum); if (o) S.orderId = o.id; }
  return o || null;
}
// раздел, недоступный роли (например /admin у работника), заменяется главным
function allowedView() {
  if (!(ROLE_VIEWS[S.role] || []).includes(S.view)) { S.view = S.role === 'worker' ? 'orders' : 'work'; S.orderId = null; S.orderNum = null; }
}
function pathFor() {
  if (S.view === 'order') { const o = curOrder(); return o ? ROUTES.orders + '/' + o.number : (S.orderNum ? ROUTES.orders + '/' + S.orderNum : ROUTES.orders); }
  if (S.view === 'chat' && S.chatId) return ROUTES.chat + '/' + S.chatId;
  return ROUTES[S.view] || '/';
}
function viewTitle() {
  if (S.view === 'order') { const o = curOrder(); return o ? `#${o.number} ${o.title}` : t('orders'); }
  if (S.view === 'chat' && S.chatId && chatById(S.chatId)) return chatTitle(chatById(S.chatId));
  return t('nav_' + S.view);
}
// push — новый шаг истории (кнопка «назад» вернёт), иначе только поправить адрес
function syncUrl(push) {
  if (!S.role) return;
  const unread = chatUnread();
  document.title = `${unread ? `(${unread}) ` : ''}${viewTitle()} · OrderFlow`;
  if (APP_MODE) return;
  const p = pathFor();
  if (location.pathname !== p || location.hash) history[push ? 'pushState' : 'replaceState'](null, '', p);
}

/* ---------- каркас ---------- */
function navItems() {
  if (S.role === 'worker') {
    const open = allActions().filter(x => x.a.status !== 'done' && !isMine(x.a)).length;
    return [['orders', 'box', t('nav_orders'), 0], ['tasks', 'list', t('nav_tasks'), open], ['chat', 'chats', t('nav_chat'), chatUnread()], ['cabinet', 'user', t('nav_cabinet'), myActive().length], ['history', 'history', t('nav_history'), 0]];
  }
  const items = [['work', 'briefcase', t('nav_work'), 0], ['orders', 'box', t('nav_orders'), 0], ['workers', 'users', t('nav_workers'), 0], ['stock', 'warehouse', t('nav_stock'), S.stock ? S.stock.items.filter(isLow).length : 0], ['chat', 'chats', t('nav_chat'), chatUnread()]];
  if (seesMoney()) items.push(['admin', 'wallet', t('nav_admin'), 0]);
  return [...items, ['cabinet', 'user', t('nav_cabinet'), 0]];
}
function meCard() {
  const sub = S.role === 'worker' || S.profile.name ? t('role_' + S.role) : 'OrderFlow';
  return `<button class="me-btn" data-act="profile" title="${t('editProfile')}">${myAvatar()}<div><div class="name">${esc(myName())}</div><div class="sub">${sub}</div></div></button>`;
}
/* ---------- меню «три полоски» (телефон) ---------- */
const MOBILE_NAV = {
  // заказы открываются из «Работы», поэтому отдельной кнопки внизу у руководства нет
  director: ['work', 'chat', 'workers'],
  deputy: ['work', 'chat', 'workers'],
  worker: ['orders', 'tasks', 'chat', 'cabinet'],
};
function drawerHtml(items, item) {
  const dark = document.documentElement.dataset.theme === 'dark';
  return `<div class="drawer ${S.drawer ? 'open' : ''}" id="drawer" ${S.drawer ? '' : 'inert'} aria-hidden="${!S.drawer}">
    <div class="drawer-back" data-act="drawer-close"></div>
    <div class="drawer-panel" role="dialog" aria-modal="true" aria-label="${t('menu')}">
      <div class="drawer-head">
        <button class="drawer-me" data-act="drawer-profile">${myAvatar('lg')}<span><b>${esc(myName())}</b><small>${t('role_' + S.role)} · ${t('editProfile')}</small></span></button>
        <button class="icon-btn" data-act="drawer-close" aria-label="${t('close')}">${icon('x')}</button>
      </div>
      <nav class="drawer-nav">${items.map(item).join('')}</nav>
      <div class="drawer-sec">
        <div class="drawer-row">${icon('globe')}<span>${t('language')}</span>${langSeg()}</div>
        <button class="drawer-row" data-act="drawer-theme" role="switch" aria-checked="${dark}">${icon(dark ? 'moon' : 'sun')}<span>${t('darkTheme')}</span><i class="switch ${dark ? 'on' : ''}"></i></button>
        ${APP_MODE ? '' : `<button class="drawer-row" data-act="drawer-install">${icon('download')}<span>${t('installApp')}</span>${icon('chevronRight')}</button>`}
        <button class="drawer-row danger" data-act="logout">${icon('logout')}<span>${t('logout')}</span></button>
      </div>
    </div>
  </div>`;
}
function setDrawer(open) {
  S.drawer = open;
  const d = $('#drawer');
  if (!d) return;
  d.classList.toggle('open', open);
  d.setAttribute('aria-hidden', String(!open));
  if (open) d.removeAttribute('inert'); else d.setAttribute('inert', '');
  document.body.classList.toggle('drawer-lock', open);
  $$('.menu-btn').forEach(b => b.setAttribute('aria-expanded', String(open)));
  if (open) setTimeout(() => { const f = $('.drawer-me', d); if (f) f.focus(); }, 60);
  else { const b = $('.menu-btn'); if (b && d.contains(document.activeElement)) b.focus(); }
}
function viewShell() {
  allowedView();
  const cur = S.view === 'order' ? 'orders' : S.view;
  const itemAt = (on) => ([v, ic, label, count]) => `<button class="nav-item ${on === v ? 'active' : ''}" data-act="nav" data-v="${v}" ${on === v ? 'aria-current="page"' : ''}>${icon(ic)}<span>${label}</span>${count ? `<span class="count">${count}</span>` : ''}</button>`;
  const item = itemAt(cur);
  // внизу на телефоне заказы — часть «Работы»: она и подсвечивается
  const bottomCur = !MOBILE_NAV[S.role].includes(cur) && cur === 'orders' && MOBILE_NAV[S.role].includes('work') ? 'work' : cur;
  const items = navItems();
  const nav = items.map(item).join('');
  // на телефоне внизу — 4 главных раздела, остальное в меню «три полоски»
  const bottom = items.filter(([v]) => MOBILE_NAV[S.role].includes(v)).map(itemAt(bottomCur)).join('');
  return `<div class="shell">
    <aside class="sidebar">${brand()}${nav}<div class="me-card">${meCard()}<button class="icon-btn danger" data-act="logout" title="${t('logout')}">${icon('logout')}</button></div></aside>
    <main class="main">
      <header class="topbar">
        <button class="icon-btn menu-btn mobile-only" data-act="drawer" aria-label="${t('menu')}" aria-expanded="${!!S.drawer}" aria-controls="drawer">${icon('menu')}</button>
        <div class="mobile-brand">${brand()}</div>
        <div class="spacer"></div>
        ${liveHtml()}<span class="desk-only top-tools">${langSeg()}${themeBtn()}</span>
        <button class="me-mini mobile-only" data-act="profile" aria-label="${t('editProfile')}">${myAvatar('sm')}</button>
      </header>
      <div class="page ${S.view === 'chat' ? 'page-chat' : ''}">${pageHtml()}</div>
    </main>
    <nav class="bottom-nav" aria-label="${t('menu')}">${bottom}</nav>
    ${drawerHtml(items, item)}
  </div>`;
}
function pageHtml() {
  if (S.view === 'chat') return viewChat();
  if (S.role === 'worker') {
    if (S.view === 'cabinet') return viewCabinet();
    if (S.view === 'history') return viewHistory();
    if (S.view === 'tasks') return viewTasks();
    if (S.view === 'order') return viewOrder();
    return viewOrders();
  }
  if (S.view === 'order') return viewOrder();
  if (S.view === 'workers') return viewWorkers();
  if (S.view === 'cabinet') return viewBossCabinet();
  if (S.view === 'admin') return viewAdmin();
  if (S.view === 'stock') return viewStock();
  if (S.view === 'work') return viewWork();
  return viewOrders();
}

/* ---------- раздел «Работа» (директор / зам) ---------- */
// Плитки разделов работы; пока одна — «Заказы». Новые разделы добавляются сюда.
function workTiles() {
  const active = S.db.orders.filter(o => orderStatus(o) === 'progress').length;
  return [
    { view: 'orders', ic: 'box', title: t('nav_orders'), sub: `${t('stat_orders')}: ${fmtNum(S.db.orders.length)} · ${t('st_progress')}: ${fmtNum(active)}` },
    { view: 'stock', ic: 'warehouse', title: t('nav_stock'), sub: S.stock ? `${t('sk_items')}: ${fmtNum(S.stock.items.length)} · ${t('sk_low')}: ${fmtNum(S.stock.items.filter(isLow).length)}` : t('sk_sub') },
  ];
}
function viewWork() {
  return `<div class="page-head anim"><div><h1>${t('work')}</h1><p>${t('workSub')}</p></div></div>
    <div class="work-grid">${workTiles().map((c, i) => `
      <button class="work-tile anim" style="--i:${i + 1}" data-act="nav" data-v="${c.view}">
        <span class="work-tile-ic">${icon(c.ic)}</span>
        <span class="work-tile-txt"><b>${esc(c.title)}</b><small>${esc(c.sub)}</small></span>
        <span class="work-tile-go">${icon('chevronRight')}</span>
      </button>`).join('')}</div>`;
}

/* ---------- заказы (директор / зам) ---------- */
function statTile(n, label, ic, color, i) {
  return `<div class="card stat anim" style="--i:${i}"><div class="stat-ic" style="--c:${color}">${icon(ic)}</div><div><b data-count="${n}" data-ckey="${esc(S.view + ':' + label)}">0</b><span>${label}</span></div></div>`;
}
// Каталог заказов: фильтр по приоритету слева, сортировка и сетка карточек справа.
const PRIO_ORDER = ['urgent', 'high', 'normal', 'low'];
const SORTS = ['new', 'deadline', 'priority'];
const workCrumb = () => isBoss() ? `<button data-act="nav" data-v="work">${t('work')}</button><span>/</span>` : '';
function viewOrders() {
  return `${isBoss() ? `<nav class="crumbs anim" aria-label="breadcrumbs">${workCrumb()}<b>${t('orders')}</b></nav>` : ''}
    <div class="page-head cat-head anim"><h1>${t('orders')}</h1>
      <div class="cat-head-tools">
        <div class="search">${icon('search')}<input class="input" id="q" placeholder="${t('search')}" value="${esc(S.q)}" autocomplete="off" aria-label="${t('search')}"></div>
        ${isBoss() ? `<button class="btn btn-primary btn-lg" data-act="new-order">${icon('plus')}${t('newOrder')}</button>` : ''}
      </div></div>
    <div class="catalog">
      <aside class="cat-side anim" style="--i:2"><h2>${t('priority')}</h2><div id="prio-list">${prioListHtml()}</div></aside>
      <section class="cat-main" id="orders-list">${ordersListHtml()}</section>
    </div>`;
}
function prioListHtml() {
  const cnt = (p) => S.db.orders.filter(o => p === 'all' || (o.priority || 'normal') === p).length;
  return ['all', ...PRIO_ORDER].map(p => `<button class="cat-link ${S.prio === p ? 'on' : ''}" data-act="prio" data-v="${p}" aria-pressed="${S.prio === p}">
    ${p === 'all' ? '' : `<span class="prio-dot pr-${p}"></span>`}<span>${p === 'all' ? t('all') : t('p_' + p)}</span><small>${cnt(p)}</small></button>`).join('');
}
function matchOrderQ(o) {
  const q = S.q.trim().toLowerCase();
  if (!q) return true;
  return [o.title, o.client, o.description, o.note, '#' + o.number, ...o.actions.map(a => a.title)].some(s => (s || '').toLowerCase().includes(q));
}
function sortedOrders(list) {
  const arr = [...list];
  const dl = (o) => o.deadline || '9999-99-99'; // без срока — в конец
  if (S.sort === 'deadline') arr.sort((a, b) => dl(a).localeCompare(dl(b)));
  else if (S.sort === 'priority') arr.sort((a, b) => PRIO_ORDER.indexOf(a.priority || 'normal') - PRIO_ORDER.indexOf(b.priority || 'normal'));
  else arr.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  return arr;
}
function ordersListHtml() {
  if (!S.db.orders.length) return isBoss()
    ? emptyState('inbox', t('noOrders'), t('noOrdersSub'), `<button class="btn btn-primary" data-act="new-order">${icon('plus')}${t('newOrder')}</button>`)
    : emptyState('inbox', t('noOrders'), t('noOrdersWorker'));
  const list = sortedOrders(S.db.orders.filter(o => (S.prio === 'all' || (o.priority || 'normal') === S.prio) && matchOrderQ(o)));
  const bar = `<div class="cat-bar"><span class="muted">${t('foundOrders')}: <b>${list.length}</b></span>
    <select class="input cat-sort" id="sort" aria-label="${t('sortBy')}">${SORTS.map(v => `<option value="${v}" ${S.sort === v ? 'selected' : ''}>${t('sort_' + v)}</option>`).join('')}</select></div>`;
  if (!list.length) return bar + emptyState('search', t('nothingFound'), '');
  return bar + `<div class="order-grid">${list.map((o, i) => orderCard(o, i)).join('')}</div>`;
}
function orderCard(o, i) {
  const st = orderStatus(o);
  const total = o.actions.length, done = o.actions.filter(a => a.status === 'done').length;
  const pct = total ? Math.round(done / total * 100) : 0;
  const people = workingPeople(o.actions.map(a => ({ a })));
  const withPhoto = o.actions.find(a => a.photos.length);
  const cover = o.photos[0] || (withPhoto ? withPhoto.photos[0] : '');
  const late = st !== 'done' && isOverdue(o.deadline);
  const p = o.priority || 'normal';
  return `<button class="order-card anim" style="--i:${Math.min(i, 12) + 3}" data-act="open-order" data-id="${o.id}">
    <span class="oc-media">${cover ? `<img src="${esc(media(cover))}" alt="" loading="lazy">` : `<span class="oc-ph">${icon('box')}</span>`}
      <span class="oc-tags"><span class="badge pr-${p} solid">${icon(p === 'urgent' ? 'zap' : 'flag')}${t('p_' + p)}</span>${late ? `<span class="badge overdue solid">${icon('alert')}${t('overdue')}</span>` : ''}</span>
      <span class="oc-num">#${o.number}</span></span>
    <span class="oc-body">
      <span class="oc-status st-${st}"><i></i>${t('st_' + st)}</span>
      <b class="oc-title">${esc(o.title)}</b>
      <span class="oc-client">${esc(o.client) || '&nbsp;'}</span>
      ${colorDots(o)}
      <span class="oc-prog"><span class="bar ${pct === 100 ? 'done' : ''}"><i data-wkey="oc-${o.id}" style="width:${pct}%"></i></span><small>${done}/${total}</small></span>
      <span class="oc-foot"><span class="${late ? 'danger' : 'muted'}">${icon('calendar')}${o.deadline ? fmtD(o.deadline) : '—'}</span>${people.length ? avatarStack(people, 3) : ''}</span>
    </span></button>`;
}

/* ---------- карточка заказа ---------- */
function infoRows(o) {
  const rows = [
    ['user', t('client'), o.client],
    ['phone', t('contact'), o.contact],
    ['mapPin', t('address'), o.address],
    ['hash', t('quantity'), o.quantity ? `${fmtNum(o.quantity)} ${o.unit || t('unitPh')}` : ''],
    ['wallet', t('price'), o.price ? fmtMoney(o.price) : ''],
    ['calendar', t('deadline'), o.deadline ? fmtD(o.deadline) + (orderStatus(o) !== 'done' && isOverdue(o.deadline) ? ` · ${t('overdue')}` : '') : ''],
    ['flag', t('priority'), t('p_' + (o.priority || 'normal'))],
    ['palette', orderColors(o).length > 1 ? t('colors') : t('color'), orderColors(o).length ? (o.colorName || autoColorName(orderColors(o)) || orderColors(o).join(', ')) : ''],
    ['maximize', t('size'), o.size ? t('size_' + o.size) : ''],
    ['clock', t('createdAt'), fmtDT(o.createdAt)],
  ].filter(r => r[2]);
  return `<div class="info-list">${rows.map(([ic, l, v]) => `<div class="info-row">${icon(ic)}<div><small>${l}</small>${esc(v)}</div></div>`).join('')}</div>`;
}
function descHtml(o) {
  if (!o.description && !o.note) return '';
  return `${o.description ? `<div class="text-block">${esc(o.description)}</div>` : ''}${o.note ? `<div class="note-box" style="margin-top:${o.description ? 14 : 0}px"><b>${icon('note')}${t('note')}</b>${esc(o.note)}</div>` : ''}`;
}
function ringHtml(pct) {
  const len = 2 * Math.PI * 42;
  return `<div class="ring-txt"><svg class="ring" viewBox="0 0 100 100"><defs><linearGradient id="ringGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${pct === 100 ? '#10b981' : '#6366f1'}"/><stop offset="1" stop-color="${pct === 100 ? '#34d399' : '#a855f7'}"/></linearGradient></defs>
    <circle class="ring-bg" cx="50" cy="50" r="42"/><circle class="ring-fg" cx="50" cy="50" r="42" style="--len:${len};stroke-dasharray:${len};stroke-dashoffset:${len * (1 - pct / 100)}"/></svg>
    <div class="ring-num">${pct}%</div></div>`;
}
// Страница заказа в стиле карточки товара: слева фото, цвет и размер, справа порядок выполнения.
const orderPhotos = (o) => o.photos.length ? o.photos : o.actions.flatMap(a => a.photos);
function galleryHtml(o) {
  const ph = orderPhotos(o);
  if (!ph.length) return `<div class="pg-empty">${icon('image')}<span>${t('noPhotos')}</span>
    ${isBoss() ? `<button class="btn btn-sm" data-act="edit-order" data-id="${o.id}">${icon('camera')}${t('addPhoto')}</button>` : ''}</div>`;
  const g = 'og-' + o.id;
  const i = Math.min(Math.max(S.gi || 0, 0), ph.length - 1);
  const many = ph.length > 1;
  return `<div class="pg ${many ? '' : 'single'}">
    ${many ? `<div class="pg-thumbs">${ph.map((u, k) => `<button class="pg-thumb ${k === i ? 'on' : ''}" data-act="gal-pick" data-k="${k}" aria-label="${t('photos')} ${k + 1}"><img src="${esc(media(u))}" alt="" loading="lazy" data-group="${g}" data-src="${esc(u)}"></button>`).join('')}</div>` : ''}
    <div class="pg-main">
      <img id="pg-img" src="${esc(media(ph[i]))}" alt="${esc(o.title)}" data-act="lightbox" data-src="${esc(ph[i])}" data-group="${g}">
      ${many ? `<button class="pg-nav prev" data-act="gal" data-d="-1" aria-label="${t('prevPhoto')}">${icon('back')}</button>
        <button class="pg-nav next" data-act="gal" data-d="1" aria-label="${t('nextPhoto')}">${icon('chevronRight')}</button>
        <span class="pg-count" id="pg-count">${i + 1} / ${ph.length}</span>` : ''}
    </div></div>`;
}
// листает фото без перерисовки страницы
function setGal(k) {
  const o = curOrder();
  if (!o) return;
  const ph = orderPhotos(o);
  if (!ph.length) return;
  S.gi = (k + ph.length) % ph.length;
  const img = $('#pg-img');
  if (!img) return;
  img.src = media(ph[S.gi]); img.dataset.src = ph[S.gi];
  $$('.pg-thumb').forEach((b, j) => b.classList.toggle('on', j === S.gi));
  const c = $('#pg-count'); if (c) c.textContent = `${S.gi + 1} / ${ph.length}`;
}
function lookHtml(o) {
  const cols = orderColors(o);
  const color = cols.length
    ? `<span class="look-colors">${cols.map(hx => `<span class="swatch on static" style="--sw:${esc(hx)}" title="${esc(presetName(hx) || hx)}">${icon('check')}</span>`).join('')}</span>`
    : `<span class="muted">${t('notSet')}</span>`;
  const sizes = ['small', 'medium', 'large'].map(z => `<span class="size-chip ${o.size === z ? 'on' : ''}">${t('size_' + z)}</span>`).join('');
  const params = [
    o.quantity ? [t('quantity'), `${fmtNum(o.quantity)} ${esc(o.unit || t('unitPh'))}`] : null,
    o.price ? [t('price'), fmtMoney(o.price)] : null,
  ].filter(Boolean);
  return `<div class="look">
    <div class="look-row"><div class="look-l">${cols.length > 1 ? t('colors') : t('color')}: <b>${cols.length ? esc(o.colorName || autoColorName(cols) || cols.join(', ')) : ''}</b></div><div class="look-v">${color}</div></div>
    ${o.size ? `<div class="look-row"><div class="look-l">${t('size')}: <b>${t('size_' + o.size)}</b></div><div class="look-v">${sizes}</div></div>` : ''}
    ${params.length ? `<div class="look-params">${params.map(([l, v]) => `<div><small>${l}</small><b>${v}</b></div>`).join('')}</div>` : ''}
  </div>`;
}
function viewOrder() {
  const o = curOrder();
  if (!o) { S.view = 'orders'; S.orderNum = null; return viewOrders(); }
  const st = orderStatus(o);
  const total = o.actions.length, done = o.actions.filter(a => a.status === 'done').length;
  const pct = total ? Math.round(done / total * 100) : 0;
  const people = workingPeople(o.actions.map(a => ({ a })));
  const late = st !== 'done' && isOverdue(o.deadline);
  const p = o.priority || 'normal';
  const strip = [
    ['user', t('client'), o.client], ['phone', t('contact'), o.contact],
    ['mapPin', t('address'), o.address], ['calendar', t('deadline'), o.deadline ? fmtD(o.deadline) : ''],
  ].filter(r => r[2]);
  return `<nav class="crumbs anim" aria-label="breadcrumbs">${workCrumb()}
      <button data-act="nav" data-v="orders">${t('orders')}</button><span>/</span><b>#${o.number}</b></nav>
    <div class="po">
      <div class="po-left anim" style="--i:1">
        ${galleryHtml(o)}
        ${lookHtml(o)}
        ${o.description || o.note ? `<div class="po-desc"><h3>${t('description')}</h3>${descHtml(o)}</div>` : ''}
      </div>
      <div class="po-right">
        <div class="po-tags anim" style="--i:2"><span class="badge pr-${p} solid">${icon(p === 'urgent' ? 'zap' : 'flag')}${t('p_' + p)}</span>
          ${late ? `<span class="badge overdue solid">${icon('alert')}${t('overdue')}</span>` : ''}
          <span class="oc-status st-${st}"><i></i>${t('st_' + st)}</span></div>
        <h1 class="po-title anim" style="--i:2">${esc(o.title)}</h1>
        <div class="po-sub anim" style="--i:2">${t('orderNo')} #${o.number} · ${t('createdAt')} ${fmtDT(o.createdAt)}</div>
        <div class="po-progress anim" style="--i:3">
          <div class="big-pct"><b>${pct}%</b><span>${done} / ${total} ${t('actionsDone')}</span></div>
          <div class="bar ${pct === 100 ? 'done' : ''}"><i data-wkey="po-${o.id}" style="width:${pct}%"></i></div>
          <div class="people"><span class="people-label">${icon('users')}${t('workingNow')}: <span class="people-count">${people.length}</span></span>${avatarStack(people, 6)}</div>
        </div>
        ${isBoss() ? `<div class="po-btns anim" style="--i:3">
          <button class="btn btn-lg" data-act="edit-order" data-id="${o.id}">${icon('edit')}${t('edit')}</button>
          ${S.role === 'director' ? `<button class="btn btn-lg btn-danger" data-act="delete-order" data-id="${o.id}">${icon('trash')}${t('delete')}</button>` : ''}
        </div>` : ''}
        ${orderMoneyHtml(o)}
        ${strip.length ? `<div class="po-strip anim" style="--i:4">${strip.map(([ic, l, v]) => `<div>${icon(ic)}<span><small>${l}</small>${esc(v)}</span></div>`).join('')}</div>` : ''}
        <div class="po-steps anim" style="--i:5">
          <div class="po-steps-head"><h2>${t('steps')}</h2><span class="num">${done}/${total}</span></div>
          ${total ? `<p class="muted">${t('stepsSub')}</p><div class="actions-list steps">${o.actions.map((a, i) => actionCard(o, a, i, isBoss() ? 'admin' : 'task', i + 6)).join('')}</div>`
            : isBoss() ? emptyState('list', t('noActions'), t('actionsHint'), `<button class="btn btn-primary" data-act="edit-order" data-id="${o.id}">${icon('plus')}${t('addAction')}</button>`)
            : emptyState('list', t('noActions'), '')}
        </div>
      </div>
    </div>
    ${sheetViewHtml(o)}`;
}

/* ---------- карточка действия ---------- */
function actionCard(o, a, idx, mode, i, showOrder) {
  const st = a.status;
  const assign = a.assignees.map(x => ({ ...x, w: W(x.workerId) })).filter(x => x.w);
  const mine = S.role === 'worker' && isMine(a);
  const need = a.workersNeeded || 0;
  const changed = S.prev[a.id] && S.prev[a.id] !== st ? ' changed' : '';

  const meta = [];
  if (a.quantity) meta.push(`<span>${icon('hash')}${fmtNum(a.quantity)} ${esc(a.unit || t('unitPh'))}</span>`);
  if (need) meta.push(`<span>${icon('users')}${t('workersNeeded')}: ${need}</span>`);
  if (a.deadline) meta.push(`<span class="${st !== 'done' && isOverdue(a.deadline) ? 'danger' : ''}">${icon('calendar')}${fmtD(a.deadline)}</span>`);

  const people = st === 'done' ? '' : `<div class="people">
      <span class="people-label">${icon('users')}${t('workingNow')}: <span class="people-count">${assign.length}${need ? ` / ${need}` : ''}</span></span>
      ${assign.length ? assign.map(x => `<span class="person-chip ${x.workerId === S.workerId ? 'me' : ''}">${avatar(x.w, 'sm')}${esc(nm(x.w))} <small>${t('since')} ${fmtTime(x.startedAt)}</small></span>`).join('')
        : `<span class="muted" style="font-size:13px">${t('nobodyWorking')}</span>`}
      ${need && assign.length >= need ? `<span class="badge st-done">${icon('check')}${t('full')}</span>` : ''}
    </div>`;

  let doneBox = '';
  if (st === 'done') {
    const fw = W(a.finishedBy);
    const others = assign.filter(x => x.workerId !== a.finishedBy).map(x => x.w);
    doneBox = `<div class="done-box">
      <div class="head">${icon('checkCircle')}${t('finishedBy')}: ${fw ? avatar(fw, 'sm') + esc(nm(fw)) : '—'} <small>· ${fmtDT(a.finishedAt)}</small>${others.length ? avatarStack(others) : ''}</div>
      ${a.finishComment ? `<div class="cmt">${esc(a.finishComment)}</div>` : ''}
      ${gallery(a.finishPhotos, 'f-' + a.id, true)}
    </div>`;
  }

  let btns = '';
  if (mode === 'admin' && st === 'done') btns = `<button class="btn btn-sm" data-act="reopen" data-id="${a.id}">${icon('undo')}${t('reopen')}</button>`;
  if (mode === 'task' && st !== 'done') {
    btns = mine
      ? `<span class="badge st-progress">${icon('play')}${t('youAreIn')}</span><span style="flex:1"></span>
         <button class="btn btn-sm btn-ghost" data-act="leave" data-id="${a.id}">${icon('x')}${t('leave')}</button>
         <button class="btn btn-sm btn-success" data-act="finish" data-id="${a.id}">${icon('check')}${t('iFinished')}</button>`
      : `<button class="btn btn-sm btn-primary" data-act="take" data-id="${a.id}">${icon('hand')}${t('take')}</button>`;
  }
  if (mode === 'mine') {
    btns = `<button class="btn btn-success finish-btn" style="flex:1" data-act="finish" data-id="${a.id}">${icon('checkCircle')}${t('iFinished')}</button>
      <button class="btn btn-ghost" data-act="leave" data-id="${a.id}" title="${t('leave')}">${icon('x')}${t('leave')}</button>`;
  }

  return `<div class="card action-item ${st}${changed} anim" style="--i:${i}">
    <div class="a-num">${st === 'done' ? icon('check') : idx + 1}</div>
    <div class="a-body">
      <div class="a-top">
        <div style="min-width:0">${showOrder ? `<div class="a-order">${icon('box')}#${o.number} · ${esc(o.title)}</div>` : ''}<div class="a-title">${esc(a.title)}</div></div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">${prioBadge(a.priority)}${statusBadge(st, true)}</div>
      </div>
      ${meta.length ? `<div class="a-meta">${meta.join('')}</div>` : ''}
      ${a.description ? `<div class="a-desc">${esc(a.description)}</div>` : ''}
      ${a.note ? `<div class="note-box"><b>${icon('note')}${t('note')}</b>${esc(a.note)}</div>` : ''}
      ${gallery(a.photos, 'a-' + a.id, true)}
      ${people}${doneBox}
      ${btns ? `<div class="a-btns">${btns}</div>` : ''}
    </div>
  </div>`;
}

/* ---------- работники (директор / зам) ---------- */
function viewWorkers() {
  const acts = allActions();
  return `<div class="page-head anim"><div><h1>${t('workers')}</h1><p>${t('workersSub')}</p></div>
      <button class="btn btn-primary btn-lg" data-act="add-worker">${icon('userPlus')}${t('addWorker')}</button></div>
    ${!S.db.workers.length ? emptyState('users', t('noWorkers'), t('noWorkersSub'), `<button class="btn btn-primary" data-act="add-worker">${icon('userPlus')}${t('addWorker')}</button>`) : `<div class="workers-grid">${S.db.workers.map((w, i) => {
      const doing = acts.filter(x => x.a.status !== 'done' && x.a.assignees.some(y => y.workerId === w.id));
      const done = acts.filter(x => x.a.status === 'done' && x.a.assignees.some(y => y.workerId === w.id)).length;
      return `<div class="card worker-card anim" style="--i:${i + 1}">
        <div class="top">${avatar(w, 'lg')}<div><div class="name">${esc(nm(w))}</div>
          ${w.position || w.about ? `<div class="w-about">${w.position ? `<b>${esc(w.position)}</b>` : ''}${w.position && w.about ? ' · ' : ''}${esc(w.about || '')}</div>` : ''}
          <div class="status-dot ${doing.length ? 'busy' : 'free'}" style="margin-top:4px"><i></i>${doing.length ? t('st_progress') : t('idle')}</div></div>
          ${S.role === 'director' ? `<button class="icon-btn danger" data-act="del-worker" data-id="${w.id}" title="${t('delete')}">${icon('trash')}</button>` : ''}</div>
        <div class="mini-stats"><div><b>${doing.length}</b><span>${t('st_myActive')}</span></div><div><b>${done}</b><span>${t('completed')}</span></div></div>
        ${doing.length ? `<div class="doing">${doing.map(x => `<div class="it">${icon('activity')}<span><b>${esc(x.a.title)}</b> · #${x.o.number} ${esc(x.o.title)}</span></div>`).join('')}</div>` : ''}
      </div>`;
    }).join('')}</div>`}`;
}

/* ---------- работник: задания ---------- */
function taskChips() {
  const base = allActions().filter(x => x.a.status !== 'done');
  const cnt = { all: base.length, free: base.filter(x => !x.a.assignees.length).length, inwork: base.filter(x => x.a.assignees.length).length, mine: base.filter(x => isMine(x.a)).length };
  return ['all', 'free', 'inwork', 'mine'].map(f => `<button class="chip ${S.taskFilter === f ? 'on' : ''}" data-act="task-filter" data-v="${f}">${f === 'all' ? t('all') : t('f_' + f)} <small>${cnt[f]}</small></button>`).join('');
}
function viewTasks() {
  return `<div class="page-head anim"><div><h1>${t('tasks')}</h1><p>${t('tasksSub')}</p></div></div>
    <div class="toolbar anim" style="--i:1">
      <div class="search">${icon('search')}<input class="input" id="q" placeholder="${t('search')}" value="${esc(S.q)}" autocomplete="off"></div>
      <div class="chips" id="chips">${taskChips()}</div>
    </div>
    <div id="tasks-list">${tasksListHtml()}</div>`;
}
function tasksListHtml() {
  const q = S.q.trim().toLowerCase();
  const f = S.taskFilter;
  let i = 2;
  const html = S.db.orders.map(o => {
    const list = o.actions.map((a, idx) => ({ a, idx })).filter(({ a }) => {
      if (a.status === 'done') return false;
      if (f === 'free' && a.assignees.length) return false;
      if (f === 'inwork' && !a.assignees.length) return false;
      if (f === 'mine' && !isMine(a)) return false;
      if (q && ![a.title, a.description, o.title, o.client, '#' + o.number].some(s => (s || '').toLowerCase().includes(q))) return false;
      return true;
    });
    if (!list.length) return '';
    return `<div class="group-head tg anim" style="--i:${i++}">
        <h3>${esc(o.title)}</h3><span class="num">#${o.number}</span>${prioBadge(o.priority)}
        ${o.deadline ? `<span class="badge ${isOverdue(o.deadline) ? 'overdue' : ''}" style="${isOverdue(o.deadline) ? '' : '--c:var(--muted)'}">${icon('calendar')}${fmtD(o.deadline)}</span>` : ''}
        <span class="line"></span>
        <button class="btn btn-sm btn-ghost" data-act="order-info" data-id="${o.id}">${icon('info')}${t('details')}</button>
      </div>
      <div class="actions-list">${list.map(({ a, idx }) => actionCard(o, a, idx, 'task', Math.min(i++, 14))).join('')}</div>`;
  }).join('');
  return html || emptyState('inbox', t('noTasks'), t('noTasksSub'));
}

/* ---------- админ-панель: доходы (только директор) ---------- */
const paidOf = (o) => (o.payments || []).reduce((s, p) => s + (p.amount || 0), 0);
const fmtMoney = (n) => `${fmtNum(Math.round(n || 0))} ${t('currency')}`;
const fmtCompact = (n) => safeFmt(() => new Intl.NumberFormat(loc(), { notation: 'compact', maximumFractionDigits: 1 }).format(n), fmtNum(n));
const ymOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const PERIODS = ['month', 'prev', 'year', 'all'];
// границы периода в виде YYYY-MM-DD (включительно)
function periodRange(p) {
  const d = new Date(), y = d.getFullYear(), m = d.getMonth();
  const ymd = (x) => `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
  if (p === 'month') return [ymd(new Date(y, m, 1)), ymd(new Date(y, m + 1, 0))];
  if (p === 'prev') return [ymd(new Date(y, m - 1, 1)), ymd(new Date(y, m, 0))];
  if (p === 'year') return [`${y}-01-01`, `${y}-12-31`];
  return ['0000-00-00', '9999-99-99'];
}
const allPayments = () => S.db.orders.flatMap(o => (o.payments || []).map(p => ({ o, p })));
const inRange = (ymd, [a, b]) => !!ymd && ymd >= a && ymd <= b;
// поступления за последние 12 месяцев
function monthSeries() {
  const now = new Date(), out = [];
  for (let k = 11; k >= 0; k--) {
    const d = new Date(now.getFullYear(), now.getMonth() - k, 1);
    out.push({ ym: ymOf(d), d, sum: 0, count: 0 });
  }
  for (const { p } of allPayments()) {
    const b = out.find(x => x.ym === (p.date || '').slice(0, 7));
    if (b) { b.sum += p.amount; b.count++; }
  }
  return out;
}
function niceMax(v) {
  if (v <= 0) return 1;
  const e = Math.pow(10, Math.floor(Math.log10(v))), f = v / e;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * e;
}
function incomeChart() {
  const ser = monthSeries();
  const max = niceMax(Math.max(...ser.map(x => x.sum)));
  const cur = ymOf(new Date());
  const mon = (d, long) => safeFmt(() => d.toLocaleDateString(loc(), long ? { month: 'long', year: 'numeric' } : { month: 'short' }), d.getMonth() + 1);
  const total = ser.reduce((s, x) => s + x.sum, 0);
  return `<div class="card mchart anim" style="--i:6">
    <div class="mchart-head"><div><h3>${t('incomeByMonth')}</h3><p class="muted">${t('last12')}</p></div><div class="mchart-total"><small>${t('total12')}</small><b>${fmtMoney(total)}</b></div></div>
    <div class="mc-plot" role="img" aria-label="${esc(t('incomeByMonth') + ': ' + ser.map(x => `${mon(x.d, true)} ${fmtMoney(x.sum)}`).join(', '))}">
      <div class="mc-grid">${[1, .5, 0].map(f => `<div class="mc-gl" style="bottom:${f * 100}%"><span>${f ? fmtCompact(max * f) : '0'}</span></div>`).join('')}</div>
      <div class="mc-cols">${ser.map(x => `<div class="mc-col ${x.ym === cur ? 'cur' : ''}" tabindex="0">
          <div class="mc-track" style="--h:${x.sum / max * 100}%">${x.ym === cur && x.sum ? `<span class="mc-val">${fmtCompact(x.sum)}</span>` : ''}<i class="mc-bar"></i>
            <span class="mc-tip" role="tooltip"><span>${mon(x.d, true)}</span><b>${fmtMoney(x.sum)}</b><span>${t('paymentsN')}: ${x.count}</span></span></div>
          <small>${mon(x.d)}</small>
        </div>`).join('')}</div>
    </div></div>`;
}
const METHODS = ['cash', 'card', 'transfer'];
const methodIc = { cash: 'wallet', card: 'file', transfer: 'activity' };
function paymentRow({ o, p }, i, withOrder = true) {
  return `<div class="pay-row anim" style="--i:${Math.min(i, 12)}">
    <div class="pay-date">${fmtD(p.date)}</div>
    ${withOrder ? `<button class="pay-order" data-act="open-order" data-id="${o.id}"><b>#${o.number} ${esc(o.title)}</b>${o.client ? `<span>${esc(o.client)}</span>` : ''}</button>` : ''}
    <div class="pay-meta"><span class="badge" style="--c:var(--muted)">${icon(methodIc[p.method] || 'wallet')}${t('m_' + (p.method || 'cash'))}</span>${p.note ? `<span class="pay-note">${esc(p.note)}</span>` : ''}</div>
    <div class="pay-amt">+${fmtMoney(p.amount)}</div>
    <button class="icon-btn danger" data-act="del-pay" data-o="${o.id}" data-p="${p.id}" aria-label="${t('deletePayment')}" title="${t('deletePayment')}">${icon('trash')}</button>
  </div>`;
}
function viewAdmin() {
  const range = periodRange(S.period);
  const pays = allPayments().filter(x => inRange(x.p.date, range)).sort((a, b) => (b.p.date + b.p.createdAt).localeCompare(a.p.date + a.p.createdAt));
  const received = pays.reduce((s, x) => s + x.p.amount, 0);
  const newOrders = S.db.orders.filter(o => inRange((o.createdAt || '').slice(0, 10), range));
  const priced = newOrders.filter(o => o.price > 0);
  const sold = priced.reduce((s, o) => s + o.price, 0);
  const avg = priced.length ? sold / priced.length : 0;
  const debtors = S.db.orders.filter(o => o.price > 0 && paidOf(o) < o.price).sort((a, b) => (b.price - paidOf(b)) - (a.price - paidOf(a)));
  const debt = debtors.reduce((s, o) => s + o.price - paidOf(o), 0);
  const noPrice = S.db.orders.filter(o => !(o.price > 0)).length;
  return `<div class="page-head anim"><div><h1>${t('income')}</h1><p>${t('incomeSub')}</p></div>
      <button class="btn btn-primary btn-lg" data-act="pay">${icon('plus')}${t('takePayment')}</button></div>
    <div class="adm-filter anim" style="--i:1"><div class="seg" role="group" aria-label="${t('period')}">${PERIODS.map(v => `<button class="${S.period === v ? 'on' : ''}" data-act="period" data-v="${v}" aria-pressed="${S.period === v}">${t('per_' + v)}</button>`).join('')}<span class="thumb"></span></div></div>
    <div class="stats">
      ${statTile(received, `${t('st_received')}, ${t('currency')}`, 'wallet', 'var(--success)', 2)}
      ${statTile(debt, `${t('st_debt')}, ${t('currency')}`, 'clock', 'var(--warn)', 3)}
      ${statTile(sold, `${t('st_sold')}, ${t('currency')}`, 'box', 'var(--accent)', 4)}
      ${statTile(Math.round(avg), `${t('st_avg')}, ${t('currency')}`, 'activity', 'var(--muted)', 5)}
    </div>
    ${incomeChart()}
    <div class="adm-cols">
      <section>
        <div class="group-head anim" style="--i:7"><h3>${t('paymentsPeriod')}</h3><span class="num">${pays.length}</span><span class="line"></span></div>
        ${pays.length ? `<div class="card pay-list">${pays.map((x, i) => paymentRow(x, i + 8)).join('')}</div>` : emptyState('wallet', t('noPayments'), t('noPaymentsSub'))}
      </section>
      <section>
        <div class="group-head anim" style="--i:7"><h3>${t('debtors')}</h3><span class="num">${debtors.length}</span><span class="line"></span></div>
        ${debtors.length ? `<div class="card debt-list">${debtors.map((o, i) => {
          const paid = paidOf(o), pct = Math.round(paid / o.price * 100);
          return `<div class="debt-row anim" style="--i:${Math.min(i, 12) + 8}">
            <button class="pay-order" data-act="open-order" data-id="${o.id}"><b>#${o.number} ${esc(o.title)}</b>${o.client ? `<span>${esc(o.client)}</span>` : ''}</button>
            <div class="debt-left"><b>${fmtMoney(o.price - paid)}</b><span>${t('outOf')} ${fmtMoney(o.price)}</span></div>
            <div class="bar"><i data-wkey="debt-${o.id}" style="width:${pct}%"></i></div>
            <button class="btn btn-sm" data-act="pay" data-id="${o.id}">${icon('plus')}${t('takePaymentShort')}</button>
          </div>`;
        }).join('')}</div>` : emptyState('checkCircle', t('noDebts'), '')}
        ${noPrice ? `<p class="adm-hint">${icon('info')}${t('noPriceHint').replace('{n}', noPrice)}</p>` : ''}
      </section>
    </div>`;
}
// блок оплаты на странице заказа (директор и заместитель)
function orderMoneyHtml(o) {
  if (!seesMoney()) return '';
  const paid = paidOf(o), price = o.price || 0, left = Math.max(0, price - paid);
  const pct = price ? Math.min(100, Math.round(paid / price * 100)) : 0;
  const pays = (o.payments || []).slice().sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt));
  return `<div class="po-money anim" style="--i:4">
    <div class="pm-head"><h3>${icon('wallet')}${t('payment')}</h3><button class="btn btn-sm btn-primary" data-act="pay" data-id="${o.id}">${icon('plus')}${t('takePaymentShort')}</button></div>
    ${price ? `<div class="pm-nums"><div><small>${t('price')}</small><b>${fmtMoney(price)}</b></div><div><small>${t('paid')}</small><b class="ok">${fmtMoney(paid)}</b></div><div><small>${t('left')}</small><b class="${left ? 'due' : 'ok'}">${left ? fmtMoney(left) : t('paidFull')}</b></div></div>
      <div class="bar ${pct === 100 ? 'done' : ''}"><i data-wkey="pm-${o.id}" style="width:${pct}%"></i></div>`
      : `<p class="muted">${t('noPriceOrder')}${paid ? ` · ${t('paid')}: ${fmtMoney(paid)}` : ''}</p>`}
    ${pays.length ? `<div class="pay-list compact">${pays.map((p, i) => paymentRow({ o, p }, i, false)).join('')}</div>` : ''}
  </div>`;
}
function openPayment(orderId) {
  const orders = S.db.orders.slice().sort((a, b) => ((b.price - paidOf(b)) > 0) - ((a.price - paidOf(a)) > 0) || b.number - a.number);
  if (!orders.length) return toast(t('noOrders'), 'info');
  const pre = orderId || (orders[0] && orders[0].id);
  const leftOf = (id) => { const o = S.db.orders.find(x => x.id === id); return o && o.price ? Math.max(0, o.price - paidOf(o)) : 0; };
  const m = openModal({
    ic: 'wallet', title: t('takePayment'),
    body: `<div style="display:flex;flex-direction:column;gap:14px">
      <div class="field"><label for="pay-order">${icon('box')}${t('order')} <span class="req">*</span></label>
        <select class="input" id="pay-order">${orders.map(o => `<option value="${o.id}" ${o.id === pre ? 'selected' : ''}>#${o.number} · ${esc(o.title)}${o.client ? ' · ' + esc(o.client) : ''}</option>`).join('')}</select></div>
      <div class="field"><label for="pay-amt">${icon('wallet')}${t('amount')}, ${t('currency')} <span class="req">*</span></label>
        <input class="input" id="pay-amt" type="number" min="1" step="1" inputmode="numeric" autofocus>
        <div class="pay-left" id="pay-left"></div></div>
      <div class="grid-2">
        ${fieldHtml(t('payDate'), 'calendar', 'id="pay-date" type="date"', todayYMD())}
        <div class="field"><label for="pay-method">${icon('layers')}${t('payMethod')}</label>
          <select class="input" id="pay-method">${METHODS.map(v => `<option value="${v}">${t('m_' + v)}</option>`).join('')}</select></div>
      </div>
      ${fieldHtml(t('note'), 'note', `id="pay-note" placeholder="${t('payNotePh')}"`, '')}
    </div>`,
    foot: `<button class="btn" data-close>${t('cancel')}</button><button class="btn btn-primary" data-ok>${icon('check')}${t('save')}</button>`,
  });
  const sel = $('#pay-order', m.el), amt = $('#pay-amt', m.el);
  const showLeft = () => {
    const l = leftOf(sel.value);
    $('#pay-left', m.el).innerHTML = l ? `${t('left')}: <b>${fmtMoney(l)}</b> <button type="button" class="link-btn" data-fill="${l}">${t('payAll')}</button>` : '';
  };
  showLeft();
  sel.onchange = showLeft;
  m.el.addEventListener('click', e => { const b = e.target.closest('[data-fill]'); if (b) { amt.value = b.dataset.fill; amt.focus(); } });
  const submit = async () => {
    const v = Math.round(Number(amt.value));
    if (!(v > 0)) { amt.classList.add('err', 'shake'); setTimeout(() => amt.classList.remove('shake'), 500); toast(t('amountRequired'), 'error'); amt.focus(); return; }
    const btn = $('[data-ok]', m.el);
    if (btn.disabled) return;
    busy(btn, true);
    try {
      await api('POST', `/orders/${sel.value}/payments`, { amount: v, date: $('#pay-date', m.el).value, method: $('#pay-method', m.el).value, note: $('#pay-note', m.el).value });
      m.close(); toast(t('paymentSaved')); load(true);
    } catch (err) { busy(btn, false); toast(t('error') + ': ' + err.message, 'error'); }
  };
  $('[data-ok]', m.el).onclick = submit;
  m.el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') submit(); });
}

/* ---------- работник: кабинет ---------- */
function viewCabinet() {
  const w = W(S.workerId);
  const active = myActive();
  const done = myDone();
  const today = done.filter(x => x.a.finishedAt && new Date(x.a.finishedAt).toDateString() === new Date().toDateString()).length;
  return `<div class="card hello-card anim">${avatar(w, 'lg')}<div class="hello-txt"><h2>${t('hello')}, ${esc(nm(w))}</h2>
      ${w && (w.position || w.about) ? `<p class="hello-about">${w.position ? `<b>${esc(w.position)}</b>` : ''}${w.position && w.about ? ' · ' : ''}${esc(w.about || '')}</p>` : `<p>${t('cabinetSub')}</p>`}</div>
      <button class="btn hello-edit" data-act="profile">${icon('edit')}${t('editProfile')}</button></div>
    <div class="stats three">
      ${statTile(active.length, t('st_myActive'), 'activity', 'var(--warn)', 1)}
      ${statTile(today, t('st_today'), 'zap', 'var(--accent)', 2)}
      ${statTile(done.length, t('st_total'), 'award', 'var(--success)', 3)}
    </div>
    <div class="group-head anim" style="--i:4"><h3>${t('myActive')}</h3><span class="num">${active.length}</span><span class="line"></span></div>
    ${active.length ? `<div class="actions-list">${active.map(({ o, a, idx }, i) => actionCard(o, a, idx, 'mine', i + 5, true)).join('')}</div>`
      : emptyState('helmet', t('noMine'), t('noMineSub'), `<button class="btn btn-primary" data-act="nav" data-v="tasks">${icon('list')}${t('goTasks')}</button>`)}`;
}
/* ---------- директор / зам: кабинет ---------- */
function viewBossCabinet() {
  const pr = S.profile || {};
  const orders = S.db.orders;
  const open = orders.filter(o => orderStatus(o) !== 'done');
  const late = open.filter(o => isOverdue(o.deadline));
  const todayStr = new Date().toDateString();
  const doneToday = allActions().filter(x => x.a.status === 'done' && x.a.finishedAt && new Date(x.a.finishedAt).toDateString() === todayStr).length;
  const people = workingPeople(allActions());
  // сначала просроченные и срочные, затем по сроку
  const pr2 = (o) => PRIO_ORDER.indexOf(o.priority || 'normal');
  const dl = (o) => o.deadline || '9999-99-99';
  const list = open.slice().sort((a, b) => (isOverdue(b.deadline) - isOverdue(a.deadline)) || (pr2(a) - pr2(b)) || dl(a).localeCompare(dl(b))).slice(0, 6);
  return `<div class="card hello-card anim">${bossAvatar('lg')}<div class="hello-txt"><h2>${t('hello')}, ${esc(myName())}</h2>
      <p class="hello-about">${pr.name ? `<b>${t('role_' + S.role)}</b>${pr.about ? ' · ' : ''}` : ''}${esc(pr.about || (pr.name ? '' : t('role_' + S.role + '_d')))}</p></div>
      <button class="btn hello-edit" data-act="profile">${icon('edit')}${t('editProfile')}</button></div>
    <div class="stats">
      ${statTile(open.length, t('st_openOrders'), 'box', 'var(--accent)', 1)}
      ${statTile(late.length, t('overdue'), 'alert', 'var(--danger)', 2)}
      ${statTile(doneToday, t('st_teamToday'), 'zap', 'var(--success)', 3)}
      ${statTile(people.length, t('st_busyPeople'), 'users', 'var(--warn)', 4)}
    </div>
    <div class="group-head anim" style="--i:5"><h3>${t('openOrders')}</h3><span class="num">${open.length}</span><span class="line"></span>
      ${orders.length ? `<button class="btn btn-sm btn-ghost" data-act="nav" data-v="orders">${t('allOrders')}${icon('chevronRight')}</button>` : ''}</div>
    ${list.length ? `<div class="order-grid">${list.map((o, i) => orderCard(o, i + 3)).join('')}</div>`
      : emptyState('inbox', t('noOpenOrders'), '', `<button class="btn btn-primary" data-act="new-order">${icon('plus')}${t('newOrder')}</button>`)}`;
}
function viewHistory() {
  const done = myDone().sort((x, y) => (y.a.finishedAt || '').localeCompare(x.a.finishedAt || ''));
  return `<div class="page-head anim"><div><h1>${t('history')}</h1><p>${t('historySub')}</p></div></div>
    ${done.length ? `<div class="actions-list">${done.map(({ o, a, idx }, i) => actionCard(o, a, idx, 'history', Math.min(i, 12) + 1, true)).join('')}</div>`
      : emptyState('history', t('historyEmpty'), '')}`;
}

/* ---------- модальные окна ---------- */
function openModal({ title, ic, body, foot, wide, sticky }) {
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
    ${title != null ? `<div class="modal-head">${ic ? `<span class="stat-ic" style="--c:var(--accent);width:40px;height:40px;border-radius:12px">${icon(ic)}</span>` : ''}<h3>${title}</h3><button class="icon-btn" data-close>${icon('x')}</button></div>` : ''}
    <div class="modal-body">${body}</div>
    ${foot ? `<div class="modal-foot">${foot}</div>` : ''}</div>`;
  $('#modal-root').appendChild(back);
  document.body.style.overflow = 'hidden';
  const m = { el: back, onClose: null };
  m.close = () => {
    if (back.classList.contains('closing')) return;
    back.classList.add('closing');
    if (m.onClose) m.onClose();
    setTimeout(() => { back.remove(); if (!$('#modal-root').children.length) document.body.style.overflow = ''; }, 230);
  };
  back._close = m.close;
  back.addEventListener('click', e => {
    if ((e.target === back && !sticky) || e.target.closest('[data-close]')) m.close();
  });
  setTimeout(() => { const f = $('[autofocus]', back); if (f) f.focus(); }, 60);
  return m;
}
function confirmBox({ title, text, ok, danger = true, ic = 'trash' }) {
  return new Promise(res => {
    let answered = false;
    const m = openModal({
      body: `<div style="text-align:center"><div class="confirm-ic" style="--c:${danger ? 'var(--danger)' : 'var(--accent)'};margin:0 auto 14px">${icon(ic)}</div>
        <h3 style="font-size:20px">${title}</h3><p class="muted" style="margin-top:8px">${text || ''}</p></div>`,
      foot: `<button class="btn" data-close>${t('cancel')}</button><button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-ok>${icon(ic)}${ok || t('confirm')}</button>`,
    });
    $('[data-ok]', m.el).onclick = () => { answered = true; res(true); m.close(); };
    m.onClose = () => { if (!answered) res(false); };
  });
}
function toast(msg, type = 'success') {
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  el.innerHTML = icon(type === 'error' ? 'alert' : type === 'info' ? 'info' : 'checkCircle') + `<span>${esc(msg)}</span><i class="toast-time"></i>`;
  $('#toasts').appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 350); }, 3000);
}
function busy(btn, on) {
  if (!btn) return;
  if (on) { btn._html = btn.innerHTML; btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>'; }
  else { btn.disabled = false; if (btn._html) btn.innerHTML = btn._html; }
}

/* ---------- фото ---------- */
const seenPhotos = new Set();
function uploaderHtml(key, arr) {
  return `<div class="uploader" data-up="${key}">${arr.map((u, i) => {
    const fresh = seenPhotos.has(u) ? '' : 'fresh'; seenPhotos.add(u);
    return `<div class="up-item ${fresh}"><img src="${esc(media(u))}" alt="" data-act="lightbox" data-src="${esc(u)}" data-group="${key}"><button type="button" class="rm" data-up-rm="${i}">${icon('x')}</button></div>`;
  }).join('')}<label class="up-add">${icon('camera')}<span>${t('addPhoto')}</span><input type="file" accept="image/*" multiple></label></div>`;
}
function compress(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const max = 1600, k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      res(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('image')); };
    img.src = url;
  });
}
function bindUploaders(root, resolve) {
  const rerender = (key) => { const box = $(`[data-up="${key}"]`, root); if (box) box.outerHTML = uploaderHtml(key, resolve(key)); };
  root.addEventListener('change', async e => {
    const inp = e.target;
    if (inp.type !== 'file') return;
    const key = inp.closest('[data-up]').dataset.up;
    const files = [...inp.files];
    inp.value = '';
    for (const f of files) {
      const box = $(`[data-up="${key}"]`, root);
      const ph = document.createElement('div');
      ph.className = 'up-item up-loading fresh';
      ph.innerHTML = '<div class="spinner"></div>';
      box.insertBefore(ph, $('.up-add', box));
      try {
        const data = await compress(f);
        const { url } = await api('POST', '/upload', { data });
        resolve(key).push(url);
      } catch { toast(t('error'), 'error'); }
      rerender(key);
    }
  });
  root.addEventListener('click', e => {
    const rm = e.target.closest('[data-up-rm]');
    if (!rm) return;
    const key = rm.closest('[data-up]').dataset.up;
    resolve(key).splice(Number(rm.dataset.upRm), 1);
    rerender(key);
  });
}
function openLightbox(src, group) {
  const list = [...new Set($$(`img[data-group="${CSS.escape(group)}"]`).map(i => i.dataset.src))];
  let idx = Math.max(0, list.indexOf(src));
  const lb = document.createElement('div');
  lb.className = 'lightbox';
  const draw = () => {
    lb.innerHTML = `<img src="${esc(media(list[idx]))}" alt="">
      ${list.length > 1 ? `<button class="icon-btn lb-prev" data-lb="-1">${icon('back')}</button><button class="icon-btn lb-next" data-lb="1">${icon('back')}</button><div class="lb-count">${idx + 1} / ${list.length}</div>` : ''}
      <button class="icon-btn lb-close" data-lb="x">${icon('x')}</button>`;
  };
  lb._step = (d) => { idx = (idx + d + list.length) % list.length; draw(); };
  draw();
  lb.addEventListener('click', e => {
    const b = e.target.closest('[data-lb]');
    if (!b) { if (e.target.tagName !== 'IMG') lb.remove(); return; }
    if (b.dataset.lb === 'x') return lb.remove();
    lb._step(Number(b.dataset.lb));
  });
  document.body.appendChild(lb);
}

/* ---------- редактор заказа ---------- */
let draft = null;
const newAction = () => ({ title: '', description: '', note: '', quantity: '', unit: '', workersNeeded: '', deadline: '', priority: 'normal', photos: [], assignees: [], _open: true, _new: true });
function prioPick(val, ai) {
  return `<div class="prio-pick">${['low', 'normal', 'high', 'urgent'].map(p => `<button type="button" class="pr-${p} ${val === p ? 'on' : ''}" data-prio="${p}" ${ai != null ? `data-ai="${ai}"` : ''}>${t('p_' + p)}</button>`).join('')}</div>`;
}
const v0 = (n) => n ? esc(n) : '';
function fieldHtml(label, ic, attrs, value, opts = {}) {
  const lab = `<label>${ic ? icon(ic) : ''}${label}${opts.req ? ' <span class="req">*</span>' : ''}</label>`;
  if (opts.area) return `<div class="field ${opts.cls || ''}">${lab}<textarea class="input" rows="${opts.rows || 3}" ${attrs}>${esc(value)}</textarea></div>`;
  return `<div class="field ${opts.cls || ''}">${lab}<input class="input" ${attrs} value="${value == null ? '' : esc(value)}"></div>`;
}
function actionsEditorHtml() {
  if (!draft.actions.length) return `<div class="muted" style="text-align:center;padding:6px 0 2px">${t('noActions')}</div>`;
  return draft.actions.map((a, i) => {
    const fresh = a._new ? 'fresh' : ''; a._new = false;
    const state = a.status === 'done' ? `<span class="badge st-done">${icon('check')}</span>`
      : a.assignees && a.assignees.length ? `<span class="badge st-progress">${icon('users')}${a.assignees.length}</span>` : '';
    const n = draft.actions.length;
    return `<div class="act-editor ${a._open ? 'open' : ''} ${fresh}" data-ai="${i}">
      <div class="ae-head" data-ed="toggle" data-ai="${i}">
        <span class="a-num">${i + 1}</span>
        <span class="t ${a.title ? '' : 'ph'}">${esc(a.title || t('actionTitle'))}</span>${state}
        <button type="button" class="icon-btn" data-ed="up" data-ai="${i}" title="${t('moveUp')}" ${i === 0 ? 'disabled style="opacity:.35"' : ''}>${icon('arrowUp')}</button>
        <button type="button" class="icon-btn" data-ed="down" data-ai="${i}" title="${t('moveDown')}" ${i === n - 1 ? 'disabled style="opacity:.35"' : ''}>${icon('arrowDown')}</button>
        <button type="button" class="icon-btn danger" data-ed="rm" data-ai="${i}" title="${t('delete')}">${icon('trash')}</button>
        ${icon('chevronDown', 'chev')}
      </div>
      <div class="ae-body"><div><div class="ae-inner">
        ${fieldHtml(t('actionTitle'), '', `data-af="title" data-ai="${i}" id="ae-title-${i}" placeholder="${t('actionTitle')}"`, a.title, { req: true })}
        <div class="grid-4">
          ${fieldHtml(t('quantity'), 'hash', `type="number" min="0" step="any" inputmode="decimal" data-af="quantity" data-ai="${i}"`, v0(a.quantity))}
          ${fieldHtml(t('unit'), '', `data-af="unit" data-ai="${i}" placeholder="${t('unitPh')}"`, a.unit)}
          ${fieldHtml(t('workersNeeded'), 'users', `type="number" min="0" step="1" inputmode="numeric" data-af="workersNeeded" data-ai="${i}"`, v0(a.workersNeeded))}
          ${fieldHtml(t('deadline'), 'calendar', `type="date" data-af="deadline" data-ai="${i}"`, a.deadline)}
        </div>
        <div class="field"><label>${icon('flag')}${t('priority')}</label>${prioPick(a.priority || 'normal', i)}</div>
        <div class="grid-2">
          ${fieldHtml(t('description'), 'file', `data-af="description" data-ai="${i}"`, a.description, { area: true })}
          ${fieldHtml(t('note'), 'note', `data-af="note" data-ai="${i}"`, a.note, { area: true })}
        </div>
        <div class="field"><label>${icon('camera')}${t('photos')}</label>${uploaderHtml('ed-a-' + i, a.photos)}</div>
      </div></div></div>
    </div>`;
  }).join('');
}
// Готовые цвета для заказа; любой другой можно выбрать через «Свой цвет».
const COLORS = [['#f4f1ea', 'c_white'], ['#d8c3a0', 'c_beige'], ['#8b8b8b', 'c_gray'], ['#1f1f1f', 'c_black'], ['#7a4b2a', 'c_brown'],
  ['#1f5c4b', 'c_green'], ['#2d4a78', 'c_blue'], ['#d9a21b', 'c_yellow'], ['#c4522b', 'c_terracotta'], ['#8e2f3c', 'c_burgundy']];
const presetName = (hx) => { const c = COLORS.find(x => x[0] === hx); return c ? t(c[1]) : ''; };
// цвета заказа: новый формат — массив colors, у старых заказов — один color
const orderColors = (o) => Array.isArray(o.colors) && o.colors.length ? o.colors : (o.color ? [o.color] : []);
const MAX_COLORS = 10;
const autoColorName = (list) => list.map(presetName).filter(Boolean).join(', ');
// несколько цветов: каждый готовый цвет — переключатель, свои цвета добавляются через «+»
function colorPickHtml(sel) {
  const customs = sel.filter(hx => !COLORS.some(c => c[0] === hx));
  return `<button type="button" class="sw-none ${sel.length ? '' : 'on'}" data-color="" title="${t('noColor')}" aria-label="${t('noColor')}" aria-pressed="${!sel.length}">${icon('x')}</button>
    ${COLORS.map(([hx, k]) => `<button type="button" class="swatch ${sel.includes(hx) ? 'on' : ''}" style="--sw:${hx}" data-color="${hx}" title="${t(k)}" aria-label="${t(k)}" aria-pressed="${sel.includes(hx)}">${icon('check')}</button>`).join('')}
    ${customs.map(hx => `<button type="button" class="swatch on" style="--sw:${hx}" data-color="${hx}" title="${t('customColor')} ${hx}" aria-label="${t('customColor')} ${hx}" aria-pressed="true">${icon('check')}</button>`).join('')}
    <label class="swatch custom" style="--sw:transparent" title="${t('customColor')}">${icon('plus')}<input type="color" id="ed-color" value="#888888" aria-label="${t('customColor')}"></label>
    <span class="color-count" aria-live="polite">${sel.length ? `${t('colorsSelected')}: ${sel.length}` : ''}</span>`;
}
// кружки выбранных цветов — для карточек и страницы заказа
const colorDots = (o, max = 6) => {
  const list = orderColors(o);
  if (!list.length) return '';
  return `<span class="color-dots" title="${esc(o.colorName || '')}">${list.slice(0, max).map(hx => `<i style="--sw:${esc(hx)}"></i>`).join('')}${list.length > max ? `<b>+${list.length - max}</b>` : ''}</span>`;
};
// форма заказа по бланку «Заказной лист»: разделы 1–10
function editorBody() {
  const d = draft, sh = d.sheet;
  const opt = (k, opts, kind) => shField([k, kind, opts], sh);
  const sec1 = `<div class="form-sec sh-sec"><h4><span class="sh-n">1</span>${icon('file')}${t('sh_s1')}</h4>
      <div class="grid-2 sh-grid">
        ${fieldHtml(t('sh_f_title'), '', `id="ed-title" data-f="title" placeholder="${t('sh_titlePh')}" autofocus`, d.title, { req: true, cls: 'sh-wide' })}
        ${fieldHtml(t('sh_f_orderDate'), 'calendar', 'type="date" data-s="orderDate"', sh.orderDate || '')}
        ${fieldHtml(t('sh_f_deadline'), 'calendar', 'type="date" data-f="deadline"', d.deadline)}
        ${fieldHtml(t('sh_f_client'), 'user', 'data-f="client"', d.client)}
        ${fieldHtml(t('sh_f_contactPerson'), 'user', 'data-s="contactPerson" maxlength="200"', sh.contactPerson || '')}
        ${fieldHtml(t('sh_f_phone'), 'phone', 'data-f="contact" inputmode="tel"', d.contact)}
        ${fieldHtml(t('sh_f_manager'), 'briefcase', 'data-s="manager" maxlength="200"', sh.manager || '')}
        ${fieldHtml(t('sh_f_address'), 'mapPin', 'data-f="address"', d.address, { cls: 'sh-wide' })}
        <div class="grid-2 sh-qty">
          ${fieldHtml(t('quantity'), 'hash', 'type="number" min="0" step="any" inputmode="decimal" data-f="quantity"', v0(d.quantity))}
          ${fieldHtml(t('unit'), '', `data-f="unit" placeholder="${t('unitPh')}"`, d.unit)}
        </div>
        ${seesMoney() ? fieldHtml(`${t('price')}, ${t('currency')}`, 'wallet', 'type="number" min="0" step="1" inputmode="numeric" data-f="price"', v0(d.price)) : '<div></div>'}
        ${seesMoney() ? opt('payMethod', ['prepay', 'full', 'installment'], 'one') : ''}
        ${opt('purpose', ['home', 'office', 'project', 'other'], 'multi')}
        ${opt('productType', ['sofa', 'armchair', 'chair', 'pouf', 'other'], 'multi')}
        ${fieldHtml(t('note'), 'note', 'data-f="note"', d.note, { area: true, rows: 2, cls: 'sh-wide' })}
        <div class="field sh-wide"><label>${icon('camera')}${t('sh_f_photos')}</label>${uploaderHtml('ed-order', d.photos)}</div>
      </div></div>`;
  const colors = `<div class="field" style="margin-bottom:12px"><label>${icon('palette')}${t('sh_f_fabColor')}</label><div class="color-pick" id="color-pick">${colorPickHtml(d.colors)}</div></div>`;
  return sec1 + sheetSectionsHtml(sh, 2, 8, { 5: colors }) +
    `<div class="form-sec sh-sec"><h4><span class="sh-n">9</span>${icon('list')}${t('sh_s9')}<small>${t('sh_s9Hint')}</small></h4>
      <div class="act-editors" id="act-editors">${actionsEditorHtml()}</div>
      <button type="button" class="add-action" data-ed="add">${icon('plus')}${t('addAction')}</button></div>` +
    sheetSectionsHtml(sh, 10, 10);
}
function openOrderEditor(orig) {
  draft = orig ? JSON.parse(JSON.stringify(orig)) : { title: '', client: '', contact: '', address: '', quantity: '', unit: t('sh_u_pcs'), price: '', deadline: '', priority: 'normal', color: '', colors: [], colorName: '', size: '', description: '', note: '', photos: [], actions: [] };
  draft.colors = orig ? orderColors(orig).slice() : [];
  draft.sheet = orig && orig.sheet ? draft.sheet : { orderDate: todayYMD() };
  draft.actions.forEach(a => { a._open = false; });
  // новый заказ сразу проходит по цехам: каркас, поролон, шитьё, обивка, комплектация, ОТК, упаковка
  if (!orig) SHEET_STAGES.forEach(k => draft.actions.push({ ...newAction(), title: t(k), _open: false, _new: false }));
  [...(draft.sheet.frameFiles || []), ...(draft.sheet.fabPhotos || [])].forEach(u => seenPhotos.add(u));
  [...draft.photos, ...draft.actions.flatMap(a => a.photos)].forEach(u => seenPhotos.add(u));

  const m = openModal({
    wide: true, sticky: true, ic: orig ? 'edit' : 'plus',
    title: orig ? t('editOrder') : t('newOrder'),
    body: editorBody(),
    foot: `<button class="btn" data-close>${t('cancel')}</button><button class="btn btn-primary" data-save>${icon('check')}${t('save')}</button>`,
  });
  const root = m.el;
  const rerenderActs = () => { $('#act-editors', root).innerHTML = actionsEditorHtml(); };
  bindUploaders(root, key => key === 'ed-order' ? draft.photos : key.startsWith('ed-sh-') ? (draft.sheet[key.slice(6)] ||= []) : draft.actions[Number(key.slice(5))].photos);
  bindSheet(root, draft.sheet);

  root.addEventListener('input', e => {
    const el = e.target;
    if (el.dataset.f) { draft[el.dataset.f] = el.value; if (el.id === 'ed-title') el.classList.remove('err'); }
    if (el.dataset.af) {
      const i = Number(el.dataset.ai);
      draft.actions[i][el.dataset.af] = el.value;
      if (el.dataset.af === 'title') {
        const tt = $(`.act-editor[data-ai="${i}"] .ae-head .t`, root);
        tt.textContent = el.value || t('actionTitle');
        tt.classList.toggle('ph', !el.value);
      }
    }
  });
  // цвета: нажатие добавляет или убирает; название подставляется само, пока пользователь не вписал своё
  const setColors = (next) => {
    const nameEl = $('#ed-colorName', root);
    if (!draft.colorName || draft.colorName === autoColorName(draft.colors)) { draft.colorName = autoColorName(next); if (nameEl) nameEl.value = draft.colorName; }
    draft.colors = next;
    draft.color = next[0] || '';
    $('#color-pick', root).innerHTML = colorPickHtml(next);
  };
  const toggleColor = (hx) => {
    if (!hx) return setColors([]);
    if (draft.colors.includes(hx)) return setColors(draft.colors.filter(c => c !== hx));
    if (draft.colors.length >= MAX_COLORS) return toast(t('colorMax'), 'info');
    setColors([...draft.colors, hx]);
  };
  root.addEventListener('change', e => { if (e.target.id === 'ed-color') { const hx = e.target.value.toLowerCase(); if (!draft.colors.includes(hx)) toggleColor(hx); } });
  root.addEventListener('click', async e => {
    const sw = e.target.closest('[data-color]');
    if (sw) { toggleColor(sw.dataset.color); return; }
    const pr = e.target.closest('[data-prio]');
    if (pr) {
      const p = pr.dataset.prio;
      if (pr.dataset.ai != null) draft.actions[Number(pr.dataset.ai)].priority = p; else draft.priority = p;
      $$('button', pr.parentElement).forEach(b => b.classList.toggle('on', b === pr));
      return;
    }
    const ed = e.target.closest('[data-ed]');
    if (!ed) return;
    const i = Number(ed.dataset.ai);
    const kind = ed.dataset.ed;
    if (kind === 'add') {
      draft.actions.forEach(a => { a._open = false; });
      draft.actions.push(newAction());
      $$('.act-editor', root).forEach(x => x.classList.remove('open'));
      setTimeout(() => {
        rerenderActs();
        const last = draft.actions.length - 1;
        const inp = $(`#ae-title-${last}`, root);
        if (inp) { inp.scrollIntoView({ behavior: 'smooth', block: 'center' }); setTimeout(() => inp.focus({ preventScroll: true }), 350); }
      }, 160);
    } else if (kind === 'toggle') {
      const a = draft.actions[i];
      a._open = !a._open;
      ed.parentElement.classList.toggle('open', a._open);
    } else if (kind === 'up' || kind === 'down') {
      const j = kind === 'up' ? i - 1 : i + 1;
      if (j < 0 || j >= draft.actions.length) return;
      [draft.actions[i], draft.actions[j]] = [draft.actions[j], draft.actions[i]];
      rerenderActs();
    } else if (kind === 'rm') {
      const a = draft.actions[i];
      if (a.id && (a.status === 'done' || (a.assignees && a.assignees.length))) {
        if (!await confirmBox({ title: t('delete') + '?', text: a.title })) return;
      }
      const box = ed.closest('.act-editor');
      box.classList.add('removing');
      setTimeout(() => { draft.actions.splice(i, 1); rerenderActs(); }, 260);
    }
  });
  $('[data-save]', root).onclick = async (e) => {
    const title = $('#ed-title', root);
    if (!draft.title.trim()) {
      title.classList.add('err', 'shake'); title.focus();
      setTimeout(() => title.classList.remove('shake'), 500);
      toast(t('titleRequired'), 'error');
      return;
    }
    const payload = {
      ...draft, createdBy: S.role,
      actions: draft.actions
        .filter(a => (a.title || '').trim() || (a.description || '').trim() || a.photos.length || a.id)
        .map(a => ({ id: a.id, title: (a.title || '').trim() || t('untitled'), description: a.description, note: a.note, quantity: a.quantity, unit: a.unit, workersNeeded: a.workersNeeded, deadline: a.deadline, priority: a.priority, photos: a.photos })),
    };
    const btn = e.currentTarget;
    busy(btn, true);
    try {
      const res = orig ? await api('PUT', '/orders/' + orig.id, payload) : await api('POST', '/orders', payload);
      m.close();
      toast(orig ? t('orderSaved') : t('orderCreated'));
      S.view = 'order'; S.orderId = res.id;
      await load(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) { busy(btn, false); toast(t('error') + ': ' + err.message, 'error'); }
  };
}

/* ---------- прочие окна ---------- */
function openOrderInfo(o) {
  openModal({
    ic: 'box', title: `#${o.number} · ${esc(o.title)}`,
    body: `${infoRows(o)}${o.description || o.note ? `<div style="margin-top:18px">${descHtml(o)}</div>` : ''}${o.photos.length ? `<div style="margin-top:18px">${gallery(o.photos, 'oi-' + o.id)}</div>` : ''}`,
    foot: `<button class="btn" data-close>${t('close')}</button>`,
  });
}
function openProfile() {
  const w = S.role === 'worker' ? W(S.workerId) : null;
  const src = w || S.profile;
  const p = { name: src.name || '', about: src.about || '', avatar: src.avatar || '', position: w ? w.position || '' : '' };
  const preview = () => {
    const f = avatarFace(p.avatar, p.name ? esc(initials(p.name)) : (w ? (w.num || '?') : icon(S.role === 'director' ? 'crown' : 'shield')));
    return `<span class="avatar xl ${f.cls}" style="--h:${w ? hue(w.id + (w.num || w.name)) : 245};${f.style}">${f.html}</span>`;
  };
  const choice = (val, inner, label) => `<button type="button" class="av-opt ${p.avatar === val ? 'on' : ''}" data-av="${val}" aria-pressed="${p.avatar === val}" aria-label="${label}" title="${label}">${inner}</button>`;
  const choices = () => choice('', `<span class="avatar">${p.name ? esc(initials(p.name)) : 'Aa'}</span>`, t('avInitials'))
    + AVATARS.map(([k, c]) => choice('p:' + k, `<span class="avatar pre" style="--av:${c}">${icon(k)}</span>`, t('avatarLabel') + ' ' + k)).join('')
    + (p.avatar.startsWith('/uploads/') ? choice(p.avatar, `<span class="avatar photo"><img src="${esc(media(p.avatar))}" alt=""></span>`, t('avPhoto')) : '')
    + `<label class="av-opt av-upload" title="${t('avPhoto')}">${icon('camera')}<span>${t('avPhoto')}</span><input type="file" accept="image/*" id="pf-file"></label>`;
  const m = openModal({
    ic: 'user', title: t('editProfile'),
    body: `<div class="pf">
      ${APP_MODE ? '' : `<button type="button" class="pf-install" data-act="install-open" data-close>${icon('smartphone')}<span>${t('installApp')}</span>${icon('chevronRight')}</button>`}
      <div class="pf-head"><div id="pf-preview">${preview()}</div><div><b id="pf-name-view">${esc(p.name || (w ? nm(w) : t('role_' + S.role)))}</b><small>${t('role_' + S.role)} · ${esc(S.login)}</small></div></div>
      <div class="field"><label>${t('avatarLabel')}</label><div class="av-grid" id="pf-avatars">${choices()}</div></div>
      ${fieldHtml(t('name'), 'user', `id="pf-name" maxlength="80" autocomplete="name" placeholder="${t('namePh')}"`, p.name)}
      ${w ? fieldHtml(t('position'), 'briefcase', `id="pf-pos" maxlength="80" placeholder="${t('positionPh')}"`, p.position) : ''}
      <div class="field"><label for="pf-about">${icon('note')}${t('about')}</label>
        <textarea class="input" id="pf-about" rows="3" maxlength="300" placeholder="${t('aboutPh')}">${esc(p.about)}</textarea>
        <small class="pf-count" id="pf-count">${p.about.length} / 300</small></div>
    </div>`,
    foot: `<button class="btn" data-close>${t('cancel')}</button><button class="btn btn-primary" data-ok>${icon('check')}${t('save')}</button>`,
  });
  const root = m.el;
  const redraw = () => { $('#pf-preview', root).innerHTML = preview(); $('#pf-avatars', root).innerHTML = choices(); };
  root.addEventListener('input', e => {
    if (e.target.id === 'pf-name') { p.name = e.target.value; $('#pf-name-view', root).textContent = p.name || (w ? nm(w) : t('role_' + S.role)); redraw(); }
    if (e.target.id === 'pf-pos') p.position = e.target.value;
    if (e.target.id === 'pf-about') { p.about = e.target.value; $('#pf-count', root).textContent = `${p.about.length} / 300`; }
  });
  root.addEventListener('click', e => {
    const o = e.target.closest('[data-av]');
    if (o) { p.avatar = o.dataset.av; redraw(); }
  });
  root.addEventListener('change', async e => {
    if (e.target.id !== 'pf-file' || !e.target.files[0]) return;
    const file = e.target.files[0];
    $('#pf-preview', root).innerHTML = '<span class="avatar xl"><span class="spinner"></span></span>';
    try {
      const { url } = await api('POST', '/upload', { data: await compress(file) });
      p.avatar = url;
    } catch { toast(t('error'), 'error'); }
    redraw();
  });
  $('[data-ok]', root).onclick = async (e) => {
    const btn = e.currentTarget; busy(btn, true);
    try {
      const me = await api('PUT', '/profile', p);
      S.profile = me.profile;
      if (w) Object.assign(w, { name: p.name.trim(), about: p.about.trim(), avatar: p.avatar, position: p.position.trim() });
      m.close(); toast(t('profileSaved')); render(true); load(true);
    } catch (err) { busy(btn, false); toast(t('error') + ': ' + err.message, 'error'); }
  };
}
function genPassword() {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  const r = crypto.getRandomValues(new Uint32Array(8));
  return [...r].map(n => abc[n % abc.length]).join('');
}
// Новый работник: только логин и пароль. Имя, фото и должность работник заполнит сам в «Изменить профиль».
function openAddWorker() {
  const m = openModal({
    ic: 'userPlus', title: t('addWorker'),
    body: `<form id="aw-form" novalidate style="display:flex;flex-direction:column;gap:14px">
      <p class="muted" style="margin-top:-4px">${t('newWorkerSub')}</p>
      <div class="field"><label for="aw-login">${icon('user')}${t('loginLabel')} <span class="req">*</span></label>
        <input class="input" id="aw-login" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="${t('loginPh')}" autofocus></div>
      <div class="field"><label for="aw-pass">${icon('lock')}${t('password')} <span class="req">*</span></label>
        <div class="pw-wrap aw-pw"><input class="input" id="aw-pass" type="text" autocomplete="new-password" spellcheck="false" value="${genPassword()}">
          <button type="button" class="btn btn-sm" data-gen>${t('genPw')}</button></div>
        <small class="muted">${t('pwMin')}</small></div>
      <p class="aw-err" id="aw-err" role="alert"></p>
    </form>`,
    foot: `<button class="btn" data-close>${t('cancel')}</button><button class="btn btn-primary" data-ok>${icon('check')}${t('create')}</button>`,
  });
  const login = $('#aw-login', m.el), pass = $('#aw-pass', m.el), err = $('#aw-err', m.el);
  const showErr = (msg, el) => { err.textContent = msg; if (el) { el.classList.add('err', 'shake'); setTimeout(() => el.classList.remove('shake'), 500); el.focus(); } };
  $('[data-gen]', m.el).onclick = () => { pass.value = genPassword(); pass.classList.remove('err'); };
  [login, pass].forEach(el => el.addEventListener('input', () => { el.classList.remove('err'); err.textContent = ''; }));
  const submit = async () => {
    const btn = $('[data-ok]', m.el);
    if (btn.disabled) return;
    if (login.value.trim().length < 3) return showErr(t('badLogin'), login);
    if (pass.value.length < 6) return showErr(t('pwMin'), pass);
    busy(btn, true);
    try {
      const r = await api('POST', '/accounts', { login: login.value, password: pass.value });
      load(false);
      showCreated(m, r.login, pass.value);
    } catch (e) {
      busy(btn, false);
      if (e.status === 409) showErr(t('loginTaken'), login);
      else if (e.message === 'bad_login') showErr(t('badLogin'), login);
      else if (e.message === 'bad_password') showErr(t('pwMin'), pass);
      else showErr(t('error') + ': ' + e.message);
    }
  };
  $('[data-ok]', m.el).onclick = submit;
  $('#aw-form', m.el).addEventListener('submit', (e) => { e.preventDefault(); submit(); });
  m.el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); submit(); } });
}
// после создания — данные для входа, которые нужно передать работнику
function showCreated(m, login, pw) {
  const text = `${location.origin}\n${t('loginLabel')}: ${login}\n${t('password')}: ${pw}`;
  $('.modal-head h3', m.el).textContent = t('workerCreated');
  $('.modal-body', m.el).innerHTML = `<div class="aw-done">
    <p>${t('giveToWorker')}</p>
    <div class="aw-creds"><div><small>${t('siteLabel')}</small><b>${esc(location.host)}</b></div><div><small>${t('loginLabel')}</small><b>${esc(login)}</b></div><div><small>${t('password')}</small><b>${esc(pw)}</b></div></div>
    <p class="muted">${t('workerFillsProfile')}</p></div>`;
  $('.modal-foot', m.el).innerHTML = `<button class="btn" data-copy>${icon('copy')}${t('copy')}</button><button class="btn btn-primary" data-close>${icon('check')}${t('done')}</button>`;
  $('[data-copy]', m.el).onclick = async () => {
    try { await navigator.clipboard.writeText(text); toast(t('credsCopied')); }
    catch { const r = document.createRange(); r.selectNodeContents($('.aw-creds', m.el)); getSelection().removeAllRanges(); getSelection().addRange(r); toast(t('copyManual'), 'info'); }
  };
}
function openFinish(id) {
  const f = findAct(id);
  if (!f) return;
  const fd = { photos: [] };
  const m = openModal({
    ic: 'checkCircle', title: t('finishTitle'),
    body: `<div style="padding:14px 16px;border-radius:14px;background:var(--surface-2);margin-bottom:18px">
        <div class="a-order">${icon('box')}#${f.o.number} · ${esc(f.o.title)}</div><div class="a-title">${esc(f.a.title)}</div></div>
      <div style="display:flex;flex-direction:column;gap:16px">
        ${fieldHtml(t('finishComment'), 'message', `id="fin-c" placeholder="${t('finishCommentPh')}"`, '', { area: true })}
        <div class="field"><label>${icon('camera')}${t('finishPhotos')}</label>${uploaderHtml('fin', fd.photos)}</div>
      </div>`,
    foot: `<button class="btn" data-close>${t('cancel')}</button><button class="btn btn-success" data-ok>${icon('check')}${t('finishConfirm')}</button>`,
  });
  bindUploaders(m.el, () => fd.photos);
  $('[data-ok]', m.el).onclick = async (e) => {
    const btn = e.currentTarget; busy(btn, true);
    try {
      await api('POST', `/actions/${id}/finish`, { workerId: S.workerId, comment: $('#fin-c', m.el).value, photos: fd.photos });
      m.close(); celebrate(); load(true);
    } catch (err) { busy(btn, false); toast(t('error') + ': ' + err.message, 'error'); load(true); }
  };
}
function celebrate() {
  const ov = document.createElement('div');
  ov.className = 'success-overlay';
  ov.innerHTML = `<div class="success-box"><svg viewBox="0 0 130 130"><circle class="disc" cx="65" cy="65" r="52"/><circle cx="65" cy="65" r="60"/><path d="M42 66 l15 15 l31 -32"/></svg><h3>${t('finishedOk')}</h3></div>`;
  document.body.appendChild(ov);
  setTimeout(() => { ov.classList.add('out'); setTimeout(() => ov.remove(), 300); }, 1300);
}

/* ---------- тема ---------- */
function toggleTheme(btn) {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  const apply = () => {
    document.documentElement.dataset.theme = next;
    localStorage.setItem('of_theme', next);
    $$('.theme-btn').forEach(b => { b.innerHTML = icon(next === 'dark' ? 'sun' : 'moon'); });
  };
  if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const r = btn.getBoundingClientRect();
    document.documentElement.style.setProperty('--vt-x', r.left + r.width / 2 + 'px');
    document.documentElement.style.setProperty('--vt-y', r.top + r.height / 2 + 'px');
    document.documentElement.dataset.vt = 'theme';
    document.startViewTransition(apply).finished.finally(() => { delete document.documentElement.dataset.vt; });
  } else apply();
}

/* ---------- действия по клику ---------- */
// глубина экрана: заказ и открытая переписка — «внутри» списка
const depthOf = () => (S.view === 'order' || (S.view === 'chat' && S.chatId)) ? 2 : 1;
// Плавный переход между экранами (View Transitions): вглубь — справа, назад — слева, между разделами — растворение.
function navTransition(update, dir) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!document.startViewTransition || reduce || !S.role || !S.loaded) { update(false); return; }
  const html = document.documentElement;
  html.dataset.nav = dir;
  const vt = document.startViewTransition(() => update(true));
  vt.finished.finally(() => { if (html.dataset.nav === dir) delete html.dataset.nav; });
}
function go(v, extra = {}) {
  const from = depthOf();
  Object.assign(S, { view: v, q: '' }, extra);
  allowedView();
  syncUrl(true);
  const to = depthOf();
  navTransition((smooth) => { render(smooth); window.scrollTo({ top: 0 }); }, to > from ? 'fwd' : to < from ? 'back' : 'fade');
}
async function doAct(id, op, okMsg) {
  try {
    await api('POST', `/actions/${id}/${op}`, { workerId: S.workerId });
    if (okMsg) toast(okMsg, op === 'leave' ? 'info' : 'success');
  } catch (err) { toast(t('error') + ': ' + err.message, 'error'); }
  load(true);
}
const ACTS = {
  ...STOCK_ACTS,
  logout: async () => {
    try { await api('POST', '/logout'); } catch { /* всё равно выходим */ }
    auth.clear();
    location.reload(); // сбрасывает данные и живое подключение прошлого пользователя
  },
  'install-open': () => { history.pushState(null, '', '/install'); S.installOpen = true; checkApk(); render(false); window.scrollTo({ top: 0 }); },
  'install-close': () => { S.installOpen = false; S.installPlat = null; history.replaceState(null, '', S.role ? pathFor() : '/'); render(false); },
  'install-plat': (el) => { S.installPlat = el.dataset.v; render(true); },
  'pwa-install': async () => {
    if (!S.installEvt) return;
    S.installEvt.prompt();
    await S.installEvt.userChoice.catch(() => null);
    S.installEvt = null; render(true);
  },
  'copy-url': async (el) => {
    try { await navigator.clipboard.writeText(location.origin); toast(t('copied')); }
    catch { const r = document.createRange(); r.selectNodeContents($('#inst-url')); getSelection().removeAllRanges(); getSelection().addRange(r); toast(t('copyManual'), 'info'); }
  },
  'toggle-pw': () => {
    S.showPw = !S.showPw;
    const inp = $('#lg-pass'), b = $('.pw-eye');
    inp.type = S.showPw ? 'text' : 'password';
    b.innerHTML = icon(S.showPw ? 'eyeOff' : 'eye');
    b.setAttribute('aria-pressed', S.showPw);
    b.setAttribute('aria-label', S.showPw ? t('hidePw') : t('showPw'));
    inp.focus();
  },
  nav: (el) => { if (S.drawer) setDrawer(false); go(el.dataset.v, { orderId: null, orderNum: null, chatId: null }); },
  drawer: () => setDrawer(!S.drawer),
  'drawer-close': () => setDrawer(false),
  'drawer-profile': () => { setDrawer(false); openProfile(); },
  'drawer-install': () => { setDrawer(false); ACTS['install-open'](); },
  'drawer-theme': (el) => {
    // тема применяется с анимацией чуть позже — новое состояние считаем заранее
    const dark = document.documentElement.dataset.theme !== 'dark';
    toggleTheme(el);
    el.setAttribute('aria-checked', String(dark));
    $('.switch', el).classList.toggle('on', dark);
    el.querySelector('.ic').outerHTML = icon(dark ? 'moon' : 'sun');
  },
  lang: (el) => {
    const seg = el.closest('.seg');
    $$('button', seg).forEach(b => b.classList.toggle('on', b === el));
    placeThumb(seg);
    S.lang = el.dataset.v; localStorage.setItem('of_lang', S.lang);
    setTimeout(() => render(true), 260);
  },
  theme: (el) => toggleTheme(el),
  'new-order': () => { if (isBoss()) openOrderEditor(null); },
  'open-order': (el) => go('order', { orderId: el.dataset.id, orderNum: null, gi: 0 }),
  period: (el) => { S.period = el.dataset.v; render(true); },
  pay: (el) => { if (seesMoney()) openPayment(el.dataset.id); },
  'del-pay': async (el) => {
    if (!await confirmBox({ title: t('confirmDeletePayment'), text: t('confirmDeletePaymentSub'), ok: t('delete') })) return;
    try { await api('DELETE', `/orders/${el.dataset.o}/payments/${el.dataset.p}`); toast(t('paymentDeleted')); load(true); }
    catch (err) { toast(t('error') + ': ' + err.message, 'error'); }
  },
  gal: (el) => setGal(S.gi + Number(el.dataset.d)),
  'gal-pick': (el) => setGal(Number(el.dataset.k)),
  'edit-order': (el) => { if (!isBoss()) return; const o = S.db.orders.find(x => x.id === el.dataset.id); if (o) openOrderEditor(o); },
  'delete-order': async (el) => {
    if (S.role !== 'director') return toast(t('onlyDirector'), 'error');
    const dOrd = S.db.orders.find(x => x.id === el.dataset.id);
    const withPays = dOrd && (dOrd.payments || []).length;
    if (!await confirmBox({ title: t('confirmDeleteOrder'), text: t('confirmDeleteOrderSub') + (withPays ? ' ' + t('deleteOrderPays') : ''), ok: t('delete') })) return;
    await api('DELETE', '/orders/' + el.dataset.id);
    toast(t('orderDeleted'));
    go('orders', { orderId: null, orderNum: null }); load(false);
  },
  reopen: (el) => doAct(el.dataset.id, 'reopen', t('reopened')),
  take: (el) => { busy(el, true); doAct(el.dataset.id, 'join', t('joinedOk')); },
  leave: (el) => doAct(el.dataset.id, 'leave', t('leftOk')),
  finish: (el) => openFinish(el.dataset.id),
  'order-info': (el) => { const o = S.db.orders.find(x => x.id === el.dataset.id); if (o) openOrderInfo(o); },
  'add-worker': () => openAddWorker(),
  profile: () => openProfile(),
  'del-worker': async (el) => {
    if (!await confirmBox({ title: t('confirmDeleteWorker'), text: t('confirmDeleteWorkerSub'), ok: t('delete') })) return;
    await api('DELETE', '/workers/' + el.dataset.id);
    toast(t('workerDeleted')); load(true);
  },
  prio: (el) => { S.prio = el.dataset.v; $('#prio-list').innerHTML = prioListHtml(); $('#orders-list').innerHTML = ordersListHtml(); },
  'task-filter': (el) => { S.taskFilter = el.dataset.v; $('#chips').innerHTML = taskChips(); $('#tasks-list').innerHTML = tasksListHtml(); },
  lightbox: (el) => openLightbox(el.dataset.src, el.dataset.group),
};

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const fn = ACTS[el.dataset.act];
  if (fn) fn(el, e);
});
// волна при нажатии
document.addEventListener('pointerdown', e => {
  const b = e.target.closest('.btn, .icon-btn, .chip, .nav-item');
  if (!b) return;
  const r = b.getBoundingClientRect(), size = Math.max(r.width, r.height);
  const s = document.createElement('span');
  s.className = 'ripple';
  s.style.cssText = `width:${size}px;height:${size}px;left:${e.clientX - r.left - size / 2}px;top:${e.clientY - r.top - size / 2}px`;
  if (getComputedStyle(b).position === 'static') b.style.position = 'relative';
  b.style.overflow = 'hidden';
  b.appendChild(s);
  setTimeout(() => s.remove(), 650);
});
document.addEventListener('input', e => {
  if (e.target.id !== 'q') return;
  S.q = e.target.value;
  if ($('#orders-list')) $('#orders-list').innerHTML = ordersListHtml();
  if ($('#tasks-list')) $('#tasks-list').innerHTML = tasksListHtml();
});
document.addEventListener('keydown', e => {
  const lb = $('.lightbox');
  if (lb) {
    if (e.key === 'Escape') lb.remove();
    if (e.key === 'ArrowLeft') lb._step(-1);
    if (e.key === 'ArrowRight') lb._step(1);
    return;
  }
  if (e.key === 'Escape' && S.drawer && !$('.modal-back:not(.closing)')) { setDrawer(false); return; }
  if (e.key === 'Escape') {
    const ms = $$('.modal-back:not(.closing)');
    if (ms.length) ms[ms.length - 1]._close();
  }
});
document.addEventListener('change', e => {
  if (e.target.id !== 'sort') return;
  S.sort = e.target.value;
  $('#orders-list').innerHTML = ordersListHtml();
  $('#sort')?.focus();
});
window.addEventListener('resize', () => $$('.seg').forEach(s => placeThumb(s, true)));

document.addEventListener('submit', e => {
  if (e.target.id !== 'login-form') return;
  e.preventDefault();
  submitLogin(e.target);
});

Object.assign(ACTS, CHAT_ACTS);

/* ---------- старт ---------- */
if (location.hash === '#install') history.replaceState(null, '', '/install');
if (!S.installOpen) Object.assign(S, routeFromUrl());
render(false);
checkAuth();
if (S.installOpen) checkApk();
