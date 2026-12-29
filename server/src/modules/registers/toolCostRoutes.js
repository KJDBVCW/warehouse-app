import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../../db/connection.js';
import { requireAuth } from '../../middlewares/auth.js';
import { requirePermission } from '../../middlewares/permission.js';
import { calendarDate } from '../../core/calendarDate.js';
import { parsePaging, pageResult } from '../../core/paging.js';
import { assertPeriodOpen } from '../../core/periods.js';
import { writeAudit } from '../../core/audit.js';
import { badRequest, conflict, notFound } from '../../core/errors/index.js';

const router = Router();
router.use(requireAuth);
const access = (action) => requirePermission('TOOL_REGISTER', action);
const id = z.coerce.number().int().positive();
const amount = z.number().int().positive().max(1e12);
const text = z.string().trim().min(1).max(300);
const month = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/, 'Chọn tháng trong giai đoạn 2000–2099.');
const db = getDb;
const now = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());

function audit(req, action, entity, row, before = null) {
  writeAudit({ userId: req.user.id, ip: req.ip, action, entity, entityId: row.id, before, after: row });
}

function findTool(toolId) {
  const row = db().prepare("SELECT * FROM equipment_register WHERE id = ? AND kind = 'tool'").get(toolId);
  if (!row) throw notFound('Không tìm thấy công cụ dụng cụ.');
  return row;
}

function paged(req, res, fields, source, params, order) {
  const paging = parsePaging(req.query);
  const total = db().prepare(`SELECT COUNT(*) ${source}`).pluck().get(...params);
  const data = db().prepare(`SELECT ${fields} ${source} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .all(...params, paging.limit, paging.offset);
  res.json(pageResult(data, total, paging));
}

router.get('/prepaid', access('view'), (req, res) => {
  const q = z.string().trim().max(100).default('').parse(req.query.q);
  const filter = q ? ' WHERE INSTR(LOWER(e.code), LOWER(?)) > 0 OR INSTR(LOWER(e.name), LOWER(?)) > 0' : '';
  paged(req, res, `e.*, (SELECT id FROM cost_allocation_plans WHERE prepaid_id = e.id) AS allocation_plan_id,
    COALESCE((SELECT SUM(a.amount) FROM cost_allocations a JOIN cost_allocation_plans p
    ON p.id = a.plan_id WHERE p.prepaid_id = e.id), 0) AS allocated`, 'FROM prepaid_expense_register e' + filter, q ? [q, q] : [], 'e.doc_date DESC, e.id DESC');
});
router.post('/prepaid', access('create'), (req, res) => {
  const input = z.object({ code: text, name: text, department: text, date: calendarDate, amount, reference: text, note: text }).parse(req.body);
  const data = db().transaction(() => {
    assertPeriodOpen(input.date);
    if (db().prepare('SELECT 1 FROM prepaid_expense_register WHERE code = ?').get(input.code)) throw conflict('Mã chi phí trả trước đã tồn tại.');
    const row = db().prepare(`INSERT INTO prepaid_expense_register(code,name,department,doc_date,original_value,reference,note,created_by)
      VALUES(?,?,?,?,?,?,?,?) RETURNING *`).get(input.code, input.name, input.department, input.date, input.amount, input.reference, input.note, req.user.id);
    audit(req, 'PREPAID_CREATE', 'prepaid_expense_register', row);
    return row;
  })();
  res.status(201).json({ data });
});

function totals(tool, plan) {
  const used = plan ? db().prepare('SELECT COUNT(*) AS periods, COALESCE(SUM(amount),0) AS allocated, MAX(period_month) AS last FROM cost_allocations WHERE plan_id = ?').get(plan.id)
    : { periods: 0, allocated: 0, last: null };
  const delta = tool ? db().prepare('SELECT COALESCE(SUM(delta),0) FROM tool_cost_adjustments WHERE equipment_id = ?').pluck().get(tool.id) : 0;
  return { ...used, delta };
}

router.post('/adjustments', access('update'), (req, res) => {
  const input = z.object({ toolId: id, date: calendarDate, delta: z.number().int().min(-1e12).max(1e12), reason: text }).parse(req.body);
  if (!input.delta) throw badRequest('Giá trị điều chỉnh phải khác 0.');
  if (input.date > now()) throw badRequest('Ngày điều chỉnh không được ở tương lai.');
  const data = db().transaction(() => {
    const tool = findTool(input.toolId);
    assertPeriodOpen(input.date);
    const plan = db().prepare('SELECT * FROM cost_allocation_plans WHERE equipment_id = ?').get(tool.id);
    const state = totals(tool, plan);
    const lastChange = db().prepare('SELECT MAX(doc_date) FROM tool_cost_adjustments WHERE equipment_id = ?').pluck().get(tool.id);
    const latestEvent = db().prepare('SELECT MAX(event_date) FROM equipment_events WHERE equipment_id = ?').pluck().get(tool.id);
    if (tool.status !== 'active' || input.date < tool.registered_date || (lastChange && input.date < lastChange)
      || (latestEvent && input.date < latestEvent) || (state.last && input.date.slice(0, 7) <= state.last)) {
      throw badRequest('Chọn CCDC đang sử dụng và ngày từ phát sinh gần nhất, sau kỳ đã phân bổ.');
    }
    if (plan && state.periods === plan.months) throw badRequest('Kế hoạch đã phân bổ hết kỳ.');
    const oldValue = tool.initial_value + state.delta;
    const newValue = oldValue + input.delta;
    if (newValue < state.allocated || newValue > 1e12) throw badRequest('Giá trị sau điều chỉnh phải từ số đã phân bổ trở lên và trong giới hạn.');
    const row = db().prepare(`INSERT INTO tool_cost_adjustments(equipment_id,doc_date,delta,reason,created_by)
      VALUES(?,?,?,?,?) RETURNING *`).get(tool.id, input.date, input.delta, input.reason, req.user.id);
    audit(req, 'TOOL_COST_ADJUST', 'tool_cost_adjustments', { ...row, value: newValue }, { value: oldValue });
    return row;
  })();
  res.status(201).json({ data });
});

const planSource = `FROM cost_allocation_plans p LEFT JOIN equipment_register t ON t.id = p.equipment_id
  LEFT JOIN prepaid_expense_register e ON e.id = p.prepaid_id`;
router.get('/plans', access('view'), (req, res) => {
  const q = z.string().trim().max(100).default('').parse(req.query.q);
  const where = q ? ' WHERE INSTR(LOWER(COALESCE(t.code,e.code)), LOWER(?)) > 0 OR INSTR(LOWER(COALESCE(t.name,e.name)), LOWER(?)) > 0' : '';
  paged(req, res, `p.*, COALESCE(t.code,e.code) AS code, COALESCE(t.name,e.name) AS name,
    COALESCE(t.initial_value,e.original_value) + COALESCE((SELECT SUM(delta) FROM tool_cost_adjustments x WHERE x.equipment_id = t.id),0) AS basis,
    (SELECT COUNT(*) FROM cost_allocations a WHERE a.plan_id = p.id) AS periods,
    COALESCE((SELECT SUM(amount) FROM cost_allocations a WHERE a.plan_id = p.id),0) AS allocated,
    COALESCE(t.status,'active') AS status`, planSource + where, q ? [q, q] : [], 'p.id DESC');
});

router.post('/plans', access('update'), (req, res) => {
  const input = z.object({ subjectType: z.enum(['tool', 'prepaid']), subjectId: id, startMonth: month, months: z.number().int().min(1).max(120) }).parse(req.body);
  if (shiftMonth(input.startMonth, input.months - 1) > '2099-12') throw badRequest('Kỳ cuối phải nằm trong phạm vi đến hết năm 2099.');
  const isTool = input.subjectType === 'tool';
  const data = db().transaction(() => {
    assertPeriodOpen(`${input.startMonth}-01`);
    const subject = isTool ? findTool(input.subjectId) : db().prepare('SELECT * FROM prepaid_expense_register WHERE id = ?').get(input.subjectId);
    if (!subject) throw notFound('Không tìm thấy khoản chi phí trả trước.');
    if (subject.status === 'retired' || input.startMonth < (subject.registered_date ?? subject.doc_date).slice(0, 7)) throw badRequest('Kỳ bắt đầu phải từ tháng ghi tăng và đối tượng còn sử dụng.');
    if (db().prepare(`SELECT 1 FROM cost_allocation_plans WHERE ${isTool ? 'equipment_id' : 'prepaid_id'} = ?`).get(input.subjectId)) throw conflict('Đối tượng đã có kế hoạch phân bổ.');
    const row = db().prepare('INSERT INTO cost_allocation_plans(equipment_id, prepaid_id, start_month, months, created_by) VALUES (?,?,?,?,?) RETURNING *')
      .get(isTool ? subject.id : null, isTool ? null : subject.id, input.startMonth, input.months, req.user.id);
    audit(req, 'COST_PLAN_CREATE', 'cost_allocation_plans', row);
    return row;
  })();
  res.status(201).json({ data });
});

function shiftMonth(start, offset) {
  const [year, period] = start.split('-').map(Number);
  return new Date(Date.UTC(year, period - 1 + offset, 1)).toISOString().slice(0, 7);
}

router.post('/allocations', access('update'), (req, res) => {
  const input = z.object({ planId: id, period: month }).parse(req.body);
  if (input.period > now().slice(0, 7)) throw badRequest('Chỉ phân bổ đến kỳ hiện tại.');
  const data = db().transaction(() => {
    const plan = db().prepare('SELECT * FROM cost_allocation_plans WHERE id = ?').get(input.planId);
    if (!plan) throw notFound('Không tìm thấy kế hoạch.');
    const tool = plan.equipment_id ? findTool(plan.equipment_id) : null;
    const subject = tool ?? db().prepare('SELECT * FROM prepaid_expense_register WHERE id = ?').get(plan.prepaid_id);
    const state = totals(tool, plan);
    if (tool?.status === 'retired' || state.periods >= plan.months) throw badRequest('Đối tượng đã ghi giảm hoặc đã hết kỳ phân bổ.');
    if (input.period !== shiftMonth(plan.start_month, state.periods)) throw badRequest('Chọn kỳ phân bổ kế tiếp theo kế hoạch.');
    assertPeriodOpen(`${input.period}-01`);
    if (tool && db().prepare('SELECT 1 FROM tool_cost_adjustments WHERE equipment_id = ? AND SUBSTR(doc_date,1,7) > ?').get(tool.id, input.period)) {
      throw badRequest('Đối tượng có điều chỉnh sau kỳ đang lập.');
    }
    const balance = (tool?.initial_value ?? subject.original_value) + state.delta - state.allocated;
    const portion = Math.floor(balance / (plan.months - state.periods));
    const endDate = `${shiftMonth(input.period, 1)}-01`;
    const historical = tool ? db().prepare(`SELECT snapshot_json FROM equipment_events
      WHERE equipment_id = ? AND event_date < ? ORDER BY event_date DESC, id DESC LIMIT 1`).pluck().get(tool.id, endDate) : null;
    const department = historical ? JSON.parse(historical).department : subject.department;
    const row = db().prepare('INSERT INTO cost_allocations(plan_id, period_month, amount, department, created_by) VALUES (?,?,?,?,?) RETURNING *')
      .get(plan.id, input.period, portion, department, req.user.id);
    audit(req, 'COST_ALLOCATE', 'cost_allocations', row);
    return row;
  })();
  res.status(201).json({ data });
});

router.get('/reports', access('view'), (req, res) => {
  const { kind, year, period } = z.object({
    kind: z.enum(['tool', 'prepaid', 'annual', 'retired', 'adjustments']),
    year: z.coerce.number().int().min(2000).max(2099).optional(), period: month.optional(),
  }).parse(req.query);
  if (kind === 'adjustments' || kind === 'retired') {
    const adjustments = kind === 'adjustments';
    const source = adjustments ? 'FROM tool_cost_adjustments x JOIN equipment_register t ON t.id=x.equipment_id'
      : "FROM equipment_events x JOIN equipment_register t ON t.id=x.equipment_id WHERE t.kind='tool' AND x.kind='retire'";
    paged(req, res, adjustments ? 'x.id,x.doc_date AS date,t.code,t.name,x.delta,x.reason AS note'
      : 'x.id,x.event_date AS date,t.code,t.name,x.note', source, [], 'x.id DESC');
    return;
  }
  if (kind === 'annual') {
    const reportYear = year ?? Number(now().slice(0, 4));
    paged(req, res, 's.*', `FROM (SELECT p.id,t.code,t.name,SUM(a.amount) AS amount
      FROM cost_allocations a JOIN cost_allocation_plans p ON p.id=a.plan_id JOIN equipment_register t ON t.id=p.equipment_id
      WHERE a.period_month LIKE ? GROUP BY p.id) s`, [`${reportYear}-%`], 's.code');
    return;
  }
  paged(req, res, 'a.*, COALESCE(t.code,e.code) AS code, COALESCE(t.name,e.name) AS name',
    `${planSource} JOIN cost_allocations a ON a.plan_id=p.id WHERE p.${kind === 'tool' ? 'equipment_id' : 'prepaid_id'} IS NOT NULL AND a.period_month = ?`,
    [period ?? now().slice(0, 7)], 'a.id DESC');
});

export default router;
