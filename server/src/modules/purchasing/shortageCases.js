import { getDb } from '../../db/connection.js';
import { fromMilli, toMilli } from '../../core/qty.js';
import { forbidden, notFound, ruleViolation } from '../../core/errors/index.js';
import { hasPermission } from '../../core/permissions/index.js';
import { writeAudit } from '../../core/audit.js';
import { getPurchaseOrder, getPurchaseOrderRemaining } from './service.js';

const db = getDb;
const now = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const ACTIONS = new Set(['supplier_backorder', 'driver_purchase_invoice']);

const caseSelect = `SELECT c.*, creator.full_name AS created_by_name,
  reviewer.full_name AS reviewed_by_name
  FROM purchase_shortage_cases c
  JOIN users creator ON creator.id=c.created_by
  LEFT JOIN users reviewer ON reviewer.id=c.reviewed_by`;

function mapCase(row) {
  const lines = db().prepare(`SELECT cl.purchase_order_line_id AS lineId,cl.qty_milli AS qtyMilli,
    cl.received_before_milli AS receivedBeforeMilli,l.line_no AS lineNo,i.code AS itemCode,i.name AS itemName,
    bu.code AS unitCode FROM purchase_shortage_case_lines cl
    JOIN purchase_order_lines l ON l.id=cl.purchase_order_line_id
    JOIN items i ON i.id=l.item_id JOIN units bu ON bu.id=i.base_unit_id WHERE cl.case_id=? ORDER BY l.line_no,l.id`)
    .all(row.id).map((line) => ({ lineId: line.lineId, lineNo: line.lineNo, itemCode: line.itemCode,
      itemName: line.itemName, unitCode: line.unitCode, qty: fromMilli(line.qtyMilli),
      receivedBefore: fromMilli(line.receivedBeforeMilli) }));
  return { id: row.id, purchaseOrderId: row.purchase_order_id, resolutionType: row.resolution_type,
    status: row.status, dueDate: row.due_date, responsibleName: row.responsible_name, reason: row.reason,
    evidenceReference: row.evidence_reference, supplierCommitmentDate: row.supplier_commitment_date,
    estimatedTotal: row.estimated_total_minor == null ? null : row.estimated_total_minor / 100,
    driverName: row.driver_name || null, invoiceNumber: row.invoice_number || null, invoiceDate: row.invoice_date || null,
    decisionNote: row.decision_note, createdBy: row.created_by, createdByName: row.created_by_name,
    createdAt: row.created_at, reviewedBy: row.reviewed_by, reviewedByName: row.reviewed_by_name,
    reviewedAt: row.reviewed_at, replacementOrderId: row.replacement_order_id ?? null,
    replacementOrderNo: row.replacement_order_id ? db().prepare('SELECT doc_no FROM purchase_orders WHERE id=?').pluck().get(row.replacement_order_id) : null,
    receiptDocumentId: row.receipt_document_id ?? null,
    receiptDocumentNo: row.receipt_document_id ? db().prepare('SELECT doc_no FROM inventory_documents WHERE id=?').pluck().get(row.receipt_document_id) : null,
    lines };
}

function remainingLines(orderId, actor, excludeCaseId = null) {
  const po = getPurchaseOrder(orderId, actor);
  const remaining = getPurchaseOrderRemaining(orderId, actor);
  const amountById = new Map(remaining.allLines.map((line) => [line.sourceLineId, toMilli(line.remainingBaseQty)]));
  const active = db().prepare(`SELECT cl.purchase_order_line_id AS lineId,SUM(cl.qty_milli) AS qty
    FROM purchase_shortage_case_lines cl JOIN purchase_shortage_cases c ON c.id=cl.case_id
    WHERE c.purchase_order_id=? AND c.status IN ('waiting_supplier','awaiting_approval')
      AND (? IS NULL OR c.id<>?)
    GROUP BY cl.purchase_order_line_id`).all(orderId, excludeCaseId, excludeCaseId);
  // Keep the pending case being reviewed out of the reserved quantity, but reserve all other open cases.
  for (const row of active) amountById.set(row.lineId, Math.max(0, (amountById.get(row.lineId) ?? 0) - row.qty));
  return po.lines.map((line) => ({ ...line, remainingMilli: amountById.get(line.id) ?? 0 }));
}

export function getShortageCases(orderId, actor) {
  getPurchaseOrder(orderId, actor);
  return db().prepare(caseSelect + ' WHERE c.purchase_order_id=? ORDER BY c.id DESC').all(orderId).map(mapCase);
}

export function createShortageCase(orderId, input, actor, ip) {
  if (!hasPermission(actor, 'INV_RECEIPT', 'create') && !hasPermission(actor, 'PURCHASE_ORDER', 'update') &&
      !hasPermission(actor, 'PURCHASE_ORDER', 'create')) throw forbidden();
  if (!ACTIONS.has(input.resolutionType)) throw ruleViolation('SHORTAGE_ACTION', 'Chọn cách xử lý thiếu hợp lệ.');
  const type = input.resolutionType;
  if (type === 'supplier_backorder' && (!input.supplierCommitmentDate || !input.evidenceReference?.trim())) {
    throw ruleViolation('SHORTAGE_COMMITMENT', 'Chờ giao bù cần ngày cam kết và mã tham chiếu xác nhận của nhà cung cấp.');
  }
  if (type === 'driver_purchase_invoice' && (!input.driverName?.trim() || !input.invoiceNumber?.trim() || !input.invoiceDate || !(input.invoiceTotal > 0))) {
    throw ruleViolation('SHORTAGE_INVOICE_REQUIRED', 'Mua trực tiếp cần tên lái xe, số/ngày hóa đơn và tổng tiền thực thanh toán.');
  }
  if (input.lines.length === 0) throw ruleViolation('SHORTAGE_LINES', 'Chọn ít nhất một dòng hàng còn thiếu.');
  return db().transaction(() => {
    const po = getPurchaseOrder(orderId, actor);
    if (po.status !== 'approved') throw ruleViolation('SHORTAGE_PO_STATUS', 'Chỉ ghi nhận thiếu hàng trên đơn mua đã duyệt.');
    if (po.receiptStatus !== 'partial') throw ruleViolation('SHORTAGE_NOT_PARTIAL', 'Chỉ ghi nhận thiếu sau khi đã có phiếu nhập thực nhận một phần.');
    const remaining = new Map(remainingLines(orderId, actor).map((line) => [line.id, line]));
    const seen = new Set();
    const clean = input.lines.map((line) => {
      if (seen.has(line.lineId)) throw ruleViolation('SHORTAGE_DUPLICATE_LINE', 'Một dòng hàng chỉ được chọn một lần.');
      seen.add(line.lineId);
      const current = remaining.get(line.lineId);
      const qtyMilli = toMilli(line.qty);
      if (!current || qtyMilli <= 0 || qtyMilli > current.remainingMilli) {
        throw ruleViolation('SHORTAGE_QTY', 'Số lượng xử lý phải dương và không vượt phần đơn mua còn chờ nhận sau khi trừ các phiếu và yêu cầu đang mở.');
      }
      return { lineId: line.lineId, qtyMilli, receivedBefore: toMilli(current.receivedBaseQty) };
    });
    const status = type === 'supplier_backorder' ? 'waiting_supplier' : 'awaiting_approval';
    const created = db().prepare(`INSERT INTO purchase_shortage_cases
      (purchase_order_id,resolution_type,status,due_date,responsible_name,reason,evidence_reference,
       supplier_commitment_date,estimated_total_minor,driver_name,invoice_number,invoice_date,created_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(orderId, type, status, input.dueDate, input.responsibleName,
      input.reason, type === 'supplier_backorder' ? input.evidenceReference.trim() : input.invoiceNumber.trim(),
      type === 'supplier_backorder' ? input.supplierCommitmentDate : null,
      type === 'driver_purchase_invoice' ? Math.round(input.invoiceTotal * 100) : null,
      type === 'driver_purchase_invoice' ? input.driverName.trim() : '',
      type === 'driver_purchase_invoice' ? input.invoiceNumber.trim() : '',
      type === 'driver_purchase_invoice' ? input.invoiceDate : null, actor.id);
    const caseId = Number(created.lastInsertRowid);
    const insertLine = db().prepare(`INSERT INTO purchase_shortage_case_lines
      (case_id,purchase_order_line_id,qty_milli,received_before_milli) VALUES (?,?,?,?)`);
    for (const line of clean) insertLine.run(caseId, line.lineId, line.qtyMilli, line.receivedBefore);
    const after = mapCase(db().prepare(caseSelect + ' WHERE c.id=?').get(caseId));
    writeAudit({ userId: actor.id, ip, action: 'PURCHASE_SHORTAGE_CREATE', entity: 'purchase_orders', entityId: orderId,
      after });
    return after;
  })();
}

export function reviewShortageCase(orderId, caseId, input, actor, ip) {
  if (!hasPermission(actor, 'PURCHASE_ORDER', 'approve')) throw forbidden('Chỉ người được công ty phân quyền duyệt xử lý thiếu mới được duyệt hồ sơ.');
  return db().transaction(() => {
    const row = db().prepare(caseSelect + ' WHERE c.id=? AND c.purchase_order_id=?').get(caseId, orderId);
    if (!row) throw notFound('Không tìm thấy đề nghị xử lý thiếu hàng.');
    if (row.created_by === actor.id) throw ruleViolation('SHORTAGE_SELF_REVIEW', 'Người lập đề nghị không được tự duyệt phương án xử lý thiếu.');
    if (row.status !== 'awaiting_approval' || !['close_shortage', 'emergency_purchase', 'driver_purchase_invoice'].includes(row.resolution_type)) {
      throw ruleViolation('SHORTAGE_REVIEW_STATE', 'Đề nghị này không ở trạng thái chờ duyệt.');
    }
    const po = getPurchaseOrder(orderId, actor);
    const lineRows = db().prepare('SELECT purchase_order_line_id AS lineId,qty_milli AS qty FROM purchase_shortage_case_lines WHERE case_id=?').all(caseId);
    if (input.decision === 'approve') {
      const available = new Map(remainingLines(orderId, actor, caseId).map((line) => [line.id, line.remainingMilli]));
      for (const line of lineRows) {
        const qty = available.get(line.lineId) ?? 0;
        if (qty < line.qty) throw ruleViolation('SHORTAGE_STALE', 'Số lượng còn lại trên đơn đã thay đổi. Không thể duyệt; hãy đối chiếu phiếu nhập và tạo đề nghị mới cho phần còn thiếu.');
      }
      const close = db().prepare(`UPDATE purchase_order_lines SET closed_base_qty_milli=closed_base_qty_milli+?
        WHERE id=? AND order_id=? AND closed_base_qty_milli+?<=base_qty_milli`);
      for (const line of lineRows) {
        const result = close.run(line.qty, line.lineId, orderId, line.qty);
        if (!result.changes) throw ruleViolation('SHORTAGE_STALE', 'Số lượng dòng đơn mua đã thay đổi; đề nghị không được ghi nhận.');
      }
    }
    db().prepare(`UPDATE purchase_shortage_cases SET status=?,decision_note=?,reviewed_by=?,reviewed_at=${now},updated_at=${now} WHERE id=?`)
      .run(input.decision === 'approve' ? 'approved' : 'rejected', input.decisionNote, actor.id, caseId);
    const after = mapCase(db().prepare(caseSelect + ' WHERE c.id=?').get(caseId));
    writeAudit({ userId: actor.id, ip, action: 'PURCHASE_SHORTAGE_REVIEW', entity: 'purchase_orders', entityId: orderId,
      before: mapCase(row), after });
    return { case: after, purchaseOrder: po.docNo };
  })();
}

export function completeShortageCase(orderId, caseId, input, actor, ip) {
  if (!hasPermission(actor, 'PURCHASE_ORDER', 'update') && !hasPermission(actor, 'INV_RECEIPT', 'create')) throw forbidden();
  return db().transaction(() => {
    getPurchaseOrder(orderId, actor);
    const row = db().prepare(caseSelect + ' WHERE c.id=? AND c.purchase_order_id=?').get(caseId, orderId);
    if (!row) throw notFound('Không tìm thấy yêu cầu giao bù.');
    if (row.resolution_type === 'supplier_backorder' && row.status === 'waiting_supplier') {
      const lines = db().prepare(`SELECT cl.qty_milli,cl.received_before_milli,l.received_base_qty_milli
        FROM purchase_shortage_case_lines cl JOIN purchase_order_lines l ON l.id=cl.purchase_order_line_id
        WHERE cl.case_id=?`).all(caseId);
      if (lines.some((line) => line.received_base_qty_milli - line.received_before_milli < line.qty_milli)) {
        throw ruleViolation('SHORTAGE_BACKORDER_UNRECEIVED', 'Chưa ghi nhận đủ lượng giao bù trên phiếu nhập đã ghi sổ.');
      }
    } else if (row.resolution_type === 'driver_purchase_invoice' && row.status === 'approved') {
      if (!input.receiptDocNo?.trim()) throw ruleViolation('SHORTAGE_RECEIPT_REQUIRED', 'Nhập số phiếu nhập kho đã ghi sổ cho hàng lái xe mua trực tiếp.');
      const receipt = db().prepare(`SELECT id,warehouse_id,note FROM inventory_documents
        WHERE doc_no=? AND doc_type='NK' AND reason='other' AND status='posted'`).get(input.receiptDocNo.trim());
      if (!receipt) throw ruleViolation('SHORTAGE_RECEIPT_INVALID', 'Chỉ liên kết được phiếu nhập Khác đã ghi sổ.');
      if (!String(receipt.note ?? '').includes(row.invoice_number)) {
        throw ruleViolation('SHORTAGE_RECEIPT_INVOICE', 'Diễn giải phiếu nhập phải có số hóa đơn của hồ sơ mua trực tiếp.');
      }
      const previousWarehouses = db().prepare(`SELECT DISTINCT warehouse_id FROM inventory_documents
        WHERE source_type='DMH' AND source_id=? AND doc_type='NK' AND reason='purchase' AND status='posted'`).pluck().all(orderId);
      if (previousWarehouses.length && !previousWarehouses.includes(receipt.warehouse_id)) {
        throw ruleViolation('SHORTAGE_RECEIPT_WAREHOUSE', 'Phiếu nhập trực tiếp phải vào cùng kho đã nhận các đợt của đơn mua gốc.');
      }
      const needed = db().prepare(`SELECT l.item_id AS itemId,SUM(cl.qty_milli) AS qty FROM purchase_shortage_case_lines cl
        JOIN purchase_order_lines l ON l.id=cl.purchase_order_line_id WHERE cl.case_id=? GROUP BY l.item_id`).all(caseId);
      const actual = new Map(db().prepare(`SELECT item_id AS itemId,SUM(base_qty_milli) AS qty
        FROM inventory_document_lines WHERE document_id=? GROUP BY item_id`).all(receipt.id).map((line) => [line.itemId, line]));
      if (actual.size !== needed.length || needed.some((line) => (actual.get(line.itemId)?.qty ?? 0) !== line.qty)) {
        throw ruleViolation('SHORTAGE_RECEIPT_QTY', 'Các mặt hàng và số lượng trên phiếu nhập phải khớp chính xác với hồ sơ hàng thiếu.');
      }
      db().prepare(`UPDATE purchase_shortage_cases SET status='completed',receipt_document_id=?,decision_note=?,updated_at=${now} WHERE id=?`)
        .run(receipt.id, input.note, caseId);
    } else if (row.resolution_type === 'emergency_purchase' && row.status === 'approved') {
      // Legacy records keep their old completion path for audit compatibility.
      if (!input.replacementOrderNo?.trim()) throw ruleViolation('SHORTAGE_REPLACEMENT_PO', 'Hồ sơ mua bù cũ cần số đơn mua thay thế đã duyệt.');
      const linked = db().prepare('SELECT id,status FROM purchase_orders WHERE doc_no=?').get(input.replacementOrderNo.trim());
      if (!linked || linked.id === orderId || linked.status !== 'approved') throw ruleViolation('SHORTAGE_REPLACEMENT_PO', 'Đơn mua thay thế cũ phải khác đơn gốc và đã duyệt.');
      db().prepare(`UPDATE purchase_shortage_cases SET status='completed',replacement_order_id=?,decision_note=?,updated_at=${now} WHERE id=?`)
        .run(linked.id, input.note, caseId);
    } else {
      throw ruleViolation('SHORTAGE_BACKORDER_STATE', 'Yêu cầu này chưa đủ điều kiện hoàn tất.');
    }
    if (row.resolution_type === 'supplier_backorder') {
      db().prepare(`UPDATE purchase_shortage_cases SET status='completed',decision_note=?,updated_at=${now} WHERE id=?`)
        .run(input.note, caseId);
    }
    const after = mapCase(db().prepare(caseSelect + ' WHERE c.id=?').get(caseId));
    writeAudit({ userId: actor.id, ip, action: 'PURCHASE_SHORTAGE_COMPLETE', entity: 'purchase_orders', entityId: orderId,
      before: mapCase(row), after });
    return after;
  })();
}
