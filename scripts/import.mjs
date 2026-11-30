// Перенос данных прежней версии (папка data/ с db.json, users.json, chat.json, uploads/) в базу из DATABASE_URL.
//   npm run import-data              — из ./data
//   npm run import-data -- D:/путь   — из другой папки
// Повторный запуск не создаёт дублей: уже перенесённые записи пропускаются.
import path from 'node:path';
import { importLegacy } from '../lib/legacy.js';
import { close, usingPglite } from '../lib/db.js';

const dir = path.resolve(process.argv[2] || 'data');
if (usingPglite()) console.log('DATABASE_URL не задан — переношу во встроенную базу data/pglite.');
try {
  const st = await importLegacy(dir, (s) => console.log('Перенесено:', s));
  if (st.skipped) console.log('В папке', dir, 'нет данных прежней версии.');
} finally {
  await close();
}
