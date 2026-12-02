import { getDb } from '../../db/connection.js';
import { forbidden, notFound, ruleViolation } from '../../core/errors/index.js';
import { allowedWarehouseIds, assertWarehouseAccess } from '../../core/warehouseScope.js';
import { writeAudit } from '../../core/audit.js';
import { assertNoDamageHold } from '../operations/damageHold.js';

const select = `SELECT q.lot_id AS lotId, q.status, q.criteria, q.result_note AS resultNote,
  q.evidence_ref AS evidenceRef, q.inspected_at AS inspectedAt, u.full_name AS inspector,
  l.lot_no AS lotNo, l.exp_date AS expDate, l.status AS lotStatus,
  i.code AS itemCode, i.name AS itemName, d.id AS documentId, d.doc_no AS docNo,
  d.warehouse_id AS warehouseId, w.code AS warehouseCode, p.name AS supplierName,
  d.created_by AS receiptCreator, d.posted_by AS receiptPoster, d.status AS documentStatus
  FROM incoming_quality_checks q JOIN lots l ON l.id = q.lot_id
  JOIN items i ON i.id = l.item_id JOIN inventory_documents d ON d.id = q.document_id
  JOIN warehouses w ON w.id = d.warehouse_id LEFT JOIN partners p ON p.id = d.partner_id
  LEFT JOIN users u ON u.id = q.inspected_by`;

const db = () => getDb();
const read = (id) => db().prepare(`${select} WHERE q.lot_id = ?`).get(id);

export function listIncomingChecks({ status, q }, { limit, offset }, actor) {
  const allowed = allowedWarehouseIds(actor);
  if (allowed?.length === 0) return { rows: [], total: 0 };
  const where = [];
  const params = [];
  if (allowed) {
    where.push(`d.warehouse_id IN (${allowed.map(() => '?').join(',')})`);
    params.push(...allowed);
  }
  if (status) {
    where.push('q.status = ?');
    params.push(status);
  }
  if (q) {
    where.push('(l.lot_no LIKE ? OR i.code LIKE ? OR d.doc_no LIKE ?)');
    params.push(...Array(3).fill(`%${q}%`));
  }
  const filtered = where.length ? `${select} WHERE ${where.join(' AND ')}` : select;
  const total = db().prepare(`SELECT COUNT(*) FROM (${filtered})`).pluck().get(...params);
  const rows = db().prepare(`${filtered} ORDER BY d.posting_date DESC, q.lot_id DESC LIMIT ? OFFSET ?`).all(...params, limit, offset);
  return { rows, total };
}

/** Roll up QC results using only posted receipts and warehouse-scoped data. */
export function listSupplierQualityPerformance({ from, to, warehouseId }, actor) {
  const allowed = allowedWarehouseIds(actor);
  if (warehouseId) assertWarehouseAccess(actor, warehouseId);
  if (allowed?.length === 0) return [];
  const where = ["d.status = 'posted'", 'd.partner_id IS NOT NULL'];
  const params = [];
  if (allowed) {
    where.push(`d.warehouse_id IN (${allowed.map(() => '?').join(',')})`);
    params.push(...allowed);
  }
  if (warehouseId) {
    where.push('d.warehouse_id = ?');
    params.push(warehouseId);
  }
  if (from) {
    where.push('date(d.posting_date) >= date(?)');
    params.push(from);
  }
  if (to) {
    where.push('date(d.posting_date) <= date(?)');
    params.push(to);
  }
  return db().prepare(`
    SELECT p.id AS supplierId, p.code AS supplierCode, p.name AS supplierName,
      strftime('%Y-%m', d.posting_date) AS month,
      COUNT(*) AS checkedLots,
      SUM(CASE WHEN q.status = 'passed' THEN 1 ELSE 0 END) AS passedLots,
      SUM(CASE WHEN q.status = 'failed' THEN 1 ELSE 0 END) AS failedLots,
      SUM(CASE WHEN q.status = 'pending' THEN 1 ELSE 0 END) AS pendingLots
    FROM incoming_quality_checks q
    JOIN inventory_documents d ON d.id = q.document_id
    JOIN partners p ON p.id = d.partner_id
    WHERE ${where.join(' AND ')}
    GROUP BY p.id, strftime('%Y-%m', d.posting_date)
    ORDER BY month DESC, p.code ASC
  `).all(...params).map((row) => ({
    ...row,
    checkedLots: Number(row.checkedLots),
    passedLots: Number(row.passedLots),
    failedLots: Number(row.failedLots),
    pendingLots: Number(row.pendingLots),
    decidedLots: Number(row.passedLots + row.failedLots),
    failedRate: row.passedLots + row.failedLots > 0
      ? Math.round((row.failedLots / (row.passedLots + row.failedLots)) * 10000) / 100
      : null,
  }));
}

export function recordIncomingCheck(id, { status, criteria, resultNote, evidenceRef }, actor, ip) {
  return db().transaction(() => {
    const before = read(id);
    if (!before) throw notFound('Không tìm thấy hồ sơ kiểm tra chất lượng.');
    assertWarehouseAccess(actor, before.warehouseId);
    if (actor.id === before.receiptCreator || actor.id === before.receiptPoster) {
      throw forbidden('Người kiểm tra chất lượng phải khác người lập và người ghi sổ phiếu nhập.');
    }
    if (before.status !== 'pending' || before.documentStatus !== 'posted' || before.lotStatus !== 'quarantine') {
      throw ruleViolation('QC_NOT_PENDING', 'Hồ sơ không còn ở trạng thái chờ kiểm tra.');
    }
    const today = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
    if (status === 'passed' && before.expDate && before.expDate < today) {
      throw ruleViolation('QC_LOT_EXPIRED', 'Lô đã hết hạn, không thể mở cho sử dụng.');
    }
    if (status === 'passed') assertNoDamageHold(id);
    db().prepare(`UPDATE incoming_quality_checks SET status = ?, criteria = ?, result_note = ?, evidence_ref = ?,
      inspected_by = ?, inspected_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE lot_id = ?`)
      .run(status, criteria, resultNote, evidenceRef || null, actor.id, id);
    if (status === 'passed') {
      db().prepare(`UPDATE lots SET status = 'available', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), updated_by = ? WHERE id = ?`)
        .run(actor.id, id);
    }
    const after = read(id);
    writeAudit({ userId: actor.id, ip, action: 'INCOMING_QUALITY_RESULT', entity: 'lots', entityId: id, before, after });
    return after;
  })();
}
