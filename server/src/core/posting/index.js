import { getDb } from '../../db/connection.js';
import { ruleViolation, notFound } from '../errors/index.js';
import { fromMilli } from '../qty.js';
import { writeAudit } from '../audit.js';
import {
  appendCostAdjustEvents,
  appendPostLedgerEvent,
  appendUnpostReversalEvents,
} from '../ledgerHashChain.js';
import { assertNewPurchaseLot } from '../incomingQuality.js';
import { heldByOtherDemand, localDay } from '../reservations.js';
import { assertMaterialPurchaseWarehouse } from '../materialPurchaseScope.js';
import { assertBinMeetsItemStorage, assertDisposalOrigin, assertWarehouseTypeDocRules, isDisposalTransfer, isNewItemsWarehouse } from '../storageConditions.js';
import {
  assertInboundPogAndCapacity,
  assertNewItemsTransferDestinationHasPog,
  syncReplenishmentTasksForBins,
} from '../pog.js';

/**
 * Service ghi sổ DUY NHẤT (Thiết kế Phần 1 mục 1 & 7, GEMINI.md mục 4).
 * Chỉ module này được ghi bảng `stock_ledger`, `stock_balances`, `stock_ledger_archives` và `document_posting_snapshots`.
 * Mọi hàm post/unpost/receive phải được gọi bên trong transaction của chứng từ (BR01).
 */

const db = () => getDb();
const balKey = (whId, binId, itemId, lotId) => `${whId}|${binId}|${itemId}|${lotId ?? 0}`;

// GĐ6: Khóa ghi sổ / bỏ ghi sổ / nhận chuyển kho trong lúc đang chạy tính giá xuất kho (BR-C3)
let costingInProgress = false;
export function isCostingInProgress() {
  return costingInProgress;
}
export function setCostingInProgress(active) {
  costingInProgress = !!active;
}
export function assertNoCostingInProgress() {
  if (costingInProgress) {
    throw ruleViolation(
      'BR-C3_COSTING_IN_PROGRESS',
      'Hệ thống đang chạy tính giá xuất kho. Không thể ghi sổ, bỏ ghi sổ hoặc nhận chuyển kho lúc này.',
    );
  }
}

/** Các lý do xuất kho được phép dùng lô đang cách ly / khóa / hết hạn (B4). */
export const ALLOW_NON_AVAILABLE_LOT_REASONS = new Set(['supplier_return', 'disposal', 'stocktake_shortage', 'transfer_loss']);

/** Các lý do nhập kho bắt buộc đơn giá > 0 (B1; từ GĐ5 sales_return tự lấy giá xuất gốc, không nhập tay). */
export const REQUIRE_POSITIVE_COST_NK_REASONS = new Set(['purchase', 'material_return', 'other']);

/** Các lý do nhập kho lấy giá kế hoạch khi để trống đơn giá (B1). */
export const PLANNED_COST_NK_REASONS = new Set(['production_finished', 'production_scrap']);

/**
 * A3-a: Kiểm tra lô mới dự kiến có trùng số lô với lô đã có của cùng mặt hàng nhưng khác NSX / HSD không.
 */
export function assertPendingLotNoMismatch(itemId, itemCode, lotNo, mfgDate, expDate, fieldPath = 'newLot.lotNo') {
  if (!lotNo) return null;
  const existing = db()
    .prepare('SELECT id, mfg_date, exp_date, status FROM lots WHERE item_id = ? AND lot_no = ?')
    .get(itemId, lotNo);
  if (!existing) return null;
  const mfg = mfgDate || null;
  const exp = expDate || null;
  if ((existing.mfg_date ?? null) !== mfg || (existing.exp_date ?? null) !== exp) {
    throw ruleViolation(
      'BR-L1_LOT_MISMATCH',
      `Mặt hàng "${itemCode}": Lô "${lotNo}" đã tồn tại nhưng khác ngày SX hoặc hạn dùng (hiện có NSX=${existing.mfg_date ?? 'trống'}, HSD=${existing.exp_date ?? 'trống'}).`,
      [{ field: fieldPath, message: 'Trùng số lô nhưng khác NSX / HSD.' }],
    );
  }
  return existing;
}

/**
 * GĐ4 – BR-K1: Chặn ghi sổ / bỏ ghi sổ / nhận chuyển kho nếu có phiếu kiểm kê chưa hoàn tất
 * có thời điểm chốt >= ngày hạch toán của phiếu và chạm vào ô/mặt hàng thuộc phạm vi kiểm kê.
 */
export function assertNoActiveStocktakeLock(warehouseId, postingDate, touchedEntries, { skipStocktakeId = null } = {}) {
  const hasTable = db().prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'stocktakes'").get();
  if (!hasTable) return;

  const activeStocktakes = db()
    .prepare(
      `SELECT id, doc_no, posting_date, scope_type, scope_id
       FROM stocktakes
       WHERE warehouse_id = ? AND status IN ('counting', 'pending_l1', 'pending_l2')
         AND posting_date >= ?`,
    )
    .all(warehouseId, postingDate);

  if (!activeStocktakes.length) return;

  for (const st of activeStocktakes) {
    if (skipStocktakeId && st.id === skipStocktakeId) continue;

    let hit = false;
    if (st.scope_type === 'warehouse') {
      hit = touchedEntries.length > 0;
    } else if (st.scope_type === 'bin') {
      hit = touchedEntries.some((e) => e.binId === st.scope_id);
    } else if (st.scope_type === 'zone') {
      const binZoneIds = new Set(
        db().prepare('SELECT id FROM bins WHERE zone_id = ?').pluck().all(st.scope_id),
      );
      hit = touchedEntries.some((e) => binZoneIds.has(e.binId));
    } else if (st.scope_type === 'item_group') {
      const groupIds = new Set(
        db()
          .prepare(
            `WITH RECURSIVE t(id) AS (SELECT ? UNION ALL SELECT g.id FROM item_groups g JOIN t ON g.parent_id = t.id)
             SELECT id FROM t`,
          )
          .pluck()
          .all(st.scope_id),
      );
      const itemGroupStmt = db().prepare('SELECT group_id FROM items WHERE id = ?');
      hit = touchedEntries.some((e) => {
        const gid = itemGroupStmt.pluck().get(e.itemId);
        return gid && groupIds.has(gid);
      });
    }

    if (hit) {
      throw ruleViolation(
        'BR-K1_STOCKTAKE_IN_PROGRESS',
        `Ô hàng đang nằm trong phiếu kiểm kê "${st.doc_no}" chưa hoàn tất (thời điểm chốt ${st.posting_date}). Không thể ghi sổ chứng từ có ngày hạch toán ≤ ${st.posting_date}.`,
      );
    }
  }
}

function getBalanceMilli(warehouseId, binId, itemId, lotId) {
  const row = db()
    .prepare(
      'SELECT qty_milli FROM stock_balances WHERE warehouse_id = ? AND bin_id = ? AND item_id = ? AND lot_id IS ?',
    )
    .get(warehouseId, binId, itemId, lotId ?? null);
  return row?.qty_milli ?? 0;
}

function adjustBalance(warehouseId, binId, itemId, lotId, deltaMilli) {
  if (deltaMilli === 0) return;
  const lot = lotId ?? null;
  const row = db()
    .prepare('SELECT id, qty_milli FROM stock_balances WHERE warehouse_id = ? AND bin_id = ? AND item_id = ? AND lot_id IS ?')
    .get(warehouseId, binId, itemId, lot);
  const next = (row?.qty_milli ?? 0) + deltaMilli;
  if (next < 0) {
    throw ruleViolation('BR03_NEGATIVE_STOCK', 'Tồn kho không đủ (không cho phép xuất âm).');
  }
  if (row) {
    if (next === 0) db().prepare('DELETE FROM stock_balances WHERE id = ?').run(row.id);
    else db().prepare('UPDATE stock_balances SET qty_milli = ? WHERE id = ?').run(next, row.id);
  } else if (next > 0) {
    db()
      .prepare('INSERT INTO stock_balances (warehouse_id, bin_id, item_id, lot_id, qty_milli) VALUES (?, ?, ?, ?, ?)')
      .run(warehouseId, binId, itemId, lot, next);
  }
}

function markPeriodNeedsRecost(postingDate) {
  const year = Number(postingDate.slice(0, 4));
  const month = Number(postingDate.slice(5, 7));
  const ym = year * 100 + month;
  db()
    .prepare(
      `UPDATE periods
       SET costing_status = 'needs_recost'
       WHERE (year * 100 + month) >= ? AND lock_status = 'open' AND costing_status = 'costed'`,
    )
    .run(ym);
}

/**
 * Kiểm tra tồn lũy kế trên `stock_ledger` cho 1 khóa (kho, ô, mặt hàng, lô) từ `fromDate` (ngày hạch toán) trở về sau.
 * Thứ tự trong cùng ngày: nhập trước, xuất sau → điểm thấp nhất trong ngày là cuối ngày đó.
 */
function checkTimelineNonNegative({
  warehouseId,
  binId,
  itemId,
  lotId,
  fromDate,
  deltaAtFromDateMilli = 0,
  excludeDocumentId = null,
}) {
  const lot = lotId ?? null;
  const excludeSql = excludeDocumentId ? ' AND document_id <> ?' : '';
  const baseParams = excludeDocumentId
    ? [warehouseId, binId, itemId, lot, fromDate, excludeDocumentId]
    : [warehouseId, binId, itemId, lot, fromDate];

  const opening =
    db()
      .prepare(
        `SELECT COALESCE(SUM(qty_in_milli - qty_out_milli), 0)
         FROM stock_ledger
         WHERE warehouse_id = ? AND bin_id = ? AND item_id = ? AND lot_id IS ?
           AND posting_date < ?${excludeSql}`,
      )
      .pluck()
      .get(...baseParams) ?? 0;

  const dailyRows = db()
    .prepare(
      `SELECT posting_date, SUM(qty_in_milli - qty_out_milli) AS net_milli
       FROM stock_ledger
       WHERE warehouse_id = ? AND bin_id = ? AND item_id = ? AND lot_id IS ?
         AND posting_date >= ?${excludeSql}
       GROUP BY posting_date
       ORDER BY posting_date ASC`,
    )
    .all(...baseParams);

  const byDate = new Map();
  byDate.set(fromDate, deltaAtFromDateMilli);
  for (const r of dailyRows) {
    byDate.set(r.posting_date, (byDate.get(r.posting_date) ?? 0) + r.net_milli);
  }
  const dates = [...byDate.keys()].sort();

  let running = opening;
  for (const d of dates) {
    running += byDate.get(d);
    if (running < 0) {
      return { ok: false, negativeDate: d, resultingMilli: running };
    }
  }
  return { ok: true };
}

/**
 * A1, B7, B8: Kiểm tra đủ tồn lũy kế từ `postingDate` trở về sau cho các dòng xuất (XK, CK, LR thành phần/bộ xuất).
 */
export function assertIssueStockAvailable(warehouseId, postingDate, lines, document) {
  const groups = new Map();
  lines.forEach((l, idx) => {
    const k = balKey(warehouseId, l.binId, l.itemId, l.lotId);
    const cur = groups.get(k) ?? {
      warehouseId,
      binId: l.binId,
      itemId: l.itemId,
      lotId: l.lotId ?? null,
      totalOutMilli: 0,
      firstIdx: l.origIdx ?? idx,
      itemCode: l.itemCode,
      binCode: l.binCode,
      lotNo: l.lotNo,
      baseUnitCode: l.baseUnitCode,
    };
    cur.totalOutMilli += l.baseQtyMilli;
    groups.set(k, cur);
  });

  const shortages = [];
  for (const g of groups.values()) {
    const chk = checkTimelineNonNegative({
      warehouseId: g.warehouseId,
      binId: g.binId,
      itemId: g.itemId,
      lotId: g.lotId,
      fromDate: postingDate,
      deltaAtFromDateMilli: -g.totalOutMilli,
    });
    if (!chk.ok) {
      const lotInfo = g.lotNo ? `, lô ${g.lotNo}` : '';
      const unit = g.baseUnitCode ? ` ${g.baseUnitCode}` : '';
      shortages.push({
        field: `lines.${g.firstIdx}.qty`,
        date: chk.negativeDate,
        message: `Dòng ${g.firstIdx + 1} (${g.itemCode}, ô ${g.binCode}${lotInfo}): tồn lũy kế ngày ${chk.negativeDate} sẽ bị âm (${fromMilli(chk.resultingMilli)}${unit}) khi xuất ${fromMilli(g.totalOutMilli)}${unit}.`,
      });
    }
    const held = heldByOtherDemand(g, document);
    if (held > 0 && !checkTimelineNonNegative({
      ...g, fromDate: postingDate < localDay() ? localDay() : postingDate, deltaAtFromDateMilli: -g.totalOutMilli - held,
    }).ok) {
      throw ruleViolation('STOCK_RESERVED', 'Số lượng này đang được giữ cho đơn bán hoặc lệnh sản xuất khác.', [
        { field: `lines.${g.firstIdx}.qty`, message: 'Chọn ô/lô còn khả dụng hoặc giải phóng phần giữ trước.' },
      ]);
    }
  }

  if (shortages.length) {
    const firstDate = shortages[0].date;
    throw ruleViolation(
      'BR03_NEGATIVE_STOCK',
      `Tồn kho không đủ để xuất: tồn lũy kế bị âm tại ngày ${firstDate} (${shortages.length} nhóm dòng thiếu).`,
      shortages.map(({ field, message }) => ({ field, message })),
    );
  }
}

/**
 * Đơn giá xuất tạm ở GĐ3–GĐ4 (tính theo ngày hạch toán `postingDate`):
 * 1) Bình quân lũy kế trên sổ kho tới `postingDate` (theo kho nếu mặt hàng tính giá theo kho).
 * 2) Nếu chưa có giá trị tồn trên sổ kho → giá kế hoạch trên mặt hàng.
 * 3) Mặc định 0.
 */
export function provisionalBaseCost(itemId, warehouseId, postingDate, costingByWarehouse, plannedCost) {
  const sql = costingByWarehouse
    ? `SELECT COALESCE(SUM(qty_in_milli - qty_out_milli), 0) AS qty_milli,
              COALESCE(SUM(value_in - value_out), 0) AS val
       FROM stock_ledger WHERE item_id = ? AND warehouse_id = ? AND posting_date <= ?`
    : `SELECT COALESCE(SUM(qty_in_milli - qty_out_milli), 0) AS qty_milli,
              COALESCE(SUM(value_in - value_out), 0) AS val
       FROM stock_ledger WHERE item_id = ? AND posting_date <= ?`;
  const row = costingByWarehouse
    ? db().prepare(sql).get(itemId, warehouseId, postingDate)
    : db().prepare(sql).get(itemId, postingDate);
  if (row && row.qty_milli > 0 && row.val > 0) {
    return row.val / fromMilli(row.qty_milli);
  }
  if (plannedCost && plannedCost > 0) return plannedCost;
  return 0;
}

function loadDocAndLines(docId) {
  const doc = db().prepare('SELECT * FROM inventory_documents WHERE id = ?').get(docId);
  if (!doc) throw notFound('Không tìm thấy chứng từ kho.');
  const lines = db()
    .prepare(
      `SELECT l.*,
              i.code AS item_code, i.name AS item_name, i.lot_tracked, i.incoming_quality, i.planned_cost, i.costing_by_warehouse,
              u.code AS unit_code,
              bu.code AS base_unit_code,
              b.code AS bin_code, b.warehouse_id AS bin_warehouse_id, b.status AS bin_status,
              dbin.code AS dest_bin_code, dbin.warehouse_id AS dest_bin_warehouse_id, dbin.status AS dest_bin_status,
              lt.lot_no, lt.item_id AS lot_item_id, lt.mfg_date AS lot_mfg_date, lt.exp_date AS lot_exp_date, lt.status AS lot_status
       FROM inventory_document_lines l
       JOIN items i ON i.id = l.item_id
       JOIN units u ON u.id = l.unit_id
       JOIN units bu ON bu.id = i.base_unit_id
       JOIN bins b ON b.id = l.bin_id
       LEFT JOIN bins dbin ON dbin.id = l.dest_bin_id
       LEFT JOIN lots lt ON lt.id = l.lot_id
       WHERE l.document_id = ?
       ORDER BY l.line_no, l.id`,
    )
    .all(docId);
  return { doc, lines };
}

/**
 * A3, A3-a & GĐ4 (LSX): Tạo hoặc đối chiếu lô mới trên các dòng nhập tại thời điểm ghi sổ.
 * Với NK thành phẩm từ LSX (`source_type='LSX'`, `reason='production_finished'`):
 * tự sinh mã lô `<số LSX>-<2 chữ số thứ tự>` nếu chưa gán lô, và gắn `production_order_id`.
 */
function resolvePendingLotsAtPosting(doc, lines, userId, ip) {
  const purchase = doc.doc_type === 'NK' && doc.reason === 'purchase';
  const isInboundRole = (l) => {
    if (doc.doc_type === 'NK' || doc.doc_type === 'DK') return true;
    if (doc.doc_type === 'LR') {
      return (doc.reason === 'assembly' && l.line_role === 'finished') || (doc.reason === 'disassembly' && l.line_role === 'component');
    }
    return false;
  };

  const insLot = db().prepare(
    'INSERT INTO lots (item_id, lot_no, mfg_date, exp_date, supplier_id, production_order_id, status, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const setLineLot = db().prepare('UPDATE inventory_document_lines SET lot_id = ?, new_lot_no = COALESCE(new_lot_no, ?) WHERE id = ?');

  let lsxOrder = null;
  if (doc.doc_type === 'NK' && doc.reason === 'production_finished' && doc.source_type === 'LSX' && doc.source_id) {
    lsxOrder = db().prepare('SELECT id, doc_no, lot_seq FROM production_orders WHERE id = ?').get(doc.source_id);
  }

  lines.forEach((l, idx) => {
    if (!isInboundRole(l)) return;
    if (l.lot_id) return;

    let lotNo = l.new_lot_no;
    let mfg = l.new_lot_mfg_date || null;
    let exp = l.new_lot_exp_date || null;
    let prodOrderId = null;

    // GĐ4: Nhập TP từ lệnh SX → tự sinh mã lô `<số LSX>-<2 chữ số thứ tự>`
    if (lsxOrder && l.lot_tracked && !lotNo) {
      lsxOrder.lot_seq = (lsxOrder.lot_seq ?? 0) + 1;
      db().prepare('UPDATE production_orders SET lot_seq = ? WHERE id = ?').run(lsxOrder.lot_seq, lsxOrder.id);
      lotNo = `${lsxOrder.doc_no}-${String(lsxOrder.lot_seq).padStart(2, '0')}`;
      if (!mfg) mfg = doc.posting_date ?? doc.doc_date;
      prodOrderId = lsxOrder.id;
    } else if (lsxOrder) {
      prodOrderId = lsxOrder.id;
    }

    if (!lotNo) return;

    const existing = assertPendingLotNoMismatch(l.item_id, l.item_code, lotNo, mfg, exp, `lines.${idx}.newLot.lotNo`);
    let lotId;
    const status = existing?.status ?? (doc.doc_type === 'DK'
      ? (l.new_lot_status ?? 'available')
      : purchase && l.incoming_quality ? 'quarantine' : 'available');
    if (existing) {
      lotId = existing.id;
      if (prodOrderId) {
        db().prepare('UPDATE lots SET production_order_id = COALESCE(production_order_id, ?) WHERE id = ?').run(prodOrderId, lotId);
      }
    } else {
      const supplierId = doc.doc_type === 'NK' && doc.reason === 'purchase' ? doc.partner_id : null;
      lotId = Number(
        insLot.run(l.item_id, lotNo, mfg, exp, supplierId, prodOrderId, status, doc.created_by).lastInsertRowid,
      );
      if (status === 'quarantine') {
        db().prepare('INSERT INTO incoming_quality_checks (lot_id, document_id) VALUES (?, ?)').run(lotId, doc.id);
        writeAudit({ userId: userId ?? doc.created_by, ip, action: 'INCOMING_QUALITY_PENDING', entity: 'lots', entityId: lotId,
          after: { documentId: doc.id, lotNo, status: 'pending' } });
      }
    }
    setLineLot.run(lotId, lotNo, l.id);
    l.lot_id = lotId;
    l.lot_no = lotNo;
    l.lot_item_id = l.item_id;
    l.lot_mfg_date = mfg;
    l.lot_exp_date = exp;
    l.lot_status = status;
  });
}

function getDiscrepancyForDoc(doc) {
  if (doc.source_type !== 'TRANSFER_DISCREPANCY' || !doc.source_id) return null;
  return db().prepare('SELECT * FROM transfer_discrepancies WHERE id = ?').get(doc.source_id) ?? null;
}

function isShortageReturnTransfer(doc) {
  if (doc.doc_type !== 'CK') return false;
  const disc = getDiscrepancyForDoc(doc);
  return !!disc && disc.diff_base_qty_milli < 0;
}

function isSurplusSupplementTransfer(doc) {
  if (doc.doc_type !== 'CK') return false;
  const disc = getDiscrepancyForDoc(doc);
  return !!disc && disc.diff_base_qty_milli > 0;
}

function isLineOutbound(doc, l) {
  if (doc.doc_type === 'XK') {
    // G4: XK transfer_loss xuất từ sổ vận chuyển (không trừ tồn kho vật lý tại kho đi)
    if (doc.reason === 'transfer_loss' && doc.source_type === 'TRANSFER_DISCREPANCY') return false;
    return true;
  }
  if (doc.doc_type === 'CK') {
    // CK ngược xử lý thiếu đang vận chuyển không xuất từ kho đi mà xuất từ sổ vận chuyển nhập về kho đi
    if (isShortageReturnTransfer(doc)) return false;
    return true;
  }
  if (doc.doc_type === 'LR') {
    return (doc.reason === 'assembly' && l.line_role === 'component') || (doc.reason === 'disassembly' && l.line_role === 'finished');
  }
  return false;
}

/** Kiểm tra lại ngày hạch toán, lô, ô và đơn giá tại thời điểm ghi sổ. */
function validateLinesAtPosting(doc, lines, effectivePostingDate) {
  if (effectivePostingDate < doc.doc_date) {
    throw ruleViolation('BR-D8_POSTING_BEFORE_DOC_DATE', 'Ngày hạch toán không được nhỏ hơn ngày chứng từ.', [
      { field: 'postingDate', message: 'Ngày hạch toán phải lớn hơn hoặc bằng ngày chứng từ.' },
    ]);
  }
  if (!lines.length) {
    throw ruleViolation('DOC_NO_LINES', 'Chứng từ phải có ít nhất một dòng hàng.');
  }

  // Phần D: Kiểm tra lại quy tắc loại kho tại thời điểm ghi sổ
  const srcWh = db().prepare('SELECT id, code, name, type FROM warehouses WHERE id = ?').get(doc.warehouse_id);
  const dstWh = doc.dest_warehouse_id
    ? db().prepare('SELECT id, code, name, type FROM warehouses WHERE id = ?').get(doc.dest_warehouse_id)
    : null;
  assertWarehouseTypeDocRules({
    docType: doc.doc_type,
    reason: doc.reason,
    warehouse: srcWh,
    destWarehouse: dstWh,
    inspectionResult: doc.inspection_result,
    allowSystemReason: doc.source_type === 'KK' || doc.source_type === 'TRANSFER_DISCREPANCY',
  });

  const shortageReturn = isShortageReturnTransfer(doc);
  const disposalTransfer = isDisposalTransfer(doc.doc_type, doc.reason, srcWh, dstWh);
  const isLineInbound = (l) =>
    doc.doc_type === 'NK' ||
    doc.doc_type === 'DK' ||
    (doc.doc_type === 'LR' &&
      ((doc.reason === 'assembly' && l.line_role === 'finished') || (doc.reason === 'disassembly' && l.line_role === 'component')));
  const lotErrors = [];
  lines.forEach((l, idx) => {
    // Phần E: Kiểm tra lại điều kiện bảo quản tại thời điểm ghi sổ
    if (isLineInbound(l) || shortageReturn) {
      assertBinMeetsItemStorage(l.item_id, l.bin_id, { field: `lines.${idx}.binId`, prefix: `Dòng ${idx + 1}` });
    } else if (doc.doc_type === 'CK' && doc.reason === 'relocate' && l.dest_bin_id) {
      assertBinMeetsItemStorage(l.item_id, l.dest_bin_id, { field: `lines.${idx}.destBinId`, prefix: `Dòng ${idx + 1}` });
    }
    // Với CK ngược xử lý thiếu đang vận chuyển, bin_id là ô trả về tại dest_warehouse_id
    const checkBinWarehouse = shortageReturn ? doc.dest_warehouse_id : doc.warehouse_id;
    if (l.bin_warehouse_id !== checkBinWarehouse) {
      throw ruleViolation('BR-V1_INVALID_BIN', `Dòng ${idx + 1}: Ô "${l.bin_code}" không thuộc kho của chứng từ.`, [
        { field: `lines.${idx}.binId`, message: 'Ô không thuộc kho chứng từ.' },
      ]);
    }
    if (l.bin_status !== 'active') {
      throw ruleViolation('BIN_NOT_ACTIVE', `Dòng ${idx + 1}: Ô "${l.bin_code}" đang khóa hoặc ngừng theo dõi.`, [
        { field: `lines.${idx}.binId`, message: 'Ô không hoạt động.' },
      ]);
    }
    if (doc.doc_type === 'CK' && doc.reason === 'relocate') {
      if (!l.dest_bin_id || l.dest_bin_warehouse_id !== doc.warehouse_id || l.dest_bin_status !== 'active') {
        throw ruleViolation('BR-V1_INVALID_BIN', `Dòng ${idx + 1}: Ô đích chuyển vị trí không hợp lệ.`, [
          { field: `lines.${idx}.destBinId`, message: 'Ô đích không hợp lệ.' },
        ]);
      }
      if (l.dest_bin_id === l.bin_id) {
        throw ruleViolation('BR10_SAME_BIN', `Dòng ${idx + 1}: Ô đích phải khác ô nguồn.`, [
          { field: `lines.${idx}.destBinId`, message: 'Ô đích phải khác ô nguồn.' },
        ]);
      }
    }
    if (l.lot_tracked && !l.lot_id) {
      throw ruleViolation('BR-L1_LOT_REQUIRED', `Dòng ${idx + 1} (${l.item_code}): Mặt hàng quản lý theo lô bắt buộc chọn lô.`, [
        { field: `lines.${idx}.lotId`, message: 'Bắt buộc chọn lô.' },
      ]);
    }
    if (!l.lot_tracked && l.lot_id) {
      throw ruleViolation('LOT_NOT_TRACKED', `Dòng ${idx + 1} (${l.item_code}): Mặt hàng không quản lý theo lô.`, [
        { field: `lines.${idx}.lotId`, message: 'Không dùng lô cho mặt hàng này.' },
      ]);
    }
    if (l.lot_id && l.lot_item_id !== l.item_id) {
      throw ruleViolation('INVALID_LOT', `Dòng ${idx + 1}: Lô không thuộc mặt hàng "${l.item_code}".`, [
        { field: `lines.${idx}.lotId`, message: 'Lô không khớp mặt hàng.' },
      ]);
    }

    // B1: Kiểm tra đơn giá khi ghi sổ phiếu nhập và số dư đầu kỳ (stocktake_surplus do hệ thống sinh nên cho phép >= 0)
    if (doc.doc_type === 'DK' || (doc.doc_type === 'NK' && REQUIRE_POSITIVE_COST_NK_REASONS.has(doc.reason))) {
      if (!(l.unit_cost > 0)) {
        throw ruleViolation(
          'BR-C1_UNIT_COST_REQUIRED',
          `Dòng ${idx + 1} (${l.item_code}): Bắt buộc nhập đơn giá lớn hơn 0.`,
          [{ field: `lines.${idx}.unitCost`, message: 'Đơn giá phải lớn hơn 0.' }],
        );
      }
    } else if (doc.doc_type === 'NK' && PLANNED_COST_NK_REASONS.has(doc.reason)) {
      if (!(l.unit_cost > 0)) {
        if (!(l.planned_cost > 0)) {
          throw ruleViolation(
            'BR-C2_PLANNED_COST_MISSING',
            `Dòng ${idx + 1} (${l.item_code}): Mặt hàng chưa có giá kế hoạch, không thể ghi sổ với giá 0.`,
            [{ field: `lines.${idx}.unitCost`, message: 'Mặt hàng chưa có giá kế hoạch.' }],
          );
        }
        const computedUnitCost = Number((l.planned_cost * l.ratio).toFixed(4));
        const computedAmount = Math.round(fromMilli(l.qty_milli) * computedUnitCost);
        db()
          .prepare('UPDATE inventory_document_lines SET unit_cost = ?, amount = ? WHERE id = ?')
          .run(computedUnitCost, computedAmount, l.id);
        l.unit_cost = computedUnitCost;
        l.amount = computedAmount;
      }
    }

    // B4 & B8: kiểm tra HSD / trạng thái lô theo ngày hạch toán cho mọi dòng xuất (XK, CK, LR xuất)
    if (isLineOutbound(doc, l) && !ALLOW_NON_AVAILABLE_LOT_REASONS.has(doc.reason) && l.lot_id) {
      if (l.lot_status === 'expired' || (l.lot_exp_date && l.lot_exp_date < effectivePostingDate)) {
        lotErrors.push({
          code: 'BR-L2_LOT_EXPIRED',
          field: `lines.${idx}.lotId`,
          message: `Dòng ${idx + 1} (${l.item_code}, lô ${l.lot_no}): Lô đã hết hạn (${l.lot_exp_date ?? 'trạng thái hết hạn'}) tính đến ngày hạch toán ${effectivePostingDate}, không được xuất.`,
        });
      } else if (l.lot_status === 'quarantine' && disposalTransfer) {
        assertDisposalOrigin({
          sourceType: doc.source_type, sourceId: doc.source_id, warehouseId: doc.warehouse_id,
          itemId: l.item_id, lotId: l.lot_id, postingDate: effectivePostingDate,
        });
      } else if (l.lot_status === 'locked' || l.lot_status === 'quarantine') {
        lotErrors.push({
          code: 'BR-L2_LOT_NOT_AVAILABLE',
          field: `lines.${idx}.lotId`,
          message: `Dòng ${idx + 1} (${l.item_code}, lô ${l.lot_no}): Lô đang ở trạng thái ${l.lot_status === 'quarantine' ? 'chờ kiểm tra (cách ly)' : 'khóa'}, không được xuất.`,
        });
      }
    }
  });
  if (lotErrors.length) {
    throw ruleViolation(
      lotErrors[0].code,
      lotErrors[0].message,
      lotErrors.map(({ field, message }) => ({ field, message })),
    );
  }
}

function insertLedgerRow(entry) {
  const { lastInsertRowid } = db()
    .prepare(
      `INSERT INTO stock_ledger
        (posting_date, period_ym, document_id, line_id, warehouse_id, bin_id, item_id, lot_id,
         qty_in_milli, qty_out_milli, unit_cost, value_in, value_out, cost_source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      entry.postingDate,
      entry.periodYm,
      entry.documentId,
      entry.lineId,
      entry.warehouseId,
      entry.binId,
      entry.itemId,
      entry.lotId ?? null,
      entry.qtyInMilli ?? 0,
      entry.qtyOutMilli ?? 0,
      entry.unitCost ?? 0,
      entry.valueIn ?? 0,
      entry.valueOut ?? 0,
      entry.costSource,
    );
  appendPostLedgerEvent(
    Number(lastInsertRowid),
    { userId: entry.actorUserId ?? null, reason: entry.eventReason ?? 'Ghi sổ chứng từ' },
    db(),
  );
}

/** G4: Ghi sổ vận chuyển riêng (`in_transit_ledger`) — không ghi dòng ảo vào thẻ kho kho thật. */
function insertTransitRow(entry) {
  db()
    .prepare(
      `INSERT INTO in_transit_ledger
        (posting_date, period_ym, document_id, transfer_document_id, transfer_line_id,
         from_warehouse_id, to_warehouse_id, item_id, lot_id,
         qty_in_milli, qty_out_milli, unit_cost, value_in, value_out, entry_type)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      entry.postingDate,
      entry.periodYm,
      entry.documentId,
      entry.transferDocumentId,
      entry.transferLineId,
      entry.fromWarehouseId,
      entry.toWarehouseId,
      entry.itemId,
      entry.lotId ?? null,
      entry.qtyInMilli ?? 0,
      entry.qtyOutMilli ?? 0,
      entry.unitCost ?? 0,
      entry.valueIn ?? 0,
      entry.valueOut ?? 0,
      entry.entryType,
    );
}

function postInbound(doc, lines, effectivePostingDate, periodYm) {
  for (const l of lines) {
    const baseQty = fromMilli(l.base_qty_milli);
    const baseUnitCost = baseQty > 0 ? l.amount / baseQty : 0;
    let costSource = 'receipt';
    if (doc.doc_type === 'DK') costSource = 'opening';
    else if (PLANNED_COST_NK_REASONS.has(doc.reason)) costSource = 'planned';
    else if (l.keep_manual_cost) costSource = 'manual';

    insertLedgerRow({
      postingDate: effectivePostingDate,
      periodYm,
      documentId: doc.id,
      lineId: l.id,
      warehouseId: doc.warehouse_id,
      binId: l.bin_id,
      itemId: l.item_id,
      lotId: l.lot_id,
      qtyInMilli: l.base_qty_milli,
      qtyOutMilli: 0,
      unitCost: baseUnitCost,
      valueIn: l.amount,
      valueOut: 0,
      costSource,
    });
    adjustBalance(doc.warehouse_id, l.bin_id, l.item_id, l.lot_id, l.base_qty_milli);
  }
}

function postIssue(doc, lines, effectivePostingDate, periodYm) {
  // G4: XK lý do transfer_loss xử lý thiếu đang vận chuyển:
  // CHỈ ghi xuất từ sổ vận chuyển (`in_transit_ledger`), KHÔNG ghi dòng nhập/xuất ảo vào thẻ kho kho đi!
  if (doc.reason === 'transfer_loss' && doc.source_type === 'TRANSFER_DISCREPANCY' && doc.source_id) {
    const disc = getDiscrepancyForDoc(doc);
    if (!disc || disc.diff_base_qty_milli >= 0) {
      throw ruleViolation('INVALID_SOURCE_DOC', 'Biên bản chênh lệch không hợp lệ để xuất hao hụt.');
    }
    for (const l of lines) {
      const baseQty = fromMilli(l.base_qty_milli);
      const baseUnitCost = disc.unit_cost > 0 ? disc.unit_cost : baseQty > 0 ? l.amount / baseQty : l.unit_cost / l.ratio;
      const valueOut = Math.round(baseQty * baseUnitCost);
      insertTransitRow({
        postingDate: effectivePostingDate,
        periodYm,
        documentId: doc.id,
        transferDocumentId: disc.document_id,
        transferLineId: disc.line_id,
        fromWarehouseId: disc.from_warehouse_id,
        toWarehouseId: disc.to_warehouse_id,
        itemId: l.item_id,
        lotId: l.lot_id,
        qtyInMilli: 0,
        qtyOutMilli: l.base_qty_milli,
        unitCost: baseUnitCost,
        valueIn: 0,
        valueOut,
        entryType: 'loss',
      });
    }
    return;
  }

  // A1 & B8: Kiểm tra tồn lũy kế không âm tại mọi ngày từ ngày hạch toán trở về sau
  assertIssueStockAvailable(
    doc.warehouse_id,
    effectivePostingDate,
    lines.map((l) => ({
      binId: l.bin_id,
      itemId: l.item_id,
      lotId: l.lot_id,
      baseQtyMilli: l.base_qty_milli,
      itemCode: l.item_code,
      binCode: l.bin_code,
      lotNo: l.lot_no,
      baseUnitCode: l.base_unit_code,
    })),
    { docType: doc.doc_type, reason: doc.reason, sourceType: doc.source_type, sourceId: doc.source_id },
  );

  const updateLineCost = db().prepare('UPDATE inventory_document_lines SET unit_cost = ?, amount = ? WHERE id = ?');

  for (const l of lines) {
    const baseQty = fromMilli(l.base_qty_milli);
    let baseUnitCost;
    let valueOut;
    let costSource;

    if (l.keep_manual_cost || l.unit_cost > 0) {
      baseUnitCost = baseQty > 0 ? l.amount / baseQty : l.unit_cost / l.ratio;
      valueOut = l.amount;
      costSource = l.keep_manual_cost ? 'manual' : 'provisional';
    } else {
      baseUnitCost = provisionalBaseCost(
        l.item_id,
        doc.warehouse_id,
        effectivePostingDate,
        !!l.costing_by_warehouse,
        l.planned_cost,
      );
      const lineUnitCost = Number((baseUnitCost * l.ratio).toFixed(4));
      valueOut = Math.round(baseQty * baseUnitCost);
      updateLineCost.run(lineUnitCost, valueOut, l.id);
      l.unit_cost = lineUnitCost;
      l.amount = valueOut;
      costSource = 'provisional';
    }

    insertLedgerRow({
      postingDate: effectivePostingDate,
      periodYm,
      documentId: doc.id,
      lineId: l.id,
      warehouseId: doc.warehouse_id,
      binId: l.bin_id,
      itemId: l.item_id,
      lotId: l.lot_id,
      qtyInMilli: 0,
      qtyOutMilli: l.base_qty_milli,
      unitCost: baseUnitCost,
      valueIn: 0,
      valueOut,
      costSource,
    });
    adjustBalance(doc.warehouse_id, l.bin_id, l.item_id, l.lot_id, -l.base_qty_milli);
  }
}

/** GĐ4: Ghi sổ phiếu chuyển kho (CK) – gồm chuyển vị trí trong kho (1 bước), chuyển giữa 2 kho (bước xuất đi), trả về từ vận chuyển (G4) và CK bổ sung phần thừa (G2). */
function postTransfer(doc, lines, effectivePostingDate, periodYm) {
  const updateLineCost = db().prepare('UPDATE inventory_document_lines SET unit_cost = ?, amount = ? WHERE id = ?');

  // Trường hợp 1: CK ngược trả hàng thiếu đang vận chuyển về lại kho đi (G4: xuất sổ vận chuyển + nhập kho đi)
  if (doc.reason === 'transfer' && doc.source_type === 'TRANSFER_DISCREPANCY' && doc.source_id) {
    const disc = getDiscrepancyForDoc(doc);
    if (disc && disc.diff_base_qty_milli < 0) {
      for (const l of lines) {
        const baseQty = fromMilli(l.base_qty_milli);
        const baseUnitCost = disc.unit_cost > 0 ? disc.unit_cost : l.unit_cost / l.ratio;
        const valueIn = Math.round(baseQty * baseUnitCost);
        const lineUnitCost = Number((baseUnitCost * l.ratio).toFixed(4));
        updateLineCost.run(lineUnitCost, valueIn, l.id);
        l.unit_cost = lineUnitCost;
        l.amount = valueIn;

        insertTransitRow({
          postingDate: effectivePostingDate,
          periodYm,
          documentId: doc.id,
          transferDocumentId: disc.document_id,
          transferLineId: disc.line_id,
          fromWarehouseId: disc.from_warehouse_id,
          toWarehouseId: disc.to_warehouse_id,
          itemId: l.item_id,
          lotId: l.lot_id,
          qtyInMilli: 0,
          qtyOutMilli: l.base_qty_milli,
          unitCost: baseUnitCost,
          valueIn: 0,
          valueOut: valueIn,
          entryType: 'return',
        });

        insertLedgerRow({
          postingDate: effectivePostingDate,
          periodYm,
          documentId: doc.id,
          lineId: l.id,
          warehouseId: doc.dest_warehouse_id,
          binId: l.dest_bin_id ?? l.bin_id,
          itemId: l.item_id,
          lotId: l.lot_id,
          qtyInMilli: l.base_qty_milli,
          qtyOutMilli: 0,
          unitCost: baseUnitCost,
          valueIn,
          valueOut: 0,
          costSource: 'receipt',
        });
        adjustBalance(doc.dest_warehouse_id, l.dest_bin_id ?? l.bin_id, l.item_id, l.lot_id, l.base_qty_milli);
      }
      db()
        .prepare(
          "UPDATE inventory_documents SET transfer_status = 'received', received_date = ?, received_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?",
        )
        .run(effectivePostingDate, doc.id);
      return;
    }

    // Trường hợp 2 (G2): CK bổ sung phần thừa (xác nhận kho đi xuất thiếu sổ → xuất kho đi + nhập kho đến cùng transaction)
    if (disc && disc.diff_base_qty_milli > 0) {
      assertNoActiveStocktakeLock(
        doc.dest_warehouse_id,
        effectivePostingDate,
        lines.map((l) => ({ binId: l.dest_bin_id ?? disc.to_bin_id, itemId: l.item_id })),
      );
      assertIssueStockAvailable(
        doc.warehouse_id,
        effectivePostingDate,
        lines.map((l) => ({
          binId: l.bin_id,
          itemId: l.item_id,
          lotId: l.lot_id,
          baseQtyMilli: l.base_qty_milli,
          itemCode: l.item_code,
          binCode: l.bin_code,
          lotNo: l.lot_no,
          baseUnitCode: l.base_unit_code,
        })),
      );
      for (const l of lines) {
        const baseQty = fromMilli(l.base_qty_milli);
        const baseUnitCost =
          disc.unit_cost > 0
            ? disc.unit_cost
            : provisionalBaseCost(l.item_id, doc.warehouse_id, effectivePostingDate, !!l.costing_by_warehouse, l.planned_cost);
        const value = Math.round(baseQty * baseUnitCost);
        const lineUnitCost = Number((baseUnitCost * l.ratio).toFixed(4));
        updateLineCost.run(lineUnitCost, value, l.id);
        l.unit_cost = lineUnitCost;
        l.amount = value;

        insertLedgerRow({
          postingDate: effectivePostingDate,
          periodYm,
          documentId: doc.id,
          lineId: l.id,
          warehouseId: doc.warehouse_id,
          binId: l.bin_id,
          itemId: l.item_id,
          lotId: l.lot_id,
          qtyInMilli: 0,
          qtyOutMilli: l.base_qty_milli,
          unitCost: baseUnitCost,
          valueIn: 0,
          valueOut: value,
          costSource: 'provisional',
        });
        adjustBalance(doc.warehouse_id, l.bin_id, l.item_id, l.lot_id, -l.base_qty_milli);

        const toBinId = l.dest_bin_id ?? disc.to_bin_id;
        insertLedgerRow({
          postingDate: effectivePostingDate,
          periodYm,
          documentId: doc.id,
          lineId: l.id,
          warehouseId: doc.dest_warehouse_id,
          binId: toBinId,
          itemId: l.item_id,
          lotId: l.lot_id,
          qtyInMilli: l.base_qty_milli,
          qtyOutMilli: 0,
          unitCost: baseUnitCost,
          valueIn: value,
          valueOut: 0,
          costSource: 'receipt',
        });
        adjustBalance(doc.dest_warehouse_id, toBinId, l.item_id, l.lot_id, l.base_qty_milli);
      }
      db()
        .prepare(
          "UPDATE inventory_documents SET transfer_status = 'received', received_date = ?, received_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?",
        )
        .run(effectivePostingDate, doc.id);
      return;
    }
  }

  // Kiểm tra tồn lũy kế kho đi
  assertIssueStockAvailable(
    doc.warehouse_id,
    effectivePostingDate,
    lines.map((l) => ({
      binId: l.bin_id,
      itemId: l.item_id,
      lotId: l.lot_id,
      baseQtyMilli: l.base_qty_milli,
      itemCode: l.item_code,
      binCode: l.bin_code,
      lotNo: l.lot_no,
      baseUnitCode: l.base_unit_code,
    })),
  );

  for (const l of lines) {
    const baseQty = fromMilli(l.base_qty_milli);
    const baseUnitCost =
      l.keep_manual_cost || l.unit_cost > 0
        ? baseQty > 0
          ? l.amount / baseQty
          : l.unit_cost / l.ratio
        : provisionalBaseCost(l.item_id, doc.warehouse_id, effectivePostingDate, !!l.costing_by_warehouse, l.planned_cost);
    const lineUnitCost = Number((baseUnitCost * l.ratio).toFixed(4));
    const value = Math.round(baseQty * baseUnitCost);
    updateLineCost.run(lineUnitCost, value, l.id);
    l.unit_cost = lineUnitCost;
    l.amount = value;

    // Dòng xuất tại ô đi (kho đi)
    insertLedgerRow({
      postingDate: effectivePostingDate,
      periodYm,
      documentId: doc.id,
      lineId: l.id,
      warehouseId: doc.warehouse_id,
      binId: l.bin_id,
      itemId: l.item_id,
      lotId: l.lot_id,
      qtyInMilli: 0,
      qtyOutMilli: l.base_qty_milli,
      unitCost: baseUnitCost,
      valueIn: 0,
      valueOut: value,
      costSource: l.keep_manual_cost ? 'manual' : 'provisional',
    });
    adjustBalance(doc.warehouse_id, l.bin_id, l.item_id, l.lot_id, -l.base_qty_milli);

    // Nếu chuyển vị trí trong cùng kho (1 bước): ghi luôn dòng nhập vào ô mới với cùng giá trị (BR15)
    if (doc.reason === 'relocate') {
      insertLedgerRow({
        postingDate: effectivePostingDate,
        periodYm,
        documentId: doc.id,
        lineId: l.id,
        warehouseId: doc.warehouse_id,
        binId: l.dest_bin_id,
        itemId: l.item_id,
        lotId: l.lot_id,
        qtyInMilli: l.base_qty_milli,
        qtyOutMilli: 0,
        unitCost: baseUnitCost,
        valueIn: value,
        valueOut: 0,
        costSource: l.keep_manual_cost ? 'manual' : 'provisional',
      });
      adjustBalance(doc.warehouse_id, l.dest_bin_id, l.item_id, l.lot_id, l.base_qty_milli);
    } else if (doc.reason === 'transfer') {
      // G4: Bước xuất đi CK 2 bước → ghi nhập vào sổ vận chuyển riêng (`in_transit_ledger`)
      insertTransitRow({
        postingDate: effectivePostingDate,
        periodYm,
        documentId: doc.id,
        transferDocumentId: doc.id,
        transferLineId: l.id,
        fromWarehouseId: doc.warehouse_id,
        toWarehouseId: doc.dest_warehouse_id,
        itemId: l.item_id,
        lotId: l.lot_id,
        qtyInMilli: l.base_qty_milli,
        qtyOutMilli: 0,
        unitCost: baseUnitCost,
        valueIn: value,
        valueOut: 0,
        entryType: 'ship',
      });
    }
  }

  if (doc.reason === 'transfer') {
    db().prepare("UPDATE inventory_documents SET transfer_status = 'in_transit' WHERE id = ?").run(doc.id);
  }
}

/**
 * GĐ4 + G2 + G4: Ghi sổ bước nhận chuyển kho 2 bước (tại kho đến, giá = giá xuất kho đi theo BR15).
 * - G2: SL ghi sổ kho đến tối đa bằng SL xuất đi (`ledgerReceiveBaseQtyMilli = Math.min(received, shipped)`).
 * - G4: Đồng thời ghi xuất khỏi `in_transit_ledger` đúng phần `ledgerReceiveBaseQtyMilli`.
 */
export function postTransferReceiveEntries(doc, receiveItems, receivedDate, { actorId = null, ip = '' } = {}) {
  assertNoCostingInProgress();
  const periodYm = Number(receivedDate.slice(0, 4)) * 100 + Number(receivedDate.slice(5, 7));

  assertNoActiveStocktakeLock(
    doc.dest_warehouse_id,
    receivedDate,
    receiveItems.filter((x) => x.ledgerReceiveBaseQtyMilli > 0).map((x) => ({ binId: x.destBinId, itemId: x.itemId })),
  );

  for (const r of receiveItems) {
    const qtyToBookMilli = r.ledgerReceiveBaseQtyMilli ?? r.receivedBaseQtyMilli;
    if (qtyToBookMilli <= 0) continue;
    const baseQty = fromMilli(qtyToBookMilli);
    const valueIn = Math.round(baseQty * r.shippedBaseUnitCost);

    // Xuất khỏi sổ vận chuyển
    insertTransitRow({
      postingDate: receivedDate,
      periodYm,
      documentId: doc.id,
      transferDocumentId: doc.id,
      transferLineId: r.lineId,
      fromWarehouseId: doc.warehouse_id,
      toWarehouseId: doc.dest_warehouse_id,
      itemId: r.itemId,
      lotId: r.lotId,
      qtyInMilli: 0,
      qtyOutMilli: qtyToBookMilli,
      unitCost: r.shippedBaseUnitCost,
      valueIn: 0,
      valueOut: valueIn,
      entryType: 'receive',
    });

    // Nhập vào sổ kho kho đến
    insertLedgerRow({
      postingDate: receivedDate,
      periodYm,
      documentId: doc.id,
      lineId: r.lineId,
      warehouseId: doc.dest_warehouse_id,
      binId: r.destBinId,
      itemId: r.itemId,
      lotId: r.lotId,
      qtyInMilli: qtyToBookMilli,
      qtyOutMilli: 0,
      unitCost: r.shippedBaseUnitCost,
      valueIn,
      valueOut: 0,
      costSource: 'receipt',
    });
    adjustBalance(doc.dest_warehouse_id, r.destBinId, r.itemId, r.lotId, qtyToBookMilli);
  }
  // G5: Đồng bộ việc bổ sung cho các ô vừa nhận hàng (tự đóng nếu đạt >= mức tối thiểu)
  syncReplenishmentTasksForBins(
    receiveItems
      .filter((r) => (r.ledgerReceiveBaseQtyMilli ?? r.receivedBaseQtyMilli) > 0)
      .map((r) => ({ warehouseId: doc.dest_warehouse_id, binId: r.destBinId, itemId: r.itemId })),
    { documentId: doc.id, actorId, ip },
  );
  markPeriodNeedsRecost(receivedDate);
}

/** GĐ4: Ghi sổ phiếu lắp ráp / tháo dỡ (LR) trong một transaction: xuất thành phần + nhập bộ (hoặc ngược lại). */
function postAssembly(doc, lines, effectivePostingDate, periodYm) {
  const outLines = [];
  const inLines = [];
  lines.forEach((l, idx) => {
    const isOut = isLineOutbound(doc, l);
    if (isOut) outLines.push({ ...l, _idx: idx });
    else inLines.push({ ...l, _idx: idx });
  });
  if (!outLines.length || !inLines.length) {
    throw ruleViolation('INVALID_ASSEMBLY_LINES', 'Phiếu lắp ráp / tháo dỡ phải có đủ cả dòng thành phần và dòng thành phẩm bộ.');
  }

  // Kiểm tra tồn lũy kế cho toàn bộ dòng xuất (BR03, A1)
  assertIssueStockAvailable(
    doc.warehouse_id,
    effectivePostingDate,
    outLines.map((l) => ({
      origIdx: l._idx,
      binId: l.bin_id,
      itemId: l.item_id,
      lotId: l.lot_id,
      baseQtyMilli: l.base_qty_milli,
      itemCode: l.item_code,
      binCode: l.bin_code,
      lotNo: l.lot_no,
      baseUnitCode: l.base_unit_code,
    })),
  );

  const updateLineCost = db().prepare('UPDATE inventory_document_lines SET unit_cost = ?, amount = ? WHERE id = ?');
  let totalOutValue = 0;

  // 1) Xuất các dòng đầu vào
  for (const l of outLines) {
    const baseQty = fromMilli(l.base_qty_milli);
    const baseUnitCost =
      l.keep_manual_cost || l.unit_cost > 0
        ? baseQty > 0
          ? l.amount / baseQty
          : l.unit_cost / l.ratio
        : provisionalBaseCost(l.item_id, doc.warehouse_id, effectivePostingDate, !!l.costing_by_warehouse, l.planned_cost);
    const lineUnitCost = Number((baseUnitCost * l.ratio).toFixed(4));
    const valueOut = Math.round(baseQty * baseUnitCost);
    updateLineCost.run(lineUnitCost, valueOut, l.id);
    // cập nhật trên object lines gốc để ảnh chụp ghi sổ (TV4) đúng giá mới
    lines[l._idx].unit_cost = lineUnitCost;
    lines[l._idx].amount = valueOut;
    totalOutValue += valueOut;

    insertLedgerRow({
      postingDate: effectivePostingDate,
      periodYm,
      documentId: doc.id,
      lineId: l.id,
      warehouseId: doc.warehouse_id,
      binId: l.bin_id,
      itemId: l.item_id,
      lotId: l.lot_id,
      qtyInMilli: 0,
      qtyOutMilli: l.base_qty_milli,
      unitCost: baseUnitCost,
      valueIn: 0,
      valueOut,
      costSource: l.keep_manual_cost ? 'manual' : 'provisional',
    });
    adjustBalance(doc.warehouse_id, l.bin_id, l.item_id, l.lot_id, -l.base_qty_milli);
  }

  // 2) Phân bổ tổng giá trị xuất cho các dòng nhập (giá bộ = tổng giá trị thành phần, BR15)
  const weights = inLines.map((l) => {
    const baseQty = fromMilli(l.base_qty_milli);
    return l.planned_cost && l.planned_cost > 0 ? baseQty * l.planned_cost : baseQty;
  });
  const totalWeight = weights.reduce((s, w) => s + w, 0);
  let allocated = 0;

  inLines.forEach((l, i) => {
    const baseQty = fromMilli(l.base_qty_milli);
    const valueIn =
      i === inLines.length - 1
        ? totalOutValue - allocated
        : totalWeight > 0
          ? Math.round((totalOutValue * weights[i]) / totalWeight)
          : 0;
    allocated += valueIn;
    const baseUnitCost = baseQty > 0 ? valueIn / baseQty : 0;
    const lineUnitCost = Number((baseUnitCost * l.ratio).toFixed(4));
    updateLineCost.run(lineUnitCost, valueIn, l.id);
    lines[l._idx].unit_cost = lineUnitCost;
    lines[l._idx].amount = valueIn;

    insertLedgerRow({
      postingDate: effectivePostingDate,
      periodYm,
      documentId: doc.id,
      lineId: l.id,
      warehouseId: doc.warehouse_id,
      binId: l.bin_id,
      itemId: l.item_id,
      lotId: l.lot_id,
      qtyInMilli: l.base_qty_milli,
      qtyOutMilli: 0,
      unitCost: baseUnitCost,
      valueIn,
      valueOut: 0,
      costSource: 'provisional',
    });
    adjustBalance(doc.warehouse_id, l.bin_id, l.item_id, l.lot_id, l.base_qty_milli);
  });
}

/** Bộ xử lý theo loại phiếu kho (NK, XK, DK, CK, LR). */
const POST_HANDLERS = {
  NK: postInbound,
  DK: postInbound,
  XK: postIssue,
  CK: postTransfer,
  LR: postAssembly,
};

/**
 * GĐ5 – Đồng bộ trạng thái nhận của Đơn mua hàng (DMH) theo các phiếu NK `purchase` ĐÃ GHI SỔ.
 * Gọi trong cùng transaction khi ghi sổ hoặc bỏ ghi sổ NK `purchase`.
 */
export function syncPurchaseOrderReceiptStatus(poId) {
  if (!poId) return;
  const hasTable = db().prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'purchase_orders'").get();
  if (!hasTable) return;
  const poLines = db().prepare('SELECT id, item_id, base_qty_milli FROM purchase_order_lines WHERE order_id = ? ORDER BY line_no, id').all(poId);
  if (!poLines.length) return;

  const postedRows = db()
    .prepare(
      `SELECT l.item_id, l.source_line_id, SUM(sl.qty_in_milli) AS q
       FROM stock_ledger sl
       JOIN inventory_documents d ON d.id = sl.document_id
       JOIN inventory_document_lines l ON l.id = sl.line_id
       WHERE d.source_type = 'DMH' AND d.source_id = ? AND d.doc_type = 'NK'
         AND d.reason = 'purchase' AND d.status = 'posted'
       GROUP BY l.item_id, l.source_line_id`,
    )
    .all(poId);

  const alloc = new Map(poLines.map((pl) => [pl.id, 0]));
  const unlinkedByItem = new Map();
  for (const r of postedRows) {
    if (r.source_line_id && alloc.has(r.source_line_id)) {
      alloc.set(r.source_line_id, alloc.get(r.source_line_id) + r.q);
    } else {
      unlinkedByItem.set(r.item_id, (unlinkedByItem.get(r.item_id) ?? 0) + r.q);
    }
  }
  for (const [itemId, qty] of unlinkedByItem.entries()) {
    let rem = qty;
    const matching = poLines.filter((pl) => pl.item_id === itemId);
    for (let i = 0; i < matching.length && rem > 0; i++) {
      const pl = matching[i];
      const cur = alloc.get(pl.id);
      const room = Math.max(0, pl.base_qty_milli - cur);
      const take = i === matching.length - 1 ? rem : Math.min(rem, room);
      alloc.set(pl.id, cur + take);
      rem -= take;
    }
  }

  const updLine = db().prepare('UPDATE purchase_order_lines SET received_base_qty_milli = ? WHERE id = ?');
  let totalReceived = 0;
  let allDone = true;
  for (const pl of poLines) {
    const rec = alloc.get(pl.id) ?? 0;
    updLine.run(rec, pl.id);
    totalReceived += rec;
    if (rec < pl.base_qty_milli) allDone = false;
  }
  const receiptStatus = totalReceived <= 0 ? 'not_received' : allDone ? 'received' : 'partial';
  db().prepare('UPDATE purchase_orders SET receipt_status = ? WHERE id = ?').run(receiptStatus, poId);
}

function syncSupplierBackorderCases(poId, { userId, ip, postedDocNo = '', unpostedDocNo = '' } = {}) {
  if (!poId) return;
  const cases = db().prepare(`SELECT * FROM purchase_shortage_cases
    WHERE purchase_order_id=? AND resolution_type='supplier_backorder'
      AND status IN ('waiting_supplier','completed') ORDER BY id`).all(poId);
  const linesByCase = db().prepare(`SELECT cl.qty_milli,cl.received_before_milli,l.received_base_qty_milli
    FROM purchase_shortage_case_lines cl JOIN purchase_order_lines l ON l.id=cl.purchase_order_line_id
    WHERE cl.case_id=?`);
  const update = db().prepare(`UPDATE purchase_shortage_cases SET status=?,decision_note=?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`);
  for (const row of cases) {
    const lines = linesByCase.all(row.id);
    const receivedInFull = lines.length > 0 && lines.every((line) =>
      line.received_base_qty_milli - line.received_before_milli >= line.qty_milli);
    if (row.status === 'waiting_supplier' && receivedInFull && postedDocNo) {
      const note = `Tự hoàn tất khi ghi sổ phiếu NK ${postedDocNo}; đã nhận đủ lượng giao bù.`;
      update.run('completed', note, row.id);
      const after = db().prepare('SELECT * FROM purchase_shortage_cases WHERE id=?').get(row.id);
      writeAudit({ userId, ip, action: 'PURCHASE_SHORTAGE_COMPLETE', entity: 'purchase_orders', entityId: poId,
        before: row, after });
    } else if (row.status === 'completed' && !receivedInFull && unpostedDocNo) {
      const note = `Tự mở lại sau khi bỏ ghi sổ phiếu NK ${unpostedDocNo}; lượng giao bù chưa đủ.`;
      update.run('waiting_supplier', note, row.id);
      const after = db().prepare('SELECT * FROM purchase_shortage_cases WHERE id=?').get(row.id);
      writeAudit({ userId, ip, action: 'PURCHASE_SHORTAGE_REOPEN', entity: 'purchase_orders', entityId: poId,
        before: row, after });
    }
  }
}

/**
 * GĐ5 – Đồng bộ trạng thái giao của Đơn bán hàng (DBH) theo các phiếu XK `sales` ĐÃ GHI SỔ.
 * Gọi trong cùng transaction khi ghi sổ hoặc bỏ ghi sổ XK `sales`.
 */
export function syncSalesOrderDeliveryStatus(soId) {
  if (!soId) return;
  const hasTable = db().prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sales_orders'").get();
  if (!hasTable) return;
  const soLines = db().prepare('SELECT id, item_id, base_qty_milli FROM sales_order_lines WHERE order_id = ? ORDER BY line_no, id').all(soId);
  if (!soLines.length) return;

  const postedRows = db()
    .prepare(
      `SELECT l.item_id, l.source_line_id, SUM(sl.qty_out_milli) AS q
       FROM stock_ledger sl
       JOIN inventory_documents d ON d.id = sl.document_id
       JOIN inventory_document_lines l ON l.id = sl.line_id
       WHERE d.source_type = 'DBH' AND d.source_id = ? AND d.doc_type = 'XK'
         AND d.reason = 'sales' AND d.status = 'posted'
       GROUP BY l.item_id, l.source_line_id`,
    )
    .all(soId);

  const alloc = new Map(soLines.map((sl) => [sl.id, 0]));
  const unlinkedByItem = new Map();
  for (const r of postedRows) {
    if (r.source_line_id && alloc.has(r.source_line_id)) {
      alloc.set(r.source_line_id, alloc.get(r.source_line_id) + r.q);
    } else {
      unlinkedByItem.set(r.item_id, (unlinkedByItem.get(r.item_id) ?? 0) + r.q);
    }
  }
  for (const [itemId, qty] of unlinkedByItem.entries()) {
    let rem = qty;
    const matching = soLines.filter((sl) => sl.item_id === itemId);
    for (let i = 0; i < matching.length && rem > 0; i++) {
      const sl = matching[i];
      const cur = alloc.get(sl.id);
      const room = Math.max(0, sl.base_qty_milli - cur);
      const take = i === matching.length - 1 ? rem : Math.min(rem, room);
      alloc.set(sl.id, cur + take);
      rem -= take;
    }
  }

  const updLine = db().prepare('UPDATE sales_order_lines SET delivered_base_qty_milli = ? WHERE id = ?');
  let totalDelivered = 0;
  let allDone = true;
  for (const sl of soLines) {
    const del = alloc.get(sl.id) ?? 0;
    updLine.run(del, sl.id);
    totalDelivered += del;
    if (del < sl.base_qty_milli) allDone = false;
  }
  const deliveryStatus = totalDelivered <= 0 ? 'not_delivered' : allDone ? 'delivered' : 'partial';
  db().prepare('UPDATE sales_orders SET delivery_status = ? WHERE id = ?').run(deliveryStatus, soId);
}

/** GĐ5: Lấy đơn giá xuất (theo ĐVT chính) của mặt hàng + lô trên phiếu XK bán hàng gốc. */
export function getOriginalSalesIssueBaseCost(origXkId, itemId, lotId) {
  const row = db()
    .prepare(
      `SELECT COALESCE(SUM(qty_out_milli), 0) AS q, COALESCE(SUM(value_out), 0) AS v
       FROM stock_ledger
       WHERE document_id = ? AND item_id = ? AND lot_id IS ? AND qty_out_milli > 0`,
    )
    .get(origXkId, itemId, lotId ?? null);
  if (row && row.q > 0) return row.v / fromMilli(row.q);
  const line = db()
    .prepare(
      `SELECT COALESCE(SUM(base_qty_milli), 0) AS q, COALESCE(SUM(amount), 0) AS v
       FROM inventory_document_lines
       WHERE document_id = ? AND item_id = ? AND lot_id IS ?`,
    )
    .get(origXkId, itemId, lotId ?? null);
  if (line && line.q > 0) return line.v / fromMilli(line.q);
  return 0;
}

/**
 * GĐ5 – BR09: Kiểm tra lại SL không vượt SL còn lại của chứng từ nguồn (DMH, DBH, NK, XK)
 * bên trong transaction ghi sổ, tính cả các phiếu nháp/chờ duyệt/đã ghi sổ khác.
 */
function assertSourceRemainingAtPosting(doc, lines) {
  if (!doc.source_type || !doc.source_id) return;

  if (doc.source_type === 'DMH' && doc.doc_type === 'NK' && doc.reason === 'purchase') {
    assertMaterialPurchaseWarehouse(doc.source_id, doc.warehouse_id);
    const po = db().prepare('SELECT id, doc_no, status, supplier_id FROM purchase_orders WHERE id = ?').get(doc.source_id);
    if (!po || po.status !== 'approved') {
      throw ruleViolation('INVALID_SOURCE_DOC', 'Đơn mua hàng gốc không tồn tại hoặc chưa được duyệt.');
    }
    if (doc.partner_id !== po.supplier_id) {
      throw ruleViolation('BR-MB2_PARTNER_MISMATCH', 'Nhà cung cấp trên phiếu nhập không khớp với đơn mua hàng.');
    }
    const poLines = db().prepare('SELECT id, item_id, base_qty_milli FROM purchase_order_lines WHERE order_id = ?').all(po.id);
    const orderedByItem = new Map();
    const poLineMap = new Map();
    for (const pl of poLines) {
      orderedByItem.set(pl.item_id, (orderedByItem.get(pl.item_id) ?? 0) + pl.base_qty_milli);
      poLineMap.set(pl.id, pl);
    }
    const otherCommitted = new Map(
      db()
        .prepare(
          `SELECT l.item_id, SUM(l.base_qty_milli) AS q
           FROM inventory_document_lines l
           JOIN inventory_documents d ON d.id = l.document_id
           WHERE d.source_type = 'DMH' AND d.source_id = ? AND d.doc_type = 'NK'
             AND d.reason = 'purchase' AND d.status <> 'cancelled' AND d.id <> ?
           GROUP BY l.item_id`,
        )
        .all(po.id, doc.id)
        .map((r) => [r.item_id, r.q]),
    );
    const otherByLine = new Map(
      db()
        .prepare(
          `SELECT l.source_line_id, SUM(l.base_qty_milli) AS q
           FROM inventory_document_lines l
           JOIN inventory_documents d ON d.id = l.document_id
           WHERE d.source_type = 'DMH' AND d.source_id = ? AND d.doc_type = 'NK'
             AND d.reason = 'purchase' AND d.status <> 'cancelled' AND d.id <> ? AND l.source_line_id IS NOT NULL
           GROUP BY l.source_line_id`,
        )
        .all(po.id, doc.id)
        .map((r) => [r.source_line_id, r.q]),
    );
    const curByItem = new Map();
    const curByLine = new Map();
    for (const l of lines) {
      if (!orderedByItem.has(l.item_id)) {
        throw ruleViolation('INVALID_SOURCE_ITEM', `Mặt hàng "${l.item_code}" không có trên đơn mua ${po.doc_no}.`);
      }
      if (!l.source_line_id) {
        throw ruleViolation('INVALID_SOURCE_ITEM', `Phiếu nhập từ đơn mua ${po.doc_no} thiếu dòng đơn mua gốc (sourceLineId).`);
      }
      const pl = poLineMap.get(l.source_line_id);
      if (!pl || pl.item_id !== l.item_id) {
        throw ruleViolation('INVALID_SOURCE_ITEM', `Dòng đơn mua gốc không khớp mặt hàng "${l.item_code}".`);
      }
      curByItem.set(l.item_id, (curByItem.get(l.item_id) ?? 0) + l.base_qty_milli);
      curByLine.set(l.source_line_id, (curByLine.get(l.source_line_id) ?? 0) + l.base_qty_milli);
    }
    for (const [srcLineId, curMilli] of curByLine.entries()) {
      const pl = poLineMap.get(srcLineId);
      const other = otherByLine.get(srcLineId) ?? 0;
      if (curMilli > pl.base_qty_milli - other) {
        const line = lines.find((x) => x.source_line_id === srcLineId);
        throw ruleViolation(
          'BR09_EXCEED_SOURCE_REMAINING',
          `Mặt hàng "${line.item_code}": Số lượng nhận (${fromMilli(curMilli)}) vượt quá SL còn lại trên đơn mua ${po.doc_no} (${fromMilli(Math.max(0, pl.base_qty_milli - other))}).`,
        );
      }
    }
    for (const [itemId, curMilli] of curByItem.entries()) {
      const ordered = orderedByItem.get(itemId) ?? 0;
      const other = otherCommitted.get(itemId) ?? 0;
      if (curMilli > ordered - other) {
        const line = lines.find((x) => x.item_id === itemId);
        throw ruleViolation(
          'BR09_EXCEED_SOURCE_REMAINING',
          `Mặt hàng "${line.item_code}": Số lượng nhận (${fromMilli(curMilli)}) vượt quá SL còn lại trên đơn mua ${po.doc_no} (${fromMilli(Math.max(0, ordered - other))}).`,
        );
      }
    }
    return;
  }

  if (doc.source_type === 'DBH' && doc.doc_type === 'XK' && doc.reason === 'sales') {
    const so = db().prepare('SELECT id, doc_no, status, customer_id FROM sales_orders WHERE id = ?').get(doc.source_id);
    if (!so || so.status !== 'approved') {
      throw ruleViolation('INVALID_SOURCE_DOC', 'Đơn bán hàng gốc không tồn tại hoặc chưa được duyệt.');
    }
    if (doc.partner_id !== so.customer_id) {
      throw ruleViolation('BR-MB2_PARTNER_MISMATCH', 'Khách hàng trên phiếu xuất không khớp với đơn bán hàng.');
    }
    const soLines = db().prepare('SELECT id, item_id, base_qty_milli FROM sales_order_lines WHERE order_id = ?').all(so.id);
    const orderedByItem = new Map();
    const soLineMap = new Map();
    for (const sl of soLines) {
      orderedByItem.set(sl.item_id, (orderedByItem.get(sl.item_id) ?? 0) + sl.base_qty_milli);
      soLineMap.set(sl.id, sl);
    }
    const otherCommitted = new Map(
      db()
        .prepare(
          `SELECT l.item_id, SUM(l.base_qty_milli) AS q
           FROM inventory_document_lines l
           JOIN inventory_documents d ON d.id = l.document_id
           WHERE d.source_type = 'DBH' AND d.source_id = ? AND d.doc_type = 'XK'
             AND d.reason = 'sales' AND d.status <> 'cancelled' AND d.id <> ?
           GROUP BY l.item_id`,
        )
        .all(so.id, doc.id)
        .map((r) => [r.item_id, r.q]),
    );
    const otherByLine = new Map(
      db()
        .prepare(
          `SELECT l.source_line_id, SUM(l.base_qty_milli) AS q
           FROM inventory_document_lines l
           JOIN inventory_documents d ON d.id = l.document_id
           WHERE d.source_type = 'DBH' AND d.source_id = ? AND d.doc_type = 'XK'
             AND d.reason = 'sales' AND d.status <> 'cancelled' AND d.id <> ? AND l.source_line_id IS NOT NULL
           GROUP BY l.source_line_id`,
        )
        .all(so.id, doc.id)
        .map((r) => [r.source_line_id, r.q]),
    );
    const curByItem = new Map();
    const curByLine = new Map();
    for (const l of lines) {
      if (!orderedByItem.has(l.item_id)) {
        throw ruleViolation('INVALID_SOURCE_ITEM', `Mặt hàng "${l.item_code}" không có trên đơn bán ${so.doc_no}.`);
      }
      if (!l.source_line_id) {
        throw ruleViolation('INVALID_SOURCE_ITEM', `Phiếu xuất từ đơn bán ${so.doc_no} thiếu dòng đơn bán gốc (sourceLineId).`);
      }
      const sl = soLineMap.get(l.source_line_id);
      if (!sl || sl.item_id !== l.item_id) {
        throw ruleViolation('INVALID_SOURCE_ITEM', `Dòng đơn bán gốc không khớp mặt hàng "${l.item_code}".`);
      }
      curByItem.set(l.item_id, (curByItem.get(l.item_id) ?? 0) + l.base_qty_milli);
      curByLine.set(l.source_line_id, (curByLine.get(l.source_line_id) ?? 0) + l.base_qty_milli);
    }
    for (const [srcLineId, curMilli] of curByLine.entries()) {
      const sl = soLineMap.get(srcLineId);
      const other = otherByLine.get(srcLineId) ?? 0;
      if (curMilli > sl.base_qty_milli - other) {
        const line = lines.find((x) => x.source_line_id === srcLineId);
        throw ruleViolation(
          'BR09_EXCEED_SOURCE_REMAINING',
          `Mặt hàng "${line.item_code}": Số lượng giao (${fromMilli(curMilli)}) vượt quá SL còn lại trên đơn bán ${so.doc_no} (${fromMilli(Math.max(0, sl.base_qty_milli - other))}).`,
        );
      }
    }
    for (const [itemId, curMilli] of curByItem.entries()) {
      const ordered = orderedByItem.get(itemId) ?? 0;
      const other = otherCommitted.get(itemId) ?? 0;
      if (curMilli > ordered - other) {
        const line = lines.find((x) => x.item_id === itemId);
        throw ruleViolation(
          'BR09_EXCEED_SOURCE_REMAINING',
          `Mặt hàng "${line.item_code}": Số lượng giao (${fromMilli(curMilli)}) vượt quá SL còn lại trên đơn bán ${so.doc_no} (${fromMilli(Math.max(0, ordered - other))}).`,
        );
      }
    }
    return;
  }

  if (doc.source_type === 'NK' && doc.doc_type === 'XK' && doc.reason === 'supplier_return') {
    const orig = db().prepare("SELECT id, doc_no, status, partner_id, warehouse_id FROM inventory_documents WHERE id = ? AND doc_type = 'NK' AND reason = 'purchase'").get(doc.source_id);
    if (!orig || orig.status !== 'posted') {
      throw ruleViolation('INVALID_SOURCE_DOC', 'Phiếu nhập mua gốc không tồn tại hoặc chưa ghi sổ.');
    }
    if (doc.partner_id !== orig.partner_id) {
      throw ruleViolation('BR-MB2_PARTNER_MISMATCH', 'Nhà cung cấp không khớp với phiếu nhập mua gốc.');
    }
    if (doc.warehouse_id !== orig.warehouse_id) {
      throw ruleViolation('INVALID_SOURCE_WAREHOUSE', 'Kho trả hàng nhà cung cấp phải trùng kho với phiếu nhập mua gốc.');
    }
    const keyOf = (itemId, lotId) => `${itemId}|${lotId ?? 0}`;
    const origMap = new Map(
      db()
        .prepare('SELECT item_id, lot_id, SUM(base_qty_milli) AS q FROM inventory_document_lines WHERE document_id = ? GROUP BY item_id, lot_id')
        .all(orig.id)
        .map((r) => [keyOf(r.item_id, r.lot_id), r.q]),
    );
    const otherRet = new Map(
      db()
        .prepare(
          `SELECT l.item_id, l.lot_id, SUM(l.base_qty_milli) AS q
           FROM inventory_document_lines l
           JOIN inventory_documents d ON d.id = l.document_id
           WHERE d.source_type = 'NK' AND d.source_id = ? AND d.doc_type = 'XK'
             AND d.reason = 'supplier_return' AND d.status <> 'cancelled' AND d.id <> ?
           GROUP BY l.item_id, l.lot_id`,
        )
        .all(orig.id, doc.id)
        .map((r) => [keyOf(r.item_id, r.lot_id), r.q]),
    );
    const curMap = new Map();
    for (const l of lines) {
      const k = keyOf(l.item_id, l.lot_id);
      if (!origMap.has(k)) {
        throw ruleViolation('INVALID_SOURCE_ITEM', `Mặt hàng "${l.item_code}"${l.lot_no ? ` (lô ${l.lot_no})` : ''} không có trên phiếu gốc ${orig.doc_no}.`);
      }
      curMap.set(k, (curMap.get(k) ?? 0) + l.base_qty_milli);
    }
    for (const [k, curMilli] of curMap.entries()) {
      const maxMilli = (origMap.get(k) ?? 0) - (otherRet.get(k) ?? 0);
      if (curMilli > maxMilli) {
        throw ruleViolation(
          'BR09_EXCEED_SOURCE_REMAINING',
          `Số lượng trả hàng NCC (${fromMilli(curMilli)}) vượt quá SL còn có thể trả của phiếu ${orig.doc_no} (${fromMilli(Math.max(0, maxMilli))}).`,
        );
      }
    }
    return;
  }

  if (doc.source_type === 'XK' && doc.doc_type === 'NK' && doc.reason === 'sales_return') {
    const orig = db().prepare("SELECT id, doc_no, status, partner_id FROM inventory_documents WHERE id = ? AND doc_type = 'XK' AND reason = 'sales'").get(doc.source_id);
    if (!orig || orig.status !== 'posted') {
      throw ruleViolation('INVALID_SOURCE_DOC', 'Phiếu xuất bán gốc không tồn tại hoặc chưa ghi sổ.');
    }
    if (doc.partner_id !== orig.partner_id) {
      throw ruleViolation('BR-MB2_PARTNER_MISMATCH', 'Khách hàng không khớp với phiếu xuất bán gốc.');
    }
    const keyOf = (itemId, lotId) => `${itemId}|${lotId ?? 0}`;
    const origMap = new Map(
      db()
        .prepare('SELECT item_id, lot_id, SUM(base_qty_milli) AS q FROM inventory_document_lines WHERE document_id = ? GROUP BY item_id, lot_id')
        .all(orig.id)
        .map((r) => [keyOf(r.item_id, r.lot_id), r.q]),
    );
    const otherRet = new Map(
      db()
        .prepare(
          `SELECT l.item_id, l.lot_id, SUM(l.base_qty_milli) AS q
           FROM inventory_document_lines l
           JOIN inventory_documents d ON d.id = l.document_id
           WHERE d.source_type = 'XK' AND d.source_id = ? AND d.doc_type = 'NK'
             AND d.reason = 'sales_return' AND d.status <> 'cancelled' AND d.id <> ?
           GROUP BY l.item_id, l.lot_id`,
        )
        .all(orig.id, doc.id)
        .map((r) => [keyOf(r.item_id, r.lot_id), r.q]),
    );
    const curMap = new Map();
    for (const l of lines) {
      const k = keyOf(l.item_id, l.lot_id);
      if (!origMap.has(k)) {
        throw ruleViolation('INVALID_SOURCE_ITEM', `Mặt hàng "${l.item_code}"${l.lot_no ? ` (lô ${l.lot_no})` : ''} không có trên phiếu gốc ${orig.doc_no}.`);
      }
      curMap.set(k, (curMap.get(k) ?? 0) + l.base_qty_milli);
    }
    for (const [k, curMilli] of curMap.entries()) {
      const maxMilli = (origMap.get(k) ?? 0) - (otherRet.get(k) ?? 0);
      if (curMilli > maxMilli) {
        throw ruleViolation(
          'BR09_EXCEED_SOURCE_REMAINING',
          `Số lượng hàng bán bị trả lại (${fromMilli(curMilli)}) vượt quá SL còn có thể trả của phiếu ${orig.doc_no} (${fromMilli(Math.max(0, maxMilli))}).`,
        );
      }
    }
    // Ép đơn giá nhập trả = đúng giá xuất của dòng phiếu xuất gốc
    const updCost = db().prepare('UPDATE inventory_document_lines SET unit_cost = ?, amount = ? WHERE id = ?');
    for (const l of lines) {
      const origBaseCost = getOriginalSalesIssueBaseCost(orig.id, l.item_id, l.lot_id);
      const lineUnitCost = Number((origBaseCost * l.ratio).toFixed(4));
      const amount = Math.round(fromMilli(l.base_qty_milli) * origBaseCost);
      updCost.run(lineUnitCost, amount, l.id);
      l.unit_cost = lineUnitCost;
      l.amount = amount;
    }
  }
}

/** Đồng bộ số lượng NVL đã xuất / đã trả trên lệnh sản xuất từ sổ kho (trong cùng transaction). */
function syncProductionOrderMaterials(orderId) {
  if (!orderId) return;
  const issuedRows = db()
    .prepare(
      `SELECT sl.item_id, SUM(sl.qty_out_milli) AS q
       FROM stock_ledger sl
       JOIN inventory_documents d ON d.id = sl.document_id
       WHERE d.source_type = 'LSX' AND d.source_id = ? AND d.doc_type = 'XK' AND d.reason = 'production_material' AND d.status = 'posted'
       GROUP BY sl.item_id`,
    )
    .all(orderId);
  const returnedRows = db()
    .prepare(
      `SELECT sl.item_id, SUM(sl.qty_in_milli) AS q
       FROM stock_ledger sl
       JOIN inventory_documents d ON d.id = sl.document_id
       WHERE d.source_type = 'LSX' AND d.source_id = ? AND d.doc_type = 'NK' AND d.reason = 'material_return' AND d.status = 'posted'
       GROUP BY sl.item_id`,
    )
    .all(orderId);

  const issuedMap = new Map(issuedRows.map((r) => [r.item_id, r.q]));
  const returnedMap = new Map(returnedRows.map((r) => [r.item_id, r.q]));
  const mats = db().prepare('SELECT id, item_id FROM production_order_materials WHERE order_id = ?').all(orderId);
  const upd = db().prepare('UPDATE production_order_materials SET issued_qty_milli = ?, returned_qty_milli = ? WHERE id = ?');
  for (const m of mats) {
    upd.run(issuedMap.get(m.item_id) ?? 0, returnedMap.get(m.item_id) ?? 0, m.id);
  }
}

/** TV4: Lưu ảnh chụp đầy đủ đầu phiếu và dòng tại thời điểm ghi sổ. */
function savePostingSnapshot(doc, lines, effectivePostingDate, postingSeq, postedBy) {
  const snapshot = {
    docNo: doc.doc_no,
    docType: doc.doc_type,
    docDate: doc.doc_date,
    postingDate: effectivePostingDate,
    reason: doc.reason,
    warehouseId: doc.warehouse_id,
    destWarehouseId: doc.dest_warehouse_id,
    partnerId: doc.partner_id,
    sourceType: doc.source_type,
    sourceId: doc.source_id,
    contactPartnerId: doc.contact_partner_id,
    contactName: doc.contact_name,
    attachedDocCount: doc.attached_doc_count,
    externalDocNo: doc.external_doc_no,
    externalDocDate: doc.external_doc_date,
    adjustedDocumentId: doc.adjusted_document_id,
    note: doc.note,
    version: doc.version,
    postingSeq,
    totalAmount: lines.reduce((s, l) => s + (l.amount ?? 0), 0),
    lines: lines.map((l) => ({
      lineNo: l.line_no,
      itemId: l.item_id,
      itemCode: l.item_code,
      itemName: l.item_name,
      lineRole: l.line_role ?? null,
      unitId: l.unit_id,
      unitCode: l.unit_code,
      qty: fromMilli(l.qty_milli),
      ratio: l.ratio,
      baseQty: fromMilli(l.base_qty_milli),
      baseUnitCode: l.base_unit_code,
      lotId: l.lot_id,
      lotNo: l.lot_no ?? null,
      binId: l.bin_id,
      binCode: l.bin_code,
      destBinId: l.dest_bin_id ?? null,
      destBinCode: l.dest_bin_code ?? null,
      unitCost: l.unit_cost,
      amount: l.amount,
      keepManualCost: !!l.keep_manual_cost,
      overBomReason: l.over_bom_reason ?? '',
      note: l.note,
    })),
  };

  db()
    .prepare(
      `INSERT INTO document_posting_snapshots (document_id, posting_seq, posted_by, doc_version, snapshot_json)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(doc.id, postingSeq, postedBy, doc.version, JSON.stringify(snapshot));
}

/**
 * Ghi sổ một chứng từ kho (gọi bên trong transaction).
 * Kiểm tra khóa kiểm kê BR-K1, tăng `posting_count`, lưu ảnh chụp `document_posting_snapshots` (TV4).
 */
export function postInventoryDocument(docId, { userId, ip, skipStocktakeId = null } = {}) {
  assertNoCostingInProgress();
  const { doc, lines } = loadDocAndLines(docId);
  const already =
    db().prepare('SELECT 1 FROM stock_ledger WHERE document_id = ? LIMIT 1').get(docId) ||
    db().prepare('SELECT 1 FROM in_transit_ledger WHERE document_id = ? LIMIT 1').get(docId);
  if (already) throw ruleViolation('ALREADY_POSTED', 'Chứng từ đã có dòng trên sổ kho.');

  const effectivePostingDate = doc.posting_date ?? doc.doc_date;

  // BR-K1: Chặn ghi sổ nếu chạm vào ô thuộc phiếu kiểm kê chưa hoàn tất với ngày HT <= thời điểm chốt
  // (trừ XK transfer_loss chỉ xuất từ sổ vận chuyển, không chạm tồn kho vật lý)
  if (!(doc.doc_type === 'XK' && doc.reason === 'transfer_loss' && doc.source_type === 'TRANSFER_DISCREPANCY')) {
    const touched = [];
    for (const l of lines) {
      touched.push({ binId: l.bin_id, itemId: l.item_id });
      if (doc.doc_type === 'CK' && doc.reason === 'relocate' && l.dest_bin_id) {
        touched.push({ binId: l.dest_bin_id, itemId: l.item_id });
      }
    }
    const lockWhId = isShortageReturnTransfer(doc) ? doc.dest_warehouse_id : doc.warehouse_id;
    assertNoActiveStocktakeLock(lockWhId, effectivePostingDate, touched, { skipStocktakeId });
  }

  if (doc.doc_type === 'NK' && doc.reason === 'purchase') {
    lines.forEach((line, index) => assertNewPurchaseLot(line.item_id, line.lot_id, line.new_lot_no, `lines.${index}.lotId`));
  }
  resolvePendingLotsAtPosting(doc, lines, userId, ip);
  validateLinesAtPosting(doc, lines, effectivePostingDate);
  assertSourceRemainingAtPosting(doc, lines);
  const periodYm = Number(effectivePostingDate.slice(0, 4)) * 100 + Number(effectivePostingDate.slice(5, 7));
  const handler = POST_HANDLERS[doc.doc_type];
  if (!handler) throw ruleViolation('INVALID_DOC_TYPE', `Loại chứng từ không hỗ trợ ghi sổ: ${doc.doc_type}`);

  // Phần G3 & G4: Kiểm tra lại POG, sức chứa kiện & Kho hàng mới tại thời điểm ghi sổ
  if (doc.source_type !== 'KK' && !isShortageReturnTransfer(doc)) {
    const pogEntries = [];
    lines.forEach((l, idx) => {
      const isIn =
        doc.doc_type === 'NK' ||
        doc.doc_type === 'DK' ||
        (doc.doc_type === 'LR' &&
          ((doc.reason === 'assembly' && l.line_role === 'finished') || (doc.reason === 'disassembly' && l.line_role === 'component')));
      if (isIn) {
        pogEntries.push({ binId: l.bin_id, itemId: l.item_id, baseQtyMilli: l.base_qty_milli, fieldPrefix: `lines.${idx}`, lineNo: l.line_no });
      } else if (doc.doc_type === 'CK' && doc.reason === 'relocate' && l.dest_bin_id) {
        pogEntries.push({ binId: l.dest_bin_id, itemId: l.item_id, baseQtyMilli: l.base_qty_milli, fieldPrefix: `lines.${idx}`, lineNo: l.line_no });
      }
    });
    if (pogEntries.length) {
      assertInboundPogAndCapacity(pogEntries, {
        fieldKey: doc.doc_type === 'CK' && doc.reason === 'relocate' ? 'destBinId' : 'binId',
      });
    }
    if (doc.doc_type === 'CK' && doc.reason === 'transfer') {
      const srcWh = db().prepare('SELECT id, code, type FROM warehouses WHERE id = ?').get(doc.warehouse_id);
      const dstWh = doc.dest_warehouse_id ? db().prepare('SELECT id, code, type FROM warehouses WHERE id = ?').get(doc.dest_warehouse_id) : null;
      if (isNewItemsWarehouse(srcWh)) {
        assertNewItemsTransferDestinationHasPog(
          dstWh,
          lines.map((l) => ({ itemId: l.item_id, baseQtyMilli: l.base_qty_milli })),
        );
      }
    }
  }

  handler(doc, lines, effectivePostingDate, periodYm);

  // Phần G5: Đồng bộ việc bổ sung hàng cho mọi ô POG vừa biến động tồn (tạo mới khi < min, tự đóng khi >= min)
  const actorIdForReplen = userId ?? doc.posted_by ?? doc.updated_by ?? doc.created_by;
  const touchedForReplen = [];
  for (const l of lines) {
    touchedForReplen.push({ warehouseId: doc.warehouse_id, binId: l.bin_id, itemId: l.item_id });
    if (doc.doc_type === 'CK' && doc.reason === 'relocate' && l.dest_bin_id) {
      touchedForReplen.push({ warehouseId: doc.warehouse_id, binId: l.dest_bin_id, itemId: l.item_id });
    }
  }
  syncReplenishmentTasksForBins(touchedForReplen, { documentId: doc.id, actorId: actorIdForReplen });

  // Đồng bộ số NVL đã xuất / đã trả trên LSX; trạng thái nhận DMH; trạng thái giao DBH
  if (doc.source_type === 'LSX' && doc.source_id) {
    syncProductionOrderMaterials(doc.source_id);
  } else if (doc.source_type === 'DMH' && doc.source_id && doc.doc_type === 'NK' && doc.reason === 'purchase') {
    syncPurchaseOrderReceiptStatus(doc.source_id);
    syncSupplierBackorderCases(doc.source_id, {
      userId: userId ?? doc.posted_by ?? doc.updated_by ?? doc.created_by, ip, postedDocNo: doc.doc_no,
    });
  } else if (doc.source_type === 'DBH' && doc.source_id && doc.doc_type === 'XK' && doc.reason === 'sales') {
    syncSalesOrderDeliveryStatus(doc.source_id);
  }

  // G3: Khi phiếu xử lý biên bản chênh lệch được duyệt cấp 2 & ghi sổ → chuyển biên bản sang 'resolved'
  if (doc.source_type === 'TRANSFER_DISCREPANCY' && doc.source_id) {
    const actorIdForDisc = userId ?? doc.posted_by ?? doc.updated_by ?? doc.created_by;
    db()
      .prepare(
        `UPDATE transfer_discrepancies
         SET status = 'resolved', resolved_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), resolved_by = ?
         WHERE id = ? AND resolution_doc_id = ?`,
      )
      .run(actorIdForDisc, doc.source_id, doc.id);
  }

  // TV4: tăng số lần ghi sổ và lưu ảnh chụp đầu phiếu + dòng
  const postingSeq = (doc.posting_count ?? 0) + 1;
  db().prepare('UPDATE inventory_documents SET posting_count = ? WHERE id = ?').run(postingSeq, doc.id);
  const actorId = userId ?? doc.posted_by ?? doc.updated_by ?? doc.created_by;
  savePostingSnapshot(doc, lines, effectivePostingDate, postingSeq, actorId);

  markPeriodNeedsRecost(effectivePostingDate);
  return { postingSeq };
}

/**
 * Bỏ ghi sổ chứng từ kho (quyết định T2, A1, TV3, G1, G3, G4, BR-CK1, BR-K1):
 */
export function unpostInventoryDocument(docId, { userId, reason = '', ip = null } = {}) {
  assertNoCostingInProgress();
  const doc = db()
    .prepare('SELECT id, doc_no, doc_date, posting_date, doc_type, reason, transfer_status, source_type, source_id, posting_count, created_by FROM inventory_documents WHERE id = ?')
    .get(docId);
  if (!doc) throw notFound('Không tìm thấy chứng từ kho.');
  if (db().prepare(`SELECT 1 FROM delivery_trip_docs td JOIN delivery_trips t ON t.id=td.trip_id
    WHERE td.inventory_doc_id=? AND t.status<>'cancelled' AND (t.actual_depart_at IS NOT NULL OR t.status='delivered')`).get(docId)) {
    throw ruleViolation('DELIVERY_ISSUE_LOCKED', 'Phiếu xuất đã theo chuyến rời kho. Xử lý bằng chứng từ điều chỉnh.');
  }
  if (db().prepare('SELECT 1 FROM incoming_quality_checks WHERE document_id = ?').get(docId)) {
    throw ruleViolation('QC_RECEIPT_LINKED', 'Phiếu nhập đã có hồ sơ QC. Xử lý bằng chứng từ điều chỉnh hoặc trả nhà cung cấp.');
  }

  // G1: Không bỏ ghi sổ được phiếu thừa/thiếu sinh từ kiểm kê
  if (doc.source_type === 'KK') {
    throw ruleViolation(
      'BR-K2_STOCKTAKE_DOC_LOCKED',
      'Phiếu thừa/thiếu sinh từ phiếu kiểm kê không được bỏ ghi sổ riêng lẻ. Hãy lập phiếu kiểm kê mới hoặc chứng từ điều chỉnh.',
    );
  }
  // G1 & G3: Không bỏ ghi sổ được phiếu xử lý biên bản chênh lệch đã ghi sổ
  if (doc.source_type === 'TRANSFER_DISCREPANCY') {
    throw ruleViolation(
      'BR-CK2_DISCREPANCY_DOC_LOCKED',
      'Phiếu xử lý biên bản chênh lệch chuyển kho đã ghi sổ không được bỏ ghi sổ riêng lẻ.',
    );
  }
  // GĐ4: Không bỏ ghi sổ được phiếu CK đã nhận (phải xử lý bằng chứng từ điều chỉnh / CK ngược)
  if (doc.doc_type === 'CK' && doc.reason === 'transfer' && (doc.transfer_status === 'received' || doc.transfer_status === 'discrepancy')) {
    throw ruleViolation(
      'BR-CK1_ALREADY_RECEIVED',
      'Phiếu chuyển kho đã nhận hàng không thể bỏ ghi sổ. Hãy xử lý bằng chứng từ điều chỉnh hoặc chuyển kho ngược.',
    );
  }
  // GĐ4: Không bỏ ghi sổ phiếu liên kết LSX đã đóng (BR16)
  if (doc.source_type === 'LSX' && doc.source_id) {
    const order = db().prepare('SELECT status, doc_no FROM production_orders WHERE id = ?').get(doc.source_id);
    if (order?.status === 'closed') {
      throw ruleViolation('BR16_PRODUCTION_ORDER_CLOSED', `Lệnh sản xuất "${order.doc_no}" đã đóng, không thể bỏ ghi sổ phiếu liên quan.`);
    }
  }
  // GĐ5: Không bỏ ghi sổ phiếu đã liên kết với hóa đơn đang hiệu lực
  const hasInvTable = db().prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'invoice_document_links'").get();
  if (hasInvTable) {
    const linkedInv = db()
      .prepare(
        `SELECT i.serial_no, i.invoice_no
         FROM invoice_document_links l JOIN invoices i ON i.id = l.invoice_id
         WHERE l.document_id = ? AND i.status = 'active' LIMIT 1`,
      )
      .get(docId);
    if (linkedInv) {
      throw ruleViolation(
        'BR-HD1_LINKED_TO_INVOICE',
        `Phiếu đang liên kết với hóa đơn ${linkedInv.serial_no}/${linkedInv.invoice_no}. Hãy gỡ liên kết khỏi hóa đơn trước khi bỏ ghi sổ.`,
      );
    }
  }
  // GĐ5: Không bỏ ghi sổ phiếu NK mua / XK bán đang có phiếu trả hàng liên kết chưa hủy
  if ((doc.doc_type === 'NK' && doc.reason === 'purchase') || (doc.doc_type === 'XK' && doc.reason === 'sales')) {
    const retDoc = db()
      .prepare("SELECT doc_no FROM inventory_documents WHERE source_type = ? AND source_id = ? AND status <> 'cancelled' LIMIT 1")
      .get(doc.doc_type, docId);
    if (retDoc) {
      throw ruleViolation(
        'BR-MB3_HAS_RETURN_DOCS',
        `Phiếu đang có chứng từ trả hàng liên kết (${retDoc.doc_no}), không thể bỏ ghi sổ.`,
      );
    }
  }

  const disposalTransfer = db().prepare(
    `SELECT d.doc_no FROM inventory_documents d
      JOIN warehouses src ON src.id = d.warehouse_id JOIN warehouses dst ON dst.id = d.dest_warehouse_id
      WHERE d.source_type = ? AND d.source_id = ? AND d.doc_type = 'CK' AND d.reason = 'transfer'
        AND src.type = 'processing' AND dst.type IN ('disposal', 'scrap')
        AND d.id <> ? AND d.status <> 'cancelled' LIMIT 1`,
  ).get(doc.doc_type, docId, docId);
  if (disposalTransfer) {
    throw ruleViolation('BR-WH5_DISPOSAL_ORIGIN_IN_USE',
      `Chứng từ đang được phiếu chuyển sang Kho hủy ${disposalTransfer.doc_no} tham chiếu.`);
  }

  const entries = db().prepare('SELECT * FROM stock_ledger WHERE document_id = ? ORDER BY id').all(docId);
  const transitEntries = db().prepare('SELECT * FROM in_transit_ledger WHERE document_id = ? ORDER BY id').all(docId);
  if (!entries.length && !transitEntries.length) return;

  // BR-K1: Kiểm tra khóa kiểm kê cho các dòng sổ kho sắp bị gỡ
  const byWh = new Map();
  for (const e of entries) {
    if (!byWh.has(e.warehouse_id)) byWh.set(e.warehouse_id, { minDate: e.posting_date, list: [] });
    const g = byWh.get(e.warehouse_id);
    if (e.posting_date < g.minDate) g.minDate = e.posting_date;
    g.list.push({ binId: e.bin_id, itemId: e.item_id });
  }
  for (const [whId, g] of byWh.entries()) {
    assertNoActiveStocktakeLock(whId, g.minDate, g.list);
  }

  const deltas = new Map();
  for (const e of entries) {
    const k = balKey(e.warehouse_id, e.bin_id, e.item_id, e.lot_id);
    const cur = deltas.get(k) ?? {
      warehouseId: e.warehouse_id,
      binId: e.bin_id,
      itemId: e.item_id,
      lotId: e.lot_id,
      delta: 0,
      minDate: e.posting_date,
    };
    cur.delta += e.qty_out_milli - e.qty_in_milli;
    if (e.posting_date < cur.minDate) cur.minDate = e.posting_date;
    deltas.set(k, cur);
  }

  // A1: kiểm tra tồn lũy kế không âm tại mọi ngày từ minDate trở về sau
  for (const d of deltas.values()) {
    if (d.delta < 0) {
      const chk = checkTimelineNonNegative({
        warehouseId: d.warehouseId,
        binId: d.binId,
        itemId: d.itemId,
        lotId: d.lotId,
        fromDate: d.minDate,
        deltaAtFromDateMilli: 0,
        excludeDocumentId: docId,
      });
      if (!chk.ok) {
        throw ruleViolation(
          'BR03_NEGATIVE_STOCK',
          `Không thể bỏ ghi sổ vì tồn lũy kế tại ngày ${chk.negativeDate} sẽ bị âm (${fromMilli(chk.resultingMilli)}).`,
        );
      }
      const held = heldByOtherDemand(d);
      if (held > 0 && !checkTimelineNonNegative({
        ...d, fromDate: d.minDate < localDay() ? localDay() : d.minDate, deltaAtFromDateMilli: -held, excludeDocumentId: docId,
      }).ok) {
        throw ruleViolation('STOCK_RESERVED', 'Cần giải phóng phần giữ hàng trước khi bỏ ghi sổ phiếu này.');
      }
      const cur = getBalanceMilli(d.warehouseId, d.binId, d.itemId, d.lotId);
      if (cur + d.delta < 0) {
        throw ruleViolation(
          'BR03_NEGATIVE_STOCK',
          `Không thể bỏ ghi sổ vì tồn hiện tại sẽ bị âm (ngày ${d.minDate}).`,
        );
      }
    }
  }

  // TV3: lưu bản sao nguyên vẹn các dòng sổ kho và sổ vận chuyển trước khi xóa
  const postingSeq = doc.posting_count > 0 ? doc.posting_count : 1;
  const insArchive = db().prepare(
    `INSERT INTO stock_ledger_archives
      (document_id, posting_seq, unposted_by, unpost_reason, original_ledger_id,
       posting_date, period_ym, line_id, warehouse_id, bin_id, item_id, lot_id,
       qty_in_milli, qty_out_milli, unit_cost, value_in, value_out, cost_source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const e of entries) {
    insArchive.run(
      doc.id,
      postingSeq,
      userId,
      reason,
      e.id,
      e.posting_date,
      e.period_ym,
      e.line_id,
      e.warehouse_id,
      e.bin_id,
      e.item_id,
      e.lot_id,
      e.qty_in_milli,
      e.qty_out_milli,
      e.unit_cost,
      e.value_in,
      e.value_out,
      e.cost_source,
    );
  }
  if (transitEntries.length) {
    const insTransitArchive = db().prepare(
      `INSERT INTO in_transit_ledger_archives
        (document_id, posting_seq, unposted_by, unpost_reason, original_transit_id,
         posting_date, period_ym, transfer_document_id, transfer_line_id,
         from_warehouse_id, to_warehouse_id, item_id, lot_id,
         qty_in_milli, qty_out_milli, unit_cost, value_in, value_out, entry_type)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const te of transitEntries) {
      insTransitArchive.run(
        doc.id,
        postingSeq,
        userId,
        reason,
        te.id,
        te.posting_date,
        te.period_ym,
        te.transfer_document_id,
        te.transfer_line_id,
        te.from_warehouse_id,
        te.to_warehouse_id,
        te.item_id,
        te.lot_id,
        te.qty_in_milli,
        te.qty_out_milli,
        te.unit_cost,
        te.value_in,
        te.value_out,
        te.entry_type,
      );
    }
    db().prepare('DELETE FROM in_transit_ledger WHERE document_id = ?').run(docId);
  }

  for (const d of deltas.values()) {
    adjustBalance(d.warehouseId, d.binId, d.itemId, d.lotId, d.delta);
  }
  db().prepare('DELETE FROM stock_ledger WHERE document_id = ?').run(docId);
  // Giữ nguyên lịch sử sổ kho bất biến: không xóa sự kiện cũ và không niêm phong lại — ghi dòng đảo liên kết chứng từ gốc
  appendUnpostReversalEvents(
    entries,
    { docId, docNo: doc.doc_no, userId: userId ?? doc.created_by, reason, ip },
    db(),
  );

  if (doc.doc_type === 'CK' && doc.reason === 'transfer') {
    db().prepare('UPDATE inventory_documents SET transfer_status = NULL WHERE id = ?').run(docId);
  }
  if (doc.source_type === 'LSX' && doc.source_id) {
    syncProductionOrderMaterials(doc.source_id);
  } else if (doc.source_type === 'DMH' && doc.source_id && doc.doc_type === 'NK' && doc.reason === 'purchase') {
    syncPurchaseOrderReceiptStatus(doc.source_id);
    syncSupplierBackorderCases(doc.source_id, {
      userId: userId ?? doc.created_by, ip, unpostedDocNo: doc.doc_no,
    });
  } else if (doc.source_type === 'DBH' && doc.source_id && doc.doc_type === 'XK' && doc.reason === 'sales') {
    syncSalesOrderDeliveryStatus(doc.source_id);
  }

  markPeriodNeedsRecost(doc.posting_date ?? doc.doc_date);
}

/**
 * Dựng lại toàn bộ `stock_balances` từ `stock_ledger` (kiểm chứng sổ kho là nguồn sự thật).
 */
export function rebuildStockBalances() {
  db().transaction(() => {
    db().prepare('DELETE FROM stock_balances').run();
    const rows = db()
      .prepare(
        `SELECT warehouse_id, bin_id, item_id, lot_id, SUM(qty_in_milli - qty_out_milli) AS qty_milli
         FROM stock_ledger
         GROUP BY warehouse_id, bin_id, item_id, lot_id
         HAVING SUM(qty_in_milli - qty_out_milli) <> 0`,
      )
      .all();
    const ins = db().prepare(
      'INSERT INTO stock_balances (warehouse_id, bin_id, item_id, lot_id, qty_milli) VALUES (?, ?, ?, ?, ?)',
    );
    for (const r of rows) {
      if (r.qty_milli < 0) {
        throw ruleViolation('BR03_NEGATIVE_STOCK', 'Dữ liệu sổ kho có tồn âm, không dựng lại được tồn hiện tại.');
      }
      ins.run(r.warehouse_id, r.bin_id, r.item_id, r.lot_id, r.qty_milli);
    }
  })();
}

/**
 * GĐ6: Service ghi sổ duy nhất cập nhật đơn giá & giá trị trên `stock_ledger`, `in_transit_ledger`
 * và `inventory_document_lines` sau khi tính giá bình quân cuối kỳ (gọi bên trong transaction tính giá).
 */
export function applyCostingLedgerUpdates({ ledgerUpdates = [], transitUpdates = [], docLineUpdates = [], meta = {} }) {
  const selectBefore = db().prepare('SELECT * FROM stock_ledger WHERE id = ?');
  const updLedger = db().prepare(
    `UPDATE stock_ledger
     SET unit_cost = ?, value_in = ?, value_out = ?, cost_source = ?
     WHERE id = ?`,
  );
  const changedRows = [];
  for (const u of ledgerUpdates) {
    const before = selectBefore.get(u.id);
    const nextSource = u.costSource ?? 'costing';
    updLedger.run(u.unitCost, u.valueIn, u.valueOut, nextSource, u.id);
    if (
      before &&
      (before.unit_cost !== u.unitCost ||
        before.value_in !== u.valueIn ||
        before.value_out !== u.valueOut ||
        before.cost_source !== nextSource)
    ) {
      changedRows.push({
        before,
        after: { unitCost: u.unitCost, valueIn: u.valueIn, valueOut: u.valueOut, costSource: nextSource },
      });
    }
  }
  // Giữ nguyên lịch sử sổ kho bất biến: không sửa đè sự kiện cũ — nối sự kiện COST_ADJUST ghi rõ trước/sau + hash cũ/mới
  if (changedRows.length > 0) {
    appendCostAdjustEvents(changedRows, meta, db());
  }

  const updTransit = db().prepare(
    `UPDATE in_transit_ledger
     SET unit_cost = ?, value_in = ?, value_out = ?
     WHERE id = ?`,
  );
  for (const t of transitUpdates) {
    updTransit.run(t.unitCost, t.valueIn, t.valueOut, t.id);
  }

  const updLine = db().prepare(
    `UPDATE inventory_document_lines
     SET unit_cost = ?, amount = ?
     WHERE id = ?`,
  );
  for (const l of docLineUpdates) {
    updLine.run(l.unitCost, l.amount, l.id);
  }
}
