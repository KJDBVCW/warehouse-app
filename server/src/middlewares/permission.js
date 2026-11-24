import { forbidden } from '../core/errors/index.js';
import { hasPermission } from '../core/permissions/index.js';
import { ACTIONS, FUNCTIONS } from '../core/permissions/catalog.js';

/** Chặn nếu người dùng không có quyền `action` trên mã chức năng `functionCode`. */
export function requirePermission(functionCode, action) {
  const fn = FUNCTIONS.find((f) => f.code === functionCode);
  if (!fn || !fn.actions.includes(action)) {
    throw new Error(`Quyền không hợp lệ trong code: ${functionCode}:${action}`);
  }
  return (req, res, next) => {
    if (hasPermission(req.user, functionCode, action)) return next();
    next(forbidden(`Bạn không có quyền "${ACTIONS[action]}" ở chức năng "${fn.name}".`));
  };
}

/** Bọc handler async để lỗi đi vào errorHandler. */
export const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
