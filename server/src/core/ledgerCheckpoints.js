import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config/index.js';
import { getDb } from '../db/connection.js';
import { badRequest, notFound } from './errors/index.js';
import { writeAudit } from './audit.js';
import { computeMerkleRoot, verifyStockLedgerHashChain } from './ledgerHashChain.js';

function sha256Hex(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function canonicalCheckpointBody(body) {
  return JSON.stringify({
    version: body.version,
    checkpointId: body.checkpointId,
    checkpointType: body.checkpointType,
    label: body.label,
    periodYm: body.periodYm ?? null,
    createdAt: body.createdAt,
    createdBy: body.createdBy,
    reason: body.reason,
    headSeq: body.headSeq,
    headHash: body.headHash,
    eventCount: body.eventCount,
    activeLedgerCount: body.activeLedgerCount,
    merkleRoot: body.merkleRoot,
  });
}

/**
 * Thư mục lưu checkpoint độc lập ngoài tệp SQLite.
 * - Sản xuất: dùng `LEDGER_CHECKPOINT_DIR` (nên trỏ sang ổ/thư mục WORM hoặc máy kiểm toán mà tài khoản chạy app không có quyền sửa).
 * - Khi kiểm thử với DB `:memory:` và chưa đặt `LEDGER_CHECKPOINT_DIR`, trả `null` để không ghi rác ra đĩa.
 */
export function resolveCheckpointDir(db = getDb()) {
  if (process.env.LEDGER_CHECKPOINT_DIR) {
    return path.resolve(process.env.LEDGER_CHECKPOINT_DIR);
  }
  if (db?.name === ':memory:') return null;
  return path.resolve(path.dirname(config.dbPath), '..', 'ledger-checkpoints');
}

function ensureSafeFileName(checkpointId) {
  if (!/^[A-Za-z0-9._-]+$/.test(checkpointId)) {
    throw badRequest('Mã checkpoint không hợp lệ.');
  }
  return `${checkpointId}.json`;
}

/**
 * Tạo và xuất checkpoint độc lập ra tệp JSON ngoài SQLite (đặt thuộc tính chỉ đọc 0o444) + ghi nhật ký.
 */
export function createLedgerCheckpoint(
  { checkpointType = 'shift_end', label = '', periodYm = null, reason = '' },
  actor,
  ip = null,
  db = getDb(),
) {
  const dir = resolveCheckpointDir(db);
  const state = verifyStockLedgerHashChain(db);
  const now = new Date();
  const stamp = now.toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
  const suffix = crypto.randomBytes(3).toString('hex');
  const checkpointId = `CP-${checkpointType}-${stamp}-${suffix}`;

  const body = {
    version: 1,
    checkpointId,
    checkpointType,
    label: (label || `Checkpoint ${checkpointType}`).normalize('NFC'),
    periodYm: periodYm || null,
    createdAt: now.toISOString(),
    createdBy: actor
      ? { id: actor.id, username: actor.username ?? null, fullName: actor.fullName ?? actor.full_name ?? null }
      : null,
    reason: (reason || label || `Xuất checkpoint ${checkpointType}`).normalize('NFC'),
    headSeq: state.headSeq,
    headHash: state.headHash,
    eventCount: state.totalEvents,
    activeLedgerCount: state.activeLedgerRows,
    merkleRoot: state.merkleRoot,
  };
  const checkpoint = {
    ...body,
    fileHash: sha256Hex(canonicalCheckpointBody(body)),
  };

  let filePath = null;
  if (dir) {
    fs.mkdirSync(dir, { recursive: true });
    filePath = path.join(dir, ensureSafeFileName(checkpointId));
    fs.writeFileSync(filePath, `${JSON.stringify(checkpoint, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
    try {
      // Đánh dấu chỉ đọc để giảm nguy cơ ghi đè ngoài ý muốn (mô phỏng WORM cục bộ)
      fs.chmodSync(filePath, 0o444);
    } catch {
      // Bỏ qua nếu hệ thống tệp không hỗ trợ chmod
    }
  }

  writeAudit({
    userId: actor?.id ?? null,
    action: 'LEDGER_CHECKPOINT_CREATE',
    entity: 'ledger_checkpoints',
    entityId: null,
    before: null,
    after: {
      checkpointId: checkpoint.checkpointId,
      checkpointType: checkpoint.checkpointType,
      periodYm: checkpoint.periodYm,
      headSeq: checkpoint.headSeq,
      headHash: checkpoint.headHash,
      eventCount: checkpoint.eventCount,
      merkleRoot: checkpoint.merkleRoot,
      fileHash: checkpoint.fileHash,
      storedOutsideSqlite: !!filePath,
    },
    ip,
  });

  return { checkpoint, filePath, currentIntegrityValid: state.valid };
}

/**
 * Liệt kê danh sách các tệp checkpoint độc lập đã lưu ngoài SQLite.
 */
export function listLedgerCheckpoints(db = getDb()) {
  const dir = resolveCheckpointDir(db);
  if (!dir || !fs.existsSync(dir)) return [];

  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .reverse();

  const items = [];
  for (const file of files) {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      const expectedFileHash = sha256Hex(canonicalCheckpointBody(raw));
      items.push({
        ...raw,
        fileName: file,
        fileIntact: raw.fileHash === expectedFileHash,
      });
    } catch {
      items.push({
        checkpointId: file.replace(/\.json$/, ''),
        fileName: file,
        fileIntact: false,
      });
    }
  }
  return items;
}

export function loadLedgerCheckpoint(checkpointId, db = getDb()) {
  const dir = resolveCheckpointDir(db);
  if (!dir) throw notFound('Chưa cấu hình thư mục lưu checkpoint độc lập.');
  const filePath = path.join(dir, ensureSafeFileName(checkpointId));
  if (!fs.existsSync(filePath)) throw notFound(`Không tìm thấy checkpoint "${checkpointId}".`);
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

/**
 * Đối chiếu dữ liệu SQLite hiện tại với 1 checkpoint độc lập (từ đĩa hoặc tải lên) + ghi nhật ký thao tác.
 */
export function verifyAgainstCheckpoint(checkpoint, actor = null, ip = null, db = getDb()) {
  if (!checkpoint || typeof checkpoint !== 'object') {
    throw badRequest('Dữ liệu checkpoint không hợp lệ.');
  }

  const issues = [];
  const expectedFileHash = sha256Hex(canonicalCheckpointBody(checkpoint));
  if (checkpoint.fileHash !== expectedFileHash) {
    issues.push({
      type: 'CHECKPOINT_FILE_TAMPERED',
      message: 'Tệp checkpoint không khớp fileHash (có dấu hiệu bị sửa nội dung tệp checkpoint).',
    });
  }

  const current = verifyStockLedgerHashChain(db);
  if (!current.valid) {
    for (const issue of current.issues) issues.push(issue);
  }

  if (current.headSeq < checkpoint.headSeq) {
    issues.push({
      type: 'CHECKPOINT_TRUNCATED',
      checkpointHeadSeq: checkpoint.headSeq,
      currentHeadSeq: current.headSeq,
      message: `Chuỗi hiện tại (${current.headSeq} sự kiện) ngắn hơn mốc checkpoint (${checkpoint.headSeq} sự kiện) — dấu hiệu xóa hoặc lùi lịch sử sổ kho.`,
    });
  } else if (checkpoint.headSeq > 0) {
    const atCheckpoint = db
      .prepare('SELECT id, chain_seq, row_hash FROM stock_ledger_events WHERE chain_seq = ?')
      .get(checkpoint.headSeq);

    if (!atCheckpoint || atCheckpoint.row_hash !== checkpoint.headHash) {
      issues.push({
        type: 'CHECKPOINT_HISTORY_TAMPERED',
        checkpointHeadSeq: checkpoint.headSeq,
        checkpointHeadHash: checkpoint.headHash,
        actualHashAtSeq: atCheckpoint?.row_hash ?? null,
        message: `Dữ liệu lịch sử đến mốc checkpoint (seq=${checkpoint.headSeq}) đã bị thay đổi so với mã băm checkpoint độc lập!`,
      });
    }

    const prefixHashes = db
      .prepare('SELECT row_hash FROM stock_ledger_events WHERE chain_seq <= ? ORDER BY chain_seq ASC')
      .pluck()
      .all(checkpoint.headSeq);
    const recomputedMerkle = computeMerkleRoot(prefixHashes);
    if (checkpoint.merkleRoot && recomputedMerkle !== checkpoint.merkleRoot) {
      issues.push({
        type: 'CHECKPOINT_MERKLE_MISMATCH',
        expectedMerkleRoot: checkpoint.merkleRoot,
        actualMerkleRoot: recomputedMerkle,
        message: 'Merkle Root của lịch sử đến mốc checkpoint không khớp checkpoint độc lập.',
      });
    }
  }

  const result = {
    valid: issues.length === 0,
    checkpointId: checkpoint.checkpointId ?? null,
    checkpointType: checkpoint.checkpointType ?? null,
    checkpointHeadSeq: checkpoint.headSeq,
    checkpointHeadHash: checkpoint.headHash,
    currentHeadSeq: current.headSeq,
    currentHeadHash: current.headHash,
    newEventsSinceCheckpoint: Math.max(0, current.headSeq - checkpoint.headSeq),
    issues,
  };

  if (actor) {
    writeAudit({
      userId: actor.id,
      action: 'LEDGER_CHECKPOINT_VERIFY',
      entity: 'ledger_checkpoints',
      entityId: null,
      before: null,
      after: {
        checkpointId: result.checkpointId,
        valid: result.valid,
        checkpointHeadSeq: result.checkpointHeadSeq,
        currentHeadSeq: result.currentHeadSeq,
        newEventsSinceCheckpoint: result.newEventsSinceCheckpoint,
        issueTypes: result.issues.map((i) => i.type),
      },
      ip,
    });
  }

  return result;
}
