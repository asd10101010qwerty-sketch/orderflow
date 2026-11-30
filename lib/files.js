// Фотографии. С Vercel Blob (BLOB_READ_WRITE_TOKEN) — в хранилище Blob, иначе — в самой базе.
// Хранилище Blob лучше создать приватным (Private). Адрес Blob никому не показывается:
// страница получает /uploads/<имя>, а сервер отдаёт файл только после входа.
import { q, one } from './db.js';
import { uid } from './util.js';

const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', svg: 'image/svg+xml' };
export const mimeOf = (name) => MIME[(name.split('.').pop() || '').toLowerCase()] || 'application/octet-stream';
const blobOn = () => !!process.env.BLOB_READ_WRITE_TOKEN;

export async function saveFile(name, buf) {
  const mime = mimeOf(name);
  if (blobOn()) {
    const { put } = await import('@vercel/blob');
    // приватное хранилище (рекомендуется): файл читается только с токеном сервера; публичное — запасной вариант
    let r;
    try { r = await put(`uploads/${name}`, buf, { access: 'private', addRandomSuffix: true, contentType: mime }); }
    catch (e) {
      if (!/access|private|public/i.test(String(e && e.message))) throw e;
      r = await put(`uploads/${name}`, buf, { access: 'public', addRandomSuffix: true, contentType: mime });
    }
    await q('insert into files (id, mime, url) values ($1, $2, $3) on conflict (id) do update set url = excluded.url, data = null', [name, mime, r.url]);
  } else {
    await q('insert into files (id, mime, data) values ($1, $2, $3) on conflict (id) do update set data = excluded.data, url = null', [name, mime, buf]);
  }
  return '/uploads/' + name;
}
// data:image/...;base64,... -> /uploads/<имя>
export async function saveDataUrl(dataUrl) {
  const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(dataUrl || '');
  if (!m) return null;
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 12 * 1024 * 1024) return null;
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
  return saveFile(`${Date.now()}-${uid()}.${ext}`, buf);
}
export async function readFile(name) {
  const f = await one('select mime, data, url from files where id = $1', [name]);
  if (!f) return null;
  if (f.data) return { mime: f.mime, body: Buffer.from(f.data) };
  if (f.url) {
    const { get } = await import('@vercel/blob');
    for (const access of ['private', 'public']) {
      try {
        const r = await get(f.url, { access });
        if (r && r.statusCode === 200 && r.stream) return { mime: f.mime, body: Buffer.from(await new Response(r.stream).arrayBuffer()) };
      } catch { /* пробуем другой вид доступа */ }
    }
    return null;
  }
  return null;
}
