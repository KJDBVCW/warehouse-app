import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { config } from '../config/index.js';
import { getDb, openDb, closeDb, isMemoryDb } from '../db/connection.js';
import { runMigrations } from '../db/migrate.js';
import { badRequest, notFound, AppError } from './errors/index.js';

const NAME_RE = /^warehouse-\d{8}-\d{6}(-[a-z0-9-]+)?\.sqlite$/;

// Database trong bộ nhớ (chỉ dùng khi kiểm thử): sao lưu vào thư mục tạm riêng từng worker, không đụng dữ liệu thật.
const memoryBackupDir = path.join(
  os.tmpdir(),
  `warehouse-test-backups-${process.pid}-${crypto.randomBytes(4).toString('hex')}`,
);
let activeBackups = 0;
let restoring = false;

export function backupDir() {
  if (isMemoryDb()) return memoryBackupDir;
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
  const staging = fs.mkdtempSync(path.join(dir, '.backup-'));
  const snapshot = path.join(staging, 'snapshot.sqlite');
  activeBackups++;
  try {
    await getDb().backup(snapshot);
    const base = `warehouse-${stamp()}${suffix}`;
    let name = `${base}.sqlite`;
    let n = 1;
    while (fs.existsSync(path.join(dir, name))) name = `${base}-${++n}.sqlite`;
    fs.renameSync(snapshot, path.join(dir, name));
    return describe(name);
  } finally {
    activeBackups--;
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

function describe(name) {
  const st = fs.statSync(path.join(backupDir(), name));
  return { name, size: st.size, createdAt: st.mtime.toISOString() };
}

export function listBackups() {
  const dir = backupDir();
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && NAME_RE.test(entry.name))
    .map((entry) => describe(entry.name))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function prepareRestore(candidate) {
  let db;
  try {
    db = new Database(candidate, { fileMustExist: true });
    if (db.pragma('integrity_check', { simple: true }) !== 'ok') throw new Error('integrity_check');
    const known = new Set(getDb().prepare('SELECT name FROM schema_migrations').pluck().all());
    const applied = db.prepare('SELECT name FROM schema_migrations').pluck().all();
    if (!applied.length || applied.some((name) => !known.has(name))) throw new Error('schema_migrations');
    db.pragma('foreign_keys = ON');
    runMigrations(db);
    db.prepare('SELECT id, username FROM users LIMIT 0').all();
    db.prepare('SELECT id FROM warehouses LIMIT 0').all();
    if (db.pragma('foreign_key_check').length) throw new Error('foreign_key_check');
    db.pragma('journal_mode = DELETE');
  } catch {
    throw new AppError(422, 'BACKUP_DATABASE_INVALID', 'Bản sao lưu bị hỏng hoặc không tương thích với phiên bản hiện tại.');
  } finally {
    db?.close();
  }
}

export async function restoreBackup(name) {
  if (!NAME_RE.test(name)) throw badRequest('Tên bản sao lưu không hợp lệ.');
  if (isMemoryDb()) throw new AppError(400, 'RESTORE_UNAVAILABLE', 'Không phục hồi được database trong bộ nhớ.');
  if (restoring) throw new AppError(409, 'RESTORE_BUSY', 'Một bản sao lưu đang được phục hồi.');
  const source = path.join(backupDir(), name);
  if (!fs.lstatSync(source, { throwIfNoEntry: false })?.isFile()) {
    throw notFound('Không tìm thấy bản sao lưu.');
  }

  const live = config.dbPath;
  const staging = fs.mkdtempSync(path.join(path.dirname(live), '.restore-'));
  const candidate = path.join(staging, 'candidate.sqlite');
  const previous = path.join(staging, 'previous.sqlite');
  let preserveStaging = false;
  restoring = true;
  try {
    fs.copyFileSync(source, candidate);
    prepareRestore(candidate);
    const safety = await createBackup('truoc-phuc-hoi');
    if (activeBackups) throw new AppError(409, 'RESTORE_BUSY', 'Hãy thử lại sau khi các bản sao lưu đang tạo hoàn tất.');

    closeDb();
    let originalMoved = false;
    let candidateInstalled = false;
    try {
      if (['-wal', '-shm'].some((ext) => fs.existsSync(live + ext))) {
        throw new AppError(409, 'RESTORE_BUSY', 'Cơ sở dữ liệu còn kết nối khác. Hãy đóng kết nối đó và thử lại.');
      }
      fs.renameSync(live, previous);
      originalMoved = true;
      fs.renameSync(candidate, live);
      candidateInstalled = true;
      openDb();
    } catch (error) {
      preserveStaging = originalMoved;
      closeDb();
      if (candidateInstalled) fs.renameSync(live, candidate);
      if (originalMoved) fs.renameSync(previous, live);
      openDb(live);
      preserveStaging = false;
      throw error;
    }
    return { restoredFrom: name, safetyBackup: safety.name };
  } finally {
    restoring = false;
    if (!preserveStaging) fs.rmSync(staging, { recursive: true, force: true });
  }
}
