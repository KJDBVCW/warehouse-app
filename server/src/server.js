import { config } from './config/index.js';
import { openDb } from './db/connection.js';
import { runMigrations } from './db/migrate.js';
import { runSeed } from './db/seed.js';
import { createApp } from './app.js';

const db = openDb();
const applied = runMigrations(db);
if (applied.length) console.log(`[db] Đã chạy migration: ${applied.join(', ')}`);

const seed = runSeed(db, { adminPassword: config.adminPassword });
if (seed.adminCreated) {
  if (seed.generatedPassword) {
    console.log('================================================================');
    console.log(' Đã tạo tài khoản admin. Mật khẩu tạm (chỉ hiện một lần):');
    console.log(`   ${seed.generatedPassword}`);
    console.log(' Hãy đăng nhập và đổi mật khẩu ngay.');
    console.log('================================================================');
  } else {
    console.log('[seed] Đã tạo tài khoản admin với mật khẩu trong ADMIN_PASSWORD.');
  }
}

if (config.jwtSecretIsTemporary) {
  console.warn('[cảnh báo] JWT_SECRET trống: dùng khóa tạm, phiên đăng nhập sẽ mất khi khởi động lại.');
}

createApp().listen(config.port, () => {
  console.log(`[server] API chạy tại http://localhost:${config.port}`);
});
