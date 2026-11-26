import { getDb } from '../../db/connection.js';
import { allowedWarehouseIds, assertWarehouseAccess } from '../../core/warehouseScope.js';
import { badRequest, notFound } from '../../core/errors/index.js';
import { searchDocuments } from '../documents/search.js';
import { getInventorySummary } from '../reports/service.js';

const businessDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short' });
const EXPIRY_ALERT_DAYS = 30;

function stockIndicators(scope, asOf) {
  if (scope?.length === 0) return { itemCount: 0, lowStockCount: 0, expiringLotCount: 0 };
  const placeholders = scope?.map(() => '?').join(', ');
  const warehouseFilter = scope ? `AND sl.warehouse_id IN (${placeholders})` : '';
  const itemScope = scope ? `AND (s.item_id IS NOT NULL OR i.default_warehouse_id IN (${placeholders}))` : '';
  const params = scope ?? [];
  return getDb().prepare(`
    WITH lot_stock AS (
      SELECT sl.item_id, sl.lot_id, SUM(sl.qty_in_milli - sl.qty_out_milli) AS qty
      FROM stock_ledger sl
      WHERE sl.posting_date <= ? ${warehouseFilter}
      GROUP BY sl.item_id, sl.lot_id
      HAVING qty <> 0
    ), stock AS (
      SELECT item_id, SUM(qty) AS qty FROM lot_stock GROUP BY item_id HAVING SUM(qty) > 0
    ), item_totals AS (
      SELECT COUNT(s.item_id) AS itemCount,
             COUNT(CASE WHEN i.status = 'active' AND COALESCE(s.qty, 0) < i.min_stock_milli ${itemScope} THEN 1 END) AS lowStockCount
      FROM items i LEFT JOIN stock s ON s.item_id = i.id
    )
    SELECT item_totals.*,
           (SELECT COUNT(DISTINCT l.id) FROM lot_stock s JOIN lots l ON l.id = s.lot_id
            WHERE s.qty > 0 AND l.exp_date BETWEEN ? AND date(?, '+${EXPIRY_ALERT_DAYS} days')) AS expiringLotCount
    FROM item_totals
  `).get(asOf, ...params, ...params, asOf, asOf);
}

export function getDashboard({ warehouseId, month }, actor) {
  const db = getDb();
  let warehouse = null;
  if (warehouseId) {
    assertWarehouseAccess(actor, warehouseId);
    warehouse = db.prepare('SELECT id, code, name FROM warehouses WHERE id = ?').get(warehouseId);
    if (!warehouse) throw notFound('Không tìm thấy kho.');
  }

  const today = businessDate.format(new Date());
  const currentMonth = today.slice(0, 7);
  const endMonth = month ?? currentMonth;
  if (endMonth > currentMonth) throw badRequest('Tháng kết thúc không được ở tương lai.');
  const [year, monthNumber] = endMonth.split('-').map(Number);
  const series = [];
  for (let offset = 11; offset >= 0; offset -= 1) {
    const from = new Date(Date.UTC(year, monthNumber - 1 - offset, 1)).toISOString().slice(0, 10);
    const last = new Date(Date.UTC(year, monthNumber - offset, 0)).toISOString().slice(0, 10);
    const to = last > today ? today : last;
    const summary = getInventorySummary({ from, to, warehouseId }, actor);
    const { inValue, outValue, closingValue } = summary.totals;
    series.push({ month: from.slice(0, 7), inValue, outValue, closingValue, provisional: summary.isProvisionalCost });
  }
  const latest = endMonth === currentMonth ? series.at(-1) : null;
  const current = latest ?? getInventorySummary({ from: `${currentMonth}-01`, to: today, warehouseId }, actor);
  const scope = warehouseId ? [warehouseId] : allowedWarehouseIds(actor);
  const pending = searchDocuments({ warehouseId, statuses: ['pending_l1', 'pending_l2'] }, actor, { limit: 0 });
  return {
    warehouse, asOf: today, expiryAlertDays: EXPIRY_ALERT_DAYS, series,
    indicators: {
      stockValue: latest ? latest.closingValue : current.totals.closingValue,
      provisional: latest ? latest.provisional : current.isProvisionalCost,
      pendingCount: pending.total, ...stockIndicators(scope, today),
    },
  };
}
