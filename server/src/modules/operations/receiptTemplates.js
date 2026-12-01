import { getDb } from '../../db/connection.js';
import { writeAudit } from '../../core/audit.js';
import { conflict, forbidden, notFound, ruleViolation } from '../../core/errors/index.js';
import { isAdmin } from '../../core/permissions/index.js';

const mapTemplate = (row, actor) => ({ id: row.id, name: row.name, columns: JSON.parse(row.columns_json),
  layout: row.layout_json ? JSON.parse(row.layout_json) : null,
  shared: !!row.is_shared, canManage: row.user_id === actor.id && (!row.is_shared || isAdmin(actor)),
  version: row.version, archived: !!row.archived });
const normalize = (text) => text.normalize('NFC').toLocaleLowerCase('vi');
const inventoryFields = ['item', 'unit', 'qty', 'lot', 'bin', 'cost', 'amount'];
const commercialFields = ['item', 'unit', 'qty', 'cost', 'vat', 'amount', 'taxAmount', 'progress'];
const standardFields = {
  NK: inventoryFields, XK: inventoryFields, CK: inventoryFields, LR: inventoryFields, DK: inventoryFields,
  HD: commercialFields.filter((field) => field !== 'progress'), DMH: commercialFields, DBH: commercialFields,
  LSX: ['itemCode', 'itemName', 'baseUnitCode', 'bomBaseQty', 'issuedQty', 'returnedQty', 'netUsedQty', 'varianceQty'],
  KK: ['binCode', 'item', 'lotNo', 'baseUnitCode', 'bookQty', 'countedQty', 'diffQty', 'diffValue', 'reason', 'resolution'],
};
const totals = new Set(['amount', 'taxAmount']);

export function listReceiptTemplates(actor, docType) {
  return getDb().prepare('SELECT * FROM receipt_form_templates WHERE doc_type=? AND (user_id=? OR is_shared=1) AND archived=0 ORDER BY name,id')
    .all(docType, actor.id).map((row) => mapTemplate(row, actor));
}

export function saveReceiptTemplate(id, input, actor, ip, docType) {
  const db = getDb();
  return db.transaction(() => {
    const current = id && db.prepare('SELECT * FROM receipt_form_templates WHERE id=? AND user_id=? AND doc_type=? AND archived=0').get(id, actor.id, docType);
    if (id && !current) throw notFound('Không tìm thấy mẫu chứng từ.');
    if (current && current.version !== input.version) throw conflict('Mẫu đã thay đổi. Tải lại danh sách mẫu.');
    if ((current?.is_shared || input.shared) && !isAdmin(actor)) throw forbidden('Chỉ quản trị hệ thống được quản lý mẫu dùng chung.');
    if (!input.archived && (new Set(input.columns.map(normalize)).size !== input.columns.length ||
        db.prepare('SELECT id,name FROM receipt_form_templates WHERE user_id=? AND doc_type=? AND archived=0').all(actor.id, docType)
          .some((row) => row.id !== id && normalize(row.name) === normalize(input.name)))) {
      throw ruleViolation('RECEIPT_TEMPLATE_DUPLICATE', 'Tên mẫu và tên các cột phải phân biệt.');
    }
    if (!input.archived && ['LSX', 'KK'].includes(docType) && input.columns.length) {
      throw ruleViolation('RECEIPT_TEMPLATE_LAYOUT', 'Mẫu này chỉ tùy chỉnh các cột nghiệp vụ có sẵn.');
    }
    if (input.layout) {
      const { lines, info } = input.layout;
      const standard = lines.filter((column) => column.source === 'standard');
      const custom = lines.filter((column) => column.source === 'custom');
      if (new Set(standard.map((column) => column.field)).size !== standard.length ||
          standard.some((column) => !standardFields[docType].includes(column.field) || !column.visible ||
            (column.readOnly && !totals.has(column.field)) || (column.pinned && totals.has(column.field))) ||
          custom.length !== input.columns.length ||
          custom.some((column, index) => column.field !== input.columns[index] || !column.kind) ||
          new Set(info.map((field) => field.fieldId)).size !== info.length) {
        throw ruleViolation('RECEIPT_TEMPLATE_LAYOUT', 'Cấu hình cột hoặc trường bổ sung không hợp lệ.');
      }
    }
    let rowId = id;
    if (!id) {
      rowId = db.prepare('INSERT INTO receipt_form_templates (user_id,name,columns_json,layout_json,is_shared,doc_type) VALUES (?,?,?,?,?,?)')
        .run(actor.id, input.name, JSON.stringify(input.columns), input.layout ? JSON.stringify(input.layout) : null, Number(!!input.shared), docType).lastInsertRowid;
    } else if (input.archived) {
      db.prepare('UPDATE receipt_form_templates SET archived=1,version=version+1 WHERE id=?').run(id);
    } else {
      const layout = input.layout ? JSON.stringify(input.layout)
        : JSON.stringify(input.columns) === current.columns_json ? current.layout_json : null;
      db.prepare('UPDATE receipt_form_templates SET name=?,columns_json=?,layout_json=?,is_shared=?,version=version+1 WHERE id=?')
        .run(input.name, JSON.stringify(input.columns), layout, Number(input.shared ?? !!current.is_shared), id);
    }
    const result = mapTemplate(db.prepare('SELECT * FROM receipt_form_templates WHERE id=?').get(rowId), actor);
    writeAudit({ userId: actor.id, action: 'RECEIPT_TEMPLATE_SAVE', entity: 'receipt_form_templates',
      entityId: rowId, before: current ? mapTemplate(current, actor) : null, after: result, ip });
    return result;
  })();
}
