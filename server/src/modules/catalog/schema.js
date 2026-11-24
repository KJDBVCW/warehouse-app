import { z } from 'zod';

export const WAREHOUSE_TYPES = { raw: 'Nguyên vật liệu', finished: 'Thành phẩm', scrap: 'Phế liệu', goods: 'Hàng hóa' };
export const ZONE_TYPES = {
  receiving: 'Nhận hàng',
  storage: 'Lưu trữ',
  quarantine: 'Chờ kiểm tra',
  shipping: 'Xuất hàng',
  scrap: 'Phế liệu',
};
export const BIN_TYPES = { pallet: 'Pallet', shelf: 'Kệ', floor: 'Sàn' };
export const ITEM_TYPES = {
  raw: 'Nguyên vật liệu',
  finished: 'Thành phẩm',
  semi: 'Bán thành phẩm',
  tool: 'Công cụ dụng cụ',
  scrap: 'Phế liệu',
  goods: 'Hàng hóa',
};
export const LOT_STATUSES = { available: 'Khả dụng', quarantine: 'Chờ kiểm tra', expired: 'Hết hạn', locked: 'Khóa' };

const code = z
  .string()
  .trim()
  .min(1, 'Nhập mã.')
  .max(50, 'Tối đa 50 ký tự.')
  .regex(/^[A-Za-z0-9._\-/]+$/, 'Mã chỉ gồm chữ không dấu, số và . _ - /');
const name = z.string().trim().min(1, 'Nhập tên.').max(300);
const text = (max = 500) => z.string().trim().max(max).default('');
const id = z.number().int().positive();
const optId = id.nullable().optional().transform((v) => v ?? null);
const qty = z.number().min(0, 'Không được âm.').max(1e12);
const optQty = qty.nullable().optional().transform((v) => v ?? null);
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày dạng YYYY-MM-DD.')
  .nullable()
  .optional()
  .transform((v) => v ?? null);

export const listQuery = z.object({
  q: z.string().trim().optional(),
  status: z.enum(['active', 'inactive', 'locked']).optional(),
});

export const warehouseSchema = z.object({
  code,
  name,
  address: text(),
  type: z.enum(Object.keys(WAREHOUSE_TYPES)),
  keeperUserId: optId,
});

export const zoneSchema = z.object({
  warehouseId: id,
  code,
  name,
  type: z.enum(Object.keys(ZONE_TYPES)),
  itemGroupIds: z.array(id).max(200).default([]),
});

export const binSchema = z
  .object({
    zoneId: id,
    code,
    binType: z.enum(Object.keys(BIN_TYPES)).default('pallet'),
    capacity: z.number().positive('Sức chứa phải lớn hơn 0.').nullable().optional().transform((v) => v ?? null),
    capacityUnit: z.enum(['pallet', 'kg']).nullable().optional().transform((v) => v ?? null),
    allowMixedItems: z.boolean().default(false),
    allowMixedLots: z.boolean().default(true),
  })
  .refine((v) => (v.capacity === null) === (v.capacityUnit === null), {
    path: ['capacityUnit'],
    message: 'Nhập cả sức chứa và đơn vị sức chứa, hoặc để trống cả hai.',
  });

export const binStatusSchema = z.object({ status: z.enum(['active', 'locked']) });

export const itemGroupSchema = z.object({ code, name, parentId: optId });
export const unitSchema = z.object({ code, name });

export const partnerSchema = z
  .object({
    code,
    name,
    isCustomer: z.boolean().default(false),
    isSupplier: z.boolean().default(false),
    taxCode: text(50),
    address: text(),
    phone: text(50),
  })
  .refine((v) => v.isCustomer || v.isSupplier, { path: ['isCustomer'], message: 'Chọn ít nhất: khách hàng hoặc nhà cung cấp.' });

export const itemSchema = z
  .object({
    code,
    name,
    itemType: z.enum(Object.keys(ITEM_TYPES)),
    groupId: optId,
    baseUnitId: id,
    lotTracked: z.boolean().default(false),
    defaultWarehouseId: optId,
    minStock: optQty,
    maxStock: optQty,
    plannedCost: optQty,
    costingByWarehouse: z.boolean().default(true),
    spec: text(),
    color: text(100),
  })
  .refine((v) => v.minStock === null || v.maxStock === null || v.minStock <= v.maxStock, {
    path: ['maxStock'],
    message: 'Tồn tối đa phải lớn hơn hoặc bằng tồn tối thiểu.',
  });

export const itemUnitsSchema = z.object({
  units: z.array(z.object({ unitId: id, ratio: z.number().positive('Tỷ lệ phải lớn hơn 0.') })).max(20),
});

export const itemBinsSchema = z.object({
  bins: z.array(z.object({ binId: id, priority: z.number().int().min(1).max(99).default(1) })).max(50),
});

export const bomSchema = z.object({
  itemId: id,
  bomType: z.enum(['production', 'assembly']),
  baseQty: z.number().positive('Số lượng cơ sở phải lớn hơn 0.'),
  validFrom: date,
  validTo: date,
  isActive: z.boolean().default(true),
  note: text(),
  lines: z
    .array(z.object({ itemId: id, qty: z.number().positive('Số lượng phải lớn hơn 0.'), unitId: id }))
    .min(1, 'Định mức cần ít nhất một dòng.')
    .max(200),
});

export const lotStatusSchema = z.object({ status: z.enum(Object.keys(LOT_STATUSES)) });

export const userWarehousesSchema = z.object({ warehouseIds: z.array(id).max(500) });
