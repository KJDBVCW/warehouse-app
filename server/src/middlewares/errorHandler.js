import { ZodError } from 'zod';
import { AppError } from '../core/errors/index.js';

// Định dạng lỗi chung: { error: { code, message, details: [{ field, message }] } }
// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  if (err instanceof ZodError) {
    return res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Dữ liệu không hợp lệ.',
        details: err.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
      },
    });
  }
  if (err instanceof AppError) {
    return res.status(err.status).json({
      error: { code: err.code, message: err.message, details: err.details ?? [] },
    });
  }
  if (err?.name === 'MulterError') {
    const message = err.code === 'LIMIT_FILE_SIZE' ? 'File quá lớn (tối đa 5 MB).' : 'File tải lên không hợp lệ.';
    return res.status(400).json({ error: { code: 'UPLOAD_ERROR', message, details: [] } });
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'BAD_JSON', message: 'JSON không hợp lệ.', details: [] } });
  }
  console.error(err);
  return res.status(500).json({ error: { code: 'INTERNAL', message: 'Lỗi hệ thống.', details: [] } });
}

export function apiNotFound(req, res) {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: `Không có API ${req.method} ${req.originalUrl}`, details: [] } });
}
