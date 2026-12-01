/* OrderFlow — заказной лист производства мягкой мебели: разделы бумажного бланка в форме заказа и на странице заказа.
   Типы и допустимые значения полей совпадают с lib/sheet.js. Подключается до app.js. */
const SH_YN = ['yes', 'no'];
// разделы 2–8 и 10 целиком из полей листа; раздел 1 и 9 собираются в app.js из обычных полей заказа
const SHEET_SECTIONS = [
  { n: 2, k: 'sh_s2', ic: 'maximize', grid: 'grid-4', fields: [
    ['width', 'num', 'mm', 'Ш'], ['depth', 'num', 'mm', 'Г'], ['height', 'num', 'mm', 'В'], ['seatHeight', 'num', 'mm', 'ВС'],
    ['seatDepth', 'num', 'mm'], ['backHeight', 'num', 'mm'], ['armHeight', 'num', 'mm'], ['otherSize', 'text'],
    ['sizeNote', 'area'],
  ] },
  { n: 3, k: 'sh_s3', ic: 'hammer', grid: 'grid-2', fields: [
    ['frameMaterial', 'multi', ['plywood', 'ldsp', 'beam', 'other']], ['frameMaterialOther', 'text'],
    ['frameFile', 'text'], ['frameVersion', 'text'], ['frameFiles', 'photos'], ['frameFeatures', 'area'],
  ] },
  { n: 4, k: 'sh_s4', ic: 'layers', grid: 'grid-4', fields: [
    ['seatBrand', 'text'], ['seatThick', 'num', 'mm'], ['backBrand', 'text'], ['backThick', 'num', 'mm'],
    ['armBrand', 'text'], ['armThick', 'num', 'mm'], ['pillows', 'multi', ['ppu', 'hollow', 'other']], ['pillowsOther', 'text'],
    ['foamExtra', 'area'],
  ] },
  { n: 5, k: 'sh_s5', ic: 'palette', grid: 'grid-2', colors: true, fields: [
    ['fabSupplier', 'text'], ['fabCollection', 'text'], ['fabArticle', 'text'], ['fabRate', 'num', 'm'],
    ['fabPattern', 'one', SH_YN], ['fabPhotos', 'photos'],
  ] },
  { n: 6, k: 'sh_s6', ic: 'scissors', grid: 'grid-2', fields: [
    ['seam', 'text'], ['thread', 'text'], ['piping', 'one', SH_YN], ['zipper', 'one', SH_YN], ['sewFeatures', 'area'],
  ] },
  { n: 7, k: 'sh_s7', ic: 'sofa', grid: 'grid-2', fields: [
    ['uphMethod', 'text'], ['uphDecor', 'text'], ['uphSpecial', 'area'],
  ] },
  { n: 8, k: 'sh_s8', ic: 'wrench', grid: 'grid-3', fields: [
    ['legsModel', 'text'], ['legsColor', 'text'], ['legsQty', 'num', 'pcs'], ['mechanism', 'text'], ['fasteners', 'text'], ['fitExtra', 'text'],
  ] },
  { n: 10, k: 'sh_s10', ic: 'checkCircle', grid: 'grid-2', fields: [
    ['accepted', 'one', ['yes', 'rework']], ['shipDate', 'date'], ['acceptComment', 'area'],
    ['signManager', 'text'], ['signDesigner', 'text'], ['signChief', 'text'], ['signQc', 'text'],
  ] },
];
// производственные этапы: так начинается «Прохождение по цехам» в новом заказе
const SHEET_STAGES = ['sh_st_frame', 'sh_st_foam', 'sh_st_sew', 'sh_st_uph', 'sh_st_kit', 'sh_st_qc', 'sh_st_pack'];
const shUnit = (u) => u ? t('sh_u_' + u) : '';
const shLabel = (k) => t('sh_f_' + k);

/* ---------- форма ---------- */
// поле листа в форме; значение хранится в draft.sheet[k]
function shField([k, type, extra, letter], sheet) {
  const v = sheet[k];
  const lab = `${shLabel(k)}${type === 'num' && extra ? `, ${shUnit(extra)}` : ''}${letter ? ` <span class="sh-letter">${letter}</span>` : ''}`;
  if (type === 'one' || type === 'multi') {
    const on = (o) => type === 'one' ? v === o : (v || []).includes(o);
    return `<div class="field"><label>${lab}</label><div class="prio-pick opt-pick" role="group" aria-label="${esc(shLabel(k))}">${extra.map(o =>
      `<button type="button" class="${on(o) ? 'on' : ''}" data-sopt="${k}" data-kind="${type}" data-v="${o}" aria-pressed="${on(o)}">${t('sh_o_' + o)}</button>`).join('')}</div></div>`;
  }
  if (type === 'photos') return `<div class="field sh-wide"><label>${icon('camera')}${lab}</label>${uploaderHtml('ed-sh-' + k, sheet[k] || (sheet[k] = []))}</div>`;
  if (type === 'area') return fieldHtml(lab, '', `data-s="${k}" maxlength="2000"`, v || '', { area: true, rows: 2, cls: 'sh-wide' });
  if (type === 'date') return fieldHtml(lab, 'calendar', `type="date" data-s="${k}"`, v || '');
  if (type === 'num') return fieldHtml(lab, '', `type="text" inputmode="decimal" data-s="${k}" autocomplete="off"`, v === undefined ? '' : v);
  return fieldHtml(lab, '', `data-s="${k}" maxlength="200"`, v || '');
}
function sheetSectionsHtml(sheet, from, to, extraHtml = {}) {
  return SHEET_SECTIONS.filter(s => s.n >= from && s.n <= to).map(s => `<div class="form-sec sh-sec"><h4><span class="sh-n">${s.n}</span>${icon(s.ic)}${t(s.k)}</h4>
    ${extraHtml[s.n] || ''}
    <div class="${s.grid} sh-grid">${s.fields.map(f => shField(f, sheet)).join('')}</div></div>`).join('');
}
// ввод в поля листа и выбор вариантов
function bindSheet(root, sheet) {
  root.addEventListener('input', e => { const k = e.target.dataset.s; if (k) sheet[k] = e.target.value; });
  root.addEventListener('click', e => {
    const b = e.target.closest('[data-sopt]');
    if (!b) return;
    const k = b.dataset.sopt, v = b.dataset.v;
    if (b.dataset.kind === 'one') sheet[k] = sheet[k] === v ? '' : v; // повторное нажатие снимает выбор
    else { const list = sheet[k] || []; sheet[k] = list.includes(v) ? list.filter(x => x !== v) : [...list, v]; }
    $$('[data-sopt]', b.parentElement).forEach(x => {
      const on = b.dataset.kind === 'one' ? sheet[k] === x.dataset.v : sheet[k].includes(x.dataset.v);
      x.classList.toggle('on', on); x.setAttribute('aria-pressed', on);
    });
  });
}

/* ---------- страница заказа ---------- */
function shValue([k, type, extra], sheet) {
  const v = sheet[k];
  if (v == null || v === '' || (Array.isArray(v) && !v.length)) return '';
  if (type === 'one') return esc(t('sh_o_' + v));
  if (type === 'multi') return v.map(o => esc(t('sh_o_' + o))).join(', ');
  if (type === 'date') return esc(fmtD(v));
  if (type === 'num') return `${esc(fmtNum(v))}${extra ? ' ' + shUnit(extra) : ''}`;
  if (type === 'photos') return `<span class="sh-photos">${v.map(u => `<img src="${esc(media(u))}" alt="" loading="lazy" data-act="lightbox" data-src="${esc(u)}" data-group="sh-${k}">`).join('')}</span>`;
  return esc(v);
}
// первый раздел листа: поля, которых нет в шапке страницы заказа
function sheetGeneralRows(o) {
  const s = o.sheet || {};
  const rows = [
    ['orderDate', 'date'], ['contactPerson', 'text'], ['manager', 'text'],
    ...(seesMoney() ? [['payMethod', 'one']] : []), ['purpose', 'multi'], ['productType', 'multi'],
  ].map(f => [shLabel(f[0]), shValue(f, s)]);
  if (o.quantity) rows.splice(1, 0, [t('quantity'), `${esc(fmtNum(o.quantity))} ${esc(o.unit || t('unitPh'))}`]);
  return rows.filter(r => r[1]);
}
function sheetViewHtml(o) {
  const s = o.sheet || {};
  const card = (n, k, ic, rows, extra = '') => rows.length || extra ? `<section class="sh-card anim">
    <h3><span class="sh-n">${n}</span>${icon(ic)}${t(k)}</h3>${extra}
    ${rows.length ? `<dl>${rows.map(([l, v]) => `<div><dt>${l}</dt><dd>${v}</dd></div>`).join('')}</dl>` : ''}</section>` : '';
  const cards = [card(1, 'sh_s1', 'file', sheetGeneralRows(o))];
  for (const sec of SHEET_SECTIONS) {
    const rows = sec.fields.map(f => [shLabel(f[0]), shValue(f, s)]).filter(r => r[1]);
    const cols = sec.colors && orderColors(o).length
      ? `<div class="sh-colors">${colorDots(o, 10)}<span>${esc(o.colorName || autoColorName(orderColors(o)))}</span></div>` : '';
    cards.push(card(sec.n, sec.k, sec.ic, rows, cols));
  }
  const filled = cards.filter(Boolean);
  if (!filled.length) return '';
  return `<div class="sh-view"><div class="group-head anim"><h3>${t('sh_title')}</h3><span class="line"></span></div>
    <div class="sh-cards">${filled.join('')}</div></div>`;
}
