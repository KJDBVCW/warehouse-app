import { getDb } from '../db/connection.js';
import { ruleViolation } from './errors/index.js';
import { fromMilli } from './qty.js';
import { writeAudit } from './audit.js';

const db = () => getDb();
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const todayStr = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);

/** G1: Các dạng kiện đóng gói chuẩn của mặt hàng. */
export const PACK_TYPES = {
  bag: 'Bao',
  box: 'Thùng',
  roll: 'Cuộn',
  tube: 'Ống / thanh',
  bottle: 'Chai / can',
  drum: 'Phuy',
  pallet: 'Pallet',
  other: 'Khác',
};

export const PACK_TYPE_CODES = Object.keys(PACK_TYPES);
export const PACK_ORIENTATIONS = { flat: 'Nằm', upright: 'Đứng' };

/** Kiểm tra mặt hàng đã khai báo đủ quy cách đóng gói chính (G1) hay chưa. */
export function hasPackagingSpec(item) {
  if (!item) return false;
  const packType = item.pack_type ?? item.packType;
  const packQtyMilli = item.pack_qty_milli ?? (item.packQty != null ? Math.round(Number(item.packQty) * 1000) : null);
  const len = item.pack_length_cm ?? item.packLengthCm;
  const wid = item.pack_width_cm ?? item.packWidthCm;
  const hgt = item.pack_height_cm ?? item.packHeightCm;
  const stack = item.pack_max_stack ?? item.packMaxStack;
  return !!(
    packType &&
    PACK_TYPE_CODES.includes(packType) &&
    Number(packQtyMilli) > 0 &&
    Number(len) > 0 &&
    Number(wid) > 0 &&
    Number(hgt) > 0 &&
    Number(stack) >= 1
  );
}

/** G1: Chặn gán POG nếu mặt hàng chưa khai báo đủ quy cách đóng gói (`BR-PG0_PACKAGING_REQUIRED`). */
export function assertItemHasPackaging(item, field = 'itemId') {
  if (!hasPackagingSpec(item)) {
    const label = item?.code ? `"${item.code}"` : 'đã chọn';
    throw ruleViolation(
      'BR-PG0_PACKAGING_REQUIRED',
      `Mặt hàng ${label} chưa khai báo đủ quy cách đóng gói (dạng kiện, SL/kiện, kích thước D×R×C cm, số lớp tối đa), không thể gán POG.`,
      [{ field, message: 'Mặt hàng chưa khai báo đủ quy cách đóng gói (BR-PG0).' }],
    );
  }
}

/**
 * G2: Số kiện của một lượng hàng (milli) = làm tròn lên (SL / SL mỗi kiện) – kiện lẻ tính 1 kiện.
 * Trả về 0 nếu qty <= 0; trả về null nếu mặt hàng chưa có SL/kiện.
 */
export function calcPackCount(qtyMilli, packQtyMilli) {
  if (!qtyMilli || qtyMilli <= 0) return 0;
  if (!packQtyMilli || packQtyMilli <= 0) return null;
  return Math.ceil(qtyMilli / packQtyMilli);
}

/** G7: Tách số lượng thành số kiện chẵn + số lẻ (theo ĐVT chính) + tổng số kiện (làm tròn lên). */
export function splitQtyToPacks(qtyMilli, packQtyMilli) {
  if (!packQtyMilli || packQtyMilli <= 0) {
    return { fullPacks: null, remainderQty: null, totalPacks: null, packQty: null };
  }
  const q = Math.max(0, Math.round(qtyMilli || 0));
  const pq = Math.round(packQtyMilli);
  const fullPacks = Math.floor(q / pq);
  const remMilli = q % pq;
  const totalPacks = q === 0 ? 0 : Math.ceil(q / pq);
  return {
    fullPacks,
    remainderQty: fromMilli(remMilli),
    totalPacks,
    packQty: fromMilli(pq),
  };
}

/**
 * G2: Công thức gợi ý sức chứa tối đa (số kiện) của 1 ô cho 1 mặt hàng:
 *   ⌊rộng ô / rộng kiện⌋ × ⌊sâu ô / sâu kiện⌋ × min(⌊cao ô / cao kiện⌋, số lớp tối đa)
 * Thử cả 2 hướng xoay ngang (rộng↔dài kiện), lấy số lớn hơn.
 * Trả về `null` nếu ô hoặc mặt hàng thiếu kích thước.
 */
export function calcSuggestedMaxPacks(bin, item) {
  if (!bin || !item) return null;
  const binW = Number(bin.width_cm ?? bin.widthCm ?? 0);
  const binD = Number(bin.depth_cm ?? bin.depthCm ?? 0);
  const binH = Number(bin.height_cm ?? bin.heightCm ?? 0);
  const packL = Number(item.pack_length_cm ?? item.packLengthCm ?? 0);
  const packW = Number(item.pack_width_cm ?? item.packWidthCm ?? 0);
  const packH = Number(item.pack_height_cm ?? item.packHeightCm ?? 0);
  const maxStack = Number(item.pack_max_stack ?? item.packMaxStack ?? 0);

  if (!(binW > 0 && binD > 0 && binH > 0 && packL > 0 && packW > 0 && packH > 0 && maxStack >= 1)) {
    return null;
  }
  const layers = Math.min(Math.floor(binH / packH), maxStack);
  if (layers <= 0) return 0;

  const opt1 = Math.floor(binW / packW) * Math.floor(binD / packL) * layers;
  const opt2 = Math.floor(binW / packL) * Math.floor(binD / packW) * layers;
  return Math.max(opt1, opt2);
}

/**
 * G2: Kiểm tra và chuẩn hóa `(maxPacks, minPacks)` khi gán POG cho `(bin, item)`.
 * - Nếu mặt hàng chưa có quy cách đóng gói và bắt buộc → `BR-PG0_PACKAGING_REQUIRED`.
 * - Nếu có kích thước ô: `suggested = calcSuggestedMaxPacks(bin, item)`.
 *   - `suggested === 0` → kiện quá lớn không đặt vừa ô.
 *   - `maxPacks` để trống → mặc định bằng `suggested`.
 *   - `maxPacks > suggested` → chặn (`BR-PG1_MAX_PACKS_EXCEEDS_SUGGESTED`).
 * - `minPacks > maxPacks` → chặn.
 */
export function resolveAndValidatePogLimits(bin, item, { maxPacks = null, minPacks = null, field = 'maxPacks', requirePackaging = true } = {}) {
  if (requirePackaging) assertItemHasPackaging(item, field);
  const suggested = calcSuggestedMaxPacks(bin, item);

  let resolvedMax = maxPacks !== null && maxPacks !== undefined && maxPacks !== '' ? Number(maxPacks) : null;
  const resolvedMin = minPacks !== null && minPacks !== undefined && minPacks !== '' ? Number(minPacks) : null;

  if (suggested !== null) {
    if (suggested <= 0) {
      throw ruleViolation(
        'BR-PG1_BIN_CAPACITY_EXCEEDED',
        `Kiện hàng "${item.code}" (${item.pack_length_cm}×${item.pack_width_cm}×${item.pack_height_cm} cm) không xếp vừa ô "${bin.code}" (${bin.width_cm}×${bin.depth_cm}×${bin.height_cm} cm).`,
        [{ field, message: 'Kích thước kiện lớn hơn kích thước ô.' }],
      );
    }
    if (resolvedMax === null) {
      resolvedMax = suggested;
    } else if (resolvedMax > suggested) {
      throw ruleViolation(
        'BR-PG1_MAX_PACKS_EXCEEDED_SUGGESTED',
        `Ô "${bin.code}" – mặt hàng "${item.code}": sức chứa tối đa nhập tay (${resolvedMax} kiện) không được lớn hơn sức chứa gợi ý (${suggested} kiện).`,
        [{ field, message: `Tối đa cho phép theo kích thước ô là ${suggested} kiện.` }],
      );
    }
  }

  if (resolvedMax !== null && (!Number.isInteger(resolvedMax) || resolvedMax < 1)) {
    throw ruleViolation('INVALID_POG_LIMIT', 'Sức chứa tối đa (số kiện) phải là số nguyên ≥ 1.', [
      { field, message: 'Phải là số nguyên ≥ 1.' },
    ]);
  }
  if (resolvedMin !== null && (!Number.isInteger(resolvedMin) || resolvedMin < 0)) {
    throw ruleViolation('INVALID_POG_LIMIT', 'Mức tối thiểu (số kiện) phải là số nguyên ≥ 0.', [
      { field, message: 'Phải là số nguyên ≥ 0.' },
    ]);
  }
  if (resolvedMax !== null && resolvedMin !== null && resolvedMin > resolvedMax) {
    throw ruleViolation(
      'INVALID_POG_LIMIT',
      `Ô "${bin.code}": mức tối thiểu (${resolvedMin} kiện) không được lớn hơn sức chứa tối đa (${resolvedMax} kiện).`,
      [{ field, message: 'Mức tối thiểu phải ≤ sức chứa tối đa.' }],
    );
  }

  return { suggestedMaxPacks: suggested, maxPacks: resolvedMax, minPacks: resolvedMin };
}

/** Kho/ô đã có cấu hình bố cục POG vật lý (kệ, kích thước ô, hoặc kích thước kho, hoặc POG có max_packs). */
export function isBinPogLayoutManaged(bin, warehouse) {
  if (!bin || !warehouse) return false;
  if (bin.rack_id != null) return true;
  if (bin.width_cm != null && bin.depth_cm != null && bin.height_cm != null) return true;
  if (warehouse.length_cm != null && warehouse.width_cm != null) return true;
  const hasPackPog = !!db()
    .prepare('SELECT 1 FROM item_bin_assignments WHERE bin_id = ? AND max_packs IS NOT NULL LIMIT 1')
    .get(bin.id);
  return hasPackPog;
}

/**
 * G3: Phạm vi áp POG:
 * - Áp cho khu lưu trữ (`zone.type === 'storage'`) của kho NVL (`raw`), kho thành phẩm (`finished`), kho hàng hóa (`goods`),
 *   KHÔNG phải ô sàn tạm (`bin.bin_type !== 'floor'`), và kho/ô đã áp bố cục POG.
 * - KHÔNG áp cho: khu nhận hàng, khu xuất hàng, ô sàn tạm, Kho xử lý, Kho hủy, Kho tái chế, Kho hàng mới.
 */
export function isBinInPogScope(bin, zone, warehouse) {
  if (!bin || !zone || !warehouse) return false;
  if (!['raw', 'finished', 'goods'].includes(warehouse.type)) return false;
  if (zone.type !== 'storage') return false;
  if (bin.bin_type === 'floor') return false;
  return isBinPogLayoutManaged(bin, warehouse);
}

/** Tính tổng số kiện hiện có trong một ô (cộng dồn từng mặt hàng, kiện lẻ tính 1 kiện). */
export function getCurrentBinPacks(binId, itemIdFilter = null) {
  const rows = itemIdFilter
    ? db()
        .prepare(
          `SELECT sb.item_id, SUM(sb.qty_milli) AS qty_milli, i.pack_qty_milli
           FROM stock_balances sb JOIN items i ON i.id = sb.item_id
           WHERE sb.bin_id = ? AND sb.item_id = ? AND sb.qty_milli > 0
           GROUP BY sb.item_id`,
        )
        .all(binId, itemIdFilter)
    : db()
        .prepare(
          `SELECT sb.item_id, SUM(sb.qty_milli) AS qty_milli, i.pack_qty_milli
           FROM stock_balances sb JOIN items i ON i.id = sb.item_id
           WHERE sb.bin_id = ? AND sb.qty_milli > 0
           GROUP BY sb.item_id`,
        )
        .all(binId);

  let totalPacks = 0;
  let qtyMilliForFilter = 0;
  for (const r of rows) {
    qtyMilliForFilter += r.qty_milli;
    const p = calcPackCount(r.qty_milli, r.pack_qty_milli);
    if (p !== null) totalPacks += p;
  }
  return { totalPacks, qtyMilli: qtyMilliForFilter };
}

/** Tìm các ô POG còn sức chứa của mặt hàng trong kho (để gợi ý khi báo lỗi BR-PG2). */
export function findAvailablePogBinsForItem(warehouseId, itemId, incomingBaseQtyMilli = 0) {
  const item = db().prepare('SELECT * FROM items WHERE id = ?').get(itemId);
  if (!item) return [];
  const pogs = db()
    .prepare(
      `SELECT a.bin_id, a.priority, a.max_packs, a.min_packs,
              b.code AS bin_code, b.width_cm, b.depth_cm, b.height_cm, b.status
       FROM item_bin_assignments a
       JOIN bins b ON b.id = a.bin_id
       WHERE a.item_id = ? AND b.warehouse_id = ? AND b.status = 'active'
       ORDER BY a.priority ASC, b.code ASC`,
    )
    .all(itemId, warehouseId);

  const results = [];
  for (const p of pogs) {
    const maxPacks = p.max_packs ?? calcSuggestedMaxPacks(p, item);
    const { totalPacks: curOtherPacks } = getCurrentBinPacks(p.bin_id);
    const curItemQty =
      db()
        .prepare('SELECT COALESCE(SUM(qty_milli), 0) FROM stock_balances WHERE bin_id = ? AND item_id = ? AND qty_milli > 0')
        .pluck()
        .get(p.bin_id, itemId) ?? 0;
    const curItemPacks = calcPackCount(curItemQty, item.pack_qty_milli) ?? 0;
    const projectedItemPacks = calcPackCount(curItemQty + incomingBaseQtyMilli, item.pack_qty_milli) ?? 0;
    const projectedTotal = curOtherPacks - curItemPacks + projectedItemPacks;
    const freePacks = maxPacks != null ? Math.max(0, maxPacks - curOtherPacks) : null;
    if (maxPacks == null || projectedTotal <= maxPacks) {
      results.push({
        binId: p.bin_id,
        binCode: p.bin_code,
        priority: p.priority,
        currentPacks: curOtherPacks,
        maxPacks,
        freePacks,
      });
    }
  }
  return results;
}

/**
 * G3: Kiểm tra POG & sức chứa theo kiện cho danh sách dòng nhập/cất vào ô.
 * Mỗi entry: `{ binId, itemId, baseQtyMilli, fieldPrefix, lineNo }`.
 * Chặn cứng:
 * - `BR-PG2_NOT_IN_POG`: ô thuộc phạm vi áp POG nhưng không có POG cho mặt hàng đó.
 * - `BR-PG1_BIN_CAPACITY_EXCEEDED`: tổng số kiện (hiện có + đang thêm vào ô trong phiếu) vượt `max_packs`.
 */
export function assertInboundPogAndCapacity(entries, { fieldKey = 'binId' } = {}) {
  if (!entries || !entries.length) return;

  const binStmt = db().prepare(
    `SELECT b.*, z.id AS z_id, z.code AS z_code, z.type AS z_type,
            w.id AS w_id, w.code AS w_code, w.type AS w_type, w.length_cm AS w_length_cm, w.width_cm AS w_width_cm
     FROM bins b
     JOIN zones z ON z.id = b.zone_id
     JOIN warehouses w ON w.id = b.warehouse_id
     WHERE b.id = ?`,
  );
  const itemStmt = db().prepare('SELECT * FROM items WHERE id = ?');
  const pogStmt = db().prepare('SELECT * FROM item_bin_assignments WHERE bin_id = ? AND item_id = ?');

  // Gom tổng lượng thêm theo (binId, itemId) để kiểm tra chính xác trường hợp nhiều dòng cùng ô trong 1 phiếu
  const addedQtyByBinItem = new Map();
  const binContext = new Map();

  for (const e of entries) {
    if (!e.binId || !(e.baseQtyMilli > 0)) continue;
    const loc = binStmt.get(e.binId);
    if (!loc) continue;
    const zone = { id: loc.z_id, code: loc.z_code, type: loc.z_type };
    const wh = { id: loc.w_id, code: loc.w_code, type: loc.w_type, length_cm: loc.w_length_cm, width_cm: loc.w_width_cm };
    if (!isBinInPogScope(loc, zone, wh)) continue;

    const item = itemStmt.get(e.itemId);
    if (!item) continue;

    const pog = pogStmt.get(loc.id, item.id);
    if (!pog) {
      const availBins = findAvailablePogBinsForItem(wh.id, item.id, e.baseQtyMilli);
      const newItemsWh = db()
        .prepare("SELECT code, name FROM warehouses WHERE type = 'new_items' AND status = 'active' ORDER BY code LIMIT 1")
        .get();
      let suggestionText;
      if (availBins.length) {
        suggestionText = `Gợi ý ô POG còn chỗ: ${availBins
          .slice(0, 5)
          .map((b) => `${b.binCode}${b.freePacks != null ? ` (còn ${b.freePacks} kiện)` : ''}`)
          .join(', ')}.`;
      } else if (newItemsWh) {
        suggestionText = `Mặt hàng chưa có POG còn chỗ tại kho "${wh.code}" – hãy nhập vào Kho hàng mới "${newItemsWh.code}" (${newItemsWh.name}).`;
      } else {
        suggestionText = `Mặt hàng chưa có POG tại kho "${wh.code}" – hãy gán POG trước hoặc nhập vào Kho hàng mới.`;
      }
      const prefix = e.lineNo ? `Dòng ${e.lineNo}: ` : '';
      const msg = `${prefix}Ô "${loc.code}" không có POG cho mặt hàng "${item.code}". ${suggestionText}`;
      throw ruleViolation('BR-PG2_NOT_IN_POG', msg, [{ field: e.fieldPrefix ? `${e.fieldPrefix}.${fieldKey}` : fieldKey, message: msg }]);
    }

    const k = `${loc.id}|${item.id}`;
    const prev = addedQtyByBinItem.get(k) ?? { bin: loc, wh, item, pog, addedQtyMilli: 0, firstEntry: e };
    prev.addedQtyMilli += e.baseQtyMilli;
    addedQtyByBinItem.set(k, prev);
    if (!binContext.has(loc.id)) binContext.set(loc.id, { bin: loc, wh, entries: [] });
  }

  for (const rec of addedQtyByBinItem.values()) {
    binContext.get(rec.bin.id).entries.push(rec);
  }

  for (const { bin, entries: binItemEntries } of binContext.values()) {
    // Tính tổng số kiện hiện có trong ô cho các mặt hàng KHÔNG có trong nhóm đang thêm + số kiện mới của nhóm đang thêm
    const existingRows = db()
      .prepare(
        `SELECT sb.item_id, SUM(sb.qty_milli) AS qty_milli, i.pack_qty_milli
         FROM stock_balances sb JOIN items i ON i.id = sb.item_id
         WHERE sb.bin_id = ? AND sb.qty_milli > 0
         GROUP BY sb.item_id`,
      )
      .all(bin.id);
    const existingByItem = new Map(existingRows.map((r) => [r.item_id, r]));

    let currentTotalPacks = 0;
    for (const r of existingRows) {
      const p = calcPackCount(r.qty_milli, r.pack_qty_milli);
      if (p !== null) currentTotalPacks += p;
    }

    let projectedTotalPacks = 0;
    const touchedIds = new Set(binItemEntries.map((x) => x.item.id));
    for (const r of existingRows) {
      if (touchedIds.has(r.item_id)) continue;
      const p = calcPackCount(r.qty_milli, r.pack_qty_milli);
      if (p !== null) projectedTotalPacks += p;
    }

    let minMaxCap = Infinity;
    let firstEntry = binItemEntries[0].firstEntry;
    let addingPacksSum = 0;

    for (const rec of binItemEntries) {
      const cap = rec.pog.max_packs ?? calcSuggestedMaxPacks(bin, rec.item);
      if (cap != null && cap < minMaxCap) {
        minMaxCap = cap;
        firstEntry = rec.firstEntry;
      }
      const exQty = existingByItem.get(rec.item.id)?.qty_milli ?? 0;
      const exPacks = calcPackCount(exQty, rec.item.pack_qty_milli) ?? 0;
      const newPacks = calcPackCount(exQty + rec.addedQtyMilli, rec.item.pack_qty_milli);
      if (newPacks !== null) {
        projectedTotalPacks += newPacks;
        addingPacksSum += Math.max(0, newPacks - exPacks);
      }
    }

    if (Number.isFinite(minMaxCap) && projectedTotalPacks > minMaxCap) {
      const prefix = firstEntry.lineNo ? `Dòng ${firstEntry.lineNo}: ` : '';
      const msg = `${prefix}Ô "${bin.code}" vượt sức chứa POG: đang có ${currentTotalPacks} kiện, thêm ${addingPacksSum} kiện (tổng ${projectedTotalPacks} kiện), tối đa ${minMaxCap} kiện.`;
      throw ruleViolation('BR-PG1_BIN_CAPACITY_EXCEEDED', msg, [
        { field: firstEntry.fieldPrefix ? `${firstEntry.fieldPrefix}.qty` : 'qty', message: msg },
      ]);
    }
  }
}

/**
 * G4: Khi chuyển kho đi từ Kho hàng mới (`new_items`), kho đích PHẢI là kho có POG cho từng mặt hàng trong phiếu
 * (và còn ít nhất 1 ô POG đủ sức chứa).
 */
export function assertNewItemsTransferDestinationHasPog(destWarehouse, lines) {
  if (!destWarehouse || !['raw', 'finished', 'goods'].includes(destWarehouse.type)) {
    throw ruleViolation(
      'BR-WH3_NEW_ITEMS_TRANSFER_ONLY',
      `Hàng từ Kho hàng mới chỉ được chuyển sang kho NVL / Thành phẩm / Hàng hóa có POG cho mặt hàng.`,
      [{ field: 'destWarehouseId', message: 'Chọn kho đích có POG cho mặt hàng.' }],
    );
  }
  lines.forEach((l, idx) => {
    const item = db().prepare('SELECT id, code FROM items WHERE id = ?').get(l.itemId);
    const hasAnyPog = !!db()
      .prepare(
        `SELECT 1 FROM item_bin_assignments a
         JOIN bins b ON b.id = a.bin_id
         WHERE a.item_id = ? AND b.warehouse_id = ? AND b.status = 'active' LIMIT 1`,
      )
      .get(l.itemId, destWarehouse.id);
    if (!hasAnyPog) {
      throw ruleViolation(
        'BR-WH3_NEW_ITEMS_TRANSFER_ONLY',
        `Dòng ${idx + 1}: Mặt hàng "${item?.code ?? l.itemId}" chưa được gán POG tại kho đích "${destWarehouse.code}". Hãy gán POG trước khi chuyển từ Kho hàng mới.`,
        [{ field: `lines.${idx}.itemId`, message: 'Mặt hàng chưa có POG ở kho đích.' }],
      );
    }
    const avail = findAvailablePogBinsForItem(destWarehouse.id, l.itemId, l.baseQtyMilli ?? 0);
    if (!avail.length) {
      throw ruleViolation(
        'BR-PG1_BIN_CAPACITY_EXCEEDED',
        `Dòng ${idx + 1}: Các ô POG của mặt hàng "${item?.code ?? l.itemId}" tại kho đích "${destWarehouse.code}" không còn đủ sức chứa.`,
        [{ field: `lines.${idx}.qty`, message: 'Không còn ô POG đủ sức chứa tại kho đích.' }],
      );
    }
  });
}

// =========================================================================
// G5: Bổ sung hàng (tự động tạo & tự động đóng trong cùng transaction ghi sổ)
// =========================================================================

/** Tìm ô nguồn gợi ý (FEFO) để bổ sung cho `(warehouseId, destBinId, itemId)`: ưu tiên ô ưu tiên thấp hơn / khu dự trữ. */
export function findReplenishmentSource(warehouseId, destBinId, itemId) {
  return findReplenishmentSources(warehouseId, destBinId, itemId, 1)[0] ?? null;
}

export function findReplenishmentSources(warehouseId, destBinId, itemId, limit = -1) {
  const destPriority =
    db()
      .prepare('SELECT priority FROM item_bin_assignments WHERE bin_id = ? AND item_id = ?')
      .pluck()
      .get(destBinId, itemId) ?? 1;

  const td = todayStr();
  const rows = db()
    .prepare(
      `SELECT sb.bin_id, sb.lot_id, sb.qty_milli,
              b.code AS bin_code, z.code AS zone_code,
              COALESCE(a.priority, 999) AS pog_priority,
              lt.lot_no, lt.exp_date, lt.status AS lot_status,
              (SELECT MIN(sl.posting_date) FROM stock_ledger sl
               WHERE sl.warehouse_id = sb.warehouse_id AND sl.bin_id = sb.bin_id
                 AND sl.item_id = sb.item_id AND sl.lot_id IS sb.lot_id AND sl.qty_in_milli > 0) AS first_in_date
       FROM stock_balances sb
       JOIN bins b ON b.id = sb.bin_id
       JOIN zones z ON z.id = b.zone_id
       LEFT JOIN item_bin_assignments a ON a.bin_id = sb.bin_id AND a.item_id = sb.item_id
       LEFT JOIN lots lt ON lt.id = sb.lot_id
       WHERE sb.warehouse_id = ? AND sb.item_id = ? AND sb.bin_id <> ?
         AND sb.qty_milli > 0 AND b.status = 'active'
         AND (sb.lot_id IS NULL OR (lt.status = 'available' AND (lt.exp_date IS NULL OR lt.exp_date >= ?)))
       ORDER BY
         CASE WHEN COALESCE(a.priority, 999) > ? THEN 0 ELSE 1 END ASC,
         COALESCE(a.priority, 999) DESC,
         CASE WHEN lt.exp_date IS NULL THEN 1 ELSE 0 END ASC,
         lt.exp_date ASC,
         COALESCE(first_in_date, '9999-12-31') ASC,
         b.code ASC, sb.lot_id ASC
       LIMIT ?`,
    )
    .all(warehouseId, itemId, destBinId, td, destPriority, limit);

  return rows.map((row) => ({
    binId: row.bin_id, binCode: row.bin_code, zoneCode: row.zone_code,
    lotId: row.lot_id ?? null, lotNo: row.lot_no ?? null, expDate: row.exp_date ?? null, qty: fromMilli(row.qty_milli),
  }));
}

/**
 * G5: Gọi bên trong transaction ghi sổ / nhận chuyển kho sau khi cập nhật `stock_balances`.
 * `touchedKeys`: mảng `{ warehouseId, binId, itemId }` (các cặp ô + mặt hàng vừa biến động tồn).
 * - Nếu ô có POG với `min_packs > 0`:
 *   - `currentPacks < min_packs` → tạo việc bổ sung `open` (hoặc cập nhật `current_packs`, `needed_packs`, nguồn gợi ý nếu đã có việc mở – KHÔNG tạo trùng).
 *   - `currentPacks >= min_packs` → tự đóng (`status = 'completed'`) việc mở hiện có và ghi nhật ký.
 */
export function syncReplenishmentTasksForBins(touchedKeys, { documentId = null, actorId = null, ip = '' } = {}) {
  const hasTable = !!db().prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'replenishment_tasks'").get();
  if (!hasTable || !touchedKeys?.length) return;

  const unique = new Map();
  for (const t of touchedKeys) {
    if (!t.binId || !t.itemId) continue;
    unique.set(`${t.binId}|${t.itemId}`, t);
  }

  for (const { warehouseId, binId, itemId } of unique.values()) {
    const pog = db()
      .prepare(
        `SELECT a.*, b.warehouse_id, b.code AS bin_code, b.width_cm, b.depth_cm, b.height_cm,
                i.code AS item_code, i.pack_qty_milli, i.pack_length_cm, i.pack_width_cm, i.pack_height_cm, i.pack_max_stack
         FROM item_bin_assignments a
         JOIN bins b ON b.id = a.bin_id
         JOIN items i ON i.id = a.item_id
         WHERE a.bin_id = ? AND a.item_id = ?`,
      )
      .get(binId, itemId);
    if (!pog || !(pog.min_packs > 0)) continue;

    const whId = warehouseId ?? pog.warehouse_id;
    const maxPacks = pog.max_packs ?? calcSuggestedMaxPacks(pog, pog) ?? pog.min_packs;
    const curQtyMilli =
      db()
        .prepare('SELECT COALESCE(SUM(qty_milli), 0) FROM stock_balances WHERE bin_id = ? AND item_id = ? AND qty_milli > 0')
        .pluck()
        .get(binId, itemId) ?? 0;
    const currentPacks = calcPackCount(curQtyMilli, pog.pack_qty_milli);
    if (currentPacks === null) continue;

    const openTask = db()
      .prepare("SELECT * FROM replenishment_tasks WHERE bin_id = ? AND item_id = ? AND status = 'open'")
      .get(binId, itemId);

    if (currentPacks < pog.min_packs) {
      const neededPacks = Math.max(1, maxPacks - currentPacks);
      const src = findReplenishmentSource(whId, binId, itemId);
      if (openTask) {
        db()
          .prepare(
            `UPDATE replenishment_tasks
             SET current_packs = ?, min_packs = ?, max_packs = ?, needed_packs = ?,
                 suggested_source_bin_id = ?, suggested_lot_id = ?, updated_at = ${NOW}
             WHERE id = ?`,
          )
          .run(currentPacks, pog.min_packs, maxPacks, neededPacks, src?.binId ?? null, src?.lotId ?? null, openTask.id);
      } else {
        const taskId = Number(
          db()
            .prepare(
              `INSERT INTO replenishment_tasks
                (warehouse_id, bin_id, item_id, status, current_packs, min_packs, max_packs, needed_packs,
                 suggested_source_bin_id, suggested_lot_id, trigger_doc_id)
               VALUES (?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(whId, binId, itemId, currentPacks, pog.min_packs, maxPacks, neededPacks, src?.binId ?? null, src?.lotId ?? null, documentId)
            .lastInsertRowid,
        );
        writeAudit({
          userId: actorId,
          action: 'REPLENISHMENT_TASK_CREATE',
          entity: 'replenishment_tasks',
          entityId: taskId,
          after: {
            warehouseId: whId,
            binId,
            binCode: pog.bin_code,
            itemId,
            itemCode: pog.item_code,
            currentPacks,
            minPacks: pog.min_packs,
            maxPacks,
            neededPacks,
            suggestedSourceBinId: src?.binId ?? null,
            suggestedSourceBinCode: src?.binCode ?? null,
            triggerDocId: documentId,
          },
          ip,
        });
      }
    } else if (openTask) {
      db()
        .prepare(
          `UPDATE replenishment_tasks
           SET status = 'completed', current_packs = ?, needed_packs = 0,
               closed_doc_id = ?, closed_at = ${NOW}, closed_by = ?, updated_at = ${NOW}
           WHERE id = ?`,
        )
        .run(currentPacks, documentId, actorId, openTask.id);
      writeAudit({
        userId: actorId,
        action: 'REPLENISHMENT_TASK_COMPLETE',
        entity: 'replenishment_tasks',
        entityId: openTask.id,
        before: { status: 'open', currentPacks: openTask.current_packs },
        after: {
          status: 'completed',
          binCode: pog.bin_code,
          itemCode: pog.item_code,
          currentPacks,
          minPacks: pog.min_packs,
          closedDocId: documentId,
        },
        ip,
      });
    }
  }
}
