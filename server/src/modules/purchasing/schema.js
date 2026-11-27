import { z } from 'zod';
import { calendarDate } from '../../core/calendarDate.js';

const optDate = z
  .union([calendarDate, z.literal(''), z.null()])
  .optional()
  .transform((v) => (v ? v : null));

const lineSchema = z.object({
  itemId: z.coerce.number().int().positive('Chọn vật tư hàng hóa.'),
  unitId: z.coerce.number().int().positive('Chọn đơn vị tính.'),
  qty: z.coerce.number().positive('Số lượng đặt phải lớn hơn 0.'),
  unitPrice: z.coerce.number().min(0, 'Đơn giá không âm.'),
  taxRate: z.coerce.number().min(0, 'Thuế suất từ 0 đến 100%.').max(100, 'Thuế suất từ 0 đến 100%.').optional().default(0),
  note: z.string().trim().max(300).optional().default(''),
});

export const createPurchaseOrderSchema = z.object({
  docDate: calendarDate,
  postingDate: optDate,
  expectedDate: optDate,
  supplierId: z.coerce.number().int().positive('Chọn nhà cung cấp.'),
  note: z.string().trim().max(500).optional().default(''),
  lines: z.array(lineSchema).min(1, 'Đơn mua phải có ít nhất một dòng hàng.').max(500),
});

export const updatePurchaseOrderSchema = createPurchaseOrderSchema.extend({
  version: z.coerce.number().int().positive('Thiếu số phiên bản đơn mua hàng.'),
});

export const orderActionSchema = z.object({
  version: z.coerce.number().int().positive('Thiếu số phiên bản đơn mua hàng.'),
  comment: z.string().trim().max(500).optional().default(''),
});

export const listPurchaseOrdersQuery = z.object({
  status: z.enum(['draft', 'pending_l1', 'pending_l2', 'approved', 'cancelled']).optional(),
  receiptStatus: z.enum(['not_received', 'partial', 'received']).optional(),
  supplierId: z.coerce.number().int().positive().optional(),
  createdBy: z.coerce.number().int().positive().optional(),
  sortBy: z.enum(['postingDate', 'docDate', 'docNo', 'grandTotal', 'status', 'createdAt']).optional(),
  sortDir: z.enum(['asc', 'desc']).optional(),
  from: calendarDate.optional(),
  to: calendarDate.optional(),
  q: z.string().trim().optional(),
});
