import { getDb } from '../../db/connection.js';
import { conflict, forbidden, notFound, ruleViolation } from '../../core/errors/index.js';
import { writeAudit } from '../../core/audit.js';
import { toMilli, fromMilli } from '../../core/qty.js';
import { assertPeriodOpen } from '../../core/periods.js';
import { hasPermission } from '../../core/permissions/index.js';
import { allowedWarehouseIds, assertWarehouseAccess } from '../../core/warehouseScope.js';
import { listEntityAttachmentsForDoc, listRemovedEntityAttachmentsForDoc } from '../../core/attachments.js';
import { attachReferencesToRows } from '../documents/references.js';

const db = () => getDb();
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

function assertPerm(actor, action) {
  if (!hasPermission(actor, 'INVOICE', action)) {
    throw forbidden('Bạn không có quyền thực hiện thao tác này trên hóa đơn.');
  }
}

function assertVersion(doc, version) {
  if (Number(version) !== Number(doc.version)) {
    throw conflict(
      'VERSION_CONFLICT',
      'Hóa đơn đã được thay đổi bởi thao tác khác. Vui lòng tải lại trước khi lưu.',
    );
  }
}

function assertCreator(actor, doc, verb) {
  if (actor.id !== doc.created_by) {
    throw ruleViolation('BR-D7_NOT_CREATOR', `Chỉ người lập hóa đơn mới được ${verb}.`);
  }
}

function assertTwoDates(invoiceDate, postingDate) {
  const postDate = postingDate || invoiceDate;
  if (postDate < invoiceDate) {
    throw ruleViolation(
      'BR-D8_POSTING_BEFORE_DOC_DATE',
      'Ngày hạch toán không được nhỏ hơn ngày hóa đơn.',
      [{ field: 'postingDate', message: 'Ngày hạch toán phải lớn hơn hoặc bằng ngày hóa đơn.' }],
    );
  }
  assertPeriodOpen(invoiceDate);
  if (postDate !== invoiceDate) assertPeriodOpen(postDate);
  return postDate;
}

function assertPartner(partnerId, direction) {
  const partner = db().prepare('SELECT * FROM partners WHERE id = ?').get(partnerId);
  if (!partner) {
    throw ruleViolation('INVALID_PARTNER', 'Không tìm thấy đối tác.', [{ field: 'partnerId', message: 'Đối tác không tồn tại.' }]);
  }
  if (partner.status !== 'active') {
    throw ruleViolation('INACTIVE_PARTNER', 'Đối tác đã ngừng hoạt động.', [{ field: 'partnerId', message: 'Đối tác đã ngừng hoạt động.' }]);
  }
  if (direction === 'purchase' && !partner.is_supplier) {
    throw ruleViolation('INVALID_PARTNER_ROLE', 'Hóa đơn mua hàng phải chọn đối tác có vai trò Nhà cung cấp.', [
      { field: 'partnerId', message: 'Đối tác không phải nhà cung cấp.' },
    ]);
  }
  if (direction === 'sales' && !partner.is_customer) {
    throw ruleViolation('INVALID_PARTNER_ROLE', 'Hóa đơn bán hàng phải chọn đối tác có vai trò Khách hàng.', [
      { field: 'partnerId', message: 'Đối tác không phải khách hàng.' },
    ]);
  }
  return partner;
}

function assertNoDuplicateKey({ direction, partnerId, serialNo, invoiceNo, excludeId = null }) {
  const sql = excludeId
    ? `SELECT id FROM invoices
       WHERE status <> 'cancelled' AND direction = ? AND partner_id = ?
         AND LOWER(serial_no) = LOWER(?) AND LOWER(invoice_no) = LOWER(?) AND id <> ?`
    : `SELECT id FROM invoices
       WHERE status <> 'cancelled' AND direction = ? AND partner_id = ?
         AND LOWER(serial_no) = LOWER(?) AND LOWER(invoice_no) = LOWER(?)`;
  const existing = excludeId
    ? db().prepare(sql).get(direction, partnerId, serialNo, invoiceNo, excludeId)
    : db().prepare(sql).get(direction, partnerId, serialNo, invoiceNo);
  if (existing) {
    throw ruleViolation(
      'BR-HD2_DUPLICATE_INVOICE',
      `Đã tồn tại hóa đơn cùng chiều, đối tác, ký hiệu "${serialNo}" và số "${invoiceNo}".`,
      [{ field: 'invoiceNo', message: 'Trùng ký hiệu và số hóa đơn với hóa đơn đang có hiệu lực.' }],
    );
  }
}

function resolveItemUnitRatio(item, unitId, idx) {
  if (item.base_unit_id === unitId) return 1;
  const conv = db()
    .prepare('SELECT ratio FROM item_units WHERE item_id = ? AND unit_id = ?')
    .get(item.id, unitId);
  if (!conv) {
    throw ruleViolation('INVALID_UNIT', `Dòng ${idx + 1}: ĐVT chưa được khai báo quy đổi cho mặt hàng ${item.code}.`, [
      { field: `lines.${idx}.unitId`, message: 'ĐVT không thuộc danh sách quy đổi của mặt hàng.' },
    ]);
  }
  return conv.ratio;
}

function prepareLines(rawLines) {
  const prepared = [];
  let subtotal = 0;
  let taxTotal = 0;

  for (let i = 0; i < rawLines.length; i++) {
    const l = rawLines[i];
    const item = db().prepare('SELECT * FROM items WHERE id = ?').get(l.itemId);
    if (!item) {
      throw ruleViolation('INVALID_ITEM', `Dòng ${i + 1}: Không tìm thấy mặt hàng.`, [
        { field: `lines.${i}.itemId`, message: 'Mặt hàng không tồn tại.' },
      ]);
    }
    if (item.status !== 'active') {
      throw ruleViolation('INACTIVE_ITEM', `Dòng ${i + 1}: Mặt hàng ${item.code} đã ngừng sử dụng.`, [
        { field: `lines.${i}.itemId`, message: 'Mặt hàng đã ngừng sử dụng.' },
      ]);
    }
    const unit = db().prepare('SELECT id FROM units WHERE id = ?').get(l.unitId);
    if (!unit) {
      throw ruleViolation('INVALID_UNIT', `Dòng ${i + 1}: Đơn vị tính không tồn tại.`, [
        { field: `lines.${i}.unitId`, message: 'ĐVT không tồn tại.' },
      ]);
    }
    const ratio = resolveItemUnitRatio(item, l.unitId, i);
    const qtyMilli = toMilli(l.qty);
    const baseQtyMilli = Math.round(qtyMilli * ratio);
    if (qtyMilli <= 0 || baseQtyMilli <= 0) {
      throw ruleViolation('INVALID_QTY', `Dòng ${i + 1}: Số lượng phải lớn hơn 0.`, [
        { field: `lines.${i}.qty`, message: 'Số lượng phải lớn hơn 0.' },
      ]);
    }

    const lineAmount = Math.round(l.qty * l.unitPrice);
    const taxAmount = Math.round((lineAmount * l.taxRate) / 100);
    subtotal += lineAmount;
    taxTotal += taxAmount;

    prepared.push({
      lineNo: i + 1,
      itemId: item.id,
      unitId: l.unitId,
      qtyMilli,
      ratio,
      baseQtyMilli,
      unitPrice: l.unitPrice,
      taxRate: l.taxRate,
      lineAmount,
      taxAmount,
      note: l.note ?? '',
    });
  }

  return { prepared, subtotal, taxTotal, grandTotal: subtotal + taxTotal };
}

function getInvoiceLines(invoiceId) {
  return db()
    .prepare(
      `SELECT l.*, i.code AS item_code, i.name AS item_name, u.code AS unit_code, u.name AS unit_name,
              bu.code AS base_unit_code
       FROM invoice_lines l
       JOIN items i ON i.id = l.item_id
       JOIN units u ON u.id = l.unit_id
       JOIN units bu ON bu.id = i.base_unit_id
       WHERE l.invoice_id = ?
       ORDER BY l.line_no ASC`,
    )
    .all(invoiceId)
    .map((l) => ({
      id: l.id,
      lineNo: l.line_no,
      itemId: l.item_id,
      itemCode: l.item_code,
      itemName: l.item_name,
      unitId: l.unit_id,
      unitCode: l.unit_code,
      unitName: l.unit_name,
      baseUnitCode: l.base_unit_code,
      qty: fromMilli(l.qty_milli),
      ratio: l.ratio,
      baseQty: fromMilli(l.base_qty_milli),
      baseQtyMilli: l.base_qty_milli,
      unitPrice: l.unit_price,
      taxRate: l.tax_rate,
      lineAmount: l.line_amount,
      taxAmount: l.tax_amount,
      lineTotal: l.line_amount + l.tax_amount,
      note: l.note,
    }));
}

function getLinkedDocuments(invoiceId) {
  return db()
    .prepare(
      `SELECT l.document_id AS id, l.created_at AS linked_at,
              d.doc_no, d.doc_type, d.reason, d.doc_date, d.posting_date, d.status,
              d.warehouse_id, w.code AS warehouse_code, w.name AS warehouse_name,
              d.partner_id,
              (SELECT COALESCE(SUM(amount), 0) FROM inventory_document_lines WHERE document_id = d.id) AS total_amount
       FROM invoice_document_links l
       JOIN inventory_documents d ON d.id = l.document_id
       JOIN warehouses w ON w.id = d.warehouse_id
       WHERE l.invoice_id = ?
       ORDER BY d.posting_date ASC, d.id ASC`,
    )
    .all(invoiceId)
    .map((r) => ({
      id: r.id,
      docNo: r.doc_no,
      docType: r.doc_type,
      reason: r.reason,
      docDate: r.doc_date,
      postingDate: r.posting_date,
      status: r.status,
      warehouseId: r.warehouse_id,
      warehouseCode: r.warehouse_code,
      warehouseName: r.warehouse_name,
      partnerId: r.partner_id,
      totalAmount: r.total_amount,
      linkedAt: r.linked_at,
    }));
}

/**
 * Đối chiếu hóa đơn với các phiếu kho đã liên kết (trả hàng tính âm).
 * - Hóa đơn mua: NK purchase (+), XK supplier_return (-)
 * - Hóa đơn bán: XK sales (+), NK sales_return (-)
 */
export function computeInvoiceReconciliation(invoiceId, direction, linesInput = null, linkedDocsInput = null) {
  const invLines = linesInput ?? getInvoiceLines(invoiceId);
  const linkedDocs = linkedDocsInput ?? getLinkedDocuments(invoiceId);

  const byItem = new Map();
  const ensure = (itemId, meta) => {
    if (!byItem.has(itemId)) {
      byItem.set(itemId, {
        itemId,
        itemCode: meta.itemCode,
        itemName: meta.itemName,
        baseUnitCode: meta.baseUnitCode,
        invoiceBaseQtyMilli: 0,
        warehouseBaseQtyMilli: 0,
      });
    }
    return byItem.get(itemId);
  };

  for (const l of invLines) {
    const entry = ensure(l.itemId, { itemCode: l.itemCode, itemName: l.itemName, baseUnitCode: l.baseUnitCode });
    entry.invoiceBaseQtyMilli += l.baseQtyMilli ?? toMilli(l.baseQty);
  }

  const postedDocIds = linkedDocs.filter((d) => d.status === 'posted').map((d) => d.id);
  if (postedDocIds.length > 0) {
    const ph = postedDocIds.map(() => '?').join(',');
    const whLines = db()
      .prepare(
        `SELECT dl.item_id, dl.base_qty_milli, d.doc_type, d.reason,
                i.code AS item_code, i.name AS item_name, bu.code AS base_unit_code
         FROM inventory_document_lines dl
         JOIN inventory_documents d ON d.id = dl.document_id
         JOIN items i ON i.id = dl.item_id
         JOIN units bu ON bu.id = i.base_unit_id
         WHERE dl.document_id IN (${ph})`,
      )
      .all(...postedDocIds);

    for (const wl of whLines) {
      let sign = 1;
      if (direction === 'purchase' && wl.doc_type === 'XK' && wl.reason === 'supplier_return') sign = -1;
      if (direction === 'sales' && wl.doc_type === 'NK' && wl.reason === 'sales_return') sign = -1;
      const entry = ensure(wl.item_id, {
        itemCode: wl.item_code,
        itemName: wl.item_name,
        baseUnitCode: wl.base_unit_code,
      });
      entry.warehouseBaseQtyMilli += sign * wl.base_qty_milli;
    }
  }

  const items = [...byItem.values()]
    .sort((a, b) => a.itemCode.localeCompare(b.itemCode))
    .map((e) => {
      const diffMilli = e.invoiceBaseQtyMilli - e.warehouseBaseQtyMilli;
      return {
        itemId: e.itemId,
        itemCode: e.itemCode,
        itemName: e.itemName,
        baseUnitCode: e.baseUnitCode,
        invoiceBaseQty: fromMilli(e.invoiceBaseQtyMilli),
        warehouseBaseQty: fromMilli(e.warehouseBaseQtyMilli),
        diffBaseQty: fromMilli(diffMilli),
        matched: diffMilli === 0,
      };
    });

  let status = 'unlinked';
  if (postedDocIds.length > 0) {
    status = items.length > 0 && items.every((it) => it.matched) ? 'matched' : 'mismatched';
  }

  return {
    status,
    linkedDocCount: linkedDocs.length,
    items,
  };
}

function mapInvoiceRow(row, { includeDetails = false } = {}) {
  const linkedDocs = getLinkedDocuments(row.id);
  const lines = getInvoiceLines(row.id);
  const reconciliation = computeInvoiceReconciliation(row.id, row.direction, lines, linkedDocs);
  const base = {
    id: row.id,
    direction: row.direction,
    serialNo: row.serial_no,
    invoiceNo: row.invoice_no,
    invoiceDate: row.invoice_date,
    postingDate: row.posting_date,
    partnerId: row.partner_id,
    partnerCode: row.partner_code,
    partnerName: row.partner_name,
    subtotal: row.subtotal,
    taxTotal: row.tax_total,
    grandTotal: row.grand_total,
    paymentStatus: row.payment_status,
    status: row.status,
    cancelReason: row.cancel_reason ?? '',
    cancelledAt: row.cancelled_at ?? null,
    cancelledBy: row.cancelled_by ?? null,
    cancelledByName: row.cancelled_by_name ?? null,
    note: row.note,
    version: row.version,
    createdAt: row.created_at,
    createdBy: row.created_by,
    createdByName: row.created_by_name,
    updatedAt: row.updated_at,
    updatedBy: row.updated_by,
    updatedByName: row.updated_by_name ?? null,
    linkedDocCount: linkedDocs.length,
    reconciliationStatus: reconciliation.status,
  };
  if (!includeDetails) return base;
  return {
    ...base,
    lines: lines.map(({ baseQtyMilli, ...rest }) => rest),
    linkedDocuments: linkedDocs,
    reconciliation,
    attachments: listEntityAttachmentsForDoc('invoices', row.id),
  };
}

function getInvoiceRaw(id) {
  return db()
    .prepare(
      `SELECT inv.*,
              p.code AS partner_code, p.name AS partner_name,
              cu.full_name AS created_by_name,
              uu.full_name AS updated_by_name,
              xu.full_name AS cancelled_by_name
       FROM invoices inv
       JOIN partners p ON p.id = inv.partner_id
       JOIN users cu ON cu.id = inv.created_by
       LEFT JOIN users uu ON uu.id = inv.updated_by
       LEFT JOIN users xu ON xu.id = inv.cancelled_by
       WHERE inv.id = ?`,
    )
    .get(id);
}

function saveLines(invoiceId, prepared) {
  db().prepare('DELETE FROM invoice_lines WHERE invoice_id = ?').run(invoiceId);
  const stmt = db().prepare(
    `INSERT INTO invoice_lines
     (invoice_id, line_no, item_id, unit_id, qty_milli, ratio, base_qty_milli, unit_price, tax_rate, line_amount, tax_amount, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const l of prepared) {
    stmt.run(
      invoiceId,
      l.lineNo,
      l.itemId,
      l.unitId,
      l.qtyMilli,
      l.ratio,
      l.baseQtyMilli,
      l.unitPrice,
      l.taxRate,
      l.lineAmount,
      l.taxAmount,
      l.note,
    );
  }
}

export function listInvoices(filters, paging, actor) {
  assertPerm(actor, 'view');
  const where = [];
  const params = [];
  if (filters.direction) {
    where.push('inv.direction = ?');
    params.push(filters.direction);
  }
  if (filters.status) {
    where.push('inv.status = ?');
    params.push(filters.status);
  }
  if (filters.partnerId) {
    where.push('inv.partner_id = ?');
    params.push(filters.partnerId);
  }
  if (filters.createdBy) {
    where.push('inv.created_by = ?');
    params.push(filters.createdBy);
  }
  const dateFrom = filters.dateFrom || filters.from;
  const dateTo = filters.dateTo || filters.to;
  if (dateFrom) {
    where.push('inv.invoice_date >= ?');
    params.push(dateFrom);
  }
  if (dateTo) {
    where.push('inv.invoice_date <= ?');
    params.push(dateTo);
  }
  if (filters.q) {
    const like = `%${filters.q}%`;
    where.push(
      `(inv.serial_no LIKE ? OR inv.invoice_no LIKE ? OR p.code LIKE ? OR p.name LIKE ? OR inv.note LIKE ?
        OR EXISTS (SELECT 1 FROM invoice_lines l JOIN items i ON i.id = l.item_id WHERE l.invoice_id = inv.id AND (i.code LIKE ? OR i.name LIKE ?)))`,
    );
    params.push(like, like, like, like, like, like, like);
  }

  const SORT_COLS = {
    invoiceDate: 'inv.invoice_date',
    postingDate: 'COALESCE(inv.posting_date, inv.invoice_date)',
    invoiceNo: 'inv.invoice_no',
    grandTotal: 'inv.grand_total',
    status: 'inv.status',
    createdAt: 'inv.created_at',
  };
  const sortCol = SORT_COLS[filters.sortBy] || 'inv.invoice_date';
  const sortDir = filters.sortDir === 'asc' ? 'ASC' : 'DESC';

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const allRows = db()
    .prepare(
      `SELECT inv.*,
              p.code AS partner_code, p.name AS partner_name,
              cu.full_name AS created_by_name,
              uu.full_name AS updated_by_name,
              xu.full_name AS cancelled_by_name
       FROM invoices inv
       JOIN partners p ON p.id = inv.partner_id
       JOIN users cu ON cu.id = inv.created_by
       LEFT JOIN users uu ON uu.id = inv.updated_by
       LEFT JOIN users xu ON xu.id = inv.cancelled_by
       ${whereSql}
       ORDER BY ${sortCol} ${sortDir}, inv.id DESC`,
    )
    .all(...params)
    .map((r) => mapInvoiceRow(r));

  const filtered = filters.reconciliationStatus
    ? allRows.filter((r) => r.reconciliationStatus === filters.reconciliationStatus)
    : allRows;

  const total = filtered.length;
  const filteredTotalAmount = filtered.reduce((s, r) => s + (r.grandTotal || 0), 0);
  const pageRows = filtered.slice(paging.offset, paging.offset + paging.pageSize);
  const rows = attachReferencesToRows('HD', pageRows, actor);
  return { rows, total, filteredTotalAmount };
}

export function getInvoice(id, actor) {
  assertPerm(actor, 'view');
  const row = getInvoiceRaw(id);
  if (!row) throw notFound('Không tìm thấy hóa đơn.');
  return mapInvoiceRow(row, { includeDetails: true });
}

export function createInvoice(input, actor, ip) {
  assertPerm(actor, 'create');
  const postingDate = assertTwoDates(input.invoiceDate, input.postingDate);
  assertPartner(input.partnerId, input.direction);
  assertNoDuplicateKey({
    direction: input.direction,
    partnerId: input.partnerId,
    serialNo: input.serialNo,
    invoiceNo: input.invoiceNo,
  });
  const { prepared, subtotal, taxTotal, grandTotal } = prepareLines(input.lines);

  let createdId;
  db().transaction(() => {
    createdId = Number(
      db()
        .prepare(
          `INSERT INTO invoices
           (direction, serial_no, invoice_no, invoice_date, posting_date, partner_id,
            subtotal, tax_total, grand_total, payment_status, status, note, version, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, 1, ?)`,
        )
        .run(
          input.direction,
          input.serialNo,
          input.invoiceNo,
          input.invoiceDate,
          postingDate,
          input.partnerId,
          subtotal,
          taxTotal,
          grandTotal,
          input.paymentStatus ?? 'unpaid',
          input.note ?? '',
          actor.id,
        ).lastInsertRowid,
    );
    saveLines(createdId, prepared);

    writeAudit({
      userId: actor.id,
      action: 'DOC_CREATE',
      entity: 'invoices',
      entityId: createdId,
      after: {
        direction: input.direction,
        serialNo: input.serialNo,
        invoiceNo: input.invoiceNo,
        invoiceDate: input.invoiceDate,
        postingDate,
        partnerId: input.partnerId,
        subtotal,
        taxTotal,
        grandTotal,
        paymentStatus: input.paymentStatus ?? 'unpaid',
        lineCount: prepared.length,
        version: 1,
      },
      ip,
    });
  })();

  return getInvoice(createdId, actor);
}

export function updateInvoice(id, input, actor, ip) {
  assertPerm(actor, 'update');
  const existing = getInvoiceRaw(id);
  if (!existing) throw notFound('Không tìm thấy hóa đơn.');
  assertVersion(existing, input.version);
  assertCreator(actor, existing, 'sửa hóa đơn');
  if (existing.status !== 'active') {
    throw ruleViolation('DOC_CANCELLED', 'Hóa đơn đã hủy không thể sửa.');
  }

  // Kiểm tra kỳ khóa cho cả ngày cũ và ngày mới
  assertPeriodOpen(existing.invoice_date);
  if (existing.posting_date !== existing.invoice_date) assertPeriodOpen(existing.posting_date);
  const postingDate = assertTwoDates(input.invoiceDate, input.postingDate);

  const existingLinks = getLinkedDocuments(id);
  if (existingLinks.length > 0 && (input.direction !== existing.direction || input.partnerId !== existing.partner_id)) {
    throw ruleViolation(
      'BR-HD6_LINKED_HEADER_LOCKED',
      'Hóa đơn đang liên kết với phiếu kho. Hãy gỡ liên kết phiếu kho trước khi đổi chiều hoặc đối tác.',
    );
  }

  assertPartner(input.partnerId, input.direction);
  assertNoDuplicateKey({
    direction: input.direction,
    partnerId: input.partnerId,
    serialNo: input.serialNo,
    invoiceNo: input.invoiceNo,
    excludeId: id,
  });
  const { prepared, subtotal, taxTotal, grandTotal } = prepareLines(input.lines);

  const beforeSnap = {
    direction: existing.direction,
    serialNo: existing.serial_no,
    invoiceNo: existing.invoice_no,
    invoiceDate: existing.invoice_date,
    postingDate: existing.posting_date,
    partnerId: existing.partner_id,
    subtotal: existing.subtotal,
    taxTotal: existing.tax_total,
    grandTotal: existing.grand_total,
    paymentStatus: existing.payment_status,
    note: existing.note,
    version: existing.version,
  };

  db().transaction(() => {
    const newVersion = existing.version + 1;
    db()
      .prepare(
        `UPDATE invoices
         SET direction = ?, serial_no = ?, invoice_no = ?, invoice_date = ?, posting_date = ?,
             partner_id = ?, subtotal = ?, tax_total = ?, grand_total = ?, payment_status = ?,
             note = ?, version = ?, updated_at = ${NOW}, updated_by = ?
         WHERE id = ?`,
      )
      .run(
        input.direction,
        input.serialNo,
        input.invoiceNo,
        input.invoiceDate,
        postingDate,
        input.partnerId,
        subtotal,
        taxTotal,
        grandTotal,
        input.paymentStatus ?? 'unpaid',
        input.note ?? '',
        newVersion,
        actor.id,
        id,
      );
    saveLines(id, prepared);

    writeAudit({
      userId: actor.id,
      action: 'DOC_UPDATE',
      entity: 'invoices',
      entityId: id,
      before: beforeSnap,
      after: {
        direction: input.direction,
        serialNo: input.serialNo,
        invoiceNo: input.invoiceNo,
        invoiceDate: input.invoiceDate,
        postingDate,
        partnerId: input.partnerId,
        subtotal,
        taxTotal,
        grandTotal,
        paymentStatus: input.paymentStatus ?? 'unpaid',
        note: input.note ?? '',
        lineCount: prepared.length,
        version: newVersion,
      },
      ip,
    });
  })();

  return getInvoice(id, actor);
}

export function cancelInvoice(id, { version, comment }, actor, ip) {
  assertPerm(actor, 'cancel');
  const existing = getInvoiceRaw(id);
  if (!existing) throw notFound('Không tìm thấy hóa đơn.');
  assertVersion(existing, version);
  assertCreator(actor, existing, 'hủy hóa đơn');
  if (existing.status === 'cancelled') {
    throw ruleViolation('DOC_ALREADY_CANCELLED', 'Hóa đơn đã được hủy trước đó.');
  }

  assertPeriodOpen(existing.invoice_date);
  if (existing.posting_date !== existing.invoice_date) assertPeriodOpen(existing.posting_date);

  const reason = String(comment ?? '').trim();
  if (!reason) {
    throw ruleViolation('BR-D2_REASON_REQUIRED', 'Bắt buộc nhập lý do khi hủy hóa đơn.', [
      { field: 'comment', message: 'Bắt buộc nhập lý do hủy hóa đơn.' },
    ]);
  }

  db().transaction(() => {
    const newVersion = existing.version + 1;
    db()
      .prepare(
        `UPDATE invoices
         SET status = 'cancelled', cancel_reason = ?, cancelled_at = ${NOW}, cancelled_by = ?,
             version = ?, updated_at = ${NOW}, updated_by = ?
         WHERE id = ?`,
      )
      .run(reason, actor.id, newVersion, actor.id, id);

    writeAudit({
      userId: actor.id,
      action: 'DOC_CANCEL',
      entity: 'invoices',
      entityId: id,
      before: {
        serialNo: existing.serial_no,
        invoiceNo: existing.invoice_no,
        status: existing.status,
        version: existing.version,
      },
      after: {
        serialNo: existing.serial_no,
        invoiceNo: existing.invoice_no,
        status: 'cancelled',
        comment: reason,
        version: newVersion,
      },
      ip,
    });
  })();

  return getInvoice(id, actor);
}

function isValidLinkDirection(invoiceDirection, docType, reason) {
  if (invoiceDirection === 'purchase') {
    return (docType === 'NK' && reason === 'purchase') || (docType === 'XK' && reason === 'supplier_return');
  }
  if (invoiceDirection === 'sales') {
    return (docType === 'XK' && reason === 'sales') || (docType === 'NK' && reason === 'sales_return');
  }
  return false;
}

export function linkInvoiceDocuments(id, { version, documentIds }, actor, ip) {
  assertPerm(actor, 'update');
  const existing = getInvoiceRaw(id);
  if (!existing) throw notFound('Không tìm thấy hóa đơn.');
  assertVersion(existing, version);
  assertCreator(actor, existing, 'liên kết phiếu kho với hóa đơn');
  if (existing.status !== 'active') {
    throw ruleViolation('DOC_CANCELLED', 'Hóa đơn đã hủy không thể thay đổi liên kết phiếu kho.');
  }

  assertPeriodOpen(existing.invoice_date);
  if (existing.posting_date !== existing.invoice_date) assertPeriodOpen(existing.posting_date);

  const uniqueDocIds = [...new Set(documentIds.map((x) => Number(x)))];
  const validatedDocs = [];

  for (const docId of uniqueDocIds) {
    const doc = db().prepare('SELECT * FROM inventory_documents WHERE id = ?').get(docId);
    if (!doc) {
      throw ruleViolation('INVALID_DOCUMENT', `Không tìm thấy phiếu kho #${docId}.`, [
        { field: 'documentIds', message: `Phiếu kho #${docId} không tồn tại.` },
      ]);
    }
    assertWarehouseAccess(actor, doc.warehouse_id);
    if (doc.status !== 'posted') {
      throw ruleViolation(
        'BR-HD3_DOC_NOT_POSTED',
        `Phiếu ${doc.doc_no} chưa ghi sổ. Chỉ được liên kết hóa đơn với phiếu kho đã ghi sổ.`,
        [{ field: 'documentIds', message: `Phiếu ${doc.doc_no} chưa ghi sổ.` }],
      );
    }
    if (doc.partner_id !== existing.partner_id) {
      throw ruleViolation(
        'BR-HD4_PARTNER_MISMATCH',
        `Phiếu ${doc.doc_no} không cùng đối tác với hóa đơn.`,
        [{ field: 'documentIds', message: `Phiếu ${doc.doc_no} khác đối tác với hóa đơn.` }],
      );
    }
    if (!isValidLinkDirection(existing.direction, doc.doc_type, doc.reason)) {
      const expectedText =
        existing.direction === 'purchase'
          ? 'Nhập mua hàng (NK purchase) hoặc Trả hàng NCC (XK supplier_return)'
          : 'Xuất bán hàng (XK sales) hoặc Hàng bán bị trả lại (NK sales_return)';
      throw ruleViolation(
        'BR-HD5_DIRECTION_MISMATCH',
        `Phiếu ${doc.doc_no} không khớp chiều hóa đơn (chỉ cho phép ${expectedText}).`,
        [{ field: 'documentIds', message: `Phiếu ${doc.doc_no} không khớp chiều hóa đơn.` }],
      );
    }
    validatedDocs.push(doc);
  }

  const beforeDocIds = getLinkedDocuments(id).map((d) => ({ id: d.id, docNo: d.docNo }));

  db().transaction(() => {
    // H1: Mỗi phiếu kho chỉ được liên kết với một hóa đơn chưa hủy (kiểm tra trong transaction)
    const checkOtherInv = db().prepare(
      `SELECT i.id, i.serial_no, i.invoice_no
       FROM invoice_document_links l
       JOIN invoices i ON i.id = l.invoice_id
       WHERE l.document_id = ? AND l.invoice_id <> ? AND i.status <> 'cancelled'
       LIMIT 1`,
    );
    for (const d of validatedDocs) {
      const otherInv = checkOtherInv.get(d.id, id);
      if (otherInv) {
        throw ruleViolation(
          'BR-HD3_DOCUMENT_ALREADY_INVOICED',
          `Phiếu ${d.doc_no} đã được liên kết với hóa đơn ${otherInv.serial_no}/${otherInv.invoice_no}. Mỗi phiếu kho chỉ được liên kết với một hóa đơn chưa hủy.`,
          [{ field: 'documentIds', message: `Phiếu ${d.doc_no} đã gắn với hóa đơn ${otherInv.serial_no}/${otherInv.invoice_no}.` }],
        );
      }
    }

    db().prepare('DELETE FROM invoice_document_links WHERE invoice_id = ?').run(id);
    const ins = db().prepare('INSERT INTO invoice_document_links (invoice_id, document_id, created_by) VALUES (?, ?, ?)');
    for (const d of validatedDocs) {
      ins.run(id, d.id, actor.id);
    }
    const newVersion = existing.version + 1;
    db()
      .prepare(`UPDATE invoices SET version = ?, updated_at = ${NOW}, updated_by = ? WHERE id = ?`)
      .run(newVersion, actor.id, id);

    writeAudit({
      userId: actor.id,
      action: 'INVOICE_LINK_DOCS',
      entity: 'invoices',
      entityId: id,
      before: { serialNo: existing.serial_no, invoiceNo: existing.invoice_no, linkedDocuments: beforeDocIds, version: existing.version },
      after: {
        serialNo: existing.serial_no,
        invoiceNo: existing.invoice_no,
        linkedDocuments: validatedDocs.map((d) => ({ id: d.id, docNo: d.doc_no })),
        version: newVersion,
      },
      ip,
    });
  })();

  return getInvoice(id, actor);
}

/**
 * Danh sách đối chiếu còn thiếu:
 * - uninvoicedDocuments: phiếu thương mại đã ghi sổ (NK purchase/sales_return, XK sales/supplier_return) chưa gắn hóa đơn hiệu lực nào
 * - unmatchedInvoices: hóa đơn đang hiệu lực nhưng chưa liên kết hoặc đối chiếu còn Lệch
 */
export function getUnmatchedInvoicesAndDocs(actor) {
  assertPerm(actor, 'view');

  const whIds = allowedWarehouseIds(actor);
  let uninvoicedDocuments = [];
  if (whIds === null || whIds.length > 0) {
    const whClause = whIds === null ? '' : `AND d.warehouse_id IN (${whIds.map(() => '?').join(',')})`;
    const whParams = whIds === null ? [] : whIds;
    uninvoicedDocuments = db()
      .prepare(
        `SELECT d.id, d.doc_no, d.doc_type, d.reason, d.doc_date, d.posting_date,
                d.warehouse_id, w.code AS warehouse_code, w.name AS warehouse_name,
                d.partner_id, p.code AS partner_code, p.name AS partner_name,
                (SELECT COALESCE(SUM(amount), 0) FROM inventory_document_lines WHERE document_id = d.id) AS total_amount
         FROM inventory_documents d
         JOIN warehouses w ON w.id = d.warehouse_id
         LEFT JOIN partners p ON p.id = d.partner_id
         WHERE d.status = 'posted'
           AND (
             (d.doc_type = 'NK' AND d.reason IN ('purchase', 'sales_return'))
             OR (d.doc_type = 'XK' AND d.reason IN ('sales', 'supplier_return'))
           )
           ${whClause}
           AND NOT EXISTS (
             SELECT 1 FROM invoice_document_links l
             JOIN invoices i ON i.id = l.invoice_id
             WHERE l.document_id = d.id AND i.status = 'active'
           )
         ORDER BY d.posting_date DESC, d.id DESC`,
      )
      .all(...whParams)
      .map((r) => ({
        id: r.id,
        docNo: r.doc_no,
        docType: r.doc_type,
        reason: r.reason,
        direction:
          (r.doc_type === 'NK' && r.reason === 'purchase') || (r.doc_type === 'XK' && r.reason === 'supplier_return')
            ? 'purchase'
            : 'sales',
        docDate: r.doc_date,
        postingDate: r.posting_date,
        warehouseId: r.warehouse_id,
        warehouseCode: r.warehouse_code,
        warehouseName: r.warehouse_name,
        partnerId: r.partner_id,
        partnerCode: r.partner_code,
        partnerName: r.partner_name,
        totalAmount: r.total_amount,
      }));
  }

  const activeInvoices = db()
    .prepare(
      `SELECT inv.*,
              p.code AS partner_code, p.name AS partner_name,
              cu.full_name AS created_by_name,
              uu.full_name AS updated_by_name,
              xu.full_name AS cancelled_by_name
       FROM invoices inv
       JOIN partners p ON p.id = inv.partner_id
       JOIN users cu ON cu.id = inv.created_by
       LEFT JOIN users uu ON uu.id = inv.updated_by
       LEFT JOIN users xu ON xu.id = inv.cancelled_by
       WHERE inv.status = 'active'
       ORDER BY inv.invoice_date DESC, inv.id DESC`,
    )
    .all()
    .map((r) => mapInvoiceRow(r));

  const unmatchedInvoices = activeInvoices.filter((inv) => inv.reconciliationStatus !== 'matched');

  return {
    uninvoicedDocuments,
    unmatchedInvoices,
  };
}

/** Danh sách phiếu kho đã ghi sổ đủ điều kiện liên kết với hóa đơn (cùng đối tác, đúng chiều, thuộc kho được phân quyền). */
export function getLinkableDocumentsForInvoice(id, actor) {
  assertPerm(actor, 'view');
  const inv = getInvoiceRaw(id);
  if (!inv) throw notFound('Không tìm thấy hóa đơn.');

  const whIds = allowedWarehouseIds(actor);
  if (whIds !== null && whIds.length === 0) return [];
  const whClause = whIds === null ? '' : `AND d.warehouse_id IN (${whIds.map(() => '?').join(',')})`;
  const whParams = whIds === null ? [] : whIds;

  const dirClause =
    inv.direction === 'purchase'
      ? "((d.doc_type = 'NK' AND d.reason = 'purchase') OR (d.doc_type = 'XK' AND d.reason = 'supplier_return'))"
      : "((d.doc_type = 'XK' AND d.reason = 'sales') OR (d.doc_type = 'NK' AND d.reason = 'sales_return'))";

  return db()
    .prepare(
      `SELECT d.id, d.doc_no, d.doc_type, d.reason, d.doc_date, d.posting_date,
              (SELECT COALESCE(SUM(amount), 0) FROM inventory_document_lines WHERE document_id = d.id) AS total_amount,
              w.code AS warehouse_code, w.name AS warehouse_name
       FROM inventory_documents d
       JOIN warehouses w ON w.id = d.warehouse_id
       WHERE d.status = 'posted' AND d.partner_id = ? AND ${dirClause} ${whClause}
         AND NOT EXISTS (
           SELECT 1 FROM invoice_document_links l
           JOIN invoices i ON i.id = l.invoice_id
           WHERE l.document_id = d.id AND l.invoice_id <> ? AND i.status <> 'cancelled'
         )
       ORDER BY d.posting_date DESC, d.id DESC`,
    )
    .all(inv.partner_id, ...whParams, inv.id)
    .map((r) => ({
      id: r.id,
      docNo: r.doc_no,
      docType: r.doc_type,
      reason: r.reason,
      docDate: r.doc_date,
      postingDate: r.posting_date,
      totalAmount: r.total_amount,
      warehouseCode: r.warehouse_code,
      warehouseName: r.warehouse_name,
    }));
}

export function getInvoiceHistory(id, actor) {
  assertPerm(actor, 'view');
  const inv = getInvoiceRaw(id);
  if (!inv) throw notFound('Không tìm thấy hóa đơn.');

  const auditLogs = db()
    .prepare(
      `SELECT a.id, a.action, a.before_json, a.after_json, a.ip, a.occurred_at,
              a.user_id, u.username, u.full_name
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.user_id
       WHERE a.entity = 'invoices' AND a.entity_id = ?
       ORDER BY a.id ASC`,
    )
    .all(id)
    .map((r) => ({
      id: r.id,
      action: r.action,
      before: r.before_json ? JSON.parse(r.before_json) : null,
      after: r.after_json ? JSON.parse(r.after_json) : null,
      ip: r.ip,
      createdAt: r.occurred_at,
      occurredAt: r.occurred_at,
      userId: r.user_id,
      username: r.username,
      fullName: r.full_name,
      userName: r.full_name,
    }));

  return {
    invoiceId: inv.id,
    serialNo: inv.serial_no,
    invoiceNo: inv.invoice_no,
    status: inv.status,
    version: inv.version,
    auditLogs,
    removedAttachments: listRemovedEntityAttachmentsForDoc('invoices', id),
  };
}
