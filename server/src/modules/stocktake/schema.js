import { z } from 'zod';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const optDate = z
  .union([z.string().regex(DATE_RE, 'Định dạng ngày YYYY-MM-DD.'), z.literal(''), z.null()])
  .optional()
  .transform((v) => (v ? v : null));
const optId = z.coerce.number().int().positive().nullable().optional().transform((v) => v ?? null);

export const SCOPE_TYPES = {
  warehouse: 'Toàn kho',
  item_group: 'Theo nhóm hàng',
  zone: 'Theo khu',
  bin: 'Theo ô',
};

export const createStocktakeSchema = z
  .object({
    docDate: z.string().regex(DATE_RE, 'Ngày chứng từ phải theo dạng YYYY-MM-DD.'),
    postingDate: optDate, // thời điểm chốt kiểm kê
    warehouseId: z.coerce.number().int().positive('Chọn kho kiểm kê.'),
    scopeType: z.enum(['warehouse', 'item_group', 'zone', 'bin'], { message: 'Phạm vi kiểm kê không hợp lệ.' }),
    scopeId: optId,
    twoRounds: z.boolean().optional(),
    note: z.string().trim().min(1, 'Bắt buộc nhập diễn giải phiếu kiểm kê.').max(500),
  })
  .superRefine((val, ctx) => {
    if (val.scopeType !== 'warehouse' && !val.scopeId) {
      ctx.addIssue({ code: 'custom', path: ['scopeId'], message: 'Bắt buộc chọn đối tượng phạm vi kiểm kê.' });
    }
  });

export const updateStocktakeSchema = createStocktakeSchema.and(
  z.object({
    version: z.coerce.number().int().positive('Thiếu số phiên bản phiếu kiểm kê.'),
  }),
);

export const updateCountsSchema = z.object({
  version: z.coerce.number().int().positive('Thiếu số phiên bản phiếu kiểm kê.'),
  lines: z
    .array(
      z.object({
        lineId: optId,
        binId: z.coerce.number().int().positive('Bắt buộc chọn ô.'),
        itemId: z.coerce.number().int().positive('Bắt buộc chọn mặt hàng.'),
        lotId: optId,
        countedQty: z.coerce.number().min(0, 'Số lượng thực tế không được âm.').optional(),
        countedPacks: z.coerce.number().min(0, 'Số kiện thực tế không được âm.').nullable().optional(),
        countedRemainderQty: z.coerce.number().min(0, 'Số lẻ không được âm.').nullable().optional(),
        reason: z.string().trim().max(300).optional().default(''),
        resolution: z.string().trim().max(300).optional().default(''),
      })
      .refine((v) => v.countedQty !== undefined || v.countedPacks != null, {
        path: ['countedQty'],
        message: 'Nhập số lượng thực tế hoặc số kiện thực tế.',
      }),
    )
    .min(1, 'Cần nhập ít nhất một dòng số đếm.'),
});

export const stocktakeActionSchema = z.object({
  version: z.coerce.number().int().positive('Thiếu số phiên bản phiếu kiểm kê.'),
  comment: z.string().trim().max(500).optional().default(''),
});

export const listStocktakesQuery = z.object({
  warehouseId: z.coerce.number().int().positive().optional(),
  status: z.enum(['draft', 'counting', 'pending_l1', 'pending_l2', 'posted', 'cancelled']).optional(),
  createdBy: z.coerce.number().int().positive().optional(),
  sortBy: z.enum(['postingDate', 'docDate', 'docNo', 'status', 'createdAt']).optional(),
  sortDir: z.enum(['asc', 'desc']).optional(),
  from: z.string().regex(DATE_RE).optional(),
  to: z.string().regex(DATE_RE).optional(),
  q: z.string().trim().optional(),
});
