import { saveDocumentWithFields } from '../documents/extraFields.js';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.js';
import { asyncHandler } from '../../middlewares/permission.js';
import { forbidden } from '../../core/errors/index.js';
import { hasPermission } from '../../core/permissions/index.js';
import { parsePaging, pageResult } from '../../core/paging.js';
import * as s from './schema.js';
import * as svc from './service.js';
import * as rounds from './rounds.js';
import * as minutes from './minutes.js';
import { comparisonExcel, comparisonPdf } from './roundExport.js';
import { buildStocktakeSheetPdf } from '../layout/export.js';

const router = Router();
router.use(requireAuth);

const idOf = (req) => z.coerce.number().int().positive().parse(req.params.id);
const signedUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 1 } });

router.get('/stocktakes/:id/rounds', (req, res) => res.json({ data: rounds.getRounds(idOf(req), req.user) }));

router.post('/stocktakes/:id/rounds/assign', (req, res) => res.json({ data: rounds.assignRound(idOf(req),
  rounds.roundAssignmentSchema.parse(req.body), req.user, req.ip) }));

router.post('/stocktakes/:id/rounds', signedUpload.single('file'), (req, res) => res.status(201).json({ data: rounds.recordRound(
  idOf(req), req.body?.record, req.file, req.user, req.ip) }));

router.get('/stocktakes/:id/rounds/:recordId/signed', (req, res) => {
  const recordId = z.coerce.number().int().positive().parse(req.params.recordId);
  const file = rounds.getSignedRound(idOf(req), recordId, req.user);
  const ext = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' }[file.signed_mime];
  res.set({ 'Content-Type': file.signed_mime, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
  res.attachment(`phieu-da-ky-${recordId}.${ext}`).send(file.signed_sheet);
});

router.get('/stocktakes/:id/rounds/sheet', asyncHandler(async (req, res) => {
  const data = rounds.getRoundSheet(idOf(req), req.user);
  res.attachment('phieu-dem-kiem-ke.pdf').type('application/pdf').send(await buildStocktakeSheetPdf(data));
}));

router.get('/stocktakes/:id/rounds/comparison', asyncHandler(async (req, res) => {
  const data = rounds.getRounds(idOf(req), req.user);
  if (!data.canViewMinutes) throw forbidden();
  const format = z.enum(['pdf', 'xlsx']).parse(req.query.format);
  const showValue = hasPermission(req.user, 'COSTING', 'view');
  const buffer = format === 'pdf' ? await comparisonPdf(data, showValue) : await comparisonExcel(data, showValue);
  res.attachment(`doi-chieu-${data.docNo}.${format}`).send(buffer);
}));

const searchSchemas = { assign: rounds.searchAssignmentSchema, report: rounds.searchResultSchema, confirm: rounds.searchConfirmationSchema };
router.post('/stocktakes/:id/rounds/search/:lineId/:action', (req, res) => {
  const lineId = z.coerce.number().int().positive().parse(req.params.lineId);
  const action = z.enum(['assign', 'report', 'confirm']).parse(req.params.action);
  res.json({ data: rounds.updateSearch(idOf(req), lineId, action, searchSchemas[action].parse(req.body), req.user, req.ip) });
});

router.get('/stocktakes/:id/minutes', (req, res) => res.json({ data: minutes.readMinutes(idOf(req), req.user) }));
router.post('/stocktakes/:id/minutes', (req, res) => res.status(201).json({ data: minutes.createMinutes(idOf(req),
  minutes.createMinutesSchema.parse(req.body), req.user, req.ip) }));

router.get('/stocktakes/:id/minutes/pdf', asyncHandler(async (req, res) => {
  const id = idOf(req);
  const data = minutes.readMinutes(id, req.user);
  if (!data.current) throw forbidden('Chưa có biên bản để in.');
  const source = rounds.getRounds(id, req.user);
  const pdf = await comparisonPdf(source, hasPermission(req.user, 'COSTING', 'view'), data);
  res.attachment(`bien-ban-${source.docNo}-ban-${data.current.revision}.pdf`).send(pdf);
}));

router.post('/stocktakes/:id/minutes/:action', (req, res) => {
  const action = z.enum(['check', 'approve', 'reject']).parse(req.params.action);
  res.json({ data: minutes.actOnMinutes(idOf(req), action, minutes.actMinutesSchema.parse(req.body), req.user, req.ip) });
});

router.get('/stocktakes', (req, res) => {
  const paging = parsePaging(req.query);
  const filters = s.listStocktakesQuery.parse(req.query);
  const { rows, total } = svc.listStocktakes(filters, paging, req.user);
  res.json(pageResult(rows, total, paging));
});

router.get('/stocktakes/:id', (req, res) => {
  res.json({ data: svc.getStocktake(idOf(req), req.user) });
});

router.post('/stocktakes', (req, res) => {
  const input = s.createStocktakeSchema.parse(req.body);
  res.status(201).json({ data: saveDocumentWithFields(req, 'KK', () => svc.createStocktake(input, req.user, req.ip)) });
});

router.put('/stocktakes/:id', (req, res) => {
  const input = s.updateStocktakeSchema.parse(req.body);
  res.json({ data: saveDocumentWithFields(req, 'KK', () => svc.updateStocktake(idOf(req), input, req.user, req.ip)) });
});

router.post('/stocktakes/:id/snapshot', (req, res) => {
  const body = s.stocktakeActionSchema.parse(req.body ?? {});
  res.json({ data: svc.snapshotStocktake(idOf(req), body, req.user, req.ip) });
});

router.put('/stocktakes/:id/counts', (req, res) => {
  const body = s.updateCountsSchema.parse(req.body ?? {});
  res.json({ data: svc.updateStocktakeCounts(idOf(req), body, req.user, req.ip) });
});

router.post('/stocktakes/:id/submit', (req, res) => {
  const body = s.stocktakeActionSchema.parse(req.body ?? {});
  res.json({ data: svc.submitStocktake(idOf(req), body, req.user, req.ip) });
});

router.post('/stocktakes/:id/approve', (req, res) => {
  const body = s.stocktakeActionSchema.parse(req.body ?? {});
  res.json({ data: svc.approveStocktake(idOf(req), body, req.user, req.ip) });
});

router.post('/stocktakes/:id/reject', (req, res) => {
  const body = s.stocktakeActionSchema.parse(req.body ?? {});
  res.json({ data: svc.rejectStocktake(idOf(req), body, req.user, req.ip) });
});

router.post('/stocktakes/:id/cancel', (req, res) => {
  const body = s.stocktakeActionSchema.parse(req.body ?? {});
  res.json({ data: svc.cancelStocktake(idOf(req), body, req.user, req.ip) });
});

router.get('/stocktakes/:id/history', (req, res) => {
  res.json({ data: svc.getStocktakeHistory(idOf(req), req.user) });
});

export default router;
