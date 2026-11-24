import { getDb } from '../../db/connection.js';
import { forbidden, notFound, ruleViolation } from '../../core/errors/index.js';
import { writeAudit } from '../../core/audit.js';
import { nextDocNumber } from '../../core/numbering.js';
import { assertPeriodOpen } from '../../core/periods.js';
import { fromMilli, toMilli } from '../../core/qty.js';
import { allowedWarehouseIds, assertWarehouseAccess } from '../../core/warehouseScope.js';
import { hasPermission, isAdmin } from '../../core/permissions/index.js';
import {
  ALLOW_NON_AVAILABLE_LOT_REASONS,
  PLANNED_COST_NK_REASONS,
  REQUIRE_POSITIVE_COST_NK_REASONS,
  assertIssueStockAvailable,
  assertPendingLotNoMismatch,
  postInventoryDocument,
  unpostInventoryDocument,
} from '../../core/posting/index.js';
import {
  assertVersion,
  approveDocument,
  cancelDocument,
  getApprovalHistory,
  getApprovalRole,
  getCurrentCycleL1ApproverId,
  hasEditedDocument,
  recordDocumentEditor,
  rejectDocument,
  submitDocument,
  unpostDocumentWithAudit,
} from '../../core/approval/index.js';
import { DOC_TYPE_META } from './schema.js';
import { checkBinCapacityWarnings } from './suggestions.js';
import { listAttachmentsForDoc, listRemovedAttachmentsForDoc } from './attachments.js';

const db = () => getDb();
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

export function docMeta(docType) {
  const m = DOC_TYPE_META[docType];
  if (!m) throw ruleViolation('INVALID_DOC_TYPE', `Loại chứng từ không hợp lệ: ${docType}`);
  return m;
}

/** B6: Kho đã có bất kỳ phiếu NK/XK nào đã ghi sổ thì khóa mọi thao tác số dư đầu kỳ (DK). */
export function warehouseHasPostedMovements(warehouseId) {
  return !!db()
    .prepare(
      "SELECT 1 FROM inventory_documents WHERE warehouse_id = ? AND doc_type IN ('NK', 'XK') AND status = 'posted' LIMIT 1",
    )
    .get(warehouseId);
}

export function assertWarehouseNoPostedMovements(warehouseId) {
  if (warehouseHasPostedMovements(warehouseId)) {
    throw ruleViolation(
      'BR-OB1_WAREHOUSE_HAS_TRANSACTIONS',
      'Kho đã có phiếu nhập/xuất đã ghi sổ, không thể thao tác số dư đầu kỳ. Hãy lập phiếu nhập/xuất lý do Khác để điều chỉnh.',
      [{ field: 'warehouseId', message: 'Kho đã có phát sinh nhập/xuất.' }],
    );
  }
}

function mustGetDocRaw(id) {
  const row = db().prepare('SELECT * FROM inventory_documents WHERE id = ?').get(id);
  if (!row) throw notFound('Không tìm thấy chứng từ kho.');
  return row;
}

const DOC_SELECT = `
  SELECT d.*,
         w.code AS warehouse_code, w.name AS warehouse_name,
         p.code AS partner_code, p.name AS partner_name,
         cp.code AS contact_partner_code, cp.name AS contact_partner_name,
         ad.doc_no AS adjusted_doc_no, ad.doc_type AS adjusted_doc_type,
         ad.doc_date AS adjusted_doc_date, ad.posting_date AS adjusted_posting_date,
         cu.full_name AS created_by_name,
         pu.full_name AS posted_by_name,
         (SELECT COUNT(*) FROM inventory_document_lines l WHERE l.document_id = d.id) AS line_count,
         (SELECT COALESCE(SUM(l.amount), 0) FROM inventory_document_lines l WHERE l.document_id = d.id) AS total_amount
  FROM inventory_documents d
  JOIN warehouses w ON w.id = d.warehouse_id
  LEFT JOIN partners p ON p.id = d.partner_id
  LEFT JOIN partners cp ON cp.id = d.contact_partner_id
  LEFT JOIN inventory_documents ad ON ad.id = d.adjusted_document_id
  JOIN users cu ON cu.id = d.created_by
  LEFT JOIN users pu ON pu.id = d.posted_by`;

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
    partnerId: r.partner_id,
    partnerCode: r.partner_code ?? null,
    partnerName: r.partner_name ?? null,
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
    note: r.note,
    version: r.version,
    lineCount: r.line_count ?? 0,
    totalAmount: r.total_amount ?? 0,
    createdAt: r.created_at,
    createdBy: r.created_by,
    createdByName: r.created_by_name,
    updatedAt: r.updated_at,
    qrCode: `DOC:${r.doc_no}`,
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
              lt.lot_no, lt.mfg_date, lt.exp_date, lt.status AS lot_status
       FROM inventory_document_lines l
       JOIN items i ON i.id = l.item_id
       JOIN units u ON u.id = l.unit_id
       JOIN units bu ON bu.id = i.base_unit_id
       JOIN bins b ON b.id = l.bin_id
       JOIN zones z ON z.id = b.zone_id
       LEFT JOIN lots lt ON lt.id = l.lot_id
       WHERE l.document_id = ?
       ORDER BY l.line_no, l.id`,
    )
    .all(docId)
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
      lotId: r.lot_id,
      lotNo: r.lot_no ?? r.new_lot_no ?? null,
      mfgDate: r.mfg_date ?? r.new_lot_mfg_date ?? null,
      expDate: r.exp_date ?? r.new_lot_exp_date ?? null,
      lotStatus: r.lot_status ?? null,
      isPendingNewLot: !r.lot_id && !!r.new_lot_no,
      newLot: !r.lot_id && r.new_lot_no ? { lotNo: r.new_lot_no, mfgDate: r.new_lot_mfg_date, expDate: r.new_lot_exp_date } : null,
      binId: r.bin_id,
      binCode: r.bin_code,
      zoneCode: r.zone_code,
      unitCost: r.unit_cost,
      amount: r.amount,
      keepManualCost: !!r.keep_manual_cost,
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

/** Tính xem người dùng hiện tại có thể bấm duyệt chứng từ này hay không (để UI bật/tắt nút). */
function computeApprovalUiMeta(doc, actor) {
  const meta = docMeta(doc.doc_type);
  const level = doc.status === 'pending_l1' ? 1 : doc.status === 'pending_l2' ? 2 : null;
  const level1Cfg = getApprovalRole(meta.approvalDocType, 1);
  const level2Cfg = getApprovalRole(meta.approvalDocType, 2);

  let canApproveNow = false;
  let cannotApproveReason = null;
  if (level) {
    const cfg = level === 1 ? level1Cfg : level2Cfg;
    const roleCodes = new Set((actor.roles ?? []).map((r) => r.code));
    if (isAdmin(actor)) {
      cannotApproveReason = 'Tài khoản ADMIN không được duyệt chứng từ (BR-D6).';
    } else if (!hasPermission(actor, meta.fn, 'approve')) {
      cannotApproveReason = 'Bạn không có quyền duyệt loại chứng từ này.';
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
  return {
    pendingLevel: level,
    canApproveNow,
    cannotApproveReason,
    approvalConfig: { level1: level1Cfg, level2: level2Cfg },
  };
}

export function getDocument(id, actor, warnings = []) {
  const raw = db().prepare(`${DOC_SELECT} WHERE d.id = ?`).get(id);
  if (!raw) throw notFound('Không tìm thấy chứng từ kho.');
  const meta = docMeta(raw.doc_type);
  if (!hasPermission(actor, meta.fn, 'view') && !hasPermission(actor, meta.fn, 'approve')) {
    throw forbidden('Bạn không có quyền xem loại chứng từ này.');
  }
  assertWarehouseAccess(actor, raw.warehouse_id);
  return {
    ...mapDocHeader(raw),
    ...computeApprovalUiMeta(raw, actor),
    lines: getDocLines(id),
    approvalHistories: getApprovalHistory(meta.approvalDocType, id),
    adjustmentDocuments: getAdjustmentDocuments(id),
    attachments: listAttachmentsForDoc(id),
    importRun: getImportRunMeta(raw.import_run_id),
    warnings,
  };
}

export function listDocuments(filters, paging, actor) {
  const meta = docMeta(filters.type);
  if (!hasPermission(actor, meta.fn, 'view')) {
    throw forbidden(`Bạn không có quyền xem ${meta.name}.`);
  }

  const where = ['d.doc_type = ?'];
  const params = [filters.type];

  if (filters.warehouseId) {
    assertWarehouseAccess(actor, filters.warehouseId);
    where.push('d.warehouse_id = ?');
    params.push(filters.warehouseId);
  } else {
    const allowed = allowedWarehouseIds(actor);
    if (allowed !== null) {
      where.push(`d.warehouse_id IN (${allowed.map(() => '?').join(',') || 'NULL'})`);
      params.push(...allowed);
    }
  }
  if (filters.status) {
    where.push('d.status = ?');
    params.push(filters.status);
  }
  if (filters.reason) {
    where.push('d.reason = ?');
    params.push(filters.reason);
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
    where.push('(d.doc_no LIKE ? OR d.note LIKE ? OR d.external_doc_no LIKE ? OR d.contact_name LIKE ? OR p.name LIKE ?)');
    params.push(`%${filters.q}%`, `%${filters.q}%`, `%${filters.q}%`, `%${filters.q}%`, `%${filters.q}%`);
  }

  const w = `WHERE ${where.join(' AND ')}`;
  const total = db()
    .prepare(`SELECT COUNT(*) FROM inventory_documents d LEFT JOIN partners p ON p.id = d.partner_id ${w}`)
    .pluck()
    .get(...params);
  const rows = db()
    .prepare(`${DOC_SELECT} ${w} ORDER BY COALESCE(d.posting_date, d.doc_date) DESC, d.id DESC LIMIT ? OFFSET ?`)
    .all(...params, paging.limit, paging.offset)
    .map(mapDocHeader);
  return { rows, total };
}

/**
 * Kiểm tra đầu phiếu (B8: postingDate >= docDate, contactPartnerId; TV5: adjustedDocumentId)
 * và chuẩn hóa các dòng hàng (BR02, BR03, BR-L1, BR-L2, BR-V1, BR-V2, A1, A3, A3-a, B1, B4, B7).
 */
function prepareHeaderAndLines(input, { currentDocId = null } = {}) {
  const postingDate = input.postingDate ?? input.docDate;
  if (postingDate < input.docDate) {
    throw ruleViolation('BR-D8_POSTING_BEFORE_DOC_DATE', 'Ngày hạch toán không được nhỏ hơn ngày chứng từ.', [
      { field: 'postingDate', message: 'Ngày hạch toán phải lớn hơn hoặc bằng ngày chứng từ.' },
    ]);
  }

  const wh = db().prepare('SELECT id, status FROM warehouses WHERE id = ?').get(input.warehouseId);
  if (!wh) throw ruleViolation('INVALID_REF', 'Kho không tồn tại.', [{ field: 'warehouseId', message: 'Kho không tồn tại.' }]);
  if (wh.status !== 'active') {
    throw ruleViolation('INACTIVE_REF', 'Kho đã ngừng theo dõi.', [{ field: 'warehouseId', message: 'Kho đã ngừng theo dõi.' }]);
  }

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

  // B8: Người giao hàng (NK/DK) / Người nhận hàng (XK)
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

  input.lines.forEach((l, idx) => {
    const item = db()
      .prepare('SELECT i.*, u.code AS base_unit_code FROM items i JOIN units u ON u.id = i.base_unit_id WHERE i.id = ?')
      .get(l.itemId);
    if (!item || item.status !== 'active') {
      throw ruleViolation('INVALID_REF', `Dòng ${idx + 1}: Mặt hàng không tồn tại hoặc đã ngừng theo dõi.`, [
        { field: `lines.${idx}.itemId`, message: 'Mặt hàng không hợp lệ.' },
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
    const bin = db().prepare('SELECT id, code, warehouse_id, status FROM bins WHERE id = ?').get(l.binId);
    if (!bin) {
      throw ruleViolation('BR-V1_INVALID_BIN', `Dòng ${idx + 1}: Ô không tồn tại.`, [
        { field: `lines.${idx}.binId`, message: 'Ô không tồn tại.' },
      ]);
    }
    if (bin.warehouse_id !== input.warehouseId) {
      throw ruleViolation('BR-V1_INVALID_BIN', `Dòng ${idx + 1}: Ô "${bin.code}" không thuộc kho đã chọn.`, [
        { field: `lines.${idx}.binId`, message: 'Ô không thuộc kho này.' },
      ]);
    }
    if (bin.status !== 'active') {
      throw ruleViolation('BIN_NOT_ACTIVE', `Dòng ${idx + 1}: Ô "${bin.code}" đang khóa hoặc ngừng theo dõi.`, [
        { field: `lines.${idx}.binId`, message: 'Ô đang khóa hoặc ngừng dùng.' },
      ]);
    }

    // Lô (BR-L1, A3, A3-a, B4, B8)
    let lotId = l.lotId;
    let lotNoForMsg = null;
    let newLotNo = null;
    let newLotMfgDate = null;
    let newLotExpDate = null;

    if (l.newLot) {
      if (input.docType === 'XK') {
        throw ruleViolation('CANNOT_CREATE_LOT_ON_ISSUE', `Dòng ${idx + 1}: Phiếu xuất không được tạo lô mới.`, [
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

      // A3-a: kiểm tra ngay lúc lưu xem số lô đã tồn tại với NSX/HSD khác chưa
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
        throw ruleViolation('BR-L1_LOT_REQUIRED', `Dòng ${idx + 1} (${item.code}): Mặt hàng quản lý theo lô bắt buộc có lô.`, [
          { field: `lines.${idx}.lotId`, message: 'Bắt buộc chọn hoặc tạo lô.' },
        ]);
      }
      const lot = db().prepare('SELECT * FROM lots WHERE id = ?').get(lotId);
      if (!lot || lot.item_id !== item.id) {
        throw ruleViolation('INVALID_LOT', `Dòng ${idx + 1}: Lô không thuộc mặt hàng "${item.code}".`, [
          { field: `lines.${idx}.lotId`, message: 'Lô không hợp lệ.' },
        ]);
      }
      lotNoForMsg = lot.lot_no;

      // B4 & B8: kiểm tra HSD lô theo NGÀY HẠCH TOÁN (`postingDate`)
      if (input.docType === 'XK' && !ALLOW_NON_AVAILABLE_LOT_REASONS.has(input.reason)) {
        if (lot.status === 'expired' || (lot.exp_date && lot.exp_date < postingDate)) {
          throw ruleViolation(
            'BR-L2_LOT_EXPIRED',
            `Dòng ${idx + 1} (${item.code}, lô ${lot.lot_no}): Lô đã hết hạn tính đến ngày hạch toán ${postingDate}, không được xuất.`,
            [{ field: `lines.${idx}.lotId`, message: 'Lô đã hết hạn, không được xuất.' }],
          );
        }
        if (lot.status === 'quarantine' || lot.status === 'locked') {
          throw ruleViolation(
            'BR-L2_LOT_NOT_AVAILABLE',
            `Dòng ${idx + 1} (${item.code}, lô ${lot.lot_no}): Lô đang ở trạng thái ${lot.status === 'quarantine' ? 'chờ kiểm tra (cách ly)' : 'khóa'}, không được xuất.`,
            [{ field: `lines.${idx}.lotId`, message: 'Lô không ở trạng thái khả dụng.' }],
          );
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

    if (input.docType === 'DK' || (input.docType === 'NK' && REQUIRE_POSITIVE_COST_NK_REASONS.has(input.reason))) {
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
      lineNo: idx + 1,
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
      binId: bin.id,
      binCode: bin.code,
      unitCost,
      amount,
      keepManualCost: l.keepManualCost ? 1 : 0,
      note: l.note ?? '',
    });
  });

  // A1, B7, B8: Phiếu xuất chặn cứng xuất vượt tồn / xuất lùi ngày theo NGÀY HẠCH TOÁN ngay khi lưu
  if (input.docType === 'XK') {
    assertIssueStockAvailable(input.warehouseId, postingDate, prepared);
  }

  // BR-V2: cảnh báo vượt sức chứa ô khi nhập kho hoặc số dư đầu kỳ (không chặn)
  if (input.docType === 'NK' || input.docType === 'DK') {
    warnings.push(...checkBinCapacityWarnings(prepared));
  }

  return { postingDate, contactName, prepared, warnings };
}

function saveLines(docId, lines) {
  db().prepare('DELETE FROM inventory_document_lines WHERE document_id = ?').run(docId);
  const ins = db().prepare(
    `INSERT INTO inventory_document_lines
      (document_id, line_no, item_id, unit_id, qty_milli, ratio, base_qty_milli, lot_id,
       new_lot_no, new_lot_mfg_date, new_lot_exp_date, bin_id, unit_cost, amount, keep_manual_cost, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const l of lines) {
    ins.run(
      docId,
      l.lineNo,
      l.itemId,
      l.unitId,
      l.qtyMilli,
      l.ratio,
      l.baseQtyMilli,
      l.lotId,
      l.newLotNo,
      l.newLotMfgDate,
      l.newLotExpDate,
      l.binId,
      l.unitCost,
      l.amount,
      l.keepManualCost,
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
  // B8: Khóa kỳ tính theo ngày hạch toán
  assertPeriodOpen(postingDate);
  // B6: Khóa số dư đầu kỳ khi kho đã có NK/XK ghi sổ
  if (input.docType === 'DK') assertWarehouseNoPostedMovements(input.warehouseId);

  let docId;
  let warnings = [];
  db().transaction(() => {
    const prep = prepareHeaderAndLines(input);
    warnings = prep.warnings;
    // B8: Số chứng từ sinh theo năm của NGÀY CHỨNG TỪ (`docDate`)
    const docNo = nextDocNumber(meta.prefix, input.docDate);
    docId = Number(
      db()
        .prepare(
          `INSERT INTO inventory_documents
            (doc_no, doc_date, posting_date, doc_type, reason, warehouse_id, partner_id,
             contact_partner_id, contact_name, attached_doc_count, external_doc_no, external_doc_date,
             adjusted_document_id, status, note, version, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, 1, ?)`,
        )
        .run(
          docNo,
          input.docDate,
          prep.postingDate,
          input.docType,
          input.reason,
          input.warehouseId,
          input.partnerId,
          input.contactPartnerId,
          prep.contactName,
          input.attachedDocCount,
          input.externalDocNo,
          input.externalDocDate,
          input.adjustedDocumentId,
          input.note,
          actor.id,
        ).lastInsertRowid,
    );
    saveLines(docId, prep.prepared);
    recordDocumentEditor(meta.approvalDocType, docId, actor.id);
    // TV1: Ghi nhật ký TRONG CÙNG TRANSACTION với đầy đủ đầu phiếu + dòng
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
  // B3: Chỉ người lập được sửa chứng từ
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
    assertWarehouseNoPostedMovements(existing.warehouse_id);
    assertWarehouseNoPostedMovements(input.warehouseId);
  }

  let warnings = [];
  db().transaction(() => {
    // TV1: Chụp toàn bộ đầu phiếu + dòng TRƯỚC khi sửa bên trong cùng transaction
    const before = buildAuditSnapshot(id);
    const prep = prepareHeaderAndLines(input, { currentDocId: id });
    warnings = prep.warnings;
    // BR-D3: sửa chứng từ đang chờ duyệt → về Nháp, mất các lượt duyệt đã có
    db()
      .prepare(
        `UPDATE inventory_documents
         SET doc_date = ?, posting_date = ?, reason = ?, warehouse_id = ?, partner_id = ?,
             contact_partner_id = ?, contact_name = ?, attached_doc_count = ?,
             external_doc_no = ?, external_doc_date = ?, adjusted_document_id = ?,
             note = ?, status = 'draft', version = version + 1, updated_at = ${NOW}, updated_by = ?
         WHERE id = ? AND version = ?`,
      )
      .run(
        input.docDate,
        prep.postingDate,
        input.reason,
        input.warehouseId,
        input.partnerId,
        input.contactPartnerId,
        prep.contactName,
        input.attachedDocCount,
        input.externalDocNo,
        input.externalDocDate,
        input.adjustedDocumentId,
        input.note,
        actor.id,
        id,
        existing.version,
      );
    saveLines(id, prep.prepared);
    recordDocumentEditor(meta.approvalDocType, id, actor.id);
    // TV1: Ghi nhật ký TRONG CÙNG TRANSACTION với đầy đủ đầu phiếu + dòng trước và sau
    const after = buildAuditSnapshot(id);
    writeAudit({ userId: actor.id, action: 'DOC_UPDATE', entity: 'inventory_documents', entityId: id, before, after, ip });
  })();

  return getDocument(id, actor, warnings);
}

/** Kiểm tra lại ràng buộc ngày hạch toán, lô, tồn và đơn giá trước khi gửi duyệt (A1, A3-a, B1, B4, B7, B8). */
function validateBeforeSubmitDoc(doc) {
  const effectivePostingDate = doc.posting_date ?? doc.doc_date;
  if (effectivePostingDate < doc.doc_date) {
    throw ruleViolation('BR-D8_POSTING_BEFORE_DOC_DATE', 'Ngày hạch toán không được nhỏ hơn ngày chứng từ.');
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

  // A3-a: kiểm tra lại lệch NSX/HSD cho lô mới trước khi gửi duyệt
  if (doc.doc_type === 'NK' || doc.doc_type === 'DK') {
    rows.forEach((r, idx) => {
      if (!r.lot_id && r.new_lot_no) {
        assertPendingLotNoMismatch(r.item_id, r.item_code, r.new_lot_no, r.new_lot_mfg_date, r.new_lot_exp_date, `lines.${idx}.newLot.lotNo`);
      }
    });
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

  if (doc.doc_type === 'XK') {
    if (!ALLOW_NON_AVAILABLE_LOT_REASONS.has(doc.reason)) {
      for (const r of rows) {
        if (!r.lot_id) continue;
        if (r.lot_status === 'expired' || (r.exp_date && r.exp_date < effectivePostingDate)) {
          throw ruleViolation(
            'BR-L2_LOT_EXPIRED',
            `Dòng ${r.line_no} (${r.item_code}, lô ${r.lot_no}): Lô đã hết hạn tính đến ngày hạch toán ${effectivePostingDate}, không được xuất.`,
          );
        }
        if (r.lot_status === 'quarantine' || r.lot_status === 'locked') {
          throw ruleViolation(
            'BR-L2_LOT_NOT_AVAILABLE',
            `Dòng ${r.line_no} (${r.item_code}, lô ${r.lot_no}): Lô không ở trạng thái khả dụng, không được xuất.`,
          );
        }
      }
    }
    // A1, B7, B8: chặn xuất vượt tồn theo ngày hạch toán ngay khi gửi duyệt
    assertIssueStockAvailable(
      doc.warehouse_id,
      effectivePostingDate,
      rows.map((r) => ({
        binId: r.bin_id,
        itemId: r.item_id,
        lotId: r.lot_id,
        baseQtyMilli: r.base_qty_milli,
        itemCode: r.item_code,
        binCode: r.bin_code,
        lotNo: r.lot_no,
        baseUnitCode: r.base_unit_code,
      })),
    );
  }
}

export function submitInventoryDoc(id, { version, comment }, actor, ip) {
  const doc = mustGetDocRaw(id);
  const meta = docMeta(doc.doc_type);
  if (!hasPermission(actor, meta.fn, 'create') && !hasPermission(actor, meta.fn, 'update')) {
    throw forbidden(`Bạn không có quyền gửi duyệt ${meta.name}.`);
  }
  if (doc.doc_type === 'DK') assertWarehouseNoPostedMovements(doc.warehouse_id);
  submitDocument({
    table: 'inventory_documents',
    doc,
    approvalDocType: meta.approvalDocType,
    actor,
    version,
    comment,
    ip,
    validateBeforeSubmit: () => validateBeforeSubmitDoc(doc),
  });
  return getDocument(id, actor);
}

export function approveInventoryDoc(id, { version, comment }, actor, ip) {
  const doc = mustGetDocRaw(id);
  const meta = docMeta(doc.doc_type);
  if (!hasPermission(actor, meta.fn, 'approve')) {
    throw forbidden(`Bạn không có quyền duyệt ${meta.name}.`);
  }
  if (doc.doc_type === 'DK') assertWarehouseNoPostedMovements(doc.warehouse_id);
  approveDocument({
    table: 'inventory_documents',
    doc,
    approvalDocType: meta.approvalDocType,
    actor,
    version,
    comment,
    ip,
    finalStatus: 'posted',
    onFinalApprove: () => postInventoryDocument(doc.id, { userId: actor.id }),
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
  cancelDocument({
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

export function unpostInventoryDoc(id, { version, comment }, actor, ip) {
  const doc = mustGetDocRaw(id);
  const meta = docMeta(doc.doc_type);
  if (!hasPermission(actor, meta.fn, 'unpost')) {
    throw forbidden(`Bạn không có quyền bỏ ghi sổ ${meta.name}.`);
  }
  if (doc.doc_type === 'DK') assertWarehouseNoPostedMovements(doc.warehouse_id);
  unpostDocumentWithAudit({
    table: 'inventory_documents',
    doc,
    approvalDocType: meta.approvalDocType,
    actor,
    version,
    comment,
    ip,
    onUnpost: (reason) => unpostInventoryDocument(doc.id, { userId: actor.id, reason }),
  });
  return getDocument(id, actor);
}

/**
 * TV7 – Màn hình "Lịch sử chứng từ":
 * - Dòng thời gian đầy đủ (nhật ký lập/sửa/gửi/duyệt/từ chối/bỏ ghi sổ/hủy/đính kèm) kèm trước–sau, người, thời điểm, IP, lý do.
 * - Các lần ghi sổ và ảnh chụp đầu phiếu + dòng (TV4).
 * - Các dòng sổ kho đã gỡ khi bỏ ghi sổ (TV3).
 */
export function getDocumentHistory(id, actor) {
  const doc = mustGetDocRaw(id);
  const meta = docMeta(doc.doc_type);
  if (!hasPermission(actor, meta.fn, 'view') && !hasPermission(actor, meta.fn, 'approve')) {
    throw forbidden('Bạn không có quyền xem lịch sử chứng từ này.');
  }
  assertWarehouseAccess(actor, doc.warehouse_id);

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
      snapshot: JSON.parse(r.snapshot_json),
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
 * MH25 – Danh sách chứng từ chờ duyệt của người dùng hiện tại.
 * B2: ADMIN không được duyệt → luôn rỗng.
 * B3: Người lập hoặc từng sửa phiếu không thấy phiếu trong danh sách chờ duyệt.
 */
export function listPendingApprovals(actor) {
  if (isAdmin(actor)) return [];

  const allowedWh = allowedWarehouseIds(actor);
  const where = ["d.status IN ('pending_l1', 'pending_l2')"];
  const params = [];
  if (allowedWh !== null) {
    where.push(`d.warehouse_id IN (${allowedWh.map(() => '?').join(',') || 'NULL'})`);
    params.push(...allowedWh);
  }
  const candidates = db()
    .prepare(`${DOC_SELECT} WHERE ${where.join(' AND ')} ORDER BY COALESCE(d.posting_date, d.doc_date) DESC, d.id DESC`)
    .all(...params);

  const roleCodes = new Set((actor.roles ?? []).map((r) => r.code));
  const items = [];
  for (const r of candidates) {
    const meta = docMeta(r.doc_type);
    if (!hasPermission(actor, meta.fn, 'approve')) continue;
    if (r.created_by === actor.id || hasEditedDocument(meta.approvalDocType, 'inventory_documents', r.id, actor.id)) continue;
    const level = r.status === 'pending_l1' ? 1 : 2;
    const cfg = getApprovalRole(meta.approvalDocType, level);
    if (!cfg.roleId || !cfg.roleCode || !roleCodes.has(cfg.roleCode)) continue;
    if (level === 2 && getCurrentCycleL1ApproverId(meta.approvalDocType, r.id) === actor.id) continue;

    items.push({
      ...mapDocHeader(r),
      approvalDocType: meta.approvalDocType,
      docTypeName: meta.name,
      pendingLevel: level,
      requiredRoleName: cfg.roleName,
    });
  }
  return items;
}

/**
 * MH28 – Thẻ kho (GĐ3: chỉ số lượng; tính theo ngày hạch toán `stock_ledger.posting_date`).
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

  const openingMilli =
    db()
      .prepare(
        `SELECT COALESCE(SUM(sl.qty_in_milli - sl.qty_out_milli), 0)
         FROM stock_ledger sl
         WHERE sl.item_id = ? AND sl.warehouse_id = ? AND sl.posting_date < ?${extraSql}`,
      )
      .pluck()
      .get(itemId, warehouseId, from, ...extraParams) ?? 0;

  // Thứ tự trong cùng ngày: nhập trước, xuất sau (A1)
  const movements = db()
    .prepare(
      `SELECT sl.id, sl.posting_date, sl.document_id, sl.qty_in_milli, sl.qty_out_milli,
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
  let totalInMilli = 0;
  let totalOutMilli = 0;
  const rows = movements.map((m) => {
    totalInMilli += m.qty_in_milli;
    totalOutMilli += m.qty_out_milli;
    runningMilli += m.qty_in_milli - m.qty_out_milli;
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
      balanceQty: fromMilli(runningMilli),
    };
  });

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
    openingQty: fromMilli(openingMilli),
    totalInQty: fromMilli(totalInMilli),
    totalOutQty: fromMilli(totalOutMilli),
    closingQty: fromMilli(runningMilli),
    rows,
  };
}
