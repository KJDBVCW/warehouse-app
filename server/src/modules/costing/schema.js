import { z } from 'zod';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày không đúng định dạng YYYY-MM-DD.');

export const runCostingSchema = z
  .object({
    year: z.coerce.number().int().min(2000).max(2100).optional(),
    month: z.coerce.number().int().min(1).max(12).optional(),
    fromDate: isoDate.optional(),
    toDate: isoDate.optional(),
    scope: z.enum(['all', 'selected']).default('all'),
    itemIds: z.array(z.coerce.number().int().positive()).optional().default([]),
    byWarehouseMode: z.enum(['item_default', 'by_warehouse', 'company_wide']).optional().default('item_default'),
  })
  .superRefine((v, ctx) => {
    const hasMonth = v.year !== undefined && v.month !== undefined;
    const hasRange = v.fromDate !== undefined && v.toDate !== undefined;
    if (!hasMonth && !hasRange) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fromDate'],
        message: 'Phải chọn tháng hoặc khoảng Từ ngày – Đến ngày.',
      });
    }
    if (v.fromDate && v.toDate && v.fromDate > v.toDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['toDate'],
        message: 'Đến ngày phải lớn hơn hoặc bằng Từ ngày.',
      });
    }
    if (v.scope === 'selected' && (!v.itemIds || v.itemIds.length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['itemIds'],
        message: 'Phải chọn ít nhất một vật tư khi phạm vi là "Chọn vật tư".',
      });
    }
  });

export const listCostingRunsQuery = z.object({
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().positive().max(200).optional(),
});
