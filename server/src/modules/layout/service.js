import { getDb } from '../../db/connection.js';
import { forbidden, notFound, ruleViolation } from '../../core/errors/index.js';
import { writeAudit } from '../../core/audit.js';
import { fromMilli, toMilli } from '../../core/qty.js';
import { allowedWarehouseIds, assertWarehouseAccess } from '../../core/warehouseScope.js';
import { hasPermission } from '../../core/permissions/index.js';
import { binHasStock, binHasTransactions } from '../../core/usage.js';
import {
  BIN_STATUS_COLORS,
  WAREHOUSE_TYPE_COLORS,
  ZONE_TYPE_COLORS,
  assertBinMeetsItemStorage,
  evaluateStorageCondition,
  parseConditions,
} from '../../core/storageConditions.js';
import { rackFootprint, rectInside, warehouseBounds, zoneFootprint } from '../../core/layoutGeometry.js';
import { WAREHOUSE_TYPES, ZONE_TYPES } from '../catalog/schema.js';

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

/** Tính hình dạng (bao = bo tròn, thùng = vuông) và số khối cho planogram A0.3. */
function computePlanogramBlocks(item, qtyBase, altUnits) {
  const specLower = `${item.spec ?? ''} ${item.baseUnitCode ?? ''}`.toLowerCase();
  const bagAlt = (altUnits ?? []).find((a) => /bao|tui|túi|bag/i.test(`${a.unitCode} ${a.unitName}`));
  const boxAlt = (altUnits ?? []).find((a) => /thung|thùng|hop|hộp|carton|box|pallet|plt/i.test(`${a.unitCode} ${a.unitName}`));

  let displayUnitCode = item.baseUnitCode;
  let displayQty = qtyBase;
  let shape = 'box';

  if (bagAlt && bagAlt.ratio > 0) {
    displayUnitCode = bagAlt.unitCode;
    displayQty = Number((qtyBase / bagAlt.ratio).toFixed(2));
    shape = 'bag';
  } else if (boxAlt && boxAlt.ratio > 0) {
    displayUnitCode = boxAlt.unitCode;
    displayQty = Number((qtyBase / boxAlt.ratio).toFixed(2));
    shape = 'box';
  } else if (/bao|tui|túi|bag/i.test(specLower)) {
    shape = 'bag';
  }

  const blockCount = Math.max(1, Math.min(20, Math.round(displayQty)));
  return { shape, displayUnitCode, displayQty, blockCount };
}

/** Tải thông tin trạng thái cảm biến gần nhất theo khu (Phần F). */
function loadZoneSensorStatusMap(warehouseIds = null) {
  const result = new Map();
  const hasDevices = !!db().prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sensor_devices'").get();
  if (!hasDevices) return result;

  const where = ["status = 'active'"];
  const params = [];
  if (warehouseIds !== null) {
    if (!warehouseIds.length) return result;
    where.push(`warehouse_id IN (${warehouseIds.map(() => '?').join(',')})`);
    params.push(...warehouseIds);
  }
  const devices = db().prepare(`SELECT * FROM sensor_devices WHERE ${where.join(' AND ')}`).all(...params);
  const nowMs = Date.now();

  const latestReadingStmt = db().prepare(
    `SELECT * FROM sensor_readings WHERE zone_id = ? AND is_anomaly = 0 ORDER BY measured_at DESC, id DESC LIMIT 1`,
  );
  const openTasksStmt = db().prepare(
    `SELECT COUNT(*) FROM manual_reading_tasks WHERE zone_id = ? AND status = 'open'`,
  );

  for (const dev of devices) {
    const cur = result.get(dev.zone_id) ?? {
      deviceCount: 0,
      signalLost: false,
      thresholdAlert: false,
      openManualTasks: 0,
      latestReading: null,
    };
    cur.deviceCount += 1;

    // Kiểm tra mất tín hiệu: quá 3 chu kỳ gửi liên tiếp HOẶC quá 15 phút (mốc nào đến trước)
    const timeoutMinutes = Math.min(dev.interval_minutes * 3, 15);
    const refTime = dev.last_reading_at ?? dev.created_at;
    const elapsedMin = refTime ? (nowMs - new Date(refTime).getTime()) / 60000 : Infinity;
    if (dev.signal_lost_since || elapsedMin > timeoutMinutes) {
      cur.signalLost = true;
    }

    if (!cur.latestReading) {
      const lr = latestReadingStmt.get(dev.zone_id);
      if (lr) {
        cur.latestReading = {
          id: lr.id,
          source: lr.source,
          measuredAt: lr.measured_at,
          temperature: lr.temperature,
          humidity: lr.humidity,
          isTempAlert: !!lr.is_temp_alert,
          isHumidityAlert: !!lr.is_humidity_alert,
        };
        if (lr.is_temp_alert || lr.is_humidity_alert) cur.thresholdAlert = true;
      }
      cur.openManualTasks = openTasksStmt.pluck().get(dev.zone_id) ?? 0;
    }

    result.set(dev.zone_id, cur);
  }
  return result;
}

/** Tính trạng thái & tồn chi tiết cho tất cả các ô trong tập kho cho trước. */
function computeBinsSnapshot(warehouseIds) {
  if (warehouseIds !== null && warehouseIds.length === 0) {
    return { binDetailsById: new Map(), warehousesById: new Map(), zonesById: new Map() };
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
              i.code AS item_code, i.name AS item_name, i.spec, i.storage_conditions_json, i.max_temp, i.max_humidity,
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
      `SELECT a.bin_id, a.item_id, a.priority, i.code AS item_code, i.name AS item_name
       FROM item_bin_assignments a
       JOIN items i ON i.id = a.item_id
       JOIN bins b ON b.id = a.bin_id
       ${warehouseIds !== null ? `WHERE b.warehouse_id IN (${warehouseIds.map(() => '?').join(',')})` : ''}
       ORDER BY a.priority ASC, i.code ASC`,
    )
    .all(...whParams);
  for (const p of pogRows) {
    if (!pogsByBin.has(p.bin_id)) pogsByBin.set(p.bin_id, []);
    pogsByBin.get(p.bin_id).push({ itemId: p.item_id, itemCode: p.item_code, itemName: p.item_name, priority: p.priority });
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

    const mappedStocks = binStocks.map((s) => {
      totalQtyMilli += s.qty_milli;
      const isExpired = !!(s.lot_id && (s.lot_status === 'expired' || (s.exp_date && s.exp_date < td)));
      const isQuarantine = !!(s.lot_id && s.lot_status === 'quarantine');
      const condRes = evaluateStorageCondition(s, z, wh);
      if (isExpired) hasExpiredLot = true;
      if (isQuarantine) hasQuarantineLot = true;
      if (!condRes.ok) hasWrongCondition = true;

      const qtyBase = fromMilli(s.qty_milli);
      const visual = computePlanogramBlocks(
        { spec: s.spec, baseUnitCode: s.base_unit_code },
        qtyBase,
        altUnitsByItem.get(s.item_id),
      );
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

    // Sức chứa & % đầy (chỉ với ô đo được sức chứa – A2)
    let load = null;
    let fillPct = null;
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
        fillPct = Math.round((sum / cap) * 100);
      }
    }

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
      totalQty: fromMilli(totalQtyMilli),
      hasExpiredLot,
      hasQuarantineLot,
      hasWrongCondition,
      stocks: mappedStocks,
      pogItems: pogs,
      qrCode: `LOC:${b.warehouse_code}/${b.code}`,
    });
  }

  return { binDetailsById, warehousesById, zonesById };
}

const STATUS_SEVERITY = {
  expired_lot: 6,
  wrong_condition: 5,
  quarantine_lot: 4,
  nearly_full: 3,
  locked: 2,
  in_use: 1,
  empty: 0,
};

/**
 * A0.1 & A2: Trang đầu – Sơ đồ tổng quan các kho trong nhà máy (chỉ kho được phân quyền).
 */
export function getFactoryOverview(actor) {
  const allowed = allowedWarehouseIds(actor);
  const { binDetailsById, warehousesById, zonesById } = computeBinsSnapshot(allowed);
  const sensorByZone = loadZoneSensorStatusMap(allowed);

  const binsByWh = new Map();
  for (const bd of binDetailsById.values()) {
    if (!binsByWh.has(bd.warehouseId)) binsByWh.set(bd.warehouseId, []);
    binsByWh.get(bd.warehouseId).push(bd);
  }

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
      const usagePct = totalBins > 0 ? Math.round((inUseBins / totalBins) * 100) : 0;

      const whZones = [...zonesById.values()].filter((z) => z.warehouse_id === w.id && z.status === 'active');
      let signalLostZones = 0;
      let sensorAlertZones = 0;
      for (const z of whZones) {
        const s = sensorByZone.get(z.id);
        if (s?.signalLost) signalLostZones += 1;
        if (s?.thresholdAlert) sensorAlertZones += 1;
      }

      const notes = [];
      if (usagePct >= 80 && totalBins > 0) notes.push(`Gần đầy (${usagePct}%)`);
      if (quarantineLotBins > 0) notes.push(`${quarantineLotBins} ô chờ kiểm tra`);
      if (expiredLotBins > 0) notes.push(`${expiredLotBins} ô hết hạn`);
      if (wrongConditionBins > 0) notes.push(`${wrongConditionBins} ô sai ĐK bảo quản`);
      if (signalLostZones > 0) notes.push(`${signalLostZones} khu mất tín hiệu CB`);
      if (sensorAlertZones > 0) notes.push(`${sensorAlertZones} khu vượt ngưỡng T/H`);

      return {
        id: w.id,
        code: w.code,
        name: w.name,
        type: w.type,
        typeLabel: WAREHOUSE_TYPES[w.type] ?? w.type,
        displayColor: w.display_color || WAREHOUSE_TYPE_COLORS[w.type] || '#1677ff',
        lengthCm: w.length_cm ?? null,
        widthCm: w.width_cm ?? null,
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
        signalLostZones,
        sensorAlertZones,
        usagePct,
        notes,
      };
    });

  // Tổng hợp chú giải theo loại kho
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
    gateLabel: 'CỔNG NHẬP – XUẤT',
    warehouses,
    warehouseTypeLegend,
    binStatusLegend: Object.entries(BIN_STATUS_COLORS).map(([key, v]) => ({ key, ...v })),
  };
}

/**
 * A0.2, A0.3, A3: Mặt bằng kho (đúng tỷ lệ cm) → Kệ → Mặt đứng kệ (Planogram) → Ô.
 */
export function getWarehouseFloorPlan(warehouseId, filters = {}, actor) {
  assertWarehouseAccess(actor, warehouseId);
  const whRow = db().prepare('SELECT * FROM warehouses WHERE id = ?').get(warehouseId);
  if (!whRow) throw notFound('Không tìm thấy kho.');

  const { binDetailsById, zonesById } = computeBinsSnapshot([warehouseId]);
  const sensorByZone = loadZoneSensorStatusMap([warehouseId]);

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
    .map((z) => {
      const sensor = sensorByZone.get(z.id) ?? null;
      return {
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
        sensorStatus: sensor,
      };
    });

  const racks = rawRacks.map((r) => {
    const rBins = (binsByRack.get(r.id) ?? []).sort(
      (a, b) => (a.levelNo ?? 0) - (b.levelNo ?? 0) || (a.bayNo ?? 0) - (b.bayNo ?? 0) || a.code.localeCompare(b.code),
    );
    const totalSlots = r.levels * r.bays_per_level;
    const usedBins = rBins.filter((b) => b.stocks.length > 0).length;
    const fillPct = totalSlots > 0 ? Math.round((usedBins / totalSlots) * 100) : 0;

    let worstStatus = fillPct >= 80 ? 'nearly_full' : usedBins > 0 ? 'in_use' : 'empty';
    for (const b of rBins) {
      if ((STATUS_SEVERITY[b.displayStatus] ?? 0) > (STATUS_SEVERITY[worstStatus] ?? 0)) {
        worstStatus = b.displayStatus;
      }
    }
    const fp = rackFootprint(r);
    const zone = zonesById.get(r.zone_id);
    const levelHeightCm = Math.round(r.height_cm / r.levels);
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
      bayWidthCm,
      totalSlots,
      usedBins,
      fillPct,
      displayStatus: worstStatus,
      statusColor: BIN_STATUS_COLORS[worstStatus]?.color ?? '#f0f0f0',
      statusBorder: BIN_STATUS_COLORS[worstStatus]?.border ?? '#bfbfbf',
      highlighted: highlightedRackSet.has(r.id),
      bins: rBins,
    };
  });

  // Bảng chú giải mặt hàng xuất hiện trong kho (cho mặt đứng kệ Planogram A0.3)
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
// A4: Sinh sơ đồ POG layout (Xem trước & Xác nhận trong 1 transaction)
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

  // Kiểm tra ô nằm vừa trong kệ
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

  // Kiểm tra nếu thu nhỏ kho thì các khu khác không bị nằm ra ngoài
  const newWhBounds = { x: 0, y: 0, w: whLen, h: whWid };
  const otherZones = db()
    .prepare("SELECT * FROM zones WHERE warehouse_id = ? AND id <> ? AND status = 'active'")
    .all(input.warehouseId, input.zoneId);
  for (const oz of otherZones) {
    const oRect = zoneFootprint(oz);
    if (oRect && !rectInside(oRect, newWhBounds)) {
      throw ruleViolation(
        'BR-LY4_SHRINK_VIOLATION',
        `Không thể thu nhỏ kho xuống ${whLen}×${whWid} cm vì khu "${oz.code}" sẽ nằm ngoài mặt bằng kho.`,
        [{ field: 'warehouseLengthCm', message: `Khu "${oz.code}" nằm ngoài kích thước mới.` }],
      );
    }
  }

  // Khu vực xếp kệ: dùng tọa độ khu nếu đã có, nếu chưa thì dùng toàn bộ mặt bằng kho
  const zRect = zoneFootprint(zone) ?? newWhBounds;
  if (!rectInside(zRect, newWhBounds)) {
    throw ruleViolation(
      'BR-LY4_SHRINK_VIOLATION',
      `Khu "${zone.code}" nằm ngoài kích thước mặt bằng kho (${whLen}×${whWid} cm).`,
      [{ field: 'warehouseLengthCm', message: `Khu "${zone.code}" vượt kích thước kho mới.` }],
    );
  }

  // Tính số kệ xếp vừa trên mặt bằng khu với bề rộng lối đi `aisleWidthCm`
  const fpW = input.orientation === 'vertical' ? input.rackDepthCm : input.rackLengthCm;
  const fpH = input.orientation === 'vertical' ? input.rackLengthCm : input.rackDepthCm;
  const aisle = input.aisleWidthCm;

  const cols = Math.floor((zRect.w + aisle) / (fpW + aisle));
  const rows = Math.floor((zRect.h + aisle) / (fpH + aisle));
  if (cols < 1 || rows < 1) {
    throw ruleViolation(
      'BR-LY1_OUT_OF_BOUNDS',
      `Khu "${zone.code}" (${zRect.w}×${zRect.h} cm) không đủ chỗ xếp dù chỉ 1 kệ kích thước ${fpW}×${fpH} cm.`,
      [{ field: 'rackLengthCm', message: 'Không xếp vừa kệ nào vào khu đã chọn.' }],
    );
  }

  // Kiểm tra POG (nếu truyền pogItemIds) có thỏa điều kiện bảo quản của khu không (Phần E)
  const pogViolations = [];
  if (input.pogItemIds?.length) {
    for (const iid of input.pogItemIds) {
      const it = db()
        .prepare('SELECT id, code, name, storage_conditions_json, max_temp, max_humidity FROM items WHERE id = ?')
        .get(iid);
      if (!it) throw ruleViolation('INVALID_REF', `Không tìm thấy vật tư #${iid}.`);
      const cond = evaluateStorageCondition(it, zone, wh);
      if (!cond.ok) {
        pogViolations.push(`Vật tư "${it.code}": thiếu ${cond.missing.join('; ')}`);
      }
    }
  }
  if (pogViolations.length) {
    throw ruleViolation(
      'BR-ST1_STORAGE_CONDITION',
      `Khu "${zone.code}" không đáp ứng điều kiện bảo quản cho POG đã chọn: ${pogViolations.join(' | ')}.`,
      pogViolations.map((m) => ({ field: 'pogItemIds', message: m })),
    );
  }

  const generatedRacks = [];
  const generatedBins = [];
  const generatedAisles = [];
  let rackSeq = 0;

  for (let r = 0; r < rows; r++) {
    const ry = zRect.y + r * (fpH + aisle);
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
      const rackObj = {
        code: rackCode,
        zoneId: zone.id,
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
      };
      generatedRacks.push(rackObj);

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
        }
      }
    }
  }

  // Kiểm tra trùng mã ô với các ô đang hoạt động thuộc KHU KHÁC trong cùng kho
  const newCodeSet = new Set(generatedBins.map((b) => b.code.toLowerCase()));
  const otherZoneBins = db()
    .prepare("SELECT code FROM bins WHERE warehouse_id = ? AND zone_id <> ? AND status <> 'inactive'")
    .all(input.warehouseId, input.zoneId);
  const conflictingOtherZone = otherZoneBins.filter((b) => newCodeSet.has(b.code.toLowerCase()));
  if (conflictingOtherZone.length) {
    throw ruleViolation(
      'DUPLICATE_CODE',
      `Mã ô sinh ra bị trùng với ô đã có ở khu khác: ${conflictingOtherZone.map((x) => x.code).join(', ')}.`,
    );
  }

  // Phân loại ô cũ trong khu này
  const existingZoneBins = db()
    .prepare('SELECT id, code, status, rack_id FROM bins WHERE warehouse_id = ? AND zone_id = ?')
    .all(input.warehouseId, input.zoneId);
  const existingByLower = new Map(existingZoneBins.map((b) => [b.code.toLowerCase(), b]));

  const binsToCreate = [];
  const binsToReuse = [];
  for (const gb of generatedBins) {
    const ex = existingByLower.get(gb.code.toLowerCase());
    if (ex) binsToReuse.push({ ...gb, existingId: ex.id, previousStatus: ex.status });
    else binsToCreate.push(gb);
  }

  const binsToDeactivate = [];
  const blockingBins = [];
  for (const eb of existingZoneBins) {
    if (eb.status === 'inactive') continue;
    if (newCodeSet.has(eb.code.toLowerCase())) continue;
    const hasStock = binHasStock(eb.id);
    const hasTx = binHasTransactions(eb.id);
    if (hasStock || hasTx) {
      blockingBins.push({
        id: eb.id,
        code: eb.code,
        hasStock,
        hasTransactions: hasTx,
        reason: hasStock ? 'Đang có tồn kho' : 'Đã có phát sinh chứng từ',
      });
    } else {
      binsToDeactivate.push({ id: eb.id, code: eb.code });
    }
  }

  return {
    warehouse: { id: wh.id, code: wh.code, name: wh.name, lengthCm: whLen, widthCm: whWid },
    zone: { id: zone.id, code: zone.code, name: zone.name, xCm: zRect.x, yCm: zRect.y, lengthCm: zRect.w, widthCm: zRect.h },
    canCommit: blockingBins.length === 0,
    blockingBins,
    rackCount: generatedRacks.length,
    binCount: generatedBins.length,
    binsToCreateCount: binsToCreate.length,
    binsToReuseCount: binsToReuse.length,
    binsToDeactivateCount: binsToDeactivate.length,
    binsToDeactivate,
    racks: generatedRacks,
    binsToCreate,
    binsToReuse,
    aisles: generatedAisles,
  };
}

/** A4: Xem trước sinh sơ đồ – không ghi gì vào DB. */
export function previewGenerateLayout(input, actor) {
  assertWarehouseAccess(actor, input.warehouseId);
  const plan = computeGeneratedPlan(input);
  return {
    warehouse: plan.warehouse,
    zone: plan.zone,
    canCommit: plan.canCommit,
    blockingBins: plan.blockingBins,
    rackCount: plan.rackCount,
    binCount: plan.binCount,
    binsToCreateCount: plan.binsToCreateCount,
    binsToReuseCount: plan.binsToReuseCount,
    binsToDeactivateCount: plan.binsToDeactivateCount,
    binsToDeactivate: plan.binsToDeactivate,
    racks: plan.racks,
    aisles: plan.aisles,
    sampleBinCodes: [...plan.binsToCreate, ...plan.binsToReuse].slice(0, 12).map((b) => b.code),
  };
}

/** A4: Xác nhận sinh sơ đồ – chạy toàn bộ trong MỘT transaction, chặn nếu có ô đang dùng (BR-LY2). */
export function commitGenerateLayout(input, actor, ip) {
  assertWarehouseAccess(actor, input.warehouseId);
  const plan = computeGeneratedPlan(input);
  if (!plan.canCommit) {
    throw ruleViolation(
      'BR-LY2_BIN_IN_USE',
      `Không thể áp dụng sơ đồ mới vì còn ${plan.blockingBins.length} ô đang có tồn hoặc đã phát sinh không còn chỗ (${plan.blockingBins.map((b) => b.code).join(', ')}). Cần chuyển hàng khỏi các ô này trước.`,
      plan.blockingBins.map((b) => ({ field: 'zoneId', message: `Ô ${b.code}: ${b.reason}.` })),
    );
  }

  let createdBinIds = [];
  db().transaction(() => {
    const whBefore = db().prepare('SELECT length_cm, width_cm, aisles_json FROM warehouses WHERE id = ?').get(input.warehouseId);
    const zBefore = db().prepare('SELECT x_cm, y_cm, length_cm, width_cm FROM zones WHERE id = ?').get(input.zoneId);

    // 1. Cập nhật kích thước kho & khu (nếu chưa có hoặc có thay đổi)
    db()
      .prepare(`UPDATE warehouses SET length_cm = ?, width_cm = ?, updated_at = ${NOW}, updated_by = ? WHERE id = ?`)
      .run(plan.warehouse.lengthCm, plan.warehouse.widthCm, actor.id, input.warehouseId);
    if (zBefore.x_cm === null || zBefore.length_cm === null) {
      db()
        .prepare(`UPDATE zones SET x_cm = ?, y_cm = ?, length_cm = ?, width_cm = ?, updated_at = ${NOW}, updated_by = ? WHERE id = ?`)
        .run(plan.zone.xCm, plan.zone.yCm, plan.zone.lengthCm, plan.zone.widthCm, actor.id, input.zoneId);
    }

    // 2. Ngừng theo dõi các ô trống chưa phát sinh không còn chỗ (BR11 – không xóa)
    const deactBinStmt = db().prepare(`UPDATE bins SET status = 'inactive', updated_at = ${NOW}, updated_by = ? WHERE id = ?`);
    for (const b of plan.binsToDeactivate) {
      deactBinStmt.run(actor.id, b.id);
    }

    // 3. Upsert kệ trong khu (ngừng kệ cũ không còn trong bố cục mới)
    const existingRacks = db()
      .prepare('SELECT id, code FROM racks WHERE warehouse_id = ? AND zone_id = ?')
      .all(input.warehouseId, input.zoneId);
    const existingRackByLower = new Map(existingRacks.map((r) => [r.code.toLowerCase(), r]));
    const newRackCodes = new Set(plan.racks.map((r) => r.code.toLowerCase()));

    for (const er of existingRacks) {
      if (!newRackCodes.has(er.code.toLowerCase())) {
        db().prepare(`UPDATE racks SET status = 'inactive', updated_at = ${NOW}, updated_by = ? WHERE id = ?`).run(actor.id, er.id);
      }
    }

    const rackIdByCode = new Map();
    const insRack = db().prepare(
      `INSERT INTO racks
        (warehouse_id, zone_id, code, x_cm, y_cm, length_cm, depth_cm, orientation, height_cm, levels, bays_per_level, status, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
    );
    const updRack = db().prepare(
      `UPDATE racks
       SET x_cm = ?, y_cm = ?, length_cm = ?, depth_cm = ?, orientation = ?, height_cm = ?, levels = ?, bays_per_level = ?,
           status = 'active', updated_at = ${NOW}, updated_by = ?
       WHERE id = ?`,
    );

    for (const r of plan.racks) {
      const ex = existingRackByLower.get(r.code.toLowerCase());
      if (ex) {
        updRack.run(r.xCm, r.yCm, r.lengthCm, r.depthCm, r.orientation, r.heightCm, r.levels, r.baysPerLevel, actor.id, ex.id);
        rackIdByCode.set(r.code, ex.id);
      } else {
        const rid = Number(
          insRack.run(
            input.warehouseId,
            input.zoneId,
            r.code,
            r.xCm,
            r.yCm,
            r.lengthCm,
            r.depthCm,
            r.orientation,
            r.heightCm,
            r.levels,
            r.baysPerLevel,
            actor.id,
          ).lastInsertRowid,
        );
        rackIdByCode.set(r.code, rid);
      }
    }

    // 4. Tạo mới & cập nhật ô
    const insBin = db().prepare(
      `INSERT INTO bins
        (zone_id, warehouse_id, code, bin_type, capacity_milli, capacity_unit, allow_mixed_items, allow_mixed_lots,
         rack_id, level_no, bay_no, width_cm, depth_cm, height_cm, status, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
    );
    const updBin = db().prepare(
      `UPDATE bins
       SET rack_id = ?, level_no = ?, bay_no = ?, width_cm = ?, depth_cm = ?, height_cm = ?,
           bin_type = ?, capacity_milli = ?, capacity_unit = ?, allow_mixed_items = ?, allow_mixed_lots = ?,
           status = CASE WHEN status = 'inactive' THEN 'active' ELSE status END,
           updated_at = ${NOW}, updated_by = ?
       WHERE id = ?`,
    );

    const allGeneratedBinIds = [];
    for (const b of plan.binsToCreate) {
      const bid = Number(
        insBin.run(
          input.zoneId,
          input.warehouseId,
          b.code,
          input.binType,
          toMilli(input.capacity),
          input.capacityUnit,
          input.allowMixedItems ? 1 : 0,
          input.allowMixedLots ? 1 : 0,
          rackIdByCode.get(b.rackCode),
          b.levelNo,
          b.bayNo,
          b.widthCm,
          b.depthCm,
          b.heightCm,
          actor.id,
        ).lastInsertRowid,
      );
      createdBinIds.push(bid);
      allGeneratedBinIds.push(bid);
    }
    for (const b of plan.binsToReuse) {
      updBin.run(
        rackIdByCode.get(b.rackCode),
        b.levelNo,
        b.bayNo,
        b.widthCm,
        b.depthCm,
        b.heightCm,
        input.binType,
        toMilli(input.capacity),
        input.capacityUnit,
        input.allowMixedItems ? 1 : 0,
        input.allowMixedLots ? 1 : 0,
        actor.id,
        b.existingId,
      );
      allGeneratedBinIds.push(b.existingId);
    }

    // 5. Nếu có gán POG ngay sau khi sinh
    if (input.pogItemIds?.length && allGeneratedBinIds.length) {
      const insPog = db().prepare('INSERT OR IGNORE INTO item_bin_assignments (item_id, bin_id, priority) VALUES (?, ?, 1)');
      for (const iid of input.pogItemIds) {
        for (const bid of allGeneratedBinIds) {
          assertBinMeetsItemStorage(iid, bid, { field: 'pogItemIds' });
          insPog.run(iid, bid);
        }
      }
    }

    writeAudit({
      userId: actor.id,
      action: 'LAYOUT_GENERATE',
      entity: 'zones',
      entityId: input.zoneId,
      before: { warehouse: whBefore, zone: zBefore },
      after: {
        warehouseId: input.warehouseId,
        zoneId: input.zoneId,
        warehouseDimensions: { lengthCm: plan.warehouse.lengthCm, widthCm: plan.warehouse.widthCm },
        rackCount: plan.rackCount,
        binsCreated: plan.binsToCreateCount,
        binsReused: plan.binsToReuseCount,
        binsDeactivated: plan.binsToDeactivate.map((b) => b.code),
      },
      ip,
    });
  })();

  return {
    warehouse: plan.warehouse,
    zone: plan.zone,
    rackCount: plan.rackCount,
    binCount: plan.binCount,
    binsCreatedCount: plan.binsToCreateCount,
    binsReusedCount: plan.binsToReuseCount,
    binsDeactivatedCount: plan.binsToDeactivateCount,
    binsDeactivated: plan.binsToDeactivate,
    createdBinIds,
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
                i.code AS item_code, i.name AS item_name, u.code AS base_unit_code,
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
    let scopeParts = [`Kho ${wh.code} – ${wh.name}`];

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
                i.code AS item_code, i.name AS item_name, u.code AS base_unit_code,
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
      ...(includeBookQty ? { bookQty: r.qty_milli ? fromMilli(r.qty_milli) : 0 } : {}),
      countedQty: null,
      note: '',
    }));
    scopeAudit = { source: 'layout', warehouseId, zoneId: zoneId ?? null, rackId: rackId ?? null };
  }

  // A5: Mỗi lần in / xuất danh sách kiểm kê ghi nhật ký đầy đủ (ai, phạm vi, có SL sổ sách hay không)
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
