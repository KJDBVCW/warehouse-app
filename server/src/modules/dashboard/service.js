import { getDb } from '../../db/connection.js';
import { allowedWarehouseIds, assertWarehouseAccess } from '../../core/warehouseScope.js';
import { hasPermission } from '../../core/permissions/index.js';
import { fromMilli } from '../../core/qty.js';
import { listPendingApprovals } from '../inventory/service.js';
import { getStockAgingReport } from '../reports/stockAging.js';

const db = () => getDb();

function whClause(allowed, alias, explicitWarehouseId) {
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

function getMovementTrend({ days = 14, warehouseId }, actor) {
  const allowed = allowedWarehouseIds(actor);
  if (warehouseId) assertWarehouseAccess(actor, warehouseId);
  const wh = whClause(allowed, 'sl.warehouse_id', warehouseId);
  const today = new Date();
  const start = new Date(today.getTime() - (days - 1) * 86400_000);
  const fromDate = start.toISOString().slice(0, 10);

  const rows = db()
    .prepare(
      `SELECT sl.posting_date AS date,
              SUM(sl.qty_in_milli) AS inQtyMilli,
              SUM(sl.qty_out_milli) AS outQtyMilli,
              SUM(sl.value_in) AS inValue,
              SUM(sl.value_out) AS outValue
       FROM stock_ledger sl
       WHERE sl.posting_date >= ? AND ${wh.sql}
       GROUP BY sl.posting_date
       ORDER BY sl.posting_date ASC`,
    )
    .all(fromDate, ...wh.params);

  const byDate = new Map(rows.map((r) => [r.date, r]));
  const series = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(start.getTime() + i * 86400_000).toISOString().slice(0, 10);
    const hit = byDate.get(d);
    series.push({
      date: d,
      label: `${d.slice(8, 10)}/${d.slice(5, 7)}`,
      inQty: fromMilli(hit?.inQtyMilli ?? 0),
      outQty: fromMilli(hit?.outQtyMilli ?? 0),
      inValue: Math.round(hit?.inValue ?? 0),
      outValue: Math.round(hit?.outValue ?? 0),
    });
  }
  return series;
}

function getWarehouseUtilization(warehouseId, actor) {
  const allowed = allowedWarehouseIds(actor);
  if (warehouseId) assertWarehouseAccess(actor, warehouseId);
  const wh = whClause(allowed, 'w.id', warehouseId);
  const warehouses = db()
    .prepare(
      `SELECT w.id, w.code, w.name, w.type,
              (SELECT COUNT(*) FROM bins b WHERE b.warehouse_id = w.id AND b.status = 'active') AS totalBins,
              (SELECT COUNT(DISTINCT sb.bin_id) FROM stock_balances sb WHERE sb.warehouse_id = w.id AND sb.qty_milli > 0) AS occupiedBins,
              COALESCE((SELECT SUM(sb.qty_milli) FROM stock_balances sb WHERE sb.warehouse_id = w.id AND sb.qty_milli > 0), 0) AS totalQtyMilli,
              COALESCE((SELECT SUM(sl.value_in - sl.value_out) FROM stock_ledger sl WHERE sl.warehouse_id = w.id), 0) AS totalValueVnd
       FROM warehouses w
       WHERE w.status = 'active' AND ${wh.sql}
       ORDER BY w.code ASC`,
    )
    .all(...wh.params);

  return warehouses.map((w) => ({
    id: w.id,
    code: w.code,
    name: w.name,
    type: w.type,
    totalBins: w.totalBins,
    occupiedBins: w.occupiedBins,
    occupancyPct: w.totalBins > 0 ? Math.round((w.occupiedBins / w.totalBins) * 100) : 0,
    totalQty: fromMilli(w.totalQtyMilli),
    totalValueVnd: Math.round(w.totalValueVnd),
  }));
}

function getLowStockAlerts(warehouseId, actor) {
  const allowed = allowedWarehouseIds(actor);
  if (warehouseId) assertWarehouseAccess(actor, warehouseId);
  const wh = whClause(allowed, 'sb.warehouse_id', warehouseId);
  const rows = db()
    .prepare(
      `SELECT i.id AS itemId, i.code AS itemCode, i.name AS itemName, u.code AS unitCode,
              i.min_stock_milli AS minStockMilli, i.max_stock_milli AS maxStockMilli,
              COALESCE((SELECT SUM(sb.qty_milli) FROM stock_balances sb WHERE sb.item_id = i.id AND ${wh.sql}), 0) AS qtyMilli
       FROM items i
       JOIN units u ON u.id = i.base_unit_id
       WHERE i.status = 'active' AND (i.min_stock_milli IS NOT NULL OR i.max_stock_milli IS NOT NULL)
       ORDER BY i.code ASC`,
    )
    .all(...wh.params);

  const alerts = [];
  for (const r of rows) {
    if (r.minStockMilli !== null && r.qtyMilli < r.minStockMilli) {
      alerts.push({
        itemId: r.itemId,
        itemCode: r.itemCode,
        itemName: r.itemName,
        unitCode: r.unitCode,
        qty: fromMilli(r.qtyMilli),
        threshold: fromMilli(r.minStockMilli),
        level: 'below_min',
        label: 'Dưới tồn tối thiểu',
      });
    } else if (r.maxStockMilli !== null && r.qtyMilli > r.maxStockMilli) {
      alerts.push({
        itemId: r.itemId,
        itemCode: r.itemCode,
        itemName: r.itemName,
        unitCode: r.unitCode,
        qty: fromMilli(r.qtyMilli),
        threshold: fromMilli(r.maxStockMilli),
        level: 'above_max',
        label: 'Vượt tồn tối đa',
      });
    }
  }
  return alerts.slice(0, 15);
}

function getStockByGroup(warehouseId, actor) {
  const allowed = allowedWarehouseIds(actor);
  if (warehouseId) assertWarehouseAccess(actor, warehouseId);
  const wh = whClause(allowed, 'sl.warehouse_id', warehouseId);
  const rows = db()
    .prepare(
      `SELECT COALESCE(g.name, 'Chưa phân nhóm') AS groupName,
              COUNT(DISTINCT sl.item_id) AS itemCount,
              SUM(sl.qty_in_milli - sl.qty_out_milli) AS qtyMilli,
              SUM(sl.value_in - sl.value_out) AS valueVnd
       FROM stock_ledger sl
       JOIN items i ON i.id = sl.item_id
       LEFT JOIN item_groups g ON g.id = i.group_id
       WHERE ${wh.sql}
       GROUP BY COALESCE(g.id, 0)
       HAVING SUM(sl.qty_in_milli - sl.qty_out_milli) > 0
       ORDER BY valueVnd DESC
       LIMIT 8`,
    )
    .all(...wh.params);
  return rows.map((r) => ({
    groupName: r.groupName,
    itemCount: r.itemCount,
    qty: fromMilli(r.qtyMilli),
    valueVnd: Math.max(0, Math.round(r.valueVnd)),
  }));
}

export function getDashboardOverview({ warehouseId, days = 14 }, actor) {
  const allowed = allowedWarehouseIds(actor);
  if (warehouseId) assertWarehouseAccess(actor, warehouseId);
  const whInv = whClause(allowed, 'd.warehouse_id', warehouseId);
  const whSb = whClause(allowed, 'sb.warehouse_id', warehouseId);
  const whGen = whClause(allowed, 'warehouse_id', warehouseId);

  const pendingApprovals = listPendingApprovals(actor);

  const inTransitCount = db()
    .prepare(
      `SELECT COUNT(*) FROM inventory_documents d
       WHERE d.doc_type = 'CK' AND d.status = 'posted' AND d.transfer_status = 'in_transit' AND ${whInv.sql}`,
    )
    .pluck()
    .get(...whInv.params);

  const limit30 = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
  const expiringLotsCount = db()
    .prepare(
      `SELECT COUNT(DISTINCT l.id) FROM lots l
       JOIN stock_balances sb ON sb.lot_id = l.id AND sb.qty_milli > 0 AND ${whSb.sql}
       WHERE l.exp_date IS NOT NULL AND l.exp_date <= ?`,
    )
    .pluck()
    .get(...whSb.params, limit30);

  let openReplenishmentsCount = 0;
  try {
    openReplenishmentsCount = db()
      .prepare(`SELECT COUNT(*) FROM pog_replenishment_tasks WHERE status IN ('open', 'in_progress') AND ${whGen.sql}`)
      .pluck()
      .get(...whGen.params);
  } catch { /* ignore if table not present */ }

  let openDamagesCount = 0;
  let activeTripsCount = 0;
  try {
    openDamagesCount = db()
      .prepare(`SELECT COUNT(*) FROM warehouse_damage_reports WHERE status = 'open' AND ${whGen.sql}`)
      .pluck()
      .get(...whGen.params);
    activeTripsCount = db()
      .prepare(`SELECT COUNT(*) FROM delivery_trips WHERE status IN ('planned', 'loading', 'in_transit', 'issue') AND ${whGen.sql}`)
      .pluck()
      .get(...whGen.params);
  } catch { /* ignore */ }

  const year = new Date().getFullYear();
  const periods = db()
    .prepare(
      `SELECT id, year, month, lock_status AS lockStatus, costing_status AS costingStatus
       FROM periods WHERE year = ? ORDER BY month ASC`,
    )
    .all(year);

  const recentDocs = db()
    .prepare(
      `SELECT d.id, d.doc_type AS docType, d.doc_no AS docNo, d.posting_date AS docDate,
              d.status,
              COALESCE((SELECT SUM(l.amount) FROM inventory_document_lines l WHERE l.document_id = d.id), 0) AS totalAmount,
              w.code AS warehouseCode, u.full_name AS createdByName
       FROM inventory_documents d
       JOIN warehouses w ON w.id = d.warehouse_id
       LEFT JOIN users u ON u.id = d.created_by
       WHERE ${whInv.sql}
       ORDER BY d.id DESC
       LIMIT 8`,
    )
    .all(...whInv.params);

  return {
    actionCenter: {
      pendingApprovalsCount: pendingApprovals.length,
      pendingApprovalsSample: pendingApprovals.slice(0, 5),
      inTransitCount,
      expiringLotsCount,
      openReplenishmentsCount,
      openDamagesCount,
      activeTripsCount,
    },
    movementTrend: getMovementTrend({ days, warehouseId }, actor),
    warehouseUtilization: getWarehouseUtilization(warehouseId, actor),
    lowStockAlerts: getLowStockAlerts(warehouseId, actor),
    periods,
    recentDocs,
  };
}

export function getWarehouseCharts({ warehouseId, days = 30 }, actor) {
  const aging = hasPermission(actor, 'REPORT', 'view') || hasPermission(actor, 'WH_CHART', 'view')
    ? getStockAgingReport({ warehouseId }, actor)
    : { summary: { buckets: { '0-30': 0, '31-60': 0, '61-90': 0, '>90': 0 } }, rows: [] };

  const bucketMap = { '0-30': 0, '31-60': 0, '61-90': 0, '>90': 0 };
  for (const r of aging.rows || []) {
    if (bucketMap[r.bucket] !== undefined) bucketMap[r.bucket] += 1;
  }

  return {
    movementTrend: getMovementTrend({ days, warehouseId }, actor),
    warehouseOccupancy: getWarehouseUtilization(warehouseId, actor),
    stockByGroup: getStockByGroup(warehouseId, actor),
    agingBuckets: [
      { key: '0-30', label: '0 – 30 ngày', count: bucketMap['0-30'], color: '#52c41a' },
      { key: '31-60', label: '31 – 60 ngày', count: bucketMap['31-60'], color: '#1677ff' },
      { key: '61-90', label: '61 – 90 ngày', count: bucketMap['61-90'], color: '#faad14' },
      { key: '>90', label: '> 90 ngày', count: bucketMap['>90'], color: '#ff4d4f' },
    ],
    lowStockAlerts: getLowStockAlerts(warehouseId, actor),
  };
}
