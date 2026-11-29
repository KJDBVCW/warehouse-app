import { z } from 'zod';
import { getDb } from '../../db/connection.js';
import { writeAudit } from '../../core/audit.js';
import { calendarDate } from '../../core/calendarDate.js';
import { badRequest, conflict, forbidden, notFound, ruleViolation } from '../../core/errors/index.js';
import { hasPermission, isAdmin } from '../../core/permissions/index.js';
import { assertPeriodOpen } from '../../core/periods.js';
import { assertWarehouseAccess } from '../../core/warehouseScope.js';
import { canViewByType, loadRawRecord, normalizeType } from './references.js';
import { lineTableSnapshot, readDocumentLineTable, updateDocumentLineTable } from './lineTables.js';

const viewTypes = {
  PURCHASE_NK: 'NK', PURCHASE_RETURN_XK: 'XK', SALES_XK: 'XK', SALES_RETURN_NK: 'NK',
};
export const extraFieldType = (screen) => normalizeType(viewTypes[screen] ?? screen);

const definitions = z.object({
  label: z.string().trim().min(1).max(60),
  kind: z.enum(['text', 'number', 'date']),
  hint: z.string().trim().min(1, 'Nhập gợi ý cách điền trường.').max(160),
});
const valuesSchema = z.record(z.string().regex(/^[1-9]\d{0,14}$/), z.unknown());
const number = z.number().finite();
const text = z.string().trim().max(500);
const validators = { text, number, date: calendarDate };
const db = getDb;

export function listFieldDefinitions(type) {
  return db().prepare('SELECT id, label, kind, hint, active FROM document_extra_fields WHERE doc_type = ? ORDER BY id')
    .all(type).map((row) => ({ ...row, active: Boolean(row.active) }));
}

export function configureField(type, raw, activeId, actor, ip) {
  if (!isAdmin(actor)) throw forbidden('Chỉ quản trị viên được cấu hình trường bổ sung.');
  return db().transaction(() => {
    const current = listFieldDefinitions(type);
    const before = activeId ? current.find((field) => field.id === activeId) : null;
    if (activeId && !before) throw notFound('Không tìm thấy trường bổ sung.');
    const active = activeId ? z.object({ active: z.boolean() }).parse(raw).active : true;
    let id = activeId;
    if (id) {
      db().prepare('UPDATE document_extra_fields SET active = ? WHERE id = ?').run(Number(active), id);
    } else {
      const input = definitions.parse(raw);
      const key = input.label.normalize('NFC').toLocaleLowerCase('vi');
      if (db().prepare('SELECT 1 FROM document_extra_fields WHERE doc_type = ? AND label_key = ?').get(type, key)) {
        throw conflict('Tên trường đã được dùng cho loại chứng từ này.', 'EXTRA_FIELD_DUPLICATE');
      }
      id = Number(db().prepare('INSERT INTO document_extra_fields (doc_type, label, label_key, kind, hint) VALUES (?, ?, ?, ?, ?)')
        .run(type, input.label, key, input.kind, input.hint).lastInsertRowid);
    }
    const after = listFieldDefinitions(type).find((field) => field.id === id);
    writeAudit({ userId: actor.id, ip, action: 'DOCUMENT_EXTRA_FIELD_CONFIG', entity: 'document_extra_fields',
      entityId: id, before, after: { ...after, docType: type } });
    return after;
  })();
}

export function documentFieldValues(type, ids) {
  const result = Object.create(null);
  const read = db().prepare('SELECT field_id, value_json FROM document_extra_values WHERE doc_type = ? AND document_id = ?');
  for (const id of ids) {
    const rows = read.all(type, id);
    if (rows.length) result[id] = Object.fromEntries(rows.map((row) => [row.field_id, JSON.parse(row.value_json)]));
  }
  return result;
}

export function readableDocumentFieldValues(type, ids, actor) {
  const visible = ids.filter((id) => {
    const row = loadRawRecord(type, id);
    return row && canViewByType(actor, type, row);
  });
  return documentFieldValues(type, visible);
}

function writeValues(type, id, raw, actor, ip) {
  const changes = Object.entries(valuesSchema.parse(raw));
  if (!changes.length) return;
  const fields = new Map(listFieldDefinitions(type).map((field) => [String(field.id), field]));
  const before = documentFieldValues(type, [id])[id] ?? {};
  const after = { ...before };
  for (const [fieldId, input] of changes) {
    const field = fields.get(fieldId);
    if (!field?.active) throw badRequest('Trường bổ sung không tồn tại hoặc đã ngừng sử dụng.');
    if (input === null || input === '') {
      delete after[fieldId];
    } else {
      const parsed = validators[field.kind].safeParse(input);
      if (!parsed.success) throw badRequest(`Giá trị của trường “${field.label}” không đúng kiểu hoặc vượt giới hạn.`);
      if (parsed.data === '') delete after[fieldId];
      else after[fieldId] = parsed.data;
    }
  }
  if (JSON.stringify(after) === JSON.stringify(before)) return;
  const remove = db().prepare('DELETE FROM document_extra_values WHERE doc_type = ? AND document_id = ? AND field_id = ?');
  const upsert = db().prepare(`INSERT INTO document_extra_values (doc_type, document_id, field_id, value_json) VALUES (?, ?, ?, ?)
    ON CONFLICT(doc_type, document_id, field_id) DO UPDATE SET value_json = excluded.value_json`);
  for (const [fieldId] of changes) {
    if (Object.hasOwn(after, fieldId)) upsert.run(type, id, Number(fieldId), JSON.stringify(after[fieldId]));
    else remove.run(type, id, Number(fieldId));
  }
  writeAudit({ userId: actor.id, ip, action: 'DOCUMENT_EXTRA_VALUES_UPDATE', entity: 'document_extra_values',
    entityId: id, before: { docType: type, fields: before }, after: { docType: type, fields: after } });
}

export function saveDocumentWithFields(req, type, save) {
  const data = req.body?.extraFields;
  const lineTable = req.body?.lineTable;
  const inputType = type ?? req.body?.docType;
  const previous = readDocumentLineTable(inputType, Number(req.params.id));
  if (data === undefined && lineTable === undefined && !previous) return save();
  return db().transaction(() => {
    const oldLines = previous && lineTable === undefined ? lineTableSnapshot(inputType, Number(req.params.id)) : null;
    const record = save();
    const docType = type ?? record.docType;
    if (data !== undefined) writeValues(docType, record.id, data, req.user, req.ip);
    return updateDocumentLineTable(docType, record, previous, oldLines, lineTable, req.user, req.ip);
  })();
}

export function saveDiscrepancyFields(id, data, actor, ip) {
  if (!hasPermission(actor, 'INV_TRANSFER', 'update')) throw forbidden('Bạn không có quyền sửa biên bản.');
  return db().transaction(() => {
    const current = loadRawRecord('BBCL', id);
    if (!current) throw notFound('Không tìm thấy biên bản.');
    assertWarehouseAccess(actor, current.from_warehouse_id);
    if (!['pending', 'in_progress'].includes(current.status)) throw ruleViolation('EXTRA_FIELDS_LOCKED', 'Biên bản đã kết thúc.');
    const transfer = loadRawRecord('CK', current.document_id);
    assertPeriodOpen(transfer.posting_date);
    writeValues('BBCL', id, data, actor, ip);
    return documentFieldValues('BBCL', [id])[id] ?? {};
  })();
}
