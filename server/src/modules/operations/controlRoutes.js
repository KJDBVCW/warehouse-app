import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.js';
import { asyncHandler, requirePermission } from '../../middlewares/permission.js';
import { writeAudit } from '../../core/audit.js';
import * as s from './controlSchema.js';
import * as svc from './controlService.js';

const router = Router();
router.use(requireAuth);
const idOf = (req) => z.coerce.number().int().positive().parse(req.params.id);

// ---------- 1. Kiểm tra nhiệt độ & độ ẩm theo khu ----------
router.get('/ops/env-checks', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  res.json({ data: svc.listEnvChecks(s.listEnvChecksQuery.parse(req.query), req.user) });
});

router.post('/ops/env-checks', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  res.status(201).json({ data: svc.createEnvCheck(s.createEnvCheckSchema.parse(req.body), req.user, req.ip) });
});

// ---------- 2. Checklist an toàn kho & PCCC ----------
router.get('/ops/safety-checks', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  res.json({ data: svc.listSafetyChecks(s.listSafetyChecksQuery.parse(req.query), req.user) });
});

router.post('/ops/safety-checks', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  res.status(201).json({ data: svc.createSafetyCheck(s.createSafetyCheckSchema.parse(req.body), req.user, req.ip) });
});

router.post('/ops/safety-checks/:id/action', requirePermission('CAT_WAREHOUSE', 'update'), (req, res) => {
  res.json({ data: svc.updateSafetyAction(idOf(req), s.updateSafetyActionSchema.parse(req.body), req.user, req.ip) });
});

// ---------- 3. Ghi nhận & phân loại hàng hư hỏng ----------
router.get('/ops/damage-reports', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  res.json({ data: svc.listDamageReports(s.listDamageReportsQuery.parse(req.query), req.user) });
});

router.post('/ops/damage-reports', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  res.status(201).json({ data: svc.createDamageReport(s.createDamageReportSchema.parse(req.body), req.user, req.ip) });
});

router.post('/ops/damage-reports/:id/resolve', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  res.json({ data: svc.resolveDamageReport(idOf(req), s.resolveDamageReportSchema.parse(req.body), req.user, req.ip) });
});

router.post('/ops/damage-reports/:id/cancel', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  const { reason } = s.cancelWithReasonSchema.parse(req.body);
  res.json({ data: svc.cancelDamageReport(idOf(req), reason, req.user, req.ip) });
});

// ---------- Báo cáo kiểm soát kho tổng hợp (JSON / Excel) ----------
router.get(
  '/ops/control-summary',
  requirePermission('CAT_WAREHOUSE', 'view'),
  asyncHandler(async (req, res) => {
    const format = req.query.format === 'xlsx' ? 'xlsx' : 'json';
    const filters = s.listEnvChecksQuery.parse(req.query);
    const summary = svc.getControlSummary(filters, req.user);
    if (format === 'xlsx') {
      const buf = await svc.buildControlSummaryExcel(summary);
      writeAudit({
        userId: req.user.id,
        action: 'OPS_CONTROL_EXPORT',
        entity: 'operations',
        after: { format: 'xlsx', filters },
        ip: req.ip,
      });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="Bao-cao-kiem-soat-kho.xlsx"');
      return res.send(buf);
    }
    return res.json({ data: summary });
  }),
);

// ---------- 4. Bàn giao ca kho vận ----------
router.get('/ops/handovers/preview', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  const { warehouseId } = z.object({ warehouseId: z.coerce.number().int().positive('Chọn kho.') }).parse(req.query);
  res.json({ data: svc.buildHandoverSnapshot(warehouseId, req.user) });
});

router.get('/ops/handovers', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  res.json({ data: svc.listHandovers(s.listHandoversQuery.parse(req.query), req.user) });
});

router.post('/ops/handovers', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  res.status(201).json({ data: svc.createHandover(s.createHandoverSchema.parse(req.body), req.user, req.ip) });
});

router.post('/ops/handovers/:id/confirm', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  res.json({ data: svc.confirmHandover(idOf(req), s.confirmHandoverSchema.parse(req.body ?? {}), req.user, req.ip) });
});

router.post('/ops/handovers/:id/cancel', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  const { reason } = s.cancelWithReasonSchema.parse(req.body);
  res.json({ data: svc.cancelHandover(idOf(req), reason, req.user, req.ip) });
});

// ---------- 5. Điều phối vận chuyển & giao nhận (Tuần 6) ----------
router.get('/ops/delivery-trips/available-issues', requirePermission('INV_ISSUE', 'view'), (req, res) => {
  const { warehouseId } = z.object({ warehouseId: z.coerce.number().int().positive().optional() }).parse(req.query);
  res.json({ data: svc.listAvailableIssuesForDelivery(warehouseId ?? null, req.user) });
});

router.get(
  '/ops/delivery-trips/report',
  requirePermission('INV_ISSUE', 'view'),
  asyncHandler(async (req, res) => {
    const format = req.query.format === 'xlsx' ? 'xlsx' : 'json';
    const filters = s.listDeliveryTripsQuery.parse(req.query);
    const report = svc.getDeliveryReport(filters, req.user);
    if (format === 'xlsx') {
      const buf = await svc.buildDeliveryReportExcel(report);
      writeAudit({
        userId: req.user.id,
        action: 'OPS_DELIVERY_EXPORT',
        entity: 'delivery_trips',
        after: { format: 'xlsx', totalTrips: report.summary.totalTrips },
        ip: req.ip,
      });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="Bao-cao-giao-nhan.xlsx"');
      return res.send(buf);
    }
    return res.json({ data: report });
  }),
);

router.get('/ops/delivery-trips', requirePermission('INV_ISSUE', 'view'), (req, res) => {
  res.json({ data: svc.listDeliveryTrips(s.listDeliveryTripsQuery.parse(req.query), req.user) });
});

router.post('/ops/delivery-trips', requirePermission('INV_ISSUE', 'view'), (req, res) => {
  res.status(201).json({ data: svc.createDeliveryTrip(s.createDeliveryTripSchema.parse(req.body), req.user, req.ip) });
});

router.post('/ops/delivery-trips/:id/status', requirePermission('INV_ISSUE', 'view'), (req, res) => {
  res.json({ data: svc.updateDeliveryTripStatus(idOf(req), s.updateDeliveryTripStatusSchema.parse(req.body), req.user, req.ip) });
});

router.post('/ops/delivery-trips/:id/cancel', requirePermission('INV_ISSUE', 'view'), (req, res) => {
  const { reason } = s.cancelWithReasonSchema.parse(req.body);
  res.json({ data: svc.cancelDeliveryTrip(idOf(req), reason, req.user, req.ip) });
});

const deliveryShortageResSchema = z.object({
  tripDocId: z.coerce.number().int().positive(),
  lineId: z.coerce.number().int().positive(),
  actionType: z.enum(['sales_return', 'reship_issue']),
  qty: z.coerce.number().positive('Số lượng xử lý phải > 0.'),
  docDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  binId: z.coerce.number().int().positive().optional(),
  note: z.string().trim().max(500).optional(),
});

router.post('/ops/delivery-trips/:id/shortage-resolutions', requirePermission('INV_ISSUE', 'view'), (req, res) => {
  const body = deliveryShortageResSchema.parse(req.body);
  res.status(201).json({ data: svc.resolveDeliveryShortage(idOf(req), body, req.user, req.ip) });
});

export default router;
