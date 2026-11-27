import path from 'node:path';
import { createRequire } from 'node:module';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { getDb } from '../../db/connection.js';
import { notFound, ruleViolation } from '../../core/errors/index.js';
import { writeAudit } from '../../core/audit.js';
import { fromMilli, toMilli } from '../../core/qty.js';
import { allowedWarehouseIds, assertWarehouseAccess } from '../../core/warehouseScope.js';
import {
  PACK_TYPES,
  calcPackCount,
  calcSuggestedMaxPacks,
  findReplenishmentSources,
  isBinInPogScope,
} from '../../core/pog.js';
import { assertBinMeetsItemStorage } from '../../core/storageConditions.js';
import { resolveAndValidatePogLimits } from '../../core/pog.js';

const require = createRequire(import.meta.url);
const FONT_REGULAR = require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf');
const FONT_BOLD = require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf');

const db = () => getDb();
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

function replenishmentSources(warehouseId, binId, itemId, neededMilli) {
  let remaining = neededMilli;
  const suggestedSources = [];
  if (remaining > 0) {
    for (const source of findReplenishmentSources(warehouseId, binId, itemId)) {
      const taken = Math.min(remaining, toMilli(source.qty));
      suggestedSources.push({ ...source, suggestedQty: fromMilli(taken) });
      remaining -= taken;
      if (!remaining) break;
    }
  }
  return { suggestedSources, suggestedShortageQty: fromMilli(remaining) };
}

// =========================================================================
// G2: Sửa POG trực tiếp trên màn hình chi tiết ô
// =========================================================================

export function updateBinPog(binId, items, actor, ip) {
  const bin = db()
    .prepare(
      `SELECT b.*, z.code AS zone_code, w.code AS warehouse_code
       FROM bins b JOIN zones z ON z.id = b.zone_id JOIN warehouses w ON w.id = b.warehouse_id
       WHERE b.id = ?`,
    )
    .get(binId);
  if (!bin || bin.status === 'inactive') throw notFound('Không tìm thấy ô đang hoạt động.');
  assertWarehouseAccess(actor, bin.warehouse_id);

  const before = db()
    .prepare('SELECT item_id AS itemId, priority, max_packs AS maxPacks, min_packs AS minPacks FROM item_bin_assignments WHERE bin_id = ?')
    .all(binId);

  const seen = new Set();
  const normalized = [];
  items.forEach((entry, idx) => {
    if (seen.has(entry.itemId)) {
      throw ruleViolation('DUPLICATE_POG_ITEM', `Mặt hàng bị lặp tại dòng ${idx + 1}.`, [
        { field: `items.${idx}.itemId`, message: 'Mặt hàng bị lặp.' },
      ]);
    }
    seen.add(entry.itemId);
    const item = db().prepare('SELECT * FROM items WHERE id = ?').get(entry.itemId);
    if (!item || item.status !== 'active') {
      throw ruleViolation('INVALID_REF', `Dòng ${idx + 1}: Mặt hàng không tồn tại hoặc đã ngừng theo dõi.`, [
        { field: `items.${idx}.itemId`, message: 'Mặt hàng không hợp lệ.' },
      ]);
    }
    assertBinMeetsItemStorage(item.id, bin.id, { field: `items.${idx}.itemId`, prefix: `POG dòng ${idx + 1}` });
    const limits = resolveAndValidatePogLimits(bin, item, {
      maxPacks: entry.maxPacks ?? null,
      minPacks: entry.minPacks ?? null,
      field: `items.${idx}.maxPacks`,
      requirePackaging: true,
    });
    normalized.push({
      itemId: item.id,
      priority: entry.priority ?? 1,
      maxPacks: limits.maxPacks,
      minPacks: limits.minPacks,
    });
  });

  db().transaction(() => {
    db().prepare('DELETE FROM item_bin_assignments WHERE bin_id = ?').run(binId);
    const ins = db().prepare(
      'INSERT INTO item_bin_assignments (item_id, bin_id, priority, max_packs, min_packs) VALUES (?, ?, ?, ?, ?)',
    );
    for (const r of normalized) {
      ins.run(r.itemId, binId, r.priority, r.maxPacks, r.minPacks);
    }
    writeAudit({
      userId: actor.id,
      action: 'BIN_POG_UPDATE',
      entity: 'bins',
      entityId: binId,
      before,
      after: normalized,
      ip,
    });
  })();

  return db()
    .prepare(
      `SELECT a.item_id AS itemId, i.code AS itemCode, i.name AS itemName,
              a.priority, a.max_packs AS maxPacks, a.min_packs AS minPacks
       FROM item_bin_assignments a JOIN items i ON i.id = a.item_id
       WHERE a.bin_id = ? ORDER BY a.priority, i.code`,
    )
    .all(binId);
}

// =========================================================================
// G5: Việc bổ sung hàng (danh sách + hủy kèm lý do)
// =========================================================================

export function listReplenishmentTasks(filters = {}, actor) {
  const where = [];
  const params = [];
  if (filters.warehouseId) {
    assertWarehouseAccess(actor, filters.warehouseId);
    where.push('t.warehouse_id = ?');
    params.push(filters.warehouseId);
  } else {
    const allowed = allowedWarehouseIds(actor);
    if (allowed !== null) {
      where.push(`t.warehouse_id IN (${allowed.map(() => '?').join(',') || 'NULL'})`);
      params.push(...allowed);
    }
  }
  if (filters.zoneId) {
    where.push('b.zone_id = ?');
    params.push(filters.zoneId);
  }
  if (filters.status) {
    where.push('t.status = ?');
    params.push(filters.status);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const rows = db()
    .prepare(
      `SELECT t.*,
              w.code AS warehouse_code, w.name AS warehouse_name,
              b.code AS bin_code, b.zone_id, z.code AS zone_code, rk.code AS rack_code,
              i.code AS item_code, i.name AS item_name, i.pack_type, i.pack_qty_milli, u.code AS base_unit_code,
              sb.code AS suggested_source_bin_code, lt.lot_no AS suggested_lot_no, lt.exp_date AS suggested_lot_exp,
              td.doc_no AS trigger_doc_no, cd.doc_no AS closed_doc_no, cu.full_name AS closed_by_name
       FROM replenishment_tasks t
       JOIN warehouses w ON w.id = t.warehouse_id
       JOIN bins b ON b.id = t.bin_id
       JOIN zones z ON z.id = b.zone_id
       LEFT JOIN racks rk ON rk.id = b.rack_id
       JOIN items i ON i.id = t.item_id
       JOIN units u ON u.id = i.base_unit_id
       LEFT JOIN bins sb ON sb.id = t.suggested_source_bin_id
       LEFT JOIN lots lt ON lt.id = t.suggested_lot_id
       LEFT JOIN inventory_documents td ON td.id = t.trigger_doc_id
       LEFT JOIN inventory_documents cd ON cd.id = t.closed_doc_id
       LEFT JOIN users cu ON cu.id = t.closed_by
       ${w}
       ORDER BY CASE t.status WHEN 'open' THEN 0 WHEN 'completed' THEN 1 ELSE 2 END, t.id DESC`,
    )
    .all(...params);

  return rows.map((r) => {
    const sourcePlan = replenishmentSources(r.warehouse_id, r.bin_id, r.item_id, r.status === 'open' ? r.needed_packs * r.pack_qty_milli : 0);
    const { suggestedSources } = sourcePlan;
    const liveSrc = suggestedSources[0];
    const packQty = fromMilli(r.pack_qty_milli);
    return {
      id: r.id,
      warehouseId: r.warehouse_id,
      warehouseCode: r.warehouse_code,
      warehouseName: r.warehouse_name,
      zoneId: r.zone_id,
      zoneCode: r.zone_code,
      rackCode: r.rack_code ?? null,
      binId: r.bin_id,
      binCode: r.bin_code,
      itemId: r.item_id,
      itemCode: r.item_code,
      itemName: r.item_name,
      baseUnitCode: r.base_unit_code,
      packType: r.pack_type ?? null,
      packTypeLabel: r.pack_type ? PACK_TYPES[r.pack_type] ?? r.pack_type : null,
      packQty,
      status: r.status,
      currentPacks: r.current_packs,
      minPacks: r.min_packs,
      maxPacks: r.max_packs,
      neededPacks: r.needed_packs,
      neededQty: packQty ? Number((r.needed_packs * packQty).toFixed(3)) : null,
      ...sourcePlan,
      suggestedSourceBinId: liveSrc?.binId ?? r.suggested_source_bin_id ?? null,
      suggestedSourceBinCode: liveSrc?.binCode ?? r.suggested_source_bin_code ?? null,
      suggestedLotId: liveSrc?.lotId ?? r.suggested_lot_id ?? null,
      suggestedLotNo: liveSrc?.lotNo ?? r.suggested_lot_no ?? null,
      suggestedLotExp: liveSrc?.expDate ?? r.suggested_lot_exp ?? null,
      triggerDocId: r.trigger_doc_id ?? null,
      triggerDocNo: r.trigger_doc_no ?? null,
      closedDocId: r.closed_doc_id ?? null,
      closedDocNo: r.closed_doc_no ?? null,
      cancelReason: r.cancel_reason ?? '',
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      closedAt: r.closed_at ?? null,
      closedByName: r.closed_by_name ?? null,
    };
  });
}

export function cancelReplenishmentTask(taskId, reason, actor, ip) {
  const rsn = String(reason ?? '').trim();
  if (!rsn) {
    throw ruleViolation('BR-D2_REASON_REQUIRED', 'Bắt buộc nhập lý do khi hủy việc bổ sung hàng.', [
      { field: 'reason', message: 'Nhập lý do hủy.' },
    ]);
  }
  const task = db().prepare('SELECT * FROM replenishment_tasks WHERE id = ?').get(taskId);
  if (!task) throw notFound('Không tìm thấy việc bổ sung hàng.');
  assertWarehouseAccess(actor, task.warehouse_id);
  if (task.status !== 'open') {
    throw ruleViolation('INVALID_STATUS', 'Chỉ hủy được việc bổ sung đang ở trạng thái Đang mở.');
  }
  db().transaction(() => {
    db()
      .prepare(
        `UPDATE replenishment_tasks
         SET status = 'cancelled', cancel_reason = ?, closed_at = ${NOW}, closed_by = ?, updated_at = ${NOW}
         WHERE id = ?`,
      )
      .run(rsn, actor.id, taskId);
    writeAudit({
      userId: actor.id,
      action: 'REPLENISHMENT_TASK_CANCEL',
      entity: 'replenishment_tasks',
      entityId: taskId,
      before: { status: 'open', binId: task.bin_id, itemId: task.item_id, neededPacks: task.needed_packs },
      after: { status: 'cancelled', reason: rsn },
      ip,
    });
  })();
  return { id: taskId, status: 'cancelled', cancelReason: rsn };
}

// =========================================================================
// G4 & G6: Báo cáo tuân thủ POG & Danh sách Hàng chờ xếp POG (JSON / Excel / PDF)
// =========================================================================

export function buildPogComplianceReport(filters = {}, actor) {
  let whIds = allowedWarehouseIds(actor);
  if (filters.warehouseId) {
    assertWarehouseAccess(actor, filters.warehouseId);
    whIds = [filters.warehouseId];
  }
  if (whIds !== null && whIds.length === 0) {
    return {
      wrongPogStocks: [],
      emptyPogBins: [],
      belowMinBins: [],
      fillRates: { byWarehouse: [], byZone: [], byRack: [] },
      newItemsWaiting: [],
    };
  }
  const whCond = whIds !== null ? `AND w.id IN (${whIds.map(() => '?').join(',')})` : '';
  const whParams = whIds ?? [];

  // 1. Hàng đang nằm sai ô POG (trong các ô thuộc phạm vi áp POG)
  const stockRows = db()
    .prepare(
      `SELECT sb.warehouse_id, sb.bin_id, sb.item_id, SUM(sb.qty_milli) AS qty_milli,
              w.code AS wh_code, w.name AS wh_name, w.type AS wh_type, w.length_cm AS wh_len, w.width_cm AS wh_wid,
              z.id AS z_id, z.code AS z_code, z.type AS z_type,
              b.code AS bin_code, b.bin_type, b.rack_id, b.width_cm, b.depth_cm, b.height_cm,
              rk.code AS rack_code,
              i.code AS item_code, i.name AS item_name, i.pack_qty_milli, u.code AS unit_code
       FROM stock_balances sb
       JOIN warehouses w ON w.id = sb.warehouse_id
       JOIN bins b ON b.id = sb.bin_id
       JOIN zones z ON z.id = b.zone_id
       LEFT JOIN racks rk ON rk.id = b.rack_id
       JOIN items i ON i.id = sb.item_id
       JOIN units u ON u.id = i.base_unit_id
       WHERE sb.qty_milli > 0 ${whCond}
       GROUP BY sb.warehouse_id, sb.bin_id, sb.item_id
       ORDER BY w.code, z.code, b.code, i.code`,
    )
    .all(...whParams);

  const pogAll = db()
    .prepare(
      `SELECT a.*, b.warehouse_id, b.zone_id, b.rack_id, b.code AS bin_code, b.status AS bin_status,
              b.width_cm, b.depth_cm, b.height_cm,
              w.code AS wh_code, w.name AS wh_name, z.code AS z_code, rk.code AS rack_code,
              i.code AS item_code, i.name AS item_name,
              i.pack_type, i.pack_qty_milli, i.pack_length_cm, i.pack_width_cm, i.pack_height_cm, i.pack_max_stack
       FROM item_bin_assignments a
       JOIN bins b ON b.id = a.bin_id
       JOIN zones z ON z.id = b.zone_id
       JOIN warehouses w ON w.id = b.warehouse_id
       LEFT JOIN racks rk ON rk.id = b.rack_id
       JOIN items i ON i.id = a.item_id
       WHERE b.status <> 'inactive' ${whCond}
       ORDER BY w.code, z.code, b.code, a.priority`,
    )
    .all(...whParams);

  const pogKeySet = new Set(pogAll.map((p) => `${p.bin_id}|${p.item_id}`));
  const stockByBinItem = new Map(stockRows.map((s) => [`${s.bin_id}|${s.item_id}`, s]));

  const wrongPogStocks = [];
  for (const s of stockRows) {
    const binLike = { id: s.bin_id, bin_type: s.bin_type, rack_id: s.rack_id, width_cm: s.width_cm, depth_cm: s.depth_cm, height_cm: s.height_cm };
    const zoneLike = { id: s.z_id, type: s.z_type };
    const whLike = { id: s.warehouse_id, type: s.wh_type, length_cm: s.wh_len, width_cm: s.wh_wid };
    if (!isBinInPogScope(binLike, zoneLike, whLike)) continue;
    if (!pogKeySet.has(`${s.bin_id}|${s.item_id}`)) {
      wrongPogStocks.push({
        warehouseId: s.warehouse_id,
        warehouseCode: s.wh_code,
        zoneCode: s.z_code,
        rackCode: s.rack_code ?? null,
        binId: s.bin_id,
        binCode: s.bin_code,
        itemId: s.item_id,
        itemCode: s.item_code,
        itemName: s.item_name,
        qty: fromMilli(s.qty_milli),
        unitCode: s.unit_code,
        packs: calcPackCount(s.qty_milli, s.pack_qty_milli),
      });
    }
  }

  // 2. Ô POG đang trống, 3. Ô dưới mức tối thiểu, 4. Tỷ lệ lấp đầy (kiện) theo kệ / khu / kho
  const emptyPogBins = [];
  const belowMinBins = [];
  const whAgg = new Map();
  const zoneAgg = new Map();
  const rackAgg = new Map();

  const bump = (map, key, base, curP, maxP) => {
    const cur = map.get(key) ?? { ...base, currentPacks: 0, maxPacks: 0, pogSlots: 0 };
    cur.currentPacks += curP;
    cur.maxPacks += maxP;
    cur.pogSlots += 1;
    map.set(key, cur);
  };

  for (const p of pogAll) {
    const st = stockByBinItem.get(`${p.bin_id}|${p.item_id}`);
    const qtyMilli = st?.qty_milli ?? 0;
    const currentPacks = calcPackCount(qtyMilli, p.pack_qty_milli) ?? 0;
    const maxPacks = p.max_packs ?? calcSuggestedMaxPacks(p, p) ?? 0;

    if (qtyMilli === 0) {
      emptyPogBins.push({
        warehouseId: p.warehouse_id,
        warehouseCode: p.wh_code,
        zoneCode: p.z_code,
        rackCode: p.rack_code ?? null,
        binId: p.bin_id,
        binCode: p.bin_code,
        itemId: p.item_id,
        itemCode: p.item_code,
        itemName: p.item_name,
        priority: p.priority,
        maxPacks: maxPacks || null,
        minPacks: p.min_packs ?? null,
      });
    }
    if (p.min_packs > 0 && currentPacks < p.min_packs) {
      belowMinBins.push({
        warehouseId: p.warehouse_id,
        warehouseCode: p.wh_code,
        zoneCode: p.z_code,
        rackCode: p.rack_code ?? null,
        binId: p.bin_id,
        binCode: p.bin_code,
        itemId: p.item_id,
        itemCode: p.item_code,
        itemName: p.item_name,
        currentPacks,
        minPacks: p.min_packs,
        maxPacks: maxPacks || null,
        neededPacks: maxPacks > 0 ? Math.max(0, maxPacks - currentPacks) : p.min_packs - currentPacks,
      });
    }
    if (maxPacks > 0) {
      bump(whAgg, p.warehouse_id, { warehouseId: p.warehouse_id, warehouseCode: p.wh_code, warehouseName: p.wh_name }, currentPacks, maxPacks);
      bump(zoneAgg, p.zone_id, { warehouseId: p.warehouse_id, warehouseCode: p.wh_code, zoneId: p.zone_id, zoneCode: p.z_code }, currentPacks, maxPacks);
      if (p.rack_id) {
        bump(
          rackAgg,
          p.rack_id,
          { warehouseId: p.warehouse_id, warehouseCode: p.wh_code, zoneCode: p.z_code, rackId: p.rack_id, rackCode: p.rack_code },
          currentPacks,
          maxPacks,
        );
      }
    }
  }

  const withPct = (arr) =>
    arr.map((x) => ({
      ...x,
      fillPct: x.maxPacks > 0 ? Math.round((x.currentPacks / x.maxPacks) * 100) : 0,
    }));

  // 5. G4 & G6: Hàng nằm tại Kho hàng mới (`new_items`) chờ xếp POG – hiện số ngày nằm chờ (KHÔNG đặt ngưỡng cảnh báo)
  const todayMs = new Date(`${new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10)}T00:00:00Z`).getTime();
  const newItemsRows = db()
    .prepare(
      `SELECT sb.warehouse_id, sb.bin_id, sb.item_id, SUM(sb.qty_milli) AS qty_milli,
              w.code AS wh_code, w.name AS wh_name,
              b.code AS bin_code, z.code AS zone_code,
              i.code AS item_code, i.name AS item_name, i.pack_qty_milli, u.code AS unit_code,
              (SELECT MIN(sl.posting_date) FROM stock_ledger sl
               WHERE sl.warehouse_id = sb.warehouse_id AND sl.item_id = sb.item_id AND sl.qty_in_milli > 0) AS first_in_date
       FROM stock_balances sb
       JOIN warehouses w ON w.id = sb.warehouse_id
       JOIN bins b ON b.id = sb.bin_id
       JOIN zones z ON z.id = b.zone_id
       JOIN items i ON i.id = sb.item_id
       JOIN units u ON u.id = i.base_unit_id
       WHERE w.type = 'new_items' AND sb.qty_milli > 0 ${whCond}
       GROUP BY sb.warehouse_id, sb.bin_id, sb.item_id
       ORDER BY first_in_date ASC, i.code ASC`,
    )
    .all(...whParams);

  const newItemsWaiting = newItemsRows.map((r) => {
    const firstMs = r.first_in_date ? new Date(`${r.first_in_date}T00:00:00Z`).getTime() : todayMs;
    const daysWaiting = Math.max(0, Math.floor((todayMs - firstMs) / (24 * 3600 * 1000)));
    return {
      warehouseId: r.warehouse_id,
      warehouseCode: r.wh_code,
      warehouseName: r.wh_name,
      zoneCode: r.zone_code,
      binId: r.bin_id,
      binCode: r.bin_code,
      itemId: r.item_id,
      itemCode: r.item_code,
      itemName: r.item_name,
      qty: fromMilli(r.qty_milli),
      unitCode: r.unit_code,
      packs: calcPackCount(r.qty_milli, r.pack_qty_milli),
      firstInDate: r.first_in_date ?? null,
      daysWaiting,
    };
  });

  return {
    generatedAt: new Date().toISOString(),
    wrongPogStocks,
    emptyPogBins,
    belowMinBins,
    fillRates: {
      byWarehouse: withPct([...whAgg.values()]),
      byZone: withPct([...zoneAgg.values()]),
      byRack: withPct([...rackAgg.values()]),
    },
    newItemsWaiting,
  };
}

export function buildPogWorklist(filters, actor) {
  const report = buildPogComplianceReport(filters, actor);
  const itemInfo = db().prepare(`SELECT i.default_warehouse_id, i.base_unit_id, i.pack_qty_milli, u.code AS unit_code
    FROM items i JOIN units u ON u.id = i.base_unit_id WHERE i.id = ?`);
  const configs = new Map();
  const config = (id) => {
    if (!configs.has(id)) configs.set(id, itemInfo.get(id));
    return configs.get(id);
  };
  const allowed = allowedWarehouseIds(actor);
  const defaultWarehouse = db().prepare("SELECT id, code FROM warehouses WHERE id = ? AND status = 'active' AND type IN ('raw','finished','goods')");
  const below = report.belowMinBins.map((row) => {
    const item = config(row.itemId);
    const neededMilli = row.neededPacks * (item.pack_qty_milli ?? 0);
    return { ...row, kind: 'replenish', severity: (row.minPacks - row.currentPacks) / row.minPacks,
      neededQty: neededMilli ? fromMilli(neededMilli) : null, packQty: fromMilli(item.pack_qty_milli), unitCode: item.unit_code, baseUnitId: item.base_unit_id,
      ...replenishmentSources(row.warehouseId, row.binId, row.itemId, neededMilli) };
  }).sort((a, b) => b.severity - a.severity || b.neededPacks - a.neededPacks);
  const waiting = report.newItemsWaiting.map((row) => {
    const candidate = config(row.itemId).default_warehouse_id;
    const targetWarehouse = candidate && (allowed === null || allowed.includes(candidate)) ? defaultWarehouse.get(candidate) : null;
    return { ...row, kind: 'waiting', targetWarehouse: targetWarehouse ?? null };
  }).sort((a, b) => b.daysWaiting - a.daysWaiting);
  const wrong = report.wrongPogStocks.map((row) => ({ ...row, kind: 'wrong' }));
  return { generatedAt: report.generatedAt ?? new Date().toISOString(), rows: [...wrong, ...below, ...waiting] };
}

export async function buildPogComplianceExcel(report) {
  const wb = new ExcelJS.Workbook();

  const addSheet = (name, columns, rows) => {
    const ws = wb.addWorksheet(name);
    ws.columns = columns;
    ws.getRow(1).font = { bold: true };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9ECEF' } };
    rows.forEach((r) => ws.addRow(r));
  };

  addSheet(
    'Sai ô POG',
    [
      { header: 'Kho', key: 'warehouseCode', width: 12 },
      { header: 'Khu', key: 'zoneCode', width: 10 },
      { header: 'Ô', key: 'binCode', width: 16 },
      { header: 'Mã hàng', key: 'itemCode', width: 16 },
      { header: 'Tên hàng', key: 'itemName', width: 32 },
      { header: 'SL', key: 'qty', width: 12 },
      { header: 'ĐVT', key: 'unitCode', width: 10 },
      { header: 'Số kiện', key: 'packs', width: 12 },
    ],
    report.wrongPogStocks,
  );
  addSheet(
    'Ô POG trống',
    [
      { header: 'Kho', key: 'warehouseCode', width: 12 },
      { header: 'Khu', key: 'zoneCode', width: 10 },
      { header: 'Ô', key: 'binCode', width: 16 },
      { header: 'Mã hàng', key: 'itemCode', width: 16 },
      { header: 'Tên hàng', key: 'itemName', width: 32 },
      { header: 'Ưu tiên', key: 'priority', width: 10 },
      { header: 'Tối đa (kiện)', key: 'maxPacks', width: 14 },
      { header: 'Tối thiểu (kiện)', key: 'minPacks', width: 16 },
    ],
    report.emptyPogBins,
  );
  addSheet(
    'Dưới mức tối thiểu',
    [
      { header: 'Kho', key: 'warehouseCode', width: 12 },
      { header: 'Khu', key: 'zoneCode', width: 10 },
      { header: 'Ô', key: 'binCode', width: 16 },
      { header: 'Mã hàng', key: 'itemCode', width: 16 },
      { header: 'Tên hàng', key: 'itemName', width: 32 },
      { header: 'Đang có (kiện)', key: 'currentPacks', width: 15 },
      { header: 'Tối thiểu', key: 'minPacks', width: 12 },
      { header: 'Cần bổ sung', key: 'neededPacks', width: 14 },
    ],
    report.belowMinBins,
  );
  addSheet(
    'Tỷ lệ lấp đầy',
    [
      { header: 'Kho', key: 'warehouseCode', width: 12 },
      { header: 'Khu', key: 'zoneCode', width: 10 },
      { header: 'Kệ', key: 'rackCode', width: 12 },
      { header: 'Đang có (kiện)', key: 'currentPacks', width: 15 },
      { header: 'Sức chứa (kiện)', key: 'maxPacks', width: 16 },
      { header: 'Tỷ lệ (%)', key: 'fillPct', width: 12 },
    ],
    report.fillRates.byRack.length ? report.fillRates.byRack : report.fillRates.byWarehouse,
  );
  addSheet(
    'Hàng chờ xếp POG',
    [
      { header: 'Kho hàng mới', key: 'warehouseCode', width: 15 },
      { header: 'Ô', key: 'binCode', width: 16 },
      { header: 'Mã hàng', key: 'itemCode', width: 16 },
      { header: 'Tên hàng', key: 'itemName', width: 32 },
      { header: 'SL', key: 'qty', width: 12 },
      { header: 'ĐVT', key: 'unitCode', width: 10 },
      { header: 'Ngày nhập đầu', key: 'firstInDate', width: 15 },
      { header: 'Số ngày nằm chờ', key: 'daysWaiting', width: 16 },
    ],
    report.newItemsWaiting,
  );

  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function buildPogCompliancePdf(report) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 36 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.registerFont('Regular', FONT_REGULAR);
    doc.registerFont('Bold', FONT_BOLD);

    doc.font('Bold').fontSize(14).text('BÁO CÁO TUÂN THỦ POG & HÀNG CHỜ XẾP POG', { align: 'center' });
    doc.moveDown(0.5);
    doc.font('Regular').fontSize(9).text(`Ngày lập: ${new Date().toISOString().slice(0, 10)}`, { align: 'center' });
    doc.moveDown(1);

    const section = (title, lines) => {
      doc.font('Bold').fontSize(11).text(title);
      doc.moveDown(0.2);
      doc.font('Regular').fontSize(9);
      if (!lines.length) doc.text('  (Không có dữ liệu)');
      else lines.slice(0, 40).forEach((l) => doc.text(`  • ${l}`));
      doc.moveDown(0.7);
    };

    section(
      `1. Hàng đang nằm sai ô POG (${report.wrongPogStocks.length})`,
      report.wrongPogStocks.map((r) => `${r.warehouseCode}/${r.binCode}: ${r.itemCode} – ${r.itemName} (${r.qty} ${r.unitCode})`),
    );
    section(
      `2. Ô POG đang trống (${report.emptyPogBins.length})`,
      report.emptyPogBins.map((r) => `${r.warehouseCode}/${r.binCode}: ${r.itemCode} (tối đa ${r.maxPacks ?? '—'} kiện)`),
    );
    section(
      `3. Ô POG dưới mức tối thiểu (${report.belowMinBins.length})`,
      report.belowMinBins.map((r) => `${r.warehouseCode}/${r.binCode}: ${r.itemCode} – còn ${r.currentPacks}/${r.minPacks} kiện (cần thêm ${r.neededPacks})`),
    );
    section(
      `4. Tỷ lệ lấp đầy theo kho (${report.fillRates.byWarehouse.length})`,
      report.fillRates.byWarehouse.map((r) => `${r.warehouseCode} (${r.warehouseName}): ${r.currentPacks}/${r.maxPacks} kiện (${r.fillPct}%)`),
    );
    section(
      `5. Hàng chờ xếp POG tại Kho hàng mới (${report.newItemsWaiting.length})`,
      report.newItemsWaiting.map((r) => `${r.warehouseCode}/${r.binCode}: ${r.itemCode} – ${r.qty} ${r.unitCode} (${r.daysWaiting} ngày nằm chờ)`),
    );

    doc.end();
  });
}
