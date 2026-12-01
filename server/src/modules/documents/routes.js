import { Router } from 'express';
import { z } from 'zod';
import ExcelJS from 'exceljs';
import { excelDate, excelFormats, formatWorksheet } from '../../core/exportWorkbook.js';
import { getDb } from '../../db/connection.js';
import { requireAuth } from '../../middlewares/auth.js';
import { asyncHandler, requirePermission } from '../../middlewares/permission.js';
import { forbidden, ruleViolation } from '../../core/errors/index.js';
import { isAdmin } from '../../core/permissions/index.js';
import { writeAudit } from '../../core/audit.js';
import { parsePaging } from '../../core/paging.js';
import { getVoucherPrintData } from '../reports/service.js';
import { buildBatchVouchersPdf } from '../reports/export.js';
import { listDocuments } from '../inventory/service.js';
import { listTransferDiscrepancies } from '../inventory/transfers.js';
import { listPurchaseOrders } from '../purchasing/service.js';
import { listSalesOrders } from '../sales/service.js';
import { listInvoices } from '../invoices/service.js';
import { listProductionOrders } from '../production/service.js';
import { listStocktakes } from '../stocktake/service.js';
import { getDocumentReferences } from './references.js';
import { configureField, documentFieldValues, extraFieldType, listFieldDefinitions, readableDocumentFieldValues, saveDiscrepancyFields } from './extraFields.js';
import { searchAllDocuments } from './quickSearch.js';

const router = Router();
router.use(requireAuth);

const db = () => getDb();
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const idOf = (req) => z.coerce.number().int().positive().parse(req.params.id);

const VALID_SCREEN_KEYS = new Set([
  'NK',
  'XK',
  'CK',
  'LR',
  'DK',
  'LSX',
  'KK',
  'DMH',
  'DBH',
  'HD',
  'BBCL',
  'PURCHASE_NK',
  'PURCHASE_RETURN_XK',
  'SALES_XK',
  'SALES_RETURN_NK',
]);

const idsSchema = z.object({ ids: z.array(z.number().int().positive()).max(200) });

router.get('/document-fields/:type', (req, res) => {
  res.json({ data: listFieldDefinitions(extraFieldType(req.params.type)) });
});

router.post('/document-fields/:type', (req, res) => {
  res.status(201).json({ data: configureField(extraFieldType(req.params.type), req.body, null, req.user, req.ip) });
});

router.put('/document-fields/:type/:id', (req, res) => {
  res.json({ data: configureField(extraFieldType(req.params.type), req.body, idOf(req), req.user, req.ip) });
});

router.post('/document-field-values/:type/query', (req, res) => {
  const { ids } = idsSchema.parse(req.body);
  res.json({ data: readableDocumentFieldValues(extraFieldType(req.params.type), [...new Set(ids)], req.user) });
});

router.put('/discrepancy-field-values/:id', (req, res) => {
  res.json({ data: saveDiscrepancyFields(idOf(req), req.body, req.user, req.ip) });
});

const columnItemSchema = z.object({
  key: z.string().trim().min(1).max(60),
  visible: z.boolean(),
  order: z.coerce.number().int().min(0).max(200).optional(),
});

const saveColumnConfigSchema = z.object({
  columns: z.array(columnItemSchema).min(1).max(100),
});

const batchPrintSchema = z.object({
  ids: z.array(z.coerce.number().int().positive()).min(1, 'Chọn ít nhất 1 chứng từ để in.').max(50, 'Tối đa in hàng loạt 50 chứng từ mỗi lần.'),
  form: z.enum(['01-VT', '02-VT']).optional(),
});

const exportExcelSchema = z.object({
  screenKey: z.string().trim().min(1).max(40),
  title: z.string().trim().max(150).optional(),
  filters: z.record(z.any()).optional().default({}),
  ids: z.array(z.coerce.number().int().positive()).optional(),
  columns: z
    .array(
      z.object({
        key: z.string().trim().min(1),
        title: z.string().trim().min(1),
      }),
    )
    .optional(),
});

// 0. Tra cứu chứng từ toàn hệ thống (DOC_SEARCH)
router.get('/documents/quick-search', requirePermission('DOC_SEARCH', 'view'), (req, res) => {
  const paging = parsePaging(req.query);
  const types = req.query.types ? String(req.query.types).split(',').filter(Boolean) : [];
  const result = searchAllDocuments(
    {
      q: req.query.q,
      types,
      status: req.query.status,
      warehouseId: req.query.warehouseId,
      partnerId: req.query.partnerId,
      createdBy: req.query.createdBy,
      from: req.query.from,
      to: req.query.to,
    },
    paging,
    req.user,
  );
  res.json({ data: result.rows, page: result.page, pageSize: result.pageSize, total: result.total });
});

// 1. Tham chiếu 2 chiều của chứng từ
router.get('/documents/:type/:id/references', (req, res) => {
  const refs = getDocumentReferences(req.params.type, idOf(req), req.user);
  res.json({ data: refs });
});

// 2. Danh sách người lập gọn nhẹ phục vụ bộ lọc "Người lập" trên các màn hình danh sách
router.get('/documents/creators', (req, res) => {
  const rows = db()
    .prepare('SELECT id, full_name AS fullName, username FROM users ORDER BY full_name ASC, id ASC')
    .all();
  res.json({ data: rows });
});

// 3. Cấu hình cột danh sách dùng chung toàn công ty (mọi user đọc; chỉ ADMIN sửa)
router.get('/list-column-configs/:screenKey', (req, res) => {
  const screenKey = String(req.params.screenKey ?? '').trim().toUpperCase();
  if (!VALID_SCREEN_KEYS.has(screenKey)) {
    throw ruleViolation('INVALID_SCREEN_KEY', `Mã màn hình không hợp lệ: ${screenKey}`);
  }
  const row = db()
    .prepare(
      `SELECT c.screen_key, c.columns_json, c.updated_at, c.updated_by, u.full_name AS updated_by_name
       FROM list_column_configs c
       LEFT JOIN users u ON u.id = c.updated_by
       WHERE c.screen_key = ?`,
    )
    .get(screenKey);
  res.json({
    data: row
      ? {
          screenKey: row.screen_key,
          columns: JSON.parse(row.columns_json),
          updatedAt: row.updated_at,
          updatedBy: row.updated_by,
          updatedByName: row.updated_by_name ?? null,
        }
      : { screenKey, columns: null, updatedAt: null, updatedBy: null, updatedByName: null },
  });
});

router.put('/list-column-configs/:screenKey', (req, res) => {
  if (!isAdmin(req.user)) {
    throw forbidden('Chỉ Quản trị viên (ADMIN) mới được thay đổi cấu hình cột danh sách dùng chung.');
  }
  const screenKey = String(req.params.screenKey ?? '').trim().toUpperCase();
  if (!VALID_SCREEN_KEYS.has(screenKey)) {
    throw ruleViolation('INVALID_SCREEN_KEY', `Mã màn hình không hợp lệ: ${screenKey}`);
  }
  const input = saveColumnConfigSchema.parse(req.body ?? {});
  const columns = input.columns.map((c, idx) => ({
    key: c.key,
    visible: !!c.visible,
    order: c.order ?? idx,
  }));

  db().transaction(() => {
    const existing = db().prepare('SELECT * FROM list_column_configs WHERE screen_key = ?').get(screenKey);
    const before = existing ? { screenKey, columns: JSON.parse(existing.columns_json) } : null;
    db()
      .prepare(
        `INSERT INTO list_column_configs (screen_key, columns_json, updated_at, updated_by)
         VALUES (?, ?, ${NOW}, ?)
         ON CONFLICT(screen_key) DO UPDATE SET
           columns_json = excluded.columns_json,
           updated_at = ${NOW},
           updated_by = excluded.updated_by`,
      )
      .run(screenKey, JSON.stringify(columns), req.user.id);

    writeAudit({
      userId: req.user.id,
      action: 'LIST_COLUMN_CONFIG_UPDATE',
      entity: 'list_column_configs',
      entityId: null,
      before,
      after: { screenKey, columns },
      ip: req.ip,
    });
  })();

  const saved = db()
    .prepare(
      `SELECT c.screen_key, c.columns_json, c.updated_at, c.updated_by, u.full_name AS updated_by_name
       FROM list_column_configs c
       LEFT JOIN users u ON u.id = c.updated_by
       WHERE c.screen_key = ?`,
    )
    .get(screenKey);
  res.json({
    data: {
      screenKey: saved.screen_key,
      columns: JSON.parse(saved.columns_json),
      updatedAt: saved.updated_at,
      updatedBy: saved.updated_by,
      updatedByName: saved.updated_by_name ?? null,
    },
  });
});

// 4. In hàng loạt mẫu 01-VT / 02-VT (chỉ phiếu đã ghi sổ và người dùng có quyền in + quyền kho)
router.post(
  '/documents/batch-print',
  asyncHandler(async (req, res) => {
    const { ids, form } = batchPrintSchema.parse(req.body ?? {});
    const uniqueIds = [...new Set(ids)];
    const vouchers = uniqueIds.map((docId) => getVoucherPrintData(docId, form, req.user));
    const pdf = await buildBatchVouchersPdf(vouchers);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="in-hang-loat-${vouchers.length}-phieu.pdf"`);
    res.send(pdf);
  }),
);

// 5. Xuất Excel danh sách (toàn bộ theo bộ lọc hoặc chỉ các dòng đã chọn)
const STATUS_VN = {
  draft: 'Nháp',
  counting: 'Đang kiểm kê',
  pending_l1: 'Chờ duyệt C1',
  pending_l2: 'Chờ duyệt C2',
  approved: 'Đã duyệt',
  posted: 'Đã ghi sổ',
  closed: 'Đã đóng',
  cancelled: 'Đã hủy',
  active: 'Hiệu lực',
  pending: 'Chờ xử lý',
  in_progress: 'Đang xử lý',
  resolved: 'Đã xử lý',
};

const DEFAULT_EXPORT_COLS = {
  INV: [
    { key: 'postingDate', title: 'Ngày hạch toán' },
    { key: 'docNo', title: 'Số chứng từ' },
    { key: 'note', title: 'Diễn giải' },
    { key: 'totalAmount', title: 'Tổng tiền' },
    { key: 'partnerDisplay', title: 'Đối tác / Người giao nhận' },
    { key: 'warehouseCode', title: 'Kho' },
    { key: 'reason', title: 'Lý do' },
    { key: 'status', title: 'Trạng thái' },
    { key: 'referencesText', title: 'Tham chiếu' },
  ],
  DMH: [
    { key: 'postingDate', title: 'Ngày hạch toán' },
    { key: 'docNo', title: 'Số chứng từ' },
    { key: 'supplierName', title: 'Nhà cung cấp' },
    { key: 'note', title: 'Diễn giải' },
    { key: 'grandTotal', title: 'Tổng tiền' },
    { key: 'status', title: 'Trạng thái' },
    { key: 'receiptStatus', title: 'Tình trạng nhập' },
    { key: 'referencesText', title: 'Tham chiếu' },
  ],
  DBH: [
    { key: 'postingDate', title: 'Ngày hạch toán' },
    { key: 'docNo', title: 'Số chứng từ' },
    { key: 'customerName', title: 'Khách hàng' },
    { key: 'note', title: 'Diễn giải' },
    { key: 'grandTotal', title: 'Tổng tiền' },
    { key: 'status', title: 'Trạng thái' },
    { key: 'deliveryStatus', title: 'Tình trạng giao' },
    { key: 'referencesText', title: 'Tham chiếu' },
  ],
  HD: [
    { key: 'invoiceDate', title: 'Ngày hóa đơn' },
    { key: 'invoiceFullNo', title: 'Ký hiệu / Số HĐ' },
    { key: 'direction', title: 'Chiều' },
    { key: 'partnerName', title: 'Đối tác' },
    { key: 'grandTotal', title: 'Tổng thanh toán' },
    { key: 'reconciliationStatus', title: 'Đối chiếu' },
    { key: 'status', title: 'Trạng thái' },
    { key: 'referencesText', title: 'Tham chiếu' },
  ],
  LSX: [
    { key: 'postingDate', title: 'Ngày hạch toán' },
    { key: 'docNo', title: 'Số lệnh SX' },
    { key: 'itemCode', title: 'Mã thành phẩm' },
    { key: 'itemName', title: 'Tên thành phẩm' },
    { key: 'plannedQty', title: 'SL kế hoạch' },
    { key: 'finishedQty', title: 'Đã nhập TP' },
    { key: 'status', title: 'Trạng thái' },
    { key: 'referencesText', title: 'Tham chiếu' },
  ],
  KK: [
    { key: 'postingDate', title: 'Ngày chốt' },
    { key: 'docNo', title: 'Số phiếu KK' },
    { key: 'warehouseName', title: 'Kho' },
    { key: 'scopeLabel', title: 'Phạm vi' },
    { key: 'surplusValue', title: 'Giá trị thừa' },
    { key: 'shortageValue', title: 'Giá trị thiếu' },
    { key: 'status', title: 'Trạng thái' },
    { key: 'referencesText', title: 'Tham chiếu' },
  ],
  BBCL: [
    { key: 'transferPostingDate', title: 'Ngày CK' },
    { key: 'docNo', title: 'Số biên bản' },
    { key: 'transferDocNo', title: 'Phiếu CK gốc' },
    { key: 'itemCode', title: 'Mã hàng' },
    { key: 'itemName', title: 'Tên hàng' },
    { key: 'shippedBaseQty', title: 'SL xuất đi' },
    { key: 'receivedBaseQty', title: 'SL thực nhận' },
    { key: 'diffBaseQty', title: 'Chênh lệch' },
    { key: 'status', title: 'Trạng thái' },
    { key: 'referencesText', title: 'Tham chiếu' },
  ],
};

function cleanFilters(raw = {}) {
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v !== undefined && v !== null && v !== '') out[k] = v;
  }
  return out;
}

function fetchRowsForExport(screenKey, rawFilters, actor) {
  const f = cleanFilters(rawFilters);
  // SQLite LIMIT -1 and a slice ending at Infinity both return the full result.
  const exportPaging = { limit: -1, offset: 0, pageSize: Infinity };

  if (['NK', 'XK', 'CK', 'LR', 'DK'].includes(screenKey)) {
    const res = listDocuments({ ...f, type: screenKey }, exportPaging, actor);
    return { rows: res.rows, amountKey: 'totalAmount', defaultCols: DEFAULT_EXPORT_COLS.INV };
  }
  if (screenKey === 'PURCHASE_NK') {
    const res = listDocuments({ ...f, type: 'NK', reason: 'purchase', viewContext: 'purchasing' }, exportPaging, actor);
    return { rows: res.rows, amountKey: 'totalAmount', defaultCols: DEFAULT_EXPORT_COLS.INV };
  }
  if (screenKey === 'PURCHASE_RETURN_XK') {
    const res = listDocuments({ ...f, type: 'XK', reason: 'supplier_return', viewContext: 'purchasing' }, exportPaging, actor);
    return { rows: res.rows, amountKey: 'totalAmount', defaultCols: DEFAULT_EXPORT_COLS.INV };
  }
  if (screenKey === 'SALES_XK') {
    const res = listDocuments({ ...f, type: 'XK', reason: 'sales', viewContext: 'sales' }, exportPaging, actor);
    return { rows: res.rows, amountKey: 'totalAmount', defaultCols: DEFAULT_EXPORT_COLS.INV };
  }
  if (screenKey === 'SALES_RETURN_NK') {
    const res = listDocuments({ ...f, type: 'NK', reason: 'sales_return', viewContext: 'sales' }, exportPaging, actor);
    return { rows: res.rows, amountKey: 'totalAmount', defaultCols: DEFAULT_EXPORT_COLS.INV };
  }
  if (screenKey === 'DMH') {
    const res = listPurchaseOrders(f, exportPaging, actor);
    return { rows: res.rows, amountKey: 'grandTotal', defaultCols: DEFAULT_EXPORT_COLS.DMH };
  }
  if (screenKey === 'DBH') {
    const res = listSalesOrders(f, exportPaging, actor);
    return { rows: res.rows, amountKey: 'grandTotal', defaultCols: DEFAULT_EXPORT_COLS.DBH };
  }
  if (screenKey === 'HD') {
    const res = listInvoices(
      { ...f, dateFrom: f.dateFrom ?? f.from, dateTo: f.dateTo ?? f.to },
      exportPaging,
      actor,
    );
    return { rows: res.rows, amountKey: 'grandTotal', defaultCols: DEFAULT_EXPORT_COLS.HD };
  }
  if (screenKey === 'LSX') {
    const res = listProductionOrders(f, exportPaging, actor);
    return { rows: res.rows, amountKey: null, defaultCols: DEFAULT_EXPORT_COLS.LSX };
  }
  if (screenKey === 'KK') {
    const res = listStocktakes(f, exportPaging, actor);
    return { rows: res.rows, amountKey: null, defaultCols: DEFAULT_EXPORT_COLS.KK };
  }
  if (screenKey === 'BBCL') {
    const rows = listTransferDiscrepancies(f, actor);
    return { rows, amountKey: null, defaultCols: DEFAULT_EXPORT_COLS.BBCL };
  }
  throw ruleViolation('INVALID_SCREEN_KEY', `Mã màn hình không hỗ trợ xuất Excel: ${screenKey}`);
}

function cellValue(row, key) {
  if (key === 'referencesText' || key === 'references') {
    return (row.references ?? []).map((r) => r.docNo).join(', ');
  }
  if (key === 'linkedInvoiceNos') {
    return (row.linkedInvoiceNos ?? []).join(', ');
  }
  if (key === 'partnerDisplay') {
    return row.contactName || row.partnerName || row.contactPartnerName || '';
  }
  if (key === 'invoiceFullNo') {
    return `${row.serialNo ?? ''}/${row.invoiceNo ?? ''}`;
  }
  if (key === 'status') {
    return STATUS_VN[row.status] ?? row.status ?? '';
  }
  if (key === 'direction') {
    return row.direction === 'purchase' ? 'Mua vào' : row.direction === 'sales' ? 'Bán ra' : row.direction ?? '';
  }
  const v = row[key];
  if (Array.isArray(v)) return v.join(', ');
  if (v === null || v === undefined) return '';
  return v;
}

export function buildDocumentListWorkbook(input, actor) {
  const screenKey = input.screenKey.toUpperCase();
  if (!VALID_SCREEN_KEYS.has(screenKey)) {
    throw ruleViolation('INVALID_SCREEN_KEY', `Mã màn hình không hợp lệ: ${screenKey}`);
  }

  const { rows: allRows, amountKey, defaultCols } = fetchRowsForExport(screenKey, input.filters, actor);
  const selectedSet = input.ids?.length ? new Set(input.ids) : null;
  const rows = selectedSet ? allRows.filter((r) => selectedSet.has(r.id)) : allRows;
  const type = extraFieldType(screenKey);
  const customColumns = listFieldDefinitions(type).filter((field) => field.active)
    .map((field) => ({ key: `extra_${field.id}`, title: field.label }));
  const customLabels = new Map(customColumns.map((col) => [col.key, col.title]));
  const requested = input.columns?.length ? input.columns : [...defaultCols, ...customColumns];
  const cols = requested.flatMap((col) => {
    if (!col.key.startsWith('extra_')) return [col];
    const title = customLabels.get(col.key);
    return title ? [{ key: col.key, title }] : [];
  });
  const extraValues = cols.some((col) => customLabels.has(col.key)) ? documentFieldValues(type, rows.map((row) => row.id)) : {};

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Danh sách');

  const title = input.title || `Danh sách chứng từ ${screenKey}`;
  ws.addRow([title]);
  ws.getRow(1).font = { bold: true, size: 13 };
  ws.addRow([`Tổng số: ${rows.length} bản ghi`]);
  ws.addRow([]);

  const headerRow = ws.addRow(['STT', ...cols.map((c) => c.title)]);
  headerRow.font = { bold: true };
  headerRow.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF5' } };
    cell.border = {
      top: { style: 'thin' },
      left: { style: 'thin' },
      bottom: { style: 'thin' },
      right: { style: 'thin' },
    };
  });

  const moneyKeys = new Set([amountKey, 'unitCost', 'totalAmount', 'totalValue', 'subtotal', 'taxAmount']);
  const dateKeys = new Set(['docDate', 'postingDate', 'dueDate', 'receivedDate', 'orderDate', 'invoiceDate', 'date']);
  const quantityKeys = new Set(['qty', 'quantity', 'receivedQty', 'orderedQty', 'deliveredQty', 'totalQty']);
  const fieldTypes = new Map(listFieldDefinitions(type).map((field) => [`extra_${field.id}`, field.kind]));
  let totalAmount = 0;
  rows.forEach((r, idx) => {
    if (amountKey && typeof r[amountKey] === 'number') totalAmount += r[amountKey];
    const vals = [idx + 1, ...cols.map((c) => {
      const value = customLabels.has(c.key) ? extraValues[r.id]?.[c.key.slice(6)] ?? '' : cellValue(r, c.key);
      return dateKeys.has(c.key) || fieldTypes.get(c.key) === 'date' ? excelDate(value) : value;
    })];
    const dataRow = ws.addRow(vals);
    dataRow.eachCell((cell) => {
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFD9D9D9' } },
        left: { style: 'thin', color: { argb: 'FFD9D9D9' } },
        bottom: { style: 'thin', color: { argb: 'FFD9D9D9' } },
        right: { style: 'thin', color: { argb: 'FFD9D9D9' } },
      };
    });
  });

  let totalRow;
  if (amountKey) {
    const amountColIdx = cols.findIndex((c) => c.key === amountKey);
    const summaryVals = ['', 'Tổng', ...cols.slice(1).map(() => '')];
    if (amountColIdx >= 0) summaryVals[amountColIdx + 1] = Math.round(totalAmount);
    const sumRow = ws.addRow(summaryVals);
    totalRow = sumRow.number;
    sumRow.font = { bold: true };
    sumRow.eachCell((cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFAFAFA' } };
    });
  }

  ws.getColumn(1).width = 7;
  cols.forEach(({ key, title }, index) => {
    const col = ws.getColumn(index + 2);
    col.width = /note|description|reason|address|name/i.test(key)
      ? 32
      : moneyKeys.has(key)
        ? Math.min(30, Math.max(17, title.length + 3))
        : Math.min(30, Math.max(14, title.length + 3));
    if (moneyKeys.has(key)) col.numFmt = key === 'unitCost' ? excelFormats.unitCost : excelFormats.money;
    if (quantityKeys.has(key) || fieldTypes.get(key) === 'number') col.numFmt = excelFormats.quantity;
  });
  formatWorksheet(ws, { header: headerRow.number, totals: totalRow ? [totalRow] : [], filter: true, mergeIntro: true,
    runningTitle: title.slice(0, 80) });
  return { workbook: wb, screenKey };
}

router.post(
  '/documents/export-excel',
  asyncHandler(async (req, res) => {
    const input = exportExcelSchema.parse(req.body ?? {});
    const { workbook, screenKey } = buildDocumentListWorkbook(input, req.user);
    const buf = await workbook.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="danh-sach-${screenKey.toLowerCase()}.xlsx"`);
    res.send(Buffer.from(buf));
  }),
);

export default router;
