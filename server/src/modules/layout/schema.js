import { z } from 'zod';

const posInt = (label) =>
  z.coerce
    .number({ message: `${label} bắt buộc nhập số nguyên dương (cm).` })
    .int(`${label} phải là số nguyên.`)
    .positive(`${label} phải lớn hơn 0.`);

const coordInt = (label) =>
  z.coerce
    .number({ message: `${label} phải là số nguyên ≥ 0 (cm).` })
    .int(`${label} phải là số nguyên.`)
    .min(0, `${label} phải ≥ 0.`);

const optId = z.coerce.number().int().positive().optional();

export const floorPlanQuerySchema = z.object({
  itemId: optId,
  lotId: optId,
  expiredOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  wrongConditionOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

/**
 * A4 mới: Tự sinh sơ đồ → chỉ xem trước và xuất tệp Excel đúng mẫu Phần C (không ghi thẳng CSDL).
 * Thông số kệ, số tầng, số ngăn, kích thước ô, bề rộng lối đi BẮT BUỘC nhập (không mặc định).
 */
export const generateLayoutSchema = z.object({
  warehouseId: z.coerce.number().int().positive('Chọn kho.'),
  zoneId: z.coerce.number().int().positive('Chọn khu.'),
  warehouseLengthCm: posInt('Chiều dài kho (cm)').optional(),
  warehouseWidthCm: posInt('Chiều rộng kho (cm)').optional(),
  rackLengthCm: posInt('Chiều dài kệ (cm)'),
  rackDepthCm: posInt('Chiều sâu kệ (cm)'),
  rackHeightCm: posInt('Chiều cao kệ (cm)'),
  levels: z.coerce.number({ message: 'Nhập số tầng.' }).int().min(1, 'Số tầng tối thiểu 1.').max(30),
  baysPerLevel: z.coerce.number({ message: 'Nhập số ngăn mỗi tầng.' }).int().min(1, 'Số ngăn tối thiểu 1.').max(100),
  binWidthCm: posInt('Chiều rộng ô (cm)'),
  binDepthCm: posInt('Chiều sâu ô (cm)'),
  binHeightCm: posInt('Chiều cao ô (cm)'),
  aisleWidthCm: posInt('Bề rộng lối đi (cm)'),
  orientation: z.enum(['horizontal', 'vertical'], { message: 'Chọn hướng kệ (ngang hoặc dọc).' }),
  binType: z.enum(['pallet', 'shelf', 'floor']).optional().default('pallet'),
  capacity: z.coerce.number().positive().nullable().optional().transform((v) => v ?? null),
  capacityUnit: z.enum(['pallet', 'kg']).nullable().optional().transform((v) => v ?? null),
  allowMixedItems: z.boolean().optional().default(false),
  allowMixedLots: z.boolean().optional().default(true),
  pogItemIds: z.array(z.coerce.number().int().positive()).max(50).optional().default([]),
});

export const stocktakeSheetQuerySchema = z.object({
  warehouseId: optId,
  zoneId: optId,
  rackId: optId,
  stocktakeId: optId,
  includeBookQty: z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => v === 'true' || v === '1'),
  format: z.enum(['json', 'pdf', 'xlsx']).optional().default('json'),
});

/** G2: Cập nhật POG trực tiếp trên ô. */
export const updateBinPogSchema = z.object({
  items: z
    .array(
      z.object({
        itemId: z.coerce.number().int().positive(),
        priority: z.coerce.number().int().min(1).max(99).default(1),
        maxPacks: z.coerce.number().int().min(1).max(100000).nullable().optional().transform((v) => v ?? null),
        minPacks: z.coerce.number().int().min(0).max(100000).nullable().optional().transform((v) => v ?? null),
      }),
    )
    .max(30),
});

/** G5: Lọc / hủy việc bổ sung hàng. */
export const replenishmentQuerySchema = z.object({
  warehouseId: optId,
  zoneId: optId,
  status: z.enum(['open', 'completed', 'cancelled']).optional(),
});

export const cancelReplenishmentSchema = z.object({
  reason: z.string().trim().min(1, 'Bắt buộc nhập lý do hủy.').max(500),
});

/** G6: Báo cáo tuân thủ POG. */
export const pogComplianceQuerySchema = z.object({
  warehouseId: optId,
  format: z.enum(['json', 'xlsx', 'pdf']).optional().default('json'),
});
