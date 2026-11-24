import jwt from 'jsonwebtoken';
import { config } from '../config/index.js';
import { unauthorized } from '../core/errors/index.js';
import { findActiveUserById } from '../modules/auth/repository.js';

/** Bắt buộc đăng nhập. Gắn req.user = { id, username, fullName, roles }. */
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
  req.user = user;
  next();
}
