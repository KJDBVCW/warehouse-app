import { assertPickingReady } from '../operations/picking.js';
import { getDb } from '../../db/connection.js';
import { getNumberSetting } from '../../core/settings.js';
import { forbidden, notFound, ruleViolation } from '../../core/errors/index.js';
import { writeAudit } from '../../core/audit.js';
import { applyJsonTextCorrections, getTextCorrections } from '../../core/textCorrections.js';
import { assertNewPurchaseLot } from '../../core/incomingQuality.js';
import { assertMaterialPurchaseWarehouse } from '../../core/materialPurchaseScope.js';
import { nextDocNumber } from '../../core/numbering.js';
import { assertPeriodOpen } from '../../core/periods.js';
import { fromMilli, toMilli } from '../../core/qty.js';
import { allowedWarehouseIds, assertWarehouseAccess, canUseWarehouse } from '../../core/warehouseScope.js';
import { hasPermission, isAdmin } from '../../core/permissions/index.js';
import {
  ALLOW_NON_AVAILABLE_LOT_REASONS,
  PLANNED_COST_NK_REASONS,
  REQUIRE_POSITIVE_COST_NK_REASONS,
  assertIssueStockAvailable,
  assertPendingLotNoMismatch,
  getOriginalSalesIssueBaseCost,
  postInventoryDocument,
  unpostInventoryDocument,
} from '../../core/posting/index.js';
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
  unpostDocumentWithAudit,
} from '../../core/approval/index.js';
import { DOC_TYPE_META, SYSTEM_ONLY_REASONS } from './schema.js';
import { checkBinCapacityWarnings } from './suggestions.js';
import { listAttachmentsForDoc, listRemovedAttachmentsForDoc } from './attachments.js';
import {
  assertBinMeetsItemStorage,
  assertDisposalOrigin,
  assertWarehouseTypeDocRules,
  isDisposalTransfer,
  isNewItemsWarehouse,
  isRecyclingWarehouse,
} from '../../core/storageConditions.js';
import { assertInboundPogAndCapacity, assertNewItemsTransferDestinationHasPog } from '../../core/pog.js';
import { attachReferencesToRows } from '../documents/references.js';

const db = () => getDb();
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

/** G5: Từ GĐ4, các lý do sản xuất bắt buộc gắn với Lệnh sản xuất (LSX) đã duyệt, chưa đóng. */
const PRODUCTION_ORDER_REQUIRED_REASONS = new Set([
  'production_finished',
  'production_scrap',
  'material_return',
  'production_material',
]);

export function docMeta(docType) {
  const m = DOC_TYPE_META[docType];
  if (!m) throw ruleViolation('INVALID_DOC_TYPE', `Loại chứng từ không hợp lệ: ${docType}`);
  return m;
}

/** B6: Kho đã có bất kỳ phiếu NK/XK nào đã ghi sổ thì khóa mọi thao tác số dư đầu kỳ (DK). */
export function warehouseHasPostedMovements(warehouseId) {
  return !!db()
    .prepare(
      "SELECT 1 FROM inventory_documents WHERE (warehouse_id = ? OR dest_warehouse_id = ?) AND doc_type <> 'DK' AND status = 'posted' LIMIT 1",
    )
    .get(warehouseId, warehouseId);
}

export function assertWarehouseNoPostedMovements(warehouseId) {
  if (warehouseHasPostedMovements(warehouseId)) {
    throw ruleViolation(
      'BR-OB1_WAREHOUSE_HAS_TRANSACTIONS',
      'Kho đã có phát sinh kho đã ghi sổ, không thể nạp số dư đầu kỳ. Hãy dùng chứng từ kho nghiệp vụ để điều chỉnh.',
      [{ field: 'warehouseId', message: 'Kho đã có phát sinh kho.' }],
    );
  }
}

/** Enforce a clean, one-time stock cutover for a warehouse. */
export function assertOpeningBalancePreconditions(warehouseId, currentDocumentId = null) {
  assertWarehouseNoPostedMovements(warehouseId);
  const activeOpening = db().prepare(`
    SELECT doc_no FROM inventory_documents
    WHERE warehouse_id = ? AND doc_type = 'DK' AND status <> 'cancelled'
      AND (? IS NULL OR id <> ?)
    LIMIT 1
  `).get(warehouseId, currentDocumentId, currentDocumentId);
  if (activeOpening) {
    throw ruleViolation('BR-OB2_OPENING_BALANCE_EXISTS',
      `Kho đã có phiếu số dư đầu kỳ ${activeOpening.doc_no}. Hãy sửa phiếu đó hoặc hủy phiếu nháp trước khi tạo phiếu khác.`);
  }

  const openMovement = db().prepare(`
    SELECT doc_no FROM inventory_documents
    WHERE doc_type <> 'DK' AND status IN ('draft', 'pending_l1', 'pending_l2')
      AND (warehouse_id = ? OR dest_warehouse_id = ?)
      AND (? IS NULL OR id <> ?)
    LIMIT 1
  `).get(warehouseId, warehouseId, currentDocumentId, currentDocumentId);
  if (openMovement) {
    throw ruleViolation('BR-OB3_OPEN_MOVEMENT_EXISTS',
      `Kho còn chứng từ ${openMovement.doc_no} đang mở hoặc chờ duyệt. Hãy hoàn tất hoặc hủy chứng từ đó trước khi nạp tồn đầu kỳ.`);
  }

  const inTransit = db().prepare(`
    SELECT 1 FROM in_transit_ledger
    WHERE to_warehouse_id = ?
    GROUP BY transfer_line_id
    HAVING SUM(qty_in_milli - qty_out_milli) > 0
    LIMIT 1
  `).get(warehouseId);
  if (inTransit) {
    throw ruleViolation('BR-OB4_STOCK_IN_TRANSIT',
      'Kho còn hàng đang vận chuyển đến. Hãy xác nhận nhận hàng hoặc xử lý chênh lệch trước khi nạp tồn đầu kỳ.');
  }
}

function mustGetDocRaw(id) {
  const row = db().prepare('SELECT * FROM inventory_documents WHERE id = ?').get(id);
  if (!row) throw notFound('Không tìm thấy chứng từ kho.');
  return row;
}

function assertDocViewWarehouseAccess(actor, doc) {
  if (doc.doc_type === 'CK' && doc.dest_warehouse_id) {
    if (canUseWarehouse(actor, doc.warehouse_id) || canUseWarehouse(actor, doc.dest_warehouse_id)) return;
  }
  assertWarehouseAccess(actor, doc.warehouse_id);
}

const DOC_SELECT = `
  SELECT d.*,
         w.code AS warehouse_code, w.name AS warehouse_name,
         dw.code AS dest_warehouse_code, dw.name AS dest_warehouse_name,
         p.code AS partner_code, p.name AS partner_name, p.address AS partner_address, p.phone AS partner_phone, p.tax_code AS partner_tax_code,
         cp.code AS contact_partner_code, cp.name AS contact_partner_name,
         ad.doc_no AS adjusted_doc_no, ad.doc_type AS adjusted_doc_type,
         ad.doc_date AS adjusted_doc_date, ad.posting_date AS adjusted_posting_date,
         cu.full_name AS created_by_name,
         pu.full_name AS posted_by_name,
         ru.full_name AS received_by_name,
         (SELECT COUNT(*) FROM inventory_document_lines l WHERE l.document_id = d.id) AS line_count,
         (SELECT COALESCE(SUM(l.amount), 0) FROM inventory_document_lines l WHERE l.document_id = d.id) AS total_amount
  FROM inventory_documents d
  JOIN warehouses w ON w.id = d.warehouse_id
  LEFT JOIN warehouses dw ON dw.id = d.dest_warehouse_id
  LEFT JOIN partners p ON p.id = d.partner_id
  LEFT JOIN partners cp ON cp.id = d.contact_partner_id
  LEFT JOIN inventory_documents ad ON ad.id = d.adjusted_document_id
  JOIN users cu ON cu.id = d.created_by
  LEFT JOIN users pu ON pu.id = d.posted_by
  LEFT JOIN users ru ON ru.id = d.received_by`;

function lookupSourceDocNo(sourceType, sourceId) {
  if (!sourceType || !sourceId) return null;
  if (sourceType === 'LSX') {
    return db().prepare('SELECT doc_no FROM production_orders WHERE id = ?').pluck().get(sourceId) ?? null;
  }
  if (sourceType === 'KK') {
    return db().prepare('SELECT doc_no FROM stocktakes WHERE id = ?').pluck().get(sourceId) ?? null;
  }
  if (sourceType === 'CK') {
    return db().prepare('SELECT doc_no FROM inventory_documents WHERE id = ?').pluck().get(sourceId) ?? null;
  }
  if (sourceType === 'TRANSFER_DISCREPANCY') {
    return db().prepare('SELECT doc_no FROM transfer_discrepancies WHERE id = ?').pluck().get(sourceId) ?? null;
  }
  if (sourceType === 'DMH') {
    return db().prepare('SELECT doc_no FROM purchase_orders WHERE id = ?').pluck().get(sourceId) ?? null;
  }
  if (sourceType === 'DBH') {
    return db().prepare('SELECT doc_no FROM sales_orders WHERE id = ?').pluck().get(sourceId) ?? null;
  }
  if (sourceType === 'NK' || sourceType === 'XK') {
    return db().prepare('SELECT doc_no FROM inventory_documents WHERE id = ?').pluck().get(sourceId) ?? null;
  }
  return null;
}

function lookupPurchaserName(sourceType, sourceId) {
  if (sourceType !== 'DMH' || !sourceId) return null;
  return (
    db()
      .prepare(
        `SELECT u.full_name FROM purchase_orders po JOIN users u ON u.id = po.created_by WHERE po.id = ?`,
      )
      .pluck()
      .get(sourceId) ?? null
  );
}

function lookupLinkedInvoiceNos(docId) {
  return db()
    .prepare(
      `SELECT inv.serial_no || '/' || inv.invoice_no AS full_no
       FROM invoice_document_links l
       JOIN invoices inv ON inv.id = l.invoice_id
       WHERE l.document_id = ? AND inv.status <> 'cancelled'
       ORDER BY inv.id ASC`,
    )
    .pluck()
    .all(docId);
}

function mapDocHeader(r) {
  return {
    id: r.id,
    docNo: r.doc_no,
    docDate: r.doc_date,
    postingDate: r.posting_date ?? r.doc_date,
    docType: r.doc_type,
    reason: r.reason,
    warehouseId: r.warehouse_id,
    warehouseCode: r.warehouse_code,
    warehouseName: r.warehouse_name,
    destWarehouseId: r.dest_warehouse_id ?? null,
    destWarehouseCode: r.dest_warehouse_code ?? null,
    destWarehouseName: r.dest_warehouse_name ?? null,
    transferStatus: r.transfer_status ?? null,
    receivedDate: r.received_date ?? null,
    receivedAt: r.received_at ?? null,
    receivedBy: r.received_by ?? null,
    receivedByName: r.received_by_name ?? null,
    sourceType: r.source_type ?? null,
    sourceId: r.source_id ?? null,
    sourceDocNo: lookupSourceDocNo(r.source_type, r.source_id),
    partnerId: r.partner_id,
    partnerCode: r.partner_code ?? null,
    partnerName: r.partner_name ?? null,
    partnerAddress: r.partner_address ?? '',
    partnerPhone: r.partner_phone ?? '',
    partnerTaxCode: r.partner_tax_code ?? '',
    purchaserName: lookupPurchaserName(r.source_type, r.source_id),
    linkedInvoiceNos: lookupLinkedInvoiceNos(r.id),
    contactPartnerId: r.contact_partner_id ?? null,
    contactPartnerCode: r.contact_partner_code ?? null,
    contactPartnerName: r.contact_partner_name ?? null,
    contactName: r.contact_name ?? '',
    attachedDocCount: r.attached_doc_count ?? 0,
    externalDocNo: r.external_doc_no ?? '',
    externalDocDate: r.external_doc_date ?? null,
    adjustedDocumentId: r.adjusted_document_id ?? null,
    adjustedDocument: r.adjusted_document_id
      ? {
          id: r.adjusted_document_id,
          docNo: r.adjusted_doc_no,
          docType: r.adjusted_doc_type,
          docDate: r.adjusted_doc_date,
          postingDate: r.adjusted_posting_date ?? r.adjusted_doc_date,
        }
      : null,
    importRunId: r.import_run_id ?? null,
    status: r.status,
    postingCount: r.posting_count ?? 0,
    postedAt: r.posted_at,
    postedBy: r.posted_by,
    postedByName: r.posted_by_name ?? null,
    inspectionResult: r.inspection_result ?? '',
    note: r.note,
    version: r.version,
    lineCount: r.line_count ?? 0,
    totalAmount: r.total_amount ?? 0,
    createdAt: r.created_at,
    createdBy: r.created_by,
    createdByName: r.created_by_name,
    updatedAt: r.updated_at,
  };
}

function getDocLines(docId) {
  return db()
    .prepare(
      `SELECT l.*,
              i.code AS item_code, i.name AS item_name, i.lot_tracked, i.base_unit_id,
              u.code AS unit_code, u.name AS unit_name,
              bu.code AS base_unit_code,
              b.code AS bin_code, z.code AS zone_code,
              dbin.code AS dest_bin_code, dz.code AS dest_zone_code,
              lt.lot_no, lt.mfg_date, lt.exp_date, lt.status AS lot_status
       FROM inventory_document_lines l
       JOIN items i ON i.id = l.item_id
       JOIN units u ON u.id = l.unit_id
       JOIN units bu ON bu.id = i.base_unit_id
       JOIN bins b ON b.id = l.bin_id
       JOIN zones z ON z.id = b.zone_id
       LEFT JOIN bins dbin ON dbin.id = l.dest_bin_id
       LEFT JOIN zones dz ON dz.id = dbin.zone_id
       LEFT JOIN lots lt ON lt.id = l.lot_id
       WHERE l.document_id = ?
       ORDER BY l.line_no, l.id`,
    )
    .all(docId)
    .map((r) => ({
      id: r.id,
      lineNo: r.line_no,
      lineRole: r.line_role ?? null,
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
      receivedQty: r.received_qty_milli !== null && r.received_qty_milli !== undefined ? fromMilli(r.received_qty_milli) : null,
      lotId: r.lot_id,
      lotNo: r.lot_no ?? r.new_lot_no ?? null,
      mfgDate: r.mfg_date ?? r.new_lot_mfg_date ?? null,
      expDate: r.exp_date ?? r.new_lot_exp_date ?? null,
      lotStatus: r.lot_status ?? null,
      isPendingNewLot: !r.lot_id && !!r.new_lot_no,
      newLot: !r.lot_id && r.new_lot_no ? { lotNo: r.new_lot_no, mfgDate: r.new_lot_mfg_date, expDate: r.new_lot_exp_date, status: r.new_lot_status } : null,
      binId: r.bin_id,
      binCode: r.bin_code,
      zoneCode: r.zone_code,
      destBinId: r.dest_bin_id ?? null,
      destBinCode: r.dest_bin_code ?? null,
      destZoneCode: r.dest_zone_code ?? null,
      unitCost: r.unit_cost,
      amount: r.amount,
      keepManualCost: !!r.keep_manual_cost,
      sourceLineId: r.source_line_id ?? null,
      overBomReason: r.over_bom_reason ?? '',
      scannedConfirmed: !!r.scanned_confirmed,
      scannedAt: r.scanned_at ?? null,
      scannedBy: r.scanned_by ?? null,
      note: r.note,
    }));
}

/** Ảnh chụp đầu phiếu + toàn bộ dòng phục vụ nhật ký audit (TV1). */
function buildAuditSnapshot(docId) {
  const raw = db().prepare(`${DOC_SELECT} WHERE d.id = ?`).get(docId);
  if (!raw) return null;
  return {
    ...mapDocHeader(raw),
    lines: getDocLines(docId),
  };
}

/** TV5: Danh sách chứng từ điều chỉnh trỏ về chứng từ gốc này. */
function getAdjustmentDocuments(docId) {
  return db()
    .prepare(
      `SELECT d.id, d.doc_no AS docNo, d.doc_type AS docType, d.doc_date AS docDate,
              COALESCE(d.posting_date, d.doc_date) AS postingDate,
              d.reason, d.status, d.note,
              (SELECT COALESCE(SUM(l.amount), 0) FROM inventory_document_lines l WHERE l.document_id = d.id) AS totalAmount
       FROM inventory_documents d
       WHERE d.adjusted_document_id = ?
       ORDER BY d.id ASC`,
    )
    .all(docId);
}

/** TV6: Thông tin lần nhập Excel gắn với phiếu số dư đầu kỳ (nếu có). */
function getImportRunMeta(importRunId) {
  if (!importRunId) return null;
  const r = db()
    .prepare(
      `SELECT ir.id, ir.template, ir.original_name AS originalName, ir.file_size AS fileSize,
              ir.total_rows AS totalRows, ir.created_at AS createdAt, u.full_name AS createdByName
       FROM import_runs ir JOIN users u ON u.id = ir.created_by WHERE ir.id = ?`,
    )
    .get(importRunId);
  return r ?? null;
}

/** Tính xem người dùng hiện tại có thể bấm duyệt hoặc nhận hàng chuyển kho hay không. */
function computeApprovalUiMeta(doc, actor) {
  const meta = docMeta(doc.doc_type);
  const level = doc.status === 'pending_l1' ? 1 : doc.status === 'pending_l2' ? 2 : null;
  const approvalMode = getApprovalMode(meta.approvalDocType, doc.id, doc.status);
  const level1Cfg = getApprovalRole(meta.approvalDocType, 1);
  const level2Cfg = getApprovalRole(meta.approvalDocType, 2);
  const roleCodes = new Set((actor.roles ?? []).map((r) => r.code));

  let canApproveNow = false;
  let cannotApproveReason = null;
  if (level) {
    const cfg = level === 1 ? level1Cfg : level2Cfg;
    if (isAdmin(actor)) {
      cannotApproveReason = 'Tài khoản ADMIN không được duyệt chứng từ (BR-D6).';
    } else if (!hasPermission(actor, meta.fn, 'approve')) {
      cannotApproveReason = 'Bạn không có quyền duyệt loại chứng từ này.';
    } else if (!canUseWarehouse(actor, doc.warehouse_id)) {
      cannotApproveReason = 'Bạn không được phân quyền trên kho của chứng từ.';
    } else if (!cfg.roleId || !cfg.roleCode) {
      cannotApproveReason = `Chưa cấu hình vai trò duyệt cấp ${level}.`;
    } else if (!roleCodes.has(cfg.roleCode)) {
      cannotApproveReason = `Cần vai trò "${cfg.roleName}" để duyệt cấp ${level}.`;
    } else if (actor.id === doc.created_by || hasEditedDocument(meta.approvalDocType, 'inventory_documents', doc.id, actor.id)) {
      cannotApproveReason = 'Người lập hoặc người từng sửa chứng từ không được duyệt (BR-D1).';
    } else if (level === 2 && getCurrentCycleL1ApproverId(meta.approvalDocType, doc.id) === actor.id) {
      cannotApproveReason = 'Một người không được duyệt cả hai cấp (BR-D1).';
    } else {
      canApproveNow = true;
    }
  }

  let canReceiveNow = false;
  let cannotReceiveReason = null;
  if (doc.doc_type === 'CK' && doc.reason === 'transfer' && doc.status === 'posted' && doc.transfer_status === 'in_transit') {
    if (isAdmin(actor)) {
      cannotReceiveReason = 'Tài khoản ADMIN không thực hiện nhận hàng chuyển kho.';
    } else if (!roleCodes.has('STOREKEEPER')) {
      cannotReceiveReason = 'Chỉ Thủ kho kho đến mới được nhận hàng.';
    } else if (!canUseWarehouse(actor, doc.dest_warehouse_id)) {
      cannotReceiveReason = 'Bạn không được phân quyền trên kho đến.';
    } else if (actor.id === doc.created_by) {
      cannotReceiveReason = 'Người lập phiếu không được tự nhận hàng.';
    } else if (!hasPermission(actor, 'INV_TRANSFER', 'update') && !hasPermission(actor, 'INV_TRANSFER', 'approve')) {
      cannotReceiveReason = 'Bạn không có quyền nhận hàng chuyển kho.';
    } else {
      canReceiveNow = true;
    }
  }

  return {
    pendingLevel: level,
    isFinalApproval: level === 2 || (level === 1 && approvalMode === 'level1'),
    canApproveNow,
    cannotApproveReason,
    canReceiveNow,
    cannotReceiveReason,
    approvalConfig: { mode: approvalMode, level1: level1Cfg, level2: level2Cfg },
  };
}

export function getDocument(id, actor, warnings = []) {
  const raw = db().prepare(`${DOC_SELECT} WHERE d.id = ?`).get(id);
  if (!raw) throw notFound('Không tìm thấy chứng từ kho.');
  const meta = docMeta(raw.doc_type);
  if (!hasPermission(actor, meta.fn, 'view') && !hasPermission(actor, meta.fn, 'approve')) {
    throw forbidden('Bạn không có quyền xem loại chứng từ này.');
  }
  assertDocViewWarehouseAccess(actor, raw);
  const discrepancies =
    raw.doc_type === 'CK'
      ? db()
          .prepare(
            `SELECT td.id, td.doc_no AS docNo, td.line_id AS lineId, td.item_id AS itemId,
                    i.code AS itemCode, i.name AS itemName,
                    td.shipped_base_qty_milli, td.received_base_qty_milli, td.diff_base_qty_milli,
                    td.status, td.resolution_type AS resolutionType, td.resolution_doc_id AS resolutionDocId,
                    rd.doc_no AS resolutionDocNo
             FROM transfer_discrepancies td
             JOIN items i ON i.id = td.item_id
             LEFT JOIN inventory_documents rd ON rd.id = td.resolution_doc_id
             WHERE td.document_id = ? ORDER BY td.id ASC`,
          )
          .all(id)
          .map(({ shipped_base_qty_milli, received_base_qty_milli, diff_base_qty_milli, ...rest }) => ({
            ...rest,
            shippedBaseQty: fromMilli(shipped_base_qty_milli),
            receivedBaseQty: fromMilli(received_base_qty_milli),
            diffBaseQty: fromMilli(diff_base_qty_milli),
          }))
      : [];

  return {
    ...mapDocHeader(raw),
    ...computeApprovalUiMeta(raw, actor),
    lines: getDocLines(id),
    approvalHistories: getApprovalHistory(meta.approvalDocType, id),
    adjustmentDocuments: getAdjustmentDocuments(id),
    attachments: listAttachmentsForDoc(id),
    importRun: getImportRunMeta(raw.import_run_id),
    discrepancies,
    warnings,
  };
}

export function listDocuments(filters, paging, actor) {
  const meta = docMeta(filters.type);
  if (!hasPermission(actor, meta.fn, 'view')) {
    throw forbidden(`Bạn không có quyền xem ${meta.name}.`);
  }
  // GĐ6C – C4: Màn hình cùng chứng từ ở Mua hàng / Bán hàng yêu cầu đồng thời quyền phân hệ và quyền kho
  if (filters.viewContext === 'purchasing' && !hasPermission(actor, 'PURCHASE_ORDER', 'view')) {
    throw forbidden('Bạn không có quyền xem chứng từ mua hàng (cần đồng thời quyền Mua hàng và quyền Kho).');
  }
  if (filters.viewContext === 'sales' && !hasPermission(actor, 'SALES_ORDER', 'view')) {
    throw forbidden('Bạn không có quyền xem chứng từ bán hàng (cần đồng thời quyền Bán hàng và quyền Kho).');
  }

  const where = ['d.doc_type = ?'];
  const params = [filters.type];

  if (filters.warehouseId) {
    assertWarehouseAccess(actor, filters.warehouseId);
    if (filters.type === 'CK') {
      where.push('(d.warehouse_id = ? OR d.dest_warehouse_id = ?)');
      params.push(filters.warehouseId, filters.warehouseId);
    } else {
      where.push('d.warehouse_id = ?');
      params.push(filters.warehouseId);
    }
  } else {
    const allowed = allowedWarehouseIds(actor);
    if (allowed !== null) {
      const ph = allowed.map(() => '?').join(',') || 'NULL';
      if (filters.type === 'CK') {
        where.push(`(d.warehouse_id IN (${ph}) OR d.dest_warehouse_id IN (${ph}))`);
        params.push(...allowed, ...allowed);
      } else {
        where.push(`d.warehouse_id IN (${ph})`);
        params.push(...allowed);
      }
    }
  }
  if (filters.status) {
    where.push('d.status = ?');
    params.push(filters.status);
  }
  if (filters.transferStatus) {
    where.push('d.transfer_status = ?');
    params.push(filters.transferStatus);
  }
  if (filters.reason) {
    where.push('d.reason = ?');
    params.push(filters.reason);
  }
  if (filters.sourceType) {
    where.push('d.source_type = ?');
    params.push(filters.sourceType);
  }
  if (filters.sourceId) {
    where.push('d.source_id = ?');
    params.push(filters.sourceId);
  }
  if (filters.partnerId) {
    where.push('d.partner_id = ?');
    params.push(filters.partnerId);
  }
  if (filters.createdBy) {
    where.push('d.created_by = ?');
    params.push(filters.createdBy);
  }
  if (filters.from) {
    where.push('COALESCE(d.posting_date, d.doc_date) >= ?');
    params.push(filters.from);
  }
  if (filters.to) {
    where.push('COALESCE(d.posting_date, d.doc_date) <= ?');
    params.push(filters.to);
  }
  if (filters.q) {
    const like = `%${filters.q}%`;
    where.push(
      `(d.doc_no LIKE ? OR d.note LIKE ? OR d.external_doc_no LIKE ? OR d.contact_name LIKE ? OR p.code LIKE ? OR p.name LIKE ?
        OR EXISTS (SELECT 1 FROM inventory_document_lines l JOIN items i ON i.id = l.item_id WHERE l.document_id = d.id AND (i.code LIKE ? OR i.name LIKE ?)))`,
    );
    params.push(like, like, like, like, like, like, like, like);
  }

  const SORT_COLS = {
    postingDate: 'COALESCE(d.posting_date, d.doc_date)',
    docDate: 'd.doc_date',
    docNo: 'd.doc_no',
    totalAmount: 'total_amount',
    status: 'd.status',
    createdAt: 'd.created_at',
  };
  const sortCol = SORT_COLS[filters.sortBy] || 'COALESCE(d.posting_date, d.doc_date)';
  const sortDir = filters.sortDir === 'asc' ? 'ASC' : 'DESC';

  const w = `WHERE ${where.join(' AND ')}`;
  const total = db()
    .prepare(`SELECT COUNT(*) FROM inventory_documents d LEFT JOIN partners p ON p.id = d.partner_id ${w}`)
    .pluck()
    .get(...params);
  const filteredTotalAmount =
    db()
      .prepare(
        `SELECT COALESCE(SUM(l.amount), 0)
         FROM inventory_document_lines l
         JOIN inventory_documents d ON d.id = l.document_id
         LEFT JOIN partners p ON p.id = d.partner_id
         ${w}`,
      )
      .pluck()
      .get(...params) ?? 0;
  const rawRows = db()
    .prepare(`${DOC_SELECT} ${w} ORDER BY ${sortCol} ${sortDir}, d.id DESC LIMIT ? OFFSET ?`)
    .all(...params, paging.limit, paging.offset);
  const mapped = rawRows.map((r) => {
    const uiMeta = computeApprovalUiMeta(r, actor);
    return {
      ...mapDocHeader(r),
      pendingLevel: uiMeta.pendingLevel,
      isFinalApproval: uiMeta.isFinalApproval,
      canApproveNow: uiMeta.canApproveNow,
      canReceiveNow: uiMeta.canReceiveNow,
    };
  });
  const rows = attachReferencesToRows(filters.type, mapped, actor);
  return { rows, total, filteredTotalAmount };
}

/** Kiểm tra chứng từ gốc thật & hợp lệ ở GĐ4 (LSX, CK, KK, TRANSFER_DISCREPANCY). */
function validateSourceReference(input, wh, { currentDocId = null, allowSystemReason = false, disposalTransfer = false } = {}) {
  if (!input.sourceType) return null;

  if (input.sourceType === 'LSX') {
    const order = db().prepare('SELECT * FROM production_orders WHERE id = ?').get(input.sourceId);
    if (!order) {
      throw ruleViolation('INVALID_SOURCE_DOC', 'Không tìm thấy lệnh sản xuất được tham chiếu.', [
        { field: 'sourceId', message: 'Lệnh sản xuất không tồn tại.' },
      ]);
    }
    if (order.status === 'closed') {
      throw ruleViolation('BR16_PRODUCTION_ORDER_CLOSED', `Lệnh sản xuất "${order.doc_no}" đã đóng, không được lập thêm chứng từ (BR16).`, [
        { field: 'sourceId', message: 'Lệnh sản xuất đã đóng.' },
      ]);
    }
    if (order.status !== 'approved') {
      throw ruleViolation('INVALID_SOURCE_DOC', `Lệnh sản xuất "${order.doc_no}" chưa được duyệt (trạng thái hiện tại: ${order.status}).`, [
        { field: 'sourceId', message: 'Lệnh sản xuất chưa được duyệt.' },
      ]);
    }

    const okCombo =
      (input.docType === 'XK' && input.reason === 'production_material') ||
      (input.docType === 'NK' && ['production_finished', 'production_scrap', 'material_return'].includes(input.reason));
    if (!okCombo) {
      throw ruleViolation('INVALID_SOURCE_DOC', 'Loại phiếu và lý do không phù hợp với lệnh sản xuất.', [
        { field: 'reason', message: 'Lý do không khớp với lệnh sản xuất.' },
      ]);
    }

    if (input.docType === 'XK' && input.reason === 'production_material') {
      if (input.warehouseId !== order.material_warehouse_id && !isRecyclingWarehouse(wh)) {
        throw ruleViolation(
          'INVALID_SOURCE_WAREHOUSE',
          'Xuất NVL cho lệnh sản xuất phải xuất từ kho NVL của lệnh hoặc từ kho phế liệu tái chế.',
          [{ field: 'warehouseId', message: 'Kho không khớp với lệnh sản xuất.' }],
        );
      }
    } else if (input.docType === 'NK' && input.reason === 'production_finished') {
      if (input.warehouseId !== order.finished_warehouse_id) {
        throw ruleViolation('INVALID_SOURCE_WAREHOUSE', 'Nhập thành phẩm phải vào đúng kho thành phẩm của lệnh sản xuất.', [
          { field: 'warehouseId', message: 'Phải chọn kho thành phẩm của lệnh.' },
        ]);
      }
    } else if (input.docType === 'NK' && input.reason === 'production_scrap') {
      if (!isRecyclingWarehouse(wh)) {
        throw ruleViolation('INVALID_SOURCE_WAREHOUSE', 'Nhập phế liệu sản xuất phải nhập vào kho loại Phế liệu tái chế.', [
          { field: 'warehouseId', message: 'Phải chọn kho phế liệu tái chế.' },
        ]);
      }
    } else if (input.docType === 'NK' && input.reason === 'material_return') {
      if (input.warehouseId !== order.material_warehouse_id && !isRecyclingWarehouse(wh)) {
        throw ruleViolation('INVALID_SOURCE_WAREHOUSE', 'Trả NVL thừa phải nhập về kho NVL của lệnh hoặc kho phế liệu tái chế.', [
          { field: 'warehouseId', message: 'Kho trả NVL không khớp với lệnh.' },
        ]);
      }
    }
    return { type: 'LSX', order };
  }

  if (input.sourceType === 'CK') {
    const ck = db().prepare("SELECT * FROM inventory_documents WHERE id = ? AND doc_type = 'CK'").get(input.sourceId);
    if (!ck || ck.status !== 'posted') {
      throw ruleViolation('INVALID_SOURCE_DOC', 'Phiếu chuyển kho gốc không tồn tại hoặc chưa ghi sổ.', [
        { field: 'sourceId', message: 'Phiếu chuyển kho gốc không hợp lệ.' },
      ]);
    }
    if (input.warehouseId !== ck.warehouse_id && input.warehouseId !== ck.dest_warehouse_id) {
      throw ruleViolation('INVALID_SOURCE_WAREHOUSE', 'Kho chứng từ không khớp kho đi hoặc kho đến của phiếu chuyển kho gốc.');
    }
    return { type: 'CK', doc: ck };
  }

  if (input.sourceType === 'KK') {
    if (!allowSystemReason) {
      throw ruleViolation('BR-R1_SYSTEM_REASON_ONLY', 'Phiếu nhập/xuất chênh lệch kiểm kê chỉ do hệ thống tự sinh khi duyệt kiểm kê.');
    }
    const st = db().prepare('SELECT * FROM stocktakes WHERE id = ?').get(input.sourceId);
    if (!st || st.warehouse_id !== input.warehouseId) {
      throw ruleViolation('INVALID_SOURCE_DOC', 'Phiếu kiểm kê gốc không hợp lệ.');
    }
    return { type: 'KK', stocktake: st };
  }

  if (input.sourceType === 'TRANSFER_DISCREPANCY') {
    const disc = db().prepare('SELECT * FROM transfer_discrepancies WHERE id = ?').get(input.sourceId);
    if (!disc) {
      throw ruleViolation('INVALID_SOURCE_DOC', 'Biên bản chênh lệch chuyển kho không tồn tại.');
    }
    if (!allowSystemReason && (!currentDocId || disc.resolution_doc_id !== currentDocId)) {
      throw ruleViolation('BR-R1_SYSTEM_REASON_ONLY', 'Phiếu xử lý chênh lệch chuyển kho chỉ được tạo từ chức năng Xử lý biên bản chênh lệch.');
    }
    return { type: 'TRANSFER_DISCREPANCY', discrepancy: disc };
  }

  // GĐ5: Đơn mua hàng (DMH) cho NK lý do purchase
  if (input.sourceType === 'DMH') {
    assertMaterialPurchaseWarehouse(input.sourceId, input.warehouseId);
    if (input.docType !== 'NK' || input.reason !== 'purchase') {
      throw ruleViolation('INVALID_SOURCE_DOC', 'Đơn mua hàng (DMH) chỉ được gắn cho Phiếu nhập kho lý do Mua hàng.');
    }
    const po = db().prepare('SELECT * FROM purchase_orders WHERE id = ?').get(input.sourceId);
    if (!po) {
      throw ruleViolation('INVALID_SOURCE_DOC', 'Không tìm thấy đơn mua hàng được tham chiếu.', [
        { field: 'sourceId', message: 'Đơn mua hàng không tồn tại.' },
      ]);
    }
    if (po.status !== 'approved') {
      throw ruleViolation('INVALID_SOURCE_DOC', `Đơn mua hàng "${po.doc_no}" chưa được duyệt (trạng thái: ${po.status}).`, [
        { field: 'sourceId', message: 'Đơn mua hàng chưa được duyệt.' },
      ]);
    }
    if (input.partnerId !== po.supplier_id) {
      throw ruleViolation('BR-MB2_PARTNER_MISMATCH', `Nhà cung cấp trên phiếu nhập phải khớp nhà cung cấp của đơn mua "${po.doc_no}".`, [
        { field: 'partnerId', message: 'Nhà cung cấp không khớp đơn mua.' },
      ]);
    }
    return { type: 'DMH', order: po };
  }

  // GĐ5: Đơn bán hàng (DBH) cho XK lý do sales
  if (input.sourceType === 'DBH') {
    if (input.docType !== 'XK' || input.reason !== 'sales') {
      throw ruleViolation('INVALID_SOURCE_DOC', 'Đơn bán hàng (DBH) chỉ được gắn cho Phiếu xuất kho lý do Bán hàng.');
    }
    const so = db().prepare('SELECT * FROM sales_orders WHERE id = ?').get(input.sourceId);
    if (!so) {
      throw ruleViolation('INVALID_SOURCE_DOC', 'Không tìm thấy đơn bán hàng được tham chiếu.', [
        { field: 'sourceId', message: 'Đơn bán hàng không tồn tại.' },
      ]);
    }
    if (so.status !== 'approved') {
      throw ruleViolation('INVALID_SOURCE_DOC', `Đơn bán hàng "${so.doc_no}" chưa được duyệt (trạng thái: ${so.status}).`, [
        { field: 'sourceId', message: 'Đơn bán hàng chưa được duyệt.' },
      ]);
    }
    if (input.partnerId !== so.customer_id) {
      throw ruleViolation('BR-MB2_PARTNER_MISMATCH', `Khách hàng trên phiếu xuất phải khớp khách hàng của đơn bán "${so.doc_no}".`, [
        { field: 'partnerId', message: 'Khách hàng không khớp đơn bán.' },
      ]);
    }
    return { type: 'DBH', order: so };
  }

  // GĐ5: Phiếu nhập mua gốc (NK) cho XK lý do trả hàng nhà cung cấp (`supplier_return`)
  if (input.sourceType === 'NK' && disposalTransfer) {
    const origin = db().prepare("SELECT id FROM inventory_documents WHERE id = ? AND doc_type = 'NK' AND status = 'posted' AND warehouse_id = ?")
      .get(input.sourceId, input.warehouseId);
    if (!origin) {
      throw ruleViolation('INVALID_SOURCE_DOC', 'Chọn phiếu nhập gốc đã ghi sổ tại Kho xử lý.', [
        { field: 'sourceId', message: 'Phiếu nhập gốc không hợp lệ.' },
      ]);
    }
    return { type: 'disposalOrigin' };
  }

  if (input.sourceType === 'NK') {
    if (input.docType !== 'XK' || input.reason !== 'supplier_return') {
      throw ruleViolation('INVALID_SOURCE_DOC', 'Chứng từ gốc NK chỉ dùng cho Phiếu xuất trả hàng nhà cung cấp.');
    }
    const orig = db().prepare("SELECT * FROM inventory_documents WHERE id = ? AND doc_type = 'NK' AND reason = 'purchase'").get(input.sourceId);
    if (!orig || orig.status !== 'posted') {
      throw ruleViolation('INVALID_SOURCE_DOC', 'Phiếu nhập mua gốc không tồn tại hoặc chưa ghi sổ.', [
        { field: 'sourceId', message: 'Phải chọn phiếu nhập mua đã ghi sổ.' },
      ]);
    }
    if (input.partnerId !== orig.partner_id) {
      throw ruleViolation('BR-MB2_PARTNER_MISMATCH', `Nhà cung cấp phải khớp phiếu nhập mua gốc "${orig.doc_no}".`, [
        { field: 'partnerId', message: 'Nhà cung cấp không khớp phiếu nhập gốc.' },
      ]);
    }
    if (input.warehouseId !== orig.warehouse_id) {
      throw ruleViolation('INVALID_SOURCE_WAREHOUSE', `Kho xuất trả nhà cung cấp phải trùng kho với phiếu nhập gốc "${orig.doc_no}".`, [
        { field: 'warehouseId', message: 'Kho phải trùng kho phiếu nhập gốc.' },
      ]);
    }
    return { type: 'NK', origDoc: orig };
  }

  // GĐ5: Phiếu xuất bán gốc (XK) cho NK lý do hàng bán bị trả lại (`sales_return`)
  if (input.sourceType === 'XK') {
    if (input.docType !== 'NK' || input.reason !== 'sales_return') {
      throw ruleViolation('INVALID_SOURCE_DOC', 'Chứng từ gốc XK chỉ dùng cho Phiếu nhập hàng bán bị trả lại.');
    }
    const orig = db().prepare("SELECT * FROM inventory_documents WHERE id = ? AND doc_type = 'XK' AND reason = 'sales'").get(input.sourceId);
    if (!orig || orig.status !== 'posted') {
      throw ruleViolation('INVALID_SOURCE_DOC', 'Phiếu xuất bán gốc không tồn tại hoặc chưa ghi sổ.', [
        { field: 'sourceId', message: 'Phải chọn phiếu xuất bán đã ghi sổ.' },
      ]);
    }
    if (input.partnerId !== orig.partner_id) {
      throw ruleViolation('BR-MB2_PARTNER_MISMATCH', `Khách hàng phải khớp phiếu xuất bán gốc "${orig.doc_no}".`, [
        { field: 'partnerId', message: 'Khách hàng không khớp phiếu xuất gốc.' },
      ]);
    }
    return { type: 'XK', origDoc: orig };
  }

  throw ruleViolation('INVALID_SOURCE_DOC', 'Loại chứng từ gốc không hợp lệ.');
}

/**
 * GĐ5 – BR09: Kiểm tra SL không vượt SL còn lại của DMH / DBH / NK gốc / XK gốc (tính cả phiếu nháp & chờ duyệt khác).
 */
function assertCommercialSourceRemaining(sourceCtx, prepared, currentDocId = null) {
  if (!sourceCtx) return;
  const excludeSql = currentDocId ? ' AND d.id <> ?' : '';

  if (sourceCtx.type === 'DMH') {
    const po = sourceCtx.order;
    const poLines = db().prepare('SELECT id, item_id, base_qty_milli, closed_base_qty_milli FROM purchase_order_lines WHERE order_id = ?').all(po.id);
    const orderedByItem = new Map();
    const poLineMap = new Map();
    const pendingShortageByLine = new Map(db().prepare(`SELECT cl.purchase_order_line_id AS lineId,SUM(cl.qty_milli) AS qty
      FROM purchase_shortage_case_lines cl JOIN purchase_shortage_cases c ON c.id=cl.case_id
      WHERE c.purchase_order_id=? AND c.status='awaiting_approval' GROUP BY cl.purchase_order_line_id`)
      .all(po.id).map((row) => [row.lineId, row.qty]));
    for (const pl of poLines) {
      orderedByItem.set(pl.item_id, (orderedByItem.get(pl.item_id) ?? 0) + pl.base_qty_milli - pl.closed_base_qty_milli - (pendingShortageByLine.get(pl.id) ?? 0));
      poLineMap.set(pl.id, pl);
    }
    const params = currentDocId ? [po.id, currentDocId] : [po.id];
    const otherByItem = new Map(
      db()
        .prepare(
          `SELECT l.item_id, SUM(l.base_qty_milli) AS q
           FROM inventory_document_lines l
           JOIN inventory_documents d ON d.id = l.document_id
           WHERE d.source_type = 'DMH' AND d.source_id = ? AND d.doc_type = 'NK'
             AND d.reason = 'purchase' AND d.status <> 'cancelled'${excludeSql}
           GROUP BY l.item_id`,
        )
        .all(...params)
        .map((r) => [r.item_id, r.q]),
    );
    const curByItem = new Map();
    const curByLine = new Map();
    prepared.forEach((l, idx) => {
      if (!orderedByItem.has(l.itemId)) {
        throw ruleViolation('INVALID_SOURCE_ITEM', `Dòng ${idx + 1}: Mặt hàng "${l.itemCode}" không có trên đơn mua ${po.doc_no}.`, [
          { field: `lines.${idx}.itemId`, message: 'Mặt hàng không có trên đơn mua.' },
        ]);
      }
      if (!l.sourceLineId) {
        throw ruleViolation(
          'INVALID_SOURCE_ITEM',
          `Dòng ${idx + 1}: Phiếu nhập từ đơn mua ${po.doc_no} bắt buộc gắn dòng đơn mua gốc (sourceLineId).`,
          [{ field: `lines.${idx}.sourceLineId`, message: 'Thiếu dòng đơn mua gốc (sourceLineId).' }],
        );
      }
      const pl = poLineMap.get(l.sourceLineId);
      if (!pl || pl.item_id !== l.itemId) {
        throw ruleViolation('INVALID_SOURCE_ITEM', `Dòng ${idx + 1}: Dòng đơn mua gốc không tồn tại hoặc không khớp mặt hàng "${l.itemCode}".`, [
          { field: `lines.${idx}.sourceLineId`, message: 'Dòng đơn mua gốc không khớp mặt hàng.' },
        ]);
      }
      curByItem.set(l.itemId, (curByItem.get(l.itemId) ?? 0) + l.baseQtyMilli);
      curByLine.set(l.sourceLineId, (curByLine.get(l.sourceLineId) ?? 0) + l.baseQtyMilli);
    });
    const otherByLine = new Map(
      db()
        .prepare(
          `SELECT l.source_line_id, SUM(l.base_qty_milli) AS q
           FROM inventory_document_lines l
           JOIN inventory_documents d ON d.id = l.document_id
           WHERE d.source_type = 'DMH' AND d.source_id = ? AND d.doc_type = 'NK'
             AND d.reason = 'purchase' AND d.status <> 'cancelled' AND l.source_line_id IS NOT NULL${excludeSql}
           GROUP BY l.source_line_id`,
        )
        .all(...params)
        .map((r) => [r.source_line_id, r.q]),
    );
    for (const [srcLineId, curMilli] of curByLine.entries()) {
      const pl = poLineMap.get(srcLineId);
      const remaining = (pl?.base_qty_milli ?? 0) - (pl?.closed_base_qty_milli ?? 0) -
        (pendingShortageByLine.get(srcLineId) ?? 0) - (otherByLine.get(srcLineId) ?? 0);
      if (curMilli > remaining) {
        const l = prepared.find((x) => x.sourceLineId === srcLineId);
        throw ruleViolation(
          'BR09_EXCEED_SOURCE_REMAINING',
          `Mặt hàng "${l.itemCode}": SL nhận (${fromMilli(curMilli)} ${l.baseUnitCode}) vượt quá SL còn lại trên đơn mua ${po.doc_no} (${fromMilli(Math.max(0, remaining))} ${l.baseUnitCode}, đã tính các phiếu nháp/chờ duyệt khác).`,
          [{ field: `lines.${l.origIdx}.qty`, message: 'Vượt quá SL còn lại của đơn mua.' }],
        );
      }
    }
    for (const [itemId, curMilli] of curByItem.entries()) {
      const remaining = (orderedByItem.get(itemId) ?? 0) - (otherByItem.get(itemId) ?? 0);
      if (curMilli > remaining) {
        const l = prepared.find((x) => x.itemId === itemId);
        throw ruleViolation(
          'BR09_EXCEED_SOURCE_REMAINING',
          `Mặt hàng "${l.itemCode}": SL nhận (${fromMilli(curMilli)} ${l.baseUnitCode}) vượt quá SL còn lại trên đơn mua ${po.doc_no} (${fromMilli(Math.max(0, remaining))} ${l.baseUnitCode}, đã tính các phiếu nháp/chờ duyệt khác).`,
          [{ field: `lines.${l.origIdx}.qty`, message: 'Vượt quá SL còn lại của đơn mua.' }],
        );
      }
    }
    return;
  }

  if (sourceCtx.type === 'DBH') {
    const so = sourceCtx.order;
    const soLines = db().prepare('SELECT id, item_id, base_qty_milli FROM sales_order_lines WHERE order_id = ?').all(so.id);
    const orderedByItem = new Map();
    const soLineMap = new Map();
    for (const sl of soLines) {
      orderedByItem.set(sl.item_id, (orderedByItem.get(sl.item_id) ?? 0) + sl.base_qty_milli);
      soLineMap.set(sl.id, sl);
    }
    const params = currentDocId ? [so.id, currentDocId] : [so.id];
    const otherByItem = new Map(
      db()
        .prepare(
          `SELECT l.item_id, SUM(l.base_qty_milli) AS q
           FROM inventory_document_lines l
           JOIN inventory_documents d ON d.id = l.document_id
           WHERE d.source_type = 'DBH' AND d.source_id = ? AND d.doc_type = 'XK'
             AND d.reason = 'sales' AND d.status <> 'cancelled'${excludeSql}
           GROUP BY l.item_id`,
        )
        .all(...params)
        .map((r) => [r.item_id, r.q]),
    );
    const curByItem = new Map();
    const curByLine = new Map();
    prepared.forEach((l, idx) => {
      if (!orderedByItem.has(l.itemId)) {
        throw ruleViolation('INVALID_SOURCE_ITEM', `Dòng ${idx + 1}: Mặt hàng "${l.itemCode}" không có trên đơn bán ${so.doc_no}.`, [
          { field: `lines.${idx}.itemId`, message: 'Mặt hàng không có trên đơn bán.' },
        ]);
      }
      if (!l.sourceLineId) {
        throw ruleViolation(
          'INVALID_SOURCE_ITEM',
          `Dòng ${idx + 1}: Phiếu xuất từ đơn bán ${so.doc_no} bắt buộc gắn dòng đơn bán gốc (sourceLineId).`,
          [{ field: `lines.${idx}.sourceLineId`, message: 'Thiếu dòng đơn bán gốc (sourceLineId).' }],
        );
      }
      const sl = soLineMap.get(l.sourceLineId);
      if (!sl || sl.item_id !== l.itemId) {
        throw ruleViolation('INVALID_SOURCE_ITEM', `Dòng ${idx + 1}: Dòng đơn bán gốc không tồn tại hoặc không khớp mặt hàng "${l.itemCode}".`, [
          { field: `lines.${idx}.sourceLineId`, message: 'Dòng đơn bán gốc không khớp mặt hàng.' },
        ]);
      }
      curByItem.set(l.itemId, (curByItem.get(l.itemId) ?? 0) + l.baseQtyMilli);
      curByLine.set(l.sourceLineId, (curByLine.get(l.sourceLineId) ?? 0) + l.baseQtyMilli);
    });
    const otherByLine = new Map(
      db()
        .prepare(
          `SELECT l.source_line_id, SUM(l.base_qty_milli) AS q
           FROM inventory_document_lines l
           JOIN inventory_documents d ON d.id = l.document_id
           WHERE d.source_type = 'DBH' AND d.source_id = ? AND d.doc_type = 'XK'
             AND d.reason = 'sales' AND d.status <> 'cancelled' AND l.source_line_id IS NOT NULL${excludeSql}
           GROUP BY l.source_line_id`,
        )
        .all(...params)
        .map((r) => [r.source_line_id, r.q]),
    );
    for (const [srcLineId, curMilli] of curByLine.entries()) {
      const sl = soLineMap.get(srcLineId);
      const remaining = (sl?.base_qty_milli ?? 0) - (otherByLine.get(srcLineId) ?? 0);
      if (curMilli > remaining) {
        const l = prepared.find((x) => x.sourceLineId === srcLineId);
        throw ruleViolation(
          'BR09_EXCEED_SOURCE_REMAINING',
          `Mặt hàng "${l.itemCode}": SL giao (${fromMilli(curMilli)} ${l.baseUnitCode}) vượt quá SL còn lại trên đơn bán ${so.doc_no} (${fromMilli(Math.max(0, remaining))} ${l.baseUnitCode}, đã tính các phiếu nháp/chờ duyệt khác).`,
          [{ field: `lines.${l.origIdx}.qty`, message: 'Vượt quá SL còn lại của đơn bán.' }],
        );
      }
    }
    for (const [itemId, curMilli] of curByItem.entries()) {
      const remaining = (orderedByItem.get(itemId) ?? 0) - (otherByItem.get(itemId) ?? 0);
      if (curMilli > remaining) {
        const l = prepared.find((x) => x.itemId === itemId);
        throw ruleViolation(
          'BR09_EXCEED_SOURCE_REMAINING',
          `Mặt hàng "${l.itemCode}": SL giao (${fromMilli(curMilli)} ${l.baseUnitCode}) vượt quá SL còn lại trên đơn bán ${so.doc_no} (${fromMilli(Math.max(0, remaining))} ${l.baseUnitCode}, đã tính các phiếu nháp/chờ duyệt khác).`,
          [{ field: `lines.${l.origIdx}.qty`, message: 'Vượt quá SL còn lại của đơn bán.' }],
        );
      }
    }
    return;
  }

  if (sourceCtx.type === 'NK' || sourceCtx.type === 'XK') {
    const orig = sourceCtx.origDoc;
    const isSupRet = sourceCtx.type === 'NK';
    const keyOf = (itemId, lotId) => `${itemId}|${lotId ?? 0}`;
    const origMap = new Map(
      db()
        .prepare('SELECT item_id, lot_id, SUM(base_qty_milli) AS q FROM inventory_document_lines WHERE document_id = ? GROUP BY item_id, lot_id')
        .all(orig.id)
        .map((r) => [keyOf(r.item_id, r.lot_id), r.q]),
    );
    const params = currentDocId ? [sourceCtx.type, orig.id, isSupRet ? 'XK' : 'NK', isSupRet ? 'supplier_return' : 'sales_return', currentDocId] : [sourceCtx.type, orig.id, isSupRet ? 'XK' : 'NK', isSupRet ? 'supplier_return' : 'sales_return'];
    const otherMap = new Map(
      db()
        .prepare(
          `SELECT l.item_id, l.lot_id, SUM(l.base_qty_milli) AS q
           FROM inventory_document_lines l
           JOIN inventory_documents d ON d.id = l.document_id
           WHERE d.source_type = ? AND d.source_id = ? AND d.doc_type = ?
             AND d.reason = ? AND d.status <> 'cancelled'${excludeSql}
           GROUP BY l.item_id, l.lot_id`,
        )
        .all(...params)
        .map((r) => [keyOf(r.item_id, r.lot_id), r.q]),
    );
    const curMap = new Map();
    prepared.forEach((l, idx) => {
      if (l.newLotNo) {
        throw ruleViolation('INVALID_LOT', `Dòng ${idx + 1}: Phiếu trả hàng phải chọn đúng lô đã có trên phiếu gốc "${orig.doc_no}", không tạo lô mới.`, [
          { field: `lines.${idx}.lotId`, message: 'Phải chọn đúng lô của phiếu gốc.' },
        ]);
      }
      const k = keyOf(l.itemId, l.lotId);
      if (!origMap.has(k)) {
        throw ruleViolation(
          'INVALID_SOURCE_ITEM',
          `Dòng ${idx + 1}: Mặt hàng "${l.itemCode}"${l.lotNo ? ` (lô ${l.lotNo})` : ''} không có trên phiếu gốc "${orig.doc_no}".`,
          [{ field: `lines.${idx}.itemId`, message: 'Mặt hàng / lô không khớp phiếu gốc.' }],
        );
      }
      curMap.set(k, (curMap.get(k) ?? 0) + l.baseQtyMilli);
    });
    for (const [k, curMilli] of curMap.entries()) {
      const remaining = (origMap.get(k) ?? 0) - (otherMap.get(k) ?? 0);
      if (curMilli > remaining) {
        const l = prepared.find((x) => keyOf(x.itemId, x.lotId) === k);
        throw ruleViolation(
          'BR09_EXCEED_SOURCE_REMAINING',
          `Mặt hàng "${l.itemCode}": SL trả (${fromMilli(curMilli)} ${l.baseUnitCode}) vượt quá SL còn có thể trả của phiếu ${orig.doc_no} (${fromMilli(Math.max(0, remaining))} ${l.baseUnitCode}).`,
          [{ field: `lines.${l.origIdx}.qty`, message: 'Vượt quá SL còn có thể trả của phiếu gốc.' }],
        );
      }
    }
  }
}

/**
 * GĐ4: Kiểm tra xuất NVL vượt định mức trên lệnh sản xuất.
 * - Dung sai đang để trống → không chặn cứng nếu đã nhập lý do vượt, nhưng cảnh báo (`BR-SX1_OVER_BOM`).
 * - Thiếu `overBomReason` trên dòng vượt → chặn (`BR-SX1_OVER_BOM_REASON_REQUIRED`).
 */
function checkOverBomForProductionIssue(orderId, lines, currentDocId = null) {
  const bomMap = new Map(
    db()
      .prepare(
        `SELECT m.item_id, m.bom_qty_milli, m.unit_id, i.base_unit_id,
                COALESCE((SELECT iu.ratio FROM item_units iu WHERE iu.item_id = m.item_id AND iu.unit_id = m.unit_id), 1) AS ratio
         FROM production_order_materials m
         JOIN items i ON i.id = m.item_id
         WHERE m.order_id = ?`,
      )
      .all(orderId)
      .map((r) => [r.item_id, Math.round(r.bom_qty_milli * (r.unit_id === r.base_unit_id ? 1 : r.ratio))]),
  );

  // Số đã xuất ở các phiếu khác của LSX (đã ghi sổ hoặc đang nháp/chờ duyệt, trừ chứng từ đang sửa)
  const excludeSql = currentDocId ? ' AND d.id <> ?' : '';
  const issuedParams = currentDocId ? [orderId, currentDocId] : [orderId];
  const otherIssuedMap = new Map(
    db()
      .prepare(
        `SELECT l.item_id, SUM(l.base_qty_milli) AS q
         FROM inventory_document_lines l
         JOIN inventory_documents d ON d.id = l.document_id
         WHERE d.source_type = 'LSX' AND d.source_id = ? AND d.doc_type = 'XK'
           AND d.reason = 'production_material' AND d.status <> 'cancelled'${excludeSql}
         GROUP BY l.item_id`,
      )
      .all(...issuedParams)
      .map((r) => [r.item_id, r.q]),
  );

  // Số NVL thừa đã trả về (đã ghi sổ)
  const returnedMap = new Map(
    db()
      .prepare(
        `SELECT sl.item_id, SUM(sl.qty_in_milli) AS q
         FROM stock_ledger sl
         JOIN inventory_documents d ON d.id = sl.document_id
         WHERE d.source_type = 'LSX' AND d.source_id = ? AND d.doc_type = 'NK'
           AND d.reason = 'material_return' AND d.status = 'posted'
         GROUP BY sl.item_id`,
      )
      .all(orderId)
      .map((r) => [r.item_id, r.q]),
  );

  const tolerancePct = getNumberSetting('production_over_issue_tolerance_pct', 5);
  const runningAdded = new Map();
  const warnings = [];
  const missingReasonErrors = [];

  lines.forEach((l, idx) => {
    const bomBaseMilli = bomMap.get(l.itemId) ?? 0;
    const prevOther = (otherIssuedMap.get(l.itemId) ?? 0) - (returnedMap.get(l.itemId) ?? 0);
    const prevInDoc = runningAdded.get(l.itemId) ?? 0;
    const projectedMilli = prevOther + prevInDoc + l.baseQtyMilli;
    runningAdded.set(l.itemId, prevInDoc + l.baseQtyMilli);

    if (projectedMilli > bomBaseMilli) {
      const overMilli = projectedMilli - bomBaseMilli;
      const overPct = bomBaseMilli > 0 ? Number(((overMilli / bomBaseMilli) * 100).toFixed(2)) : null;
      const exceedsTolerance = bomBaseMilli > 0 && overPct > tolerancePct;
      warnings.push({
        code: 'BR-SX1_OVER_BOM',
        severity: exceedsTolerance ? 'high' : 'warning',
        lineNo: idx + 1,
        itemId: l.itemId,
        itemCode: l.itemCode,
        bomQty: fromMilli(bomBaseMilli),
        projectedQty: fromMilli(projectedMilli),
        overQty: fromMilli(overMilli),
        overPct,
        tolerancePct,
        exceedsTolerance,
        message: exceedsTolerance
          ? `Dòng ${idx + 1} (${l.itemCode}): Tổng xuất dự kiến ${fromMilli(projectedMilli)} ${l.baseUnitCode}, VƯỢT DUNG SAI định mức ${fromMilli(bomBaseMilli)} ${l.baseUnitCode} (+${fromMilli(overMilli)}, +${overPct}% > dung sai ${tolerancePct}%).`
          : `Dòng ${idx + 1} (${l.itemCode}): Tổng xuất dự kiến ${fromMilli(projectedMilli)} ${l.baseUnitCode}, vượt định mức ${fromMilli(bomBaseMilli)} ${l.baseUnitCode} (+${fromMilli(overMilli)}${overPct != null ? `, +${overPct}% ≤ dung sai ${tolerancePct}%` : ''}).`,
      });
      if (!String(l.overBomReason ?? '').trim()) {
        missingReasonErrors.push({
          field: `lines.${idx}.overBomReason`,
          message: exceedsTolerance
            ? `Dòng ${idx + 1} (${l.itemCode}): Xuất vượt quá dung sai định mức (+${overPct}% > ${tolerancePct}%), bắt buộc nhập lý do vượt.`
            : `Dòng ${idx + 1} (${l.itemCode}): Xuất vượt định mức bắt buộc nhập lý do vượt.`,
        });
      }
    }
  });

  if (missingReasonErrors.length) {
    throw ruleViolation(
      'BR-SX1_OVER_BOM_REASON_REQUIRED',
      missingReasonErrors[0].message,
      missingReasonErrors,
    );
  }
  return warnings;
}

/**
 * Kiểm tra đầu phiếu và chuẩn hóa các dòng hàng (BR02, BR03, BR10, BR-L1, BR-L2, BR-V1, BR-V2, A1, A3, A3-a, B1, B4, B7, B8, GĐ4).
 */
function prepareHeaderAndLines(input, { currentDocId = null, allowSystemReason = false } = {}) {
  const postingDate = input.postingDate ?? input.docDate;
  if (postingDate < input.docDate) {
    throw ruleViolation('BR-D8_POSTING_BEFORE_DOC_DATE', 'Ngày hạch toán không được nhỏ hơn ngày chứng từ.', [
      { field: 'postingDate', message: 'Ngày hạch toán phải lớn hơn hoặc bằng ngày chứng từ.' },
    ]);
  }

  if (SYSTEM_ONLY_REASONS.has(input.reason) && !allowSystemReason) {
    // Cho phép sửa bản nháp phiếu transfer_loss đã được sinh từ biên bản chênh lệch
    const isEditingSystemDiscrepancy =
      currentDocId &&
      input.reason === 'transfer_loss' &&
      input.sourceType === 'TRANSFER_DISCREPANCY' &&
      !!db().prepare('SELECT 1 FROM transfer_discrepancies WHERE id = ? AND resolution_doc_id = ?').get(input.sourceId, currentDocId);
    if (!isEditingSystemDiscrepancy) {
      throw ruleViolation(
        'BR-R1_SYSTEM_REASON_ONLY',
        `Lý do "${input.reason}" do hệ thống tự sinh (kiểm kê / xử lý chênh lệch chuyển kho), không được chọn khi lập tay.`,
        [{ field: 'reason', message: 'Lý do này không được chọn khi lập tay.' }],
      );
    }
  }

  // G5: Các lý do sản xuất bắt buộc gắn Lệnh sản xuất (LSX) đã duyệt và chưa đóng
  if (PRODUCTION_ORDER_REQUIRED_REASONS.has(input.reason)) {
    if (input.sourceType !== 'LSX' || !input.sourceId) {
      throw ruleViolation(
        'BR-SX2_PRODUCTION_ORDER_REQUIRED',
        'Phiếu nhập/xuất thuộc lý do sản xuất bắt buộc gắn với một Lệnh sản xuất (LSX) đã duyệt và chưa đóng.',
        [{ field: 'sourceId', message: 'Bắt buộc chọn Lệnh sản xuất (LSX).' }],
      );
    }
  }

  // GĐ5: NK purchase (← DMH), XK sales (← DBH), XK supplier_return (← NK), NK sales_return (← XK) bắt buộc gắn chứng từ nguồn
  const REQUIRED_COMMERCIAL_SOURCE = {
    'NK:purchase': { sourceType: 'DMH', label: 'Đơn mua hàng (DMH) đã duyệt' },
    'XK:sales': { sourceType: 'DBH', label: 'Đơn bán hàng (DBH) đã duyệt' },
    'XK:supplier_return': { sourceType: 'NK', label: 'Phiếu nhập mua (NK) đã ghi sổ' },
    'NK:sales_return': { sourceType: 'XK', label: 'Phiếu xuất bán (XK) đã ghi sổ' },
  };
  const reqComm = REQUIRED_COMMERCIAL_SOURCE[`${input.docType}:${input.reason}`];
  if (reqComm && (input.sourceType !== reqComm.sourceType || !input.sourceId)) {
    throw ruleViolation(
      'BR-MB1_SOURCE_REQUIRED',
      `Chứng từ lý do "${input.reason}" bắt buộc gắn với ${reqComm.label}. Nếu mua/bán không qua đơn hãy chọn lý do Khác (other).`,
      [{ field: 'sourceId', message: `Bắt buộc gắn ${reqComm.label}.` }],
    );
  }

  const wh = db().prepare('SELECT id, type, status FROM warehouses WHERE id = ?').get(input.warehouseId);
  if (!wh) throw ruleViolation('INVALID_REF', 'Kho không tồn tại.', [{ field: 'warehouseId', message: 'Kho không tồn tại.' }]);
  if (wh.status !== 'active') {
    throw ruleViolation('INACTIVE_REF', 'Kho đã ngừng theo dõi.', [{ field: 'warehouseId', message: 'Kho đã ngừng theo dõi.' }]);
  }

  let destWarehouseId = null;
  let destWh = null;
  if (input.docType === 'CK' && input.reason === 'transfer') {
    if (input.destWarehouseId === input.warehouseId) {
      throw ruleViolation('BR10_SAME_WAREHOUSE', 'Kho đến phải khác kho đi (BR10).', [
        { field: 'destWarehouseId', message: 'Kho đến phải khác kho đi.' },
      ]);
    }
    const dwh = db().prepare('SELECT id, code, name, type, status FROM warehouses WHERE id = ?').get(input.destWarehouseId);
    if (!dwh || dwh.status !== 'active') {
      throw ruleViolation('INVALID_REF', 'Kho đến không tồn tại hoặc đã ngừng theo dõi.', [
        { field: 'destWarehouseId', message: 'Kho đến không hợp lệ.' },
      ]);
    }
    destWarehouseId = dwh.id;
    destWh = dwh;
  }

  // Phần D1, D2: Kiểm tra quy tắc Kho xử lý & Kho hủy ngay khi lập/sửa phiếu
  assertWarehouseTypeDocRules({
    docType: input.docType,
    reason: input.reason,
    warehouse: wh,
    destWarehouse: destWh,
    inspectionResult: input.inspectionResult,
    allowSystemReason,
  });

  const disposalTransfer = isDisposalTransfer(input.docType, input.reason, wh, destWh);
  const sourceCtx = validateSourceReference(input, wh, { currentDocId, allowSystemReason, disposalTransfer });
  const isShortageReturnTransfer =
    input.docType === 'CK' &&
    sourceCtx?.type === 'TRANSFER_DISCREPANCY' &&
    sourceCtx.discrepancy.diff_base_qty_milli < 0;

  if (input.partnerId) {
    const partner = db().prepare('SELECT id, status, is_customer, is_supplier FROM partners WHERE id = ?').get(input.partnerId);
    if (!partner || partner.status !== 'active') {
      throw ruleViolation('INVALID_REF', 'Đối tác không tồn tại hoặc đã ngừng theo dõi.', [
        { field: 'partnerId', message: 'Đối tác không hợp lệ.' },
      ]);
    }
    if ((input.reason === 'purchase' || input.reason === 'supplier_return') && !partner.is_supplier) {
      throw ruleViolation('INVALID_PARTNER_ROLE', 'Đối tác phải là nhà cung cấp.', [
        { field: 'partnerId', message: 'Phải chọn nhà cung cấp.' },
      ]);
    }
    if ((input.reason === 'sales' || input.reason === 'sales_return') && !partner.is_customer) {
      throw ruleViolation('INVALID_PARTNER_ROLE', 'Đối tác phải là khách hàng.', [
        { field: 'partnerId', message: 'Phải chọn khách hàng.' },
      ]);
    }
  }

  // B8: Người giao hàng / Người nhận hàng
  let contactName = input.contactName ?? '';
  if (input.contactPartnerId) {
    const cp = db().prepare('SELECT id, name, status FROM partners WHERE id = ?').get(input.contactPartnerId);
    if (!cp || cp.status !== 'active') {
      throw ruleViolation('INVALID_REF', 'Đối tượng người giao/nhận hàng không tồn tại hoặc đã ngừng theo dõi.', [
        { field: 'contactPartnerId', message: 'Đối tượng không hợp lệ.' },
      ]);
    }
    if (!contactName) contactName = cp.name;
  }

  // TV5: Chứng từ điều chỉnh phải trỏ tới phiếu ĐÃ GHI SỔ cùng kho
  if (input.adjustedDocumentId) {
    if (currentDocId && input.adjustedDocumentId === currentDocId) {
      throw ruleViolation('INVALID_ADJUSTED_DOC', 'Chứng từ không thể điều chỉnh chính nó.', [
        { field: 'adjustedDocumentId', message: 'Không thể chọn chính chứng từ này.' },
      ]);
    }
    const target = db().prepare('SELECT id, doc_no, status, warehouse_id FROM inventory_documents WHERE id = ?').get(input.adjustedDocumentId);
    if (!target) {
      throw ruleViolation('INVALID_ADJUSTED_DOC', 'Không tìm thấy chứng từ gốc cần điều chỉnh.', [
        { field: 'adjustedDocumentId', message: 'Chứng từ không tồn tại.' },
      ]);
    }
    if (target.status !== 'posted') {
      throw ruleViolation('INVALID_ADJUSTED_DOC', `Chứng từ "${target.doc_no}" chưa ghi sổ, không thể lập phiếu điều chỉnh.`, [
        { field: 'adjustedDocumentId', message: 'Chỉ điều chỉnh cho chứng từ đã ghi sổ.' },
      ]);
    }
    if (target.warehouse_id !== input.warehouseId) {
      throw ruleViolation('INVALID_ADJUSTED_DOC', `Chứng từ "${target.doc_no}" không thuộc cùng kho.`, [
        { field: 'adjustedDocumentId', message: 'Chứng từ được điều chỉnh phải thuộc cùng kho.' },
      ]);
    }
  }

  const prepared = [];
  const warnings = [];
  const newLotsInDoc = new Map();

  const isLineOut = (l) => {
    if (input.docType === 'XK') return true;
    if (input.docType === 'CK') return !isShortageReturnTransfer;
    if (input.docType === 'LR') {
      return (input.reason === 'assembly' && l.lineRole === 'component') || (input.reason === 'disassembly' && l.lineRole === 'finished');
    }
    return false;
  };
  const isLineIn = (l) => {
    if (input.docType === 'NK' || input.docType === 'DK') return true;
    if (input.docType === 'LR') {
      return (input.reason === 'assembly' && l.lineRole === 'finished') || (input.reason === 'disassembly' && l.lineRole === 'component');
    }
    return false;
  };

  input.lines.forEach((l, idx) => {
    const item = db()
      .prepare('SELECT i.*, u.code AS base_unit_code FROM items i JOIN units u ON u.id = i.base_unit_id WHERE i.id = ?')
      .get(l.itemId);
    if (!item || item.status !== 'active') {
      throw ruleViolation('INVALID_REF', `Dòng ${idx + 1}: Mặt hàng không tồn tại hoặc đã ngừng theo dõi.`, [
        { field: `lines.${idx}.itemId`, message: 'Mặt hàng không hợp lệ.' },
      ]);
    }

    if (sourceCtx?.type === 'LSX' && input.docType === 'NK' && input.reason === 'production_finished' && item.id !== sourceCtx.order.item_id) {
      throw ruleViolation('INVALID_SOURCE_ITEM', `Dòng ${idx + 1}: Mặt hàng nhập thành phẩm phải khớp thành phẩm của lệnh sản xuất "${sourceCtx.order.doc_no}".`, [
        { field: `lines.${idx}.itemId`, message: 'Không khớp thành phẩm của lệnh sản xuất.' },
      ]);
    }

    // BR02: quy đổi đơn vị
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
    if (!(baseQtyMilli > 0)) {
      throw ruleViolation('INVALID_QTY', `Dòng ${idx + 1}: Số lượng quy đổi phải lớn hơn 0.`, [
        { field: `lines.${idx}.qty`, message: 'Số lượng không hợp lệ.' },
      ]);
    }

    // BR-V1: kiểm tra ô thuộc kho và đang hoạt động
    const expectedBinWh = isShortageReturnTransfer ? destWarehouseId : input.warehouseId;
    const bin = db().prepare('SELECT id, code, warehouse_id, status FROM bins WHERE id = ?').get(l.binId);
    if (!bin) {
      throw ruleViolation('BR-V1_INVALID_BIN', `Dòng ${idx + 1}: Ô không tồn tại.`, [
        { field: `lines.${idx}.binId`, message: 'Ô không tồn tại.' },
      ]);
    }
    if (bin.warehouse_id !== expectedBinWh) {
      throw ruleViolation('BR-V1_INVALID_BIN', `Dòng ${idx + 1}: Ô "${bin.code}" không thuộc kho đã chọn.`, [
        { field: `lines.${idx}.binId`, message: 'Ô không thuộc kho này.' },
      ]);
    }
    if (bin.status !== 'active') {
      throw ruleViolation('BIN_NOT_ACTIVE', `Dòng ${idx + 1}: Ô "${bin.code}" đang khóa hoặc ngừng theo dõi.`, [
        { field: `lines.${idx}.binId`, message: 'Ô đang khóa hoặc ngừng dùng.' },
      ]);
    }

    let destBinId = null;
    if (input.docType === 'CK' && input.reason === 'relocate') {
      const dbin = db().prepare('SELECT id, code, warehouse_id, status FROM bins WHERE id = ?').get(l.destBinId);
      if (!dbin || dbin.warehouse_id !== input.warehouseId) {
        throw ruleViolation('BR-V1_INVALID_BIN', `Dòng ${idx + 1}: Ô đích không tồn tại hoặc không thuộc kho đã chọn.`, [
          { field: `lines.${idx}.destBinId`, message: 'Ô đích không hợp lệ.' },
        ]);
      }
      if (dbin.status !== 'active') {
        throw ruleViolation('BIN_NOT_ACTIVE', `Dòng ${idx + 1}: Ô đích "${dbin.code}" đang khóa hoặc ngừng theo dõi.`, [
          { field: `lines.${idx}.destBinId`, message: 'Ô đích đang khóa hoặc ngừng dùng.' },
        ]);
      }
      if (dbin.id === bin.id) {
        throw ruleViolation('BR10_SAME_BIN', `Dòng ${idx + 1}: Ô đích phải khác ô nguồn.`, [
          { field: `lines.${idx}.destBinId`, message: 'Ô đích phải khác ô nguồn.' },
        ]);
      }
      destBinId = dbin.id;
    } else if (isShortageReturnTransfer) {
      destBinId = bin.id;
    }

    const outboundLine = isLineOut(l);
    const inboundLine = isLineIn(l);

    // Phần E: Chặn lưu phiếu khi ô nhập / ô đích không đáp ứng điều kiện bảo quản của mặt hàng
    if (inboundLine) {
      assertBinMeetsItemStorage(item.id, bin.id, { field: `lines.${idx}.binId`, prefix: `Dòng ${idx + 1}` });
    } else if (input.docType === 'CK' && input.reason === 'relocate' && destBinId) {
      assertBinMeetsItemStorage(item.id, destBinId, { field: `lines.${idx}.destBinId`, prefix: `Dòng ${idx + 1}` });
    } else if (isShortageReturnTransfer) {
      assertBinMeetsItemStorage(item.id, bin.id, { field: `lines.${idx}.binId`, prefix: `Dòng ${idx + 1}` });
    }
    const autoLotFromLsx =
      sourceCtx?.type === 'LSX' && input.docType === 'NK' && input.reason === 'production_finished' && item.lot_tracked;

    // Lô (BR-L1, A3, A3-a, B4, B8)
    let lotId = l.lotId;
    let lotNoForMsg = null;
    let newLotNo = null;
    let newLotMfgDate = null;
    let newLotExpDate = null;
    if (input.docType === 'NK' && input.reason === 'purchase') {
      assertNewPurchaseLot(item.id, lotId, l.newLot?.lotNo, `lines.${idx}.lotId`);
    }

    if (l.newLot) {
      if (!inboundLine) {
        throw ruleViolation('CANNOT_CREATE_LOT_ON_ISSUE', `Dòng ${idx + 1}: Dòng xuất không được tạo lô mới.`, [
          { field: `lines.${idx}.lotId`, message: 'Chọn lô có sẵn khi xuất.' },
        ]);
      }
      if (!item.lot_tracked) {
        throw ruleViolation('LOT_NOT_TRACKED', `Dòng ${idx + 1}: Mặt hàng "${item.code}" không quản lý theo lô.`, [
          { field: `lines.${idx}.lotId`, message: 'Mặt hàng không quản lý lô.' },
        ]);
      }
      newLotNo = l.newLot.lotNo;
      newLotMfgDate = l.newLot.mfgDate ?? null;
      newLotExpDate = l.newLot.expDate ?? null;
      lotNoForMsg = newLotNo;

      assertPendingLotNoMismatch(item.id, item.code, newLotNo, newLotMfgDate, newLotExpDate, `lines.${idx}.newLot.lotNo`);

      const key = `${item.id}|${newLotNo.toLowerCase()}`;
      if (newLotsInDoc.has(key)) {
        const prev = newLotsInDoc.get(key);
        if (prev.mfgDate !== newLotMfgDate || prev.expDate !== newLotExpDate) {
          throw ruleViolation(
            'BR-L1_LOT_MISMATCH',
            `Dòng ${idx + 1} (${item.code}): Lô "${newLotNo}" lặp lại trong phiếu với ngày SX hoặc hạn dùng khác nhau.`,
            [{ field: `lines.${idx}.newLot.lotNo`, message: 'Lô cùng số nhưng khác NSX / HSD.' }],
          );
        }
      } else {
        newLotsInDoc.set(key, { mfgDate: newLotMfgDate, expDate: newLotExpDate });
      }
    } else if (item.lot_tracked) {
      if (!lotId) {
        if (!autoLotFromLsx) {
          throw ruleViolation('BR-L1_LOT_REQUIRED', `Dòng ${idx + 1} (${item.code}): Mặt hàng quản lý theo lô bắt buộc có lô.`, [
            { field: `lines.${idx}.lotId`, message: 'Bắt buộc chọn hoặc tạo lô.' },
          ]);
        }
      } else {
        const lot = db().prepare('SELECT * FROM lots WHERE id = ?').get(lotId);
        if (!lot || lot.item_id !== item.id) {
          throw ruleViolation('INVALID_LOT', `Dòng ${idx + 1}: Lô không thuộc mặt hàng "${item.code}".`, [
            { field: `lines.${idx}.lotId`, message: 'Lô không hợp lệ.' },
          ]);
        }
        lotNoForMsg = lot.lot_no;

        // B4 & B8: kiểm tra HSD lô theo NGÀY HẠCH TOÁN (`postingDate`) cho mọi dòng xuất
        if (outboundLine && !ALLOW_NON_AVAILABLE_LOT_REASONS.has(input.reason)) {
          if (lot.status === 'expired' || (lot.exp_date && lot.exp_date < postingDate)) {
            throw ruleViolation(
              'BR-L2_LOT_EXPIRED',
              `Dòng ${idx + 1} (${item.code}, lô ${lot.lot_no}): Lô đã hết hạn tính đến ngày hạch toán ${postingDate}, không được xuất.`,
              [{ field: `lines.${idx}.lotId`, message: 'Lô đã hết hạn, không được xuất.' }],
            );
          }
          if (lot.status === 'quarantine' && disposalTransfer) {
            assertDisposalOrigin({
              sourceType: input.sourceType, sourceId: input.sourceId, warehouseId: input.warehouseId,
              itemId: item.id, lotId, postingDate,
            });
          } else if (lot.status === 'quarantine' || lot.status === 'locked') {
            throw ruleViolation(
              'BR-L2_LOT_NOT_AVAILABLE',
              `Dòng ${idx + 1} (${item.code}, lô ${lot.lot_no}): Lô đang ở trạng thái ${lot.status === 'quarantine' ? 'chờ kiểm tra (cách ly)' : 'khóa'}, không được xuất.`,
              [{ field: `lines.${idx}.lotId`, message: 'Lô không ở trạng thái khả dụng.' }],
            );
          }
        }
      }
    } else if (lotId) {
      throw ruleViolation('LOT_NOT_TRACKED', `Dòng ${idx + 1} (${item.code}): Mặt hàng không quản lý theo lô.`, [
        { field: `lines.${idx}.lotId`, message: 'Không chọn lô cho mặt hàng này.' },
      ]);
    }

    // B1: Đơn giá và thành tiền
    let unitCost = l.unitCost;
    let amount = l.amount;
    if (unitCost === undefined && amount !== undefined && l.qty > 0) {
      unitCost = Number((Math.round(amount) / l.qty).toFixed(4));
    }

    if (input.docType === 'NK' && input.reason === 'sales_return' && sourceCtx?.type === 'XK') {
      // GĐ5: Hàng bán bị trả lại tự lấy đơn giá = giá xuất của dòng phiếu xuất gốc (không nhập tay)
      const origBaseCost = getOriginalSalesIssueBaseCost(sourceCtx.origDoc.id, item.id, lotId ?? null);
      unitCost = Number((origBaseCost * ratio).toFixed(4));
      amount = Math.round(fromMilli(baseQtyMilli) * origBaseCost);
    } else if (input.docType === 'DK' || (input.docType === 'NK' && REQUIRE_POSITIVE_COST_NK_REASONS.has(input.reason))) {
      if (!(unitCost > 0)) {
        throw ruleViolation(
          'BR-C1_UNIT_COST_REQUIRED',
          `Dòng ${idx + 1} (${item.code}): Bắt buộc nhập đơn giá lớn hơn 0.`,
          [{ field: `lines.${idx}.unitCost`, message: 'Đơn giá phải lớn hơn 0.' }],
        );
      }
      amount = amount !== undefined ? Math.round(amount) : Math.round(l.qty * unitCost);
    } else if (input.docType === 'NK' && PLANNED_COST_NK_REASONS.has(input.reason)) {
      if (!(unitCost > 0)) {
        if (!(item.planned_cost > 0)) {
          throw ruleViolation(
            'BR-C2_PLANNED_COST_MISSING',
            `Dòng ${idx + 1} (${item.code}): Mặt hàng chưa có giá kế hoạch, không thể nhập với giá 0.`,
            [{ field: `lines.${idx}.unitCost`, message: 'Mặt hàng chưa có giá kế hoạch.' }],
          );
        }
        unitCost = Number((item.planned_cost * ratio).toFixed(4));
      }
      amount = Math.round(l.qty * unitCost);
    } else {
      unitCost = unitCost ?? 0;
      amount = amount !== undefined ? Math.round(amount) : Math.round(l.qty * unitCost);
    }

    prepared.push({
      origIdx: idx,
      lineNo: idx + 1,
      lineRole: input.docType === 'LR' ? l.lineRole : null,
      itemId: item.id,
      itemCode: item.code,
      baseUnitCode: item.base_unit_code,
      unitId: l.unitId,
      qtyMilli,
      ratio,
      baseQtyMilli,
      lotId: lotId ?? null,
      lotNo: lotNoForMsg,
      newLotNo,
      newLotMfgDate,
      newLotExpDate,
      newLotStatus: l.newLot?.status ?? 'available',
      binId: bin.id,
      binCode: bin.code,
      destBinId,
      unitCost,
      amount,
      keepManualCost: l.keepManualCost ? 1 : 0,
      sourceLineId: l.sourceLineId ?? null,
      overBomReason: l.overBomReason ?? '',
      note: l.note ?? '',
      _isOut: outboundLine,
      _isIn: inboundLine,
    });
  });

  // GĐ5: Kiểm tra BR09 không vượt SL còn lại của DMH / DBH / NK gốc / XK gốc
  if (sourceCtx && ['DMH', 'DBH', 'NK', 'XK'].includes(sourceCtx.type)) {
    assertCommercialSourceRemaining(sourceCtx, prepared, currentDocId);
  }

  // A1, B7, B8: Chặn xuất vượt tồn / xuất lùi ngày theo NGÀY HẠCH TOÁN ngay khi lưu (XK, CK, LR xuất)
  const outLines = prepared.filter((l) => l._isOut);
  if (outLines.length && !(input.docType === 'XK' && input.reason === 'transfer_loss')) {
    assertIssueStockAvailable(input.warehouseId, postingDate, outLines, input);
  }

  // GĐ4: Kiểm tra vượt định mức NVL khi xuất cho lệnh SX
  if (sourceCtx?.type === 'LSX' && input.docType === 'XK' && input.reason === 'production_material') {
    warnings.push(...checkOverBomForProductionIssue(sourceCtx.order.id, prepared, currentDocId));
  }

  // Phần G3: Chặn vượt sức chứa theo kiện (BR-PG1) và cất ngoài POG (BR-PG2) ngay khi lưu
  const isShortageReturnForPog = input.docType === 'CK' && input.sourceType === 'TRANSFER_DISCREPANCY' && !!(prepared[0]?.destBinId === prepared[0]?.binId);
  const pogInboundEntries = [];
  for (const p of prepared) {
    if (p._isIn) {
      pogInboundEntries.push({ binId: p.binId, itemId: p.itemId, baseQtyMilli: p.baseQtyMilli, fieldPrefix: `lines.${p.origIdx}`, lineNo: p.lineNo });
    } else if (input.docType === 'CK' && input.reason === 'relocate' && p.destBinId) {
      pogInboundEntries.push({ binId: p.destBinId, itemId: p.itemId, baseQtyMilli: p.baseQtyMilli, fieldPrefix: `lines.${p.origIdx}`, lineNo: p.lineNo });
    }
  }
  if (pogInboundEntries.length && !isShortageReturnForPog && input.sourceType !== 'KK') {
    assertInboundPogAndCapacity(pogInboundEntries, {
      fieldKey: input.docType === 'CK' && input.reason === 'relocate' ? 'destBinId' : 'binId',
    });
  }
  // Phần G4: Chuyển kho từ Kho hàng mới bắt buộc kho đích có POG & còn sức chứa
  if (input.docType === 'CK' && input.reason === 'transfer') {
    const srcWhRow = db().prepare('SELECT id, code, type FROM warehouses WHERE id = ?').get(input.warehouseId);
    const dstWhRow = destWarehouseId ? db().prepare('SELECT id, code, type FROM warehouses WHERE id = ?').get(destWarehouseId) : null;
    if (isNewItemsWarehouse(srcWhRow)) {
      assertNewItemsTransferDestinationHasPog(dstWhRow, prepared);
    }
  }

  // BR-V2: cảnh báo vượt sức chứa ô cho các dòng nhập (NK, DK, LR nhập) – bỏ qua ô đã áp POG (G3)
  const inLines = prepared.filter((l) => l._isIn);
  if (inLines.length) {
    warnings.push(...checkBinCapacityWarnings(inLines));
  }

  return { postingDate, destWarehouseId, contactName, prepared, warnings };
}

function saveLines(docId, lines) {
  db().prepare('DELETE FROM inventory_document_lines WHERE document_id = ?').run(docId);
  const ins = db().prepare(
    `INSERT INTO inventory_document_lines
      (document_id, line_no, line_role, item_id, unit_id, qty_milli, ratio, base_qty_milli, lot_id,
       new_lot_no, new_lot_mfg_date, new_lot_exp_date, new_lot_status, bin_id, dest_bin_id, unit_cost, amount, keep_manual_cost, source_line_id, over_bom_reason, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const l of lines) {
    ins.run(
      docId,
      l.lineNo,
      l.lineRole,
      l.itemId,
      l.unitId,
      l.qtyMilli,
      l.ratio,
      l.baseQtyMilli,
      l.lotId,
      l.newLotNo,
      l.newLotMfgDate,
      l.newLotExpDate,
      l.newLotStatus,
      l.binId,
      l.destBinId,
      l.unitCost,
      l.amount,
      l.keepManualCost,
      l.sourceLineId ?? null,
      l.overBomReason,
      l.note,
    );
  }
}

export function createDocument(input, actor, ip) {
  const meta = docMeta(input.docType);
  if (!hasPermission(actor, meta.fn, 'create')) {
    throw forbidden(`Bạn không có quyền thêm ${meta.name}.`);
  }
  assertWarehouseAccess(actor, input.warehouseId);
  const postingDate = input.postingDate ?? input.docDate;
  if (postingDate < input.docDate) {
    throw ruleViolation('BR-D8_POSTING_BEFORE_DOC_DATE', 'Ngày hạch toán không được nhỏ hơn ngày chứng từ.', [
      { field: 'postingDate', message: 'Ngày hạch toán phải lớn hơn hoặc bằng ngày chứng từ.' },
    ]);
  }
  assertPeriodOpen(postingDate);
  if (input.docType === 'DK') assertOpeningBalancePreconditions(input.warehouseId);

  let docId;
  let warnings = [];
  db().transaction(() => {
    if (input.docType === 'DK') assertOpeningBalancePreconditions(input.warehouseId);
    const prep = prepareHeaderAndLines(input);
    warnings = prep.warnings;
    const docNo = nextDocNumber(meta.prefix, input.docDate);
    docId = Number(
      db()
        .prepare(
          `INSERT INTO inventory_documents
            (doc_no, doc_date, posting_date, doc_type, reason, warehouse_id, dest_warehouse_id, partner_id,
             source_type, source_id, contact_partner_id, contact_name, attached_doc_count,
             external_doc_no, external_doc_date, adjusted_document_id, inspection_result, status, note, version, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, 1, ?)`,
        )
        .run(
          docNo,
          input.docDate,
          prep.postingDate,
          input.docType,
          input.reason,
          input.warehouseId,
          prep.destWarehouseId,
          input.partnerId,
          input.sourceType ?? null,
          input.sourceId ?? null,
          input.contactPartnerId,
          prep.contactName,
          input.attachedDocCount,
          input.externalDocNo,
          input.externalDocDate,
          input.adjustedDocumentId,
          input.inspectionResult ?? '',
          input.note,
          actor.id,
        ).lastInsertRowid,
    );
    saveLines(docId, prep.prepared);
    recordDocumentEditor(meta.approvalDocType, docId, actor.id);
    const snapshot = buildAuditSnapshot(docId);
    writeAudit({ userId: actor.id, action: 'DOC_CREATE', entity: 'inventory_documents', entityId: docId, after: snapshot, ip });
  })();

  return getDocument(docId, actor, warnings);
}

export function updateDocument(id, input, actor, ip) {
  const existing = mustGetDocRaw(id);
  const meta = docMeta(existing.doc_type);
  if (!hasPermission(actor, meta.fn, 'update')) {
    throw forbidden(`Bạn không có quyền sửa ${meta.name}.`);
  }
  // G1: Phiếu thừa/thiếu sinh từ kiểm kê không được sửa riêng lẻ
  if (existing.source_type === 'KK') {
    throw ruleViolation('BR-K2_STOCKTAKE_DOC_LOCKED', 'Phiếu thừa/thiếu sinh từ phiếu kiểm kê không được sửa riêng lẻ.');
  }
  if (input.docType !== existing.doc_type) {
    throw ruleViolation('DOC_TYPE_IMMUTABLE', 'Không thể đổi loại chứng từ.');
  }
  assertVersion(existing.version, input.version);
  if (existing.status === 'posted') {
    throw ruleViolation('BR07_POSTED_IMMUTABLE', 'Chứng từ đã ghi sổ không thể sửa. Cần bỏ ghi sổ trước.');
  }
  if (existing.status === 'cancelled') {
    throw ruleViolation('DOC_CANCELLED', 'Chứng từ đã hủy không thể sửa.');
  }
  if (actor.id !== existing.created_by) {
    throw ruleViolation('BR-D7_NOT_CREATOR', 'Chỉ người lập chứng từ mới được sửa phiếu này.');
  }

  const newPostingDate = input.postingDate ?? input.docDate;
  if (newPostingDate < input.docDate) {
    throw ruleViolation('BR-D8_POSTING_BEFORE_DOC_DATE', 'Ngày hạch toán không được nhỏ hơn ngày chứng từ.', [
      { field: 'postingDate', message: 'Ngày hạch toán phải lớn hơn hoặc bằng ngày chứng từ.' },
    ]);
  }

  assertWarehouseAccess(actor, existing.warehouse_id);
  assertWarehouseAccess(actor, input.warehouseId);
  assertPeriodOpen(existing.posting_date ?? existing.doc_date);
  assertPeriodOpen(newPostingDate);
  if (existing.doc_type === 'DK') {
    assertOpeningBalancePreconditions(existing.warehouse_id, existing.id);
    assertOpeningBalancePreconditions(input.warehouseId, existing.id);
  }

  let warnings = [];
  db().transaction(() => {
    if (existing.doc_type === 'DK') {
      assertOpeningBalancePreconditions(existing.warehouse_id, existing.id);
      assertOpeningBalancePreconditions(input.warehouseId, existing.id);
    }
    const before = buildAuditSnapshot(id);
    const prep = prepareHeaderAndLines(input, { currentDocId: id });
    warnings = prep.warnings;
    db()
      .prepare(
        `UPDATE inventory_documents
         SET doc_date = ?, posting_date = ?, reason = ?, warehouse_id = ?, dest_warehouse_id = ?, partner_id = ?,
             source_type = ?, source_id = ?, contact_partner_id = ?, contact_name = ?, attached_doc_count = ?,
             external_doc_no = ?, external_doc_date = ?, adjusted_document_id = ?, inspection_result = ?,
             note = ?, status = 'draft', version = version + 1, updated_at = ${NOW}, updated_by = ?
         WHERE id = ? AND version = ?`,
      )
      .run(
        input.docDate,
        prep.postingDate,
        input.reason,
        input.warehouseId,
        prep.destWarehouseId,
        input.partnerId,
        input.sourceType ?? null,
        input.sourceId ?? null,
        input.contactPartnerId,
        prep.contactName,
        input.attachedDocCount,
        input.externalDocNo,
        input.externalDocDate,
        input.adjustedDocumentId,
        input.inspectionResult ?? '',
        input.note,
        actor.id,
        id,
        existing.version,
      );
    saveLines(id, prep.prepared);
    recordDocumentEditor(meta.approvalDocType, id, actor.id);
    const after = buildAuditSnapshot(id);
    writeAudit({ userId: actor.id, action: 'DOC_UPDATE', entity: 'inventory_documents', entityId: id, before, after, ip });
  })();

  return getDocument(id, actor, warnings);
}

/** Kiểm tra lại ràng buộc ngày hạch toán, chứng từ gốc, lô, tồn và đơn giá trước khi gửi duyệt. */
function validateBeforeSubmitDoc(doc) {
  if (doc.source_type === 'DMH' && doc.doc_type === 'NK' && doc.reason === 'purchase') {
    assertMaterialPurchaseWarehouse(doc.source_id, doc.warehouse_id);
  }
  const effectivePostingDate = doc.posting_date ?? doc.doc_date;
  const srcWh = db().prepare('SELECT id, code, name, type FROM warehouses WHERE id = ?').get(doc.warehouse_id);
  const dstWh = doc.dest_warehouse_id
    ? db().prepare('SELECT id, code, name, type FROM warehouses WHERE id = ?').get(doc.dest_warehouse_id)
    : null;
  const disposalTransfer = isDisposalTransfer(doc.doc_type, doc.reason, srcWh, dstWh);
  if (effectivePostingDate < doc.doc_date) {
    throw ruleViolation('BR-D8_POSTING_BEFORE_DOC_DATE', 'Ngày hạch toán không được nhỏ hơn ngày chứng từ.');
  }

  // G5: Kiểm tra lại bắt buộc LSX khi gửi duyệt
  if (PRODUCTION_ORDER_REQUIRED_REASONS.has(doc.reason) && (doc.source_type !== 'LSX' || !doc.source_id)) {
    throw ruleViolation(
      'BR-SX2_PRODUCTION_ORDER_REQUIRED',
      'Phiếu nhập/xuất thuộc lý do sản xuất bắt buộc gắn với một Lệnh sản xuất (LSX) đã duyệt và chưa đóng.',
    );
  }

  // GĐ5: Kiểm tra lại chứng từ gốc thương mại + BR09 trước khi gửi duyệt
  const REQUIRED_COMMERCIAL_SOURCE = {
    'NK:purchase': 'DMH',
    'XK:sales': 'DBH',
    'XK:supplier_return': 'NK',
    'NK:sales_return': 'XK',
  };
  const reqType = REQUIRED_COMMERCIAL_SOURCE[`${doc.doc_type}:${doc.reason}`];
  if (reqType && (doc.source_type !== reqType || !doc.source_id)) {
    throw ruleViolation('BR-MB1_SOURCE_REQUIRED', 'Chứng từ bắt buộc gắn với chứng từ nguồn hợp lệ.');
  }
  if (doc.source_type && ['DMH', 'DBH', 'NK', 'XK'].includes(doc.source_type)) {
    const wh = db().prepare('SELECT id, type, status FROM warehouses WHERE id = ?').get(doc.warehouse_id);
    const sCtx = validateSourceReference(
      {
        docType: doc.doc_type,
        reason: doc.reason,
        warehouseId: doc.warehouse_id,
        partnerId: doc.partner_id,
        sourceType: doc.source_type,
        sourceId: doc.source_id,
      },
      wh,
      { currentDocId: doc.id, disposalTransfer },
    );
    const docLinesForCheck = db()
      .prepare(
        `SELECT l.line_no, l.item_id AS itemId, i.code AS itemCode, u.code AS baseUnitCode,
                l.base_qty_milli AS baseQtyMilli, l.lot_id AS lotId, lt.lot_no AS lotNo,
                l.new_lot_no AS newLotNo, l.source_line_id AS sourceLineId
         FROM inventory_document_lines l
         JOIN items i ON i.id = l.item_id
         JOIN units u ON u.id = i.base_unit_id
         LEFT JOIN lots lt ON lt.id = l.lot_id
         WHERE l.document_id = ? ORDER BY l.line_no`,
      )
      .all(doc.id)
      .map((r, idx) => ({ ...r, origIdx: idx }));
    assertCommercialSourceRemaining(sCtx, docLinesForCheck, doc.id);
  }

  if (doc.source_type === 'LSX' && doc.source_id) {
    const order = db().prepare('SELECT status, doc_no FROM production_orders WHERE id = ?').get(doc.source_id);
    if (!order) throw ruleViolation('INVALID_SOURCE_DOC', 'Lệnh sản xuất liên kết không tồn tại.');
    if (order.status === 'closed') {
      throw ruleViolation('BR16_PRODUCTION_ORDER_CLOSED', `Lệnh sản xuất "${order.doc_no}" đã đóng, không thể gửi duyệt phiếu (BR16).`);
    }
    if (order.status !== 'approved') {
      throw ruleViolation('INVALID_SOURCE_DOC', `Lệnh sản xuất "${order.doc_no}" chưa được duyệt.`);
    }
  }

  const rows = db()
    .prepare(
      `SELECT l.*, i.code AS item_code, i.planned_cost, u.code AS base_unit_code, b.code AS bin_code,
              lt.lot_no, lt.exp_date, lt.status AS lot_status
       FROM inventory_document_lines l
       JOIN items i ON i.id = l.item_id
       JOIN units u ON u.id = i.base_unit_id
       JOIN bins b ON b.id = l.bin_id
       LEFT JOIN lots lt ON lt.id = l.lot_id
       WHERE l.document_id = ? ORDER BY l.line_no`,
    )
    .all(doc.id);

  const isShortageReturn =
    doc.doc_type === 'CK' &&
    doc.source_type === 'TRANSFER_DISCREPANCY' &&
    doc.source_id &&
    (db().prepare('SELECT diff_base_qty_milli FROM transfer_discrepancies WHERE id = ?').pluck().get(doc.source_id) ?? 0) < 0;

  const isInbound = (r) =>
    doc.doc_type === 'NK' ||
    doc.doc_type === 'DK' ||
    (doc.doc_type === 'LR' &&
      ((doc.reason === 'assembly' && r.line_role === 'finished') || (doc.reason === 'disassembly' && r.line_role === 'component')));

  const isOutbound = (r) =>
    (doc.doc_type === 'XK' && doc.reason !== 'transfer_loss') ||
    (doc.doc_type === 'CK' && !isShortageReturn) ||
    (doc.doc_type === 'LR' &&
      ((doc.reason === 'assembly' && r.line_role === 'component') || (doc.reason === 'disassembly' && r.line_role === 'finished')));

  // Phần D & E: Kiểm tra lại quy tắc loại kho và điều kiện bảo quản trước khi gửi duyệt
  assertWarehouseTypeDocRules({
    docType: doc.doc_type,
    reason: doc.reason,
    warehouse: srcWh,
    destWarehouse: dstWh,
    inspectionResult: doc.inspection_result,
    allowSystemReason: doc.source_type === 'KK' || doc.source_type === 'TRANSFER_DISCREPANCY',
  });

  // A3-a + Phần E: kiểm tra lại lệch NSX/HSD cho lô mới và điều kiện bảo quản trước khi gửi duyệt
  rows.forEach((r, idx) => {
    if (doc.doc_type === 'NK' && doc.reason === 'purchase') {
      assertNewPurchaseLot(r.item_id, r.lot_id, r.new_lot_no, `lines.${idx}.lotId`);
    }
    if (isInbound(r)) {
      if (!r.lot_id && r.new_lot_no) {
        assertPendingLotNoMismatch(r.item_id, r.item_code, r.new_lot_no, r.new_lot_mfg_date, r.new_lot_exp_date, `lines.${idx}.newLot.lotNo`);
      }
      assertBinMeetsItemStorage(r.item_id, r.bin_id, { field: `lines.${idx}.binId`, prefix: `Dòng ${idx + 1}` });
    } else if (doc.doc_type === 'CK' && doc.reason === 'relocate' && r.dest_bin_id) {
      assertBinMeetsItemStorage(r.item_id, r.dest_bin_id, { field: `lines.${idx}.destBinId`, prefix: `Dòng ${idx + 1}` });
    } else if (isShortageReturn) {
      assertBinMeetsItemStorage(r.item_id, r.bin_id, { field: `lines.${idx}.binId`, prefix: `Dòng ${idx + 1}` });
    }
  });

  // Phần G3 & G4: Kiểm tra lại POG, sức chứa kiện và Kho hàng mới trước khi gửi duyệt
  if (doc.source_type !== 'KK' && !isShortageReturn) {
    const pogEntries = [];
    rows.forEach((r, idx) => {
      if (isInbound(r)) {
        pogEntries.push({ binId: r.bin_id, itemId: r.item_id, baseQtyMilli: r.base_qty_milli, fieldPrefix: `lines.${idx}`, lineNo: r.line_no });
      } else if (doc.doc_type === 'CK' && doc.reason === 'relocate' && r.dest_bin_id) {
        pogEntries.push({ binId: r.dest_bin_id, itemId: r.item_id, baseQtyMilli: r.base_qty_milli, fieldPrefix: `lines.${idx}`, lineNo: r.line_no });
      }
    });
    if (pogEntries.length) {
      assertInboundPogAndCapacity(pogEntries, {
        fieldKey: doc.doc_type === 'CK' && doc.reason === 'relocate' ? 'destBinId' : 'binId',
      });
    }
    if (doc.doc_type === 'CK' && doc.reason === 'transfer' && isNewItemsWarehouse(srcWh)) {
      assertNewItemsTransferDestinationHasPog(
        dstWh,
        rows.map((r) => ({ itemId: r.item_id, baseQtyMilli: r.base_qty_milli })),
      );
    }
  }

  if (doc.doc_type === 'DK' || (doc.doc_type === 'NK' && REQUIRE_POSITIVE_COST_NK_REASONS.has(doc.reason))) {
    for (const r of rows) {
      if (!(r.unit_cost > 0)) {
        throw ruleViolation('BR-C1_UNIT_COST_REQUIRED', `Dòng ${r.line_no} (${r.item_code}): Bắt buộc nhập đơn giá lớn hơn 0.`);
      }
    }
  } else if (doc.doc_type === 'NK' && PLANNED_COST_NK_REASONS.has(doc.reason)) {
    for (const r of rows) {
      if (!(r.unit_cost > 0) && !(r.planned_cost > 0)) {
        throw ruleViolation('BR-C2_PLANNED_COST_MISSING', `Dòng ${r.line_no} (${r.item_code}): Mặt hàng chưa có giá kế hoạch.`);
      }
    }
  }

  const outRows = rows.filter(isOutbound);
  if (outRows.length) {
    if (!ALLOW_NON_AVAILABLE_LOT_REASONS.has(doc.reason)) {
      for (const r of outRows) {
        if (!r.lot_id) continue;
        if (r.lot_status === 'expired' || (r.exp_date && r.exp_date < effectivePostingDate)) {
          throw ruleViolation(
            'BR-L2_LOT_EXPIRED',
            `Dòng ${r.line_no} (${r.item_code}, lô ${r.lot_no}): Lô đã hết hạn tính đến ngày hạch toán ${effectivePostingDate}, không được xuất.`,
          );
        }
        if (r.lot_status === 'quarantine' && disposalTransfer) {
          assertDisposalOrigin({
            sourceType: doc.source_type, sourceId: doc.source_id, warehouseId: doc.warehouse_id,
            itemId: r.item_id, lotId: r.lot_id, postingDate: effectivePostingDate,
          });
        } else if (r.lot_status === 'quarantine' || r.lot_status === 'locked') {
          throw ruleViolation(
            'BR-L2_LOT_NOT_AVAILABLE',
            `Dòng ${r.line_no} (${r.item_code}, lô ${r.lot_no}): Lô không ở trạng thái khả dụng, không được xuất.`,
          );
        }
      }
    }
    assertIssueStockAvailable(
      doc.warehouse_id,
      effectivePostingDate,
      outRows.map((r) => ({
        binId: r.bin_id,
        itemId: r.item_id,
        lotId: r.lot_id,
        baseQtyMilli: r.base_qty_milli,
        itemCode: r.item_code,
        binCode: r.bin_code,
        lotNo: r.lot_no,
        baseUnitCode: r.base_unit_code,
      })),
      { docType: doc.doc_type, reason: doc.reason, sourceType: doc.source_type, sourceId: doc.source_id },
    );
  }

  // Kiểm tra lại lý do vượt định mức trên phiếu xuất NVL của LSX
  if (doc.source_type === 'LSX' && doc.source_id && doc.doc_type === 'XK' && doc.reason === 'production_material') {
    checkOverBomForProductionIssue(
      doc.source_id,
      rows.map((r) => ({
        itemId: r.item_id,
        itemCode: r.item_code,
        baseUnitCode: r.base_unit_code,
        baseQtyMilli: r.base_qty_milli,
        overBomReason: r.over_bom_reason,
      })),
      doc.id,
    );
  }
}

export function submitInventoryDoc(id, { version, comment }, actor, ip) {
  const doc = mustGetDocRaw(id);
  const meta = docMeta(doc.doc_type);
  if (!hasPermission(actor, meta.fn, 'create') && !hasPermission(actor, meta.fn, 'update')) {
    throw forbidden(`Bạn không có quyền gửi duyệt ${meta.name}.`);
  }
  if (doc.doc_type === 'DK') assertOpeningBalancePreconditions(doc.warehouse_id, doc.id);
  submitDocument({
    table: 'inventory_documents',
    doc,
    approvalDocType: meta.approvalDocType,
    actor,
    version,
    comment,
    ip,
    validateBeforeSubmit: () => {
      if (doc.doc_type === 'DK') assertOpeningBalancePreconditions(doc.warehouse_id, doc.id);
      assertPickingReady(doc);
      validateBeforeSubmitDoc(doc);
    },
  });
  return getDocument(id, actor);
}

export function approveInventoryDoc(id, { version, comment }, actor, ip) {
  const doc = mustGetDocRaw(id);
  const meta = docMeta(doc.doc_type);
  if (!hasPermission(actor, meta.fn, 'approve')) {
    throw forbidden(`Bạn không có quyền duyệt ${meta.name}.`);
  }
  if (doc.doc_type === 'DK') assertOpeningBalancePreconditions(doc.warehouse_id, doc.id);
  approveDocument({
    table: 'inventory_documents',
    doc,
    approvalDocType: meta.approvalDocType,
    actor,
    version,
    comment,
    ip,
    finalStatus: 'posted',
    onFinalApprove: () => {
      if (doc.doc_type === 'DK') assertOpeningBalancePreconditions(doc.warehouse_id, doc.id);
      assertPickingReady(doc);
      if (doc.source_type === 'LSX' && doc.source_id) {
        const order = db().prepare('SELECT status, doc_no FROM production_orders WHERE id = ?').get(doc.source_id);
        if (order?.status === 'closed') {
          throw ruleViolation('BR16_PRODUCTION_ORDER_CLOSED', `Lệnh sản xuất "${order.doc_no}" đã đóng, không thể ghi sổ phiếu liên quan (BR16).`);
        }
      }
      return postInventoryDocument(doc.id, { userId: actor.id, ip });
    },
  });
  return getDocument(id, actor);
}

export function rejectInventoryDoc(id, { version, comment }, actor, ip) {
  const doc = mustGetDocRaw(id);
  const meta = docMeta(doc.doc_type);
  if (!hasPermission(actor, meta.fn, 'approve')) {
    throw forbidden(`Bạn không có quyền từ chối duyệt ${meta.name}.`);
  }
  rejectDocument({
    table: 'inventory_documents',
    doc,
    approvalDocType: meta.approvalDocType,
    actor,
    version,
    comment,
    ip,
  });
  return getDocument(id, actor);
}

export function cancelInventoryDoc(id, { version, comment }, actor, ip) {
  const doc = mustGetDocRaw(id);
  const meta = docMeta(doc.doc_type);
  if (!hasPermission(actor, meta.fn, 'cancel')) {
    throw forbidden(`Bạn không có quyền hủy ${meta.name}.`);
  }
  // G1: Phiếu thừa/thiếu sinh từ kiểm kê không được hủy riêng lẻ
  if (doc.source_type === 'KK') {
    throw ruleViolation('BR-K2_STOCKTAKE_DOC_LOCKED', 'Phiếu thừa/thiếu sinh từ phiếu kiểm kê không được hủy riêng lẻ.');
  }
  db().transaction(() => {
    cancelDocument({
      table: 'inventory_documents',
      doc,
      approvalDocType: meta.approvalDocType,
      actor,
      version,
      comment,
      ip,
    });
    // G3: Nếu hủy phiếu xử lý biên bản chênh lệch đang nháp → đưa biên bản về lại Chờ xử lý (`pending`)
    if (doc.source_type === 'TRANSFER_DISCREPANCY' && doc.source_id) {
      const disc = db()
        .prepare('SELECT id, doc_no, status FROM transfer_discrepancies WHERE id = ? AND resolution_doc_id = ?')
        .get(doc.source_id, doc.id);
      if (disc && disc.status === 'in_progress') {
        db()
          .prepare(
            `UPDATE transfer_discrepancies
             SET status = 'pending', resolution_type = NULL, resolution_note = '',
                 resolution_doc_id = NULL, resolved_at = NULL, resolved_by = NULL
             WHERE id = ?`,
          )
          .run(disc.id);
        writeAudit({
          userId: actor.id,
          action: 'TRANSFER_DISCREPANCY_REOPEN',
          entity: 'transfer_discrepancies',
          entityId: disc.id,
          before: { docNo: disc.doc_no, status: 'in_progress', resolutionDocId: doc.id },
          after: { docNo: disc.doc_no, status: 'pending', cancelledDocNo: doc.doc_no, comment: comment ?? '' },
          ip,
        });
      }
    }
  })();
  return getDocument(id, actor);
}

export function unpostInventoryDoc(id, { version, comment }, actor, ip) {
  const doc = mustGetDocRaw(id);
  const meta = docMeta(doc.doc_type);
  if (!hasPermission(actor, meta.fn, 'unpost')) {
    throw forbidden(`Bạn không có quyền bỏ ghi sổ ${meta.name}.`);
  }
  // G1: Chặn sớm trước khi vào máy duyệt để báo đúng mã lỗi BR-K2 / BR-CK2
  if (doc.source_type === 'KK') {
    throw ruleViolation(
      'BR-K2_STOCKTAKE_DOC_LOCKED',
      'Phiếu thừa/thiếu sinh từ phiếu kiểm kê không được bỏ ghi sổ riêng lẻ. Hãy lập phiếu kiểm kê mới hoặc chứng từ điều chỉnh.',
    );
  }
  if (doc.source_type === 'TRANSFER_DISCREPANCY') {
    throw ruleViolation(
      'BR-CK2_DISCREPANCY_DOC_LOCKED',
      'Phiếu xử lý biên bản chênh lệch chuyển kho đã ghi sổ không được bỏ ghi sổ riêng lẻ.',
    );
  }
  if (doc.doc_type === 'DK') assertOpeningBalancePreconditions(doc.warehouse_id, doc.id);
  unpostDocumentWithAudit({
    table: 'inventory_documents',
    doc,
    approvalDocType: meta.approvalDocType,
    actor,
    version,
    comment,
    ip,
    onUnpost: (reason) => unpostInventoryDocument(doc.id, { userId: actor.id, reason, ip }),
  });
  return getDocument(id, actor);
}

/**
 * TV7 – Màn hình "Lịch sử chứng từ" (chỉ đọc – TV8).
 */
export function getDocumentHistory(id, actor) {
  const doc = mustGetDocRaw(id);
  const meta = docMeta(doc.doc_type);
  if (!hasPermission(actor, meta.fn, 'view') && !hasPermission(actor, meta.fn, 'approve')) {
    throw forbidden('Bạn không có quyền xem lịch sử chứng từ này.');
  }
  assertDocViewWarehouseAccess(actor, doc);

  const audits = db()
    .prepare(
      `SELECT a.id, a.occurred_at AS occurredAt, a.user_id AS userId, u.full_name AS userName, u.username,
              a.action, a.before_json, a.after_json, a.ip
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.user_id
       WHERE a.entity = 'inventory_documents' AND a.entity_id = ?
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

  const postingSnapshots = db()
    .prepare(
      `SELECT s.id, s.posting_seq AS postingSeq, s.posted_at AS postedAt,
              s.posted_by AS postedBy, u.full_name AS postedByName,
              s.doc_version AS docVersion, s.snapshot_json
       FROM document_posting_snapshots s
       JOIN users u ON u.id = s.posted_by
       WHERE s.document_id = ?
       ORDER BY s.posting_seq ASC`,
    )
    .all(id)
    .map((r) => ({
      id: r.id,
      postingSeq: r.postingSeq,
      postedAt: r.postedAt,
      postedBy: r.postedBy,
      postedByName: r.postedByName,
      docVersion: r.docVersion,
      snapshot: applyJsonTextCorrections(
        JSON.parse(r.snapshot_json),
        getTextCorrections('document_posting_snapshots', r.id),
        'snapshot_json',
      ),
    }));

  const archivedLedgers = db()
    .prepare(
      `SELECT a.id, a.posting_seq AS postingSeq, a.unposted_at AS unpostedAt,
              a.unposted_by AS unpostedBy, u.full_name AS unpostedByName,
              a.unpost_reason AS unpostReason, a.original_ledger_id AS originalLedgerId,
              a.posting_date AS postingDate, a.period_ym AS periodYm,
              i.code AS itemCode, i.name AS itemName, b.code AS binCode, lt.lot_no AS lotNo,
              a.qty_in_milli, a.qty_out_milli, a.unit_cost AS unitCost,
              a.value_in AS valueIn, a.value_out AS valueOut, a.cost_source AS costSource
       FROM stock_ledger_archives a
       JOIN users u ON u.id = a.unposted_by
       JOIN items i ON i.id = a.item_id
       JOIN bins b ON b.id = a.bin_id
       LEFT JOIN lots lt ON lt.id = a.lot_id
       WHERE a.document_id = ?
       ORDER BY a.id ASC`,
    )
    .all(id)
    .map(({ qty_in_milli, qty_out_milli, ...rest }) => ({
      ...rest,
      qtyIn: fromMilli(qty_in_milli),
      qtyOut: fromMilli(qty_out_milli),
    }));

  return {
    timeline: audits,
    approvalHistories: getApprovalHistory(meta.approvalDocType, id),
    postingSnapshots,
    archivedLedgers,
    removedAttachments: listRemovedAttachmentsForDoc(id),
  };
}

/**
 * MH25 – Danh sách chứng từ chờ duyệt của người dùng hiện tại (gồm cả NK/XK/CK/LR/DK, LSX và KK).
 * B2: danh sách cá nhân của ADMIN luôn rỗng. Chế độ theo dõi dành riêng cho ADMIN.
 * B3: Người lập hoặc từng sửa phiếu không thấy phiếu trong danh sách chờ duyệt.
 */
export function listPendingApprovals(actor, { overview = false } = {}) {
  if (overview && !isAdmin(actor)) throw forbidden('Chỉ quản trị hệ thống được xem toàn bộ chứng từ chờ duyệt.');
  if (!overview && isAdmin(actor)) return [];

  const allowedWh = allowedWarehouseIds(actor);
  const roleCodes = new Set((actor.roles ?? []).map((r) => r.code));
  const items = [];
  const visibleRole = (row, approvalDocType, table, level) => {
    const config = getApprovalRole(approvalDocType, level);
    if (overview) return config;
    if (!config.roleCode || !roleCodes.has(config.roleCode)) return null;
    if (row.created_by === actor.id || hasEditedDocument(approvalDocType, table, row.id, actor.id)) return null;
    if (level === 2 && getCurrentCycleL1ApproverId(approvalDocType, row.id) === actor.id) return null;
    return config;
  };

  // 1) Chứng từ kho (NK, XK, CK, LR, DK)
  const where = ["d.status IN ('pending_l1', 'pending_l2')"];
  const params = [];
  if (allowedWh !== null) {
    where.push(`d.warehouse_id IN (${allowedWh.map(() => '?').join(',') || 'NULL'})`);
    params.push(...allowedWh);
  }
  const candidates = db()
    .prepare(`${DOC_SELECT} WHERE ${where.join(' AND ')} ORDER BY COALESCE(d.posting_date, d.doc_date) DESC, d.id DESC`)
    .all(...params);

  for (const r of candidates) {
    const meta = docMeta(r.doc_type);
    if (!hasPermission(actor, meta.fn, 'approve')) continue;
    const level = r.status === 'pending_l1' ? 1 : 2;
    const cfg = visibleRole(r, meta.approvalDocType, 'inventory_documents', level);
    if (!cfg) continue;

    items.push({
      ...mapDocHeader(r),
      approvalDocType: meta.approvalDocType,
      docTypeName: meta.name,
      pendingLevel: level,
      requiredRoleName: cfg.roleName,
    });
  }

  // 2) Lệnh sản xuất (LSX)
  if (hasPermission(actor, 'PRODUCTION_ORDER', 'approve')) {
    const poRows = db()
      .prepare(
        `SELECT p.*, i.code AS item_code, i.name AS item_name,
                mw.code AS mat_wh_code, mw.name AS mat_wh_name,
                fw.code AS fin_wh_code, fw.name AS fin_wh_name,
                cu.full_name AS created_by_name
         FROM production_orders p
         JOIN items i ON i.id = p.item_id
         JOIN warehouses mw ON mw.id = p.material_warehouse_id
         JOIN warehouses fw ON fw.id = p.finished_warehouse_id
         JOIN users cu ON cu.id = p.created_by
         WHERE p.status IN ('pending_l1', 'pending_l2')
         ORDER BY p.posting_date DESC, p.id DESC`,
      )
      .all();
    for (const p of poRows) {
      if (!canUseWarehouse(actor, p.material_warehouse_id) || !canUseWarehouse(actor, p.finished_warehouse_id)) continue;
      const level = p.status === 'pending_l1' ? 1 : 2;
      const cfg = visibleRole(p, 'PRODUCTION_ORDER', 'production_orders', level);
      if (!cfg) continue;

      items.push({
        id: p.id,
        docNo: p.doc_no,
        docDate: p.doc_date,
        postingDate: p.posting_date,
        docType: 'LSX',
        reason: `${p.item_code} – ${p.item_name} (SL: ${fromMilli(p.planned_qty_milli)})`,
        warehouseId: p.material_warehouse_id,
        warehouseCode: `${p.mat_wh_code} → ${p.fin_wh_code}`,
        warehouseName: `${p.mat_wh_name} → ${p.fin_wh_name}`,
        status: p.status,
        note: p.note,
        version: p.version,
        totalAmount: 0,
        createdBy: p.created_by,
        createdByName: p.created_by_name,
        approvalDocType: 'PRODUCTION_ORDER',
        docTypeName: 'Lệnh sản xuất',
        pendingLevel: level,
        requiredRoleName: cfg.roleName,
      });
    }
  }

  // 3) Kiểm kê kho (KK)
  if (hasPermission(actor, 'STOCKTAKE', 'approve')) {
    const stRows = db()
      .prepare(
        `SELECT s.*, w.code AS warehouse_code, w.name AS warehouse_name, cu.full_name AS created_by_name,
                (SELECT COALESCE(SUM(ABS(l.diff_value)), 0) FROM stocktake_lines l WHERE l.stocktake_id = s.id) AS total_diff_value
         FROM stocktakes s
         JOIN warehouses w ON w.id = s.warehouse_id
         JOIN users cu ON cu.id = s.created_by
         WHERE s.status IN ('pending_l1', 'pending_l2')
         ORDER BY s.posting_date DESC, s.id DESC`,
      )
      .all();
    for (const s of stRows) {
      if (!canUseWarehouse(actor, s.warehouse_id)) continue;
      const level = s.status === 'pending_l1' ? 1 : 2;
      const cfg = visibleRole(s, 'STOCKTAKE', 'stocktakes', level);
      if (!cfg) continue;

      items.push({
        id: s.id,
        docNo: s.doc_no,
        docDate: s.doc_date,
        postingDate: s.posting_date,
        docType: 'KK',
        reason: `Kiểm kê (${s.scope_type})`,
        warehouseId: s.warehouse_id,
        warehouseCode: s.warehouse_code,
        warehouseName: s.warehouse_name,
        status: s.status,
        note: s.note,
        version: s.version,
        totalAmount: s.total_diff_value ?? 0,
        createdBy: s.created_by,
        createdByName: s.created_by_name,
        approvalDocType: 'STOCKTAKE',
        docTypeName: 'Phiếu kiểm kê',
        pendingLevel: level,
        requiredRoleName: cfg.roleName,
      });
    }
  }

  // 4) Đơn mua hàng (DMH)
  if (hasPermission(actor, 'PURCHASE_ORDER', 'approve')) {
    const poRows = db()
      .prepare(
        `SELECT po.*, p.code AS partner_code, p.name AS partner_name, cu.full_name AS created_by_name
         FROM purchase_orders po
         JOIN partners p ON p.id = po.supplier_id
         JOIN users cu ON cu.id = po.created_by
         WHERE po.status IN ('pending_l1', 'pending_l2')
         ORDER BY po.posting_date DESC, po.id DESC`,
      )
      .all();
    for (const po of poRows) {
      const level = po.status === 'pending_l1' ? 1 : 2;
      const cfg = visibleRole(po, 'PURCHASE_ORDER', 'purchase_orders', level);
      if (!cfg) continue;

      items.push({
        id: po.id,
        docNo: po.doc_no,
        docDate: po.doc_date,
        postingDate: po.posting_date,
        docType: 'DMH',
        reason: `NCC: ${po.partner_code} – ${po.partner_name}`,
        warehouseId: null,
        warehouseCode: '—',
        warehouseName: 'Toàn công ty',
        status: po.status,
        note: po.note,
        version: po.version,
        totalAmount: po.grand_total ?? 0,
        createdBy: po.created_by,
        createdByName: po.created_by_name,
        approvalDocType: 'PURCHASE_ORDER',
        docTypeName: 'Đơn mua hàng',
        pendingLevel: level,
        requiredRoleName: cfg.roleName,
      });
    }
  }

  // 5) Đơn bán hàng (DBH)
  if (hasPermission(actor, 'SALES_ORDER', 'approve')) {
    const soRows = db()
      .prepare(
        `SELECT so.*, p.code AS partner_code, p.name AS partner_name, cu.full_name AS created_by_name
         FROM sales_orders so
         JOIN partners p ON p.id = so.customer_id
         JOIN users cu ON cu.id = so.created_by
         WHERE so.status IN ('pending_l1', 'pending_l2')
         ORDER BY so.posting_date DESC, so.id DESC`,
      )
      .all();
    for (const so of soRows) {
      const level = so.status === 'pending_l1' ? 1 : 2;
      const cfg = visibleRole(so, 'SALES_ORDER', 'sales_orders', level);
      if (!cfg) continue;

      items.push({
        id: so.id,
        docNo: so.doc_no,
        docDate: so.doc_date,
        postingDate: so.posting_date,
        docType: 'DBH',
        reason: `KH: ${so.partner_code} – ${so.partner_name}`,
        warehouseId: null,
        warehouseCode: '—',
        warehouseName: 'Toàn công ty',
        status: so.status,
        note: so.note,
        version: so.version,
        totalAmount: so.grand_total ?? 0,
        createdBy: so.created_by,
        createdByName: so.created_by_name,
        approvalDocType: 'SALES_ORDER',
        docTypeName: 'Đơn bán hàng',
        pendingLevel: level,
        requiredRoleName: cfg.roleName,
      });
    }
  }

  items.sort((a, b) => (b.postingDate || b.docDate).localeCompare(a.postingDate || a.docDate) || b.id - a.id);
  return items;
}

/**
 * GĐ5: Danh sách dòng còn có thể trả lại từ 1 phiếu NK mua hàng (cho trả hàng NCC)
 * hoặc 1 phiếu XK bán hàng (cho hàng bán bị trả lại, kèm đơn giá xuất gốc).
 */
export function getDocumentReturnableLines(docId, actor) {
  const doc = mustGetDocRaw(docId);
  const meta = docMeta(doc.doc_type);
  if (!hasPermission(actor, meta.fn, 'view') && !hasPermission(actor, 'INV_RECEIPT', 'create') && !hasPermission(actor, 'INV_ISSUE', 'create')) {
    throw forbidden('Bạn không có quyền tra cứu phiếu gốc này.');
  }
  assertDocViewWarehouseAccess(actor, doc);
  const isSupRet = doc.doc_type === 'NK' && doc.reason === 'purchase';
  const isSalRet = doc.doc_type === 'XK' && doc.reason === 'sales';
  if ((!isSupRet && !isSalRet) || doc.status !== 'posted') {
    throw ruleViolation('INVALID_SOURCE_DOC', 'Chỉ tra cứu được hàng có thể trả từ phiếu nhập mua hoặc xuất bán đã ghi sổ.');
  }

  const keyOf = (itemId, lotId) => `${itemId}|${lotId ?? 0}`;
  const origLines = db()
    .prepare(
      `SELECT l.item_id, i.code AS item_code, i.name AS item_name, i.base_unit_id, u.code AS base_unit_code, i.lot_tracked,
              l.lot_id, lt.lot_no, MAX(l.bin_id) AS bin_id, SUM(l.base_qty_milli) AS orig_milli
       FROM inventory_document_lines l
       JOIN items i ON i.id = l.item_id
       JOIN units u ON u.id = i.base_unit_id
       LEFT JOIN lots lt ON lt.id = l.lot_id
       WHERE l.document_id = ?
       GROUP BY l.item_id, l.lot_id
       ORDER BY MIN(l.line_no) ASC`,
    )
    .all(docId);

  const alreadyRetMap = new Map(
    db()
      .prepare(
        `SELECT l.item_id, l.lot_id, SUM(l.base_qty_milli) AS q
         FROM inventory_document_lines l
         JOIN inventory_documents d ON d.id = l.document_id
         WHERE d.source_type = ? AND d.source_id = ? AND d.doc_type = ?
           AND d.reason = ? AND d.status <> 'cancelled'
         GROUP BY l.item_id, l.lot_id`,
      )
      .all(doc.doc_type, docId, isSupRet ? 'XK' : 'NK', isSupRet ? 'supplier_return' : 'sales_return')
      .map((r) => [keyOf(r.item_id, r.lot_id), r.q]),
  );

  return {
    documentId: doc.id,
    docNo: doc.doc_no,
    docType: doc.doc_type,
    warehouseId: doc.warehouse_id,
    partnerId: doc.partner_id,
    lines: origLines
      .map((r) => {
        const returnedMilli = alreadyRetMap.get(keyOf(r.item_id, r.lot_id)) ?? 0;
        const remainingMilli = Math.max(0, r.orig_milli - returnedMilli);
        const origBaseCost = isSalRet ? getOriginalSalesIssueBaseCost(docId, r.item_id, r.lot_id) : 0;
        return {
          itemId: r.item_id,
          itemCode: r.item_code,
          itemName: r.item_name,
          baseUnitId: r.base_unit_id,
          baseUnitCode: r.base_unit_code,
          lotTracked: !!r.lot_tracked,
          lotId: r.lot_id ?? null,
          lotNo: r.lot_no ?? null,
          binId: r.bin_id,
          originalBaseQty: fromMilli(r.orig_milli),
          returnedBaseQty: fromMilli(returnedMilli),
          remainingBaseQty: fromMilli(remainingMilli),
          unitCost: Number(origBaseCost.toFixed(4)),
        };
      })
      .filter((l) => l.remainingBaseQty > 0),
  };
}

/**
 * MH28 – Thẻ kho (tính theo ngày hạch toán `stock_ledger.posting_date`).
 */
export function getStockCard({ itemId, warehouseId, from, to, lotId, binId }, actor) {
  assertWarehouseAccess(actor, warehouseId);
  if (from > to) {
    throw ruleViolation('INVALID_DATES', 'Từ ngày phải nhỏ hơn hoặc bằng đến ngày.', [
      { field: 'to', message: 'Đến ngày phải sau hoặc bằng từ ngày.' },
    ]);
  }
  const item = db()
    .prepare(
      `SELECT i.id, i.code, i.name, i.lot_tracked, u.code AS base_unit_code, u.name AS base_unit_name
       FROM items i JOIN units u ON u.id = i.base_unit_id WHERE i.id = ?`,
    )
    .get(itemId);
  if (!item) throw notFound('Không tìm thấy vật tư hàng hóa.');
  const warehouse = db().prepare('SELECT id, code, name FROM warehouses WHERE id = ?').get(warehouseId);
  if (!warehouse) throw notFound('Không tìm thấy kho.');

  const extraWhere = [];
  const extraParams = [];
  if (lotId) {
    extraWhere.push('sl.lot_id = ?');
    extraParams.push(lotId);
  }
  if (binId) {
    extraWhere.push('sl.bin_id = ?');
    extraParams.push(binId);
  }
  const extraSql = extraWhere.length ? ` AND ${extraWhere.join(' AND ')}` : '';

  const openingRow = db()
    .prepare(
      `SELECT COALESCE(SUM(sl.qty_in_milli - sl.qty_out_milli), 0) AS qty_milli,
              COALESCE(SUM(sl.value_in - sl.value_out), 0) AS value
       FROM stock_ledger sl
       WHERE sl.item_id = ? AND sl.warehouse_id = ? AND sl.posting_date < ?${extraSql}`,
    )
    .get(itemId, warehouseId, from, ...extraParams);
  const openingMilli = openingRow?.qty_milli ?? 0;
  const openingValue = openingRow?.value ?? 0;

  // Thứ tự trong cùng ngày: nhập trước, xuất sau (A1)
  const movements = db()
    .prepare(
      `SELECT sl.id, sl.posting_date, sl.document_id, sl.qty_in_milli, sl.qty_out_milli,
              sl.unit_cost, sl.value_in, sl.value_out, sl.cost_source,
              d.doc_no, d.doc_date, d.doc_type, d.reason, d.note AS doc_note,
              b.code AS bin_code, lt.lot_no
       FROM stock_ledger sl
       JOIN inventory_documents d ON d.id = sl.document_id
       JOIN bins b ON b.id = sl.bin_id
       LEFT JOIN lots lt ON lt.id = sl.lot_id
       WHERE sl.item_id = ? AND sl.warehouse_id = ? AND sl.posting_date BETWEEN ? AND ?${extraSql}
       ORDER BY sl.posting_date ASC, CASE WHEN sl.qty_in_milli > 0 THEN 0 ELSE 1 END ASC, sl.id ASC`,
    )
    .all(itemId, warehouseId, from, to, ...extraParams);

  let runningMilli = openingMilli;
  let runningValue = openingValue;
  let totalInMilli = 0;
  let totalOutMilli = 0;
  let totalInValue = 0;
  let totalOutValue = 0;
  const rows = movements.map((m) => {
    totalInMilli += m.qty_in_milli;
    totalOutMilli += m.qty_out_milli;
    totalInValue += m.value_in;
    totalOutValue += m.value_out;
    runningMilli += m.qty_in_milli - m.qty_out_milli;
    runningValue += m.value_in - m.value_out;
    return {
      id: m.id,
      postingDate: m.posting_date,
      docDate: m.doc_date,
      documentId: m.document_id,
      docNo: m.doc_no,
      docType: m.doc_type,
      reason: m.reason,
      note: m.doc_note,
      binCode: m.bin_code,
      lotNo: m.lot_no ?? null,
      qtyIn: fromMilli(m.qty_in_milli),
      qtyOut: fromMilli(m.qty_out_milli),
      unitCost: m.unit_cost,
      valueIn: m.value_in,
      valueOut: m.value_out,
      costSource: m.cost_source,
      balanceQty: fromMilli(runningMilli),
      balanceValue: runningValue,
    };
  });

  // Kiểm tra các kỳ trong khoảng [from, to] đã tính giá chưa
  const y1 = Number(from.slice(0, 4));
  const m1 = Number(from.slice(5, 7));
  const y2 = Number(to.slice(0, 4));
  const m2 = Number(to.slice(5, 7));
  let isProvisionalCost = false;
  let cy = y1;
  let cm = m1;
  while (cy < y2 || (cy === y2 && cm <= m2)) {
    const pr = db().prepare('SELECT costing_status FROM periods WHERE year = ? AND month = ?').get(cy, cm);
    if (!pr || pr.costing_status !== 'costed') {
      isProvisionalCost = true;
      break;
    }
    cm += 1;
    if (cm > 12) {
      cm = 1;
      cy += 1;
    }
  }

  return {
    item: {
      id: item.id,
      code: item.code,
      name: item.name,
      lotTracked: !!item.lot_tracked,
      baseUnitCode: item.base_unit_code,
      baseUnitName: item.base_unit_name,
    },
    warehouse,
    from,
    to,
    isProvisionalCost,
    provisionalNote: isProvisionalCost ? 'Giá tạm – kỳ chưa tính giá' : null,
    openingQty: fromMilli(openingMilli),
    openingValue,
    totalInQty: fromMilli(totalInMilli),
    totalInValue,
    totalOutQty: fromMilli(totalOutMilli),
    totalOutValue,
    closingQty: fromMilli(runningMilli),
    closingValue: runningValue,
    rows,
  };
}
