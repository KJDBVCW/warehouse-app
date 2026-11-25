import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.js';
import { requirePermission, asyncHandler } from '../../middlewares/permission.js';
import * as s from './schema.js';
import * as svc from './service.js';
import * as exp from './export.js';

const router = Router();
router.use(requireAuth);

const idOf = (req) => z.coerce.number().int().positive().parse(req.params.id);

// A0.1 & A2: Sơ đồ tổng quan các kho trong nhà máy
router.get('/layout/overview', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  res.json({ data: svc.getFactoryOverview(req.user) });
});

// A0.2, A0.3, A3: Mặt bằng kho + mặt đứng kệ (planogram) + lọc/tô sáng
router.get('/layout/warehouses/:id', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  const filters = s.floorPlanQuerySchema.parse(req.query);
  res.json({ data: svc.getWarehouseFloorPlan(idOf(req), filters, req.user) });
});

// A0.4 & A3: Chi tiết ô
router.get('/layout/bins/:id', requirePermission('CAT_WAREHOUSE', 'view'), (req, res) => {
  res.json({ data: svc.getBinDetail(idOf(req), req.user) });
});

// A4: Sinh sơ đồ POG layout – Xem trước (không ghi gì) & Xác nhận (1 transaction)
router.post('/layout/generate/preview', requirePermission('CAT_WAREHOUSE', 'update'), (req, res) => {
  const input = s.generateLayoutSchema.parse(req.body ?? {});
  res.json({ data: svc.previewGenerateLayout(input, req.user) });
});

router.post('/layout/generate/commit', requirePermission('CAT_WAREHOUSE', 'update'), (req, res) => {
  const input = s.generateLayoutSchema.parse(req.body ?? {});
  res.status(201).json({ data: svc.commitGenerateLayout(input, req.user, req.ip) });
});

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
