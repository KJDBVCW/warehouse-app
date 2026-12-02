import { getDb } from '../../db/connection.js';
import { getNumberSetting } from '../../core/settings.js';
import { forbidden, notFound, ruleViolation } from '../../core/errors/index.js';
import { writeAudit } from '../../core/audit.js';
import { nextDocNumber } from '../../core/numbering.js';
import { assertPeriodOpen } from '../../core/periods.js';
import { fromMilli, toMilli } from '../../core/qty.js';
import { allowedWarehouseIds, assertWarehouseAccess, canUseWarehouse } from '../../core/warehouseScope.js';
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
import { attachReferencesToRows } from '../documents/references.js';

const db = () => getDb();
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

const ORDER_SELECT = `
  SELECT p.*,
         i.code AS item_code, i.name AS item_name, i.base_unit_id, u.code AS base_unit_code, u.name AS base_unit_name,
         i.lot_tracked AS item_lot_tracked, i.planned_cost AS item_planned_cost,
         mw.code AS material_warehouse_code, mw.name AS material_warehouse_name,
         fw.code AS finished_warehouse_code, fw.name AS finished_warehouse_name,
         cu.full_name AS created_by_name,
         au.full_name AS approved_by_name,
         clu.full_name AS closed_by_name,
         COALESCE((
           SELECT SUM(sl.qty_in_milli) FROM stock_ledger sl
           JOIN inventory_documents d ON d.id = sl.document_id
           WHERE d.source_type = 'LSX' AND d.source_id = p.id AND d.doc_type = 'NK'
             AND d.reason = 'production_finished' AND d.status = 'posted'
         ), 0) AS finished_qty_milli,
         COALESCE((
           SELECT SUM(sl.qty_in_milli) FROM stock_ledger sl
           JOIN inventory_documents d ON d.id = sl.document_id
           WHERE d.source_type = 'LSX' AND d.source_id = p.id AND d.doc_type = 'NK'
             AND d.reason = 'production_scrap' AND d.status = 'posted'
         ), 0) AS scrap_qty_milli
  FROM production_orders p
  JOIN items i ON i.id = p.item_id
  JOIN units u ON u.id = i.base_unit_id
  JOIN warehouses mw ON mw.id = p.material_warehouse_id
  JOIN warehouses fw ON fw.id = p.finished_warehouse_id
  JOIN users cu ON cu.id = p.created_by
  LEFT JOIN users au ON au.id = p.approved_by
  LEFT JOIN users clu ON clu.id = p.closed_by`;

function mustGetOrderRaw(id) {
  const row = db().prepare('SELECT * FROM production_orders WHERE id = ?').get(id);
  if (!row) throw notFound('Không tìm thấy lệnh sản xuất.');
  return row;
}

function mapOrderHeader(r) {
  return {
    id: r.id,
    docNo: r.doc_no,
    docDate: r.doc_date,
    postingDate: r.posting_date ?? r.doc_date,
    itemId: r.item_id,
    itemCode: r.item_code,
    itemName: r.item_name,
    baseUnitId: r.base_unit_id,
    baseUnitCode: r.base_unit_code,
    baseUnitName: r.base_unit_name,
    itemLotTracked: !!r.item_lot_tracked,
    itemPlannedCost: r.item_planned_cost ?? 0,
    bomId: r.bom_id,
    plannedQty: fromMilli(r.planned_qty_milli),
    finishedQty: fromMilli(r.finished_qty_milli ?? 0),
    scrapQty: fromMilli(r.scrap_qty_milli ?? 0),
    materialWarehouseId: r.material_warehouse_id,
    materialWarehouseCode: r.material_warehouse_code,
    materialWarehouseName: r.material_warehouse_name,
    finishedWarehouseId: r.finished_warehouse_id,
    finishedWarehouseCode: r.finished_warehouse_code,
    finishedWarehouseName: r.finished_warehouse_name,
    status: r.status,
    lotSeq: r.lot_seq ?? 0,
    note: r.note,
    version: r.version,
    approvedAt: r.approved_at ?? null,
    approvedBy: r.approved_by ?? null,
    approvedByName: r.approved_by_name ?? null,
    closedAt: r.closed_at ?? null,
    closedBy: r.closed_by ?? null,
    closedByName: r.closed_by_name ?? null,
    closeNote: r.close_note ?? '',
    createdAt: r.created_at,
    createdBy: r.created_by,
    createdByName: r.created_by_name,
    updatedAt: r.updated_at,
  };
}

function getOrderMaterials(orderId) {
  return db()
    .prepare(
      `SELECT m.*, i.code AS item_code, i.name AS item_name, i.lot_tracked, i.base_unit_id,
              u.code AS unit_code, u.name AS unit_name, bu.code AS base_unit_code,
              COALESCE((SELECT iu.ratio FROM item_units iu WHERE iu.item_id = m.item_id AND iu.unit_id = m.unit_id), 1) AS ratio
       FROM production_order_materials m
       JOIN items i ON i.id = m.item_id
       JOIN units u ON u.id = m.unit_id
       JOIN units bu ON bu.id = i.base_unit_id
       WHERE m.order_id = ?
       ORDER BY m.id ASC`,
    )
    .all(orderId)
    .map((r) => {
      const ratio = r.unit_id === r.base_unit_id ? 1 : r.ratio;
      const bomBaseQtyMilli = Math.round(r.bom_qty_milli * ratio);
      const netUsedMilli = r.issued_qty_milli - r.returned_qty_milli;
      const diffMilli = netUsedMilli - bomBaseQtyMilli;
      return {
        id: r.id,
        itemId: r.item_id,
        itemCode: r.item_code,
        itemName: r.item_name,
        lotTracked: !!r.lot_tracked,
        unitId: r.unit_id,
        unitCode: r.unit_code,
        unitName: r.unit_name,
        baseUnitId: r.base_unit_id,
        baseUnitCode: r.base_unit_code,
        ratio,
        bomQty: fromMilli(r.bom_qty_milli),
        bomBaseQty: fromMilli(bomBaseQtyMilli),
        issuedQty: fromMilli(r.issued_qty_milli),
        returnedQty: fromMilli(r.returned_qty_milli),
        netUsedQty: fromMilli(netUsedMilli),
        varianceQty: fromMilli(diffMilli),
        variancePct: bomBaseQtyMilli > 0 ? Number(((diffMilli / bomBaseQtyMilli) * 100).toFixed(2)) : null,
      };
    });
}

function getLinkedDocuments(orderId) {
  return db()
    .prepare(
      `SELECT d.id, d.doc_no AS docNo, d.doc_type AS docType, d.reason, d.doc_date AS docDate,
              COALESCE(d.posting_date, d.doc_date) AS postingDate, d.status, d.note,
              w.code AS warehouseCode, w.name AS warehouseName,
              (SELECT COALESCE(SUM(l.amount), 0) FROM inventory_document_lines l WHERE l.document_id = d.id) AS totalAmount
       FROM inventory_documents d
       JOIN warehouses w ON w.id = d.warehouse_id
       WHERE d.source_type = 'LSX' AND d.source_id = ?
       ORDER BY d.id ASC`,
    )
    .all(orderId);
}

function buildAuditSnapshot(orderId) {
  const raw = db().prepare(`${ORDER_SELECT} WHERE p.id = ?`).get(orderId);
  if (!raw) return null;
  return { ...mapOrderHeader(raw), materials: getOrderMaterials(orderId) };
}

function computeApprovalUiMeta(order, actor) {
  const level = order.status === 'pending_l1' ? 1 : order.status === 'pending_l2' ? 2 : null;
  const approvalMode = getApprovalMode('PRODUCTION_ORDER', order.id, order.status);
  const level1Cfg = getApprovalRole('PRODUCTION_ORDER', 1);
  const level2Cfg = getApprovalRole('PRODUCTION_ORDER', 2);
  let canApproveNow = false;
  let cannotApproveReason = null;

  if (level) {
    const cfg = level === 1 ? level1Cfg : level2Cfg;
    const roleCodes = new Set((actor.roles ?? []).map((r) => r.code));
    if (isAdmin(actor)) {
      cannotApproveReason = 'Tài khoản ADMIN không được duyệt chứng từ (BR-D6).';
    } else if (!hasPermission(actor, 'PRODUCTION_ORDER', 'approve')) {
      cannotApproveReason = 'Bạn không có quyền duyệt lệnh sản xuất.';
    } else if (!canUseWarehouse(actor, order.material_warehouse_id) || !canUseWarehouse(actor, order.finished_warehouse_id)) {
      cannotApproveReason = 'Bạn phải được phân quyền trên cả kho NVL và kho thành phẩm của lệnh.';
    } else if (!cfg.roleId || !cfg.roleCode) {
      cannotApproveReason = `Chưa cấu hình vai trò duyệt cấp ${level} cho Lệnh sản xuất.`;
    } else if (!roleCodes.has(cfg.roleCode)) {
      cannotApproveReason = `Cần vai trò "${cfg.roleName}" để duyệt cấp ${level}.`;
    } else if (actor.id === order.created_by || hasEditedDocument('PRODUCTION_ORDER', 'production_orders', order.id, actor.id)) {
      cannotApproveReason = 'Người lập hoặc người từng sửa chứng từ không được duyệt (BR-D1).';
    } else if (level === 2 && getCurrentCycleL1ApproverId('PRODUCTION_ORDER', order.id) === actor.id) {
      cannotApproveReason = 'Một người không được duyệt cả hai cấp (BR-D1).';
    } else {
      canApproveNow = true;
    }
  }
  return { pendingLevel: level, canApproveNow, cannotApproveReason, approvalConfig: { mode: approvalMode, level1: level1Cfg, level2: level2Cfg } };
}

function assertViewAccess(actor, order) {
  if (!canUseWarehouse(actor, order.material_warehouse_id) && !canUseWarehouse(actor, order.finished_warehouse_id)) {
    assertWarehouseAccess(actor, order.material_warehouse_id);
  }
}

export function listProductionOrders(filters, paging, actor) {
  if (!hasPermission(actor, 'PRODUCTION_ORDER', 'view')) {
    throw forbidden('Bạn không có quyền xem lệnh sản xuất.');
  }
  const where = [];
  const params = [];

  if (filters.warehouseId) {
    assertWarehouseAccess(actor, filters.warehouseId);
    where.push('(p.material_warehouse_id = ? OR p.finished_warehouse_id = ?)');
    params.push(filters.warehouseId, filters.warehouseId);
  } else {
    const allowed = allowedWarehouseIds(actor);
    if (allowed !== null) {
      const ph = allowed.map(() => '?').join(',') || 'NULL';
      where.push(`(p.material_warehouse_id IN (${ph}) OR p.finished_warehouse_id IN (${ph}))`);
      params.push(...allowed, ...allowed);
    }
  }
  if (filters.status) {
    where.push('p.status = ?');
    params.push(filters.status);
  }
  if (filters.itemId) {
    where.push('p.item_id = ?');
    params.push(filters.itemId);
  }
  if (filters.createdBy) {
    where.push('p.created_by = ?');
    params.push(filters.createdBy);
  }
  if (filters.from) {
    where.push('COALESCE(p.posting_date, p.doc_date) >= ?');
    params.push(filters.from);
  }
  if (filters.to) {
    where.push('COALESCE(p.posting_date, p.doc_date) <= ?');
    params.push(filters.to);
  }
  if (filters.q) {
    const like = `%${filters.q}%`;
    where.push(
      `(p.doc_no LIKE ? OR p.note LIKE ? OR i.code LIKE ? OR i.name LIKE ?
        OR EXISTS (SELECT 1 FROM production_order_materials m JOIN items mi ON mi.id = m.item_id WHERE m.order_id = p.id AND (mi.code LIKE ? OR mi.name LIKE ?)))`,
    );
    params.push(like, like, like, like, like, like);
  }
  const SORT_COLS = {
    postingDate: 'COALESCE(p.posting_date, p.doc_date)',
    docDate: 'p.doc_date',
    docNo: 'p.doc_no',
    plannedQty: 'p.planned_qty_milli',
    status: 'p.status',
    createdAt: 'p.created_at',
  };
  const sortCol = SORT_COLS[filters.sortBy] || 'COALESCE(p.posting_date, p.doc_date)';
  const sortDir = filters.sortDir === 'asc' ? 'ASC' : 'DESC';

  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = db()
    .prepare(`SELECT COUNT(*) FROM production_orders p JOIN items i ON i.id = p.item_id ${w}`)
    .pluck()
    .get(...params);
  const rawRows = db()
    .prepare(`${ORDER_SELECT} ${w} ORDER BY ${sortCol} ${sortDir}, p.id DESC LIMIT ? OFFSET ?`)
    .all(...params, paging.limit, paging.offset);
  const mapped = rawRows.map((r) => {
    const uiMeta = computeApprovalUiMeta(r, actor);
    return { ...mapOrderHeader(r), pendingLevel: uiMeta.pendingLevel, canApproveNow: uiMeta.canApproveNow };
  });
  const rows = attachReferencesToRows('LSX', mapped, actor);
  return { rows, total };
}

export function getProductionOrder(id, actor) {
  const raw = db().prepare(`${ORDER_SELECT} WHERE p.id = ?`).get(id);
  if (!raw) throw notFound('Không tìm thấy lệnh sản xuất.');
  if (!hasPermission(actor, 'PRODUCTION_ORDER', 'view') && !hasPermission(actor, 'PRODUCTION_ORDER', 'approve')) {
    throw forbidden('Bạn không có quyền xem lệnh sản xuất.');
  }
  assertViewAccess(actor, raw);
  return {
    ...mapOrderHeader(raw),
    ...computeApprovalUiMeta(raw, actor),
    materials: getOrderMaterials(id),
    linkedDocuments: getLinkedDocuments(id),
    approvalHistories: getApprovalHistory('PRODUCTION_ORDER', id),
  };
}

function prepareProductionOrder(input) {
  const postingDate = input.postingDate ?? input.docDate;
  if (postingDate < input.docDate) {
    throw ruleViolation('BR-D8_POSTING_BEFORE_DOC_DATE', 'Ngày hạch toán không được nhỏ hơn ngày chứng từ.', [
      { field: 'postingDate', message: 'Ngày hạch toán phải lớn hơn hoặc bằng ngày chứng từ.' },
    ]);
  }
  assertPeriodOpen(postingDate);

  const item = db().prepare('SELECT id, code, name, item_type, status FROM items WHERE id = ?').get(input.itemId);
  if (!item || item.status !== 'active') {
    throw ruleViolation('INVALID_REF', 'Thành phẩm không tồn tại hoặc đã ngừng theo dõi.', [
      { field: 'itemId', message: 'Thành phẩm không hợp lệ.' },
    ]);
  }

  const matWh = db().prepare('SELECT id, status FROM warehouses WHERE id = ?').get(input.materialWarehouseId);
  if (!matWh || matWh.status !== 'active') {
    throw ruleViolation('INVALID_REF', 'Kho NVL không tồn tại hoặc đã ngừng theo dõi.', [
      { field: 'materialWarehouseId', message: 'Kho NVL không hợp lệ.' },
    ]);
  }
  const finWh = db().prepare('SELECT id, status FROM warehouses WHERE id = ?').get(input.finishedWarehouseId);
  if (!finWh || finWh.status !== 'active') {
    throw ruleViolation('INVALID_REF', 'Kho thành phẩm không tồn tại hoặc đã ngừng theo dõi.', [
      { field: 'finishedWarehouseId', message: 'Kho thành phẩm không hợp lệ.' },
    ]);
  }

  // Tìm định mức sản xuất đang hiệu lực (BR13)
  let bom;
  if (input.bomId) {
    bom = db().prepare("SELECT * FROM boms WHERE id = ? AND item_id = ? AND bom_type = 'production'").get(input.bomId, item.id);
    if (!bom) {
      throw ruleViolation('BOM_NOT_FOUND', 'Định mức sản xuất không tồn tại hoặc không khớp thành phẩm.', [
        { field: 'bomId', message: 'Định mức không hợp lệ.' },
      ]);
    }
    if (!bom.is_active) {
      throw ruleViolation('BOM_INACTIVE', 'Định mức đã ngừng hiệu lực, chỉ chọn định mức đang hiệu lực.', [
        { field: 'bomId', message: 'Định mức không còn hiệu lực.' },
      ]);
    }
  } else {
    bom = db()
      .prepare("SELECT * FROM boms WHERE item_id = ? AND bom_type = 'production' AND is_active = 1 LIMIT 1")
      .get(item.id);
    if (!bom) {
      throw ruleViolation('BOM_NOT_FOUND', `Thành phẩm "${item.code}" chưa có định mức sản xuất đang hiệu lực.`, [
        { field: 'itemId', message: 'Chưa có định mức sản xuất hiệu lực.' },
      ]);
    }
  }

  const bomLines = db().prepare('SELECT * FROM bom_lines WHERE bom_id = ? ORDER BY id ASC').all(bom.id);
  if (!bomLines.length) {
    throw ruleViolation('BOM_EMPTY', 'Định mức sản xuất chưa có dòng nguyên vật liệu.');
  }

  const plannedQtyMilli = toMilli(input.plannedQty);
  const factor = input.plannedQty / fromMilli(bom.base_qty_milli);
  const materials = bomLines.map((l) => {
    const qtyMilli = Math.max(1, Math.round(l.qty_milli * factor));
    return { itemId: l.item_id, unitId: l.unit_id, bomQtyMilli: qtyMilli };
  });

  return { postingDate, bomId: bom.id, plannedQtyMilli, materials };
}

function saveMaterials(orderId, materials) {
  db().prepare('DELETE FROM production_order_materials WHERE order_id = ?').run(orderId);
  const ins = db().prepare(
    'INSERT INTO production_order_materials (order_id, item_id, unit_id, bom_qty_milli) VALUES (?, ?, ?, ?)',
  );
  for (const m of materials) ins.run(orderId, m.itemId, m.unitId, m.bomQtyMilli);
}

export function createProductionOrder(input, actor, ip) {
  if (!hasPermission(actor, 'PRODUCTION_ORDER', 'create')) {
    throw forbidden('Bạn không có quyền lập lệnh sản xuất.');
  }
  assertWarehouseAccess(actor, input.materialWarehouseId);
  assertWarehouseAccess(actor, input.finishedWarehouseId);

  let orderId;
  db().transaction(() => {
    const prep = prepareProductionOrder(input);
    const docNo = nextDocNumber('LSX', input.docDate);
    orderId = Number(
      db()
        .prepare(
          `INSERT INTO production_orders
            (doc_no, doc_date, posting_date, item_id, bom_id, planned_qty_milli,
             material_warehouse_id, finished_warehouse_id, status, note, version, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, 1, ?)`,
        )
        .run(
          docNo,
          input.docDate,
          prep.postingDate,
          input.itemId,
          prep.bomId,
          prep.plannedQtyMilli,
          input.materialWarehouseId,
          input.finishedWarehouseId,
          input.note,
          actor.id,
        ).lastInsertRowid,
    );
    saveMaterials(orderId, prep.materials);
    recordDocumentEditor('PRODUCTION_ORDER', orderId, actor.id);
    writeAudit({
      userId: actor.id,
      action: 'DOC_CREATE',
      entity: 'production_orders',
      entityId: orderId,
      after: buildAuditSnapshot(orderId),
      ip,
    });
  })();

  return getProductionOrder(orderId, actor);
}

export function updateProductionOrder(id, input, actor, ip) {
  if (!hasPermission(actor, 'PRODUCTION_ORDER', 'update')) {
    throw forbidden('Bạn không có quyền sửa lệnh sản xuất.');
  }
  const existing = mustGetOrderRaw(id);
  assertVersion(existing.version, input.version);
  if (existing.status === 'approved' || existing.status === 'closed') {
    throw ruleViolation('BR07_POSTED_IMMUTABLE', 'Lệnh sản xuất đã duyệt hoặc đã đóng không thể sửa.');
  }
  if (existing.status === 'cancelled') {
    throw ruleViolation('DOC_CANCELLED', 'Lệnh sản xuất đã hủy không thể sửa.');
  }
  if (actor.id !== existing.created_by) {
    throw ruleViolation('BR-D7_NOT_CREATOR', 'Chỉ người lập lệnh sản xuất mới được sửa.');
  }

  assertWarehouseAccess(actor, existing.material_warehouse_id);
  assertWarehouseAccess(actor, existing.finished_warehouse_id);
  assertWarehouseAccess(actor, input.materialWarehouseId);
  assertWarehouseAccess(actor, input.finishedWarehouseId);
  assertPeriodOpen(existing.posting_date);

  db().transaction(() => {
    const before = buildAuditSnapshot(id);
    const prep = prepareProductionOrder(input);
    db()
      .prepare(
        `UPDATE production_orders
         SET doc_date = ?, posting_date = ?, item_id = ?, bom_id = ?, planned_qty_milli = ?,
             material_warehouse_id = ?, finished_warehouse_id = ?, note = ?, status = 'draft',
             version = version + 1, updated_at = ${NOW}, updated_by = ?
         WHERE id = ? AND version = ?`,
      )
      .run(
        input.docDate,
        prep.postingDate,
        input.itemId,
        prep.bomId,
        prep.plannedQtyMilli,
        input.materialWarehouseId,
        input.finishedWarehouseId,
        input.note,
        actor.id,
        id,
        existing.version,
      );
    saveMaterials(id, prep.materials);
    recordDocumentEditor('PRODUCTION_ORDER', id, actor.id);
    writeAudit({
      userId: actor.id,
      action: 'DOC_UPDATE',
      entity: 'production_orders',
      entityId: id,
      before,
      after: buildAuditSnapshot(id),
      ip,
    });
  })();

  return getProductionOrder(id, actor);
}

export function submitProductionOrder(id, { version, comment }, actor, ip) {
  if (!hasPermission(actor, 'PRODUCTION_ORDER', 'create') && !hasPermission(actor, 'PRODUCTION_ORDER', 'update')) {
    throw forbidden('Bạn không có quyền gửi duyệt lệnh sản xuất.');
  }
  const order = mustGetOrderRaw(id);
  submitDocument({
    table: 'production_orders',
    doc: order,
    approvalDocType: 'PRODUCTION_ORDER',
    actor,
    version,
    comment,
    ip,
    warehouseIds: [order.material_warehouse_id, order.finished_warehouse_id],
  });
  return getProductionOrder(id, actor);
}

export function approveProductionOrder(id, { version, comment }, actor, ip) {
  if (!hasPermission(actor, 'PRODUCTION_ORDER', 'approve')) {
    throw forbidden('Bạn không có quyền duyệt lệnh sản xuất.');
  }
  const order = mustGetOrderRaw(id);
  approveDocument({
    table: 'production_orders',
    doc: order,
    approvalDocType: 'PRODUCTION_ORDER',
    actor,
    version,
    comment,
    ip,
    finalStatus: 'approved',
    warehouseIds: [order.material_warehouse_id, order.finished_warehouse_id],
  });
  return getProductionOrder(id, actor);
}

export function rejectProductionOrder(id, { version, comment }, actor, ip) {
  if (!hasPermission(actor, 'PRODUCTION_ORDER', 'approve')) {
    throw forbidden('Bạn không có quyền từ chối duyệt lệnh sản xuất.');
  }
  const order = mustGetOrderRaw(id);
  rejectDocument({
    table: 'production_orders',
    doc: order,
    approvalDocType: 'PRODUCTION_ORDER',
    actor,
    version,
    comment,
    ip,
    warehouseIds: [order.material_warehouse_id, order.finished_warehouse_id],
  });
  return getProductionOrder(id, actor);
}

export function cancelProductionOrder(id, { version, comment }, actor, ip) {
  if (!hasPermission(actor, 'PRODUCTION_ORDER', 'cancel')) {
    throw forbidden('Bạn không có quyền hủy lệnh sản xuất.');
  }
  const order = mustGetOrderRaw(id);
  cancelDocument({
    table: 'production_orders',
    doc: order,
    approvalDocType: 'PRODUCTION_ORDER',
    actor,
    version,
    comment,
    ip,
    warehouseIds: [order.material_warehouse_id, order.finished_warehouse_id],
  });
  return getProductionOrder(id, actor);
}

/**
 * GĐ4 – Đóng lệnh sản xuất (BR16):
 * - Chỉ đóng được lệnh ở trạng thái `approved`.
 * - Không còn phiếu nháp / chờ duyệt nào liên kết lệnh (`BR16_OPEN_DOCS_EXIST`).
 * - Sau khi đóng không thể lập thêm phiếu xuất NVL / nhập TP / phế liệu / trả NVL cho lệnh.
 */
export function closeProductionOrder(id, { version, comment }, actor, ip) {
  if (!hasPermission(actor, 'PRODUCTION_ORDER', 'run')) {
    throw forbidden('Bạn không có quyền đóng lệnh sản xuất.');
  }
  const order = mustGetOrderRaw(id);
  assertVersion(order.version, version);
  assertWarehouseAccess(actor, order.material_warehouse_id);
  assertWarehouseAccess(actor, order.finished_warehouse_id);

  if (order.status === 'closed') {
    throw ruleViolation('BR16_PRODUCTION_ORDER_CLOSED', 'Lệnh sản xuất đã được đóng trước đó.');
  }
  if (order.status !== 'approved') {
    throw ruleViolation('INVALID_STATUS', 'Chỉ có thể đóng lệnh sản xuất đã được duyệt.');
  }

  const openDocs = db()
    .prepare(
      `SELECT id, doc_no, doc_type, status FROM inventory_documents
       WHERE source_type = 'LSX' AND source_id = ? AND status IN ('draft', 'pending_l1', 'pending_l2')`,
    )
    .all(id);
  if (openDocs.length) {
    const list = openDocs.map((d) => `${d.doc_no} (${d.status})`).join(', ');
    throw ruleViolation(
      'BR16_OPEN_DOCS_EXIST',
      `Lệnh sản xuất còn ${openDocs.length} phiếu chưa hoàn tất (${list}). Hãy duyệt hoặc hủy hết trước khi đóng lệnh.`,
    );
  }

  db().transaction(() => {
    const updated = db()
      .prepare(
        `UPDATE production_orders
         SET status = 'closed', closed_at = ${NOW}, closed_by = ?, close_note = ?,
             version = version + 1, updated_at = ${NOW}, updated_by = ?
         WHERE id = ? AND version = ?`,
      )
      .run(actor.id, comment ?? '', actor.id, id, order.version);
    if (updated.changes !== 1) {
      throw ruleViolation('CONFLICT_VERSION', 'Lệnh sản xuất vừa được thay đổi bởi thao tác khác.');
    }
    writeAudit({
      userId: actor.id,
      action: 'PROD_ORDER_CLOSE',
      entity: 'production_orders',
      entityId: id,
      before: { docNo: order.doc_no, status: order.status, version: order.version },
      after: { docNo: order.doc_no, status: 'closed', version: order.version + 1, comment: comment ?? '' },
      ip,
    });
  })();

  return getProductionOrder(id, actor);
}

/** GĐ4 – Báo cáo định mức so với thực tế theo từng NVL của lệnh sản xuất. */
export function getProductionOrderVariance(id, actor) {
  const order = getProductionOrder(id, actor);

  // Tập hợp cả NVL trong định mức và NVL phát sinh ngoài định mức (ví dụ phế liệu nghiền lại xuất thêm)
  const bomMaterials = getOrderMaterials(id);
  const byItem = new Map(bomMaterials.map((m) => [m.itemId, { ...m, inBom: true, overBomReasons: [] }]));

  // Tổng hợp xuất / trả từ sổ kho để chắc chắn bao gồm cả NVL ngoài định mức
  const extraIssued = db()
    .prepare(
      `SELECT sl.item_id, i.code AS item_code, i.name AS item_name, u.code AS base_unit_code,
              SUM(sl.qty_out_milli) AS issued_milli
       FROM stock_ledger sl
       JOIN inventory_documents d ON d.id = sl.document_id
       JOIN items i ON i.id = sl.item_id
       JOIN units u ON u.id = i.base_unit_id
       WHERE d.source_type = 'LSX' AND d.source_id = ? AND d.doc_type = 'XK'
         AND d.reason = 'production_material' AND d.status = 'posted'
       GROUP BY sl.item_id`,
    )
    .all(id);
  const extraReturned = new Map(
    db()
      .prepare(
        `SELECT sl.item_id, SUM(sl.qty_in_milli) AS returned_milli
         FROM stock_ledger sl
         JOIN inventory_documents d ON d.id = sl.document_id
         WHERE d.source_type = 'LSX' AND d.source_id = ? AND d.doc_type = 'NK'
           AND d.reason = 'material_return' AND d.status = 'posted'
         GROUP BY sl.item_id`,
      )
      .all(id)
      .map((r) => [r.item_id, r.returned_milli]),
  );

  for (const r of extraIssued) {
    if (!byItem.has(r.item_id)) {
      const retMilli = extraReturned.get(r.item_id) ?? 0;
      const netMilli = r.issued_milli - retMilli;
      byItem.set(r.item_id, {
        itemId: r.item_id,
        itemCode: r.item_code,
        itemName: r.item_name,
        baseUnitCode: r.base_unit_code,
        bomQty: 0,
        bomBaseQty: 0,
        issuedQty: fromMilli(r.issued_milli),
        returnedQty: fromMilli(retMilli),
        netUsedQty: fromMilli(netMilli),
        varianceQty: fromMilli(netMilli),
        variancePct: null,
        inBom: false,
        overBomReasons: [],
      });
    }
  }

  // Lấy các lý do xuất vượt định mức đã ghi trên các dòng phiếu XK đã ghi sổ
  const overReasons = db()
    .prepare(
      `SELECT l.item_id, d.doc_no, l.over_bom_reason
       FROM inventory_document_lines l
       JOIN inventory_documents d ON d.id = l.document_id
       WHERE d.source_type = 'LSX' AND d.source_id = ? AND d.doc_type = 'XK'
         AND d.reason = 'production_material' AND d.status = 'posted' AND l.over_bom_reason <> ''
       ORDER BY d.id ASC, l.line_no ASC`,
    )
    .all(id);
  for (const rr of overReasons) {
    const entry = byItem.get(rr.item_id);
    if (entry) entry.overBomReasons.push({ docNo: rr.doc_no, reason: rr.over_bom_reason });
  }

  const tolerancePct = getNumberSetting('production_over_issue_tolerance_pct', 5);
  const materials = [...byItem.values()].map((m) => ({
    ...m,
    tolerancePct,
    exceedsTolerance: m.inBom && m.variancePct != null && m.variancePct > tolerancePct,
  }));
  const overToleranceCount = materials.filter((m) => m.exceedsTolerance).length;
  const totalOutput = order.finishedQty + order.scrapQty;
  const completionPct = order.plannedQty > 0 ? Number(((order.finishedQty / order.plannedQty) * 100).toFixed(2)) : null;
  const scrapPct = totalOutput > 0 ? Number(((order.scrapQty / totalOutput) * 100).toFixed(2)) : 0;

  return {
    order: {
      id: order.id,
      docNo: order.docNo,
      docDate: order.docDate,
      postingDate: order.postingDate,
      itemId: order.itemId,
      itemCode: order.itemCode,
      itemName: order.itemName,
      baseUnitCode: order.baseUnitCode,
      plannedQty: order.plannedQty,
      finishedQty: order.finishedQty,
      scrapQty: order.scrapQty,
      status: order.status,
    },
    summary: {
      plannedQty: order.plannedQty,
      finishedQty: order.finishedQty,
      scrapQty: order.scrapQty,
      completionPct,
      scrapPct,
      tolerancePct,
      overToleranceCount,
    },
    materials,
  };
}

/** TV7–TV8: Lịch sử lệnh sản xuất (chỉ đọc). */
export function getProductionOrderHistory(id, actor) {
  const order = mustGetOrderRaw(id);
  if (!hasPermission(actor, 'PRODUCTION_ORDER', 'view') && !hasPermission(actor, 'PRODUCTION_ORDER', 'approve')) {
    throw forbidden('Bạn không có quyền xem lịch sử lệnh sản xuất.');
  }
  assertViewAccess(actor, order);

  const timeline = db()
    .prepare(
      `SELECT a.id, a.occurred_at AS occurredAt, a.user_id AS userId, u.full_name AS userName, u.username,
              a.action, a.before_json, a.after_json, a.ip
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.user_id
       WHERE a.entity = 'production_orders' AND a.entity_id = ?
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
    approvalHistories: getApprovalHistory('PRODUCTION_ORDER', id),
  };
}
