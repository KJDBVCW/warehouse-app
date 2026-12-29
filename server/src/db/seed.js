import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { APPROVAL_DOC_TYPES } from '../core/permissions/catalog.js';

// 9 vai trò theo SRS mục 2. Không bổ sung vai trò khác.
export const ROLES = [
  { code: 'ADMIN', name: 'Quản trị hệ thống' },
  { code: 'BOD', name: 'Ban giám đốc / Quản lý điều hành' },
  { code: 'STOREKEEPER', name: 'Thủ kho' },
  { code: 'WH_STAFF', name: 'Nhân viên kho' },
  { code: 'WH_ACCOUNTANT', name: 'Kế toán kho' },
  { code: 'PURCHASER', name: 'Nhân viên mua hàng' },
  { code: 'SALES', name: 'Nhân viên bán hàng' },
  { code: 'PRODUCTION', name: 'Bộ phận sản xuất' },
  { code: 'STOCKTAKE_BOARD', name: 'Hội đồng kiểm kê' },
];

/**
 * Tạo vai trò còn thiếu và tài khoản admin nếu chưa có.
 * Trả về { adminCreated, generatedPassword } — generatedPassword chỉ có khi
 * ADMIN_PASSWORD trống và admin vừa được tạo.
 */
export function runSeed(db, { adminPassword = '' } = {}) {
  const insertRole = db.prepare('INSERT OR IGNORE INTO roles (code, name) VALUES (?, ?)');
  db.transaction(() => {
    for (const r of ROLES) insertRole.run(r.code, r.name);
  })();

  // Cấu hình duyệt: chỉ tạo dòng còn thiếu, không ghi đè lựa chọn đã lưu.
  const roleId = (code) => (code ? db.prepare('SELECT id FROM roles WHERE code = ?').pluck().get(code) : null);
  const insertApproval = db.prepare(
    'INSERT OR IGNORE INTO approval_configs (doc_type, level, role_id) VALUES (?, ?, ?)',
  );
  const insertApprovalMode = db.prepare('INSERT OR IGNORE INTO approval_modes (doc_type, mode) VALUES (?, ?)');
  db.transaction(() => {
    for (const t of APPROVAL_DOC_TYPES) {
      insertApproval.run(t.code, 1, roleId(t.defaults[0]));
      insertApproval.run(t.code, 2, roleId(t.defaults[1]));
      const mode = t.defaults[0] && t.defaults[1]
        ? 'both'
        : t.defaults[0] ? 'level1' : t.defaults[1] ? 'level2' : 'both';
      insertApprovalMode.run(t.code, mode);
    }
  })();

  const existing = db.prepare("SELECT id FROM users WHERE username = 'admin'").get();
  if (existing) return { adminCreated: false };

  const password = adminPassword || crypto.randomBytes(9).toString('base64url');
  const hash = bcrypt.hashSync(password, 10);
  db.transaction(() => {
    const { lastInsertRowid: userId } = db
      .prepare("INSERT INTO users (username, full_name, password_hash) VALUES ('admin', 'Quản trị hệ thống', ?)")
      .run(hash);
    const roleId = db.prepare("SELECT id FROM roles WHERE code = 'ADMIN'").pluck().get();
    db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)').run(userId, roleId);
  })();

  return { adminCreated: true, generatedPassword: adminPassword ? undefined : password };
}
