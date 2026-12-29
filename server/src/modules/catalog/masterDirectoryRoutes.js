import { Router } from 'express';
import { z } from 'zod';
import { masterDirectory, masterDirectoryPermission as permission } from '../../../../shared/masterDirectory.js';
import { writeAudit } from '../../core/audit.js';
import { calendarDate } from '../../core/calendarDate.js';
import { badRequest, conflict, notFound } from '../../core/errors/index.js';
import { pageResult, parsePaging } from '../../core/paging.js';
import { getDb } from '../../db/connection.js';
import { requireAuth } from '../../middlewares/auth.js';
import { requirePermission } from '../../middlewares/permission.js';

const router = Router();
router.use(requireAuth);

const version = z.number().int().positive();
const status = z.enum(['active', 'inactive']);
const recordId = z.coerce.number().int().positive();
const recordFields = z.object({
  code: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(200),
  note: z.string().trim().max(500).default(''),
});
const getKind = (req) => {
  const { kind } = req.params;
  if (!Object.hasOwn(masterDirectory, kind)) throw notFound('Danh mục không tồn tại.');
  return kind;
};
const decode = ({ details_json, ...row }) => ({ ...row, details: JSON.parse(details_json) });

function validateDetails(kind, raw) {
  const fields = masterDirectory[kind].fields.map(({ key, type, min, max }) => {
    const schema = type === 'number' ? z.number().min(min).max(max)
      : type === 'date' ? calendarDate : z.string().trim().max(200);
    return [key, (['dueDays', 'allocationMonths', 'usefulLifeMonths'].includes(key) ? schema.int() : schema).optional()];
  });
  const details = z.object({ details: z.object(Object.fromEntries(fields)).strict() }).parse({ details: raw }).details;
  if (details.upperAmount < details.lowerAmount) {
    throw badRequest('Mức đến phải lớn hơn hoặc bằng mức từ.', [{ field: 'details.upperAmount', message: 'Nhập mức đến lớn hơn hoặc bằng mức từ.' }]);
  }
  return details;
}

function getRecord(db, kind, id) {
  const row = db.prepare('SELECT * FROM master_directory_records WHERE kind = ? AND id = ?').get(kind, id);
  if (!row) throw notFound('Không tìm thấy bản ghi trong danh mục này.');
  return decode(row);
}

function checkCode(db, kind, code, id = 0) {
  if (db.prepare('SELECT 1 FROM master_directory_records WHERE kind = ? AND code = ? AND id <> ?').get(kind, code, id)) {
    throw conflict('Mã đã tồn tại trong danh mục này.', 'CODE_TAKEN');
  }
}

function audit(req, action, before, after) {
  writeAudit({ userId: req.user.id, action, entity: 'master_directory_records', entityId: after.id, before, after, ip: req.ip });
}

router.get('/:kind', requirePermission(permission, 'view'), (req, res) => {
  const kind = getKind(req);
  const paging = parsePaging(req.query);
  const q = z.string().trim().max(200).default('').parse(req.query.q);
  const filterStatus = status.optional().parse(req.query.status);
  const where = ['kind = ?'];
  const params = [kind];
  if (q) {
    where.push('(instr(lower(code), lower(?)) > 0 OR instr(lower(name), lower(?)) > 0)');
    params.push(q, q);
  }
  if (filterStatus) {
    where.push('status = ?');
    params.push(filterStatus);
  }
  const clause = where.join(' AND ');
  const db = getDb();
  const total = db.prepare(`SELECT count(*) FROM master_directory_records WHERE ${clause}`).pluck().get(...params);
  const rows = db.prepare(`SELECT * FROM master_directory_records WHERE ${clause} ORDER BY code LIMIT ? OFFSET ?`)
    .all(...params, paging.limit, paging.offset).map(decode);
  res.json(pageResult(rows, total, paging));
});

router.post('/:kind', requirePermission(permission, 'create'), (req, res) => {
  const kind = getKind(req);
  const { code, name, note } = recordFields.parse(req.body);
  const details = validateDetails(kind, req.body.details ?? {});
  const db = getDb();
  const data = db.transaction(() => {
    checkCode(db, kind, code);
    const row = decode(db.prepare(`INSERT INTO master_directory_records (kind, code, name, note, details_json)
      VALUES (?, ?, ?, ?, ?) RETURNING *`).get(kind, code, name, note, JSON.stringify(details)));
    audit(req, 'MASTER_DIRECTORY_CREATE', null, row);
    return row;
  }).immediate();
  res.status(201).json({ data });
});

router.put('/:kind/:id', requirePermission(permission, 'update'), (req, res) => {
  const kind = getKind(req);
  const id = recordId.parse(req.params.id);
  const input = recordFields.extend({ version }).parse(req.body);
  const details = validateDetails(kind, req.body.details ?? {});
  const db = getDb();
  const data = db.transaction(() => {
    const before = getRecord(db, kind, id);
    if (before.version !== input.version) throw conflict('Bản ghi đã thay đổi. Hãy mở lại để tiếp tục.');
    checkCode(db, kind, input.code, id);
    const after = decode(db.prepare(`UPDATE master_directory_records SET code = ?, name = ?, note = ?, details_json = ?,
      version = version + 1, updated_at = datetime('now') WHERE id = ? RETURNING *`)
      .get(input.code, input.name, input.note, JSON.stringify(details), id));
    audit(req, 'MASTER_DIRECTORY_UPDATE', before, after);
    return after;
  }).immediate();
  res.json({ data });
});

router.patch('/:kind/:id/status', requirePermission(permission, 'cancel'), (req, res) => {
  const kind = getKind(req);
  const id = recordId.parse(req.params.id);
  const input = z.object({ version, status, reason: z.string().trim().min(1).max(500) }).parse(req.body);
  const db = getDb();
  const data = db.transaction(() => {
    const before = getRecord(db, kind, id);
    if (before.version !== input.version) throw conflict('Bản ghi đã thay đổi. Hãy mở lại để tiếp tục.');
    if (before.status === input.status) return before;
    const after = decode(db.prepare(`UPDATE master_directory_records SET status = ?, version = version + 1,
      updated_at = datetime('now') WHERE id = ? RETURNING *`).get(input.status, id));
    audit(req, 'MASTER_DIRECTORY_STATUS', before, { ...after, reason: input.reason });
    return after;
  }).immediate();
  res.json({ data });
});

export default router;
