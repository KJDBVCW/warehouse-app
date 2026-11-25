import { getDb } from '../db/connection.js';

/**
 * Kiểm tra dữ liệu đã phát sinh, dùng cho các quy tắc:
 * - BR11: danh mục đã phát sinh không xóa, chỉ ngừng theo dõi
 * - BR12: không đổi đơn vị tính chính của mặt hàng đã có phát sinh
 * - BR-V3 / BR-LY2: ô đang có tồn hoặc đã phát sinh không xóa, không đổi mã, không chuyển kệ/khu
 * - Phần D4: kho chỉ đổi loại khi không còn tồn và không có phiếu đang mở
 */
function tableExists(name) {
  return !!getDb().prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
}

export function itemHasTransactions(itemId) {
  if (!tableExists('stock_ledger')) return false;
  return !!getDb().prepare('SELECT 1 FROM stock_ledger WHERE item_id = ? LIMIT 1').get(itemId);
}

export function binHasStock(binId) {
  if (!tableExists('stock_balances')) return false;
  return !!getDb().prepare('SELECT 1 FROM stock_balances WHERE bin_id = ? AND qty_milli <> 0 LIMIT 1').get(binId);
}

export function binHasTransactions(binId) {
  if (tableExists('stock_ledger')) {
    if (getDb().prepare('SELECT 1 FROM stock_ledger WHERE bin_id = ? LIMIT 1').get(binId)) return true;
  }
  if (tableExists('inventory_document_lines')) {
    const r = getDb()
      .prepare(
        `SELECT 1 FROM inventory_document_lines l
         JOIN inventory_documents d ON d.id = l.document_id
         WHERE (l.bin_id = ? OR l.dest_bin_id = ?) AND d.status <> 'cancelled'
         LIMIT 1`,
      )
      .get(binId, binId);
    if (r) return true;
  }
  return false;
}

export function binStockMap() {
  if (!tableExists('stock_balances')) return new Map();
  const rows = getDb()
    .prepare('SELECT bin_id, SUM(qty_milli) AS q FROM stock_balances GROUP BY bin_id HAVING q <> 0')
    .all();
  return new Map(rows.map((r) => [r.bin_id, r.q]));
}

export function warehouseHasStock(warehouseId) {
  if (tableExists('stock_balances')) {
    if (getDb().prepare('SELECT 1 FROM stock_balances WHERE warehouse_id = ? AND qty_milli <> 0 LIMIT 1').get(warehouseId)) {
      return true;
    }
  }
  if (tableExists('in_transit_ledger')) {
    const t = getDb()
      .prepare(
        `SELECT COALESCE(SUM(qty_in_milli - qty_out_milli), 0)
         FROM in_transit_ledger
         WHERE from_warehouse_id = ? OR to_warehouse_id = ?`,
      )
      .pluck()
      .get(warehouseId, warehouseId);
    if (t !== 0) return true;
  }
  return false;
}

export function warehouseHasOpenDocs(warehouseId) {
  if (tableExists('inventory_documents')) {
    const d = getDb()
      .prepare(
        `SELECT 1 FROM inventory_documents
         WHERE (warehouse_id = ? OR dest_warehouse_id = ?)
           AND (status IN ('draft', 'pending_l1', 'pending_l2')
                OR (doc_type = 'CK' AND status = 'posted' AND transfer_status = 'in_transit'))
         LIMIT 1`,
      )
      .get(warehouseId, warehouseId);
    if (d) return true;
  }
  if (tableExists('stocktakes')) {
    const s = getDb()
      .prepare(
        `SELECT 1 FROM stocktakes
         WHERE warehouse_id = ? AND status IN ('draft', 'counting', 'pending_l1', 'pending_l2')
         LIMIT 1`,
      )
      .get(warehouseId);
    if (s) return true;
  }
  if (tableExists('production_orders')) {
    const p = getDb()
      .prepare(
        `SELECT 1 FROM production_orders
         WHERE (material_warehouse_id = ? OR finished_warehouse_id = ?)
           AND status IN ('draft', 'pending_l1', 'pending_l2', 'approved')
         LIMIT 1`,
      )
      .get(warehouseId, warehouseId);
    if (p) return true;
  }
  return false;
}
