import { getDb } from '../db/connection.js';
import { forbidden } from './errors/index.js';
import { isAdmin } from './permissions/index.js';

/**
 * Quyền theo kho (BR17). Quản trị hệ thống thao tác được mọi kho.
 * Trả về null nghĩa là "mọi kho".
 */
export function allowedWarehouseIds(user) {
  if (isAdmin(user)) return null;
  return getDb().prepare('SELECT warehouse_id FROM user_warehouses WHERE user_id = ?').pluck().all(user.id);
}

export function canUseWarehouse(user, warehouseId) {
  const ids = allowedWarehouseIds(user);
  return ids === null || ids.includes(Number(warehouseId));
}

export function assertWarehouseAccess(user, warehouseId) {
  if (!canUseWarehouse(user, warehouseId)) throw forbidden('Bạn không được phân quyền trên kho này.');
}
