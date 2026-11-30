import { getDb } from '../../db/connection.js';
import { ruleViolation } from '../../core/errors/index.js';
import { fromMilli, toMilli } from '../../core/qty.js';

export const tripLinesSql = `SELECT td.id AS tripDocId, td.inventory_doc_id AS documentId,
  l.id, COALESCE(l.source_line_id, (SELECT MIN(s.id) FROM sales_order_lines s
    WHERE d.reason='sales' AND d.source_type='DBH' AND s.order_id=d.source_id AND s.item_id=l.item_id
    HAVING COUNT(*)=1)) AS sourceLineId, l.base_qty_milli AS issuedMilli,
  i.code AS itemCode, i.name AS itemName, u.code AS unitCode, lot.lot_no AS lotNo,
  r.received_milli AS receivedMilli
  FROM delivery_trip_docs td JOIN inventory_documents d ON d.id=td.inventory_doc_id
  JOIN inventory_document_lines l ON l.document_id=td.inventory_doc_id
  JOIN items i ON i.id=l.item_id JOIN units u ON u.id=i.base_unit_id
  LEFT JOIN lots lot ON lot.id=l.lot_id
  LEFT JOIN delivery_receipt_lines r ON r.trip_doc_id=td.id AND r.line_id=l.id`;

export function recordDeliveryReceipt(trip, receipt, actor) {
  const db = getDb();
  if (!trip.actual_depart_at) throw ruleViolation('DELIVERY_NOT_DEPARTED', 'Ghi nhận xe đã rời kho trước khi ghi thực nhận.');
  const lines = db.prepare(tripLinesSql + ' WHERE td.trip_id=? ORDER BY td.id,l.id').all(trip.id);
  const docs = db.prepare(`SELECT td.id, d.id AS documentId, d.partner_id AS partnerId FROM delivery_trip_docs td
    JOIN inventory_documents d ON d.id=td.inventory_doc_id WHERE td.trip_id=?`).all(trip.id);
  const evidence = new Map(receipt.documents?.map((doc) => [doc.documentId, doc]));
  if ((receipt.documents && (receipt.documents.length !== docs.length || evidence.size !== docs.length ||
        docs.some((doc) => !evidence.has(doc.documentId)))) ||
      (new Set(docs.map((doc) => doc.partnerId)).size > 1 && !receipt.documents)) {
    throw ruleViolation('DELIVERY_RECEIPT_DOCUMENTS', 'Chuyến nhiều khách cần thông tin người nhận và tham chiếu cho từng phiếu xuất.');
  }
  const quantities = new Map(receipt.lines.map((line) => [line.lineId, toMilli(line.receivedQty)]));
  if (receipt.lines.length !== lines.length || quantities.size !== lines.length ||
      lines.some((line) => !quantities.has(line.id) || quantities.get(line.id) > line.issuedMilli)) {
    throw ruleViolation('DELIVERY_RECEIPT_QUANTITY', 'Nhập đủ từng dòng và giữ lượng thực nhận trong khoảng từ 0 đến lượng đã xuất.');
  }
  const byDocument = new Map();
  const insert = db.prepare('INSERT INTO delivery_receipt_lines (trip_doc_id,line_id,source_line_id,received_milli) VALUES (?,?,?,?)');
  for (const line of lines) {
    const qty = quantities.get(line.id);
    insert.run(line.tripDocId, line.id, line.sourceLineId, qty);
    const total = byDocument.get(line.tripDocId) ?? { issued: 0, received: 0 };
    total.issued += line.issuedMilli;
    total.received += qty;
    byDocument.set(line.tripDocId, total);
  }
  const update = db.prepare('UPDATE delivery_trip_docs SET delivery_status=?,received_by=?,receipt_reference=? WHERE id=?');
  for (const doc of docs) {
    const total = byDocument.get(doc.id);
    const proof = evidence.get(doc.documentId) ?? receipt;
    update.run(total.received === total.issued ? 'delivered' : total.received > 0 ? 'partial' : 'issue',
      proof.receivedBy, proof.reference, doc.id);
  }
  db.prepare(`UPDATE delivery_trips SET received_by=?, receipt_reference=?, received_recorded_by=?,
    received_recorded_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`)
    .run(receipt.receivedBy, receipt.reference, actor.id, trip.id);
}

export function saleShippingProgress(orderId) {
  const db = getDb();
  const rows = db.prepare(`SELECT sl.id, sl.base_qty_milli AS ordered, sl.delivered_base_qty_milli AS issued,
    (SELECT COALESCE(SUM(r.received_milli),0) FROM delivery_receipt_lines r WHERE r.source_line_id=sl.id) AS received,
    EXISTS (SELECT 1 FROM delivery_receipt_lines r WHERE r.source_line_id=sl.id) AS hasReceipt
    FROM sales_order_lines sl WHERE sl.order_id=?`).all(orderId);
  const trips = db.prepare(`SELECT t.id,t.doc_no AS docNo,t.actual_depart_at AS departedAt,t.received_recorded_at AS receivedAt
    FROM delivery_trips t WHERE t.status<>'cancelled' AND EXISTS (
      SELECT 1 FROM delivery_trip_docs td JOIN inventory_documents d ON d.id=td.inventory_doc_id
      WHERE td.trip_id=t.id AND d.source_type='DBH' AND d.source_id=? AND d.reason='sales' AND d.status='posted'
    ) ORDER BY t.id`).all(orderId);
  const receivedStatus = rows.length && rows.every((row) => row.received >= row.ordered) ? 'received'
    : rows.some((row) => row.hasReceipt) ? 'partial' : trips.some((trip) => trip.departedAt) ? 'departed' : 'pending';
  return { receivedStatus, trips, lines: rows.map((row) => ({
    id: row.id, issuedQty: fromMilli(row.issued), receivedQty: row.hasReceipt ? fromMilli(row.received) : null,
  })) };
}
