import { z } from 'zod';
import { getDb } from '../../db/connection.js';
import { conflict, forbidden, notFound, ruleViolation } from '../../core/errors/index.js';
import { isAdmin } from '../../core/permissions/index.js';
import { assertWarehouseAccess } from '../../core/warehouseScope.js';
import { assertPeriodOpen } from '../../core/periods.js';
import { fromMilli, toMilli } from '../../core/qty.js';
import { writeAudit } from '../../core/audit.js';
import { getRounds, mayVerifyRounds } from './rounds.js';
import { mayCheckMinutes, mayApproveMinutes } from './minutesRoles.js';
import { postStocktakeAdjustments } from './service.js';

const db = () => getDb();
const now = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const id = z.number().int().positive();
const note = (max) => z.string().trim().min(1).max(max);
export const createMinutesSchema = z.object({
  explanation: note(1200),
  pairs: z.array(z.object({ fromId: id, toId: id, note: note(300), qty: z.number().positive().max(1e9)
    .refine((n) => n >= 0.001 && Math.abs(n * 1000 - Math.round(n * 1000)) < 0.0001, 'Nhập tối đa ba chữ số thập phân.') })).max(5000),
});
export const actMinutesSchema = z.object({ minutesId: id, note: note(600) });

function context(id, actor) {
  const st = db().prepare('SELECT * FROM stocktakes WHERE id = ? AND two_rounds = 1').get(id);
  if (!st) throw notFound('Không tìm thấy phiếu kiểm kê hai vòng.');
  assertWarehouseAccess(actor, st.warehouse_id);
  const rounds = getRounds(id, actor);
  if (!rounds.canViewMinutes) throw forbidden('Biên bản chỉ mở sau hai vòng và theo quyền xử lý kiểm kê.');
  return { st, rounds };
}

function newest(id) {
  return db().prepare(`SELECT m.*, u.full_name AS creator_name, a.full_name AS accountant_name,
    d.full_name AS director_name, r.full_name AS rejector_name
    FROM stocktake_resolution_minutes m JOIN users u ON u.id = m.created_by
    LEFT JOIN users a ON a.id = m.accountant_id LEFT JOIN users d ON d.id = m.director_id
    LEFT JOIN users r ON r.id = m.rejected_by
    WHERE m.stocktake_id = ? ORDER BY m.revision DESC LIMIT 1`).get(id);
}

function summary(row) {
  if (!row) return null;
  return { id: row.id, revision: row.revision, status: row.status, explanation: row.explanation,
    createdBy: row.creator_name, createdAt: row.created_at,
    accountant: row.accountant_name, accountantAt: row.accountant_at, accountantNote: row.accountant_note,
    director: row.director_name, directorAt: row.director_at, directorNote: row.director_note,
    rejectedBy: row.rejector_name, rejectedAt: row.rejected_at, rejectNote: row.reject_note };
}

function actionRights(st, row, actor) {
  if (st.status !== 'counting' || !row || actor.id === row.created_by || actor.id === st.created_by) return {};
  if (db().prepare('SELECT 1 FROM stocktake_round_records WHERE stocktake_id = ? AND user_id = ? LIMIT 1').get(st.id, actor.id)) return {};
  if (row.status === 'pending_accountant' && mayCheckMinutes(actor)) return { canCheck: true, canReject: true };
  if (row.status === 'pending_director' && mayApproveMinutes(actor) && actor.id !== row.accountant_id) return { canApprove: true, canReject: true };
  return {};
}

export function readMinutes(id, actor) {
  const { st, rounds } = context(id, actor);
  const row = newest(id);
  const history = db().prepare(`SELECT m.id, m.status, m.revision, m.created_at AS createdAt, m.reject_note AS rejectNote,
    u.full_name AS createdBy FROM stocktake_resolution_minutes m JOIN users u ON u.id = m.created_by
    WHERE m.stocktake_id = ? ORDER BY m.revision DESC`).all(id);
  const documents = row?.status === 'posted' ? db().prepare(`SELECT id, doc_type AS type, doc_no AS docNo FROM inventory_documents
    WHERE source_type = 'KK' AND source_id = ? ORDER BY id`).all(id) : [];
  return { current: summary(row), history, documents, pairs: row ? JSON.parse(row.plan_json).pairs : [],
    canCreate: st.status === 'counting' && mayVerifyRounds(actor) && (!row || row.status === 'rejected')
      && rounds.comparison.every((line) => line.finalQty !== null), ...actionRights(st, row, actor) };
}

function assertOpen(st) {
  if (st.status !== 'counting') throw conflict('Phiếu kiểm kê không còn chờ xử lý.');
  assertPeriodOpen(st.posting_date);
}

function preparePlan(st, rows, pairs) {
  if (rows.some((line) => line.finalQty === null)) throw ruleViolation('STOCKTAKE_UNCONFIRMED', 'Cần xác nhận số cuối của mọi dòng trước khi lập biên bản.');
  const lineById = new Map(rows.map((line) => [line.id, line]));
  const remaining = new Map(rows.map((line) => [line.id, toMilli(line.delta)]));
  const seen = new Set();
  const normalized = pairs.map((pair) => {
    const from = lineById.get(pair.fromId);
    const to = lineById.get(pair.toId);
    const qtyMilli = toMilli(pair.qty);
    const relationship = `${pair.fromId}:${pair.toId}`;
    if (!from || !to || from.binId === to.binId || from.itemId !== to.itemId || from.lotId !== to.lotId
      || (remaining.get(pair.fromId) ?? 0) > -qtyMilli || (remaining.get(pair.toId) ?? 0) < qtyMilli || seen.has(relationship)) {
      throw ruleViolation('STOCKTAKE_INVALID_RELOCATION', 'Ghép một ô thiếu với một ô thừa cùng mã hàng và lô, trong giới hạn số lượng còn lệch.');
    }
    seen.add(relationship);
    remaining.set(from.id, remaining.get(from.id) + qtyMilli);
    remaining.set(to.id, remaining.get(to.id) - qtyMilli);
    return { fromId: from.id, toId: to.id, qtyMilli, note: pair.note, fromBin: from.binCode, toBin: to.binCode, itemCode: from.itemCode, lotNo: from.lotNo };
  });
  const balance = db().prepare(`SELECT COALESCE(SUM(qty_in_milli - qty_out_milli), 0) FROM stock_ledger
    WHERE warehouse_id = ? AND bin_id = ? AND item_id = ? AND lot_id IS ? AND posting_date <= ?`).pluck();
  for (const line of rows) {
    if (balance.get(st.warehouse_id, line.binId, line.itemId, line.lotId, st.posting_date) !== toMilli(line.bookQty)) {
      throw ruleViolation('STOCKTAKE_BASE_CHANGED', `Tồn sổ tại thời điểm chốt của ${line.itemCode} ở ô ${line.binCode} đã thay đổi.`);
    }
  }
  return { pairs: normalized, final: rows.map((line) => ({ id: line.id, binId: line.binId, itemId: line.itemId, lotId: line.lotId,
    bookMilli: toMilli(line.bookQty), finalMilli: toMilli(line.finalQty), reason: line.search?.finalReason ?? '' })) };
}

function recheckPlan(st, rounds, stored) {
  const live = preparePlan(st, rounds.comparison, stored.pairs.map((pair) => ({ ...pair, qty: fromMilli(pair.qtyMilli) })));
  if (JSON.stringify(live) !== JSON.stringify(stored)) throw conflict('Kết quả kiểm kê đã đổi. Từ chối biên bản hiện tại để lập bản mới.');
}

export function createMinutes(id, input, actor, ip) {
  return db().transaction(() => {
    const { st, rounds } = context(id, actor);
    if (!mayVerifyRounds(actor)) throw forbidden('Chỉ hội đồng kiểm kê được lập biên bản.');
    assertOpen(st);
    const previous = newest(id);
    if (previous && previous.status !== 'rejected') throw conflict('Đã có biên bản đang xử lý.');
    const plan = preparePlan(st, rounds.comparison, input.pairs);
    const revision = (previous?.revision ?? 0) + 1;
    db().prepare(`INSERT INTO stocktake_resolution_minutes (stocktake_id, revision, status, explanation, plan_json, created_by)
      VALUES (?, ?, 'pending_accountant', ?, ?, ?)`).run(id, revision, input.explanation, JSON.stringify(plan), actor.id);
    writeAudit({ userId: actor.id, action: 'STOCKTAKE_MINUTES_CREATE', entity: 'stocktakes', entityId: id,
      after: { revision, explanation: input.explanation, plan }, ip });
    return readMinutes(id, actor);
  })();
}

function applyMinutes(st, plan, actor, ip) {
  const cost = db().prepare('SELECT id, unit_cost FROM stocktake_lines WHERE stocktake_id = ?').all(st.id);
  const unitCost = new Map(cost.map((row) => [row.id, row.unit_cost]));
  const save = db().prepare(`UPDATE stocktake_lines SET counted_qty_milli = ?, diff_qty_milli = ?,
    diff_value = ?, reason = ?, resolution = ? WHERE stocktake_id = ? AND id = ?`);
  for (const row of plan.final) {
    const diff = row.finalMilli - row.bookMilli;
    save.run(row.finalMilli, diff, Math.round(fromMilli(diff) * unitCost.get(row.id)), row.reason,
      diff ? 'Theo biên bản kiểm kê hai vòng' : '', st.id, row.id);
  }
  const documents = postStocktakeAdjustments(st, actor, ip, plan.pairs);
  const balance = db().prepare(`SELECT COALESCE(SUM(qty_in_milli - qty_out_milli), 0) FROM stock_ledger
    WHERE warehouse_id = ? AND bin_id = ? AND item_id = ? AND lot_id IS ? AND posting_date <= ?`).pluck();
  for (const row of plan.final) {
    if (balance.get(st.warehouse_id, row.binId, row.itemId, row.lotId, st.posting_date) !== row.finalMilli) {
      throw ruleViolation('STOCKTAKE_POST_MISMATCH', 'Kết quả ghi sổ không khớp với số kiểm kê đã xác nhận.');
    }
  }
  db().prepare(`UPDATE stocktakes SET status = 'posted', posted_by = ?, posted_at = ${now},
    version = version + 1, updated_by = ?, updated_at = ${now} WHERE id = ?`).run(actor.id, actor.id, st.id);
  return documents;
}

export function actOnMinutes(id, action, input, actor, ip) {
  return db().transaction(() => {
    const { st, rounds } = context(id, actor);
    const row = newest(id);
    if (!row || row.id !== input.minutesId) throw conflict('Phiên bản biên bản đã đổi.');
    if (action === 'approve' && row.status === 'posted' && row.director_id === actor.id && mayApproveMinutes(actor)) return readMinutes(id, actor);
    assertOpen(st);
    const rights = actionRights(st, row, actor);
    let documents = null;
    if (action === 'reject' && rights.canReject) {
      db().prepare(`UPDATE stocktake_resolution_minutes SET status = 'rejected', rejected_by = ?, rejected_at = ${now}, reject_note = ? WHERE id = ?`)
        .run(actor.id, input.note, row.id);
    } else if (action === 'check' && rights.canCheck) {
      recheckPlan(st, rounds, JSON.parse(row.plan_json));
      db().prepare(`UPDATE stocktake_resolution_minutes SET status = 'pending_director', accountant_id = ?, accountant_at = ${now}, accountant_note = ? WHERE id = ?`)
        .run(actor.id, input.note, row.id);
    } else if (action === 'approve' && rights.canApprove) {
      const plan = JSON.parse(row.plan_json);
      recheckPlan(st, rounds, plan);
      documents = applyMinutes(st, plan, actor, ip);
      db().prepare(`UPDATE stocktake_resolution_minutes SET status = 'posted', director_id = ?, director_at = ${now},
        director_note = ?, relocation_doc_id = ? WHERE id = ?`).run(actor.id, input.note, documents.relocationDocId ?? null, row.id);
    } else {
      throw forbidden('Tài khoản hoặc trạng thái hiện tại không đủ điều kiện xử lý biên bản.');
    }
    writeAudit({ userId: actor.id, action: `STOCKTAKE_MINUTES_${action.toUpperCase()}`, entity: 'stocktakes', entityId: id,
      before: { id: row.id, revision: row.revision, status: row.status }, after: { ...summary(newest(id)), documents, comment: input.note }, ip });
    return readMinutes(id, actor);
  })();
}
