// Все запросы /api/... — см. lib/api.js
import { handleApi, json } from '../../../lib/api.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// CORS — только для адресов отдельного приложения из OF_ALLOWED_ORIGINS (вход там по токену, без cookie)
const ALLOWED = (process.env.OF_ALLOWED_ORIGINS || '').split(',').map(x => x.trim()).filter(Boolean);
function cors(req) {
  const origin = req.headers.get('origin');
  if (!origin || !ALLOWED.includes(origin)) return null;
  return {
    'Access-Control-Allow-Origin': origin, Vary: 'Origin',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Max-Age': '86400',
  };
}
async function handle(req, ctx) {
  const { path = [] } = await ctx.params;
  const res = await handleApi(req, path);
  const h = cors(req);
  if (h) for (const [k, v] of Object.entries(h)) res.headers.set(k, v);
  return res;
}
export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const DELETE = handle;
export function OPTIONS(req) {
  const h = cors(req);
  return h ? new Response(null, { status: 204, headers: h }) : json(404, { error: 'not found' });
}
