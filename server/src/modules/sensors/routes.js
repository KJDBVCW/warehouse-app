import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.js';
import { requirePermission } from '../../middlewares/permission.js';
import * as s from './schema.js';
import * as svc from './service.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
const idOf = (req) => z.coerce.number().int().positive().parse(req.params.id);
const optId = z.coerce.number().int().positive().optional();

// =========================================================================
// 1. Endpoint công khai (xác thực bằng khóa API riêng của thiết bị) – Phần F
//    KHÔNG có API PUT / PATCH / DELETE số đo!
//    Tách router riêng để gắn trước các router `requireAuth` trong app.js.
// =========================================================================
export const sensorIngestRouter = Router();
sensorIngestRouter.post('/sensor-readings', (req, res) => {
  const bearer = req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7).trim() : '';
  const apiKey = req.headers['x-sensor-key'] || bearer || '';
  const input = s.ingestReadingSchema.parse(req.body ?? {});
  res.status(201).json({ data: svc.ingestSensorReading(apiKey, input) });
});

// Các route còn lại yêu cầu đăng nhập người dùng
router.use(requireAuth);

// 2. Danh mục thiết bị đo
router.get('/sensor-devices', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  const f = z.object({ warehouseId: optId, zoneId: optId, status: z.enum(['active', 'inactive', 'revoked']).optional() }).parse(req.query);
  res.json({ data: svc.listDevices(f, req.user) });
});

router.get('/sensor-devices/:id', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  res.json({ data: svc.getDevice(idOf(req), req.user) });
});

router.post('/sensor-devices', requirePermission('CAT_WAREHOUSE', 'create'), (req, res) => {
  res.status(201).json({ data: svc.createDevice(s.createDeviceSchema.parse(req.body ?? {}), req.user, req.ip) });
});

router.put('/sensor-devices/:id', requirePermission('CAT_WAREHOUSE', 'update'), (req, res) => {
  res.json({ data: svc.updateDevice(idOf(req), s.updateDeviceSchema.parse(req.body ?? {}), req.user, req.ip) });
});

router.post('/sensor-devices/:id/revoke', requirePermission('CAT_WAREHOUSE', 'update'), (req, res) => {
  res.json({ data: svc.revokeDeviceKey(idOf(req), req.user, req.ip) });
});

router.post('/sensor-devices/:id/rotate-key', requirePermission('CAT_WAREHOUSE', 'update'), (req, res) => {
  res.json({ data: svc.rotateDeviceKey(idOf(req), req.user, req.ip) });
});

// Công cụ giả lập gửi số đo cho thiết bị (Phần F)
router.post('/sensor-devices/:id/simulate', requirePermission('CAT_WAREHOUSE', 'update'), (req, res) => {
  const input = s.ingestReadingSchema.parse(req.body ?? {});
  res.status(201).json({ data: svc.simulateDeviceReading(idOf(req), input, req.user, req.ip) });
});

// 3. Tra cứu số đo (chỉ đọc), ghi tay dự phòng (append-only) và kiểm tra mất tín hiệu
router.get('/sensor-readings', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  const q = z
    .object({
      warehouseId: optId,
      zoneId: optId,
      source: z.enum(['sensor', 'manual']).optional(),
      from: z.string().optional(),
      to: z.string().optional(),
      limit: z.coerce.number().int().positive().max(1000).optional(),
    })
    .parse(req.query);
  res.json({ data: svc.listReadings(q, req.user) });
});

router.post('/sensor-readings/manual', requirePermission('CAT_WAREHOUSE', 'view'), upload.single('attachment'), (req, res) => {
  const input = s.manualReadingSchema.parse(req.body ?? {});
  res.status(201).json({ data: svc.recordManualReading(input, req.file, req.user, req.ip) });
});

router.get('/sensors/alerts', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  const q = z.object({ warehouseId: optId }).parse(req.query);
  res.json({ data: svc.getSensorAlertsAndTasks(q, req.user) });
});

router.post('/sensors/check-signals', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  const body = z.object({ nowIso: z.string().optional() }).parse(req.body ?? {});
  res.json({ data: svc.evaluateSensorSignals(body.nowIso || new Date().toISOString()) });
});

export default router;
