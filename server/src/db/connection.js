import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { config } from '../config/index.js';

let db = null;

/**
 * Mở (hoặc trả lại) kết nối SQLite dùng chung cho cả server.
 * better-sqlite3 chạy đồng bộ, SQLite ghi tuần tự: mọi nghiệp vụ ghi sổ
 * sẽ chạy trong transaction nên không có hai lần ghi chen nhau.
 */
export function openDb(dbPath = config.dbPath) {
  if (db) return db;
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  return db;
}

export function getDb() {
  if (!db) throw new Error('Database chưa được mở. Gọi openDb() trước.');
  return db;
}

export function closeDb() {
  if (db) {
    db.close();
    db = null;
  }
}

export function isMemoryDb() {
  return db ? db.name === ':memory:' : config.dbPath === ':memory:';
}
