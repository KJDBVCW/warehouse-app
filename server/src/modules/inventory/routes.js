import { attachDocumentLineTable } from '../documents/lineTables.js';
import { saveDocumentWithFields } from '../documents/extraFields.js';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.js';
import { requirePermission } from '../../middlewares/permission.js';
import { parsePaging, pageResult } from '../../core/paging.js';
import * as s from './schema.js';
import * as svc from './service.js';
import * as tr from './transfers.js';
import * as sug from './suggestions.js';
import * as att from './attachments.js';

const router = Router();
router.use(requireAuth);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: att.MAX_ATTACHMENT_BYTES, files: 1 } });
const idOf = (req, param = 'id') => z.coerce.number().int().positive().parse(req.params[param]);

// ---------- Chứng từ kho (NK, XK, CK, LR, DK) ----------

router.get('/inventory-documents', (req, res) => {
  const paging = parsePaging(req.query);
  const filters = s.listDocsQuery.parse(req.query);
  const { rows, total, filteredTotalAmount } = svc.listDocuments(filters, paging, req.user);
  res.json(pageResult(rows, total, paging, { filteredTotalAmount }));
});

router.get('/inventory-documents/:id', (req, res) => {
  res.json({ data: attachDocumentLineTable(svc.getDocument(idOf(req), req.user)) });
});

router.get('/inventory-documents/:id/returnable', (req, res) => {
  res.json({ data: svc.getDocumentReturnableLines(idOf(req), req.user) });
});

router.post('/inventory-documents', (req, res) => {
  const input = s.createDocSchema.parse(req.body);
  res.status(201).json({ data: saveDocumentWithFields(req, null, () => svc.createDocument(input, req.user, req.ip)) });
});

router.put('/inventory-documents/:id', (req, res) => {
  const input = s.updateDocSchema.parse(req.body);
  res.json({ data: saveDocumentWithFields(req, null, () => svc.updateDocument(idOf(req), input, req.user, req.ip)) });
});

router.post('/inventory-documents/:id/submit', (req, res) => {
  const body = s.docActionSchema.parse(req.body ?? {});
  res.json({ data: svc.submitInventoryDoc(idOf(req), body, req.user, req.ip) });
});

router.post('/inventory-documents/:id/approve', (req, res) => {
  const body = s.docActionSchema.parse(req.body ?? {});
  res.json({ data: svc.approveInventoryDoc(idOf(req), body, req.user, req.ip) });
});

router.post('/inventory-documents/:id/reject', (req, res) => {
  const body = s.docActionSchema.parse(req.body ?? {});
  res.json({ data: svc.rejectInventoryDoc(idOf(req), body, req.user, req.ip) });
});

router.post('/inventory-documents/:id/cancel', (req, res) => {
  const body = s.docActionSchema.parse(req.body ?? {});
  res.json({ data: svc.cancelInventoryDoc(idOf(req), body, req.user, req.ip) });
});

router.post('/inventory-documents/:id/unpost', (req, res) => {
  const body = s.docActionSchema.parse(req.body ?? {});
  res.json({ data: svc.unpostInventoryDoc(idOf(req), body, req.user, req.ip) });
});

// ---------- GĐ4: Bước nhận chuyển kho & Biên bản chênh lệch ----------

router.post('/inventory-documents/:id/receive', (req, res) => {
  const body = s.receiveTransferSchema.parse(req.body ?? {});
  res.json({ data: tr.receiveTransferDocument(idOf(req), body, req.user, req.ip) });
});

router.get('/transfer-discrepancies', (req, res) => {
  const filters = s.discrepancyListQuery.parse(req.query);
  if (req.query.page !== undefined || req.query.pageSize !== undefined) {
    const paging = parsePaging(req.query);
    const { rows, total } = tr.listTransferDiscrepancies(filters, req.user, paging);
    return res.json(pageResult(rows, total, paging));
  }
  return res.json({ data: tr.listTransferDiscrepancies(filters, req.user) });
});

router.get('/transfer-discrepancies/:id', (req, res) => {
  res.json({ data: tr.getTransferDiscrepancy(idOf(req), req.user) });
});

router.post('/transfer-discrepancies/:id/resolve', (req, res) => {
  const body = s.resolveDiscrepancySchema.parse(req.body ?? {});
  res.json({ data: tr.resolveTransferDiscrepancy(idOf(req), body, req.user, req.ip) });
});

// ---------- TV7: Lịch sử chứng từ (chỉ đọc – TV8: không có PUT/DELETE) ----------

router.get('/inventory-documents/:id/history', (req, res) => {
  res.json({ data: svc.getDocumentHistory(idOf(req), req.user) });
});

// ---------- B8: Đính kèm tệp trên chứng từ & TV6: tải file Excel gốc ----------

router.get('/inventory-documents/:id/attachments', (req, res) => {
  res.json({ data: att.listAttachments(idOf(req), req.user) });
});

router.post('/inventory-documents/:id/attachments', upload.single('file'), (req, res) => {
  res.status(201).json({ data: att.addAttachment(idOf(req), req.file, req.user, req.ip) });
});

router.get('/inventory-documents/:id/attachments/:attId/download', (req, res) => {
  const file = att.getAttachmentDownload(idOf(req), idOf(req, 'attId'), req.user);
  res.setHeader('Content-Type', file.mimeType);
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.originalName)}`);
  res.sendFile(file.fullPath);
});

router.delete('/inventory-documents/:id/attachments/:attId', (req, res) => {
  const reason = req.body?.reason ?? req.body?.comment ?? '';
  att.deleteAttachment(idOf(req), idOf(req, 'attId'), reason, req.user, req.ip);
  res.json({ data: { ok: true } });
});

router.get('/inventory-documents/:id/import-file', (req, res) => {
  const file = att.getDocImportFile(idOf(req), req.user);
  res.setHeader('Content-Type', file.mimeType);
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.originalName)}`);
  res.sendFile(file.fullPath);
});

// ---------- Gợi ý Putaway, FEFO, Định mức lắp ráp, Tồn khả dụng & Hàng đang vận chuyển ----------

router.get('/suggestions/putaway', (req, res) => {
  const q = s.putawayQuery.parse(req.query);
  res.json({ data: sug.suggestPutaway(q, req.user) });
});

router.get('/suggestions/picking', (req, res) => {
  const q = s.pickingQuery.parse(req.query);
  res.json({ data: sug.suggestPicking(q, req.user) });
});

router.get('/suggestions/assembly-bom', (req, res) => {
  const q = s.assemblyBomQuery.parse(req.query);
  res.json({ data: sug.suggestAssemblyBom(q) });
});

router.get('/stock/available', (req, res) => {
  const q = s.availableQuery.parse(req.query);
  res.json({ data: sug.getAvailableStock(q, req.user) });
});

router.get('/stock/in-transit', (req, res) => {
  const q = s.inTransitQuery.parse(req.query);
  res.json({ data: tr.getInTransitStock(q, req.user) });
});

router.get('/stock/lots', (req, res) => {
  const { itemId } = z.object({ itemId: z.coerce.number().int().positive() }).parse(req.query);
  res.json({ data: sug.listLotsForSelect(itemId) });
});

router.get('/stock/lots/suggest-code', (req, res) => {
  const { date } = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(req.query);
  res.json({ data: sug.suggestLotCode(date) });
});

router.get('/stock/lots/expiring', (req, res) => {
  const q = z
    .object({
      warehouseId: z.coerce.number().int().positive().optional(),
      days: z.coerce.number().int().min(0).max(3650).optional(),
      asOfDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    })
    .parse(req.query);
  res.json({ data: sug.listExpiringLots(q, req.user) });
});

// ---------- Danh sách chờ duyệt của tôi (MH25) ----------

router.get('/approvals/pending', (req, res) => {
  const { scope } = z.object({ scope: z.enum(['mine', 'all']).default('mine') }).parse(req.query);
  res.json({ data: svc.listPendingApprovals(req.user, { overview: scope === 'all' }) });
});

export default router;
