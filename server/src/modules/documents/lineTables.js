import { z } from 'zod';
import { getDb } from '../../db/connection.js';
import { writeAudit } from '../../core/audit.js';
import { ruleViolation } from '../../core/errors/index.js';

const lineTables = {
  NK: ['inventory_document_lines', 'document_id'],
  XK: ['inventory_document_lines', 'document_id'],
  CK: ['inventory_document_lines', 'document_id'],
  LR: ['inventory_document_lines', 'document_id'],
  DK: ['inventory_document_lines', 'document_id'],
  DMH: ['purchase_order_lines', 'order_id'],
  DBH: ['sales_order_lines', 'order_id'],
  HD: ['invoice_lines', 'invoice_id'],
};
const key = z.string().regex(/^c[0-9a-f]{16}$/);
const contentSchema = z.object({
  columns: z.array(z.object({ key, title: z.string().trim().min(1, 'Nhập tên cột.').max(60) })),
  rows: z.array(z.record(key, z.string().trim().max(500))),
});

export function readDocumentLineTable(type, id) {
  if (!Object.hasOwn(lineTables, type) || !id) return null;
  const row = getDb().prepare('SELECT content_json FROM document_line_tables WHERE doc_type = ? AND document_id = ?')
    .get(type, id);
  return row ? JSON.parse(row.content_json) : null;
}

export function attachDocumentLineTable(record, type = record.docType) {
  const lineTable = readDocumentLineTable(type, record.id);
  return lineTable ? { ...record, lineTable } : record;
}

export function lineTableSnapshot(type, id) {
  const [table, link] = lineTables[type];
  return getDb().prepare(`SELECT * FROM ${table} WHERE ${link} = ? ORDER BY line_no`).all(id)
    .map(({ id: _id, ...line }) => line);
}

function normalizeContent(raw, count) {
  const data = contentSchema.parse(raw);
  if (data.rows.length !== count) {
    throw ruleViolation('LINE_TABLE_ROW_COUNT', 'Số dòng dữ liệu cột bổ sung phải khớp số dòng hàng.');
  }
  const keys = new Set(data.columns.map((column) => column.key));
  const labels = new Set(data.columns.map((column) => column.title.normalize('NFC').toLocaleLowerCase('vi')));
  if (keys.size !== data.columns.length || labels.size !== data.columns.length) {
    throw ruleViolation('LINE_TABLE_DUPLICATE_COLUMN', 'Tên hoặc mã cột bổ sung bị trùng.');
  }
  for (const row of data.rows) {
    if (Object.keys(row).some((columnKey) => !keys.has(columnKey))) {
      throw ruleViolation('LINE_TABLE_UNKNOWN_COLUMN', 'Một ô thuộc cột đã bị xóa hoặc không hợp lệ.');
    }
  }
  if (!keys.size) return null;
  return { columns: data.columns,
    rows: data.rows.map((row) => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== ''))) };
}

export function updateDocumentLineTable(type, record, previous, oldLines, raw, actor, ip) {
  if (!Object.hasOwn(lineTables, type)) {
    if (raw !== undefined) throw ruleViolation('LINE_TABLE_UNSUPPORTED', 'Loại chứng từ này không có bảng dòng hàng có thể sửa.');
    return record;
  }
  let next;
  if (raw !== undefined) {
    next = normalizeContent(raw, record.lines.length);
  } else if (previous) {
    if (previous.rows.some((row) => Object.keys(row).length)) {
      if (JSON.stringify(oldLines) !== JSON.stringify(lineTableSnapshot(type, record.id))) {
        throw ruleViolation('LINE_TABLE_RELOAD', 'Mở lại phiếu để lưu dòng hàng cùng các cột bổ sung.');
      }
      next = previous;
    } else {
      next = { columns: previous.columns, rows: record.lines.map(() => ({})) };
    }
  } else {
    return record;
  }

  if (JSON.stringify(previous) !== JSON.stringify(next)) {
    if (next) {
      getDb().prepare(`INSERT INTO document_line_tables (doc_type, document_id, content_json) VALUES (?, ?, ?)
        ON CONFLICT(doc_type, document_id) DO UPDATE SET content_json = excluded.content_json`)
        .run(type, record.id, JSON.stringify(next));
    } else {
      getDb().prepare('DELETE FROM document_line_tables WHERE doc_type = ? AND document_id = ?').run(type, record.id);
    }
    writeAudit({ userId: actor.id, ip, action: 'DOCUMENT_LINE_TABLE_UPDATE', entity: 'document_line_tables',
      entityId: record.id, before: { docType: type, table: previous }, after: { docType: type, table: next } });
  }
  return next ? { ...record, lineTable: next } : record;
}
