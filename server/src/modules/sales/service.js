import { getDb } from '../../db/connection.js';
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

const db = () => getDb();
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const today = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);

const SO_SELECT = `
  SELECT so.*,
         p.code AS customer_code, p.name AS customer_name,
         cu.full_name AS created_by_name,
         au.full_name AS approved_by_name,
         (SELECT COUNT(*) FROM sales_order_lines l WHERE l.order_id = so.id) AS line_count
  FROM sales_orders so
  JOIN partners p ON p.id = so.customer_id
  JOIN users cu ON cu.id = so.created_by
  LEFT JOIN users au ON au.id = so.approved_by`;

function mustGetSoRaw(id) {
  const row = db().prepare('SELECT * FROM sales_orders WHERE id = ?').get(id);
  if (!row) throw notFound('Không tìm thấy đơn bán hàng.');
  return row;
}

function mapSoHeader(r, shipping = saleShippingProgress(r.id)) {
  return {
    id: r.id,
    docNo: r.doc_no,
    docDate: r.doc_date,
    postingDate: r.posting_date ?? r.doc_date,
    expectedDate: r.expected_date ?? null,
    customerId: r.customer_id,
    customerCode: r.customer_code,
    customerName: r.customer_name,
    status: r.status,
    deliveryStatus: r.delivery_status,
    receivedStatus: shipping.receivedStatus,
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

function getSoLines(orderId) {
  return db()
    .prepare(
      `SELECT l.*,
              i.code AS item_code, i.name AS item_name, i.lot_tracked, i.base_unit_id,
              u.code AS unit_code, u.name AS unit_name,
              bu.code AS base_unit_code
       FROM sales_order_lines l
       JOIN items i ON i.id = l.item_id
       JOIN units u ON u.id = l.unit_id
       JOIN units bu ON bu.id = i.base_unit_id
       WHERE l.order_id = ?
       ORDER BY l.line_no, l.id`,
    )
    .all(orderId)
    .map((r) => ({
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
      baseQty: fromMilli(r.base_qty_milli),
      unitPrice: r.unit_price,
      taxRate: r.tax_rate,
      lineAmount: r.line_amount,
      taxAmount: r.tax_amount,
      deliveredBaseQty: fromMilli(r.delivered_base_qty_milli),
      note: r.note,
    }));
}

function getLinkedIssues(orderId) {
  return db()
    .prepare(
      `SELECT d.id, d.doc_no AS docNo, d.doc_type AS docType, d.reason, d.doc_date AS docDate,
              COALESCE(d.posting_date, d.doc_date) AS postingDate, d.status, d.note,
              w.code AS warehouseCode, w.name AS warehouseName,
              (SELECT COALESCE(SUM(l.amount), 0) FROM inventory_document_lines l WHERE l.document_id = d.id) AS totalAmount
       FROM inventory_documents d
       JOIN warehouses w ON w.id = d.warehouse_id
       WHERE d.source_type = 'DBH' AND d.source_id = ?
       ORDER BY d.id ASC`,
    )
    .all(orderId);
}

/**
 * BR05: Tính cảnh báo tồn khả dụng không đủ cho đơn bán (không giữ hàng, không chặn lưu).
 * Loại trừ các lô đã hết hạn / bị khóa / đang cách ly khi tính tồn khả dụng cho bán hàng.
 */
function computeStockWarnings(lines, refDate) {
  const curDate = refDate || today();
  const byItem = new Map();
  lines.forEach((l, idx) => {
    const cur = byItem.get(l.itemId) ?? {
      itemId: l.itemId,
      itemCode: l.itemCode,
      baseUnitCode: l.baseUnitCode,
      firstLineNo: idx + 1,
      requestedMilli: 0,
    };
    cur.requestedMilli += l.baseQtyMilli ?? toMilli(l.baseQty);
    byItem.set(l.itemId, cur);
  });

  const availStmt = db().prepare(
    `SELECT COALESCE(SUM(sb.qty_milli), 0)
     FROM stock_balances sb
     JOIN warehouses w ON w.id = sb.warehouse_id
     JOIN bins b ON b.id = sb.bin_id
     LEFT JOIN lots lt ON lt.id = sb.lot_id
     WHERE sb.item_id = ? AND sb.qty_milli > 0 AND w.status = 'active' AND b.status = 'active'
       AND (sb.lot_id IS NULL OR (lt.status = 'available' AND (lt.exp_date IS NULL OR lt.exp_date >= ?)))`,
  );

  const warnings = [];
  for (const g of byItem.values()) {
    const availMilli = availStmt.pluck().get(g.itemId, curDate) ?? 0;
    if (availMilli < g.requestedMilli) {
      warnings.push({
        code: 'BR05_INSUFFICIENT_AVAILABLE_STOCK',
        lineNo: g.firstLineNo,
        itemId: g.itemId,
        itemCode: g.itemCode,
        requestedBaseQty: fromMilli(g.requestedMilli),
        availableQty: fromMilli(availMilli),
        shortageQty: fromMilli(g.requestedMilli - availMilli),
        message: `Mặt hàng "${g.itemCode}": đặt ${fromMilli(g.requestedMilli)} ${g.baseUnitCode}, tồn khả dụng hiện có ${fromMilli(availMilli)} ${g.baseUnitCode} (thiếu ${fromMilli(g.requestedMilli - availMilli)} ${g.baseUnitCode}). Đơn vẫn được lưu và không tự động giữ hàng (nếu cần giữ hàng cho đơn, thao tác tại Kho → Giữ hàng).`,
      });
    }
  }
  return warnings;
}

function buildAuditSnapshot(orderId) {
  const raw = db().prepare(`${SO_SELECT} WHERE so.id = ?`).get(orderId);
  if (!raw) return null;
  return { ...mapSoHeader(raw), lines: getSoLines(orderId) };
}

function computeApprovalUiMeta(so, actor) {
  const level = so.status === 'pending_l1' ? 1 : so.status === 'pending_l2' ? 2 : null;
  const approvalMode = getApprovalMode('SALES_ORDER', so.id, so.status);
  const level1Cfg = getApprovalRole('SALES_ORDER', 1);
  const level2Cfg = getApprovalRole('SALES_ORDER', 2);
  let canApproveNow = false;
  let cannotApproveReason = null;

  if (level) {
    const cfg = level === 1 ? level1Cfg : level2Cfg;
    const roleCodes = new Set((actor.roles ?? []).map((r) => r.code));
    if (isAdmin(actor)) {
      cannotApproveReason = 'Tài khoản ADMIN không được duyệt chứng từ (BR-D6).';
    } else if (!hasPermission(actor, 'SALES_ORDER', 'approve')) {
      cannotApproveReason = 'Bạn không có quyền duyệt đơn bán hàng.';
    } else if (!cfg.roleId || !cfg.roleCode) {
      cannotApproveReason = `Chưa cấu hình vai trò duyệt cấp ${level} cho Đơn bán hàng.`;
    } else if (!roleCodes.has(cfg.roleCode)) {
      cannotApproveReason = `Cần vai trò "${cfg.roleName}" để duyệt cấp ${level}.`;
    } else if (actor.id === so.created_by || hasEditedDocument('SALES_ORDER', 'sales_orders', so.id, actor.id)) {
      cannotApproveReason = 'Người lập hoặc người từng sửa chứng từ không được duyệt (BR-D1).';
    } else if (level === 2 && getCurrentCycleL1ApproverId('SALES_ORDER', so.id) === actor.id) {
      cannotApproveReason = 'Một người không được duyệt cả hai cấp (BR-D1).';
    } else {
      canApproveNow = true;
    }
  }
  return { pendingLevel: level, canApproveNow, cannotApproveReason, approvalConfig: { mode: approvalMode, level1: level1Cfg, level2: level2Cfg } };
}

export function listSalesOrders(filters, paging, actor) {
  if (!hasPermission(actor, 'SALES_ORDER', 'view') && !hasPermission(actor, 'INV_ISSUE', 'create')) {
    throw forbidden('Bạn không có quyền xem đơn bán hàng.');
  }
  const where = [];
  const params = [];
  if (filters.status) {
    where.push('so.status = ?');
    params.push(filters.status);
  }
  if (filters.deliveryStatus) {
    where.push('so.delivery_status = ?');
    params.push(filters.deliveryStatus);
  }
  if (filters.customerId) {
    where.push('so.customer_id = ?');
    params.push(filters.customerId);
  }
  if (filters.createdBy) {
    where.push('so.created_by = ?');
    params.push(filters.createdBy);
  }
  if (filters.from) {
    where.push('COALESCE(so.posting_date, so.doc_date) >= ?');
    params.push(filters.from);
  }
  if (filters.to) {
    where.push('COALESCE(so.posting_date, so.doc_date) <= ?');
    params.push(filters.to);
  }
  if (filters.q) {
    const like = `%${filters.q}%`;
    where.push(
      `(so.doc_no LIKE ? OR so.note LIKE ? OR p.code LIKE ? OR p.name LIKE ?
        OR EXISTS (SELECT 1 FROM sales_order_lines l JOIN items i ON i.id = l.item_id WHERE l.order_id = so.id AND (i.code LIKE ? OR i.name LIKE ?)))`,
    );
    params.push(like, like, like, like, like, like);
  }
  const SORT_COLS = {
    postingDate: 'COALESCE(so.posting_date, so.doc_date)',
    docDate: 'so.doc_date',
    docNo: 'so.doc_no',
    grandTotal: 'so.grand_total',
    status: 'so.status',
    createdAt: 'so.created_at',
  };
  const sortCol = SORT_COLS[filters.sortBy] || 'COALESCE(so.posting_date, so.doc_date)';
  const sortDir = filters.sortDir === 'asc' ? 'ASC' : 'DESC';

  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = db()
    .prepare(`SELECT COUNT(*) FROM sales_orders so JOIN partners p ON p.id = so.customer_id ${w}`)
    .pluck()
    .get(...params);
  const filteredTotalAmount =
    db()
      .prepare(`SELECT COALESCE(SUM(so.grand_total), 0) FROM sales_orders so JOIN partners p ON p.id = so.customer_id ${w}`)
      .pluck()
      .get(...params) ?? 0;
  const rawRows = db()
    .prepare(`${SO_SELECT} ${w} ORDER BY ${sortCol} ${sortDir}, so.id DESC LIMIT ? OFFSET ?`)
    .all(...params, paging.limit, paging.offset);
  const mapped = rawRows.map((r) => {
    const uiMeta = computeApprovalUiMeta(r, actor);
    return { ...mapSoHeader(r), pendingLevel: uiMeta.pendingLevel, canApproveNow: uiMeta.canApproveNow };
  });
  const rows = attachReferencesToRows('DBH', mapped, actor);
  return { rows, total, filteredTotalAmount };
}

export function getSalesOrder(id, actor, extraWarnings = null) {
  const raw = db().prepare(`${SO_SELECT} WHERE so.id = ?`).get(id);
  if (!raw) throw notFound('Không tìm thấy đơn bán hàng.');
  if (
    !hasPermission(actor, 'SALES_ORDER', 'view') &&
    !hasPermission(actor, 'SALES_ORDER', 'approve') &&
    !hasPermission(actor, 'INV_ISSUE', 'create')
  ) {
    throw forbidden('Bạn không có quyền xem đơn bán hàng.');
  }
  const lines = getSoLines(id);
  const shipping = saleShippingProgress(id);
  const warnings =
    extraWarnings ?? (raw.status !== 'cancelled' && raw.delivery_status !== 'delivered' ? computeStockWarnings(lines, raw.posting_date) : []);
  return {
    ...mapSoHeader(raw, shipping),
    ...computeApprovalUiMeta(raw, actor),
    lines,
    linkedIssues: getLinkedIssues(id),
    shipping,
    approvalHistories: getApprovalHistory('SALES_ORDER', id),
    attachments: listEntityAttachmentsForDoc('sales_orders', id),
    warnings,
  };
}

function prepareSoHeaderAndLines(input) {
  const postingDate = input.postingDate ?? input.docDate;
  if (postingDate < input.docDate) {
    throw ruleViolation('BR-D8_POSTING_BEFORE_DOC_DATE', 'Ngày hạch toán không được nhỏ hơn ngày chứng từ.', [
      { field: 'postingDate', message: 'Ngày hạch toán phải >= ngày chứng từ.' },
    ]);
  }
  assertPeriodOpen(postingDate);

  const cust = db().prepare('SELECT id, status, is_customer FROM partners WHERE id = ?').get(input.customerId);
  if (!cust || cust.status !== 'active') {
    throw ruleViolation('INVALID_REF', 'Khách hàng không tồn tại hoặc đã ngừng theo dõi.', [
      { field: 'customerId', message: 'Khách hàng không hợp lệ.' },
    ]);
  }
  if (!cust.is_customer) {
    throw ruleViolation('INVALID_PARTNER_ROLE', 'Đối tác được chọn không phải là khách hàng.', [
      { field: 'customerId', message: 'Phải chọn khách hàng.' },
    ]);
  }

  let subtotal = 0;
  let taxTotal = 0;
  const prepared = input.lines.map((l, idx) => {
    const item = db()
      .prepare('SELECT i.id, i.code, i.base_unit_id, i.status, u.code AS base_unit_code FROM items i JOIN units u ON u.id = i.base_unit_id WHERE i.id = ?')
      .get(l.itemId);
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
      itemCode: item.code,
      baseUnitCode: item.base_unit_code,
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

  const warnings = computeStockWarnings(prepared, postingDate);
  return { postingDate, subtotal, taxTotal, grandTotal: subtotal + taxTotal, prepared, warnings };
}

function saveSoLines(orderId, lines) {
  db().prepare('DELETE FROM sales_order_lines WHERE order_id = ?').run(orderId);
  const ins = db().prepare(
    `INSERT INTO sales_order_lines
      (order_id, line_no, item_id, unit_id, qty_milli, ratio, base_qty_milli, unit_price, tax_rate, line_amount, tax_amount, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const l of lines) {
    ins.run(orderId, l.lineNo, l.itemId, l.unitId, l.qtyMilli, l.ratio, l.baseQtyMilli, l.unitPrice, l.taxRate, l.lineAmount, l.taxAmount, l.note);
  }
}

export function createSalesOrder(input, actor, ip) {
  if (!hasPermission(actor, 'SALES_ORDER', 'create')) {
    throw forbidden('Bạn không có quyền lập đơn bán hàng.');
  }
  let orderId;
  let warnings = [];
  db().transaction(() => {
    const prep = prepareSoHeaderAndLines(input);
    warnings = prep.warnings;
    const docNo = nextDocNumber('DBH', input.docDate);
    orderId = Number(
      db()
        .prepare(
          `INSERT INTO sales_orders
            (doc_no, doc_date, posting_date, expected_date, customer_id, status, delivery_status,
             subtotal, tax_total, grand_total, note, version, created_by)
           VALUES (?, ?, ?, ?, ?, 'draft', 'not_delivered', ?, ?, ?, ?, 1, ?)`,
        )
        .run(
          docNo,
          input.docDate,
          prep.postingDate,
          input.expectedDate ?? null,
          input.customerId,
          prep.subtotal,
          prep.taxTotal,
          prep.grandTotal,
          input.note,
          actor.id,
        ).lastInsertRowid,
    );
    saveSoLines(orderId, prep.prepared);
    recordDocumentEditor('SALES_ORDER', orderId, actor.id);
    writeAudit({
      userId: actor.id,
      action: 'DOC_CREATE',
      entity: 'sales_orders',
      entityId: orderId,
      after: buildAuditSnapshot(orderId),
      ip,
    });
  })();
  return getSalesOrder(orderId, actor, warnings);
}

export function updateSalesOrder(id, input, actor, ip) {
  if (!hasPermission(actor, 'SALES_ORDER', 'update')) {
    throw forbidden('Bạn không có quyền sửa đơn bán hàng.');
  }
  const existing = mustGetSoRaw(id);
  assertVersion(existing.version, input.version);
  if (existing.status === 'approved') {
    throw ruleViolation('BR07_POSTED_IMMUTABLE', 'Đơn bán hàng đã duyệt không thể sửa.');
  }
  if (existing.status === 'cancelled') {
    throw ruleViolation('DOC_CANCELLED', 'Đơn bán hàng đã hủy không thể sửa.');
  }
  if (actor.id !== existing.created_by) {
    throw ruleViolation('BR-D7_NOT_CREATOR', 'Chỉ người lập đơn bán hàng mới được sửa.');
  }
  assertPeriodOpen(existing.posting_date);

  let warnings = [];
  db().transaction(() => {
    const before = buildAuditSnapshot(id);
    const prep = prepareSoHeaderAndLines(input);
    warnings = prep.warnings;
    db()
      .prepare(
        `UPDATE sales_orders
         SET doc_date = ?, posting_date = ?, expected_date = ?, customer_id = ?,
             subtotal = ?, tax_total = ?, grand_total = ?, note = ?,
             status = 'draft', version = version + 1, updated_at = ${NOW}, updated_by = ?
         WHERE id = ? AND version = ?`,
      )
      .run(
        input.docDate,
        prep.postingDate,
        input.expectedDate ?? null,
        input.customerId,
        prep.subtotal,
        prep.taxTotal,
        prep.grandTotal,
        input.note,
        actor.id,
        id,
        existing.version,
      );
    saveSoLines(id, prep.prepared);
    recordDocumentEditor('SALES_ORDER', id, actor.id);
    writeAudit({
      userId: actor.id,
      action: 'DOC_UPDATE',
      entity: 'sales_orders',
      entityId: id,
      before,
      after: buildAuditSnapshot(id),
      ip,
    });
  })();
  return getSalesOrder(id, actor, warnings);
}

export function submitSalesOrder(id, { version, comment }, actor, ip) {
  if (!hasPermission(actor, 'SALES_ORDER', 'create') && !hasPermission(actor, 'SALES_ORDER', 'update')) {
    throw forbidden('Bạn không có quyền gửi duyệt đơn bán hàng.');
  }
  const so = mustGetSoRaw(id);
  submitDocument({
    table: 'sales_orders',
    doc: so,
    approvalDocType: 'SALES_ORDER',
    actor,
    version,
    comment,
    ip,
    warehouseIds: [],
  });
  return getSalesOrder(id, actor);
}

export function approveSalesOrder(id, { version, comment }, actor, ip) {
  if (!hasPermission(actor, 'SALES_ORDER', 'approve')) {
    throw forbidden('Bạn không có quyền duyệt đơn bán hàng.');
  }
  const so = mustGetSoRaw(id);
  approveDocument({
    table: 'sales_orders',
    doc: so,
    approvalDocType: 'SALES_ORDER',
    actor,
    version,
    comment,
    ip,
    finalStatus: 'approved',
    warehouseIds: [],
  });
  return getSalesOrder(id, actor);
}

export function rejectSalesOrder(id, { version, comment }, actor, ip) {
  if (!hasPermission(actor, 'SALES_ORDER', 'approve')) {
    throw forbidden('Bạn không có quyền từ chối duyệt đơn bán hàng.');
  }
  const so = mustGetSoRaw(id);
  rejectDocument({
    table: 'sales_orders',
    doc: so,
    approvalDocType: 'SALES_ORDER',
    actor,
    version,
    comment,
    ip,
    warehouseIds: [],
  });
  return getSalesOrder(id, actor);
}

export function cancelSalesOrder(id, { version, comment }, actor, ip) {
  if (!hasPermission(actor, 'SALES_ORDER', 'cancel')) {
    throw forbidden('Bạn không có quyền hủy đơn bán hàng.');
  }
  const so = mustGetSoRaw(id);
  cancelDocument({
    table: 'sales_orders',
    doc: so,
    approvalDocType: 'SALES_ORDER',
    actor,
    version,
    comment,
    ip,
    warehouseIds: [],
  });
  return getSalesOrder(id, actor);
}

/**
 * GĐ5 – Lấy các dòng còn lại chưa xuất kho của đơn bán đã duyệt (`GET /api/sales-orders/:id/remaining`).
 */
export function getSalesOrderRemaining(id, actor) {
  const so = getSalesOrder(id, actor);
  if (so.status !== 'approved') {
    throw ruleViolation('INVALID_STATUS', 'Chỉ tra cứu SL còn lại cho đơn bán hàng đã duyệt.');
  }
  const committedByItem = new Map(
    db()
      .prepare(
        `SELECT l.item_id, SUM(l.base_qty_milli) AS q
         FROM inventory_document_lines l
         JOIN inventory_documents d ON d.id = l.document_id
         WHERE d.source_type = 'DBH' AND d.source_id = ? AND d.doc_type = 'XK'
           AND d.reason = 'sales' AND d.status <> 'cancelled'
         GROUP BY l.item_id`,
      )
      .all(id)
      .map((r) => [r.item_id, r.q]),
  );

  const leftToDeduct = new Map(committedByItem);
  const lines = so.lines.map((l) => {
    const orderedBaseMilli = toMilli(l.baseQty);
    const availDeduct = leftToDeduct.get(l.itemId) ?? 0;
    const committedHereMilli = Math.min(orderedBaseMilli, availDeduct);
    leftToDeduct.set(l.itemId, Math.max(0, availDeduct - committedHereMilli));
    const remainingBaseMilli = Math.max(0, orderedBaseMilli - committedHereMilli);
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
      deliveredBaseQty: l.deliveredBaseQty,
      committedBaseQty: fromMilli(committedHereMilli),
      remainingBaseQty: fromMilli(remainingBaseMilli),
      remainingQty,
      unitPrice: l.unitPrice,
    };
  });

  return {
    orderId: so.id,
    docNo: so.docNo,
    customerId: so.customerId,
    customerCode: so.customerCode,
    customerName: so.customerName,
    deliveryStatus: so.deliveryStatus,
    lines: lines.filter((l) => l.remainingBaseQty > 0),
    allLines: lines,
  };
}

/** TV7–TV8: Lịch sử đơn bán hàng (chỉ đọc). */
export function getSalesOrderHistory(id, actor) {
  mustGetSoRaw(id);
  if (!hasPermission(actor, 'SALES_ORDER', 'view') && !hasPermission(actor, 'SALES_ORDER', 'approve')) {
    throw forbidden('Bạn không có quyền xem lịch sử đơn bán hàng.');
  }
  const timeline = db()
    .prepare(
      `SELECT a.id, a.occurred_at AS occurredAt, a.user_id AS userId, u.full_name AS userName, u.username,
              a.action, a.before_json, a.after_json, a.ip
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.user_id
       WHERE a.entity = 'sales_orders' AND a.entity_id = ?
       ORDER BY a.id ASC`,
    )
    .all(id)
    .map((r) => {
      const before = r.before_json ? JSON.parse(r.before_json) : null;
      const after = r.after_json ? JSON.parse(r.after_json) : null;
      return {
        id: r.id,
        occurredAt: r.occurredAt,
        userId: r.userId,
        userName: r.userName,
        username: r.username,
        action: r.action,
        ip: r.ip,
        comment: after?.comment ?? '',
        version: after?.version ?? before?.version ?? null,
        before,
        after,
      };
    });

  return {
    timeline,
    approvalHistories: getApprovalHistory('SALES_ORDER', id),
    removedAttachments: listRemovedEntityAttachmentsForDoc('sales_orders', id),
  };
}
import { saleShippingProgress } from '../operations/deliveryReceipts.js';
