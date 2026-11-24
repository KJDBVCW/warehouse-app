import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.js';
import { parsePaging, pageResult } from '../../core/paging.js';
import * as s from './schema.js';
import * as svc from './service.js';

const router = Router();
router.use(requireAuth);

const idOf = (req) => z.coerce.number().int().positive().parse(req.params.id);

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
  res.status(201).json({ data: svc.createStocktake(input, req.user, req.ip) });
});

router.put('/stocktakes/:id', (req, res) => {
  const input = s.updateStocktakeSchema.parse(req.body);
  res.json({ data: svc.updateStocktake(idOf(req), input, req.user, req.ip) });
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
