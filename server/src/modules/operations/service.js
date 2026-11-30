import { getDb } from '../../db/connection.js';
import { normalizeUsername } from '../../core/username.js';
import { writeAudit } from '../../core/audit.js';
import { conflict, forbidden, notFound, ruleViolation } from '../../core/errors/index.js';
import { hasPermission } from '../../core/permissions/index.js';
import { allowedWarehouseIds, assertWarehouseAccess, canUseWarehouse } from '../../core/warehouseScope.js';
import { findActiveUserById } from '../auth/repository.js';
import { DOC_TYPE_META } from '../inventory/schema.js';
import { createStocktake } from '../stocktake/service.js';

const db = () => getDb();
const today = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
const taskSelect = `SELECT t.id, t.warehouse_id AS warehouseId, w.code AS warehouseCode,
  t.title, t.shift_name AS shiftName, t.due_date AS dueDate, t.instructions, t.status,
  t.assignee_id AS assigneeId, u.full_name AS assigneeName, t.result_note AS resultNote, t.version,
  t.document_id AS documentId, d.doc_no AS documentNo, d.doc_type AS documentType,
  t.replenishment_id AS replenishmentId, b.code AS replenishmentBin, t.updated_at AS updatedAt
  FROM warehouse_tasks t JOIN warehouses w ON w.id = t.warehouse_id JOIN users u ON u.id = t.assignee_id
  LEFT JOIN inventory_documents d ON d.id = t.document_id LEFT JOIN replenishment_tasks rp ON rp.id = t.replenishment_id
  LEFT JOIN bins b ON b.id = rp.bin_id`;
const task = (id) => db().prepare(`${taskSelect} WHERE t.id = ?`).get(id);
const planSelect = `SELECT p.id, p.warehouse_id AS warehouseId, w.code AS warehouseCode,
  p.zone_id AS zoneId, z.code AS zoneCode, z.name AS zoneName, p.interval_days AS intervalDays,
  p.active, COALESCE(CASE WHEN s.status = 'posted' THEN date(s.posting_date, '+' || p.interval_days || ' days')
    ELSE r.due_date END, p.first_date) AS dueDate,
  s.id AS stocktakeId, s.doc_no AS stocktakeNo, s.status AS stocktakeStatus
  FROM cycle_count_plans p JOIN warehouses w ON w.id = p.warehouse_id JOIN zones z ON z.id = p.zone_id
  LEFT JOIN cycle_count_runs r ON r.stocktake_id = (
    SELECT r2.stocktake_id FROM cycle_count_runs r2 WHERE r2.plan_id = p.id ORDER BY r2.stocktake_id DESC LIMIT 1
  )
  LEFT JOIN stocktakes s ON s.id = r.stocktake_id`;
const plan = (id) => db().prepare(`${planSelect} WHERE p.id = ?`).get(id);

function scopedConditions(actor, field, warehouseId) {
  if (warehouseId) {
    assertWarehouseAccess(actor, warehouseId);
    return { where: [`${field} = ?`], params: [warehouseId] };
  }
  const allowed = allowedWarehouseIds(actor);
  if (allowed === null) return { where: [], params: [] };
  if (!allowed.length) return { where: ['1 = 0'], params: [] };
  return { where: [`${field} IN (${allowed.map(() => '?').join(',')})`], params: allowed };
}

function readPage(select, { where, params }, sort, { limit, offset }) {
  const sql = where.length ? `${select} WHERE ${where.join(' AND ')}` : select;
  const total = db().prepare(`SELECT COUNT(*) FROM (${sql})`).pluck().get(...params);
  return { total, rows: db().prepare(`${sql} ORDER BY ${sort} LIMIT ? OFFSET ?`).all(...params, limit, offset) };
}

function requireActiveWarehouse(warehouseId, actor) {
  assertWarehouseAccess(actor, warehouseId);
  if (!db().prepare("SELECT 1 FROM warehouses WHERE id = ? AND status = 'active'").get(warehouseId)) {
    throw ruleViolation('WH_OPERATIONS_INACTIVE', 'Kho không còn hoạt động.');
  }
}

export function listTasks({ warehouseId, status }, paging, actor) {
  const filters = scopedConditions(actor, 't.warehouse_id', warehouseId);
  if (!hasPermission(actor, 'WH_TASK', 'create') && !hasPermission(actor, 'WH_TASK', 'cancel')) {
    filters.where.push('t.assignee_id = ?');
    filters.params.push(actor.id);
  }
  if (status) {
    filters.where.push('t.status = ?');
    filters.params.push(status);
  }
  return readPage(taskSelect, filters, "CASE WHEN t.status IN ('assigned', 'in_progress') THEN 0 ELSE 1 END, t.due_date, t.id DESC", paging);
}

function resolveTaskSource(input, actor) {
  if (input.documentNo) {
    const doc = db().prepare(`SELECT id, doc_type FROM inventory_documents WHERE doc_no = ? COLLATE NOCASE
      AND status <> 'cancelled' AND (warehouse_id = ? OR dest_warehouse_id = ?)`)
      .get(input.documentNo, input.warehouseId, input.warehouseId);
    if (!doc || !hasPermission(actor, DOC_TYPE_META[doc.doc_type]?.fn, 'view')) {
      throw ruleViolation('WH_TASK_SOURCE', 'Chọn chứng từ còn hiệu lực mà bạn được xem tại kho này.');
    }
    return { id: doc.id, field: 'document_id' };
  }
  if (input.replenishmentId) {
    const row = db().prepare("SELECT id FROM replenishment_tasks WHERE id = ? AND warehouse_id = ? AND status = 'open'")
      .get(input.replenishmentId, input.warehouseId);
    if (!row || !hasPermission(actor, 'CAT_WAREHOUSE', 'view')) {
      throw ruleViolation('WH_TASK_SOURCE', 'Chọn việc bổ sung POG đang mở tại kho này.');
    }
    return { id: row.id, field: 'replenishment_id' };
  }
  return null;
}

export function assignTask(input, actor, ip) {
  return db().transaction(() => {
    requireActiveWarehouse(input.warehouseId, actor);
    const userId = db().prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE').pluck().get(normalizeUsername(input.username));
    const worker = userId && findActiveUserById(userId);
    if (!worker || !canUseWarehouse(worker, input.warehouseId) || !hasPermission(worker, 'WH_TASK', 'view')
      || !hasPermission(worker, 'WH_TASK', 'update')) {
      throw ruleViolation('WH_TASK_ASSIGNEE', 'Người nhận việc phải có quyền xem, cập nhật việc và quyền trên kho.');
    }
    const source = resolveTaskSource(input, actor);
    if (source && db().prepare(`SELECT 1 FROM warehouse_tasks WHERE ${source.field} = ? AND status IN ('assigned', 'in_progress')`).get(source.id)) {
      throw conflict('Nguồn này đã có việc đang mở.', 'WH_TASK_ALREADY_OPEN');
    }
    const inserted = db().prepare(`INSERT INTO warehouse_tasks
      (warehouse_id, assignee_id, title, shift_name, due_date, instructions, document_id, replenishment_id, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(input.warehouseId, worker.id, input.title, input.shiftName, input.dueDate,
      input.instructions, input.documentNo ? source.id : null, input.replenishmentId ? source.id : null, actor.id);
    const after = task(Number(inserted.lastInsertRowid));
    writeAudit({ action: 'WH_TASK_ASSIGN', entity: 'warehouse_tasks', entityId: after.id, userId: actor.id, ip, after });
    return after;
  })();
}

export function updateTask(id, { version, status, note }, actor, ip) {
  return db().transaction(() => {
    const before = task(id);
    if (!before) throw notFound('Không tìm thấy việc kho.');
    assertWarehouseAccess(actor, before.warehouseId);
    if (status !== 'cancelled' && before.assigneeId !== actor.id) throw forbidden('Chỉ người được giao mới được cập nhật kết quả.');
    if (before.version !== version) throw conflict('Việc kho đã thay đổi. Tải lại trước khi cập nhật.', 'WH_TASK_STALE');
    const transitions = { assigned: ['in_progress', 'cancelled'], in_progress: ['done', 'exception', 'cancelled'] };
    if (!transitions[before.status]?.includes(status)) throw ruleViolation('WH_TASK_TRANSITION', 'Trạng thái việc kho không cho phép thao tác này.');
    if ((status === 'exception' || status === 'cancelled') && !note) {
      throw ruleViolation('WH_TASK_NOTE', 'Nhập lý do hủy hoặc nội dung ngoại lệ.');
    }
    db().prepare(`UPDATE warehouse_tasks SET status = ?, result_note = ?, version = version + 1,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).run(status, note || null, id);
    const after = task(id);
    writeAudit({ action: 'WH_TASK_PROGRESS', entity: 'warehouse_tasks', entityId: id, userId: actor.id, ip, before, after });
    return after;
  })();
}

export function listPlans(paging, actor) {
  return readPage(planSelect, scopedConditions(actor, 'p.warehouse_id'), 'p.active DESC, dueDate, p.id DESC', paging);
}

export function createPlan(input, actor, ip) {
  return db().transaction(() => {
    requireActiveWarehouse(input.warehouseId, actor);
    if (!db().prepare("SELECT 1 FROM zones WHERE id = ? AND warehouse_id = ? AND status = 'active'").get(input.zoneId, input.warehouseId)) {
      throw ruleViolation('CYCLE_COUNT_ZONE', 'Chọn khu đang hoạt động trong kho.');
    }
    if (db().prepare('SELECT 1 FROM cycle_count_plans WHERE zone_id = ? AND active = 1').get(input.zoneId)) {
      throw conflict('Khu đã có lịch kiểm kê đang hoạt động.', 'CYCLE_COUNT_PLAN_EXISTS');
    }
    const inserted = db().prepare(`INSERT INTO cycle_count_plans
      (warehouse_id, zone_id, first_date, interval_days, created_by) VALUES (?, ?, ?, ?, ?)`)
      .run(input.warehouseId, input.zoneId, input.firstDate, input.intervalDays, actor.id);
    const after = plan(Number(inserted.lastInsertRowid));
    writeAudit({ action: 'CYCLE_COUNT_PLAN_CREATE', entity: 'cycle_count_plans', entityId: after.id, userId: actor.id, ip, after });
    return after;
  })();
}

export function openPlan(id, actor, ip) {
  return db().transaction(() => {
    const before = plan(id);
    if (!before) throw notFound('Không tìm thấy lịch kiểm kê.');
    requireActiveWarehouse(before.warehouseId, actor);
    if (!hasPermission(actor, 'STOCKTAKE', 'view') || !hasPermission(actor, 'STOCKTAKE', 'create')) {
      throw forbidden('Cần quyền xem và lập phiếu kiểm kê.');
    }
    if (!before.active) throw ruleViolation('CYCLE_COUNT_STOPPED', 'Lịch kiểm kê đã dừng.');
    if (before.stocktakeId && !['posted', 'cancelled'].includes(before.stocktakeStatus)) return before;
    if (db().prepare(`SELECT 1 FROM cycle_count_runs r JOIN cycle_count_plans p ON p.id = r.plan_id
      JOIN stocktakes s ON s.id = r.stocktake_id WHERE p.zone_id = ? AND s.status NOT IN ('posted', 'cancelled')`).get(before.zoneId)) {
      throw conflict('Khu vẫn còn phiếu từ lịch kiểm kê trước đang xử lý.', 'CYCLE_COUNT_ZONE_OPEN');
    }
    const day = today();
    if (before.dueDate > day) throw ruleViolation('CYCLE_COUNT_NOT_DUE', 'Chưa đến ngày kiểm kê.');
    const st = createStocktake({ warehouseId: before.warehouseId, docDate: day, scopeType: 'zone',
      scopeId: before.zoneId, twoRounds: true, note: `Kiểm kê luân phiên · kỳ ${before.dueDate}` }, actor, ip);
    db().prepare('INSERT INTO cycle_count_runs (stocktake_id, plan_id, due_date) VALUES (?, ?, ?)').run(st.id, id, before.dueDate);
    const after = plan(id);
    writeAudit({ action: 'CYCLE_COUNT_OPEN', entity: 'cycle_count_plans', entityId: id, userId: actor.id, ip, before, after });
    return after;
  })();
}

export function stopPlan(id, note, actor, ip) {
  return db().transaction(() => {
    const before = plan(id);
    if (!before) throw notFound('Không tìm thấy lịch kiểm kê.');
    assertWarehouseAccess(actor, before.warehouseId);
    if (!before.active) throw ruleViolation('CYCLE_COUNT_STOPPED', 'Lịch kiểm kê đã dừng.');
    db().prepare('UPDATE cycle_count_plans SET active = 0 WHERE id = ?').run(id);
    const after = plan(id);
    writeAudit({ action: 'CYCLE_COUNT_STOP', entity: 'cycle_count_plans', entityId: id, userId: actor.id, ip, before, after: { ...after, note } });
    return after;
  })();
}
