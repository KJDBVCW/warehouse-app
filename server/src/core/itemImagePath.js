import path from 'node:path';
import { config } from '../config/index.js';
import { isMemoryDb } from '../db/connection.js';

export function itemImageDir() {
  return isMemoryDb() ? path.join(config.memoryUploadDir, 'items') : path.join(path.dirname(config.dbPath), 'uploads', 'items');
}
