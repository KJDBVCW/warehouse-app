import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../../config/index.js';
import { getDb } from '../../db/connection.js';
import { badRequest, forbidden, notFound, ruleViolation } from '../../core/errors/index.js';
import { writeAudit } from '../../core/audit.js';
import { assertWarehouseAccess } from '../../core/warehouseScope.js';
import { hasPermission } from '../../core/permissions/index.js';
import { DOC_TYPE_META } from './schema.js';

const db = () => getDb();

export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

const ALLOWED_TYPES = new Map([
  ['.pdf', new Set(['application/pdf'])],
  ['.jpg', new Set(['image/jpeg', 'image/pjpeg'])],
  ['.jpeg', new Set(['image/jpeg', 'image/pjpeg'])],
  ['.png', new Set(['image/png'])],
  ['.xlsx', new Set(['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/octet-stream'])],
  ['.docx', new Set(['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/octet-stream'])],
]);

export function documentsUploadDir() {
  return path.join(config.uploadDir, 'documents');
}

export function importsUploadDir() {
  return path.join(config.uploadDir, 'imports');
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
});

export function listAttachmentsForDoc(docId) {
  return db()
    .prepare(
      `SELECT a.*, u.full_name AS uploaded_by_name
       FROM document_attachments a
       JOIN users u ON u.id = a.uploaded_by
       WHERE a.document_id = ?
       ORDER BY a.id ASC`,
    )
    .all(docId)
    .map(mapAttachment);
}

export function listAttachments(docId, actor) {
  const doc = mustGetDoc(docId);
  const fn = docFn(doc);
  if (!hasPermission(actor, fn, 'view') && !hasPermission(actor, fn, 'approve')) {
    throw forbidden('Bạn không có quyền xem chứng từ này.');
  }
  assertWarehouseAccess(actor, doc.warehouse_id);
  return listAttachmentsForDoc(docId);
}

export function addAttachment(docId, file, actor, ip) {
  const doc = mustGetDoc(docId);
  const fn = docFn(doc);
  if (!hasPermission(actor, fn, 'create') && !hasPermission(actor, fn, 'update')) {
    throw forbidden('Bạn không có quyền tải đính kèm lên chứng từ này.');
  }
  assertWarehouseAccess(actor, doc.warehouse_id);
  if (doc.status === 'cancelled') {
    throw ruleViolation('DOC_CANCELLED', 'Chứng từ đã hủy không thể thêm tệp đính kèm.');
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

export function getAttachmentDownload(docId, attId, actor) {
  const doc = mustGetDoc(docId);
  const fn = docFn(doc);
  if (!hasPermission(actor, fn, 'view') && !hasPermission(actor, fn, 'approve')) {
    throw forbidden('Bạn không có quyền tải tệp đính kèm của chứng từ này.');
  }
  // B8: Kiểm tra quyền kho khi tải tệp đính kèm
  assertWarehouseAccess(actor, doc.warehouse_id);

  const att = db().prepare('SELECT * FROM document_attachments WHERE id = ? AND document_id = ?').get(attId, docId);
  if (!att) throw notFound('Không tìm thấy tệp đính kèm.');

  const dir = path.resolve(documentsUploadDir());
  const fullPath = path.resolve(dir, att.stored_file);
  if (!fullPath.startsWith(dir + path.sep) || !fs.existsSync(fullPath)) {
    throw notFound('Không tìm thấy tệp trên máy chủ.');
  }
  return { fullPath, originalName: att.original_name, mimeType: att.mime_type };
}

export function deleteAttachment(docId, attId, actor, ip) {
  const doc = mustGetDoc(docId);
  const fn = docFn(doc);
  if (!hasPermission(actor, fn, 'update')) {
    throw forbidden('Bạn không có quyền xóa tệp đính kèm của chứng từ này.');
  }
  assertWarehouseAccess(actor, doc.warehouse_id);
  // B8: Phiếu đã ghi sổ chỉ được thêm, không được xóa tệp đính kèm
  if (doc.status === 'posted') {
    throw ruleViolation('BR07_POSTED_ATTACHMENT_IMMUTABLE', 'Chứng từ đã ghi sổ không được xóa tệp đính kèm.');
  }
  if (doc.status === 'cancelled') {
    throw ruleViolation('DOC_CANCELLED', 'Chứng từ đã hủy không được xóa tệp đính kèm.');
  }
  if (actor.id !== doc.created_by) {
    throw ruleViolation('BR-D7_NOT_CREATOR', 'Chỉ người lập chứng từ mới được xóa tệp đính kèm của phiếu nháp.');
  }

  const att = db().prepare('SELECT * FROM document_attachments WHERE id = ? AND document_id = ?').get(attId, docId);
  if (!att) throw notFound('Không tìm thấy tệp đính kèm.');

  db().transaction(() => {
    db().prepare('DELETE FROM document_attachments WHERE id = ?').run(attId);
    writeAudit({
      userId: actor.id,
      action: 'DOC_ATTACHMENT_DELETE',
      entity: 'inventory_documents',
      entityId: docId,
      before: { docNo: doc.doc_no, attachmentId: att.id, fileName: att.original_name, fileSize: att.file_size },
      ip,
    });
  })();

  const fullPath = path.join(documentsUploadDir(), att.stored_file);
  fs.rmSync(fullPath, { force: true });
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
