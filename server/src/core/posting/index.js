import { getDb } from '../../db/connection.js';
import { ruleViolation, notFound } from '../errors/index.js';
import { fromMilli } from '../qty.js';

/**
 * Service ghi sổ DUY NHẤT (Thiết kế Phần 1 mục 1 & 7, GEMINI.md mục 4).
 * Chỉ module này được ghi bảng `stock_ledger` và `stock_balances`.
 * Mọi hàm post/unpost phải được gọi bên trong transaction của chứng từ (BR01).
 */

const db = () => getDb();
const balKey = (whId, binId, itemId, lotId) => `${whId}|${binId}|${itemId}|${lotId ?? 0}`;

/** Các lý do xuất kho được phép dùng lô đang cách ly / khóa / hết hạn (B4). */
export const ALLOW_NON_AVAILABLE_LOT_REASONS = new Set(['supplier_return', 'disposal']);

/** Các lý do nhập kho bắt buộc đơn giá > 0 (B1). */
export const REQUIRE_POSITIVE_COST_NK_REASONS = new Set(['purchase', 'sales_return', 'material_return', 'other']);

/** Các lý do nhập kho lấy giá kế hoạch khi để trống đơn giá (B1). */
export const PLANNED_COST_NK_REASONS = new Set(['production_finished', 'production_scrap']);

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

function markPeriodNeedsRecost(docDate) {
  const year = Number(docDate.slice(0, 4));
  const month = Number(docDate.slice(5, 7));
  db()
    .prepare("UPDATE periods SET costing_status = 'needs_recost' WHERE year = ? AND month = ? AND costing_status = 'costed'")
    .run(year, month);
}

/**
 * Kiểm tra tồn lũy kế trên `stock_ledger` cho 1 khóa (kho, ô, mặt hàng, lô) từ `fromDate` trở về sau.
 * Thứ tự trong cùng ngày: nhập trước, xuất sau → điểm thấp nhất trong ngày là cuối ngày đó.
 * `deltaAtFromDateMilli` là biến động dự kiến tại `fromDate` (âm khi xuất).
 * `excludeDocumentId` dùng khi bỏ ghi sổ (mô phỏng xóa các dòng sổ kho của chứng từ đó).
 * Trả về `{ ok: true }` hoặc `{ ok: false, negativeDate, resultingMilli }`.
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
      return { ok: false, negativeDate: d, resultingMilli: running, availableBeforeDeltaMilli: running - (d === fromDate ? deltaAtFromDateMilli : 0) };
    }
  }
  return { ok: true };
}

/**
 * A1 & B7: Kiểm tra đủ tồn lũy kế từ `docDate` trở về sau cho toàn bộ các dòng của một phiếu xuất.
 * Dùng chung lúc lưu Nháp, gửi duyệt và ghi sổ.
 */
export function assertIssueStockAvailable(warehouseId, docDate, lines) {
  // Gom tổng số lượng xuất theo từng khóa (kho, ô, hàng, lô) trong cùng phiếu
  const groups = new Map();
  lines.forEach((l, idx) => {
    const k = balKey(warehouseId, l.binId, l.itemId, l.lotId);
    const cur = groups.get(k) ?? {
      warehouseId,
      binId: l.binId,
      itemId: l.itemId,
      lotId: l.lotId ?? null,
      totalOutMilli: 0,
      firstIdx: idx,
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
      fromDate: docDate,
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
 * Đơn giá xuất tạm ở GĐ3 (trước khi có tính giá bình quân cuối kỳ ở GĐ6):
 * 1) Bình quân lũy kế trên sổ kho tới ngày chứng từ (theo kho nếu mặt hàng tính giá theo kho).
 * 2) Nếu chưa có giá trị tồn trên sổ kho → giá kế hoạch trên mặt hàng.
 * 3) Mặc định 0.
 */
export function provisionalBaseCost(itemId, warehouseId, docDate, costingByWarehouse, plannedCost) {
  const sql = costingByWarehouse
    ? `SELECT COALESCE(SUM(qty_in_milli - qty_out_milli), 0) AS qty_milli,
              COALESCE(SUM(value_in - value_out), 0) AS val
       FROM stock_ledger WHERE item_id = ? AND warehouse_id = ? AND posting_date <= ?`
    : `SELECT COALESCE(SUM(qty_in_milli - qty_out_milli), 0) AS qty_milli,
              COALESCE(SUM(value_in - value_out), 0) AS val
       FROM stock_ledger WHERE item_id = ? AND posting_date <= ?`;
  const row = costingByWarehouse
    ? db().prepare(sql).get(itemId, warehouseId, docDate)
    : db().prepare(sql).get(itemId, docDate);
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
              i.code AS item_code, i.name AS item_name, i.lot_tracked, i.planned_cost, i.costing_by_warehouse,
              u.code AS base_unit_code,
              b.code AS bin_code, b.warehouse_id AS bin_warehouse_id, b.status AS bin_status,
              lt.lot_no, lt.item_id AS lot_item_id, lt.mfg_date AS lot_mfg_date, lt.exp_date AS lot_exp_date, lt.status AS lot_status
       FROM inventory_document_lines l
       JOIN items i ON i.id = l.item_id
       JOIN units u ON u.id = i.base_unit_id
       JOIN bins b ON b.id = l.bin_id
       LEFT JOIN lots lt ON lt.id = l.lot_id
       WHERE l.document_id = ?
       ORDER BY l.line_no, l.id`,
    )
    .all(docId);
  return { doc, lines };
}

/**
 * A3: Tạo hoặc đối chiếu lô mới trên các dòng NK/DK tại thời điểm ghi sổ.
 * Nếu lô đã tồn tại cho cùng mặt hàng mà NSX hoặc HSD khác → BR-L1_LOT_MISMATCH.
 */
function resolvePendingLotsAtPosting(doc, lines) {
  if (doc.doc_type !== 'NK' && doc.doc_type !== 'DK') return;
  const findLot = db().prepare('SELECT id, mfg_date, exp_date, status FROM lots WHERE item_id = ? AND lot_no = ?');
  const insLot = db().prepare(
    'INSERT INTO lots (item_id, lot_no, mfg_date, exp_date, supplier_id, status, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  const setLineLot = db().prepare('UPDATE inventory_document_lines SET lot_id = ? WHERE id = ?');

  lines.forEach((l, idx) => {
    if (l.lot_id || !l.new_lot_no) return;
    const mfg = l.new_lot_mfg_date || null;
    const exp = l.new_lot_exp_date || null;
    const existing = findLot.get(l.item_id, l.new_lot_no);
    let lotId;
    if (existing) {
      if ((existing.mfg_date ?? null) !== mfg || (existing.exp_date ?? null) !== exp) {
        throw ruleViolation(
          'BR-L1_LOT_MISMATCH',
          `Dòng ${idx + 1} (${l.item_code}): Lô "${l.new_lot_no}" đã tồn tại nhưng khác ngày SX hoặc hạn dùng (hiện có NSX=${existing.mfg_date ?? 'trống'}, HSD=${existing.exp_date ?? 'trống'}).`,
          [{ field: `lines.${idx}.newLot.lotNo`, message: 'Trùng số lô nhưng khác NSX / HSD.' }],
        );
      }
      lotId = existing.id;
    } else {
      const supplierId = doc.doc_type === 'NK' && doc.reason === 'purchase' ? doc.partner_id : null;
      lotId = Number(insLot.run(l.item_id, l.new_lot_no, mfg, exp, supplierId, 'available', doc.created_by).lastInsertRowid);
    }
    setLineLot.run(lotId, l.id);
    l.lot_id = lotId;
    l.lot_no = l.new_lot_no;
    l.lot_item_id = l.item_id;
    l.lot_mfg_date = mfg;
    l.lot_exp_date = exp;
    l.lot_status = existing?.status ?? 'available';
  });
}

/** Kiểm tra lại lô, ô và đơn giá tại thời điểm ghi sổ (BR-D4, BR-L1, BR-L2, BR-V1, B1, B4). */
function validateLinesAtPosting(doc, lines) {
  if (!lines.length) {
    throw ruleViolation('DOC_NO_LINES', 'Chứng từ phải có ít nhất một dòng hàng.');
  }
  const lotErrors = [];
  lines.forEach((l, idx) => {
    if (l.bin_warehouse_id !== doc.warehouse_id) {
      throw ruleViolation('BR-V1_INVALID_BIN', `Dòng ${idx + 1}: Ô "${l.bin_code}" không thuộc kho của chứng từ.`, [
        { field: `lines.${idx}.binId`, message: 'Ô không thuộc kho chứng từ.' },
      ]);
    }
    if (l.bin_status !== 'active') {
      throw ruleViolation('BIN_NOT_ACTIVE', `Dòng ${idx + 1}: Ô "${l.bin_code}" đang khóa hoặc ngừng theo dõi.`, [
        { field: `lines.${idx}.binId`, message: 'Ô không hoạt động.' },
      ]);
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

    // B1: Kiểm tra đơn giá khi ghi sổ phiếu nhập và số dư đầu kỳ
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

    // B4 (mở rộng BR-L2): Mọi phiếu xuất dùng lô quarantine / locked / expired đều bị chặn,
    // chỉ trừ lý do supplier_return và disposal.
    if (doc.doc_type === 'XK' && !ALLOW_NON_AVAILABLE_LOT_REASONS.has(doc.reason) && l.lot_id) {
      if (l.lot_status === 'expired' || (l.lot_exp_date && l.lot_exp_date < doc.doc_date)) {
        lotErrors.push({
          code: 'BR-L2_LOT_EXPIRED',
          field: `lines.${idx}.lotId`,
          message: `Dòng ${idx + 1} (${l.item_code}, lô ${l.lot_no}): Lô đã hết hạn (${l.lot_exp_date ?? 'trạng thái hết hạn'}), không được xuất.`,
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
  db()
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
}

function postInbound(doc, lines, periodYm) {
  for (const l of lines) {
    const baseQty = fromMilli(l.base_qty_milli);
    const baseUnitCost = baseQty > 0 ? l.amount / baseQty : 0;
    let costSource = 'receipt';
    if (doc.doc_type === 'DK') costSource = 'opening';
    else if (PLANNED_COST_NK_REASONS.has(doc.reason)) costSource = 'planned';
    else if (l.keep_manual_cost) costSource = 'manual';

    insertLedgerRow({
      postingDate: doc.doc_date,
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

function postIssue(doc, lines, periodYm) {
  // A1: Kiểm tra tồn lũy kế không âm tại mọi ngày từ doc_date trở về sau (nhập trước, xuất sau)
  assertIssueStockAvailable(
    doc.warehouse_id,
    doc.doc_date,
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
      baseUnitCost = provisionalBaseCost(l.item_id, doc.warehouse_id, doc.doc_date, !!l.costing_by_warehouse, l.planned_cost);
      const lineUnitCost = Number((baseUnitCost * l.ratio).toFixed(4));
      valueOut = Math.round(baseQty * baseUnitCost);
      updateLineCost.run(lineUnitCost, valueOut, l.id);
      costSource = 'provisional';
    }

    insertLedgerRow({
      postingDate: doc.doc_date,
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

/** Bộ xử lý theo loại phiếu kho – mở rộng thêm CK, LR ở GĐ4. */
const POST_HANDLERS = {
  NK: postInbound,
  DK: postInbound,
  XK: postIssue,
  CK: () => {
    throw ruleViolation('NOT_IMPLEMENTED', 'Ghi sổ chuyển kho (CK) được triển khai ở GĐ4.');
  },
  LR: () => {
    throw ruleViolation('NOT_IMPLEMENTED', 'Ghi sổ lắp ráp / tháo dỡ (LR) được triển khai ở GĐ4.');
  },
};

/**
 * Ghi sổ một chứng từ kho (gọi bên trong transaction).
 */
export function postInventoryDocument(docId) {
  const { doc, lines } = loadDocAndLines(docId);
  const already = db().prepare('SELECT 1 FROM stock_ledger WHERE document_id = ? LIMIT 1').get(docId);
  if (already) throw ruleViolation('ALREADY_POSTED', 'Chứng từ đã có dòng trên sổ kho.');

  resolvePendingLotsAtPosting(doc, lines);
  validateLinesAtPosting(doc, lines);
  const periodYm = Number(doc.doc_date.slice(0, 4)) * 100 + Number(doc.doc_date.slice(5, 7));
  const handler = POST_HANDLERS[doc.doc_type];
  if (!handler) throw ruleViolation('INVALID_DOC_TYPE', `Loại chứng từ không hỗ trợ ghi sổ: ${doc.doc_type}`);

  handler(doc, lines, periodYm);
  markPeriodNeedsRecost(doc.doc_date);
}

/**
 * Bỏ ghi sổ chứng từ kho (quyết định T2, A1):
 * kiểm tra tồn lũy kế không bị âm tại mọi ngày từ `doc_date` trở về sau,
 * rồi xóa các dòng sổ kho của chứng từ và trừ/cộng lại tồn hiện tại trong cùng transaction.
 */
export function unpostInventoryDocument(docId) {
  const doc = db().prepare('SELECT id, doc_date, doc_type FROM inventory_documents WHERE id = ?').get(docId);
  if (!doc) throw notFound('Không tìm thấy chứng từ kho.');

  const entries = db().prepare('SELECT * FROM stock_ledger WHERE document_id = ? ORDER BY id').all(docId);
  if (!entries.length) return;

  // Cộng gộp phần tồn cần hoàn trả theo từng (kho, ô, hàng, lô)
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

  // A1: Khi bỏ ghi sổ phiếu nhập / số dư đầu kỳ (hoặc bất kỳ dòng nào có delta < 0),
  // kiểm tra tồn lũy kế không âm tại mọi ngày từ minDate trở về sau khi loại trừ chứng từ này.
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
      const cur = getBalanceMilli(d.warehouseId, d.binId, d.itemId, d.lotId);
      if (cur + d.delta < 0) {
        throw ruleViolation(
          'BR03_NEGATIVE_STOCK',
          `Không thể bỏ ghi sổ vì tồn hiện tại sẽ bị âm (ngày ${d.minDate}).`,
        );
      }
    }
  }

  for (const d of deltas.values()) {
    adjustBalance(d.warehouseId, d.binId, d.itemId, d.lotId, d.delta);
  }
  db().prepare('DELETE FROM stock_ledger WHERE document_id = ?').run(docId);
  markPeriodNeedsRecost(doc.doc_date);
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
