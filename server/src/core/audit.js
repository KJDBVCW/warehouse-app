import { getDb } from '../db/connection.js';

/**
 * Ghi một dòng nhật ký thao tác (BR18).
 * before/after là object, được lưu dạng JSON.
 */
export function writeAudit({ userId = null, action, entity = null, entityId = null, before, after, ip = null }) {
  getDb()
    .prepare(
      `INSERT INTO audit_logs (user_id, action, entity, entity_id, before_json, after_json, ip)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      userId,
      action,
      entity,
      entityId,
      before === undefined ? null : JSON.stringify(before),
      after === undefined ? null : JSON.stringify(after),
      ip,
    );
}
