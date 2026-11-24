import { getDb } from '../db/connection.js';

/**
 * Kiểm tra dữ liệu đã phát sinh, dùng cho các quy tắc:
 * - BR11: danh mục đã phát sinh không xóa, chỉ ngừng theo dõi
 * - BR12: không đổi đơn vị tính chính của mặt hàng đã có phát sinh
 * - BR-V3: ô đang có tồn không khóa, không ngừng được
 * Bảng sổ kho / tồn kho được tạo ở GĐ3; trước đó coi như chưa phát sinh.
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

export function binStockMap() {
  if (!tableExists('stock_balances')) return new Map();
  const rows = getDb()
    .prepare('SELECT bin_id, SUM(qty_milli) AS q FROM stock_balances GROUP BY bin_id HAVING q <> 0')
    .all();
  return new Map(rows.map((r) => [r.bin_id, r.q]));
}
