import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cookieParser from 'cookie-parser';
import { config } from './config/index.js';
import { errorHandler, apiNotFound } from './middlewares/errorHandler.js';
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
import qrOpsRoutes from './modules/qrOps/routes.js';
import excelOnlineRoutes from './modules/excelOnline/routes.js';
import sensorsRoutes, { sensorIngestRouter } from './modules/sensors/routes.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());

  app.get('/api/health', (req, res) => res.json({ data: { ok: true } }));
  // Endpoint công khai nhận số đo cảm biến bằng khóa API riêng của thiết bị (Phần F)
  app.use('/api', sensorIngestRouter);
  app.use('/api/auth', authRoutes);
  app.use('/api/periods', periodRoutes);
  // Quản trị: /api/users, /api/roles, /api/approval-configs, /api/audit-logs, /api/backups, /api/company-info
  app.use('/api', adminRoutes);
  // Danh mục: /api/warehouses, /zones, /bins, /item-groups, /units, /items, /boms, /partners, /lots, /scan, /labels, /imports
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
  // GĐ6: Tính giá xuất kho & Báo cáo (01-VT, 02-VT, S12-DN, NXT)
  app.use('/api', costingRoutes);
  app.use('/api', reportsRoutes);
  // GĐ6B: Sơ đồ kho (POG layout), QR vận hành, Excel Online (Microsoft 365) & Cảm biến nhiệt độ/độ ẩm
  // Lưu ý: sensorsRoutes đặt sau các route cần cookie? Không, chỉ POST /sensor-readings dùng X-Sensor-Key; đặt vào cuối /api
  app.use('/api', layoutRoutes);
  app.use('/api', qrOpsRoutes);
  app.use('/api', excelOnlineRoutes);
  app.use('/api', sensorsRoutes);

  app.use('/api', apiNotFound);

  // Bản build production: phục vụ luôn giao diện từ client/dist
  if (fs.existsSync(config.clientDist)) {
    app.use(express.static(config.clientDist));
    app.get('*', (req, res) => res.sendFile(path.join(config.clientDist, 'index.html')));
  }

  app.use(errorHandler);
  return app;
}
