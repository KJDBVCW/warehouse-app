import { z } from 'zod';

export const QR_SOURCES = ['webcam', 'image', 'usb', 'manual'];
export const QR_CONTEXT_TYPES = ['lookup', 'picking', 'stocktake', 'putaway', 'receive', 'relocate'];
export const QR_ENTITY_TYPES = ['bin', 'rack', 'item', 'lot', 'document'];
export const QR_DOC_KINDS = ['NK', 'XK', 'CK', 'LR', 'DK', 'DMH', 'DBH', 'LSX', 'KK'];

export const resolveQrQuerySchema = z.object({
  source: z.enum(QR_SOURCES).optional().default('manual'),
  contextType: z.enum(QR_CONTEXT_TYPES).optional().default('lookup'),
  contextId: z.coerce.number().int().positive().optional(),
  lineId: z.coerce.number().int().positive().optional(),
});

export const generateQrPngSchema = z.object({
  type: z.enum(QR_ENTITY_TYPES),
  id: z.coerce.number().int().positive('Chọn đối tượng hợp lệ.'),
  docKind: z.enum(QR_DOC_KINDS).optional(),
  errorCorrectionLevel: z.enum(['M', 'Q']).optional().default('M'),
});

export const generateQrSheetSchema = z.object({
  items: z
    .array(
      z.object({
        type: z.enum(QR_ENTITY_TYPES),
        id: z.coerce.number().int().positive(),
        docKind: z.enum(QR_DOC_KINDS).optional(),
      }),
    )
    .min(1, 'Chọn ít nhất 1 đối tượng để in tờ QR.')
    .max(60, 'Tối đa 60 tem QR mỗi lần in.'),
  errorCorrectionLevel: z.enum(['M', 'Q']).optional().default('M'),
});

export const listQrLogsQuerySchema = z.object({
  source: z.enum(QR_SOURCES).optional(),
  contextType: z.enum(QR_CONTEXT_TYPES).optional(),
  resultStatus: z.enum(['confirmed', 'warning', 'error']).optional(),
  q: z.string().trim().optional(),
});
