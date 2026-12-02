import { z } from 'zod';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày phải đúng định dạng YYYY-MM-DD.');
const optId = z.coerce.number().int().positive().optional();
const optBool = z
  .enum(['true', 'false'])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === 'true'));

export const SHIFTS = ['morning', 'afternoon', 'night'];
export const SEVERITIES = ['minor', 'major', 'unusable'];
export const TRIP_STATUSES = ['planned', 'loading', 'in_transit', 'delivered', 'issue', 'cancelled'];
export const TRIP_DOC_STATUSES = ['pending', 'delivered', 'partial', 'returned', 'issue'];

// 1. Kiểm tra nhiệt độ / độ ẩm theo khu
export const createEnvCheckSchema = z
  .object({
    warehouseId: z.coerce.number().int().positive('Chọn kho.'),
    zoneId: z.coerce.number().int().positive('Chọn khu.'),
    checkDate: isoDate,
    shift: z.enum(SHIFTS).optional().default('morning'),
    temperature: z.coerce.number().min(-50).max(100).nullable().optional(),
    humidity: z.coerce.number().min(0).max(100).nullable().optional(),
    note: z.string().trim().max(500).optional().default(''),
  })
  .refine((v) => v.temperature != null || v.humidity != null, {
    path: ['temperature'],
    message: 'Nhập ít nhất Nhiệt độ (°C) hoặc Độ ẩm (%).',
  });

export const listEnvChecksQuery = z.object({
  warehouseId: optId,
  zoneId: optId,
  from: isoDate.optional(),
  to: isoDate.optional(),
  outOfRangeOnly: optBool,
});

// 2. Checklist an toàn kho & PCCC
export const createSafetyCheckSchema = z
  .object({
    warehouseId: z.coerce.number().int().positive('Chọn kho.'),
    checkDate: isoDate,
    shift: z.enum(SHIFTS).optional().default('morning'),
    aisleClear: z.boolean().default(true),
    fireSafetyOk: z.boolean().default(true),
    stackingOk: z.boolean().default(true),
    housekeepingOk: z.boolean().default(true),
    findings: z.string().trim().max(1000).optional().default(''),
    actionPlan: z.string().trim().max(1000).optional().default(''),
    actionOwner: z.string().trim().max(160).optional().default(''),
    actionDueDate: isoDate.nullable().optional(),
  })
  .refine(
    (v) => (v.aisleClear && v.fireSafetyOk && v.stackingOk && v.housekeepingOk) || v.findings.length > 0,
    {
      path: ['findings'],
      message: 'Khi có tiêu chí không đạt an toàn/PCCC, bắt buộc mô tả vấn đề phát hiện.',
    },
  );

export const updateSafetyActionSchema = z.object({
  status: z.enum(['in_progress', 'closed']),
  closureNote: z.string().trim().max(1000).optional().default(''),
}).refine((v) => v.status !== 'closed' || v.closureNote.length > 0, {
  path: ['closureNote'], message: 'Nhập kết quả xử lý trước khi đóng hành động khắc phục.',
});

export const listSafetyChecksQuery = z.object({
  warehouseId: optId,
  from: isoDate.optional(),
  to: isoDate.optional(),
  overallStatus: z.enum(['pass', 'fail']).optional(),
});

// 3. Ghi nhận hàng hư hỏng / hàng lỗi
export const createDamageReportSchema = z.object({
  warehouseId: z.coerce.number().int().positive('Chọn kho.'),
  binId: optId.nullable(),
  itemId: z.coerce.number().int().positive('Chọn mặt hàng.'),
  lotId: optId.nullable(),
  damagedQty: z.coerce.number().positive('Số lượng hư hỏng phải lớn hơn 0.'),
  severity: z.enum(SEVERITIES).optional().default('minor'),
  defectType: z.string().trim().min(1, 'Nhập loại lỗi / tình trạng hư hỏng.').max(200),
  note: z.string().trim().max(1000).optional().default(''),
  quarantineLot: z.boolean().optional().default(false),
});

export const resolveDamageReportSchema = z.object({
  resolutionNote: z.string().trim().min(1, 'Nhập phương án xử lý đã thực hiện.').max(1000),
  linkedTransferDocId: optId.nullable(),
});

export const cancelWithReasonSchema = z.object({
  reason: z.string().trim().min(1, 'Bắt buộc nhập lý do hủy.').max(500),
});

export const listDamageReportsQuery = z.object({
  warehouseId: optId,
  status: z.enum(['open', 'in_progress', 'resolved', 'cancelled']).optional(),
  severity: z.enum(SEVERITIES).optional(),
});

// 4. Bàn giao ca kho vận
export const createHandoverSchema = z.object({
  warehouseId: z.coerce.number().int().positive('Chọn kho.'),
  handoverDate: isoDate,
  fromShift: z.enum(SHIFTS),
  toShift: z.enum(SHIFTS),
  toUserId: optId.nullable(),
  notes: z.string().trim().max(1500).optional().default(''),
  instructions: z.string().trim().max(1500).optional().default(''),
});

export const confirmHandoverSchema = z.object({
  confirmNote: z.string().trim().max(1000).optional().default(''),
});

export const listHandoversQuery = z.object({
  warehouseId: optId,
  status: z.enum(['pending', 'confirmed', 'cancelled']).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});

// 5. Điều phối & Giao nhận hàng (Tuần 6)
export const createDeliveryTripSchema = z.object({
  warehouseId: z.coerce.number().int().positive('Chọn kho xuất hàng.'),
  plannedDate: isoDate,
  plannedTime: z.string().trim().max(40).optional().default(''),
  carrierName: z.string().trim().max(200).optional().default(''),
  driverName: z.string().trim().min(1, 'Nhập tên tài xế / người giao.').max(150),
  driverPhone: z.string().trim().max(40).optional().default(''),
  vehiclePlate: z.string().trim().max(40).optional().default(''),
  note: z.string().trim().max(1000).optional().default(''),
  inventoryDocIds: z.array(z.coerce.number().int().positive()).min(1, 'Chọn ít nhất 1 phiếu xuất kho đã ghi sổ.'),
});

export const updateDeliveryTripStatusSchema = z
  .object({
    status: z.enum(['planned', 'loading', 'in_transit', 'delivered', 'issue']),
    issueNote: z.string().trim().max(1000).optional().default(''),
    issueResolution: z.string().trim().max(1000).optional().default(''),
    receipt: z.object({
      receivedBy: z.string().trim().min(1).max(160),
      reference: z.string().trim().min(1).max(250),
      documents: z.array(z.object({ documentId: z.number().int().positive(),
        receivedBy: z.string().trim().min(1).max(160), reference: z.string().trim().min(1).max(250) })).max(1000).optional(),
      lines: z.array(z.object({
        lineId: z.number().int().positive(),
        receivedQty: z.number().min(0).max(1000000000).refine((n) => Math.abs(n * 1000 - Math.round(n * 1000)) < 0.0001),
      })).min(1).max(10000),
    }).optional(),
    docs: z
      .array(
        z.object({
          inventoryDocId: z.coerce.number().int().positive(),
          deliveryStatus: z.enum(TRIP_DOC_STATUSES),
          deliveredNote: z.string().trim().max(500).optional().default(''),
        }),
      )
      .optional(),
  })
  .refine((v) => v.status !== 'issue' || v.issueNote.length > 0, {
    path: ['issueNote'],
    message: 'Khi chuyến giao hàng có phát sinh, bắt buộc mô tả sự cố.',
  });

export const listDeliveryTripsQuery = z.object({
  tripId: optId,
  warehouseId: optId,
  status: z.enum(TRIP_STATUSES).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});
