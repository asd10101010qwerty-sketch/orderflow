// Общие проверки и преобразования входных данных.
import crypto from 'node:crypto';

export const uid = () => crypto.randomBytes(6).toString('hex');
export const now = () => new Date().toISOString();
export const str = (v, max = 4000) => (v == null ? '' : String(v)).slice(0, max).trim();
export const num = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : 0; };
export const photos = (arr) => Array.isArray(arr) ? arr.filter(p => typeof p === 'string' && /^\/uploads\/[\w.-]+$/.test(p)).slice(0, 30) : [];
export const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
export const prio = (p) => PRIORITIES.includes(p) ? p : 'normal';
export const SIZES = ['small', 'medium', 'large'];
export const size = (v) => SIZES.includes(v) ? v : '';
export const hex = (v) => /^#[0-9a-f]{6}$/i.test(v || '') ? v.toLowerCase() : '';
export const ROLES = ['director', 'deputy', 'worker'];
// Должен совпадать со списком AVATARS в public/app.js.
export const AVATAR_PRESETS = ['hammer', 'wrench', 'ruler', 'scissors', 'paintbrush', 'sofa', 'truck', 'helmet', 'star', 'heart', 'leaf', 'zap'];
export const avatarVal = (v) => {
  if (typeof v !== 'string' || !v) return '';
  if (v.startsWith('p:') && AVATAR_PRESETS.includes(v.slice(2))) return v;
  return photos([v])[0] || '';
};
// Логин без учёта регистра; телефон можно вводить с пробелами, скобками и кодом +998.
export function normLogin(v) {
  let s = String(v == null ? '' : v).trim().toLowerCase();
  if (/^[\d\s+()-]+$/.test(s)) { s = s.replace(/\D/g, ''); if (s.length === 12 && s.startsWith('998')) s = s.slice(3); }
  return s.slice(0, 60);
}
export const hashPw = (pw, salt) => crypto.scryptSync(String(pw), salt, 64).toString('hex');
export function checkPw(user, pw) {
  const a = Buffer.from(hashPw(pw, user.salt), 'hex'), b = Buffer.from(user.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
export const tokenHash = (t) => crypto.createHash('sha256').update(t).digest('hex');
export const randomToken = (n = 32) => crypto.randomBytes(n).toString('base64url');

export class HttpError extends Error {
  constructor(status, error) { super(error); this.status = status; this.body = { error }; }
}
export const fail = (status, error) => { throw new HttpError(status, error); };
