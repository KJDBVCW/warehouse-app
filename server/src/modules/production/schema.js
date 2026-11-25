import { z } from 'zod';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const optDate = z
  .union([z.string().regex(DATE_RE, 'Định dạng ngày YYYY-MM-DD.'), z.literal(''), z.null()])
  .optional()
  .transform((v) => (v ? v : null));
const optId = z.coerce.number().int().positive().nullable().optional().transform((v) => v ?? null);

export const createProductionOrderSchema = z.object({
  docDate: z.string().regex(DATE_RE, 'Ngày chứng từ phải theo dạng YYYY-MM-DD.'),
  postingDate: optDate,
  itemId: z.coerce.number().int().positive('Chọn thành phẩm cần sản xuất.'),
  bomId: optId,
  plannedQty: z.coerce.number().positive('Số lượng kế hoạch phải lớn hơn 0.'),
  materialWarehouseId: z.coerce.number().int().positive('Chọn kho nguyên vật liệu.'),
  finishedWarehouseId: z.coerce.number().int().positive('Chọn kho thành phẩm.'),
  note: z.string().trim().min(1, 'Bắt buộc nhập diễn giải lệnh sản xuất.').max(500),
});

export const updateProductionOrderSchema = createProductionOrderSchema.extend({
  version: z.coerce.number().int().positive('Thiếu số phiên bản lệnh sản xuất.'),
});

export const orderActionSchema = z.object({
  version: z.coerce.number().int().positive('Thiếu số phiên bản lệnh sản xuất.'),
  comment: z.string().trim().max(500).optional().default(''),
});

export const listProductionOrdersQuery = z.object({
  status: z.enum(['draft', 'pending_l1', 'pending_l2', 'approved', 'closed', 'cancelled']).optional(),
  itemId: z.coerce.number().int().positive().optional(),
  warehouseId: z.coerce.number().int().positive().optional(),
  createdBy: z.coerce.number().int().positive().optional(),
  sortBy: z.enum(['postingDate', 'docDate', 'docNo', 'plannedQty', 'status', 'createdAt']).optional(),
  sortDir: z.enum(['asc', 'desc']).optional(),
  from: z.string().regex(DATE_RE).optional(),
  to: z.string().regex(DATE_RE).optional(),
  q: z.string().trim().optional(),
});
