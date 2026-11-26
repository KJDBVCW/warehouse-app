import { getDb } from '../../db/connection.js';
import { forbidden, notFound, ruleViolation } from '../../core/errors/index.js';
import { fromMilli, toMilli } from '../../core/qty.js';
import { allowedWarehouseIds, assertWarehouseAccess, canUseWarehouse } from '../../core/warehouseScope.js';
import { hasPermission } from '../../core/permissions/index.js';
import { PACK_TYPES, isBinInPogScope, splitQtyToPacks } from '../../core/pog.js';
import { getCompanyInfo, getInventorySummary } from './service.js';

const db = () => getDb();
const todayStr = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);

const DOC_FN = {
  NK: 'INV_RECEIPT',
  XK: 'INV_ISSUE',
  CK: 'INV_TRANSFER',
  LR: 'INV_ASSEMBLY',
  DK: 'OPENING_BALANCE',
};

const DOC_TYPE_LABELS = {
  NK: 'Phiếu nhập kho',
  XK: 'Phiếu xuất kho',
  CK: 'Phiếu chuyển kho',
  LR: 'Lắp ráp / tháo dỡ',
  DK: 'Số dư đầu kỳ',
};

function addDaysIso(isoDate, days) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function getGroupAndDescendants(groupId) {
  return db()
    .prepare(
      `WITH RECURSIVE t(id) AS (SELECT ? UNION ALL SELECT g.id FROM item_groups g JOIN t ON g.parent_id = t.id)
       SELECT id FROM t`,
    )
    .pluck()
    .all(groupId);
}

function formatPackDisplay(qtyMilli, packQtyMilli, packType, baseUnitCode) {
  const split = splitQtyToPacks(qtyMilli, packQtyMilli);
  if (split.fullPacks === null) return '—';
  const packLabel = packType ? PACK_TYPES[packType] ?? 'kiện' : 'kiện';
  const parts = [];
  if (split.fullPacks > 0 || split.remainderQty === 0) {
    parts.push(`${split.fullPacks} ${packLabel}`);
  }
  if (split.remainderQty > 0) {
    parts.push(`${split.remainderQty} ${baseUnitCode} lẻ`);
  }
  return parts.join(' + ');
}

/** Cộng dồn số lượng theo từng ĐVT (tuyệt đối không cộng lẫn các ĐVT khác nhau). */
function aggregateByUnit(rows) {
  const map = new Map();
  for (const r of rows) {
    const key = r.baseUnitCode;
    const cur = map.get(key) ?? {
      unitCode: key,
      unitName: r.baseUnitName || key,
      qtyMilli: 0,
      rowCount: 0,
    };
    cur.qtyMilli += r._qtyMilli;
    cur.rowCount += 1;
    map.set(key, cur);
  }
  return [...map.values()]
    .sort((a, b) => a.unitCode.localeCompare(b.unitCode))
    .map((u) => ({
      unitCode: u.unitCode,
      unitName: u.unitName,
      qty: fromMilli(u.qtyMilli),
      rowCount: u.rowCount,
    }));
}

/**
 * GĐ6D Phần 3: Báo cáo "Tồn theo vị trí".
 * - Tính thẳng từ sổ kho `stock_ledger` (chỉ phiếu đã ghi sổ, theo ngày chốt `asOfDate`).
 * - Hàng ở khu nhận hàng hoặc khu chưa có kệ hiện thành nhóm riêng "Chưa xếp vào ô lưu trữ".
 * - Cuối mỗi kho có dòng đối chiếu: tổng các ô phải bằng tồn kho theo báo cáo Nhập – Xuất – Tồn cùng ngày.
 *   Nếu lệch → đánh dấu đỏ + `hasReconciliationError = true` + chặn xuất Excel/PDF.
 * - Hàng đi đường (từ `in_transit_ledger`) hiện thành bảng riêng, ghi rõ từ kho nào sang kho nào.
 */
export function getStockByLocation(filters = {}, actor) {
  const asOfDate = filters.asOfDate || todayStr();
  const expiringWithinDays = filters.expiringWithinDays ?? 30;
  const expiringCutoff = addDaysIso(asOfDate, expiringWithinDays);

  // 1. Xác định danh sách kho được phép xem & áp bộ lọc warehouseIds / zoneId / rackId / binId
  const allowed = allowedWarehouseIds(actor);
  let targetWhIds = null;

  if (filters.warehouseIds?.length) {
    const uniq = [...new Set(filters.warehouseIds)];
    for (const wid of uniq) assertWarehouseAccess(actor, wid);
    targetWhIds = uniq;
  } else {
    targetWhIds = allowed; // null = mọi kho (ADMIN)
  }

  // Nếu lọc theo binId / rackId / zoneId mà không truyền warehouseIds thì kiểm tra quyền kho của đối tượng đó
  let resolvedZone = null;
  let resolvedRack = null;
  let resolvedBin = null;
  if (filters.binId) {
    resolvedBin = db().prepare('SELECT id, code, warehouse_id, zone_id, rack_id FROM bins WHERE id = ?').get(filters.binId);
    if (!resolvedBin) throw notFound('Không tìm thấy ô vị trí.');
    assertWarehouseAccess(actor, resolvedBin.warehouse_id);
    if (!filters.warehouseIds?.length) targetWhIds = [resolvedBin.warehouse_id];
  }
  if (filters.rackId) {
    resolvedRack = db().prepare('SELECT id, code, warehouse_id, zone_id FROM racks WHERE id = ?').get(filters.rackId);
    if (!resolvedRack) throw notFound('Không tìm thấy kệ.');
    assertWarehouseAccess(actor, resolvedRack.warehouse_id);
    if (!filters.warehouseIds?.length && !resolvedBin) targetWhIds = [resolvedRack.warehouse_id];
  }
  if (filters.zoneId) {
    resolvedZone = db().prepare('SELECT id, code, name, warehouse_id FROM zones WHERE id = ?').get(filters.zoneId);
    if (!resolvedZone) throw notFound('Không tìm thấy khu.');
    assertWarehouseAccess(actor, resolvedZone.warehouse_id);
    if (!filters.warehouseIds?.length && !resolvedBin && !resolvedRack) targetWhIds = [resolvedZone.warehouse_id];
  }

  const company = getCompanyInfo();
  const whList =
    targetWhIds === null
      ? db().prepare('SELECT * FROM warehouses ORDER BY code').all()
      : targetWhIds.length
        ? db()
            .prepare(`SELECT * FROM warehouses WHERE id IN (${targetWhIds.map(() => '?').join(',')}) ORDER BY code`)
            .all(...targetWhIds)
        : [];
  const whById = new Map(whList.map((w) => [w.id, w]));
  const whIds = whList.map((w) => w.id);

  // Mô tả bộ lọc thân thiện để in lên đầu Excel / PDF
  const filterLabels = [];
  if (filters.warehouseIds?.length) {
    filterLabels.push(`Kho: ${whList.map((w) => w.code).join(', ')}`);
  } else if (resolvedBin || resolvedRack || resolvedZone) {
    filterLabels.push(`Kho: ${whList.map((w) => w.code).join(', ')}`);
  } else {
    filterLabels.push('Kho: Tất cả kho được phân quyền');
  }
  if (resolvedZone) filterLabels.push(`Khu: ${resolvedZone.code}`);
  if (resolvedRack) filterLabels.push(`Kệ: ${resolvedRack.code}`);
  if (resolvedBin) filterLabels.push(`Ô: ${resolvedBin.code}`);
  if (filters.groupId) {
    const g = db().prepare('SELECT code, name FROM item_groups WHERE id = ?').get(filters.groupId);
    if (g) filterLabels.push(`Nhóm hàng: ${g.code} – ${g.name}`);
  }
  if (filters.itemId) {
    const it = db().prepare('SELECT code, name FROM items WHERE id = ?').get(filters.itemId);
    if (it) filterLabels.push(`Mặt hàng: ${it.code} – ${it.name}`);
  }
  if (filters.lotId) {
    const lt = db().prepare('SELECT lot_no FROM lots WHERE id = ?').get(filters.lotId);
    if (lt) filterLabels.push(`Lô: ${lt.lot_no}`);
  } else if (filters.lotQ) {
    filterLabels.push(`Lô chứa: "${filters.lotQ}"`);
  }
  if (filters.wrongPogOnly) filterLabels.push('Chỉ hàng sai POG');
  if (filters.expiringOrExpiredOnly) filterLabels.push(`Lô sắp hết hạn (≤ ${expiringWithinDays} ngày) / đã hết hạn`);

  if (!whIds.length) {
    return {
      company,
      asOfDate,
      expiringWithinDays,
      filterSummary: filterLabels.join(' | '),
      hasReconciliationError: false,
      canExport: true,
      warehouses: [],
      grandTotalsByUnit: [],
      inTransit: { rows: [], totalsByUnit: [] },
      totalRows: 0,
    };
  }

  // 2. Lấy toàn bộ tồn theo vị trí từ stock_ledger cho các kho mục tiêu tại ngày chốt `asOfDate`
  //    (join b.warehouse_id = sl.warehouse_id để mọi sai lệch kho/ô lộ ngay ở bước đối chiếu với NXT)
  const phWh = whIds.map(() => '?').join(',');
  const rawBinStocks = db()
    .prepare(
      `SELECT sl.warehouse_id, sl.bin_id, sl.item_id, sl.lot_id,
              SUM(sl.qty_in_milli - sl.qty_out_milli) AS qty_milli,
              MAX(CASE WHEN sl.qty_in_milli > 0 THEN sl.posting_date ELSE NULL END) AS last_in_date,
              b.code AS bin_code, b.zone_id, b.rack_id, b.level_no, b.bay_no, b.bin_type,
              b.width_cm, b.depth_cm, b.height_cm,
              z.code AS zone_code, z.name AS zone_name, z.type AS zone_type,
              rk.code AS rack_code,
              i.code AS item_code, i.name AS item_name, i.group_id,
              i.pack_type, i.pack_qty_milli,
              u.code AS base_unit_code, u.name AS base_unit_name,
              lt.lot_no, lt.exp_date, lt.status AS lot_status
       FROM stock_ledger sl
       JOIN inventory_documents d ON d.id = sl.document_id
       JOIN bins b ON b.id = sl.bin_id AND b.warehouse_id = sl.warehouse_id
       JOIN zones z ON z.id = b.zone_id
       LEFT JOIN racks rk ON rk.id = b.rack_id
       JOIN items i ON i.id = sl.item_id
       JOIN units u ON u.id = i.base_unit_id
       LEFT JOIN lots lt ON lt.id = sl.lot_id
       WHERE d.status = 'posted'
         AND sl.posting_date <= ?
         AND sl.warehouse_id IN (${phWh})
       GROUP BY sl.warehouse_id, sl.bin_id, sl.item_id, sl.lot_id
       HAVING SUM(sl.qty_in_milli - sl.qty_out_milli) <> 0
       ORDER BY sl.warehouse_id, z.code ASC, COALESCE(rk.code, 'ZZZZ') ASC,
                COALESCE(b.level_no, 0) ASC, COALESCE(b.bay_no, 0) ASC, b.code ASC,
                i.code ASC, COALESCE(lt.exp_date, '9999-12-31') ASC, COALESCE(lt.lot_no, '') ASC`,
    )
    .all(asOfDate, ...whIds);

  // Khu nào đã có kệ đang hoạt động
  const zonesWithRacks = new Set(
    db()
      .prepare(`SELECT DISTINCT zone_id FROM racks WHERE warehouse_id IN (${phWh}) AND status = 'active'`)
      .pluck()
      .all(...whIds),
  );

  // Tập POG hiện hành (bin_id|item_id)
  const pogSet = new Set(
    db()
      .prepare(
        `SELECT a.bin_id || '|' || a.item_id
         FROM item_bin_assignments a
         JOIN bins b ON b.id = a.bin_id
         WHERE b.warehouse_id IN (${phWh})`,
      )
      .pluck()
      .all(...whIds),
  );

  // 3. Làm giàu từng dòng tồn vị trí + tính tổng toàn kho (để đối chiếu với NXT)
  const fullRowsByWh = new Map();
  for (const wid of whIds) fullRowsByWh.set(wid, []);

  for (const r of rawBinStocks) {
    const wh = whById.get(r.warehouse_id);
    if (!wh) continue;

    const isUnassignedStorage = r.zone_type === 'receiving' || (r.rack_id == null && !zonesWithRacks.has(r.zone_id));
    const inPogScope = isBinInPogScope(
      { id: r.bin_id, rack_id: r.rack_id, bin_type: r.bin_type, width_cm: r.width_cm, depth_cm: r.depth_cm, height_cm: r.height_cm },
      { id: r.zone_id, type: r.zone_type },
      wh,
    );
    const hasPog = pogSet.has(`${r.bin_id}|${r.item_id}`);
    const isWrongPog = inPogScope && !hasPog;
    const isPogValid = inPogScope ? hasPog : null;
    const pogLabel = !inPogScope ? '—' : hasPog ? 'Có' : 'Không';

    const isExpired = !!(r.lot_id && (r.lot_status === 'expired' || (r.exp_date && r.exp_date < asOfDate)));
    const isExpiringSoon = !!(r.lot_id && !isExpired && r.exp_date && r.exp_date <= expiringCutoff);
    const isExpiringOrExpired = isExpired || isExpiringSoon;

    const split = splitQtyToPacks(r.qty_milli, r.pack_qty_milli);

    const rowObj = {
      warehouseId: r.warehouse_id,
      warehouseCode: wh.code,
      warehouseName: wh.name,
      zoneId: r.zone_id,
      zoneCode: r.zone_code,
      zoneName: r.zone_name,
      zoneType: r.zone_type,
      isUnassignedStorage,
      rackId: r.rack_id ?? null,
      rackCode: r.rack_code ?? null,
      levelNo: r.level_no ?? null,
      bayNo: r.bay_no ?? null,
      binId: r.bin_id,
      binCode: r.bin_code,
      itemId: r.item_id,
      itemCode: r.item_code,
      itemName: r.item_name,
      groupId: r.group_id ?? null,
      baseUnitCode: r.base_unit_code,
      baseUnitName: r.base_unit_name,
      lotId: r.lot_id ?? null,
      lotNo: r.lot_no ?? null,
      expDate: r.exp_date ?? null,
      lotStatus: r.lot_status ?? null,
      isExpired,
      isExpiringSoon,
      isExpiringOrExpired,
      qty: fromMilli(r.qty_milli),
      _qtyMilli: r.qty_milli,
      fullPacks: split.fullPacks,
      remainderQty: split.remainderQty,
      totalPacks: split.totalPacks,
      packDisplay: formatPackDisplay(r.qty_milli, r.pack_qty_milli, r.pack_type, r.base_unit_code),
      isPogApplicable: inPogScope,
      isPogValid,
      isWrongPog,
      pogLabel,
      lastInDate: r.last_in_date ?? null,
    };

    fullRowsByWh.get(r.warehouse_id).push(rowObj);
  }

  // 4. Đối chiếu cuối mỗi kho: tổng toàn bộ các ô (ô lưu trữ + "Chưa xếp vào ô lưu trữ")
  //    so với tồn kho theo báo cáo Nhập – Xuất – Tồn cùng ngày `asOfDate`
  const reconciliationByWh = new Map();
  let hasReconciliationError = false;

  for (const wh of whList) {
    const whAllRows = fullRowsByWh.get(wh.id) ?? [];
    const locByItem = new Map();
    for (const r of whAllRows) {
      const cur = locByItem.get(r.itemId) ?? {
        itemId: r.itemId,
        itemCode: r.itemCode,
        unitCode: r.baseUnitCode,
        qtyMilli: 0,
      };
      cur.qtyMilli += r._qtyMilli;
      locByItem.set(r.itemId, cur);
    }

    const nxtSummary = getInventorySummary(
      { from: '1900-01-01', to: asOfDate, warehouseId: wh.id, groupByWarehouse: true },
      actor,
    );
    const nxtByItem = new Map();
    for (const nr of nxtSummary.rows) {
      const m = toMilli(nr.closingQty) ?? 0;
      if (m !== 0) {
        nxtByItem.set(nr.itemId, {
          itemId: nr.itemId,
          itemCode: nr.itemCode,
          unitCode: nr.baseUnitCode,
          qtyMilli: m,
        });
      }
    }

    const allItemIds = new Set([...locByItem.keys(), ...nxtByItem.keys()]);
    const itemMismatches = [];
    const byUnitMap = new Map();

    for (const iid of allItemIds) {
      const loc = locByItem.get(iid);
      const nxt = nxtByItem.get(iid);
      const unitCode = loc?.unitCode ?? nxt?.unitCode ?? '';
      const locMilli = loc?.qtyMilli ?? 0;
      const nxtMilli = nxt?.qtyMilli ?? 0;
      const diffMilli = locMilli - nxtMilli;

      const uRec = byUnitMap.get(unitCode) ?? { unitCode, byLocationMilli: 0, byNxtMilli: 0, hasItemMismatch: false };
      uRec.byLocationMilli += locMilli;
      uRec.byNxtMilli += nxtMilli;
      if (diffMilli !== 0) {
        uRec.hasItemMismatch = true;
        itemMismatches.push({
          itemId: iid,
          itemCode: loc?.itemCode ?? nxt?.itemCode ?? String(iid),
          unitCode,
          byLocationQty: fromMilli(locMilli),
          byNxtQty: fromMilli(nxtMilli),
          diffQty: fromMilli(diffMilli),
        });
      }
      byUnitMap.set(unitCode, uRec);
    }

    const isMatched = itemMismatches.length === 0;
    if (!isMatched) hasReconciliationError = true;

    const byUnit = [...byUnitMap.values()]
      .sort((a, b) => a.unitCode.localeCompare(b.unitCode))
      .map((u) => ({
        unitCode: u.unitCode,
        byLocationQty: fromMilli(u.byLocationMilli),
        byNxtQty: fromMilli(u.byNxtMilli),
        diffQty: fromMilli(u.byLocationMilli - u.byNxtMilli),
        isMatched: !u.hasItemMismatch && u.byLocationMilli === u.byNxtMilli,
      }));

    reconciliationByWh.set(wh.id, {
      isMatched,
      byUnit,
      itemMismatches,
      note: isMatched
        ? 'Khớp với báo cáo Nhập – Xuất – Tồn cùng ngày'
        : `LỆCH ĐỐI CHIẾU (${itemMismatches.length} mặt hàng) – không cho phép xuất tệp cho tới khi xử lý sai lệch dữ liệu`,
    });
  }

  // 5. Lọc dòng hiển thị theo bộ lọc chi tiết (khu, kệ, ô, nhóm hàng, mặt hàng, lô, sai POG, sắp hết hạn)
  const groupIdSet = filters.groupId ? new Set(getGroupAndDescendants(filters.groupId)) : null;
  const lotQLower = filters.lotQ ? filters.lotQ.trim().toLowerCase() : null;

  const matchRow = (r) => {
    if (filters.zoneId && r.zoneId !== filters.zoneId) return false;
    if (filters.rackId && r.rackId !== filters.rackId) return false;
    if (filters.binId && r.binId !== filters.binId) return false;
    if (groupIdSet && !groupIdSet.has(r.groupId)) return false;
    if (filters.itemId && r.itemId !== filters.itemId) return false;
    if (filters.lotId && r.lotId !== filters.lotId) return false;
    if (lotQLower && !(r.lotNo && r.lotNo.toLowerCase().includes(lotQLower))) return false;
    if (filters.wrongPogOnly && !r.isWrongPog) return false;
    if (filters.expiringOrExpiredOnly && !r.isExpiringOrExpired) return false;
    return true;
  };

  const warehousesOut = [];
  const allFilteredRows = [];

  for (const wh of whList) {
    const whAll = fullRowsByWh.get(wh.id) ?? [];
    const filtered = whAll.filter(matchRow);
    const recon = reconciliationByWh.get(wh.id);

    // Hiển thị kho nếu có dòng khớp lọc, hoặc kho bị lệch đối chiếu, hoặc người dùng lọc đích danh kho đó
    const explicitlyRequested = !!(filters.warehouseIds?.includes(wh.id) || resolvedZone?.warehouse_id === wh.id || resolvedRack?.warehouse_id === wh.id || resolvedBin?.warehouse_id === wh.id);
    if (filtered.length === 0 && recon.isMatched && !explicitlyRequested) continue;

    allFilteredRows.push(...filtered);

    // Gom nhóm theo Khu (cho ô lưu trữ) và nhóm riêng "Chưa xếp vào ô lưu trữ"
    const zoneGroupsMap = new Map();
    const unassignedRows = [];

    for (const r of filtered) {
      if (r.isUnassignedStorage) {
        unassignedRows.push(r);
      } else {
        const key = `zone:${r.zoneId}`;
        if (!zoneGroupsMap.has(key)) {
          zoneGroupsMap.set(key, {
            groupKey: key,
            isUnassignedStorage: false,
            zoneId: r.zoneId,
            zoneCode: r.zoneCode,
            zoneName: r.zoneName,
            label: `Khu ${r.zoneCode} – ${r.zoneName}`,
            rows: [],
          });
        }
        zoneGroupsMap.get(key).rows.push(r);
      }
    }

    const groups = [...zoneGroupsMap.values()]
      .sort((a, b) => a.zoneCode.localeCompare(b.zoneCode))
      .map((g) => ({
        ...g,
        subtotalsByUnit: aggregateByUnit(g.rows),
        rows: g.rows.map(({ _qtyMilli, ...pub }) => pub),
      }));

    if (unassignedRows.length > 0) {
      groups.push({
        groupKey: `unassigned:${wh.id}`,
        isUnassignedStorage: true,
        zoneId: null,
        zoneCode: null,
        zoneName: null,
        label: 'Chưa xếp vào ô lưu trữ',
        subtotalsByUnit: aggregateByUnit(unassignedRows),
        rows: unassignedRows.map(({ _qtyMilli, ...pub }) => pub),
      });
    }

    warehousesOut.push({
      warehouseId: wh.id,
      warehouseCode: wh.code,
      warehouseName: wh.name,
      warehouseType: wh.type,
      groups,
      rowCount: filtered.length,
      subtotalsByUnit: aggregateByUnit(filtered),
      reconciliation: recon,
    });
  }

  // 6. Hàng đi đường (đang chuyển kho tại ngày chốt `asOfDate`, không thuộc ô nào)
  const inTransitRows = [];
  const hasTransitTable = !!db().prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'in_transit_ledger'").get();
  if (hasTransitTable && !filters.zoneId && !filters.rackId && !filters.binId && !filters.wrongPogOnly) {
    const rawTransit = db()
      .prepare(
        `SELECT tl.transfer_document_id, d.doc_no AS transfer_doc_no,
                MIN(CASE WHEN tl.entry_type = 'ship' THEN tl.posting_date ELSE NULL END) AS ship_date,
                tl.from_warehouse_id, fw.code AS from_warehouse_code, fw.name AS from_warehouse_name,
                tl.to_warehouse_id, tw.code AS to_warehouse_code, tw.name AS to_warehouse_name,
                tl.item_id, i.code AS item_code, i.name AS item_name, i.group_id,
                i.pack_type, i.pack_qty_milli,
                u.code AS base_unit_code, u.name AS base_unit_name,
                tl.lot_id, lt.lot_no, lt.exp_date, lt.status AS lot_status,
                SUM(tl.qty_in_milli - tl.qty_out_milli) AS qty_milli
         FROM in_transit_ledger tl
         JOIN inventory_documents d ON d.id = tl.transfer_document_id
         JOIN warehouses fw ON fw.id = tl.from_warehouse_id
         JOIN warehouses tw ON tw.id = tl.to_warehouse_id
         JOIN items i ON i.id = tl.item_id
         JOIN units u ON u.id = i.base_unit_id
         LEFT JOIN lots lt ON lt.id = tl.lot_id
         WHERE d.status = 'posted' AND tl.posting_date <= ?
         GROUP BY tl.transfer_document_id, tl.from_warehouse_id, tl.to_warehouse_id, tl.item_id, tl.lot_id
         HAVING SUM(tl.qty_in_milli - tl.qty_out_milli) > 0
         ORDER BY ship_date ASC, d.doc_no ASC, i.code ASC`,
      )
      .all(asOfDate);

    const whIdSet = new Set(whIds);
    for (const tr of rawTransit) {
      // Quyền kho BR17: phải có quyền kho đi hoặc kho đến
      if (!canUseWarehouse(actor, tr.from_warehouse_id) && !canUseWarehouse(actor, tr.to_warehouse_id)) continue;
      if (filters.warehouseIds?.length && !whIdSet.has(tr.from_warehouse_id) && !whIdSet.has(tr.to_warehouse_id)) continue;
      if (groupIdSet && !groupIdSet.has(tr.group_id)) continue;
      if (filters.itemId && tr.item_id !== filters.itemId) continue;
      if (filters.lotId && tr.lot_id !== filters.lotId) continue;
      if (lotQLower && !(tr.lot_no && tr.lot_no.toLowerCase().includes(lotQLower))) continue;

      const isExpired = !!(tr.lot_id && (tr.lot_status === 'expired' || (tr.exp_date && tr.exp_date < asOfDate)));
      const isExpiringSoon = !!(tr.lot_id && !isExpired && tr.exp_date && tr.exp_date <= expiringCutoff);
      if (filters.expiringOrExpiredOnly && !(isExpired || isExpiringSoon)) continue;

      inTransitRows.push({
        transferDocId: tr.transfer_document_id,
        transferDocNo: tr.transfer_doc_no,
        shipDate: tr.ship_date ?? null,
        fromWarehouseId: tr.from_warehouse_id,
        fromWarehouseCode: tr.from_warehouse_code,
        fromWarehouseName: tr.from_warehouse_name,
        toWarehouseId: tr.to_warehouse_id,
        toWarehouseCode: tr.to_warehouse_code,
        toWarehouseName: tr.to_warehouse_name,
        itemId: tr.item_id,
        itemCode: tr.item_code,
        itemName: tr.item_name,
        baseUnitCode: tr.base_unit_code,
        baseUnitName: tr.base_unit_name,
        lotId: tr.lot_id ?? null,
        lotNo: tr.lot_no ?? null,
        expDate: tr.exp_date ?? null,
        isExpired,
        isExpiringSoon,
        qty: fromMilli(tr.qty_milli),
        _qtyMilli: tr.qty_milli,
        packDisplay: formatPackDisplay(tr.qty_milli, tr.pack_qty_milli, tr.pack_type, tr.base_unit_code),
        canOpen: hasPermission(actor, 'INV_TRANSFER', 'view'),
      });
    }
  }

  return {
    company,
    asOfDate,
    expiringWithinDays,
    filterSummary: filterLabels.join(' | '),
    hasReconciliationError,
    canExport: !hasReconciliationError,
    warehouses: warehousesOut,
    grandTotalsByUnit: aggregateByUnit(allFilteredRows),
    inTransit: {
      rows: inTransitRows.map(({ _qtyMilli, ...pub }) => pub),
      totalsByUnit: aggregateByUnit(inTransitRows),
    },
    totalRows: allFilteredRows.length,
  };
}

/**
 * GĐ6D Phần 3.5: Xem nguồn — danh sách phiếu đã ghi sổ tạo nên số tồn của một dòng (Kho + Ô + Mặt hàng + Lô) tới ngày chốt.
 */
export function getStockLocationSources({ warehouseId, binId, itemId, lotId = null, asOfDate }, actor) {
  if (!hasPermission(actor, 'REPORT', 'view')) {
    throw forbidden('Bạn không có quyền xem báo cáo tồn theo vị trí.');
  }
  assertWarehouseAccess(actor, warehouseId);
  const cutoff = asOfDate || todayStr();

  const bin = db()
    .prepare(
      `SELECT b.id, b.code, z.code AS zone_code, w.code AS warehouse_code, w.name AS warehouse_name
       FROM bins b JOIN zones z ON z.id = b.zone_id JOIN warehouses w ON w.id = b.warehouse_id
       WHERE b.id = ? AND b.warehouse_id = ?`,
    )
    .get(binId, warehouseId);
  if (!bin) throw notFound('Không tìm thấy ô vị trí thuộc kho đã chọn.');

  const item = db()
    .prepare('SELECT i.id, i.code, i.name, u.code AS base_unit_code FROM items i JOIN units u ON u.id = i.base_unit_id WHERE i.id = ?')
    .get(itemId);
  if (!item) throw notFound('Không tìm thấy mặt hàng.');

  const lot = lotId ? db().prepare('SELECT id, lot_no, exp_date FROM lots WHERE id = ?').get(lotId) : null;

  const entries = db()
    .prepare(
      `SELECT sl.id AS ledger_id, sl.posting_date, sl.qty_in_milli, sl.qty_out_milli,
              d.id AS document_id, d.doc_no, d.doc_type, d.reason, d.note
       FROM stock_ledger sl
       JOIN inventory_documents d ON d.id = sl.document_id
       WHERE d.status = 'posted'
         AND sl.warehouse_id = ?
         AND sl.bin_id = ?
         AND sl.item_id = ?
         AND sl.lot_id IS ?
         AND sl.posting_date <= ?
       ORDER BY sl.posting_date ASC, sl.id ASC`,
    )
    .all(warehouseId, binId, itemId, lotId ?? null, cutoff);

  let runningMilli = 0;
  const rows = entries.map((e) => {
    const netMilli = e.qty_in_milli - e.qty_out_milli;
    runningMilli += netMilli;
    const fn = DOC_FN[e.doc_type];
    return {
      ledgerId: e.ledger_id,
      documentId: e.document_id,
      docNo: e.doc_no,
      docType: e.doc_type,
      docTypeLabel: DOC_TYPE_LABELS[e.doc_type] ?? e.doc_type,
      reason: e.reason,
      postingDate: e.posting_date,
      direction: e.qty_in_milli > 0 ? 'in' : 'out',
      directionLabel: e.qty_in_milli > 0 ? 'Nhập' : 'Xuất',
      qtyIn: fromMilli(e.qty_in_milli),
      qtyOut: fromMilli(e.qty_out_milli),
      netQty: fromMilli(netMilli),
      runningQty: fromMilli(runningMilli),
      unitCode: item.base_unit_code,
      note: e.note ?? '',
      canOpen: !!(fn && hasPermission(actor, fn, 'view')),
    };
  });

  return {
    asOfDate: cutoff,
    warehouse: { id: warehouseId, code: bin.warehouse_code, name: bin.warehouse_name },
    bin: { id: bin.id, code: bin.code, zoneCode: bin.zone_code },
    item: { id: item.id, code: item.code, name: item.name, baseUnitCode: item.base_unit_code },
    lot: lot ? { id: lot.id, lotNo: lot.lot_no, expDate: lot.exp_date } : null,
    closingQty: fromMilli(runningMilli),
    rows,
  };
}

/** Chặn xuất tệp nếu báo cáo có chênh lệch đối chiếu với NXT cùng ngày (GĐ6D Phần 3.2). */
export function assertLocationReportExportable(report) {
  if (report.hasReconciliationError) {
    throw ruleViolation(
      'BR-RPT1_RECONCILIATION_MISMATCH',
      'Báo cáo Tồn theo vị trí đang có chênh lệch đối chiếu với báo cáo Nhập – Xuất – Tồn cùng ngày, không cho phép xuất tệp. Cần kiểm tra và xử lý lỗi dữ liệu trước.',
    );
  }
}
