import { z } from 'zod';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const optDate = z
  .union([z.string().regex(DATE_RE, 'Định dạng ngày YYYY-MM-DD.'), z.literal(''), z.null()])
  .optional()
  .transform((v) => (v ? v : null));
const optId = z.coerce.number().int().positive().nullable().optional().transform((v) => v ?? null);
const optNonNegNum = z
  .union([z.coerce.number().min(0, 'Giá trị không âm.'), z.null(), z.literal('')])
  .optional()
  .transform((v) => (v === null || v === '' || v === undefined ? undefined : v));

/** Các loại phiếu kho hỗ trợ ở GĐ3 (CK, LR ở GĐ4). */
export const GD3_DOC_TYPES = ['NK', 'XK', 'DK'];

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
  other: 'Nhập khác',
};

export const XK_REASONS = {
  sales: 'Bán hàng',
  production_material: 'Xuất NVL cho sản xuất',
  supplier_return: 'Trả hàng nhà cung cấp',
  disposal: 'Xuất hủy / thanh lý',
  other: 'Xuất khác',
};

export const DK_REASONS = {
  opening: 'Tồn đầu kỳ',
};

export const REASONS_BY_TYPE = {
  NK: NK_REASONS,
  XK: XK_REASONS,
  DK: DK_REASONS,
};

const newLotSchema = z.object({
  lotNo: z.string().trim().min(1, 'Số lô không được trống.').max(80),
  mfgDate: optDate,
  expDate: optDate,
});

const lineSchema = z.object({
  itemId: z.coerce.number().int().positive('Chọn vật tư hàng hóa.'),
  unitId: z.coerce.number().int().positive('Chọn đơn vị tính.'),
  qty: z.coerce.number().positive('Số lượng phải lớn hơn 0.'),
  lotId: optId,
  newLot: newLotSchema.nullable().optional().transform((v) => v ?? null),
  binId: z.coerce.number().int().positive('Bắt buộc chọn ô (BR-V1).'),
  unitCost: optNonNegNum,
  amount: optNonNegNum,
  keepManualCost: z.boolean().optional().default(false),
  note: z.string().trim().max(300).optional().default(''),
});

// B8: Không nhận `docNo` từ client (Zod tự bỏ qua trường thừa); chỉ tự sinh số chứng từ.
// B5-a: GĐ3 chưa có chứng từ gốc thật → gửi `sourceType`/`sourceId` báo lỗi validate 400.
export const createDocSchema = z
  .object({
    docType: z.enum(GD3_DOC_TYPES, { message: 'Loại chứng từ không hợp lệ ở GĐ3 (NK, XK, DK).' }),
    docDate: z.string().regex(DATE_RE, 'Ngày chứng từ phải theo dạng YYYY-MM-DD.'),
    postingDate: optDate,
    reason: z.string().trim().min(1, 'Chọn lý do.'),
    warehouseId: z.coerce.number().int().positive('Chọn kho.'),
    partnerId: optId,
    contactPartnerId: optId,
    contactName: z.string().trim().max(200).optional().default(''),
    attachedDocCount: z.coerce.number().int('Số chứng từ kèm theo phải là số nguyên.').min(0, 'Số chứng từ kèm theo phải ≥ 0.').optional().default(0),
    externalDocNo: z.string().trim().max(100).optional().default(''),
    externalDocDate: optDate,
    adjustedDocumentId: optId,
    sourceType: z.any().optional().refine((v) => v === undefined, 'Chưa hỗ trợ chứng từ gốc (sourceType) ở GĐ3.'),
    sourceId: z.any().optional().refine((v) => v === undefined, 'Chưa hỗ trợ chứng từ gốc (sourceId) ở GĐ3.'),
    note: z.string().trim().min(1, 'Bắt buộc nhập diễn giải khi phiếu không có chứng từ gốc.').max(500),
    lines: z.array(lineSchema).min(1, 'Phiếu phải có ít nhất một dòng hàng.').max(500),
  })
  .superRefine((val, ctx) => {
    const validReasons = REASONS_BY_TYPE[val.docType];
    if (!validReasons || !validReasons[val.reason]) {
      ctx.addIssue({ code: 'custom', path: ['reason'], message: 'Lý do không hợp lệ với loại chứng từ.' });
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
      ctx.addIssue({ code: 'custom', path: ['adjustedDocumentId'], message: 'Chỉ phiếu nhập/xuất mới được liên kết chứng từ điều chỉnh.' });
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

export const listDocsQuery = z.object({
  type: z.enum(GD3_DOC_TYPES),
  warehouseId: z.coerce.number().int().positive().optional(),
  status: z.enum(['draft', 'pending_l1', 'pending_l2', 'posted', 'cancelled']).optional(),
  reason: z.string().trim().optional(),
  from: z.string().regex(DATE_RE).optional(),
  to: z.string().regex(DATE_RE).optional(),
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

export const availableQuery = z.object({
  itemId: z.coerce.number().int().positive().optional(),
  warehouseId: z.coerce.number().int().positive().optional(),
  binId: z.coerce.number().int().positive().optional(),
  lotId: z.coerce.number().int().positive().optional(),
});

export const stockCardQuery = z.object({
  itemId: z.coerce.number().int().positive('Chọn vật tư hàng hóa.'),
  warehouseId: z.coerce.number().int().positive('Chọn kho.'),
  from: z.string().regex(DATE_RE, 'Từ ngày phải theo dạng YYYY-MM-DD.'),
  to: z.string().regex(DATE_RE, 'Đến ngày phải theo dạng YYYY-MM-DD.'),
  lotId: z.coerce.number().int().positive().optional(),
  binId: z.coerce.number().int().positive().optional(),
});
