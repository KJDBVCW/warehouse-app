import { getDb } from '../../db/connection.js';
import { normalizeUsername } from '../../core/username.js';
import { hasPermission, isAdmin } from '../../core/permissions/index.js';
import { allowedWarehouseIds, assertWarehouseAccess, canUseWarehouse } from '../../core/warehouseScope.js';
import { conflict, notFound, ruleViolation } from '../../core/errors/index.js';
import { writeAudit } from '../../core/audit.js';
import { getDeliveryClearance } from './deliveryPayments.js';
import { getPicking } from './picking.js';

export function getShiftBoard({ warehouseId, shift }, actor) {
  const db = getDb();
  if (warehouseId) assertWarehouseAccess(actor, warehouseId);
  const allowed = warehouseId ? [warehouseId] : allowedWarehouseIds(actor);
  if (allowed?.length === 0) return [];
  const scope = allowed ? `w.id IN (${allowed.map(() => '?').join(',')})` : '1=1';
  const query = (sql) => db.prepare(sql.replace(':scope', scope)).all(...(allowed ?? []));
  const can = (fn) => hasPermission(actor, fn, 'view');
  const rows = [];
  const assignments = new Map(query(`SELECT a.*,u.full_name AS owner FROM shift_board_assignments a
    JOIN warehouses w ON w.id=a.warehouse_id JOIN users u ON u.id=a.assignee_id WHERE :scope`)
    .map((row) => [row.source_key, row]));
  const tasks = can('WH_TASK') ? query(`
    SELECT a.*,u.full_name AS owner,w.code AS warehouse,d.doc_no AS docNo,d.doc_type AS docType
    FROM warehouse_tasks a JOIN warehouses w ON w.id=a.warehouse_id JOIN users u ON u.id=a.assignee_id
    LEFT JOIN inventory_documents d ON d.id=a.document_id
    WHERE a.status IN ('assigned','in_progress','exception') AND :scope`).filter((task) =>
      task.assignee_id === actor.id || hasPermission(actor, 'WH_TASK', 'create') || hasPermission(actor, 'WH_TASK', 'cancel')) : [];
  const docTasks = new Map(tasks.filter((task) => task.document_id && task.status !== 'exception').map((task) => [task.document_id, task]));
  const push = (kind, data, path, task = null) => {
    const id = `${kind}-${data.id}`;
    const assignment = assignments.get(id);
    const shiftName = assignment?.shift_name ?? task?.shift_name ?? null;
    if (shift && shiftName && shiftName.toLocaleLowerCase('vi') !== shift.toLocaleLowerCase('vi')) return;
    rows.push({ ...data, id, kind, path, owner: assignment?.owner ?? data.owner ?? task?.owner ?? null,
      due: assignment?.due_date ?? data.due ?? task?.due_date ?? null, shift: shiftName, version: assignment?.version ?? 0 });
  };
  if (can('LOT_QUALITY')) {
    for (const row of query(`SELECT q.lot_id AS id,d.id AS documentId,d.doc_no AS source,w.code AS warehouse,
      l.lot_no AS detail FROM incoming_quality_checks q JOIN inventory_documents d ON d.id=q.document_id
      JOIN lots l ON l.id=q.lot_id JOIN warehouses w ON w.id=d.warehouse_id WHERE q.status='pending' AND :scope`)) {
      push('qc', row, `/catalog/incoming-quality?q=${encodeURIComponent(row.detail)}`);
    }
  }
  if (can('INV_RECEIPT') || can('CAT_WAREHOUSE')) {
    for (const row of query(`SELECT b.id||'-'||i.id||'-'||COALESCE(l.id,0) AS id,w.code AS warehouse,
      b.code AS source,i.code || COALESCE(' · '||l.lot_no,'') AS detail,
      (SELECT d.id FROM stock_ledger s JOIN inventory_documents d ON d.id=s.document_id
        WHERE s.bin_id=b.id AND s.item_id=i.id AND s.lot_id IS l.id AND s.qty_in_milli>0
          AND d.doc_type='NK' AND d.status='posted' ORDER BY s.posting_date DESC,s.id DESC LIMIT 1) AS documentId
      FROM stock_balances s JOIN warehouses w ON w.id=s.warehouse_id JOIN bins b ON b.id=s.bin_id
      JOIN zones z ON z.id=b.zone_id JOIN items i ON i.id=s.item_id LEFT JOIN lots l ON l.id=s.lot_id
      WHERE s.qty_milli>0 AND (z.type='receiving' OR w.type='new_items')
        AND (l.id IS NULL OR l.status='available') AND :scope`)) {
      push('putaway', { ...row, documentId: can('INV_RECEIPT') ? row.documentId : null }, row.documentId && can('INV_RECEIPT') ? `/warehouse/receipts?open=${row.documentId}`
        : can('CAT_WAREHOUSE') ? '/catalog/pog-ops' : null, docTasks.get(row.documentId));
    }
  }
  if (can('CAT_WAREHOUSE')) {
    for (const row of query(`SELECT d.id,d.doc_no AS source,w.code AS warehouse,w.id AS warehouseId,
      d.defect_type || CASE WHEN d.lot_quarantined=1 THEN ' · Đã cách ly lô' ELSE '' END AS detail
      FROM warehouse_damage_reports d JOIN warehouses w ON w.id=d.warehouse_id
      WHERE d.status IN ('open','in_progress') AND :scope`)) {
      push('damage', row, `/warehouse/control?view=damage&warehouseId=${row.warehouseId}`);
    }
  }
  if (can('INV_ISSUE')) {
    for (const row of query(`SELECT d.id,d.doc_no AS source,w.code AS warehouse,u.full_name AS owner,c.checked_at AS checkedAt,
      CASE WHEN d.source_type='DBH' THEN so.doc_no ELSE p.doc_no END AS detail,
      so.expected_date AS due FROM inventory_documents d JOIN warehouses w ON w.id=d.warehouse_id
      LEFT JOIN picking_checks c ON c.document_id=d.id LEFT JOIN users u ON u.id=c.worker_id
      LEFT JOIN sales_orders so ON d.source_type='DBH' AND so.id=d.source_id
      LEFT JOIN production_orders p ON d.source_type='LSX' AND p.id=d.source_id
      WHERE d.doc_type='XK' AND d.status='draft' AND d.source_id IS NOT NULL
        AND (d.source_type='DBH' AND d.reason='sales' OR d.source_type='LSX' AND d.reason='production_material')
        AND :scope`)) {
      if (row.checkedAt && getPicking(row.id, actor).checkedAt) continue;
      push('picking', row, `/warehouse/issues?open=${row.id}`, docTasks.get(row.id));
    }
    const trips = query(`SELECT t.id,t.doc_no AS source,t.driver_name AS owner,t.planned_date AS due,w.code AS warehouse,
      d.source_id AS orderId,d.doc_no AS detail FROM delivery_trips t JOIN warehouses w ON w.id=t.warehouse_id
      JOIN delivery_trip_docs td ON td.trip_id=t.id JOIN inventory_documents d ON d.id=td.inventory_doc_id
      WHERE t.actual_depart_at IS NULL AND t.status IN ('planned','loading','issue') AND d.reason='sales'
        AND d.source_type='DBH' AND d.status='posted' AND :scope`);
    const blocked = new Map();
    for (const row of trips) {
      if (getDeliveryClearance(row.orderId).status !== 'waiting') continue;
      if (blocked.has(row.id)) blocked.get(row.id).detail += ` · ${row.detail}`;
      else blocked.set(row.id, { ...row });
    }
    for (const row of blocked.values()) push('blocked', { ...row, owner: null }, `/warehouse/delivery?open=${row.id}`);
  }
  if (can('STOCKTAKE')) {
    for (const row of query(`SELECT k.id,k.doc_no AS source,w.code AS warehouse,u.full_name AS owner,
      CASE WHEN m.status='pending_accountant' THEN 'Chờ kế toán'
        WHEN m.status='pending_director' THEN 'Chờ giám đốc' ELSE 'Chờ xác minh hoặc giải trình' END AS detail
      FROM stocktakes k JOIN warehouses w ON w.id=k.warehouse_id
      LEFT JOIN stocktake_resolution_minutes m ON m.stocktake_id=k.id AND m.status LIKE 'pending_%'
      LEFT JOIN users u ON u.id=(SELECT r.assignee_id FROM stocktake_round_searches r JOIN stocktake_lines l ON l.id=r.line_id
        WHERE l.stocktake_id=k.id AND r.confirmed_at IS NULL ORDER BY l.id LIMIT 1)
      WHERE k.status NOT IN ('posted','cancelled') AND :scope AND (m.id IS NOT NULL OR EXISTS (
        SELECT 1 FROM stocktake_lines l WHERE l.stocktake_id=k.id AND (l.diff_qty_milli<>0 OR EXISTS (
          SELECT 1 FROM stocktake_round_values v JOIN stocktake_round_records r ON r.id=v.record_id
          WHERE v.line_id=l.id AND r.kind='verify' AND v.qty_milli<>l.book_qty_milli))) )`)) {
      push('variance', row, `/warehouse/stocktake?open=${row.id}`);
    }
  }
  for (const task of tasks) {
    push('task', { id: task.id, source: task.docNo || 'Việc theo ca', detail: task.title, warehouse: task.warehouse },
      '/warehouse/tasks', task);
  }
  return rows.sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.source.localeCompare(b.source, 'vi'));
}

export function assignShiftItem(key, input, actor, ip) {
  const db = getDb();
  return db.transaction(() => {
    const row = getShiftBoard({}, actor).find((entry) => entry.id === key && entry.kind !== 'task');
    if (!row) throw notFound('Không tìm thấy việc còn mở được phép phân công.');
    if (row.version !== input.version) throw conflict('Phân công đã thay đổi. Tải lại màn hình điều hành ca.');
    const warehouse = db.prepare('SELECT id FROM warehouses WHERE code=?').pluck().get(row.warehouse);
    const user = db.prepare("SELECT id FROM users WHERE username=? COLLATE NOCASE AND status='active'").get(normalizeUsername(input.username));
    if (user) user.roles = db.prepare('SELECT r.code FROM roles r JOIN user_roles ur ON ur.role_id=r.id WHERE ur.user_id=?').all(user.id);
    const permission = { qc: 'LOT_QUALITY', putaway: 'INV_RECEIPT', damage: 'CAT_WAREHOUSE',
      picking: 'INV_ISSUE', blocked: 'INV_ISSUE', variance: 'STOCKTAKE' }[row.kind];
    if (!user || !canUseWarehouse(user, warehouse) || (!isAdmin(user) && !hasPermission(user, permission, 'view'))) {
      throw ruleViolation('SHIFT_BOARD_ASSIGNEE', 'Người nhận phải đang hoạt động, được cấp kho và được xem nghiệp vụ tương ứng.');
    }
    const previous = db.prepare('SELECT * FROM shift_board_assignments WHERE source_key=?').get(key) ?? null;
    db.prepare(`INSERT INTO shift_board_assignments (source_key,warehouse_id,assignee_id,due_date,shift_name)
      VALUES (?,?,?,?,?) ON CONFLICT(source_key) DO UPDATE SET assignee_id=excluded.assignee_id,
      due_date=excluded.due_date,shift_name=excluded.shift_name,version=shift_board_assignments.version+1`)
      .run(key, warehouse, user.id, input.dueDate, input.shift);
    const after = db.prepare('SELECT * FROM shift_board_assignments WHERE source_key=?').get(key);
    writeAudit({ userId: actor.id, action: 'SHIFT_BOARD_ASSIGN', entity: 'shift_board_assignments', entityId: key,
      before: previous, after, ip });
    return { id: key, version: after.version };
  })();
}
