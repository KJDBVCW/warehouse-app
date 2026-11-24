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

let jwtSecret = process.env.JWT_SECRET;
let jwtSecretIsTemporary = false;
if (!jwtSecret) {
  jwtSecret = crypto.randomBytes(48).toString('hex');
  jwtSecretIsTemporary = true;
}

export const config = {
  port: Number(process.env.PORT) || 3001,
  dbPath: resolveDbPath(process.env.DB_PATH),
  jwtSecret,
  jwtSecretIsTemporary,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '8h',
  adminPassword: process.env.ADMIN_PASSWORD || '',
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  cookieName: 'wh_token',
  clientDist: path.resolve(SERVER_ROOT, '..', 'client', 'dist'),
};
