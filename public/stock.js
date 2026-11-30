/* OrderFlow — склад: позиции по категориям, приход и расход, история движения.
   Доступ — директор и заместитель (сервер проверяет сам). Подключается до app.js. */
const STOCK_UNITS = ['шт', 'м', 'м²', 'м³', 'кг', 'л', 'лист', 'рулон', 'упак.', 'компл.'];
const fmtQty = (n) => safeFmt(() => Number(n).toLocaleString(loc(), { maximumFractionDigits: 3 }), String(n));
const stockCat = (id) => S.stock && S.stock.categories.find(c => c.id === id);
const isLow = (it) => it.minQty > 0 && it.qty <= it.minQty;
const stockItem = (id) => S.stock && S.stock.items.find(x => x.id === id);
const parseQty = (v) => { const n = Number(String(v || '').replace(',', '.').replace(/\s/g, '')); return Number.isFinite(n) ? n : NaN; };

async function loadStockData() {
  if (!isBoss()) return;
  try { S.stock = await api('GET', '/stock'); } catch { /* повторим при следующем обновлении */ }
}

// позиции с учётом фильтра и поиска
function stockFiltered() {
  const f = S.stockCat || 'all', qs = (S.stockQ || '').trim().toLowerCase();
  return S.stock.items.filter(it => {
    if (f === 'low' && !isLow(it)) return false;
    if (f === 'none' && it.categoryId) return false;
    if (f !== 'all' && f !== 'low' && f !== 'none' && it.categoryId !== f) return false;
    if (qs && !(`${it.name} ${it.note} ${(stockCat(it.categoryId) || {}).name || ''}`.toLowerCase().includes(qs))) return false;
    return true;
  });
}

function viewStock() {
  const head = `<div class="page-head cat-head anim"><div><h1>${t('sk_title')}</h1><p>${t('sk_sub')}</p></div>
      <div class="cat-head-tools">
        <button class="btn btn-lg" data-act="sk-cats">${icon('tag')}${t('sk_categories')}</button>
        <button class="btn btn-primary btn-lg" data-act="sk-new">${icon('plus')}${t('sk_newItem')}</button>
      </div></div>`;
  if (!S.stock) return head + `<div class="card sk-list" aria-busy="true">${[1, 2, 3, 4].map(() => '<div class="sk-row"><div class="sk sk-line" style="width:40%"></div></div>').join('')}</div>`;
  const items = S.stock.items, low = items.filter(isLow).length;
  const today = new Date().toDateString();
  const movesToday = S.stock.moves.filter(m => new Date(m.createdAt).toDateString() === today).length;
  return `${head}
    <div class="stats three">
      ${statTile(items.length, t('sk_items'), 'warehouse', 'var(--accent)', 1)}
      ${statTile(low, t('sk_low'), 'alert', low ? 'var(--warn)' : 'var(--muted)', 2)}
      ${statTile(movesToday, t('sk_movesToday'), 'activity', 'var(--success)', 3)}
    </div>
    <div class="sk-tools anim" style="--i:4">
      <div class="search">${icon('search')}<input class="input" id="stock-q" type="search" placeholder="${t('sk_search')}" value="${esc(S.stockQ || '')}" autocomplete="off" aria-label="${t('sk_search')}"></div>
      <div class="chips" id="sk-chips" role="group" aria-label="${t('sk_categories')}">${stockChipsHtml()}</div>
    </div>
    <div id="sk-items">${stockItemsHtml()}</div>
    <div class="group-head anim" style="--i:6"><h3>${t('sk_history')}</h3><span class="num">${S.stock.moves.length}</span><span class="line"></span></div>
    ${S.stock.moves.length ? `<div class="card sk-moves">${S.stock.moves.slice(0, 40).map((m, i) => moveRow(m, i)).join('')}</div>` : emptyState('history', t('sk_noMoves'), t('sk_noMovesSub'))}`;
}
function stockChipsHtml() {
  const items = S.stock.items, f = S.stockCat || 'all';
  const chip = (v, label, n, extra = '') => `<button class="chip ${f === v ? 'on' : ''} ${extra}" data-act="sk-filter" data-v="${esc(v)}" aria-pressed="${f === v}">${label}<small>${n}</small></button>`;
  const none = items.filter(it => !it.categoryId).length, low = items.filter(isLow).length;
  return [
    chip('all', t('all'), items.length),
    ...S.stock.categories.map(c => chip(c.id, esc(c.name), items.filter(it => it.categoryId === c.id).length)),
    none && S.stock.categories.length ? chip('none', t('sk_noCat'), none) : '',
    low ? chip('low', `${icon('alert')}${t('sk_low')}`, low, 'warn') : '',
  ].join('');
}
function stockItemsHtml() {
  if (!S.stock.items.length) return emptyState('warehouse', t('sk_empty'), t('sk_emptySub'), `<button class="btn btn-primary" data-act="sk-new">${icon('plus')}${t('sk_newItem')}</button>`);
  const list = stockFiltered();
  if (!list.length) return emptyState('search', t('sk_nothing'), '');
  return `<div class="card sk-list">${list.map((it, i) => {
    const c = stockCat(it.categoryId), low = isLow(it);
    return `<div class="sk-row anim ${low ? 'low' : ''}" style="--i:${Math.min(i, 12) + 5}" data-wkey="sk-${it.id}">
      <button class="sk-name" data-act="sk-open" data-id="${it.id}">
        <b>${esc(it.name)}</b>
        <span>${c ? `<span class="badge">${icon('tag')}${esc(c.name)}</span>` : ''}${low ? `<span class="badge" style="--c:var(--warn)">${icon('alert')}${t('sk_lowShort')}</span>` : ''}${it.note ? `<span class="sk-note">${esc(it.note)}</span>` : ''}</span>
      </button>
      <div class="sk-qty"><b>${fmtQty(it.qty)}</b><span>${esc(it.unit)}</span></div>
      <div class="sk-btns">
        <button class="icon-btn sk-out" data-act="sk-move" data-type="out" data-id="${it.id}" aria-label="${t('sk_out')}: ${esc(it.name)}" title="${t('sk_out')}" ${it.qty > 0 ? '' : 'disabled'}>${icon('minus')}</button>
        <button class="icon-btn sk-in" data-act="sk-move" data-type="in" data-id="${it.id}" aria-label="${t('sk_in')}: ${esc(it.name)}" title="${t('sk_in')}">${icon('plus')}</button>
      </div>
    </div>`;
  }).join('')}</div>`;
}
function moveRow(m, i) {
  const it = stockItem(m.itemId), unit = it ? it.unit : '';
  const plus = m.delta > 0;
  return `<div class="sk-move anim" style="--i:${Math.min(i, 12) + 7}">
    <span class="sk-mv-ic ${plus ? 'in' : 'out'}">${icon(plus ? 'plus' : 'minus')}</span>
    <div class="sk-mv-main"><b>${esc(m.itemName)}</b><span>${fmtDT(m.createdAt)} · ${esc(typeof nameOf === 'function' ? nameOf(m.by) : m.by)}${m.note ? ` · ${esc(m.note)}` : ''}</span></div>
    <div class="sk-mv-amt ${plus ? 'in' : 'out'}">${plus ? '+' : '−'}${fmtQty(Math.abs(m.delta))} ${esc(unit)}<small>${t('sk_left')}: ${fmtQty(m.qtyAfter)}</small></div>
  </div>`;
}
// после поиска или фильтра перерисовываем только список
function paintStockList() {
  if (S.view !== 'stock' || !S.stock) return;
  const box = $('#sk-items'), chips = $('#sk-chips');
  if (box) box.innerHTML = stockItemsHtml();
  if (chips) chips.innerHTML = stockChipsHtml();
}

/* ---------- окна ---------- */
const catOptions = (sel) => `<option value="">${t('sk_noCat')}</option>${S.stock.categories.map(c => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}`;
const errText = (err) => t('sk_err_' + err.message) !== 'sk_err_' + err.message ? t('sk_err_' + err.message) : t('error') + ': ' + err.message;
function shake(el) { el.classList.add('err', 'shake'); setTimeout(() => el.classList.remove('shake'), 500); el.focus(); }

// новая позиция или изменение; у существующей — история движения
function openStockItem(id) {
  const it = id ? stockItem(id) : null;
  const hist = it ? S.stock.moves.filter(m => m.itemId === it.id).slice(0, 30) : [];
  const m = openModal({
    ic: 'warehouse', title: it ? esc(it.name) : t('sk_newItem'), wide: !!it,
    body: `<div style="display:flex;flex-direction:column;gap:14px">
      ${fieldHtml(t('sk_name'), 'warehouse', `id="sk-name" maxlength="120" placeholder="${t('sk_namePh')}" autofocus`, it ? it.name : '', { req: true })}
      <div class="grid-2">
        <div class="field"><label for="sk-cat">${icon('tag')}${t('sk_category')}</label><select class="input" id="sk-cat">${catOptions(it ? it.categoryId : (S.stockCat && stockCat(S.stockCat) ? S.stockCat : ''))}</select></div>
        <div class="field"><label for="sk-unit">${icon('ruler')}${t('sk_unit')}</label><input class="input" id="sk-unit" list="sk-units" maxlength="20" value="${esc(it ? it.unit : 'шт')}"><datalist id="sk-units">${STOCK_UNITS.map(u => `<option value="${u}">`).join('')}</datalist></div>
      </div>
      <div class="grid-2">
        ${it ? `<div class="field"><label>${icon('layers')}${t('sk_qty')}</label><div class="sk-cur"><b>${fmtQty(it.qty)}</b> ${esc(it.unit)}</div></div>`
          : fieldHtml(t('sk_startQty'), 'layers', 'id="sk-qty" type="text" inputmode="decimal" placeholder="0"', '')}
        ${fieldHtml(t('sk_min'), 'alert', 'id="sk-min" type="text" inputmode="decimal" placeholder="0"', it && it.minQty ? it.minQty : '')}
      </div>
      <p class="adm-hint" style="margin:-6px 0 0">${icon('info')}${t('sk_minHint')}</p>
      ${fieldHtml(t('note'), 'note', `id="sk-note" maxlength="500" placeholder="${t('sk_notePh')}"`, it ? it.note : '')}
      ${it ? `<div class="group-head" style="margin:6px 0 0"><h3>${t('sk_history')}</h3><span class="num">${hist.length}</span><span class="line"></span></div>
        ${hist.length ? `<div class="card sk-moves">${hist.map((x, i) => moveRow(x, i)).join('')}</div>` : `<p class="muted">${t('sk_noMoves')}</p>`}` : ''}
    </div>`,
    foot: `${it ? `<button class="btn btn-danger" data-del style="margin-right:auto">${icon('trash')}${t('delete')}</button>` : ''}<button class="btn" data-close>${t('cancel')}</button><button class="btn btn-primary" data-ok>${icon('check')}${t('save')}</button>`,
  });
  const nameEl = $('#sk-name', m.el);
  const submit = async () => {
    const btn = $('[data-ok]', m.el);
    if (btn.disabled) return;
    if (!nameEl.value.trim()) { toast(t('sk_nameRequired'), 'error'); return shake(nameEl); }
    const min = parseQty($('#sk-min', m.el).value || 0);
    if (!(min >= 0)) { toast(t('sk_err_bad_qty'), 'error'); return shake($('#sk-min', m.el)); }
    const body = { name: nameEl.value, categoryId: $('#sk-cat', m.el).value, unit: $('#sk-unit', m.el).value, minQty: min, note: $('#sk-note', m.el).value };
    if (!it) {
      const q0 = parseQty($('#sk-qty', m.el).value || 0);
      if (!(q0 >= 0)) { toast(t('sk_err_bad_qty'), 'error'); return shake($('#sk-qty', m.el)); }
      body.qty = q0; body.moveNote = t('sk_startNote');
    }
    busy(btn, true);
    try {
      await api(it ? 'PUT' : 'POST', it ? `/stock/items/${it.id}` : '/stock/items', body);
      m.close(); toast(it ? t('sk_saved') : t('sk_added'));
      await loadStockData(); render(true);
    } catch (err) { busy(btn, false); toast(errText(err), 'error'); }
  };
  $('[data-ok]', m.el).onclick = submit;
  m.el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') submit(); });
  const del = $('[data-del]', m.el);
  if (del) del.onclick = async () => {
    if (!await confirmBox({ title: t('sk_delTitle'), text: t('sk_delText'), ok: t('delete') })) return;
    try { await api('DELETE', `/stock/items/${it.id}`); m.close(); toast(t('sk_deleted')); await loadStockData(); render(true); }
    catch (err) { toast(errText(err), 'error'); }
  };
}

// приход или расход
function openStockMove(id, type) {
  const it = stockItem(id);
  if (!it) return;
  const out = type === 'out';
  const m = openModal({
    ic: out ? 'minus' : 'plus', title: `${out ? t('sk_out') : t('sk_in')}: ${esc(it.name)}`,
    body: `<div style="display:flex;flex-direction:column;gap:14px">
      <div class="sk-now">${t('sk_now')}: <b>${fmtQty(it.qty)} ${esc(it.unit)}</b></div>
      <div class="field"><label for="sk-amt">${icon('layers')}${t('sk_amount')}${it.unit ? `, ${esc(it.unit)}` : ''} <span class="req">*</span></label>
        <div class="sk-amt-row">
          <input class="input" id="sk-amt" type="text" inputmode="decimal" autocomplete="off" autofocus>
          ${out && it.qty > 0 ? `<button type="button" class="btn" data-all>${t('sk_all')}</button>` : ''}
        </div>
        <div class="pay-left" id="sk-after"></div></div>
      ${fieldHtml(t('note'), 'note', `id="sk-mnote" maxlength="200" placeholder="${out ? t('sk_outNotePh') : t('sk_inNotePh')}"`, '')}
    </div>`,
    foot: `<button class="btn" data-close>${t('cancel')}</button><button class="btn ${out ? 'btn-danger' : 'btn-primary'}" data-ok>${icon(out ? 'minus' : 'plus')}${out ? t('sk_doOut') : t('sk_doIn')}</button>`,
  });
  const amt = $('#sk-amt', m.el), after = $('#sk-after', m.el);
  const showAfter = () => {
    const v = parseQty(amt.value);
    amt.classList.remove('err');
    if (!(v > 0)) { after.innerHTML = ''; return; }
    const next = Math.round((it.qty + (out ? -v : v)) * 1000) / 1000;
    after.innerHTML = next < 0 ? `<span style="color:var(--danger)">${t('sk_err_not_enough')}</span>` : `${t('sk_willBe')}: <b>${fmtQty(next)} ${esc(it.unit)}</b>`;
  };
  amt.addEventListener('input', showAfter);
  const all = $('[data-all]', m.el);
  if (all) all.onclick = () => { amt.value = String(it.qty); showAfter(); amt.focus(); };
  const submit = async () => {
    const btn = $('[data-ok]', m.el);
    if (btn.disabled) return;
    const v = parseQty(amt.value);
    if (!(v > 0)) { toast(t('sk_amountRequired'), 'error'); return shake(amt); }
    if (out && v > it.qty) { toast(t('sk_err_not_enough'), 'error'); return shake(amt); }
    busy(btn, true);
    try {
      await api('POST', `/stock/items/${it.id}/move`, { type, amount: v, note: $('#sk-mnote', m.el).value });
      m.close(); toast(out ? t('sk_outDone') : t('sk_inDone'));
      await loadStockData(); render(true);
    } catch (err) { busy(btn, false); toast(errText(err), 'error'); }
  };
  $('[data-ok]', m.el).onclick = submit;
  m.el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') submit(); });
}

// управление категориями: добавить, переименовать, удалить
function openStockCats() {
  const listHtml = () => S.stock.categories.length ? S.stock.categories.map(c => {
    const n = S.stock.items.filter(it => it.categoryId === c.id).length;
    return `<div class="sk-cat-row" data-id="${c.id}">
      <span class="sk-cat-ic">${icon('tag')}</span>
      <input class="input" value="${esc(c.name)}" maxlength="60" data-cat-name aria-label="${t('sk_catName')}">
      <span class="sk-cat-n" title="${t('sk_items')}">${n}</span>
      <button class="icon-btn danger" data-cat-del aria-label="${t('delete')}: ${esc(c.name)}" title="${t('delete')}">${icon('trash')}</button>
    </div>`;
  }).join('') : `<p class="muted" style="text-align:center;padding:8px 0">${t('sk_noCats')}</p>`;
  const m = openModal({
    ic: 'tag', title: t('sk_categories'),
    body: `<div style="display:flex;flex-direction:column;gap:14px">
      <div class="sk-amt-row"><input class="input" id="sk-newcat" maxlength="60" placeholder="${t('sk_catPh')}" autofocus aria-label="${t('sk_catName')}">
        <button class="btn btn-primary" data-add>${icon('plus')}${t('sk_addCat')}</button></div>
      <div class="sk-cats" id="sk-cats">${listHtml()}</div>
      <p class="adm-hint" style="margin:0">${icon('info')}${t('sk_catHint')}</p>
    </div>`,
    foot: `<button class="btn" data-close>${t('done')}</button>`,
  });
  const repaint = async () => { await loadStockData(); $('#sk-cats', m.el).innerHTML = listHtml(); if (S.view === 'stock') render(true); };
  const input = $('#sk-newcat', m.el);
  const add = async () => {
    const name = input.value.trim();
    if (!name) return shake(input);
    const btn = $('[data-add]', m.el);
    if (btn.disabled) return;
    busy(btn, true);
    try { await api('POST', '/stock/categories', { name }); input.value = ''; toast(t('sk_catAdded')); await repaint(); }
    catch (err) { toast(errText(err), 'error'); }
    busy(btn, false); input.focus();
  };
  $('[data-add]', m.el).onclick = add;
  input.addEventListener('keydown', e => { if (e.key === 'Enter') add(); });
  // переименование — когда поле изменили и вышли из него (или нажали Enter)
  const rename = async (el) => {
    const row = el.closest('.sk-cat-row'), c = stockCat(row.dataset.id), name = el.value.trim();
    if (!c || name === c.name) return;
    if (!name) { el.value = c.name; return; }
    try { await api('PUT', `/stock/categories/${c.id}`, { name }); toast(t('sk_catSaved')); await repaint(); }
    catch (err) { el.value = c.name; toast(errText(err), 'error'); }
  };
  m.el.addEventListener('change', e => { if (e.target.matches('[data-cat-name]')) rename(e.target); });
  m.el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('[data-cat-name]')) e.target.blur(); });
  m.el.addEventListener('click', async e => {
    const b = e.target.closest('[data-cat-del]');
    if (!b) return;
    const c = stockCat(b.closest('.sk-cat-row').dataset.id);
    if (!c) return;
    const n = S.stock.items.filter(it => it.categoryId === c.id).length;
    if (!await confirmBox({ title: t('sk_catDelTitle'), text: n ? t('sk_catDelText').replace('{n}', n) : '', ok: t('delete') })) return;
    try { await api('DELETE', `/stock/categories/${c.id}`); if (S.stockCat === c.id) S.stockCat = 'all'; toast(t('sk_catDeleted')); await repaint(); }
    catch (err) { toast(errText(err), 'error'); }
  });
}

const STOCK_ACTS = {
  'sk-new': () => { if (S.stock) openStockItem(null); },
  'sk-open': (el) => openStockItem(el.dataset.id),
  'sk-move': (el) => openStockMove(el.dataset.id, el.dataset.type),
  'sk-cats': () => { if (S.stock) openStockCats(); },
  'sk-filter': (el) => { S.stockCat = el.dataset.v; paintStockList(); },
};
document.addEventListener('input', e => { if (e.target.id === 'stock-q') { S.stockQ = e.target.value; paintStockList(); } });
