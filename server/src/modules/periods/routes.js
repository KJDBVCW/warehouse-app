import { Router } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../middlewares/permission.js';
import { requireAuth } from '../../middlewares/auth.js';
import { listPeriods, lockPeriod, unlockPeriod } from '../../core/periods.js';

const router = Router();
router.use(requireAuth);

const idOf = (req) => z.coerce.number().int().positive().parse(req.params.id);

router.get('/', requirePermission('PERIOD_LOCK', 'view'), (req, res) => {
  const year = z.coerce
    .number()
    .int()
    .min(2000)
    .max(2100)
    .default(new Date().getFullYear())
    .parse(req.query.year);
  res.json({ data: listPeriods(year) });
});

router.post('/:id/lock', requirePermission('PERIOD_LOCK', 'run'), (req, res) => {
  res.json({ data: lockPeriod(idOf(req), req.user, req.ip) });
});

router.post('/:id/unlock', requirePermission('PERIOD_LOCK', 'run'), (req, res) => {
  const reason = req.body?.comment ?? req.body?.reason ?? '';
  res.json({ data: unlockPeriod(idOf(req), reason, req.user, req.ip) });
});

export default router;
