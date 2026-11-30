import { Router } from 'express';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.js';
import { requirePermission, asyncHandler } from '../../middlewares/permission.js';
import { parsePaging, pageResult } from '../../core/paging.js';
import { SEARCH_TYPES, searchDocuments } from './search.js';
import { excelDate, formatWorksheet } from '../../core/exportWorkbook.js';

const router = Router();
router.use(requireAuth);

const date = z.string().date();
const statusLabels = {
  draft: 'Nháp', pending_l1: 'Chờ duyệt cấp 1', pending_l2: 'Chờ duyệt cấp 2',
  approved: 'Đã duyệt', posted: 'Đã ghi sổ', closed: 'Đã đóng', cancelled: 'Đã hủy',
  counting: 'Đang kiểm kê', active: 'Hiệu lực', pending: 'Chờ xử lý', in_progress: 'Đang xử lý', resolved: 'Đã xử lý',
};
const searchSchema = z.object({
  q: z.string().trim().max(160).optional(), type: z.enum(SEARCH_TYPES).optional(),
  types: z.string().max(100).transform((value) => value.split(',')).pipe(z.array(z.enum(SEARCH_TYPES)).max(SEARCH_TYPES.length)).optional(),
  from: date.optional(), to: date.optional(),
  warehouseId: z.coerce.number().int().positive().optional(), status: z.enum(Object.keys(statusLabels)).optional(),
}).refine(({ from, to }) => !from || !to || from <= to, { path: ['to'], message: 'Đến ngày phải sau hoặc bằng Từ ngày.' });

function filtersOf(req) {
  const { status, ...filters } = searchSchema.parse(req.query);
  return { ...filters, statuses: status ? [status] : undefined };
}

router.get('/documents/search', requirePermission('DOC_SEARCH', 'view'), (req, res) => {
  const paging = parsePaging(req.query);
  const { rows, total } = searchDocuments(filtersOf(req), req.user, paging);
  res.json(pageResult(rows, total, paging));
});

router.get('/documents/search/export', requirePermission('DOC_SEARCH', 'view'), requirePermission('DOC_SEARCH', 'export'), asyncHandler(async (req, res) => {
  const { rows } = searchDocuments(filtersOf(req), req.user, { limit: -1, offset: 0 });
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Chứng từ');
  sheet.columns = [
    { header: 'Số chứng từ', key: 'docNo', width: 23 }, { header: 'Loại', key: 'type', width: 12 },
    { header: 'Ngày hạch toán', key: 'postingDate', width: 18 }, { header: 'Trạng thái', key: 'status', width: 23 },
    { header: 'Kho', key: 'warehouses', width: 24 }, { header: 'Đối tác', key: 'partnerName', width: 30 },
    { header: 'Diễn giải', key: 'note', width: 45 },
  ];
  sheet.addRows(rows.map((row) => ({
    ...row, postingDate: excelDate(row.postingDate), status: statusLabels[row.status],
    warehouses: [row.warehouseCode, row.destWarehouseCode].filter(Boolean).join(' → '),
  })));
  formatWorksheet(sheet, { filter: true });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.attachment('tra-cuu-chung-tu.xlsx').send(Buffer.from(await workbook.xlsx.writeBuffer()));
}));

export default router;
