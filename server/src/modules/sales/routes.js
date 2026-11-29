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

router.get('/sales-orders', (req, res) => {
  const paging = parsePaging(req.query);
  const filters = s.listSalesOrdersQuery.parse(req.query);
  const { rows, total, filteredTotalAmount } = svc.listSalesOrders(filters, paging, req.user);
  res.json(pageResult(rows, total, paging, { filteredTotalAmount }));
});

router.get('/sales-orders/:id', (req, res) => {
  res.json({ data: attachDocumentLineTable(svc.getSalesOrder(idOf(req), req.user), 'DBH') });
});

router.get('/sales-orders/:id/remaining', (req, res) => {
  res.json({ data: svc.getSalesOrderRemaining(idOf(req), req.user) });
});

router.post('/sales-orders', (req, res) => {
  const input = s.createSalesOrderSchema.parse(req.body);
  res.status(201).json({ data: saveDocumentWithFields(req, 'DBH', () => svc.createSalesOrder(input, req.user, req.ip)) });
});

router.put('/sales-orders/:id', (req, res) => {
  const input = s.updateSalesOrderSchema.parse(req.body);
  res.json({ data: saveDocumentWithFields(req, 'DBH', () => svc.updateSalesOrder(idOf(req), input, req.user, req.ip)) });
});

router.post('/sales-orders/:id/submit', (req, res) => {
  const body = s.orderActionSchema.parse(req.body ?? {});
  res.json({ data: svc.submitSalesOrder(idOf(req), body, req.user, req.ip) });
});

router.post('/sales-orders/:id/approve', (req, res) => {
  const body = s.orderActionSchema.parse(req.body ?? {});
  res.json({ data: svc.approveSalesOrder(idOf(req), body, req.user, req.ip) });
});

router.post('/sales-orders/:id/reject', (req, res) => {
  const body = s.orderActionSchema.parse(req.body ?? {});
  res.json({ data: svc.rejectSalesOrder(idOf(req), body, req.user, req.ip) });
});

router.post('/sales-orders/:id/cancel', (req, res) => {
  const body = s.orderActionSchema.parse(req.body ?? {});
  res.json({ data: svc.cancelSalesOrder(idOf(req), body, req.user, req.ip) });
});

router.get('/sales-orders/:id/history', (req, res) => {
  res.json({ data: svc.getSalesOrderHistory(idOf(req), req.user) });
});

router.get('/sales-orders/:id/attachments', (req, res) => {
  res.json({ data: listEntityAttachments('sales_orders', idOf(req), req.user) });
});

router.post('/sales-orders/:id/attachments', upload.single('file'), (req, res) => {
  res.status(201).json({ data: addEntityAttachment('sales_orders', idOf(req), req.file, req.user, req.ip) });
});

router.get('/sales-orders/:id/attachments/:attId/download', (req, res) => {
  const file = getEntityAttachmentDownload('sales_orders', idOf(req), idOf(req, 'attId'), req.user);
  res.setHeader('Content-Type', file.mimeType);
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.originalName)}`);
  res.sendFile(file.fullPath);
});

router.delete('/sales-orders/:id/attachments/:attId', (req, res) => {
  const reason = req.body?.reason ?? req.body?.comment ?? '';
  deleteEntityAttachment('sales_orders', idOf(req), idOf(req, 'attId'), reason, req.user, req.ip);
  res.json({ data: { ok: true } });
});

export default router;
