// Фото отдаются только после входа (или по ключу отдельного приложения ?k=).
import { boot, sessionUser, mediaUser } from '../../../lib/api.js';
import { readFile } from '../../../lib/files.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req, ctx) {
  const { name } = await ctx.params;
  try {
    await boot();
    const user = await sessionUser(req) || await mediaUser(new URL(req.url));
    if (!user) return new Response(null, { status: 401 });
    if (!/^[\w.-]+$/.test(name)) return new Response(null, { status: 404 });
    const f = await readFile(name);
    if (!f) return new Response('Not found', { status: 404 });
    return new Response(f.body, {
      headers: {
        'Content-Type': f.mime, 'Content-Length': String(f.body.length),
        'Cache-Control': 'private, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
        ...(f.mime === 'image/svg+xml' ? { 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" } : {}),
      },
    });
  } catch (e) {
    console.error(e);
    return new Response(null, { status: 500 });
  }
}
