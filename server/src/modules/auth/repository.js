import { getDb } from '../../db/connection.js';

function rolesOf(userId) {
  return getDb()
    .prepare(
      `SELECT r.code, r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id
       WHERE ur.user_id = ? ORDER BY r.id`,
    )
    .all(userId);
}

function toUser(row) {
  if (!row) return null;
  return { id: row.id, username: row.username, fullName: row.full_name, status: row.status, roles: rolesOf(row.id) };
}

export function findUserForLogin(username) {
  return getDb().prepare('SELECT * FROM users WHERE username = ?').get(username) ?? null;
}

export function findActiveUserById(id) {
  return toUser(getDb().prepare("SELECT * FROM users WHERE id = ? AND status = 'active'").get(id));
}

export function getPasswordHash(id) {
  return getDb().prepare('SELECT password_hash FROM users WHERE id = ?').pluck().get(id);
}

export function updatePassword(id, hash) {
  getDb()
    .prepare("UPDATE users SET password_hash = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), updated_by = ? WHERE id = ?")
    .run(hash, id, id);
}

export { toUser };
