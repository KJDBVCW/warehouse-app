import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.js';
import { asyncHandler } from '../../middlewares/permission.js';
import { parsePaging, pageResult } from '../../core/paging.js';
import * as s from './schema.js';
import * as svc from './service.js';

const router = Router();
router.use(requireAuth);

router.get('/qr/resolve/:code(*)', (req, res) => {
  const opts = s.resolveQrQuerySchema.parse(req.query);
  let code = req.params.code ?? '';
  try {
    code = decodeURIComponent(code);
  } catch {
    // Giữ nguyên nếu Express đã giải mã sẵn
  }
  res.json({ data: svc.resolveQrCode(code, opts, req.user, req.ip) });
});

router.post(
  '/qr/generate-png',
  asyncHandler(async (req, res) => {
    const input = s.generateQrPngSchema.parse(req.body);
    const { buffer, fileName, qrText } = await svc.generateQrPng(input, req.user, req.ip);
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('X-QR-Text', encodeURIComponent(qrText));
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(buffer);
  }),
);

router.post(
  '/qr/generate-sheet',
  asyncHandler(async (req, res) => {
    const input = s.generateQrSheetSchema.parse(req.body);
    const pdf = await svc.generateQrSheetPdf(input, req.user, req.ip);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="tem-qr-kho-lon.pdf"');
    res.send(pdf);
  }),
);

router.get('/qr/logs', (req, res) => {
  const paging = parsePaging(req.query);
  const filters = s.listQrLogsQuerySchema.parse(req.query);
  const { rows, total } = svc.listQrLogs(filters, paging, req.user);
  res.json(pageResult(rows, total, paging));
});

router.get('/qr/targets', (req, res) => {
  const { type, q } = z
    .object({
      type: z.enum(s.QR_ENTITY_TYPES),
      q: z.string().trim().optional(),
    })
    .parse(req.query);
  res.json({ data: svc.listQrTargets(type, q, req.user) });
});

export default router;
