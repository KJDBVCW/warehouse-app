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
              lt.lot_no, lt.item_id AS lot_item_id, lt.exp_date, lt.status AS lot_status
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

/** Kiểm tra lại lô và ô tại thời điểm ghi sổ (BR-D4, BR-L1, BR-L2, BR-V1). */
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
    // BR-L2: Lô hết hạn hoặc bị khóa không được xuất bán (kiểm tra lại lúc ghi sổ theo BR-D4)
    if (doc.doc_type === 'XK' && doc.reason === 'sales' && l.lot_id) {
      if (l.lot_status === 'locked') {
        lotErrors.push({
          code: 'BR-L2_LOT_LOCKED',
          field: `lines.${idx}.lotId`,
          message: `Dòng ${idx + 1} (${l.item_code}, lô ${l.lot_no}): Lô đang bị khóa, không được xuất bán.`,
        });
      } else if (l.lot_status === 'expired' || (l.exp_date && l.exp_date < doc.doc_date)) {
        lotErrors.push({
          code: 'BR-L2_LOT_EXPIRED',
          field: `lines.${idx}.lotId`,
          message: `Dòng ${idx + 1} (${l.item_code}, lô ${l.lot_no}): Lô đã hết hạn (${l.exp_date ?? 'trạng thái hết hạn'}), không được xuất bán.`,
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
    else if (doc.reason === 'production_finished' || doc.reason === 'production_scrap') costSource = 'planned';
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
  // Kiểm tra tồn cộng dồn toàn phiếu trước khi ghi sổ (BR-D4, BR03) để báo đủ các dòng thiếu
  const remaining = new Map();
  const shortages = [];
  lines.forEach((l, idx) => {
    const key = balKey(doc.warehouse_id, l.bin_id, l.item_id, l.lot_id);
    if (!remaining.has(key)) {
      remaining.set(key, getBalanceMilli(doc.warehouse_id, l.bin_id, l.item_id, l.lot_id));
    }
    const avail = remaining.get(key);
    if (avail < l.base_qty_milli) {
      const lotInfo = l.lot_no ? `, lô ${l.lot_no}` : '';
      shortages.push({
        field: `lines.${idx}.qty`,
        message: `Dòng ${idx + 1} (${l.item_code}, ô ${l.bin_code}${lotInfo}): cần ${fromMilli(l.base_qty_milli)} ${l.base_unit_code}, tồn hiện có ${fromMilli(avail)} ${l.base_unit_code}.`,
      });
    } else {
      remaining.set(key, avail - l.base_qty_milli);
    }
  });
  if (shortages.length) {
    throw ruleViolation('BR03_NEGATIVE_STOCK', `Tồn kho không đủ để xuất (${shortages.length} dòng thiếu).`, shortages);
  }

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

  validateLinesAtPosting(doc, lines);
  const periodYm = Number(doc.doc_date.slice(0, 4)) * 100 + Number(doc.doc_date.slice(5, 7));
  const handler = POST_HANDLERS[doc.doc_type];
  if (!handler) throw ruleViolation('INVALID_DOC_TYPE', `Loại chứng từ không hỗ trợ ghi sổ: ${doc.doc_type}`);

  handler(doc, lines, periodYm);
  markPeriodNeedsRecost(doc.doc_date);
}

/**
 * Bỏ ghi sổ chứng từ kho (quyết định T2):
 * xóa các dòng sổ kho của chứng từ và trừ/cộng lại tồn hiện tại trong cùng transaction.
 */
export function unpostInventoryDocument(docId) {
  const doc = db().prepare('SELECT id, doc_date FROM inventory_documents WHERE id = ?').get(docId);
  if (!doc) throw notFound('Không tìm thấy chứng từ kho.');

  const entries = db().prepare('SELECT * FROM stock_ledger WHERE document_id = ? ORDER BY id').all(docId);
  if (!entries.length) return;

  // Cộng gộp phần tồn cần hoàn trả theo từng (kho, ô, hàng, lô) và kiểm tra trước để không âm tồn
  const deltas = new Map();
  for (const e of entries) {
    const k = balKey(e.warehouse_id, e.bin_id, e.item_id, e.lot_id);
    const cur = deltas.get(k) ?? {
      warehouseId: e.warehouse_id,
      binId: e.bin_id,
      itemId: e.item_id,
      lotId: e.lot_id,
      delta: 0,
    };
    // Khi bỏ ghi sổ: đảo dấu (đã nhập thì trừ đi, đã xuất thì cộng lại)
    cur.delta += e.qty_out_milli - e.qty_in_milli;
    deltas.set(k, cur);
  }

  for (const d of deltas.values()) {
    if (d.delta < 0) {
      const cur = getBalanceMilli(d.warehouseId, d.binId, d.itemId, d.lotId);
      if (cur + d.delta < 0) {
        throw ruleViolation(
          'BR03_NEGATIVE_STOCK',
          'Không thể bỏ ghi sổ vì lượng hàng của phiếu này đã được xuất ở chứng từ khác (tồn sẽ bị âm).',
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
