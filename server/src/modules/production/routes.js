import { saveDocumentWithFields } from '../documents/extraFields.js';
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.js';
import { parsePaging, pageResult } from '../../core/paging.js';
import * as s from './schema.js';
import * as svc from './service.js';

const router = Router();
router.use(requireAuth);

const idOf = (req) => z.coerce.number().int().positive().parse(req.params.id);

router.get('/production-orders', (req, res) => {
  const paging = parsePaging(req.query);
  const filters = s.listProductionOrdersQuery.parse(req.query);
  const { rows, total } = svc.listProductionOrders(filters, paging, req.user);
  res.json(pageResult(rows, total, paging));
});

router.get('/production-orders/:id', (req, res) => {
  res.json({ data: svc.getProductionOrder(idOf(req), req.user) });
});

router.post('/production-orders', (req, res) => {
  const input = s.createProductionOrderSchema.parse(req.body);
  res.status(201).json({ data: saveDocumentWithFields(req, 'LSX', () => svc.createProductionOrder(input, req.user, req.ip)) });
});

router.put('/production-orders/:id', (req, res) => {
  const input = s.updateProductionOrderSchema.parse(req.body);
  res.json({ data: saveDocumentWithFields(req, 'LSX', () => svc.updateProductionOrder(idOf(req), input, req.user, req.ip)) });
});

router.post('/production-orders/:id/submit', (req, res) => {
  const body = s.orderActionSchema.parse(req.body ?? {});
  res.json({ data: svc.submitProductionOrder(idOf(req), body, req.user, req.ip) });
});

router.post('/production-orders/:id/approve', (req, res) => {
  const body = s.orderActionSchema.parse(req.body ?? {});
  res.json({ data: svc.approveProductionOrder(idOf(req), body, req.user, req.ip) });
});

router.post('/production-orders/:id/reject', (req, res) => {
  const body = s.orderActionSchema.parse(req.body ?? {});
  res.json({ data: svc.rejectProductionOrder(idOf(req), body, req.user, req.ip) });
});

router.post('/production-orders/:id/cancel', (req, res) => {
  const body = s.orderActionSchema.parse(req.body ?? {});
  res.json({ data: svc.cancelProductionOrder(idOf(req), body, req.user, req.ip) });
});

router.post('/production-orders/:id/close', (req, res) => {
  const body = s.orderActionSchema.parse(req.body ?? {});
  res.json({ data: svc.closeProductionOrder(idOf(req), body, req.user, req.ip) });
});

router.get('/production-orders/:id/variance', (req, res) => {
  res.json({ data: svc.getProductionOrderVariance(idOf(req), req.user) });
});

router.get('/production-orders/:id/history', (req, res) => {
  res.json({ data: svc.getProductionOrderHistory(idOf(req), req.user) });
});

export default router;
