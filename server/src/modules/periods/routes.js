import { Router } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../middlewares/permission.js';
import { requireAuth } from '../../middlewares/auth.js';
import { listPeriods } from '../../core/periods.js';

const router = Router();
router.use(requireAuth);

// Danh sách kỳ tháng của một năm. Khóa / mở khóa sổ làm ở GĐ6 (cần tính giá trước).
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

export default router;
