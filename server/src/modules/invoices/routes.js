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

// Route tĩnh đặt trước /invoices/:id
router.get('/invoices/unmatched', (req, res) => {
  res.json({ data: svc.getUnmatchedInvoicesAndDocs(req.user) });
});

router.get('/invoices', (req, res) => {
  const paging = parsePaging(req.query);
  const filters = s.listInvoicesQuery.parse(req.query);
  const { rows, total, filteredTotalAmount } = svc.listInvoices(filters, paging, req.user);
  res.json(pageResult(rows, total, paging, { filteredTotalAmount }));
});

router.get('/invoices/:id', (req, res) => {
  res.json({ data: attachDocumentLineTable(svc.getInvoice(idOf(req), req.user), 'HD') });
});

router.get('/invoices/:id/linkable-documents', (req, res) => {
  res.json({ data: svc.getLinkableDocumentsForInvoice(idOf(req), req.user) });
});

router.post('/invoices', (req, res) => {
  const input = s.createInvoiceSchema.parse(req.body);
  res.status(201).json({ data: saveDocumentWithFields(req, 'HD', () => svc.createInvoice(input, req.user, req.ip)) });
});

router.put('/invoices/:id', (req, res) => {
  const input = s.updateInvoiceSchema.parse(req.body);
  res.json({ data: saveDocumentWithFields(req, 'HD', () => svc.updateInvoice(idOf(req), input, req.user, req.ip)) });
});

router.post('/invoices/:id/cancel', (req, res) => {
  const body = s.cancelInvoiceSchema.parse(req.body ?? {});
  res.json({ data: svc.cancelInvoice(idOf(req), body, req.user, req.ip) });
});

router.put('/invoices/:id/documents', (req, res) => {
  const body = s.linkDocumentsSchema.parse(req.body ?? {});
  res.json({ data: svc.linkInvoiceDocuments(idOf(req), body, req.user, req.ip) });
});

router.get('/invoices/:id/history', (req, res) => {
  res.json({ data: svc.getInvoiceHistory(idOf(req), req.user) });
});

router.get('/invoices/:id/attachments', (req, res) => {
  res.json({ data: listEntityAttachments('invoices', idOf(req), req.user) });
});

router.post('/invoices/:id/attachments', upload.single('file'), (req, res) => {
  res.status(201).json({ data: addEntityAttachment('invoices', idOf(req), req.file, req.user, req.ip) });
});

router.get('/invoices/:id/attachments/:attId/download', (req, res) => {
  const file = getEntityAttachmentDownload('invoices', idOf(req), idOf(req, 'attId'), req.user);
  res.setHeader('Content-Type', file.mimeType);
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.originalName)}`);
  res.sendFile(file.fullPath);
});

router.delete('/invoices/:id/attachments/:attId', (req, res) => {
  const reason = req.body?.reason ?? req.body?.comment ?? '';
  deleteEntityAttachment('invoices', idOf(req), idOf(req, 'attId'), reason, req.user, req.ip);
  res.json({ data: { ok: true } });
});

export default router;
