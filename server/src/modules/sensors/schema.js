import { z } from 'zod';

const code = z
  .string()
  .trim()
  .min(1, 'Nhập mã thiết bị.')
  .max(50)
  .regex(/^[A-Za-z0-9._\-/]+$/, 'Mã chỉ gồm chữ không dấu, số và . _ - /');

const isoDateTime = z
  .string()
  .trim()
  .refine((v) => !Number.isNaN(Date.parse(v)), 'Thời điểm đo không hợp lệ (dùng ISO 8601).');

export const createDeviceSchema = z
  .object({
    code,
    name: z.string().trim().min(1, 'Nhập tên thiết bị.').max(200),
    warehouseId: z.coerce.number().int().positive('Chọn kho.'),
    zoneId: z.coerce.number().int().positive('Chọn khu.'),
    intervalMinutes: z.coerce.number().int().min(1, 'Chu kỳ gửi ≥ 1 phút.').max(1440, 'Chu kỳ tối đa 1440 phút.'),
    tempMin: z.coerce.number().min(-100).max(200).optional().default(-40),
    tempMax: z.coerce.number().min(-100).max(200).optional().default(85),
    humidityMin: z.coerce.number().min(0).max(100).optional().default(0),
    humidityMax: z.coerce.number().min(0).max(100).optional().default(100),
  })
  .refine((v) => v.tempMin < v.tempMax, { path: ['tempMax'], message: 'Ngưỡng nhiệt độ trên phải lớn hơn ngưỡng dưới.' })
  .refine((v) => v.humidityMin < v.humidityMax, { path: ['humidityMax'], message: 'Ngưỡng độ ẩm trên phải lớn hơn ngưỡng dưới.' });

export const updateDeviceSchema = z
  .object({
    name: z.string().trim().min(1, 'Nhập tên thiết bị.').max(200),
    zoneId: z.coerce.number().int().positive('Chọn khu.'),
    intervalMinutes: z.coerce.number().int().min(1).max(1440),
    tempMin: z.coerce.number().min(-100).max(200),
    tempMax: z.coerce.number().min(-100).max(200),
    humidityMin: z.coerce.number().min(0).max(100),
    humidityMax: z.coerce.number().min(0).max(100),
    status: z.enum(['active', 'inactive']).optional().default('active'),
  })
  .refine((v) => v.tempMin < v.tempMax, { path: ['tempMax'], message: 'Ngưỡng nhiệt độ trên phải lớn hơn ngưỡng dưới.' })
  .refine((v) => v.humidityMin < v.humidityMax, { path: ['humidityMax'], message: 'Ngưỡng độ ẩm trên phải lớn hơn ngưỡng dưới.' });

export const ingestReadingSchema = z.object({
  measuredAt: isoDateTime,
  temperature: z.coerce.number().min(-500).max(1000),
  humidity: z.coerce.number().min(-500).max(1000),
});

export const manualReadingSchema = z.object({
  warehouseId: z.coerce.number().int().positive('Chọn kho.'),
  zoneId: z.coerce.number().int().positive('Chọn khu.'),
  measuredAt: isoDateTime,
  temperature: z.coerce.number().min(-100).max(200),
  humidity: z.coerce.number().min(0).max(100),
  note: z.string().trim().max(500).optional().default(''),
  adjustsReadingId: z.coerce.number().int().positive().nullable().optional().transform((v) => v ?? null),
  adjustReason: z.string().trim().max(500).optional().default(''),
});
