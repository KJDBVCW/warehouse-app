import { z } from 'zod';
import { getDb } from '../../db/connection.js';
import { normalizeUsername } from '../../core/username.js';
import { badRequest, conflict, forbidden, notFound, ruleViolation } from '../../core/errors/index.js';
import { assertWarehouseAccess, canUseWarehouse } from '../../core/warehouseScope.js';
import { hasPermission, isAdmin } from '../../core/permissions/index.js';
import { assertPeriodOpen, getPeriodByDate } from '../../core/periods.js';
import { writeAudit } from '../../core/audit.js';
import { fromMilli, toMilli } from '../../core/qty.js';
import { provisionalBaseCost } from '../../core/posting/index.js';
import { findActiveUserById } from '../auth/repository.js';
import { getStocktakeLines, isEntryInStocktakeScope, resolveScopeLabel } from './service.js';
import { mayCheckMinutes, mayApproveMinutes } from './minutesRoles.js';

const db = () => getDb();
const now = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const id = z.number().int().positive();
const qty = z.number().min(0).max(1e9).refine((n) => Math.abs(n * 1000 - Math.round(n * 1000)) < 0.0001, 'Tối đa ba chữ số thập phân.');
const text = (max) => z.string().trim().min(1).max(max);
const stages = [[1, 'count'], [1, 'verify'], [2, 'count'], [2, 'verify']];
export const roundAssignmentSchema = z.object({ round: z.literal(1).or(z.literal(2)), username: text(80), teamNames: text(400), workplace: text(160) });
const roundInputSchema = z.object({ round: z.literal(1).or(z.literal(2)), kind: z.enum(['count', 'verify']), note: z.string().trim().max(500).default(''),
  values: z.array(z.object({ binId: id, itemId: id, lotId: id.nullable(), qty })).max(5000) });
export const searchAssignmentSchema = z.object({ username: text(80), instructions: text(500) });
export const searchResultSchema = z.object({ searchedArea: text(300), result: text(500), evidence: z.string().trim().max(500).default(''), qty });
export const searchConfirmationSchema = z.object({ qty, reason: text(500) });

export function mayVerifyRounds(actor) {
  return !isAdmin(actor) && actor.roles?.some((r) => r.code === 'STOCKTAKE_BOARD') && hasPermission(actor, 'STOCKTAKE', 'approve');
}

function roundStocktake(stocktakeId, actor, write = false) {
  if (!hasPermission(actor, 'STOCKTAKE', 'view') && !hasPermission(actor, 'STOCKTAKE', 'approve')) throw forbidden();
  const st = db().prepare(`SELECT s.*, w.code AS warehouse_code, w.name AS warehouse_name
    FROM stocktakes s JOIN warehouses w ON w.id = s.warehouse_id WHERE s.id = ?`).get(stocktakeId);
  if (!st?.two_rounds) throw notFound('Không tìm thấy hồ sơ kiểm kê hai vòng.');
  assertWarehouseAccess(actor, st.warehouse_id);
  if (write) {
    if (st.status !== 'counting') throw ruleViolation('STOCKTAKE_ROUNDS_CLOSED', 'Phiếu phải ở trạng thái đang kiểm kê.');
    assertPeriodOpen(st.posting_date);
  }
  return st;
}

function counter(username, warehouseId) {
  const userId = db().prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE').pluck().get(normalizeUsername(username));
  const user = userId ? findActiveUserById(userId) : null;
  if (!user || isAdmin(user) || !canUseWarehouse(user, warehouseId) || !hasPermission(user, 'STOCKTAKE', 'view')
    || !hasPermission(user, 'STOCKTAKE', 'update')) throw badRequest('Chọn tài khoản kiểm đếm còn hoạt động, có quyền nhập kiểm kê và quyền tại kho này.');
  return user;
}

function records(id) {
  return db().prepare(`SELECT r.id, r.round, r.kind, r.user_id AS userId, u.full_name AS userName, r.created_at AS createdAt, r.note,
    r.signed_mime IS NOT NULL AS hasFile
    FROM stocktake_round_records r JOIN users u ON u.id = r.user_id WHERE r.stocktake_id = ? ORDER BY r.id`).all(id);
}

function assignments(id) {
  return db().prepare(`SELECT a.round, a.counter_id AS counterId, a.team_names AS teamNames, a.workplace, u.full_name AS counterName
    FROM stocktake_round_assignments a JOIN users u ON u.id = a.counter_id WHERE a.stocktake_id = ? ORDER BY a.round`).all(id);
}

function publicLine(line) {
  const { id, binId, itemId, lotId, zoneCode, rackCode, levelNo, binCode, itemCode, itemName, lotNo, expDate, baseUnitCode } = line;
  return { id, binId, itemId, lotId, zoneCode, rackCode, levelNo, binCode, itemCode, itemName, lotNo, expDate, baseUnitCode };
}

function comparison(st, lines, actor) {
  const values = db().prepare(`SELECT v.line_id, r.round, r.kind, v.qty_milli FROM stocktake_round_values v
    JOIN stocktake_round_records r ON r.id = v.record_id WHERE r.stocktake_id = ?`).all(st.id);
  const count = new Map(values.map((row) => [`${row.line_id}:${row.round}:${row.kind}`, fromMilli(row.qty_milli)]));
  const searches = db().prepare(`SELECT a.line_id, a.assignee_id AS assigneeId, u.full_name AS assigneeName,
    a.instructions, a.searched_area AS searchedArea, a.result, a.evidence, a.qty_milli, a.reported_at AS reportedAt,
    a.final_milli, a.final_reason AS finalReason, a.confirmed_at AS confirmedAt
    FROM stocktake_round_searches a JOIN users u ON u.id = a.assignee_id
    JOIN stocktake_lines l ON l.id = a.line_id WHERE l.stocktake_id = ?`).all(st.id);
  const search = new Map(searches.map(({ line_id, qty_milli, final_milli, ...row }) => [line_id, { ...row, qty: fromMilli(qty_milli), finalQty: fromMilli(final_milli) }]));
  const includeValue = hasPermission(actor, 'COSTING', 'view');
  const costingStatus = getPeriodByDate(st.posting_date)?.costingStatus ?? 'not_costed';
  return lines.map((line) => {
    const amounts = stages.map(([round, kind]) => count.get(`${line.id}:${round}:${kind}`) ?? null);
    const hasException = amounts.some((n) => n !== line.bookQty);
    const finalQty = hasException ? search.get(line.id)?.finalQty ?? null : line.bookQty;
    const delta = finalQty === null ? null : fromMilli(toMilli(finalQty) - toMilli(line.bookQty));
    return { ...publicLine(line), bookQty: line.bookQty, amounts, hasException, finalQty, delta, search: search.get(line.id) ?? null,
      ...(includeValue && { unitCost: line.unitCost, bookValue: Math.round(line.bookQty * line.unitCost),
        deltaValue: delta === null ? null : Math.round(delta * line.unitCost), costingStatus }) };
  });
}

export function getRounds(stocktakeId, actor) {
  const st = roundStocktake(stocktakeId, actor);
  const log = records(stocktakeId);
  const teamAssignments = assignments(stocktakeId);
  const board = mayVerifyRounds(actor);
  const manager = isAdmin(actor) || board;
  const next = stages[log.length];
  const assignment = teamAssignments.find((entry) => entry.round === next?.[0]);
  const counting = st.status === 'counting';
  const canSubmit = counting && !!next && (next[1] === 'count'
    ? assignment?.counterId === actor.id && hasPermission(actor, 'STOCKTAKE', 'update')
    : board && actor.id !== st.created_by && assignment?.counterId !== actor.id
      && !log.some((row) => row.kind === 'count' && row.userId === actor.id));
  const lines = st.snapshot_at ? getStocktakeLines(stocktakeId) : [];
  const complete = !next;
  const canViewMinutes = complete && (manager || mayCheckMinutes(actor) || mayApproveMinutes(actor));
  const all = complete ? comparison(st, lines, actor) : [];
  const searchJobs = all.filter((line) => counting && line.search?.assigneeId === actor.id && !line.search.confirmedAt).map((line) => ({
    ...publicLine(line), search: { instructions: line.search.instructions, reportedAt: line.search.reportedAt },
  }));
  return {
    docNo: st.doc_no, warehouseId: st.warehouse_id, warehouseCode: st.warehouse_code, warehouseName: st.warehouse_name,
    postingDate: st.posting_date, scopeLabel: resolveScopeLabel(st.scope_type, st.scope_id),
    next: next ? { round: next[0], kind: next[1] } : null, counting, canSubmit,
    canAssign: counting && manager, canManageSearch: counting && board, assignment: (manager || assignment?.counterId === actor.id) ? assignment ?? null : null,
    canViewMinutes,
    assignments: manager || canViewMinutes ? teamAssignments : [], records: manager ? log : log.map(({ round, kind }) => ({ round, kind })),
    lines: (manager || canSubmit ? lines : []).filter((line) => next?.[1] !== 'count' || !line.isUnexpected).map(publicLine),
    comparison: canViewMinutes ? all : [], searchJobs,
  };
}

export function assignRound(stocktakeId, input, actor, ip) {
  return db().transaction(() => {
    const st = roundStocktake(stocktakeId, actor, true);
    if (!isAdmin(actor) && !mayVerifyRounds(actor)) throw forbidden();
    if (records(stocktakeId).some((row) => row.round === input.round)) throw conflict('Vòng này đã lưu kết quả kiểm đếm.');
    const user = counter(input.username, st.warehouse_id);
    const before = assignments(stocktakeId).find((row) => row.round === input.round);
    db().prepare(`INSERT INTO stocktake_round_assignments (stocktake_id, round, counter_id, team_names, workplace)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(stocktake_id, round) DO UPDATE SET
      counter_id = excluded.counter_id, team_names = excluded.team_names, workplace = excluded.workplace`)
      .run(stocktakeId, input.round, user.id, input.teamNames, input.workplace);
    const after = assignments(stocktakeId).find((row) => row.round === input.round);
    writeAudit({ userId: actor.id, action: 'STOCKTAKE_ROUND_ASSIGN', entity: 'stocktakes', entityId: stocktakeId, before, after, ip });
    return getRounds(stocktakeId, actor);
  })();
}

function signedSheet(file, kind) {
  if (!file && kind === 'verify') return [null, null];
  const contents = file?.buffer;
  const magic = { 'application/pdf': '255044462d', 'image/png': '89504e470d0a1a0a', 'image/jpeg': 'ffd8ff' }[file?.mimetype];
  if (!magic || !contents?.subarray(0, magic.length / 2).equals(Buffer.from(magic, 'hex'))) {
    throw badRequest('Đính kèm phiếu có chữ ký ở dạng PDF, PNG hoặc JPEG.');
  }
  return [file.mimetype, contents];
}

function lineId(st, value) {
  const bin = db().prepare('SELECT * FROM bins WHERE id = ?').get(value.binId);
  const item = db().prepare('SELECT * FROM items WHERE id = ?').get(value.itemId);
  if (!bin || !item || !isEntryInStocktakeScope(st, bin, item)) throw badRequest('Dòng hàng không thuộc phạm vi kiểm kê.');
  const existing = db().prepare('SELECT id FROM stocktake_lines WHERE stocktake_id = ? AND bin_id = ? AND item_id = ? AND lot_id IS ?')
    .pluck().get(st.id, bin.id, item.id, value.lotId);
  if (existing) return existing;
  const lot = value.lotId && db().prepare('SELECT item_id FROM lots WHERE id = ?').pluck().get(value.lotId);
  if (bin.status === 'inactive' || item.status !== 'active' || (item.lot_tracked ? lot !== item.id : value.lotId !== null)) {
    throw badRequest('Ô, mặt hàng hoặc lô của dòng hàng phát hiện không hợp lệ.');
  }
  const unitCost = provisionalBaseCost(item.id, st.warehouse_id, st.posting_date, !!item.costing_by_warehouse, item.planned_cost);
  return Number(db().prepare(`INSERT INTO stocktake_lines (stocktake_id, bin_id, item_id, lot_id, unit_cost, is_unexpected)
    VALUES (?, ?, ?, ?, ?, 1)`).run(st.id, bin.id, item.id, value.lotId, unitCost).lastInsertRowid);
}

export function recordRound(stocktakeId, raw, file, actor, ip) {
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw badRequest('Dữ liệu số đếm không hợp lệ.'); }
  const input = roundInputSchema.parse(parsed);
  return db().transaction(() => {
    const st = roundStocktake(stocktakeId, actor, true);
    const log = records(stocktakeId);
    const next = stages[log.length];
    if (!next || next[0] !== input.round || next[1] !== input.kind) throw conflict('Bước kiểm kê đã đổi. Tải lại hồ sơ.');
    const assignment = assignments(stocktakeId).find((entry) => entry.round === input.round);
    if (!assignment) throw badRequest('Vòng kiểm kê chưa được phân công.');
    if (input.kind === 'count' ? assignment.counterId !== actor.id || !hasPermission(actor, 'STOCKTAKE', 'update')
      : !mayVerifyRounds(actor) || st.created_by === actor.id || assignment.counterId === actor.id || log.some((row) => row.kind === 'count' && row.userId === actor.id)) {
      throw forbidden('Người đếm và người hội đồng xác minh phải là các tài khoản riêng được phân quyền.');
    }
    const [mime, content] = signedSheet(file, input.kind);
    const recordId = db().prepare(`INSERT INTO stocktake_round_records (stocktake_id, round, kind, user_id, note, signed_mime, signed_sheet)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(stocktakeId, input.round, input.kind, actor.id, input.note, mime, content).lastInsertRowid;
    const entries = new Set();
    const insert = db().prepare('INSERT INTO stocktake_round_values (record_id, line_id, qty_milli) VALUES (?, ?, ?)');
    for (const row of input.values) {
      const entry = lineId(st, row);
      if (entries.has(entry)) throw badRequest('Một ô, mã hàng và lô chỉ được nhập một lần trong mỗi phiếu.');
      entries.add(entry);
      insert.run(recordId, entry, toMilli(row.qty));
    }
    writeAudit({ userId: actor.id, action: 'STOCKTAKE_ROUND_RECORD', entity: 'stocktakes', entityId: stocktakeId,
      after: { recordId: Number(recordId), round: input.round, kind: input.kind, rows: entries.size, signed: !!mime }, ip });
    return getRounds(stocktakeId, actor);
  })();
}

export function getSignedRound(stocktakeId, recordId, actor) {
  roundStocktake(stocktakeId, actor);
  if (!isAdmin(actor) && !mayVerifyRounds(actor)) throw forbidden();
  const found = db().prepare('SELECT signed_mime, signed_sheet FROM stocktake_round_records WHERE stocktake_id = ? AND id = ?')
    .get(stocktakeId, recordId);
  if (!found?.signed_sheet) throw notFound('Không có phiếu đã ký cho lượt này.');
  return found;
}

export function getRoundSheet(stocktakeId, actor) {
  const data = getRounds(stocktakeId, actor);
  if (!data.counting || !data.next || !data.assignment || (!data.canAssign && !data.canSubmit)) throw forbidden();
  const company = db().prepare('SELECT name, address FROM company_info WHERE id = 1').get();
  const unexpected = new Set(db().prepare('SELECT id FROM stocktake_lines WHERE stocktake_id = ? AND is_unexpected = 1').pluck().all(stocktakeId));
  const rows = data.lines.filter((line) => data.next.kind === 'verify' || !unexpected.has(line.id));
  return {
    company: company ?? { name: 'DOANH NGHIỆP', address: '' },
    header: { scopeLabel: `${data.docNo}-${data.next.round}${data.next.kind === 'verify' ? 'X' : ''} · ${data.warehouseCode} · ${data.scopeLabel}`,
      postingDate: data.postingDate, bookQtyNotice: 'Đếm mù', includeBookQty: false,
      countingGroup: data.assignment.teamNames, workplace: data.assignment.workplace },
    rows: [...rows.map((line, index) => ({ ...line, stt: index + 1,
      binCode: [line.zoneCode, line.rackCode ?? 'Sàn', line.levelNo == null ? null : `T${line.levelNo}`, line.binCode]
        .filter(Boolean).join(' / '),
      unitCode: line.baseUnitCode })),
    {}, {}, {}],
  };
}

function searchLine(st, id, actor) {
  if (records(st.id).length !== stages.length) throw conflict('Cần hoàn tất hai vòng trước khi giao tìm hàng.');
  const line = comparison(st, getStocktakeLines(st.id), actor).find((row) => row.id === id);
  if (!line?.hasException) throw notFound('Không có dòng chênh lệch cần xác minh.');
  return line;
}

export function updateSearch(stocktakeId, lineId, action, input, actor, ip) {
  return db().transaction(() => {
    const st = roundStocktake(stocktakeId, actor, true);
    const line = searchLine(st, lineId, actor);
    const before = line.search;
    if (before?.confirmedAt) throw conflict('Dòng này đã được hội đồng xác nhận.');
    if (action === 'report') {
      if (before?.assigneeId !== actor.id) throw forbidden();
      if (before.reportedAt) throw conflict('Đã gửi kết quả tìm hàng.');
      db().prepare(`UPDATE stocktake_round_searches SET searched_area = ?, result = ?, evidence = ?, qty_milli = ?, reported_at = ${now} WHERE line_id = ?`)
        .run(input.searchedArea, input.result, input.evidence, toMilli(input.qty), lineId);
    } else {
      if (!mayVerifyRounds(actor)) throw forbidden();
      if (action === 'assign') {
        if (before?.reportedAt) throw conflict('Dòng này đã có kết quả tìm hàng.');
        const user = counter(input.username, st.warehouse_id);
        if (user.id === actor.id) throw forbidden('Cần phân công người tìm khác người xác nhận.');
        db().prepare(`INSERT INTO stocktake_round_searches (line_id, assignee_id, instructions, assigned_by) VALUES (?, ?, ?, ?)
          ON CONFLICT(line_id) DO UPDATE SET assignee_id = excluded.assignee_id, instructions = excluded.instructions,
          assigned_by = excluded.assigned_by`)
          .run(lineId, user.id, input.instructions, actor.id);
      } else {
        if (!before?.reportedAt) throw conflict('Cần ghi kết quả tìm hàng trước khi xác nhận.');
        if (before.assigneeId === actor.id) throw forbidden('Người tìm hàng không được tự xác nhận.');
        db().prepare(`UPDATE stocktake_round_searches SET final_milli = ?, final_reason = ?, confirmed_by = ?, confirmed_at = ${now} WHERE line_id = ?`)
          .run(toMilli(input.qty), input.reason, actor.id, lineId);
      }
    }
    const after = searchLine(st, lineId, actor).search;
    writeAudit({ userId: actor.id, action: `STOCKTAKE_SEARCH_${action.toUpperCase()}`, entity: 'stocktakes', entityId: stocktakeId,
      before: { lineId, search: before }, after: { lineId, search: after }, ip });
    return getRounds(stocktakeId, actor);
  })();
}
