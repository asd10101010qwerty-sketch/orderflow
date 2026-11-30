// Склад: категории, позиции и движение (приход / расход). Доступ — только директор и заместитель.
// Остаток меняется только через движение, поэтому история всегда сходится с остатком.
import { q, one, tx } from './db.js';
import { uid, str } from './util.js';
import { broadcastChange } from './realtime.js';

const MAX_QTY = 1e9;
const MOVES_LIMIT = 300;
// количество: неотрицательное, до 3 знаков после запятой (метры, килограммы)
const qty = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) && n >= 0 ? Math.min(MAX_QTY, Math.round(n * 1000) / 1000) : NaN; };
const round = (n) => Math.round(n * 1000) / 1000;

const ITEM_COLS = 'id, name, category_id, unit, qty::float8 as qty, min_qty::float8 as min_qty, note, created_at, updated_at';
const itemOut = (r) => ({ id: r.id, name: r.name, categoryId: r.category_id || null, unit: r.unit, qty: Number(r.qty), minQty: Number(r.min_qty), note: r.note, createdAt: new Date(r.created_at).toISOString(), updatedAt: new Date(r.updated_at).toISOString() });
const moveOut = (r) => ({ id: r.id, itemId: r.item_id, itemName: r.item_name, delta: Number(r.delta), qtyAfter: Number(r.qty_after), note: r.note, by: r.by_login, createdAt: new Date(r.created_at).toISOString() });

export async function loadStock() {
  const categories = (await q('select id, name from stock_categories order by lower(name)')).map(r => ({ id: r.id, name: r.name }));
  const items = (await q(`select ${ITEM_COLS} from stock_items order by lower(name)`)).map(itemOut);
  const moves = (await q(`select id, item_id, item_name, delta::float8 as delta, qty_after::float8 as qty_after, note, by_login, created_at from stock_moves order by created_at desc limit ${MOVES_LIMIT}`)).map(moveOut);
  return { categories, items, moves };
}

const catExists = async (id) => !id || !!(await one('select 1 as x from stock_categories where id = $1', [id]));

// m — метод, parts — путь после /api/stock, res(status, obj) — ответ
export async function stockApi(m, parts, user, body, res) {
  if (user.role !== 'director' && user.role !== 'deputy') return res(403, { error: 'forbidden' });
  const done = async (status, obj) => { await broadcastChange(); return res(status, obj); };

  if (m === 'GET' && !parts[0]) return res(200, await loadStock());

  // категории
  if (parts[0] === 'categories') {
    const id = parts[1];
    if (m === 'POST' && !id) {
      const name = str(body.name, 60);
      if (!name) return res(400, { error: 'name_required' });
      if (await one('select 1 as x from stock_categories where lower(name) = lower($1)', [name])) return res(409, { error: 'category_exists' });
      const c = { id: uid(), name };
      await q('insert into stock_categories (id, name) values ($1, $2)', [c.id, c.name]);
      return done(200, c);
    }
    if (!id || !(await one('select 1 as x from stock_categories where id = $1', [id]))) return res(404, { error: 'not found' });
    if (m === 'PUT') {
      const name = str(body.name, 60);
      if (!name) return res(400, { error: 'name_required' });
      if (await one('select 1 as x from stock_categories where lower(name) = lower($1) and id <> $2', [name, id])) return res(409, { error: 'category_exists' });
      await q('update stock_categories set name = $2 where id = $1', [id, name]);
      return done(200, { id, name });
    }
    if (m === 'DELETE') {
      // позиции категории остаются на складе — просто без категории
      await tx(async (t) => {
        await t('update stock_items set category_id = null where category_id = $1', [id]);
        await t('delete from stock_categories where id = $1', [id]);
      });
      return done(200, { ok: true });
    }
    return res(405, { error: 'method' });
  }

  if (parts[0] !== 'items') return res(404, { error: 'not found' });
  const id = parts[1];

  // новая позиция (с начальным остатком)
  if (m === 'POST' && !id) {
    const name = str(body.name, 120);
    if (!name) return res(400, { error: 'name_required' });
    const start = qty(body.qty || 0), min = qty(body.minQty || 0);
    if (Number.isNaN(start) || Number.isNaN(min)) return res(400, { error: 'bad_qty' });
    const categoryId = str(body.categoryId, 40) || null;
    if (!(await catExists(categoryId))) return res(400, { error: 'bad_category' });
    const itemId = uid();
    const row = await tx(async (t) => {
      const r = (await t(`insert into stock_items (id, name, category_id, unit, qty, min_qty, note) values ($1, $2, $3, $4, $5, $6, $7) returning ${ITEM_COLS}`,
        [itemId, name, categoryId, str(body.unit, 20), start, min, str(body.note, 500)]))[0];
      if (start > 0) await t('insert into stock_moves (id, item_id, item_name, delta, qty_after, note, by_login) values ($1, $2, $3, $4, $5, $6, $7)',
        [uid(), itemId, name, start, start, str(body.moveNote, 200), user.login]);
      return r;
    });
    return done(200, itemOut(row));
  }
  if (!id) return res(404, { error: 'not found' });

  // приход / расход: delta > 0 добавляет, < 0 списывает; уйти в минус нельзя
  if (m === 'POST' && parts[2] === 'move') {
    const amount = qty(body.amount);
    if (Number.isNaN(amount) || !(amount > 0)) return res(400, { error: 'bad_qty' });
    const sign = body.type === 'out' ? -1 : body.type === 'in' ? 1 : 0;
    if (!sign) return res(400, { error: 'bad_type' });
    const out = await tx(async (t) => {
      const it = (await t(`select ${ITEM_COLS} from stock_items where id = $1 for update`, [id]))[0];
      if (!it) return { status: 404, body: { error: 'not found' } };
      const next = round(Number(it.qty) + sign * amount);
      if (next < 0) return { status: 409, body: { error: 'not_enough', qty: Number(it.qty) } };
      if (next > MAX_QTY) return { status: 400, body: { error: 'bad_qty' } };
      const u = (await t(`update stock_items set qty = $2, updated_at = now() where id = $1 returning ${ITEM_COLS}`, [id, next]))[0];
      await t('insert into stock_moves (id, item_id, item_name, delta, qty_after, note, by_login) values ($1, $2, $3, $4, $5, $6, $7)',
        [uid(), id, it.name, sign * amount, next, str(body.note, 200), user.login]);
      return { status: 200, body: itemOut(u) };
    });
    return out.status === 200 ? done(200, out.body) : res(out.status, out.body);
  }
  if (parts[2]) return res(404, { error: 'not found' });

  if (m === 'PUT') {
    const name = str(body.name, 120);
    if (!name) return res(400, { error: 'name_required' });
    const min = qty(body.minQty || 0);
    if (Number.isNaN(min)) return res(400, { error: 'bad_qty' });
    const categoryId = str(body.categoryId, 40) || null;
    if (!(await catExists(categoryId))) return res(400, { error: 'bad_category' });
    const u = await one(`update stock_items set name = $2, category_id = $3, unit = $4, min_qty = $5, note = $6, updated_at = now() where id = $1 returning ${ITEM_COLS}`,
      [id, name, categoryId, str(body.unit, 20), min, str(body.note, 500)]);
    return u ? done(200, itemOut(u)) : res(404, { error: 'not found' });
  }
  if (m === 'DELETE') {
    // история движения остаётся: в ней сохранено название позиции
    const r = await q('delete from stock_items where id = $1 returning id', [id]);
    return r.length ? done(200, { ok: true }) : res(404, { error: 'not found' });
  }
  return res(405, { error: 'method' });
}
