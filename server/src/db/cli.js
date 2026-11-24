import { config } from '../config/index.js';
import { openDb, closeDb } from './connection.js';
import { runMigrations } from './migrate.js';
import { runSeed } from './seed.js';

const command = process.argv[2];
const db = openDb();

try {
  if (command === 'migrate') {
    const done = runMigrations(db);
    console.log(done.length ? `Đã chạy: ${done.join(', ')}` : 'Không có migration mới.');
  } else if (command === 'seed') {
    runMigrations(db);
    const result = runSeed(db, { adminPassword: config.adminPassword });
    if (!result.adminCreated) console.log('Đã có tài khoản admin, không tạo lại.');
    else if (result.generatedPassword) console.log(`Đã tạo admin. Mật khẩu tạm: ${result.generatedPassword}`);
    else console.log('Đã tạo admin với mật khẩu trong ADMIN_PASSWORD.');
  } else {
    console.log('Dùng: node src/db/cli.js migrate | seed');
    process.exitCode = 1;
  }
} finally {
  closeDb();
}
