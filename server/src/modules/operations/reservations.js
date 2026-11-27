import { getDb } from '../../db/connection.js';
import { writeAudit } from '../../core/audit.js';
import { conflict, forbidden, notFound, ruleViolation } from '../../core/errors/index.js';
import { hasPermission } from '../../core/permissions/index.js';
import { assertWarehouseAccess } from '../../core/warehouseScope.js';
import { fromMilli, toMilli } from '../../core/qty.js';
import { activeReservations, localDay, reservationSelect } from '../../core/reservations.js';
import { assertIssueStockAvailable } from '../../core/posting/index.js';

const db = () => getDb();
const select = `SELECT r.*, w.code AS warehouseCode, b.code AS binCode, i.code AS itemCode, l.lot_no AS lotNo,
  COALESCE(so.doc_no, po.doc_no) AS sourceNo
  FROM (${reservationSelect}) r JOIN warehouses w ON w.id = r.warehouse_id JOIN bins b ON b.id = r.bin_id
  JOIN items i ON i.id = r.item_id LEFT JOIN lots l ON l.id = r.lot_id
  LEFT JOIN sales_orders so ON r.source_type = 'DBH' AND so.id = r.source_id
  LEFT JOIN production_orders po ON r.source_type = 'LSX' AND po.id = r.source_id`;
const read = (id) => db().prepare(`${select} WHERE r.id = ?`).get(id);
const map = (row) => ({
  id: row.id, warehouseId: row.warehouse_id, warehouseCode: row.warehouseCode, binCode: row.binCode,
  itemCode: row.itemCode, lotNo: row.lotNo, sourceNo: row.sourceNo, sourceType: row.source_type,
  qty: fromMilli(row.qty_milli), remainingQty: fromMilli(row.remaining_milli), expiresOn: row.expires_on,
  status: row.released_at ? 'released' : row.remaining_milli === 0 ? 'used'
    : row.expires_on < localDay() || !row.source_open ? 'inactive' : 'active',
  releaseNote: row.release_note,
});

export function listReservations(warehouseId, { limit, offset }, actor) {
  assertWarehouseAccess(actor, warehouseId);
  const total = db().prepare('SELECT COUNT(*) FROM stock_reservations WHERE warehouse_id = ?').pluck().get(warehouseId);
  const rows = db().prepare(`${select} WHERE r.warehouse_id = ? ORDER BY r.id DESC LIMIT ? OFFSET ?`).all(warehouseId, limit, offset);
  return { rows: rows.map(map), total };
}

function demandFor(input, itemId, actor) {
  const sale = input.sourceType === 'DBH';
  if (!hasPermission(actor, sale ? 'SALES_ORDER' : 'PRODUCTION_ORDER', 'view')) {
    throw forbidden('Cần quyền xem đơn bán hoặc lệnh sản xuất liên quan.');
  }
  const source = sale
    ? db().prepare("SELECT id FROM sales_orders WHERE doc_no = ? AND status = 'approved' AND delivery_status <> 'delivered'").get(input.sourceNo)
    : db().prepare("SELECT id FROM production_orders WHERE doc_no = ? AND status = 'approved' AND material_warehouse_id = ?")
      .get(input.sourceNo, input.warehouseId);
  if (!source) throw ruleViolation('RESERVATION_SOURCE', 'Chọn đơn bán hoặc lệnh sản xuất đã duyệt, còn nhu cầu.');
  const remaining = sale
    ? db().prepare('SELECT SUM(MAX(0,base_qty_milli-delivered_base_qty_milli)) FROM sales_order_lines WHERE order_id = ? AND item_id = ?')
      .pluck().get(source.id, itemId)
    : db().prepare('SELECT SUM(MAX(0,bom_qty_milli-issued_qty_milli+returned_qty_milli)) FROM production_order_materials WHERE order_id = ? AND item_id = ?')
      .pluck().get(source.id, itemId);
  return { id: source.id, remaining: remaining ?? 0 };
}

export function reserveStock(input, actor, ip) {
  return db().transaction(() => {
    assertWarehouseAccess(actor, input.warehouseId);
    if (input.expiresOn < localDay()) throw ruleViolation('RESERVATION_DATE', 'Hạn giữ hàng phải từ hôm nay trở đi.');
    const stock = db().prepare(`SELECT s.*, i.code AS itemCode, b.code AS binCode, l.lot_no AS lotNo
      FROM stock_balances s JOIN items i ON i.id = s.item_id JOIN bins b ON b.id = s.bin_id JOIN warehouses w ON w.id = s.warehouse_id
      LEFT JOIN lots l ON l.id = s.lot_id
      WHERE s.id = ? AND s.warehouse_id = ? AND s.qty_milli > 0 AND b.status = 'active' AND w.status = 'active'
        AND i.status = 'active' AND (s.lot_id IS NULL OR (l.status = 'available' AND (l.exp_date IS NULL OR l.exp_date >= ?)))`)
      .get(input.balanceId, input.warehouseId, input.expiresOn);
    if (!stock) throw ruleViolation('RESERVATION_UNAVAILABLE', 'Ô/lô không còn khả dụng đến hạn giữ đã chọn.');
    const demand = demandFor(input, stock.item_id, actor);
    const key = { warehouseId: stock.warehouse_id, binId: stock.bin_id, itemId: stock.item_id, lotId: stock.lot_id };
    if (db().prepare(`SELECT 1 FROM stock_reservations WHERE warehouse_id = ? AND bin_id = ? AND item_id = ? AND lot_id IS ?
      AND source_type = ? AND source_id = ? AND released_at IS NULL AND expires_on >= ?`)
      .get(key.warehouseId, key.binId, key.itemId, key.lotId, input.sourceType, demand.id, localDay())) {
      throw conflict('Đã có lượt giữ cho cùng nhu cầu tại ô/lô này. Hãy giải phóng lượt cũ để tạo lại.', 'RESERVATION_EXISTS');
    }
    const qty = toMilli(input.qty);
    const reserved = activeReservations({ itemId: key.itemId, sourceType: input.sourceType, sourceId: demand.id })
      .reduce((sum, row) => sum + row.remaining_milli, 0);
    if (qty + reserved > demand.remaining) throw ruleViolation('RESERVATION_DEMAND', 'Số giữ vượt nhu cầu còn lại sau khi trừ các lượt giữ trước.');
    assertIssueStockAvailable(key.warehouseId, localDay(), [{ ...key, baseQtyMilli: qty, itemCode: stock.itemCode, binCode: stock.binCode, lotNo: stock.lotNo }]);
    const baseline = db().prepare("SELECT COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'stock_ledger'), 0)").pluck().get();
    const inserted = db().prepare(`INSERT INTO stock_reservations
      (warehouse_id, bin_id, item_id, lot_id, source_type, source_id, qty_milli, expires_on, baseline_ledger_id, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(key.warehouseId, key.binId, key.itemId, key.lotId,
      input.sourceType, demand.id, qty, input.expiresOn, baseline, actor.id);
    const after = map(read(Number(inserted.lastInsertRowid)));
    writeAudit({ action: 'STOCK_RESERVE', entity: 'stock_reservations', entityId: after.id, userId: actor.id, ip, after });
    return after;
  })();
}

export function releaseStock(id, note, actor, ip) {
  return db().transaction(() => {
    const row = read(id);
    if (!row) throw notFound('Không tìm thấy lượt giữ hàng.');
    assertWarehouseAccess(actor, row.warehouse_id);
    if (row.released_at) throw conflict('Lượt giữ hàng đã được giải phóng.');
    db().prepare(`UPDATE stock_reservations SET released_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), released_by = ?, release_note = ? WHERE id = ?`)
      .run(actor.id, note, id);
    const after = map(read(id));
    writeAudit({ action: 'STOCK_RESERVATION_RELEASE', entity: 'stock_reservations', entityId: id, userId: actor.id, ip, before: map(row), after });
    return after;
  })();
}

export function reservationStock(warehouseId, q, actor) {
  assertWarehouseAccess(actor, warehouseId);
  return db().prepare(`SELECT s.id, i.code AS itemCode, b.code AS binCode, l.lot_no AS lotNo, s.qty_milli AS qtyMilli, u.code AS unitCode
    FROM stock_balances s JOIN items i ON i.id = s.item_id JOIN units u ON u.id = i.base_unit_id
    JOIN bins b ON b.id = s.bin_id LEFT JOIN lots l ON l.id = s.lot_id
    WHERE s.warehouse_id = ? AND b.status = 'active' AND i.status = 'active' AND s.qty_milli > 0
      AND (s.lot_id IS NULL OR (l.status = 'available' AND (l.exp_date IS NULL OR l.exp_date >= ?)))
      AND (i.code LIKE ? OR b.code LIKE ? OR l.lot_no LIKE ?)
    ORDER BY i.code, b.code, l.lot_no LIMIT 50`).all(warehouseId, localDay(), ...Array(3).fill(`%${q}%`));
}
