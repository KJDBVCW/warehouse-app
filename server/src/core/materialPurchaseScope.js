import { getDb } from '../db/connection.js';
import { ruleViolation } from './errors/index.js';

export function assertMaterialPurchaseWarehouse(orderId, warehouseId) {
  const target = getDb().prepare('SELECT warehouse_id FROM material_purchase_drafts WHERE order_id = ?').pluck().get(orderId);
  if (target != null && target !== warehouseId) {
    throw ruleViolation('MATERIAL_PURCHASE_WAREHOUSE', 'Đơn mua từ kế hoạch NVL phải nhập vào kho đã lập đề nghị.');
  }
}
