import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.js';
import { requirePermission, asyncHandler } from '../../middlewares/permission.js';
import * as s from './schema.js';
import * as svc from './service.js';
import * as exp from './export.js';
import * as excel from './excelLayout.js';
import * as factoryExcel from './factoryExcel.js';
import * as pog from './pogReports.js';
import { getWarehouseMap, getWarehouseMapImage, maxMapImageBytes, publishWarehouseMap } from './warehouseMap.js';

const router = Router();
router.use(requireAuth);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
const idOf = (req) => z.coerce.number().int().positive().parse(req.params.id);
const importIdOf = (req) => z.coerce.number().int().positive().parse(req.params.importId);
const mapUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: maxMapImageBytes, files: 1, fields: 1 } });

// GĐ6D Phần 1: Sơ đồ tổng quan khuôn viên nhà máy – chỉ xem và cập nhật qua tệp Excel 1 m/ô (bỏ kéo thả PUT /layout/factory)
router.get('/layout/overview', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  res.json({ data: svc.getFactoryOverview(req.user) });
});

router.get(
  '/layout/factory/excel-template',
  requirePermission('CAT_WAREHOUSE', 'view'),
  asyncHandler(async (req, res) => {
    const { fileName, buffer } = await factoryExcel.exportFactoryExcelTemplate(req.user);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(buffer);
  }),
);

router.post(
  '/layout/factory/excel-upload',
  requirePermission('CAT_WAREHOUSE', 'update'),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const data = await factoryExcel.uploadFactoryExcel(req.file, req.user, req.ip);
    res.json({ data });
  }),
);

router.post('/layout/factory/excel-upload/:importId/confirm', requirePermission('CAT_WAREHOUSE', 'update'), (req, res) => {
  const data = factoryExcel.confirmFactoryExcelUpload(importIdOf(req), req.user, req.ip);
  res.json({ data });
});

router.get('/layout/factory/excel-uploads', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  res.json({ data: factoryExcel.listFactoryExcelUploads() });
});

router.get('/layout/factory/excel-uploads/:importId/download', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  const { fileName, fullPath } = factoryExcel.getFactoryExcelUploadFile(importIdOf(req));
  res.download(fullPath, fileName);
});

// A0.2, A0.3, A3, H3, H4: Mặt bằng kho + mặt đứng kệ (planogram) + lọc/tô sáng
router.get('/layout/warehouses/:id', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  const filters = s.floorPlanQuerySchema.parse(req.query);
  res.json({ data: svc.getWarehouseFloorPlan(idOf(req), filters, req.user) });
});

router.get('/layout/warehouses/:id/map', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  res.json({ data: getWarehouseMap(idOf(req), req.user) });
});

router.get('/layout/warehouses/:id/map/:version/image', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  const version = z.coerce.number().int().positive().parse(req.params.version);
  const image = getWarehouseMapImage(idOf(req), version, req.user);
  res.set({ 'Content-Type': image.mime_type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
  res.send(image.content);
});

router.post('/layout/warehouses/:id/map', requirePermission('CAT_WAREHOUSE', 'update'), mapUpload.single('file'), (req, res) => {
  res.status(201).json({ data: publishWarehouseMap(idOf(req), req.body?.map, req.file, req.user, req.ip) });
});

// A0.4 & A3 & G2: Chi tiết ô & cập nhật POG trực tiếp trên ô
router.get('/layout/bins/:id', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  res.json({ data: svc.getBinDetail(idOf(req), req.user) });
});

router.put('/layout/bins/:id/pog', requirePermission('CAT_WAREHOUSE', 'update'), (req, res) => {
  const input = s.updateBinPogSchema.parse(req.body ?? {});
  res.json({ data: pog.updateBinPog(idOf(req), input.items, req.user, req.ip) });
});

// A4 mới: Tự sinh sơ đồ → CHỈ xem trước & xuất tệp Excel đúng mẫu Phần C (không ghi thẳng vào CSDL)
router.post('/layout/generate/preview', requirePermission('CAT_WAREHOUSE', 'update'), (req, res) => {
  const input = s.generateLayoutSchema.parse(req.body ?? {});
  res.json({ data: svc.previewGenerateLayout(input, req.user) });
});

router.post(
  '/layout/generate/excel',
  requirePermission('CAT_WAREHOUSE', 'update'),
  asyncHandler(async (req, res) => {
    const input = s.generateLayoutSchema.parse(req.body ?? {});
    const { fileName, buffer } = await svc.exportGeneratedLayoutExcel(input, req.user);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(buffer);
  }),
);

// Phần C mới: Tệp mẫu Excel mặt bằng 50cm/ô + Tải lên (xem trước/lỗi theo địa chỉ ô) + Xác nhận + Lịch sử & tải lại tệp cũ
router.get(
  '/layout/excel-template',
  requirePermission('CAT_WAREHOUSE', 'view'),
  asyncHandler(async (req, res) => {
    const warehouseId = z.coerce.number().int().positive('Chọn kho.').parse(req.query.warehouseId);
    const { fileName, buffer } = await excel.exportLayoutExcelTemplate(warehouseId, req.user);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(buffer);
  }),
);

router.post(
  '/layout/warehouses/:id/excel-upload',
  requirePermission('CAT_WAREHOUSE', 'update'),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const data = await excel.uploadLayoutExcel(idOf(req), req.file, req.user, req.ip);
    res.status(data.canConfirm ? 200 : 200).json({ data });
  }),
);

router.post('/layout/warehouses/:id/excel-upload/:importId/confirm', requirePermission('CAT_WAREHOUSE', 'update'), (req, res) => {
  const data = excel.confirmLayoutExcelUpload(idOf(req), importIdOf(req), req.user, req.ip);
  res.json({ data });
});

router.get('/layout/warehouses/:id/excel-uploads', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  res.json({ data: excel.listLayoutExcelUploads(idOf(req), req.user) });
});

router.get('/layout/warehouses/:id/excel-uploads/:importId/download', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  const { fileName, fullPath } = excel.getLayoutExcelUploadFile(idOf(req), importIdOf(req), req.user);
  res.download(fullPath, fileName);
});

// G5: Việc bổ sung hàng
router.get('/layout/replenishment-tasks', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  const q = s.replenishmentQuerySchema.parse(req.query);
  res.json({ data: pog.listReplenishmentTasks(q, req.user) });
});

router.post('/layout/replenishment-tasks/:id/cancel', requirePermission('CAT_WAREHOUSE', 'update'), (req, res) => {
  const { reason } = s.cancelReplenishmentSchema.parse(req.body ?? {});
  res.json({ data: pog.cancelReplenishmentTask(idOf(req), reason, req.user, req.ip) });
});

router.get('/layout/pog-worklist', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  const { warehouseId } = s.pogComplianceQuerySchema.parse(req.query);
  res.json({ data: pog.buildPogWorklist({ warehouseId }, req.user) });
});

// G6 & G4: Báo cáo tuân thủ POG & danh sách Hàng chờ xếp POG (JSON / Excel / PDF)
router.get(
  '/layout/pog-compliance',
  requirePermission('CAT_WAREHOUSE', 'view'),
  asyncHandler(async (req, res) => {
    const q = s.pogComplianceQuerySchema.parse(req.query);
    const report = pog.buildPogComplianceReport(q, req.user);
    if (q.format === 'xlsx') {
      const buf = await pog.buildPogComplianceExcel(report);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="bao-cao-tuan-thu-pog.xlsx"');
      return res.send(buf);
    }
    if (q.format === 'pdf') {
      const pdf = await pog.buildPogCompliancePdf(report);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'inline; filename="bao-cao-tuan-thu-pog.pdf"');
      return res.send(pdf);
    }
    res.json({ data: report });
  }),
);

// A5: Danh sách in phục vụ kiểm kê (từ sơ đồ hoặc từ phiếu kiểm kê đã chụp tồn)
router.get(
  '/layout/stocktake-sheet',
  requirePermission('STOCKTAKE', 'view'),
  asyncHandler(async (req, res) => {
    const q = s.stocktakeSheetQuerySchema.parse(req.query);
    const data = svc.buildStocktakeSheetData(q, req.user, req.ip, q.format);
    if (q.format === 'pdf') {
      const pdf = await exp.buildStocktakeSheetPdf(data);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'inline; filename="danh-sach-kiem-ke.pdf"');
      return res.send(pdf);
    }
    if (q.format === 'xlsx') {
      const buf = await exp.buildStocktakeSheetExcel(data);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="danh-sach-kiem-ke.xlsx"');
      return res.send(buf);
    }
    res.json({ data });
  }),
);

export default router;
