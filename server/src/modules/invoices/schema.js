import { z } from 'zod';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày không đúng định dạng YYYY-MM-DD.');

export const INVOICE_DIRECTIONS = ['purchase', 'sales'];
export const PAYMENT_STATUSES = ['unpaid', 'partial', 'paid'];

export const invoiceLineSchema = z.object({
  itemId: z.coerce.number().int().positive('Phải chọn mặt hàng.'),
  unitId: z.coerce.number().int().positive('Phải chọn đơn vị tính.'),
  qty: z.coerce.number().positive('Số lượng phải lớn hơn 0.'),
  unitPrice: z.coerce.number().min(0, 'Đơn giá không được âm.').default(0),
  taxRate: z.coerce.number().min(0, 'Thuế suất từ 0 đến 100%.').max(100, 'Thuế suất từ 0 đến 100%.').default(0),
  note: z.string().trim().max(500).optional().default(''),
});

const invoiceBodyBase = {
  direction: z.enum(INVOICE_DIRECTIONS, { errorMap: () => ({ message: 'Chiều hóa đơn không hợp lệ (purchase / sales).' }) }),
  serialNo: z.string().trim().min(1, 'Bắt buộc nhập ký hiệu hóa đơn.').max(50),
  invoiceNo: z.string().trim().min(1, 'Bắt buộc nhập số hóa đơn.').max(50),
  invoiceDate: isoDate,
  postingDate: isoDate.optional(),
  partnerId: z.coerce.number().int().positive('Phải chọn đối tác.'),
  paymentStatus: z.enum(PAYMENT_STATUSES).optional().default('unpaid'),
  note: z.string().trim().max(1000).optional().default(''),
  lines: z.array(invoiceLineSchema).min(1, 'Hóa đơn phải có ít nhất 1 dòng hàng.'),
};

export const createInvoiceSchema = z.object(invoiceBodyBase);

export const updateInvoiceSchema = z.object({
  ...invoiceBodyBase,
  version: z.coerce.number().int().positive('Thiếu số phiên bản (version) chứng từ.'),
});

export const cancelInvoiceSchema = z.object({
  version: z.coerce.number().int().positive('Thiếu số phiên bản (version) chứng từ.'),
  comment: z.string().trim().max(1000).optional().default(''),
});

export const linkDocumentsSchema = z.object({
  version: z.coerce.number().int().positive('Thiếu số phiên bản (version) chứng từ.'),
  documentIds: z.array(z.coerce.number().int().positive()).default([]),
});

export const listInvoicesQuery = z.object({
  direction: z.enum(INVOICE_DIRECTIONS).optional(),
  status: z.enum(['active', 'cancelled']).optional(),
  partnerId: z.coerce.number().int().positive().optional(),
  createdBy: z.coerce.number().int().positive().optional(),
  reconciliationStatus: z.enum(['unlinked', 'matched', 'mismatched']).optional(),
  dateFrom: isoDate.optional(),
  dateTo: isoDate.optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  sortBy: z.enum(['invoiceDate', 'postingDate', 'invoiceNo', 'grandTotal', 'status', 'createdAt']).optional(),
  sortDir: z.enum(['asc', 'desc']).optional(),
  q: z.string().trim().optional(),
});
