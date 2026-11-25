import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

/**
 * Chạy các file migrations/NNN_ten.sql chưa chạy, theo thứ tự tên file.
 * Mỗi file chạy trong một transaction riêng.
 * Trả về danh sách file vừa áp dụng.
 */
export function runMigrations(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  )`);

  const applied = new Set(db.prepare('SELECT name FROM schema_migrations').pluck().all());
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d{3}_.+\.sql$/.test(f))
    .sort();

  const done = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    const needFkOff = sql.startsWith('-- pragma:foreign_keys_off');
    if (needFkOff) db.pragma('foreign_keys = OFF');
    try {
      db.transaction(() => {
        db.exec(sql);
        if (needFkOff) {
          const violations = db.pragma('foreign_key_check');
          if (violations.length > 0) {
            throw new Error(`Migration ${file} vi phạm khóa ngoại: ${JSON.stringify(violations[0])}`);
          }
        }
        db.prepare('INSERT INTO schema_migrations (name) VALUES (?)').run(file);
      })();
    } finally {
      if (needFkOff) db.pragma('foreign_keys = ON');
    }
    done.push(file);
  }
  return done;
}
