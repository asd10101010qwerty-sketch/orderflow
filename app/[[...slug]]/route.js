// Любой адрес приложения (/, /work/orders/12, /chat/..., /admin, /install) получает одну оболочку,
// а раздел выбирает public/app.js по адресу. Статические файлы из public/ Next.js отдаёт раньше,
// поэтому адрес с расширением сюда попадает, только если такого файла нет — тогда 404.
import { SHELL_HTML } from '../../lib/shell.js';

export async function GET(req, ctx) {
  const { slug = [] } = await ctx.params;
  if (/\.[a-z0-9]+$/i.test(slug[slug.length - 1] || '')) return new Response('Not found', { status: 404 });
  return new Response(SHELL_HTML, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
    },
  });
}
