import { getDb } from '../../db/connection.js';
import { FUNCTIONS } from './catalog.js';

export const ADMIN_ROLE = 'ADMIN';

export function isAdmin(user) {
  return user?.roles?.some((r) => r.code === ADMIN_ROLE) ?? false;
}

/**
 * Danh sách quyền của người dùng dạng "MÃ:hành_động".
 * Vai trò ADMIN có toàn quyền (P4: chỉ Quản trị hệ thống có sẵn quyền).
 */
export function getUserPermissions(user) {
  if (isAdmin(user)) {
    return FUNCTIONS.flatMap((f) => f.actions.map((a) => `${f.code}:${a}`));
  }
  return getDb()
    .prepare(
      `SELECT DISTINCT rp.function_code || ':' || rp.action
       FROM role_permissions rp JOIN user_roles ur ON ur.role_id = rp.role_id
       WHERE ur.user_id = ?
       ORDER BY 1`,
    )
    .pluck()
    .all(user.id);
}

export function hasPermission(user, functionCode, action) {
  if (!user) return false;
  if (isAdmin(user)) return true;
  return !!getDb()
    .prepare(
      `SELECT 1 FROM role_permissions rp JOIN user_roles ur ON ur.role_id = rp.role_id
       WHERE ur.user_id = ? AND rp.function_code = ? AND rp.action = ? LIMIT 1`,
    )
    .get(user.id, functionCode, action);
}
