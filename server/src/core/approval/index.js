import { getDb } from '../../db/connection.js';
import { badRequest, conflict, forbidden, ruleViolation } from '../errors/index.js';
import { writeAudit } from '../audit.js';
import { assertPeriodOpen } from '../periods.js';
import { assertWarehouseAccess } from '../warehouseScope.js';
import { isAdmin } from '../permissions/index.js';
import { getTextCorrection } from '../textCorrections.js';

/**
 * Máy trạng thái duyệt chứng từ dùng chung (BR-D1…BR-D8, A2, B2, B3, TV1, TV2).
 * Dùng chung cho inventory_documents (NK, XK, CK, LR, DK), production_orders (LSX) và stocktakes (KK).
 * Từ chối / hủy / bỏ ghi sổ đều bắt buộc nhập lý do (BR-D2_REASON_REQUIRED).
 * Kỳ khóa (BR08) kiểm tra theo ngày hạch toán (`posting_date ?? doc_date`).
 */

const db = () => getDb();
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
export const DEFAULT_APPROVAL_MODE = 'both';
const LEGACY_APPROVAL_MODE = 'both';
export const APPROVAL_LEVELS = Object.freeze({ level1: [1], level2: [2], both: [1, 2] });

const periodDateOf = (doc) => doc.posting_date ?? doc.doc_date;

function checkWarehousesAccess(actor, doc, warehouseIds) {
  if (Array.isArray(warehouseIds)) {
    for (const wid of warehouseIds) {
      if (wid) assertWarehouseAccess(actor, wid);
    }
    return;
  }
  if (doc.warehouse_id) assertWarehouseAccess(actor, doc.warehouse_id);
}

/** A2: Bắt buộc truyền version cho mọi thao tác; thiếu → 400, lệch → 409. */
export function assertVersion(currentVersion, expectedVersion) {
  if (expectedVersion === undefined || expectedVersion === null) {
    throw badRequest('Thiếu số phiên bản chứng từ.', [{ field: 'version', message: 'Bắt buộc truyền version.' }]);
  }
  if (Number(currentVersion) !== Number(expectedVersion)) {
    throw conflict('Chứng từ đã được thay đổi bởi người khác. Vui lòng tải lại trước khi thao tác.', 'VERSION_CONFLICT');
  }
}

export function getApprovalRole(approvalDocType, level) {
  const row = db()
    .prepare(
      `SELECT ac.role_id AS roleId, r.code AS roleCode, r.name AS roleName
       FROM approval_configs ac
       LEFT JOIN roles r ON r.id = ac.role_id
       WHERE ac.doc_type = ? AND ac.level = ?`,
    )
    .get(approvalDocType, level);
  return row ?? { roleId: null, roleCode: null, roleName: null };
}

export function getApprovalMode(approvalDocType, docId, status) {
  if (status === 'draft' || status === 'counting') {
    return db().prepare('SELECT mode FROM approval_modes WHERE doc_type = ?').pluck().get(approvalDocType) ?? DEFAULT_APPROVAL_MODE;
  }
  return db().prepare(
    "SELECT approval_mode FROM approval_histories WHERE doc_type = ? AND doc_id = ? AND action = 'submit' ORDER BY id DESC LIMIT 1",
  ).pluck().get(approvalDocType, docId) ?? LEGACY_APPROVAL_MODE;
}

export function getCurrentCycleL1ApproverId(approvalDocType, docId) {
  return (
    db()
      .prepare(
        `SELECT user_id FROM approval_histories
         WHERE doc_type = ? AND doc_id = ? AND action = 'approve' AND level = 1
           AND id > COALESCE((SELECT MAX(id) FROM approval_histories WHERE doc_type = ? AND doc_id = ? AND action = 'submit'), 0)
         ORDER BY id DESC LIMIT 1`,
      )
      .pluck()
      .get(approvalDocType, docId, approvalDocType, docId) ?? null
  );
}

/** B3: Lưu vết người lập / người sửa chứng từ. */
export function recordDocumentEditor(approvalDocType, docId, userId) {
  db()
    .prepare('INSERT OR IGNORE INTO document_editors (doc_type, doc_id, user_id) VALUES (?, ?, ?)')
    .run(approvalDocType, docId, userId);
}

/** B3: Kiểm tra người dùng có từng lập hoặc sửa chứng từ này không. */
export function hasEditedDocument(approvalDocType, table, docId, userId) {
  const inEditors = db()
    .prepare('SELECT 1 FROM document_editors WHERE doc_type = ? AND doc_id = ? AND user_id = ? LIMIT 1')
    .get(approvalDocType, docId, userId);
  if (inEditors) return true;
  const inAudit = db()
    .prepare(
      "SELECT 1 FROM audit_logs WHERE entity = ? AND entity_id = ? AND user_id = ? AND action IN ('DOC_CREATE', 'DOC_UPDATE') LIMIT 1",
    )
    .get(table, docId, userId);
  return !!inAudit;
}

export function recordApprovalHistory({ docType, docId, level = null, action, userId, comment = '', approvalMode = null }) {
  db()
    .prepare(
      `INSERT INTO approval_histories (doc_type, doc_id, level, action, user_id, comment, approval_mode)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(docType, docId, level, action, userId, comment ?? '', approvalMode);
}

export function getApprovalHistory(approvalDocType, docId) {
  return db()
    .prepare(
      `SELECT h.id, h.doc_type AS docType, h.doc_id AS docId, h.level, h.action,
              h.user_id AS userId, u.full_name AS userName, u.username,
              h.comment, h.acted_at AS actedAt, h.approval_mode AS approvalMode
       FROM approval_histories h
       JOIN users u ON u.id = h.user_id
       WHERE h.doc_type = ? AND h.doc_id = ?
       ORDER BY h.id ASC`,
    )
    .all(approvalDocType, docId)
    .map((row) => ({
      ...row,
      comment: getTextCorrection('approval_histories', row.id, 'comment') ?? row.comment,
    }));
}

function userRoleCodes(user) {
  return new Set((user.roles ?? []).map((r) => r.code));
}

/**
 * Kiểm tra người dùng có đủ điều kiện duyệt / từ chối ở cấp `level` không (BR-D1, BR-D5, B2, B3, cấu hình duyệt).
 */
export function assertApproverEligible({ table = 'inventory_documents', doc, approvalDocType, level, actor, warehouseIds }) {
  // B2: Tài khoản có vai trò ADMIN không được duyệt bất kỳ cấp nào, kể cả khi được gán thêm vai trò duyệt
  if (isAdmin(actor)) {
    throw ruleViolation('BR-D6_ADMIN_CANNOT_APPROVE', 'Tài khoản có vai trò Quản trị hệ thống (ADMIN) không được duyệt chứng từ.');
  }

  // BR-D5: chỉ duyệt chứng từ thuộc kho được phân quyền
  checkWarehousesAccess(actor, doc, warehouseIds);

  // Cấu hình duyệt: role_id NULL = chưa cấu hình → không ai duyệt được
  const cfg = getApprovalRole(approvalDocType, level);
  if (!cfg.roleId || !cfg.roleCode) {
    throw ruleViolation(
      'APPROVAL_NOT_CONFIGURED',
      `Chưa cấu hình vai trò duyệt cấp ${level} cho loại chứng từ này. Vào Quản trị hệ thống → Cấu hình duyệt để thiết lập.`,
    );
  }
  if (!userRoleCodes(actor).has(cfg.roleCode)) {
    throw forbidden(`Chỉ vai trò "${cfg.roleName}" mới được duyệt cấp ${level}.`);
  }

  // BR-D1 & B3: người lập và bất kỳ ai từng sửa phiếu đều không được duyệt ở cả 2 cấp
  if (actor.id === doc.created_by || hasEditedDocument(approvalDocType, table, doc.id, actor.id)) {
    throw ruleViolation('BR-D1_SELF_APPROVAL', 'Người lập hoặc người từng sửa chứng từ không được duyệt chứng từ này.');
  }

  // BR-D1: một người không duyệt cả hai cấp của cùng chứng từ (trong cùng lượt gửi duyệt)
  if (level === 2) {
    const l1ApproverId = getCurrentCycleL1ApproverId(approvalDocType, doc.id);
    if (l1ApproverId === actor.id) {
      throw ruleViolation('BR-D1_SAME_APPROVER', 'Một người không được duyệt cả hai cấp của cùng một chứng từ.');
    }
  }
}

export function submitDocument({
  table,
  doc,
  approvalDocType,
  actor,
  version,
  comment = '',
  ip,
  validateBeforeSubmit,
  draftStatus = 'draft',
  warehouseIds,
}) {
  assertVersion(doc.version, version);
  if (doc.status !== draftStatus) {
    throw ruleViolation('INVALID_STATUS', `Chỉ gửi duyệt được chứng từ đang ở trạng thái ${draftStatus === 'counting' ? 'Đang kiểm đếm' : 'Nháp'}.`);
  }
  // B3: Chỉ người lập được gửi duyệt phiếu nháp
  if (actor.id !== doc.created_by) {
    throw ruleViolation('BR-D7_NOT_CREATOR', 'Chỉ người lập chứng từ mới được gửi duyệt phiếu này.');
  }
  checkWarehousesAccess(actor, doc, warehouseIds);
  assertPeriodOpen(periodDateOf(doc));
  validateBeforeSubmit?.();

  db().transaction(() => {
    const approvalMode = db().prepare('SELECT mode FROM approval_modes WHERE doc_type = ?').pluck().get(approvalDocType)
      ?? DEFAULT_APPROVAL_MODE;
    for (const level of APPROVAL_LEVELS[approvalMode]) {
      if (!getApprovalRole(approvalDocType, level).roleId) {
        throw ruleViolation('APPROVAL_NOT_CONFIGURED', `Chưa cấu hình vai trò duyệt cấp ${level} cho loại chứng từ này.`);
      }
    }
    const nextStatus = approvalMode === 'level2' ? 'pending_l2' : 'pending_l1';
    const r = db()
      .prepare(
        `UPDATE ${table} SET status = ?, version = version + 1, updated_at = ${NOW}, updated_by = ?
         WHERE id = ? AND version = ?`,
      )
      .run(nextStatus, actor.id, doc.id, doc.version);
    if (r.changes === 0) throw conflict('Chứng từ vừa được thay đổi. Vui lòng tải lại.', 'VERSION_CONFLICT');
    recordApprovalHistory({ docType: approvalDocType, docId: doc.id, action: 'submit', userId: actor.id, comment, approvalMode });
    writeAudit({
      userId: actor.id,
      action: 'DOC_SUBMIT',
      entity: table,
      entityId: doc.id,
      before: { status: doc.status, version: doc.version },
      after: { status: nextStatus, version: doc.version + 1, docNo: doc.doc_no, comment, approvalMode },
      ip,
    });
  })();
}

export function approveDocument({
  table,
  doc,
  approvalDocType,
  actor,
  version,
  comment = '',
  ip,
  finalStatus = 'posted',
  onFinalApprove,
  warehouseIds,
}) {
  assertVersion(doc.version, version);
  if (doc.status !== 'pending_l1' && doc.status !== 'pending_l2') {
    throw ruleViolation('INVALID_STATUS', 'Chứng từ không ở trạng thái chờ duyệt.');
  }
  const level = doc.status === 'pending_l1' ? 1 : 2;
  // BR-D7 / BR08 / B8: kiểm tra kỳ khóa theo ngày hạch toán
  assertPeriodOpen(periodDateOf(doc));
  assertApproverEligible({ table, doc, approvalDocType, level, actor, warehouseIds });

  const finalApproval = level === 2 || getApprovalMode(approvalDocType, doc.id, doc.status) === 'level1';
  const nextStatus = finalApproval ? finalStatus : 'pending_l2';

  db().transaction(() => {
    let sql;
    let params;
    if (finalApproval && finalStatus === 'posted') {
      sql = `UPDATE ${table} SET status = ?, posted_at = ${NOW}, posted_by = ?, version = version + 1, updated_at = ${NOW}, updated_by = ?
             WHERE id = ? AND version = ?`;
      params = [nextStatus, actor.id, actor.id, doc.id, doc.version];
    } else if (finalApproval && finalStatus === 'approved') {
      sql = `UPDATE ${table} SET status = ?, approved_at = ${NOW}, approved_by = ?, version = version + 1, updated_at = ${NOW}, updated_by = ?
             WHERE id = ? AND version = ?`;
      params = [nextStatus, actor.id, actor.id, doc.id, doc.version];
    } else {
      sql = `UPDATE ${table} SET status = ?, version = version + 1, updated_at = ${NOW}, updated_by = ?
             WHERE id = ? AND version = ?`;
      params = [nextStatus, actor.id, doc.id, doc.version];
    }
    const r = db().prepare(sql).run(...params);
    if (r.changes === 0) throw conflict('Chứng từ vừa được thay đổi. Vui lòng tải lại.', 'VERSION_CONFLICT');

    recordApprovalHistory({ docType: approvalDocType, docId: doc.id, level, action: 'approve', userId: actor.id, comment });

    // Cấp duyệt cuối tự ghi sổ trong cùng transaction (BR01, BR-D4, TV1, TV4).
    let postMeta;
    if (finalApproval && onFinalApprove) {
      postMeta = onFinalApprove();
    }

    writeAudit({
      userId: actor.id,
      action: level === 1 ? 'DOC_APPROVE_L1' : 'DOC_APPROVE_L2',
      entity: table,
      entityId: doc.id,
      before: { status: doc.status, version: doc.version },
      after: {
        status: nextStatus,
        version: doc.version + 1,
        docNo: doc.doc_no,
        comment,
        ...(postMeta?.postingSeq ? { postingSeq: postMeta.postingSeq } : {}),
        ...(postMeta?.surplusDocId ? { surplusDocId: postMeta.surplusDocId } : {}),
        ...(postMeta?.shortageDocId ? { shortageDocId: postMeta.shortageDocId } : {}),
      },
      ip,
    });
  })();
}

export function rejectDocument({ table, doc, approvalDocType, actor, version, comment, ip, returnStatus = 'draft', warehouseIds }) {
  assertVersion(doc.version, version);
  if (doc.status !== 'pending_l1' && doc.status !== 'pending_l2') {
    throw ruleViolation('INVALID_STATUS', 'Chỉ từ chối được chứng từ đang chờ duyệt.');
  }
  const reason = String(comment ?? '').trim();
  if (!reason) {
    throw ruleViolation('BR-D2_REASON_REQUIRED', 'Bắt buộc nhập lý do khi từ chối duyệt.', [
      { field: 'comment', message: 'Bắt buộc nhập lý do từ chối.' },
    ]);
  }
  const level = doc.status === 'pending_l1' ? 1 : 2;
  assertPeriodOpen(periodDateOf(doc));
  assertApproverEligible({ table, doc, approvalDocType, level, actor, warehouseIds });

  db().transaction(() => {
    const r = db()
      .prepare(
        `UPDATE ${table} SET status = ?, version = version + 1, updated_at = ${NOW}, updated_by = ?
         WHERE id = ? AND version = ?`,
      )
      .run(returnStatus, actor.id, doc.id, doc.version);
    if (r.changes === 0) throw conflict('Chứng từ vừa được thay đổi. Vui lòng tải lại.', 'VERSION_CONFLICT');
    recordApprovalHistory({ docType: approvalDocType, docId: doc.id, level, action: 'reject', userId: actor.id, comment: reason });
    writeAudit({
      userId: actor.id,
      action: 'DOC_REJECT',
      entity: table,
      entityId: doc.id,
      before: { status: doc.status, version: doc.version },
      after: { status: returnStatus, version: doc.version + 1, docNo: doc.doc_no, comment: reason },
      ip,
    });
  })();
}

export function cancelDocument({
  table,
  doc,
  approvalDocType,
  actor,
  version,
  comment,
  ip,
  allowedStatuses = ['draft'],
  warehouseIds,
}) {
  assertVersion(doc.version, version);
  if (doc.status === 'posted' || doc.status === 'approved' || doc.status === 'closed') {
    throw ruleViolation('BR07_POSTED_IMMUTABLE', 'Chứng từ đã duyệt / đã ghi sổ không thể hủy.');
  }
  if (!allowedStatuses.includes(doc.status)) {
    throw ruleViolation('INVALID_STATUS', 'Trạng thái hiện tại không cho phép hủy chứng từ.');
  }
  // B3: Chỉ người lập được hủy phiếu nháp
  if (actor.id !== doc.created_by) {
    throw ruleViolation('BR-D7_NOT_CREATOR', 'Chỉ người lập chứng từ mới được hủy phiếu này.');
  }
  // TV2: Hủy bắt buộc nhập lý do
  const reason = String(comment ?? '').trim();
  if (!reason) {
    throw ruleViolation('BR-D2_REASON_REQUIRED', 'Bắt buộc nhập lý do khi hủy chứng từ.', [
      { field: 'comment', message: 'Bắt buộc nhập lý do hủy.' },
    ]);
  }
  checkWarehousesAccess(actor, doc, warehouseIds);
  assertPeriodOpen(periodDateOf(doc));

  db().transaction(() => {
    const r = db()
      .prepare(
        `UPDATE ${table} SET status = 'cancelled', version = version + 1, updated_at = ${NOW}, updated_by = ?
         WHERE id = ? AND version = ?`,
      )
      .run(actor.id, doc.id, doc.version);
    if (r.changes === 0) throw conflict('Chứng từ vừa được thay đổi. Vui lòng tải lại.', 'VERSION_CONFLICT');
    recordApprovalHistory({ docType: approvalDocType, docId: doc.id, level: null, action: 'cancel', userId: actor.id, comment: reason });
    writeAudit({
      userId: actor.id,
      action: 'DOC_CANCEL',
      entity: table,
      entityId: doc.id,
      before: { status: doc.status, version: doc.version },
      after: { status: 'cancelled', version: doc.version + 1, docNo: doc.doc_no, comment: reason },
      ip,
    });
  })();
}

export function unpostDocumentWithAudit({ table, doc, approvalDocType, actor, version, comment, ip, onUnpost, warehouseIds }) {
  assertVersion(doc.version, version);
  if (doc.status !== 'posted') {
    throw ruleViolation('INVALID_STATUS', 'Chỉ bỏ ghi sổ được chứng từ đang ở trạng thái Đã ghi sổ.');
  }
  // TV2: Bỏ ghi sổ bắt buộc nhập lý do
  const reason = String(comment ?? '').trim();
  if (!reason) {
    throw ruleViolation('BR-D2_REASON_REQUIRED', 'Bắt buộc nhập lý do khi bỏ ghi sổ.', [
      { field: 'comment', message: 'Bắt buộc nhập lý do bỏ ghi sổ.' },
    ]);
  }
  checkWarehousesAccess(actor, doc, warehouseIds);
  // BR08 & T2 & B8: kiểm tra kỳ khóa theo ngày hạch toán
  assertPeriodOpen(periodDateOf(doc));

  db().transaction(() => {
    onUnpost?.(reason);
    const r = db()
      .prepare(
        `UPDATE ${table} SET status = 'draft', posted_at = NULL, posted_by = NULL, version = version + 1,
           updated_at = ${NOW}, updated_by = ?
         WHERE id = ? AND version = ?`,
      )
      .run(actor.id, doc.id, doc.version);
    if (r.changes === 0) throw conflict('Chứng từ vừa được thay đổi. Vui lòng tải lại.', 'VERSION_CONFLICT');
    recordApprovalHistory({ docType: approvalDocType, docId: doc.id, level: null, action: 'unpost', userId: actor.id, comment: reason });
    writeAudit({
      userId: actor.id,
      action: 'DOC_UNPOST',
      entity: table,
      entityId: doc.id,
      before: { status: doc.status, version: doc.version, postingCount: doc.posting_count ?? 1 },
      after: { status: 'draft', version: doc.version + 1, docNo: doc.doc_no, comment: reason },
      ip,
    });
  })();
}
