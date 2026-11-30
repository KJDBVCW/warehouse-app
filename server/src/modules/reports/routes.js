import { Router } from 'express';
import { z } from 'zod';
import { calendarDate as isoDate } from '../../core/calendarDate.js';
import { requireAuth } from '../../middlewares/auth.js';
import { asyncHandler } from '../../middlewares/permission.js';
import { forbidden } from '../../core/errors/index.js';
import { writeAudit } from '../../core/audit.js';
import { hasPermission } from '../../core/permissions/index.js';
import { getStockCard } from '../inventory/service.js';
import * as svc from './service.js';
import * as exp from './export.js';
import * as locSvc from './stockByLocation.js';
import * as locExp from './stockByLocationExport.js';
import * as agingSvc from './stockAging.js';

const router = Router();
router.use(requireAuth);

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
    const format = z.enum(['xlsx', 'pdf']).default('pdf').parse(req.query.format);
    const data = svc.getVoucherPrintData(idOf(req), form, req.user, format === 'xlsx' ? 'export' : 'print');
    if (format === 'xlsx') {
      const workbook = await exp.buildVoucherExcel(data);
      res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      return res.attachment(`${data.form}-${data.docNo}.xlsx`).send(workbook);
    }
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

// 4. GĐ6D Phần 3 – Báo cáo Tồn theo vị trí (JSON / Excel / PDF) & Xem nguồn chứng từ
const optId = z.coerce.number().int().positive().optional();
const optBool = z
  .union([z.boolean(), z.literal('true'), z.literal('false'), z.literal('1'), z.literal('0')])
  .optional()
  .transform((v) => v === true || v === 'true' || v === '1');

const stockByLocationQuery = z.object({
  warehouseIds: z
    .union([z.string(), z.array(z.coerce.number().int().positive())])
    .optional()
    .transform((v) => {
      if (!v) return undefined;
      if (Array.isArray(v)) return v;
      const arr = String(v)
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);
      return arr.length ? arr : undefined;
    }),
  zoneId: optId,
  rackId: optId,
  binId: optId,
  groupId: optId,
  itemId: optId,
  lotId: optId,
  lotQ: z.string().trim().max(100).optional(),
  asOfDate: isoDate.optional(),
  wrongPogOnly: optBool,
  expiringOrExpiredOnly: optBool,
  expiringWithinDays: z.coerce.number().int().min(0).max(3650).optional(),
  format: z.enum(['json', 'xlsx', 'pdf']).optional().default('json'),
});

router.get(
  '/reports/stock-by-location',
  asyncHandler(async (req, res) => {
    const q = stockByLocationQuery.parse(req.query);
    if (q.format === 'json') {
      if (!hasPermission(req.user, 'REPORT', 'view')) {
        throw forbidden('Bạn không có quyền xem báo cáo tồn theo vị trí.');
      }
      return res.json({ data: locSvc.getStockByLocation(q, req.user) });
    }
    if (q.format === 'xlsx') {
      if (!hasPermission(req.user, 'REPORT', 'export')) {
        throw forbidden('Bạn không có quyền xuất Excel báo cáo.');
      }
      const report = locSvc.getStockByLocation(q, req.user);
      locSvc.assertLocationReportExportable(report);
      const buf = await locExp.buildStockByLocationExcel(report);
      writeAudit({
        userId: req.user.id,
        action: 'REPORT_LOCATION_EXPORT',
        entity: 'reports',
        entityId: 0,
        after: {
          format: 'xlsx',
          asOfDate: report.asOfDate,
          filterSummary: report.filterSummary,
          filters: q,
          rowCount: report.totalRows,
          exportedAt: new Date().toISOString(),
        },
        ip: req.ip,
      });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="Ton-theo-vi-tri-${report.asOfDate}.xlsx"`);
      return res.send(buf);
    }
    if (!hasPermission(req.user, 'REPORT', 'print') && !hasPermission(req.user, 'REPORT', 'export')) {
      throw forbidden('Bạn không có quyền in / xuất PDF báo cáo.');
    }
    const report = locSvc.getStockByLocation(q, req.user);
    locSvc.assertLocationReportExportable(report);
    const pdf = await locExp.buildStockByLocationPdf(report, req.user);
    writeAudit({
      userId: req.user.id,
      action: 'REPORT_LOCATION_EXPORT',
      entity: 'reports',
      entityId: 0,
      after: {
        format: 'pdf',
        asOfDate: report.asOfDate,
        filterSummary: report.filterSummary,
        filters: q,
        rowCount: report.totalRows,
        exportedAt: new Date().toISOString(),
      },
      ip: req.ip,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="Ton-theo-vi-tri-${report.asOfDate}.pdf"`);
    return res.send(pdf);
  }),
);

router.get('/reports/stock-by-location/sources', (req, res) => {
  const q = z
    .object({
      warehouseId: z.coerce.number().int().positive(),
      binId: z.coerce.number().int().positive(),
      itemId: z.coerce.number().int().positive(),
      lotId: z.coerce.number().int().positive().optional(),
      asOfDate: isoDate.optional(),
    })
    .parse(req.query);
  res.json({ data: locSvc.getStockLocationSources(q, req.user) });
});

// ---------- Báo cáo Tuổi tồn kho & Hàng chậm luân chuyển (Tuần 5) ----------

const stockAgingQuery = z.object({
  warehouseId: optId,
  itemId: optId,
  asOfDate: isoDate.optional(),
  slowDays: z.coerce.number().int().min(1).max(3650).optional().default(60),
  expiringWithinDays: z.coerce.number().int().min(1).max(3650).optional().default(30),
  slowOnly: optBool,
  bucket: z.enum(['0-30', '31-60', '61-90', '>90']).optional(),
  q: z.string().trim().max(100).optional(),
  format: z.enum(['json', 'xlsx']).optional().default('json'),
});

router.get(
  '/reports/stock-aging',
  asyncHandler(async (req, res) => {
    const q = stockAgingQuery.parse(req.query);
    if (q.format === 'xlsx') {
      if (!hasPermission(req.user, 'REPORT', 'export')) {
        throw forbidden('Bạn không có quyền xuất Excel báo cáo.');
      }
      const report = agingSvc.getStockAgingReport(q, req.user);
      const buf = await agingSvc.buildStockAgingExcel(report);
      writeAudit({
        userId: req.user.id,
        action: 'REPORT_AGING_EXPORT',
        entity: 'reports',
        entityId: 0,
        after: { format: 'xlsx', asOfDate: report.asOfDate, slowDays: report.slowDays, rowCount: report.rows.length },
        ip: req.ip,
      });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="Tuoi-ton-kho-${report.asOfDate}.xlsx"`);
      return res.send(buf);
    }
    if (!hasPermission(req.user, 'REPORT', 'view')) {
      throw forbidden('Bạn không có quyền xem báo cáo tuổi tồn kho.');
    }
    return res.json({ data: agingSvc.getStockAgingReport(q, req.user) });
  }),
);

export default router;
