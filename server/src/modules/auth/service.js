import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { config } from '../../config/index.js';
import { AppError, unauthorized } from '../../core/errors/index.js';
import { writeAudit } from '../../core/audit.js';
import * as repo from './repository.js';

export function login({ username, password }, ip) {
  const row = repo.findUserForLogin(username);
  const ok = row && bcrypt.compareSync(password, row.password_hash);
  if (!ok) {
    writeAudit({ userId: row?.id ?? null, action: 'LOGIN_FAILED', entity: 'users', after: { username }, ip });
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Tên đăng nhập hoặc mật khẩu không đúng.');
  }
  if (row.status !== 'active') {
    writeAudit({ userId: row.id, action: 'LOGIN_LOCKED', entity: 'users', entityId: row.id, ip });
    throw new AppError(403, 'ACCOUNT_LOCKED', 'Tài khoản đã bị khóa.');
  }
  const token = jwt.sign({ sub: String(row.id) }, config.jwtSecret, { expiresIn: config.jwtExpiresIn });
  writeAudit({ userId: row.id, action: 'LOGIN', entity: 'users', entityId: row.id, ip });
  return { token, user: repo.toUser(row) };
}

export function changePassword(userId, { currentPassword, newPassword }, ip) {
  const hash = repo.getPasswordHash(userId);
  if (!hash || !bcrypt.compareSync(currentPassword, hash)) {
    throw new AppError(400, 'WRONG_PASSWORD', 'Mật khẩu hiện tại không đúng.', [
      { field: 'currentPassword', message: 'Mật khẩu hiện tại không đúng.' },
    ]);
  }
  repo.updatePassword(userId, bcrypt.hashSync(newPassword, 10));
  writeAudit({ userId, action: 'CHANGE_PASSWORD', entity: 'users', entityId: userId, ip });
}

export function logout(user, ip) {
  if (!user) throw unauthorized();
  writeAudit({ userId: user.id, action: 'LOGOUT', entity: 'users', entityId: user.id, ip });
}
