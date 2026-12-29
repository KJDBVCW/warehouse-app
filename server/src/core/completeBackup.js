import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { config } from '../config/index.js';
import { getDb } from '../db/connection.js';
import { runMigrations } from '../db/migrate.js';
import { uploadRootDir } from '../modules/inventory/attachments.js';
import { writeAudit } from './audit.js';
import { backupDir } from './backup.js';
import { badRequest, notFound, ruleViolation } from './errors/index.js';
import { itemImageDir } from './itemImagePath.js';
import { verifyStockLedgerHashChain } from './ledgerHashChain.js';
import { listLedgerCheckpoints, verifyAgainstCheckpoint } from './ledgerCheckpoints.js';

const packagePattern = /^warehouse-full-[0-9]{8}T[0-9]{6}-[a-f0-9]{8}$/;
const safeFilename = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const databaseName = 'warehouse.sqlite';
const manifestName = 'manifest.json';
const resultName = 'last-rehearsal.json';
const fullRoot = () => path.join(backupDir(), 'full');
const rehearsalRoot = () => path.join(backupDir(), 'rehearsals');

function operationName(prefix) {
  const time = new Date().toISOString().slice(0, 19).replaceAll('-', '').replaceAll(':', '');
  return `${prefix}-${time}-${randomBytes(4).toString('hex')}`;
}

function requiredUploads(db) {
  const refs = db.prepare(`
    SELECT 'documents' AS folder, stored_file AS file FROM document_attachments
    UNION ALL SELECT entity_type, stored_file FROM entity_attachments
    UNION ALL SELECT 'imports', stored_file FROM import_runs
    UNION ALL SELECT 'layout-excel', stored_file FROM warehouse_excel_imports
    UNION ALL SELECT 'layout-excel', stored_file FROM factory_excel_imports
    UNION ALL SELECT 'items', image_file FROM items WHERE image_file IS NOT NULL`).all();
  const files = new Map();
  for (const { folder, file } of refs) {
    if (!safeFilename.test(folder) || !safeFilename.test(file)) {
      throw ruleViolation('BACKUP_UNSAFE_REFERENCE', 'Phát hiện tên tệp đính kèm không hợp lệ trong cơ sở dữ liệu.');
    }
    const sourceDir = folder === 'items' ? itemImageDir()
      : path.join(folder === 'layout-excel' ? config.uploadDir : uploadRootDir(), folder);
    files.set(`uploads/${folder}/${file}`, path.join(sourceDir, file));
  }
  return files;
}

function regularFile(filename, label) {
  const stat = fs.lstatSync(filename, { throwIfNoEntry: false });
  if (!stat?.isFile()) throw ruleViolation('BACKUP_FILE_MISSING', `Thiếu tệp hợp lệ: ${label}.`);
  return stat;
}

function fileRecord(filename, relative) {
  const { size } = regularFile(filename, relative);
  const hash = createHash('sha256');
  const fd = fs.openSync(filename, 'r');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  try {
    let read;
    while ((read = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, read));
  } finally {
    fs.closeSync(fd);
  }
  return { path: relative, size, sha256: hash.digest('hex') };
}

function stage(root, name, write) {
  fs.mkdirSync(root, { recursive: true });
  const temp = fs.mkdtempSync(path.join(root, '.staging-'));
  try {
    const result = write(temp);
    fs.renameSync(temp, path.join(root, name));
    return result;
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

function readJson(file) {
  try {
    regularFile(file, path.basename(file));
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw ruleViolation('BACKUP_MANIFEST_INVALID', 'Không đọc được thông tin gói sao lưu.');
  }
}

function describe(name, manifest, rehearsal) {
  return { name, createdAt: manifest.createdAt, fileCount: manifest.files.length - 1,
    size: manifest.files.reduce((total, file) => total + file.size, 0),
    directory: path.join(fullRoot(), name), lastRehearsal: rehearsal ?? null };
}

export function createCompleteBackup(actor, ip) {
  const name = operationName('warehouse-full');
  const manifest = stage(fullRoot(), name, (temp) => {
    const snapshot = path.join(temp, databaseName);
    // Chụp SQLite và chép tệp đồng bộ trong cùng lượt xử lý của tiến trình ghi.
    getDb().prepare('VACUUM INTO ?').run(snapshot);
    const db = new Database(snapshot, { readonly: true, fileMustExist: true });
    try {
      const files = [fileRecord(snapshot, databaseName)];
      for (const [relative, source] of requiredUploads(db)) {
        regularFile(source, relative);
        const dest = path.join(temp, relative);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(source, dest, fs.constants.COPYFILE_EXCL);
        files.push(fileRecord(dest, relative));
      }
      const result = { format: 1, name, createdAt: new Date().toISOString(), files };
      fs.writeFileSync(path.join(temp, manifestName), JSON.stringify(result, null, 2), { flag: 'wx' });
      return result;
    } finally {
      db.close();
    }
  });
  const result = describe(name, manifest);
  writeAudit({ userId: actor.id, ip, action: 'COMPLETE_BACKUP_CREATE', entity: 'backups', after: result });
  return result;
}

function loadManifest(dir, name) {
  const manifest = readJson(path.join(dir, manifestName));
  if (manifest?.format !== 1 || manifest.name !== name || typeof manifest.createdAt !== 'string'
    || !Array.isArray(manifest.files) || manifest.files.some((file) => !file || typeof file.path !== 'string'
      || !Number.isSafeInteger(file.size) || file.size < 0 || !/^[a-f0-9]{64}$/.test(file.sha256))) {
    throw ruleViolation('BACKUP_MANIFEST_INVALID', 'Danh mục tệp của gói sao lưu không hợp lệ.');
  }
  return manifest;
}

export function listCompleteBackups() {
  if (!fs.existsSync(fullRoot())) return [];
  return fs.readdirSync(fullRoot(), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && packagePattern.test(entry.name))
    .map(({ name }) => {
      const dir = path.join(fullRoot(), name);
      try {
        const manifest = loadManifest(dir, name);
        const marker = path.join(dir, resultName);
        return describe(name, manifest, fs.existsSync(marker) ? readJson(marker) : null);
      } catch {
        return { name, invalid: true };
      }
    }).sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
}

function verifyDatabase(db) {
  if (db.pragma('integrity_check', { simple: true }) !== 'ok' || db.pragma('foreign_key_check').length) {
    throw ruleViolation('BACKUP_DATABASE_INVALID', 'SQLite hoặc liên kết dữ liệu trong bản phục hồi thử bị lỗi.');
  }
  const differences = db.prepare(`
    WITH ledger AS (
      SELECT warehouse_id, bin_id, item_id, COALESCE(lot_id, 0) AS lot, SUM(qty_in_milli - qty_out_milli) AS qty
      FROM stock_ledger GROUP BY warehouse_id, bin_id, item_id, COALESCE(lot_id, 0) HAVING SUM(qty_in_milli - qty_out_milli) <> 0
    ), balances AS (
      SELECT warehouse_id, bin_id, item_id, COALESCE(lot_id, 0) AS lot, qty_milli AS qty FROM stock_balances WHERE qty_milli <> 0
    ), ledgerOnly AS (SELECT * FROM ledger EXCEPT SELECT * FROM balances),
    balancesOnly AS (SELECT * FROM balances EXCEPT SELECT * FROM ledger)
    SELECT (SELECT COUNT(*) FROM ledgerOnly) + (SELECT COUNT(*) FROM balancesOnly)`).pluck().get();
  if (differences) {
    throw ruleViolation('BACKUP_STOCK_MISMATCH', 'Sổ kho và tồn theo ô/lô của bản phục hồi thử có chênh lệch.');
  }
  const tables = ['stock_ledger', 'stock_ledger_events', 'stock_balances', 'stocktakes', 'incoming_quality_checks',
    'warehouse_tasks', 'cycle_count_plans', 'stock_reservations', 'material_purchase_drafts'];
  const tableCounts = Object.fromEntries(tables.map((table) => [table, db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get()]));

  const chain = verifyStockLedgerHashChain(db);
  if (!chain.valid) {
    throw ruleViolation('BACKUP_HASH_CHAIN_INVALID', 'Chuỗi hash sổ kho trong bản phục hồi thử không hợp lệ.');
  }

  const diskCheckpoints = listLedgerCheckpoints(getDb());
  const applicable = diskCheckpoints.filter((cp) => cp.fileIntact && Number(cp.headSeq ?? 0) <= chain.headSeq);
  let latestVerifiedId = null;
  for (const cp of applicable) {
    const check = verifyAgainstCheckpoint(cp, null, null, db);
    if (!check.valid) {
      throw ruleViolation(
        'BACKUP_CHECKPOINT_MISMATCH',
        `Bản phục hồi thử không khớp checkpoint độc lập ${cp.checkpointId}.`,
      );
    }
    if (!latestVerifiedId) latestVerifiedId = cp.checkpointId;
  }

  return {
    tables: tableCounts,
    hashChain: {
      valid: chain.valid,
      totalEvents: chain.totalEvents,
      activeLedgerRows: chain.activeLedgerRows,
      headSeq: chain.headSeq,
      headHash: chain.headHash,
      merkleRoot: chain.merkleRoot,
    },
    checkpoints: {
      totalOnDisk: diskCheckpoints.length,
      verifiedCount: applicable.length,
      latestVerifiedId,
    },
  };
}

function copyVerified(dir, temp, relative, record) {
  let folder = dir;
  for (const part of relative.split('/').slice(0, -1)) {
    folder = path.join(folder, part);
    if (!fs.lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
      throw ruleViolation('BACKUP_FILE_MISSING', `Thiếu thư mục của tệp: ${relative}.`);
    }
  }
  if (!record) throw ruleViolation('BACKUP_MANIFEST_INVALID', `Thiếu mục trong danh sách tệp: ${relative}.`);
  const source = path.join(dir, relative);
  const destination = path.join(temp, relative);
  regularFile(source, relative);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL);
  const copy = fileRecord(destination, relative);
  if (record.size !== copy.size || record.sha256 !== copy.sha256) {
    throw ruleViolation('BACKUP_CHECKSUM_MISMATCH', `Tệp không khớp mã kiểm tra: ${relative}.`);
  }
}

export function rehearseCompleteBackup(name, actor, ip) {
  if (!packagePattern.test(name)) throw badRequest('Tên gói sao lưu không hợp lệ.');
  const dir = path.join(fullRoot(), name);
  if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw notFound('Không tìm thấy gói sao lưu đầy đủ.');
  const manifest = loadManifest(dir, name);
  const files = new Map(manifest.files.map((record) => [record.path, record]));
  const rehearsal = operationName('restore-test');
  const checked = stage(rehearsalRoot(), rehearsal, (temp) => {
    copyVerified(dir, temp, databaseName, files.get(databaseName));
    const db = new Database(path.join(temp, databaseName), { fileMustExist: true });
    try {
      db.pragma('foreign_keys = ON');
      runMigrations(db);
      const required = requiredUploads(db);
      if (files.size !== required.size + 1 || files.size !== manifest.files.length) {
        throw ruleViolation('BACKUP_MANIFEST_INVALID', 'Danh sách tệp trong gói không khớp hồ sơ của cơ sở dữ liệu.');
      }
      for (const relative of required.keys()) copyVerified(dir, temp, relative, files.get(relative));
      fs.mkdirSync(path.join(temp, 'uploads'), { recursive: true });
      return verifyDatabase(db);
    } finally {
      db.close();
    }
  });
  const result = {
    name,
    rehearsal,
    directory: path.join(rehearsalRoot(), rehearsal),
    verifiedAt: new Date().toISOString(),
    fileCount: files.size - 1,
    tables: checked.tables,
    hashChain: checked.hashChain,
    checkpoints: checked.checkpoints,
  };
  const marker = path.join(dir, resultName);
  const stagedMarker = path.join(dir, `.${rehearsal}.json`);
  fs.writeFileSync(stagedMarker, JSON.stringify(result), { flag: 'wx' });
  fs.renameSync(stagedMarker, marker);
  writeAudit({ userId: actor.id, ip, action: 'COMPLETE_BACKUP_REHEARSE', entity: 'backups', after: result });
  return result;
}
