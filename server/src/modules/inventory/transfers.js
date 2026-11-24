import { getDb } from '../../db/connection.js';
import { forbidden, notFound, ruleViolation } from '../../core/errors/index.js';
import { writeAudit } from '../../core/audit.js';
import { nextDocNumber } from '../../core/numbering.js';
import { assertPeriodOpen } from '../../core/periods.js';
import { fromMilli, toMilli } from '../../core/qty.js';
import { allowedWarehouseIds, assertWarehouseAccess, canUseWarehouse } from '../../core/warehouseScope.js';
import { hasPermission, isAdmin } from '../../core/permissions/index.js';
import { assertVersion, recordDocumentEditor } from '../../core/approval/index.js';
import { postTransferReceiveEntries } from '../../core/posting/index.js';
import { getDocument } from './service.js';

const db = () => getDb();
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

const today = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);

const DISCREPANCY_SELECT = `
  SELECT td.*,
         d.doc_no AS transfer_doc_no, d.doc_date AS transfer_doc_date, d.posting_date AS transfer_posting_date,
         i.code AS item_code, i.name AS item_name, u.code AS base_unit_code,
         lt.lot_no,
         fw.code AS from_warehouse_code, fw.name AS from_warehouse_name,
         tw.code AS to_warehouse_code, tw.name AS to_warehouse_name,
         fb.code AS from_bin_code, tb.code AS to_bin_code,
         rd.doc_no AS resolution_doc_no, rd.doc_type AS resolution_doc_type, rd.status AS resolution_doc_status,
         cu.full_name AS created_by_name,
         ru.full_name AS resolved_by_name
  FROM transfer_discrepancies td
  JOIN inventory_documents d ON d.id = td.document_id
  JOIN items i ON i.id = td.item_id
  JOIN units u ON u.id = i.base_unit_id
  LEFT JOIN lots lt ON lt.id = td.lot_id
  JOIN warehouses fw ON fw.id = td.from_warehouse_id
  JOIN warehouses tw ON tw.id = td.to_warehouse_id
  JOIN bins fb ON fb.id = td.from_bin_id
  LEFT JOIN bins tb ON tb.id = td.to_bin_id
  LEFT JOIN inventory_documents rd ON rd.id = td.resolution_doc_id
  JOIN users cu ON cu.id = td.created_by
  LEFT JOIN users ru ON ru.id = td.resolved_by`;

function mapDiscrepancy(r) {
  return {
    id: r.id,
    docNo: r.doc_no,
    documentId: r.document_id,
    transferDocNo: r.transfer_doc_no,
    transferDocDate: r.transfer_doc_date,
    transferPostingDate: r.transfer_posting_date,
    lineId: r.line_id,
    itemId: r.item_id,
    itemCode: r.item_code,
    itemName: r.item_name,
    baseUnitCode: r.base_unit_code,
    lotId: r.lot_id,
    lotNo: r.lot_no ?? null,
    fromWarehouseId: r.from_warehouse_id,
    fromWarehouseCode: r.from_warehouse_code,
    fromWarehouseName: r.from_warehouse_name,
    toWarehouseId: r.to_warehouse_id,
    toWarehouseCode: r.to_warehouse_code,
    toWarehouseName: r.to_warehouse_name,
    fromBinId: r.from_bin_id,
    fromBinCode: r.from_bin_code,
    toBinId: r.to_bin_id,
    toBinCode: r.to_bin_code ?? null,
    shippedBaseQty: fromMilli(r.shipped_base_qty_milli),
    receivedBaseQty: fromMilli(r.received_base_qty_milli),
    diffBaseQty: fromMilli(r.diff_base_qty_milli),
    unitCost: r.unit_cost,
    status: r.status,
    resolutionType: r.resolution_type ?? null,
    resolutionNote: r.resolution_note ?? '',
    resolutionDocId: r.resolution_doc_id ?? null,
    resolutionDocNo: r.resolution_doc_no ?? null,
    resolutionDocType: r.resolution_doc_type ?? null,
    resolutionDocStatus: r.resolution_doc_status ?? null,
    resolvedAt: r.resolved_at ?? null,
    resolvedBy: r.resolved_by ?? null,
    resolvedByName: r.resolved_by_name ?? null,
    createdAt: r.created_at,
    createdBy: r.created_by,
    createdByName: r.created_by_name,
  };
}

/**
 * GĐ4 – Bước nhận chuyển kho giữa 2 kho (`POST /api/inventory-documents/:id/receive`).
 * - Chỉ Thủ kho (STOREKEEPER, không phải ADMIN, không phải người lập) có quyền trên kho đến.
 * - Ngày nhận >= ngày hạch toán bước đi, thuộc kỳ chưa khóa.
 * - Ghi dòng nhập tại kho đến theo SL thực nhận, giá = giá xuất kho đi (BR15).
 * - Thiếu hoặc thừa → tự sinh biên bản chênh lệch (`transfer_discrepancies`) ở trạng thái Chờ xử lý.
 */
export function receiveTransferDocument(id, input, actor, ip) {
  const doc = db().prepare('SELECT * FROM inventory_documents WHERE id = ?').get(id);
  if (!doc) throw notFound('Không tìm thấy chứng từ chuyển kho.');
  if (doc.doc_type !== 'CK' || doc.reason !== 'transfer') {
    throw ruleViolation('NOT_TWO_STEP_TRANSFER', 'Chỉ phiếu chuyển kho giữa hai kho mới thực hiện bước nhận hàng.');
  }
  if (doc.status !== 'posted' || doc.transfer_status !== 'in_transit') {
    throw ruleViolation('INVALID_TRANSFER_STATUS', 'Phiếu chuyển kho không ở trạng thái đang vận chuyển để nhận hàng.');
  }
  assertVersion(doc.version, input.version);

  // Quyền nhận hàng: Thủ kho có quyền kho đến, không phải ADMIN, không phải người lập
  if (isAdmin(actor)) {
    throw ruleViolation('BR-D6_ADMIN_CANNOT_APPROVE', 'Tài khoản ADMIN không được thực hiện nhận hàng chuyển kho.');
  }
  const roleCodes = new Set((actor.roles ?? []).map((r) => r.code));
  if (!roleCodes.has('STOREKEEPER')) {
    throw forbidden('Chỉ vai trò Thủ kho mới được thực hiện bước nhận hàng chuyển kho.');
  }
  if (!hasPermission(actor, 'INV_TRANSFER', 'update') && !hasPermission(actor, 'INV_TRANSFER', 'approve')) {
    throw forbidden('Bạn không có quyền nhận hàng chuyển kho.');
  }
  assertWarehouseAccess(actor, doc.dest_warehouse_id);
  if (actor.id === doc.created_by) {
    throw ruleViolation('BR-D1_SELF_RECEIVE', 'Người lập phiếu chuyển kho không được tự nhận hàng.');
  }

  const shipPostingDate = doc.posting_date ?? doc.doc_date;
  if (input.receivedDate < shipPostingDate) {
    throw ruleViolation(
      'BR-D8_RECEIVE_BEFORE_SHIP',
      `Ngày nhận (${input.receivedDate}) không được nhỏ hơn ngày hạch toán bước xuất đi (${shipPostingDate}).`,
      [{ field: 'receivedDate', message: 'Ngày nhận phải lớn hơn hoặc bằng ngày xuất đi.' }],
    );
  }
  assertPeriodOpen(input.receivedDate);

  const docLines = db()
    .prepare(
      `SELECT l.*, i.code AS item_code, i.name AS item_name
       FROM inventory_document_lines l
       JOIN items i ON i.id = l.item_id
       WHERE l.document_id = ?
       ORDER BY l.line_no, l.id`,
    )
    .all(id);
  const inputByLine = new Map(input.lines.map((x) => [x.lineId, x]));
  if (docLines.length !== inputByLine.size || docLines.some((l) => !inputByLine.has(l.id))) {
    throw ruleViolation('INCOMPLETE_RECEIVE_LINES', 'Cần nhập đầy đủ thông tin nhận hàng cho tất cả các dòng của phiếu chuyển kho.');
  }

  // Giá xuất bước đi lấy từ sổ kho (BR15)
  const shippedCostByLine = new Map(
    db()
      .prepare('SELECT line_id, unit_cost FROM stock_ledger WHERE document_id = ? AND qty_out_milli > 0')
      .all(id)
      .map((r) => [r.line_id, r.unit_cost]),
  );

  const receiveEntries = [];
  const discrepanciesToCreate = [];

  docLines.forEach((l, idx) => {
    const inp = inputByLine.get(l.id);
    const bin = db().prepare('SELECT id, code, warehouse_id, status FROM bins WHERE id = ?').get(inp.destBinId);
    if (!bin || bin.warehouse_id !== doc.dest_warehouse_id) {
      throw ruleViolation('BR-V1_INVALID_BIN', `Dòng ${idx + 1}: Ô đến không thuộc kho đích của phiếu chuyển.`, [
        { field: `lines.${idx}.destBinId`, message: 'Ô không thuộc kho đích.' },
      ]);
    }
    if (bin.status !== 'active') {
      throw ruleViolation('BIN_NOT_ACTIVE', `Dòng ${idx + 1}: Ô "${bin.code}" đang khóa hoặc ngừng theo dõi.`, [
        { field: `lines.${idx}.destBinId`, message: 'Ô không hoạt động.' },
      ]);
    }
    const receivedQtyMilli = toMilli(inp.receivedQty);
    const receivedBaseQtyMilli = toMilli(inp.receivedQty * l.ratio);
    const shippedBaseUnitCost = shippedCostByLine.get(l.id) ?? (l.ratio > 0 ? l.unit_cost / l.ratio : 0);

    receiveEntries.push({
      lineId: l.id,
      lineNo: l.line_no,
      itemId: l.item_id,
      lotId: l.lot_id,
      fromBinId: l.bin_id,
      destBinId: bin.id,
      receivedQtyMilli,
      receivedBaseQtyMilli,
      shippedBaseQtyMilli: l.base_qty_milli,
      shippedBaseUnitCost,
    });

    const diffBaseQtyMilli = receivedBaseQtyMilli - l.base_qty_milli;
    if (diffBaseQtyMilli !== 0) {
      discrepanciesToCreate.push({
        docNo: `BBCL-${doc.doc_no}-${String(l.line_no).padStart(2, '0')}`,
        lineId: l.id,
        itemId: l.item_id,
        lotId: l.lot_id,
        fromBinId: l.bin_id,
        toBinId: bin.id,
        shippedBaseQtyMilli: l.base_qty_milli,
        receivedBaseQtyMilli,
        diffBaseQtyMilli,
        unitCost: shippedBaseUnitCost,
      });
    }
  });

  const nextTransferStatus = discrepanciesToCreate.length > 0 ? 'discrepancy' : 'received';
  const createdDiscrepancies = [];

  db().transaction(() => {
    postTransferReceiveEntries(doc, receiveEntries, input.receivedDate);

    const updLine = db().prepare('UPDATE inventory_document_lines SET dest_bin_id = ?, received_qty_milli = ? WHERE id = ?');
    for (const r of receiveEntries) {
      updLine.run(r.destBinId, r.receivedQtyMilli, r.lineId);
    }

    const insDisc = db().prepare(
      `INSERT INTO transfer_discrepancies
        (doc_no, document_id, line_id, item_id, lot_id, from_warehouse_id, to_warehouse_id,
         from_bin_id, to_bin_id, shipped_base_qty_milli, received_base_qty_milli, diff_base_qty_milli,
         unit_cost, status, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
    );
    for (const d of discrepanciesToCreate) {
      const discId = Number(
        insDisc.run(
          d.docNo,
          doc.id,
          d.lineId,
          d.itemId,
          d.lotId,
          doc.warehouse_id,
          doc.dest_warehouse_id,
          d.fromBinId,
          d.toBinId,
          d.shippedBaseQtyMilli,
          d.receivedBaseQtyMilli,
          d.diffBaseQtyMilli,
          d.unitCost,
          actor.id,
        ).lastInsertRowid,
      );
      createdDiscrepancies.push({ id: discId, docNo: d.docNo, diffBaseQty: fromMilli(d.diffBaseQtyMilli) });
    }

    const updated = db()
      .prepare(
        `UPDATE inventory_documents
         SET transfer_status = ?, received_date = ?, received_at = ${NOW}, received_by = ?,
             version = version + 1, updated_at = ${NOW}, updated_by = ?
         WHERE id = ? AND version = ?`,
      )
      .run(nextTransferStatus, input.receivedDate, actor.id, actor.id, doc.id, doc.version);
    if (updated.changes !== 1) {
      throw ruleViolation('CONFLICT_VERSION', 'Chứng từ vừa được cập nhật bởi thao tác khác.');
    }

    writeAudit({
      userId: actor.id,
      action: 'DOC_TRANSFER_RECEIVE',
      entity: 'inventory_documents',
      entityId: doc.id,
      before: { docNo: doc.doc_no, transferStatus: doc.transfer_status, version: doc.version },
      after: {
        docNo: doc.doc_no,
        transferStatus: nextTransferStatus,
        receivedDate: input.receivedDate,
        version: doc.version + 1,
        comment: input.note ?? '',
        discrepancies: createdDiscrepancies,
      },
      ip,
    });
  })();

  const result = getDocument(id, actor);
  return { ...result, discrepancies: listDiscrepanciesForDoc(id) };
}

export function listDiscrepanciesForDoc(documentId) {
  return db().prepare(`${DISCREPANCY_SELECT} WHERE td.document_id = ? ORDER BY td.id ASC`).all(documentId).map(mapDiscrepancy);
}

export function listTransferDiscrepancies(filters, actor) {
  if (!hasPermission(actor, 'INV_TRANSFER', 'view')) {
    throw forbidden('Bạn không có quyền xem biên bản chênh lệch chuyển kho.');
  }
  const where = [];
  const params = [];
  const allowed = allowedWarehouseIds(actor);
  if (allowed !== null) {
    const ph = allowed.map(() => '?').join(',') || 'NULL';
    where.push(`(td.from_warehouse_id IN (${ph}) OR td.to_warehouse_id IN (${ph}))`);
    params.push(...allowed, ...allowed);
  }
  if (filters.status) {
    where.push('td.status = ?');
    params.push(filters.status);
  }
  if (filters.documentId) {
    where.push('td.document_id = ?');
    params.push(filters.documentId);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  return db().prepare(`${DISCREPANCY_SELECT} ${w} ORDER BY td.id DESC`).all(...params).map(mapDiscrepancy);
}

/**
 * GĐ4 – Xử lý biên bản chênh lệch chuyển kho (`POST /api/transfer-discrepancies/:id/resolve`).
 * - Chỉ Thủ kho hoặc Kế toán kho (có quyền trên kho đi hoặc kho đến).
 * - Thiếu (`diff < 0`):
 *   - `transfer_loss`: sinh phiếu XK nháp (lý do `transfer_loss`) tại kho đi.
 *   - `return_transfer`: sinh phiếu CK ngược nháp trả phần đang vận chuyển về kho đi.
 * - Thừa (`diff > 0`):
 *   - chỉ hỗ trợ `return_transfer` (sinh phiếu CK ngược nháp từ kho đến trả phần thừa về kho đi).
 * - Phiếu sinh ra đi qua duyệt 2 cấp bình thường.
 */
export function resolveTransferDiscrepancy(id, input, actor, ip) {
  const roleCodes = new Set((actor.roles ?? []).map((r) => r.code));
  if (isAdmin(actor) || (!roleCodes.has('STOREKEEPER') && !roleCodes.has('WH_ACCOUNTANT'))) {
    throw forbidden('Chỉ Thủ kho hoặc Kế toán kho mới được xử lý biên bản chênh lệch chuyển kho.');
  }

  const disc = db().prepare('SELECT * FROM transfer_discrepancies WHERE id = ?').get(id);
  if (!disc) throw notFound('Không tìm thấy biên bản chênh lệch.');
  if (disc.status !== 'pending') {
    throw ruleViolation('DISCREPANCY_ALREADY_RESOLVED', 'Biên bản chênh lệch này đã được xử lý.');
  }
  if (!canUseWarehouse(actor, disc.from_warehouse_id) && !canUseWarehouse(actor, disc.to_warehouse_id)) {
    throw forbidden('Bạn không được phân quyền trên kho đi hoặc kho đến của biên bản chênh lệch này.');
  }

  if (disc.diff_base_qty_milli > 0 && input.resolutionType === 'transfer_loss') {
    throw ruleViolation('INVALID_DISCREPANCY_RESOLUTION', 'Biên bản thừa hàng chỉ xử lý bằng chuyển kho ngược trả về kho đi (return_transfer).');
  }

  const origDoc = db().prepare('SELECT id, doc_no, doc_date, posting_date, received_date FROM inventory_documents WHERE id = ?').get(disc.document_id);
  const item = db().prepare('SELECT id, base_unit_id FROM items WHERE id = ?').get(disc.item_id);

  const defaultDate = origDoc?.received_date || origDoc?.posting_date || today();
  const docDate = input.docDate ?? defaultDate;
  const postingDate = input.postingDate ?? docDate;
  if (postingDate < docDate) {
    throw ruleViolation('BR-D8_POSTING_BEFORE_DOC_DATE', 'Ngày hạch toán không được nhỏ hơn ngày chứng từ.');
  }
  assertPeriodOpen(postingDate);

  const absQtyMilli = Math.abs(disc.diff_base_qty_milli);
  const absQty = fromMilli(absQtyMilli);
  const unitCost = Number((disc.unit_cost ?? 0).toFixed(4));
  const amount = Math.round(absQty * unitCost);

  let generatedDocId;
  let generatedDocNo;
  let generatedDocType;

  db().transaction(() => {
    if (input.resolutionType === 'transfer_loss') {
      generatedDocType = 'XK';
      generatedDocNo = nextDocNumber('XK', docDate);
      const note = `Xuất hao hụt chuyển kho theo ${disc.doc_no} (phiếu gốc ${origDoc.doc_no}): ${input.note}`;
      generatedDocId = Number(
        db()
          .prepare(
            `INSERT INTO inventory_documents
              (doc_no, doc_date, posting_date, doc_type, reason, warehouse_id,
               source_type, source_id, status, note, version, created_by)
             VALUES (?, ?, ?, 'XK', 'transfer_loss', ?, 'TRANSFER_DISCREPANCY', ?, 'draft', ?, 1, ?)`,
          )
          .run(generatedDocNo, docDate, postingDate, disc.from_warehouse_id, disc.id, note, actor.id).lastInsertRowid,
      );
      db()
        .prepare(
          `INSERT INTO inventory_document_lines
            (document_id, line_no, item_id, unit_id, qty_milli, ratio, base_qty_milli,
             lot_id, bin_id, unit_cost, amount, keep_manual_cost, note)
           VALUES (?, 1, ?, ?, ?, 1, ?, ?, ?, ?, ?, 1, ?)`,
        )
        .run(generatedDocId, disc.item_id, item.base_unit_id, absQtyMilli, absQtyMilli, disc.lot_id, disc.from_bin_id, unitCost, amount, disc.doc_no);
      recordDocumentEditor('INV_ISSUE', generatedDocId, actor.id);
      writeAudit({
        userId: actor.id,
        action: 'DOC_CREATE',
        entity: 'inventory_documents',
        entityId: generatedDocId,
        after: { docNo: generatedDocNo, docType: 'XK', reason: 'transfer_loss', sourceType: 'TRANSFER_DISCREPANCY', sourceId: disc.id, note },
        ip,
      });
    } else {
      // return_transfer: CK ngược từ kho đến về kho đi
      generatedDocType = 'CK';
      generatedDocNo = nextDocNumber('CK', docDate);
      const isShortage = disc.diff_base_qty_milli < 0;
      const note = `Chuyển kho ngược xử lý ${isShortage ? 'thiếu' : 'thừa'} theo ${disc.doc_no} (phiếu gốc ${origDoc.doc_no}): ${input.note}`;
      generatedDocId = Number(
        db()
          .prepare(
            `INSERT INTO inventory_documents
              (doc_no, doc_date, posting_date, doc_type, reason, warehouse_id, dest_warehouse_id,
               source_type, source_id, status, note, version, created_by)
             VALUES (?, ?, ?, 'CK', 'transfer', ?, ?, 'TRANSFER_DISCREPANCY', ?, 'draft', ?, 1, ?)`,
          )
          .run(generatedDocNo, docDate, postingDate, disc.to_warehouse_id, disc.from_warehouse_id, disc.id, note, actor.id).lastInsertRowid,
      );
      const binForLine = isShortage ? disc.from_bin_id : disc.to_bin_id;
      const destBinForLine = isShortage ? disc.from_bin_id : null;
      db()
        .prepare(
          `INSERT INTO inventory_document_lines
            (document_id, line_no, item_id, unit_id, qty_milli, ratio, base_qty_milli,
             lot_id, bin_id, dest_bin_id, unit_cost, amount, keep_manual_cost, note)
           VALUES (?, 1, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, 1, ?)`,
        )
        .run(generatedDocId, disc.item_id, item.base_unit_id, absQtyMilli, absQtyMilli, disc.lot_id, binForLine, destBinForLine, unitCost, amount, disc.doc_no);
      recordDocumentEditor('INV_TRANSFER', generatedDocId, actor.id);
      writeAudit({
        userId: actor.id,
        action: 'DOC_CREATE',
        entity: 'inventory_documents',
        entityId: generatedDocId,
        after: { docNo: generatedDocNo, docType: 'CK', reason: 'transfer', sourceType: 'TRANSFER_DISCREPANCY', sourceId: disc.id, note },
        ip,
      });
    }

    db()
      .prepare(
        `UPDATE transfer_discrepancies
         SET status = 'resolved', resolution_type = ?, resolution_note = ?, resolution_doc_id = ?,
             resolved_at = ${NOW}, resolved_by = ?
         WHERE id = ?`,
      )
      .run(input.resolutionType, input.note, generatedDocId, actor.id, disc.id);

    writeAudit({
      userId: actor.id,
      action: 'TRANSFER_DISCREPANCY_RESOLVE',
      entity: 'transfer_discrepancies',
      entityId: disc.id,
      before: { docNo: disc.doc_no, status: 'pending' },
      after: {
        docNo: disc.doc_no,
        status: 'resolved',
        resolutionType: input.resolutionType,
        resolutionDocId: generatedDocId,
        resolutionDocNo: generatedDocNo,
        comment: input.note,
      },
      ip,
    });
  })();

  const updated = db().prepare(`${DISCREPANCY_SELECT} WHERE td.id = ?`).get(id);
  return {
    discrepancy: mapDiscrepancy(updated),
    generatedDocument: { id: generatedDocId, docNo: generatedDocNo, docType: generatedDocType },
  };
}

/**
 * GĐ4 – Tra cứu hàng đang vận chuyển (dựng lại trực tiếp từ `stock_ledger` của các phiếu CK 2 bước).
 * In-transit của mỗi dòng CK = `SUM(qty_out trên sổ kho của CK)` - `SUM(qty_in trên sổ kho của CK)` - `số đã tất toán qua phiếu xử lý chênh lệch thiếu đã ghi sổ`.
 */
export function getInTransitStock(filters, actor) {
  const where = [
    "d.doc_type = 'CK'",
    "d.reason = 'transfer'",
    "d.status = 'posted'",
    "(d.source_type IS NULL OR d.source_type <> 'TRANSFER_DISCREPANCY')",
  ];
  const params = [];

  const allowed = allowedWarehouseIds(actor);
  if (allowed !== null) {
    const ph = allowed.map(() => '?').join(',') || 'NULL';
    where.push(`(d.warehouse_id IN (${ph}) OR d.dest_warehouse_id IN (${ph}))`);
    params.push(...allowed, ...allowed);
  }
  if (filters.fromWarehouseId) {
    where.push('d.warehouse_id = ?');
    params.push(filters.fromWarehouseId);
  }
  if (filters.toWarehouseId) {
    where.push('d.dest_warehouse_id = ?');
    params.push(filters.toWarehouseId);
  }
  if (filters.itemId) {
    where.push('l.item_id = ?');
    params.push(filters.itemId);
  }

  const rows = db()
    .prepare(
      `SELECT d.id AS document_id, d.doc_no, d.doc_date, d.posting_date, d.transfer_status,
              d.warehouse_id AS from_warehouse_id, fw.code AS from_warehouse_code, fw.name AS from_warehouse_name,
              d.dest_warehouse_id AS to_warehouse_id, tw.code AS to_warehouse_code, tw.name AS to_warehouse_name,
              l.id AS line_id, l.item_id, i.code AS item_code, i.name AS item_name, u.code AS base_unit_code,
              l.lot_id, lt.lot_no, l.bin_id AS from_bin_id, fb.code AS from_bin_code,
              COALESCE((SELECT SUM(sl.qty_out_milli) FROM stock_ledger sl WHERE sl.document_id = d.id AND sl.line_id = l.id), 0) AS shipped_milli,
              COALESCE((SELECT SUM(sl.qty_in_milli) FROM stock_ledger sl WHERE sl.document_id = d.id AND sl.line_id = l.id), 0) AS received_milli,
              COALESCE((SELECT SUM(sl.value_out) FROM stock_ledger sl WHERE sl.document_id = d.id AND sl.line_id = l.id), 0) AS shipped_value,
              COALESCE((
                SELECT SUM(
                  CASE
                    WHEN rd.doc_type = 'XK' AND rd.reason = 'transfer_loss' THEN sl2.qty_out_milli
                    WHEN rd.doc_type = 'CK' THEN sl2.qty_in_milli
                    ELSE 0
                  END
                )
                FROM transfer_discrepancies td
                JOIN inventory_documents rd ON rd.source_type = 'TRANSFER_DISCREPANCY' AND rd.source_id = td.id AND rd.status = 'posted'
                JOIN stock_ledger sl2 ON sl2.document_id = rd.id
                WHERE td.line_id = l.id AND td.diff_base_qty_milli < 0
              ), 0) AS resolved_shortage_milli
       FROM inventory_documents d
       JOIN inventory_document_lines l ON l.document_id = d.id
       JOIN warehouses fw ON fw.id = d.warehouse_id
       JOIN warehouses tw ON tw.id = d.dest_warehouse_id
       JOIN items i ON i.id = l.item_id
       JOIN units u ON u.id = i.base_unit_id
       JOIN bins fb ON fb.id = l.bin_id
       LEFT JOIN lots lt ON lt.id = l.lot_id
       WHERE ${where.join(' AND ')}
       ORDER BY d.posting_date DESC, d.id DESC, l.line_no ASC`,
    )
    .all(...params);

  const items = [];
  let totalQtyMilli = 0;
  let totalValue = 0;
  for (const r of rows) {
    const inTransitMilli = r.shipped_milli - r.received_milli - r.resolved_shortage_milli;
    if (inTransitMilli <= 0) continue;
    const unitCost = r.shipped_milli > 0 ? r.shipped_value / fromMilli(r.shipped_milli) : 0;
    const value = Math.round(fromMilli(inTransitMilli) * unitCost);
    totalQtyMilli += inTransitMilli;
    totalValue += value;
    items.push({
      documentId: r.document_id,
      docNo: r.doc_no,
      docDate: r.doc_date,
      postingDate: r.posting_date,
      transferStatus: r.transfer_status,
      lineId: r.line_id,
      fromWarehouseId: r.from_warehouse_id,
      fromWarehouseCode: r.from_warehouse_code,
      fromWarehouseName: r.from_warehouse_name,
      toWarehouseId: r.to_warehouse_id,
      toWarehouseCode: r.to_warehouse_code,
      toWarehouseName: r.to_warehouse_name,
      fromBinId: r.from_bin_id,
      fromBinCode: r.from_bin_code,
      itemId: r.item_id,
      itemCode: r.item_code,
      itemName: r.item_name,
      baseUnitCode: r.base_unit_code,
      lotId: r.lot_id,
      lotNo: r.lot_no ?? null,
      shippedQty: fromMilli(r.shipped_milli),
      receivedQty: fromMilli(r.received_milli),
      resolvedQty: fromMilli(r.resolved_shortage_milli),
      inTransitQty: fromMilli(inTransitMilli),
      unitCost: Number(unitCost.toFixed(4)),
      value,
    });
  }

  return {
    totalQty: fromMilli(totalQtyMilli),
    totalValue,
    items,
  };
}
