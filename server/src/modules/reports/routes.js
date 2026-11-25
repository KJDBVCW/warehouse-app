import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.js';
import { asyncHandler } from '../../middlewares/permission.js';
import { forbidden } from '../../core/errors/index.js';
import { hasPermission } from '../../core/permissions/index.js';
import { getStockCard } from '../inventory/service.js';
import * as svc from './service.js';
import * as exp from './export.js';

const router = Router();
router.use(requireAuth);

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày không đúng định dạng YYYY-MM-DD.');
const idOf = (req) => z.coerce.number().int().positive().parse(req.params.id);

const stockCardQuery = z.object({
  itemId: z.coerce.number().int().positive(),
  warehouseId: z.coerce.number().int().positive(),
  from: isoDate,
  to: isoDate,
  lotId: z.coerce.number().int().positive().optional(),
  binId: z.coerce.number().int().positive().optional(),
  format: z.enum(['json', 'xlsx', 'pdf']).optional().default('json'),
});

const inventorySummaryQuery = z
  .object({
    from: isoDate.optional(),
    to: isoDate.optional(),
    year: z.coerce.number().int().min(2000).max(2100).optional(),
    month: z.coerce.number().int().min(1).max(12).optional(),
    warehouseId: z.coerce.number().int().positive().optional(),
    groupId: z.coerce.number().int().positive().optional(),
    itemId: z.coerce.number().int().positive().optional(),
    groupByWarehouse: z
      .union([z.boolean(), z.literal('true'), z.literal('false'), z.literal('1'), z.literal('0')])
      .optional()
      .transform((v) => v === true || v === 'true' || v === '1'),
    format: z.enum(['json', 'xlsx', 'pdf']).optional().default('json'),
  })
  .superRefine((v, ctx) => {
    const hasRange = v.from && v.to;
    const hasMonth = v.year && v.month;
    if (!hasRange && !hasMonth) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['from'],
        message: 'Phải truyền từ ngày – đến ngày hoặc năm – tháng.',
      });
    }
  });

function resolveSummaryDates(q) {
  if (q.from && q.to) return { from: q.from, to: q.to };
  const m = String(q.month).padStart(2, '0');
  const last = String(new Date(Date.UTC(q.year, q.month, 0)).getUTCDate()).padStart(2, '0');
  return { from: `${q.year}-${m}-01`, to: `${q.year}-${m}-${last}` };
}

// 1. In Phiếu nhập kho 01-VT / Phiếu xuất kho 02-VT (PDF)
router.get(
  '/documents/:id/print',
  asyncHandler(async (req, res) => {
    const form = z.enum(['01-VT', '02-VT']).optional().parse(req.query.form);
    const data = svc.getVoucherPrintData(idOf(req), form, req.user);
    const pdf = await exp.buildVoucherPdf(data);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${data.form}-${data.docNo}.pdf"`);
    res.send(pdf);
  }),
);

// 2. Thẻ kho S12-DN (JSON / Excel / PDF)
router.get(
  '/reports/stock-card',
  asyncHandler(async (req, res) => {
    const q = stockCardQuery.parse(req.query);
    if (q.format === 'json') {
      if (!hasPermission(req.user, 'STOCK_CARD', 'view') && !hasPermission(req.user, 'REPORT', 'view')) {
        throw forbidden('Bạn không có quyền xem thẻ kho.');
      }
      return res.json({ data: getStockCard(q, req.user) });
    }
    if (q.format === 'xlsx') {
      if (!hasPermission(req.user, 'REPORT', 'export') && !hasPermission(req.user, 'STOCK_CARD', 'export')) {
        throw forbidden('Bạn không có quyền xuất Excel thẻ kho.');
      }
      const card = getStockCard(q, req.user);
      const buf = await exp.buildStockCardExcel(card, svc.getCompanyInfo());
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="S12-DN-${card.item.code}.xlsx"`);
      return res.send(buf);
    }
    if (
      !hasPermission(req.user, 'REPORT', 'print') &&
      !hasPermission(req.user, 'REPORT', 'export') &&
      !hasPermission(req.user, 'STOCK_CARD', 'print') &&
      !hasPermission(req.user, 'STOCK_CARD', 'export')
    ) {
      throw forbidden('Bạn không có quyền in / xuất PDF thẻ kho.');
    }
    const card = getStockCard(q, req.user);
    const pdf = await exp.buildStockCardPdf(card, svc.getCompanyInfo());
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="S12-DN-${card.item.code}.pdf"`);
    return res.send(pdf);
  }),
);

// 3. Báo cáo Nhập – Xuất – Tồn (JSON / Excel / PDF)
router.get(
  '/reports/inventory-summary',
  asyncHandler(async (req, res) => {
    const q = inventorySummaryQuery.parse(req.query);
    const { from, to } = resolveSummaryDates(q);

    if (q.format === 'json') {
      if (!hasPermission(req.user, 'REPORT', 'view')) {
        throw forbidden('Bạn không có quyền xem báo cáo nhập – xuất – tồn.');
      }
      return res.json({ data: svc.getInventorySummary({ ...q, from, to }, req.user) });
    }
    if (q.format === 'xlsx') {
      if (!hasPermission(req.user, 'REPORT', 'export')) {
        throw forbidden('Bạn không có quyền xuất Excel báo cáo.');
      }
      const summary = svc.getInventorySummary({ ...q, from, to }, req.user);
      const buf = await exp.buildInventorySummaryExcel(summary);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="NXT-${from}-${to}.xlsx"`);
      return res.send(buf);
    }
    if (!hasPermission(req.user, 'REPORT', 'print') && !hasPermission(req.user, 'REPORT', 'export')) {
      throw forbidden('Bạn không có quyền in / xuất PDF báo cáo.');
    }
    const summary = svc.getInventorySummary({ ...q, from, to }, req.user);
    const pdf = await exp.buildInventorySummaryPdf(summary);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="NXT-${from}-${to}.pdf"`);
    return res.send(pdf);
  }),
);

export default router;
