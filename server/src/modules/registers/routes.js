import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../../db/connection.js';
import { requireAuth } from '../../middlewares/auth.js';
import { requirePermission } from '../../middlewares/permission.js';
import { calendarDate } from '../../core/calendarDate.js';
import { parsePaging, pageResult } from '../../core/paging.js';
import { writeAudit } from '../../core/audit.js';
import { assertPeriodOpen } from '../../core/periods.js';
import { allowedWarehouseIds } from '../../core/warehouseScope.js';
import { badRequest, conflict, forbidden, notFound } from '../../core/errors/index.js';
import { hasPermission } from '../../core/permissions/index.js';

const router = Router();
router.use(requireAuth);
const id = z.coerce.number().int().positive();
const amount = z.number().int().min(0).max(1e12);
const required = z.string().trim().min(1).max(500);
const code = z.string().trim().regex(/^[A-Za-z0-9._-]+$/).max(50);
const reference = z.string().trim().max(150);

function record(req, action, entity, entityId, before, after) {
  writeAudit({ userId: req.user.id, ip: req.ip, action, entity, entityId, before, after });
}

function lookup(table, rowId) {
  const row = getDb().prepare(`SELECT * FROM ${table} WHERE id = ?`).get(rowId);
  if (!row) throw notFound('Không tìm thấy hồ sơ.');
  return row;
}

function list(req, res, select, from, params, order, extra = {}) {
  const paging = parsePaging(req.query);
  const db = getDb();
  const total = db.prepare(`SELECT COUNT(*) ${from}`).pluck().get(...params);
  const rows = db.prepare(`SELECT ${select} ${from} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .all(...params, paging.limit, paging.offset);
  res.json(pageResult(rows, total, paging, extra));
}

const equipmentInput = z.object({
  code, name: required, date: calendarDate, department: required, responsibleName: required,
  initialValue: amount.positive(), reference: required, note: required,
  ownership: z.enum(['owned', 'finance_lease']).default('owned'),
  leaseReference: reference.default(''),
});
const eventInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('move'), date: calendarDate, version: id, note: required, department: required, responsibleName: required }),
  z.object({ kind: z.literal('check'), date: calendarDate, version: id, note: required, condition: z.enum(['present', 'damaged', 'missing']) }),
  z.object({ kind: z.literal('retire'), date: calendarDate, version: id, note: required }),
]);

function saveEquipmentEvent(req, row, date, kind, note, details = {}) {
  getDb().prepare(`INSERT INTO equipment_events(equipment_id, event_date, kind, note, snapshot_json, user_id)
    VALUES (?, ?, ?, ?, ?, ?)`).run(row.id, date, kind, note, JSON.stringify({ ...row, ...details }), req.user.id);
}

for (const [path, kind, permission] of [['tools', 'tool', 'TOOL_REGISTER']]) {
  const base = `/${path}`;
  function equipment(rowId) {
    const row = lookup('equipment_register', rowId);
    if (row.kind !== kind) throw notFound();
    return row;
  }
  router.get(`${base}/summary`, requirePermission(permission, 'view'), (_req, res) => {
    const data = getDb().prepare(`SELECT department, status, COUNT(*) AS records, SUM(initial_value) AS initial_value
      FROM equipment_register WHERE kind = ? GROUP BY department, status ORDER BY department, status`).all(kind);
    res.json({ data });
  });
  router.get(base, requirePermission(permission, 'view'), (req, res) => {
    const { q, status, ownership } = z.object({
      q: z.string().trim().max(100).default(''),
      status: z.enum(['active', 'retired']).optional(),
      ownership: z.enum(['owned', 'finance_lease']).optional(),
    }).parse(req.query);
    const filters = ['kind = ?'];
    const params = [kind];
    if (status) {
      filters.push('status = ?');
      params.push(status);
    }
    if (ownership) {
      filters.push('ownership = ?');
      params.push(ownership);
    }
    if (q) {
      filters.push('(INSTR(LOWER(code), LOWER(?)) > 0 OR INSTR(LOWER(name), LOWER(?)) > 0)');
      params.push(q, q);
    }
    const fields = kind === 'tool'
      ? `equipment_register.*, (SELECT id FROM cost_allocation_plans WHERE equipment_id = equipment_register.id) AS allocation_plan_id,
        initial_value + COALESCE((SELECT SUM(delta) FROM tool_cost_adjustments WHERE equipment_id = equipment_register.id),0) AS adjusted_value,
        COALESCE((SELECT SUM(a.amount) FROM cost_allocations a JOIN cost_allocation_plans p ON p.id=a.plan_id
          WHERE p.equipment_id=equipment_register.id),0) AS allocated_value`
      : `equipment_register.*, (SELECT state_json FROM asset_finance_events f WHERE f.asset_id=equipment_register.id
        AND f.state_json IS NOT NULL ORDER BY f.id DESC LIMIT 1) AS valuation_json`;
    list(req, res, fields, `FROM equipment_register WHERE ${filters.join(' AND ')}`, params, 'registered_date DESC, id DESC');
  });
  router.get(`${base}/:id/events`, requirePermission(permission, 'view'), (req, res) => {
    const row = equipment(id.parse(req.params.id));
    const events = getDb().prepare(`SELECT e.*, u.full_name AS actor FROM equipment_events e
      JOIN users u ON u.id = e.user_id WHERE e.equipment_id = ? ORDER BY e.id DESC`).all(row.id)
      .map(({ snapshot_json, ...event }) => ({ ...event, snapshot: JSON.parse(snapshot_json) }));
    res.json({ data: events });
  });
  router.post(base, requirePermission(permission, 'create'), (req, res) => {
    const input = equipmentInput.parse(req.body);
    if (kind === 'asset' && input.ownership === 'finance_lease' && !input.leaseReference) throw badRequest('Nhập số hợp đồng thuê tài chính.');
    const db = getDb();
    const data = db.transaction(() => {
      assertPeriodOpen(input.date);
      if (db.prepare('SELECT 1 FROM equipment_register WHERE kind = ? AND code = ?').get(kind, input.code)) throw conflict('Mã hồ sơ đã tồn tại.');
      const row = db.prepare(`INSERT INTO equipment_register(kind, code, name, registered_date, department, responsible_name, initial_value, reference, ownership, lease_reference)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`).get(
        kind, input.code, input.name, input.date, input.department, input.responsibleName, input.initialValue, input.reference,
        kind === 'asset' ? input.ownership : 'owned', kind === 'asset' && input.ownership === 'finance_lease' ? input.leaseReference : '',
      );
      saveEquipmentEvent(req, row, input.date, 'register', input.note);
      record(req, 'EQUIPMENT_REGISTER', 'equipment_register', row.id, null, { ...row, note: input.note });
      return row;
    })();
    res.status(201).json({ data });
  });
  router.post(`${base}/:id/events`, requirePermission(permission, 'update'), (req, res) => {
    const input = eventInput.parse(req.body);
    const rowId = id.parse(req.params.id);
    const db = getDb();
    const data = db.transaction(() => {
      assertPeriodOpen(input.date);
      const before = equipment(rowId);
      if (before.version !== input.version || before.status !== 'active') throw conflict('Hồ sơ đã thay đổi hoặc đã ghi giảm.');
      const lastDate = db.prepare('SELECT MAX(event_date) FROM equipment_events WHERE equipment_id = ?').pluck().get(rowId);
      if (input.date < lastDate) throw badRequest('Ngày phải từ ngày phát sinh gần nhất trở đi.');
      if (kind === 'asset' && input.kind !== 'check') {
        const latestFinance = db.prepare('SELECT MAX(effective_date) FROM asset_finance_events WHERE asset_id = ?').pluck().get(rowId);
        if (latestFinance && input.date < latestFinance) throw badRequest('Ngày không được trước phát sinh tài sản gần nhất.');
      }
      if (kind === 'tool' && input.kind !== 'check') {
        const lastAllocation = db.prepare(`SELECT MAX(a.period_month) FROM cost_allocations a
          JOIN cost_allocation_plans p ON p.id = a.plan_id WHERE p.equipment_id = ?`).pluck().get(rowId);
        const lastAdjustment = db.prepare('SELECT MAX(doc_date) FROM tool_cost_adjustments WHERE equipment_id = ?').pluck().get(rowId);
        if ((lastAllocation && input.date.slice(0, 7) < lastAllocation) || (lastAdjustment && input.date < lastAdjustment)) {
          throw badRequest('Ngày phát sinh không được trước kỳ phân bổ hoặc lần điều chỉnh gần nhất.');
        }
        if (input.kind === 'move' && input.date.slice(0, 7) === lastAllocation) {
          throw badRequest('Bộ phận chịu chi phí kỳ này đã được chốt khi phân bổ. Chọn ngày điều chuyển từ kỳ sau.');
        }
      }
      const after = db.prepare(`UPDATE equipment_register SET department = ?, responsible_name = ?, status = ?, version = version + 1
        WHERE id = ? RETURNING *`).get(input.department ?? before.department, input.responsibleName ?? before.responsible_name,
        input.kind === 'retire' ? 'retired' : 'active', rowId);
      const details = input.kind === 'check' ? { condition: input.condition } : {};
      saveEquipmentEvent(req, after, input.date, input.kind, input.note, details);
      record(req, `EQUIPMENT_${input.kind.toUpperCase()}`, 'equipment_register', rowId, before, { ...after, ...details, note: input.note });
      return after;
    })();
    res.json({ data });
  });
}

for (const [direction, permission, receiptReason, issueReason] of [
  ['purchase', 'PURCHASE_ORDER', 'purchase', 'supplier_return'],
  ['sales', 'SALES_ORDER', 'sales_return', 'sales'],
]) {
  router.get(`/trade/${direction}`, requirePermission(permission, 'view'), (req, res) => {
    const { from, to, partnerId } = z.object({ from: calendarDate, to: calendarDate, partnerId: id.optional() }).parse(req.query);
    if (from > to) throw badRequest('Khoảng ngày không hợp lệ.');
    const reasons = [];
    if (hasPermission(req.user, 'INV_RECEIPT', 'view')) reasons.push(receiptReason);
    if (hasPermission(req.user, 'INV_ISSUE', 'view')) reasons.push(issueReason);
    if (!reasons.length) throw forbidden();
    const scope = allowedWarehouseIds(req.user);
    const params = [from, to, JSON.stringify(reasons)];
    const where = `FROM stock_ledger l JOIN inventory_documents d ON d.id = l.document_id
      JOIN inventory_document_lines dl ON dl.id = l.line_id JOIN items i ON i.id = l.item_id
      JOIN units u ON u.id = i.base_unit_id JOIN warehouses w ON w.id = l.warehouse_id
      LEFT JOIN partners p ON p.id = d.partner_id
      WHERE l.posting_date BETWEEN ? AND ? AND d.status = 'posted'
      AND d.reason IN (SELECT value FROM json_each(?))
      ${scope === null ? '' : 'AND l.warehouse_id IN (SELECT value FROM json_each(?))'}
      ${partnerId ? 'AND d.partner_id = ?' : ''}`;
    if (scope !== null) params.push(JSON.stringify(scope));
    if (partnerId) params.push(partnerId);
    list(req, res, `l.id, l.posting_date, d.id AS document_id, d.doc_no, d.doc_type, d.reason,
      p.name AS partner_name, w.code AS warehouse_code, i.code AS item_code, i.name AS item_name, u.name AS unit_name,
      (l.qty_in_milli + l.qty_out_milli) / 1000.0 AS quantity, l.value_in + l.value_out AS stock_value, dl.note`,
    where, params, 'l.posting_date DESC, d.id DESC, dl.line_no ASC, l.id ASC');
  });
}

router.get('/production-cost', requirePermission('PRODUCTION_COST', 'view'), (req, res) => {
  const scope = allowedWarehouseIds(req.user);
  const scopedIds = scope === null ? null : [...scope];
  const where = `FROM production_orders p JOIN items i ON i.id = p.item_id
    WHERE p.status IN ('approved', 'closed')${scopedIds === null ? '' :
    ' AND p.material_warehouse_id IN (SELECT value FROM json_each(?)) AND p.finished_warehouse_id IN (SELECT value FROM json_each(?))'}`;
  const params = scopedIds === null ? [] : [JSON.stringify(scopedIds), JSON.stringify(scopedIds)];
  const totals = [
    ['production_material', 'value_out', 'material_issued'],
    ['material_return', 'value_in', 'material_returned'],
    ['production_finished', 'value_in', 'finished_value'],
  ].map(([reason, column, alias]) => `COALESCE((SELECT SUM(l.${column}) FROM stock_ledger l
    JOIN inventory_documents d ON d.id = l.document_id
    WHERE d.source_type = 'LSX' AND d.source_id = p.id AND d.status = 'posted' AND d.reason = '${reason}'), 0) AS ${alias}`);
  list(req, res, `p.id, p.doc_no, p.doc_date, p.status, i.name AS item_name, ${totals.join(', ')}`, where, params, 'p.doc_date DESC, p.id DESC');
});

export default router;
