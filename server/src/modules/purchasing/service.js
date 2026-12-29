import { getDb } from '../../db/connection.js';
import { getNumberSetting } from '../../core/settings.js';
import { forbidden, notFound, ruleViolation } from '../../core/errors/index.js';
import { writeAudit } from '../../core/audit.js';
import { nextDocNumber } from '../../core/numbering.js';
import { assertPeriodOpen } from '../../core/periods.js';
import { fromMilli, toMilli } from '../../core/qty.js';
import { hasPermission, isAdmin } from '../../core/permissions/index.js';
import {
  assertVersion,
  approveDocument,
  cancelDocument,
  getApprovalHistory,
  getApprovalRole,
  getApprovalMode,
  getCurrentCycleL1ApproverId,
  hasEditedDocument,
  recordDocumentEditor,
  rejectDocument,
  submitDocument,
} from '../../core/approval/index.js';
import {
  listEntityAttachmentsForDoc,
  listRemovedEntityAttachmentsForDoc,
} from '../../core/attachments.js';
import { attachReferencesToRows } from '../documents/references.js';
import { applyJsonTextCorrections, getTextCorrections } from '../../core/textCorrections.js';

const db = () => getDb();
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

const PO_SELECT = `
  SELECT po.*,
         p.code AS supplier_code, p.name AS supplier_name,
         cu.full_name AS created_by_name,
         au.full_name AS approved_by_name,
         (SELECT COUNT(*) FROM purchase_order_lines l WHERE l.order_id = po.id) AS line_count,
         (SELECT COUNT(*) FROM purchase_order_lines l WHERE l.order_id = po.id
           AND l.received_base_qty_milli + l.closed_base_qty_milli >= l.base_qty_milli) AS resolved_line_count,
         (SELECT SUM(l.closed_base_qty_milli) FROM purchase_order_lines l WHERE l.order_id = po.id) AS closed_shortage_total
  FROM purchase_orders po
  JOIN partners p ON p.id = po.supplier_id
  JOIN users cu ON cu.id = po.created_by
  LEFT JOIN users au ON au.id = po.approved_by`;

function mustGetPoRaw(id) {
  const row = db().prepare('SELECT * FROM purchase_orders WHERE id = ?').get(id);
  if (!row) throw notFound('Không tìm thấy đơn mua hàng.');
  return row;
}

function mapPoHeader(r) {
  return {
    id: r.id,
    docNo: r.doc_no,
    docDate: r.doc_date,
    postingDate: r.posting_date ?? r.doc_date,
    expectedDate: r.expected_date ?? null,
    supplierId: r.supplier_id,
    supplierCode: r.supplier_code,
    supplierName: r.supplier_name,
    status: r.status,
    receiptStatus: r.receipt_status === 'partial' && (r.closed_shortage_total ?? 0) > 0 && r.resolved_line_count === r.line_count
      ? 'closed_short' : r.receipt_status,
    subtotal: r.subtotal ?? 0,
    taxTotal: r.tax_total ?? 0,
    grandTotal: r.grand_total ?? 0,
    lineCount: r.line_count ?? 0,
    note: r.note,
    version: r.version,
    approvedAt: r.approved_at ?? null,
    approvedBy: r.approved_by ?? null,
    approvedByName: r.approved_by_name ?? null,
    createdAt: r.created_at,
    createdBy: r.created_by,
    createdByName: r.created_by_name,
    updatedAt: r.updated_at,
  };
}

function getPoLines(orderId) {
  const defaultTolerancePct = getNumberSetting('po_underdelivery_tolerance_pct', 5);
  return db()
    .prepare(
      `SELECT l.*,
              i.code AS item_code, i.name AS item_name, i.lot_tracked, i.base_unit_id, i.underdelivery_tolerance_pct,
              u.code AS unit_code, u.name AS unit_name,
              bu.code AS base_unit_code
       FROM purchase_order_lines l
       JOIN items i ON i.id = l.item_id
       JOIN units u ON u.id = l.unit_id
       JOIN units bu ON bu.id = i.base_unit_id
       WHERE l.order_id = ?
       ORDER BY l.line_no, l.id`,
    )
    .all(orderId)
    .map((r) => {
      const baseQty = fromMilli(r.base_qty_milli);
      const receivedBaseQty = fromMilli(r.received_base_qty_milli);
      const closedBaseQty = fromMilli(r.closed_base_qty_milli ?? 0);
      const openRemainingMilli = Math.max(0, r.base_qty_milli - r.received_base_qty_milli - (r.closed_base_qty_milli ?? 0));
      const openRemainingBaseQty = fromMilli(openRemainingMilli);
      const underdeliveryTolerancePct = r.underdelivery_tolerance_pct ?? defaultTolerancePct;
      const shortagePct =
        r.base_qty_milli > 0 && r.received_base_qty_milli > 0 && openRemainingMilli > 0
          ? Math.round((openRemainingMilli / r.base_qty_milli) * 10000) / 100
          : 0;
      const withinUnderdeliveryTolerance =
        r.received_base_qty_milli > 0 && openRemainingMilli > 0 && shortagePct <= underdeliveryTolerancePct;
      const closeSuggestion = withinUnderdeliveryTolerance
        ? `Phần thiếu (${shortagePct}%) nằm trong dung sai cho phép (${underdeliveryTolerancePct}%). Có thể lập đề nghị đóng phần còn thiếu để duyệt.`
        : null;
      return {
        id: r.id,
        lineNo: r.line_no,
        itemId: r.item_id,
        itemCode: r.item_code,
        itemName: r.item_name,
        lotTracked: !!r.lot_tracked,
        unitId: r.unit_id,
        unitCode: r.unit_code,
        unitName: r.unit_name,
        baseUnitId: r.base_unit_id,
        baseUnitCode: r.base_unit_code,
        qty: fromMilli(r.qty_milli),
        ratio: r.ratio,
        baseQty,
        unitPrice: r.unit_price,
        taxRate: r.tax_rate,
        lineAmount: r.line_amount,
        taxAmount: r.tax_amount,
        receivedBaseQty,
        closedBaseQty,
        openRemainingBaseQty,
        underdeliveryTolerancePct,
        shortagePct,
        withinUnderdeliveryTolerance,
        closeSuggestion,
        note: r.note,
      };
    });
}

function getLinkedReceipts(orderId) {
  return db()
    .prepare(
      `SELECT d.id, d.doc_no AS docNo, d.doc_type AS docType, d.reason, d.doc_date AS docDate,
              COALESCE(d.posting_date, d.doc_date) AS postingDate, d.status, d.note,
              w.code AS warehouseCode, w.name AS warehouseName,
              (SELECT COALESCE(SUM(l.amount), 0) FROM inventory_document_lines l WHERE l.document_id = d.id) AS totalAmount
       FROM inventory_documents d
       JOIN warehouses w ON w.id = d.warehouse_id
       WHERE d.source_type = 'DMH' AND d.source_id = ?
       ORDER BY d.id ASC`,
    )
    .all(orderId);
}

function buildAuditSnapshot(orderId) {
  const raw = db().prepare(`${PO_SELECT} WHERE po.id = ?`).get(orderId);
  if (!raw) return null;
  return { ...mapPoHeader(raw), lines: getPoLines(orderId) };
}

function computeApprovalUiMeta(po, actor) {
  const level = po.status === 'pending_l1' ? 1 : po.status === 'pending_l2' ? 2 : null;
  const approvalMode = getApprovalMode('PURCHASE_ORDER', po.id, po.status);
  const level1Cfg = getApprovalRole('PURCHASE_ORDER', 1);
  const level2Cfg = getApprovalRole('PURCHASE_ORDER', 2);
  let canApproveNow = false;
  let cannotApproveReason = null;

  if (level) {
    const cfg = level === 1 ? level1Cfg : level2Cfg;
    const roleCodes = new Set((actor.roles ?? []).map((r) => r.code));
    if (isAdmin(actor)) {
      cannotApproveReason = 'Tài khoản ADMIN không được duyệt chứng từ (BR-D6).';
    } else if (!hasPermission(actor, 'PURCHASE_ORDER', 'approve')) {
      cannotApproveReason = 'Bạn không có quyền duyệt đơn mua hàng.';
    } else if (!cfg.roleId || !cfg.roleCode) {
      cannotApproveReason = `Chưa cấu hình vai trò duyệt cấp ${level} cho Đơn mua hàng.`;
    } else if (!roleCodes.has(cfg.roleCode)) {
      cannotApproveReason = `Cần vai trò "${cfg.roleName}" để duyệt cấp ${level}.`;
    } else if (actor.id === po.created_by || hasEditedDocument('PURCHASE_ORDER', 'purchase_orders', po.id, actor.id)) {
      cannotApproveReason = 'Người lập hoặc người từng sửa chứng từ không được duyệt (BR-D1).';
    } else if (level === 2 && getCurrentCycleL1ApproverId('PURCHASE_ORDER', po.id) === actor.id) {
      cannotApproveReason = 'Một người không được duyệt cả hai cấp (BR-D1).';
    } else {
      canApproveNow = true;
    }
  }
  return { pendingLevel: level, canApproveNow, cannotApproveReason, approvalConfig: { mode: approvalMode, level1: level1Cfg, level2: level2Cfg } };
}

export function listPurchaseOrders(filters, paging, actor) {
  if (!hasPermission(actor, 'PURCHASE_ORDER', 'view') && !hasPermission(actor, 'INV_RECEIPT', 'create')) {
    throw forbidden('Bạn không có quyền xem đơn mua hàng.');
  }
  const where = [];
  const params = [];
  if (filters.status) {
    where.push('po.status = ?');
    params.push(filters.status);
  }
  if (filters.receiptStatus) {
    where.push('po.receipt_status = ?');
    params.push(filters.receiptStatus);
  }
  if (filters.supplierId) {
    where.push('po.supplier_id = ?');
    params.push(filters.supplierId);
  }
  if (filters.createdBy) {
    where.push('po.created_by = ?');
    params.push(filters.createdBy);
  }
  if (filters.from) {
    where.push('COALESCE(po.posting_date, po.doc_date) >= ?');
    params.push(filters.from);
  }
  if (filters.to) {
    where.push('COALESCE(po.posting_date, po.doc_date) <= ?');
    params.push(filters.to);
  }
  if (filters.q) {
    const like = `%${filters.q}%`;
    where.push(
      `(po.doc_no LIKE ? OR po.note LIKE ? OR p.code LIKE ? OR p.name LIKE ?
        OR EXISTS (SELECT 1 FROM purchase_order_lines l JOIN items i ON i.id = l.item_id WHERE l.order_id = po.id AND (i.code LIKE ? OR i.name LIKE ?)))`,
    );
    params.push(like, like, like, like, like, like);
  }
  const SORT_COLS = {
    postingDate: 'COALESCE(po.posting_date, po.doc_date)',
    docDate: 'po.doc_date',
    docNo: 'po.doc_no',
    grandTotal: 'po.grand_total',
    status: 'po.status',
    createdAt: 'po.created_at',
  };
  const sortCol = SORT_COLS[filters.sortBy] || 'COALESCE(po.posting_date, po.doc_date)';
  const sortDir = filters.sortDir === 'asc' ? 'ASC' : 'DESC';

  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = db()
    .prepare(`SELECT COUNT(*) FROM purchase_orders po JOIN partners p ON p.id = po.supplier_id ${w}`)
    .pluck()
    .get(...params);
  const filteredTotalAmount =
    db()
      .prepare(`SELECT COALESCE(SUM(po.grand_total), 0) FROM purchase_orders po JOIN partners p ON p.id = po.supplier_id ${w}`)
      .pluck()
      .get(...params) ?? 0;
  const rawRows = db()
    .prepare(`${PO_SELECT} ${w} ORDER BY ${sortCol} ${sortDir}, po.id DESC LIMIT ? OFFSET ?`)
    .all(...params, paging.limit, paging.offset);
  const mapped = rawRows.map((r) => {
    const uiMeta = computeApprovalUiMeta(r, actor);
    return { ...mapPoHeader(r), pendingLevel: uiMeta.pendingLevel, canApproveNow: uiMeta.canApproveNow };
  });
  const rows = attachReferencesToRows('DMH', mapped, actor);
  return { rows, total, filteredTotalAmount };
}

export function getPurchaseOrder(id, actor) {
  const raw = db().prepare(`${PO_SELECT} WHERE po.id = ?`).get(id);
  if (!raw) throw notFound('Không tìm thấy đơn mua hàng.');
  if (
    !hasPermission(actor, 'PURCHASE_ORDER', 'view') &&
    !hasPermission(actor, 'PURCHASE_ORDER', 'approve') &&
    !hasPermission(actor, 'INV_RECEIPT', 'create')
  ) {
    throw forbidden('Bạn không có quyền xem đơn mua hàng.');
  }
  return {
    ...mapPoHeader(raw),
    ...computeApprovalUiMeta(raw, actor),
    lines: getPoLines(id),
    linkedReceipts: getLinkedReceipts(id),
    approvalHistories: getApprovalHistory('PURCHASE_ORDER', id),
    attachments: listEntityAttachmentsForDoc('purchase_orders', id),
  };
}

function preparePoHeaderAndLines(input) {
  const postingDate = input.postingDate ?? input.docDate;
  if (postingDate < input.docDate) {
    throw ruleViolation('BR-D8_POSTING_BEFORE_DOC_DATE', 'Ngày hạch toán không được nhỏ hơn ngày chứng từ.', [
      { field: 'postingDate', message: 'Ngày hạch toán phải >= ngày chứng từ.' },
    ]);
  }
  assertPeriodOpen(postingDate);

  const sup = db().prepare('SELECT id, status, is_supplier FROM partners WHERE id = ?').get(input.supplierId);
  if (!sup || sup.status !== 'active') {
    throw ruleViolation('INVALID_REF', 'Nhà cung cấp không tồn tại hoặc đã ngừng theo dõi.', [
      { field: 'supplierId', message: 'Nhà cung cấp không hợp lệ.' },
    ]);
  }
  if (!sup.is_supplier) {
    throw ruleViolation('INVALID_PARTNER_ROLE', 'Đối tác được chọn không phải là nhà cung cấp.', [
      { field: 'supplierId', message: 'Phải chọn nhà cung cấp.' },
    ]);
  }

  let subtotal = 0;
  let taxTotal = 0;
  const prepared = input.lines.map((l, idx) => {
    const item = db().prepare('SELECT id, code, base_unit_id, status FROM items WHERE id = ?').get(l.itemId);
    if (!item || item.status !== 'active') {
      throw ruleViolation('INVALID_REF', `Dòng ${idx + 1}: Mặt hàng không tồn tại hoặc đã ngừng theo dõi.`, [
        { field: `lines.${idx}.itemId`, message: 'Mặt hàng không hợp lệ.' },
      ]);
    }
    let ratio = 1;
    if (l.unitId !== item.base_unit_id) {
      const alt = db().prepare('SELECT ratio FROM item_units WHERE item_id = ? AND unit_id = ?').get(l.itemId, l.unitId);
      if (!alt) {
        throw ruleViolation('UNIT_NOT_OF_ITEM', `Dòng ${idx + 1}: Đơn vị tính không thuộc mặt hàng "${item.code}".`, [
          { field: `lines.${idx}.unitId`, message: 'Đơn vị không thuộc mặt hàng.' },
        ]);
      }
      ratio = alt.ratio;
    }
    const qtyMilli = toMilli(l.qty);
    const baseQtyMilli = toMilli(l.qty * ratio);
    const lineAmount = Math.round(l.qty * l.unitPrice);
    const taxAmount = Math.round((lineAmount * (l.taxRate ?? 0)) / 100);
    subtotal += lineAmount;
    taxTotal += taxAmount;
    return {
      lineNo: idx + 1,
      itemId: item.id,
      unitId: l.unitId,
      qtyMilli,
      ratio,
      baseQtyMilli,
      unitPrice: l.unitPrice,
      taxRate: l.taxRate ?? 0,
      lineAmount,
      taxAmount,
      note: l.note ?? '',
    };
  });

  return { postingDate, subtotal, taxTotal, grandTotal: subtotal + taxTotal, prepared };
}

function savePoLines(orderId, lines) {
  db().prepare('DELETE FROM purchase_order_lines WHERE order_id = ?').run(orderId);
  const ins = db().prepare(
    `INSERT INTO purchase_order_lines
      (order_id, line_no, item_id, unit_id, qty_milli, ratio, base_qty_milli, unit_price, tax_rate, line_amount, tax_amount, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const l of lines) {
    ins.run(orderId, l.lineNo, l.itemId, l.unitId, l.qtyMilli, l.ratio, l.baseQtyMilli, l.unitPrice, l.taxRate, l.lineAmount, l.taxAmount, l.note);
  }
}

export function createPurchaseOrder(input, actor, ip) {
  if (!hasPermission(actor, 'PURCHASE_ORDER', 'create')) {
    throw forbidden('Bạn không có quyền lập đơn mua hàng.');
  }
  let orderId;
  db().transaction(() => {
    const prep = preparePoHeaderAndLines(input);
    const docNo = nextDocNumber('DMH', input.docDate);
    orderId = Number(
      db()
        .prepare(
          `INSERT INTO purchase_orders
            (doc_no, doc_date, posting_date, expected_date, supplier_id, status, receipt_status,
             subtotal, tax_total, grand_total, note, version, created_by)
           VALUES (?, ?, ?, ?, ?, 'draft', 'not_received', ?, ?, ?, ?, 1, ?)`,
        )
        .run(
          docNo,
          input.docDate,
          prep.postingDate,
          input.expectedDate ?? null,
          input.supplierId,
          prep.subtotal,
          prep.taxTotal,
          prep.grandTotal,
          input.note,
          actor.id,
        ).lastInsertRowid,
    );
    savePoLines(orderId, prep.prepared);
    recordDocumentEditor('PURCHASE_ORDER', orderId, actor.id);
    writeAudit({
      userId: actor.id,
      action: 'DOC_CREATE',
      entity: 'purchase_orders',
      entityId: orderId,
      after: buildAuditSnapshot(orderId),
      ip,
    });
  })();
  return getPurchaseOrder(orderId, actor);
}

export function updatePurchaseOrder(id, input, actor, ip) {
  if (!hasPermission(actor, 'PURCHASE_ORDER', 'update')) {
    throw forbidden('Bạn không có quyền sửa đơn mua hàng.');
  }
  const existing = mustGetPoRaw(id);
  assertVersion(existing.version, input.version);
  if (existing.status === 'approved') {
    throw ruleViolation('BR07_POSTED_IMMUTABLE', 'Đơn mua hàng đã duyệt không thể sửa.');
  }
  if (existing.status === 'cancelled') {
    throw ruleViolation('DOC_CANCELLED', 'Đơn mua hàng đã hủy không thể sửa.');
  }
  if (actor.id !== existing.created_by) {
    throw ruleViolation('BR-D7_NOT_CREATOR', 'Chỉ người lập đơn mua hàng mới được sửa.');
  }
  assertPeriodOpen(existing.posting_date);

  db().transaction(() => {
    const before = buildAuditSnapshot(id);
    const prep = preparePoHeaderAndLines(input);
    db()
      .prepare(
        `UPDATE purchase_orders
         SET doc_date = ?, posting_date = ?, expected_date = ?, supplier_id = ?,
             subtotal = ?, tax_total = ?, grand_total = ?, note = ?,
             status = 'draft', version = version + 1, updated_at = ${NOW}, updated_by = ?
         WHERE id = ? AND version = ?`,
      )
      .run(
        input.docDate,
        prep.postingDate,
        input.expectedDate ?? null,
        input.supplierId,
        prep.subtotal,
        prep.taxTotal,
        prep.grandTotal,
        input.note,
        actor.id,
        id,
        existing.version,
      );
    savePoLines(id, prep.prepared);
    recordDocumentEditor('PURCHASE_ORDER', id, actor.id);
    writeAudit({
      userId: actor.id,
      action: 'DOC_UPDATE',
      entity: 'purchase_orders',
      entityId: id,
      before,
      after: buildAuditSnapshot(id),
      ip,
    });
  })();
  return getPurchaseOrder(id, actor);
}

export function submitPurchaseOrder(id, { version, comment }, actor, ip) {
  if (!hasPermission(actor, 'PURCHASE_ORDER', 'create') && !hasPermission(actor, 'PURCHASE_ORDER', 'update')) {
    throw forbidden('Bạn không có quyền gửi duyệt đơn mua hàng.');
  }
  const po = mustGetPoRaw(id);
  submitDocument({
    table: 'purchase_orders',
    doc: po,
    approvalDocType: 'PURCHASE_ORDER',
    actor,
    version,
    comment,
    ip,
    warehouseIds: [],
  });
  return getPurchaseOrder(id, actor);
}

export function approvePurchaseOrder(id, { version, comment }, actor, ip) {
  if (!hasPermission(actor, 'PURCHASE_ORDER', 'approve')) {
    throw forbidden('Bạn không có quyền duyệt đơn mua hàng.');
  }
  const po = mustGetPoRaw(id);
  approveDocument({
    table: 'purchase_orders',
    doc: po,
    approvalDocType: 'PURCHASE_ORDER',
    actor,
    version,
    comment,
    ip,
    finalStatus: 'approved',
    warehouseIds: [],
  });
  return getPurchaseOrder(id, actor);
}

export function rejectPurchaseOrder(id, { version, comment }, actor, ip) {
  if (!hasPermission(actor, 'PURCHASE_ORDER', 'approve')) {
    throw forbidden('Bạn không có quyền từ chối duyệt đơn mua hàng.');
  }
  const po = mustGetPoRaw(id);
  rejectDocument({
    table: 'purchase_orders',
    doc: po,
    approvalDocType: 'PURCHASE_ORDER',
    actor,
    version,
    comment,
    ip,
    warehouseIds: [],
  });
  return getPurchaseOrder(id, actor);
}

export function cancelPurchaseOrder(id, { version, comment }, actor, ip) {
  if (!hasPermission(actor, 'PURCHASE_ORDER', 'cancel')) {
    throw forbidden('Bạn không có quyền hủy đơn mua hàng.');
  }
  const po = mustGetPoRaw(id);
  cancelDocument({
    table: 'purchase_orders',
    doc: po,
    approvalDocType: 'PURCHASE_ORDER',
    actor,
    version,
    comment,
    ip,
    warehouseIds: [],
  });
  return getPurchaseOrder(id, actor);
}

/**
 * GĐ5 – Lấy các dòng còn lại chưa nhập kho của đơn mua đã duyệt (`GET /api/purchase-orders/:id/remaining`).
 * Tính cả các phiếu NK nháp/chờ duyệt/đã ghi sổ để khớp BR09.
 */
export function getPurchaseOrderRemaining(id, actor) {
  const po = getPurchaseOrder(id, actor);
  if (po.status !== 'approved') {
    throw ruleViolation('INVALID_STATUS', 'Chỉ tra cứu SL còn lại cho đơn mua hàng đã duyệt.');
  }
  const committedByItem = new Map(
    db()
      .prepare(
        `SELECT l.item_id, SUM(l.base_qty_milli) AS q
         FROM inventory_document_lines l
         JOIN inventory_documents d ON d.id = l.document_id
         WHERE d.source_type = 'DMH' AND d.source_id = ? AND d.doc_type = 'NK'
           AND d.reason = 'purchase' AND d.status <> 'cancelled'
         GROUP BY l.item_id`,
      )
      .all(id)
      .map((r) => [r.item_id, r.q]),
  );

  // Phân bổ lượng đã cam kết theo thứ tự dòng của cùng mặt hàng
  const leftToDeduct = new Map(committedByItem);
  const lines = po.lines.map((l) => {
    const orderedBaseMilli = toMilli(l.baseQty);
    const availDeduct = leftToDeduct.get(l.itemId) ?? 0;
    const committedHereMilli = Math.min(orderedBaseMilli, availDeduct);
    leftToDeduct.set(l.itemId, Math.max(0, availDeduct - committedHereMilli));
    const closedBaseMilli = toMilli(l.closedBaseQty ?? 0);
    const remainingBaseMilli = Math.max(0, orderedBaseMilli - committedHereMilli - closedBaseMilli);
    const remainingQty = l.ratio > 0 ? Number((fromMilli(remainingBaseMilli) / l.ratio).toFixed(3)) : 0;
    return {
      sourceLineId: l.id,
      lineNo: l.lineNo,
      itemId: l.itemId,
      itemCode: l.itemCode,
      itemName: l.itemName,
      lotTracked: l.lotTracked,
      unitId: l.unitId,
      unitCode: l.unitCode,
      baseUnitId: l.baseUnitId,
      baseUnitCode: l.baseUnitCode,
      ratio: l.ratio,
      orderedQty: l.qty,
      orderedBaseQty: l.baseQty,
      receivedBaseQty: l.receivedBaseQty,
      closedBaseQty: fromMilli(closedBaseMilli),
      committedBaseQty: fromMilli(committedHereMilli),
      remainingBaseQty: fromMilli(remainingBaseMilli),
      remainingQty,
      unitPrice: l.unitPrice,
    };
  });

  return {
    orderId: po.id,
    docNo: po.docNo,
    supplierId: po.supplierId,
    supplierCode: po.supplierCode,
    supplierName: po.supplierName,
    receiptStatus: po.receiptStatus,
    lines: lines.filter((l) => l.remainingBaseQty > 0),
    allLines: lines,
  };
}

/** TV7–TV8: Lịch sử đơn mua hàng (chỉ đọc). */
export function getPurchaseOrderHistory(id, actor) {
  mustGetPoRaw(id);
  if (!hasPermission(actor, 'PURCHASE_ORDER', 'view') && !hasPermission(actor, 'PURCHASE_ORDER', 'approve')) {
    throw forbidden('Bạn không có quyền xem lịch sử đơn mua hàng.');
  }
  const timeline = db()
    .prepare(
      `SELECT a.id, a.occurred_at AS occurredAt, a.user_id AS userId, u.full_name AS userName, u.username,
              a.action, a.before_json, a.after_json, a.ip
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.user_id
       WHERE a.entity = 'purchase_orders' AND a.entity_id = ?
       ORDER BY a.id ASC`,
    )
    .all(id)
    .map((r) => {
      const textCorrections = getTextCorrections('audit_logs', r.id);
      const before = applyJsonTextCorrections(r.before_json ? JSON.parse(r.before_json) : null, textCorrections, 'before_json');
      const after = applyJsonTextCorrections(r.after_json ? JSON.parse(r.after_json) : null, textCorrections, 'after_json');
      return {
        id: r.id,
        occurredAt: r.occurredAt,
        userId: r.userId,
        userName: r.userName,
        username: r.username,
        action: r.action,
        ip: r.ip,
        comment: after?.comment ?? (r.action === 'TEXT_ENCODING_CORRECTION'
          ? `${after?.fieldPath ?? 'Văn bản'}: ${after?.text ?? ''}`
          : ''),
        version: after?.version ?? before?.version ?? null,
        before,
        after,
      };
    });

  return {
    timeline,
    approvalHistories: getApprovalHistory('PURCHASE_ORDER', id),
    removedAttachments: listRemovedEntityAttachmentsForDoc('purchase_orders', id),
  };
}
