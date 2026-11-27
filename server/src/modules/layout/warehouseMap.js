import { createHash } from 'node:crypto';
import { z } from 'zod';
import { getDb } from '../../db/connection.js';
import { writeAudit } from '../../core/audit.js';
import { badRequest, conflict, notFound } from '../../core/errors/index.js';
import { assertWarehouseAccess } from '../../core/warehouseScope.js';

export const maxMapImageBytes = 4 * 1024 * 1024;
const locationTables = { zone: 'zones', rack: 'racks', bin: 'bins' };
const id = z.number().int().positive();
const position = z.number().min(0).max(1);
const size = z.number().min(0.01).max(1);
const markSchema = z.object({
  kind: z.enum(['zone', 'rack', 'bin', 'aisle', 'door', 'exit']),
  locationId: id.nullable(), label: z.string().trim().max(80),
  direction: z.enum(['right', 'left', 'up', 'down', 'both']).optional(),
  x: position, y: position, width: size, height: size,
}).strict().superRefine((mark, ctx) => {
  if (mark.x + mark.width > 1.000001 || mark.y + mark.height > 1.000001) {
    ctx.addIssue({ code: 'custom', message: 'Vùng đánh dấu vượt khung ảnh.' });
  }
  if (Object.hasOwn(locationTables, mark.kind) ? !mark.locationId : mark.locationId !== null || !mark.label) {
    ctx.addIssue({ code: 'custom', message: 'Cần chọn vị trí hoặc điền tên lối đi, cửa.' });
  }
});
const mapSchema = z.object({
  baseVersion: z.number().int().nonnegative(), marks: z.array(markSchema).max(500),
  reason: z.string().trim().min(1).max(400),
}).strict();

function recent(db, warehouseId) {
  return db.prepare(`SELECT * FROM warehouse_map_versions WHERE warehouse_id = ? ORDER BY version DESC LIMIT 1`).get(warehouseId);
}

function dto(row) {
  return row ? { version: row.version, marks: JSON.parse(row.marks_json), reason: row.reason, createdAt: row.created_at } : null;
}

export function getWarehouseMap(warehouseId, actor) {
  assertWarehouseAccess(actor, warehouseId);
  return dto(recent(getDb(), warehouseId));
}

export function getWarehouseMapImage(warehouseId, version, actor) {
  assertWarehouseAccess(actor, warehouseId);
  const row = getDb().prepare(`SELECT i.mime_type, i.content FROM warehouse_map_versions v
    JOIN warehouse_map_images i ON i.id = v.image_id WHERE v.warehouse_id = ? AND v.version = ?`).get(warehouseId, version);
  if (!row) throw notFound('Không tìm thấy ảnh nền của phiên bản này.');
  return row;
}

function mapInput(raw) {
  try { return mapSchema.parse(JSON.parse(raw)); } catch (error) {
    if (error instanceof SyntaxError) throw badRequest('Dữ liệu sơ đồ không hợp lệ.');
    throw error;
  }
}

function imageType(file) {
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const jpeg = Buffer.from('ffd8ff', 'hex');
  if (file.mimetype === 'image/png' && file.buffer.subarray(0, 8).equals(png)) return 'image/png';
  if (file.mimetype === 'image/jpeg' && file.buffer.subarray(0, 3).equals(jpeg)) return 'image/jpeg';
  throw badRequest('Ảnh nền phải có định dạng PNG hoặc JPEG hợp lệ.');
}

export function publishWarehouseMap(warehouseId, raw, file, actor, ip) {
  assertWarehouseAccess(actor, warehouseId);
  const input = mapInput(raw);
  const db = getDb();
  return db.transaction(() => {
    if (!db.prepare("SELECT id FROM warehouses WHERE id = ? AND status = 'active'").get(warehouseId)) {
      throw notFound('Không tìm thấy kho đang hoạt động.');
    }
    const previous = recent(db, warehouseId);
    if ((previous?.version ?? 0) !== input.baseVersion) {
      throw conflict('Sơ đồ đã đổi. Tải lại bản hiện hành và xem trước lại.', 'WAREHOUSE_MAP_STALE');
    }
    const assigned = new Set();
    const marks = input.marks.map((mark) => {
      const table = locationTables[mark.kind];
      if (!table) return mark;
      const location = db.prepare(`SELECT code FROM ${table} WHERE id = ? AND warehouse_id = ? AND status = 'active'`)
        .get(mark.locationId, warehouseId);
      if (!location) throw badRequest('Vị trí phải đang hoạt động và thuộc kho đang vẽ.');
      const key = `${mark.kind}:${mark.locationId}`;
      if (assigned.has(key)) throw badRequest(`Vị trí ${location.code} đã được gắn trên sơ đồ.`);
      assigned.add(key);
      return { ...mark, label: location.code };
    });
    let imageId = previous?.image_id;
    if (file) {
      const mimeType = imageType(file);
      const checksum = createHash('sha256').update(file.buffer).digest('hex');
      db.prepare(`INSERT INTO warehouse_map_images (warehouse_id, checksum, mime_type, content)
        VALUES (?, ?, ?, ?) ON CONFLICT(warehouse_id, checksum) DO NOTHING`).run(warehouseId, checksum, mimeType, file.buffer);
      imageId = db.prepare('SELECT id FROM warehouse_map_images WHERE warehouse_id = ? AND checksum = ?').pluck().get(warehouseId, checksum);
    }
    if (!imageId) throw badRequest('Chọn ảnh nền cho phiên bản đầu tiên.');
    db.prepare(`INSERT INTO warehouse_map_versions (warehouse_id, version, image_id, marks_json, reason, created_by)
      VALUES (?, ?, ?, ?, ?, ?)`).run(warehouseId, input.baseVersion + 1, imageId, JSON.stringify(marks), input.reason, actor.id);
    const after = dto(recent(db, warehouseId));
    writeAudit({ userId: actor.id, action: 'WAREHOUSE_MAP_PUBLISH', entity: 'warehouses', entityId: warehouseId,
      before: dto(previous), after: { ...after, imageChanged: imageId !== previous?.image_id }, ip });
    return after;
  })();
}
