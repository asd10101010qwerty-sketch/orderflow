// Управление входом: npm run add-user -- <логин> <пароль> <director|deputy|worker>
//                   npm run remove-user -- <логин>
//                   npm run list-users
// Работает с той же базой, что и сайт: DATABASE_URL из .env.local, иначе — встроенная база в data/pglite
// (сайт на своём компьютере при этом нужно остановить).
import { q, close } from '../lib/db.js';
import { normLogin, ROLES } from '../lib/util.js';
import { createUser, boot } from '../lib/api.js';

const [cmd, rawLogin, pw, role] = process.argv.slice(2);
const login = normLogin(rawLogin);
try {
  await boot();
  if (cmd === 'list-users') {
    for (const u of await q('select login, role, disabled from users order by created_at')) console.log(`${u.login.padEnd(16)} ${u.role}${u.disabled ? ' (отключён)' : ''}`);
  } else if (cmd === 'add-user') {
    if (!login || !pw || !ROLES.includes(role)) { console.log('Использование: npm run add-user -- <логин> <пароль> <director|deputy|worker>'); process.exitCode = 1; }
    else console.log((await createUser(login, pw, role)) === 'updated' ? 'Пароль обновлён:' : 'Добавлен:', login, role);
  } else if (cmd === 'remove-user') {
    await q('delete from sessions where login = $1', [login]);
    await q('delete from users where login = $1', [login]);
    console.log('Удалён:', login);
  } else {
    console.log('Команды: add-user, remove-user, list-users');
  }
} finally {
  await close();
}
