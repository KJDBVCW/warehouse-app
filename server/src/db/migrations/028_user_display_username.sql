-- users.username vẫn là khóa duy nhất dùng khi đăng nhập và phân công.
ALTER TABLE users ADD COLUMN username_display TEXT;
