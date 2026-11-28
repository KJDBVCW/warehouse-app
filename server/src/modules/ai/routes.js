import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.js';
import { asyncHandler } from '../../middlewares/permission.js';
import { getQuickPrompts, runSmartAiSearch } from './service.js';

const router = Router();
router.use(requireAuth);

const searchSchema = z.object({
  q: z.string().max(250).optional().default(''),
});

router.get('/ai/suggestions', (req, res) => {
  res.json({ data: getQuickPrompts(req.user) });
});

router.post(
  '/ai/search',
  asyncHandler(async (req, res) => {
    const { q } = searchSchema.parse(req.body ?? {});
    const data = await runSmartAiSearch(q, req.user);
    res.json({ data });
  }),
);

export default router;
