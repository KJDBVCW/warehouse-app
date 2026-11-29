import { getDb } from '../../db/connection.js';
import { hasPermission } from '../../core/permissions/index.js';
import { allowedWarehouseIds } from '../../core/warehouseScope.js';

const db = () => getDb();

const DOC_TYPE_LABELS = {
  NK: 'Phiếu nhập kho',
  XK: 'Phiếu xuất kho',
  CK: 'Phiếu chuyển kho',
  LR: 'Lắp ráp / Tháo dỡ',
  DK: 'Số dư đầu kỳ',
  LSX: 'Lệnh sản xuất',
  KK: 'Phiếu kiểm kê',
  DMH: 'Đơn mua hàng',
  DBH: 'Đơn bán hàng',
  HD: 'Hóa đơn',
};

function whFilter(allowed, alias, explicitWarehouseId) {
  const conds = [];
  const params = [];
  if (allowed !== null) {
    if (!allowed.length) return { sql: '1=0', params: [] };
    conds.push(`${alias} IN (${allowed.map(() => '?').join(',')})`);
    params.push(...allowed);
  }
  if (explicitWarehouseId) {
    conds.push(`${alias} = ?`);
    params.push(explicitWarehouseId);
  }
  return { sql: conds.length ? conds.join(' AND ') : '1=1', params };
}

/**
 * Tra cứu chứng từ tổng hợp xuyên suốt 10 loại chứng từ (DOC_SEARCH).
 * Tự động lọc chặt theo quyền từng phân hệ và quyền kho (BR17).
 */
export function searchAllDocuments(filters = {}, paging = { page: 1, pageSize: 20 }, actor) {
  const allowedWh = allowedWarehouseIds(actor);
  const requestedTypes = filters.types?.length
    ? new Set(filters.types.map((t) => String(t).toUpperCase()))
    : null;
  const want = (type, fn) => hasPermission(actor, fn, 'view') && (!requestedTypes || requestedTypes.has(type));

  const q = filters.q ? `%${String(filters.q).trim()}%` : null;
  const status = filters.status || null;
  const warehouseId = filters.warehouseId ? Number(filters.warehouseId) : null;
  const partnerId = filters.partnerId ? Number(filters.partnerId) : null;
  const createdBy = filters.createdBy ? Number(filters.createdBy) : null;
  const from = filters.from || null;
  const to = filters.to || null;

  const rows = [];

  // 1. Chứng từ kho (NK, XK, CK, LR, DK)
  const invPermMap = { NK: 'INV_RECEIPT', XK: 'INV_ISSUE', CK: 'INV_TRANSFER', LR: 'INV_ASSEMBLY', DK: 'OPENING_BALANCE' };
  const invTypes = Object.entries(invPermMap)
    .filter(([t, fn]) => want(t, fn))
    .map(([t]) => t);

  if (invTypes.length) {
    const wh = whFilter(allowedWh, 'd.warehouse_id', warehouseId);
    const conds = [`d.doc_type IN (${invTypes.map(() => '?').join(',')})`, wh.sql];
    const params = [...invTypes, ...wh.params];
    if (status) { conds.push('d.status = ?'); params.push(status); }
    if (partnerId) { conds.push('d.partner_id = ?'); params.push(partnerId); }
    if (createdBy) { conds.push('d.created_by = ?'); params.push(createdBy); }
    if (from) { conds.push('d.posting_date >= ?'); params.push(from); }
    if (to) { conds.push('d.posting_date <= ?'); params.push(to); }
    if (q) {
      conds.push('(d.doc_no LIKE ? OR COALESCE(d.note, \'\') LIKE ? OR COALESCE(d.contact_name, \'\') LIKE ? OR COALESCE(p.name, \'\') LIKE ?)');
      params.push(q, q, q, q);
    }
    const invRows = db()
      .prepare(
        `SELECT d.id, d.doc_type AS docType, d.doc_no AS docNo, d.posting_date AS docDate,
                d.status,
                COALESCE((SELECT SUM(l.amount) FROM inventory_document_lines l WHERE l.document_id = d.id), 0) AS totalAmount,
                d.note,
                d.warehouse_id AS warehouseId, w.code AS warehouseCode, w.name AS warehouseName,
                COALESCE(p.name, d.contact_name) AS partnerName,
                u.full_name AS createdByName
         FROM inventory_documents d
         JOIN warehouses w ON w.id = d.warehouse_id
         LEFT JOIN partners p ON p.id = d.partner_id
         LEFT JOIN users u ON u.id = d.created_by
         WHERE ${conds.join(' AND ')}`,
      )
      .all(...params);
    rows.push(...invRows);
  }

  // 2. Lệnh sản xuất (LSX)
  if (want('LSX', 'PRODUCTION_ORDER') && !partnerId) {
    const wh = whFilter(allowedWh, 'po.finished_warehouse_id', warehouseId);
    const conds = [wh.sql];
    const params = [...wh.params];
    if (status) { conds.push('po.status = ?'); params.push(status); }
    if (createdBy) { conds.push('po.created_by = ?'); params.push(createdBy); }
    if (from) { conds.push('po.posting_date >= ?'); params.push(from); }
    if (to) { conds.push('po.posting_date <= ?'); params.push(to); }
    if (q) {
      conds.push('(po.doc_no LIKE ? OR COALESCE(po.note, \'\') LIKE ? OR i.code LIKE ? OR i.name LIKE ?)');
      params.push(q, q, q, q);
    }
    const lsxRows = db()
      .prepare(
        `SELECT po.id, 'LSX' AS docType, po.doc_no AS docNo, po.posting_date AS docDate,
                po.status, 0 AS totalAmount, COALESCE(NULLIF(po.note, ''), i.code || ' – ' || i.name) AS note,
                po.finished_warehouse_id AS warehouseId, w.code AS warehouseCode, w.name AS warehouseName,
                NULL AS partnerName, u.full_name AS createdByName
         FROM production_orders po
         JOIN items i ON i.id = po.item_id
         LEFT JOIN warehouses w ON w.id = po.finished_warehouse_id
         LEFT JOIN users u ON u.id = po.created_by
         WHERE ${conds.join(' AND ')}`,
      )
      .all(...params);
    rows.push(...lsxRows);
  }

  // 3. Kiểm kê (KK)
  if (want('KK', 'STOCKTAKE') && !partnerId) {
    const wh = whFilter(allowedWh, 's.warehouse_id', warehouseId);
    const conds = [wh.sql];
    const params = [...wh.params];
    if (status) { conds.push('s.status = ?'); params.push(status); }
    if (createdBy) { conds.push('s.created_by = ?'); params.push(createdBy); }
    if (from) { conds.push('s.posting_date >= ?'); params.push(from); }
    if (to) { conds.push('s.posting_date <= ?'); params.push(to); }
    if (q) {
      conds.push('(s.doc_no LIKE ? OR COALESCE(s.note, \'\') LIKE ?)');
      params.push(q, q);
    }
    const kkRows = db()
      .prepare(
        `SELECT s.id, 'KK' AS docType, s.doc_no AS docNo, s.posting_date AS docDate,
                s.status, 0 AS totalAmount, s.note,
                s.warehouse_id AS warehouseId, w.code AS warehouseCode, w.name AS warehouseName,
                NULL AS partnerName, u.full_name AS createdByName
         FROM stocktakes s
         JOIN warehouses w ON w.id = s.warehouse_id
         LEFT JOIN users u ON u.id = s.created_by
         WHERE ${conds.join(' AND ')}`,
      )
      .all(...params);
    rows.push(...kkRows);
  }

  // 4. Đơn mua hàng (DMH)
  if (want('DMH', 'PURCHASE_ORDER') && !warehouseId) {
    const conds = ['1=1'];
    const params = [];
    if (status) { conds.push('po.status = ?'); params.push(status); }
    if (partnerId) { conds.push('po.supplier_id = ?'); params.push(partnerId); }
    if (createdBy) { conds.push('po.created_by = ?'); params.push(createdBy); }
    if (from) { conds.push('po.posting_date >= ?'); params.push(from); }
    if (to) { conds.push('po.posting_date <= ?'); params.push(to); }
    if (q) {
      conds.push('(po.doc_no LIKE ? OR COALESCE(po.note, \'\') LIKE ? OR COALESCE(p.name, \'\') LIKE ?)');
      params.push(q, q, q);
    }
    const dmhRows = db()
      .prepare(
        `SELECT po.id, 'DMH' AS docType, po.doc_no AS docNo, po.posting_date AS docDate,
                po.status, po.grand_total AS totalAmount, po.note,
                NULL AS warehouseId, NULL AS warehouseCode, NULL AS warehouseName,
                p.name AS partnerName, u.full_name AS createdByName
         FROM purchase_orders po
         LEFT JOIN partners p ON p.id = po.supplier_id
         LEFT JOIN users u ON u.id = po.created_by
         WHERE ${conds.join(' AND ')}`,
      )
      .all(...params);
    rows.push(...dmhRows);
  }

  // 5. Đơn bán hàng (DBH)
  if (want('DBH', 'SALES_ORDER') && !warehouseId) {
    const conds = ['1=1'];
    const params = [];
    if (status) { conds.push('so.status = ?'); params.push(status); }
    if (partnerId) { conds.push('so.customer_id = ?'); params.push(partnerId); }
    if (createdBy) { conds.push('so.created_by = ?'); params.push(createdBy); }
    if (from) { conds.push('so.posting_date >= ?'); params.push(from); }
    if (to) { conds.push('so.posting_date <= ?'); params.push(to); }
    if (q) {
      conds.push('(so.doc_no LIKE ? OR COALESCE(so.note, \'\') LIKE ? OR COALESCE(p.name, \'\') LIKE ?)');
      params.push(q, q, q);
    }
    const dbhRows = db()
      .prepare(
        `SELECT so.id, 'DBH' AS docType, so.doc_no AS docNo, so.posting_date AS docDate,
                so.status, so.grand_total AS totalAmount, so.note,
                NULL AS warehouseId, NULL AS warehouseCode, NULL AS warehouseName,
                p.name AS partnerName, u.full_name AS createdByName
         FROM sales_orders so
         LEFT JOIN partners p ON p.id = so.customer_id
         LEFT JOIN users u ON u.id = so.created_by
         WHERE ${conds.join(' AND ')}`,
      )
      .all(...params);
    rows.push(...dbhRows);
  }

  // 6. Hóa đơn (HD)
  if (want('HD', 'INVOICE') && !warehouseId) {
    const conds = ['1=1'];
    const params = [];
    if (status) { conds.push('inv.status = ?'); params.push(status); }
    if (partnerId) { conds.push('inv.partner_id = ?'); params.push(partnerId); }
    if (createdBy) { conds.push('inv.created_by = ?'); params.push(createdBy); }
    if (from) { conds.push('inv.invoice_date >= ?'); params.push(from); }
    if (to) { conds.push('inv.invoice_date <= ?'); params.push(to); }
    if (q) {
      conds.push('(inv.invoice_no LIKE ? OR inv.serial_no LIKE ? OR COALESCE(inv.note, \'\') LIKE ? OR COALESCE(p.name, \'\') LIKE ?)');
      params.push(q, q, q, q);
    }
    const hdRows = db()
      .prepare(
        `SELECT inv.id, 'HD' AS docType, (inv.serial_no || '/' || inv.invoice_no) AS docNo, inv.invoice_date AS docDate,
                inv.status, inv.grand_total AS totalAmount, inv.note,
                NULL AS warehouseId, NULL AS warehouseCode, NULL AS warehouseName,
                p.name AS partnerName, u.full_name AS createdByName
         FROM invoices inv
         LEFT JOIN partners p ON p.id = inv.partner_id
         LEFT JOIN users u ON u.id = inv.created_by
         WHERE ${conds.join(' AND ')}`,
      )
      .all(...params);
    rows.push(...hdRows);
  }

  rows.sort((a, b) => {
    const cmp = String(b.docDate || '').localeCompare(String(a.docDate || ''));
    if (cmp !== 0) return cmp;
    return Number(b.id) - Number(a.id);
  });

  const total = rows.length;
  const page = Math.max(1, Number(paging.page) || 1);
  const pageSize = Math.min(200, Math.max(1, Number(paging.pageSize) || 20));
  const paged = paging.all ? rows : rows.slice((page - 1) * pageSize, page * pageSize);

  return {
    rows: paged.map((r) => ({ ...r, docTypeName: DOC_TYPE_LABELS[r.docType] ?? r.docType })),
    total,
    page,
    pageSize,
  };
}
