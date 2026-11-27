import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, afterEach, expect, it } from 'vitest';
import { config } from '../src/config/index.js';
import { closeDb, getDb, openDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { backupDir, createBackup, listBackups, restoreBackup } from '../src/core/backup.js';

const configuredPath = config.dbPath;
let directory;

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(import.meta.dirname, '../../node_modules/.warehouse-restore-test-'));
  config.dbPath = path.join(directory, 'warehouse.sqlite');
  const db = openDb();
  runMigrations(db);
  db.exec("CREATE TABLE restore_test (marker TEXT); INSERT INTO restore_test VALUES ('gốc')");
});

afterEach(() => {
  closeDb();
  config.dbPath = configuredPath;
  if (directory) fs.rmSync(directory, { recursive: true, force: true });
});

const marker = () => getDb().prepare('SELECT marker FROM restore_test').pluck().get();

it('từ chối bản sao hỏng và tiếp tục ghi được vào cơ sở dữ liệu gốc', async () => {
  const name = 'warehouse-20260101-000000.sqlite';
  fs.mkdirSync(backupDir());
  fs.writeFileSync(path.join(backupDir(), name), 'SQLite không hợp lệ');

  await expect(restoreBackup(name)).rejects.toMatchObject({ code: 'BACKUP_DATABASE_INVALID' });
  expect(marker()).toBe('gốc');
  getDb().exec("UPDATE restore_test SET marker = 'vẫn ghi được'");
  expect(marker()).toBe('vẫn ghi được');
  expect(listBackups().map((file) => file.name)).toEqual([name]);
});

it('tạo bản sao đồng thời với tên khác nhau, phục hồi và giữ bản sao trước khi thay dữ liệu', async () => {
  const pending = [createBackup('test'), createBackup('test')];
  expect(listBackups()).toEqual([]);
  const [older, other] = await Promise.all(pending);
  expect(older.name).not.toBe(other.name);
  expect(listBackups()).toHaveLength(2);

  getDb().exec("UPDATE restore_test SET marker = 'mới'");
  const restoring = restoreBackup(older.name);
  await expect(restoreBackup(other.name)).rejects.toMatchObject({ code: 'RESTORE_BUSY' });
  const result = await restoring;
  expect(result.restoredFrom).toBe(older.name);
  expect(marker()).toBe('gốc');

  await restoreBackup(result.safetyBackup);
  expect(marker()).toBe('mới');
  expect(getDb().pragma('integrity_check', { simple: true })).toBe('ok');
});
