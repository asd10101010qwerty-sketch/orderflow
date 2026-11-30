/* OrderFlow — чат в стиле мессенджера: список чатов слева, переписка справа.
   Подключается до app.js; функции app.js (api, t, esc, icon, toast, go, render ...) вызываются только во время работы. */
const CH = {
  loaded: false, me: '', people: {}, chats: [],
  msgs: {}, more: {}, reads: {}, loadingOld: {},
  typing: {}, reply: null, edit: null, photos: [], uploading: 0, q: '', shown: {},
  stick: true, newBelow: 0,
};

/* ---------- данные ---------- */
async function loadChats() {
  try {
    const d = await api('GET', '/chat');
    CH.me = d.me;
    CH.people = Object.fromEntries(d.people.map(p => [p.id, p]));
    CH.chats = d.chats;
    CH.loaded = true;
  } catch { return; }
  // в чате появились сообщения, которых нет в запомненной переписке: закрытый чат перечитаем при открытии, открытый — сразу
  let stale = false;
  for (const c of CH.chats) {
    const have = CH.msgs[c.id];
    if (!have || !c.last || CH.loadingOld[c.id]) continue;
    const top = have.length ? have[have.length - 1].seq : 0;
    if (c.last.seq > top) {
      if (S.view === 'chat' && S.chatId === c.id) stale = true;
      else delete CH.msgs[c.id];
    }
  }
  chatPaint();
  if (stale) pullLatest(S.chatId);
  else if (S.view === 'chat' && S.chatId) ensureMsgs(S.chatId);
}
const chatById = (id) => CH.chats.find(c => c.id === id);
async function ensureMsgs(id) {
  if (CH.msgs[id] || CH.loadingOld[id]) { chatMarkRead(); return; }
  CH.loadingOld[id] = true;
  try {
    const d = await api('GET', `/chat/${id}/messages`);
    CH.msgs[id] = d.messages; CH.more[id] = d.hasMore; CH.reads[id] = d.reads;
    CH.stick = true;
  } catch (err) {
    if (err.status === 404) { toast(t('chatGone'), 'info'); go('chat', { chatId: null }); }
  }
  CH.loadingOld[id] = false;
  chatPaint();
  chatMarkRead();
}
// новые и изменённые сообщения последней страницы
async function pullLatest(id) {
  if (!CH.msgs[id] || CH.pulling) return false;
  CH.pulling = true;
  try {
    const d = await api('GET', `/chat/${id}/messages`);
    const byId = new Map((CH.msgs[id] || []).map(m => [m.id, m]));
    for (const m of d.messages) byId.set(m.id, m);
    CH.msgs[id] = [...byId.values()].sort((a, b) => a.seq - b.seq);
    CH.reads[id] = d.reads;
    return true;
  } catch { return false; /* повторим при следующем событии */ }
  finally {
    CH.pulling = false;
    if (S.view === 'chat' && S.chatId === id) { chatPaint(); chatMarkRead(); }
  }
}
async function refreshChat(id) {
  await pullLatest(id);
  await loadChats();
  if (S.view === 'chat' && S.chatId === id) chatMarkRead();
}
async function loadOlder(id) {
  if (!CH.more[id] || CH.loadingOld[id]) return;
  const list = CH.msgs[id] || [];
  CH.loadingOld[id] = true;
  const box = $('#chat-msgs');
  const fromBottom = box ? box.scrollHeight - box.scrollTop : 0;
  try {
    const d = await api('GET', `/chat/${id}/messages?before=${list.length ? list[0].seq : ''}`);
    CH.msgs[id] = [...d.messages, ...list]; CH.more[id] = d.hasMore;
  } catch { /* повторим при следующей прокрутке */ }
  CH.loadingOld[id] = false;
  paintMsgs(false);
  const b = $('#chat-msgs');
  if (b) b.scrollTop = b.scrollHeight - fromBottom;
}

/* ---------- имена, аватары, время ---------- */
const personName = (p) => !p ? t('deletedUser') : (p.name || (p.role === 'worker' ? `${t('role_worker')} ${p.num || ''}`.trim() : t('role_' + p.role)));
const nameOf = (login) => login === CH.me ? t('you') : personName(CH.people[login]);
function personAvatar(p, cls = '') {
  if (!p) return `<span class="avatar ${cls}" style="--h:0">?</span>`;
  const f = avatarFace(p.avatar, esc(initials(personName(p))));
  return `<span class="avatar ${cls} ${f.cls}" style="--h:${hue(p.id)};${f.style}">${f.html}</span>`;
}
const otherOf = (c) => c.type === 'direct' ? CH.people[c.members.find(l => l !== CH.me) || c.members[0]] : null;
function chatTitle(c) {
  if (c.type === 'general') return t('generalChat');
  if (c.type === 'group') return c.title;
  return personName(otherOf(c));
}
function chatAvatar(c, cls = '') {
  if (c.type === 'general') return `<span class="avatar ${cls} pre" style="--av:var(--accent)">${icon('users')}</span>`;
  if (c.type === 'group') return `<span class="avatar ${cls}" style="--h:${hue(c.id)}">${esc(initials(c.title))}</span>`;
  const p = otherOf(c);
  return `<span class="tg-av">${personAvatar(p, cls)}${p && p.online ? '<i class="tg-on"></i>' : ''}</span>`;
}
const dayKey = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };
const hhmm = (iso) => { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
function listTime(iso) {
  if (!iso) return '';
  const d = new Date(iso), n = new Date();
  if (dayKey(iso) === dayKey(n.toISOString())) return hhmm(iso);
  const days = (new Date(n.toDateString()) - new Date(d.toDateString())) / 864e5;
  if (days < 7) return safeFmt(() => d.toLocaleDateString(loc(), { weekday: 'short' }), '');
  return safeFmt(() => d.toLocaleDateString(loc(), { day: '2-digit', month: '2-digit', year: '2-digit' }), '');
}
function dayLabel(iso) {
  const d = new Date(iso), n = new Date();
  const days = Math.round((new Date(n.toDateString()) - new Date(d.toDateString())) / 864e5);
  if (days === 0) return t('today');
  if (days === 1) return t('yesterday');
  return safeFmt(() => d.toLocaleDateString(loc(), d.getFullYear() === n.getFullYear() ? { day: 'numeric', month: 'long' } : { day: 'numeric', month: 'long', year: 'numeric' }), '');
}
function lastSeenText(p) {
  if (!p) return '';
  if (p.online) return t('online');
  if (!p.lastSeen) return t('seenLongAgo');
  const days = Math.round((new Date(new Date().toDateString()) - new Date(new Date(p.lastSeen).toDateString())) / 864e5);
  if (days === 0) return `${t('seenAt')} ${hhmm(p.lastSeen)}`;
  if (days === 1) return `${t('seenYesterday')} ${hhmm(p.lastSeen)}`;
  return `${t('seenOn')} ${safeFmt(() => new Date(p.lastSeen).toLocaleDateString(loc(), { day: 'numeric', month: 'short' }), '')}`;
}
function typingNow(id) {
  const tp = CH.typing[id];
  return tp && tp.until > Date.now() ? tp.login : null;
}
// текст с переносами и ссылками
function richText(s) {
  return esc(s).replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
}
const chatUnread = () => CH.chats.reduce((s, c) => s + (c.unread || 0), 0);
function sortedChats() {
  const key = (c) => (c.last && c.last.createdAt) || c.createdAt || '';
  return CH.chats.slice().sort((a, b) => key(b).localeCompare(key(a)));
}

/* ---------- разметка ---------- */
function previewHtml(c) {
  const tp = typingNow(c.id);
  if (tp) return `<span class="tg-typing"><i class="tg-dots"><b></b><b></b><b></b></i>${c.type === 'direct' ? t('typing') : `${esc(nameOf(tp))} ${t('typing')}`}</span>`;
  const m = c.last;
  if (!m) return `<span class="muted">${c.type === 'general' ? t('generalChatSub') : t('noMessagesYet')}</span>`;
  const who = m.from === CH.me ? `<b>${t('you')}:</b> ` : c.type !== 'direct' ? `<b>${esc(nameOf(m.from))}:</b> ` : '';
  const body = m.kind === 'order' ? `${icon('box')}${esc(t('newOrderMsg') + ': ' + m.text)}` : m.text ? esc(m.text.replace(/\s+/g, ' ').slice(0, 120)) : `${icon('image')}${t('photo')}`;
  return who + body;
}
function chatItem(c) {
  const on = c.id === S.chatId;
  const mine = c.last && c.last.from === CH.me;
  const ticks = mine ? `<span class="tg-ticks ${c.othersRead >= c.last.seq ? 'read' : ''}">${icon(c.othersRead >= c.last.seq ? 'checks' : 'check')}</span>` : '';
  return `<button class="tg-item ${on ? 'on' : ''}" data-act="chat-open" data-id="${c.id}">
    ${chatAvatar(c, 'tg-av-lg')}
    <span class="tg-item-body">
      <span class="tg-item-top"><b>${esc(chatTitle(c))}</b>${ticks}<time>${c.last ? listTime(c.last.createdAt) : ''}</time></span>
      <span class="tg-item-bot"><span class="tg-prev">${previewHtml(c)}</span>${c.unread ? `<span class="tg-badge">${c.unread > 99 ? '99+' : c.unread}</span>` : ''}</span>
    </span>
  </button>`;
}
function chatListHtml() {
  if (!CH.loaded) return `<div class="tg-skel-list" aria-busy="true">${'<div class="tg-item"><div class="sk sk-av"></div><span class="tg-item-body"><span class="sk sk-line w45"></span><span class="sk sk-line w80"></span></span></div>'.repeat(5)}</div>`;
  const q = CH.q.trim().toLowerCase();
  const chats = sortedChats().filter(c => !(c.type === 'direct' && !c.last) && (!q || chatTitle(c).toLowerCase().includes(q)));
  let html = chats.map(chatItem).join('');
  if (q) {
    // люди, с которыми ещё нет переписки, — как глобальный поиск
    const withChat = new Set(CH.chats.filter(c => c.type === 'direct' && c.last).map(c => (otherOf(c) || {}).id));
    const ppl = Object.values(CH.people).filter(p => p.id !== CH.me && !withChat.has(p.id) && personName(p).toLowerCase().includes(q));
    if (ppl.length) html += `<div class="tg-sec">${t('peopleSec')}</div>` + ppl.map(p => `<button class="tg-item" data-act="chat-direct" data-id="${esc(p.id)}">
      <span class="tg-av">${personAvatar(p, 'tg-av-lg')}${p.online ? '<i class="tg-on"></i>' : ''}</span>
      <span class="tg-item-body"><span class="tg-item-top"><b>${esc(personName(p))}</b></span><span class="tg-item-bot"><span class="tg-prev">${esc(p.about || t('role_' + p.role))}</span></span></span></button>`).join('');
  }
  return html || `<div class="tg-empty muted">${t('nothingFound')}</div>`;
}
function headStatus(c) {
  const tp = typingNow(c.id);
  if (tp) return `<span class="tg-typing"><i class="tg-dots"><b></b><b></b><b></b></i>${c.type === 'direct' ? t('typing') : `${esc(nameOf(tp))} ${t('typing')}`}</span>`;
  if (c.type === 'direct') { const p = otherOf(c); return `<span class="${p && p.online ? 'tg-online' : ''}">${lastSeenText(p)}</span>`; }
  const on = c.members.filter(l => CH.people[l] && CH.people[l].online).length;
  return `${c.members.length} ${t('membersShort')}${on ? `, ${on} ${t('onlineShort')}` : ''}`;
}
function chatHeadHtml(c) {
  const manage = c.type === 'group';
  return `<button class="icon-btn tg-back" data-act="chat-back" aria-label="${t('back')}">${icon('back')}</button>
    <button class="tg-head-who" ${c.type === 'direct' ? `data-act="person" data-id="${esc((otherOf(c) || {}).id || '')}"` : `data-act="chat-info"`}>
      ${chatAvatar(c, 'tg-av-md')}
      <span><b>${esc(chatTitle(c))}</b><small>${headStatus(c)}</small></span>
    </button>
    ${manage ? `<button class="icon-btn" data-act="chat-info" aria-label="${t('chatInfo')}" title="${t('chatInfo')}">${icon('more')}</button>` : ''}`;
}
function replyQuote(c, id) {
  const r = (CH.msgs[c.id] || []).find(x => x.id === id);
  if (!r) return '';
  if (r.deleted) return `<span class="tg-quote del">${t('msgDeleted')}</span>`;
  return `<button class="tg-quote" data-act="chat-jump" data-id="${r.id}" style="--h:${hue(r.from)}"><b>${esc(nameOf(r.from))}</b><span>${esc(msgSummary(r).slice(0, 90))}</span></button>`;
}
function msgsHtml(c) {
  const list = (CH.msgs[c.id] || []).filter(m => !m.deleted);
  if (!CH.msgs[c.id]) return `<div class="tg-skel" aria-busy="true">${[62, 38, 74, 30, 55].map((w, i) => `<div class="tg-row ${i % 2 ? 'mine' : ''}"><div class="sk sk-bubble" style="width:${w}%"></div></div>`).join('')}</div>`;
  if (!list.length) return `<div class="tg-hello"><div class="empty-ic">${icon('chats')}</div><b>${t('noMessagesYet')}</b><span>${t('sayHello')}</span></div>`;
  const group = c.type !== 'direct';
  // какие сообщения уже были на экране: новые появляются с анимацией
  const shown = CH.shown[c.id];
  const fresh = (m) => shown && !shown.has(m.id);
  let out = CH.more[c.id] ? `<div class="tg-older"><div class="spinner"></div></div>` : '';
  let prevDay = '';
  list.forEach((m, i) => {
    const day = dayKey(m.createdAt);
    if (day !== prevDay) { out += `<div class="tg-day"><span>${dayLabel(m.createdAt)}</span></div>`; prevDay = day; }
    const prev = list[i - 1], next = list[i + 1];
    const near = (a, b) => a && b && a.from === b.from && dayKey(a.createdAt) === dayKey(b.createdAt) && Math.abs(new Date(b.createdAt) - new Date(a.createdAt)) < 5 * 60e3;
    const first = !near(prev, m), last = !near(m, next);
    const mine = m.from === CH.me;
    const read = mine && c.othersRead >= m.seq;
    const isOrder = m.kind === 'order';
    const only = !isOrder && !m.text && m.photos.length;
    out += `<div class="tg-row ${mine ? 'mine' : ''} ${first ? 'first' : ''} ${last ? 'last' : ''} ${fresh(m) ? 'pop' : ''}" data-mid="${m.id}">
      ${group && !mine ? `<span class="tg-row-av">${last ? `<button class="tg-av-btn" data-act="person" data-id="${esc(m.from)}" aria-label="${esc(nameOf(m.from))}">${personAvatar(CH.people[m.from], 'tg-av-sm')}</button>` : ''}</span>` : ''}
      <div class="tg-bubble ${only && !hasReacts(m) ? 'only-photo' : ''} ${isOrder ? 'order' : ''} ${hasReacts(m) ? 'has-reacts' : ''}" data-act="chat-menu" data-id="${m.id}">
        ${group && !mine && first ? `<button class="tg-from" style="--h:${hue(m.from)}" data-act="person" data-id="${esc(m.from)}">${esc(nameOf(m.from))}</button>` : ''}
        ${isOrder ? orderCardHtml(m) : ''}
        ${m.replyTo ? replyQuote(c, m.replyTo) : ''}
        ${m.photos.length ? `<div class="tg-photos n${Math.min(m.photos.length, 4)}">${m.photos.map(u => `<img src="${esc(media(u))}" alt="" loading="lazy" data-act="lightbox" data-src="${esc(u)}" data-group="chat-${m.id}">`).join('')}</div>` : ''}
        ${m.text && !isOrder ? `<div class="tg-text">${richText(m.text)}${hasReacts(m) ? '' : '<span class="tg-spacer"></span>'}</div>` : ''}
        ${reactsHtml(m, `<span class="tg-meta">${m.editedAt ? `<i>${t('edited')}</i>` : ''}${hhmm(m.createdAt)}${mine ? `<span class="tg-ticks ${read ? 'read' : ''}">${icon(read ? 'checks' : 'check')}</span>` : ''}</span>`)}
      </div>
    </div>`;
  });
  CH.shown[c.id] = new Set(list.map(m => m.id));
  return out;
}
function composeBarHtml(c) {
  if (CH.edit) {
    const m = (CH.msgs[c.id] || []).find(x => x.id === CH.edit);
    return `<div class="tg-bar">${icon('edit')}<span><b>${t('editing')}</b>${esc((m && m.text || '').slice(0, 90))}</span><button class="icon-btn" data-act="chat-cancel" aria-label="${t('cancel')}">${icon('x')}</button></div>`;
  }
  if (CH.reply) {
    const m = (CH.msgs[c.id] || []).find(x => x.id === CH.reply);
    if (m) return `<div class="tg-bar">${icon('reply')}<span><b>${t('replyTo')} ${esc(nameOf(m.from))}</b>${m.text ? esc(m.text.slice(0, 90)) : t('photo')}</span><button class="icon-btn" data-act="chat-cancel" aria-label="${t('cancel')}">${icon('x')}</button></div>`;
  }
  return '';
}
function composePhotosHtml() {
  if (!CH.photos.length && !CH.uploading) return '';
  return `<div class="tg-att">${CH.photos.map((u, i) => `<span class="tg-att-item"><img src="${esc(media(u))}" alt=""><button class="rm" data-act="chat-rm-photo" data-i="${i}" aria-label="${t('delete')}">${icon('x')}</button></span>`).join('')}${CH.uploading ? '<span class="tg-att-item up-loading"><div class="spinner"></div></span>' : ''}</div>`;
}
function viewChat() {
  const c = S.chatId && chatById(S.chatId);
  if (S.chatId && CH.loaded && !c) S.chatId = null;
  return `<div class="tg ${c ? 'has-open' : ''}">
    <aside class="tg-side">
      <div class="tg-side-head">
        <label class="tg-search">${icon('search')}<input id="chat-q" type="search" placeholder="${t('searchChats')}" value="${esc(CH.q)}" autocomplete="off"></label>
        <button class="icon-btn" data-act="chat-new" aria-label="${t('newChat')}" title="${t('newChat')}">${icon('penSquare')}</button>
      </div>
      <div class="tg-list" id="chat-list">${chatListHtml()}</div>
    </aside>
    <section class="tg-main">${c ? `
      <header class="tg-head" id="chat-head">${chatHeadHtml(c)}</header>
      <div class="tg-msgs-wrap">
        <div class="tg-msgs" id="chat-msgs">${msgsHtml(c)}</div>
        <button class="tg-down ${CH.stick ? '' : 'show'}" id="chat-down" data-act="chat-down" aria-label="${t('toBottom')}">${icon('chevronDown')}${CH.newBelow ? `<span class="tg-badge">${CH.newBelow}</span>` : ''}</button>
      </div>
      <form class="tg-compose" id="chat-form">
        <div id="chat-bar">${composeBarHtml(c)}</div>
        <div id="chat-att">${composePhotosHtml()}</div>
        <div class="tg-input-row">
          <label class="icon-btn tg-attach" title="${t('attachPhoto')}" aria-label="${t('attachPhoto')}">${icon('paperclip')}<input type="file" id="chat-file" accept="image/*" multiple hidden></label>
          <textarea id="chat-input" rows="1" maxlength="4000" placeholder="${t('message')}" aria-label="${t('message')}"></textarea>
          <button class="tg-send" type="submit" aria-label="${t('send')}" title="${t('send')}">${icon('send')}</button>
        </div>
      </form>` : `<div class="tg-pick"><span>${t('pickChat')}</span></div>`}
    </section>
  </div>`;
}

/* ---------- реакции ---------- */
const REACTIONS = ['❤️', '👍', '😂', '😮', '😢', '🔥', '🙏', '👏'];
const hasReacts = (m) => !!(m.reactions && Object.keys(m.reactions).length);
// что уже было показано: новые реакции и изменившиеся числа появляются с анимацией
const RSEEN = {};
function reactsHtml(m, meta) {
  if (!hasReacts(m)) return meta;
  const prev = RSEEN[m.id];
  const chips = REACTIONS.filter(e => (m.reactions[e] || []).length).map(e => {
    const who = m.reactions[e];
    const mineR = who.includes(CH.me);
    const fresh = prev && (prev[e] || 0) !== who.length;
    const names = who.map(nameOf).join(', ');
    return `<button class="tg-react ${mineR ? 'mine' : ''} ${fresh ? 'pop' : ''}" data-act="react" data-id="${m.id}" data-e="${e}" title="${esc(names)}" aria-label="${e} ${who.length}: ${esc(names)}" aria-pressed="${mineR}"><span class="tg-react-e">${e}</span><span class="tg-react-n">${who.length}</span></button>`;
  }).join('');
  RSEEN[m.id] = Object.fromEntries(Object.entries(m.reactions).map(([e, w]) => [e, w.length]));
  return `<div class="tg-reacts">${chips}${meta.replace('class="tg-meta"', 'class="tg-meta static"')}</div>`;
}
// поставить / снять реакцию: сразу на экране, затем на сервере
async function toggleReact(mid, emoji, at) {
  const c = chatById(S.chatId), list = c && CH.msgs[c.id], m = list && list.find(x => x.id === mid);
  if (!m || m.deleted) return;
  const before = JSON.parse(JSON.stringify(m.reactions || {}));
  const re = JSON.parse(JSON.stringify(before));
  const had = (re[emoji] || []).includes(CH.me);
  for (const k of Object.keys(re)) { re[k] = re[k].filter(l => l !== CH.me); if (!re[k].length) delete re[k]; }
  if (!had) re[emoji] = [...(re[emoji] || []), CH.me];
  m.reactions = re;
  if (!had && at) burst(at.x, at.y, emoji);
  paintMsgs(false);
  try {
    const r = await api('POST', `/chat/${c.id}/messages/${mid}/react`, { emoji });
    m.reactions = r.reactions; paintMsgs(false);
  } catch (err) {
    m.reactions = before; paintMsgs(false);
    toast(t('error') + ': ' + err.message, 'error');
  }
}
// всплеск: большая реакция вылетает из точки нажатия, вокруг разлетаются маленькие
function burst(x, y, emoji) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const el = document.createElement('div');
  el.className = 'tg-burst';
  el.style.left = x + 'px'; el.style.top = y + 'px';
  let html = `<span class="tg-burst-big">${emoji}</span>`;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.random() * .5, d = 46 + Math.random() * 34;
    html += `<span class="tg-burst-p" style="--dx:${Math.round(Math.cos(a) * d)}px;--dy:${Math.round(Math.sin(a) * d)}px;--r:${Math.round(Math.random() * 60 - 30)}deg;animation-delay:${Math.round(Math.random() * 60)}ms">${emoji}</span>`;
  }
  el.innerHTML = html;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1100);
}
const bubbleCenter = (b) => { const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
// удаление: сообщение плавно схлопывается
function animateRemove(mid) {
  const row = $(`.tg-row[data-mid="${CSS.escape(mid)}"]`);
  if (!row || matchMedia('(prefers-reduced-motion: reduce)').matches) return Promise.resolve();
  row.style.height = row.offsetHeight + 'px';
  void row.offsetHeight;
  row.classList.add('removing');
  return new Promise(r => setTimeout(r, 320));
}

/* ---------- обновление без полной перерисовки ---------- */
function updateChatBadge() {
  const n = chatUnread();
  $$('.nav-item[data-v="chat"]').forEach(b => {
    let c = $('.count', b);
    if (!n) { if (c) c.remove(); return; }
    if (!c) { c = document.createElement('span'); c.className = 'count'; b.appendChild(c); }
    const v = n > 99 ? '99+' : String(n);
    if (c.textContent !== v) { c.textContent = v; c.classList.remove('bump'); void c.offsetWidth; c.classList.add('bump'); }
  });
  document.title = (n ? `(${n}) ` : '') + document.title.replace(/^\(\d+\+?\) /, '');
}
function paintMsgs(keepBottom = true) {
  const c = S.chatId && chatById(S.chatId), box = $('#chat-msgs');
  if (!c || !box) return;
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  const top = box.scrollTop;
  const morph = captureMorph(box);
  box.innerHTML = msgsHtml(c);
  applyMorph(morph, box);
  markLoaded(box);
  if (keepBottom && (atBottom || CH.stick)) { box.scrollTop = box.scrollHeight; CH.stick = true; CH.newBelow = 0; }
  else box.scrollTop = top;
  paintDown();
}
function paintDown() {
  const d = $('#chat-down');
  if (!d) return;
  d.classList.toggle('show', !CH.stick);
  d.innerHTML = icon('chevronDown') + (CH.newBelow ? `<span class="tg-badge">${CH.newBelow}</span>` : '');
}
// список чатов: переписка с новым сообщением плавно переезжает наверх и подсвечивается
const LASTSEEN = {};
function paintList(list) {
  const st = list.scrollTop;
  const before = {};
  $$('.tg-item[data-id]', list).forEach(el => { before[el.dataset.id] = el.getBoundingClientRect().top; });
  list.innerHTML = chatListHtml();
  list.scrollTop = st;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  for (const c of CH.chats) {
    const lastId = c.last && c.last.id;
    const el = $(`.tg-item[data-id="${CSS.escape(c.id)}"]`, list);
    if (el && LASTSEEN[c.id] !== undefined && lastId && LASTSEEN[c.id] !== lastId && !calm) el.classList.add('fresh-item');
    LASTSEEN[c.id] = lastId || null;
  }
  if (calm) return;
  $$('.tg-item[data-id]', list).forEach(el => {
    const b = before[el.dataset.id];
    if (b == null) return;
    const d = b - el.getBoundingClientRect().top;
    if (Math.abs(d) > 2 && el.animate) el.animate([{ transform: `translateY(${d}px)` }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.16, 1, .3, 1)' });
  });
}
function chatPaint() {
  updateChatBadge();
  if (S.view !== 'chat' || !S.role) return;
  const c = S.chatId && chatById(S.chatId);
  // открыт другой чат, чем в разметке — перерисовать страницу целиком
  if (!!c !== !!$('#chat-head') || (c && $('#chat-msgs') && $('#chat-msgs').dataset.chat !== c.id)) { render(true); return; }
  const list = $('#chat-list');
  if (list) paintList(list);
  if (c) { $('#chat-head').innerHTML = chatHeadHtml(c); paintMsgs(); }
}
// после полной перерисовки: прокрутка и высота поля ввода
function chatAfterRender(saved) {
  const box = $('#chat-msgs');
  if (!box) return;
  box.dataset.chat = S.chatId;
  // переписку ещё не загружали (или она устарела) — загрузить, как бы ни открыли чат
  if (S.chatId && !CH.msgs[S.chatId] && !CH.loadingOld[S.chatId]) ensureMsgs(S.chatId);
  if (saved && saved.chat === S.chatId && !CH.stick) box.scrollTop = saved.top;
  else box.scrollTop = box.scrollHeight;
  autoGrow();
  paintDown();
}
function chatSaveScroll() {
  const box = $('#chat-msgs');
  return box ? { chat: box.dataset.chat, top: box.scrollTop } : null;
}
function autoGrow() {
  const ta = $('#chat-input');
  if (!ta) return;
  ta.style.height = 'auto';
  ta.style.height = Math.min(ta.scrollHeight, 160) + 'px';
}


/* ---------- карточка нового заказа с опросом по шагам ---------- */
const msgSummary = (m) => m.kind === 'order' ? `${t('newOrderMsg')}: ${m.text}` : (m.text || t('photo'));
function orderCardHtml(m) {
  const o = S.db.orders.find(x => x.id === m.orderId);
  if (!o) return `<div class="tg-ocard gone">${icon('box')}<span><b>${t('newOrderMsg')}</b>${esc(m.text)} · ${t('orderGone')}</span></div>`;
  const acts = o.actions || [];
  const worker = S.role === 'worker';
  const cover = (o.photos || [])[0];
  const p = o.priority || 'normal';
  const maxN = Math.max(1, ...acts.map(a => Math.max(a.workersNeeded || 0, a.assignees.length)));
  const taken = acts.filter(a => a.assignees.length || a.status === 'done').length;
  const done = acts.filter(a => a.status === 'done').length;
  const opts = acts.map((a, i) => {
    const mineA = a.assignees.some(x => x.workerId === S.workerId);
    const isDone = a.status === 'done';
    const need = a.workersNeeded || 0;
    const n = a.assignees.length;
    const pct = isDone ? 100 : Math.round(n / (need || maxN) * 100);
    const ppl = a.assignees.map(x => W(x.workerId)).filter(Boolean);
    const can = worker && !isDone;
    return `<button class="tg-opt ${mineA ? 'mine' : ''} ${isDone ? 'done' : ''}" ${can ? `data-act="poll" data-id="${a.id}" data-mine="${mineA ? 1 : 0}"` : 'disabled'} aria-pressed="${mineA}">
      <span class="tg-opt-ck">${isDone || mineA ? icon('check') : ''}</span>
      <span class="tg-opt-body">
        <span class="tg-opt-top"><span class="tg-opt-t">${i + 1}. ${esc(a.title)}</span><span class="tg-opt-n">${isDone ? t('stepDone') : need ? `${n}/${need}` : n ? n : ''}</span></span>
        <span class="tg-opt-bar"><i data-wkey="poll-${a.id}" style="width:${Math.min(100, pct)}%"></i></span>
        ${ppl.length ? `<span class="tg-opt-ppl">${avatarStack(ppl, 4)}<small>${esc(ppl.map(nm).join(', '))}</small></span>` : ''}
      </span>
    </button>`;
  }).join('');
  return `<div class="tg-ocard">
    ${cover ? `<img class="tg-ocard-img" src="${esc(media(cover))}" alt="" loading="lazy" data-act="lightbox" data-src="${esc(cover)}" data-group="oc-${m.id}">` : ''}
    <div class="tg-ocard-head"><span class="tg-ocard-k">${icon('box')}${t('newOrderMsg')} #${o.number}</span>${p !== 'normal' ? `<span class="badge pr-${p} solid">${icon(p === 'urgent' ? 'zap' : 'flag')}${t('p_' + p)}</span>` : ''}</div>
    <button class="tg-ocard-title" data-act="open-order" data-id="${o.id}">${esc(o.title)}</button>
    <div class="tg-ocard-meta">${colorDots(o)}${o.client ? `<span>${icon('user')}${esc(o.client)}</span>` : ''}${o.deadline ? `<span class="${orderStatus(o) !== 'done' && isOverdue(o.deadline) ? 'danger' : ''}">${icon('calendar')}${fmtD(o.deadline)}</span>` : ''}</div>
    ${acts.length ? `<div class="tg-poll">
      <div class="tg-poll-q"><b>${t('pollTitle')}</b><small>${worker ? t('pollHintWorker') : t('pollHintBoss')}</small></div>
      ${opts}
      <div class="tg-poll-foot">${t('pollTaken')}: ${taken}/${acts.length} · ${t('pollDone')}: ${done}</div>
    </div>` : `<p class="muted tg-ocard-none">${t('noActions')}</p>`}
    <button class="tg-ocard-open" data-act="open-order" data-id="${o.id}">${t('openOrder')}${icon('chevronRight')}</button>
  </div>`;
}

/* ---------- профиль человека ---------- */
const fmtPhone = (s) => /^\d{9}$/.test(s) ? `+998 ${s.slice(0, 2)} ${s.slice(2, 5)} ${s.slice(5, 7)} ${s.slice(7)}` : '';
function openPerson(login) {
  const p = CH.people[login];
  if (!p) return;
  const w = p.workerId ? W(p.workerId) : null;
  const rows = [
    ['briefcase', t('role'), p.role === 'worker' ? (p.about || t('role_worker')) : t('role_' + p.role)],
    ['note', t('aboutMe'), p.role === 'worker' ? (w && w.about) || '' : p.about],
    ['phone', t('phone'), fmtPhone(p.id)],
  ].filter(r => r[2]);
  const m = openModal({
    title: null,
    body: `<div class="tg-person">
      <span class="tg-av">${personAvatar(p, 'xl')}${p.online ? '<i class="tg-on"></i>' : ''}</span>
      <h3>${esc(personName(p))}</h3>
      <p class="${p.online ? 'tg-online' : 'muted'}">${p.id === CH.me ? t('itsYou') : lastSeenText(p)}</p>
    </div>
    ${rows.length ? `<div class="tg-person-rows">${rows.map(([ic, l, v]) => `<div>${icon(ic)}<span><b>${esc(v)}</b><small>${l}</small></span></div>`).join('')}</div>` : ''}`,
    foot: `<button class="btn" data-close>${t('close')}</button>${p.id !== CH.me ? `<button class="btn btn-primary" data-write>${icon('chats')}${t('writeMsg')}</button>` : ''}`,
  });
  const b = $('[data-write]', m.el);
  if (b) b.onclick = () => { m.close(); startDirect(login); };
}

/* ---------- живые события ---------- */
function chatEvent(d) {
  if (d.type === 'chats') return loadChats();
  const c = chatById(d.chatId);
  if (!c) return loadChats(); // новый чат, о котором мы ещё не знали
  const list = CH.msgs[c.id];
  const viewing = S.view === 'chat' && S.chatId === c.id && document.visibilityState === 'visible';
  if (['msg', 'edit', 'del'].includes(d.type) && !d.message) return refreshChat(c.id);
  if (d.type === 'msg') {
    const m = d.message;
    if (list && !list.some(x => x.id === m.id)) list.push(m);
    c.last = m;
    if (CH.typing[c.id] && CH.typing[c.id].login === m.from) delete CH.typing[c.id];
    if (m.from === CH.me) { c.myRead = m.seq; }
    else if (!viewing) {
      c.unread = (c.unread || 0) + 1;
      if (!(S.view === 'chat' && S.chatId === c.id)) toast(`${nameOf(m.from)}: ${msgSummary(m).slice(0, 80)}`, 'info');
    } else if (!CH.stick) CH.newBelow++;
  }
  // чужое удаление в открытой переписке: сначала схлопнуть строку, потом обновить
  if (d.type === 'del' && d.message.from !== CH.me && S.view === 'chat' && S.chatId === c.id && $(`.tg-row[data-mid="${CSS.escape(d.message.id)}"]`)) {
    animateRemove(d.message.id).then(() => {
      if (list) { const i = list.findIndex(x => x.id === d.message.id); if (i >= 0) list[i] = d.message; }
      if (c.last && c.last.id === d.message.id) loadChats(); else chatPaint();
    });
    return;
  }
  if (d.type === 'edit' || d.type === 'del') {
    if (list) { const i = list.findIndex(x => x.id === d.message.id); if (i >= 0) list[i] = d.message; }
    if (c.last && c.last.id === d.message.id) {
      if (d.type === 'edit') c.last = d.message; else return loadChats();
    }
  }
  if (d.type === 'read') {
    (CH.reads[c.id] ||= {})[d.login] = d.seq;
    if (d.login === CH.me) { c.myRead = d.seq; if (c.last && d.seq >= c.last.seq) c.unread = 0; }
    else c.othersRead = Math.max(c.othersRead || 0, d.seq);
  }
  if (d.type === 'react') {
    const m = list && list.find(x => x.id === d.messageId);
    if (m) {
      m.reactions = d.reactions;
      // кто-то поставил реакцию на моё сообщение, пока я смотрю — маленький всплеск
      if (viewing && d.login !== CH.me && m.from === CH.me) {
        const got = Object.keys(d.reactions).find(e => d.reactions[e].includes(d.login));
        const bub = $(`.tg-row[data-mid="${CSS.escape(m.id)}"] .tg-bubble`);
        if (got && bub) { const p = bubbleCenter(bub); burst(p.x, p.y, got); }
      }
    }
  }
  if (d.type === 'typing') {
    CH.typing[c.id] = { login: d.login, until: Date.now() + 5000 };
    setTimeout(chatPaint, 5100);
  }
  chatPaint();
  if (d.type === 'msg' && viewing) chatMarkRead();
}
function presenceEvent(d) {
  const p = CH.people[d.id];
  if (!p) return;
  p.online = d.online; p.lastSeen = d.lastSeen;
  chatPaint();
}
let readTimer = null;
function chatMarkRead() {
  clearTimeout(readTimer);
  readTimer = setTimeout(() => {
    if (S.view !== 'chat' || !S.chatId || document.visibilityState !== 'visible') return;
    const c = chatById(S.chatId), list = CH.msgs[S.chatId];
    if (!c || !list || !list.length) return;
    const seq = list[list.length - 1].seq;
    if (seq <= (c.myRead || 0) && !c.unread) return;
    c.myRead = seq; c.unread = 0;
    updateChatBadge();
    const item = $(`.tg-item[data-id="${c.id}"] .tg-badge`); if (item) item.remove();
    api('POST', `/chat/${c.id}/read`, { seq }).catch(() => {});
  }, 250);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') chatMarkRead(); });

/* ---------- отправка ---------- */
let typingSent = 0;
async function chatSend() {
  const c = S.chatId && chatById(S.chatId), ta = $('#chat-input');
  if (!c || !ta || CH.sending) return;
  const text = ta.value.trim();
  if (CH.uploading) return toast(t('waitUpload'), 'info');
  if (CH.edit) {
    if (!text) return;
    const id = CH.edit;
    CH.sending = true;
    try {
      const m = await api('PUT', `/chat/${c.id}/messages/${id}`, { text });
      const list = CH.msgs[c.id] || [], i = list.findIndex(x => x.id === id); if (i >= 0) list[i] = m;
      if (c.last && c.last.id === id) c.last = m;
      CH.edit = null; ta.value = '';
    } catch (err) { toast(t('error') + ': ' + err.message, 'error'); }
    CH.sending = false;
    paintCompose(); chatPaint(); autoGrow(); ta.focus();
    return;
  }
  if (!text && !CH.photos.length) return;
  CH.sending = true;
  const body = { text, photos: CH.photos.slice(), replyTo: CH.reply };
  ta.value = ''; CH.photos = []; CH.reply = null; autoGrow(); paintCompose();
  try {
    const m = await api('POST', `/chat/${c.id}/messages`, body);
    const list = (CH.msgs[c.id] ||= []);
    if (!list.some(x => x.id === m.id)) list.push(m);
    c.last = m; c.myRead = m.seq;
    CH.stick = true;
  } catch (err) {
    // вернуть текст, чтобы не потерять
    ta.value = body.text; CH.photos = body.photos; CH.reply = body.replyTo; paintCompose(); autoGrow();
    toast(t('error') + ': ' + err.message, 'error');
  }
  CH.sending = false;
  chatPaint();
  ta.focus();
}
function paintCompose() {
  const c = S.chatId && chatById(S.chatId);
  if (!c) return;
  const bar = $('#chat-bar'), att = $('#chat-att');
  if (bar) bar.innerHTML = composeBarHtml(c);
  if (att) att.innerHTML = composePhotosHtml();
}
async function chatAttach(files) {
  for (const f of files) {
    if (CH.photos.length + CH.uploading >= 10) { toast(t('maxPhotos'), 'info'); break; }
    CH.uploading++; paintCompose();
    try { const data = await compress(f); const { url } = await api('POST', '/upload', { data }); CH.photos.push(url); }
    catch { toast(t('error'), 'error'); }
    CH.uploading--; paintCompose();
  }
}

/* ---------- меню сообщения ---------- */
function closeMsgMenu() { $$('.tg-menu').forEach(m => m.remove()); }
function openMsgMenu(id, x, y) {
  closeMsgMenu();
  const c = chatById(S.chatId), m = c && (CH.msgs[c.id] || []).find(z => z.id === id);
  if (!m || m.deleted) return;
  const mine = m.from === CH.me;
  const items = [
    ['reply', 'reply', t('reply')],
    m.text && m.kind !== 'order' ? ['copy', 'copy', t('copy')] : null,
    mine && m.text && m.kind !== 'order' ? ['edit', 'edit', t('edit')] : null,
    mine || S.role === 'director' ? ['del', 'trash', t('delete')] : null,
  ].filter(Boolean);
  const el = document.createElement('div');
  el.className = 'tg-menu';
  el.setAttribute('role', 'menu');
  const myR = Object.keys(m.reactions || {}).find(e => m.reactions[e].includes(CH.me));
  el.innerHTML = `<div class="tg-menu-reacts" role="group" aria-label="${t('reactions')}">${REACTIONS.map((e, i) => `<button data-react="${e}" class="${myR === e ? 'on' : ''}" style="--i:${i}" aria-label="${e}" aria-pressed="${myR === e}">${e}</button>`).join('')}</div>`
    + items.map(([op, ic, label]) => `<button role="menuitem" data-op="${op}" class="${op === 'del' ? 'danger' : ''}">${icon(ic)}${label}</button>`).join('');
  document.body.appendChild(el);
  const r = el.getBoundingClientRect();
  el.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px';
  el.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + 'px';
  el.querySelector('[data-op]').focus();
  el.addEventListener('click', async (e) => {
    const rb = e.target.closest('[data-react]');
    if (rb) {
      closeMsgMenu();
      const bub = $(`.tg-row[data-mid="${CSS.escape(id)}"] .tg-bubble`);
      toggleReact(id, rb.dataset.react, bub ? bubbleCenter(bub) : null);
      return;
    }
    const b = e.target.closest('[data-op]');
    if (!b) return;
    closeMsgMenu();
    const ta = $('#chat-input');
    if (b.dataset.op === 'reply') { CH.reply = id; CH.edit = null; paintCompose(); ta && ta.focus(); }
    if (b.dataset.op === 'copy') { try { await navigator.clipboard.writeText(m.text); toast(t('copied')); } catch { toast(t('error'), 'error'); } }
    if (b.dataset.op === 'edit') { CH.edit = id; CH.reply = null; paintCompose(); if (ta) { ta.value = m.text; autoGrow(); ta.focus(); } }
    if (b.dataset.op === 'del') {
      if (!await confirmBox({ title: t('deleteMsg'), text: t('deleteMsgSub'), ok: t('delete') })) return;
      try {
        await api('DELETE', `/chat/${c.id}/messages/${id}`);
        await animateRemove(id);
        const list = CH.msgs[c.id] || [], i = list.findIndex(z => z.id === id);
        if (i >= 0) list[i] = { ...list[i], deleted: true };
        if (CH.reply === id) CH.reply = null;
        if (CH.edit === id) { CH.edit = null; if (ta) ta.value = ''; }
        paintCompose(); chatPaint();
      } catch (err) { toast(t('error') + ': ' + err.message, 'error'); }
    }
  });
}

/* ---------- окна: новый чат, группа, сведения ---------- */
const sortedPeople = () => Object.values(CH.people).filter(p => p.id !== CH.me).sort((a, b) => (b.online - a.online) || personName(a).localeCompare(personName(b)));
function personRow(p, extra = '') {
  return `<span class="tg-av">${personAvatar(p, 'tg-av-md')}${p.online ? '<i class="tg-on"></i>' : ''}</span>
    <span class="tg-p-txt"><b>${esc(personName(p))}</b><small class="${p.online ? 'tg-online' : ''}">${lastSeenText(p)}</small></span>${extra}`;
}
function openNewChat() {
  const boss = S.role === 'director' || S.role === 'deputy';
  const m = openModal({
    ic: 'penSquare', title: t('newChat'),
    body: `${boss ? `<button class="tg-p-row tg-new-group" data-newgroup>${`<span class="avatar tg-av-md pre" style="--av:var(--accent)">${icon('users')}</span>`}<span class="tg-p-txt"><b>${t('newGroup')}</b><small>${t('newGroupSub')}</small></span></button>` : ''}
      <label class="tg-search tg-search-modal">${icon('search')}<input id="nc-q" type="search" placeholder="${t('searchPeople')}" autocomplete="off" autofocus></label>
      <div class="tg-people" id="nc-list"></div>`,
  });
  const draw = () => {
    const q = $('#nc-q', m.el).value.trim().toLowerCase();
    const ppl = sortedPeople().filter(p => !q || personName(p).toLowerCase().includes(q));
    $('#nc-list', m.el).innerHTML = ppl.length ? ppl.map(p => `<button class="tg-p-row" data-with="${esc(p.id)}">${personRow(p)}</button>`).join('') : `<p class="muted" style="padding:12px 4px">${t('nothingFound')}</p>`;
  };
  draw();
  $('#nc-q', m.el).addEventListener('input', draw);
  m.el.addEventListener('click', e => {
    const b = e.target.closest('[data-with]');
    if (b) { m.close(); startDirect(b.dataset.with); }
    if (e.target.closest('[data-newgroup]')) { m.close(); openGroupEditor(null); }
  });
}
async function startDirect(login) {
  try {
    const c = await api('POST', '/chat/direct', { with: login });
    if (!chatById(c.id)) CH.chats.push(c);
    CH.q = '';
    go('chat', { chatId: c.id });
    ensureMsgs(c.id);
    setTimeout(() => { const ta = $('#chat-input'); if (ta) ta.focus(); }, 50);
  } catch (err) { toast(t('error') + ': ' + err.message, 'error'); }
}
function openGroupEditor(c) {
  const picked = new Set(c ? c.members : [CH.me]);
  const m = openModal({
    ic: 'users', title: c ? t('editGroup') : t('newGroup'),
    body: `<div style="display:flex;flex-direction:column;gap:14px">
      ${fieldHtml(t('groupName'), 'message', `id="gr-title" maxlength="80" autocomplete="off" ${c ? '' : 'autofocus'}`, c ? c.title : '', { req: true })}
      <div class="field"><label>${icon('users')}${t('members')} <span class="muted" id="gr-n"></span></label>
        <div class="tg-people">${sortedPeople().map(p => `<label class="tg-p-row tg-check">${personRow(p, `<input type="checkbox" value="${esc(p.id)}" ${picked.has(p.id) ? 'checked' : ''} ${c && p.id === c.createdBy ? 'disabled' : ''}>`)}</label>`).join('')}</div></div>
    </div>`,
    foot: `${c ? `<button class="btn btn-danger" data-del style="margin-right:auto">${icon('trash')}${t('deleteGroup')}</button>` : ''}<button class="btn" data-close>${t('cancel')}</button><button class="btn btn-primary" data-ok>${icon('check')}${c ? t('save') : t('create')}</button>`,
  });
  const count = () => { $('#gr-n', m.el).textContent = `· ${$$('input[type=checkbox]:checked', m.el).length + (c && c.members.includes(CH.me) ? 0 : 1)}`; };
  count();
  m.el.addEventListener('change', count);
  $('[data-ok]', m.el).onclick = async (e) => {
    const title = $('#gr-title', m.el);
    if (!title.value.trim()) { title.classList.add('err', 'shake'); setTimeout(() => title.classList.remove('shake'), 500); toast(t('nameRequired'), 'error'); return; }
    const members = $$('input[type=checkbox]:checked', m.el).map(i => i.value);
    const btn = e.currentTarget; busy(btn, true);
    try {
      const res = c ? await api('PUT', `/chat/${c.id}`, { title: title.value, members: [...members, CH.me] }) : await api('POST', '/chat/groups', { title: title.value, members });
      m.close();
      await loadChats();
      if (!c) { go('chat', { chatId: res.id }); ensureMsgs(res.id); }
      toast(c ? t('groupSaved') : t('groupCreated'));
    } catch (err) { busy(btn, false); toast(t('error') + ': ' + err.message, 'error'); }
  };
  const del = $('[data-del]', m.el);
  if (del) del.onclick = async () => {
    if (!await confirmBox({ title: t('deleteGroupQ'), text: t('deleteGroupSub'), ok: t('delete') })) return;
    try { await api('DELETE', `/chat/${c.id}`); m.close(); CH.chats = CH.chats.filter(x => x.id !== c.id); go('chat', { chatId: null }); toast(t('groupDeleted')); }
    catch (err) { toast(t('error') + ': ' + err.message, 'error'); }
  };
}
function openChatInfo() {
  const c = chatById(S.chatId);
  if (!c) return;
  const canManage = c.type === 'group' && (c.createdBy === CH.me || S.role === 'director');
  if (canManage) return openGroupEditor(c);
  const ppl = c.members.map(l => CH.people[l]).filter(Boolean).sort((a, b) => (b.online - a.online) || personName(a).localeCompare(personName(b)));
  const p = c.type === 'direct' ? otherOf(c) : null;
  const m = openModal({
    title: null,
    body: `<div class="tg-info">${chatAvatar(c, 'xl')}<h3>${esc(chatTitle(c))}</h3><p class="muted">${p ? esc(p.about || t('role_' + p.role)) : `${c.members.length} ${t('membersShort')}`}</p></div>
      ${p ? '' : `<div class="tg-people">${ppl.map(x => `<button class="tg-p-row" data-person="${esc(x.id)}">${personRow(x)}</button>`).join('')}</div>`}`,
    foot: `${c.type === 'group' ? `<button class="btn btn-danger" data-leave style="margin-right:auto">${icon('door')}${t('leaveGroup')}</button>` : ''}<button class="btn" data-close>${t('close')}</button>`,
  });
  m.el.addEventListener('click', e => { const b = e.target.closest('[data-person]'); if (b) { m.close(); openPerson(b.dataset.person); } });
  const lv = $('[data-leave]', m.el);
  if (lv) lv.onclick = async () => {
    if (!await confirmBox({ title: t('leaveGroupQ'), text: '', ok: t('leaveGroup'), ic: 'door' })) return;
    try { await api('POST', `/chat/${c.id}/leave`); m.close(); CH.chats = CH.chats.filter(x => x.id !== c.id); go('chat', { chatId: null }); }
    catch (err) { toast(t('error') + ': ' + err.message, 'error'); }
  };
}

/* ---------- обработчики ---------- */
const CHAT_ACTS = {
  'chat-open': (el) => { CH.reply = null; CH.edit = null; CH.stick = true; CH.newBelow = 0; go('chat', { chatId: el.dataset.id }); ensureMsgs(el.dataset.id); },
  'chat-direct': (el) => startDirect(el.dataset.id),
  person: (el, e) => { e.stopPropagation(); openPerson(el.dataset.id); },
  poll: (el, e) => {
    e.stopPropagation();
    if (S.role !== 'worker' || el.classList.contains('pending')) return;
    // кнопку не подменяем крутилкой: полоска должна остаться на месте, чтобы плавно доехать до нового значения
    el.classList.add('pending');
    el.setAttribute('aria-busy', 'true');
    doAct(el.dataset.id, el.dataset.mine === '1' ? 'leave' : 'join', el.dataset.mine === '1' ? t('leftOk') : t('joinedOk'));
  },
  'chat-back': () => go('chat', { chatId: null }),
  'chat-new': () => openNewChat(),
  'chat-info': () => openChatInfo(),
  'chat-cancel': () => { if (CH.edit) { const ta = $('#chat-input'); if (ta) { ta.value = ''; autoGrow(); } } CH.reply = null; CH.edit = null; paintCompose(); },
  'chat-rm-photo': (el) => { CH.photos.splice(Number(el.dataset.i), 1); paintCompose(); },
  'chat-down': () => { const b = $('#chat-msgs'); if (b) b.scrollTo({ top: b.scrollHeight, behavior: 'smooth' }); CH.newBelow = 0; },
  'chat-jump': (el, e) => {
    e.stopPropagation();
    const row = $(`.tg-row[data-mid="${CSS.escape(el.dataset.id)}"]`);
    if (!row) return;
    row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    row.classList.remove('flash'); void row.offsetWidth; row.classList.add('flash');
  },
  // меню сообщения открывается только зажатием (телефон) или правой кнопкой мыши (компьютер), как в Telegram;
  // обычное нажатие ничего не делает
  'chat-menu': () => {},
  react: (el, e) => { e.stopPropagation(); const r = el.getBoundingClientRect(); toggleReact(el.dataset.id, el.dataset.e, el.classList.contains('mine') ? null : { x: r.left + r.width / 2, y: r.top }); },
};
document.addEventListener('contextmenu', e => {
  const b = e.target.closest('.tg-bubble');
  if (!b || e.target.closest('a')) return;
  e.preventDefault();
  if (Date.now() < LP.until) return; // уже открыто зажатием (Android шлёт и то и другое)
  openMsgMenu(b.dataset.id, e.clientX, e.clientY);
});
// Зажатие сообщения на телефоне — меню, как в Telegram
// Жесты на сообщениях (телефон):
//   зажатие — меню с реакциями; двойное нажатие — ❤️; свайп влево — ответить на сообщение.
const LP = { timer: null, press: null, x: 0, y: 0, until: 0, bubble: null, row: null, swipe: 0, moved: false, lastTap: null };
function lpCancel() {
  clearTimeout(LP.timer); clearTimeout(LP.press);
  if (LP.bubble) LP.bubble.classList.remove('pressing');
}
const SWIPE_MAX = 78, SWIPE_GO = 54;
function swipeReset(row) {
  if (!row) return;
  row.style.transition = 'transform .35s cubic-bezier(.22, 1.2, .36, 1)';
  row.style.transform = '';
  const ic = $('.tg-swipe-ic', row);
  if (ic) { ic.style.opacity = '0'; setTimeout(() => ic.remove(), 300); }
  setTimeout(() => { row.style.transition = ''; }, 360);
}
document.addEventListener('touchstart', e => {
  const b = e.target.closest('.tg-bubble');
  // ссылки, фото, реакции, опрос и цитата — со своими действиями; имя отправителя — зажатие можно
  if (!b || e.touches.length !== 1 || e.target.closest('a, img, .tg-react, .tg-opt, .tg-quote, .tg-ocard-title, .tg-ocard-open')) { LP.bubble = null; return; }
  lpCancel();
  const t0 = e.touches[0];
  Object.assign(LP, { x: t0.clientX, y: t0.clientY, bubble: b, row: b.closest('.tg-row'), swipe: 0, moved: false, onName: !!e.target.closest('.tg-from') });
  LP.press = setTimeout(() => b.classList.add('pressing'), 120);
  LP.timer = setTimeout(() => {
    b.classList.remove('pressing');
    LP.until = Date.now() + 700;
    LP.bubble = null;
    try { navigator.vibrate && navigator.vibrate(12); } catch {}
    openMsgMenu(b.dataset.id, LP.x, LP.y);
  }, 430);
}, { passive: true });
document.addEventListener('touchmove', e => {
  if (!LP.bubble) return;
  const t0 = e.touches[0], dx = t0.clientX - LP.x, dy = t0.clientY - LP.y;
  if (Math.abs(dx) > 10 || Math.abs(dy) > 10) { LP.moved = true; lpCancel(); }
  // свайп влево — ответить (только горизонтальное движение)
  if (LP.swipe || (dx < -12 && Math.abs(dx) > Math.abs(dy) * 1.4)) {
    const row = LP.row;
    if (!row) return;
    LP.swipe = Math.max(-SWIPE_MAX, Math.min(0, dx * 0.85));
    row.style.transition = 'none';
    row.style.transform = `translateX(${LP.swipe}px)`;
    let ic = $('.tg-swipe-ic', row);
    if (!ic) { ic = document.createElement('span'); ic.className = 'tg-swipe-ic'; ic.innerHTML = icon('reply'); row.appendChild(ic); }
    const p = Math.min(1, -LP.swipe / SWIPE_GO);
    ic.style.opacity = String(p);
    ic.style.transform = `translateY(-50%) scale(${0.5 + p * 0.5})`;
    ic.classList.toggle('go', -LP.swipe >= SWIPE_GO);
  }
}, { passive: true });
document.addEventListener('touchend', e => {
  const b = LP.bubble;
  lpCancel();
  if (!b) return;
  if (LP.swipe) {
    const row = LP.row, go = -LP.swipe >= SWIPE_GO, id = b.dataset.id;
    LP.swipe = 0;
    swipeReset(row);
    if (go) {
      try { navigator.vibrate && navigator.vibrate(10); } catch {}
      CH.reply = id; CH.edit = null; paintCompose();
      const ta = $('#chat-input'); if (ta) ta.focus();
    }
    LP.bubble = null;
    return;
  }
  if (LP.moved || LP.onName || Date.now() < LP.until) { LP.bubble = null; return; }
  // двойное нажатие — ❤️
  const now = Date.now(), id = b.dataset.id, last = LP.lastTap;
  if (last && last.id === id && now - last.t < 300 && Math.abs(last.x - LP.x) < 30 && Math.abs(last.y - LP.y) < 30) {
    LP.lastTap = null;
    try { navigator.vibrate && navigator.vibrate(8); } catch {}
    toggleReact(id, '❤️', { x: LP.x, y: LP.y });
  } else LP.lastTap = { id, t: now, x: LP.x, y: LP.y };
  LP.bubble = null;
}, { passive: true });
document.addEventListener('touchcancel', () => { lpCancel(); if (LP.swipe) { swipeReset(LP.row); LP.swipe = 0; } LP.bubble = null; }, { passive: true });
// на компьютере — двойной щелчок
document.addEventListener('dblclick', e => {
  const b = e.target.closest('.tg-bubble');
  if (!b || e.target.closest('a, button, img')) return;
  if (matchMedia('(hover: none)').matches) return; // на телефоне двойное нажатие обрабатывается выше
  try { getSelection().removeAllRanges(); } catch {}
  toggleReact(b.dataset.id, '❤️', { x: e.clientX, y: e.clientY });
});
document.addEventListener('pointerdown', e => { if (!e.target.closest('.tg-menu') && Date.now() >= LP.until) closeMsgMenu(); }, true);
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('.tg-menu')) { closeMsgMenu(); e.stopPropagation(); return; }
  if (e.target.id !== 'chat-input') return;
  if (e.key === 'Escape' && (CH.reply || CH.edit)) { CHAT_ACTS['chat-cancel'](); return; }
  // Enter — отправить, Shift+Enter — новая строка; на телефоне Enter — новая строка
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !matchMedia('(pointer: coarse)').matches) { e.preventDefault(); chatSend(); }
  // стрелка вверх в пустом поле — изменить последнее своё сообщение
  if (e.key === 'ArrowUp' && !e.target.value && !CH.edit) {
    const own = (CH.msgs[S.chatId] || []).filter(m => m.from === CH.me && !m.deleted && m.text && m.kind !== 'order').pop();
    if (own) { e.preventDefault(); CH.edit = own.id; CH.reply = null; paintCompose(); e.target.value = own.text; autoGrow(); }
  }
}, true);
document.addEventListener('submit', e => { if (e.target.id === 'chat-form') { e.preventDefault(); chatSend(); } });
document.addEventListener('input', e => {
  if (e.target.id === 'chat-q') { CH.q = e.target.value; const l = $('#chat-list'); if (l) l.innerHTML = chatListHtml(); return; }
  if (e.target.id !== 'chat-input') return;
  autoGrow();
  if (S.chatId && e.target.value && Date.now() - typingSent > 3000) {
    typingSent = Date.now();
    api('POST', `/chat/${S.chatId}/typing`).catch(() => {});
  }
});
document.addEventListener('change', e => { if (e.target.id === 'chat-file') { const f = [...e.target.files]; e.target.value = ''; chatAttach(f); } });
// вставка картинки из буфера обмена
document.addEventListener('paste', e => {
  if (e.target.id !== 'chat-input') return;
  const files = [...(e.clipboardData && e.clipboardData.files || [])].filter(f => f.type.startsWith('image/'));
  if (files.length) { e.preventDefault(); chatAttach(files); }
});
document.addEventListener('scroll', e => {
  if (e.target.id !== 'chat-msgs') return;
  const b = e.target;
  CH.stick = b.scrollHeight - b.scrollTop - b.clientHeight < 80;
  if (CH.stick) { CH.newBelow = 0; chatMarkRead(); }
  paintDown();
  if (b.scrollTop < 120) loadOlder(S.chatId);
  closeMsgMenu();
}, true);
