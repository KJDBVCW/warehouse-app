import { getDb } from '../../db/connection.js';
import { writeAudit } from '../../core/audit.js';
import { forbidden, notFound, ruleViolation } from '../../core/errors/index.js';
import { hasPermission } from '../../core/permissions/index.js';

const db = getDb;
const hasRole = (actor, role) => actor.roles.some((entry) => entry.code === role);
const now = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const fromMinor = (value) => value / 100;
const minor = (value) => Math.round(value * 100);

function orderFor(id) {
  const order = db().prepare('SELECT id, status, doc_no FROM sales_orders WHERE id = ?').get(id);
  if (!order) throw notFound('Không tìm thấy đơn bán hàng.');
  return order;
}

function planFor(id) {
  return db().prepare('SELECT * FROM sale_payment_plans WHERE order_id = ?').get(id);
}

function stagesFor(id) {
  return db().prepare(`SELECT s.*, COALESCE(SUM(r.received_minor),0) AS received_minor
    FROM sale_payment_stages s LEFT JOIN sale_payment_receipts r ON r.stage_id = s.id
    WHERE s.order_id = ? GROUP BY s.id ORDER BY s.stage_no`).all(id);
}

function clearance(plan, stages) {
  if (!plan) return { status: 'not_configured', pending: 0 };
  const pending = stages.filter((stage) => stage.before_delivery && stage.received_minor < stage.planned_minor).length;
  return { status: pending ? (plan.exception_by ? 'exception' : 'waiting') : 'ready', pending };
}

export function getDeliveryClearance(id) {
  const plan = planFor(id);
  return clearance(plan, plan ? stagesFor(id) : []);
}

export function getSalePaymentPlan(id, actor) {
  const canConfigure = hasPermission(actor, 'SALES_ORDER', 'update');
  const canReceive = hasRole(actor, 'WH_ACCOUNTANT');
  const canExcept = hasRole(actor, 'BOD');
  if (!hasPermission(actor, 'SALES_ORDER', 'view') && !canConfigure && !canReceive && !canExcept) throw forbidden();
  const order = orderFor(id);
  const plan = planFor(id);
  const stages = plan ? stagesFor(id) : [];
  const receipts = db().prepare(`SELECT r.id, r.reference, r.received_minor, r.received_on, u.full_name
    FROM sale_payment_receipts r JOIN users u ON u.id = r.recorded_by WHERE r.stage_id = ? ORDER BY r.id`);
  const exceptionBy = plan?.exception_by ? db().prepare('SELECT full_name FROM users WHERE id = ?').pluck().get(plan.exception_by) : null;
  return { ...clearance(plan, stages), canConfigure: canConfigure && order.status !== 'cancelled', canReceive, canExcept,
    currency: plan?.currency ?? null, total: plan ? fromMinor(plan.total_minor) : null,
    exception: exceptionBy ? { by: exceptionBy, reason: plan.exception_reason, at: plan.exception_at } : null,
    stages: stages.map((stage) => ({
      id: stage.id, number: stage.stage_no, description: stage.description, dueDate: stage.due_date,
      planned: fromMinor(stage.planned_minor), received: fromMinor(stage.received_minor),
      remaining: fromMinor(stage.planned_minor - stage.received_minor), beforeDelivery: !!stage.before_delivery,
      receipts: receipts.all(stage.id).map((receipt) => ({ id: receipt.id, amount: fromMinor(receipt.received_minor),
        reference: receipt.reference, receivedOn: receipt.received_on, by: receipt.full_name })),
    })) };
}

export function configureSalePayment(id, input, actor, ip) {
  if (!hasPermission(actor, 'SALES_ORDER', 'update')) throw forbidden();
  return db().transaction(() => {
    const order = orderFor(id);
    if (order.status === 'cancelled') throw ruleViolation('PAYMENT_CANCELLED', 'Đơn bán đã hủy.');
    const before = getSalePaymentPlan(id, actor);
    const moved = db().prepare(`SELECT 1 FROM inventory_documents d JOIN delivery_trip_docs td ON td.inventory_doc_id=d.id
      JOIN delivery_trips t ON t.id=td.trip_id WHERE d.source_type='DBH' AND d.source_id=?
      AND (t.actual_depart_at IS NOT NULL OR t.actual_delivered_at IS NOT NULL OR td.delivery_status IN ('partial','delivered')) LIMIT 1`).get(id);
    if (moved || before.exception || before.stages.some((stage) => stage.receipts.length)) {
      throw ruleViolation('PAYMENT_PLAN_LOCKED', 'Lịch đã có xác nhận tiền, ngoại lệ hoặc hàng đã bàn giao.');
    }
    const scaleOk = (amount) => Number.isSafeInteger(minor(amount)) && Math.abs(amount * 100 - minor(amount)) < 0.0001 &&
      (input.currency !== 'VND' || Number.isInteger(amount));
    if (![input.total, ...input.stages.map((stage) => stage.amount)].every(scaleOk) ||
        input.stages.reduce((sum, stage) => sum + minor(stage.amount), 0) !== minor(input.total)) {
      throw ruleViolation('PAYMENT_TOTAL', 'Tổng các đợt phải bằng giá trị hợp đồng. Dùng tối đa hai chữ số lẻ, VND dùng số nguyên.');
    }
    db().prepare(`INSERT INTO sale_payment_plans (order_id,currency,total_minor) VALUES (?,?,?)
      ON CONFLICT(order_id) DO UPDATE SET currency=excluded.currency,total_minor=excluded.total_minor`).run(id, input.currency, minor(input.total));
    db().prepare('DELETE FROM sale_payment_stages WHERE order_id = ?').run(id);
    const insert = db().prepare('INSERT INTO sale_payment_stages (order_id,stage_no,description,due_date,planned_minor,before_delivery) VALUES (?,?,?,?,?,?)');
    input.stages.forEach((stage, index) => insert.run(id, index + 1, stage.description, stage.dueDate ?? null, minor(stage.amount), Number(stage.beforeDelivery)));
    const after = getSalePaymentPlan(id, actor);
    writeAudit({ userId: actor.id, ip, action: 'SALE_PAYMENT_PLAN', entity: 'sales_orders', entityId: id, before, after });
    return after;
  })();
}

export function recordSalePayment(id, stageId, input, actor, ip) {
  if (!hasRole(actor, 'WH_ACCOUNTANT')) throw forbidden('Chỉ kế toán kho được xác nhận tiền thực thu.');
  return db().transaction(() => {
    if (orderFor(id).status === 'cancelled') throw ruleViolation('PAYMENT_CANCELLED', 'Đơn bán đã hủy.');
    const plan = planFor(id);
    const stage = stagesFor(id).find((row) => row.id === stageId);
    if (!stage) throw notFound('Không tìm thấy đợt thanh toán.');
    const received = minor(input.amount);
    if (Math.abs(input.amount * 100 - received) >= 0.0001 || (plan.currency === 'VND' && !Number.isInteger(input.amount))) {
      throw ruleViolation('PAYMENT_PRECISION', 'Số tiền có số chữ số lẻ không hợp lệ.');
    }
    if (db().prepare('SELECT 1 FROM sale_payment_receipts WHERE stage_id = ? AND reference = ?').get(stageId, input.reference)) {
      throw ruleViolation('PAYMENT_DUPLICATE', 'Mã xác nhận này đã được ghi cho đợt.');
    }
    if (stage.received_minor + received > stage.planned_minor) throw ruleViolation('PAYMENT_OVER', 'Số thu vượt phần còn thiếu của đợt.');
    db().prepare(`INSERT INTO sale_payment_receipts (stage_id,received_minor,reference,recorded_by,received_on) VALUES (?,?,?,?,?)`)
      .run(stageId, received, input.reference, actor.id, input.receivedOn);
    writeAudit({ userId: actor.id, ip, action: 'SALE_PAYMENT_RECEIPT', entity: 'sales_orders', entityId: id,
      after: { stageId, amount: input.amount, currency: plan.currency, reference: input.reference, receivedOn: input.receivedOn } });
    return getSalePaymentPlan(id, actor);
  })();
}

export function approveDeliveryException(id, reason, actor, ip) {
  if (!hasRole(actor, 'BOD')) throw forbidden('Chỉ vai trò Ban giám đốc được duyệt ngoại lệ.');
  return db().transaction(() => {
    if (orderFor(id).status !== 'approved' || getDeliveryClearance(id).status !== 'waiting') {
      throw ruleViolation('PAYMENT_EXCEPTION_UNNEEDED', 'Ngoại lệ chỉ áp dụng với đơn đã duyệt đang thiếu khoản phải thu trước giao.');
    }
    db().prepare(`UPDATE sale_payment_plans SET exception_by=?, exception_reason=?, exception_at=${now} WHERE order_id=?`).run(actor.id, reason, id);
    writeAudit({ userId: actor.id, ip, action: 'SALE_PAYMENT_EXCEPTION', entity: 'sales_orders', entityId: id, after: { reason } });
    return getSalePaymentPlan(id, actor);
  })();
}

export function assertTripDeliveryClearance(tripId, docIds) {
  const rows = db().prepare(`SELECT d.id, d.status, d.doc_no AS issue_no, d.source_id, s.doc_no FROM delivery_trip_docs td
    JOIN inventory_documents d ON d.id=td.inventory_doc_id
    LEFT JOIN sales_orders s ON s.id=d.source_id AND d.source_type='DBH' AND d.reason='sales' WHERE td.trip_id=?`).all(tripId);
  for (const row of rows) {
    if (docIds && !docIds.includes(row.id)) continue;
    if (row.status !== 'posted') throw ruleViolation('DELIVERY_UNPOSTED_ISSUE', `Phiếu ${row.issue_no} phải được ghi sổ tại thời điểm giao.`);
    if (row.doc_no && getDeliveryClearance(row.source_id).status === 'waiting') {
      throw ruleViolation('DELIVERY_PAYMENT_PENDING', `Đơn ${row.doc_no} còn đợt phải thu trước giao. Cần kế toán xác nhận hoặc duyệt ngoại lệ.`);
    }
  }
}
