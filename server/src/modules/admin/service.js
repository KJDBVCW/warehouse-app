import bcrypt from 'bcryptjs';
import { getDb } from '../../db/connection.js';
import { conflict, forbidden, notFound, ruleViolation } from '../../core/errors/index.js';
import { writeAudit } from '../../core/audit.js';
import { APPROVAL_DOC_TYPES } from '../../core/permissions/catalog.js';
import { ADMIN_ROLE, isAdmin } from '../../core/permissions/index.js';
import { APPROVAL_LEVELS, DEFAULT_APPROVAL_MODE } from '../../core/approval/index.js';
import * as repo from './repository.js';

const tx = (fn) => getDb().transaction(fn)();

// ---------- Người dùng ----------

export function createUser(input, actor, ip) {
  if (repo.usernameExists(input.username)) {
    throw conflict(`Tên đăng nhập "${input.username}" đã tồn tại.`, 'USERNAME_TAKEN');
  }
  const passwordHash = bcrypt.hashSync(input.password, 10);
  const id = tx(() => {
    const newId = repo.insertUser({ ...input, passwordHash }, actor.id);
    repo.setUserRoles(newId, input.roleCodes);
    return newId;
  });
  const user = repo.getUser(id);
  writeAudit({ userId: actor.id, action: 'USER_CREATE', entity: 'users', entityId: id, after: user, ip });
  return user;
}

export function updateUser(id, input, actor, ip) {
  const before = repo.getUser(id);
  if (!before) throw notFound('Không tìm thấy người dùng.');

  if (id === actor.id && input.status === 'locked') {
    throw ruleViolation('SELF_LOCK', 'Không thể tự khóa tài khoản đang đăng nhập.');
  }
  const wasActiveAdmin = before.status === 'active' && before.roles.some((r) => r.code === ADMIN_ROLE);
  const staysActiveAdmin = input.status === 'active' && input.roleCodes.includes(ADMIN_ROLE);
  if (wasActiveAdmin && !staysActiveAdmin && repo.countActiveAdmins(id) === 0) {
    throw ruleViolation('LAST_ADMIN', 'Phải còn ít nhất một Quản trị hệ thống đang hoạt động.');
  }
  if (input.username && before.username === 'admin' && input.username !== before.username) {
    throw ruleViolation('DEFAULT_ADMIN_USERNAME', 'Tên đăng nhập admin dành cho tài khoản quản trị mặc định.',
      [{ field: 'username', message: 'Giữ tên đăng nhập admin.' }]);
  }

  return tx(() => {
    if (input.username && repo.usernameExists(input.username, id)) {
      throw conflict(`Tên đăng nhập "${input.username}" đã tồn tại.`, 'USERNAME_TAKEN');
    }
    repo.updateUser(id, input, actor.id);
    repo.setUserRoles(id, input.roleCodes);
    const after = repo.getUser(id);
    writeAudit({ userId: actor.id, action: 'USER_UPDATE', entity: 'users', entityId: id, before, after, ip });
    return after;
  });
}

export function resetPassword(id, { newPassword }, actor, ip) {
  if (!repo.getUser(id)) throw notFound('Không tìm thấy người dùng.');
  repo.setUserPassword(id, bcrypt.hashSync(newPassword, 10), actor.id);
  writeAudit({ userId: actor.id, action: 'USER_RESET_PASSWORD', entity: 'users', entityId: id, ip });
}

// ---------- Vai trò và quyền ----------

export function getRoleWithPermissions(id) {
  const role = repo.getRole(id);
  if (!role) throw notFound('Không tìm thấy vai trò.');
  return { ...role, fullAccess: role.code === ADMIN_ROLE, permissions: repo.getRolePermissions(id) };
}

export function updateRoleDetails(id, input, actor, ip) {
  return tx(() => {
    const before = repo.getRole(id);
    if (!before) throw notFound('Không tìm thấy vai trò.');
    const roleNameKey = (name) => name.trim().replace(/\p{Zs}+/gu, ' ').toLowerCase().normalize('NFC');
    const nameKey = roleNameKey(input.name);
    if (repo.listRoles().some((role) => role.id !== id && roleNameKey(role.name) === nameKey)) {
      throw conflict(`Tên vai trò "${input.name}" đã tồn tại.`, 'ROLE_NAME_TAKEN');
    }
    if (before.name === input.name && before.description === input.description) return before;
    repo.updateRoleDetails(id, input);
    const after = repo.getRole(id);
    writeAudit({ userId: actor.id, action: 'ROLE_DETAILS_UPDATE', entity: 'roles', entityId: id, before, after, ip });
    return after;
  });
}

export function setRolePermissions(id, { permissions }, actor, ip) {
  const role = repo.getRole(id);
  if (!role) throw notFound('Không tìm thấy vai trò.');
  if (role.code === ADMIN_ROLE) {
    throw ruleViolation('ADMIN_FULL_ACCESS', 'Vai trò quản trị hệ thống luôn được cấp toàn quyền.');
  }
  const before = repo.getRolePermissions(id);
  tx(() => repo.replaceRolePermissions(id, permissions));
  const after = repo.getRolePermissions(id);
  writeAudit({ userId: actor.id, action: 'ROLE_PERMISSIONS_UPDATE', entity: 'roles', entityId: id, before, after, ip });
  return { ...role, fullAccess: false, permissions: after };
}

// ---------- Cấu hình duyệt ----------

export function getApprovalConfigs() {
  const rows = repo.listApprovalConfigs();
  const modes = repo.listApprovalModes();
  return APPROVAL_DOC_TYPES.map((t) => {
    const level = (n) => {
      const r = rows.find((x) => x.docType === t.code && x.level === n);
      return { roleId: r?.roleId ?? null, roleName: r?.roleName ?? null };
    };
    return { docType: t.code, name: t.name, mode: modes.get(t.code) ?? DEFAULT_APPROVAL_MODE, level1: level(1), level2: level(2) };
  });
}

export function setApprovalConfigs({ items, modes }, actor, ip) {
  const validTypes = new Set(APPROVAL_DOC_TYPES.map((t) => t.code));
  const details = [];
  items.forEach((it, i) => {
    if (!validTypes.has(it.docType)) details.push({ field: `items.${i}.docType`, message: 'Loại chứng từ không hợp lệ.' });
    if (it.roleId && !repo.getRole(it.roleId)) details.push({ field: `items.${i}.roleId`, message: 'Vai trò không tồn tại.' });
  });
  modes.forEach(({ docType }, i) => {
    if (!validTypes.has(docType)) details.push({ field: `modes.${i}.docType`, message: 'Loại chứng từ không hợp lệ.' });
  });
  if (details.length) throw ruleViolation('INVALID_APPROVAL_CONFIG', 'Cấu hình duyệt không hợp lệ.', details);

  return tx(() => {
    const before = getApprovalConfigs();
    const changedTypes = new Set([...items, ...modes].map(({ docType }) => docType));
    items.forEach((it) => repo.setApprovalConfig(it.docType, it.level, it.roleId, actor.id));
    modes.forEach(({ docType, mode }) => repo.setApprovalMode(docType, mode));
    const after = getApprovalConfigs();
    const savedModes = repo.listApprovalModes();
    for (const row of after) {
      if (!changedTypes.has(row.docType) || !savedModes.has(row.docType)) continue;
      for (const level of APPROVAL_LEVELS[row.mode] ?? []) {
        const role = row[`level${level}`];
        if (role.roleId && repo.getRole(role.roleId)?.code === ADMIN_ROLE) {
          throw ruleViolation('INVALID_APPROVAL_CONFIG', `${row.name}: chọn vai trò có thể duyệt ở cấp ${level}.`);
        }
      }
    }
    writeAudit({ userId: actor.id, action: 'APPROVAL_CONFIG_UPDATE', entity: 'approval_configs', before, after, ip });
    return after;
  });
}

const TEXT_CORRECTION_FIELDS = Object.freeze({
  users: { full_name: 'full_name' },
  purchase_orders: { note: 'note' },
  purchase_order_lines: { note: 'note' },
  inventory_documents: { note: 'note' },
  inventory_document_lines: { note: 'note' },
  purchase_shortage_cases: { reason: 'reason' },
  approval_histories: { comment: 'comment' },
});
const SUSPECTED_TEXT_LOSS = /\?{2,}|(?<=\p{L})\?(?=\p{L})/u;

function readJsonPath(value, path) {
  return path.split('.').reduce((current, part) => current?.[Array.isArray(current) ? Number(part) : part], value);
}

export function correctTextEncoding({ items, reason }, actor, ip) {
  if (!isAdmin(actor)) throw forbidden('Chỉ quản trị hệ thống được hiệu chỉnh văn bản có lỗi mã hóa.');
  const db = getDb();
  return tx(() => {
    const results = items.map((item) => {
      let originalText;
      let update;
      const directColumn = TEXT_CORRECTION_FIELDS[item.entity]?.[item.fieldPath];
      if (directColumn) {
        const row = db.prepare(`SELECT "${directColumn}" AS value FROM "${item.entity}" WHERE id = ?`).get(item.entityId);
        originalText = row?.value;
        update = () => db.prepare(`UPDATE "${item.entity}" SET "${directColumn}" = ? WHERE id = ?`).run(item.correctedText, item.entityId);
      } else if (item.entity === 'audit_logs' && /^(before_json|after_json)(\.[A-Za-z0-9_]+)+(\.\d+)?(\.[A-Za-z0-9_]+)*$/.test(item.fieldPath)) {
        const row = db.prepare('SELECT before_json AS beforeJson, after_json AS afterJson FROM audit_logs WHERE id = ?').get(item.entityId);
        const root = item.fieldPath.startsWith('before_json.') ? 'before_json' : 'after_json';
        const source = root === 'before_json' ? row?.beforeJson : row?.afterJson;
        const parsed = source ? JSON.parse(source) : null;
        originalText = readJsonPath(parsed, item.fieldPath.slice(root.length + 1));
      } else if (item.entity === 'document_posting_snapshots' && item.fieldPath.startsWith('snapshot_json.')) {
        const row = db.prepare('SELECT snapshot_json AS value FROM document_posting_snapshots WHERE id = ?').get(item.entityId);
        const parsed = row?.value ? JSON.parse(row.value) : null;
        originalText = readJsonPath(parsed, item.fieldPath.slice('snapshot_json.'.length));
      } else {
        throw ruleViolation('TEXT_CORRECTION_TARGET_INVALID', 'Trường văn bản không thuộc danh sách được hiệu chỉnh.');
      }
      if (typeof originalText !== 'string' || !SUSPECTED_TEXT_LOSS.test(originalText)) {
        throw ruleViolation('TEXT_CORRECTION_SOURCE_VALID', 'Nội dung gốc không có dấu hiệu bị thay ký tự hoặc đã được hiệu chỉnh.');
      }
      if (SUSPECTED_TEXT_LOSS.test(item.correctedText)) {
        throw ruleViolation('TEXT_CORRECTION_VALUE_INVALID', 'Nội dung hiệu chỉnh vẫn có dấu hiệu mất ký tự.');
      }
      if (update) update();
      const correctionId = Number(db.prepare(`
        INSERT INTO text_corrections (entity,entity_id,field_path,original_text,corrected_text,reason,created_by)
        VALUES (?,?,?,?,?,?,?)
      `).run(item.entity, item.entityId, item.fieldPath, originalText, item.correctedText, reason, actor.id).lastInsertRowid);
      writeAudit({
        userId: actor.id,
        action: 'TEXT_ENCODING_CORRECTION',
        entity: item.entity,
        entityId: item.entityId,
        before: { fieldPath: item.fieldPath, text: originalText },
        after: { fieldPath: item.fieldPath, text: item.correctedText, correctionId, reason },
        ip,
      });
      return { correctionId, entity: item.entity, entityId: item.entityId, fieldPath: item.fieldPath, text: item.correctedText };
    });
    return results;
  });
}

// ---------- Thông tin doanh nghiệp ----------

export function updateCompany(input, actor, ip) {
  const before = repo.getCompany();
  repo.updateCompany(input, actor.id);
  const after = repo.getCompany();
  writeAudit({ userId: actor.id, action: 'COMPANY_UPDATE', entity: 'company_info', entityId: 1, before, after, ip });
  return after;
}
