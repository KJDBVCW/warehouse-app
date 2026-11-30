import { getDb } from '../../db/connection.js';
import { writeAudit } from '../../core/audit.js';
import { conflict, notFound, ruleViolation } from '../../core/errors/index.js';

const mapTemplate = (row) => ({ id: row.id, name: row.name, columns: JSON.parse(row.columns_json),
  version: row.version, archived: !!row.archived });
const normalize = (text) => text.normalize('NFC').toLocaleLowerCase('vi');

export function listReceiptTemplates(actor) {
  return getDb().prepare('SELECT * FROM receipt_form_templates WHERE user_id=? AND archived=0 ORDER BY name,id')
    .all(actor.id).map(mapTemplate);
}

export function saveReceiptTemplate(id, input, actor, ip) {
  const db = getDb();
  return db.transaction(() => {
    const current = id && db.prepare('SELECT * FROM receipt_form_templates WHERE id=? AND user_id=? AND archived=0').get(id, actor.id);
    if (id && !current) throw notFound('Không tìm thấy mẫu phiếu nhập.');
    if (current && current.version !== input.version) throw conflict('Mẫu đã thay đổi. Tải lại danh sách mẫu.');
    if (!input.archived && (new Set(input.columns.map(normalize)).size !== input.columns.length ||
        listReceiptTemplates(actor).some((row) => row.id !== id && normalize(row.name) === normalize(input.name)))) {
      throw ruleViolation('RECEIPT_TEMPLATE_DUPLICATE', 'Tên mẫu và tên các cột phải phân biệt.');
    }
    let rowId = id;
    if (!id) {
      rowId = db.prepare('INSERT INTO receipt_form_templates (user_id,name,columns_json) VALUES (?,?,?)')
        .run(actor.id, input.name, JSON.stringify(input.columns)).lastInsertRowid;
    } else if (input.archived) {
      db.prepare('UPDATE receipt_form_templates SET archived=1,version=version+1 WHERE id=?').run(id);
    } else {
      db.prepare('UPDATE receipt_form_templates SET name=?,columns_json=?,version=version+1 WHERE id=?')
        .run(input.name, JSON.stringify(input.columns), id);
    }
    const result = mapTemplate(db.prepare('SELECT * FROM receipt_form_templates WHERE id=?').get(rowId));
    writeAudit({ userId: actor.id, action: 'RECEIPT_TEMPLATE_SAVE', entity: 'receipt_form_templates',
      entityId: rowId, before: current ? mapTemplate(current) : null, after: result, ip });
    return result;
  })();
}
