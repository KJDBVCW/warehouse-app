import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { config } from '../../config/index.js';
import { AppError, unauthorized } from '../../core/errors/index.js';
import { writeAudit } from '../../core/audit.js';
import { assertStrongPassword, getSecurityPolicy } from '../../core/passwordPolicy.js';
import * as repo from './repository.js';

export function login({ username, password }, ip) {
  const row = repo.findUserForLogin(username);
  const policy = getSecurityPolicy();

  if (row && row.status !== 'active') {
    writeAudit({ userId: row.id, action: 'LOGIN_LOCKED', entity: 'users', entityId: row.id, ip });
    throw new AppError(403, 'ACCOUNT_LOCKED', 'Tài khoản đã bị khóa.');
  }

  if (row && row.locked_until) {
    const lockEnd = new Date(row.locked_until).getTime();
    if (Number.isFinite(lockEnd) && lockEnd > Date.now()) {
      const remainMin = Math.max(1, Math.ceil((lockEnd - Date.now()) / 60000));
      writeAudit({ userId: row.id, action: 'LOGIN_LOCKED', entity: 'users', entityId: row.id, after: { lockedUntil: row.locked_until }, ip });
      throw new AppError(
        423,
        'ACCOUNT_TEMP_LOCKED',
        `Tài khoản đang bị khóa tạm do đăng nhập sai quá ${policy.loginMaxAttempts} lần. Vui lòng thử lại sau ${remainMin} phút.`,
      );
    }
    repo.resetLoginFailures(row.id);
  }

  const ok = row && bcrypt.compareSync(password, row.password_hash);
  if (!ok) {
    let lockInfo = null;
    if (row) {
      lockInfo = repo.recordFailedLogin(row.id, policy.loginMaxAttempts, policy.loginLockoutMinutes);
    }
    writeAudit({
      userId: row?.id ?? null,
      action: lockInfo?.lockedUntil ? 'LOGIN_TEMP_LOCKED' : 'LOGIN_FAILED',
      entity: 'users',
      entityId: row?.id ?? null,
      after: { username, attempts: lockInfo?.attempts ?? null, lockedUntil: lockInfo?.lockedUntil ?? null },
      ip,
    });
    if (lockInfo?.lockedUntil) {
      throw new AppError(
        423,
        'ACCOUNT_TEMP_LOCKED',
        `Đăng nhập sai ${policy.loginMaxAttempts} lần liên tiếp. Tài khoản bị khóa tạm ${policy.loginLockoutMinutes} phút.`,
      );
    }
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Tên đăng nhập hoặc mật khẩu không đúng.');
  }

  repo.updateLastLogin(row.id);
  const freshUser = repo.findActiveUserById(row.id);
  const token = jwt.sign({ sub: String(row.id), sv: freshUser.sessionVersion ?? 1 }, config.jwtSecret, {
    expiresIn: `${policy.sessionTtlHours}h`,
  });
  writeAudit({ userId: row.id, action: 'LOGIN', entity: 'users', entityId: row.id, ip });
  return { token, user: freshUser };
}

export function changePassword(userId, { currentPassword, newPassword }, ip) {
  const hash = repo.getPasswordHash(userId);
  if (!hash || !bcrypt.compareSync(currentPassword, hash)) {
    throw new AppError(400, 'WRONG_PASSWORD', 'Mật khẩu hiện tại không đúng.', [
      { field: 'currentPassword', message: 'Mật khẩu hiện tại không đúng.' },
    ]);
  }
  assertStrongPassword(newPassword, 'newPassword');
  repo.updatePassword(userId, bcrypt.hashSync(newPassword, 10));
  writeAudit({ userId, action: 'CHANGE_PASSWORD', entity: 'users', entityId: userId, ip });
}

export function updateProfile(user, input, ip) {
  const before = {
    fullName: user.fullName,
    email: user.email,
    phone: user.phone,
    language: user.language,
  };
  const updated = repo.updateProfile(user.id, {
    fullName: input.fullName ?? user.fullName,
    email: input.email !== undefined ? input.email : user.email,
    phone: input.phone !== undefined ? input.phone : user.phone,
    language: input.language ?? user.language,
  });
  writeAudit({
    userId: user.id,
    action: 'PROFILE_UPDATE',
    entity: 'users',
    entityId: user.id,
    before,
    after: {
      fullName: updated.fullName,
      email: updated.email,
      phone: updated.phone,
      language: updated.language,
    },
    ip,
  });
  return updated;
}

export function getSecurityInfo(user) {
  return {
    username: user.username,
    lastLoginAt: user.lastLoginAt,
    passwordChangedAt: user.passwordChangedAt,
    sessionVersion: user.sessionVersion ?? 1,
    policy: getSecurityPolicy(),
    recentEvents: repo.listRecentSecurityLogs(user.id, 15),
  };
}

export function logoutAllOtherSessions(user, ip) {
  const policy = getSecurityPolicy();
  const updated = repo.bumpSessionVersion(user.id);
  const token = jwt.sign({ sub: String(user.id), sv: updated.sessionVersion }, config.jwtSecret, {
    expiresIn: `${policy.sessionTtlHours}h`,
  });
  writeAudit({
    userId: user.id,
    action: 'LOGOUT_ALL_SESSIONS',
    entity: 'users',
    entityId: user.id,
    after: { sessionVersion: updated.sessionVersion },
    ip,
  });
  return { token, user: updated };
}

export function logout(user, ip) {
  if (!user) throw unauthorized();
  writeAudit({ userId: user.id, action: 'LOGOUT', entity: 'users', entityId: user.id, ip });
}
