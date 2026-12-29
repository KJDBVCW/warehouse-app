import { getDb } from '../../db/connection.js';
import { ruleViolation, badRequest } from '../../core/errors/index.js';
import { fromMilli } from '../../core/qty.js';
import { ensureYear } from '../../core/periods.js';
import { createBackup } from '../../core/backup.js';
import { writeAudit } from '../../core/audit.js';
import {
  applyCostingLedgerUpdates,
  assertNoCostingInProgress,
  setCostingInProgress,
} from '../../core/posting/index.js';

const db = () => getDb();
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const DEFAULT_MAX_ITERATIONS = 100;
const CONVERGENCE_EPSILON_VND = 1; // Chênh lệch tổng < 1 đồng

function pad2(n) {
  return String(n).padStart(2, '0');
}

function lastDayOfMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function monthRange(year, month) {
  const m = pad2(month);
  const d = pad2(lastDayOfMonth(year, month));
  return { start: `${year}-${m}-01`, end: `${year}-${m}-${d}`, ym: year * 100 + month };
}

function prevPeriodYm(ym) {
  const year = Math.floor(ym / 100);
  const month = ym % 100;
  return month === 1 ? (year - 1) * 100 + 12 : year * 100 + (month - 1);
}

function monthsBetween(fromDate, toDate) {
  const y1 = Number(fromDate.slice(0, 4));
  const m1 = Number(fromDate.slice(5, 7));
  const y2 = Number(toDate.slice(0, 4));
  const m2 = Number(toDate.slice(5, 7));
  const res = [];
  let y = y1;
  let m = m1;
  while (y < y2 || (y === y2 && m <= m2)) {
    res.push({ year: y, month: m, ...monthRange(y, m) });
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return res;
}

function resolveDateRange(input) {
  if (input.fromDate && input.toDate) {
    return { fromDate: input.fromDate, toDate: input.toDate };
  }
  const { start, end } = monthRange(input.year, input.month);
  return { fromDate: start, toDate: end };
}

function poolKey(itemId, whId) {
  return `${itemId}|${whId ?? 0}`;
}

/**
 * Tính giá bình quân gia quyền cuối kỳ cho 1 tháng (`monthInfo`).
 * Chạy bên trong transaction chung của lần tính giá; trả về danh sách bản ghi cập nhật
 * cho `core/posting/applyCostingLedgerUpdates` và kết quả `period_item_costs`.
 */
function calculateSingleMonth({
  monthInfo,
  fromDate,
  toDate,
  scope,
  selectedItemIds,
  byWarehouseMode,
  allItemsById,
  warehouseIds,
  prevMonthCarriedMap,
  maxIterations,
  auditMeta,
}) {
  const { year, month, start: mStart, end: mEnd, ym } = monthInfo;
  const basisEnd = toDate < mEnd ? toDate : mEnd;
  const updStart = fromDate > mStart ? fromDate : mStart;
  const updEnd = basisEnd;
  const prevYm = prevPeriodYm(ym);

  const byWhOf = (item) =>
    byWarehouseMode === 'by_warehouse'
      ? true
      : byWarehouseMode === 'company_wide'
        ? false
        : !!item.costing_by_warehouse;

  const isSelectedItem = (itemId) => scope === 'all' || selectedItemIds.has(itemId);

  // 1. Đọc toàn bộ dòng sổ kho trong tháng [mStart, basisEnd] kèm thông tin chứng từ & dòng
  const rows = db()
    .prepare(
      `SELECT sl.*,
              d.doc_no, d.doc_type, d.reason, d.source_type, d.source_id,
              d.warehouse_id AS doc_warehouse_id, d.dest_warehouse_id AS doc_dest_warehouse_id,
              dl.keep_manual_cost, dl.line_role, dl.ratio, dl.qty_milli AS doc_line_qty_milli,
              dl.base_qty_milli AS doc_line_base_qty_milli
       FROM stock_ledger sl
       JOIN inventory_documents d ON d.id = sl.document_id
       JOIN inventory_document_lines dl ON dl.id = sl.line_id
       WHERE sl.posting_date >= ? AND sl.posting_date <= ?
       ORDER BY sl.posting_date ASC, CASE WHEN sl.qty_in_milli > 0 THEN 0 ELSE 1 END ASC, sl.id ASC`,
    )
    .all(mStart, basisEnd);

  // Tập các mặt hàng liên quan trong tháng (hoặc có tồn đầu)
  const itemIdsWithLedger = new Set(rows.map((r) => r.item_id));
  const openLedgerBefore = db()
    .prepare(
      `SELECT sl.item_id, sl.warehouse_id, d.doc_type, d.reason,
              COALESCE(SUM(sl.qty_in_milli - sl.qty_out_milli), 0) AS qty_milli,
              COALESCE(SUM(sl.value_in - sl.value_out), 0) AS value
       FROM stock_ledger sl
       JOIN inventory_documents d ON d.id = sl.document_id
       WHERE sl.posting_date < ?
       GROUP BY sl.item_id, sl.warehouse_id, d.doc_type, d.reason`,
    )
    .all(mStart);
  const hasTransitTable = !!db().prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'in_transit_ledger'").get();
  const openLossBeforeByItem = new Map();
  if (hasTransitTable) {
    const openLosses = db()
      .prepare(
        `SELECT item_id, COALESCE(SUM(qty_out_milli), 0) AS qty_milli, COALESCE(SUM(value_out), 0) AS value
         FROM in_transit_ledger
         WHERE entry_type = 'loss' AND posting_date < ?
         GROUP BY item_id`,
      )
      .all(mStart);
    for (const ol of openLosses) {
      openLossBeforeByItem.set(ol.item_id, { qtyMilli: ol.qty_milli, value: ol.value });
      if (ol.qty_milli !== 0 || ol.value !== 0) itemIdsWithLedger.add(ol.item_id);
    }
  }
  for (const o of openLedgerBefore) {
    if (o.qty_milli !== 0 || o.value !== 0) itemIdsWithLedger.add(o.item_id);
  }
  if (scope === 'selected') {
    for (const id of selectedItemIds) itemIdsWithLedger.add(id);
  }

  // Đọc period_item_costs của tháng trước (nếu có và kỳ trước đã tính/khóa)
  const prevPeriodRow = db()
    .prepare('SELECT lock_status, costing_status FROM periods WHERE year = ? AND month = ?')
    .get(Math.floor(prevYm / 100), prevYm % 100);
  const usePrevTable =
    prevMonthCarriedMap !== null ||
    (prevPeriodRow && (prevPeriodRow.lock_status === 'locked' || prevPeriodRow.costing_status === 'costed'));

  const prevCostMap = new Map();
  if (prevMonthCarriedMap) {
    for (const [k, v] of prevMonthCarriedMap.entries()) prevCostMap.set(k, v);
  } else if (usePrevTable) {
    const prevRows = db()
      .prepare('SELECT * FROM period_item_costs WHERE period_ym = ?')
      .all(prevYm);
    for (const pr of prevRows) {
      prevCostMap.set(poolKey(pr.item_id, pr.by_warehouse ? pr.warehouse_id : null), {
        closingQtyMilli: pr.closing_qty_milli,
        closingValue: pr.closing_value,
        unitCost: pr.unit_cost,
      });
    }
  }

  // Fallback đơn giá tháng gần nhất trước ym (khi SL mẫu = 0)
  const lastKnownPriceMap = new Map();
  const latestPrevCosts = db()
    .prepare(
      `SELECT p1.item_id, p1.warehouse_id, p1.by_warehouse, p1.unit_cost
       FROM period_item_costs p1
       WHERE p1.period_ym < ?
         AND p1.period_ym = (
           SELECT MAX(p2.period_ym) FROM period_item_costs p2
           WHERE p2.item_id = p1.item_id AND COALESCE(p2.warehouse_id, 0) = COALESCE(p1.warehouse_id, 0) AND p2.period_ym < ?
         )`,
    )
    .all(ym, ym);
  for (const r of latestPrevCosts) {
    lastKnownPriceMap.set(poolKey(r.item_id, r.by_warehouse ? r.warehouse_id : null), r.unit_cost);
  }
  if (prevMonthCarriedMap) {
    for (const [k, v] of prevMonthCarriedMap.entries()) {
      if (v.unitCost > 0) lastKnownPriceMap.set(k, v.unitCost);
    }
  }

  // Gom tồn đầu từ stock_ledger < mStart cho từng pool
  // Với mặt hàng không theo kho: loại CK nội bộ và trừ hao hụt vận chuyển (entry_type = 'loss')
  const openFromLedgerByPool = new Map();
  for (const o of openLedgerBefore) {
    const item = allItemsById.get(o.item_id);
    if (!item) continue;
    const bw = byWhOf(item);
    if (!bw && o.doc_type === 'CK') continue;
    if (bw && o.doc_type === 'CK' && o.reason === 'relocate') continue;
    const whKey = bw ? o.warehouse_id : null;
    const k = poolKey(o.item_id, whKey);
    const cur = openFromLedgerByPool.get(k) ?? { qtyMilli: 0, value: 0 };
    cur.qtyMilli += o.qty_milli;
    cur.value += o.value;
    openFromLedgerByPool.set(k, cur);
  }
  for (const [itemId, loss] of openLossBeforeByItem.entries()) {
    const item = allItemsById.get(itemId);
    if (!item || byWhOf(item)) continue;
    const k = poolKey(itemId, null);
    const cur = openFromLedgerByPool.get(k) ?? { qtyMilli: 0, value: 0 };
    cur.qtyMilli -= loss.qtyMilli;
    cur.value -= loss.value;
    openFromLedgerByPool.set(k, cur);
  }

  // Xây dựng danh sách pools (itemId, whId)
  const pools = new Map();
  const ensurePool = (itemId, whId) => {
    const item = allItemsById.get(itemId);
    if (!item) return null;
    const bw = byWhOf(item);
    const effWhId = bw ? whId : null;
    const k = poolKey(itemId, effWhId);
    if (!pools.has(k)) {
      const carried = prevCostMap.get(k);
      const fromLedger = openFromLedgerByPool.get(k) ?? { qtyMilli: 0, value: 0 };
      const openQtyMilli = carried ? carried.closingQtyMilli : fromLedger.qtyMilli;
      const openValue = carried ? carried.closingValue : fromLedger.value;
      const prevPrice =
        (carried && carried.unitCost > 0 ? carried.unitCost : null) ??
        (lastKnownPriceMap.get(k) > 0 ? lastKnownPriceMap.get(k) : null) ??
        (openQtyMilli > 0 ? openValue / fromMilli(openQtyMilli) : null);
      const fallbackUnitCost = prevPrice > 0 ? prevPrice : item.planned_cost > 0 ? item.planned_cost : 0;

      pools.set(k, {
        key: k,
        itemId,
        warehouseId: effWhId,
        byWarehouse: bw,
        item,
        selected: isSelectedItem(itemId),
        openQtyMilli,
        openValue,
        fallbackUnitCost,
        unitCost: fallbackUnitCost,
        rows: [],
      });
    }
    return pools.get(k);
  };

  for (const o of openLedgerBefore) {
    if (o.qty_milli !== 0 || o.value !== 0) ensurePool(o.item_id, o.warehouse_id);
  }
  for (const [k] of prevCostMap.entries()) {
    const [iidStr, whStr] = k.split('|');
    const iid = Number(iidStr);
    const wh = Number(whStr) || null;
    if (allItemsById.has(iid)) ensurePool(iid, wh);
  }
  for (const r of rows) {
    ensurePool(r.item_id, r.warehouse_id);
  }

  // Phân loại từng dòng sổ kho trong tháng
  // Map hỗ trợ liên kết cặp:
  // - CK transfer step 1 (OUT) theo `${document_id}|${line_id}`
  // - LR theo `document_id`
  // - XK sales theo `${document_id}|${item_id}|${lot_id ?? 0}`
  const ckShipRowsByDocLine = new Map();
  const lrDocs = new Map();
  const xkSalesRowsByDocItemLot = new Map();

  // Đọc thêm transfer_discrepancies để liên kết CK ngược (return) với CK gốc
  const discByResDocId = new Map();
  const hasDiscTable = !!db().prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'transfer_discrepancies'").get();
  if (hasDiscTable) {
    for (const d of db().prepare('SELECT * FROM transfer_discrepancies WHERE resolution_doc_id IS NOT NULL').all()) {
      discByResDocId.set(d.resolution_doc_id, d);
    }
  }

  // Cache giá xuất của chứng từ thuộc kỳ trước (cho CK nhận kỳ sau, hoặc NK sales_return trả hàng kỳ trước)
  const priorCkShipCostCache = new Map();
  const getPriorCkShipCost = (ckDocId, ckLineId) => {
    const key = `${ckDocId}|${ckLineId}`;
    if (priorCkShipCostCache.has(key)) return priorCkShipCostCache.get(key);
    const r = db()
      .prepare('SELECT qty_out_milli, value_out, unit_cost FROM stock_ledger WHERE document_id = ? AND line_id = ? AND qty_out_milli > 0 LIMIT 1')
      .get(ckDocId, ckLineId);
    const c = r ? (r.qty_out_milli > 0 ? r.value_out / fromMilli(r.qty_out_milli) : r.unit_cost) : 0;
    priorCkShipCostCache.set(key, c);
    return c;
  };

  const priorXkSalesCostCache = new Map();
  const getPriorXkSalesCost = (xkDocId, itemId, lotId) => {
    const key = `${xkDocId}|${itemId}|${lotId ?? 0}`;
    if (priorXkSalesCostCache.has(key)) return priorXkSalesCostCache.get(key);
    const r = db()
      .prepare(
        `SELECT COALESCE(SUM(qty_out_milli), 0) AS q, COALESCE(SUM(value_out), 0) AS v
         FROM stock_ledger WHERE document_id = ? AND item_id = ? AND lot_id IS ? AND qty_out_milli > 0`,
      )
      .get(xkDocId, itemId, lotId ?? null);
    const c = r && r.q > 0 ? r.v / fromMilli(r.q) : 0;
    priorXkSalesCostCache.set(key, c);
    return c;
  };

  const rowStates = rows.map((r) => {
    const item = allItemsById.get(r.item_id);
    const bw = byWhOf(item);
    const pKey = poolKey(r.item_id, bw ? r.warehouse_id : null);
    const pool = pools.get(pKey);
    const inUpdateWindow = r.posting_date >= updStart && r.posting_date <= updEnd && isSelectedItem(r.item_id);
    const isIn = r.qty_in_milli > 0;
    const isOut = r.qty_out_milli > 0;
    const keepManual = !!r.keep_manual_cost;

    let kind = 'fixed_in';
    let participatesInAvgIn = false;
    let updatable = false;

    if (r.doc_type === 'DK') {
      kind = 'fixed_in';
      participatesInAvgIn = true;
      updatable = false;
    } else if (r.doc_type === 'NK') {
      if (r.reason === 'sales_return') {
        kind = 'sales_return_in';
        // SRS mục 6: Hàng bán trả lại lấy giá xuất gốc, KHÔNG tham gia bình quân
        participatesInAvgIn = false;
        updatable = !keepManual && inUpdateWindow;
      } else {
        // purchase, production_finished, production_scrap, material_return, stocktake_surplus, other
        kind = 'fixed_in';
        participatesInAvgIn = true;
        updatable = false;
      }
    } else if (r.doc_type === 'XK') {
      kind = 'standard_out';
      updatable = !keepManual && inUpdateWindow;
    } else if (r.doc_type === 'CK') {
      if (r.reason === 'relocate') {
        kind = isOut ? 'ck_relocate_out' : 'ck_relocate_in';
        participatesInAvgIn = false;
        updatable = !keepManual && inUpdateWindow;
      } else if (r.source_type === 'TRANSFER_DISCREPANCY' && discByResDocId.get(r.document_id)?.diff_base_qty_milli < 0) {
        // CK ngược trả hàng thiếu từ sổ vận chuyển về lại kho đi
        kind = 'ck_shortage_return_in';
        participatesInAvgIn = bw; // Theo kho: nhập lại kho đi; không theo kho: nội bộ loại khỏi bình quân
        updatable = !keepManual && inUpdateWindow;
      } else if (isOut) {
        kind = 'ck_ship_out';
        updatable = !keepManual && inUpdateWindow;
      } else {
        kind = 'ck_receive_in';
        // Theo kho: CK đến là nhập kho đến với giá = giá xuất kho đi; Không theo kho: loại khỏi nhập & xuất
        participatesInAvgIn = bw;
        updatable = !keepManual && inUpdateWindow;
      }
    } else if (r.doc_type === 'LR') {
      if (r.reason === 'assembly') {
        if (isOut) {
          kind = 'lr_assembly_comp_out';
          updatable = !keepManual && inUpdateWindow;
        } else {
          kind = 'lr_assembly_fin_in';
          participatesInAvgIn = true;
          updatable = !keepManual && inUpdateWindow;
        }
      } else {
        // disassembly
        if (isOut) {
          kind = 'lr_disassembly_fin_out';
          updatable = !keepManual && inUpdateWindow;
        } else {
          kind = 'lr_disassembly_comp_in';
          participatesInAvgIn = true;
          updatable = !keepManual && inUpdateWindow;
        }
      }
    }

    const st = {
      row: r,
      pool,
      poolKey: pKey,
      item,
      byWarehouse: bw,
      isIn,
      isOut,
      keepManual,
      inUpdateWindow,
      kind,
      participatesInAvgIn,
      updatable,
      // Giá trị float trong lúc lặp hội tụ (dòng cập nhật khởi tạo từ 0 để kết quả hoàn toàn tất định)
      floatUnitCost:
        !keepManual && kind !== 'fixed_in'
          ? 0
          : isIn
            ? r.qty_in_milli > 0
              ? r.value_in / fromMilli(r.qty_in_milli)
              : r.unit_cost
            : r.qty_out_milli > 0
              ? r.value_out / fromMilli(r.qty_out_milli)
              : r.unit_cost,
      floatValue: !keepManual && kind !== 'fixed_in' ? 0 : isIn ? r.value_in : r.value_out,
      // Giá trị đồng nguyên sau khi chốt
      finalUnitCost: r.unit_cost,
      finalValue: isIn ? r.value_in : r.value_out,
    };

    pool.rows.push(st);
    if (kind === 'ck_ship_out' || kind === 'ck_relocate_out') {
      ckShipRowsByDocLine.set(`${r.document_id}|${r.line_id}`, st);
    }
    if (r.doc_type === 'LR') {
      if (!lrDocs.has(r.document_id)) lrDocs.set(r.document_id, { reason: r.reason, outs: [], ins: [] });
      const grp = lrDocs.get(r.document_id);
      if (isOut) grp.outs.push(st);
      else grp.ins.push(st);
    }
    if (r.doc_type === 'XK' && r.reason === 'sales' && isOut) {
      const k = `${r.document_id}|${r.item_id}|${r.lot_id ?? 0}`;
      if (!xkSalesRowsByDocItemLot.has(k)) xkSalesRowsByDocItemLot.set(k, []);
      xkSalesRowsByDocItemLot.get(k).push(st);
    }
    return st;
  });

  // 2. Xác định thứ tự topo giữa các pool (phụ thuộc: CK kho đi -> kho đến, LR thành phần -> bộ)
  const deps = new Map(); // poolKey -> Set of poolKeys it depends on
  for (const k of pools.keys()) deps.set(k, new Set());
  for (const st of rowStates) {
    if (st.kind === 'ck_receive_in' && st.byWarehouse) {
      const shipSt = ckShipRowsByDocLine.get(`${st.row.document_id}|${st.row.line_id}`);
      if (shipSt && shipSt.poolKey !== st.poolKey) deps.get(st.poolKey).add(shipSt.poolKey);
    } else if (st.kind === 'ck_shortage_return_in' && st.byWarehouse) {
      const disc = discByResDocId.get(st.row.document_id);
      const shipSt = disc ? ckShipRowsByDocLine.get(`${disc.document_id}|${disc.line_id}`) : null;
      if (shipSt && shipSt.poolKey !== st.poolKey) deps.get(st.poolKey).add(shipSt.poolKey);
    }
  }
  for (const grp of lrDocs.values()) {
    for (const inSt of grp.ins) {
      for (const outSt of grp.outs) {
        if (outSt.poolKey !== inSt.poolKey) deps.get(inSt.poolKey).add(outSt.poolKey);
      }
    }
  }

  // Sắp xếp Kahn (các pool không nằm trong vòng chạy trước theo đúng thứ tự phụ thuộc)
  const inDegree = new Map();
  const dependents = new Map();
  for (const k of pools.keys()) {
    inDegree.set(k, deps.get(k).size);
    dependents.set(k, []);
  }
  for (const [k, dSet] of deps.entries()) {
    for (const d of dSet) dependents.get(d).push(k);
  }
  const queue = [];
  for (const [k, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(k);
  }
  const orderedPoolKeys = [];
  while (queue.length > 0) {
    const cur = queue.shift();
    orderedPoolKeys.push(cur);
    for (const nxt of dependents.get(cur)) {
      const nd = inDegree.get(nxt) - 1;
      inDegree.set(nxt, nd);
      if (nd === 0) queue.push(nxt);
    }
  }
  // Các pool thuộc chu trình (ví dụ CK vòng A -> B -> A) thêm tiếp vào cuối để lặp hội tụ
  const orderedSet = new Set(orderedPoolKeys);
  for (const k of pools.keys()) {
    if (!orderedSet.has(k)) orderedPoolKeys.push(k);
  }

  // Hàm tính giá trị cho các dòng phụ thuộc (CK nhận, CK ngược, LR nhập, hàng bán trả lại)
  const syncDependentRow = (st) => {
    const r = st.row;
    if (st.kind === 'ck_relocate_in') {
      const outSt = ckShipRowsByDocLine.get(`${r.document_id}|${r.line_id}`);
      if (outSt) {
        st.floatUnitCost = outSt.floatUnitCost;
        st.floatValue = outSt.floatValue;
      }
    } else if (st.kind === 'ck_receive_in') {
      const shipSt = ckShipRowsByDocLine.get(`${r.document_id}|${r.line_id}`);
      const c = shipSt ? shipSt.floatUnitCost : getPriorCkShipCost(r.document_id, r.line_id);
      st.floatUnitCost = c;
      st.floatValue = fromMilli(r.qty_in_milli) * c;
    } else if (st.kind === 'ck_shortage_return_in') {
      const disc = discByResDocId.get(r.document_id);
      let c = st.floatUnitCost;
      if (disc) {
        const shipSt = ckShipRowsByDocLine.get(`${disc.document_id}|${disc.line_id}`);
        c = shipSt ? shipSt.floatUnitCost : getPriorCkShipCost(disc.document_id, disc.line_id);
      }
      st.floatUnitCost = c;
      st.floatValue = fromMilli(r.qty_in_milli) * c;
    } else if (st.kind === 'lr_assembly_fin_in') {
      const grp = lrDocs.get(r.document_id);
      if (grp) {
        const totalCompVal = grp.outs.reduce((s, o) => s + o.floatValue, 0);
        const totalFinQtyMilli = grp.ins.reduce((s, x) => s + x.row.qty_in_milli, 0);
        const share = totalFinQtyMilli > 0 ? r.qty_in_milli / totalFinQtyMilli : 1;
        st.floatValue = totalCompVal * share;
        st.floatUnitCost = r.qty_in_milli > 0 ? st.floatValue / fromMilli(r.qty_in_milli) : 0;
      }
    } else if (st.kind === 'lr_disassembly_comp_in') {
      const grp = lrDocs.get(r.document_id);
      if (grp) {
        const totalSetVal = grp.outs.reduce((s, o) => s + o.floatValue, 0);
        const weights = grp.ins.map((x) => {
          const pc = x.item?.planned_cost ?? 0;
          return fromMilli(x.row.qty_in_milli) * (pc > 0 ? pc : 1);
        });
        const totalW = weights.reduce((s, w) => s + w, 0);
        const idx = grp.ins.indexOf(st);
        const share = totalW > 0 ? weights[idx] / totalW : 1 / grp.ins.length;
        st.floatValue = totalSetVal * share;
        st.floatUnitCost = r.qty_in_milli > 0 ? st.floatValue / fromMilli(r.qty_in_milli) : 0;
      }
    } else if (st.kind === 'sales_return_in') {
      const key = `${r.source_id}|${r.item_id}|${r.lot_id ?? 0}`;
      const sameMonthXk = xkSalesRowsByDocItemLot.get(key);
      let c;
      if (sameMonthXk && sameMonthXk.length > 0) {
        const sumQ = sameMonthXk.reduce((s, x) => s + x.row.qty_out_milli, 0);
        const sumV = sameMonthXk.reduce((s, x) => s + x.floatValue, 0);
        c = sumQ > 0 ? sumV / fromMilli(sumQ) : sameMonthXk[0].floatUnitCost;
      } else {
        c = getPriorXkSalesCost(r.source_id, r.item_id, r.lot_id);
      }
      st.floatUnitCost = c;
      st.floatValue = fromMilli(r.qty_in_milli) * c;
    }
  };

  // 3. Lặp điểm cố định đến khi hội tụ (tổng chênh lệch < 1 đồng, tối đa maxIterations vòng)
  let iterationsUsed = 0;
  let converged = false;

  for (let iter = 1; iter <= maxIterations; iter++) {
    iterationsUsed = iter;
    let totalDiff = 0;

    for (const pKey of orderedPoolKeys) {
      const pool = pools.get(pKey);
      // Trước tiên cập nhật các dòng IN phụ thuộc của pool này
      for (const st of pool.rows) {
        if (st.isIn && st.kind !== 'fixed_in' && !st.keepManual) {
          const prevVal = st.floatValue;
          syncDependentRow(st);
          totalDiff += Math.abs(st.floatValue - prevVal);
        }
      }

      // Công thức bình quân cuối kỳ:
      // Đơn giá = (GT tồn đầu + GT nhập tham gia bình quân) / (SL tồn đầu + SL nhập tham gia bình quân)
      let avgInQtyMilli = 0;
      let avgInVal = 0;
      for (const st of pool.rows) {
        if (st.isIn && st.participatesInAvgIn) {
          avgInQtyMilli += st.row.qty_in_milli;
          avgInVal += st.floatValue;
        }
      }

      const denomMilli = pool.openQtyMilli + avgInQtyMilli;
      const newUnitCost =
        denomMilli > 0 ? (pool.openValue + avgInVal) / fromMilli(denomMilli) : pool.fallbackUnitCost;
      pool.unitCost = newUnitCost;

      // Cập nhật tất cả dòng OUT (không giữ giá tay) theo đơn giá bình quân mới
      for (const st of pool.rows) {
        if (st.isOut && !st.keepManual) {
          const prevVal = st.floatValue;
          const nextVal = fromMilli(st.row.qty_out_milli) * newUnitCost;
          st.floatUnitCost = newUnitCost;
          st.floatValue = nextVal;
          totalDiff += Math.abs(nextVal - prevVal);
        }
      }
    }

    // Đồng bộ nốt sales_return_in và các dòng phụ thuộc sau khi tất cả OUT đã có giá
    for (const st of rowStates) {
      if (st.kind === 'sales_return_in' && !st.keepManual) {
        const prevVal = st.floatValue;
        syncDependentRow(st);
        totalDiff += Math.abs(st.floatValue - prevVal);
      }
    }

    if (totalDiff < CONVERGENCE_EPSILON_VND) {
      converged = true;
      break;
    }
  }

  if (!converged) {
    throw ruleViolation(
      'BR-C4_COSTING_NOT_CONVERGED',
      `Tính giá xuất kho tháng ${pad2(month)}/${year} không hội tụ sau ${maxIterations} vòng lặp (chuyển kho / lắp ráp vòng lặp). Không có dữ liệu nào bị thay đổi.`,
    );
  }

  // 4. Chốt giá trị số nguyên đồng theo đúng thứ tự phụ thuộc & cân bằng làm tròn
  // 4a. Chốt các dòng OUT trước
  for (const st of rowStates) {
    if (st.isOut) {
      if (st.updatable) {
        st.finalUnitCost = st.floatUnitCost;
        st.finalValue = Math.round(st.floatValue);
      } else {
        st.finalUnitCost = st.row.unit_cost;
        st.finalValue = st.row.value_out;
      }
    } else if (st.kind === 'fixed_in') {
      st.finalUnitCost = st.row.unit_cost;
      st.finalValue = st.row.value_in;
    }
  }

  // 4b. Chốt các dòng IN phụ thuộc theo giá trị đồng nguyên của dòng OUT nguồn
  const finalizeDependentIns = () => {
    for (const st of rowStates) {
      if (!st.isIn || st.kind === 'fixed_in') continue;
      if (!st.updatable) {
        st.finalUnitCost = st.row.unit_cost;
        st.finalValue = st.row.value_in;
        continue;
      }
      const r = st.row;
      if (st.kind === 'ck_relocate_in') {
        const outSt = ckShipRowsByDocLine.get(`${r.document_id}|${r.line_id}`);
        if (outSt) {
          st.finalValue = outSt.finalValue;
          st.finalUnitCost = r.qty_in_milli > 0 ? st.finalValue / fromMilli(r.qty_in_milli) : outSt.finalUnitCost;
        }
      } else if (st.kind === 'ck_receive_in') {
        const shipSt = ckShipRowsByDocLine.get(`${r.document_id}|${r.line_id}`);
        if (shipSt) {
          if (r.qty_in_milli === shipSt.row.qty_out_milli) {
            st.finalValue = shipSt.finalValue;
            st.finalUnitCost = shipSt.finalUnitCost;
          } else {
            st.finalUnitCost = shipSt.finalUnitCost;
            st.finalValue = Math.round(fromMilli(r.qty_in_milli) * shipSt.finalUnitCost);
          }
        } else {
          const c = getPriorCkShipCost(r.document_id, r.line_id);
          st.finalUnitCost = c;
          st.finalValue = Math.round(fromMilli(r.qty_in_milli) * c);
        }
      } else if (st.kind === 'ck_shortage_return_in') {
        const disc = discByResDocId.get(r.document_id);
        let c = st.floatUnitCost;
        if (disc) {
          const shipSt = ckShipRowsByDocLine.get(`${disc.document_id}|${disc.line_id}`);
          c = shipSt ? shipSt.finalUnitCost : getPriorCkShipCost(disc.document_id, disc.line_id);
        }
        st.finalUnitCost = c;
        st.finalValue = Math.round(fromMilli(r.qty_in_milli) * c);
      } else if (st.kind === 'sales_return_in') {
        const key = `${r.source_id}|${r.item_id}|${r.lot_id ?? 0}`;
        const sameMonthXk = xkSalesRowsByDocItemLot.get(key);
        let c;
        if (sameMonthXk && sameMonthXk.length > 0) {
          const sumQ = sameMonthXk.reduce((s, x) => s + x.row.qty_out_milli, 0);
          const sumV = sameMonthXk.reduce((s, x) => s + x.finalValue, 0);
          c = sumQ > 0 ? sumV / fromMilli(sumQ) : sameMonthXk[0].finalUnitCost;
        } else {
          c = getPriorXkSalesCost(r.source_id, r.item_id, r.lot_id);
        }
        st.finalUnitCost = c;
        st.finalValue = Math.round(fromMilli(r.qty_in_milli) * c);
      }
    }

    // LR assembly / disassembly: tổng giá trị nhập = tổng giá trị xuất (không lệch đồng nào)
    for (const grp of lrDocs.values()) {
      const totalOutVal = grp.outs.reduce((s, o) => s + o.finalValue, 0);
      const updatableIns = grp.ins.filter((x) => x.updatable);
      if (!updatableIns.length) continue;
      if (grp.reason === 'assembly') {
        const totalInQty = updatableIns.reduce((s, x) => s + x.row.qty_in_milli, 0);
        let allocated = 0;
        updatableIns.forEach((inSt, idx) => {
          const val =
            idx === updatableIns.length - 1
              ? totalOutVal - allocated
              : Math.round(totalOutVal * (totalInQty > 0 ? inSt.row.qty_in_milli / totalInQty : 1 / updatableIns.length));
          allocated += val;
          inSt.finalValue = Math.max(0, val);
          inSt.finalUnitCost = inSt.row.qty_in_milli > 0 ? inSt.finalValue / fromMilli(inSt.row.qty_in_milli) : 0;
        });
      } else {
        // disassembly
        const weights = updatableIns.map((x) => {
          const pc = x.item?.planned_cost ?? 0;
          return fromMilli(x.row.qty_in_milli) * (pc > 0 ? pc : 1);
        });
        const totalW = weights.reduce((s, w) => s + w, 0);
        let allocated = 0;
        updatableIns.forEach((inSt, idx) => {
          const val =
            idx === updatableIns.length - 1
              ? totalOutVal - allocated
              : Math.round(totalOutVal * (totalW > 0 ? weights[idx] / totalW : 1 / updatableIns.length));
          allocated += val;
          inSt.finalValue = Math.max(0, val);
          inSt.finalUnitCost = inSt.row.qty_in_milli > 0 ? inSt.finalValue / fromMilli(inSt.row.qty_in_milli) : 0;
        });
      }
    }
  };
  finalizeDependentIns();

  // Helper: dòng chuyển kho nội bộ cần loại khỏi tổng nhập/xuất của pool
  // - Chuyển vị trí (relocate) nội bộ trong cùng 1 kho: luôn loại
  // - Mặt hàng không theo kho (!byWarehouse): loại cả 2 bước CK nội bộ (và CK ngược trả về kho đi)
  const isInternalCkForPool = (st, byWarehouse) => {
    if (st.kind === 'ck_relocate_out' || st.kind === 'ck_relocate_in') return true;
    if (!byWarehouse && (st.kind === 'ck_ship_out' || st.kind === 'ck_receive_in' || st.kind === 'ck_shortage_return_in')) {
      return true;
    }
    return false;
  };

  // Đọc các dòng hao hụt vận chuyển (entry_type = 'loss') trong tháng [mStart, basisEnd] để tính vào OUT toàn công ty
  const monthTransitLosses = hasTransitTable
    ? db()
        .prepare(
          `SELECT id, item_id, transfer_document_id, transfer_line_id, qty_out_milli, value_out, posting_date
           FROM in_transit_ledger
           WHERE entry_type = 'loss' AND posting_date >= ? AND posting_date <= ?`,
        )
        .all(mStart, basisEnd)
    : [];
  const calcTransitLossForItem = (itemId) => {
    let q = 0;
    let v = 0;
    for (const tl of monthTransitLosses) {
      if (tl.item_id !== itemId) continue;
      const inWin = tl.posting_date >= updStart && tl.posting_date <= updEnd && isSelectedItem(tl.item_id);
      const shipSt = ckShipRowsByDocLine.get(`${tl.transfer_document_id}|${tl.transfer_line_id}`);
      const shipCost = shipSt ? shipSt.finalUnitCost : getPriorCkShipCost(tl.transfer_document_id, tl.transfer_line_id);
      q += tl.qty_out_milli;
      v += inWin ? Math.round(fromMilli(tl.qty_out_milli) * shipCost) : tl.value_out;
    }
    return { qtyMilli: q, value: v };
  };

  // 4c. Xử lý làm tròn khi tồn cuối kỳ SL = 0 → GT tồn cuối PHẢI = 0
  // Dồn phần lệch làm tròn vào dòng xuất cuối cùng (có thể cập nhật) của kỳ trong phạm vi đó
  const adjustZeroClosingPool = (pool) => {
    let inQtyMilli = 0;
    let inVal = 0;
    let outQtyMilli = 0;
    let outVal = 0;
    let lastUpdatableOut = null;
    for (const st of pool.rows) {
      if (isInternalCkForPool(st, pool.byWarehouse)) continue;
      if (st.isIn) {
        inQtyMilli += st.row.qty_in_milli;
        inVal += st.finalValue;
      } else if (st.isOut) {
        outQtyMilli += st.row.qty_out_milli;
        outVal += st.finalValue;
        if (st.updatable) {
          lastUpdatableOut = st;
        }
      }
    }
    if (!pool.byWarehouse) {
      const loss = calcTransitLossForItem(pool.itemId);
      outQtyMilli += loss.qtyMilli;
      outVal += loss.value;
    }
    const closingQtyMilli = pool.openQtyMilli + inQtyMilli - outQtyMilli;
    const closingVal = pool.openValue + inVal - outVal;
    if (closingQtyMilli === 0 && closingVal !== 0 && lastUpdatableOut) {
      const nextVal = lastUpdatableOut.finalValue + closingVal;
      if (nextVal >= 0) {
        lastUpdatableOut.finalValue = nextVal;
        lastUpdatableOut.finalUnitCost =
          lastUpdatableOut.row.qty_out_milli > 0
            ? nextVal / fromMilli(lastUpdatableOut.row.qty_out_milli)
            : lastUpdatableOut.finalUnitCost;
        return true;
      }
    }
    return false;
  };

  let adjustedAnyOut = false;
  for (const pKey of orderedPoolKeys) {
    const pool = pools.get(pKey);
    if (!pool.selected) continue;
    if (adjustZeroClosingPool(pool)) adjustedAnyOut = true;
  }
  // Nếu có dồn lệch làm tròn trên dòng xuất CK/LR/XK thì đồng bộ lại dòng nhập đi kèm
  if (adjustedAnyOut) {
    finalizeDependentIns();
    for (const pKey of orderedPoolKeys) {
      const pool = pools.get(pKey);
      if (!pool.selected) continue;
      adjustZeroClosingPool(pool);
    }
  }

  // 5. Chuẩn bị danh sách cập nhật `stock_ledger`, `in_transit_ledger` và `inventory_document_lines`
  const ledgerUpdates = [];
  const docLineUpdateMap = new Map();
  const updatedDocIds = new Set();

  for (const st of rowStates) {
    if (!st.updatable) continue;
    const r = st.row;
    ledgerUpdates.push({
      id: r.id,
      unitCost: Number(st.finalUnitCost.toFixed(6)),
      valueIn: st.isIn ? st.finalValue : 0,
      valueOut: st.isOut ? st.finalValue : 0,
      costSource: 'costing',
    });
    updatedDocIds.add(r.document_id);

    // Cập nhật inventory_document_lines (tránh ghi đè dòng CK bước 1 bằng bước 2: ưu tiên dòng xuất cho CK transfer & relocate)
    const shouldUpdateDocLine =
      st.kind !== 'ck_receive_in' && st.kind !== 'ck_relocate_in';
    if (shouldUpdateDocLine) {
      const lineUnitCost = Number((st.finalUnitCost * r.ratio).toFixed(4));
      docLineUpdateMap.set(r.line_id, {
        id: r.line_id,
        unitCost: lineUnitCost,
        amount: st.finalValue,
      });
    }
  }

  // 5b. Cập nhật sổ vận chuyển `in_transit_ledger` (ship, receive, loss, return) trong khoảng ngày
  const transitUpdates = [];
  if (hasTransitTable) {
    const transitRows = db()
      .prepare(
        `SELECT tl.*, d.doc_type, d.reason
         FROM in_transit_ledger tl
         JOIN inventory_documents d ON d.id = tl.document_id
         WHERE tl.posting_date >= ? AND tl.posting_date <= ?`,
      )
      .all(updStart, updEnd);

    for (const tr of transitRows) {
      if (!isSelectedItem(tr.item_id)) continue;
      const shipSt = ckShipRowsByDocLine.get(`${tr.transfer_document_id}|${tr.transfer_line_id}`);
      const shipCost = shipSt ? shipSt.finalUnitCost : getPriorCkShipCost(tr.transfer_document_id, tr.transfer_line_id);

      let newValIn = 0;
      let newValOut = 0;
      if (tr.entry_type === 'ship') {
        newValIn = shipSt && tr.qty_in_milli === shipSt.row.qty_out_milli
          ? shipSt.finalValue
          : Math.round(fromMilli(tr.qty_in_milli) * shipCost);
      } else {
        // receive, loss, return
        newValOut =
          tr.entry_type === 'receive' && shipSt && tr.qty_out_milli === shipSt.row.qty_out_milli
            ? shipSt.finalValue
            : Math.round(fromMilli(tr.qty_out_milli) * shipCost);
      }
      transitUpdates.push({
        id: tr.id,
        unitCost: Number(shipCost.toFixed(6)),
        valueIn: newValIn,
        valueOut: newValOut,
      });
      updatedDocIds.add(tr.document_id);

      // Nếu là XK transfer_loss (không có dòng trong stock_ledger) → cập nhật inventory_document_lines của nó!
      if (tr.entry_type === 'loss' && tr.doc_type === 'XK' && tr.reason === 'transfer_loss') {
        const lossLines = db()
          .prepare('SELECT id, ratio, base_qty_milli, keep_manual_cost FROM inventory_document_lines WHERE document_id = ? AND item_id = ?')
          .all(tr.document_id, tr.item_id);
        for (const ll of lossLines) {
          if (ll.keep_manual_cost) continue;
          const amt = Math.round(fromMilli(ll.base_qty_milli) * shipCost);
          docLineUpdateMap.set(ll.id, {
            id: ll.id,
            unitCost: Number((shipCost * ll.ratio).toFixed(4)),
            amount: amt,
          });
        }
      }
    }
  }

  // Ghi cập nhật qua service ghi sổ duy nhất!
  applyCostingLedgerUpdates({
    ledgerUpdates,
    transitUpdates,
    docLineUpdates: [...docLineUpdateMap.values()],
    meta: auditMeta ?? {},
  });

  // 6. Tính tổng hợp `period_item_costs` cho tháng ym & kết chuyển làm tồn đầu cho tháng sau
  // K1: với mặt hàng không theo kho (!pool.byWarehouse), loại CK nội bộ khỏi nhập & xuất (chỉ tính hao hụt vận chuyển vào xuất)
  const carriedNext = new Map();
  const periodCostRows = [];
  for (const pool of pools.values()) {
    let inQtyMilli = 0;
    let inVal = 0;
    let outQtyMilli = 0;
    let outVal = 0;
    for (const st of pool.rows) {
      if (isInternalCkForPool(st, pool.byWarehouse)) continue;
      if (st.isIn) {
        inQtyMilli += st.row.qty_in_milli;
        inVal += st.finalValue;
      } else if (st.isOut) {
        outQtyMilli += st.row.qty_out_milli;
        outVal += st.finalValue;
      }
    }
    if (!pool.byWarehouse) {
      const loss = calcTransitLossForItem(pool.itemId);
      outQtyMilli += loss.qtyMilli;
      outVal += loss.value;
    }
    const closingQtyMilli = pool.openQtyMilli + inQtyMilli - outQtyMilli;
    const closingVal = pool.openValue + inVal - outVal;
    const rec = {
      periodYm: ym,
      itemId: pool.itemId,
      warehouseId: pool.warehouseId,
      byWarehouse: pool.byWarehouse ? 1 : 0,
      openingQtyMilli: pool.openQtyMilli,
      openingValue: pool.openValue,
      inQtyMilli,
      inValue: inVal,
      outQtyMilli,
      outValue: outVal,
      closingQtyMilli,
      closingValue: closingVal,
      unitCost: Number(pool.unitCost.toFixed(6)),
    };
    if (pool.selected) {
      periodCostRows.push(rec);
    }
    carriedNext.set(pool.key, {
      closingQtyMilli,
      closingValue: closingVal,
      unitCost: rec.unitCost,
    });
  }

  // Có đủ toàn bộ vật tư hoạt động & đủ cả tháng để đánh dấu kỳ 'costed'?
  const allActiveItemsCovered = [...itemIdsWithLedger].every((iid) => isSelectedItem(iid));
  const fullMonthCovered = updStart === mStart && updEnd === mEnd && allActiveItemsCovered;

  return {
    ym,
    year,
    month,
    iterationsUsed,
    updatedDocIds,
    updatedLedgerRows: ledgerUpdates.length + transitUpdates.length,
    periodCostRows,
    carriedNext,
    fullMonthCovered,
  };
}

/**
 * Chạy tính giá xuất kho bình quân gia quyền cuối kỳ (POST /api/costing-runs).
 */
export async function runCosting(input, actor, ip, { maxIterations = DEFAULT_MAX_ITERATIONS, _simulateFailureHook = null } = {}) {
  assertNoCostingInProgress();

  const { fromDate, toDate } = resolveDateRange(input);
  if (fromDate > toDate) {
    throw badRequest('Từ ngày phải nhỏ hơn hoặc bằng Đến ngày.');
  }
  const months = monthsBetween(fromDate, toDate);
  if (!months.length) throw badRequest('Khoảng thời gian tính giá không hợp lệ.');

  // 1. Kiểm tra không có kỳ nào trong khoảng đã khóa (BR08)
  for (const m of months) {
    ensureYear(m.year);
    const p = db().prepare('SELECT lock_status FROM periods WHERE year = ? AND month = ?').get(m.year, m.month);
    if (p?.lock_status === 'locked') {
      throw ruleViolation(
        'BR08_PERIOD_LOCKED',
        `Kỳ ${pad2(m.month)}/${m.year} đã khóa sổ, không thể chạy tính giá xuất kho.`,
      );
    }
  }

  // 2. Kiểm tra không có phiếu kiểm kê chưa hoàn tất trong khoảng (BR-C1_STOCKTAKE_PENDING)
  const hasStocktakeTable = !!db().prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'stocktakes'").get();
  if (hasStocktakeTable) {
    const pendingSt = db()
      .prepare(
        `SELECT doc_no, posting_date, status
         FROM stocktakes
         WHERE status IN ('draft', 'counting', 'pending_l1', 'pending_l2')
           AND posting_date >= ? AND posting_date <= ?
         ORDER BY posting_date ASC, id ASC`,
      )
      .all(fromDate, toDate);
    if (pendingSt.length > 0) {
      throw ruleViolation(
        'BR-C1_STOCKTAKE_PENDING',
        `Có ${pendingSt.length} phiếu kiểm kê chưa hoàn tất trong khoảng tính giá (${pendingSt.map((x) => x.doc_no).join(', ')}). Phải hoàn tất hoặc hủy phiếu kiểm kê trước khi tính giá.`,
        pendingSt.map((x) => ({ field: 'fromDate', message: `Phiếu kiểm kê ${x.doc_no} (${x.posting_date}) đang ở trạng thái ${x.status}.` })),
      );
    }
  }

  // 3. Kiểm tra danh sách vật tư nếu scope = 'selected'
  const selectedItemIds = new Set(input.itemIds ?? []);
  const allItems = db()
    .prepare('SELECT id, code, name, planned_cost, costing_by_warehouse FROM items')
    .all();
  const allItemsById = new Map(allItems.map((i) => [i.id, i]));
  if (input.scope === 'selected') {
    for (const iid of selectedItemIds) {
      if (!allItemsById.has(iid)) {
        throw ruleViolation('INVALID_ITEM', `Không tìm thấy vật tư #${iid}.`);
      }
    }
  }

  // 3b. K2 / BR14: Kiểm tra nhất quán phương pháp theo kho / không theo kho trong cùng năm tài chính.
  // Lần tính giá đầu tiên của mặt hàng trong năm tài chính quyết định phương pháp cho cả năm đó.
  const effectiveByWhMode = input.byWarehouseMode ?? 'item_default';
  const resolveItemByWh = (item) => {
    if (effectiveByWhMode === 'by_warehouse') return 1;
    if (effectiveByWhMode === 'company_wide') return 0;
    return item.costing_by_warehouse ? 1 : 0;
  };
  const distinctYears = [...new Set(months.map((m) => m.year))];
  const methodConflicts = [];
  for (const yr of distinctYears) {
    const existingMethods = db()
      .prepare(
        `SELECT DISTINCT item_id, by_warehouse
         FROM period_item_costs
         WHERE period_ym >= ? AND period_ym <= ?`,
      )
      .all(yr * 100 + 1, yr * 100 + 12);
    for (const em of existingMethods) {
      if (input.scope === 'selected' && !selectedItemIds.has(em.item_id)) continue;
      const item = allItemsById.get(em.item_id);
      if (!item) continue;
      const wanted = resolveItemByWh(item);
      if (wanted !== em.by_warehouse) {
        const prevLabel = em.by_warehouse ? 'theo từng kho' : 'không theo kho (toàn công ty)';
        const nextLabel = wanted ? 'theo từng kho' : 'không theo kho (toàn công ty)';
        methodConflicts.push({
          field: 'byWarehouseMode',
          message: `Mặt hàng ${item.code} (${item.name}) trong năm ${yr} đã tính giá theo phương pháp "${prevLabel}", không thể đổi sang "${nextLabel}" (BR14).`,
        });
      }
    }
  }
  if (methodConflicts.length > 0) {
    throw ruleViolation(
      'BR14_COSTING_METHOD_LOCKED',
      `Không thể thay đổi phương pháp tính giá theo kho/không theo kho trong cùng năm tài chính (${methodConflicts.length} mặt hàng bị xung đột theo BR14).`,
      methodConflicts,
    );
  }

  // 4. Thu thập cảnh báo chứng từ nháp / chờ duyệt trong khoảng (không chặn)
  const openDocs = db()
    .prepare(
      `SELECT d.id, d.doc_no, d.doc_type, d.reason, COALESCE(d.posting_date, d.doc_date) AS posting_date, d.status,
              w.code AS warehouse_code
       FROM inventory_documents d
       JOIN warehouses w ON w.id = d.warehouse_id
       WHERE d.status IN ('draft', 'pending_l1', 'pending_l2')
         AND COALESCE(d.posting_date, d.doc_date) >= ? AND COALESCE(d.posting_date, d.doc_date) <= ?
       ORDER BY posting_date ASC, d.id ASC`,
    )
    .all(fromDate, toDate)
    .map((d) => ({
      documentId: d.id,
      docNo: d.doc_no,
      docType: d.doc_type,
      reason: d.reason,
      postingDate: d.posting_date,
      status: d.status,
      warehouseCode: d.warehouse_code,
      message: `Phiếu ${d.doc_no} (${d.posting_date}, kho ${d.warehouse_code}) đang ở trạng thái ${d.status} nên chưa được tính vào sổ kho.`,
    }));

  // 5. Tự sao lưu SQLite TRƯỚC khi chạy tính giá
  const backup = await createBackup('truoc-tinh-gia');

  const warehouseIds = db().prepare('SELECT id FROM warehouses').pluck().all();

  // 6. Khóa ghi sổ trong suốt quá trình tính giá & chạy toàn bộ trong MỘT transaction
  setCostingInProgress(true);
  let runRecord;
  try {
    db().transaction(() => {
      const fromPeriodYm = months[0].ym;
      const toPeriodYm = months[months.length - 1].ym;
      const runId = Number(
        db()
          .prepare(
            `INSERT INTO costing_runs
             (from_date, to_date, from_period_ym, to_period_ym, scope, item_ids_json,
              by_warehouse_mode, status, backup_file, warnings_json, run_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'running', ?, ?, ?)`,
          )
          .run(
            fromDate,
            toDate,
            fromPeriodYm,
            toPeriodYm,
            input.scope,
            input.scope === 'selected' ? JSON.stringify([...selectedItemIds]) : null,
            input.byWarehouseMode ?? 'item_default',
            backup.name,
            JSON.stringify(openDocs),
            actor.id,
          ).lastInsertRowid,
      );

      let prevCarried = null;
      let maxIterAcrossMonths = 1;
      const allUpdatedDocs = new Set();
      let totalUpdatedLedgerRows = 0;

      const deleteOldCost = db().prepare(
        `DELETE FROM period_item_costs WHERE period_ym = ? AND item_id = ? AND COALESCE(warehouse_id, 0) = COALESCE(?, 0)`,
      );
      const insertPeriodCost = db().prepare(
        `INSERT INTO period_item_costs
         (period_ym, item_id, warehouse_id, by_warehouse,
          opening_qty_milli, opening_value, in_qty_milli, in_value,
          out_qty_milli, out_value, closing_qty_milli, closing_value,
          unit_cost, costing_run_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const markPeriodCosted = db().prepare(
        `UPDATE periods SET costing_status = 'costed', last_costed_at = ${NOW} WHERE year = ? AND month = ?`,
      );

      for (const mInfo of months) {
        const res = calculateSingleMonth({
          monthInfo: mInfo,
          fromDate,
          toDate,
          scope: input.scope,
          selectedItemIds,
          byWarehouseMode: input.byWarehouseMode ?? 'item_default',
          allItemsById,
          warehouseIds,
          prevMonthCarriedMap: prevCarried,
          maxIterations,
          auditMeta: {
            runId,
            userId: actor.id,
            ip,
            reason: `Tính giá bình quân cuối kỳ ${pad2(mInfo.month)}/${mInfo.year} (lần #${runId})`,
          },
        });

        if (res.iterationsUsed > maxIterAcrossMonths) maxIterAcrossMonths = res.iterationsUsed;
        for (const dId of res.updatedDocIds) allUpdatedDocs.add(dId);
        totalUpdatedLedgerRows += res.updatedLedgerRows;

        // Xóa dữ liệu cũ của các item trong phạm vi cho kỳ mInfo.ym (tránh sót dòng khác chế độ theo kho/không theo kho)
        if (input.scope === 'all') {
          db().prepare('DELETE FROM period_item_costs WHERE period_ym = ?').run(mInfo.ym);
        } else {
          const delByItem = db().prepare('DELETE FROM period_item_costs WHERE period_ym = ? AND item_id = ?');
          for (const iid of selectedItemIds) delByItem.run(mInfo.ym, iid);
        }

        for (const pc of res.periodCostRows) {
          deleteOldCost.run(pc.periodYm, pc.itemId, pc.warehouseId);
          insertPeriodCost.run(
            pc.periodYm,
            pc.itemId,
            pc.warehouseId,
            pc.byWarehouse,
            pc.openingQtyMilli,
            pc.openingValue,
            pc.inQtyMilli,
            pc.inValue,
            pc.outQtyMilli,
            pc.outValue,
            pc.closingQtyMilli,
            pc.closingValue,
            pc.unitCost,
            runId,
          );
        }

        if (res.fullMonthCovered) {
          markPeriodCosted.run(mInfo.year, mInfo.month);
        }

        prevCarried = res.carriedNext;
      }

      // Hook phục vụ kiểm thử rollback transaction khi gặp lỗi giữa chừng
      if (typeof _simulateFailureHook === 'function') {
        _simulateFailureHook({ runId });
      }

      db()
        .prepare(
          `UPDATE costing_runs
           SET status = 'succeeded', iterations = ?, updated_docs = ?, updated_ledger_rows = ?, finished_at = ${NOW}
           WHERE id = ?`,
        )
        .run(maxIterAcrossMonths, allUpdatedDocs.size, totalUpdatedLedgerRows, runId);

      writeAudit({
        userId: actor.id,
        action: 'COSTING_RUN',
        entity: 'costing_runs',
        entityId: runId,
        after: {
          fromDate,
          toDate,
          fromPeriodYm,
          toPeriodYm,
          scope: input.scope,
          itemIds: input.scope === 'selected' ? [...selectedItemIds] : null,
          byWarehouseMode: input.byWarehouseMode ?? 'item_default',
          backupFile: backup.name,
          iterations: maxIterAcrossMonths,
          updatedDocs: allUpdatedDocs.size,
          updatedLedgerRows: totalUpdatedLedgerRows,
          warningCount: openDocs.length,
        },
        ip,
      });

      runRecord = getCostingRunById(runId);
    })();
  } finally {
    setCostingInProgress(false);
  }

  return runRecord;
}

function mapRun(r, includeItems = false) {
  if (!r) return null;
  const base = {
    id: r.id,
    fromDate: r.from_date,
    toDate: r.to_date,
    fromPeriodYm: r.from_period_ym,
    toPeriodYm: r.to_period_ym,
    scope: r.scope,
    itemIds: r.item_ids_json ? JSON.parse(r.item_ids_json) : [],
    byWarehouseMode: r.by_warehouse_mode,
    status: r.status,
    backupFile: r.backup_file,
    iterations: r.iterations,
    updatedDocs: r.updated_docs,
    updatedLedgerRows: r.updated_ledger_rows,
    warnings: r.warnings_json ? JSON.parse(r.warnings_json) : [],
    errorCode: r.error_code ?? null,
    errorMessage: r.error_message ?? null,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
    runBy: r.run_by,
    runByName: r.run_by_name ?? null,
  };
  if (!includeItems) return base;
  const items = db()
    .prepare(
      `SELECT pc.*, i.code AS item_code, i.name AS item_name, u.code AS base_unit_code,
              w.code AS warehouse_code, w.name AS warehouse_name
       FROM period_item_costs pc
       JOIN items i ON i.id = pc.item_id
       JOIN units u ON u.id = i.base_unit_id
       LEFT JOIN warehouses w ON w.id = pc.warehouse_id
       WHERE pc.costing_run_id = ?
       ORDER BY pc.period_ym ASC, i.code ASC, COALESCE(w.code, '') ASC`,
    )
    .all(r.id)
    .map((x) => ({
      id: x.id,
      periodYm: x.period_ym,
      itemId: x.item_id,
      itemCode: x.item_code,
      itemName: x.item_name,
      baseUnitCode: x.base_unit_code,
      warehouseId: x.warehouse_id,
      warehouseCode: x.warehouse_code ?? null,
      warehouseName: x.warehouse_name ?? null,
      byWarehouse: !!x.by_warehouse,
      openingQty: fromMilli(x.opening_qty_milli),
      openingValue: x.opening_value,
      inQty: fromMilli(x.in_qty_milli),
      inValue: x.in_value,
      outQty: fromMilli(x.out_qty_milli),
      outValue: x.out_value,
      closingQty: fromMilli(x.closing_qty_milli),
      closingValue: x.closing_value,
      unitCost: x.unit_cost,
    }));
  return { ...base, itemCosts: items };
}

export function getCostingRunById(id) {
  const r = db()
    .prepare(
      `SELECT cr.*, u.full_name AS run_by_name
       FROM costing_runs cr
       LEFT JOIN users u ON u.id = cr.run_by
       WHERE cr.id = ?`,
    )
    .get(id);
  return mapRun(r, true);
}

export function getLastCostingRun() {
  const r = db()
    .prepare(
      `SELECT cr.*, u.full_name AS run_by_name
       FROM costing_runs cr
       LEFT JOIN users u ON u.id = cr.run_by
       WHERE cr.status = 'succeeded'
       ORDER BY cr.id DESC LIMIT 1`,
    )
    .get();
  return mapRun(r, true);
}

export function listCostingRuns(paging) {
  const total = db().prepare('SELECT COUNT(*) FROM costing_runs').pluck().get();
  const rows = db()
    .prepare(
      `SELECT cr.*, u.full_name AS run_by_name
       FROM costing_runs cr
       LEFT JOIN users u ON u.id = cr.run_by
       ORDER BY cr.id DESC
       LIMIT ? OFFSET ?`,
    )
    .all(paging.limit, paging.offset)
    .map((r) => mapRun(r, false));
  return { rows, total };
}

/** Dùng cho khóa sổ kỳ: đảm bảo period_item_costs khớp tồn cuối kỳ khóa để kết chuyển sang kỳ sau. */
export function getPeriodItemCosts(periodYm) {
  return db()
    .prepare(
      `SELECT pc.*, i.code AS item_code, i.name AS item_name, w.code AS warehouse_code
       FROM period_item_costs pc
       JOIN items i ON i.id = pc.item_id
       LEFT JOIN warehouses w ON w.id = pc.warehouse_id
       WHERE pc.period_ym = ?
       ORDER BY i.code ASC, COALESCE(w.code, '') ASC`,
    )
    .all(periodYm);
}
