import ExcelJS from 'exceljs';
import { excelDate, excelFormats, formatWorksheet } from '../../core/exportWorkbook.js';
import { getDb } from '../../db/connection.js';
import { fromMilli } from '../../core/qty.js';
import { allowedWarehouseIds } from '../../core/warehouseScope.js';

const db = () => getDb();

function todayYmd() {
  return new Date().toISOString().slice(0, 10);
}

function daysBetween(laterYmd, earlierYmd) {
  if (!laterYmd || !earlierYmd) return null;
  const a = new Date(`${laterYmd}T00:00:00Z`).getTime();
  const b = new Date(`${earlierYmd}T00:00:00Z`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.floor((a - b) / 86_400_000);
}

function agingBucket(ageDays) {
  if (ageDays == null || ageDays <= 30) return '0-30';
  if (ageDays <= 60) return '31-60';
  if (ageDays <= 90) return '61-90';
  return '>90';
}

/**
 * Báo cáo Tuổi tồn kho & Hàng chậm luân chuyển (Tuần 5):
 * Dựng hoàn toàn từ sổ kho stock_ledger (chứng từ đã ghi sổ, posting_date <= asOfDate),
 * hỗ trợ FIFO theo ngày nhập đầu tiên (firstInDate), FEFO theo hạn dùng (expDate),
 * và nhận diện hàng chậm luân chuyển theo số ngày không phát sinh xuất.
 */
export function getStockAgingReport(filters = {}, actor) {
  const asOfDate = filters.asOfDate || todayYmd();
  const slowDays = Number(filters.slowDays ?? 60);
  const expiringWithinDays = Number(filters.expiringWithinDays ?? 30);

  const allowed = allowedWarehouseIds(actor);
  if (allowed !== null && allowed.length === 0) {
    return {
      asOfDate,
      slowDays,
      expiringWithinDays,
      summary: { totalRows: 0, slowMovingCount: 0, over90Count: 0, expiringOrExpiredCount: 0, bucketCounts: { '0-30': 0, '31-60': 0, '61-90': 0, '>90': 0 } },
      rows: [],
    };
  }

  const where = ["d.status = 'posted'", 'sl.posting_date <= ?'];
  const params = [asOfDate];

  if (allowed !== null) {
    where.push(`sl.warehouse_id IN (${allowed.map(() => '?').join(',')})`);
    params.push(...allowed);
  }
  if (filters.warehouseId) {
    where.push('sl.warehouse_id = ?');
    params.push(filters.warehouseId);
  }
  if (filters.itemId) {
    where.push('sl.item_id = ?');
    params.push(filters.itemId);
  }

  const rawRows = db()
    .prepare(
      `SELECT sl.warehouse_id, w.code AS warehouse_code, w.name AS warehouse_name,
              sl.item_id, i.code AS item_code, i.name AS item_name,
              u.code AS unit_code, u.name AS unit_name,
              sl.lot_id, lt.lot_no, lt.mfg_date, lt.exp_date, lt.status AS lot_status,
              SUM(sl.qty_in_milli - sl.qty_out_milli) AS qty_milli,
              SUM(sl.value_in - sl.value_out) AS value_vnd,
              MIN(CASE WHEN sl.qty_in_milli > 0 THEN sl.posting_date ELSE NULL END) AS first_in_date,
              MAX(CASE WHEN sl.qty_in_milli > 0 THEN sl.posting_date ELSE NULL END) AS last_in_date,
              MAX(CASE WHEN sl.qty_out_milli > 0 THEN sl.posting_date ELSE NULL END) AS last_out_date
       FROM stock_ledger sl
       JOIN inventory_documents d ON d.id = sl.document_id
       JOIN warehouses w ON w.id = sl.warehouse_id
       JOIN items i ON i.id = sl.item_id
       JOIN units u ON u.id = i.base_unit_id
       LEFT JOIN lots lt ON lt.id = sl.lot_id
       WHERE ${where.join(' AND ')}
       GROUP BY sl.warehouse_id, sl.item_id, sl.lot_id
       HAVING SUM(sl.qty_in_milli - sl.qty_out_milli) > 0
       ORDER BY first_in_date ASC, COALESCE(lt.exp_date, '9999-12-31') ASC, w.code ASC, i.code ASC`,
    )
    .all(...params);

  const bucketCounts = { '0-30': 0, '31-60': 0, '61-90': 0, '>90': 0 };
  let slowMovingCount = 0;
  let over90Count = 0;
  let expiringOrExpiredCount = 0;

  let rows = rawRows.map((r) => {
    const qty = fromMilli(r.qty_milli);
    const ageDays = Math.max(0, daysBetween(asOfDate, r.first_in_date) ?? 0);
    const refOutDate = r.last_out_date || r.first_in_date;
    const daysWithoutOut = Math.max(0, daysBetween(asOfDate, refOutDate) ?? 0);
    const bucket = agingBucket(ageDays);

    const daysToExpiry = r.exp_date ? daysBetween(r.exp_date, asOfDate) : null;
    const isExpired = !!(r.lot_id && (r.lot_status === 'expired' || (daysToExpiry !== null && daysToExpiry < 0)));
    const isExpiringSoon = !!(r.lot_id && !isExpired && daysToExpiry !== null && daysToExpiry <= expiringWithinDays);
    const isSlowMoving = daysWithoutOut >= slowDays;

    let priorityLevel = 'normal';
    let recommendation = 'Bình thường';
    if (isExpired) {
      priorityLevel = 'critical';
      recommendation = 'Đã hết hạn – Cách ly / chuyển Kho xử lý hoặc Kho hủy';
    } else if (isExpiringSoon) {
      priorityLevel = 'high';
      recommendation = `Ưu tiên xuất gấp (FEFO – còn ${daysToExpiry} ngày)`;
    } else if (isSlowMoving) {
      priorityLevel = 'medium';
      recommendation = `Hàng chậm luân chuyển (${daysWithoutOut} ngày chưa xuất) – Đề xuất xuất trước`;
    } else if (ageDays > 90) {
      priorityLevel = 'medium';
      recommendation = `Tồn lâu > 90 ngày (FIFO) – Ưu tiên xuất sớm`;
    }

    bucketCounts[bucket] += 1;
    if (isSlowMoving) slowMovingCount += 1;
    if (ageDays > 90) over90Count += 1;
    if (isExpired || isExpiringSoon) expiringOrExpiredCount += 1;

    return {
      key: `${r.warehouse_id}-${r.item_id}-${r.lot_id ?? 0}`,
      warehouseId: r.warehouse_id,
      warehouseCode: r.warehouse_code,
      warehouseName: r.warehouse_name,
      itemId: r.item_id,
      itemCode: r.item_code,
      itemName: r.item_name,
      unitCode: r.unit_code,
      lotId: r.lot_id ?? null,
      lotNo: r.lot_no ?? null,
      expDate: r.exp_date ?? null,
      daysToExpiry,
      isExpired,
      isExpiringSoon,
      qty,
      valueVnd: Math.max(0, Number(r.value_vnd || 0)),
      firstInDate: r.first_in_date,
      lastInDate: r.last_in_date,
      lastOutDate: r.last_out_date ?? null,
      ageDays,
      daysWithoutOut,
      bucket,
      isSlowMoving,
      priorityLevel,
      recommendation,
    };
  });

  if (filters.slowOnly) rows = rows.filter((r) => r.isSlowMoving || r.isExpired || r.isExpiringSoon);
  if (filters.bucket && ['0-30', '31-60', '61-90', '>90'].includes(filters.bucket)) {
    rows = rows.filter((r) => r.bucket === filters.bucket);
  }
  if (filters.q) {
    const ql = filters.q.toLowerCase();
    rows = rows.filter(
      (r) =>
        r.itemCode.toLowerCase().includes(ql) ||
        r.itemName.toLowerCase().includes(ql) ||
        (r.lotNo && r.lotNo.toLowerCase().includes(ql)),
    );
  }

  return {
    asOfDate,
    slowDays,
    expiringWithinDays,
    summary: {
      totalRows: rawRows.length,
      slowMovingCount,
      over90Count,
      expiringOrExpiredCount,
      bucketCounts,
    },
    rows,
  };
}

export async function buildStockAgingExcel(report) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Tuổi tồn & Chậm luân chuyển');

  ws.addRow(['BÁO CÁO TUỔI TỒN KHO & HÀNG CHẬM LUÂN CHUYỂN (FIFO / FEFO)']).font = { bold: true, size: 13 };
  ws.addRow([`Ngày chốt: ${report.asOfDate} | Ngưỡng chậm luân chuyển: ≥ ${report.slowDays} ngày không xuất | Ngưỡng sắp hết hạn: ≤ ${report.expiringWithinDays} ngày`]);
  ws.addRow([]);

  const header = ws.addRow([
    'Kho',
    'Mã hàng',
    'Tên hàng',
    'Lô',
    'ĐVT',
    'SL tồn',
    'Giá trị tạm (đ)',
    'Ngày nhập đầu (FIFO)',
    'Ngày xuất gần nhất',
    'Tuổi tồn (ngày)',
    'Nhóm tuổi',
    'Số ngày chưa xuất',
    'Hạn dùng (FEFO)',
    'Đề xuất điều phối',
  ]);
  header.font = { bold: true };
  header.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F4FF' } };
  });

  for (const r of report.rows) {
    ws.addRow([
      `${r.warehouseCode} – ${r.warehouseName}`,
      r.itemCode,
      r.itemName,
      r.lotNo ?? '',
      r.unitCode,
      r.qty,
      r.valueVnd,
      excelDate(r.firstInDate ?? ''),
      excelDate(r.lastOutDate ?? 'Chưa từng xuất'),
      r.ageDays,
      `${r.bucket} ngày`,
      r.daysWithoutOut,
      excelDate(r.expDate ?? ''),
      r.recommendation,
    ]);
  }

  ws.columns.forEach((col, i) => {
    col.width = i === 2 || i === 13 ? 34 : i === 0 ? 22 : i === 6 ? 18 : 16;
  });
  ws.getColumn(6).numFmt = excelFormats.quantity;
  ws.getColumn(7).numFmt = excelFormats.money;
  formatWorksheet(ws, { header: header.number, filter: true, mergeIntro: true });
  return Buffer.from(await wb.xlsx.writeBuffer());
}
