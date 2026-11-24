import { getDb } from '../../db/connection.js';
import { forbidden, notFound, ruleViolation } from '../../core/errors/index.js';
import { writeAudit } from '../../core/audit.js';
import { nextDocNumber } from '../../core/numbering.js';
import { assertPeriodOpen } from '../../core/periods.js';
import { fromMilli, toMilli } from '../../core/qty.js';
import { allowedWarehouseIds, assertWarehouseAccess } from '../../core/warehouseScope.js';
import { hasPermission } from '../../core/permissions/index.js';
import { postInventoryDocument, unpostInventoryDocument } from '../../core/posting/index.js';
import {
  assertVersion,
  approveDocument,
  cancelDocument,
  getApprovalHistory,
  getApprovalRole,
  getCurrentCycleL1ApproverId,
  rejectDocument,
  submitDocument,
  unpostDocumentWithAudit,
} from '../../core/approval/index.js';
import { DOC_TYPE_META } from './schema.js';
import { checkBinCapacityWarnings } from './suggestions.js';

const db = () => getDb();
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

export function docMeta(docType) {
  const m = DOC_TYPE_META[docType];
  if (!m) throw ruleViolation('INVALID_DOC_TYPE', `Loại chứng từ không hợp lệ: ${docType}`);
  return m;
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
         cu.full_name AS created_by_name,
         pu.full_name AS posted_by_name,
         (SELECT COUNT(*) FROM inventory_document_lines l WHERE l.document_id = d.id) AS line_count,
         (SELECT COALESCE(SUM(l.amount), 0) FROM inventory_document_lines l WHERE l.document_id = d.id) AS total_amount
  FROM inventory_documents d
  JOIN warehouses w ON w.id = d.warehouse_id
  LEFT JOIN partners p ON p.id = d.partner_id
  JOIN users cu ON cu.id = d.created_by
  LEFT JOIN users pu ON pu.id = d.posted_by`;

function mapDocHeader(r) {
  return {
    id: r.id,
    docNo: r.doc_no,
    docDate: r.doc_date,
    docType: r.doc_type,
    reason: r.reason,
    warehouseId: r.warehouse_id,
    warehouseCode: r.warehouse_code,
    warehouseName: r.warehouse_name,
    partnerId: r.partner_id,
    partnerCode: r.partner_code ?? null,
    partnerName: r.partner_name ?? null,
    status: r.status,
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
      lotNo: r.lot_no ?? null,
      mfgDate: r.mfg_date ?? null,
      expDate: r.exp_date ?? null,
      lotStatus: r.lot_status ?? null,
      binId: r.bin_id,
      binCode: r.bin_code,
      zoneCode: r.zone_code,
      unitCost: r.unit_cost,
      amount: r.amount,
      keepManualCost: !!r.keep_manual_cost,
      note: r.note,
    }));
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
    if (!hasPermission(actor, meta.fn, 'approve')) {
      cannotApproveReason = 'Bạn không có quyền duyệt loại chứng từ này.';
    } else if (!cfg.roleId || !cfg.roleCode) {
      cannotApproveReason = `Chưa cấu hình vai trò duyệt cấp ${level}.`;
    } else if (!roleCodes.has(cfg.roleCode)) {
      cannotApproveReason = `Cần vai trò "${cfg.roleName}" để duyệt cấp ${level}.`;
    } else if (actor.id === doc.created_by) {
      cannotApproveReason = 'Người lập không được duyệt chứng từ của mình (BR-D1).';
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
    where.push('d.doc_date >= ?');
    params.push(filters.from);
  }
  if (filters.to) {
    where.push('d.doc_date <= ?');
    params.push(filters.to);
  }
  if (filters.q) {
    where.push('(d.doc_no LIKE ? OR d.note LIKE ? OR p.name LIKE ?)');
    params.push(`%${filters.q}%`, `%${filters.q}%`, `%${filters.q}%`);
  }

  const w = `WHERE ${where.join(' AND ')}`;
  const total = db()
    .prepare(`SELECT COUNT(*) FROM inventory_documents d LEFT JOIN partners p ON p.id = d.partner_id ${w}`)
    .pluck()
    .get(...params);
  const rows = db()
    .prepare(`${DOC_SELECT} ${w} ORDER BY d.doc_date DESC, d.id DESC LIMIT ? OFFSET ?`)
    .all(...params, paging.limit, paging.offset)
    .map(mapDocHeader);
  return { rows, total };
}

/** Kiểm tra và chuẩn hóa các dòng hàng trước khi lưu chứng từ (BR02, BR-L1, BR-L2, BR-V1, BR-V2, BR05). */
function prepareLines(input, actor) {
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

  const prepared = [];
  const warnings = [];
  const createdLotsInTx = new Map();

  input.lines.forEach((l, idx) => {
    const item = db().prepare('SELECT * FROM items WHERE id = ?').get(l.itemId);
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

    // Lô (BR-L1, BR-L2)
    let lotId = l.lotId;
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
      const key = `${item.id}|${l.newLot.lotNo.toLowerCase()}`;
      if (createdLotsInTx.has(key)) {
        lotId = createdLotsInTx.get(key);
      } else {
        const existingLot = db().prepare('SELECT id FROM lots WHERE item_id = ? AND lot_no = ?').get(item.id, l.newLot.lotNo);
        if (existingLot) {
          throw ruleViolation(
            'LOT_EXISTS',
            `Dòng ${idx + 1}: Số lô "${l.newLot.lotNo}" đã tồn tại cho mặt hàng "${item.code}". Hãy chọn lô có sẵn.`,
            [{ field: `lines.${idx}.newLot.lotNo`, message: 'Số lô đã tồn tại.' }],
          );
        }
        const supplierId = input.docType === 'NK' && input.reason === 'purchase' ? input.partnerId : null;
        lotId = Number(
          db()
            .prepare('INSERT INTO lots (item_id, lot_no, mfg_date, exp_date, supplier_id, status, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(item.id, l.newLot.lotNo, l.newLot.mfgDate, l.newLot.expDate, supplierId, 'available', actor.id).lastInsertRowid,
        );
        createdLotsInTx.set(key, lotId);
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
      // BR-L2: chặn xuất bán lô hết hạn / khóa
      if (input.docType === 'XK' && input.reason === 'sales') {
        if (lot.status === 'locked') {
          throw ruleViolation(
            'BR-L2_LOT_LOCKED',
            `Dòng ${idx + 1} (${item.code}, lô ${lot.lot_no}): Lô đang bị khóa, không được xuất bán.`,
            [{ field: `lines.${idx}.lotId`, message: 'Lô đang bị khóa, không được xuất bán.' }],
          );
        }
        if (lot.status === 'expired' || (lot.exp_date && lot.exp_date < input.docDate)) {
          throw ruleViolation(
            'BR-L2_LOT_EXPIRED',
            `Dòng ${idx + 1} (${item.code}, lô ${lot.lot_no}): Lô đã hết hạn, không được xuất bán.`,
            [{ field: `lines.${idx}.lotId`, message: 'Lô đã hết hạn, không được xuất bán.' }],
          );
        }
      }
    } else if (lotId) {
      throw ruleViolation('LOT_NOT_TRACKED', `Dòng ${idx + 1} (${item.code}): Mặt hàng không quản lý theo lô.`, [
        { field: `lines.${idx}.lotId`, message: 'Không chọn lô cho mặt hàng này.' },
      ]);
    }

    // Đơn giá và thành tiền
    let unitCost = l.unitCost ?? 0;
    let amount;
    if (l.unitCost === undefined && l.amount !== undefined) {
      amount = Math.round(l.amount);
      unitCost = l.qty > 0 ? Number((amount / l.qty).toFixed(4)) : 0;
    } else {
      amount = Math.round(l.qty * unitCost);
    }

    // BR05: cảnh báo tồn khả dụng khi lập phiếu xuất (không chặn lúc lập Nháp; chặn cứng ở ghi sổ BR-D4)
    if (input.docType === 'XK') {
      const avail =
        db()
          .prepare('SELECT qty_milli FROM stock_balances WHERE warehouse_id = ? AND bin_id = ? AND item_id = ? AND lot_id IS ?')
          .pluck()
          .get(input.warehouseId, bin.id, item.id, lotId ?? null) ?? 0;
      if (avail < baseQtyMilli) {
        warnings.push({
          code: 'BR05_LOW_STOCK',
          lineNo: idx + 1,
          message: `Dòng ${idx + 1} (${item.code}, ô ${bin.code}): cần ${fromMilli(baseQtyMilli)}, tồn hiện có ${fromMilli(avail)}. Phiếu sẽ bị chặn khi ghi sổ nếu tồn vẫn không đủ.`,
        });
      }
    }

    prepared.push({
      lineNo: idx + 1,
      itemId: item.id,
      unitId: l.unitId,
      qtyMilli,
      ratio,
      baseQtyMilli,
      lotId: lotId ?? null,
      binId: bin.id,
      unitCost,
      amount,
      keepManualCost: l.keepManualCost ? 1 : 0,
      note: l.note ?? '',
    });
  });

  // BR-V2: cảnh báo vượt sức chứa ô khi nhập kho hoặc số dư đầu kỳ (không chặn)
  if (input.docType === 'NK' || input.docType === 'DK') {
    warnings.push(...checkBinCapacityWarnings(prepared));
  }

  return { prepared, warnings };
}

function saveLines(docId, lines) {
  db().prepare('DELETE FROM inventory_document_lines WHERE document_id = ?').run(docId);
  const ins = db().prepare(
    `INSERT INTO inventory_document_lines
      (document_id, line_no, item_id, unit_id, qty_milli, ratio, base_qty_milli, lot_id, bin_id, unit_cost, amount, keep_manual_cost, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const l of lines) {
    ins.run(docId, l.lineNo, l.itemId, l.unitId, l.qtyMilli, l.ratio, l.baseQtyMilli, l.lotId, l.binId, l.unitCost, l.amount, l.keepManualCost, l.note);
  }
}

export function createDocument(input, actor, ip) {
  const meta = docMeta(input.docType);
  if (!hasPermission(actor, meta.fn, 'create')) {
    throw forbidden(`Bạn không có quyền thêm ${meta.name}.`);
  }
  assertWarehouseAccess(actor, input.warehouseId);
  assertPeriodOpen(input.docDate);

  let docId;
  let warnings = [];
  db().transaction(() => {
    const prep = prepareLines(input, actor);
    warnings = prep.warnings;
    const docNo = nextDocNumber(meta.prefix, input.docDate);
    docId = Number(
      db()
        .prepare(
          `INSERT INTO inventory_documents (doc_no, doc_date, doc_type, reason, warehouse_id, partner_id, status, note, version, created_by)
           VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, 1, ?)`,
        )
        .run(docNo, input.docDate, input.docType, input.reason, input.warehouseId, input.partnerId, input.note, actor.id).lastInsertRowid,
    );
    saveLines(docId, prep.prepared);
  })();

  const after = getDocument(docId, actor, warnings);
  writeAudit({ userId: actor.id, action: 'DOC_CREATE', entity: 'inventory_documents', entityId: docId, after, ip });
  return after;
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

  assertWarehouseAccess(actor, existing.warehouse_id);
  assertWarehouseAccess(actor, input.warehouseId);
  assertPeriodOpen(existing.doc_date);
  assertPeriodOpen(input.docDate);

  const before = getDocument(id, actor);
  let warnings = [];
  db().transaction(() => {
    const prep = prepareLines(input, actor);
    warnings = prep.warnings;
    // BR-D3: sửa chứng từ đang chờ duyệt → về Nháp, mất các lượt duyệt đã có
    db()
      .prepare(
        `UPDATE inventory_documents
         SET doc_date = ?, reason = ?, warehouse_id = ?, partner_id = ?, note = ?,
             status = 'draft', version = version + 1, updated_at = ${NOW}, updated_by = ?
         WHERE id = ? AND version = ?`,
      )
      .run(input.docDate, input.reason, input.warehouseId, input.partnerId, input.note, actor.id, id, existing.version);
    saveLines(id, prep.prepared);
  })();

  const after = getDocument(id, actor, warnings);
  writeAudit({ userId: actor.id, action: 'DOC_UPDATE', entity: 'inventory_documents', entityId: id, before, after, ip });
  return after;
}

/** Kiểm tra lại các ràng buộc lô trước khi gửi duyệt (nhất là trường hợp lô mới hết hạn/khóa sau khi lưu Nháp). */
function validateLotsBeforeSubmit(doc) {
  if (doc.doc_type !== 'XK' || doc.reason !== 'sales') return;
  const rows = db()
    .prepare(
      `SELECT l.line_no, i.code AS item_code, lt.lot_no, lt.exp_date, lt.status AS lot_status
       FROM inventory_document_lines l
       JOIN items i ON i.id = l.item_id
       LEFT JOIN lots lt ON lt.id = l.lot_id
       WHERE l.document_id = ? ORDER BY l.line_no`,
    )
    .all(doc.id);
  for (const r of rows) {
    if (!r.lot_no) continue;
    if (r.lot_status === 'locked') {
      throw ruleViolation('BR-L2_LOT_LOCKED', `Dòng ${r.line_no} (${r.item_code}, lô ${r.lot_no}): Lô đang bị khóa, không được xuất bán.`);
    }
    if (r.lot_status === 'expired' || (r.exp_date && r.exp_date < doc.doc_date)) {
      throw ruleViolation('BR-L2_LOT_EXPIRED', `Dòng ${r.line_no} (${r.item_code}, lô ${r.lot_no}): Lô đã hết hạn, không được xuất bán.`);
    }
  }
}

export function submitInventoryDoc(id, { version, comment }, actor, ip) {
  const doc = mustGetDocRaw(id);
  const meta = docMeta(doc.doc_type);
  if (!hasPermission(actor, meta.fn, 'create') && !hasPermission(actor, meta.fn, 'update')) {
    throw forbidden(`Bạn không có quyền gửi duyệt ${meta.name}.`);
  }
  submitDocument({
    table: 'inventory_documents',
    doc,
    approvalDocType: meta.approvalDocType,
    actor,
    version,
    comment,
    ip,
    validateBeforeSubmit: () => validateLotsBeforeSubmit(doc),
  });
  return getDocument(id, actor);
}

export function approveInventoryDoc(id, { version, comment }, actor, ip) {
  const doc = mustGetDocRaw(id);
  const meta = docMeta(doc.doc_type);
  if (!hasPermission(actor, meta.fn, 'approve')) {
    throw forbidden(`Bạn không có quyền duyệt ${meta.name}.`);
  }
  approveDocument({
    table: 'inventory_documents',
    doc,
    approvalDocType: meta.approvalDocType,
    actor,
    version,
    comment,
    ip,
    finalStatus: 'posted',
    onFinalApprove: () => postInventoryDocument(doc.id),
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
  unpostDocumentWithAudit({
    table: 'inventory_documents',
    doc,
    approvalDocType: meta.approvalDocType,
    actor,
    version,
    comment,
    ip,
    onUnpost: () => unpostInventoryDocument(doc.id),
  });
  return getDocument(id, actor);
}

/**
 * MH25 – Danh sách chứng từ chờ duyệt của người dùng hiện tại.
 * Chỉ trả về các chứng từ mà người dùng có quyền duyệt + đúng vai trò cấu hình + đúng kho + không vi phạm BR-D1.
 */
export function listPendingApprovals(actor) {
  const allowedWh = allowedWarehouseIds(actor);
  const where = ["d.status IN ('pending_l1', 'pending_l2')"];
  const params = [];
  if (allowedWh !== null) {
    where.push(`d.warehouse_id IN (${allowedWh.map(() => '?').join(',') || 'NULL'})`);
    params.push(...allowedWh);
  }
  const candidates = db()
    .prepare(`${DOC_SELECT} WHERE ${where.join(' AND ')} ORDER BY d.doc_date DESC, d.id DESC`)
    .all(...params);

  const roleCodes = new Set((actor.roles ?? []).map((r) => r.code));
  const items = [];
  for (const r of candidates) {
    const meta = docMeta(r.doc_type);
    if (!hasPermission(actor, meta.fn, 'approve')) continue;
    if (r.created_by === actor.id) continue; // BR-D1
    const level = r.status === 'pending_l1' ? 1 : 2;
    const cfg = getApprovalRole(meta.approvalDocType, level);
    if (!cfg.roleId || !cfg.roleCode || !roleCodes.has(cfg.roleCode)) continue;
    if (level === 2 && getCurrentCycleL1ApproverId(meta.approvalDocType, r.id) === actor.id) continue; // BR-D1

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
 * MH28 – Thẻ kho (GĐ3: chỉ số lượng; giá trị đầy đủ sau khi có tính giá ở GĐ6).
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

  const movements = db()
    .prepare(
      `SELECT sl.id, sl.posting_date, sl.document_id, sl.qty_in_milli, sl.qty_out_milli,
              d.doc_no, d.doc_type, d.reason, d.note AS doc_note,
              b.code AS bin_code, lt.lot_no
       FROM stock_ledger sl
       JOIN inventory_documents d ON d.id = sl.document_id
       JOIN bins b ON b.id = sl.bin_id
       LEFT JOIN lots lt ON lt.id = sl.lot_id
       WHERE sl.item_id = ? AND sl.warehouse_id = ? AND sl.posting_date BETWEEN ? AND ?${extraSql}
       ORDER BY sl.posting_date ASC, sl.id ASC`,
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
