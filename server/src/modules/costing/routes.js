import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.js';
import { requirePermission, asyncHandler } from '../../middlewares/permission.js';
import { parsePaging, pageResult } from '../../core/paging.js';
import { notFound } from '../../core/errors/index.js';
import * as s from './schema.js';
import * as svc from './service.js';

const router = Router();
router.use(requireAuth);

const idOf = (req) => z.coerce.number().int().positive().parse(req.params.id);

router.get('/costing-runs/last', requirePermission('COSTING', 'view'), (req, res) => {
  res.json({ data: svc.getLastCostingRun() });
});

router.get('/costing-runs', requirePermission('COSTING', 'view'), (req, res) => {
  const paging = parsePaging(req.query);
  const { rows, total } = svc.listCostingRuns(paging);
  res.json(pageResult(rows, total, paging));
});

router.get('/costing-runs/:id', requirePermission('COSTING', 'view'), (req, res) => {
  const data = svc.getCostingRunById(idOf(req));
  if (!data) throw notFound('Không tìm thấy lần tính giá xuất kho.');
  res.json({ data });
});

router.post(
  '/costing-runs',
  requirePermission('COSTING', 'run'),
  asyncHandler(async (req, res) => {
    const input = s.runCostingSchema.parse(req.body ?? {});
    const data = await svc.runCosting(input, req.user, req.ip);
    res.status(201).json({ data });
  }),
);

export default router;
