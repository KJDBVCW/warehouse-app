import { getDb } from '../../db/connection.js';
import { forbidden, notFound, ruleViolation } from '../../core/errors/index.js';
import { writeAudit } from '../../core/audit.js';
import { fromMilli } from '../../core/qty.js';
import { allowedWarehouseIds, assertWarehouseAccess } from '../../core/warehouseScope.js';
import { hasPermission } from '../../core/permissions/index.js';
import {
  BIN_STATUS_COLORS,
  RACK_FILL_COLORS,
  WAREHOUSE_TYPE_COLORS,
  ZONE_TYPE_COLORS,
  evaluateStorageCondition,
  parseConditions,
} from '../../core/storageConditions.js';
import { rackFootprint, rectInside, rectsOverlap, zoneFootprint } from '../../core/layoutGeometry.js';
import {
  PACK_TYPES,
  calcPackCount,
  calcSuggestedMaxPacks,
  hasPackagingSpec,
  splitQtyToPacks,
} from '../../core/pog.js';
import { WAREHOUSE_TYPES, ZONE_TYPES } from '../catalog/schema.js';
import { CELL_CM, buildLayoutWorkbookBuffer } from './excelLayout.js';

const db = () => getDb();
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const todayStr = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);

const ITEM_BLOCK_PALETTE = [
  '#1677ff',
  '#52c41a',
  '#fa8c16',
  '#722ed1',
  '#13c2c2',
  '#eb2f96',
  '#2f54eb',
  '#faad14',
  '#a0d911',
  '#f5222d',
];

function itemVisualColor(itemId) {
  return ITEM_BLOCK_PALETTE[Math.abs(Number(itemId) || 0) % ITEM_BLOCK_PALETTE.length];
}

function parseJsonArr(raw) {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function parseSiteLayout(raw) {
  const def = { gates: [], roads: [], structures: [] };
  if (!raw) return def;
  try {
    const v = JSON.parse(raw);
    return {
      gates: Array.isArray(v?.gates) ? v.gates : [],
      roads: Array.isArray(v?.roads) ? v.roads : [],
      structures: Array.isArray(v?.structures) ? v.structures : [],
    };
  } catch {
    return def;
  }
}

/** Đổi SL theo ĐVT chính sang đơn vị sức chứa của ô ('kg' hoặc 'pallet'), trả null nếu không quy đổi được. */
function convertQtyToCapUnit(itemId, baseQtyMilli, capUnit, baseUnitCodeMap, altUnitsByItem) {
  if (!capUnit || !baseQtyMilli) return 0;
  const targets = capUnit === 'kg' ? ['kg'] : ['pallet', 'plt'];
  const baseCode = (baseUnitCodeMap.get(itemId) ?? '').toLowerCase();
  if (targets.includes(baseCode)) return fromMilli(baseQtyMilli);
  const alts = altUnitsByItem.get(itemId) ?? [];
  const match = alts.find((a) => targets.includes(a.unitCode.toLowerCase()));
  if (match && match.ratio > 0) return fromMilli(baseQtyMilli) / match.ratio;
  return null;
}

/**
 * H4 + G1: Tính dạng kiện, số kiện thực tế và tham số vẽ planogram cho 1 dòng tồn trong ô.
 * - Có quy cách đóng gói (G1): vẽ đúng dạng kiện (bag/box/roll/tube/bottle/drum/pallet/other),
 *   số khối = số kiện thực có (làm tròn lên, tối đa 24 khối + nhãn `× N kiện`).
 * - Không có quy cách đóng gói nhưng có ĐVT phụ (bao/thùng): quy đổi theo ĐVT phụ.
 * - Không có đơn vị đóng gói: vẽ 1 khối, độ rộng theo % sức chứa ô.
 */
function computePlanogramBlocks(itemRow, qtyMilli, altUnits, binFillPct) {
  const qtyBase = fromMilli(qtyMilli);
  const VISUAL_MAX = 24;

  if (itemRow.pack_qty_milli && itemRow.pack_qty_milli > 0) {
    const split = splitQtyToPacks(qtyMilli, itemRow.pack_qty_milli);
    const totalPacks = split.totalPacks ?? 1;
    const shape = itemRow.pack_type || 'box';
    return {
      hasPackaging: hasPackagingSpec(itemRow),
      shape,
      packTypeLabel: PACK_TYPES[shape] ?? shape,
      packQty: split.packQty,
      packLengthCm: itemRow.pack_length_cm ?? null,
      packWidthCm: itemRow.pack_width_cm ?? null,
      packHeightCm: itemRow.pack_height_cm ?? null,
      packMaxStack: itemRow.pack_max_stack ?? null,
      packOrientation: itemRow.pack_orientation ?? null,
      displayUnitCode: PACK_TYPES[shape] ?? 'kiện',
      displayQty: totalPacks,
      fullPacks: split.fullPacks,
      remainderQty: split.remainderQty,
      packCount: totalPacks,
      blockCount: Math.max(1, Math.min(VISUAL_MAX, totalPacks)),
      overflowPacks: totalPacks > VISUAL_MAX ? totalPacks - VISUAL_MAX : 0,
      fillWidthPct: null,
    };
  }

  // Fallback ĐVT phụ (bao/thùng) cho mặt hàng chưa khai báo G1
  const bagAlt = (altUnits ?? []).find((a) => /bao|tui|túi|bag/i.test(`${a.unitCode} ${a.unitName}`));
  const boxAlt = (altUnits ?? []).find((a) => /thung|thùng|hop|hộp|carton|box|pallet|plt/i.test(`${a.unitCode} ${a.unitName}`));
  const alt = bagAlt || boxAlt;
  if (alt && alt.ratio > 0) {
    const totalPacks = Math.max(1, Math.ceil(qtyBase / alt.ratio));
    const shape = bagAlt ? 'bag' : 'box';
    return {
      hasPackaging: false,
      shape,
      packTypeLabel: PACK_TYPES[shape],
      packQty: alt.ratio,
      packLengthCm: null,
      packWidthCm: null,
      packHeightCm: null,
      packMaxStack: null,
      packOrientation: null,
      displayUnitCode: alt.unitCode,
      displayQty: Number((qtyBase / alt.ratio).toFixed(2)),
      fullPacks: Math.floor(qtyBase / alt.ratio),
      remainderQty: Number((qtyBase % alt.ratio).toFixed(3)),
      packCount: totalPacks,
      blockCount: Math.max(1, Math.min(VISUAL_MAX, totalPacks)),
      overflowPacks: totalPacks > VISUAL_MAX ? totalPacks - VISUAL_MAX : 0,
      fillWidthPct: null,
    };
  }

  // H4: Mặt hàng không có đơn vị đóng gói → 1 khối, độ rộng theo % sức chứa ô
  const pct = binFillPct !== null && binFillPct !== undefined ? Math.max(15, Math.min(100, binFillPct)) : 60;
  return {
    hasPackaging: false,
    shape: 'bulk',
    packTypeLabel: itemRow.base_unit_code,
    packQty: null,
    packLengthCm: null,
    packWidthCm: null,
    packHeightCm: null,
    packMaxStack: null,
    packOrientation: null,
    displayUnitCode: itemRow.base_unit_code,
    displayQty: qtyBase,
    fullPacks: null,
    remainderQty: null,
    packCount: null,
    blockCount: 1,
    overflowPacks: 0,
    fillWidthPct: pct,
  };
}

/** Tính trạng thái & tồn chi tiết cho tất cả các ô trong tập kho cho trước. */
function computeBinsSnapshot(warehouseIds) {
  if (warehouseIds !== null && warehouseIds.length === 0) {
    return { binDetailsById: new Map(), warehousesById: new Map(), zonesById: new Map(), openReplenByBin: new Map() };
  }
  const whFilter = warehouseIds !== null ? `WHERE w.id IN (${warehouseIds.map(() => '?').join(',')})` : '';
  const whParams = warehouseIds ?? [];

  const warehouses = db().prepare(`SELECT w.* FROM warehouses w ${whFilter} ORDER BY w.code`).all(...whParams);
  const warehousesById = new Map(warehouses.map((w) => [w.id, w]));

  const zFilter = warehouseIds !== null ? `WHERE z.warehouse_id IN (${warehouseIds.map(() => '?').join(',')})` : '';
  const zones = db().prepare(`SELECT z.* FROM zones z ${zFilter} ORDER BY z.code`).all(...whParams);
  const zonesById = new Map(zones.map((z) => [z.id, z]));

  const bFilter =
    warehouseIds !== null
      ? `WHERE b.warehouse_id IN (${warehouseIds.map(() => '?').join(',')}) AND b.status <> 'inactive'`
      : `WHERE b.status <> 'inactive'`;
  const bins = db()
    .prepare(
      `SELECT b.*, rk.code AS rack_code, z.code AS zone_code, z.name AS zone_name, z.type AS zone_type,
              w.code AS warehouse_code, w.name AS warehouse_name
       FROM bins b
       JOIN zones z ON z.id = b.zone_id
       JOIN warehouses w ON w.id = b.warehouse_id
       LEFT JOIN racks rk ON rk.id = b.rack_id
       ${bFilter}
       ORDER BY w.code, z.code, COALESCE(rk.code, ''), COALESCE(b.level_no, 0), COALESCE(b.bay_no, 0), b.code`,
    )
    .all(...whParams);

  const sFilter =
    warehouseIds !== null
      ? `WHERE sb.warehouse_id IN (${warehouseIds.map(() => '?').join(',')}) AND sb.qty_milli > 0`
      : `WHERE sb.qty_milli > 0`;
  const stocks = db()
    .prepare(
      `SELECT sb.warehouse_id, sb.bin_id, sb.item_id, sb.lot_id, sb.qty_milli,
              i.code AS item_code, i.name AS item_name, i.spec,
              i.storage_conditions_json, i.max_temp, i.max_humidity,
              i.pack_type, i.pack_qty_milli, i.pack_length_cm, i.pack_width_cm, i.pack_height_cm,
              i.pack_weight_kg, i.pack_max_stack, i.pack_orientation,
              u.code AS base_unit_code, u.name AS base_unit_name,
              lt.lot_no, lt.mfg_date, lt.exp_date, lt.status AS lot_status
       FROM stock_balances sb
       JOIN items i ON i.id = sb.item_id
       JOIN units u ON u.id = i.base_unit_id
       LEFT JOIN lots lt ON lt.id = sb.lot_id
       ${sFilter}
       ORDER BY i.code, lt.exp_date ASC, lt.lot_no ASC`,
    )
    .all(...whParams);

  const itemIds = [...new Set(stocks.map((s) => s.item_id))];
  const baseUnitCodeMap = new Map(stocks.map((s) => [s.item_id, s.base_unit_code]));
  const altUnitsByItem = new Map();
  if (itemIds.length) {
    const ph = itemIds.map(() => '?').join(',');
    const alts = db()
      .prepare(
        `SELECT iu.item_id, iu.ratio, u.code AS unit_code, u.name AS unit_name
         FROM item_units iu JOIN units u ON u.id = iu.unit_id
         WHERE iu.item_id IN (${ph})`,
      )
      .all(...itemIds);
    for (const a of alts) {
      if (!altUnitsByItem.has(a.item_id)) altUnitsByItem.set(a.item_id, []);
      altUnitsByItem.get(a.item_id).push({ unitCode: a.unit_code, unitName: a.unit_name, ratio: a.ratio });
    }
  }

  const pogsByBin = new Map();
  const pogRows = db()
    .prepare(
      `SELECT a.bin_id, a.item_id, a.priority, a.max_packs, a.min_packs,
              b.width_cm, b.depth_cm, b.height_cm,
              i.code AS item_code, i.name AS item_name, i.pack_type, i.pack_qty_milli,
              i.pack_length_cm, i.pack_width_cm, i.pack_height_cm, i.pack_max_stack
       FROM item_bin_assignments a
       JOIN items i ON i.id = a.item_id
       JOIN bins b ON b.id = a.bin_id
       ${warehouseIds !== null ? `WHERE b.warehouse_id IN (${warehouseIds.map(() => '?').join(',')})` : ''}
       ORDER BY a.priority ASC, i.code ASC`,
    )
    .all(...whParams);
  for (const p of pogRows) {
    if (!pogsByBin.has(p.bin_id)) pogsByBin.set(p.bin_id, []);
    const suggestedMaxPacks = calcSuggestedMaxPacks(p, p);
    pogsByBin.get(p.bin_id).push({
      itemId: p.item_id,
      itemCode: p.item_code,
      itemName: p.item_name,
      priority: p.priority,
      maxPacks: p.max_packs ?? suggestedMaxPacks ?? null,
      rawMaxPacks: p.max_packs ?? null,
      minPacks: p.min_packs ?? null,
      suggestedMaxPacks,
      packType: p.pack_type ?? null,
      packQty: fromMilli(p.pack_qty_milli),
    });
  }

  // G5: Đếm việc bổ sung đang mở theo ô
  const openReplenByBin = new Map();
  const hasReplenTable = !!db().prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'replenishment_tasks'").get();
  if (hasReplenTable) {
    const rFilter = warehouseIds !== null ? `AND warehouse_id IN (${warehouseIds.map(() => '?').join(',')})` : '';
    const rRows = db()
      .prepare(`SELECT bin_id, COUNT(*) AS cnt FROM replenishment_tasks WHERE status = 'open' ${rFilter} GROUP BY bin_id`)
      .all(...whParams);
    for (const rr of rRows) openReplenByBin.set(rr.bin_id, rr.cnt);
  }

  const stocksByBin = new Map();
  for (const s of stocks) {
    if (!stocksByBin.has(s.bin_id)) stocksByBin.set(s.bin_id, []);
    stocksByBin.get(s.bin_id).push(s);
  }

  const td = todayStr();
  const binDetailsById = new Map();

  for (const b of bins) {
    const wh = warehousesById.get(b.warehouse_id);
    const z = zonesById.get(b.zone_id);
    const binStocks = stocksByBin.get(b.id) ?? [];
    const pogs = pogsByBin.get(b.id) ?? [];

    let hasExpiredLot = false;
    let hasQuarantineLot = false;
    let hasWrongCondition = false;
    let totalQtyMilli = 0;

    // Tính sức chứa cũ (kg/pallet) trước để hỗ trợ H4 fallback cho hàng không có đơn vị đóng gói
    let load = null;
    let capFillPct = null;
    const cap = b.capacity_milli ? fromMilli(b.capacity_milli) : null;
    if (cap && b.capacity_unit) {
      let sum = 0;
      let measurable = true;
      for (const s of binStocks) {
        const c = convertQtyToCapUnit(s.item_id, s.qty_milli, b.capacity_unit, baseUnitCodeMap, altUnitsByItem);
        if (c === null) {
          measurable = false;
          break;
        }
        sum += c;
      }
      if (measurable) {
        load = Number(sum.toFixed(3));
        capFillPct = Math.round((sum / cap) * 100);
      }
    }

    // G2: Sức chứa theo kiện từ POG (nếu ô có POG với maxPacks)
    let currentPacks = 0;
    let hasPackCount = false;
    const qtyByItem = new Map();
    for (const s of binStocks) {
      qtyByItem.set(s.item_id, {
        qtyMilli: (qtyByItem.get(s.item_id)?.qtyMilli ?? 0) + s.qty_milli,
        packQtyMilli: s.pack_qty_milli,
      });
    }
    for (const g of qtyByItem.values()) {
      const p = calcPackCount(g.qtyMilli, g.packQtyMilli);
      if (p !== null) {
        currentPacks += p;
        hasPackCount = true;
      }
    }
    const primaryPog = pogs[0] ?? null;
    const pogMaxPacks = primaryPog?.maxPacks ?? null;
    const pogMinPacks = primaryPog?.minPacks ?? null;
    const packFillPct = pogMaxPacks && pogMaxPacks > 0 ? Math.round((currentPacks / pogMaxPacks) * 100) : null;
    const fillPct = packFillPct !== null ? packFillPct : capFillPct;

    const mappedStocks = binStocks.map((s) => {
      totalQtyMilli += s.qty_milli;
      const isExpired = !!(s.lot_id && (s.lot_status === 'expired' || (s.exp_date && s.exp_date < td)));
      const isQuarantine = !!(s.lot_id && s.lot_status === 'quarantine');
      const condRes = evaluateStorageCondition(s, z, wh);
      if (isExpired) hasExpiredLot = true;
      if (isQuarantine) hasQuarantineLot = true;
      if (!condRes.ok) hasWrongCondition = true;

      const qtyBase = fromMilli(s.qty_milli);
      const visual = computePlanogramBlocks(s, s.qty_milli, altUnitsByItem.get(s.item_id), fillPct);
      return {
        itemId: s.item_id,
        itemCode: s.item_code,
        itemName: s.item_name,
        spec: s.spec,
        baseUnitCode: s.base_unit_code,
        lotId: s.lot_id ?? null,
        lotNo: s.lot_no ?? null,
        mfgDate: s.mfg_date ?? null,
        expDate: s.exp_date ?? null,
        lotStatus: s.lot_status ?? null,
        qty: qtyBase,
        isExpired,
        isQuarantine,
        conditionOk: condRes.ok,
        conditionMissing: condRes.missing,
        color: itemVisualColor(s.item_id),
        ...visual,
      };
    });

    const isEmpty = mappedStocks.length === 0;
    const isNearlyFull = fillPct !== null && fillPct >= 80;

    let displayStatus = 'empty';
    if (b.status === 'locked') displayStatus = 'locked';
    else if (hasExpiredLot) displayStatus = 'expired_lot';
    else if (hasWrongCondition) displayStatus = 'wrong_condition';
    else if (hasQuarantineLot) displayStatus = 'quarantine_lot';
    else if (isNearlyFull) displayStatus = 'nearly_full';
    else if (!isEmpty) displayStatus = 'in_use';

    binDetailsById.set(b.id, {
      id: b.id,
      warehouseId: b.warehouse_id,
      warehouseCode: b.warehouse_code,
      warehouseName: b.warehouse_name,
      zoneId: b.zone_id,
      zoneCode: b.zone_code,
      zoneName: b.zone_name,
      zoneType: b.zone_type,
      rackId: b.rack_id ?? null,
      rackCode: b.rack_code ?? null,
      levelNo: b.level_no ?? null,
      bayNo: b.bay_no ?? null,
      xCm: b.x_cm ?? null,
      yCm: b.y_cm ?? null,
      widthCm: b.width_cm ?? null,
      depthCm: b.depth_cm ?? null,
      heightCm: b.height_cm ?? null,
      code: b.code,
      binType: b.bin_type,
      status: b.status,
      displayStatus,
      statusColor: BIN_STATUS_COLORS[displayStatus]?.color ?? '#f0f0f0',
      statusBorder: BIN_STATUS_COLORS[displayStatus]?.border ?? '#bfbfbf',
      statusLabel: BIN_STATUS_COLORS[displayStatus]?.label ?? displayStatus,
      hasPogEmpty: isEmpty && pogs.length > 0,
      capacity: cap,
      capacityUnit: b.capacity_unit ?? null,
      load,
      fillPct,
      currentPacks: hasPackCount || pogMaxPacks != null ? currentPacks : null,
      pogMaxPacks,
      pogMinPacks,
      emptyPackSlots: pogMaxPacks != null ? Math.max(0, pogMaxPacks - currentPacks) : 0,
      openReplenishmentCount: openReplenByBin.get(b.id) ?? 0,
      totalQty: fromMilli(totalQtyMilli),
      hasExpiredLot,
      hasQuarantineLot,
      hasWrongCondition,
      stocks: mappedStocks,
      pogItems: pogs,
      qrCode: `LOC:${b.warehouse_code}/${b.code}`,
    });
  }

  return { binDetailsById, warehousesById, zonesById, openReplenByBin };
}

// =========================================================================
// H5 (A2 mới): Sơ đồ tổng quan khuôn viên nhà máy (vẽ đúng tỷ lệ, kéo thả)
// =========================================================================

export function getFactoryOverview(actor) {
  const allowed = allowedWarehouseIds(actor);
  const { binDetailsById, warehousesById } = computeBinsSnapshot(allowed);

  const company = db()
    .prepare('SELECT name, site_length_cm, site_width_cm, site_layout_json FROM company_info WHERE id = 1')
    .get();
  const siteLayout = parseSiteLayout(company?.site_layout_json);
  const siteLengthCm = company?.site_length_cm ?? 10000; // mặc định 100 m khi chưa khai báo
  const siteWidthCm = company?.site_width_cm ?? 6000; // mặc định 60 m

  const binsByWh = new Map();
  for (const bd of binDetailsById.values()) {
    if (!binsByWh.has(bd.warehouseId)) binsByWh.set(bd.warehouseId, []);
    binsByWh.get(bd.warehouseId).push(bd);
  }

  // Đếm việc bổ sung đang mở theo kho (G5)
  const replenByWh = new Map();
  const hasReplen = !!db().prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'replenishment_tasks'").get();
  if (hasReplen) {
    const rows = db().prepare("SELECT warehouse_id, COUNT(*) AS cnt FROM replenishment_tasks WHERE status = 'open' GROUP BY warehouse_id").all();
    for (const r of rows) replenByWh.set(r.warehouse_id, r.cnt);
  }

  // Đếm số mặt hàng chờ xếp POG tại Kho hàng mới (G4)
  const waitingItemsByWh = new Map();
  const waitingRows = db()
    .prepare(
      `SELECT sb.warehouse_id, COUNT(DISTINCT sb.item_id) AS cnt
       FROM stock_balances sb JOIN warehouses w ON w.id = sb.warehouse_id
       WHERE w.type = 'new_items' AND sb.qty_milli > 0
       GROUP BY sb.warehouse_id`,
    )
    .all();
  for (const r of waitingRows) waitingItemsByWh.set(r.warehouse_id, r.cnt);

  const warehouses = [...warehousesById.values()]
    .filter((w) => w.status === 'active')
    .map((w) => {
      const bins = binsByWh.get(w.id) ?? [];
      const totalBins = bins.length;
      const inUseBins = bins.filter((b) => b.stocks.length > 0).length;
      const emptyBins = bins.filter((b) => b.stocks.length === 0 && b.status === 'active').length;
      const lockedBins = bins.filter((b) => b.status === 'locked').length;
      const nearlyFullBins = bins.filter((b) => b.displayStatus === 'nearly_full').length;
      const quarantineLotBins = bins.filter((b) => b.hasQuarantineLot).length;
      const expiredLotBins = bins.filter((b) => b.hasExpiredLot).length;
      const wrongConditionBins = bins.filter((b) => b.hasWrongCondition).length;
      const openReplenishmentCount = replenByWh.get(w.id) ?? 0;
      const waitingPogItemCount = waitingItemsByWh.get(w.id) ?? 0;
      const usagePct = totalBins > 0 ? Math.round((inUseBins / totalBins) * 100) : 0;

      const notes = [];
      if (usagePct >= 80 && totalBins > 0) notes.push(`Gần đầy (${usagePct}%)`);
      if (quarantineLotBins > 0) notes.push(`${quarantineLotBins} ô chờ kiểm tra`);
      if (expiredLotBins > 0) notes.push(`${expiredLotBins} ô hết hạn`);
      if (wrongConditionBins > 0) notes.push(`${wrongConditionBins} ô sai ĐK bảo quản`);
      if (openReplenishmentCount > 0) notes.push(`${openReplenishmentCount} việc bổ sung`);
      if (waitingPogItemCount > 0) notes.push(`${waitingPogItemCount} mã chờ xếp POG`);

      const isPlaced = w.site_x_cm != null && w.site_y_cm != null;
      const rawLen = w.site_length_cm || w.length_cm || 1600;
      const rawWid = w.site_width_cm || w.width_cm || 1000;
      const rotation = w.site_rotation === 90 ? 90 : 0;

      return {
        id: w.id,
        code: w.code,
        name: w.name,
        type: w.type,
        typeLabel: WAREHOUSE_TYPES[w.type] ?? w.type,
        displayColor: w.display_color || WAREHOUSE_TYPE_COLORS[w.type] || '#1677ff',
        lengthCm: w.length_cm ?? null,
        widthCm: w.width_cm ?? null,
        siteXCm: w.site_x_cm ?? null,
        siteYCm: w.site_y_cm ?? null,
        siteLengthCm: rawLen,
        siteWidthCm: rawWid,
        siteRotation: rotation,
        siteFootprintW: rotation === 90 ? rawWid : rawLen,
        siteFootprintH: rotation === 90 ? rawLen : rawWid,
        isPlaced,
        storageConditions: parseConditions(w.storage_conditions_json),
        designTempMax: w.design_temp_max ?? null,
        designHumidityMax: w.design_humidity_max ?? null,
        totalBins,
        inUseBins,
        emptyBins,
        lockedBins,
        nearlyFullBins,
        quarantineLotBins,
        expiredLotBins,
        wrongConditionBins,
        openReplenishmentCount,
        waitingPogItemCount,
        usagePct,
        notes,
      };
    });

  const typeSummaryMap = new Map();
  for (const w of warehouses) {
    const cur = typeSummaryMap.get(w.type) ?? {
      type: w.type,
      label: w.typeLabel,
      color: WAREHOUSE_TYPE_COLORS[w.type] || w.displayColor,
      warehouseCount: 0,
      totalBins: 0,
      inUseBins: 0,
    };
    cur.warehouseCount += 1;
    cur.totalBins += w.totalBins;
    cur.inUseBins += w.inUseBins;
    typeSummaryMap.set(w.type, cur);
  }
  const warehouseTypeLegend = [...typeSummaryMap.values()].map((t) => ({
    ...t,
    usagePct: t.totalBins > 0 ? Math.round((t.inUseBins / t.totalBins) * 100) : 0,
  }));

  return {
    companyName: company?.name ?? '',
    gateLabel: siteLayout.gates?.[0]?.label || 'CỔNG NHẬP – XUẤT',
    site: {
      lengthCm: siteLengthCm,
      widthCm: siteWidthCm,
      hasConfiguredDimensions: !!(company?.site_length_cm && company?.site_width_cm),
      gates: siteLayout.gates,
      roads: siteLayout.roads,
      structures: siteLayout.structures,
    },
    warehouses,
    placedWarehouses: warehouses.filter((w) => w.isPlaced),
    unplacedWarehouses: warehouses.filter((w) => !w.isPlaced),
    warehouseTypeLegend,
    binStatusLegend: Object.entries(BIN_STATUS_COLORS).map(([key, v]) => ({ key, ...v })),
  };
}

/** H5 (A2 mới): Lưu sơ đồ tổng quan khuôn viên nhà máy trong 1 transaction, chặn ra ngoài biên & chồng lấn. */
export function saveFactoryLayout(input, actor, ip) {
  const siteBounds = { x: 0, y: 0, w: input.siteLengthCm, h: input.siteWidthCm };

  // Kiểm tra cổng trên cạnh khuôn viên
  input.gates.forEach((g, idx) => {
    const edgeLen = g.wall === 'top' || g.wall === 'bottom' ? siteBounds.w : siteBounds.h;
    if (g.offsetCm + g.widthCm > edgeLen) {
      throw ruleViolation(
        'BR-LY1_OUT_OF_BOUNDS',
        `Cổng "${g.label}" vượt chiều dài cạnh khuôn viên (${edgeLen} cm).`,
        [{ field: `gates.${idx}`, message: 'Cổng vượt cạnh khuôn viên.' }],
      );
    }
  });

  // Kiểm tra đường nội bộ nằm trong khuôn viên
  const roadRects = input.roads.map((r, idx) => {
    const rect = { x: r.xCm, y: r.yCm, w: r.lengthCm, h: r.widthCm };
    if (!rectInside(rect, siteBounds)) {
      throw ruleViolation(
        'BR-LY1_OUT_OF_BOUNDS',
        `Đường nội bộ "${r.label}" nằm ngoài khuôn viên nhà máy (${siteBounds.w}×${siteBounds.h} cm).`,
        [{ field: `roads.${idx}`, message: 'Đường nội bộ vượt khuôn viên.' }],
      );
    }
    return { ...r, rect };
  });

  // Kiểm tra công trình không chứa hàng nằm trong khuôn viên
  const structRects = input.structures.map((st, idx) => {
    const rect = { x: st.xCm, y: st.yCm, w: st.lengthCm, h: st.widthCm };
    if (!rectInside(rect, siteBounds)) {
      throw ruleViolation(
        'BR-LY1_OUT_OF_BOUNDS',
        `Công trình "${st.label}" nằm ngoài khuôn viên nhà máy.`,
        [{ field: `structures.${idx}`, message: 'Công trình vượt khuôn viên.' }],
      );
    }
    return { ...st, rect };
  });

  // Kiểm tra các kho được đặt vị trí (nằm trong khuôn viên, không chồng nhau, không đè đường / công trình)
  const placedRects = [];
  for (let i = 0; i < input.warehouses.length; i++) {
    const w = input.warehouses[i];
    assertWarehouseAccess(actor, w.warehouseId);
    const row = db().prepare('SELECT id, code, name, length_cm, width_cm FROM warehouses WHERE id = ?').get(w.warehouseId);
    if (!row) throw notFound(`Không tìm thấy kho #${w.warehouseId}.`);

    if (w.siteXCm === null || w.siteYCm === null) continue; // kéo ra khay chưa đặt vị trí
    const len = w.siteLengthCm ?? row.length_cm ?? 1600;
    const wid = w.siteWidthCm ?? row.width_cm ?? 1000;
    const rot = w.siteRotation === 90 ? 90 : 0;
    const fpW = rot === 90 ? wid : len;
    const fpH = rot === 90 ? len : wid;
    const rect = { x: w.siteXCm, y: w.siteYCm, w: fpW, h: fpH };

    if (!rectInside(rect, siteBounds)) {
      throw ruleViolation(
        'BR-LY1_OUT_OF_BOUNDS',
        `Kho "${row.code}" (${w.siteXCm},${w.siteYCm} ${fpW}×${fpH} cm) nằm ra ngoài khuôn viên nhà máy (${siteBounds.w}×${siteBounds.h} cm).`,
        [{ field: `warehouses.${i}`, message: `Kho "${row.code}" vượt khuôn viên.` }],
      );
    }
    for (const prev of placedRects) {
      if (rectsOverlap(rect, prev.rect)) {
        throw ruleViolation(
          'BR-LY3_OVERLAP',
          `Kho "${row.code}" bị chồng lấn với kho "${prev.code}" trên sơ đồ nhà máy.`,
          [{ field: `warehouses.${i}`, message: `Chồng lấn với kho "${prev.code}".` }],
        );
      }
    }
    for (const rd of roadRects) {
      if (rectsOverlap(rect, rd.rect)) {
        throw ruleViolation(
          'BR-LY3_OVERLAP',
          `Kho "${row.code}" bị đè lên đường nội bộ "${rd.label}".`,
          [{ field: `warehouses.${i}`, message: `Đè lên đường "${rd.label}".` }],
        );
      }
    }
    for (const st of structRects) {
      if (rectsOverlap(rect, st.rect)) {
        throw ruleViolation(
          'BR-LY3_OVERLAP',
          `Kho "${row.code}" bị chồng lấn với công trình "${st.label}".`,
          [{ field: `warehouses.${i}`, message: `Chồng lấn với "${st.label}".` }],
        );
      }
    }
    placedRects.push({ ...w, code: row.code, len, wid, rot, rect });
  }

  db().transaction(() => {
    const beforeCompany = db()
      .prepare('SELECT site_length_cm, site_width_cm, site_layout_json FROM company_info WHERE id = 1')
      .get();
    const beforeWhs = db()
      .prepare('SELECT id, code, site_x_cm, site_y_cm, site_length_cm, site_width_cm, site_rotation FROM warehouses ORDER BY id')
      .all();

    const layoutJson = JSON.stringify({
      gates: input.gates,
      roads: input.roads,
      structures: input.structures,
    });
    db()
      .prepare(
        `UPDATE company_info
         SET site_length_cm = ?, site_width_cm = ?, site_layout_json = ?, updated_at = ${NOW}, updated_by = ?
         WHERE id = 1`,
      )
      .run(input.siteLengthCm, input.siteWidthCm, layoutJson, actor.id);

    const updWh = db().prepare(
      `UPDATE warehouses
       SET site_x_cm = ?, site_y_cm = ?, site_length_cm = ?, site_width_cm = ?, site_rotation = ?,
           updated_at = ${NOW}, updated_by = ?
       WHERE id = ?`,
    );
    for (const w of input.warehouses) {
      if (w.siteXCm === null || w.siteYCm === null) {
        updWh.run(null, null, w.siteLengthCm ?? null, w.siteWidthCm ?? null, w.siteRotation ?? 0, actor.id, w.warehouseId);
      } else {
        updWh.run(w.siteXCm, w.siteYCm, w.siteLengthCm ?? null, w.siteWidthCm ?? null, w.siteRotation ?? 0, actor.id, w.warehouseId);
      }
    }

    writeAudit({
      userId: actor.id,
      action: 'FACTORY_LAYOUT_UPDATE',
      entity: 'company_info',
      entityId: 1,
      before: { site: beforeCompany, warehouses: beforeWhs },
      after: {
        siteLengthCm: input.siteLengthCm,
        siteWidthCm: input.siteWidthCm,
        gatesCount: input.gates.length,
        roadsCount: input.roads.length,
        structuresCount: input.structures.length,
        warehouses: input.warehouses,
      },
      ip,
    });
  })();

  return getFactoryOverview(actor);
}

// =========================================================================
// A0.2, A0.3, A3, H3, H4: Mặt bằng kho → Kệ → Mặt đứng kệ (Planogram) → Ô
// =========================================================================

export function getWarehouseFloorPlan(warehouseId, filters = {}, actor) {
  assertWarehouseAccess(actor, warehouseId);
  const whRow = db().prepare('SELECT * FROM warehouses WHERE id = ?').get(warehouseId);
  if (!whRow) throw notFound('Không tìm thấy kho.');

  const { binDetailsById, zonesById } = computeBinsSnapshot([warehouseId]);

  const rawRacks = db()
    .prepare("SELECT * FROM racks WHERE warehouse_id = ? AND status = 'active' ORDER BY code")
    .all(warehouseId);

  const bins = [...binDetailsById.values()];
  const binsByRack = new Map();
  const floorBins = [];

  for (const b of bins) {
    if (b.rackId) {
      if (!binsByRack.has(b.rackId)) binsByRack.set(b.rackId, []);
      binsByRack.get(b.rackId).push(b);
    } else {
      floorBins.push(b);
    }
  }

  // Lọc / tô sáng theo yêu cầu A3 & Phần E
  const hasFilter = !!(filters.itemId || filters.lotId || filters.expiredOnly || filters.wrongConditionOnly);
  const highlightedBinIds = [];
  const highlightedRackSet = new Set();

  for (const b of bins) {
    let match = false;
    if (hasFilter) {
      match = true;
      if (filters.itemId) {
        const hasItem =
          b.stocks.some((s) => s.itemId === filters.itemId) || b.pogItems.some((p) => p.itemId === filters.itemId);
        if (!hasItem) match = false;
      }
      if (filters.lotId && match) {
        if (!b.stocks.some((s) => s.lotId === filters.lotId)) match = false;
      }
      if (filters.expiredOnly && match) {
        if (!b.hasExpiredLot) match = false;
      }
      if (filters.wrongConditionOnly && match) {
        if (!b.hasWrongCondition) match = false;
      }
    }
    b.highlighted = match;
    if (match) {
      highlightedBinIds.push(b.id);
      if (b.rackId) highlightedRackSet.add(b.rackId);
    }
  }

  const zones = [...zonesById.values()]
    .filter((z) => z.status === 'active')
    .map((z) => ({
      id: z.id,
      warehouseId: z.warehouse_id,
      code: z.code,
      name: z.name,
      type: z.type,
      typeLabel: ZONE_TYPES[z.type] ?? z.type,
      xCm: z.x_cm ?? null,
      yCm: z.y_cm ?? null,
      lengthCm: z.length_cm ?? null,
      widthCm: z.width_cm ?? null,
      displayColor: z.display_color || ZONE_TYPE_COLORS[z.type] || '#95de64',
      storageConditions: parseConditions(z.storage_conditions_json),
      designTempMax: z.design_temp_max ?? null,
      designHumidityMax: z.design_humidity_max ?? null,
    }));

  // H3: Kệ tô màu STRICTLY theo mức đầy (0% trống, < 40% còn trống, 40–79% đang dùng, >= 80% gần đầy).
  // Trạng thái đặc biệt (hết hạn, sai ĐK, khóa, chờ kiểm tra, cần bổ sung) trả về trong `alerts` để vẽ biểu tượng/viền riêng.
  const racks = rawRacks.map((r) => {
    const rBins = (binsByRack.get(r.id) ?? []).sort(
      (a, b) => (a.levelNo ?? 0) - (b.levelNo ?? 0) || (a.bayNo ?? 0) - (b.bayNo ?? 0) || a.code.localeCompare(b.code),
    );
    const totalSlots = r.levels * r.bays_per_level;
    const usedBins = rBins.filter((b) => b.stocks.length > 0).length;
    const fillPct = totalSlots > 0 ? Math.round((usedBins / totalSlots) * 100) : 0;

    let fillLevelStatus = 'empty';
    if (usedBins === 0) fillLevelStatus = 'empty';
    else if (fillPct >= 80) fillLevelStatus = 'nearly_full';
    else if (fillPct >= 40) fillLevelStatus = 'medium';
    else fillLevelStatus = 'low';

    const expiredCount = rBins.filter((b) => b.hasExpiredLot).length;
    const wrongConditionCount = rBins.filter((b) => b.hasWrongCondition).length;
    const quarantineCount = rBins.filter((b) => b.hasQuarantineLot).length;
    const lockedCount = rBins.filter((b) => b.status === 'locked').length;
    const openReplenishmentCount = rBins.reduce((s, b) => s + (b.openReplenishmentCount ?? 0), 0);

    const fp = rackFootprint(r);
    const zone = zonesById.get(r.zone_id);
    const parsedHeights = parseJsonArr(r.level_heights_json);
    const levelHeightCm = Math.round(r.height_cm / r.levels);
    const levelHeightsCm =
      parsedHeights.length === r.levels ? parsedHeights : Array.from({ length: r.levels }, () => levelHeightCm);
    const bayWidthCm = Math.round(r.length_cm / r.bays_per_level);

    return {
      id: r.id,
      warehouseId: r.warehouse_id,
      zoneId: r.zone_id,
      zoneCode: zone?.code ?? '',
      code: r.code,
      qrCode: `RCK:${whRow.code}/${r.code}`,
      xCm: r.x_cm,
      yCm: r.y_cm,
      lengthCm: r.length_cm,
      depthCm: r.depth_cm,
      footprintW: fp.w,
      footprintH: fp.h,
      orientation: r.orientation,
      heightCm: r.height_cm,
      levels: r.levels,
      baysPerLevel: r.bays_per_level,
      levelHeightCm,
      levelHeightsCm,
      bayWidthCm,
      totalSlots,
      usedBins,
      fillPct,
      displayStatus: fillLevelStatus,
      fillLevelStatus,
      statusColor: RACK_FILL_COLORS[fillLevelStatus]?.color ?? '#f5f5f5',
      statusBorder: RACK_FILL_COLORS[fillLevelStatus]?.border ?? '#bfbfbf',
      statusLabel: RACK_FILL_COLORS[fillLevelStatus]?.label ?? fillLevelStatus,
      alerts: {
        hasExpiredLot: expiredCount > 0,
        expiredCount,
        hasWrongCondition: wrongConditionCount > 0,
        wrongConditionCount,
        hasQuarantineLot: quarantineCount > 0,
        quarantineCount,
        hasLockedBin: lockedCount > 0,
        lockedCount,
        openReplenishmentCount,
        hasAnyAlert:
          expiredCount > 0 || wrongConditionCount > 0 || quarantineCount > 0 || lockedCount > 0 || openReplenishmentCount > 0,
      },
      highlighted: highlightedRackSet.has(r.id),
      bins: rBins,
    };
  });

  // Bảng chú giải mặt hàng xuất hiện trong kho (cho mặt đứng kệ Planogram A0.3 / G1)
  const itemLegendMap = new Map();
  for (const b of bins) {
    for (const s of b.stocks) {
      if (!itemLegendMap.has(s.itemId)) {
        itemLegendMap.set(s.itemId, {
          itemId: s.itemId,
          itemCode: s.itemCode,
          itemName: s.itemName,
          spec: s.spec,
          color: s.color,
          shape: s.shape,
          packTypeLabel: s.packTypeLabel,
          packQty: s.packQty,
          baseUnitCode: s.baseUnitCode,
        });
      }
    }
  }

  return {
    warehouse: {
      id: whRow.id,
      code: whRow.code,
      name: whRow.name,
      type: whRow.type,
      typeLabel: WAREHOUSE_TYPES[whRow.type] ?? whRow.type,
      displayColor: whRow.display_color || WAREHOUSE_TYPE_COLORS[whRow.type] || '#1677ff',
      lengthCm: whRow.length_cm ?? null,
      widthCm: whRow.width_cm ?? null,
      storageConditions: parseConditions(whRow.storage_conditions_json),
      designTempMax: whRow.design_temp_max ?? null,
      designHumidityMax: whRow.design_humidity_max ?? null,
      doors: parseJsonArr(whRow.doors_json),
      aisles: parseJsonArr(whRow.aisles_json),
    },
    zones,
    racks,
    floorBins,
    bins,
    highlightedBinIds,
    highlightedRackIds: [...highlightedRackSet],
    itemLegend: [...itemLegendMap.values()],
    rackFillLegend: Object.entries(RACK_FILL_COLORS).map(([key, v]) => ({ key, ...v })),
    binStatusLegend: Object.entries(BIN_STATUS_COLORS).map(([key, v]) => ({ key, ...v })),
  };
}

/** A0.4 / A3: Chi tiết một ô (kích thước, vị trí, sức chứa, tồn + lô + HSD, POG, QR). */
export function getBinDetail(binId, actor) {
  const row = db().prepare('SELECT id, warehouse_id FROM bins WHERE id = ?').get(binId);
  if (!row) throw notFound('Không tìm thấy ô.');
  assertWarehouseAccess(actor, row.warehouse_id);
  const { binDetailsById } = computeBinsSnapshot([row.warehouse_id]);
  const detail = binDetailsById.get(binId);
  if (!detail) throw notFound('Ô đã ngừng theo dõi hoặc không tồn tại.');
  return detail;
}

// =========================================================================
// A4 mới: Tự sinh sơ đồ → CHỈ xem trước & xuất tệp Excel đúng mẫu Phần C (KHÔNG ghi CSDL)
// =========================================================================

const pad2 = (n) => String(n).padStart(2, '0');

function computeGeneratedPlan(input) {
  const wh = db().prepare('SELECT * FROM warehouses WHERE id = ?').get(input.warehouseId);
  if (!wh || wh.status !== 'active') throw notFound('Không tìm thấy kho đang hoạt động.');
  const zone = db().prepare('SELECT * FROM zones WHERE id = ? AND warehouse_id = ?').get(input.zoneId, input.warehouseId);
  if (!zone || zone.status !== 'active') throw notFound('Không tìm thấy khu thuộc kho đã chọn.');

  const whLen = input.warehouseLengthCm ?? wh.length_cm;
  const whWid = input.warehouseWidthCm ?? wh.width_cm;
  if (!whLen || !whWid) {
    throw ruleViolation('BR-LY1_OUT_OF_BOUNDS', 'Cần nhập chiều dài và chiều rộng mặt bằng kho (cm).', [
      { field: 'warehouseLengthCm', message: 'Bắt buộc nhập kích thước mặt bằng kho.' },
    ]);
  }

  if (input.binWidthCm * input.baysPerLevel > input.rackLengthCm) {
    throw ruleViolation(
      'BR-LY1_OUT_OF_BOUNDS',
      `Chiều rộng ô (${input.binWidthCm} cm) × ${input.baysPerLevel} ngăn = ${input.binWidthCm * input.baysPerLevel} cm vượt chiều dài kệ (${input.rackLengthCm} cm).`,
      [{ field: 'binWidthCm', message: 'Tổng chiều rộng các ngăn vượt chiều dài kệ.' }],
    );
  }
  if (input.binDepthCm > input.rackDepthCm) {
    throw ruleViolation(
      'BR-LY1_OUT_OF_BOUNDS',
      `Chiều sâu ô (${input.binDepthCm} cm) vượt chiều sâu kệ (${input.rackDepthCm} cm).`,
      [{ field: 'binDepthCm', message: 'Chiều sâu ô vượt chiều sâu kệ.' }],
    );
  }
  if (input.binHeightCm * input.levels > input.rackHeightCm) {
    throw ruleViolation(
      'BR-LY1_OUT_OF_BOUNDS',
      `Chiều cao ô (${input.binHeightCm} cm) × ${input.levels} tầng = ${input.binHeightCm * input.levels} cm vượt chiều cao kệ (${input.rackHeightCm} cm).`,
      [{ field: 'binHeightCm', message: 'Tổng chiều cao các tầng vượt chiều cao kệ.' }],
    );
  }

  const newWhBounds = { x: 0, y: 0, w: whLen, h: whWid };
  const zRect = zoneFootprint(zone) ?? newWhBounds;
  if (!rectInside(zRect, newWhBounds)) {
    throw ruleViolation(
      'BR-LY4_SHRINK_VIOLATION',
      `Khu "${zone.code}" nằm ngoài kích thước mặt bằng kho (${whLen}×${whWid} cm).`,
      [{ field: 'warehouseLengthCm', message: `Khu "${zone.code}" vượt kích thước kho.` }],
    );
  }

  // Dành 1 dòng đầu khu (50 cm) cho thanh nhãn `KHU:` trên sheet Mặt bằng Excel để không bao giờ đè ô gộp
  const bannerOffsetY = zRect.h > CELL_CM * 2 ? CELL_CM : 0;
  const usableH = zRect.h - bannerOffsetY;

  const fpW = input.orientation === 'vertical' ? input.rackDepthCm : input.rackLengthCm;
  const fpH = input.orientation === 'vertical' ? input.rackLengthCm : input.rackDepthCm;
  const aisle = input.aisleWidthCm;

  const cols = Math.floor((zRect.w + aisle) / (fpW + aisle));
  const rows = Math.floor((usableH + aisle) / (fpH + aisle));
  if (cols < 1 || rows < 1) {
    throw ruleViolation(
      'BR-LY1_OUT_OF_BOUNDS',
      `Khu "${zone.code}" (${zRect.w}×${zRect.h} cm) không đủ chỗ xếp dù chỉ 1 kệ kích thước ${fpW}×${fpH} cm.`,
      [{ field: 'rackLengthCm', message: 'Không xếp vừa kệ nào vào khu đã chọn.' }],
    );
  }

  // Kiểm tra POG (nếu truyền pogItemIds) thỏa điều kiện bảo quản (Phần E) & quy cách đóng gói (G1)
  const pogItems = [];
  if (input.pogItemIds?.length) {
    for (const iid of input.pogItemIds) {
      const it = db().prepare('SELECT * FROM items WHERE id = ?').get(iid);
      if (!it) throw ruleViolation('INVALID_REF', `Không tìm thấy vật tư #${iid}.`);
      const cond = evaluateStorageCondition(it, zone, wh);
      if (!cond.ok) {
        throw ruleViolation(
          'BR-ST1_STORAGE_CONDITION',
          `Khu "${zone.code}" không đáp ứng điều kiện bảo quản cho "${it.code}": thiếu ${cond.missing.join('; ')}.`,
          [{ field: 'pogItemIds', message: `Vật tư "${it.code}" thiếu điều kiện bảo quản.` }],
        );
      }
      if (!hasPackagingSpec(it)) {
        throw ruleViolation(
          'BR-PG0_PACKAGING_REQUIRED',
          `Vật tư "${it.code}" chưa khai báo đủ quy cách đóng gói, không thể gán POG.`,
          [{ field: 'pogItemIds', message: `Vật tư "${it.code}" thiếu quy cách đóng gói.` }],
        );
      }
      pogItems.push(it);
    }
  }

  const generatedRacks = [];
  const generatedBins = [];
  const generatedAisles = [];
  const generatedPogs = [];
  let rackSeq = 0;
  const lvHeight = Math.floor(input.rackHeightCm / input.levels);
  const levelHeightsCm = Array.from({ length: input.levels }, () => lvHeight);

  for (let r = 0; r < rows; r++) {
    const ry = zRect.y + bannerOffsetY + r * (fpH + aisle);
    if (r > 0) {
      generatedAisles.push({
        code: `${zone.code}-LD-${pad2(r)}`,
        kind: 'sub',
        xCm: zRect.x,
        yCm: ry - aisle,
        lengthCm: zRect.w,
        widthCm: aisle,
      });
    }
    for (let c = 0; c < cols; c++) {
      rackSeq += 1;
      const rx = zRect.x + c * (fpW + aisle);
      const rackCode = `${zone.code}-${pad2(rackSeq)}`;
      generatedRacks.push({
        code: rackCode,
        zoneCode: zone.code,
        xCm: rx,
        yCm: ry,
        lengthCm: input.rackLengthCm,
        depthCm: input.rackDepthCm,
        footprintW: fpW,
        footprintH: fpH,
        orientation: input.orientation,
        heightCm: input.rackHeightCm,
        levels: input.levels,
        baysPerLevel: input.baysPerLevel,
        levelHeightsCm,
        binWidthCm: input.binWidthCm,
        binDepthCm: input.binDepthCm,
        binHeightCm: input.binHeightCm,
        capacity: input.capacity,
        capacityUnit: input.capacityUnit,
        allowMixedItems: input.allowMixedItems,
        allowMixedLots: input.allowMixedLots,
      });

      for (let lv = 1; lv <= input.levels; lv++) {
        for (let bay = 1; bay <= input.baysPerLevel; bay++) {
          const binCode = `${zone.code}-${pad2(rackSeq)}-${pad2(lv)}-${pad2(bay)}`;
          generatedBins.push({
            code: binCode,
            rackCode,
            levelNo: lv,
            bayNo: bay,
            widthCm: input.binWidthCm,
            depthCm: input.binDepthCm,
            heightCm: input.binHeightCm,
          });
          for (const it of pogItems) {
            const sug = calcSuggestedMaxPacks(
              { width_cm: input.binWidthCm, depth_cm: input.binDepthCm, height_cm: input.binHeightCm },
              it,
            );
            generatedPogs.push({
              binCode,
              itemCode: it.code,
              priority: 1,
              maxPacks: sug ?? '',
              minPacks: sug ? Math.max(1, Math.floor(sug * 0.25)) : '',
            });
          }
        }
      }
    }
  }

  return {
    warehouse: { id: wh.id, code: wh.code, name: wh.name, lengthCm: whLen, widthCm: whWid },
    zone: { id: zone.id, code: zone.code, name: zone.name, type: zone.type, xCm: zRect.x, yCm: zRect.y, lengthCm: zRect.w, widthCm: zRect.h, displayColor: zone.display_color },
    rackCount: generatedRacks.length,
    binCount: generatedBins.length,
    racks: generatedRacks,
    bins: generatedBins,
    aisles: generatedAisles,
    pogs: generatedPogs,
    doors: parseJsonArr(wh.doors_json),
  };
}

/** A4 mới: Xem trước tự sinh sơ đồ – không ghi gì vào CSDL. */
export function previewGenerateLayout(input, actor) {
  assertWarehouseAccess(actor, input.warehouseId);
  const plan = computeGeneratedPlan(input);
  return {
    warehouse: plan.warehouse,
    zone: plan.zone,
    rackCount: plan.rackCount,
    binCount: plan.binCount,
    racks: plan.racks,
    aisles: plan.aisles,
    sampleBinCodes: plan.bins.slice(0, 12).map((b) => b.code),
    note: 'Tự sinh chỉ xuất ra tệp Excel đúng mẫu để chỉnh sửa rồi tải lên (không ghi thẳng vào CSDL).',
  };
}

/** A4 mới: Xuất tệp Excel đúng mẫu Phần C từ cấu hình tự sinh – TUYỆT ĐỐI không ghi vào CSDL. */
export async function exportGeneratedLayoutExcel(input, actor) {
  assertWarehouseAccess(actor, input.warehouseId);
  const plan = computeGeneratedPlan(input);

  // Giữ lại các khu/kệ hiện có của kho ở các khu KHÁC để tệp Excel không vô tình xóa khu khác
  const otherZones = db()
    .prepare("SELECT * FROM zones WHERE warehouse_id = ? AND id <> ? AND status = 'active' ORDER BY code")
    .all(input.warehouseId, input.zoneId)
    .map((z) => ({
      code: z.code,
      name: z.name,
      type: z.type,
      xCm: z.x_cm,
      yCm: z.y_cm,
      lengthCm: z.length_cm,
      widthCm: z.width_cm,
      displayColor: z.display_color,
    }));

  const otherRacks = db()
    .prepare(
      `SELECT r.*, z.code AS zone_code
       FROM racks r JOIN zones z ON z.id = r.zone_id
       WHERE r.warehouse_id = ? AND r.zone_id <> ? AND r.status = 'active' ORDER BY r.code`,
    )
    .all(input.warehouseId, input.zoneId)
    .map((r) => ({
      code: r.code,
      zoneCode: r.zone_code,
      xCm: r.x_cm,
      yCm: r.y_cm,
      lengthCm: r.length_cm,
      depthCm: r.depth_cm,
      orientation: r.orientation,
      heightCm: r.height_cm,
      levels: r.levels,
      baysPerLevel: r.bays_per_level,
      levelHeightsCm: parseJsonArr(r.level_heights_json),
    }));

  const otherFloorBins = db()
    .prepare(
      `SELECT b.*, z.code AS zone_code
       FROM bins b JOIN zones z ON z.id = b.zone_id
       WHERE b.warehouse_id = ? AND b.zone_id <> ? AND b.rack_id IS NULL AND b.status <> 'inactive'
       ORDER BY b.code`,
    )
    .all(input.warehouseId, input.zoneId)
    .map((fb) => ({
      code: fb.code,
      zoneCode: fb.zone_code,
      xCm: fb.x_cm,
      yCm: fb.y_cm,
      widthCm: fb.width_cm,
      depthCm: fb.depth_cm,
      heightCm: fb.height_cm,
      capacity: fb.capacity_milli ? fromMilli(fb.capacity_milli) : null,
      capacityUnit: fb.capacity_unit ?? null,
      allowMixedItems: !!fb.allow_mixed_items,
      allowMixedLots: !!fb.allow_mixed_lots,
    }));

  const buffer = await buildLayoutWorkbookBuffer({
    warehouse: plan.warehouse,
    zones: [plan.zone, ...otherZones],
    racks: [...plan.racks, ...otherRacks],
    floorBins: otherFloorBins,
    aisles: plan.aisles,
    doors: plan.doors,
    pogs: plan.pogs,
  });

  return {
    fileName: `tu-sinh-so-do-${plan.warehouse.code}-${plan.zone.code}.xlsx`,
    buffer,
  };
}

// =========================================================================
// A5: Danh sách in phục vụ kiểm kê (từ sơ đồ hoặc từ phiếu kiểm kê đã chụp tồn)
// =========================================================================

export function buildStocktakeSheetData({ warehouseId, zoneId, rackId, stocktakeId, includeBookQty = false }, actor, ip, format = 'json') {
  if (includeBookQty && !hasPermission(actor, 'STOCKTAKE', 'approve')) {
    throw forbidden('Chỉ người có quyền Duyệt kiểm kê mới được chọn in kèm số lượng sổ sách.');
  }

  const company = db().prepare('SELECT * FROM company_info WHERE id = 1').get() ?? {
    name: 'DOANH NGHIỆP',
    address: '',
    tax_code: '',
  };

  let header = {};
  let rows = [];
  let scopeAudit = {};

  if (stocktakeId) {
    const st = db()
      .prepare(
        `SELECT s.*, w.code AS warehouse_code, w.name AS warehouse_name
         FROM stocktakes s JOIN warehouses w ON w.id = s.warehouse_id WHERE s.id = ?`,
      )
      .get(stocktakeId);
    if (!st) throw notFound('Không tìm thấy phiếu kiểm kê.');
    assertWarehouseAccess(actor, st.warehouse_id);
    if (!st.snapshot_at) {
      throw ruleViolation('STOCKTAKE_NOT_SNAPSHOTTED', 'Phiếu kiểm kê chưa chụp tồn sổ sách, chưa thể in danh sách kiểm kê.');
    }

    const lines = db()
      .prepare(
        `SELECT l.*, b.code AS bin_code, b.level_no, b.bay_no,
                z.code AS zone_code, z.name AS zone_name,
                rk.code AS rack_code,
                i.code AS item_code, i.name AS item_name, i.pack_type, i.pack_qty_milli, u.code AS base_unit_code,
                lt.lot_no, lt.exp_date
         FROM stocktake_lines l
         JOIN bins b ON b.id = l.bin_id
         JOIN zones z ON z.id = b.zone_id
         LEFT JOIN racks rk ON rk.id = b.rack_id
         JOIN items i ON i.id = l.item_id
         JOIN units u ON u.id = i.base_unit_id
         LEFT JOIN lots lt ON lt.id = l.lot_id
         WHERE l.stocktake_id = ?
         ORDER BY z.code ASC, COALESCE(rk.code, 'ZZZZ') ASC, COALESCE(b.level_no, 0) ASC, COALESCE(b.bay_no, 0) ASC, b.code ASC, i.code ASC, lt.lot_no ASC`,
      )
      .all(stocktakeId);

    header = {
      source: 'stocktake',
      stocktakeId: st.id,
      docNo: st.doc_no,
      docQr: `DOC:${st.doc_no}`,
      postingDate: st.posting_date,
      warehouseId: st.warehouse_id,
      warehouseCode: st.warehouse_code,
      warehouseName: st.warehouse_name,
      scopeLabel: `Phiếu kiểm kê ${st.doc_no} (ngày chốt ${st.posting_date})`,
      includeBookQty: !!includeBookQty,
      bookQtyNotice: includeBookQty ? 'Có SL sổ sách' : 'Đếm mù (không in SL sổ sách)',
    };
    rows = lines.map((l, idx) => ({
      stt: idx + 1,
      zoneCode: l.zone_code,
      rackCode: l.rack_code ?? '',
      levelNo: l.level_no ?? null,
      bayNo: l.bay_no ?? null,
      binId: l.bin_id,
      binCode: l.bin_code,
      binQr: `LOC:${st.warehouse_code}/${l.bin_code}`,
      itemCode: l.item_code,
      itemName: l.item_name,
      lotNo: l.lot_no ?? '',
      expDate: l.exp_date ?? '',
      unitCode: l.base_unit_code,
      packQty: fromMilli(l.pack_qty_milli),
      ...(includeBookQty ? { bookQty: fromMilli(l.book_qty_milli) } : {}),
      countedQty: null,
      note: '',
    }));
    scopeAudit = { source: 'stocktake', stocktakeId, docNo: st.doc_no, warehouseId: st.warehouse_id };
  } else {
    if (!warehouseId) {
      throw ruleViolation('INVALID_SCOPE', 'Cần chọn kho hoặc phiếu kiểm kê để lập danh sách kiểm kê.');
    }
    assertWarehouseAccess(actor, warehouseId);
    const wh = db().prepare('SELECT id, code, name FROM warehouses WHERE id = ?').get(warehouseId);
    if (!wh) throw notFound('Không tìm thấy kho.');

    const where = ['b.warehouse_id = ?', "b.status <> 'inactive'"];
    const params = [warehouseId];
    const scopeParts = [`Kho ${wh.code} – ${wh.name}`];

    if (zoneId) {
      const z = db().prepare('SELECT id, code, name FROM zones WHERE id = ? AND warehouse_id = ?').get(zoneId, warehouseId);
      if (!z) throw notFound('Không tìm thấy khu thuộc kho đã chọn.');
      where.push('b.zone_id = ?');
      params.push(zoneId);
      scopeParts.push(`Khu ${z.code}`);
    }
    if (rackId) {
      const rk = db().prepare('SELECT id, code FROM racks WHERE id = ? AND warehouse_id = ?').get(rackId, warehouseId);
      if (!rk) throw notFound('Không tìm thấy kệ thuộc kho đã chọn.');
      where.push('b.rack_id = ?');
      params.push(rackId);
      scopeParts.push(`Kệ ${rk.code}`);
    }

    const binRows = db()
      .prepare(
        `SELECT b.id AS bin_id, b.code AS bin_code, b.level_no, b.bay_no,
                z.code AS zone_code, rk.code AS rack_code,
                sb.item_id, sb.lot_id, sb.qty_milli,
                i.code AS item_code, i.name AS item_name, i.pack_qty_milli, u.code AS base_unit_code,
                lt.lot_no, lt.exp_date
         FROM bins b
         JOIN zones z ON z.id = b.zone_id
         LEFT JOIN racks rk ON rk.id = b.rack_id
         LEFT JOIN stock_balances sb ON sb.bin_id = b.id AND sb.qty_milli > 0
         LEFT JOIN items i ON i.id = sb.item_id
         LEFT JOIN units u ON u.id = i.base_unit_id
         LEFT JOIN lots lt ON lt.id = sb.lot_id
         WHERE ${where.join(' AND ')}
         ORDER BY z.code ASC, COALESCE(rk.code, 'ZZZZ') ASC, COALESCE(b.level_no, 0) ASC, COALESCE(b.bay_no, 0) ASC, b.code ASC, COALESCE(i.code, '') ASC, COALESCE(lt.lot_no, '') ASC`,
      )
      .all(...params);

    header = {
      source: 'layout',
      stocktakeId: null,
      docNo: null,
      docQr: null,
      postingDate: todayStr(),
      warehouseId: wh.id,
      warehouseCode: wh.code,
      warehouseName: wh.name,
      scopeLabel: scopeParts.join(' · '),
      includeBookQty: !!includeBookQty,
      bookQtyNotice: includeBookQty ? 'Có SL sổ sách' : 'Đếm mù (không in SL sổ sách)',
    };
    rows = binRows.map((r, idx) => ({
      stt: idx + 1,
      zoneCode: r.zone_code,
      rackCode: r.rack_code ?? '',
      levelNo: r.level_no ?? null,
      bayNo: r.bay_no ?? null,
      binId: r.bin_id,
      binCode: r.bin_code,
      binQr: `LOC:${wh.code}/${r.bin_code}`,
      itemCode: r.item_code ?? '',
      itemName: r.item_name ?? '(Ô trống)',
      lotNo: r.lot_no ?? '',
      expDate: r.exp_date ?? '',
      unitCode: r.base_unit_code ?? '',
      packQty: fromMilli(r.pack_qty_milli),
      ...(includeBookQty ? { bookQty: r.qty_milli ? fromMilli(r.qty_milli) : 0 } : {}),
      countedQty: null,
      note: '',
    }));
    scopeAudit = { source: 'layout', warehouseId, zoneId: zoneId ?? null, rackId: rackId ?? null };
  }

  writeAudit({
    userId: actor.id,
    action: 'STOCKTAKE_SHEET_PRINT',
    entity: stocktakeId ? 'stocktakes' : 'warehouses',
    entityId: stocktakeId ?? warehouseId,
    after: {
      ...scopeAudit,
      includeBookQty: !!includeBookQty,
      format,
      rowCount: rows.length,
    },
    ip,
  });

  return {
    company: { name: company.name, address: company.address, taxCode: company.tax_code },
    printedAt: new Date().toISOString(),
    printedBy: actor.fullName ?? actor.username,
    header,
    rows,
  };
}
