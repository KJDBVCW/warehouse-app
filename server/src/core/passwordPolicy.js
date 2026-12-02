import { ruleViolation } from './errors/index.js';
import { getNumberSetting } from './settings.js';

/**
 * GĐ34 (Khâu 8): Chính sách mật khẩu đã chốt:
 * - Tối thiểu `password_min_length` ký tự (mặc định 8)
 * - Có ít nhất 1 chữ hoa (A-Z), 1 chữ thường (a-z) và 1 chữ số (0-9)
 */
export function assertStrongPassword(password, field = 'newPassword') {
  const minLen = getNumberSetting('password_min_length', 8);
  const s = String(password ?? '');
  const errs = [];
  if (s.length < minLen) errs.push(`tối thiểu ${minLen} ký tự`);
  if (!/[A-Z]/.test(s)) errs.push('ít nhất 1 chữ hoa');
  if (!/[a-z]/.test(s)) errs.push('ít nhất 1 chữ thường');
  if (!/[0-9]/.test(s)) errs.push('ít nhất 1 chữ số');
  if (errs.length) {
    const msg = `Mật khẩu chưa đạt yêu cầu bảo mật: cần ${errs.join(', ')}.`;
    throw ruleViolation('PASSWORD_POLICY_VIOLATION', msg, [{ field, message: msg }]);
  }
}

export function getSecurityPolicy() {
  return {
    passwordMinLength: getNumberSetting('password_min_length', 8),
    requireUpper: true,
    requireLower: true,
    requireDigit: true,
    loginMaxAttempts: getNumberSetting('login_max_attempts', 5),
    loginLockoutMinutes: getNumberSetting('login_lockout_minutes', 15),
    sessionTtlHours: getNumberSetting('session_ttl_hours', 8),
  };
}
