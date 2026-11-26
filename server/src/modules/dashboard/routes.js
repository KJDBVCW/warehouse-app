import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.js';
import { requirePermission } from '../../middlewares/permission.js';
import { getDashboard } from './service.js';

const router = Router();
router.use(requireAuth);
const warehouseIdSchema = z.coerce.number().int().positive();
const querySchema = z.object({ month: z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/).optional() });

router.get('/dashboard', requirePermission('DASHBOARD', 'view'), (req, res) => {
  res.json({ data: getDashboard(querySchema.parse(req.query), req.user) });
});

router.get('/dashboard/warehouse/:id', requirePermission('WH_CHART', 'view'), (req, res) => {
  const warehouseId = warehouseIdSchema.parse(req.params.id);
  res.json({ data: getDashboard({ ...querySchema.parse(req.query), warehouseId }, req.user) });
});

export default router;
