import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { config } from '../src/config/index.js';
import { runMigrations } from '../src/db/migrate.js';
import { verifyStockLedgerHashChain } from '../src/core/ledgerHashChain.js';
import { listLedgerCheckpoints, verifyAgainstCheckpoint } from '../src/core/ledgerCheckpoints.js';

function sha256File(filePath) {
  const hash = createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.allocUnsafe(1024 * 1024);
  try {
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) hash.update(buf.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function findLatestFullBackup(fullDir) {
  if (!fs.existsSync(fullDir)) return null;
  const dirs = fs
    .readdirSync(fullDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^warehouse-full-\d{8}T\d{6}-[a-f0-9]{8}$/.test(d.name))
    .map((d) => d.name)
    .sort()
    .reverse();
  return dirs[0] ? path.join(fullDir, dirs[0]) : null;
}

function recordRehearsalToSystem(sourceDir, rehearsalRecord) {
  // 1. Lưu hồ sơ diễn tập gần nhất vào gói sao lưu để màn hình Quản trị hệ thống -> Hệ thống hiển thị trực tiếp
  const markerPath = path.join(sourceDir, 'last-rehearsal.json');
  const tmpMarker = path.join(sourceDir, `.${rehearsalRecord.rehearsal}.json`);
  fs.writeFileSync(tmpMarker, JSON.stringify(rehearsalRecord, null, 2), { flag: 'wx' });
  fs.renameSync(tmpMarker, markerPath);

  // 2. Ghi bản ghi vào bảng audit_logs của hệ thống đang vận hành
  if (!fs.existsSync(config.dbPath)) return null;
  const liveDb = new Database(config.dbPath, { fileMustExist: true });
  try {
    liveDb.pragma('busy_timeout = 5000');
    const adminUser = liveDb
      .prepare("SELECT id FROM users WHERE username = 'admin' ORDER BY id ASC LIMIT 1")
      .get();
    const info = liveDb
      .prepare(
        `INSERT INTO audit_logs (user_id, action, entity, entity_id, before_json, after_json, ip)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        adminUser?.id ?? null,
        'COMPLETE_BACKUP_REHEARSE',
        'backups',
        null,
        null,
        JSON.stringify(rehearsalRecord),
        '127.0.0.1',
      );
    return Number(info.lastInsertRowid);
  } finally {
    liveDb.close();
  }
}

function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const argDir = args.find((a) => !a.startsWith('--'));
  const fullRoot = path.join(path.dirname(config.dbPath), 'backups', 'full');
  const sourceDir = argDir ? path.resolve(argDir) : findLatestFullBackup(fullRoot);

  if (!sourceDir || !fs.existsSync(sourceDir)) {
    console.error('Khong tim thay goi sao luu day du de dien tap phuc hoi.');
    process.exit(1);
  }

  const manifestPath = path.join(sourceDir, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'warehouse-restore-rehearsal-'));
  const stamp = new Date().toISOString().slice(0, 19).replaceAll('-', '').replaceAll(':', '');
  const rehearsalName = `restore-test-${stamp}-${randomBytes(4).toString('hex')}`;

  try {
    const fileChecks = [];
    for (const entry of manifest.files) {
      const src = path.join(sourceDir, entry.path);
      const dst = path.join(tempRoot, entry.path);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
      const actualSize = fs.statSync(dst).size;
      const actualSha = sha256File(dst);
      const ok = actualSize === entry.size && actualSha === entry.sha256;
      fileChecks.push({ path: entry.path, size: actualSize, checksumOk: ok });
      if (!ok) {
        throw new Error(`Checksum khong khop tai tep: ${entry.path}`);
      }
    }

    const db = new Database(path.join(tempRoot, 'warehouse.sqlite'), { fileMustExist: true });
    try {
      db.pragma('foreign_keys = ON');
      runMigrations(db);

      const integrity = db.pragma('integrity_check', { simple: true });
      const fkErrors = db.pragma('foreign_key_check');

      const stockDiffs = db.prepare(`
        WITH ledger AS (
          SELECT warehouse_id, bin_id, item_id, COALESCE(lot_id, 0) AS lot, SUM(qty_in_milli - qty_out_milli) AS qty
          FROM stock_ledger GROUP BY warehouse_id, bin_id, item_id, COALESCE(lot_id, 0) HAVING SUM(qty_in_milli - qty_out_milli) <> 0
        ), balances AS (
          SELECT warehouse_id, bin_id, item_id, COALESCE(lot_id, 0) AS lot, qty_milli AS qty FROM stock_balances WHERE qty_milli <> 0
        ), ledgerOnly AS (SELECT * FROM ledger EXCEPT SELECT * FROM balances),
        balancesOnly AS (SELECT * FROM balances EXCEPT SELECT * FROM ledger)
        SELECT (SELECT COUNT(*) FROM ledgerOnly) + (SELECT COUNT(*) FROM balancesOnly)
      `).pluck().get();

      const hashChain = verifyStockLedgerHashChain(db);
      const tableNames = [
        'stock_ledger',
        'stock_ledger_events',
        'stock_balances',
        'stocktakes',
        'incoming_quality_checks',
        'warehouse_tasks',
        'cycle_count_plans',
        'stock_reservations',
        'material_purchase_drafts',
      ];
      const tables = Object.fromEntries(
        tableNames.map((t) => [t, db.prepare(`SELECT COUNT(*) FROM ${t}`).pluck().get()]),
      );

      const checkpointsOnDisk = listLedgerCheckpoints(db);
      const checkpointResults = checkpointsOnDisk.map((cp) => {
        const applicable = cp.fileIntact && Number(cp.headSeq ?? 0) <= hashChain.headSeq;
        if (!applicable) {
          return {
            checkpointId: cp.checkpointId,
            checkpointHeadSeq: cp.headSeq,
            fileIntact: cp.fileIntact,
            status: cp.fileIntact ? 'newer_than_backup' : 'file_corrupted',
          };
        }
        const check = verifyAgainstCheckpoint(cp, null, null, db);
        return {
          checkpointId: cp.checkpointId,
          checkpointHeadSeq: cp.headSeq,
          fileIntact: cp.fileIntact,
          status: check.valid ? 'matched' : 'mismatch',
          issues: check.issues,
        };
      });

      const matchedCheckpoints = checkpointResults.filter((c) => c.status === 'matched');
      const rehearsalRecord = {
        name: path.basename(sourceDir),
        rehearsal: rehearsalName,
        directory: tempRoot,
        verifiedAt: new Date().toISOString(),
        fileCount: fileChecks.filter((f) => f.path.startsWith('uploads/')).length,
        sqliteIntegrity: integrity,
        foreignKeyErrors: fkErrors.length,
        ledgerBalanceDiffs: stockDiffs,
        tables,
        hashChain: {
          valid: hashChain.valid,
          totalEvents: hashChain.totalEvents,
          activeLedgerRows: hashChain.activeLedgerRows,
          headSeq: hashChain.headSeq,
          headHash: hashChain.headHash,
          merkleRoot: hashChain.merkleRoot,
        },
        checkpoints: {
          totalOnDisk: checkpointsOnDisk.length,
          verifiedCount: matchedCheckpoints.length,
          latestVerifiedId: matchedCheckpoints[0]?.checkpointId ?? null,
          details: checkpointResults,
        },
      };

      const passed =
        integrity === 'ok' &&
        fkErrors.length === 0 &&
        stockDiffs === 0 &&
        hashChain.valid &&
        !checkpointResults.some((c) => c.status === 'mismatch' || c.status === 'file_corrupted');

      let auditLogId = null;
      if (passed && !dryRun) {
        auditLogId = recordRehearsalToSystem(sourceDir, rehearsalRecord);
      }

      console.log(JSON.stringify({ ...rehearsalRecord, passed, recordedAuditLogId: auditLogId }, null, 2));
      if (!passed) process.exitCode = 1;
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

main();
