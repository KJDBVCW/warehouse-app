import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.js';
import { requirePermission, asyncHandler } from '../../middlewares/permission.js';
import * as svc from './service.js';

const router = Router();
router.use(requireAuth);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
const idOf = (req) => z.coerce.number().int().positive().parse(req.params.id);

// Kết nối tài khoản Microsoft 365 của người dùng
router.get('/ms365/status', (req, res) => res.json({ data: svc.getMs365Status(req.user) }));
router.get('/ms365/auth-url', (req, res) => res.json({ data: svc.getMs365AuthUrl(req.user) }));
router.post(
  '/ms365/callback',
  asyncHandler(async (req, res) => {
    const body = z.object({ code: z.string().trim().min(1) }).parse(req.body ?? {});
    res.json({ data: await svc.completeMs365Callback(body, req.user, req.ip) });
  }),
);
router.delete('/ms365/disconnect', (req, res) => {
  svc.disconnectMs365(req.user, req.ip);
  res.json({ data: { ok: true } });
});

// Tải tệp Excel sơ đồ kho về máy (dự phòng khi mất kết nối Microsoft 365)
router.get(
  '/layout/warehouses/:id/excel/download',
  requirePermission('CAT_WAREHOUSE', 'view'),
  asyncHandler(async (req, res) => {
    const { buffer, fileName } = await svc.downloadLayoutExcel(idOf(req), req.user);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(buffer);
  }),
);

// Thông tin liên kết & lịch sử nhập Excel sơ đồ của kho
router.get('/layout/warehouses/:id/excel-online', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  res.json({ data: svc.getWarehouseExcelLink(idOf(req), req.user) });
});

// Xuất sơ đồ kho lên Excel Online (Microsoft 365)
router.post(
  '/layout/warehouses/:id/excel-online/export',
  requirePermission('CAT_WAREHOUSE', 'update'),
  asyncHandler(async (req, res) => {
    res.json({ data: await svc.exportLayoutToExcelOnline(idOf(req), req.user, req.ip) });
  }),
);

// Xem trước thay đổi từ Excel Online (so sánh trước/sau + kiểm tra ràng buộc, chưa ghi)
router.post(
  '/layout/warehouses/:id/excel-online/preview',
  requirePermission('CAT_WAREHOUSE', 'update'),
  asyncHandler(async (req, res) => {
    res.json({ data: await svc.previewFromExcelOnline(idOf(req), req.user) });
  }),
);

// Xác nhận áp dụng thay đổi từ Excel Online (1 transaction)
router.post(
  '/layout/warehouses/:id/excel-online/apply',
  requirePermission('CAT_WAREHOUSE', 'update'),
  asyncHandler(async (req, res) => {
    res.json({ data: await svc.applyFromExcelOnline(idOf(req), req.user, req.ip) });
  }),
);

// Dự phòng: xem trước & áp dụng từ tệp Excel tải lên từ máy
router.post(
  '/layout/warehouses/:id/excel/preview',
  requirePermission('CAT_WAREHOUSE', 'update'),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    res.json({ data: await svc.previewFromUploadedExcel(idOf(req), req.file, req.user) });
  }),
);

router.post(
  '/layout/warehouses/:id/excel/apply',
  requirePermission('CAT_WAREHOUSE', 'update'),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    res.json({ data: await svc.applyFromUploadedExcel(idOf(req), req.file, req.user, req.ip) });
  }),
);

export default router;
