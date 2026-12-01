import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.js';
import { requirePermission } from '../../middlewares/permission.js';
import { hasPermission } from '../../core/permissions/index.js';
import { forbidden } from '../../core/errors/index.js';
import { pageResult, parsePaging } from '../../core/paging.js';
import * as svc from './service.js';
import { listReservations, releaseStock, reservationStock, reserveStock } from './reservations.js';
import { recallImpact } from './recall.js';
import { draftMaterialOrder, materialNeeds } from './materialPlanning.js';
import { assignPicking, confirmPicking, getPicking, scanPicking } from './picking.js';
import { approveDeliveryException, configureSalePayment, getSalePaymentPlan, recordSalePayment } from './deliveryPayments.js';
import { listReceiptTemplates, saveReceiptTemplate } from './receiptTemplates.js';
import { assignShiftItem, getShiftBoard } from './shiftBoard.js';

const router = Router();
router.use(requireAuth);
const id = z.number().int().positive();
const isoDate = z.string().date();
const text = (max) => z.string().trim().min(1).max(max);
const idOf = (req) => z.coerce.number().int().positive().parse(req.params.id);
const receiptLayoutOptions = z.object({ label: text(60), visible: z.boolean(), readOnly: z.boolean() });
const receiptColumnOptions = receiptLayoutOptions.extend({
  width: z.number().int().min(80).max(600), pinned: z.boolean(),
});
const receiptTemplate = z.object({
  name: text(80), columns: z.array(text(60)).max(20), shared: z.boolean().optional(),
  layout: z.object({
    lines: z.array(receiptColumnOptions.extend({
      source: z.enum(['standard', 'custom']), field: text(60),
      kind: z.enum(['text', 'number', 'date']).optional(),
    })).max(30),
    info: z.array(receiptLayoutOptions.extend({ fieldId: id })).max(100),
  }).optional(),
});
const templatePermissions = {
  NK: 'INV_RECEIPT', XK: 'INV_ISSUE', CK: 'INV_TRANSFER', LR: 'INV_ASSEMBLY', DK: 'OPENING_BALANCE',
  HD: 'INVOICE', DMH: 'PURCHASE_ORDER', DBH: 'SALES_ORDER', LSX: 'PRODUCTION_ORDER', KK: 'STOCKTAKE',
};
const templateQuery = z.object({ docType: z.enum(Object.keys(templatePermissions)).default('NK') });
function requireTemplateAccess(req) {
  const { docType } = templateQuery.parse(req.query);
  if (!hasPermission(req.user, templatePermissions[docType], 'view')) throw forbidden('Bạn không có quyền xem mẫu của loại chứng từ này.');
  return docType;
}
router.get('/receipt-form-templates', (req, res) => {
  res.json({ data: listReceiptTemplates(req.user, requireTemplateAccess(req)) });
});
router.post('/receipt-form-templates', (req, res) => {
  const docType = requireTemplateAccess(req);
  res.status(201).json({ data: saveReceiptTemplate(null, receiptTemplate.parse(req.body), req.user, req.ip, docType) });
});
router.put('/receipt-form-templates/:id', (req, res) => {
  const docType = requireTemplateAccess(req);
  const input = z.union([receiptTemplate.extend({ version: id }), z.object({ archived: z.literal(true), version: id })]).parse(req.body);
  res.json({ data: saveReceiptTemplate(idOf(req), input, req.user, req.ip, docType) });
});
const statuses = z.enum(['assigned', 'in_progress', 'done', 'exception', 'cancelled']);
const taskInput = z.object({
  warehouseId: id, title: text(160), username: text(80), shiftName: text(80),
  dueDate: isoDate, instructions: text(1000), documentNo: text(80).optional(), replenishmentId: id.optional(),
}).refine((data) => !data.documentNo || !data.replenishmentId, 'Chọn một nguồn giao việc.');
const actionInput = z.object({ version: id, status: statuses.exclude(['assigned', 'cancelled']), note: z.string().trim().max(1000).optional() });
const cancelInput = z.object({ version: id, note: text(1000) });
const planInput = z.object({ warehouseId: id, zoneId: id, firstDate: isoDate, intervalDays: z.number().int().min(1).max(365) });
const warehouseIdQuery = z.coerce.number().int().positive();
router.get('/ops/shift-board', (req, res) => {
  const filters = z.object({ warehouseId: warehouseIdQuery.optional(), shift: text(80).optional() }).parse(req.query);
  res.json({ data: getShiftBoard(filters, req.user) });
});
router.put('/ops/shift-board/:key', requirePermission('WH_TASK', 'create'), (req, res) => {
  const input = z.object({ username: text(80), dueDate: isoDate, shift: text(80), version: z.number().int().min(0) }).parse(req.body);
  res.json({ data: assignShiftItem(text(80).parse(req.params.key), input, req.user, req.ip) });
});
const reserveInput = z.object({
  warehouseId: id, balanceId: id, sourceType: z.enum(['DBH', 'LSX']), sourceNo: text(80), expiresOn: isoDate,
  qty: z.number().min(0.001).max(1e9).refine((value) => Math.abs(value * 1000 - Math.round(value * 1000)) < 0.0001,
    'Số lượng giữ tối đa ba chữ số thập phân.'),
});
const amount = z.number().finite().min(0.01).max(1e12);
const paymentPlan = z.object({
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/).transform((s) => s.toUpperCase()),
  total: amount,
  stages: z.array(z.object({ description: text(200), dueDate: isoDate.nullish(), amount, beforeDelivery: z.boolean() })).min(1),
});
const pickingScan = z.object({
  revision: id, lineId: id, locationCode: text(160), itemCode: text(160),
  lotCode: z.string().trim().max(160).default(''),
  qty: z.number().min(0.001).max(1e9).refine((qty) => Math.abs(qty * 1000 - Math.round(qty * 1000)) < 0.0001,
    'Số lượng dùng tối đa ba chữ số lẻ.'),
});

router.get('/inventory-documents/:id/picking', (req, res) => res.json({ data: getPicking(idOf(req), req.user) }));
router.post('/inventory-documents/:id/picking/assign', (req, res) => {
  const { username } = z.object({ username: text(80) }).parse(req.body);
  res.json({ data: assignPicking(idOf(req), username, req.user, req.ip) });
});
router.post('/inventory-documents/:id/picking/scan', (req, res) => {
  res.json({ data: scanPicking(idOf(req), pickingScan.parse(req.body), req.user, req.ip) });
});
router.post('/inventory-documents/:id/picking/confirm', (req, res) => {
  const input = z.object({ revision: id, handedTo: text(160) }).parse(req.body);
  res.json({ data: confirmPicking(idOf(req), input, req.user, req.ip) });
});
router.get('/sales-orders/:id/payment-plan', (req, res) => res.json({ data: getSalePaymentPlan(idOf(req), req.user) }));
router.put('/sales-orders/:id/payment-plan', (req, res) => {
  res.json({ data: configureSalePayment(idOf(req), paymentPlan.parse(req.body), req.user, req.ip) });
});
router.post('/sales-orders/:id/payment-plan/stages/:stageId/receipts', (req, res) => {
  const stageId = z.coerce.number().int().positive().parse(req.params.stageId);
  const input = z.object({ amount, reference: text(120), receivedOn: isoDate }).parse(req.body);
  res.json({ data: recordSalePayment(idOf(req), stageId, input, req.user, req.ip) });
});
router.post('/sales-orders/:id/payment-plan/delivery-exception', (req, res) => {
  const { reason } = z.object({ reason: text(500) }).parse(req.body);
  res.json({ data: approveDeliveryException(idOf(req), reason, req.user, req.ip) });
});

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

router.get('/stock-reservations', requirePermission('STOCK_RESERVATION', 'view'), (req, res) => {
  const warehouseId = warehouseIdQuery.parse(req.query.warehouseId);
  const paging = parsePaging(req.query);
  const { rows, total } = listReservations(warehouseId, paging, req.user);
  res.json(pageResult(rows, total, paging));
});
router.get('/stock-reservation-stock', requirePermission('STOCK_RESERVATION', 'create'), (req, res) => {
  const input = z.object({ warehouseId: warehouseIdQuery, q: text(100) }).parse(req.query);
  res.json({ data: reservationStock(input.warehouseId, input.q, req.user) });
});
router.post('/stock-reservations', requirePermission('STOCK_RESERVATION', 'create'), (req, res) => {
  res.status(201).json({ data: reserveStock(reserveInput.parse(req.body), req.user, req.ip) });
});
router.post('/stock-reservations/:id/release', requirePermission('STOCK_RESERVATION', 'cancel'), (req, res) => {
  const { note } = z.object({ note: text(1000) }).parse(req.body);
  res.json({ data: releaseStock(idOf(req), note, req.user, req.ip) });
});
router.get('/lot-recall-impact', requirePermission('LOT_RECALL', 'view'), (req, res) => {
  const { itemCode, lotNo } = z.object({ itemCode: text(80), lotNo: text(120) }).parse(req.query);
  res.json({ data: recallImpact(itemCode, lotNo, req.user) });
});
router.get('/material-purchase-needs', requirePermission('MATERIAL_PLAN', 'view'), (req, res) => {
  const { warehouseId, needBy } = z.object({ warehouseId: warehouseIdQuery, needBy: isoDate }).parse(req.query);
  res.json({ data: materialNeeds(warehouseId, needBy, req.user) });
});
router.post('/material-purchase-needs/draft', requirePermission('MATERIAL_PLAN', 'create'), (req, res) => {
  const input = z.object({ warehouseId: id, needBy: isoDate, itemId: id, supplierId: id, expectedDate: isoDate,
    unitPrice: z.number().positive().max(1e12), taxRate: z.number().min(0).max(100) }).parse(req.body);
  res.json({ data: draftMaterialOrder(input, req.user, req.ip) });
});

export default router;
