import { getDb } from '../../db/connection.js';
import { forbidden, notFound, ruleViolation } from '../../core/errors/index.js';
import { writeAudit } from '../../core/audit.js';
import { nextDocNumber } from '../../core/numbering.js';
import { assertPeriodOpen } from '../../core/periods.js';
import { fromMilli, toMilli } from '../../core/qty.js';
import { allowedWarehouseIds, assertWarehouseAccess, canUseWarehouse } from '../../core/warehouseScope.js';
import { hasPermission, isAdmin } from '../../core/permissions/index.js';
import { postInventoryDocument, provisionalBaseCost } from '../../core/posting/index.js';
import { PACK_TYPES, calcPackCount, calcSuggestedMaxPacks, splitQtyToPacks } from '../../core/pog.js';
import {
  assertVersion,
  approveDocument,
  cancelDocument,
  getApprovalHistory,
  getApprovalRole,
  getApprovalMode,
  getCurrentCycleL1ApproverId,
  hasEditedDocument,
  recordDocumentEditor,
  rejectDocument,
  submitDocument,
} from '../../core/approval/index.js';
import { attachReferencesToRows } from '../documents/references.js';

const db = () => getDb();
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

const STOCKTAKE_SELECT = `
  SELECT s.*,
         w.code AS warehouse_code, w.name AS warehouse_name,
         cu.full_name AS created_by_name,
         su.full_name AS snapshot_by_name,
         pu.full_name AS posted_by_name,
         sd.doc_no AS surplus_doc_no,
         shd.doc_no AS shortage_doc_no,
         (SELECT m.status FROM stocktake_resolution_minutes m WHERE m.stocktake_id = s.id ORDER BY m.revision DESC LIMIT 1) AS minutes_status,
         (SELECT COUNT(*) FROM stocktake_lines l WHERE l.stocktake_id = s.id) AS line_count,
         (SELECT COUNT(*) FROM stocktake_lines l WHERE l.stocktake_id = s.id AND l.diff_qty_milli <> 0) AS diff_line_count,
         (SELECT COALESCE(SUM(CASE WHEN l.diff_value > 0 THEN l.diff_value ELSE 0 END), 0) FROM stocktake_lines l WHERE l.stocktake_id = s.id) AS surplus_value,
         (SELECT COALESCE(SUM(CASE WHEN l.diff_value < 0 THEN -l.diff_value ELSE 0 END), 0) FROM stocktake_lines l WHERE l.stocktake_id = s.id) AS shortage_value
  FROM stocktakes s
  JOIN warehouses w ON w.id = s.warehouse_id
  JOIN users cu ON cu.id = s.created_by
  LEFT JOIN users su ON su.id = s.snapshot_by
  LEFT JOIN users pu ON pu.id = s.posted_by
  LEFT JOIN inventory_documents sd ON sd.id = s.surplus_doc_id
  LEFT JOIN inventory_documents shd ON shd.id = s.shortage_doc_id`;

function mustGetStocktakeRaw(id) {
  const row = db().prepare('SELECT * FROM stocktakes WHERE id = ?').get(id);
  if (!row) throw notFound('Không tìm thấy phiếu kiểm kê.');
  return row;
}

export function resolveScopeLabel(scopeType, scopeId) {
  if (scopeType === 'warehouse') return 'Toàn kho';
  if (!scopeId) return '';
  if (scopeType === 'item_group') {
    const r = db().prepare('SELECT code, name FROM item_groups WHERE id = ?').get(scopeId);
    return r ? `Nhóm ${r.code} – ${r.name}` : `Nhóm #${scopeId}`;
  }
  if (scopeType === 'zone') {
    const r = db().prepare('SELECT code, name FROM zones WHERE id = ?').get(scopeId);
    return r ? `Khu ${r.code} – ${r.name}` : `Khu #${scopeId}`;
  }
  if (scopeType === 'bin') {
    const r = db().prepare('SELECT code FROM bins WHERE id = ?').get(scopeId);
    return r ? `Ô ${r.code}` : `Ô #${scopeId}`;
  }
  return '';
}

function mapStocktakeHeader(r) {
  return {
    id: r.id,
    docNo: r.doc_no,
    docDate: r.doc_date,
    postingDate: r.posting_date,
    warehouseId: r.warehouse_id,
    warehouseCode: r.warehouse_code,
    warehouseName: r.warehouse_name,
    scopeType: r.scope_type,
    scopeId: r.scope_id ?? null,
    twoRounds: !!r.two_rounds,
    minutesStatus: r.minutes_status ?? null,
    scopeLabel: resolveScopeLabel(r.scope_type, r.scope_id),
    status: r.status,
    snapshotAt: r.snapshot_at ?? null,
    snapshotBy: r.snapshot_by ?? null,
    snapshotByName: r.snapshot_by_name ?? null,
    surplusDocId: r.surplus_doc_id ?? null,
    surplusDocNo: r.surplus_doc_no ?? null,
    shortageDocId: r.shortage_doc_id ?? null,
    shortageDocNo: r.shortage_doc_no ?? null,
    lineCount: r.line_count ?? 0,
    diffLineCount: r.diff_line_count ?? 0,
    surplusValue: r.surplus_value ?? 0,
    shortageValue: r.shortage_value ?? 0,
    note: r.note,
    version: r.version,
    postedAt: r.posted_at ?? null,
    postedBy: r.posted_by ?? null,
    postedByName: r.posted_by_name ?? null,
    createdAt: r.created_at,
    createdBy: r.created_by,
    createdByName: r.created_by_name,
    updatedAt: r.updated_at,
  };
}

export function getStocktakeLines(stocktakeId) {
  return db()
    .prepare(
      `SELECT l.*,
              b.code AS bin_code, b.width_cm, b.depth_cm, b.height_cm, z.code AS zone_code,
              r.code AS rack_code, b.level_no, b.bay_no,
              i.code AS item_code, i.name AS item_name, i.lot_tracked, u.code AS base_unit_code,
              i.pack_type, i.pack_qty_milli, i.pack_length_cm, i.pack_width_cm, i.pack_height_cm, i.pack_max_stack,
              pog.max_packs AS pog_max_packs,
              lt.lot_no, lt.exp_date
       FROM stocktake_lines l
       JOIN bins b ON b.id = l.bin_id
       JOIN zones z ON z.id = b.zone_id
       LEFT JOIN racks r ON r.id = b.rack_id
       JOIN items i ON i.id = l.item_id
       JOIN units u ON u.id = i.base_unit_id
       LEFT JOIN item_bin_assignments pog ON pog.bin_id = l.bin_id AND pog.item_id = l.item_id
       LEFT JOIN lots lt ON lt.id = l.lot_id
       WHERE l.stocktake_id = ?
       ORDER BY z.code, r.code, b.level_no, b.bay_no, b.code, i.code, lt.lot_no`,
    )
    .all(stocktakeId)
    .map((r) => {
      const countedQty = r.counted_qty_milli !== null && r.counted_qty_milli !== undefined ? fromMilli(r.counted_qty_milli) : null;
      const countedSplit = r.counted_qty_milli != null ? splitQtyToPacks(r.counted_qty_milli, r.pack_qty_milli) : null;
      const maxPacks = r.pog_max_packs ?? calcSuggestedMaxPacks(r, r);
      const overCapacityWarning =
        countedSplit?.totalPacks != null && maxPacks != null && countedSplit.totalPacks > maxPacks
          ? `Số đếm (${countedSplit.totalPacks} kiện) vượt sức chứa tối đa ô ${r.bin_code} (${maxPacks} kiện) – kiểm tra nhập nhầm.`
          : null;
      return {
        id: r.id,
        binId: r.bin_id,
        binCode: r.bin_code,
        zoneCode: r.zone_code,
        rackCode: r.rack_code ?? null,
        levelNo: r.level_no ?? null,
        itemId: r.item_id,
        itemCode: r.item_code,
        itemName: r.item_name,
        lotTracked: !!r.lot_tracked,
        baseUnitCode: r.base_unit_code,
        packType: r.pack_type ?? null,
        packTypeLabel: r.pack_type ? PACK_TYPES[r.pack_type] ?? r.pack_type : null,
        packQty: fromMilli(r.pack_qty_milli),
        maxPacks: maxPacks ?? null,
        countedPacks: countedSplit?.totalPacks ?? null,
        countedFullPacks: countedSplit?.fullPacks ?? null,
        countedRemainderQty: countedSplit?.remainderQty ?? null,
        overCapacityWarning,
        isUnexpected: !!r.is_unexpected,
        lotId: r.lot_id ?? null,
        lotNo: r.lot_no ?? null,
        expDate: r.exp_date ?? null,
        bookQty: fromMilli(r.book_qty_milli),
        countedQty,
        diffQty: fromMilli(r.diff_qty_milli),
        unitCost: r.unit_cost,
        diffValue: r.diff_value,
        reason: r.reason ?? '',
        resolution: r.resolution ?? '',
      };
    });
}

function buildAuditSnapshot(stocktakeId) {
  const raw = db().prepare(`${STOCKTAKE_SELECT} WHERE s.id = ?`).get(stocktakeId);
  if (!raw) return null;
  return { ...mapStocktakeHeader(raw), lines: getStocktakeLines(stocktakeId) };
}

function computeApprovalUiMeta(st, actor) {
  const level = st.status === 'pending_l1' ? 1 : st.status === 'pending_l2' ? 2 : null;
  const approvalMode = getApprovalMode('STOCKTAKE', st.id, st.status);
  const level1Cfg = getApprovalRole('STOCKTAKE', 1);
  const level2Cfg = getApprovalRole('STOCKTAKE', 2);
  let canApproveNow = false;
  let cannotApproveReason = null;

  if (level) {
    const cfg = level === 1 ? level1Cfg : level2Cfg;
    const roleCodes = new Set((actor.roles ?? []).map((r) => r.code));
    if (isAdmin(actor)) {
      cannotApproveReason = 'Tài khoản ADMIN không được duyệt chứng từ (BR-D6).';
    } else if (!hasPermission(actor, 'STOCKTAKE', 'approve')) {
      cannotApproveReason = 'Bạn không có quyền duyệt phiếu kiểm kê.';
    } else if (!canUseWarehouse(actor, st.warehouse_id)) {
      cannotApproveReason = 'Bạn không được phân quyền trên kho kiểm kê.';
    } else if (!cfg.roleId || !cfg.roleCode) {
      cannotApproveReason = `Chưa cấu hình vai trò duyệt cấp ${level} cho Kiểm kê.`;
    } else if (!roleCodes.has(cfg.roleCode)) {
      cannotApproveReason = `Cần vai trò "${cfg.roleName}" để duyệt cấp ${level}.`;
    } else if (actor.id === st.created_by || hasEditedDocument('STOCKTAKE', 'stocktakes', st.id, actor.id)) {
      cannotApproveReason = 'Người lập hoặc người từng sửa chứng từ không được duyệt (BR-D1).';
    } else if (level === 2 && getCurrentCycleL1ApproverId('STOCKTAKE', st.id) === actor.id) {
      cannotApproveReason = 'Một người không được duyệt cả hai cấp (BR-D1).';
    } else {
      canApproveNow = true;
    }
  }
  return { pendingLevel: level, isFinalApproval: level === 2 || (level === 1 && approvalMode === 'level1'), canApproveNow, cannotApproveReason, approvalConfig: { mode: approvalMode, level1: level1Cfg, level2: level2Cfg } };
}

/** Kiểm tra một (bin, item) có thuộc phạm vi của phiếu kiểm kê hay không. */
export function isEntryInStocktakeScope(st, bin, item) {
  if (bin.warehouse_id !== st.warehouse_id) return false;
  if (st.scope_type === 'warehouse') return true;
  if (st.scope_type === 'bin') return bin.id === st.scope_id;
  if (st.scope_type === 'zone') return bin.zone_id === st.scope_id;
  if (st.scope_type === 'item_group') {
    if (!item.group_id) return false;
    const groupIds = new Set(
      db()
        .prepare(
          `WITH RECURSIVE t(id) AS (SELECT ? UNION ALL SELECT g.id FROM item_groups g JOIN t ON g.parent_id = t.id)
           SELECT id FROM t`,
        )
        .pluck()
        .all(st.scope_id),
    );
    return groupIds.has(item.group_id);
  }
  return false;
}

function validateScopeRef(warehouseId, scopeType, scopeId) {
  if (scopeType === 'warehouse') return null;
  if (scopeType === 'item_group') {
    const g = db().prepare('SELECT id, status FROM item_groups WHERE id = ?').get(scopeId);
    if (!g || g.status !== 'active') {
      throw ruleViolation('INVALID_REF', 'Nhóm hàng không tồn tại hoặc đã ngừng theo dõi.', [
        { field: 'scopeId', message: 'Nhóm hàng không hợp lệ.' },
      ]);
    }
    return g.id;
  }
  if (scopeType === 'zone') {
    const z = db().prepare('SELECT id, warehouse_id, status FROM zones WHERE id = ?').get(scopeId);
    if (!z || z.warehouse_id !== warehouseId || z.status !== 'active') {
      throw ruleViolation('INVALID_REF', 'Khu không thuộc kho đã chọn hoặc đã ngừng theo dõi.', [
        { field: 'scopeId', message: 'Khu không hợp lệ.' },
      ]);
    }
    return z.id;
  }
  if (scopeType === 'bin') {
    const b = db().prepare('SELECT id, warehouse_id, status FROM bins WHERE id = ?').get(scopeId);
    if (!b || b.warehouse_id !== warehouseId || b.status !== 'active') {
      throw ruleViolation('INVALID_REF', 'Ô không thuộc kho đã chọn hoặc đang khóa/ngừng theo dõi.', [
        { field: 'scopeId', message: 'Ô không hợp lệ.' },
      ]);
    }
    return b.id;
  }
  throw ruleViolation('INVALID_SCOPE', 'Phạm vi kiểm kê không hợp lệ.');
}

export function listStocktakes(filters, paging, actor) {
  if (!hasPermission(actor, 'STOCKTAKE', 'view')) {
    throw forbidden('Bạn không có quyền xem danh sách phiếu kiểm kê.');
  }
  const where = [];
  const params = [];
  if (filters.warehouseId) {
    assertWarehouseAccess(actor, filters.warehouseId);
    where.push('s.warehouse_id = ?');
    params.push(filters.warehouseId);
  } else {
    const allowed = allowedWarehouseIds(actor);
    if (allowed !== null) {
      where.push(`s.warehouse_id IN (${allowed.map(() => '?').join(',') || 'NULL'})`);
      params.push(...allowed);
    }
  }
  if (filters.status) {
    where.push('s.status = ?');
    params.push(filters.status);
  }
  if (filters.createdBy) {
    where.push('s.created_by = ?');
    params.push(filters.createdBy);
  }
  if (filters.from) {
    where.push('s.posting_date >= ?');
    params.push(filters.from);
  }
  if (filters.to) {
    where.push('s.posting_date <= ?');
    params.push(filters.to);
  }
  if (filters.q) {
    const like = `%${filters.q}%`;
    where.push(
      `(s.doc_no LIKE ? OR s.note LIKE ?
        OR EXISTS (SELECT 1 FROM stocktake_lines l JOIN items i ON i.id = l.item_id WHERE l.stocktake_id = s.id AND (i.code LIKE ? OR i.name LIKE ?)))`,
    );
    params.push(like, like, like, like);
  }
  const SORT_COLS = {
    postingDate: 's.posting_date',
    docDate: 's.doc_date',
    docNo: 's.doc_no',
    status: 's.status',
    createdAt: 's.created_at',
  };
  const sortCol = SORT_COLS[filters.sortBy] || 's.posting_date';
  const sortDir = filters.sortDir === 'asc' ? 'ASC' : 'DESC';

  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = db().prepare(`SELECT COUNT(*) FROM stocktakes s ${w}`).pluck().get(...params);
  const rawRows = db()
    .prepare(`${STOCKTAKE_SELECT} ${w} ORDER BY ${sortCol} ${sortDir}, s.id DESC LIMIT ? OFFSET ?`)
    .all(...params, paging.limit, paging.offset);
  const mapped = rawRows.map((r) => {
    const uiMeta = computeApprovalUiMeta(r, actor);
    return { ...mapStocktakeHeader(r), pendingLevel: uiMeta.pendingLevel, isFinalApproval: uiMeta.isFinalApproval, canApproveNow: uiMeta.canApproveNow };
  });
  const rows = attachReferencesToRows('KK', mapped, actor);
  return { rows, total };
}

export function getStocktake(id, actor) {
  const raw = db().prepare(`${STOCKTAKE_SELECT} WHERE s.id = ?`).get(id);
  if (!raw) throw notFound('Không tìm thấy phiếu kiểm kê.');
  if (!hasPermission(actor, 'STOCKTAKE', 'view') && !hasPermission(actor, 'STOCKTAKE', 'approve')) {
    throw forbidden('Bạn không có quyền xem phiếu kiểm kê.');
  }
  assertWarehouseAccess(actor, raw.warehouse_id);
  return {
    ...mapStocktakeHeader(raw),
    cyclePlanId: db().prepare('SELECT plan_id FROM cycle_count_runs WHERE stocktake_id = ?').pluck().get(id) ?? null,
    ...computeApprovalUiMeta(raw, actor),
    lines: raw.two_rounds ? [] : getStocktakeLines(id),
    approvalHistories: getApprovalHistory('STOCKTAKE', id),
  };
}

export function createStocktake(input, actor, ip) {
  if (!hasPermission(actor, 'STOCKTAKE', 'create')) {
    throw forbidden('Bạn không có quyền lập phiếu kiểm kê.');
  }
  assertWarehouseAccess(actor, input.warehouseId);

  const postingDate = input.postingDate ?? input.docDate;
  if (postingDate < input.docDate) {
    throw ruleViolation('BR-D8_POSTING_BEFORE_DOC_DATE', 'Thời điểm chốt kiểm kê không được nhỏ hơn ngày chứng từ.', [
      { field: 'postingDate', message: 'Thời điểm chốt phải >= ngày chứng từ.' },
    ]);
  }
  assertPeriodOpen(postingDate);

  const wh = db().prepare('SELECT id, status FROM warehouses WHERE id = ?').get(input.warehouseId);
  if (!wh || wh.status !== 'active') {
    throw ruleViolation('INVALID_REF', 'Kho kiểm kê không tồn tại hoặc đã ngừng theo dõi.', [
      { field: 'warehouseId', message: 'Kho không hợp lệ.' },
    ]);
  }
  const scopeId = validateScopeRef(input.warehouseId, input.scopeType, input.scopeId);

  let stId;
  db().transaction(() => {
    const docNo = nextDocNumber('KK', input.docDate);
    stId = Number(
      db()
        .prepare(
          `INSERT INTO stocktakes (doc_no, doc_date, posting_date, warehouse_id, scope_type, scope_id, status, note, version, created_by, two_rounds)
           VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, 1, ?, ?)`,
        )
        .run(docNo, input.docDate, postingDate, input.warehouseId, input.scopeType, scopeId, input.note, actor.id, Number(!!input.twoRounds)).lastInsertRowid,
    );
    recordDocumentEditor('STOCKTAKE', stId, actor.id);
    writeAudit({
      userId: actor.id,
      action: 'DOC_CREATE',
      entity: 'stocktakes',
      entityId: stId,
      after: buildAuditSnapshot(stId),
      ip,
    });
  })();

  return getStocktake(stId, actor);
}

export function updateStocktake(id, input, actor, ip) {
  if (!hasPermission(actor, 'STOCKTAKE', 'update')) {
    throw forbidden('Bạn không có quyền sửa phiếu kiểm kê.');
  }
  const existing = mustGetStocktakeRaw(id);
  assertVersion(existing.version, input.version);
  if (existing.status !== 'draft') {
    throw ruleViolation('STOCKTAKE_LOCKED', 'Chỉ sửa được thông tin phạm vi khi phiếu kiểm kê đang ở trạng thái Nháp (chưa chụp tồn).');
  }
  if (actor.id !== existing.created_by) {
    throw ruleViolation('BR-D7_NOT_CREATOR', 'Chỉ người lập phiếu kiểm kê mới được sửa.');
  }
  assertWarehouseAccess(actor, existing.warehouse_id);
  assertWarehouseAccess(actor, input.warehouseId);

  if (db().prepare('SELECT 1 FROM cycle_count_runs WHERE stocktake_id = ?').get(id)
    && (input.warehouseId !== existing.warehouse_id || input.scopeType !== existing.scope_type
      || input.scopeId !== existing.scope_id || input.twoRounds === false)) {
    throw ruleViolation('CYCLE_COUNT_SCOPE_LOCKED', 'Phiếu từ lịch luân phiên giữ phạm vi khu và quy trình hai vòng.');
  }

  const postingDate = input.postingDate ?? input.docDate;
  if (postingDate < input.docDate) {
    throw ruleViolation('BR-D8_POSTING_BEFORE_DOC_DATE', 'Thời điểm chốt kiểm kê không được nhỏ hơn ngày chứng từ.', [
      { field: 'postingDate', message: 'Thời điểm chốt phải >= ngày chứng từ.' },
    ]);
  }
  assertPeriodOpen(existing.posting_date);
  assertPeriodOpen(postingDate);
  const scopeId = validateScopeRef(input.warehouseId, input.scopeType, input.scopeId);

  db().transaction(() => {
    const before = buildAuditSnapshot(id);
    db()
      .prepare(
        `UPDATE stocktakes
         SET doc_date = ?, posting_date = ?, warehouse_id = ?, scope_type = ?, scope_id = ?, note = ?, two_rounds = ?,
             version = version + 1, updated_at = ${NOW}, updated_by = ?
         WHERE id = ? AND version = ?`,
      )
      .run(input.docDate, postingDate, input.warehouseId, input.scopeType, scopeId, input.note, Number(input.twoRounds ?? !!existing.two_rounds), actor.id, id, existing.version);
    recordDocumentEditor('STOCKTAKE', id, actor.id);
    writeAudit({
      userId: actor.id,
      action: 'DOC_UPDATE',
      entity: 'stocktakes',
      entityId: id,
      before,
      after: buildAuditSnapshot(id),
      ip,
    });
  })();

  const result = getStocktake(id, actor);
  const warnings = result.lines
    .filter((l) => l.overCapacityWarning)
    .map((l) => ({
      code: 'STOCKTAKE_OVER_BIN_CAPACITY',
      binId: l.binId,
      binCode: l.binCode,
      itemCode: l.itemCode,
      countedPacks: l.countedPacks,
      maxPacks: l.maxPacks,
      message: l.overCapacityWarning,
    }));
  return { ...result, warnings };
}

function descendantGroupIds(groupId) {
  return new Set(
    db()
      .prepare(
        `WITH RECURSIVE t(id) AS (SELECT ? UNION ALL SELECT g.id FROM item_groups g JOIN t ON g.parent_id = t.id)
         SELECT id FROM t`,
      )
      .pluck()
      .all(groupId),
  );
}

/** G6: Kiểm tra hai phạm vi kiểm kê trong cùng một kho có giao nhau hay không. */
function stocktakeScopesOverlap(a, b) {
  if (a.scope_type === 'warehouse' || b.scope_type === 'warehouse') return true;
  if (a.scope_type === 'bin' && b.scope_type === 'bin') return a.scope_id === b.scope_id;
  if (a.scope_type === 'zone' && b.scope_type === 'zone') return a.scope_id === b.scope_id;
  if (a.scope_type === 'bin' && b.scope_type === 'zone') {
    const zId = db().prepare('SELECT zone_id FROM bins WHERE id = ?').pluck().get(a.scope_id);
    return zId === b.scope_id;
  }
  if (a.scope_type === 'zone' && b.scope_type === 'bin') {
    const zId = db().prepare('SELECT zone_id FROM bins WHERE id = ?').pluck().get(b.scope_id);
    return zId === a.scope_id;
  }
  if (a.scope_type === 'item_group' && b.scope_type === 'item_group') {
    const setA = descendantGroupIds(a.scope_id);
    const setB = descendantGroupIds(b.scope_id);
    for (const id of setA) if (setB.has(id)) return true;
    return false;
  }
  // Một phiếu theo nhóm hàng và một phiếu theo khu/ô trong cùng kho → có khả năng giao nhau → chặn chặt
  return true;
}

/** G6: Chặn chụp tồn khi đã có phiếu kiểm kê khác chưa hoàn tất cùng kho có phạm vi giao nhau. */
function assertNoOverlappingStocktake(st) {
  const others = db()
    .prepare(
      `SELECT id, doc_no, scope_type, scope_id, status
       FROM stocktakes
       WHERE warehouse_id = ? AND id <> ? AND status IN ('counting', 'pending_l1', 'pending_l2')`,
    )
    .all(st.warehouse_id, st.id);

  for (const o of others) {
    if (stocktakeScopesOverlap(st, o)) {
      throw ruleViolation(
        'BR-K3_STOCKTAKE_OVERLAP',
        `Phạm vi kiểm kê bị trùng với phiếu kiểm kê "${o.doc_no}" đang chưa hoàn tất (${resolveScopeLabel(o.scope_type, o.scope_id)}). Hãy hoàn tất hoặc hủy phiếu cũ trước.`,
      );
    }
  }
}

/**
 * GĐ4 – Chụp tồn sổ sách theo ô + lô tại thời điểm chốt (`POST /api/stocktakes/:id/snapshot`).
 * Chuyển trạng thái `draft → counting` → kích hoạt khóa ghi sổ `BR-K1_STOCKTAKE_IN_PROGRESS`.
 */
export function snapshotStocktake(id, { version }, actor, ip) {
  if (!hasPermission(actor, 'STOCKTAKE', 'create') && !hasPermission(actor, 'STOCKTAKE', 'update')) {
    throw forbidden('Bạn không có quyền chụp tồn kiểm kê.');
  }
  const st = mustGetStocktakeRaw(id);
  assertVersion(st.version, version);
  assertWarehouseAccess(actor, st.warehouse_id);
  if (actor.id !== st.created_by) {
    throw ruleViolation('BR-D7_NOT_CREATOR', 'Chỉ người lập phiếu kiểm kê mới được chụp tồn.');
  }
  if (st.status !== 'draft') {
    throw ruleViolation('INVALID_STATUS', 'Chỉ chụp tồn khi phiếu kiểm kê ở trạng thái Nháp.');
  }
  assertPeriodOpen(st.posting_date);
  // G6: Chặn trùng phạm vi với phiếu kiểm kê khác đang mở trong cùng kho
  assertNoOverlappingStocktake(st);

  // Truy vấn tồn sổ sách theo (bin, item, lot) tại thời điểm chốt `posting_date` từ `stock_ledger`
  const where = ['sl.warehouse_id = ?', 'sl.posting_date <= ?'];
  const params = [st.warehouse_id, st.posting_date];

  if (st.scope_type === 'bin') {
    where.push('sl.bin_id = ?');
    params.push(st.scope_id);
  } else if (st.scope_type === 'zone') {
    where.push('b.zone_id = ?');
    params.push(st.scope_id);
  } else if (st.scope_type === 'item_group') {
    where.push(
      `i.group_id IN (WITH RECURSIVE t(id) AS (SELECT ? UNION ALL SELECT g.id FROM item_groups g JOIN t ON g.parent_id = t.id) SELECT id FROM t)`,
    );
    params.push(st.scope_id);
  }

  const ledgerRows = db()
    .prepare(
      `SELECT sl.bin_id, sl.item_id, sl.lot_id,
              SUM(sl.qty_in_milli - sl.qty_out_milli) AS book_qty_milli,
              i.costing_by_warehouse, i.planned_cost
       FROM stock_ledger sl
       JOIN bins b ON b.id = sl.bin_id
       JOIN items i ON i.id = sl.item_id
       WHERE ${where.join(' AND ')}
       GROUP BY sl.bin_id, sl.item_id, sl.lot_id
       HAVING SUM(sl.qty_in_milli - sl.qty_out_milli) > 0
       ORDER BY sl.bin_id, sl.item_id, sl.lot_id`,
    )
    .all(...params);

  db().transaction(() => {
    db().prepare('DELETE FROM stocktake_lines WHERE stocktake_id = ?').run(id);
    const ins = db().prepare(
      `INSERT INTO stocktake_lines (stocktake_id, bin_id, item_id, lot_id, book_qty_milli, counted_qty_milli, diff_qty_milli, unit_cost, diff_value)
       VALUES (?, ?, ?, ?, ?, NULL, 0, ?, 0)`,
    );
    for (const r of ledgerRows) {
      const unitCost = Number(
        provisionalBaseCost(r.item_id, st.warehouse_id, st.posting_date, !!r.costing_by_warehouse, r.planned_cost).toFixed(4),
      );
      ins.run(id, r.bin_id, r.item_id, r.lot_id ?? null, r.book_qty_milli, unitCost);
    }

    const updated = db()
      .prepare(
        `UPDATE stocktakes
         SET status = 'counting', snapshot_at = ${NOW}, snapshot_by = ?,
             version = version + 1, updated_at = ${NOW}, updated_by = ?
         WHERE id = ? AND version = ?`,
      )
      .run(actor.id, actor.id, id, st.version);
    if (updated.changes !== 1) {
      throw ruleViolation('CONFLICT_VERSION', 'Phiếu kiểm kê vừa được thay đổi bởi thao tác khác.');
    }

    writeAudit({
      userId: actor.id,
      action: 'STOCKTAKE_SNAPSHOT',
      entity: 'stocktakes',
      entityId: id,
      before: { docNo: st.doc_no, status: 'draft', version: st.version },
      after: { docNo: st.doc_no, status: 'counting', version: st.version + 1, lineCount: ledgerRows.length },
      ip,
    });
  })();

  const result = getStocktake(id, actor);
  const warnings = result.lines
    .filter((l) => l.overCapacityWarning)
    .map((l) => ({
      code: 'STOCKTAKE_OVER_BIN_CAPACITY',
      binId: l.binId,
      binCode: l.binCode,
      itemCode: l.itemCode,
      countedPacks: l.countedPacks,
      maxPacks: l.maxPacks,
      message: l.overCapacityWarning,
    }));
  return { ...result, warnings };
}

/**
 * GĐ4 – Nhập số đếm thực tế (`PUT /api/stocktakes/:id/counts`) — dùng chung cho nhập tay và Import Excel.
 */
export function applyStocktakeCounts(id, lines, { expectedVersion = null, source = 'manual', importRunId = null }, actor, ip) {
  if (!hasPermission(actor, 'STOCKTAKE', 'update') && !hasPermission(actor, 'STOCKTAKE', 'create') && !hasPermission(actor, 'STOCKTAKE', 'import')) {
    throw forbidden('Bạn không có quyền nhập số đếm kiểm kê.');
  }
  const st = mustGetStocktakeRaw(id);
  if (expectedVersion !== null) assertVersion(st.version, expectedVersion);
  assertWarehouseAccess(actor, st.warehouse_id);
  if (st.two_rounds) throw ruleViolation('STOCKTAKE_ROUNDS_REQUIRED', 'Nhập số đếm qua hồ sơ kiểm kê hai vòng.');
  if (actor.id !== st.created_by) {
    throw ruleViolation('BR-D7_NOT_CREATOR', 'Chỉ người lập phiếu kiểm kê mới được nhập số đếm.');
  }
  if (st.status !== 'counting') {
    throw ruleViolation('INVALID_STATUS', 'Chỉ nhập số đếm khi phiếu kiểm kê đang ở trạng thái Đang kiểm kê.');
  }

  // Kiểm tra hợp lệ từng dòng trước khi ghi
  const validated = lines.map((l, idx) => {
    const bin = db().prepare('SELECT id, code, warehouse_id, zone_id, status FROM bins WHERE id = ?').get(l.binId);
    if (!bin || bin.warehouse_id !== st.warehouse_id) {
      throw ruleViolation('BR-V1_INVALID_BIN', `Dòng ${idx + 1}: Ô không thuộc kho kiểm kê.`, [
        { field: `lines.${idx}.binId`, message: 'Ô không thuộc kho kiểm kê.' },
      ]);
    }
    const item = db()
      .prepare(
        `SELECT id, code, group_id, lot_tracked, costing_by_warehouse, planned_cost, status,
                pack_qty_milli, pack_length_cm, pack_width_cm, pack_height_cm, pack_max_stack
         FROM items WHERE id = ?`,
      )
      .get(l.itemId);
    if (!item || item.status !== 'active') {
      throw ruleViolation('INVALID_REF', `Dòng ${idx + 1}: Mặt hàng không tồn tại hoặc đã ngừng theo dõi.`, [
        { field: `lines.${idx}.itemId`, message: 'Mặt hàng không hợp lệ.' },
      ]);
    }
    if (!isEntryInStocktakeScope(st, bin, item)) {
      throw ruleViolation('OUT_OF_STOCKTAKE_SCOPE', `Dòng ${idx + 1}: Ô "${bin.code}" / hàng "${item.code}" nằm ngoài phạm vi kiểm kê.`, [
        { field: `lines.${idx}.binId`, message: 'Nằm ngoài phạm vi kiểm kê.' },
      ]);
    }
    if (item.lot_tracked && !l.lotId) {
      throw ruleViolation('BR-L1_LOT_REQUIRED', `Dòng ${idx + 1} (${item.code}): Mặt hàng quản lý theo lô bắt buộc chọn lô.`, [
        { field: `lines.${idx}.lotId`, message: 'Bắt buộc chọn lô.' },
      ]);
    }
    if (!item.lot_tracked && l.lotId) {
      throw ruleViolation('LOT_NOT_TRACKED', `Dòng ${idx + 1} (${item.code}): Mặt hàng không quản lý theo lô.`, [
        { field: `lines.${idx}.lotId`, message: 'Không dùng lô cho mặt hàng này.' },
      ]);
    }
    if (l.lotId) {
      const lot = db().prepare('SELECT id, item_id FROM lots WHERE id = ?').get(l.lotId);
      if (!lot || lot.item_id !== item.id) {
        throw ruleViolation('INVALID_LOT', `Dòng ${idx + 1}: Lô không thuộc mặt hàng "${item.code}".`, [
          { field: `lines.${idx}.lotId`, message: 'Lô không hợp lệ.' },
        ]);
      }
    }
    // G7: Cho phép nhập số đếm theo kiện quy đổi (`countedPacks` + `countedRemainderQty`)
    let effectiveCountedQty = l.countedQty;
    if ((effectiveCountedQty === undefined || effectiveCountedQty === null) && l.countedPacks != null) {
      if (!item.pack_qty_milli) {
        throw ruleViolation('BR-PG0_PACKAGING_REQUIRED', `Dòng ${idx + 1} (${item.code}): Mặt hàng chưa khai báo SL mỗi kiện để quy đổi số đếm theo kiện.`, [
          { field: `lines.${idx}.countedPacks`, message: 'Mặt hàng chưa có quy cách kiện.' },
        ]);
      }
      const packQty = fromMilli(item.pack_qty_milli);
      effectiveCountedQty = Number((Number(l.countedPacks) * packQty + Number(l.countedRemainderQty ?? 0)).toFixed(3));
    }
    return {
      binId: bin.id,
      itemId: item.id,
      lotId: l.lotId ?? null,
      countedQtyMilli: toMilli(effectiveCountedQty ?? 0),
      reason: String(l.reason ?? '').trim(),
      resolution: String(l.resolution ?? '').trim(),
      costingByWarehouse: !!item.costing_by_warehouse,
      plannedCost: item.planned_cost,
    };
  });

  const runUpdate = () => {
    const before = buildAuditSnapshot(id);
    const findLine = db().prepare(
      'SELECT * FROM stocktake_lines WHERE stocktake_id = ? AND bin_id = ? AND item_id = ? AND lot_id IS ?',
    );
    const updLine = db().prepare(
      `UPDATE stocktake_lines
       SET counted_qty_milli = ?, diff_qty_milli = ?, diff_value = ?, reason = ?, resolution = ?
       WHERE id = ?`,
    );
    const insLine = db().prepare(
      `INSERT INTO stocktake_lines
        (stocktake_id, bin_id, item_id, lot_id, book_qty_milli, counted_qty_milli, diff_qty_milli, unit_cost, diff_value, reason, resolution)
       VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`,
    );

    for (const v of validated) {
      const existing = findLine.get(id, v.binId, v.itemId, v.lotId);
      if (existing) {
        const diffMilli = v.countedQtyMilli - existing.book_qty_milli;
        const diffVal = Math.round(fromMilli(diffMilli) * existing.unit_cost);
        updLine.run(v.countedQtyMilli, diffMilli, diffVal, v.reason, v.resolution, existing.id);
      } else {
        const unitCost = Number(
          provisionalBaseCost(v.itemId, st.warehouse_id, st.posting_date, v.costingByWarehouse, v.plannedCost).toFixed(4),
        );
        const diffMilli = v.countedQtyMilli;
        const diffVal = Math.round(fromMilli(diffMilli) * unitCost);
        insLine.run(id, v.binId, v.itemId, v.lotId, v.countedQtyMilli, diffMilli, unitCost, diffVal, v.reason, v.resolution);
      }
    }

    db()
      .prepare(`UPDATE stocktakes SET version = version + 1, updated_at = ${NOW}, updated_by = ? WHERE id = ?`)
      .run(actor.id, id);
    recordDocumentEditor('STOCKTAKE', id, actor.id);

    writeAudit({
      userId: actor.id,
      action: source === 'import' ? 'STOCKTAKE_COUNTS_IMPORT' : 'STOCKTAKE_COUNTS_UPDATE',
      entity: 'stocktakes',
      entityId: id,
      before,
      after: { ...buildAuditSnapshot(id), ...(importRunId ? { importRunId } : {}) },
      ip,
    });
  };

  if (source === 'import') {
    // Đã ở trong transaction của commitImport
    runUpdate();
  } else {
    db().transaction(runUpdate)();
  }

  const result = getStocktake(id, actor);
  const warnings = result.lines
    .filter((l) => l.overCapacityWarning)
    .map((l) => ({
      code: 'STOCKTAKE_OVER_BIN_CAPACITY',
      binId: l.binId,
      binCode: l.binCode,
      itemCode: l.itemCode,
      countedPacks: l.countedPacks,
      maxPacks: l.maxPacks,
      message: l.overCapacityWarning,
    }));
  return { ...result, warnings };
}

export function updateStocktakeCounts(id, input, actor, ip) {
  return applyStocktakeCounts(id, input.lines, { expectedVersion: input.version, source: 'manual' }, actor, ip);
}

function validateBeforeSubmitStocktake(st) {
  const lines = db()
    .prepare(
      `SELECT l.*, b.code AS bin_code, i.code AS item_code
       FROM stocktake_lines l
       JOIN bins b ON b.id = l.bin_id
       JOIN items i ON i.id = l.item_id
       WHERE l.stocktake_id = ?`,
    )
    .all(st.id);
  if (!lines.length) {
    throw ruleViolation('STOCKTAKE_EMPTY', 'Phiếu kiểm kê chưa có dòng hàng nào để duyệt.');
  }
  const uncounted = lines.filter((l) => l.counted_qty_milli === null || l.counted_qty_milli === undefined);
  if (uncounted.length) {
    throw ruleViolation(
      'BR-K2_UNCOUNTED_LINES',
      `Còn ${uncounted.length} dòng chưa nhập số lượng thực tế (ví dụ: ô ${uncounted[0].bin_code}, hàng ${uncounted[0].item_code}).`,
    );
  }
  const missingReason = lines.filter((l) => l.diff_qty_milli !== 0 && (!String(l.reason ?? '').trim() || !String(l.resolution ?? '').trim()));
  if (missingReason.length) {
    throw ruleViolation(
      'BR-K2_DIFF_REASON_REQUIRED',
      `Có ${missingReason.length} dòng chênh lệch chưa nhập đủ Nguyên nhân và Hướng xử lý (ví dụ: ô ${missingReason[0].bin_code}, hàng ${missingReason[0].item_code}).`,
      missingReason.map((l) => ({
        field: `line.${l.id}`,
        message: `Ô ${l.bin_code} – ${l.item_code}: Bắt buộc nhập nguyên nhân và hướng xử lý chênh lệch.`,
      })),
    );
  }
}

export function submitStocktake(id, { version, comment }, actor, ip) {
  if (!hasPermission(actor, 'STOCKTAKE', 'create') && !hasPermission(actor, 'STOCKTAKE', 'update')) {
    throw forbidden('Bạn không có quyền gửi duyệt phiếu kiểm kê.');
  }
  const st = mustGetStocktakeRaw(id);
  assertWarehouseAccess(actor, st.warehouse_id);
  if (st.two_rounds) throw ruleViolation('STOCKTAKE_ROUNDS_REQUIRED', 'Xử lý chênh lệch qua hồ sơ kiểm kê hai vòng.');
  submitDocument({
    table: 'stocktakes',
    doc: st,
    approvalDocType: 'STOCKTAKE',
    actor,
    version,
    comment,
    ip,
    draftStatus: 'counting',
    validateBeforeSubmit: () => validateBeforeSubmitStocktake(st),
  });
  const result = getStocktake(id, actor);
  const warnings = result.lines
    .filter((l) => l.overCapacityWarning)
    .map((l) => ({
      code: 'STOCKTAKE_OVER_BIN_CAPACITY',
      binId: l.binId,
      binCode: l.binCode,
      itemCode: l.itemCode,
      countedPacks: l.countedPacks,
      maxPacks: l.maxPacks,
      message: l.overCapacityWarning,
    }));
  return { ...result, warnings };
}

/**
 * GĐ4 – Sinh và tự ghi sổ phiếu NK (`stocktake_surplus`) / XK (`stocktake_shortage`) khi duyệt cấp 2 phiếu kiểm kê.
 * Chạy TRONG CÙNG TRANSACTION của `approveDocument`.
 */
export function postStocktakeAdjustments(st, actor, ip, pairs = []) {
  const lines = db()
    .prepare(
      `SELECT l.*, i.base_unit_id, i.code AS item_code
       FROM stocktake_lines l
       JOIN items i ON i.id = l.item_id
       WHERE l.stocktake_id = ? AND l.diff_qty_milli <> 0
       ORDER BY l.id ASC`,
    )
    .all(st.id);

  const lineById = new Map(lines.map((line) => [line.id, line]));
  const remaining = new Map(lines.map((line) => [line.id, line.diff_qty_milli]));
  const relocations = pairs.map(({ fromId, toId, qtyMilli, note }) => {
    const from = lineById.get(fromId);
    const to = lineById.get(toId);
    remaining.set(fromId, remaining.get(fromId) + qtyMilli);
    remaining.set(toId, remaining.get(toId) - qtyMilli);
    return { ...from, dest_bin_id: to.bin_id, diff_qty_milli: qtyMilli, diff_value: Math.round(fromMilli(qtyMilli) * from.unit_cost), reason: note, resolution: '' };
  });
  const residual = lines.flatMap((line) => {
    const qty = remaining.get(line.id);
    if (!qty) return [];
    return [{ ...line, diff_qty_milli: qty, diff_value: qty === line.diff_qty_milli ? line.diff_value : Math.round(fromMilli(qty) * line.unit_cost) }];
  });
  const surplusLines = residual.filter((l) => l.diff_qty_milli > 0);
  const shortageLines = residual.filter((l) => l.diff_qty_milli < 0);

  let surplusDocId = null;
  let shortageDocId = null;

  const createAndPostDoc = (docType, reason, targetLines, label) => {
    const docNo = nextDocNumber(docType, st.posting_date);
    const note = `Tự động sinh từ phiếu kiểm kê ${st.doc_no} (${label})`;
    const docId = Number(
      db()
        .prepare(
          `INSERT INTO inventory_documents
            (doc_no, doc_date, posting_date, doc_type, reason, warehouse_id, dest_warehouse_id,
             source_type, source_id, status, posted_at, posted_by, note, version, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'KK', ?, 'posted', ${NOW}, ?, ?, 1, ?)`,
        )
        .run(docNo, st.posting_date, st.posting_date, docType, reason, st.warehouse_id, docType === 'CK' ? st.warehouse_id : null, st.id, actor.id, note, actor.id)
        .lastInsertRowid,
    );

    const insLine = db().prepare(
      `INSERT INTO inventory_document_lines
        (document_id, line_no, item_id, unit_id, qty_milli, ratio, base_qty_milli,
         lot_id, bin_id, dest_bin_id, unit_cost, amount, keep_manual_cost, note)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, 1, ?)`,
    );
    targetLines.forEach((l, idx) => {
      const absMilli = Math.abs(l.diff_qty_milli);
      const amount = Math.abs(l.diff_value);
      const lineNote = [l.reason, l.resolution].filter(Boolean).join(' | ');
      insLine.run(docId, idx + 1, l.item_id, l.base_unit_id, absMilli, absMilli, l.lot_id ?? null, l.bin_id, l.dest_bin_id ?? null, l.unit_cost, amount, lineNote);
    });

    // Ghi sổ kho qua service ghi sổ duy nhất, bỏ qua khóa kiểm kê của chính phiếu kiểm kê này
    postInventoryDocument(docId, { userId: actor.id, skipStocktakeId: st.id });

    writeAudit({
      userId: actor.id,
      action: 'DOC_AUTO_POST_STOCKTAKE',
      entity: 'inventory_documents',
      entityId: docId,
      after: { docNo, docType, reason, sourceType: 'KK', sourceId: st.id, stocktakeDocNo: st.doc_no, lineCount: targetLines.length },
      ip,
    });
    return docId;
  };

  const relocationDocId = relocations.length ? createAndPostDoc('CK', 'relocate', relocations, 'điều chỉnh sai vị trí') : null;
  if (surplusLines.length) {
    surplusDocId = createAndPostDoc('NK', 'stocktake_surplus', surplusLines, 'nhập thừa kiểm kê');
  }
  if (shortageLines.length) {
    shortageDocId = createAndPostDoc('XK', 'stocktake_shortage', shortageLines, 'xuất thiếu kiểm kê');
  }

  db()
    .prepare('UPDATE stocktakes SET surplus_doc_id = ?, shortage_doc_id = ? WHERE id = ?')
    .run(surplusDocId, shortageDocId, st.id);

  return pairs.length ? { surplusDocId, shortageDocId, relocationDocId } : { surplusDocId, shortageDocId };
}

export function approveStocktake(id, { version, comment }, actor, ip) {
  if (!hasPermission(actor, 'STOCKTAKE', 'approve')) {
    throw forbidden('Bạn không có quyền duyệt phiếu kiểm kê.');
  }
  const st = mustGetStocktakeRaw(id);
  assertWarehouseAccess(actor, st.warehouse_id);
  if (st.two_rounds) throw ruleViolation('STOCKTAKE_ROUNDS_REQUIRED', 'Duyệt xử lý trên biên bản kiểm kê hai vòng.');
  approveDocument({
    table: 'stocktakes',
    doc: st,
    approvalDocType: 'STOCKTAKE',
    actor,
    version,
    comment,
    ip,
    finalStatus: 'posted',
    onFinalApprove: () => {
      validateBeforeSubmitStocktake(st);
      return postStocktakeAdjustments(st, actor, ip);
    },
  });
  const result = getStocktake(id, actor);
  const warnings = result.lines
    .filter((l) => l.overCapacityWarning)
    .map((l) => ({
      code: 'STOCKTAKE_OVER_BIN_CAPACITY',
      binId: l.binId,
      binCode: l.binCode,
      itemCode: l.itemCode,
      countedPacks: l.countedPacks,
      maxPacks: l.maxPacks,
      message: l.overCapacityWarning,
    }));
  return { ...result, warnings };
}

export function rejectStocktake(id, { version, comment }, actor, ip) {
  if (!hasPermission(actor, 'STOCKTAKE', 'approve')) {
    throw forbidden('Bạn không có quyền từ chối duyệt phiếu kiểm kê.');
  }
  const st = mustGetStocktakeRaw(id);
  rejectDocument({
    table: 'stocktakes',
    doc: st,
    approvalDocType: 'STOCKTAKE',
    actor,
    version,
    comment,
    ip,
    returnStatus: 'counting',
  });
  const result = getStocktake(id, actor);
  const warnings = result.lines
    .filter((l) => l.overCapacityWarning)
    .map((l) => ({
      code: 'STOCKTAKE_OVER_BIN_CAPACITY',
      binId: l.binId,
      binCode: l.binCode,
      itemCode: l.itemCode,
      countedPacks: l.countedPacks,
      maxPacks: l.maxPacks,
      message: l.overCapacityWarning,
    }));
  return { ...result, warnings };
}

export function cancelStocktake(id, { version, comment }, actor, ip) {
  if (!hasPermission(actor, 'STOCKTAKE', 'cancel')) {
    throw forbidden('Bạn không có quyền hủy phiếu kiểm kê.');
  }
  const st = mustGetStocktakeRaw(id);
  assertWarehouseAccess(actor, st.warehouse_id);
  if (st.two_rounds && db().prepare(`SELECT 1 FROM stocktake_resolution_minutes WHERE stocktake_id = ?
    AND status IN ('pending_accountant', 'pending_director')`).get(id)) {
    throw ruleViolation('STOCKTAKE_MINUTES_PENDING', 'Cần kết thúc xử lý biên bản đang chờ trước khi hủy phiếu.');
  }
  cancelDocument({
    table: 'stocktakes',
    doc: st,
    approvalDocType: 'STOCKTAKE',
    actor,
    version,
    comment,
    ip,
    allowedStatuses: ['draft', 'counting'],
  });
  const result = getStocktake(id, actor);
  const warnings = result.lines
    .filter((l) => l.overCapacityWarning)
    .map((l) => ({
      code: 'STOCKTAKE_OVER_BIN_CAPACITY',
      binId: l.binId,
      binCode: l.binCode,
      itemCode: l.itemCode,
      countedPacks: l.countedPacks,
      maxPacks: l.maxPacks,
      message: l.overCapacityWarning,
    }));
  return { ...result, warnings };
}

/** TV7–TV8: Lịch sử phiếu kiểm kê (chỉ đọc). */
export function getStocktakeHistory(id, actor) {
  const st = mustGetStocktakeRaw(id);
  if (!hasPermission(actor, 'STOCKTAKE', 'view') && !hasPermission(actor, 'STOCKTAKE', 'approve')) {
    throw forbidden('Bạn không có quyền xem lịch sử phiếu kiểm kê.');
  }
  assertWarehouseAccess(actor, st.warehouse_id);

  const timeline = db()
    .prepare(
      `SELECT a.id, a.occurred_at AS occurredAt, a.user_id AS userId, u.full_name AS userName, u.username,
              a.action, a.before_json, a.after_json, a.ip
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.user_id
       WHERE a.entity = 'stocktakes' AND a.entity_id = ?
       ORDER BY a.id ASC`,
    )
    .all(id)
    .map((r) => {
      const before = r.before_json ? JSON.parse(r.before_json) : null;
      const after = r.after_json ? JSON.parse(r.after_json) : null;
      return {
        id: r.id,
        occurredAt: r.occurredAt,
        userId: r.userId,
        userName: r.userName,
        username: r.username,
        action: r.action,
        ip: r.ip,
        comment: after?.comment ?? '',
        version: after?.version ?? before?.version ?? null,
        before: st.two_rounds ? null : before,
        after: st.two_rounds ? null : after,
      };
    });

  return {
    timeline,
    approvalHistories: getApprovalHistory('STOCKTAKE', id),
  };
}
