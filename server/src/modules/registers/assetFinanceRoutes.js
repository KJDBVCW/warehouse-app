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
const access = (action) => requirePermission('ASSET_REGISTER', action);
const db = getDb;
const id = z.coerce.number().int().positive();
const value = z.number().int().min(0).max(1e12);
const text = z.string().trim().min(1).max(300);
const month = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/);
const common = z.object({ assetId: id, date: calendarDate, reference: text, note: text });
const terms = { residual: value, startMonth: month, months: z.number().int().min(1).max(600) };
const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
const decode = ({ state_json, ...row }) => ({ ...row, state: state_json ? JSON.parse(state_json) : null });

function monthAt(period, offset) {
  const [year, monthNumber] = period.split('-').map(Number);
  return new Date(Date.UTC(year, monthNumber - 1 + offset, 1)).toISOString().slice(0, 7);
}

function monthEnd(period) {
  const [year, monthNumber] = period.split('-').map(Number);
  return new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
}

function assetById(assetId) {
  const asset = db().prepare("SELECT * FROM equipment_register WHERE id = ? AND kind = 'asset'").get(assetId);
  if (!asset) throw notFound('Không tìm thấy tài sản.');
  return asset;
}

function currentState(asset) {
  const json = db().prepare(`SELECT state_json FROM asset_finance_events WHERE asset_id=? AND state_json IS NOT NULL
    ORDER BY id DESC LIMIT 1`).pluck().get(asset.id);
  return json ? JSON.parse(json) : null;
}

function validateDate(asset, date) {
  if (asset.status !== 'active') throw conflict('Tài sản đã ghi giảm.');
  assertPeriodOpen(date);
  const last = db().prepare('SELECT MAX(effective_date) FROM asset_finance_events WHERE asset_id=?').pluck().get(asset.id);
  if (date < asset.registered_date || date > today() || (last && date < last)) throw badRequest('Ngày phải từ ngày ghi tăng hoặc phát sinh gần nhất đến ngày hiện tại.');
}

function save(req, asset, { kind, date, period = null, amount = null, reference, note, state = null }, before) {
  const snapshot = db().prepare(`SELECT snapshot_json FROM equipment_events WHERE equipment_id=? AND event_date <= ?
    ORDER BY event_date DESC,id DESC LIMIT 1`).pluck().get(asset.id, date);
  const department = snapshot ? JSON.parse(snapshot).department : asset.department;
  const row = db().prepare(`INSERT INTO asset_finance_events(asset_id,kind,effective_date,period_month,amount,department,reference,note,state_json,created_by)
    VALUES(?,?,?,?,?,?,?,?,?,?) RETURNING *`).get(asset.id, kind, date, period, amount, department, reference, note,
    state ? JSON.stringify(state) : null, req.user.id);
  const operation = decode(row);
  writeAudit({ userId: req.user.id, ip: req.ip, action: 'ASSET_' + kind.toUpperCase(),
    entity: 'equipment_register', entityId: asset.id, before, after: operation });
  return operation;
}

for (const kind of ['plan', 'revaluation']) {
  router.post('/' + kind, access('update'), (req, res) => {
    const input = common.extend({ ...terms, accumulated: value, ...(kind === 'revaluation' ? { gross: value.positive() } : {}) }).parse(req.body);
    const data = db().transaction(() => {
      const asset = assetById(input.assetId);
      validateDate(asset, input.date);
      const previous = currentState(asset);
      if (kind === 'plan' && previous) throw conflict('Tài sản đã có kế hoạch khấu hao.');
      if (previous?.remaining > 0 && previous.nextMonth < input.date.slice(0, 7)) throw badRequest('Ghi khấu hao các tháng còn thiếu trước khi đánh giá lại.');
      if (previous?.lastMonth && input.startMonth <= previous.lastMonth) throw badRequest('Kỳ mới không được trùng kỳ đã khấu hao.');
      if (![input.date.slice(0, 7), monthAt(input.date.slice(0, 7), 1)].includes(input.startMonth)) throw badRequest('Chọn tháng có hiệu lực hoặc tháng liền sau.');
      if (monthAt(input.startMonth, input.months - 1) > '2099-12') throw badRequest('Kỳ cuối phải nằm trong phạm vi đến hết năm 2099.');
      const gross = input.gross ?? asset.initial_value;
      if (input.accumulated + input.residual > gross) throw badRequest('Khấu hao lũy kế cộng giá trị thu hồi không được vượt nguyên giá.');
      const state = { gross, accumulated: input.accumulated, residual: input.residual, remaining: input.months,
        nextMonth: input.startMonth, lastMonth: previous?.lastMonth ?? null };
      return save(req, asset, { kind, date: input.date, reference: input.reference, note: input.note, state }, previous);
    })();
    res.status(201).json({ data });
  });
}

router.post('/depreciation', access('update'), (req, res) => {
  const input = z.object({ assetId: id, period: month }).parse(req.body);
  const data = db().transaction(() => {
    const asset = assetById(input.assetId);
    const date = monthEnd(input.period);
    validateDate(asset, date);
    const previous = currentState(asset);
    if (!previous?.remaining || previous.nextMonth !== input.period) throw badRequest('Chọn kỳ kế tiếp của kế hoạch khấu hao.');
    const amount = Math.floor((previous.gross - previous.accumulated - previous.residual) / previous.remaining);
    const remaining = previous.remaining - 1;
    const state = { ...previous, accumulated: previous.accumulated + amount, remaining,
      nextMonth: remaining ? monthAt(input.period, 1) : null, lastMonth: input.period };
    return save(req, asset, { kind: 'depreciation', date, period: input.period, amount,
      reference: '', note: 'Khấu hao đường thẳng theo kỳ', state }, previous);
  })();
  res.status(201).json({ data });
});

router.post('/ownership', access('update'), (req, res) => {
  const input = common.parse(req.body);
  const data = db().transaction(() => {
    const asset = assetById(input.assetId);
    validateDate(asset, input.date);
    if (asset.ownership !== 'finance_lease') throw conflict('Chỉ chuyển quyền sở hữu đối với tài sản thuê tài chính.');
    const previous = currentState(asset);
    if (previous?.remaining > 0 && previous.nextMonth < input.date.slice(0, 7)) throw badRequest('Ghi khấu hao các tháng trước ngày chuyển quyền.');
    db().prepare("UPDATE equipment_register SET ownership='owned',version=version+1 WHERE id=?").run(asset.id);
    return save(req, asset, { kind: 'ownership', date: input.date, reference: input.reference, note: input.note },
      { ownership: asset.ownership, leaseReference: asset.lease_reference });
  })();
  res.status(201).json({ data });
});

router.get('/history/:assetId', access('view'), (req, res) => {
  const asset = assetById(id.parse(req.params.assetId));
  const events = db().prepare(`SELECT f.*,u.full_name AS actor FROM asset_finance_events f
    JOIN users u ON u.id=f.created_by WHERE f.asset_id=? ORDER BY f.id DESC`).all(asset.id).map(decode);
  res.json({ data: events });
});

router.get('/reports', access('view'), (req, res) => {
  const input = z.object({ kind: z.enum(['depreciation', 'revaluation', 'ownership', 'annual', 'register', 'move', 'retire', 'check']),
    year: z.coerce.number().int().min(2000).max(2099).optional() }).parse(req.query);
  const paging = parsePaging(req.query);
  const lifecycle = ['register', 'move', 'retire', 'check'].includes(input.kind);
  const annual = input.kind === 'annual';
  const params = annual ? [String(input.year ?? today().slice(0, 4)) + '-%'] : [input.kind];
  const source = lifecycle
    ? "SELECT f.id,t.code,t.name,f.event_date AS date,f.note,f.snapshot_json FROM equipment_events f JOIN equipment_register t ON t.id=f.equipment_id WHERE t.kind='asset' AND f.kind=?"
    : annual
      ? `SELECT t.id,t.code,t.name,SUM(f.amount) AS amount,COUNT(*) AS periods FROM asset_finance_events f
        JOIN equipment_register t ON t.id=f.asset_id WHERE f.kind='depreciation' AND f.period_month LIKE ? GROUP BY t.id`
      : `SELECT f.id,t.code,t.name,f.effective_date AS date,f.period_month,f.amount,f.department,f.reference,f.note,f.state_json
        FROM asset_finance_events f JOIN equipment_register t ON t.id=f.asset_id WHERE f.kind=?`;
  const total = db().prepare(`SELECT COUNT(*) FROM (${source})`).pluck().get(...params);
  const rows = db().prepare(`SELECT * FROM (${source}) ORDER BY id DESC LIMIT ? OFFSET ?`).all(...params, paging.limit, paging.offset);
  res.json(pageResult(rows.map((row) => lifecycle ? { ...row, snapshot: JSON.parse(row.snapshot_json) } : decode(row)), total, paging));
});

export default router;
