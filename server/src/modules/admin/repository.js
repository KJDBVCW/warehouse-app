import { getDb } from '../../db/connection.js';
import { applyJsonTextCorrections, getTextCorrections } from '../../core/textCorrections.js';
import { normalizeUsername, usernameWithoutAccents } from '../../core/username.js';

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

// ---------- Người dùng ----------

function rolesByUser(ids) {
  if (!ids.length) return new Map();
  const rows = getDb()
    .prepare(
      `SELECT ur.user_id, r.id, r.code, r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id
       WHERE ur.user_id IN (${ids.map(() => '?').join(',')}) ORDER BY r.id`,
    )
    .all(...ids);
  const map = new Map(ids.map((id) => [id, []]));
  for (const r of rows) map.get(r.user_id).push({ id: r.id, code: r.code, name: r.name });
  return map;
}

function mapUser(row, roles) {
  return {
    id: row.id,
    username: row.username_display ?? row.username,
    fullName: row.full_name,
    status: row.status,
    roles,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listUsers({ q, status, roleCode }, { limit, offset }) {
  const where = [];
  const params = [];
  if (q) {
    where.push('(u.username LIKE ? OR u.username LIKE ? OR u.full_name LIKE ?)');
    params.push(`%${normalizeUsername(q)}%`, `%${normalizeUsername(usernameWithoutAccents(q))}%`, `%${q}%`);
  }
  if (status) {
    where.push('u.status = ?');
    params.push(status);
  }
  if (roleCode) {
    where.push('EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.code = ?)');
    params.push(roleCode);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const db = getDb();
  const total = db.prepare(`SELECT COUNT(*) FROM users u ${w}`).pluck().get(...params);
  const rows = db.prepare(`SELECT * FROM users u ${w} ORDER BY u.username LIMIT ? OFFSET ?`).all(...params, limit, offset);
  const roles = rolesByUser(rows.map((r) => r.id));
  return { rows: rows.map((r) => mapUser(r, roles.get(r.id))), total };
}

export function getUser(id) {
  const row = getDb().prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!row) return null;
  return mapUser(row, rolesByUser([id]).get(id));
}

export function usernameExists(username, exceptId = 0) {
  const db = getDb();
  const key = normalizeUsername(username);
  if (db.prepare('SELECT 1 FROM users WHERE username = ? AND id <> ?').get(key, exceptId)) return true;
  const legacyNames = db.prepare("SELECT username FROM users WHERE id <> ? AND username GLOB '*[^ -~]*'").pluck().all(exceptId);
  return legacyNames.some((legacy) => normalizeUsername(usernameWithoutAccents(legacy)) === key);
}

export function insertUser({ username, fullName, passwordHash, status }, actorId) {
  return Number(
    getDb()
      .prepare('INSERT INTO users (username, username_display, full_name, password_hash, status, created_by) VALUES (?, ?, ?, ?, ?, ?)')
      .run(normalizeUsername(username), username, fullName, passwordHash, status, actorId).lastInsertRowid,
  );
}

export function updateUser(id, { username, fullName, status }, actorId) {
  getDb()
    .prepare(`UPDATE users SET username = COALESCE(?, username), username_display = COALESCE(?, username_display),
      full_name = ?, status = ?, updated_at = ${NOW}, updated_by = ? WHERE id = ?`)
    .run(username == null ? null : normalizeUsername(username), username ?? null, fullName, status, actorId, id);
}

export function setUserPassword(id, passwordHash, actorId) {
  getDb()
    .prepare(`UPDATE users SET password_hash = ?, failed_login_attempts = 0, locked_until = NULL, updated_at = ${NOW}, updated_by = ? WHERE id = ?`)
    .run(passwordHash, actorId, id);
}

export function setUserRoles(userId, roleCodes) {
  const db = getDb();
  db.prepare('DELETE FROM user_roles WHERE user_id = ?').run(userId);
  const insert = db.prepare('INSERT INTO user_roles (user_id, role_id) SELECT ?, id FROM roles WHERE code = ?');
  for (const code of roleCodes) insert.run(userId, code);
}

/** Số admin đang hoạt động, không tính user `exceptUserId`. */
export function countActiveAdmins(exceptUserId = 0) {
  return getDb()
    .prepare(
      `SELECT COUNT(DISTINCT u.id) FROM users u
       JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
       WHERE r.code = 'ADMIN' AND u.status = 'active' AND u.id <> ?`,
    )
    .pluck()
    .get(exceptUserId);
}

// ---------- Vai trò và quyền ----------

export function listRoles() {
  return getDb()
    .prepare(
      `SELECT r.id, r.code, r.name, r.description,
        (SELECT COUNT(*) FROM user_roles ur JOIN users u ON u.id = ur.user_id
          WHERE ur.role_id = r.id AND u.status = 'active') AS user_count,
        (SELECT COUNT(*) FROM role_permissions rp WHERE rp.role_id = r.id) AS permission_count
       FROM roles r ORDER BY r.id`,
    )
    .all()
    .map((r) => ({ id: r.id, code: r.code, name: r.name, description: r.description, userCount: r.user_count, permissionCount: r.permission_count }));
}

export function getRole(id) {
  return getDb().prepare('SELECT id, code, name, description FROM roles WHERE id = ?').get(id) ?? null;
}

export function updateRoleDetails(id, { name, description }) {
  getDb().prepare('UPDATE roles SET name = ?, description = ? WHERE id = ?').run(name, description, id);
}

export function getRolePermissions(roleId) {
  return getDb()
    .prepare('SELECT function_code AS functionCode, action FROM role_permissions WHERE role_id = ? ORDER BY 1, 2')
    .all(roleId);
}

export function replaceRolePermissions(roleId, permissions) {
  const db = getDb();
  db.prepare('DELETE FROM role_permissions WHERE role_id = ?').run(roleId);
  const insert = db.prepare('INSERT OR IGNORE INTO role_permissions (role_id, function_code, action) VALUES (?, ?, ?)');
  for (const p of permissions) insert.run(roleId, p.functionCode, p.action);
}

// ---------- Cấu hình duyệt ----------

export function listApprovalConfigs() {
  return getDb()
    .prepare(
      `SELECT ac.doc_type AS docType, ac.level, ac.role_id AS roleId, r.name AS roleName,
              ac.updated_at AS updatedAt
       FROM approval_configs ac LEFT JOIN roles r ON r.id = ac.role_id`,
    )
    .all();
}

export function setApprovalConfig(docType, level, roleId, actorId) {
  getDb()
    .prepare(
      `INSERT INTO approval_configs (doc_type, level, role_id, updated_at, updated_by) VALUES (?, ?, ?, ${NOW}, ?)
       ON CONFLICT (doc_type, level) DO UPDATE SET role_id = excluded.role_id,
         updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    )
    .run(docType, level, roleId, actorId);
}

export function listApprovalModes() {
  return new Map(getDb().prepare('SELECT doc_type, mode FROM approval_modes').all().map((row) => [row.doc_type, row.mode]));
}

export function setApprovalMode(docType, mode) {
  getDb().prepare(`INSERT INTO approval_modes (doc_type, mode) VALUES (?, ?)
    ON CONFLICT (doc_type) DO UPDATE SET mode = excluded.mode`).run(docType, mode);
}

// ---------- Nhật ký ----------

export function listAuditLogs({ userId, action, entity, from, to }, { limit, offset }) {
  const where = [];
  const params = [];
  if (userId) {
    where.push('a.user_id = ?');
    params.push(userId);
  }
  if (action) {
    where.push('a.action = ?');
    params.push(action);
  }
  if (entity) {
    where.push('a.entity = ?');
    params.push(entity);
  }
  // Ngày lọc theo giờ Việt Nam (UTC+7)
  if (from) {
    where.push("a.occurred_at >= strftime('%Y-%m-%dT%H:%M:%fZ', ?, '-7 hours')");
    params.push(from);
  }
  if (to) {
    where.push("a.occurred_at < strftime('%Y-%m-%dT%H:%M:%fZ', ?, '+1 day', '-7 hours')");
    params.push(to);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const db = getDb();
  const total = db.prepare(`SELECT COUNT(*) FROM audit_logs a ${w}`).pluck().get(...params);
  const rows = db
    .prepare(
      `SELECT a.id, a.occurred_at AS occurredAt, a.user_id AS userId, COALESCE(u.username_display, u.username) AS username, u.full_name AS fullName,
              a.action, a.entity, a.entity_id AS entityId, a.before_json AS beforeJson,
              a.after_json AS afterJson, a.ip
       FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id ${w}
       ORDER BY a.id DESC LIMIT ? OFFSET ?`,
    )
    .all(...params, limit, offset)
    .map((row) => {
      const corrections = getTextCorrections('audit_logs', row.id);
      const before = row.beforeJson ? JSON.parse(row.beforeJson) : null;
      const after = row.afterJson ? JSON.parse(row.afterJson) : null;
      return {
        ...row,
        beforeJson: before ? JSON.stringify(applyJsonTextCorrections(before, corrections, 'before_json')) : row.beforeJson,
        afterJson: after ? JSON.stringify(applyJsonTextCorrections(after, corrections, 'after_json')) : row.afterJson,
      };
    });
  return { rows, total };
}

export function listAuditActions() {
  return getDb().prepare('SELECT DISTINCT action FROM audit_logs ORDER BY action').pluck().all();
}

// ---------- Thông tin doanh nghiệp ----------

export function getCompany() {
  const r = getDb()
    .prepare('SELECT name, address, tax_code, site_length_cm, site_width_cm, updated_at FROM company_info WHERE id = 1')
    .get();
  return {
    name: r.name,
    address: r.address,
    taxCode: r.tax_code,
    siteLengthCm: r.site_length_cm ?? null,
    siteWidthCm: r.site_width_cm ?? null,
    updatedAt: r.updated_at,
  };
}

export function updateCompany({ name, address, taxCode, siteLengthCm, siteWidthCm }, actorId) {
  const cur = getDb().prepare('SELECT site_length_cm, site_width_cm FROM company_info WHERE id = 1').get();
  const nextLen = siteLengthCm !== undefined ? siteLengthCm : cur?.site_length_cm ?? null;
  const nextWid = siteWidthCm !== undefined ? siteWidthCm : cur?.site_width_cm ?? null;
  getDb()
    .prepare(
      `UPDATE company_info
       SET name = ?, address = ?, tax_code = ?, site_length_cm = ?, site_width_cm = ?, updated_at = ${NOW}, updated_by = ?
       WHERE id = 1`,
    )
    .run(name, address, taxCode, nextLen, nextWid, actorId);
}
