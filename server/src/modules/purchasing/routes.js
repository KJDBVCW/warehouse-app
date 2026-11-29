import { attachDocumentLineTable } from '../documents/lineTables.js';
import { saveDocumentWithFields } from '../documents/extraFields.js';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.js';
import { parsePaging, pageResult } from '../../core/paging.js';
import {
  MAX_ATTACHMENT_BYTES,
  addEntityAttachment,
  deleteEntityAttachment,
  getEntityAttachmentDownload,
  listEntityAttachments,
} from '../../core/attachments.js';
import * as s from './schema.js';
import * as svc from './service.js';

const router = Router();
router.use(requireAuth);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_ATTACHMENT_BYTES, files: 1 } });
const idOf = (req, param = 'id') => z.coerce.number().int().positive().parse(req.params[param]);

router.get('/purchase-orders', (req, res) => {
  const paging = parsePaging(req.query);
  const filters = s.listPurchaseOrdersQuery.parse(req.query);
  const { rows, total, filteredTotalAmount } = svc.listPurchaseOrders(filters, paging, req.user);
  res.json(pageResult(rows, total, paging, { filteredTotalAmount }));
});

router.get('/purchase-orders/:id', (req, res) => {
  res.json({ data: attachDocumentLineTable(svc.getPurchaseOrder(idOf(req), req.user), 'DMH') });
});

router.get('/purchase-orders/:id/remaining', (req, res) => {
  res.json({ data: svc.getPurchaseOrderRemaining(idOf(req), req.user) });
});

router.post('/purchase-orders', (req, res) => {
  const input = s.createPurchaseOrderSchema.parse(req.body);
  res.status(201).json({ data: saveDocumentWithFields(req, 'DMH', () => svc.createPurchaseOrder(input, req.user, req.ip)) });
});

router.put('/purchase-orders/:id', (req, res) => {
  const input = s.updatePurchaseOrderSchema.parse(req.body);
  res.json({ data: saveDocumentWithFields(req, 'DMH', () => svc.updatePurchaseOrder(idOf(req), input, req.user, req.ip)) });
});

router.post('/purchase-orders/:id/submit', (req, res) => {
  const body = s.orderActionSchema.parse(req.body ?? {});
  res.json({ data: svc.submitPurchaseOrder(idOf(req), body, req.user, req.ip) });
});

router.post('/purchase-orders/:id/approve', (req, res) => {
  const body = s.orderActionSchema.parse(req.body ?? {});
  res.json({ data: svc.approvePurchaseOrder(idOf(req), body, req.user, req.ip) });
});

router.post('/purchase-orders/:id/reject', (req, res) => {
  const body = s.orderActionSchema.parse(req.body ?? {});
  res.json({ data: svc.rejectPurchaseOrder(idOf(req), body, req.user, req.ip) });
});

router.post('/purchase-orders/:id/cancel', (req, res) => {
  const body = s.orderActionSchema.parse(req.body ?? {});
  res.json({ data: svc.cancelPurchaseOrder(idOf(req), body, req.user, req.ip) });
});

router.get('/purchase-orders/:id/history', (req, res) => {
  res.json({ data: svc.getPurchaseOrderHistory(idOf(req), req.user) });
});

router.get('/purchase-orders/:id/attachments', (req, res) => {
  res.json({ data: listEntityAttachments('purchase_orders', idOf(req), req.user) });
});

router.post('/purchase-orders/:id/attachments', upload.single('file'), (req, res) => {
  res.status(201).json({ data: addEntityAttachment('purchase_orders', idOf(req), req.file, req.user, req.ip) });
});

router.get('/purchase-orders/:id/attachments/:attId/download', (req, res) => {
  const file = getEntityAttachmentDownload('purchase_orders', idOf(req), idOf(req, 'attId'), req.user);
  res.setHeader('Content-Type', file.mimeType);
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.originalName)}`);
  res.sendFile(file.fullPath);
});

router.delete('/purchase-orders/:id/attachments/:attId', (req, res) => {
  const reason = req.body?.reason ?? req.body?.comment ?? '';
  deleteEntityAttachment('purchase_orders', idOf(req), idOf(req, 'attId'), reason, req.user, req.ip);
  res.json({ data: { ok: true } });
});

export default router;
