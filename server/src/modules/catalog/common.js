import { getDb } from '../../db/connection.js';
import { conflict, notFound, ruleViolation } from '../../core/errors/index.js';
import { writeAudit } from '../../core/audit.js';

export const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
export const tx = (fn) => getDb().transaction(fn)();
export const db = () => getDb();

/** Báo 409 nếu mã đã tồn tại (trong phạm vi `scope` nếu có). */
export function assertUniqueCode(table, code, { exceptId = 0, scopeCol, scopeVal, label = 'Mã' } = {}) {
  const scope = scopeCol ? ` AND ${scopeCol} = ?` : '';
  const params = scopeCol ? [code, exceptId, scopeVal] : [code, exceptId];
  const exists = db().prepare(`SELECT 1 FROM ${table} WHERE code = ? AND id <> ?${scope}`).get(...params);
  if (exists) throw conflict(`${label} "${code}" đã tồn tại.`, 'CODE_TAKEN');
}

export function mustGet(table, id, label) {
  const row = db().prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
  if (!row) throw notFound(`Không tìm thấy ${label}.`);
  return row;
}

/** Tham chiếu tới danh mục khác: phải tồn tại và đang dùng. */
export function mustBeActiveRef(table, id, label, field) {
  if (id === null || id === undefined) return null;
  const row = db().prepare(`SELECT id, status FROM ${table} WHERE id = ?`).get(id);
  if (!row) throw ruleViolation('INVALID_REF', `${label} không tồn tại.`, [{ field, message: `${label} không tồn tại.` }]);
  if (row.status !== 'active') {
    throw ruleViolation('INACTIVE_REF', `${label} đã ngừng theo dõi.`, [{ field, message: `${label} đã ngừng theo dõi.` }]);
  }
  return row;
}

/** Ngừng theo dõi / dùng lại (BR11: không xóa danh mục). */
export function setStatus(table, id, status, actor, ip, label) {
  const before = mustGet(table, id, label);
  db().prepare(`UPDATE ${table} SET status = ?, updated_at = ${NOW}, updated_by = ? WHERE id = ?`).run(status, actor.id, id);
  writeAudit({
    userId: actor.id,
    action: status === 'inactive' ? 'CATALOG_DEACTIVATE' : 'CATALOG_ACTIVATE',
    entity: table,
    entityId: id,
    before: { status: before.status },
    after: { status },
    ip,
  });
}

export function audit(actor, ip, action, entity, entityId, before, after) {
  writeAudit({ userId: actor.id, action, entity, entityId, before, after, ip });
}

/** Điều kiện tìm kiếm chung theo mã / tên. */
export function searchWhere({ q, status }, alias = '') {
  const a = alias ? `${alias}.` : '';
  const where = [];
  const params = [];
  if (q) {
    where.push(`(${a}code LIKE ? OR ${a}name LIKE ?)`);
    params.push(`%${q}%`, `%${q}%`);
  }
  if (status) {
    where.push(`${a}status = ?`);
    params.push(status);
  }
  return { where, params };
}
