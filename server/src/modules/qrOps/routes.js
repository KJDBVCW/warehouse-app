import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.js';
import * as svc from './service.js';

const router = Router();
router.use(requireAuth);

const idOf = (req) => z.coerce.number().int().positive().parse(req.params.id);

// B1: Tra cứu nhanh kèm tồn kho theo quyền kho & tọa độ tô sáng sơ đồ
router.get('/qr-ops/lookup', (req, res) => {
  const code = z.string().trim().min(1, 'Mã quét trống.').parse(req.query.code);
  res.json({ data: svc.lookupQrDetail(code, req.user) });
});

// B2: Nhập kho – cất hàng kiểm tra ô quét so với Putaway/POG & ĐK bảo quản
router.post('/qr-ops/putaway-check', (req, res) => {
  const input = z
    .object({
      warehouseId: z.coerce.number().int().positive(),
      itemId: z.coerce.number().int().positive(),
      lotId: z.coerce.number().int().positive().nullable().optional().transform((v) => v ?? null),
      binScan: z.string().trim().min(1),
      qty: z.coerce.number().min(0).optional().default(0),
    })
    .parse(req.body ?? {});
  res.json({ data: svc.checkPutawayScan(input, req.user, req.ip) });
});

// B3: Danh sách soạn hàng theo đường đi (FEFO) & quét xác nhận từng dòng
router.get('/inventory-documents/:id/picking-list', (req, res) => {
  res.json({ data: svc.getPickingList(idOf(req), req.user) });
});

router.post('/inventory-documents/:id/scan-confirm', (req, res) => {
  const input = z
    .object({
      lineId: z.coerce.number().int().positive(),
      binScan: z.string().trim().min(1, 'Quét mã ô vị trí (LOC:).'),
      itemOrLotScan: z.string().trim().min(1, 'Quét mã hàng (ITM:) hoặc lô (LOT:).'),
    })
    .parse(req.body ?? {});
  res.json({ data: svc.confirmPickingScan(idOf(req), input, req.user, req.ip) });
});

// B5: Kiểm kê bằng QR – xem hàng trong ô & quét cập nhật/thêm phát sinh khi đếm
router.get('/stocktakes/:id/bin-items', (req, res) => {
  const binCode = z.string().trim().min(1).parse(req.query.binCode ?? req.query.code);
  res.json({ data: svc.getStocktakeBinItems(idOf(req), binCode, req.user) });
});

router.post('/stocktakes/:id/scan-count', (req, res) => {
  const input = z
    .object({
      binScan: z.string().trim().min(1, 'Quét mã ô (LOC:).'),
      itemOrLotScan: z.string().trim().min(1, 'Quét mã hàng/lô.'),
      countedQty: z.coerce.number().min(0, 'SL đếm phải ≥ 0.'),
      reason: z.string().trim().max(300).optional().default(''),
      resolution: z.string().trim().max(300).optional().default(''),
    })
    .parse(req.body ?? {});
  res.json({ data: svc.scanStocktakeCount(idOf(req), input, req.user, req.ip) });
});

// B6: Chuyển vị trí nhanh bằng QR → tạo nháp CK relocate
router.post('/qr-ops/quick-relocate', (req, res) => {
  const input = z
    .object({
      fromBinScan: z.string().trim().min(1, 'Quét ô đi (LOC:).'),
      itemOrLotScan: z.string().trim().min(1, 'Quét hàng hoặc lô.'),
      toBinScan: z.string().trim().min(1, 'Quét ô đến (LOC:).'),
      qty: z.coerce.number().positive('Số lượng phải > 0.'),
      docDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      note: z.string().trim().max(500).optional().default(''),
    })
    .parse(req.body ?? {});
  res.status(201).json({ data: svc.createQuickRelocateFromQr(input, req.user, req.ip) });
});

// Tra cứu nhật ký quét QR
router.get('/qr-ops/logs', (req, res) => {
  const q = z
    .object({
      contextType: z.enum(['picking', 'stocktake', 'putaway', 'receive', 'relocate', 'lookup']).optional(),
      contextId: z.coerce.number().int().positive().optional(),
    })
    .parse(req.query);
  res.json({ data: svc.listQrScanLogs(q, req.user) });
});

export default router;
