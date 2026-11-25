import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../../config/index.js';
import { getDb, isMemoryDb } from '../../db/connection.js';
import { badRequest, forbidden, notFound, ruleViolation } from '../../core/errors/index.js';
import { writeAudit } from '../../core/audit.js';
import { assertWarehouseAccess, canUseWarehouse } from '../../core/warehouseScope.js';
import { hasPermission } from '../../core/permissions/index.js';
import { DOC_TYPE_META } from './schema.js';

const db = () => getDb();
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

const ALLOWED_TYPES = new Map([
  ['.pdf', new Set(['application/pdf'])],
  ['.jpg', new Set(['image/jpeg', 'image/pjpeg'])],
  ['.jpeg', new Set(['image/jpeg', 'image/pjpeg'])],
  ['.png', new Set(['image/png'])],
  ['.xlsx', new Set(['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/octet-stream'])],
  ['.docx', new Set(['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/octet-stream'])],
]);

// L2: Chữ ký đầu tệp (magic bytes) để chặn tệp giả mạo đuôi/MIME
const FILE_SIGNATURES = new Map([
  ['.pdf', Buffer.from([0x25, 0x50, 0x44, 0x46])], // %PDF
  ['.png', Buffer.from([0x89, 0x50, 0x4e, 0x47])], // 89 50 4E 47
  ['.jpg', Buffer.from([0xff, 0xd8, 0xff])], // FF D8 FF
  ['.jpeg', Buffer.from([0xff, 0xd8, 0xff])], // FF D8 FF
  ['.xlsx', Buffer.from([0x50, 0x4b, 0x03, 0x04])], // PK\x03\x04
  ['.docx', Buffer.from([0x50, 0x4b, 0x03, 0x04])], // PK\x03\x04
]);

/** L1: Khi chạy DB :memory:, luôn dùng thư mục tạm riêng, không đụng server/data. */
export function uploadRootDir() {
  if (isMemoryDb() || config.dbPath === ':memory:') return config.memoryUploadDir;
  return config.uploadDir;
}

export function documentsUploadDir() {
  return path.join(uploadRootDir(), 'documents');
}

export function importsUploadDir() {
  return path.join(uploadRootDir(), 'imports');
}

function assertFileMagicBytes(ext, buffer) {
  const sig = FILE_SIGNATURES.get(ext);
  if (!sig || !buffer || buffer.length < sig.length || !buffer.subarray(0, sig.length).equals(sig)) {
    throw ruleViolation(
      'BR-F1_FILE_CONTENT_MISMATCH',
      `Nội dung tệp không khớp với định dạng "${ext}".`,
      [{ field: 'file', message: 'Chữ ký đầu tệp không khớp định dạng khai báo.' }],
    );
  }
}

function mustGetDoc(id) {
  const doc = db().prepare('SELECT * FROM inventory_documents WHERE id = ?').get(id);
  if (!doc) throw notFound('Không tìm thấy chứng từ kho.');
  return doc;
}

function docFn(doc) {
  return DOC_TYPE_META[doc.doc_type]?.fn ?? 'INV_RECEIPT';
}

const mapAttachment = (r) => ({
  id: r.id,
  documentId: r.document_id,
  originalName: r.original_name,
  mimeType: r.mime_type,
  fileSize: r.file_size,
  uploadedAt: r.uploaded_at,
  uploadedBy: r.uploaded_by,
  uploadedByName: r.uploaded_by_name ?? null,
  ...(r.removed_at
    ? {
        removedAt: r.removed_at,
        removedBy: r.removed_by,
        removedByName: r.removed_by_name ?? null,
        removeReason: r.remove_reason ?? '',
      }
    : {}),
});

/** Danh sách tệp đính kèm hiện hành (chưa bị gỡ) trên chứng từ. */
export function listAttachmentsForDoc(docId) {
  return db()
    .prepare(
      `SELECT a.*, u.full_name AS uploaded_by_name
       FROM document_attachments a
       JOIN users u ON u.id = a.uploaded_by
       WHERE a.document_id = ? AND a.removed_at IS NULL
       ORDER BY a.id ASC`,
    )
    .all(docId)
    .map(mapAttachment);
}

/** L4: Danh sách tệp đính kèm đã gỡ (hiện trong Lịch sử chứng từ để truy vết). */
export function listRemovedAttachmentsForDoc(docId) {
  return db()
    .prepare(
      `SELECT a.*, uu.full_name AS uploaded_by_name, ru.full_name AS removed_by_name
       FROM document_attachments a
       JOIN users uu ON uu.id = a.uploaded_by
       LEFT JOIN users ru ON ru.id = a.removed_by
       WHERE a.document_id = ? AND a.removed_at IS NOT NULL
       ORDER BY a.removed_at ASC, a.id ASC`,
    )
    .all(docId)
    .map(mapAttachment);
}

function assertDocWarehouseView(actor, doc) {
  if (doc.doc_type === 'CK' && doc.dest_warehouse_id) {
    if (canUseWarehouse(actor, doc.warehouse_id) || canUseWarehouse(actor, doc.dest_warehouse_id)) return;
  }
  assertWarehouseAccess(actor, doc.warehouse_id);
}

export function listAttachments(docId, actor) {
  const doc = mustGetDoc(docId);
  const fn = docFn(doc);
  if (!hasPermission(actor, fn, 'view') && !hasPermission(actor, fn, 'approve')) {
    throw forbidden('Bạn không có quyền xem chứng từ này.');
  }
  assertDocWarehouseView(actor, doc);
  return listAttachmentsForDoc(docId);
}

export function addAttachment(docId, file, actor, ip) {
  const doc = mustGetDoc(docId);
  const fn = docFn(doc);
  assertWarehouseAccess(actor, doc.warehouse_id);

  // L3: Phân quyền chặt theo trạng thái phiếu
  if (doc.status === 'cancelled') {
    throw ruleViolation('DOC_CANCELLED', 'Chứng từ đã hủy không thể thêm tệp đính kèm.');
  }
  if (doc.status === 'posted') {
    if (!hasPermission(actor, fn, 'update') && !hasPermission(actor, fn, 'approve')) {
      throw forbidden('Chỉ người có quyền Sửa hoặc Duyệt loại phiếu này mới được thêm đính kèm vào phiếu đã ghi sổ.');
    }
  } else {
    // Nháp / chờ duyệt: chỉ người lập được thêm đính kèm (BR-D7)
    if (actor.id !== doc.created_by) {
      throw ruleViolation('BR-D7_NOT_CREATOR', 'Chỉ người lập chứng từ mới được thêm tệp đính kèm vào phiếu nháp hoặc đang chờ duyệt.');
    }
    if (!hasPermission(actor, fn, 'create') && !hasPermission(actor, fn, 'update')) {
      throw forbidden('Bạn không có quyền tải đính kèm lên chứng từ này.');
    }
  }

  if (!file) throw badRequest('Chưa chọn tệp đính kèm.');
  if (file.size > MAX_ATTACHMENT_BYTES) {
    throw badRequest('Tệp vượt quá dung lượng tối đa 5 MB.');
  }

  const ext = path.extname(file.originalname || '').toLowerCase();
  const allowedMimes = ALLOWED_TYPES.get(ext);
  if (!allowedMimes || !allowedMimes.has(file.mimetype)) {
    throw badRequest('Chỉ cho phép đính kèm tệp định dạng PDF, JPG, PNG, XLSX hoặc DOCX.', [
      { field: 'file', message: 'Định dạng tệp không được hỗ trợ.' },
    ]);
  }
  // L2: Kiểm tra chữ ký đầu tệp
  assertFileMagicBytes(ext, file.buffer);

  const dir = documentsUploadDir();
  fs.mkdirSync(dir, { recursive: true });
  const storedFile = `doc-${docId}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
  const fullPath = path.join(dir, storedFile);
  fs.writeFileSync(fullPath, file.buffer);

  let created;
  try {
    db().transaction(() => {
      const id = Number(
        db()
          .prepare(
            `INSERT INTO document_attachments (document_id, original_name, stored_file, mime_type, file_size, uploaded_by)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .run(docId, file.originalname, storedFile, file.mimetype, file.size, actor.id).lastInsertRowid,
      );
      created = mapAttachment(
        db()
          .prepare(
            `SELECT a.*, u.full_name AS uploaded_by_name
             FROM document_attachments a JOIN users u ON u.id = a.uploaded_by WHERE a.id = ?`,
          )
          .get(id),
      );
      writeAudit({
        userId: actor.id,
        action: 'DOC_ATTACHMENT_ADD',
        entity: 'inventory_documents',
        entityId: docId,
        after: { docNo: doc.doc_no, attachmentId: id, fileName: file.originalname, fileSize: file.size },
        ip,
      });
    })();
  } catch (err) {
    fs.rmSync(fullPath, { force: true });
    throw err;
  }
  return created;
}

/** Tải tệp đính kèm (kể cả tệp đã gỡ để phục vụ truy vết ở Lịch sử chứng từ – L4). */
export function getAttachmentDownload(docId, attId, actor) {
  const doc = mustGetDoc(docId);
  const fn = docFn(doc);
  if (!hasPermission(actor, fn, 'view') && !hasPermission(actor, fn, 'approve')) {
    throw forbidden('Bạn không có quyền tải tệp đính kèm của chứng từ này.');
  }
  assertDocWarehouseView(actor, doc);

  const att = db().prepare('SELECT * FROM document_attachments WHERE id = ? AND document_id = ?').get(attId, docId);
  if (!att) throw notFound('Không tìm thấy tệp đính kèm.');

  const dir = path.resolve(documentsUploadDir());
  const fullPath = path.resolve(dir, att.stored_file);
  if (!fullPath.startsWith(dir + path.sep) || !fs.existsSync(fullPath)) {
    throw notFound('Không tìm thấy tệp trên máy chủ.');
  }
  return { fullPath, originalName: att.original_name, mimeType: att.mime_type };
}

/**
 * L4: Gỡ tệp đính kèm trên phiếu nháp / chờ duyệt = đánh dấu đã gỡ (removed_at, removed_by, remove_reason bắt buộc),
 * KHÔNG xóa tệp trên đĩa để bảo toàn bằng chứng truy vết.
 */
export function deleteAttachment(docId, attId, rawReason, actor, ip) {
  const doc = mustGetDoc(docId);
  const fn = docFn(doc);
  assertWarehouseAccess(actor, doc.warehouse_id);

  // Phiếu đã ghi sổ: không được gỡ tệp
  if (doc.status === 'posted') {
    throw ruleViolation('BR07_POSTED_ATTACHMENT_IMMUTABLE', 'Chứng từ đã ghi sổ không được xóa tệp đính kèm.');
  }
  if (doc.status === 'cancelled') {
    throw ruleViolation('DOC_CANCELLED', 'Chứng từ đã hủy không được gỡ tệp đính kèm.');
  }
  // L3: Chỉ người lập được gỡ tệp trên phiếu nháp / chờ duyệt
  if (actor.id !== doc.created_by) {
    throw ruleViolation('BR-D7_NOT_CREATOR', 'Chỉ người lập chứng từ mới được gỡ tệp đính kèm của phiếu nháp hoặc đang chờ duyệt.');
  }
  if (!hasPermission(actor, fn, 'update') && !hasPermission(actor, fn, 'create')) {
    throw forbidden('Bạn không có quyền gỡ tệp đính kèm của chứng từ này.');
  }

  // L4: Bắt buộc lý do gỡ tệp
  const reason = String(rawReason ?? '').trim();
  if (!reason) {
    throw ruleViolation('BR-D2_REASON_REQUIRED', 'Bắt buộc nhập lý do khi gỡ tệp đính kèm.', [
      { field: 'reason', message: 'Bắt buộc nhập lý do gỡ tệp.' },
    ]);
  }

  const att = db()
    .prepare('SELECT * FROM document_attachments WHERE id = ? AND document_id = ? AND removed_at IS NULL')
    .get(attId, docId);
  if (!att) throw notFound('Không tìm thấy tệp đính kèm.');

  db().transaction(() => {
    db()
      .prepare(`UPDATE document_attachments SET removed_at = ${NOW}, removed_by = ?, remove_reason = ? WHERE id = ?`)
      .run(actor.id, reason, attId);
    writeAudit({
      userId: actor.id,
      action: 'DOC_ATTACHMENT_DELETE',
      entity: 'inventory_documents',
      entityId: docId,
      before: { docNo: doc.doc_no, attachmentId: att.id, fileName: att.original_name, fileSize: att.file_size },
      after: { docNo: doc.doc_no, attachmentId: att.id, fileName: att.original_name, removed: true, comment: reason },
      ip,
    });
  })();
}

/** TV6: Tải lại file Excel gốc đã dùng để sinh phiếu số dư đầu kỳ. */
export function getDocImportFile(docId, actor) {
  const doc = mustGetDoc(docId);
  const fn = docFn(doc);
  if (!hasPermission(actor, fn, 'view') && !hasPermission(actor, fn, 'approve')) {
    throw forbidden('Bạn không có quyền xem chứng từ này.');
  }
  assertWarehouseAccess(actor, doc.warehouse_id);
  if (!doc.import_run_id) throw notFound('Chứng từ này không sinh từ nhập Excel.');

  const run = db().prepare('SELECT * FROM import_runs WHERE id = ?').get(doc.import_run_id);
  if (!run) throw notFound('Không tìm thấy lịch sử nhập Excel.');

  const dir = path.resolve(importsUploadDir());
  const fullPath = path.resolve(dir, run.stored_file);
  if (!fullPath.startsWith(dir + path.sep) || !fs.existsSync(fullPath)) {
    throw notFound('Không tìm thấy tệp Excel gốc trên máy chủ.');
  }
  return { fullPath, originalName: run.original_name, mimeType: run.mime_type };
}
