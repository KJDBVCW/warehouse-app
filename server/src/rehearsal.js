import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dbPath = fileURLToPath(new URL('../data/rehearsal/warehouse.sqlite', import.meta.url));
if (!existsSync(dbPath)) {
  console.error('Cần bản SQLite diễn tập tại server/data/rehearsal/warehouse.sqlite.');
  process.exit(1);
}

process.env.DB_PATH = dbPath;
process.env.UPLOAD_DIR = fileURLToPath(new URL('../data/rehearsal/uploads/', import.meta.url));
process.env.COOKIE_SECURE = 'false';
const { config } = await import('./config/index.js');
const { openDb, closeDb } = await import('./db/connection.js');
const { runMigrations } = await import('./db/migrate.js');
const { createApp } = await import('./app.js');

config.cookieName = 'wh_rehearsal_4208';
runMigrations(openDb());
const server = createApp().listen(4208, '127.0.0.1', () => {
  console.log('Bản diễn tập: http://127.0.0.1:4208');
});
process.once('SIGINT', () => server.close(() => closeDb()));
