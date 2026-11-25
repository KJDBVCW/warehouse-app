import { getDb } from '../../db/connection.js';
import { forbidden, notFound, ruleViolation } from '../../core/errors/index.js';
import { writeAudit } from '../../core/audit.js';
import { fromMilli, toMilli } from '../../core/qty.js';
import { allowedWarehouseIds, assertWarehouseAccess } from '../../core/warehouseScope.js';
import { hasPermission } from '../../core/permissions/index.js';
import { assertBinMeetsItemStorage } from '../../core/storageConditions.js';
import { ALLOW_NON_AVAILABLE_LOT_REASONS, provisionalBaseCost } from '../../core/posting/index.js';
import { resolveScan } from '../catalog/qr.js';
import { suggestPutaway } from '../inventory/suggestions.js';
import { createDocument } from '../inventory/service.js';
import { isEntryInStocktakeScope } from '../stocktake/service.js';

const db = () => getDb();
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const todayStr = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);

function logScan({ contextType, contextId = null, lineId = null, rawCode, resolvedType = null, resolvedId = null, resultStatus, message = '', actor, ip = '' }) {
  db()
    .prepare(
      `INSERT INTO qr_scan_logs
        (context_type, context_id, line_id, raw_code, resolved_type, resolved_id, result_status, message, scanned_by, ip)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(contextType, contextId, lineId, String(rawCode ?? ''), resolvedType, resolvedId, resultStatus, message, actor.id, ip ?? '');
}

/** B1: Tra cứu nhanh kèm tồn theo quyền kho (BR17) & vị trí tô sáng trên sơ đồ kho. */
export function lookupQrDetail(rawCode, actor) {
  const resolved = resolveScan(rawCode, actor);
  const allowed = allowedWarehouseIds(actor);
  const whCond =
    allowed === null
      ? ''
      : allowed.length
        ? `AND sb.warehouse_id IN (${allowed.map(() => '?').join(',')})`
        : 'AND 1 = 0';
  const whParams = allowed ?? [];

  if (resolved.type === 'bin') {
    const stocks = db()
      .prepare(
        `SELECT sb.item_id, i.code AS itemCode, i.name AS itemName, u.code AS unitCode,
                sb.lot_id AS lotId, lt.lot_no AS lotNo, lt.exp_date AS expDate, lt.status AS lotStatus,
                sb.qty_milli
         FROM stock_balances sb
         JOIN items i ON i.id = sb.item_id
         JOIN units u ON u.id = i.base_unit_id
         LEFT JOIN lots lt ON lt.id = sb.lot_id
         WHERE sb.bin_id = ? AND sb.qty_milli > 0
         ORDER BY i.code, lt.exp_date`,
      )
      .all(resolved.id)
      .map((r) => ({ ...r, qty: fromMilli(r.qty_milli) }));
    return { ...resolved, stocks, mapTarget: { warehouseId: resolved.warehouseId, rackId: resolved.rackId, binId: resolved.id } };
  }

  if (resolved.type === 'rack') {
    return { ...resolved, mapTarget: { warehouseId: resolved.warehouseId, rackId: resolved.id } };
  }

  if (resolved.type === 'item') {
    const stocks = db()
      .prepare(
        `SELECT sb.warehouse_id AS warehouseId, w.code AS warehouseCode, sb.bin_id AS binId, b.code AS binCode,
                b.rack_id AS rackId, sb.lot_id AS lotId, lt.lot_no AS lotNo, lt.exp_date AS expDate,
                u.code AS unitCode, sb.qty_milli
         FROM stock_balances sb
         JOIN warehouses w ON w.id = sb.warehouse_id
         JOIN bins b ON b.id = sb.bin_id
         JOIN items i ON i.id = sb.item_id
         JOIN units u ON u.id = i.base_unit_id
         LEFT JOIN lots lt ON lt.id = sb.lot_id
         WHERE sb.item_id = ? AND sb.qty_milli > 0 ${whCond}
         ORDER BY w.code, b.code`,
      )
      .all(resolved.id, ...whParams)
      .map((r) => ({ ...r, qty: fromMilli(r.qty_milli) }));
    return { ...resolved, stocks, mapTarget: stocks[0] ? { warehouseId: stocks[0].warehouseId, itemId: resolved.id } : null };
  }

  if (resolved.type === 'lot') {
    const stocks = db()
      .prepare(
        `SELECT sb.warehouse_id AS warehouseId, w.code AS warehouseCode, sb.bin_id AS binId, b.code AS binCode,
                b.rack_id AS rackId, u.code AS unitCode, sb.qty_milli
         FROM stock_balances sb
         JOIN warehouses w ON w.id = sb.warehouse_id
         JOIN bins b ON b.id = sb.bin_id
         JOIN items i ON i.id = sb.item_id
         JOIN units u ON u.id = i.base_unit_id
         WHERE sb.lot_id = ? AND sb.qty_milli > 0 ${whCond}
         ORDER BY w.code, b.code`,
      )
      .all(resolved.id, ...whParams)
      .map((r) => ({ ...r, qty: fromMilli(r.qty_milli) }));
    return { ...resolved, stocks, mapTarget: stocks[0] ? { warehouseId: stocks[0].warehouseId, lotId: resolved.id } : null };
  }

  return resolved;
}

/**
 * B2: Kiểm tra quét QR khi cất hàng nhập kho (ITM/LOT rồi LOC).
 * - Ô khóa / khác kho / không đạt điều kiện bảo quản → chặn.
 * - Ô khác gợi ý Putaway / POG → cảnh báo (vẫn cho điền).
 */
export function checkPutawayScan({ warehouseId, itemId, lotId = null, binScan, qty = 0 }, actor, ip) {
  assertWarehouseAccess(actor, warehouseId);
  const resolved = resolveScan(binScan, actor);
  if (resolved.type !== 'bin') {
    throw ruleViolation('QR_EXPECTED_BIN', `Mã "${binScan}" không phải mã ô vị trí (LOC:).`);
  }
  const bin = db()
    .prepare('SELECT b.*, z.code AS zone_code FROM bins b JOIN zones z ON z.id = b.zone_id WHERE b.id = ?')
    .get(resolved.id);
  if (!bin || bin.warehouse_id !== warehouseId) {
    logScan({ contextType: 'putaway', rawCode: binScan, resolvedType: 'bin', resolvedId: resolved.id, resultStatus: 'error', message: 'Ô khác kho phiếu nhập', actor, ip });
    throw ruleViolation('BR-V1_INVALID_BIN', `Ô "${bin?.code ?? binScan}" không thuộc kho của phiếu nhập.`);
  }
  if (bin.status !== 'active') {
    logScan({ contextType: 'putaway', rawCode: binScan, resolvedType: 'bin', resolvedId: bin.id, resultStatus: 'error', message: 'Ô đang khóa hoặc ngừng dùng', actor, ip });
    throw ruleViolation('BIN_NOT_ACTIVE', `Ô "${bin.code}" đang khóa hoặc ngừng theo dõi, không thể cất hàng.`);
  }
  // Phần E: Chặn nếu ô không đạt điều kiện bảo quản của mặt hàng
  assertBinMeetsItemStorage(itemId, bin.id, { field: 'binId' });

  const suggestions = suggestPutaway({ itemId, warehouseId, lotId, qty }, actor);
  const matchedSug = suggestions.find((s) => s.binId === bin.id);
  const topHint = suggestions.slice(0, 3);
  const isDiffFromSuggestion = suggestions.length > 0 && (!matchedSug || (suggestions[0].step <= 2 && matchedSug.step > suggestions[0].step));
  const warning = isDiffFromSuggestion
    ? `Ô "${bin.code}" khác gợi ý Putaway/POG (${topHint.map((s) => `${s.binCode} [${s.reason}]`).join(', ')}).`
    : null;

  logScan({
    contextType: 'putaway',
    rawCode: binScan,
    resolvedType: 'bin',
    resolvedId: bin.id,
    resultStatus: warning ? 'warning' : 'confirmed',
    message: warning ?? `Khớp gợi ý Putaway (${matchedSug?.reason ?? 'hợp lệ'})`,
    actor,
    ip,
  });

  return {
    ok: true,
    bin: { id: bin.id, code: bin.code, zoneId: bin.zone_id, zoneCode: bin.zone_code, warehouseId: bin.warehouse_id },
    warning,
    suggestedBins: topHint,
  };
}

/** B3: Lấy danh sách soạn hàng theo đường đi (khu → kệ → tầng → ngăn → FEFO) & tiến độ quét x/y dòng. */
export function getPickingList(docId, actor) {
  const doc = db().prepare('SELECT * FROM inventory_documents WHERE id = ?').get(docId);
  if (!doc) throw notFound('Không tìm thấy chứng từ kho.');
  assertWarehouseAccess(actor, doc.warehouse_id);

  const lines = db()
    .prepare(
      `SELECT l.id, l.line_no, l.item_id, l.unit_id, l.qty_milli, l.base_qty_milli,
              l.bin_id, l.lot_id, l.scanned_confirmed, l.scanned_at, l.scanned_by,
              i.code AS item_code, i.name AS item_name, i.lot_tracked, u.code AS unit_code,
              b.code AS bin_code, b.level_no, b.bay_no, z.code AS zone_code, rk.code AS rack_code,
              w.code AS warehouse_code,
              lt.lot_no, lt.exp_date, lt.status AS lot_status,
              su.full_name AS scanned_by_name
       FROM inventory_document_lines l
       JOIN items i ON i.id = l.item_id
       JOIN units u ON u.id = l.unit_id
       JOIN bins b ON b.id = l.bin_id
       JOIN zones z ON z.id = b.zone_id
       JOIN warehouses w ON w.id = b.warehouse_id
       LEFT JOIN racks rk ON rk.id = b.rack_id
       LEFT JOIN lots lt ON lt.id = l.lot_id
       LEFT JOIN users su ON su.id = l.scanned_by
       WHERE l.document_id = ?
       ORDER BY z.code ASC, COALESCE(rk.code, 'ZZZZ') ASC, COALESCE(b.level_no, 0) ASC, COALESCE(b.bay_no, 0) ASC, b.code ASC, COALESCE(lt.exp_date, '9999-12-31') ASC, l.line_no ASC`,
    )
    .all(docId)
    .map((r) => ({
      lineId: r.id,
      lineNo: r.line_no,
      zoneCode: r.zone_code,
      rackCode: r.rack_code ?? null,
      levelNo: r.level_no ?? null,
      bayNo: r.bay_no ?? null,
      binId: r.bin_id,
      binCode: r.bin_code,
      binQr: `LOC:${r.warehouse_code}/${r.bin_code}`,
      itemId: r.item_id,
      itemCode: r.item_code,
      itemName: r.item_name,
      itemQr: `ITM:${r.item_code}`,
      lotTracked: !!r.lot_tracked,
      lotId: r.lot_id ?? null,
      lotNo: r.lot_no ?? null,
      lotQr: r.lot_no ? `LOT:${r.item_code}/${r.lot_no}` : null,
      expDate: r.exp_date ?? null,
      lotStatus: r.lot_status ?? null,
      unitCode: r.unit_code,
      qty: fromMilli(r.qty_milli),
      scannedConfirmed: !!r.scanned_confirmed,
      scannedAt: r.scanned_at ?? null,
      scannedBy: r.scanned_by ?? null,
      scannedByName: r.scanned_by_name ?? null,
    }));

  const scannedCount = lines.filter((l) => l.scannedConfirmed).length;
  const logs = db()
    .prepare(
      `SELECT l.*, u.full_name AS scanned_by_name
       FROM qr_scan_logs l JOIN users u ON u.id = l.scanned_by
       WHERE l.context_type = 'picking' AND l.context_id = ?
       ORDER BY l.id DESC LIMIT 100`,
    )
    .all(docId)
    .map((x) => ({
      id: x.id,
      lineId: x.line_id,
      rawCode: x.raw_code,
      resultStatus: x.result_status,
      message: x.message,
      scannedBy: x.scanned_by,
      scannedByName: x.scanned_by_name,
      scannedAt: x.scanned_at,
    }));

  return {
    documentId: doc.id,
    docNo: doc.doc_no,
    docType: doc.doc_type,
    status: doc.status,
    scannedCount,
    totalLines: lines.length,
    progressText: `${scannedCount}/${lines.length} dòng đã quét`,
    lines,
    logs,
  };
}

/**
 * B3: Quét xác nhận dòng soạn hàng (quét LOC rồi LOT/ITM).
 * - Sai ô / sai mặt hàng / sai lô / lô khóa hoặc hết hạn → lưu vết lỗi & báo lỗi ngay, KHÔNG đánh dấu xác nhận.
 * - Khớp → đánh dấu `scanned_confirmed = 1` và lưu vết `qr_scan_logs` (không tự gửi duyệt / không tự ghi sổ).
 */
export function confirmPickingScan(docId, { lineId, binScan, itemOrLotScan }, actor, ip) {
  const doc = db().prepare('SELECT * FROM inventory_documents WHERE id = ?').get(docId);
  if (!doc) throw notFound('Không tìm thấy chứng từ kho.');
  assertWarehouseAccess(actor, doc.warehouse_id);
  if (doc.status === 'posted' || doc.status === 'cancelled') {
    throw ruleViolation('DOC_LOCKED', 'Chứng từ đã ghi sổ hoặc đã hủy, không thể quét xác nhận soạn hàng.');
  }

  const line = db()
    .prepare(
      `SELECT l.*, i.code AS item_code, i.lot_tracked, b.code AS bin_code, lt.lot_no, lt.exp_date, lt.status AS lot_status
       FROM inventory_document_lines l
       JOIN items i ON i.id = l.item_id
       JOIN bins b ON b.id = l.bin_id
       LEFT JOIN lots lt ON lt.id = l.lot_id
       WHERE l.id = ? AND l.document_id = ?`,
    )
    .get(lineId, docId);
  if (!line) throw notFound('Không tìm thấy dòng chứng từ cần xác nhận.');

  const rawCombined = `${binScan} + ${itemOrLotScan}`;

  // 1) Kiểm tra mã ô (LOC:)
  let resBin;
  try {
    resBin = resolveScan(binScan, actor);
  } catch (e) {
    logScan({ contextType: 'picking', contextId: docId, lineId, rawCode: rawCombined, resultStatus: 'error', message: e.message, actor, ip });
    throw e;
  }
  if (resBin.type !== 'bin' || resBin.id !== line.bin_id) {
    const msg = `Sai ô vị trí: dòng yêu cầu ô "${line.bin_code}", mã quét là "${resBin.label ?? binScan}".`;
    logScan({ contextType: 'picking', contextId: docId, lineId, rawCode: rawCombined, resolvedType: resBin.type, resolvedId: resBin.id, resultStatus: 'error', message: msg, actor, ip });
    throw ruleViolation('QR_SCAN_MISMATCH', msg, [{ field: 'binScan', message: msg }]);
  }

  // 2) Kiểm tra mã hàng / mã lô (LOT: hoặc ITM:)
  let resGoods;
  try {
    resGoods = resolveScan(itemOrLotScan, actor);
  } catch (e) {
    logScan({ contextType: 'picking', contextId: docId, lineId, rawCode: rawCombined, resultStatus: 'error', message: e.message, actor, ip });
    throw e;
  }

  if (line.lot_tracked) {
    if (resGoods.type !== 'lot' || resGoods.id !== line.lot_id) {
      const msg = `Sai lô hàng: dòng yêu cầu lô "${line.lot_no}" của "${line.item_code}", mã quét là "${resGoods.label ?? itemOrLotScan}".`;
      logScan({ contextType: 'picking', contextId: docId, lineId, rawCode: rawCombined, resolvedType: resGoods.type, resolvedId: resGoods.id, resultStatus: 'error', message: msg, actor, ip });
      throw ruleViolation('QR_SCAN_MISMATCH', msg, [{ field: 'itemOrLotScan', message: msg }]);
    }
    const postDate = doc.posting_date ?? doc.doc_date;
    if (!ALLOW_NON_AVAILABLE_LOT_REASONS.has(doc.reason)) {
      if (line.lot_status === 'expired' || (line.exp_date && line.exp_date < postDate)) {
        const msg = `Lô "${line.lot_no}" đã hết hạn (${line.exp_date ?? 'hết hạn'}), không thể xác nhận soạn hàng.`;
        logScan({ contextType: 'picking', contextId: docId, lineId, rawCode: rawCombined, resolvedType: 'lot', resolvedId: line.lot_id, resultStatus: 'error', message: msg, actor, ip });
        throw ruleViolation('BR-L2_LOT_EXPIRED', msg, [{ field: 'itemOrLotScan', message: msg }]);
      }
      if (line.lot_status === 'locked' || line.lot_status === 'quarantine') {
        const msg = `Lô "${line.lot_no}" đang ở trạng thái ${line.lot_status === 'quarantine' ? 'chờ kiểm tra' : 'khóa'}, không thể xác nhận soạn hàng.`;
        logScan({ contextType: 'picking', contextId: docId, lineId, rawCode: rawCombined, resolvedType: 'lot', resolvedId: line.lot_id, resultStatus: 'error', message: msg, actor, ip });
        throw ruleViolation('BR-L2_LOT_NOT_AVAILABLE', msg, [{ field: 'itemOrLotScan', message: msg }]);
      }
    }
  } else {
    const matchedItemId = resGoods.type === 'item' ? resGoods.id : resGoods.type === 'lot' ? resGoods.itemId : null;
    if (matchedItemId !== line.item_id) {
      const msg = `Sai mặt hàng: dòng yêu cầu "${line.item_code}", mã quét là "${resGoods.label ?? itemOrLotScan}".`;
      logScan({ contextType: 'picking', contextId: docId, lineId, rawCode: rawCombined, resolvedType: resGoods.type, resolvedId: resGoods.id, resultStatus: 'error', message: msg, actor, ip });
      throw ruleViolation('QR_SCAN_MISMATCH', msg, [{ field: 'itemOrLotScan', message: msg }]);
    }
  }

  // 3) Khớp hoàn toàn → đánh dấu đã quét xác nhận + lưu vết trong cùng transaction
  db().transaction(() => {
    db()
      .prepare(`UPDATE inventory_document_lines SET scanned_confirmed = 1, scanned_at = ${NOW}, scanned_by = ? WHERE id = ?`)
      .run(actor.id, lineId);
    logScan({
      contextType: 'picking',
      contextId: docId,
      lineId,
      rawCode: rawCombined,
      resolvedType: resGoods.type,
      resolvedId: resGoods.id,
      resultStatus: 'confirmed',
      message: `Xác nhận soạn ô ${line.bin_code} – ${line.item_code}${line.lot_no ? ` / lô ${line.lot_no}` : ''}`,
      actor,
      ip,
    });
  })();

  return getPickingList(docId, actor);
}

/**
 * B5: Tra cứu danh sách hàng trong ô thuộc phiếu kiểm kê khi quét `LOC:`.
 */
export function getStocktakeBinItems(stocktakeId, binScan, actor) {
  const st = db().prepare('SELECT * FROM stocktakes WHERE id = ?').get(stocktakeId);
  if (!st) throw notFound('Không tìm thấy phiếu kiểm kê.');
  assertWarehouseAccess(actor, st.warehouse_id);

  const resBin = resolveScan(binScan, actor);
  if (resBin.type !== 'bin') throw ruleViolation('QR_EXPECTED_BIN', `Mã "${binScan}" không phải mã ô vị trí (LOC:).`);
  if (resBin.warehouseId !== st.warehouse_id) {
    throw ruleViolation('BR-V1_INVALID_BIN', `Ô "${resBin.binCode}" không thuộc kho của phiếu kiểm kê.`);
  }

  const lines = db()
    .prepare(
      `SELECT l.id, l.item_id, l.lot_id, l.book_qty_milli, l.counted_qty_milli, l.is_unexpected,
              l.reason, l.resolution, i.code AS item_code, i.name AS item_name, u.code AS unit_code,
              lt.lot_no, lt.exp_date
       FROM stocktake_lines l
       JOIN items i ON i.id = l.item_id
       JOIN units u ON u.id = i.base_unit_id
       LEFT JOIN lots lt ON lt.id = l.lot_id
       WHERE l.stocktake_id = ? AND l.bin_id = ?
       ORDER BY i.code, lt.lot_no`,
    )
    .all(stocktakeId, resBin.id)
    .map((r) => ({
      lineId: r.id,
      itemId: r.item_id,
      itemCode: r.item_code,
      itemName: r.item_name,
      unitCode: r.unit_code,
      lotId: r.lot_id ?? null,
      lotNo: r.lot_no ?? null,
      expDate: r.exp_date ?? null,
      countedQty: r.counted_qty_milli !== null && r.counted_qty_milli !== undefined ? fromMilli(r.counted_qty_milli) : null,
      isUnexpected: !!r.is_unexpected,
      reason: r.reason ?? '',
      resolution: r.resolution ?? '',
    }));

  return {
    stocktakeId: st.id,
    docNo: st.doc_no,
    bin: { id: resBin.id, code: resBin.binCode, warehouseId: resBin.warehouseId },
    lines,
  };
}

/**
 * B5: Kiểm kê bằng QR (`LOC:` → `LOT:`/`ITM:` → nhập SL đếm).
 * Nếu hàng không có trong danh sách chụp tồn → tự thêm dòng "phát sinh khi đếm" (`book_qty_milli = 0`, `is_unexpected = 1`).
 */
export function scanStocktakeCount(stocktakeId, { binScan, itemOrLotScan, countedQty, reason = '', resolution = '' }, actor, ip) {
  if (!hasPermission(actor, 'STOCKTAKE', 'update') && !hasPermission(actor, 'STOCKTAKE', 'create')) {
    throw forbidden('Bạn không có quyền nhập số đếm kiểm kê.');
  }
  const st = db().prepare('SELECT * FROM stocktakes WHERE id = ?').get(stocktakeId);
  if (!st) throw notFound('Không tìm thấy phiếu kiểm kê.');
  assertWarehouseAccess(actor, st.warehouse_id);
  if (st.status !== 'counting') {
    throw ruleViolation('INVALID_STOCKTAKE_STATUS', 'Chỉ nhập số đếm bằng QR khi phiếu kiểm kê đang ở trạng thái Đang kiểm kê.');
  }

  const resBin = resolveScan(binScan, actor);
  if (resBin.type !== 'bin') throw ruleViolation('QR_EXPECTED_BIN', `Mã "${binScan}" không phải mã ô (LOC:).`);
  if (resBin.warehouseId !== st.warehouse_id) {
    throw ruleViolation('BR-V1_INVALID_BIN', `Ô "${resBin.binCode}" không thuộc kho của phiếu kiểm kê.`);
  }

  const resGoods = resolveScan(itemOrLotScan, actor);
  let itemId;
  let lotId = null;
  if (resGoods.type === 'lot') {
    itemId = resGoods.itemId;
    lotId = resGoods.id;
  } else if (resGoods.type === 'item') {
    itemId = resGoods.id;
  } else {
    throw ruleViolation('QR_EXPECTED_ITEM_OR_LOT', `Mã "${itemOrLotScan}" không phải mã mặt hàng (ITM:) hoặc lô (LOT:).`);
  }

  const item = db().prepare('SELECT id, code, name, group_id, lot_tracked, costing_by_warehouse, planned_cost FROM items WHERE id = ?').get(itemId);
  if (!item) throw notFound('Không tìm thấy mặt hàng.');
  if (item.lot_tracked && !lotId) {
    throw ruleViolation('BR-L1_LOT_REQUIRED', `Mặt hàng "${item.code}" quản lý theo lô, cần quét mã lô (LOT:).`);
  }
  const binRow = db().prepare('SELECT id, code, warehouse_id, zone_id FROM bins WHERE id = ?').get(resBin.id);
  if (!binRow || !isEntryInStocktakeScope(st, binRow, item)) {
    throw ruleViolation('OUT_OF_STOCKTAKE_SCOPE', `Ô "${resBin.binCode}" hoặc mặt hàng "${item.code}" nằm ngoài phạm vi phiếu kiểm kê "${st.doc_no}".`);
  }

  const countedMilli = toMilli(countedQty);
  let lineResult;

  db().transaction(() => {
    const existing = db()
      .prepare('SELECT * FROM stocktake_lines WHERE stocktake_id = ? AND bin_id = ? AND item_id = ? AND lot_id IS ?')
      .get(stocktakeId, resBin.id, item.id, lotId);

    if (existing) {
      const diffMilli = countedMilli - existing.book_qty_milli;
      const diffVal = Math.round(fromMilli(diffMilli) * (existing.unit_cost ?? 0));
      db()
        .prepare(
          `UPDATE stocktake_lines
           SET counted_qty_milli = ?, diff_qty_milli = ?, diff_value = ?,
               reason = CASE WHEN ? <> '' THEN ? ELSE reason END,
               resolution = CASE WHEN ? <> '' THEN ? ELSE resolution END
           WHERE id = ?`,
        )
        .run(countedMilli, diffMilli, diffVal, reason, reason, resolution, resolution, existing.id);
      lineResult = { lineId: existing.id, isUnexpected: !!existing.is_unexpected, bookQty: fromMilli(existing.book_qty_milli), countedQty, diffQty: fromMilli(diffMilli) };
    } else {
      // B5: Hàng không có trong danh sách chụp tồn → thêm dòng "phát sinh khi đếm" (SL sổ sách = 0)
      const unitCost = provisionalBaseCost(item.id, st.warehouse_id, st.posting_date, !!item.costing_by_warehouse, item.planned_cost);
      const diffMilli = countedMilli;
      const diffVal = Math.round(fromMilli(diffMilli) * unitCost);
      const newLineId = Number(
        db()
          .prepare(
            `INSERT INTO stocktake_lines
              (stocktake_id, bin_id, item_id, lot_id, book_qty_milli, counted_qty_milli, diff_qty_milli,
               unit_cost, diff_value, reason, resolution, is_unexpected)
             VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, 1)`,
          )
          .run(stocktakeId, resBin.id, item.id, lotId, countedMilli, diffMilli, unitCost, diffVal, reason || 'Phát sinh khi đếm QR', resolution || 'Điều chỉnh tăng tồn').lastInsertRowid,
      );
      lineResult = { lineId: newLineId, isUnexpected: true, bookQty: 0, countedQty, diffQty: countedQty };
    }

    logScan({
      contextType: 'stocktake',
      contextId: stocktakeId,
      lineId: lineResult.lineId,
      rawCode: `${binScan} + ${itemOrLotScan} = ${countedQty}`,
      resolvedType: resGoods.type,
      resolvedId: resGoods.id,
      resultStatus: 'confirmed',
      message: lineResult.isUnexpected
        ? `Phát sinh khi đếm tại ô ${resBin.binCode}: ${item.code} = ${countedQty}`
        : `Cập nhật số đếm ô ${resBin.binCode}: ${item.code} = ${countedQty}`,
      actor,
      ip,
    });
    writeAudit({
      userId: actor.id,
      action: 'STOCKTAKE_QR_COUNT',
      entity: 'stocktakes',
      entityId: stocktakeId,
      after: { binCode: resBin.binCode, itemCode: item.code, lotId, countedQty, isUnexpected: lineResult.isUnexpected },
      ip,
    });
  })();

  return lineResult;
}

/**
 * B6: Chuyển vị trí nhanh trong kho bằng QR (LOC đi → LOT/ITM → LOC đến) → tạo phiếu NHÁP `CK relocate`.
 * Không tự gửi duyệt, không tự ghi sổ (tuân thủ quy tắc chung Phần B).
 */
export function createQuickRelocateFromQr({ fromBinScan, itemOrLotScan, toBinScan, qty, docDate, note = '' }, actor, ip) {
  if (!hasPermission(actor, 'INV_TRANSFER', 'create')) {
    throw forbidden('Bạn không có quyền lập phiếu chuyển kho / chuyển vị trí.');
  }
  const fromBin = resolveScan(fromBinScan, actor);
  if (fromBin.type !== 'bin') throw ruleViolation('QR_EXPECTED_BIN', `Mã nguồn "${fromBinScan}" không phải mã ô (LOC:).`);
  const toBin = resolveScan(toBinScan, actor);
  if (toBin.type !== 'bin') throw ruleViolation('QR_EXPECTED_BIN', `Mã đích "${toBinScan}" không phải mã ô (LOC:).`);
  if (fromBin.warehouseId !== toBin.warehouseId) {
    throw ruleViolation('BR-V1_INVALID_BIN', 'Chuyển vị trí nhanh yêu cầu ô đi và ô đến trong cùng một kho.');
  }
  const goods = resolveScan(itemOrLotScan, actor);
  let itemId;
  let lotId = null;
  if (goods.type === 'lot') {
    itemId = goods.itemId;
    lotId = goods.id;
  } else if (goods.type === 'item') {
    itemId = goods.id;
  } else {
    throw ruleViolation('QR_EXPECTED_ITEM_OR_LOT', `Mã "${itemOrLotScan}" không phải mã mặt hàng (ITM:) hoặc lô (LOT:).`);
  }
  const item = db().prepare('SELECT id, code, base_unit_id, lot_tracked FROM items WHERE id = ?').get(itemId);
  if (!item) throw notFound('Không tìm thấy mặt hàng.');
  if (item.lot_tracked && !lotId) {
    throw ruleViolation('BR-L1_LOT_REQUIRED', `Mặt hàng "${item.code}" quản lý theo lô, cần quét mã lô (LOT:).`);
  }

  const effectiveDate = docDate || todayStr();
  const doc = createDocument(
    {
      docType: 'CK',
      docDate: effectiveDate,
      postingDate: effectiveDate,
      reason: 'relocate',
      warehouseId: fromBin.warehouseId,
      destWarehouseId: null,
      partnerId: null,
      contactPartnerId: null,
      contactName: '',
      attachedDocCount: 0,
      externalDocNo: '',
      externalDocDate: null,
      adjustedDocumentId: null,
      sourceType: null,
      sourceId: null,
      inspectionResult: '',
      note: note || `Chuyển vị trí bằng QR: ${fromBin.binCode} → ${toBin.binCode}`,
      lines: [
        {
          itemId: item.id,
          lineRole: null,
          unitId: item.base_unit_id,
          qty,
          lotId,
          newLot: null,
          binId: fromBin.id,
          destBinId: toBin.id,
          keepManualCost: false,
          sourceLineId: null,
          overBomReason: '',
          note: '',
        },
      ],
    },
    actor,
    ip,
  );

  logScan({
    contextType: 'relocate',
    contextId: doc.id,
    rawCode: `${fromBinScan} -> ${itemOrLotScan} -> ${toBinScan} (${qty})`,
    resolvedType: goods.type,
    resolvedId: goods.id,
    resultStatus: 'confirmed',
    message: `Tạo nháp phiếu chuyển vị trí ${doc.docNo}`,
    actor,
    ip,
  });

  return doc;
}

/** Danh sách vết quét QR theo ngữ cảnh (chỉ đọc). */
export function listQrScanLogs({ contextType, contextId }, actor) {
  const where = [];
  const params = [];
  if (contextType) {
    where.push('l.context_type = ?');
    params.push(contextType);
  }
  if (contextId) {
    where.push('l.context_id = ?');
    params.push(contextId);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  return db()
    .prepare(
      `SELECT l.*, u.full_name AS scanned_by_name
       FROM qr_scan_logs l JOIN users u ON u.id = l.scanned_by
       ${w}
       ORDER BY l.id DESC LIMIT 200`,
    )
    .all(...params)
    .map((r) => ({
      id: r.id,
      contextType: r.context_type,
      contextId: r.context_id,
      lineId: r.line_id,
      rawCode: r.raw_code,
      resolvedType: r.resolved_type,
      resolvedId: r.resolved_id,
      resultStatus: r.result_status,
      message: r.message,
      scannedBy: r.scanned_by,
      scannedByName: r.scanned_by_name,
      scannedAt: r.scanned_at,
    }));
}
