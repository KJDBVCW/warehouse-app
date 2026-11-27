import { getDb } from '../db/connection.js';

export const localDay = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
const db = () => getDb();

// Dùng sổ hiện hành để xuất một phần và bỏ ghi sổ tự cập nhật lại số còn giữ.
export const reservationSelect = `SELECT r.*,
  MAX(0, r.qty_milli - COALESCE((
    SELECT SUM(sl.qty_out_milli) FROM stock_ledger sl JOIN inventory_documents d ON d.id = sl.document_id
    WHERE sl.warehouse_id = r.warehouse_id AND sl.bin_id = r.bin_id AND sl.item_id = r.item_id AND sl.lot_id IS r.lot_id
      AND sl.id > r.baseline_ledger_id AND d.status = 'posted' AND d.doc_type = 'XK'
      AND d.source_type = r.source_type AND d.source_id = r.source_id
      AND d.reason = CASE r.source_type WHEN 'DBH' THEN 'sales' ELSE 'production_material' END
  ), 0)) AS remaining_milli,
  CASE r.source_type WHEN 'DBH' THEN EXISTS(SELECT 1 FROM sales_orders o WHERE o.id = r.source_id AND o.status = 'approved' AND o.delivery_status <> 'delivered')
    ELSE EXISTS(SELECT 1 FROM production_orders o WHERE o.id = r.source_id AND o.status = 'approved') END AS source_open
  FROM stock_reservations r`;

export function activeReservations({ warehouseId, itemId, binId, lotId, sourceType, sourceId } = {}) {
  const filters = ['r.released_at IS NULL', 'r.expires_on >= ?'];
  const params = [localDay()];
  for (const [column, value] of Object.entries({ warehouse_id: warehouseId, item_id: itemId, bin_id: binId,
    lot_id: lotId, source_type: sourceType, source_id: sourceId })) {
    if (value !== undefined) {
      filters.push(`r.${column} IS ?`);
      params.push(value);
    }
  }
  return db().prepare(`SELECT * FROM (${reservationSelect} WHERE ${filters.join(' AND ')}) WHERE source_open = 1 AND remaining_milli > 0`).all(...params);
}

export function heldByOtherDemand(key, document) {
  const own = document?.docType === 'XK' && ((document.sourceType === 'DBH' && document.reason === 'sales')
    || (document.sourceType === 'LSX' && document.reason === 'production_material'));
  return activeReservations(key).reduce((sum, row) =>
    sum + (own && row.source_type === document.sourceType && row.source_id === document.sourceId ? 0 : row.remaining_milli), 0);
}
