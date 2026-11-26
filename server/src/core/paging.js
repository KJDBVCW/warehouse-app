import { z } from 'zod';

const pagingSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
});

/** Đọc page, pageSize từ query (mặc định 20, tối đa 200). */
export function parsePaging(query) {
  const { page, pageSize } = pagingSchema.parse({ page: query.page, pageSize: query.pageSize });
  return { page, pageSize, limit: pageSize, offset: (page - 1) * pageSize };
}

export function pageResult(data, total, { page, pageSize }, extra = {}) {
  return { data, page, pageSize, total, ...extra };
}
