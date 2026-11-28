import jwt from 'jsonwebtoken';
import { config } from '../config/index.js';
import { unauthorized } from '../core/errors/index.js';
import { findActiveUserById } from '../modules/auth/repository.js';

/** Bắt buộc đăng nhập. Gắn req.user = { id, username, fullName, email, companyName, roles, ... }. */
export function requireAuth(req, res, next) {
  const token = req.cookies?.[config.cookieName];
  if (!token) return next(unauthorized());
  let payload;
  try {
    payload = jwt.verify(token, config.jwtSecret);
  } catch {
    return next(unauthorized('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.'));
  }
  const user = findActiveUserById(Number(payload.sub));
  if (!user) return next(unauthorized('Tài khoản không còn hoạt động.'));
  if (payload.sv !== undefined && Number(payload.sv) !== Number(user.sessionVersion ?? 1)) {
    return next(unauthorized('Phiên đăng nhập đã bị đăng xuất từ thiết bị khác. Vui lòng đăng nhập lại.'));
  }
  req.user = user;
  next();
}
