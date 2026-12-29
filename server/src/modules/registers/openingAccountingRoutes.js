import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../../db/connection.js';
import { calendarDate } from '../../core/calendarDate.js';
import { parsePaging, pageResult } from '../../core/paging.js';
import { assertPeriodOpen } from '../../core/periods.js';
import { writeAudit } from '../../core/audit.js';
import { badRequest, conflict, notFound } from '../../core/errors/index.js';
import { requireAuth } from '../../middlewares/auth.js';
import { requirePermission } from '../../middlewares/permission.js';

const router = Router();
router.use(requireAuth);
const permission = 'OPENING_ACCOUNTING';
const kinds = z.enum(['account', 'customer', 'supplier', 'employee', 'tools', 'assets', 'prepaid', 'wip']);
const id = z.coerce.number().int().positive();
const text = z.string().trim().min(1).max(200);
const value = z.number().int().min(0).max(1e12);
const common = z.object({
  openingDate: calendarDate, recordCode: z.string().trim().min(1).max(80),
  sourceReference: text, note: z.string().trim().max(500).default(''),
});
const debitCredit = { amount: value.positive(), side: z.enum(['debit', 'credit']) };
const carriedCosts = { subject: text, original: value.positive(), used: value, department: text };
const schemas = {
  account: common.extend({ subject: text, ...debitCredit }),
  customer: common.extend({ partnerId: id, ...debitCredit, dueDate: calendarDate.optional() }),
  supplier: common.extend({ partnerId: id, ...debitCredit, dueDate: calendarDate.optional() }),
  employee: common.extend({ subject: text, employeeCode: text, ...debitCredit, dueDate: calendarDate.optional() }),
  tools: common.extend({ ...carriedCosts, quantity: z.number().int().positive().max(1e9) }),
  assets: common.extend(carriedCosts),
  prepaid: common.extend(carriedCosts),
  wip: common.extend({ subject: text, amount: value.positive(), department: text }),
};

const decode = ({ details_json, ...row }) => ({ ...row, details: JSON.parse(details_json) });
function audit(req, action, before, after) {
  writeAudit({ userId: req.user.id, action, entity: 'opening_accounting_records', entityId: after.id, before, after, ip: req.ip });
}

router.get('/:kind', requirePermission(permission, 'view'), (req, res) => {
  const kind = kinds.parse(req.params.kind);
  const date = calendarDate.optional().parse(req.query.date);
  const paging = parsePaging(req.query);
  const clause = `WHERE r.kind = ?${date ? ' AND r.opening_date = ?' : ''}`;
  const params = date ? [kind, date] : [kind];
  const db = getDb();
  const total = db.prepare(`SELECT COUNT(*) FROM opening_accounting_records r ${clause}`).pluck().get(...params);
  const data = db.prepare(`SELECT r.*, u.full_name AS actor FROM opening_accounting_records r
    JOIN users u ON u.id = r.created_by ${clause} ORDER BY r.opening_date DESC, r.id DESC LIMIT ? OFFSET ?`)
    .all(...params, paging.limit, paging.offset).map(decode);
  res.json(pageResult(data, total, paging));
});

router.post('/:kind', requirePermission(permission, 'create'), (req, res) => {
  const kind = kinds.parse(req.params.kind);
  const { openingDate, recordCode, sourceReference, partnerId, subject: enteredSubject, ...details } = schemas[kind].parse(req.body);
  if (details.used > details.original) throw badRequest('Giá trị đã phân bổ hoặc khấu hao vượt giá trị ban đầu.');
  const amount = details.amount ?? details.original - details.used;
  if (amount <= 0) throw badRequest('Chỉ ghi nhận khoản còn số dư đầu kỳ.');
  const db = getDb();
  const data = db.transaction(() => {
    assertPeriodOpen(openingDate);
    let subject = enteredSubject;
    if (partnerId) {
      const partner = db.prepare('SELECT name, is_customer, is_supplier FROM partners WHERE id = ?').get(partnerId);
      if (!partner || !(kind === 'customer' ? partner.is_customer : partner.is_supplier)) {
        throw badRequest('Đối tác không thuộc đúng nhóm công nợ.');
      }
      subject = partner.name;
    }
    if (db.prepare(`SELECT 1 FROM opening_accounting_records WHERE kind = ? AND opening_date = ? AND record_code = ? AND status = 'recorded'`)
      .get(kind, openingDate, recordCode)) throw conflict('Mã số dư đã tồn tại ở ngày đầu kỳ này.');
    const row = db.prepare(`INSERT INTO opening_accounting_records(kind, opening_date, record_code, subject, partner_id, source_reference,
      amount, details_json, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`)
      .get(kind, openingDate, recordCode, subject, partnerId ?? null, sourceReference, amount, JSON.stringify(details), req.user.id);
    audit(req, 'OPENING_ACCOUNTING_CREATE', null, row);
    return decode(row);
  })();
  res.status(201).json({ data });
});

router.post('/:kind/:id/cancel', requirePermission(permission, 'cancel'), (req, res) => {
  const kind = kinds.parse(req.params.kind);
  const rowId = id.parse(req.params.id);
  const reason = z.string().trim().min(3).max(500).parse(req.body?.reason);
  const db = getDb();
  const data = db.transaction(() => {
    const before = db.prepare('SELECT * FROM opening_accounting_records WHERE id = ? AND kind = ?').get(rowId, kind);
    if (!before) throw notFound('Không tìm thấy hồ sơ số dư.');
    if (before.status !== 'recorded') throw conflict('Hồ sơ đã được hủy.');
    assertPeriodOpen(before.opening_date);
    const after = db.prepare(`UPDATE opening_accounting_records SET status = 'cancelled', cancelled_by = ?, cancel_reason = ?,
      cancelled_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? RETURNING *`).get(req.user.id, reason, rowId);
    audit(req, 'OPENING_ACCOUNTING_CANCEL', before, after);
    return decode(after);
  })();
  res.json({ data });
});

export default router;
