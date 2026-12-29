import { badRequest } from '../core/errors/index.js';

const TEXT_FIELDS = new Set([
  'name', 'fullName', 'full_name', 'description', 'address', 'note', 'reason', 'comment',
  'decisionNote', 'responsibleName', 'driverName', 'evidenceReference', 'resolutionNote',
  'explanation', 'message', 'title', 'supplierName', 'customerName',
]);

const SUSPECTED_LOSS = /\?{2,}|(?<=\p{L})\?(?=\p{L})/u;

function findDamagedText(value, path = '') {
  if (typeof value === 'string') {
    const field = path.split('.').at(-1);
    return TEXT_FIELDS.has(field) && SUSPECTED_LOSS.test(value) ? path : null;
  }
  if (Array.isArray(value)) {
    for (const [index, entry] of value.entries()) {
      const found = findDamagedText(entry, path ? `${path}.${index}` : String(index));
      if (found) return found;
    }
    return null;
  }
  if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      const found = findDamagedText(entry, path ? `${path}.${key}` : key);
      if (found) return found;
    }
  }
  return null;
}

export function rejectDamagedText(req, _res, next) {
  if (!['POST', 'PUT', 'PATCH'].includes(req.method)) return next();
  const field = findDamagedText(req.body);
  if (field) {
    return next(badRequest(
      'Văn bản có dấu hiệu ký tự tiếng Việt đã bị thay bằng dấu ?. Hãy kiểm tra bộ mã UTF-8 và nhập lại nội dung trước khi lưu.',
      [{ field, message: 'Phát hiện dấu ? nằm trong từ hoặc nhiều dấu ? liên tiếp.' }],
    ));
  }
  return next();
}
