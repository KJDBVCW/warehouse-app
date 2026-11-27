import { getDb } from '../../db/connection.js';
import { notFound } from '../../core/errors/index.js';
import { allowedWarehouseIds } from '../../core/warehouseScope.js';
import { fromMilli } from '../../core/qty.js';
import { localDay } from '../../core/reservations.js';

export function recallImpact(itemCode, lotNo, actor) {
  const db = getDb();
  const allowed = allowedWarehouseIds(actor);
  if (allowed?.length === 0) throw notFound('Không tìm thấy lô trong phạm vi được xem.');
  const scope = (field) => allowed ? `${field} IN (${allowed.map(() => '?').join(',')})` : '1 = 1';
  const ids = allowed ?? [];
  const root = db.prepare(`SELECT l.id, l.lot_no AS lotNo, i.code AS itemCode, i.name AS itemName
    FROM lots l JOIN items i ON i.id = l.item_id WHERE i.code = ? COLLATE NOCASE AND l.lot_no = ?
      AND EXISTS (SELECT 1 FROM stock_ledger s WHERE s.lot_id = l.id AND ${scope('s.warehouse_id')})`).get(itemCode, lotNo, ...ids);
  if (!root) throw notFound('Không tìm thấy lô trong phạm vi được xem.');
  const graph = `WITH RECURSIVE affected(lot_id) AS (
    SELECT ? UNION
    SELECT produced.lot_id FROM affected a
    JOIN stock_ledger src ON src.lot_id = a.lot_id AND src.qty_out_milli > 0
    JOIN inventory_documents issue ON issue.id = src.document_id AND issue.doc_type = 'XK'
      AND issue.reason = 'production_material' AND issue.source_type = 'LSX' AND issue.status = 'posted'
    JOIN inventory_documents receipt ON receipt.source_type = 'LSX' AND receipt.source_id = issue.source_id
      AND receipt.doc_type = 'NK' AND receipt.reason = 'production_finished' AND receipt.status = 'posted'
    JOIN stock_ledger produced ON produced.document_id = receipt.id AND produced.qty_in_milli > 0 AND produced.lot_id IS NOT NULL
    WHERE ${scope('src.warehouse_id')} AND ${scope('produced.warehouse_id')} AND src.posting_date <= ? AND produced.posting_date <= ?
  )`;
  const args = [root.id, ...ids, ...ids, localDay(), localDay()];
  const lots = db.prepare(`${graph}
    SELECT l.id, l.lot_no AS lotNo, i.code AS itemCode, i.name AS itemName, u.code AS unitCode, l.status
    FROM affected a JOIN lots l ON l.id = a.lot_id JOIN items i ON i.id = l.item_id JOIN units u ON u.id = i.base_unit_id
    ORDER BY i.code, l.lot_no`).all(...args);
  const stock = db.prepare(`${graph}
    SELECT s.lot_id AS lotId, w.code AS warehouseCode, b.code AS binCode, SUM(s.qty_in_milli-s.qty_out_milli) AS qty
    FROM affected a JOIN stock_ledger s ON s.lot_id = a.lot_id JOIN warehouses w ON w.id = s.warehouse_id
    JOIN bins b ON b.id = s.bin_id WHERE ${scope('s.warehouse_id')} AND s.posting_date <= ?
    GROUP BY s.lot_id, s.warehouse_id, s.bin_id HAVING SUM(s.qty_in_milli-s.qty_out_milli) > 0
    ORDER BY w.code, b.code`).all(...args, ...ids, localDay()).map((row) => ({ ...row, qty: fromMilli(row.qty) }));
  const shipments = db.prepare(`${graph}
    SELECT s.lot_id AS lotId, d.id AS documentId, d.doc_no AS docNo, d.posting_date AS postingDate, p.name AS customer,
      SUM(s.qty_out_milli) AS shipped,
      COALESCE((SELECT SUM(rt.qty_in_milli) FROM stock_ledger rt JOIN inventory_documents rr ON rr.id = rt.document_id
        WHERE rr.doc_type = 'NK' AND rr.reason = 'sales_return' AND rr.status = 'posted' AND rr.source_type = 'XK'
          AND rr.source_id = d.id AND rt.lot_id = s.lot_id AND ${scope('rt.warehouse_id')} AND rt.posting_date <= ?), 0) AS returned
    FROM affected a JOIN stock_ledger s ON s.lot_id = a.lot_id JOIN inventory_documents d ON d.id = s.document_id
    LEFT JOIN partners p ON p.id = d.partner_id
    WHERE d.doc_type = 'XK' AND d.reason = 'sales' AND d.status = 'posted'
      AND ${scope('s.warehouse_id')} AND s.posting_date <= ?
    GROUP BY d.id, s.lot_id ORDER BY d.posting_date, d.id`).all(...args, ...ids, localDay(), ...ids, localDay())
    .map((row) => ({ ...row, shipped: fromMilli(row.shipped), returned: fromMilli(row.returned), remaining: fromMilli(Math.max(0, row.shipped - row.returned)) }));
  return { root, lots, stock, shipments, scoped: allowed !== null };
}
