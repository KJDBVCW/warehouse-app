import { z } from 'zod';
import { calendarDate } from '../../core/calendarDate.js';
import { STORAGE_CONDITION_CODES } from '../../core/storageConditions.js';
import { PACK_TYPE_CODES } from '../../core/pog.js';

export const WAREHOUSE_TYPES = {
  raw: 'Nguyên vật liệu',
  finished: 'Thành phẩm',
  goods: 'Hàng hóa',
  processing: 'Kho xử lý',
  recycling: 'Kho phế liệu tái chế',
  disposal: 'Kho hủy',
  new_items: 'Kho hàng mới',
  scrap: 'Kho hủy (cũ)',
};
export const ZONE_TYPES = {
  receiving: 'Nhận hàng',
  storage: 'Lưu trữ',
  quarantine: 'Cách ly (cũ)',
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
const posCm = z.number().int('Kích thước phải là số nguyên (cm).').positive('Kích thước phải > 0 cm.').max(100000);
const optPosCm = posCm.nullable().optional();
const coordCm = z.number().int('Tọa độ phải là số nguyên (cm).').min(0, 'Tọa độ phải ≥ 0 cm.').max(100000);
const optCoordCm = coordCm.nullable().optional();
const optTemp = z.number().min(-100).max(200).nullable().optional().transform((v) => v ?? null);
const optHumidity = z.number().min(0).max(100).nullable().optional().transform((v) => v ?? null);
const storageConditions = z.array(z.enum(STORAGE_CONDITION_CODES)).max(20).optional().default([]);
const hexColor = z.string().trim().max(30).optional().default('');
const date = calendarDate
  .nullable()
  .optional()
  .transform((v) => v ?? null);

const doorSchema = z.object({
  id: z.string().trim().min(1).max(40).optional(),
  type: z.enum(['in', 'out']),
  label: z.string().trim().max(80).default(''),
  wall: z.enum(['top', 'bottom', 'left', 'right']),
  offsetCm: coordCm,
  widthCm: posCm,
});

const aisleSchema = z.object({
  id: z.string().trim().min(1).max(40).optional(),
  code: z.string().trim().max(40).default(''),
  kind: z.enum(['main', 'sub']).default('main'),
  xCm: coordCm,
  yCm: coordCm,
  lengthCm: posCm,
  widthCm: posCm,
});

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
  lengthCm: optPosCm,
  widthCm: optPosCm,
  displayColor: hexColor,
  storageConditions,
  designTempMax: optTemp,
  designHumidityMax: optHumidity,
  doors: z.array(doorSchema).max(50).optional(),
  aisles: z.array(aisleSchema).max(200).optional(),
});

export const zoneSchema = z.object({
  warehouseId: id,
  code,
  name,
  type: z.enum(Object.keys(ZONE_TYPES)),
  itemGroupIds: z.array(id).max(200).default([]),
  xCm: optCoordCm,
  yCm: optCoordCm,
  lengthCm: optPosCm,
  widthCm: optPosCm,
  displayColor: hexColor,
  storageConditions,
  designTempMax: optTemp,
  designHumidityMax: optHumidity,
});

export const rackSchema = z.object({
  zoneId: id,
  code,
  xCm: coordCm,
  yCm: coordCm,
  lengthCm: posCm,
  depthCm: posCm,
  orientation: z.enum(['horizontal', 'vertical']).default('horizontal'),
  heightCm: posCm,
  levels: z.number().int().min(1).max(30),
  baysPerLevel: z.number().int().min(1).max(100),
});

export const rackUpdateSchema = z.object({
  zoneId: id,
  code,
  xCm: coordCm.optional(),
  yCm: coordCm.optional(),
  lengthCm: posCm.optional(),
  depthCm: posCm.optional(),
  orientation: z.enum(['horizontal', 'vertical']).optional(),
  heightCm: posCm.optional(),
  levels: z.number().int().min(1).max(30).optional(),
  baysPerLevel: z.number().int().min(1).max(100).optional(),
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
    rackId: id.nullable().optional(),
    levelNo: z.number().int().min(1).max(30).nullable().optional(),
    bayNo: z.number().int().min(1).max(100).nullable().optional(),
    xCm: optCoordCm,
    yCm: optCoordCm,
    widthCm: optPosCm,
    depthCm: optPosCm,
    heightCm: optPosCm,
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
    incomingQuality: z.boolean().optional(),
    defaultWarehouseId: optId,
    minStock: optQty,
    maxStock: optQty,
    plannedCost: optQty,
    costingByWarehouse: z.boolean().default(true),
    spec: text(),
    color: text(100),
    storageConditions,
    maxTemp: optTemp,
    maxHumidity: optHumidity,
    // G1: Quy cách đóng gói chính của mặt hàng
    packType: z.enum(PACK_TYPE_CODES).nullable().optional().transform((v) => v ?? null),
    packQty: z.number().positive('SL mỗi kiện phải > 0.').max(1e9).nullable().optional().transform((v) => v ?? null),
    packLengthCm: optPosCm,
    packWidthCm: optPosCm,
    packHeightCm: optPosCm,
    packWeightKg: z.number().positive('Trọng lượng kiện phải > 0.').max(1e6).nullable().optional().transform((v) => v ?? null),
    packMaxStack: z.number().int('Số lớp tối đa phải là số nguyên.').min(1, 'Tối thiểu 1 lớp.').max(100).nullable().optional().transform((v) => v ?? null),
    packOrientation: z.enum(['flat', 'upright']).nullable().optional().transform((v) => v ?? null),
    underdeliveryTolerancePct: z.number().min(0, 'Dung sai ≥ 0%.').max(100, 'Dung sai ≤ 100%.').nullable().optional().transform((v) => v ?? null),
    expiryWarningDays: z.number().int('Số ngày phải là số nguyên.').min(0).max(3650).nullable().optional().transform((v) => v ?? null),
  })
  .refine((v) => v.minStock === null || v.maxStock === null || v.minStock <= v.maxStock, {
    path: ['maxStock'],
    message: 'Tồn tối đa phải lớn hơn hoặc bằng tồn tối thiểu.',
  });

export const itemUnitsSchema = z.object({
  units: z.array(z.object({ unitId: id, ratio: z.number().positive('Tỷ lệ phải lớn hơn 0.') })).max(20),
});

export const itemBinsSchema = z.object({
  bins: z
    .array(
      z.object({
        binId: id,
        priority: z.number().int().min(1).max(99).default(1),
        maxPacks: z.number().int().min(1).max(100000).nullable().optional().transform((v) => v ?? null),
        minPacks: z.number().int().min(0).max(100000).nullable().optional().transform((v) => v ?? null),
      }),
    )
    .max(50),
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
