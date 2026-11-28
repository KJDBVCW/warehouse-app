-- GĐ10: Hồ sơ tài khoản người dùng (email, điện thoại, ngôn ngữ) và thiết lập bảo mật phiên đăng nhập
ALTER TABLE users ADD COLUMN email TEXT;
ALTER TABLE users ADD COLUMN phone TEXT;
ALTER TABLE users ADD COLUMN language TEXT NOT NULL DEFAULT 'vi';
ALTER TABLE users ADD COLUMN last_login_at TEXT;
ALTER TABLE users ADD COLUMN password_changed_at TEXT;
ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 1;
