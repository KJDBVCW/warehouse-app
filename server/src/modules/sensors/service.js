import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../../db/connection.js';
import { config } from '../../config/index.js';
import { AppError, conflict, notFound, ruleViolation } from '../../core/errors/index.js';
import { writeAudit } from '../../core/audit.js';
import { allowedWarehouseIds, assertWarehouseAccess } from '../../core/warehouseScope.js';
import { effectiveZoneCapabilities } from '../../core/storageConditions.js';

const db = () => getDb();
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

/** Tần suất ghi tay dự phòng: 2 giờ một lần trong giờ làm việc (chủ dự án chốt 25/11/2026). */
export const MANUAL_TASK_INTERVAL_MS = 2 * 60 * 60 * 1000;

export function hashApiKey(rawKey) {
  return crypto.createHash('sha256').update(String(rawKey)).digest('hex');
}

function generateApiKey() {
  const raw = `whs_${crypto.randomBytes(24).toString('hex')}`;
  return { raw, hash: hashApiKey(raw), prefix: raw.slice(0, 12) };
}

function sensorUploadDir() {
  const dir = path.join(config.uploadDir, 'sensors');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Mốc mất tín hiệu (phút): min(3 * chu kỳ gửi, 15 phút) – mốc nào đến trước (Phần F). */
export function signalTimeoutMinutes(intervalMinutes) {
  return Math.min(Number(intervalMinutes) * 3, 15);
}

const mapDevice = (r) => ({
  id: r.id,
  code: r.code,
  name: r.name,
  warehouseId: r.warehouse_id,
  warehouseCode: r.warehouse_code,
  warehouseName: r.warehouse_name,
  zoneId: r.zone_id,
  zoneCode: r.zone_code,
  zoneName: r.zone_name,
  intervalMinutes: r.interval_minutes,
  signalTimeoutMinutes: signalTimeoutMinutes(r.interval_minutes),
  tempMin: r.temp_min,
  tempMax: r.temp_max,
  humidityMin: r.humidity_min,
  humidityMax: r.humidity_max,
  apiKeyPrefix: r.api_key_prefix,
  status: r.status,
  lastReadingAt: r.last_reading_at ?? null,
  signalLostSince: r.signal_lost_since ?? null,
  isSignalLost: !!r.signal_lost_since,
  createdAt: r.created_at,
});

const DEVICE_SELECT = `
  SELECT d.*, w.code AS warehouse_code, w.name AS warehouse_name,
         z.code AS zone_code, z.name AS zone_name
  FROM sensor_devices d
  JOIN warehouses w ON w.id = d.warehouse_id
  JOIN zones z ON z.id = d.zone_id`;

// =========================================================================
// 1. Danh mục thiết bị đo & quản lý khóa API (băm SHA-256, hiện 1 lần, thu hồi được)
// =========================================================================

export function listDevices({ warehouseId, zoneId, status } = {}, actor) {
  const allowed = allowedWarehouseIds(actor);
  if (warehouseId) assertWarehouseAccess(actor, warehouseId);
  if (allowed !== null && allowed.length === 0) return [];

  const where = [];
  const params = [];
  if (warehouseId) {
    where.push('d.warehouse_id = ?');
    params.push(warehouseId);
  } else if (allowed !== null) {
    where.push(`d.warehouse_id IN (${allowed.map(() => '?').join(',')})`);
    params.push(...allowed);
  }
  if (zoneId) {
    where.push('d.zone_id = ?');
    params.push(zoneId);
  }
  if (status) {
    where.push('d.status = ?');
    params.push(status);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  return db().prepare(`${DEVICE_SELECT} ${w} ORDER BY w.code, z.code, d.code`).all(...params).map(mapDevice);
}

export function getDevice(id, actor) {
  const r = db().prepare(`${DEVICE_SELECT} WHERE d.id = ?`).get(id);
  if (!r) throw notFound('Không tìm thấy thiết bị cảm biến.');
  if (actor) assertWarehouseAccess(actor, r.warehouse_id);
  return mapDevice(r);
}

export function createDevice(input, actor, ip) {
  assertWarehouseAccess(actor, input.warehouseId);
  const zone = db().prepare('SELECT id, warehouse_id, status FROM zones WHERE id = ?').get(input.zoneId);
  if (!zone || zone.warehouse_id !== input.warehouseId || zone.status !== 'active') {
    throw ruleViolation('INVALID_REF', 'Khu không tồn tại, đã ngừng theo dõi hoặc không thuộc kho đã chọn.', [
      { field: 'zoneId', message: 'Khu không hợp lệ.' },
    ]);
  }
  const dup = db().prepare('SELECT 1 FROM sensor_devices WHERE code = ?').get(input.code);
  if (dup) throw conflict(`Mã thiết bị "${input.code}" đã tồn tại.`);

  const key = generateApiKey();
  let id;
  db().transaction(() => {
    id = Number(
      db()
        .prepare(
          `INSERT INTO sensor_devices
            (code, name, warehouse_id, zone_id, interval_minutes, temp_min, temp_max, humidity_min, humidity_max,
             api_key_hash, api_key_prefix, status, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
        )
        .run(
          input.code,
          input.name,
          input.warehouseId,
          input.zoneId,
          input.intervalMinutes,
          input.tempMin,
          input.tempMax,
          input.humidityMin,
          input.humidityMax,
          key.hash,
          key.prefix,
          actor.id,
        ).lastInsertRowid,
    );
    // Nhật ký TUYỆT ĐỐI không ghi khóa API plaintext!
    writeAudit({
      userId: actor.id,
      action: 'SENSOR_DEVICE_CREATE',
      entity: 'sensor_devices',
      entityId: id,
      after: {
        code: input.code,
        name: input.name,
        warehouseId: input.warehouseId,
        zoneId: input.zoneId,
        intervalMinutes: input.intervalMinutes,
        apiKeyPrefix: key.prefix,
      },
      ip,
    });
  })();

  // Khóa API plaintext CHỈ trả về 1 lần duy nhất tại thời điểm tạo
  return { ...getDevice(id, actor), apiKey: key.raw };
}

export function updateDevice(id, input, actor, ip) {
  const before = getDevice(id, actor);
  if (before.status === 'revoked') {
    throw ruleViolation('DEVICE_REVOKED', 'Thiết bị đã bị thu hồi khóa API; hãy cấp khóa mới hoặc tạo thiết bị mới.');
  }
  const zone = db().prepare('SELECT id, warehouse_id, status FROM zones WHERE id = ?').get(input.zoneId);
  if (!zone || zone.warehouse_id !== before.warehouseId || zone.status !== 'active') {
    throw ruleViolation('INVALID_REF', 'Khu không thuộc kho của thiết bị hoặc đã ngừng theo dõi.');
  }
  db().transaction(() => {
    db()
      .prepare(
        `UPDATE sensor_devices
         SET name = ?, zone_id = ?, interval_minutes = ?, temp_min = ?, temp_max = ?, humidity_min = ?, humidity_max = ?,
             status = ?, updated_at = ${NOW}, updated_by = ?
         WHERE id = ?`,
      )
      .run(
        input.name,
        input.zoneId,
        input.intervalMinutes,
        input.tempMin,
        input.tempMax,
        input.humidityMin,
        input.humidityMax,
        input.status,
        actor.id,
        id,
      );
    const after = getDevice(id, actor);
    writeAudit({ userId: actor.id, action: 'SENSOR_DEVICE_UPDATE', entity: 'sensor_devices', entityId: id, before, after, ip });
  })();
  return getDevice(id, actor);
}

export function revokeDeviceKey(id, actor, ip) {
  const before = getDevice(id, actor);
  db().transaction(() => {
    db()
      .prepare(`UPDATE sensor_devices SET status = 'revoked', updated_at = ${NOW}, updated_by = ? WHERE id = ?`)
      .run(actor.id, id);
    writeAudit({
      userId: actor.id,
      action: 'SENSOR_KEY_REVOKE',
      entity: 'sensor_devices',
      entityId: id,
      before: { status: before.status, apiKeyPrefix: before.apiKeyPrefix },
      after: { status: 'revoked' },
      ip,
    });
  })();
  return getDevice(id, actor);
}

export function rotateDeviceKey(id, actor, ip) {
  const before = getDevice(id, actor);
  const key = generateApiKey();
  db().transaction(() => {
    db()
      .prepare(
        `UPDATE sensor_devices
         SET api_key_hash = ?, api_key_prefix = ?, status = 'active', updated_at = ${NOW}, updated_by = ?
         WHERE id = ?`,
      )
      .run(key.hash, key.prefix, actor.id, id);
    writeAudit({
      userId: actor.id,
      action: 'SENSOR_KEY_ROTATE',
      entity: 'sensor_devices',
      entityId: id,
      before: { apiKeyPrefix: before.apiKeyPrefix },
      after: { apiKeyPrefix: key.prefix },
      ip,
    });
  })();
  return { ...getDevice(id, actor), apiKey: key.raw };
}

// =========================================================================
// 2. Đánh giá mất tín hiệu (3 chu kỳ / 15 phút) & sinh việc "Cần ghi tay"
// =========================================================================

function ensureOpenManualTask(dev, startedIso) {
  const existing = db()
    .prepare("SELECT id FROM manual_reading_tasks WHERE zone_id = ? AND status = 'open' LIMIT 1")
    .get(dev.zone_id);
  if (existing) return existing.id;
  const dueIso = new Date(Date.parse(startedIso) + MANUAL_TASK_INTERVAL_MS).toISOString();
  return Number(
    db()
      .prepare(
        `INSERT INTO manual_reading_tasks (warehouse_id, zone_id, device_id, started_at, due_at, status)
         VALUES (?, ?, ?, ?, ?, 'open')`,
      )
      .run(dev.warehouse_id, dev.zone_id, dev.id, startedIso, dueIso).lastInsertRowid,
  );
}

/**
 * Quét tất cả thiết bị đang hoạt động để phát hiện:
 * - Mất tín hiệu: quá min(3 * chu kỳ, 15 phút) kể từ số đo hợp lệ cuối (hoặc lúc tạo)
 * - Việc ghi tay quá hạn (2 giờ) → cảnh báo lên Trưởng kho (`escalated_at`)
 */
export function evaluateSensorSignals(nowIso = new Date().toISOString()) {
  const nowMs = Date.parse(nowIso);
  const activeDevices = db().prepare("SELECT * FROM sensor_devices WHERE status = 'active'").all();
  const newlyLost = [];
  const newlyEscalated = [];

  db().transaction(() => {
    for (const dev of activeDevices) {
      const timeoutMin = signalTimeoutMinutes(dev.interval_minutes);
      const refIso = dev.last_reading_at ?? dev.created_at;
      const elapsedMin = (nowMs - Date.parse(refIso)) / 60000;

      if (elapsedMin > timeoutMin) {
        if (!dev.signal_lost_since) {
          db().prepare('UPDATE sensor_devices SET signal_lost_since = ? WHERE id = ?').run(nowIso, dev.id);
          db()
            .prepare(
              `INSERT INTO sensor_signal_events (device_id, warehouse_id, zone_id, event_type, started_at, note)
               VALUES (?, ?, ?, 'signal_lost', ?, ?)`,
            )
            .run(
              dev.id,
              dev.warehouse_id,
              dev.zone_id,
              nowIso,
              `Mất tín hiệu sau ${Math.round(elapsedMin)} phút (ngưỡng ${timeoutMin} phút = min(3×${dev.interval_minutes}p, 15p)).`,
            );
          newlyLost.push({ deviceId: dev.id, code: dev.code, zoneId: dev.zone_id, timeoutMinutes: timeoutMin });
        }
        ensureOpenManualTask(dev, dev.signal_lost_since ?? nowIso);
      }
    }

    // Kiểm tra các việc ghi tay đang mở quá hạn (2 giờ) → đánh dấu cảnh báo lên Trưởng kho
    const overdue = db()
      .prepare("SELECT * FROM manual_reading_tasks WHERE status = 'open' AND escalated_at IS NULL AND due_at < ?")
      .all(nowIso);
    for (const t of overdue) {
      db().prepare('UPDATE manual_reading_tasks SET escalated_at = ? WHERE id = ?').run(nowIso, t.id);
      newlyEscalated.push({ taskId: t.id, zoneId: t.zone_id, warehouseId: t.warehouse_id, dueAt: t.due_at });
    }
  })();

  return { checkedAt: nowIso, newlyLost, newlyEscalated };
}

// =========================================================================
// 3. Tiếp nhận số đo từ cảm biến (`POST /api/sensor-readings`, append-only)
// =========================================================================

export function ingestSensorReading(rawApiKey, input, { nowIso = new Date().toISOString() } = {}) {
  if (!rawApiKey) {
    throw new AppError(401, 'SENSOR_UNAUTHORIZED', 'Thiếu khóa API của thiết bị cảm biến (header X-Sensor-Key).');
  }
  const hash = hashApiKey(rawApiKey);
  const dev = db().prepare('SELECT * FROM sensor_devices WHERE api_key_hash = ?').get(hash);
  if (!dev || dev.status !== 'active') {
    throw new AppError(401, 'SENSOR_UNAUTHORIZED', 'Khóa API thiết bị không hợp lệ hoặc đã bị thu hồi.');
  }
  return recordDeviceReading(dev, input, nowIso);
}

/** Giả lập gửi số đo cho thiết bị (dùng cho test và công cụ giả lập trên giao diện). */
export function simulateDeviceReading(deviceId, input, actor, ip, { nowIso = new Date().toISOString() } = {}) {
  const devInfo = getDevice(deviceId, actor);
  const dev = db().prepare('SELECT * FROM sensor_devices WHERE id = ?').get(deviceId);
  if (dev.status !== 'active') {
    throw ruleViolation('DEVICE_INACTIVE', `Thiết bị "${devInfo.code}" đang không hoạt động.`);
  }
  const res = recordDeviceReading(dev, input, nowIso);
  writeAudit({
    userId: actor.id,
    action: 'SENSOR_SIMULATE_READING',
    entity: 'sensor_readings',
    entityId: res.id,
    after: { deviceCode: dev.code, measuredAt: res.measuredAt, temperature: res.temperature, humidity: res.humidity, isAnomaly: res.isAnomaly },
    ip,
  });
  return res;
}

function recordDeviceReading(dev, input, nowIso) {
  const measuredMs = Date.parse(input.measuredAt);
  const nowMs = Date.parse(nowIso);
  // Chặn thời điểm tương lai (cho phép lệch đồng hồ tối đa 60 giây)
  if (measuredMs > nowMs + 60_000) {
    throw ruleViolation('BR-SN1_FUTURE_TIMESTAMP', `Thời điểm đo (${input.measuredAt}) không được ở tương lai.`, [
      { field: 'measuredAt', message: 'Thời điểm đo ở tương lai.' },
    ]);
  }
  const normalizedMeasuredAt = new Date(measuredMs).toISOString();

  // Chặn số đo trùng (cùng thiết bị, cùng thời điểm)
  const dup = db()
    .prepare("SELECT 1 FROM sensor_readings WHERE device_id = ? AND measured_at = ? AND source = 'sensor'")
    .get(dev.id, normalizedMeasuredAt);
  if (dup) {
    throw conflict(`Số đo của thiết bị "${dev.code}" tại thời điểm ${normalizedMeasuredAt} đã tồn tại (BR-SN2).`);
  }

  // Kiểm tra số đo bất thường về vật lý (ngoài dải đo của thiết bị khai báo)
  const anomalyReasons = [];
  if (input.temperature < dev.temp_min || input.temperature > dev.temp_max) {
    anomalyReasons.push(`Nhiệt độ ${input.temperature}°C ngoài dải đo [${dev.temp_min}, ${dev.temp_max}]°C`);
  }
  if (input.humidity < dev.humidity_min || input.humidity > dev.humidity_max) {
    anomalyReasons.push(`Độ ẩm ${input.humidity}% ngoài dải đo [${dev.humidity_min}, ${dev.humidity_max}]%`);
  }
  const isAnomaly = anomalyReasons.length > 0;

  // Nếu hợp lệ vật lý, so với ngưỡng thiết kế khu/kho (Phần E)
  let isTempAlert = false;
  let isHumidityAlert = false;
  if (!isAnomaly) {
    const zone = db().prepare('SELECT * FROM zones WHERE id = ?').get(dev.zone_id);
    const wh = db().prepare('SELECT * FROM warehouses WHERE id = ?').get(dev.warehouse_id);
    const cap = effectiveZoneCapabilities(zone, wh);
    if (cap.designTempMax !== null && input.temperature > cap.designTempMax) isTempAlert = true;
    if (cap.designHumidityMax !== null && input.humidity > cap.designHumidityMax) isHumidityAlert = true;
  }

  let readingId;
  db().transaction(() => {
    readingId = Number(
      db()
        .prepare(
          `INSERT INTO sensor_readings
            (device_id, warehouse_id, zone_id, source, measured_at, temperature, humidity,
             is_anomaly, anomaly_reason, is_temp_alert, is_humidity_alert)
           VALUES (?, ?, ?, 'sensor', ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          dev.id,
          dev.warehouse_id,
          dev.zone_id,
          normalizedMeasuredAt,
          input.temperature,
          input.humidity,
          isAnomaly ? 1 : 0,
          anomalyReasons.join('; '),
          isTempAlert ? 1 : 0,
          isHumidityAlert ? 1 : 0,
        ).lastInsertRowid,
    );

    if (isAnomaly) {
      // Số đo bất thường: đánh dấu "nghi thiết bị lỗi", KHÔNG báo vượt ngưỡng, báo như mất tín hiệu + tạo việc ghi tay
      if (!dev.signal_lost_since) {
        db().prepare('UPDATE sensor_devices SET signal_lost_since = ? WHERE id = ?').run(nowIso, dev.id);
      }
      db()
        .prepare(
          `INSERT INTO sensor_signal_events (device_id, warehouse_id, zone_id, event_type, started_at, note)
           VALUES (?, ?, ?, 'anomaly', ?, ?)`,
        )
        .run(dev.id, dev.warehouse_id, dev.zone_id, nowIso, `Nghi thiết bị lỗi: ${anomalyReasons.join('; ')}`);
      ensureOpenManualTask(dev, dev.signal_lost_since ?? nowIso);
    } else {
      // Số đo hợp lệ → cập nhật last_reading_at; nếu đang mất tín hiệu thì khôi phục & dừng việc ghi tay!
      const nextLast = !dev.last_reading_at || normalizedMeasuredAt > dev.last_reading_at ? normalizedMeasuredAt : dev.last_reading_at;
      db()
        .prepare('UPDATE sensor_devices SET last_reading_at = ?, signal_lost_since = NULL WHERE id = ?')
        .run(nextLast, dev.id);
      if (dev.signal_lost_since) {
        db()
          .prepare("UPDATE sensor_signal_events SET ended_at = ? WHERE device_id = ? AND ended_at IS NULL")
          .run(nowIso, dev.id);
        db()
          .prepare(
            `INSERT INTO sensor_signal_events (device_id, warehouse_id, zone_id, event_type, started_at, ended_at, note)
             VALUES (?, ?, ?, 'signal_restored', ?, ?, ?)`,
          )
          .run(dev.id, dev.warehouse_id, dev.zone_id, dev.signal_lost_since, nowIso, 'Cảm biến gửi lại số đo hợp lệ – dừng việc ghi tay.');
        // Chỉ dừng việc ghi tay nếu không còn thiết bị active nào khác trong cùng khu đang mất tín hiệu
        const otherLost = db()
          .prepare("SELECT 1 FROM sensor_devices WHERE zone_id = ? AND id <> ? AND status = 'active' AND signal_lost_since IS NOT NULL LIMIT 1")
          .get(dev.zone_id, dev.id);
        if (!otherLost) {
          db()
            .prepare("UPDATE manual_reading_tasks SET status = 'cancelled', completed_at = ? WHERE zone_id = ? AND status = 'open'")
            .run(nowIso, dev.zone_id);
        }
      }
    }
  })();

  return getReadingById(readingId);
}

// =========================================================================
// 4. Ghi tay dự phòng (khi mất tín hiệu) & bản điều chỉnh có lý do (append-only)
// =========================================================================

export function recordManualReading(input, file, actor, ip, { nowIso = new Date().toISOString() } = {}) {
  assertWarehouseAccess(actor, input.warehouseId);
  const zone = db().prepare('SELECT * FROM zones WHERE id = ? AND warehouse_id = ?').get(input.zoneId, input.warehouseId);
  if (!zone) throw notFound('Không tìm thấy khu thuộc kho đã chọn.');
  const wh = db().prepare('SELECT * FROM warehouses WHERE id = ?').get(input.warehouseId);

  const measuredMs = Date.parse(input.measuredAt);
  if (measuredMs > Date.parse(nowIso) + 60_000) {
    throw ruleViolation('BR-SN1_FUTURE_TIMESTAMP', 'Thời điểm ghi tay không được ở tương lai.', [
      { field: 'measuredAt', message: 'Thời điểm đo ở tương lai.' },
    ]);
  }
  const normalizedMeasuredAt = new Date(measuredMs).toISOString();

  // Nếu là bản điều chỉnh của 1 số đo ghi tay trước đó → bắt buộc lý do (không sửa/xóa bản cũ!)
  if (input.adjustsReadingId) {
    const orig = db().prepare("SELECT * FROM sensor_readings WHERE id = ? AND source = 'manual'").get(input.adjustsReadingId);
    if (!orig || orig.zone_id !== input.zoneId) {
      throw ruleViolation('INVALID_REF', 'Không tìm thấy bản ghi tay gốc cần điều chỉnh trong khu này.');
    }
    if (!String(input.adjustReason ?? '').trim()) {
      throw ruleViolation('BR-D2_REASON_REQUIRED', 'Bắt buộc nhập lý do khi thêm bản điều chỉnh số đo ghi tay.', [
        { field: 'adjustReason', message: 'Bắt buộc nhập lý do điều chỉnh.' },
      ]);
    }
  }

  // So sánh ngưỡng khu/kho giống số đo cảm biến
  const cap = effectiveZoneCapabilities(zone, wh);
  const isTempAlert = cap.designTempMax !== null && input.temperature > cap.designTempMax;
  const isHumidityAlert = cap.designHumidityMax !== null && input.humidity > cap.designHumidityMax;

  let attachmentFile = null;
  if (file?.buffer) {
    const ext = path.extname(file.originalname || '.jpg').slice(0, 10) || '.jpg';
    const fname = `manual-z${input.zoneId}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
    fs.writeFileSync(path.join(sensorUploadDir(), fname), file.buffer);
    attachmentFile = fname;
  }

  let readingId;
  db().transaction(() => {
    readingId = Number(
      db()
        .prepare(
          `INSERT INTO sensor_readings
            (device_id, warehouse_id, zone_id, source, measured_at, temperature, humidity,
             is_anomaly, anomaly_reason, is_temp_alert, is_humidity_alert,
             note, attachment_file, recorded_by, adjusts_reading_id, adjust_reason)
           VALUES (NULL, ?, ?, 'manual', ?, ?, ?, 0, '', ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.warehouseId,
          input.zoneId,
          normalizedMeasuredAt,
          input.temperature,
          input.humidity,
          isTempAlert ? 1 : 0,
          isHumidityAlert ? 1 : 0,
          input.note ?? '',
          attachmentFile,
          actor.id,
          input.adjustsReadingId ?? null,
          input.adjustReason ?? '',
        ).lastInsertRowid,
    );

    // Hoàn tất việc "Cần ghi tay" đang mở (nếu không phải bản điều chỉnh) & sinh chu kỳ 2 giờ tiếp theo nếu vẫn mất tín hiệu
    if (!input.adjustsReadingId) {
      const openTask = db()
        .prepare("SELECT * FROM manual_reading_tasks WHERE zone_id = ? AND status = 'open' ORDER BY id ASC LIMIT 1")
        .get(input.zoneId);
      if (openTask) {
        db()
          .prepare("UPDATE manual_reading_tasks SET status = 'completed', completed_at = ?, completed_reading_id = ? WHERE id = ?")
          .run(nowIso, readingId, openTask.id);
        const stillLost = db()
          .prepare("SELECT id, warehouse_id, zone_id FROM sensor_devices WHERE zone_id = ? AND status = 'active' AND signal_lost_since IS NOT NULL LIMIT 1")
          .get(input.zoneId);
        if (stillLost) {
          const nextDue = new Date(measuredMs + MANUAL_TASK_INTERVAL_MS).toISOString();
          db()
            .prepare(
              `INSERT INTO manual_reading_tasks (warehouse_id, zone_id, device_id, started_at, due_at, status)
               VALUES (?, ?, ?, ?, ?, 'open')`,
            )
            .run(stillLost.warehouse_id, stillLost.zone_id, stillLost.id, normalizedMeasuredAt, nextDue);
        }
      }
    }

    writeAudit({
      userId: actor.id,
      action: input.adjustsReadingId ? 'SENSOR_MANUAL_ADJUST' : 'SENSOR_MANUAL_READING',
      entity: 'sensor_readings',
      entityId: readingId,
      after: {
        warehouseId: input.warehouseId,
        zoneId: input.zoneId,
        measuredAt: normalizedMeasuredAt,
        temperature: input.temperature,
        humidity: input.humidity,
        isTempAlert,
        isHumidityAlert,
        adjustsReadingId: input.adjustsReadingId ?? null,
        adjustReason: input.adjustReason ?? '',
      },
      ip,
    });
  })();

  return getReadingById(readingId);
}

// =========================================================================
// 5. Tra cứu số đo, cảnh báo, việc ghi tay & lịch sử mất tín hiệu (chỉ đọc!)
// =========================================================================

function mapReading(r) {
  if (!r) return null;
  return {
    id: r.id,
    deviceId: r.device_id ?? null,
    deviceCode: r.device_code ?? null,
    warehouseId: r.warehouse_id,
    warehouseCode: r.warehouse_code,
    zoneId: r.zone_id,
    zoneCode: r.zone_code,
    zoneName: r.zone_name,
    source: r.source,
    measuredAt: r.measured_at,
    temperature: r.temperature,
    humidity: r.humidity,
    isAnomaly: !!r.is_anomaly,
    anomalyReason: r.anomaly_reason ?? '',
    isTempAlert: !!r.is_temp_alert,
    isHumidityAlert: !!r.is_humidity_alert,
    note: r.note ?? '',
    hasAttachment: !!r.attachment_file,
    recordedBy: r.recorded_by ?? null,
    recordedByName: r.recorded_by_name ?? null,
    adjustsReadingId: r.adjusts_reading_id ?? null,
    adjustReason: r.adjust_reason ?? '',
    createdAt: r.created_at,
  };
}

function getReadingById(id) {
  const r = db()
    .prepare(
      `SELECT sr.*, sd.code AS device_code, w.code AS warehouse_code, z.code AS zone_code, z.name AS zone_name,
              u.full_name AS recorded_by_name
       FROM sensor_readings sr
       LEFT JOIN sensor_devices sd ON sd.id = sr.device_id
       JOIN warehouses w ON w.id = sr.warehouse_id
       JOIN zones z ON z.id = sr.zone_id
       LEFT JOIN users u ON u.id = sr.recorded_by
       WHERE sr.id = ?`,
    )
    .get(id);
  return mapReading(r);
}

export function listReadings({ warehouseId, zoneId, source, from, to, limit = 200 } = {}, actor) {
  const allowed = allowedWarehouseIds(actor);
  if (warehouseId) assertWarehouseAccess(actor, warehouseId);
  if (allowed !== null && allowed.length === 0) return [];

  const where = [];
  const params = [];
  if (warehouseId) {
    where.push('sr.warehouse_id = ?');
    params.push(warehouseId);
  } else if (allowed !== null) {
    where.push(`sr.warehouse_id IN (${allowed.map(() => '?').join(',')})`);
    params.push(...allowed);
  }
  if (zoneId) {
    where.push('sr.zone_id = ?');
    params.push(zoneId);
  }
  if (source) {
    where.push('sr.source = ?');
    params.push(source);
  }
  if (from) {
    where.push('sr.measured_at >= ?');
    params.push(from);
  }
  if (to) {
    where.push('sr.measured_at <= ?');
    params.push(to);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  return db()
    .prepare(
      `SELECT sr.*, sd.code AS device_code, w.code AS warehouse_code, z.code AS zone_code, z.name AS zone_name,
              u.full_name AS recorded_by_name
       FROM sensor_readings sr
       LEFT JOIN sensor_devices sd ON sd.id = sr.device_id
       JOIN warehouses w ON w.id = sr.warehouse_id
       JOIN zones z ON z.id = sr.zone_id
       LEFT JOIN users u ON u.id = sr.recorded_by
       ${w}
       ORDER BY sr.measured_at DESC, sr.id DESC
       LIMIT ?`,
    )
    .all(...params, Math.min(Number(limit) || 200, 1000))
    .map(mapReading);
}

export function getSensorAlertsAndTasks({ warehouseId } = {}, actor) {
  const allowed = allowedWarehouseIds(actor);
  if (warehouseId) assertWarehouseAccess(actor, warehouseId);
  if (allowed !== null && allowed.length === 0) {
    return { manualTasks: [], thresholdAlerts: [], signalEvents: [], lostDevices: [] };
  }

  const whCond = (col) =>
    warehouseId
      ? { sql: `${col} = ?`, params: [warehouseId] }
      : allowed !== null
        ? { sql: `${col} IN (${allowed.map(() => '?').join(',')})`, params: allowed }
        : { sql: '1 = 1', params: [] };

  const cTask = whCond('t.warehouse_id');
  const manualTasks = db()
    .prepare(
      `SELECT t.*, w.code AS warehouse_code, w.name AS warehouse_name, z.code AS zone_code, z.name AS zone_name,
              sd.code AS device_code, ku.full_name AS keeper_name
       FROM manual_reading_tasks t
       JOIN warehouses w ON w.id = t.warehouse_id
       JOIN zones z ON z.id = t.zone_id
       LEFT JOIN sensor_devices sd ON sd.id = t.device_id
       LEFT JOIN users ku ON ku.id = w.keeper_user_id
       WHERE ${cTask.sql}
       ORDER BY CASE WHEN t.status = 'open' THEN 0 ELSE 1 END, t.due_at ASC, t.id DESC
       LIMIT 100`,
    )
    .all(...cTask.params)
    .map((r) => ({
      id: r.id,
      warehouseId: r.warehouse_id,
      warehouseCode: r.warehouse_code,
      warehouseName: r.warehouse_name,
      zoneId: r.zone_id,
      zoneCode: r.zone_code,
      zoneName: r.zone_name,
      deviceId: r.device_id,
      deviceCode: r.device_code,
      keeperName: r.keeper_name ?? null,
      startedAt: r.started_at,
      dueAt: r.due_at,
      completedAt: r.completed_at,
      completedReadingId: r.completed_reading_id,
      escalatedAt: r.escalated_at,
      isEscalated: !!r.escalated_at,
      status: r.status,
    }));

  const cRead = whCond('sr.warehouse_id');
  const thresholdAlerts = db()
    .prepare(
      `SELECT sr.*, sd.code AS device_code, w.code AS warehouse_code, z.code AS zone_code, z.name AS zone_name,
              u.full_name AS recorded_by_name
       FROM sensor_readings sr
       LEFT JOIN sensor_devices sd ON sd.id = sr.device_id
       JOIN warehouses w ON w.id = sr.warehouse_id
       JOIN zones z ON z.id = sr.zone_id
       LEFT JOIN users u ON u.id = sr.recorded_by
       WHERE ${cRead.sql} AND sr.is_anomaly = 0 AND (sr.is_temp_alert = 1 OR sr.is_humidity_alert = 1)
       ORDER BY sr.measured_at DESC, sr.id DESC
       LIMIT 100`,
    )
    .all(...cRead.params)
    .map(mapReading);

  const cEvt = whCond('e.warehouse_id');
  const signalEvents = db()
    .prepare(
      `SELECT e.*, sd.code AS device_code, w.code AS warehouse_code, z.code AS zone_code
       FROM sensor_signal_events e
       JOIN sensor_devices sd ON sd.id = e.device_id
       JOIN warehouses w ON w.id = e.warehouse_id
       JOIN zones z ON z.id = e.zone_id
       WHERE ${cEvt.sql}
       ORDER BY e.id DESC LIMIT 100`,
    )
    .all(...cEvt.params)
    .map((e) => ({
      id: e.id,
      deviceId: e.device_id,
      deviceCode: e.device_code,
      warehouseId: e.warehouse_id,
      warehouseCode: e.warehouse_code,
      zoneId: e.zone_id,
      zoneCode: e.zone_code,
      eventType: e.event_type,
      startedAt: e.started_at,
      endedAt: e.ended_at,
      note: e.note,
    }));

  const lostDevices = listDevices({ warehouseId, status: 'active' }, actor).filter((d) => d.isSignalLost);

  return { manualTasks, thresholdAlerts, signalEvents, lostDevices };
}
