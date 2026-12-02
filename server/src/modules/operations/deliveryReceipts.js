import { getDb } from '../../db/connection.js';
import { forbidden, notFound, ruleViolation } from '../../core/errors/index.js';
import { fromMilli, toMilli } from '../../core/qty.js';
import { nextDocNumber } from '../../core/numbering.js';
import { assertPeriodOpen } from '../../core/periods.js';
import { assertWarehouseAccess } from '../../core/warehouseScope.js';
import { hasPermission } from '../../core/permissions/index.js';
import { writeAudit } from '../../core/audit.js';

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

/** GĐ34 (Khâu 4): Lấy danh sách chứng từ xử lý giao thiếu đã tạo theo danh sách chuyến. */
export function listShortageResolutionsByTripIds(tripIds) {
  const map = new Map();
  if (!tripIds?.length) return map;
  const db = getDb();
  const hasTable = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'delivery_shortage_resolutions'")
    .get();
  if (!hasTable) return map;
  const marks = tripIds.map(() => '?').join(',');
  const rows = db
    .prepare(
      `SELECT r.id, r.trip_doc_id AS tripDocId, r.line_id AS lineId, r.action_type AS actionType,
              r.follow_up_doc_id AS followUpDocId, r.qty_milli AS qtyMilli, r.note, r.created_at AS createdAt,
              d.doc_no AS followUpDocNo, d.doc_type AS followUpDocType, d.status AS followUpStatus
       FROM delivery_shortage_resolutions r
       JOIN delivery_trip_docs td ON td.id = r.trip_doc_id
       JOIN inventory_documents d ON d.id = r.follow_up_doc_id
       WHERE td.trip_id IN (${marks})
       ORDER BY r.id ASC`,
    )
    .all(...tripIds);
  for (const r of rows) {
    const key = `${r.tripDocId}:${r.lineId}`;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push({
      id: r.id,
      actionType: r.actionType,
      followUpDocId: r.followUpDocId,
      followUpDocNo: r.followUpDocNo,
      followUpDocType: r.followUpDocType,
      followUpStatus: r.followUpStatus,
      qty: fromMilli(r.qtyMilli),
      note: r.note,
      createdAt: r.createdAt,
    });
  }
  return map;
}

/**
 * GĐ34 (Khâu 4): Tạo nhanh phiếu nháp xử lý sau khi khách xác nhận nhận thiếu
 * (nhập hàng bán trả lại `sales_return` hoặc xuất bù `reship_issue`) và liên kết với dòng giao thiếu.
 */
export function createDeliveryShortageResolution(tripId, input, actor, ip) {
  const db = getDb();
  const trip = db.prepare('SELECT * FROM delivery_trips WHERE id = ?').get(tripId);
  if (!trip) throw notFound('Không tìm thấy chuyến giao hàng.');
  assertWarehouseAccess(actor, trip.warehouse_id);

  if (input.actionType === 'sales_return' && !hasPermission(actor, 'INV_RECEIPT', 'create')) {
    throw forbidden('Bạn không có quyền lập phiếu nhập kho hàng bán trả lại.');
  }
  if (input.actionType === 'reship_issue' && !hasPermission(actor, 'INV_ISSUE', 'create')) {
    throw forbidden('Bạn không có quyền lập phiếu xuất kho giao bù.');
  }
  if (!trip.received_recorded_at) {
    throw ruleViolation('DELIVERY_RECEIPT_REQUIRED', 'Cần ghi nhận số lượng khách thực nhận trước khi lập phiếu xử lý thiếu.');
  }

  const line = db
    .prepare(
      `SELECT td.id AS trip_doc_id, td.inventory_doc_id, d.doc_no AS orig_doc_no, d.warehouse_id,
              d.partner_id, d.source_type, d.source_id,
              l.id AS line_id, l.item_id, l.unit_id, l.ratio, l.base_qty_milli, l.bin_id, l.lot_id,
              l.unit_cost, l.source_line_id,
              r.received_milli, i.code AS item_code
       FROM delivery_trip_docs td
       JOIN inventory_documents d ON d.id = td.inventory_doc_id
       JOIN inventory_document_lines l ON l.document_id = d.id
       JOIN items i ON i.id = l.item_id
       LEFT JOIN delivery_receipt_lines r ON r.trip_doc_id = td.id AND r.line_id = l.id
       WHERE td.trip_id = ? AND td.id = ? AND l.id = ?`,
    )
    .get(tripId, input.tripDocId, input.lineId);
  if (!line) throw notFound('Không tìm thấy dòng hàng trên chuyến giao.');
  if (line.received_milli == null) {
    throw ruleViolation('DELIVERY_RECEIPT_REQUIRED', 'Dòng hàng chưa có số lượng khách thực nhận.');
  }

  const shortageMilli = line.base_qty_milli - line.received_milli;
  if (shortageMilli <= 0) {
    throw ruleViolation('DELIVERY_NO_SHORTAGE', 'Dòng hàng đã giao đủ, không có lượng thiếu cần xử lý.');
  }

  const alreadyResolvedMilli = db
    .prepare(
      `SELECT COALESCE(SUM(r.qty_milli), 0)
       FROM delivery_shortage_resolutions r
       JOIN inventory_documents d ON d.id = r.follow_up_doc_id
       WHERE r.trip_doc_id = ? AND r.line_id = ? AND d.status <> 'cancelled'`,
    )
    .pluck()
    .get(line.trip_doc_id, line.line_id);

  const qtyMilli = toMilli(input.qty);
  const remainingShortageMilli = shortageMilli - alreadyResolvedMilli;
  if (qtyMilli > remainingShortageMilli) {
    throw ruleViolation(
      'DELIVERY_SHORTAGE_EXCEEDED',
      `Số lượng xử lý (${input.qty}) vượt quá phần thiếu còn lại (${fromMilli(remainingShortageMilli)}).`,
      [{ field: 'qty', message: `Tối đa ${fromMilli(remainingShortageMilli)}.` }],
    );
  }

  const docDate = input.docDate || new Date().toISOString().slice(0, 10);
  assertPeriodOpen(docDate);

  const binId = input.binId ?? line.bin_id;
  const binRow = db
    .prepare("SELECT id, warehouse_id, status FROM bins WHERE id = ?")
    .get(binId);
  if (!binRow || binRow.warehouse_id !== line.warehouse_id || binRow.status !== 'active') {
    throw ruleViolation('BR-V1_INVALID_BIN', 'Ô xử lý không hợp lệ hoặc không thuộc kho của phiếu xuất gốc.');
  }

  const isReturn = input.actionType === 'sales_return';
  const docType = isReturn ? 'NK' : 'XK';
  const reason = isReturn ? 'sales_return' : (line.source_type === 'DBH' && line.source_id ? 'sales' : 'other');
  const sourceType = isReturn ? 'XK' : (line.source_type === 'DBH' && line.source_id ? 'DBH' : null);
  const sourceId = isReturn ? line.inventory_doc_id : (line.source_type === 'DBH' && line.source_id ? line.source_id : null);
  const sourceLineId = isReturn ? line.line_id : (line.source_type === 'DBH' ? line.source_line_id : null);
  const noteText =
    input.note?.trim() ||
    (isReturn
      ? `Nhập trả lại phần thiếu từ chuyến ${trip.doc_no} / phiếu ${line.orig_doc_no}`
      : `Xuất giao bù phần thiếu từ chuyến ${trip.doc_no} / phiếu ${line.orig_doc_no}`);

  return db.transaction(() => {
    const docNo = nextDocNumber(docType, docDate);
    const amount = line.unit_cost != null ? Math.round((qtyMilli / 1000) * line.unit_cost) : 0;
    const followUpDocId = Number(
      db
        .prepare(
          `INSERT INTO inventory_documents
            (doc_no, doc_type, reason, doc_date, posting_date, warehouse_id, partner_id,
             source_type, source_id, external_doc_no, note, status, created_by, updated_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)`,
        )
        .run(
          docNo,
          docType,
          reason,
          docDate,
          docDate,
          line.warehouse_id,
          line.partner_id,
          sourceType,
          sourceId,
          trip.receipt_reference || trip.doc_no,
          noteText,
          actor.id,
          actor.id,
        ).lastInsertRowid,
    );

    const baseUnitId = db.prepare('SELECT base_unit_id FROM items WHERE id = ?').pluck().get(line.item_id);
    db.prepare(
      `INSERT INTO inventory_document_lines
        (document_id, line_no, line_role, item_id, unit_id, qty_milli, ratio, base_qty_milli,
         lot_id, bin_id, unit_cost, amount, source_line_id, note)
       VALUES (?, 1, NULL, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      followUpDocId,
      line.item_id,
      baseUnitId,
      qtyMilli,
      qtyMilli,
      line.lot_id,
      binId,
      line.unit_cost ?? 0,
      amount,
      sourceLineId,
      noteText,
    );

    const resId = Number(
      db
        .prepare(
          `INSERT INTO delivery_shortage_resolutions
            (trip_doc_id, line_id, action_type, follow_up_doc_id, qty_milli, note, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(line.trip_doc_id, line.line_id, input.actionType, followUpDocId, qtyMilli, noteText, actor.id)
        .lastInsertRowid,
    );

    const result = {
      id: resId,
      tripId,
      tripDocId: line.trip_doc_id,
      lineId: line.line_id,
      actionType: input.actionType,
      followUpDocId,
      followUpDocNo: docNo,
      followUpDocType: docType,
      followUpStatus: 'draft',
      qty: fromMilli(qtyMilli),
      note: noteText,
    };

    writeAudit({
      userId: actor.id,
      action: 'DELIVERY_SHORTAGE_RESOLUTION_CREATE',
      entity: 'delivery_shortage_resolutions',
      entityId: resId,
      after: result,
      ip,
    });

    return result;
  })();
}
