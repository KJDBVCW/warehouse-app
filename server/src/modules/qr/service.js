import { createRequire } from 'node:module';
import QRCode from 'qrcode';
import PDFDocument from 'pdfkit';
import { getDb } from '../../db/connection.js';
import { badRequest, forbidden, notFound } from '../../core/errors/index.js';
import { writeAudit } from '../../core/audit.js';
import { fromMilli } from '../../core/qty.js';
import { hasPermission, isAdmin } from '../../core/permissions/index.js';
import { allowedWarehouseIds, canUseWarehouse } from '../../core/warehouseScope.js';

const require = createRequire(import.meta.url);
const FONT = require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf');
const FONT_BOLD = require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf');

const db = () => getDb();
const MM = 72 / 25.4;

const INV_DOC_FN = {
  NK: 'INV_RECEIPT',
  XK: 'INV_ISSUE',
  CK: 'INV_TRANSFER',
  LR: 'INV_ASSEMBLY',
  DK: 'OPENING_BALANCE',
};

const DOC_LABELS = {
  NK: 'Phiếu nhập kho',
  XK: 'Phiếu xuất kho',
  CK: 'Phiếu chuyển kho',
  LR: 'Phiếu lắp ráp / tháo dỡ',
  DK: 'Số dư ban đầu',
  DMH: 'Đơn mua hàng',
  DBH: 'Đơn bán hàng',
  LSX: 'Lệnh sản xuất',
  KK: 'Phiếu kiểm kê',
};

function todayYmd() {
  return new Date().toISOString().slice(0, 10);
}

/** Ghi nhật ký mọi lượt quét QR vào bảng qr_scan_logs. */
function logQrScan({
  contextType = 'lookup',
  contextId = null,
  lineId = null,
  rawCode,
  resolvedType = null,
  resolvedId = null,
  resultStatus,
  message = '',
  source = 'manual',
  userId,
  ip = '',
}) {
  const res = db()
    .prepare(
      `INSERT INTO qr_scan_logs
         (context_type, context_id, line_id, raw_code, resolved_type, resolved_id, result_status, message, source, scanned_by, ip)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      contextType,
      contextId ?? null,
      lineId ?? null,
      String(rawCode ?? '').slice(0, 300),
      resolvedType,
      resolvedId,
      resultStatus,
      String(message ?? '').slice(0, 500),
      source,
      userId,
      ip ?? '',
    );
  return Number(res.lastInsertRowid);
}

function stockSummaryForItem(itemId, actor) {
  const allowed = allowedWarehouseIds(actor);
  if (allowed !== null && allowed.length === 0) return { totalQty: 0, byWarehouse: [] };
  const whereWh = allowed === null ? '' : `AND sb.warehouse_id IN (${allowed.map(() => '?').join(',')})`;
  const rows = db()
    .prepare(
      `SELECT sb.warehouse_id, w.code AS warehouse_code, w.name AS warehouse_name, SUM(sb.qty_milli) AS qty_milli
       FROM stock_balances sb
       JOIN warehouses w ON w.id = sb.warehouse_id
       WHERE sb.item_id = ? AND sb.qty_milli > 0 ${whereWh}
       GROUP BY sb.warehouse_id
       ORDER BY w.code ASC`,
    )
    .all(itemId, ...(allowed ?? []));
  const totalMilli = rows.reduce((s, r) => s + Number(r.qty_milli || 0), 0);
  return {
    totalQty: fromMilli(totalMilli),
    byWarehouse: rows.map((r) => ({
      warehouseId: r.warehouse_id,
      warehouseCode: r.warehouse_code,
      warehouseName: r.warehouse_name,
      qty: fromMilli(r.qty_milli),
    })),
  };
}

function stockRowsForBin(binId) {
  return db()
    .prepare(
      `SELECT sb.item_id, i.code AS item_code, i.name AS item_name, u.code AS unit_code,
              sb.lot_id, lt.lot_no, lt.exp_date, lt.status AS lot_status, sb.qty_milli
       FROM stock_balances sb
       JOIN items i ON i.id = sb.item_id
       JOIN units u ON u.id = i.base_unit_id
       LEFT JOIN lots lt ON lt.id = sb.lot_id
       WHERE sb.bin_id = ? AND sb.qty_milli > 0
       ORDER BY i.code ASC, COALESCE(lt.exp_date, '9999-12-31') ASC`,
    )
    .all(binId)
    .map((r) => ({
      itemId: r.item_id,
      itemCode: r.item_code,
      itemName: r.item_name,
      unitCode: r.unit_code,
      lotId: r.lot_id ?? null,
      lotNo: r.lot_no ?? null,
      expDate: r.exp_date ?? null,
      lotStatus: r.lot_status ?? null,
      qty: fromMilli(r.qty_milli),
    }));
}

function latestDocumentForBin(binId) {
  const row = db()
    .prepare(
      `SELECT d.id, d.doc_type, d.doc_no, d.posting_date, d.status, d.reason
       FROM stock_ledger sl
       JOIN inventory_documents d ON d.id = sl.document_id
       WHERE sl.bin_id = ?
       ORDER BY sl.posting_date DESC, sl.id DESC
       LIMIT 1`,
    )
    .get(binId);
  if (!row) return null;
  return {
    docKind: row.doc_type,
    docId: row.id,
    docNo: row.doc_no,
    postingDate: row.posting_date,
    status: row.status,
    reason: row.reason,
  };
}

function resolveBinByCodes(whCode, binCode, actor) {
  const row = db()
    .prepare(
      `SELECT b.id, b.code, b.status, b.bin_type, b.capacity_milli, b.capacity_unit,
              b.allow_mixed_items, b.allow_mixed_lots,
              b.warehouse_id, b.zone_id, b.rack_id, b.level_no, b.bay_no,
              w.code AS warehouse_code, w.name AS warehouse_name,
              z.code AS zone_code, z.name AS zone_name, z.type AS zone_type,
              rk.code AS rack_code
       FROM bins b
       JOIN warehouses w ON w.id = b.warehouse_id
       JOIN zones z ON z.id = b.zone_id
       LEFT JOIN racks rk ON rk.id = b.rack_id
       WHERE UPPER(w.code) = UPPER(?) AND UPPER(b.code) = UPPER(?)`,
    )
    .get(whCode, binCode);
  if (!row) return { found: false };
  if (!canUseWarehouse(actor, row.warehouse_id)) {
    return {
      found: true,
      forbidden: true,
      resolvedType: 'bin',
      resolvedId: row.id,
      message: 'Bạn không có quyền truy cập kho chứa ô vị trí này (BR17).',
    };
  }
  const stock = stockRowsForBin(row.id);
  const latestDocument = latestDocumentForBin(row.id);
  const warnings = [];
  if (row.status === 'locked') warnings.push('Ô đang bị khóa.');
  if (row.status === 'inactive') warnings.push('Ô đã ngừng theo dõi.');
  return {
    found: true,
    type: 'bin',
    id: row.id,
    normalizedCode: `LOC:${row.warehouse_code}/${row.code}`,
    title: `Ô ${row.code}`,
    subtitle: `Kho ${row.warehouse_code} – ${row.warehouse_name} · Khu ${row.zone_code}${row.rack_code ? ` · Kệ ${row.rack_code}` : ''}`,
    warehouseId: row.warehouse_id,
    warehouseCode: row.warehouse_code,
    route: `/catalog/layout?warehouseId=${row.warehouse_id}&binId=${row.id}${row.rack_id ? `&rackId=${row.rack_id}` : ''}`,
    warnings,
    detail: {
      binId: row.id,
      binCode: row.code,
      binType: row.bin_type,
      status: row.status,
      capacity: row.capacity_milli ? { qty: fromMilli(row.capacity_milli), unit: row.capacity_unit } : null,
      allowMixedItems: !!row.allow_mixed_items,
      allowMixedLots: !!row.allow_mixed_lots,
      warehouseId: row.warehouse_id,
      warehouseCode: row.warehouse_code,
      warehouseName: row.warehouse_name,
      zoneId: row.zone_id,
      zoneCode: row.zone_code,
      zoneName: row.zone_name,
      zoneType: row.zone_type,
      rackId: row.rack_id ?? null,
      rackCode: row.rack_code ?? null,
      levelNo: row.level_no ?? null,
      bayNo: row.bay_no ?? null,
      latestDocument,
      stock,
    },
  };
}

function resolveRackByCodes(whCode, rackCode, actor) {
  const row = db()
    .prepare(
      `SELECT r.id, r.code, r.status, r.warehouse_id, r.zone_id, r.levels, r.bays_per_level,
              w.code AS warehouse_code, w.name AS warehouse_name,
              z.code AS zone_code, z.name AS zone_name
       FROM racks r
       JOIN warehouses w ON w.id = r.warehouse_id
       JOIN zones z ON z.id = r.zone_id
       WHERE UPPER(w.code) = UPPER(?) AND UPPER(r.code) = UPPER(?)`,
    )
    .get(whCode, rackCode);
  if (!row) return { found: false };
  if (!canUseWarehouse(actor, row.warehouse_id)) {
    return {
      found: true,
      forbidden: true,
      resolvedType: 'rack',
      resolvedId: row.id,
      message: 'Bạn không có quyền truy cập kho chứa kệ này (BR17).',
    };
  }
  const binCount = db().prepare("SELECT COUNT(*) FROM bins WHERE rack_id = ? AND status != 'inactive'").pluck().get(row.id);
  const warnings = row.status === 'inactive' ? ['Kệ đã ngừng theo dõi.'] : [];
  return {
    found: true,
    type: 'rack',
    id: row.id,
    normalizedCode: `RCK:${row.warehouse_code}/${row.code}`,
    title: `Kệ ${row.code}`,
    subtitle: `Kho ${row.warehouse_code} – ${row.warehouse_name} · Khu ${row.zone_code} (${row.levels} tầng × ${row.bays_per_level} ngăn)`,
    warehouseId: row.warehouse_id,
    warehouseCode: row.warehouse_code,
    route: `/catalog/layout?warehouseId=${row.warehouse_id}&rackId=${row.id}`,
    warnings,
    detail: {
      rackId: row.id,
      rackCode: row.code,
      status: row.status,
      warehouseId: row.warehouse_id,
      warehouseCode: row.warehouse_code,
      warehouseName: row.warehouse_name,
      zoneId: row.zone_id,
      zoneCode: row.zone_code,
      zoneName: row.zone_name,
      levels: row.levels,
      baysPerLevel: row.bays_per_level,
      binCount,
    },
  };
}

function resolveItemByCode(itemCode, actor) {
  const row = db()
    .prepare(
      `SELECT i.id, i.code, i.name, i.item_type, i.base_unit_id, i.lot_tracked, i.incoming_quality,
              i.status, i.default_warehouse_id,
              u.code AS base_unit_code, u.name AS base_unit_name, g.name AS group_name
       FROM items i
       JOIN units u ON u.id = i.base_unit_id
       LEFT JOIN item_groups g ON g.id = i.group_id
       WHERE UPPER(i.code) = UPPER(?)`,
    )
    .get(itemCode);
  if (!row) return { found: false };
  const stock = stockSummaryForItem(row.id, actor);
  const warnings = row.status === 'inactive' ? ['Mặt hàng đã ngừng theo dõi.'] : [];
  return {
    found: true,
    type: 'item',
    id: row.id,
    normalizedCode: `ITM:${row.code}`,
    title: `${row.code} – ${row.name}`,
    subtitle: `ĐVT chính: ${row.base_unit_code}${row.group_name ? ` · Nhóm: ${row.group_name}` : ''} · Tồn khả dụng (trong kho được cấp): ${stock.totalQty} ${row.base_unit_code}`,
    warehouseId: row.default_warehouse_id ?? null,
    warehouseCode: null,
    route: `/catalog/items`,
    warnings,
    detail: {
      itemId: row.id,
      itemCode: row.code,
      itemName: row.name,
      itemType: row.item_type,
      baseUnitId: row.base_unit_id,
      baseUnitCode: row.base_unit_code,
      groupName: row.group_name ?? null,
      lotTracked: !!row.lot_tracked,
      incomingQuality: !!row.incoming_quality,
      status: row.status,
      totalQty: stock.totalQty,
      byWarehouse: stock.byWarehouse,
    },
  };
}

function resolveLotByCodes(itemCode, lotNo, actor) {
  const row = db()
    .prepare(
      `SELECT lt.id, lt.item_id, lt.lot_no, lt.mfg_date, lt.exp_date, lt.status,
              i.code AS item_code, i.name AS item_name, i.base_unit_id, i.lot_tracked, i.incoming_quality,
              u.code AS base_unit_code
       FROM lots lt
       JOIN items i ON i.id = lt.item_id
       JOIN units u ON u.id = i.base_unit_id
       WHERE UPPER(i.code) = UPPER(?) AND UPPER(lt.lot_no) = UPPER(?)`,
    )
    .get(itemCode, lotNo);
  if (!row) return { found: false };
  const allowed = allowedWarehouseIds(actor);
  const whereWh = allowed === null ? '' : allowed.length ? `AND sb.warehouse_id IN (${allowed.map(() => '?').join(',')})` : 'AND 1 = 0';
  const bins = db()
    .prepare(
      `SELECT sb.warehouse_id, w.code AS warehouse_code, sb.bin_id, b.code AS bin_code, sb.qty_milli
       FROM stock_balances sb
       JOIN warehouses w ON w.id = sb.warehouse_id
       JOIN bins b ON b.id = sb.bin_id
       WHERE sb.lot_id = ? AND sb.qty_milli > 0 ${whereWh}
       ORDER BY w.code ASC, b.code ASC`,
    )
    .all(row.id, ...(allowed && allowed.length ? allowed : []))
    .map((b) => ({
      warehouseId: b.warehouse_id,
      warehouseCode: b.warehouse_code,
      binId: b.bin_id,
      binCode: b.bin_code,
      qty: fromMilli(b.qty_milli),
    }));
  const qcRow = db()
    .prepare(
      `SELECT q.status, q.evidence_ref, q.result_note, q.inspected_at, q.document_id, d.doc_no AS receipt_doc_no
       FROM incoming_quality_checks q
       LEFT JOIN inventory_documents d ON d.id = q.document_id
       WHERE q.lot_id = ?`,
    )
    .get(row.id);
  const totalQty = Number(bins.reduce((s, b) => s + b.qty, 0).toFixed(3));
  const today = todayYmd();
  const isExpired = row.status === 'expired' || !!(row.exp_date && row.exp_date < today);
  const warnings = [];
  if (isExpired) warnings.push('Lô hàng đã hết hạn sử dụng (BR-L2).');
  if (row.status === 'quarantine') warnings.push('Lô hàng đang ở trạng thái cách ly / chờ kiểm tra.');
  if (row.status === 'locked') warnings.push('Lô hàng đang bị khóa.');
  return {
    found: true,
    type: 'lot',
    id: row.id,
    normalizedCode: `LOT:${row.item_code}/${row.lot_no}`,
    title: `Lô ${row.lot_no} (${row.item_code})`,
    subtitle: `${row.item_name} · HSD: ${row.exp_date || 'Không có'} · Tồn trong quyền kho: ${totalQty} ${row.base_unit_code}`,
    warehouseId: bins[0]?.warehouseId ?? null,
    warehouseCode: bins[0]?.warehouseCode ?? null,
    route: `/catalog/lots`,
    warnings,
    detail: {
      lotId: row.id,
      lotNo: row.lot_no,
      itemId: row.item_id,
      itemCode: row.item_code,
      itemName: row.item_name,
      baseUnitId: row.base_unit_id,
      baseUnitCode: row.base_unit_code,
      lotTracked: !!row.lot_tracked,
      incomingQuality: !!row.incoming_quality,
      mfgDate: row.mfg_date ?? null,
      expDate: row.exp_date ?? null,
      status: row.status,
      isExpired,
      qc: qcRow
        ? {
            status: qcRow.status,
            evidenceRef: qcRow.evidence_ref ?? null,
            resultNote: qcRow.result_note ?? null,
            inspectedAt: qcRow.inspected_at ?? null,
            receiptDocId: qcRow.document_id ?? null,
            receiptDocNo: qcRow.receipt_doc_no ?? null,
          }
        : null,
      totalQty,
      bins,
    },
  };
}

function resolveSourceDocument(sourceType, sourceId) {
  if (!sourceType || !sourceId) return null;
  if (sourceType === 'DMH') {
    const r = db().prepare('SELECT id, doc_no, status FROM purchase_orders WHERE id = ?').get(sourceId);
    return r ? { docKind: 'DMH', docId: r.id, docNo: r.doc_no, status: r.status } : null;
  }
  if (sourceType === 'DBH') {
    const r = db().prepare('SELECT id, doc_no, status FROM sales_orders WHERE id = ?').get(sourceId);
    return r ? { docKind: 'DBH', docId: r.id, docNo: r.doc_no, status: r.status } : null;
  }
  if (sourceType === 'LSX') {
    const r = db().prepare('SELECT id, doc_no, status FROM production_orders WHERE id = ?').get(sourceId);
    return r ? { docKind: 'LSX', docId: r.id, docNo: r.doc_no, status: r.status } : null;
  }
  if (sourceType === 'KK') {
    const r = db().prepare('SELECT id, doc_no, status FROM stocktakes WHERE id = ?').get(sourceId);
    return r ? { docKind: 'KK', docId: r.id, docNo: r.doc_no, status: r.status } : null;
  }
  if (['NK', 'XK', 'CK', 'LR', 'DK'].includes(sourceType)) {
    const r = db().prepare('SELECT id, doc_type, doc_no, status FROM inventory_documents WHERE id = ?').get(sourceId);
    return r ? { docKind: r.doc_type, docId: r.id, docNo: r.doc_no, status: r.status } : null;
  }
  return null;
}

function resolveDocumentByNo(docNo, actor) {
  // 1. Chứng từ kho chung: NK, XK, CK, LR, DK
  const inv = db()
    .prepare(
      `SELECT d.id, d.doc_type, d.doc_no, d.doc_date, d.posting_date, d.reason, d.status,
              d.source_type, d.source_id,
              d.warehouse_id, d.dest_warehouse_id, w.code AS warehouse_code, dw.code AS dest_warehouse_code
       FROM inventory_documents d
       JOIN warehouses w ON w.id = d.warehouse_id
       LEFT JOIN warehouses dw ON dw.id = d.dest_warehouse_id
       WHERE UPPER(d.doc_no) = UPPER(?)`,
    )
    .get(docNo);
  if (inv) {
    const fn = INV_DOC_FN[inv.doc_type] ?? 'INV_RECEIPT';
    if (!hasPermission(actor, fn, 'view')) {
      return {
        found: true,
        forbidden: true,
        resolvedType: 'document',
        resolvedId: inv.id,
        message: 'Bạn không có quyền xem loại chứng từ này.',
      };
    }
    const okWh =
      canUseWarehouse(actor, inv.warehouse_id) ||
      (inv.dest_warehouse_id != null && canUseWarehouse(actor, inv.dest_warehouse_id));
    if (!okWh) {
      return {
        found: true,
        forbidden: true,
        resolvedType: 'document',
        resolvedId: inv.id,
        message: 'Bạn không có quyền truy cập kho của chứng từ này (BR17).',
      };
    }
    const sourceDocument = resolveSourceDocument(inv.source_type, inv.source_id);
    return {
      found: true,
      type: 'document',
      id: inv.id,
      normalizedCode: `DOC:${inv.doc_no}`,
      title: `${DOC_LABELS[inv.doc_type] ?? inv.doc_type} ${inv.doc_no}`,
      subtitle: `Kho ${inv.warehouse_code}${inv.dest_warehouse_code ? ` → ${inv.dest_warehouse_code}` : ''} · Ngày ${inv.posting_date} · Trạng thái: ${inv.status}`,
      warehouseId: inv.warehouse_id,
      warehouseCode: inv.warehouse_code,
      route: null,
      warnings: inv.status === 'cancelled' ? ['Chứng từ đã hủy.'] : [],
      detail: {
        docKind: inv.doc_type,
        docId: inv.id,
        docNo: inv.doc_no,
        docDate: inv.doc_date,
        postingDate: inv.posting_date,
        reason: inv.reason,
        status: inv.status,
        warehouseId: inv.warehouse_id,
        warehouseCode: inv.warehouse_code,
        destWarehouseId: inv.dest_warehouse_id ?? null,
        destWarehouseCode: inv.dest_warehouse_code ?? null,
        sourceDocument,
      },
    };
  }

  // 2. Đơn mua hàng (DMH)
  const po = db()
    .prepare(
      `SELECT p.id, p.doc_no, p.doc_date, p.posting_date, p.status, p.receipt_status, pr.name AS supplier_name
       FROM purchase_orders p JOIN partners pr ON pr.id = p.supplier_id
       WHERE UPPER(p.doc_no) = UPPER(?)`,
    )
    .get(docNo);
  if (po) {
    if (!hasPermission(actor, 'PURCHASE_ORDER', 'view')) {
      return { found: true, forbidden: true, resolvedType: 'document', resolvedId: po.id, message: 'Bạn không có quyền xem đơn mua hàng.' };
    }
    return {
      found: true,
      type: 'document',
      id: po.id,
      normalizedCode: `DOC:${po.doc_no}`,
      title: `Đơn mua hàng ${po.doc_no}`,
      subtitle: `NCC: ${po.supplier_name} · Ngày ${po.doc_date} · ${po.status}`,
      warehouseId: null,
      warehouseCode: null,
      route: '/purchasing',
      warnings: po.status === 'cancelled' ? ['Đơn mua đã hủy.'] : [],
      detail: { docKind: 'DMH', docId: po.id, docNo: po.doc_no, docDate: po.doc_date, status: po.status, receiptStatus: po.receipt_status },
    };
  }

  // 3. Đơn bán hàng (DBH)
  const so = db()
    .prepare(
      `SELECT s.id, s.doc_no, s.doc_date, s.posting_date, s.status, s.delivery_status, pr.name AS customer_name
       FROM sales_orders s JOIN partners pr ON pr.id = s.customer_id
       WHERE UPPER(s.doc_no) = UPPER(?)`,
    )
    .get(docNo);
  if (so) {
    if (!hasPermission(actor, 'SALES_ORDER', 'view')) {
      return { found: true, forbidden: true, resolvedType: 'document', resolvedId: so.id, message: 'Bạn không có quyền xem đơn bán hàng.' };
    }
    return {
      found: true,
      type: 'document',
      id: so.id,
      normalizedCode: `DOC:${so.doc_no}`,
      title: `Đơn bán hàng ${so.doc_no}`,
      subtitle: `KH: ${so.customer_name} · Ngày ${so.doc_date} · ${so.status}`,
      warehouseId: null,
      warehouseCode: null,
      route: '/sales',
      warnings: so.status === 'cancelled' ? ['Đơn bán đã hủy.'] : [],
      detail: { docKind: 'DBH', docId: so.id, docNo: so.doc_no, docDate: so.doc_date, status: so.status, deliveryStatus: so.delivery_status },
    };
  }

  // 4. Lệnh sản xuất (LSX)
  const prod = db()
    .prepare(
      `SELECT p.id, p.doc_no, p.doc_date, p.posting_date, p.status,
              p.material_warehouse_id, p.finished_warehouse_id,
              mw.code AS material_warehouse_code, fw.code AS finished_warehouse_code,
              i.code AS item_code, i.name AS item_name
       FROM production_orders p
       JOIN warehouses mw ON mw.id = p.material_warehouse_id
       JOIN warehouses fw ON fw.id = p.finished_warehouse_id
       JOIN items i ON i.id = p.item_id
       WHERE UPPER(p.doc_no) = UPPER(?)`,
    )
    .get(docNo);
  if (prod) {
    if (!hasPermission(actor, 'PRODUCTION_ORDER', 'view')) {
      return { found: true, forbidden: true, resolvedType: 'document', resolvedId: prod.id, message: 'Bạn không có quyền xem lệnh sản xuất.' };
    }
    if (!canUseWarehouse(actor, prod.material_warehouse_id) && !canUseWarehouse(actor, prod.finished_warehouse_id)) {
      return { found: true, forbidden: true, resolvedType: 'document', resolvedId: prod.id, message: 'Bạn không có quyền truy cập kho của lệnh sản xuất này (BR17).' };
    }
    return {
      found: true,
      type: 'document',
      id: prod.id,
      normalizedCode: `DOC:${prod.doc_no}`,
      title: `Lệnh sản xuất ${prod.doc_no}`,
      subtitle: `${prod.item_code} – ${prod.item_name} · Kho NVL ${prod.material_warehouse_code} → TP ${prod.finished_warehouse_code}`,
      warehouseId: prod.finished_warehouse_id,
      warehouseCode: prod.finished_warehouse_code,
      route: '/warehouse/production',
      warnings: prod.status === 'cancelled' ? ['Lệnh sản xuất đã hủy.'] : [],
      detail: { docKind: 'LSX', docId: prod.id, docNo: prod.doc_no, docDate: prod.doc_date, status: prod.status },
    };
  }

  // 5. Phiếu kiểm kê (KK)
  const st = db()
    .prepare(
      `SELECT s.id, s.doc_no, s.doc_date, s.posting_date, s.status, s.warehouse_id, w.code AS warehouse_code
       FROM stocktakes s JOIN warehouses w ON w.id = s.warehouse_id
       WHERE UPPER(s.doc_no) = UPPER(?)`,
    )
    .get(docNo);
  if (st) {
    if (!hasPermission(actor, 'STOCKTAKE', 'view')) {
      return { found: true, forbidden: true, resolvedType: 'document', resolvedId: st.id, message: 'Bạn không có quyền xem phiếu kiểm kê.' };
    }
    if (!canUseWarehouse(actor, st.warehouse_id)) {
      return { found: true, forbidden: true, resolvedType: 'document', resolvedId: st.id, message: 'Bạn không có quyền truy cập kho của phiếu kiểm kê này (BR17).' };
    }
    return {
      found: true,
      type: 'document',
      id: st.id,
      normalizedCode: `DOC:${st.doc_no}`,
      title: `Phiếu kiểm kê ${st.doc_no}`,
      subtitle: `Kho ${st.warehouse_code} · Ngày chốt ${st.posting_date} · ${st.status}`,
      warehouseId: st.warehouse_id,
      warehouseCode: st.warehouse_code,
      route: '/warehouse/stocktake',
      warnings: st.status === 'cancelled' ? ['Phiếu kiểm kê đã hủy.'] : [],
      detail: { docKind: 'KK', docId: st.id, docNo: st.doc_no, docDate: st.doc_date, postingDate: st.posting_date, status: st.status },
    };
  }

  return { found: false };
}

function parseAndLookup(rawCode, actor) {
  const code = String(rawCode ?? '').trim();
  if (!code) return { found: false, empty: true };
  const idx = code.indexOf(':');
  if (idx > 0) {
    const prefix = code.slice(0, idx).toUpperCase();
    const body = code.slice(idx + 1).trim();
    if (prefix === 'LOC') {
      const slash = body.indexOf('/');
      if (slash <= 0 || slash === body.length - 1) return { found: false };
      return resolveBinByCodes(body.slice(0, slash).trim(), body.slice(slash + 1).trim(), actor);
    }
    if (prefix === 'RCK') {
      const slash = body.indexOf('/');
      if (slash <= 0 || slash === body.length - 1) return { found: false };
      return resolveRackByCodes(body.slice(0, slash).trim(), body.slice(slash + 1).trim(), actor);
    }
    if (prefix === 'ITM') {
      return resolveItemByCode(body, actor);
    }
    if (prefix === 'LOT') {
      const slash = body.indexOf('/');
      if (slash <= 0 || slash === body.length - 1) return { found: false };
      return resolveLotByCodes(body.slice(0, slash).trim(), body.slice(slash + 1).trim(), actor);
    }
    if (prefix === 'DOC') {
      return resolveDocumentByNo(body, actor);
    }
  }

  // Không có prefix: thử lần lượt Chứng từ → Mặt hàng → Ô duy nhất trong kho được phép
  const docRes = resolveDocumentByNo(code, actor);
  if (docRes.found) return docRes;
  const itemRes = resolveItemByCode(code, actor);
  if (itemRes.found) return itemRes;
  const binRows = db()
    .prepare(
      `SELECT b.id, b.warehouse_id, w.code AS warehouse_code, b.code
       FROM bins b JOIN warehouses w ON w.id = b.warehouse_id
       WHERE UPPER(b.code) = UPPER(?)`,
    )
    .all(code);
  if (binRows.length === 1) {
    return resolveBinByCodes(binRows[0].warehouse_code, binRows[0].code, actor);
  }
  return { found: false };
}

/**
 * GET /api/qr/resolve/:code
 * Giải mã mã QR, kiểm tra quyền chức năng & quyền kho (BR17) và ghi đầy đủ qr_scan_logs.
 */
export function resolveQrCode(rawCode, opts, actor, ip) {
  const code = String(rawCode ?? '').trim();
  const { source = 'manual', contextType = 'lookup', contextId = null, lineId = null } = opts ?? {};
  if (!code) {
    logQrScan({ contextType, contextId, lineId, rawCode: '', resultStatus: 'error', message: 'Mã QR trống.', source, userId: actor.id, ip });
    throw badRequest('Mã QR không được để trống.');
  }

  const found = parseAndLookup(code, actor);
  if (!found.found) {
    logQrScan({
      contextType,
      contextId,
      lineId,
      rawCode: code,
      resultStatus: 'error',
      message: `Không tìm thấy đối tượng khớp mã "${code}".`,
      source,
      userId: actor.id,
      ip,
    });
    throw notFound(`Không tìm thấy đối tượng khớp mã QR "${code}".`);
  }

  if (found.forbidden) {
    logQrScan({
      contextType,
      contextId,
      lineId,
      rawCode: code,
      resolvedType: found.resolvedType ?? null,
      resolvedId: found.resolvedId ?? null,
      resultStatus: 'error',
      message: found.message,
      source,
      userId: actor.id,
      ip,
    });
    throw forbidden(found.message);
  }

  const resultStatus = found.warnings?.length ? 'warning' : 'confirmed';
  const logId = logQrScan({
    contextType,
    contextId,
    lineId,
    rawCode: code,
    resolvedType: found.type,
    resolvedId: found.id,
    resultStatus,
    message: found.warnings?.length ? found.warnings.join(' ') : found.title,
    source,
    userId: actor.id,
    ip,
  });

  return {
    code,
    normalizedCode: found.normalizedCode,
    type: found.type,
    id: found.id,
    title: found.title,
    subtitle: found.subtitle,
    warehouseId: found.warehouseId,
    warehouseCode: found.warehouseCode,
    route: found.route,
    warnings: found.warnings ?? [],
    detail: found.detail,
    source,
    logId,
  };
}

/** Tra cứu thông tin để sinh mã QR chuẩn kèm kiểm tra quyền xem & quyền kho. */
function buildQrPayloadForEntity({ type, id, docKind }, actor) {
  if (type === 'bin') {
    const r = db()
      .prepare(
        `SELECT b.id, b.code, b.warehouse_id, w.code AS wcode, w.name AS wname, z.code AS zcode, rk.code AS rcode
         FROM bins b
         JOIN warehouses w ON w.id = b.warehouse_id
         JOIN zones z ON z.id = b.zone_id
         LEFT JOIN racks rk ON rk.id = b.rack_id
         WHERE b.id = ?`,
      )
      .get(id);
    if (!r) throw notFound('Không tìm thấy ô vị trí.');
    if (!canUseWarehouse(actor, r.warehouse_id)) throw forbidden('Bạn không có quyền tạo mã QR cho ô thuộc kho ngoài phạm vi (BR17).');
    return {
      qrText: `LOC:${r.wcode}/${r.code}`,
      tag: 'Ô VỊ TRÍ',
      heading: r.code,
      sub1: `Kho ${r.wcode} – ${r.wname}`,
      sub2: `Khu ${r.zcode}${r.rcode ? ` · Kệ ${r.rcode}` : ''}`,
      fileName: `QR-LOC-${r.wcode}-${r.code}.png`,
    };
  }
  if (type === 'rack') {
    const r = db()
      .prepare(
        `SELECT rk.id, rk.code, rk.warehouse_id, rk.levels, rk.bays_per_level, w.code AS wcode, w.name AS wname, z.code AS zcode
         FROM racks rk
         JOIN warehouses w ON w.id = rk.warehouse_id
         JOIN zones z ON z.id = rk.zone_id
         WHERE rk.id = ?`,
      )
      .get(id);
    if (!r) throw notFound('Không tìm thấy kệ.');
    if (!canUseWarehouse(actor, r.warehouse_id)) throw forbidden('Bạn không có quyền tạo mã QR cho kệ thuộc kho ngoài phạm vi (BR17).');
    return {
      qrText: `RCK:${r.wcode}/${r.code}`,
      tag: 'KỆ KHO',
      heading: r.code,
      sub1: `Kho ${r.wcode} – ${r.wname} · Khu ${r.zcode}`,
      sub2: `${r.levels} tầng × ${r.bays_per_level} ngăn`,
      fileName: `QR-RCK-${r.wcode}-${r.code}.png`,
    };
  }
  if (type === 'item') {
    const r = db()
      .prepare('SELECT i.id, i.code, i.name, u.code AS ucode FROM items i JOIN units u ON u.id = i.base_unit_id WHERE i.id = ?')
      .get(id);
    if (!r) throw notFound('Không tìm thấy mặt hàng.');
    return {
      qrText: `ITM:${r.code}`,
      tag: 'MẶT HÀNG',
      heading: r.code,
      sub1: r.name,
      sub2: `ĐVT chính: ${r.ucode}`,
      fileName: `QR-ITM-${r.code}.png`,
    };
  }
  if (type === 'lot') {
    const r = db()
      .prepare(
        `SELECT lt.id, lt.lot_no, lt.exp_date, i.code AS icode, i.name AS iname
         FROM lots lt JOIN items i ON i.id = lt.item_id
         WHERE lt.id = ?`,
      )
      .get(id);
    if (!r) throw notFound('Không tìm thấy lô hàng.');
    return {
      qrText: `LOT:${r.icode}/${r.lot_no}`,
      tag: 'LÔ HÀNG',
      heading: r.lot_no,
      sub1: `${r.icode} – ${r.iname}`,
      sub2: `HSD: ${r.exp_date || 'Không có'}`,
      fileName: `QR-LOT-${r.icode}-${r.lot_no}.png`,
    };
  }
  if (type === 'document') {
    if (!docKind || ['NK', 'XK', 'CK', 'LR', 'DK'].includes(docKind)) {
      const d = db()
        .prepare(
          `SELECT d.id, d.doc_type, d.doc_no, d.posting_date, d.warehouse_id, d.dest_warehouse_id, w.code AS wcode
           FROM inventory_documents d JOIN warehouses w ON w.id = d.warehouse_id
           WHERE d.id = ?`,
        )
        .get(id);
      if (!d) throw notFound('Không tìm thấy chứng từ kho.');
      const fn = INV_DOC_FN[d.doc_type] ?? 'INV_RECEIPT';
      if (!hasPermission(actor, fn, 'view')) throw forbidden('Bạn không có quyền tạo mã QR cho chứng từ này.');
      const okWh = canUseWarehouse(actor, d.warehouse_id) || (d.dest_warehouse_id != null && canUseWarehouse(actor, d.dest_warehouse_id));
      if (!okWh) throw forbidden('Bạn không có quyền truy cập kho của chứng từ này (BR17).');
      return {
        qrText: `DOC:${d.doc_no}`,
        tag: (DOC_LABELS[d.doc_type] ?? d.doc_type).toUpperCase(),
        heading: d.doc_no,
        sub1: `Kho ${d.wcode} · Ngày ${d.posting_date}`,
        sub2: `Quét để mở nhanh chứng từ`,
        fileName: `QR-DOC-${d.doc_no}.png`,
      };
    }
    if (docKind === 'DMH') {
      if (!hasPermission(actor, 'PURCHASE_ORDER', 'view')) throw forbidden('Không có quyền xem đơn mua hàng.');
      const d = db().prepare('SELECT id, doc_no, doc_date FROM purchase_orders WHERE id = ?').get(id);
      if (!d) throw notFound('Không tìm thấy đơn mua hàng.');
      return { qrText: `DOC:${d.doc_no}`, tag: 'ĐƠN MUA HÀNG', heading: d.doc_no, sub1: `Ngày ${d.doc_date}`, sub2: '', fileName: `QR-DOC-${d.doc_no}.png` };
    }
    if (docKind === 'DBH') {
      if (!hasPermission(actor, 'SALES_ORDER', 'view')) throw forbidden('Không có quyền xem đơn bán hàng.');
      const d = db().prepare('SELECT id, doc_no, doc_date FROM sales_orders WHERE id = ?').get(id);
      if (!d) throw notFound('Không tìm thấy đơn bán hàng.');
      return { qrText: `DOC:${d.doc_no}`, tag: 'ĐƠN BÁN HÀNG', heading: d.doc_no, sub1: `Ngày ${d.doc_date}`, sub2: '', fileName: `QR-DOC-${d.doc_no}.png` };
    }
    if (docKind === 'LSX') {
      if (!hasPermission(actor, 'PRODUCTION_ORDER', 'view')) throw forbidden('Không có quyền xem lệnh sản xuất.');
      const d = db().prepare('SELECT id, doc_no, doc_date, material_warehouse_id, finished_warehouse_id FROM production_orders WHERE id = ?').get(id);
      if (!d) throw notFound('Không tìm thấy lệnh sản xuất.');
      if (!canUseWarehouse(actor, d.material_warehouse_id) && !canUseWarehouse(actor, d.finished_warehouse_id)) {
        throw forbidden('Bạn không có quyền truy cập kho của lệnh sản xuất này (BR17).');
      }
      return { qrText: `DOC:${d.doc_no}`, tag: 'LỆNH SẢN XUẤT', heading: d.doc_no, sub1: `Ngày ${d.doc_date}`, sub2: '', fileName: `QR-DOC-${d.doc_no}.png` };
    }
    if (docKind === 'KK') {
      if (!hasPermission(actor, 'STOCKTAKE', 'view')) throw forbidden('Không có quyền xem phiếu kiểm kê.');
      const d = db().prepare('SELECT id, doc_no, posting_date, warehouse_id FROM stocktakes WHERE id = ?').get(id);
      if (!d) throw notFound('Không tìm thấy phiếu kiểm kê.');
      if (!canUseWarehouse(actor, d.warehouse_id)) throw forbidden('Bạn không có quyền truy cập kho của phiếu kiểm kê này (BR17).');
      return { qrText: `DOC:${d.doc_no}`, tag: 'PHIẾU KIỂM KÊ', heading: d.doc_no, sub1: `Ngày chốt ${d.posting_date}`, sub2: '', fileName: `QR-DOC-${d.doc_no}.png` };
    }
  }
  throw badRequest('Loại đối tượng tạo QR không hợp lệ.');
}

/** Sinh ảnh PNG QR rõ nét (420×420px, mức sửa lỗi M/Q) để tải về test trực tiếp hoặc hiển thị. */
export async function generateQrPng(input, actor, ip) {
  const payload = buildQrPayloadForEntity(input, actor);
  const buffer = await QRCode.toBuffer(payload.qrText, {
    type: 'png',
    errorCorrectionLevel: input.errorCorrectionLevel ?? 'M',
    width: 420,
    margin: 3,
    color: { dark: '#000000', light: '#FFFFFF' },
  });
  writeAudit({
    userId: actor.id,
    action: 'QR_GENERATE',
    entity: input.type,
    entityId: input.id,
    after: { format: 'png', qrText: payload.qrText },
    ip,
  });
  return { buffer, fileName: payload.fileName.replace(/[^A-Za-z0-9._-]/g, '_'), qrText: payload.qrText, payload };
}

/**
 * Sinh tờ PDF khổ A4 (2 × 3 tem/trang, kích thước hình QR 6 × 6 cm > tối thiểu 5 × 5 cm)
 * tối ưu cho Webcam laptop lấy nét khi in ra giấy.
 */
export async function generateQrSheetPdf(input, actor, ip) {
  const entries = input.items.map((it) => buildQrPayloadForEntity(it, actor));
  const qrBuffers = await Promise.all(
    entries.map((e) =>
      QRCode.toBuffer(e.qrText, {
        type: 'png',
        errorCorrectionLevel: input.errorCorrectionLevel ?? 'M',
        width: 360,
        margin: 2,
      }),
    ),
  );

  const doc = new PDFDocument({ size: 'A4', margin: 0, info: { Title: 'Tem mã QR khổ lớn cho Webcam' } });
  doc.registerFont('regular', FONT);
  doc.registerFont('bold', FONT_BOLD);
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  const cols = 2;
  const rows = 3;
  const marginX = 10 * MM;
  const marginY = 10 * MM;
  const cellW = (210 * MM - marginX * 2) / cols; // 95 mm
  const cellH = (297 * MM - marginY * 2) / rows; // 92.3 mm
  const qrSize = 60 * MM; // 6 × 6 cm (> 5 × 5 cm tối thiểu cho webcam laptop)

  for (let i = 0; i < entries.length; i++) {
    const pos = i % (cols * rows);
    if (i > 0 && pos === 0) doc.addPage();
    const x = marginX + (pos % cols) * cellW;
    const y = marginY + Math.floor(pos / cols) * cellH;
    const e = entries[i];

    doc
      .strokeColor('#8c8c8c')
      .lineWidth(0.7)
      .rect(x + 2 * MM, y + 2 * MM, cellW - 4 * MM, cellH - 4 * MM)
      .stroke();

    doc.fillColor('#595959').font('bold').fontSize(8).text(e.tag, x + 4 * MM, y + 4 * MM, {
      width: cellW - 8 * MM,
      align: 'center',
      lineBreak: false,
    });

    const qrX = x + (cellW - qrSize) / 2;
    const qrY = y + 8.5 * MM;
    doc.image(qrBuffers[i], qrX, qrY, { width: qrSize, height: qrSize });

    doc.fillColor('#000000').font('bold').fontSize(12).text(e.qrText, x + 4 * MM, qrY + qrSize + 2 * MM, {
      width: cellW - 8 * MM,
      align: 'center',
      lineBreak: false,
      ellipsis: true,
    });
    doc.fillColor('#262626').font('regular').fontSize(8.5).text(e.sub1 || e.heading, x + 4 * MM, qrY + qrSize + 8 * MM, {
      width: cellW - 8 * MM,
      align: 'center',
      lineBreak: false,
      ellipsis: true,
    });
    if (e.sub2) {
      doc.fillColor('#595959').font('regular').fontSize(7.5).text(e.sub2, x + 4 * MM, qrY + qrSize + 13 * MM, {
        width: cellW - 8 * MM,
        align: 'center',
        lineBreak: false,
        ellipsis: true,
      });
    }
  }

  doc.end();
  const buffer = await done;

  writeAudit({
    userId: actor.id,
    action: 'QR_GENERATE',
    entity: 'qr_sheet',
    after: { format: 'pdf', count: entries.length, codes: entries.map((e) => e.qrText) },
    ip,
  });

  return buffer;
}

/** Danh sách lịch sử quét QR (qr_scan_logs): ADMIN/SYS_AUDIT:view xem toàn bộ; user thường chỉ xem của chính mình. */
export function listQrLogs(filters, paging, actor) {
  const canViewAll = isAdmin(actor) || hasPermission(actor, 'SYS_AUDIT', 'view');
  const where = [];
  const params = [];
  if (!canViewAll) {
    where.push('l.scanned_by = ?');
    params.push(actor.id);
  }
  if (filters.source) {
    where.push('l.source = ?');
    params.push(filters.source);
  }
  if (filters.contextType) {
    where.push('l.context_type = ?');
    params.push(filters.contextType);
  }
  if (filters.resultStatus) {
    where.push('l.result_status = ?');
    params.push(filters.resultStatus);
  }
  if (filters.q) {
    where.push('(l.raw_code LIKE ? OR l.message LIKE ?)');
    params.push(`%${filters.q}%`, `%${filters.q}%`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = db().prepare(`SELECT COUNT(*) FROM qr_scan_logs l ${whereSql}`).pluck().get(...params);
  const rows = db()
    .prepare(
      `SELECT l.id, l.context_type, l.context_id, l.line_id, l.raw_code, l.resolved_type, l.resolved_id,
              l.result_status, l.message, l.source, l.scanned_by, l.scanned_at, l.ip,
              u.username, u.full_name
       FROM qr_scan_logs l
       JOIN users u ON u.id = l.scanned_by
       ${whereSql}
       ORDER BY l.id DESC
       LIMIT ? OFFSET ?`,
    )
    .all(...params, paging.pageSize, paging.offset)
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
      source: r.source,
      scannedBy: r.scanned_by,
      username: r.username,
      fullName: r.full_name,
      scannedAt: r.scanned_at,
      ip: r.ip,
    }));
  return { rows, total };
}

/** Danh sách rút gọn các đối tượng trong phạm vi quyền để tạo/tải nhanh ảnh QR mẫu kiểm thử trên máy tính. */
export function listQrTargets(type, q, actor) {
  const like = q ? `%${q}%` : null;
  const allowed = allowedWarehouseIds(actor);
  const whCond = (col) => (allowed === null ? '' : allowed.length ? `AND ${col} IN (${allowed.map(() => '?').join(',')})` : 'AND 1 = 0');
  const whParams = allowed && allowed.length ? allowed : [];

  if (type === 'bin') {
    return db()
      .prepare(
        `SELECT b.id, b.code, w.code AS wcode, z.code AS zcode
         FROM bins b JOIN warehouses w ON w.id = b.warehouse_id JOIN zones z ON z.id = b.zone_id
         WHERE b.status != 'inactive' ${whCond('b.warehouse_id')} ${like ? 'AND (b.code LIKE ? OR w.code LIKE ?)' : ''}
         ORDER BY w.code, b.code LIMIT 100`,
      )
      .all(...whParams, ...(like ? [like, like] : []))
      .map((r) => ({ id: r.id, type: 'bin', qrText: `LOC:${r.wcode}/${r.code}`, label: `${r.code} (Kho ${r.wcode} · Khu ${r.zcode})` }));
  }
  if (type === 'rack') {
    return db()
      .prepare(
        `SELECT r.id, r.code, w.code AS wcode, z.code AS zcode
         FROM racks r JOIN warehouses w ON w.id = r.warehouse_id JOIN zones z ON z.id = r.zone_id
         WHERE r.status != 'inactive' ${whCond('r.warehouse_id')} ${like ? 'AND (r.code LIKE ? OR w.code LIKE ?)' : ''}
         ORDER BY w.code, r.code LIMIT 100`,
      )
      .all(...whParams, ...(like ? [like, like] : []))
      .map((r) => ({ id: r.id, type: 'rack', qrText: `RCK:${r.wcode}/${r.code}`, label: `Kệ ${r.code} (Kho ${r.wcode} · Khu ${r.zcode})` }));
  }
  if (type === 'item') {
    return db()
      .prepare(
        `SELECT id, code, name FROM items
         WHERE status != 'inactive' ${like ? 'AND (code LIKE ? OR name LIKE ?)' : ''}
         ORDER BY code LIMIT 100`,
      )
      .all(...(like ? [like, like] : []))
      .map((r) => ({ id: r.id, type: 'item', qrText: `ITM:${r.code}`, label: `${r.code} – ${r.name}` }));
  }
  if (type === 'lot') {
    return db()
      .prepare(
        `SELECT lt.id, lt.lot_no, lt.exp_date, i.code AS icode, i.name AS iname
         FROM lots lt JOIN items i ON i.id = lt.item_id
         WHERE 1 = 1 ${like ? 'AND (lt.lot_no LIKE ? OR i.code LIKE ?)' : ''}
         ORDER BY lt.id DESC LIMIT 100`,
      )
      .all(...(like ? [like, like] : []))
      .map((r) => ({ id: r.id, type: 'lot', qrText: `LOT:${r.icode}/${r.lot_no}`, label: `${r.lot_no} · ${r.icode} (HSD: ${r.exp_date || '—'})` }));
  }
  if (type === 'document') {
    const allowedDocTypes = Object.entries(INV_DOC_FN)
      .filter(([, fn]) => hasPermission(actor, fn, 'view'))
      .map(([dt]) => dt);
    if (!allowedDocTypes.length) return [];
    const ph = allowedDocTypes.map(() => '?').join(',');
    return db()
      .prepare(
        `SELECT d.id, d.doc_type, d.doc_no, d.posting_date, w.code AS wcode
         FROM inventory_documents d JOIN warehouses w ON w.id = d.warehouse_id
         WHERE d.doc_type IN (${ph}) ${whCond('d.warehouse_id')} ${like ? 'AND d.doc_no LIKE ?' : ''}
         ORDER BY d.id DESC LIMIT 100`,
      )
      .all(...allowedDocTypes, ...whParams, ...(like ? [like] : []))
      .map((r) => ({
        id: r.id,
        type: 'document',
        docKind: r.doc_type,
        qrText: `DOC:${r.doc_no}`,
        label: `${r.doc_no} (${DOC_LABELS[r.doc_type] ?? r.doc_type} · Kho ${r.wcode})`,
      }));
  }
  throw badRequest('Loại đối tượng không hợp lệ.');
}
