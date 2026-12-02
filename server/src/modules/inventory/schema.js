import { z } from 'zod';
import { calendarDate } from '../../core/calendarDate.js';

const optDate = z
  .union([calendarDate, z.literal(''), z.null()])
  .optional()
  .transform((v) => (v ? v : null));
const optId = z.coerce.number().int().positive().nullable().optional().transform((v) => v ?? null);
const optNonNegNum = z
  .union([z.coerce.number().min(0, 'Giá trị không âm.'), z.null(), z.literal('')])
  .optional()
  .transform((v) => (v === null || v === '' || v === undefined ? undefined : v));

/** Các loại phiếu kho hỗ trợ từ GĐ4. */
export const GD4_DOC_TYPES = ['NK', 'XK', 'CK', 'LR', 'DK'];
export const GD3_DOC_TYPES = GD4_DOC_TYPES;

export const VALID_SOURCE_TYPES = ['LSX', 'CK', 'KK', 'TRANSFER_DISCREPANCY', 'DMH', 'DBH', 'NK', 'XK'];

export const DOC_TYPE_META = {
  NK: { fn: 'INV_RECEIPT', approvalDocType: 'INV_RECEIPT', prefix: 'NK', name: 'Phiếu nhập kho' },
  XK: { fn: 'INV_ISSUE', approvalDocType: 'INV_ISSUE', prefix: 'XK', name: 'Phiếu xuất kho' },
  CK: { fn: 'INV_TRANSFER', approvalDocType: 'INV_TRANSFER', prefix: 'CK', name: 'Phiếu chuyển kho' },
  LR: { fn: 'INV_ASSEMBLY', approvalDocType: 'INV_ASSEMBLY', prefix: 'LR', name: 'Phiếu lắp ráp / tháo dỡ' },
  DK: { fn: 'OPENING_BALANCE', approvalDocType: 'OPENING_BALANCE', prefix: 'DK', name: 'Số dư đầu kỳ' },
};

export const NK_REASONS = {
  purchase: 'Mua hàng',
  production_finished: 'Thành phẩm sản xuất',
  production_scrap: 'Phế liệu sản xuất',
  sales_return: 'Hàng bán bị trả lại',
  material_return: 'NVL thừa trả về',
  stocktake_surplus: 'Thừa kiểm kê',
  other: 'Nhập khác',
};

export const XK_REASONS = {
  sales: 'Bán hàng',
  production_material: 'Xuất NVL cho sản xuất',
  supplier_return: 'Trả hàng nhà cung cấp',
  disposal: 'Xuất hủy / thanh lý',
  stocktake_shortage: 'Thiếu kiểm kê',
  transfer_loss: 'Hao hụt chuyển kho',
  other: 'Xuất khác',
};

export const CK_REASONS = {
  transfer: 'Chuyển giữa hai kho',
  relocate: 'Chuyển vị trí trong kho',
};

export const LR_REASONS = {
  assembly: 'Lắp ráp thành bộ',
  disassembly: 'Tháo dỡ bộ',
};

export const DK_REASONS = {
  opening: 'Tồn đầu kỳ',
};

export const REASONS_BY_TYPE = {
  NK: NK_REASONS,
  XK: XK_REASONS,
  CK: CK_REASONS,
  LR: LR_REASONS,
  DK: DK_REASONS,
};

/** Các lý do do hệ thống tự sinh (kiểm kê, xử lý biên bản chênh lệch) — người dùng không được chọn khi lập tay. */
export const SYSTEM_ONLY_REASONS = new Set(['stocktake_surplus', 'stocktake_shortage', 'transfer_loss']);

const newLotSchema = z.object({
  lotNo: z.string().trim().min(1, 'Số lô không được trống.').max(80),
  mfgDate: optDate,
  expDate: optDate,
  status: z.enum(['available', 'quarantine', 'locked']).optional().default('available'),
});

const lineSchema = z.object({
  itemId: z.coerce.number().int().positive('Chọn vật tư hàng hóa.'),
  lineRole: z.enum(['component', 'finished']).nullable().optional().transform((v) => v ?? null),
  unitId: z.coerce.number().int().positive('Chọn đơn vị tính.'),
  qty: z.coerce.number().positive('Số lượng phải lớn hơn 0.'),
  lotId: optId,
  newLot: newLotSchema.nullable().optional().transform((v) => v ?? null),
  binId: z.coerce.number().int().positive('Bắt buộc chọn ô (BR-V1).'),
  destBinId: optId,
  unitCost: optNonNegNum,
  amount: optNonNegNum,
  keepManualCost: z.boolean().optional().default(false),
  sourceLineId: optId,
  overBomReason: z.string().trim().max(300).optional().default(''),
  note: z.string().trim().max(300).optional().default(''),
});

// B8: Không nhận `docNo` từ client (Zod tự bỏ qua trường thừa); chỉ tự sinh số chứng từ.
// B5-a + GĐ4: `sourceType` chỉ nhận LSX / CK / KK / TRANSFER_DISCREPANCY; mọi giá trị khác hoặc `sourceId` không kèm `sourceType` đều báo 400.
export const createDocSchema = z
  .object({
    docType: z.enum(GD4_DOC_TYPES, { message: 'Loại chứng từ không hợp lệ (NK, XK, CK, LR, DK).' }),
    docDate: calendarDate,
    postingDate: optDate,
    reason: z.string().trim().min(1, 'Chọn lý do.'),
    warehouseId: z.coerce.number().int().positive('Chọn kho.'),
    destWarehouseId: optId,
    partnerId: optId,
    contactPartnerId: optId,
    contactName: z.string().trim().max(200).optional().default(''),
    attachedDocCount: z.coerce.number().int('Số chứng từ kèm theo phải là số nguyên.').min(0, 'Số chứng từ kèm theo phải ≥ 0.').optional().default(0),
    externalDocNo: z.string().trim().max(100).optional().default(''),
    externalDocDate: optDate,
    adjustedDocumentId: optId,
    sourceType: z
      .enum(VALID_SOURCE_TYPES, { message: 'Loại chứng từ gốc không hợp lệ (LSX, CK, KK, TRANSFER_DISCREPANCY, DMH, DBH, NK, XK).' })
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    sourceId: optId,
    inspectionResult: z.string().trim().max(500).optional().default(''),
    note: z.string().trim().max(500).optional().default(''),
    lines: z.array(lineSchema).min(1, 'Phiếu phải có ít nhất một dòng hàng.').max(500),
  })
  .superRefine((val, ctx) => {
    const validReasons = REASONS_BY_TYPE[val.docType];
    if (!validReasons || !validReasons[val.reason]) {
      ctx.addIssue({ code: 'custom', path: ['reason'], message: 'Lý do không hợp lệ với loại chứng từ.' });
    }
    if (val.sourceId && !val.sourceType) {
      ctx.addIssue({ code: 'custom', path: ['sourceId'], message: 'sourceId phải đi kèm loại chứng từ gốc (sourceType) hợp lệ.' });
    }
    if (val.sourceType && !val.sourceId) {
      ctx.addIssue({ code: 'custom', path: ['sourceId'], message: 'Thiếu mã chứng từ gốc (sourceId).' });
    }
    if (!val.sourceType && !val.note) {
      ctx.addIssue({ code: 'custom', path: ['note'], message: 'Bắt buộc nhập diễn giải khi phiếu không có chứng từ gốc.' });
    }
    if (val.docType === 'NK' && (val.reason === 'purchase' || val.reason === 'sales_return') && !val.partnerId) {
      ctx.addIssue({
        code: 'custom',
        path: ['partnerId'],
        message: val.reason === 'purchase' ? 'Bắt buộc chọn nhà cung cấp.' : 'Bắt buộc chọn khách hàng.',
      });
    }
    if (val.docType === 'XK' && (val.reason === 'sales' || val.reason === 'supplier_return') && !val.partnerId) {
      ctx.addIssue({
        code: 'custom',
        path: ['partnerId'],
        message: val.reason === 'sales' ? 'Bắt buộc chọn khách hàng.' : 'Bắt buộc chọn nhà cung cấp.',
      });
    }
    if (val.docType === 'DK' && val.adjustedDocumentId) {
      ctx.addIssue({ code: 'custom', path: ['adjustedDocumentId'], message: 'Chỉ phiếu kho nghiệp vụ mới được liên kết chứng từ điều chỉnh.' });
    }
    if (val.docType !== 'DK') {
      val.lines.forEach((line, i) => {
        if (line.newLot && line.newLot.status !== 'available') {
          ctx.addIssue({ code: 'custom', path: ['lines', i, 'newLot', 'status'], message: 'Chỉ phiếu số dư đầu kỳ mới được khai báo trạng thái tồn ban đầu.' });
        }
      });
    }
    if (val.docType === 'CK') {
      if (val.reason === 'transfer' && !val.destWarehouseId) {
        ctx.addIssue({ code: 'custom', path: ['destWarehouseId'], message: 'Bắt buộc chọn kho đến.' });
      }
      if (val.reason === 'relocate') {
        val.lines.forEach((l, i) => {
          if (!l.destBinId) {
            ctx.addIssue({ code: 'custom', path: ['lines', i, 'destBinId'], message: 'Bắt buộc chọn ô đích khi chuyển vị trí.' });
          }
        });
      }
    }
    if (val.docType === 'LR') {
      let hasComp = false;
      let hasFin = false;
      val.lines.forEach((l, i) => {
        if (!l.lineRole) {
          ctx.addIssue({ code: 'custom', path: ['lines', i, 'lineRole'], message: 'Bắt buộc chọn vai trò dòng (thành phần hoặc thành phẩm bộ).' });
        } else if (l.lineRole === 'component') {
          hasComp = true;
        } else if (l.lineRole === 'finished') {
          hasFin = true;
        }
      });
      if (!hasComp || !hasFin) {
        ctx.addIssue({ code: 'custom', path: ['lines'], message: 'Phiếu lắp ráp / tháo dỡ phải có đủ cả dòng thành phần và dòng thành phẩm bộ.' });
      }
    }
    val.lines.forEach((l, i) => {
      if (l.lotId && l.newLot) {
        ctx.addIssue({ code: 'custom', path: ['lines', i, 'lotId'], message: 'Chỉ chọn lô có sẵn hoặc tạo lô mới.' });
      }
      if (l.newLot?.mfgDate && l.newLot?.expDate && l.newLot.expDate < l.newLot.mfgDate) {
        ctx.addIssue({ code: 'custom', path: ['lines', i, 'newLot', 'expDate'], message: 'Hạn dùng phải sau hoặc bằng ngày SX.' });
      }
    });
  });

export const updateDocSchema = createDocSchema.and(
  z.object({
    version: z.coerce.number().int().positive('Thiếu số phiên bản chứng từ.'),
  }),
);

// A2: Bắt buộc version cho mọi thao tác submit / approve / reject / cancel / unpost
export const docActionSchema = z.object({
  version: z.coerce.number().int().positive('Thiếu số phiên bản chứng từ.'),
  comment: z.string().trim().max(500).optional().default(''),
});

export const receiveTransferSchema = z.object({
  version: z.coerce.number().int().positive('Thiếu số phiên bản chứng từ.'),
  receivedDate: calendarDate,
  note: z.string().trim().max(500).optional().default(''),
  lines: z
    .array(
      z.object({
        lineId: z.coerce.number().int().positive(),
        destBinId: z.coerce.number().int().positive('Bắt buộc chọn ô đến (BR-V1).'),
        receivedQty: z.coerce.number().min(0, 'Số lượng thực nhận không được âm.'),
      }),
    )
    .min(1, 'Cần nhập thông tin nhận cho các dòng hàng.'),
});

export const resolveDiscrepancySchema = z.object({
  resolutionType: z.enum(['transfer_loss', 'return_transfer', 'supplement_transfer', 'return_surplus_physical'], {
    message:
      'Hướng xử lý không hợp lệ (thiếu: transfer_loss / return_transfer; thừa: supplement_transfer / return_surplus_physical).',
  }),
  docDate: calendarDate.optional(),
  postingDate: optDate,
  note: z.string().trim().min(1, 'Bắt buộc nhập lý do / ghi chú xử lý chênh lệch.').max(500),
});

export const listDocsQuery = z.object({
  type: z.enum(GD4_DOC_TYPES),
  warehouseId: z.coerce.number().int().positive().optional(),
  status: z.enum(['draft', 'pending_l1', 'pending_l2', 'posted', 'cancelled']).optional(),
  transferStatus: z.enum(['in_transit', 'received', 'discrepancy']).optional(),
  reason: z.string().trim().optional(),
  sourceType: z.enum(VALID_SOURCE_TYPES).optional(),
  sourceId: z.coerce.number().int().positive().optional(),
  partnerId: z.coerce.number().int().positive().optional(),
  createdBy: z.coerce.number().int().positive().optional(),
  viewContext: z.enum(['warehouse', 'purchasing', 'sales']).optional(),
  sortBy: z.enum(['postingDate', 'docDate', 'docNo', 'totalAmount', 'status', 'createdAt']).optional(),
  sortDir: z.enum(['asc', 'desc']).optional(),
  from: calendarDate.optional(),
  to: calendarDate.optional(),
  q: z.string().trim().optional(),
});

export const putawayQuery = z.object({
  itemId: z.coerce.number().int().positive(),
  warehouseId: z.coerce.number().int().positive(),
  lotId: z.coerce.number().int().positive().optional(),
  qty: z.coerce.number().min(0).optional().default(0),
});

export const pickingQuery = z.object({
  itemId: z.coerce.number().int().positive(),
  warehouseId: z.coerce.number().int().positive(),
  qty: z.coerce.number().min(0).optional().default(0),
  reason: z.string().trim().optional().default('sales'),
});

export const assemblyBomQuery = z.object({
  itemId: z.coerce.number().int().positive('Chọn thành phẩm bộ.'),
  qty: z.coerce.number().positive('Số lượng bộ phải lớn hơn 0.').optional().default(1),
});

export const availableQuery = z.object({
  itemId: z.coerce.number().int().positive().optional(),
  warehouseId: z.coerce.number().int().positive().optional(),
  binId: z.coerce.number().int().positive().optional(),
  lotId: z.coerce.number().int().positive().optional(),
});

export const inTransitQuery = z.object({
  fromWarehouseId: z.coerce.number().int().positive().optional(),
  toWarehouseId: z.coerce.number().int().positive().optional(),
  itemId: z.coerce.number().int().positive().optional(),
});

export const discrepancyListQuery = z.object({
  status: z.enum(['pending', 'in_progress', 'resolved']).optional(),
  documentId: z.coerce.number().int().positive().optional(),
  warehouseId: z.coerce.number().int().positive().optional(),
  createdBy: z.coerce.number().int().positive().optional(),
  from: calendarDate.optional(),
  to: calendarDate.optional(),
  q: z.string().trim().optional(),
  sortBy: z.enum(['postingDate', 'docNo', 'status', 'diffBaseQty', 'createdAt']).optional(),
  sortDir: z.enum(['asc', 'desc']).optional(),
});

export const stockCardQuery = z.object({
  itemId: z.coerce.number().int().positive('Chọn vật tư hàng hóa.'),
  warehouseId: z.coerce.number().int().positive('Chọn kho.'),
  from: calendarDate,
  to: calendarDate,
  lotId: z.coerce.number().int().positive().optional(),
  binId: z.coerce.number().int().positive().optional(),
});
