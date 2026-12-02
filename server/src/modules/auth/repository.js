import { getDb } from '../../db/connection.js';
import { normalizeUsername, usernameWithoutAccents } from '../../core/username.js';

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

function rolesOf(userId) {
  return getDb()
    .prepare(
      `SELECT r.code, r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id
       WHERE ur.user_id = ? ORDER BY r.id`,
    )
    .all(userId);
}

function getCompanyName() {
  try {
    const row = getDb().prepare('SELECT name FROM company_info WHERE id = 1').get();
    return row?.name || 'Doanh nghiệp sản xuất nhựa';
  } catch {
    return 'Doanh nghiệp sản xuất nhựa';
  }
}

function toUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username_display ?? row.username,
    fullName: row.full_name,
    email: row.email ?? null,
    phone: row.phone ?? null,
    language: row.language || 'vi',
    lastLoginAt: row.last_login_at ?? null,
    passwordChangedAt: row.password_changed_at ?? null,
    sessionVersion: row.session_version ?? 1,
    companyName: getCompanyName(),
    status: row.status,
    roles: rolesOf(row.id),
  };
}

export function findUserForLogin(username) {
  const lookup = getDb().prepare('SELECT * FROM users WHERE username = ?');
  const key = normalizeUsername(username);
  const plainKey = normalizeUsername(usernameWithoutAccents(username));
  return lookup.get(key) ?? (plainKey !== key ? lookup.get(plainKey) : null) ?? null;
}

export function findActiveUserById(id) {
  return toUser(getDb().prepare("SELECT * FROM users WHERE id = ? AND status = 'active'").get(id));
}

export function getPasswordHash(id) {
  return getDb().prepare('SELECT password_hash FROM users WHERE id = ?').pluck().get(id);
}

export function updateLastLogin(id) {
  getDb()
    .prepare(`UPDATE users SET last_login_at = ${NOW}, failed_login_attempts = 0, locked_until = NULL WHERE id = ?`)
    .run(id);
}

export function recordFailedLogin(id, maxAttempts, lockoutMinutes) {
  const row = getDb().prepare('SELECT failed_login_attempts FROM users WHERE id = ?').get(id);
  const nextAttempts = (row?.failed_login_attempts ?? 0) + 1;
  if (nextAttempts >= maxAttempts) {
    const lockedUntil = new Date(Date.now() + lockoutMinutes * 60 * 1000).toISOString();
    getDb()
      .prepare('UPDATE users SET failed_login_attempts = ?, locked_until = ? WHERE id = ?')
      .run(nextAttempts, lockedUntil, id);
    return { attempts: nextAttempts, lockedUntil };
  }
  getDb().prepare('UPDATE users SET failed_login_attempts = ? WHERE id = ?').run(nextAttempts, id);
  return { attempts: nextAttempts, lockedUntil: null };
}

export function resetLoginFailures(id) {
  getDb().prepare('UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?').run(id);
}

export function updatePassword(id, hash) {
  getDb()
    .prepare(`UPDATE users SET password_hash = ?, password_changed_at = ${NOW}, updated_at = ${NOW}, updated_by = ? WHERE id = ?`)
    .run(hash, id, id);
}

export function updateProfile(id, { fullName, email, phone, language }) {
  getDb()
    .prepare(
      `UPDATE users
       SET full_name = COALESCE(?, full_name),
           email = ?,
           phone = ?,
           language = COALESCE(?, language),
           updated_at = ${NOW},
           updated_by = ?
       WHERE id = ?`,
    )
    .run(fullName ?? null, email ?? null, phone ?? null, language ?? null, id, id);
  return findActiveUserById(id);
}

export function bumpSessionVersion(id) {
  getDb()
    .prepare(`UPDATE users SET session_version = COALESCE(session_version, 1) + 1, updated_at = ${NOW}, updated_by = ? WHERE id = ?`)
    .run(id, id);
  return findActiveUserById(id);
}

export function listRecentSecurityLogs(userId, limit = 12) {
  return getDb()
    .prepare(
      `SELECT id, action, ip, occurred_at AS createdAt
       FROM audit_logs
       WHERE user_id = ? AND action IN ('LOGIN', 'LOGIN_FAILED', 'LOGOUT', 'CHANGE_PASSWORD', 'LOGOUT_ALL_SESSIONS', 'PROFILE_UPDATE')
       ORDER BY id DESC
       LIMIT ?`,
    )
    .all(userId, limit);
}

export { toUser };
