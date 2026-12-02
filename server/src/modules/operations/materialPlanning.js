import { getDb } from '../../db/connection.js';
import { writeAudit } from '../../core/audit.js';
import { forbidden, ruleViolation } from '../../core/errors/index.js';
import { hasPermission } from '../../core/permissions/index.js';
import { assertWarehouseAccess } from '../../core/warehouseScope.js';
import { fromMilli } from '../../core/qty.js';
import { activeReservations, localDay } from '../../core/reservations.js';
import { createPurchaseOrder } from '../purchasing/service.js';

const db = () => getDb();

export function materialNeeds(warehouseId, needBy, actor) {
  assertWarehouseAccess(actor, warehouseId);
  if (needBy < localDay()) throw ruleViolation('MATERIAL_PLAN_DATE', 'Chọn ngày cần từ hôm nay trở đi.');
  if (!db().prepare("SELECT 1 FROM warehouses WHERE id = ? AND status = 'active'").get(warehouseId)) {
    throw ruleViolation('MATERIAL_PLAN_WAREHOUSE', 'Chọn kho đang hoạt động.');
  }
  const demand = db().prepare(`
    SELECT m.item_id AS itemId, i.code AS itemCode, i.name AS itemName, i.base_unit_id AS unitId, u.code AS unitCode,
      SUM(MAX(0, m.bom_qty_milli - m.issued_qty_milli + m.returned_qty_milli)) AS demand,
      MIN(p.posting_date) AS firstNeed
    FROM production_order_materials m JOIN production_orders p ON p.id = m.order_id
    JOIN items i ON i.id = m.item_id JOIN units u ON u.id = i.base_unit_id
    WHERE p.material_warehouse_id = ? AND p.status = 'approved' AND p.posting_date <= ? AND i.item_type = 'raw' AND i.status = 'active'
      AND m.bom_qty_milli - m.issued_qty_milli + m.returned_qty_milli > 0
    GROUP BY m.item_id ORDER BY firstNeed, i.code`).all(warehouseId, needBy);
  const stock = db().prepare(`
    SELECT COALESCE(SUM(MAX(0, MIN(s.qty_milli, COALESCE((
      SELECT SUM(sl.qty_in_milli-sl.qty_out_milli) FROM stock_ledger sl WHERE sl.warehouse_id=s.warehouse_id
        AND sl.bin_id=s.bin_id AND sl.item_id=s.item_id AND sl.lot_id IS s.lot_id AND sl.posting_date <= ?
    ), 0)))), 0) FROM stock_balances s JOIN bins b ON b.id = s.bin_id LEFT JOIN lots l ON l.id=s.lot_id
    WHERE s.warehouse_id=? AND s.item_id=? AND b.status='active'
      AND (s.lot_id IS NULL OR (l.status='available' AND (l.exp_date IS NULL OR l.exp_date >= ?)))`).pluck();
  const expected = db().prepare(`SELECT COALESCE(SUM(MAX(0,l.base_qty_milli-l.received_base_qty_milli-l.closed_base_qty_milli)),0)
    FROM material_purchase_drafts a JOIN purchase_orders p ON p.id=a.order_id
    JOIN purchase_order_lines l ON l.order_id=p.id AND l.item_id=a.item_id
    WHERE a.warehouse_id=? AND a.item_id=? AND p.status='approved' AND p.expected_date IS NOT NULL AND p.expected_date <= ?`).pluck();
  const draft = db().prepare(`SELECT p.id, p.doc_no AS docNo FROM material_purchase_drafts a JOIN purchase_orders p ON p.id=a.order_id
    WHERE a.warehouse_id=? AND a.item_id=? AND p.status IN ('draft','pending_l1','pending_l2') ORDER BY p.id DESC LIMIT 1`);
  const inDemand = db().prepare("SELECT 1 FROM production_orders WHERE id=? AND material_warehouse_id=? AND posting_date <= ? AND status='approved'");
  const usableHold = db().prepare(`SELECT 1 FROM bins b LEFT JOIN lots l ON l.id = ?
    WHERE b.id = ? AND b.status = 'active' AND (? IS NULL OR (l.status = 'available' AND (l.exp_date IS NULL OR l.exp_date >= ?)))`);
  return demand.map(({ demand: required, ...row }) => {
    const physical = stock.get(localDay(), warehouseId, row.itemId, needBy);
    const held = activeReservations({ warehouseId, itemId: row.itemId })
      .filter((hold) => usableHold.get(hold.lot_id, hold.bin_id, hold.lot_id, needBy))
      .reduce((total, hold) => total + (hold.source_type === 'LSX' && inDemand.get(hold.source_id, warehouseId, needBy)
        ? 0 : hold.remaining_milli), 0);
    const available = Math.max(0, physical - held);
    const incoming = expected.get(warehouseId, row.itemId, needBy);
    return { ...row, requiredQty: fromMilli(required), availableQty: fromMilli(available), incomingQty: fromMilli(incoming),
      shortageQty: fromMilli(Math.max(0, required - available - incoming)),
      draft: hasPermission(actor, 'PURCHASE_ORDER', 'view') ? draft.get(warehouseId, row.itemId) ?? null : null };
  });
}

export function draftMaterialOrder(input, actor, ip) {
  if (!hasPermission(actor, 'PURCHASE_ORDER', 'view') || !hasPermission(actor, 'PURCHASE_ORDER', 'create')) {
    throw forbidden('Cần quyền xem và lập đơn mua hàng.');
  }
  if (input.expectedDate < localDay()) throw ruleViolation('MATERIAL_PLAN_RECEIPT_DATE', 'Ngày dự kiến nhận phải từ hôm nay trở đi.');
  return db().transaction(() => {
    const row = materialNeeds(input.warehouseId, input.needBy, actor).find((entry) => entry.itemId === input.itemId);
    if (row?.draft) return row.draft;
    if (!row || row.shortageQty <= 0) throw ruleViolation('MATERIAL_PLAN_NO_SHORTAGE', 'Kế hoạch hiện tại không còn lượng thiếu.');
    const order = createPurchaseOrder({
      docDate: localDay(), expectedDate: input.expectedDate, supplierId: input.supplierId,
      note: `Đề nghị mua ${row.itemCode} cho kho #${input.warehouseId}, kỳ nhu cầu đến ${input.needBy}.`,
      lines: [{ itemId: row.itemId, unitId: row.unitId, qty: row.shortageQty, unitPrice: input.unitPrice, taxRate: input.taxRate }],
    }, actor, ip);
    db().prepare('INSERT INTO material_purchase_drafts (order_id, warehouse_id, item_id, need_by, created_by) VALUES (?, ?, ?, ?, ?)')
      .run(order.id, input.warehouseId, input.itemId, input.needBy, actor.id);
    const after = { id: order.id, docNo: order.docNo, ...input, qty: row.shortageQty };
    writeAudit({ action: 'MATERIAL_ORDER_DRAFT', entity: 'purchase_orders', entityId: order.id, userId: actor.id, ip, after });
    return after;
  })();
}
