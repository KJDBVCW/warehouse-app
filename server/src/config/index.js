import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_ROOT = path.resolve(__dirname, '..', '..');

dotenv.config({ path: path.join(SERVER_ROOT, '.env') });

function resolveDbPath(value) {
  if (!value) return path.join(SERVER_ROOT, 'data', 'warehouse.sqlite');
  if (value === ':memory:') return value;
  return path.isAbsolute(value) ? value : path.join(SERVER_ROOT, value);
}

// L1: Khi chạy DB :memory: (kiểm thử), tệp đính kèm / file Excel nhập lưu ở thư mục tạm riêng,
// tuyệt đối không đụng thư mục dữ liệu thật `server/data/uploads`.
const memoryUploadDir = path.join(
  os.tmpdir(),
  `warehouse-test-uploads-${process.pid}-${crypto.randomBytes(4).toString('hex')}`,
);

function resolveUploadDir(value, dbPath) {
  if (dbPath === ':memory:') return memoryUploadDir;
  if (value) return path.isAbsolute(value) ? value : path.join(SERVER_ROOT, value);
  if (process.env.VITEST || process.env.NODE_ENV === 'test') return memoryUploadDir;
  return path.join(path.dirname(dbPath), 'uploads');
}

let jwtSecret = process.env.JWT_SECRET;
let jwtSecretIsTemporary = false;
if (!jwtSecret) {
  jwtSecret = crypto.randomBytes(48).toString('hex');
  jwtSecretIsTemporary = true;
}

const resolvedDbPath = resolveDbPath(process.env.DB_PATH);

export const config = {
  port: Number(process.env.PORT) || 3001,
  dbPath: resolvedDbPath,
  uploadDir: resolveUploadDir(process.env.UPLOAD_DIR, resolvedDbPath),
  memoryUploadDir,
  jwtSecret,
  jwtSecretIsTemporary,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '8h',
  adminPassword: process.env.ADMIN_PASSWORD || '',
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  cookieName: 'wh_token',
  clientDist: path.resolve(SERVER_ROOT, '..', 'client', 'dist'),
  // Phần C: Kết nối Microsoft 365 / Excel Online – đọc từ .env, không ghi vào mã nguồn hay nhật ký
  ms365: {
    tenantId: process.env.MS365_TENANT_ID || '',
    clientId: process.env.MS365_CLIENT_ID || '',
    clientSecret: process.env.MS365_CLIENT_SECRET || '',
    redirectUri: process.env.MS365_REDIRECT_URI || '',
    driveId: process.env.MS365_DRIVE_ID || '',
    folderPath: process.env.MS365_FOLDER_PATH || '/SoDoKho',
  },
};
