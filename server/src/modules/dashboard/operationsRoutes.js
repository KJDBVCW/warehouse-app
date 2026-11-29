import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.js';
import { requirePermission } from '../../middlewares/permission.js';
import { getDashboardOverview, getWarehouseCharts } from './operationsService.js';

const router = Router();
router.use(requireAuth);

const querySchema = z.object({
  warehouseId: z.coerce.number().int().positive().optional(),
  days: z.coerce.number().int().min(7).max(90).optional(),
});

router.get('/dashboard/overview', requirePermission('DASHBOARD', 'view'), (req, res) => {
  const q = querySchema.parse(req.query);
  res.json({ data: getDashboardOverview({ warehouseId: q.warehouseId, days: q.days ?? 14 }, req.user) });
});

router.get('/dashboard/warehouse-charts', requirePermission('WH_CHART', 'view'), (req, res) => {
  const q = querySchema.parse(req.query);
  res.json({ data: getWarehouseCharts({ warehouseId: q.warehouseId, days: q.days ?? 30 }, req.user) });
});

export default router;
