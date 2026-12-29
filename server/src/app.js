import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cookieParser from 'cookie-parser';
import { config } from './config/index.js';
import { errorHandler, apiNotFound } from './middlewares/errorHandler.js';
import { rejectDamagedText } from './middlewares/textIntegrity.js';
import authRoutes from './modules/auth/routes.js';
import adminRoutes from './modules/admin/routes.js';
import periodRoutes from './modules/periods/routes.js';
import catalogRoutes from './modules/catalog/routes.js';
import inventoryRoutes from './modules/inventory/routes.js';
import productionRoutes from './modules/production/routes.js';
import stocktakeRoutes from './modules/stocktake/routes.js';
import purchasingRoutes from './modules/purchasing/routes.js';
import salesRoutes from './modules/sales/routes.js';
import invoiceRoutes from './modules/invoices/routes.js';
import costingRoutes from './modules/costing/routes.js';
import reportsRoutes from './modules/reports/routes.js';
import layoutRoutes from './modules/layout/routes.js';
import documentsRoutes from './modules/documents/routes.js';
import documentSearchRoutes from './modules/documents/searchRoutes.js';
import dashboardRoutes from './modules/dashboard/routes.js';
import qrRoutes from './modules/qr/routes.js';
import operationsRoutes from './modules/operations/routes.js';
import warehouseControlRoutes from './modules/operations/controlRoutes.js';
import aiRoutes from './modules/ai/routes.js';
import operationsDashboardRoutes from './modules/dashboard/operationsRoutes.js';
import registersRoutes from './modules/registers/routes.js';
import toolCostRoutes from './modules/registers/toolCostRoutes.js';
import commercialRoutes from './modules/registers/commercialRoutes.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());
  app.use('/api', rejectDamagedText);

  app.get('/api/health', (req, res) => res.json({ data: { ok: true } }));
  app.use('/api/auth', authRoutes);
  app.use('/api/periods', periodRoutes);
  // Quản trị: /api/users, /api/roles, /api/approval-configs, /api/audit-logs, /api/backups, /api/company-info
  app.use('/api', adminRoutes);
  // Danh mục: /api/warehouses, /zones, /bins, /item-groups, /units, /items, /boms, /partners, /lots, /labels/locations, /imports
  app.use('/api', catalogRoutes);
  // Lõi kho: /api/inventory-documents, /transfer-discrepancies, /suggestions/*, /stock/*, /approvals/pending, /reports/stock-card
  app.use('/api', inventoryRoutes);
  // GĐ4: Lệnh sản xuất & Kiểm kê
  app.use('/api', productionRoutes);
  app.use('/api', stocktakeRoutes);
  // GĐ5: Đơn mua, Đơn bán, Hóa đơn & đối chiếu
  app.use('/api', purchasingRoutes);
  app.use('/api', salesRoutes);
  app.use('/api', invoiceRoutes);
  // GĐ6: Tính giá xuất kho & Báo cáo (01-VT, 02-VT, S12-DN, NXT, Tồn theo vị trí)
  app.use('/api', costingRoutes);
  app.use('/api', reportsRoutes);
  // GĐ6B & GĐ6D: Sơ đồ kho (POG layout, Excel 50cm/ô, khuôn viên Excel 1m/ô, POG Phần G)
  app.use('/api', layoutRoutes);
  // GĐ6C: Tham chiếu chứng từ 2 chiều, cấu hình cột danh sách, in hàng loạt & xuất Excel danh sách
  app.use('/api', documentsRoutes);
  app.use('/api', documentSearchRoutes);
  app.use('/api', dashboardRoutes);
  // GĐ10: Quét mã QR qua Webcam laptop và tệp ảnh QR, sinh ảnh/tem QR khổ lớn & nhật ký quét
  app.use('/api', qrRoutes);
  // GĐ10 mở rộng vận hành: Kiểm soát nhiệt độ/độ ẩm, an toàn PCCC, hàng hư hỏng, bàn giao ca & điều phối giao nhận
  app.use('/api', operationsRoutes);
  app.use('/api', warehouseControlRoutes);
  // GĐ10+GĐ7: Tìm kiếm thông minh AI & Dashboard / Biểu đồ kho
  app.use('/api', aiRoutes);
  app.use('/api', operationsDashboardRoutes);
  app.use('/api/registers', registersRoutes);
  app.use('/api/tool-costs', toolCostRoutes);
  app.use('/api/commercial', commercialRoutes);

  app.use('/api', apiNotFound);

  // Bản build production: phục vụ luôn giao diện từ client/dist
  if (fs.existsSync(config.clientDist)) {
    app.use(express.static(config.clientDist));
    app.get('*', (req, res) => res.sendFile(path.join(config.clientDist, 'index.html')));
  }

  app.use(errorHandler);
  return app;
}
