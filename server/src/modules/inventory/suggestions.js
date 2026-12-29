import { getDb } from '../../db/connection.js';
import { getNumberSetting } from '../../core/settings.js';
import { notFound } from '../../core/errors/index.js';
import { fromMilli, toMilli } from '../../core/qty.js';
import { allowedWarehouseIds, assertWarehouseAccess } from '../../core/warehouseScope.js';
import { activeReservations } from '../../core/reservations.js';
import { ALLOW_NON_AVAILABLE_LOT_REASONS } from '../../core/posting/index.js';
import { evaluateStorageCondition } from '../../core/storageConditions.js';
import {
  PACK_TYPES,
  calcPackCount,
  calcSuggestedMaxPacks,
  getCurrentBinPacks,
  isBinInPogScope,
  splitQtyToPacks,
} from '../../core/pog.js';

const db = () => getDb();
const today = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);

/**
 * GĐ6D Phần 2.5: Danh sách ô vị trí đã lọc sẵn theo POG và sức chứa kiện cho một mặt hàng trong kho.
 * - mode = 'inbound' | 'stocktake': với kho áp POG, CHỈ trả các ô có POG chứa mặt hàng đó;
 *   ô còn chỗ xếp trước kèm nhãn "A-01-03-02 · còn 4/12 kiện"; ô đã đầy vẫn hiện nhưng `disabled = true`.
 * - mode = 'outbound': ưu tiên ô đang có tồn của mặt hàng (kể cả tồn cũ sai POG để vẫn xuất được) + ô POG.
 */
export function getBinsForItem({ warehouseId, itemId, mode = 'inbound' }, user) {
  assertWarehouseAccess(user, warehouseId);
  const wh = db()
    .prepare('SELECT id, code, name, type, length_cm, width_cm, storage_conditions_json, design_temp_max, design_humidity_max FROM warehouses WHERE id = ?')
    .get(warehouseId);
  if (!wh) throw notFound('Không tìm thấy kho.');

  const item = db()
    .prepare(
      `SELECT i.*, u.code AS base_unit_code
       FROM items i JOIN units u ON u.id = i.base_unit_id WHERE i.id = ?`,
    )
    .get(itemId);
  if (!item) throw notFound('Không tìm thấy vật tư hàng hóa.');

  const allBins = db()
    .prepare(
      `SELECT b.*, z.code AS zone_code, z.name AS zone_name, z.type AS zone_type,
              z.storage_conditions_json AS zone_storage_conditions_json,
              z.design_temp_max AS zone_design_temp_max,
              z.design_humidity_max AS zone_design_humidity_max,
              rk.code AS rack_code
       FROM bins b
       JOIN zones z ON z.id = b.zone_id
       LEFT JOIN racks rk ON rk.id = b.rack_id
       WHERE b.warehouse_id = ? AND b.status = 'active' AND z.status = 'active'
       ORDER BY z.code ASC, COALESCE(rk.code, 'ZZZZ') ASC, COALESCE(b.level_no, 0) ASC, COALESCE(b.bay_no, 0) ASC, b.code ASC`,
    )
    .all(warehouseId);

  const pogRows = db()
    .prepare(
      `SELECT a.bin_id, a.priority, a.max_packs, a.min_packs
       FROM item_bin_assignments a
       JOIN bins b ON b.id = a.bin_id
       WHERE a.item_id = ? AND b.warehouse_id = ? AND b.status = 'active'`,
    )
    .all(itemId, warehouseId);
  const pogByBin = new Map(pogRows.map((p) => [p.bin_id, p]));

  const stockRows = db()
    .prepare(
      `SELECT bin_id, COALESCE(SUM(qty_milli), 0) AS qty_milli
       FROM stock_balances
       WHERE warehouse_id = ? AND item_id = ? AND qty_milli > 0
       GROUP BY bin_id`,
    )
    .all(warehouseId, itemId);
  const stockByBin = new Map(stockRows.map((r) => [r.bin_id, r.qty_milli]));

  const hasPogManagedBins =
    ['raw', 'finished', 'goods'].includes(wh.type) &&
    allBins.some((b) => isBinInPogScope(b, { type: b.zone_type }, wh));

  const newItemsWh =
    db().prepare("SELECT id, code, name FROM warehouses WHERE type = 'new_items' AND status = 'active' ORDER BY code LIMIT 1").get() ??
    null;

  const packCache = new Map();
  const getBinPacks = (binId) => {
    if (!packCache.has(binId)) packCache.set(binId, getCurrentBinPacks(binId).totalPacks);
    return packCache.get(binId);
  };

  const candidates = [];
  for (const b of allBins) {
    const pog = pogByBin.get(b.id) ?? null;
    const stockQtyMilli = stockByBin.get(b.id) ?? 0;
    const stockQty = fromMilli(stockQtyMilli);
    const zoneForCond = {
      storage_conditions_json: b.zone_storage_conditions_json,
      design_temp_max: b.zone_design_temp_max,
      design_humidity_max: b.zone_design_humidity_max,
    };
    const condOk = evaluateStorageCondition(item, zoneForCond, wh).ok;

    if (mode === 'outbound') {
      if (hasPogManagedBins && !pog && stockQtyMilli <= 0) continue;
    } else {
      // inbound / stocktake
      if (hasPogManagedBins) {
        if (!pog) continue;
      } else if (pogRows.length > 0) {
        if (!pog) continue;
      } else if (!condOk) {
        continue;
      }
    }

    const maxPacks = pog ? (pog.max_packs ?? calcSuggestedMaxPacks(b, item)) : null;
    const currentPacks = maxPacks != null ? getBinPacks(b.id) : null;
    const freePacks = maxPacks != null ? Math.max(0, maxPacks - currentPacks) : null;
    const isFull = maxPacks != null && freePacks <= 0;

    let disabled = false;
    let label = `${b.code} (khu ${b.zone_code})`;

    if (mode === 'outbound') {
      disabled = stockQtyMilli <= 0;
      if (stockQtyMilli > 0) {
        const capInfo = maxPacks != null ? ` · còn ${freePacks}/${maxPacks} kiện` : '';
        label = `${b.code} · tồn ${stockQty} ${item.base_unit_code}${capInfo}`;
      } else {
        label = `${b.code} · hết tồn${maxPacks != null ? ` (còn ${freePacks}/${maxPacks} kiện)` : ''}`;
      }
    } else {
      disabled = isFull;
      if (maxPacks != null) {
        label = isFull
          ? `${b.code} · đầy (${currentPacks}/${maxPacks} kiện)`
          : `${b.code} · còn ${freePacks}/${maxPacks} kiện`;
      } else if (pog) {
        label = `${b.code} · POG (khu ${b.zone_code})`;
      }
    }

    candidates.push({
      id: b.id,
      code: b.code,
      zoneId: b.zone_id,
      zoneCode: b.zone_code,
      zoneName: b.zone_name,
      zoneType: b.zone_type,
      rackId: b.rack_id ?? null,
      rackCode: b.rack_code ?? null,
      hasPog: !!pog,
      storageEligible: condOk,
      priority: pog?.priority ?? 999,
      currentPacks,
      maxPacks,
      freePacks,
      isFull,
      stockQty,
      baseUnitCode: item.base_unit_code,
      disabled,
      label,
    });
  }

  candidates.sort((a, b) => {
    if (mode === 'outbound') {
      if (a.disabled !== b.disabled) return a.disabled ? 1 : -1;
      if (a.hasPog !== b.hasPog) return a.hasPog ? -1 : 1;
      return a.priority - b.priority || b.stockQty - a.stockQty || a.code.localeCompare(b.code);
    }
    if (a.isFull !== b.isFull) return a.isFull ? 1 : -1;
    if (a.priority !== b.priority) return a.priority - b.priority;
    if ((b.freePacks ?? -1) !== (a.freePacks ?? -1)) return (b.freePacks ?? -1) - (a.freePacks ?? -1);
    return a.code.localeCompare(b.code);
  });

  return {
    warehouseId: wh.id,
    warehouseCode: wh.code,
    warehouseType: wh.type,
    itemId: item.id,
    itemCode: item.code,
    mode,
    pogFiltered: hasPogManagedBins || pogRows.length > 0,
    newItemsWarehouse: newItemsWh,
    bins: candidates,
  };
}

/**
 * Đổi số lượng theo đơn vị chính (milli) sang đơn vị sức chứa của ô ('kg' hoặc 'pallet'),
 * trả về null nếu mặt hàng không có đơn vị tương ứng để quy đổi.
 */
function toCapacityUnits(itemId, baseQtyMilli, capacityUnit) {
  if (!capacityUnit || !baseQtyMilli) return 0;
  const targetCodes = capacityUnit === 'kg' ? ['kg'] : ['pallet', 'plt'];
  const baseUnit = db()
    .prepare('SELECT u.code FROM items i JOIN units u ON u.id = i.base_unit_id WHERE i.id = ?')
    .pluck()
    .get(itemId);
  if (baseUnit && targetCodes.includes(baseUnit.toLowerCase())) {
    return fromMilli(baseQtyMilli);
  }
  const alt = db()
    .prepare(
      `SELECT iu.ratio, LOWER(u.code) AS code
       FROM item_units iu JOIN units u ON u.id = iu.unit_id
       WHERE iu.item_id = ?`,
    )
    .all(itemId)
    .find((r) => targetCodes.includes(r.code));
  if (alt && alt.ratio > 0) {
    // 1 đơn vị phụ (kg hoặc pallet) = ratio đơn vị chính → số đơn vị sức chứa = baseQty / ratio
    return fromMilli(baseQtyMilli) / alt.ratio;
  }
  return null;
}

/** Tính mức tải hiện tại của một ô theo đơn vị sức chứa của ô đó. */
function currentBinLoad(bin) {
  if (!bin.capacity_milli || !bin.capacity_unit) return { load: 0, measurable: false };
  const rows = db()
    .prepare('SELECT item_id, SUM(qty_milli) AS q FROM stock_balances WHERE bin_id = ? AND qty_milli > 0 GROUP BY item_id')
    .all(bin.id);
  let total = 0;
  for (const r of rows) {
    const converted = toCapacityUnits(r.item_id, r.q, bin.capacity_unit);
    if (converted === null) return { load: null, measurable: false };
    total += converted;
  }
  return { load: total, measurable: true };
}

/**
 * BR-V2: Kiểm tra vượt sức chứa ô cho các dòng nhập kho (chỉ cảnh báo, không chặn).
 * Trả về mảng cảnh báo để giao diện hiển thị.
 */
export function checkBinCapacityWarnings(lines) {
  const warnings = [];
  const addedByBin = new Map();
  const binStmt = db().prepare(
    `SELECT b.*, z.type AS z_type, w.type AS w_type, w.length_cm AS w_length_cm, w.width_cm AS w_width_cm
     FROM bins b JOIN zones z ON z.id = b.zone_id JOIN warehouses w ON w.id = b.warehouse_id WHERE b.id = ?`,
  );

  lines.forEach((l, idx) => {
    const bin = binStmt.get(l.binId);
    if (!bin) return;
    // G3: Ô áp POG đã chặn cứng theo kiện (BR-PG1), không hiện cảnh báo kg cũ (BR-V2)
    if (isBinInPogScope(bin, { type: bin.z_type }, { type: bin.w_type, length_cm: bin.w_length_cm, width_cm: bin.w_width_cm })) {
      return;
    }
    if (!bin.capacity_milli || !bin.capacity_unit) return;
    const cap = fromMilli(bin.capacity_milli);
    const incoming = toCapacityUnits(l.itemId, l.baseQtyMilli, bin.capacity_unit);
    if (incoming === null) return;

    const { load, measurable } = currentBinLoad(bin);
    if (!measurable) return;

    const prevAdded = addedByBin.get(bin.id) ?? 0;
    const projected = load + prevAdded + incoming;
    addedByBin.set(bin.id, prevAdded + incoming);

    if (projected > cap + 1e-6) {
      warnings.push({
        code: 'BR-V2_BIN_OVER_CAPACITY',
        lineNo: idx + 1,
        binId: bin.id,
        binCode: bin.code,
        capacity: cap,
        capacityUnit: bin.capacity_unit,
        projected: Number(projected.toFixed(3)),
        message: `Dòng ${idx + 1}: Ô ${bin.code} dự kiến ${Number(projected.toFixed(3))} ${bin.capacity_unit}, vượt sức chứa ${cap} ${bin.capacity_unit}.`,
      });
    }
  });
  return warnings;
}

/**
 * Gợi ý Putaway 4 bước (SRS mục 4):
 * (1) Ô cố định theo POG
 * (2) Ô đang chứa cùng mặt hàng cùng lô còn sức chứa
 * (3) Ô trống thuộc khu gán cho nhóm hàng
 * (4) Ô trống bất kỳ trong khu lưu trữ (hoặc khu phế liệu nếu là phế liệu)
 */
export function suggestPutaway({ itemId, warehouseId, lotId = null, qty = 0 }, user) {
  assertWarehouseAccess(user, warehouseId);
  const item = db()
    .prepare(
      `SELECT id, code, name, group_id, item_type, storage_conditions_json, max_temp, max_humidity,
              pack_type, pack_qty_milli, pack_length_cm, pack_width_cm, pack_height_cm, pack_max_stack
       FROM items WHERE id = ?`,
    )
    .get(itemId);
  if (!item) throw notFound('Không tìm thấy vật tư hàng hóa.');
  const wh = db()
    .prepare('SELECT id, type, length_cm, width_cm, storage_conditions_json, design_temp_max, design_humidity_max FROM warehouses WHERE id = ?')
    .get(warehouseId);

  const qtyMilli = toMilli(qty) ?? 0;
  const rawBins = db()
    .prepare(
      `SELECT b.*, z.code AS zone_code, z.name AS zone_name, z.type AS zone_type,
              z.storage_conditions_json AS zone_storage_conditions_json,
              z.design_temp_max AS zone_design_temp_max,
              z.design_humidity_max AS zone_design_humidity_max
       FROM bins b
       JOIN zones z ON z.id = b.zone_id
       WHERE b.warehouse_id = ? AND b.status = 'active' AND z.status = 'active'
       ORDER BY z.code, b.code`,
    )
    .all(warehouseId);
  // Phần E: Putaway chỉ gợi ý các ô thuộc khu/kho đáp ứng đủ điều kiện bảo quản của mặt hàng
  const bins = rawBins.filter(
    (b) =>
      evaluateStorageCondition(
        item,
        {
          storage_conditions_json: b.zone_storage_conditions_json,
          design_temp_max: b.zone_design_temp_max,
          design_humidity_max: b.zone_design_humidity_max,
        },
        wh,
      ).ok,
  );

  // Tải tồn hiện tại theo ô
  const balRows = db()
    .prepare('SELECT bin_id, item_id, lot_id, qty_milli FROM stock_balances WHERE warehouse_id = ? AND qty_milli > 0')
    .all(warehouseId);
  const byBin = new Map();
  for (const r of balRows) {
    if (!byBin.has(r.bin_id)) byBin.set(r.bin_id, []);
    byBin.get(r.bin_id).push(r);
  }

  const binInfo = (b) => {
    const stocks = byBin.get(b.id) ?? [];
    const totalQtyMilli = stocks.reduce((s, r) => s + r.qty_milli, 0);
    const hasOtherItem = stocks.some((r) => r.item_id !== itemId);
    const hasOtherLot = stocks.some((r) => r.item_id === itemId && (r.lot_id ?? null) !== (lotId ?? null));
    const compatible = (!hasOtherItem || !!b.allow_mixed_items) && (!hasOtherLot || !!b.allow_mixed_lots);
    let overCapacity = false;
    if (b.capacity_milli && b.capacity_unit && qtyMilli > 0) {
      const inc = toCapacityUnits(itemId, qtyMilli, b.capacity_unit);
      const { load, measurable } = currentBinLoad(b);
      if (inc !== null && measurable && load + inc > fromMilli(b.capacity_milli) + 1e-6) {
        overCapacity = true;
      }
    }
    return {
      bin: b,
      stocks,
      isEmpty: stocks.length === 0,
      totalQty: fromMilli(totalQtyMilli),
      compatible,
      overCapacity,
    };
  };

  const infos = new Map(bins.map((b) => [b.id, binInfo(b)]));
  const result = [];
  const added = new Set();
  const push = (info, step, reason) => {
    if (!info || added.has(info.bin.id)) return;
    added.add(info.bin.id);
    result.push({
      binId: info.bin.id,
      binCode: info.bin.code,
      zoneId: info.bin.zone_id,
      zoneCode: info.bin.zone_code,
      zoneType: info.bin.zone_type,
      step,
      reason,
      currentQty: info.totalQty,
      capacity: fromMilli(info.bin.capacity_milli),
      capacityUnit: info.bin.capacity_unit,
      overCapacity: info.overCapacity,
    });
  };

  const pogRows = db()
    .prepare(
      `SELECT a.bin_id, a.priority, a.max_packs, a.min_packs FROM item_bin_assignments a
       JOIN bins b ON b.id = a.bin_id
       WHERE a.item_id = ? AND b.warehouse_id = ?
       ORDER BY a.priority ASC, b.code ASC`,
    )
    .all(itemId, warehouseId);
  const pogByBin = new Map(pogRows.map((p) => [p.bin_id, p]));

  // Bước 1: ô cố định theo POG (ưu tiên ô còn đủ sức chứa kiện)
  for (const p of pogRows) {
    const info = infos.get(p.bin_id);
    if (!info || !info.compatible) continue;
    const maxPacks = p.max_packs ?? calcSuggestedMaxPacks(info.bin, item);
    if (maxPacks != null && qtyMilli > 0 && item.pack_qty_milli) {
      const { totalPacks } = getCurrentBinPacks(p.bin_id);
      const addPacks = calcPackCount(qtyMilli, item.pack_qty_milli) ?? 0;
      if (totalPacks + addPacks > maxPacks) info.overCapacity = true;
    }
    if (!info.overCapacity) push(info, 1, 'Ô cố định theo POG');
  }

  // Bước 2: ô đang chứa cùng mặt hàng cùng lô còn sức chứa (bỏ qua ô áp POG mà không có POG cho mặt hàng)
  for (const b of bins) {
    const info = infos.get(b.id);
    if (info.isEmpty || info.overCapacity || !info.compatible) continue;
    if (isBinInPogScope(b, { type: b.zone_type }, wh) && !pogByBin.has(b.id)) continue;
    const sameItemLot = info.stocks.some((s) => s.item_id === itemId && (lotId ? s.lot_id === lotId : true));
    if (sameItemLot) push(info, 2, 'Ô đang chứa cùng mặt hàng / lô còn sức chứa');
  }

  // Bước 3: ô trống thuộc khu gán cho nhóm hàng (bỏ qua ô áp POG không có POG)
  if (item.group_id) {
    const groupZones = new Set(
      db()
        .prepare(
          `SELECT zig.zone_id FROM zone_item_groups zig
           JOIN zones z ON z.id = zig.zone_id
           WHERE zig.item_group_id = ? AND z.warehouse_id = ? AND z.status = 'active'`,
        )
        .pluck()
        .all(item.group_id, warehouseId),
    );
    for (const b of bins) {
      if (!groupZones.has(b.zone_id)) continue;
      if (isBinInPogScope(b, { type: b.zone_type }, wh) && !pogByBin.has(b.id)) continue;
      const info = infos.get(b.id);
      if (info.isEmpty && !info.overCapacity) push(info, 3, 'Ô trống thuộc khu gán cho nhóm hàng');
    }
  }

  // Bước 4: ô trống bất kỳ trong khu lưu trữ (bỏ qua ô áp POG không có POG)
  const targetZoneTypes = item.item_type === 'scrap' || wh?.type === 'recycling' ? ['scrap', 'storage'] : ['storage'];
  for (const zt of targetZoneTypes) {
    for (const b of bins) {
      if (b.zone_type !== zt) continue;
      if (isBinInPogScope(b, { type: b.zone_type }, wh) && !pogByBin.has(b.id)) continue;
      const info = infos.get(b.id);
      if (info.isEmpty && !info.overCapacity) {
        push(info, 4, zt === 'scrap' ? 'Ô trống trong khu phế liệu' : 'Ô trống trong khu lưu trữ');
      }
    }
  }

  return result.slice(0, 20);
}

/**
 * Gợi ý xuất hàng theo FEFO (SRS mục 4):
 * - Ưu tiên lô có hạn dùng sớm nhất; lô không có hạn dùng thì theo ngày nhập sớm nhất.
 * - Khi lý do là bán hàng (sales): loại bỏ lô hết hạn và lô bị khóa (BR-L2).
 */
export function suggestPicking({ itemId, warehouseId, qty = 0, reason = 'sales' }, user) {
  assertWarehouseAccess(user, warehouseId);
  const item = db()
    .prepare(
      `SELECT i.id, i.code, i.name, i.lot_tracked, i.pack_type, i.pack_qty_milli, u.code AS base_unit_code
       FROM items i JOIN units u ON u.id = i.base_unit_id WHERE i.id = ?`,
    )
    .get(itemId);
  if (!item) throw notFound('Không tìm thấy vật tư hàng hóa.');

  const curDate = today();
  const rows = db()
    .prepare(
      `SELECT sb.bin_id, sb.lot_id, sb.qty_milli,
              b.code AS bin_code, b.level_no, b.bay_no, z.code AS zone_code, rk.code AS rack_code,
              l.lot_no, l.exp_date, l.status AS lot_status,
              (SELECT MIN(sl.posting_date)
               FROM stock_ledger sl
               WHERE sl.warehouse_id = sb.warehouse_id AND sl.bin_id = sb.bin_id
                 AND sl.item_id = sb.item_id AND sl.lot_id IS sb.lot_id AND sl.qty_in_milli > 0) AS first_in_date
       FROM stock_balances sb
       JOIN bins b ON b.id = sb.bin_id
       JOIN zones z ON z.id = b.zone_id
       LEFT JOIN racks rk ON rk.id = b.rack_id
       LEFT JOIN lots l ON l.id = sb.lot_id
       WHERE sb.warehouse_id = ? AND sb.item_id = ? AND sb.qty_milli > 0 AND b.status = 'active'
       ORDER BY
         CASE WHEN l.exp_date IS NULL THEN 1 ELSE 0 END ASC,
         l.exp_date ASC,
         COALESCE(first_in_date, '9999-12-31') ASC,
         z.code ASC, COALESCE(rk.code, 'ZZZZ') ASC, COALESCE(b.level_no, 0) ASC, COALESCE(b.bay_no, 0) ASC, b.code ASC`,
    )
    .all(warehouseId, itemId);

  const eligible = rows.filter((r) => {
    if (!r.lot_id) return true;
    if (!ALLOW_NON_AVAILABLE_LOT_REASONS.has(reason)) {
      if (r.lot_status !== 'available') return false;
      if (r.exp_date && r.exp_date < curDate) return false;
    }
    return true;
  });

  let remainingMilli = toMilli(qty) ?? 0;
  let totalAvailableMilli = 0;
  const packTypeLabel = item.pack_type ? PACK_TYPES[item.pack_type] ?? item.pack_type : null;

  const allocations = eligible.map((r) => {
    totalAvailableMilli += r.qty_milli;
    const takeMilli = remainingMilli > 0 ? Math.min(remainingMilli, r.qty_milli) : 0;
    remainingMilli -= takeMilli;
    const isExpired = r.lot_status === 'expired' || (!!r.exp_date && r.exp_date < curDate);
    // G7: Số kiện + số lẻ tại từng ô
    const availSplit = splitQtyToPacks(r.qty_milli, item.pack_qty_milli);
    const takeSplit = splitQtyToPacks(takeMilli, item.pack_qty_milli);
    return {
      binId: r.bin_id,
      binCode: r.bin_code,
      zoneCode: r.zone_code,
      rackCode: r.rack_code ?? null,
      lotId: r.lot_id,
      lotNo: r.lot_no,
      expDate: r.exp_date,
      lotStatus: r.lot_status,
      isExpired,
      firstInDate: r.first_in_date,
      availableQty: fromMilli(r.qty_milli),
      suggestedQty: fromMilli(takeMilli),
      availableFullPacks: availSplit.fullPacks,
      availableRemainderQty: availSplit.remainderQty,
      suggestedFullPacks: takeSplit.fullPacks,
      suggestedRemainderQty: takeSplit.remainderQty,
      suggestedTotalPacks: takeSplit.totalPacks,
      packLabel:
        takeSplit.fullPacks !== null
          ? `${takeSplit.fullPacks} ${packTypeLabel ?? 'kiện'}${takeSplit.remainderQty > 0 ? ` + ${takeSplit.remainderQty} ${item.base_unit_code}` : ''}`
          : null,
    };
  });

  return {
    itemId: item.id,
    warehouseId,
    baseUnitCode: item.base_unit_code,
    packType: item.pack_type ?? null,
    packTypeLabel,
    packQty: fromMilli(item.pack_qty_milli),
    requestedQty: qty,
    totalAvailable: fromMilli(totalAvailableMilli),
    shortage: fromMilli(Math.max(0, remainingMilli)),
    allocations,
  };
}

/** Tồn khả dụng theo kho / ô / mặt hàng / lô (BR04, BR05). */
export function getAvailableStock({ itemId, warehouseId, binId, lotId }, user) {
  const where = ['sb.qty_milli > 0'];
  const params = [];

  if (warehouseId) {
    assertWarehouseAccess(user, warehouseId);
    where.push('sb.warehouse_id = ?');
    params.push(warehouseId);
  } else {
    const allowed = allowedWarehouseIds(user);
    if (allowed !== null) {
      where.push(`sb.warehouse_id IN (${allowed.map(() => '?').join(',') || 'NULL'})`);
      params.push(...allowed);
    }
  }
  if (itemId) {
    where.push('sb.item_id = ?');
    params.push(itemId);
  }
  if (binId) {
    where.push('sb.bin_id = ?');
    params.push(binId);
  }
  if (lotId) {
    where.push('sb.lot_id = ?');
    params.push(lotId);
  }

  const curDate = today();
  const rows = db()
    .prepare(
      `SELECT sb.warehouse_id, w.code AS warehouse_code, w.name AS warehouse_name,
              sb.bin_id, b.code AS bin_code, z.code AS zone_code,
              sb.item_id, i.code AS item_code, i.name AS item_name, u.code AS base_unit_code,
              sb.lot_id, l.lot_no, l.exp_date, l.status AS lot_status,
              sb.qty_milli
       FROM stock_balances sb
       JOIN warehouses w ON w.id = sb.warehouse_id
       JOIN bins b ON b.id = sb.bin_id
       JOIN zones z ON z.id = b.zone_id
       JOIN items i ON i.id = sb.item_id
       JOIN units u ON u.id = i.base_unit_id
       LEFT JOIN lots l ON l.id = sb.lot_id
       WHERE ${where.join(' AND ')}
       ORDER BY w.code, i.code, l.exp_date IS NULL, l.exp_date, b.code`,
    )
    .all(...params);

  const totalQtyMilli = rows.reduce((s, r) => s + r.qty_milli, 0);
  const allowed = warehouseId ? [warehouseId] : allowedWarehouseIds(user);

  // Tồn đã giữ chủ động theo khóa (kho, ô, mặt hàng, lô)
  const reservedByKey = new Map();
  const hasResTable = !!db()
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'stock_reservations'")
    .get();
  if (hasResTable) {
    const resRows = activeReservations({
      ...(warehouseId ? { warehouseId } : {}),
      ...(itemId ? { itemId } : {}),
      ...(binId ? { binId } : {}),
      ...(lotId ? { lotId } : {}),
    });
    const allowedSet = allowed === null ? null : new Set(allowed);
    for (const r of resRows) {
      if (allowedSet && !allowedSet.has(r.warehouse_id)) continue;
      const k = `${r.warehouse_id}|${r.bin_id}|${r.item_id}|${r.lot_id ?? 0}`;
      reservedByKey.set(k, (reservedByKey.get(k) ?? 0) + Number(r.remaining_milli || 0));
    }
  }

  // Hàng đang vận chuyển (in_transit_ledger) trong phạm vi lọc
  let inTransitMilli = 0;
  const hasTransitTable = !!db()
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'in_transit_ledger'")
    .get();
  if (hasTransitTable && !binId) {
    const tWhere = [];
    const tParams = [];
    if (warehouseId) {
      tWhere.push('(from_warehouse_id = ? OR to_warehouse_id = ?)');
      tParams.push(warehouseId, warehouseId);
    } else if (allowed !== null) {
      const ph = allowed.map(() => '?').join(',') || 'NULL';
      tWhere.push(`(from_warehouse_id IN (${ph}) OR to_warehouse_id IN (${ph}))`);
      tParams.push(...allowed, ...allowed);
    }
    if (itemId) {
      tWhere.push('item_id = ?');
      tParams.push(itemId);
    }
    if (lotId) {
      tWhere.push('lot_id = ?');
      tParams.push(lotId);
    }
    const tSql = `SELECT COALESCE(SUM(qty_in_milli - qty_out_milli), 0) FROM in_transit_ledger${
      tWhere.length ? ` WHERE ${tWhere.join(' AND ')}` : ''
    }`;
    inTransitMilli = Math.max(0, Number(db().prepare(tSql).pluck().get(...tParams) ?? 0));
  }

  let unavailableMilli = 0;
  let reservedTotalMilli = 0;
  let availableTotalMilli = 0;

  const byBinLot = rows.map((r) => {
    const isExpired = r.lot_status === 'expired' || (!!r.exp_date && r.exp_date < curDate);
    const isUnavailable = isExpired || r.lot_status === 'quarantine' || r.lot_status === 'locked';
    const k = `${r.warehouse_id}|${r.bin_id}|${r.item_id}|${r.lot_id ?? 0}`;
    const resMilli = isUnavailable ? 0 : Math.min(r.qty_milli, reservedByKey.get(k) ?? 0);
    const availMilli = isUnavailable ? 0 : Math.max(0, r.qty_milli - resMilli);
    if (isUnavailable) unavailableMilli += r.qty_milli;
    reservedTotalMilli += resMilli;
    availableTotalMilli += availMilli;

    return {
      warehouseId: r.warehouse_id,
      warehouseCode: r.warehouse_code,
      warehouseName: r.warehouse_name,
      binId: r.bin_id,
      binCode: r.bin_code,
      zoneCode: r.zone_code,
      itemId: r.item_id,
      itemCode: r.item_code,
      itemName: r.item_name,
      baseUnitCode: r.base_unit_code,
      lotId: r.lot_id,
      lotNo: r.lot_no,
      expDate: r.exp_date,
      lotStatus: r.lot_status,
      isExpired,
      qty: fromMilli(r.qty_milli),
      reservedQty: fromMilli(resMilli),
      availableQty: fromMilli(availMilli),
    };
  });

  return {
    totalQty: fromMilli(totalQtyMilli),
    summary: {
      physicalQty: fromMilli(totalQtyMilli),
      unavailableQty: fromMilli(unavailableMilli),
      reservedQty: fromMilli(reservedTotalMilli),
      availableQty: fromMilli(availableTotalMilli),
      inTransitQty: fromMilli(inTransitMilli),
    },
    byBinLot,
  };
}

/** Danh sách lô tra cứu theo mặt hàng để chọn trên form phiếu nhập/xuất (không đòi hỏi CAT_LOT:view). */
export function listLotsForSelect(itemId) {
  const curDate = today();
  return db()
    .prepare(
      `SELECT id, item_id AS itemId, lot_no AS lotNo, mfg_date AS mfgDate, exp_date AS expDate, status
       FROM lots WHERE item_id = ? ORDER BY exp_date IS NULL, exp_date, lot_no`,
    )
    .all(itemId)
    .map((r) => ({
      ...r,
      isExpired: r.status === 'expired' || (!!r.expDate && r.expDate < curDate),
    }));
}

/** GĐ4: Gợi ý danh sách thành phần lắp ráp / tháo dỡ theo định mức loại `assembly` đang hiệu lực. */
export function suggestAssemblyBom({ itemId, qty = 1 }) {
  const item = db()
    .prepare(
      `SELECT i.id, i.code, i.name, i.base_unit_id, i.lot_tracked, u.code AS base_unit_code
       FROM items i JOIN units u ON u.id = i.base_unit_id WHERE i.id = ?`,
    )
    .get(itemId);
  if (!item) throw notFound('Không tìm thấy thành phẩm bộ.');

  const bom = db()
    .prepare("SELECT * FROM boms WHERE item_id = ? AND bom_type = 'assembly' AND is_active = 1 LIMIT 1")
    .get(itemId);
  if (!bom) {
    return { item, bom: null, components: [] };
  }

  const baseQty = fromMilli(bom.base_qty_milli);
  const factor = baseQty > 0 ? qty / baseQty : 0;
  const lines = db()
    .prepare(
      `SELECT l.item_id, l.unit_id, l.qty_milli,
              i.code AS item_code, i.name AS item_name, i.lot_tracked, i.base_unit_id,
              u.code AS unit_code, u.name AS unit_name
       FROM bom_lines l
       JOIN items i ON i.id = l.item_id
       JOIN units u ON u.id = l.unit_id
       WHERE l.bom_id = ?
       ORDER BY l.id ASC`,
    )
    .all(bom.id);

  return {
    item: {
      id: item.id,
      code: item.code,
      name: item.name,
      baseUnitId: item.base_unit_id,
      baseUnitCode: item.base_unit_code,
      lotTracked: !!item.lot_tracked,
    },
    bom: { id: bom.id, baseQty, validFrom: bom.valid_from, validTo: bom.valid_to, note: bom.note },
    components: lines.map((l) => ({
      itemId: l.item_id,
      itemCode: l.item_code,
      itemName: l.item_name,
      lotTracked: !!l.lot_tracked,
      unitId: l.unit_id,
      unitCode: l.unit_code,
      unitName: l.unit_name,
      bomQty: fromMilli(l.qty_milli),
      qty: Number((fromMilli(l.qty_milli) * factor).toFixed(3)),
    })),
  };
}

/** GĐ34 (Khâu 2): Gợi ý mã lô nội bộ dạng LOT-YYYYMMDD-XXXX (cho phép người dùng sửa tay). */
export function suggestLotCode(dateStr) {
  const ymd = (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : new Date().toISOString().slice(0, 10)).replace(/-/g, '');
  const prefix = `LOT-${ymd}-`;
  const rows = db()
    .prepare('SELECT lot_no FROM lots WHERE lot_no LIKE ?')
    .pluck()
    .all(`${prefix}%`);
  let maxSeq = 0;
  for (const code of rows) {
    const tail = code.slice(prefix.length);
    if (/^\d+$/.test(tail)) {
      const n = Number(tail);
      if (n > maxSeq) maxSeq = n;
    }
  }
  return { lotNo: `${prefix}${String(maxSeq + 1).padStart(4, '0')}`, prefix };
}

/** GĐ34 (Khâu 2): Danh sách lô còn tồn đã hết hạn hoặc sắp hết hạn theo ngưỡng cảnh báo (mặt hàng hoặc cấu hình hệ thống). */
export function listExpiringLots({ warehouseId, days, asOfDate } = {}, actor) {
  const allowed = allowedWarehouseIds(actor);
  if (allowed?.length === 0) return { warningDaysDefault: getNumberSetting('lot_expiry_warning_days', 30), rows: [] };
  if (warehouseId) assertWarehouseAccess(actor, warehouseId);

  const defaultWarningDays = days ?? getNumberSetting('lot_expiry_warning_days', 30);
  const today = asOfDate && /^\d{4}-\d{2}-\d{2}$/.test(asOfDate) ? asOfDate : new Date().toISOString().slice(0, 10);

  const where = ["sb.qty_milli > 0", "l.exp_date IS NOT NULL", "l.exp_date != ''"];
  const params = [];
  if (warehouseId) {
    where.push('sb.warehouse_id = ?');
    params.push(warehouseId);
  } else if (allowed) {
    where.push(`sb.warehouse_id IN (${allowed.map(() => '?').join(',')})`);
    params.push(...allowed);
  }

  const rawRows = db()
    .prepare(
      `SELECT sb.warehouse_id, w.code AS warehouse_code, w.name AS warehouse_name,
              sb.bin_id, b.code AS bin_code,
              sb.item_id, i.code AS item_code, i.name AS item_name, i.expiry_warning_days,
              u.code AS base_unit_code,
              sb.lot_id, l.lot_no, l.mfg_date, l.exp_date, l.status AS lot_status,
              sb.qty_milli,
              CAST(julianday(l.exp_date) - julianday(?) AS INTEGER) AS days_to_expiry
       FROM stock_balances sb
       JOIN warehouses w ON w.id = sb.warehouse_id
       JOIN bins b ON b.id = sb.bin_id
       JOIN items i ON i.id = sb.item_id
       JOIN units u ON u.id = i.base_unit_id
       JOIN lots l ON l.id = sb.lot_id
       WHERE ${where.join(' AND ')}
       ORDER BY l.exp_date ASC, w.code ASC, i.code ASC`,
    )
    .all(today, ...params);

  const rows = [];
  for (const r of rawRows) {
    const warningDays = days ?? r.expiry_warning_days ?? defaultWarningDays;
    if (r.days_to_expiry <= warningDays) {
      rows.push({
        warehouseId: r.warehouse_id,
        warehouseCode: r.warehouse_code,
        warehouseName: r.warehouse_name,
        binId: r.bin_id,
        binCode: r.bin_code,
        itemId: r.item_id,
        itemCode: r.item_code,
        itemName: r.item_name,
        baseUnitCode: r.base_unit_code,
        lotId: r.lot_id,
        lotNo: r.lot_no,
        mfgDate: r.mfg_date,
        expDate: r.exp_date,
        lotStatus: r.lot_status,
        qty: fromMilli(r.qty_milli),
        daysToExpiry: r.days_to_expiry,
        warningDays,
        severity: r.days_to_expiry < 0 ? 'expired' : 'expiring_soon',
      });
    }
  }
  return { asOfDate: today, warningDaysDefault: defaultWarningDays, rows };
}
