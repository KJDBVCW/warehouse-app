import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { getDb } from '../db/connection.js';
import { badRequest, forbidden, notFound, ruleViolation } from './errors/index.js';
import { writeAudit } from './audit.js';
import { assertPeriodOpen } from './periods.js';
import { hasPermission } from './permissions/index.js';
import { MAX_ATTACHMENT_BYTES, uploadRootDir } from '../modules/inventory/attachments.js';

/**
 * Đính kèm dùng chung cho đơn mua (purchase_orders), đơn bán (sales_orders) và hóa đơn (invoices).
 * Áp dụng đầy đủ L1 (cách ly thư mục test), L2 (kiểm tra magic bytes), L3 (quyền theo trạng thái),
 * L4 (gỡ mềm bắt buộc lý do, giữ tệp trên đĩa để truy vết trong Lịch sử chứng từ).
 */

const db = () => getDb();
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

const ALLOWED_TYPES = new Map([
  ['.pdf', new Set(['application/pdf'])],
  ['.jpg', new Set(['image/jpeg', 'image/pjpeg'])],
  ['.jpeg', new Set(['image/jpeg', 'image/pjpeg'])],
  ['.png', new Set(['image/png'])],
  ['.xlsx', new Set(['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/octet-stream'])],
  ['.docx', new Set(['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/octet-stream'])],
]);

const FILE_SIGNATURES = new Map([
  ['.pdf', Buffer.from([0x25, 0x50, 0x44, 0x46])],
  ['.png', Buffer.from([0x89, 0x50, 0x4e, 0x47])],
  ['.jpg', Buffer.from([0xff, 0xd8, 0xff])],
  ['.jpeg', Buffer.from([0xff, 0xd8, 0xff])],
  ['.xlsx', Buffer.from([0x50, 0x4b, 0x03, 0x04])],
  ['.docx', Buffer.from([0x50, 0x4b, 0x03, 0x04])],
]);

const ENTITY_META = {
  purchase_orders: { fn: 'PURCHASE_ORDER', label: 'Đơn mua hàng', lockedStatuses: new Set(['approved']), docNoCol: 'doc_no' },
  sales_orders: { fn: 'SALES_ORDER', label: 'Đơn bán hàng', lockedStatuses: new Set(['approved']), docNoCol: 'doc_no' },
  invoices: { fn: 'INVOICE', label: 'Hóa đơn', lockedStatuses: new Set([]), docNoCol: 'invoice_no' },
};

function attachmentsDir(entityType) {
  return path.join(uploadRootDir(), entityType);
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

function mustGetEntity(entityType, entityId) {
  const meta = ENTITY_META[entityType];
  if (!meta) throw badRequest('Loại chứng từ đính kèm không hợp lệ.');
  const row = db().prepare(`SELECT * FROM ${entityType} WHERE id = ?`).get(entityId);
  if (!row) throw notFound(`Không tìm thấy ${meta.label.toLowerCase()}.`);
  return { row, meta };
}

const mapAttachment = (r) => ({
  id: r.id,
  entityType: r.entity_type,
  entityId: r.entity_id,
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

export function listEntityAttachmentsForDoc(entityType, entityId) {
  return db()
    .prepare(
      `SELECT a.*, u.full_name AS uploaded_by_name
       FROM entity_attachments a
       JOIN users u ON u.id = a.uploaded_by
       WHERE a.entity_type = ? AND a.entity_id = ? AND a.removed_at IS NULL
       ORDER BY a.id ASC`,
    )
    .all(entityType, entityId)
    .map(mapAttachment);
}

export function listRemovedEntityAttachmentsForDoc(entityType, entityId) {
  return db()
    .prepare(
      `SELECT a.*, uu.full_name AS uploaded_by_name, ru.full_name AS removed_by_name
       FROM entity_attachments a
       JOIN users uu ON uu.id = a.uploaded_by
       LEFT JOIN users ru ON ru.id = a.removed_by
       WHERE a.entity_type = ? AND a.entity_id = ? AND a.removed_at IS NOT NULL
       ORDER BY a.removed_at ASC, a.id ASC`,
    )
    .all(entityType, entityId)
    .map(mapAttachment);
}

export function listEntityAttachments(entityType, entityId, actor) {
  const { meta } = mustGetEntity(entityType, entityId);
  if (!hasPermission(actor, meta.fn, 'view') && !hasPermission(actor, meta.fn, 'approve')) {
    throw forbidden(`Bạn không có quyền xem ${meta.label.toLowerCase()}.`);
  }
  return listEntityAttachmentsForDoc(entityType, entityId);
}

export function addEntityAttachment(entityType, entityId, file, actor, ip) {
  const { row, meta } = mustGetEntity(entityType, entityId);
  if (row.status === 'cancelled') {
    throw ruleViolation('DOC_CANCELLED', `${meta.label} đã hủy không thể thêm tệp đính kèm.`);
  }
  if (entityType === 'invoices') {
    assertPeriodOpen(row.invoice_date);
    if (row.posting_date !== row.invoice_date) assertPeriodOpen(row.posting_date);
  }
  if (meta.lockedStatuses.has(row.status)) {
    if (!hasPermission(actor, meta.fn, 'update') && !hasPermission(actor, meta.fn, 'approve')) {
      throw forbidden(`Chỉ người có quyền Sửa hoặc Duyệt mới được thêm đính kèm vào ${meta.label.toLowerCase()} đã duyệt.`);
    }
  } else {
    if (actor.id !== row.created_by) {
      throw ruleViolation('BR-D7_NOT_CREATOR', `Chỉ người lập mới được thêm tệp đính kèm vào ${meta.label.toLowerCase()} này.`);
    }
    if (!hasPermission(actor, meta.fn, 'create') && !hasPermission(actor, meta.fn, 'update')) {
      throw forbidden(`Bạn không có quyền tải đính kèm lên ${meta.label.toLowerCase()}.`);
    }
  }

  if (!file) throw badRequest('Chưa chọn tệp đính kèm.');
  if (file.size > MAX_ATTACHMENT_BYTES) throw badRequest('Tệp vượt quá dung lượng tối đa 5 MB.');

  const ext = path.extname(file.originalname || '').toLowerCase();
  const allowedMimes = ALLOWED_TYPES.get(ext);
  if (!allowedMimes || !allowedMimes.has(file.mimetype)) {
    throw badRequest('Chỉ cho phép đính kèm tệp định dạng PDF, JPG, PNG, XLSX hoặc DOCX.', [
      { field: 'file', message: 'Định dạng tệp không được hỗ trợ.' },
    ]);
  }
  assertFileMagicBytes(ext, file.buffer);

  const dir = attachmentsDir(entityType);
  fs.mkdirSync(dir, { recursive: true });
  const storedFile = `${entityType}-${entityId}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
  const fullPath = path.join(dir, storedFile);
  fs.writeFileSync(fullPath, file.buffer);

  const refNo = entityType === 'invoices' ? `${row.serial_no}/${row.invoice_no}` : row[meta.docNoCol];
  let created;
  try {
    db().transaction(() => {
      const id = Number(
        db()
          .prepare(
            `INSERT INTO entity_attachments (entity_type, entity_id, original_name, stored_file, mime_type, file_size, uploaded_by)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(entityType, entityId, file.originalname, storedFile, file.mimetype, file.size, actor.id).lastInsertRowid,
      );
      created = mapAttachment(
        db()
          .prepare(
            `SELECT a.*, u.full_name AS uploaded_by_name
             FROM entity_attachments a JOIN users u ON u.id = a.uploaded_by WHERE a.id = ?`,
          )
          .get(id),
      );
      writeAudit({
        userId: actor.id,
        action: 'DOC_ATTACHMENT_ADD',
        entity: entityType,
        entityId,
        after: { docNo: refNo, attachmentId: id, fileName: file.originalname, fileSize: file.size },
        ip,
      });
    })();
  } catch (err) {
    fs.rmSync(fullPath, { force: true });
    throw err;
  }
  return created;
}

export function getEntityAttachmentDownload(entityType, entityId, attId, actor) {
  const { meta } = mustGetEntity(entityType, entityId);
  if (!hasPermission(actor, meta.fn, 'view') && !hasPermission(actor, meta.fn, 'approve')) {
    throw forbidden(`Bạn không có quyền tải tệp đính kèm của ${meta.label.toLowerCase()}.`);
  }
  const att = db()
    .prepare('SELECT * FROM entity_attachments WHERE id = ? AND entity_type = ? AND entity_id = ?')
    .get(attId, entityType, entityId);
  if (!att) throw notFound('Không tìm thấy tệp đính kèm.');

  const dir = path.resolve(attachmentsDir(entityType));
  const fullPath = path.resolve(dir, att.stored_file);
  if (!fullPath.startsWith(dir + path.sep) || !fs.existsSync(fullPath)) {
    throw notFound('Không tìm thấy tệp trên máy chủ.');
  }
  return { fullPath, originalName: att.original_name, mimeType: att.mime_type };
}

export function deleteEntityAttachment(entityType, entityId, attId, rawReason, actor, ip) {
  const { row, meta } = mustGetEntity(entityType, entityId);
  if (meta.lockedStatuses.has(row.status)) {
    throw ruleViolation('BR07_POSTED_ATTACHMENT_IMMUTABLE', `${meta.label} đã duyệt không được gỡ tệp đính kèm.`);
  }
  if (row.status === 'cancelled') {
    throw ruleViolation('DOC_CANCELLED', `${meta.label} đã hủy không được gỡ tệp đính kèm.`);
  }
  if (entityType === 'invoices') {
    assertPeriodOpen(row.invoice_date);
    if (row.posting_date !== row.invoice_date) assertPeriodOpen(row.posting_date);
  }
  if (actor.id !== row.created_by) {
    throw ruleViolation('BR-D7_NOT_CREATOR', `Chỉ người lập mới được gỡ tệp đính kèm của ${meta.label.toLowerCase()} này.`);
  }
  if (!hasPermission(actor, meta.fn, 'update') && !hasPermission(actor, meta.fn, 'create')) {
    throw forbidden(`Bạn không có quyền gỡ tệp đính kèm của ${meta.label.toLowerCase()}.`);
  }

  const reason = String(rawReason ?? '').trim();
  if (!reason) {
    throw ruleViolation('BR-D2_REASON_REQUIRED', 'Bắt buộc nhập lý do khi gỡ tệp đính kèm.', [
      { field: 'reason', message: 'Bắt buộc nhập lý do gỡ tệp.' },
    ]);
  }

  const att = db()
    .prepare('SELECT * FROM entity_attachments WHERE id = ? AND entity_type = ? AND entity_id = ? AND removed_at IS NULL')
    .get(attId, entityType, entityId);
  if (!att) throw notFound('Không tìm thấy tệp đính kèm.');

  const refNo = entityType === 'invoices' ? `${row.serial_no}/${row.invoice_no}` : row[meta.docNoCol];
  db().transaction(() => {
    db()
      .prepare(`UPDATE entity_attachments SET removed_at = ${NOW}, removed_by = ?, remove_reason = ? WHERE id = ?`)
      .run(actor.id, reason, attId);
    writeAudit({
      userId: actor.id,
      action: 'DOC_ATTACHMENT_DELETE',
      entity: entityType,
      entityId,
      before: { docNo: refNo, attachmentId: att.id, fileName: att.original_name, fileSize: att.file_size },
      after: { docNo: refNo, attachmentId: att.id, fileName: att.original_name, removed: true, comment: reason },
      ip,
    });
  })();
}

export { MAX_ATTACHMENT_BYTES };
