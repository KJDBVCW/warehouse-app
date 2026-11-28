import { getDb } from '../../db/connection.js';
import { ruleViolation } from '../../core/errors/index.js';

export function assertNoDamageHold(lotId) {
  const hold = getDb()
    .prepare("SELECT 1 FROM warehouse_damage_reports WHERE lot_id = ? AND lot_quarantined = 1 AND status = 'open' LIMIT 1")
    .get(lotId);
  if (hold) throw ruleViolation('LOT_DAMAGE_HELD', 'Lô đang được giữ theo phiếu hàng hư hỏng chưa xử lý.');
}
