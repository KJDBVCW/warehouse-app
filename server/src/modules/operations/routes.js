import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.js';
import { requirePermission } from '../../middlewares/permission.js';
import { pageResult, parsePaging } from '../../core/paging.js';
import * as svc from './service.js';

const router = Router();
router.use(requireAuth);
const id = z.number().int().positive();
const isoDate = z.string().date();
const text = (max) => z.string().trim().min(1).max(max);
const idOf = (req) => z.coerce.number().int().positive().parse(req.params.id);
const statuses = z.enum(['assigned', 'in_progress', 'done', 'exception', 'cancelled']);
const taskInput = z.object({
  warehouseId: id, title: text(160), username: text(80), shiftName: text(80),
  dueDate: isoDate, instructions: text(1000), documentNo: text(80).optional(), replenishmentId: id.optional(),
}).refine((data) => !data.documentNo || !data.replenishmentId, 'Chọn một nguồn giao việc.');
const actionInput = z.object({ version: id, status: statuses.exclude(['assigned', 'cancelled']), note: z.string().trim().max(1000).optional() });
const cancelInput = z.object({ version: id, note: text(1000) });
const planInput = z.object({ warehouseId: id, zoneId: id, firstDate: isoDate, intervalDays: z.number().int().min(1).max(365) });

router.get('/warehouse-tasks', requirePermission('WH_TASK', 'view'), (req, res) => {
  const query = z.object({ status: statuses.optional(), warehouseId: z.coerce.number().int().positive().optional() }).parse(req.query);
  const paging = parsePaging(req.query);
  const { rows, total } = svc.listTasks(query, paging, req.user);
  res.json(pageResult(rows, total, paging));
});
router.post('/warehouse-tasks', requirePermission('WH_TASK', 'create'), (req, res) => {
  res.status(201).json({ data: svc.assignTask(taskInput.parse(req.body), req.user, req.ip) });
});
router.post('/warehouse-tasks/:id/progress', requirePermission('WH_TASK', 'update'), (req, res) => {
  res.json({ data: svc.updateTask(idOf(req), actionInput.parse(req.body), req.user, req.ip) });
});
router.post('/warehouse-tasks/:id/cancel', requirePermission('WH_TASK', 'cancel'), (req, res) => {
  res.json({ data: svc.updateTask(idOf(req), { ...cancelInput.parse(req.body), status: 'cancelled' }, req.user, req.ip) });
});
router.get('/cycle-count-plans', requirePermission('CYCLE_COUNT', 'view'), (req, res) => {
  const paging = parsePaging(req.query);
  const { rows, total } = svc.listPlans(paging, req.user);
  res.json(pageResult(rows, total, paging));
});
router.post('/cycle-count-plans', requirePermission('CYCLE_COUNT', 'create'), (req, res) => {
  res.status(201).json({ data: svc.createPlan(planInput.parse(req.body), req.user, req.ip) });
});
router.post('/cycle-count-plans/:id/open', requirePermission('CYCLE_COUNT', 'run'), (req, res) => {
  res.json({ data: svc.openPlan(idOf(req), req.user, req.ip) });
});
router.post('/cycle-count-plans/:id/stop', requirePermission('CYCLE_COUNT', 'cancel'), (req, res) => {
  const { note } = z.object({ note: text(1000) }).parse(req.body);
  res.json({ data: svc.stopPlan(idOf(req), note, req.user, req.ip) });
});

export default router;
