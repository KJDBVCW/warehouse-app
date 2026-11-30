import { getDb } from '../../db/connection.js';
import { getUserPermissions } from '../../core/permissions/index.js';
import { allowedWarehouseIds, assertWarehouseAccess } from '../../core/warehouseScope.js';

const inventory = (permission, transfer = false) => ({
  permission, table: 'inventory_documents d', warehouses: transfer ? ['d.warehouse_id', 'd.dest_warehouse_id'] : ['d.warehouse_id'],
  partner: 'd.partner_id',
  itemLines: ['inventory_document_lines', 'document_id'],
});

const TYPES = {
  NK: inventory('INV_RECEIPT'), XK: inventory('INV_ISSUE'), CK: inventory('INV_TRANSFER', true),
  LR: inventory('INV_ASSEMBLY'), DK: inventory('OPENING_BALANCE'),
  LSX: { permission: 'PRODUCTION_ORDER', table: 'production_orders d', warehouses: ['d.material_warehouse_id', 'd.finished_warehouse_id'] },
  KK: { permission: 'STOCKTAKE', table: 'stocktakes d', warehouses: ['d.warehouse_id'], itemLines: ['stocktake_lines', 'stocktake_id'] },
  DMH: { permission: 'PURCHASE_ORDER', table: 'purchase_orders d', partner: 'd.supplier_id', itemLines: ['purchase_order_lines', 'order_id'] },
  DBH: { permission: 'SALES_ORDER', table: 'sales_orders d', partner: 'd.customer_id', itemLines: ['sales_order_lines', 'order_id'] },
  HD: { permission: 'INVOICE', table: 'invoices d', number: "d.serial_no || '/' || d.invoice_no", date: 'COALESCE(d.posting_date, d.invoice_date)',
    partner: 'd.partner_id', itemLines: ['invoice_lines', 'invoice_id'] },
  BBCL: {
    permission: 'INV_TRANSFER', table: 'transfer_discrepancies d JOIN inventory_documents ck ON ck.id = d.document_id',
    warehouses: ['d.from_warehouse_id', 'd.to_warehouse_id'], date: 'COALESCE(ck.posting_date, ck.doc_date)', note: 'd.resolution_note',
  },
};

export const SEARCH_TYPES = Object.keys(TYPES);

export function searchDocuments(filters, actor, paging) {
  const { type, types, warehouseId, q, from, to, statuses } = filters;
  if (warehouseId) assertWarehouseAccess(actor, warehouseId);
  const scope = warehouseId ? [warehouseId] : allowedWarehouseIds(actor);
  const permissions = new Set(getUserPermissions(actor));
  const branches = [];
  const params = [];

  for (const code of type ? [type] : types?.length ? new Set(types) : SEARCH_TYPES) {
    const source = TYPES[code];
    if (!permissions.has(`${source.permission}:view`)) continue;
    if (source.warehouses ? scope?.length === 0 : !!warehouseId) continue;

    const number = source.number ?? 'd.doc_no';
    const date = source.date ?? 'COALESCE(d.posting_date, d.doc_date)';
    const note = source.note ?? 'd.note';
    const [warehouse = 'NULL', destination = 'NULL'] = source.warehouses ?? [];
    const conditions = [];
    if (source.table === 'inventory_documents d') conditions.push(`d.doc_type = '${code}'`);
    if (source.warehouses && scope) {
      const placeholders = scope.map(() => '?').join(', ');
      conditions.push(`(${source.warehouses.map((column) => `${column} IN (${placeholders})`).join(' OR ')})`);
      params.push(...source.warehouses.flatMap(() => scope));
    }
    if (q) {
      const term = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
      const [lineTable, documentKey] = source.itemLines ?? [];
      const itemCodeMatch = lineTable
        ? `EXISTS (SELECT 1 FROM ${lineTable} line JOIN items item ON item.id = line.item_id
            WHERE line.${documentKey} = d.id AND item.code LIKE ? ESCAPE '\\')`
        : `EXISTS (SELECT 1 FROM items item WHERE item.id = d.item_id AND item.code LIKE ? ESCAPE '\\')`;
      const matches = [`${number} LIKE ? ESCAPE '\\'`, `${note} LIKE ? ESCAPE '\\'`, itemCodeMatch];
      if (source.partner) matches.push(`EXISTS (SELECT 1 FROM partners p WHERE p.id = ${source.partner} AND p.name LIKE ? ESCAPE '\\')`);
      conditions.push(`(${matches.join(' OR ')})`);
      params.push(...matches.map(() => term));
    }
    if (from) {
      conditions.push(`${date} >= ?`);
      params.push(from);
    }
    if (to) {
      conditions.push(`${date} <= ?`);
      params.push(to);
    }
    if (statuses?.length) {
      conditions.push(`d.status IN (${statuses.map(() => '?').join(', ')})`);
      params.push(...statuses);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    branches.push(`SELECT d.id, '${code}' AS type, ${number} AS docNo, ${date} AS postingDate,
                          d.status, ${note} AS note, ${warehouse} AS warehouseId, ${destination} AS destWarehouseId,
                          ${source.partner ?? 'NULL'} AS partnerId
                   FROM ${source.table} ${where}`);
  }

  if (!branches.length) return { rows: [], total: 0 };
  const union = branches.join(' UNION ALL ');
  const db = getDb();
  const total = db.prepare(`SELECT COUNT(*) FROM (${union})`).pluck().get(...params);
  if (paging.limit === 0) return { rows: [], total };
  const rows = db.prepare(`
    SELECT s.*, w.code AS warehouseCode, dw.code AS destWarehouseCode, partner.name AS partnerName
    FROM (${union}) s
    LEFT JOIN warehouses w ON w.id = s.warehouseId
    LEFT JOIN warehouses dw ON dw.id = s.destWarehouseId
    LEFT JOIN partners partner ON partner.id = s.partnerId
    ORDER BY s.postingDate DESC, s.type, s.id DESC LIMIT ? OFFSET ?
  `).all(...params, paging.limit, paging.offset);
  return { rows, total };
}
