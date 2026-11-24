import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config } from '../config/index.js';
import { getDb, openDb, closeDb } from '../db/connection.js';
import { runMigrations } from '../db/migrate.js';
import { badRequest, notFound, AppError } from './errors/index.js';

const NAME_RE = /^warehouse-\d{8}-\d{6}(-[a-z0-9-]+)?\.sqlite$/;

// Database trong bộ nhớ (chỉ dùng khi kiểm thử): sao lưu vào thư mục tạm, không đụng dữ liệu thật.
const memoryBackupDir = path.join(os.tmpdir(), `warehouse-test-backups-${process.pid}`);

export function backupDir() {
  if (config.dbPath === ':memory:') return memoryBackupDir;
  return path.join(path.dirname(config.dbPath), 'backups');
}

function stamp() {
  // Giờ Việt Nam cho tên file dễ đọc
  const d = new Date(Date.now() + 7 * 3600 * 1000).toISOString();
  return `${d.slice(0, 10).replaceAll('-', '')}-${d.slice(11, 19).replaceAll(':', '')}`;
}

/** Sao lưu database đang chạy (an toàn khi đang có người dùng). */
export async function createBackup(reason = '') {
  const dir = backupDir();
  fs.mkdirSync(dir, { recursive: true });
  const suffix = reason ? `-${reason.toLowerCase().replace(/[^a-z0-9-]/g, '')}` : '';
  let name = `warehouse-${stamp()}${suffix}.sqlite`;
  let n = 1;
  while (fs.existsSync(path.join(dir, name))) name = `warehouse-${stamp()}${suffix}-${++n}.sqlite`;
  await getDb().backup(path.join(dir, name));
  return describe(name);
}

function describe(name) {
  const st = fs.statSync(path.join(backupDir(), name));
  return { name, size: st.size, createdAt: st.mtime.toISOString() };
}

export function listBackups() {
  const dir = backupDir();
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => NAME_RE.test(f))
    .map(describe)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * Phục hồi từ một bản sao lưu. Tự sao lưu database hiện tại trước ("truoc-phuc-hoi"),
 * rồi thay file database và mở lại kết nối.
 */
export async function restoreBackup(name) {
  if (!NAME_RE.test(name)) throw badRequest('Tên bản sao lưu không hợp lệ.');
  if (config.dbPath === ':memory:') throw new AppError(400, 'RESTORE_UNAVAILABLE', 'Không phục hồi được database trong bộ nhớ.');
  const source = path.join(backupDir(), name);
  if (!fs.existsSync(source)) throw notFound('Không tìm thấy bản sao lưu.');

  const safety = await createBackup('truoc-phuc-hoi');
  closeDb();
  for (const ext of ['', '-wal', '-shm']) fs.rmSync(config.dbPath + ext, { force: true });
  fs.copyFileSync(source, config.dbPath);
  const db = openDb();
  runMigrations(db);
  return { restoredFrom: name, safetyBackup: safety.name };
}
