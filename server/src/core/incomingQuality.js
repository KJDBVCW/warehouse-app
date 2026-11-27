import { getDb } from '../db/connection.js';
import { ruleViolation } from './errors/index.js';

export function assertNewPurchaseLot(itemId, lotId, lotNo, field) {
  if (!lotId && !lotNo) return;
  const existing = getDb().prepare(`
    SELECT i.incoming_quality, q.lot_id AS inspected
    FROM lots l JOIN items i ON i.id = l.item_id
    LEFT JOIN incoming_quality_checks q ON q.lot_id = l.id
    WHERE l.item_id = ? AND (l.id = ? OR l.lot_no = ?)
  `).get(itemId, lotId ?? null, lotNo ?? null);
  if (existing?.incoming_quality || existing?.inspected) {
    throw ruleViolation('QC_NEW_LOT_REQUIRED', 'Nhập mua hàng kiểm tra chất lượng phải dùng mã lô nội bộ mới cho mỗi đợt nhận.', [
      { field, message: 'Nhập mã lô mới cho đợt nhận này.' },
    ]);
  }
}
