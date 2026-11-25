import { ruleViolation, notFound } from '../../core/errors/index.js';
import { binHasStock, binHasTransactions, binStockMap, warehouseHasOpenDocs, warehouseHasStock } from '../../core/usage.js';
import { fromMilli, toMilli } from '../../core/qty.js';
import {
  WAREHOUSE_TYPE_COLORS,
  ZONE_TYPE_COLORS,
  parseConditions,
  serializeConditions,
} from '../../core/storageConditions.js';
import {
  assertBinFitsRack,
  assertDoorsAndAislesInsideWarehouse,
  assertFloorBinGeometry,
  assertRackGeometry,
  assertZoneGeometry,
  rackFootprint,
  rectInside,
  warehouseBounds,
  zoneFootprint,
} from '../../core/layoutGeometry.js';
import { NOW, tx, db, assertUniqueCode, mustGet, mustBeActiveRef, setStatus, audit, searchWhere } from './common.js';

function parseJsonArr(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

// ---------- Kho ----------

const mapWarehouse = (r) => ({
  id: r.id,
  code: r.code,
  name: r.name,
  address: r.address,
  type: r.type,
  keeperUserId: r.keeper_user_id,
  keeperName: r.keeper_name ?? null,
  status: r.status,
  lengthCm: r.length_cm ?? null,
  widthCm: r.width_cm ?? null,
  displayColor: r.display_color || WAREHOUSE_TYPE_COLORS[r.type] || '#1677ff',
  storageConditions: parseConditions(r.storage_conditions_json),
  designTempMax: r.design_temp_max ?? null,
  designHumidityMax: r.design_humidity_max ?? null,
  doors: parseJsonArr(r.doors_json),
  aisles: parseJsonArr(r.aisles_json),
  zoneCount: r.zone_count ?? undefined,
  binCount: r.bin_count ?? undefined,
});

/** `allowed` = danh sách id kho được xem, null = mọi kho. */
export function listWarehouses(filters, allowed = null) {
  const { where, params } = searchWhere(filters, 'w');
  if (allowed) {
    where.push(`w.id IN (${allowed.map(() => '?').join(',') || 'NULL'})`);
    params.push(...allowed);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  return db()
    .prepare(
      `SELECT w.*, u.full_name AS keeper_name,
        (SELECT COUNT(*) FROM zones z WHERE z.warehouse_id = w.id AND z.status = 'active') AS zone_count,
        (SELECT COUNT(*) FROM bins b WHERE b.warehouse_id = w.id AND b.status <> 'inactive') AS bin_count
       FROM warehouses w LEFT JOIN users u ON u.id = w.keeper_user_id ${w} ORDER BY w.code`,
    )
    .all(...params)
    .map(mapWarehouse);
}

export function getWarehouse(id) {
  const r = db()
    .prepare('SELECT w.*, u.full_name AS keeper_name FROM warehouses w LEFT JOIN users u ON u.id = w.keeper_user_id WHERE w.id = ?')
    .get(id);
  if (!r) throw notFound('Không tìm thấy kho.');
  return mapWarehouse(r);
}

function checkKeeper(userId) {
  if (!userId) return;
  const u = db().prepare("SELECT 1 FROM users WHERE id = ? AND status = 'active'").get(userId);
  if (!u) throw ruleViolation('INVALID_REF', 'Thủ kho phụ trách không hợp lệ.', [{ field: 'keeperUserId', message: 'Người dùng không tồn tại hoặc đã khóa.' }]);
}

export function createWarehouse(input, actor, ip) {
  assertUniqueCode('warehouses', input.code, { label: 'Mã kho' });
  checkKeeper(input.keeperUserId);
  const doors = input.doors ?? [];
  const aisles = input.aisles ?? [];
  const bounds = warehouseBounds(input);
  assertDoorsAndAislesInsideWarehouse(bounds, doors, aisles);

  return tx(() => {
    const id = Number(
      db()
        .prepare(
          `INSERT INTO warehouses
            (code, name, address, type, keeper_user_id, length_cm, width_cm, display_color,
             storage_conditions_json, design_temp_max, design_humidity_max, doors_json, aisles_json, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.code,
          input.name,
          input.address,
          input.type,
          input.keeperUserId,
          input.lengthCm ?? null,
          input.widthCm ?? null,
          input.displayColor || WAREHOUSE_TYPE_COLORS[input.type] || '',
          serializeConditions(input.storageConditions),
          input.designTempMax ?? null,
          input.designHumidityMax ?? null,
          JSON.stringify(doors),
          JSON.stringify(aisles),
          actor.id,
        ).lastInsertRowid,
    );
    const after = getWarehouse(id);
    audit(actor, ip, 'WAREHOUSE_CREATE', 'warehouses', id, undefined, after);
    return after;
  });
}

export function updateWarehouse(id, input, actor, ip) {
  const before = getWarehouse(id);
  assertUniqueCode('warehouses', input.code, { exceptId: id, label: 'Mã kho' });
  checkKeeper(input.keeperUserId);

  // Phần D4: Đổi loại kho chỉ được khi kho không còn tồn và không có phiếu đang mở
  if (input.type !== before.type) {
    if (warehouseHasStock(id) || warehouseHasOpenDocs(id)) {
      throw ruleViolation(
        'BR-WH4_WAREHOUSE_TYPE_LOCKED',
        `Kho "${before.code}" vẫn còn tồn kho hoặc đang có chứng từ mở, không thể đổi loại kho.`,
        [{ field: 'type', message: 'Chỉ đổi loại kho khi kho không còn tồn và không có phiếu đang mở.' }],
      );
    }
  }

  const doors = input.doors !== undefined ? input.doors : before.doors;
  const aisles = input.aisles !== undefined ? input.aisles : before.aisles;
  const nextLen = input.lengthCm !== undefined ? input.lengthCm : before.lengthCm;
  const nextWid = input.widthCm !== undefined ? input.widthCm : before.widthCm;
  const nextBounds = warehouseBounds({ lengthCm: nextLen, widthCm: nextWid });

  // A1: Không thu nhỏ kho làm đối tượng bên trong (khu, kệ, ô sàn, cửa, lối đi) nằm ra ngoài
  if (nextBounds) {
    const activeZones = db().prepare("SELECT * FROM zones WHERE warehouse_id = ? AND status = 'active'").all(id);
    for (const z of activeZones) {
      const zRect = zoneFootprint(z);
      if (zRect && !rectInside(zRect, nextBounds)) {
        throw ruleViolation(
          'BR-LY4_SHRINK_VIOLATION',
          `Không thể thu nhỏ kho "${before.code}" xuống ${nextLen}×${nextWid} cm vì khu "${z.code}" sẽ nằm ngoài mặt bằng kho.`,
          [{ field: 'lengthCm', message: `Khu "${z.code}" nằm ngoài kích thước mới.` }],
        );
      }
    }
    const activeRacks = db().prepare("SELECT * FROM racks WHERE warehouse_id = ? AND status = 'active'").all(id);
    for (const r of activeRacks) {
      const rRect = rackFootprint(r);
      if (!rectInside(rRect, nextBounds)) {
        throw ruleViolation(
          'BR-LY4_SHRINK_VIOLATION',
          `Không thể thu nhỏ kho "${before.code}" vì kệ "${r.code}" sẽ nằm ngoài mặt bằng kho.`,
          [{ field: 'lengthCm', message: `Kệ "${r.code}" nằm ngoài kích thước mới.` }],
        );
      }
    }
    const floorBins = db()
      .prepare("SELECT * FROM bins WHERE warehouse_id = ? AND rack_id IS NULL AND status <> 'inactive' AND x_cm IS NOT NULL AND y_cm IS NOT NULL AND width_cm IS NOT NULL AND depth_cm IS NOT NULL")
      .all(id);
    for (const fb of floorBins) {
      if (!rectInside({ x: fb.x_cm, y: fb.y_cm, w: fb.width_cm, h: fb.depth_cm }, nextBounds)) {
        throw ruleViolation(
          'BR-LY4_SHRINK_VIOLATION',
          `Không thể thu nhỏ kho "${before.code}" vì ô sàn "${fb.code}" sẽ nằm ngoài mặt bằng kho.`,
          [{ field: 'lengthCm', message: `Ô sàn "${fb.code}" nằm ngoài kích thước mới.` }],
        );
      }
    }
    assertDoorsAndAislesInsideWarehouse(nextBounds, doors, aisles);
  }

  return tx(() => {
    db()
      .prepare(
        `UPDATE warehouses
         SET code = ?, name = ?, address = ?, type = ?, keeper_user_id = ?,
             length_cm = ?, width_cm = ?, display_color = ?,
             storage_conditions_json = ?, design_temp_max = ?, design_humidity_max = ?,
             doors_json = ?, aisles_json = ?,
             updated_at = ${NOW}, updated_by = ?
         WHERE id = ?`,
      )
      .run(
        input.code,
        input.name,
        input.address,
        input.type,
        input.keeperUserId,
        nextLen ?? null,
        nextWid ?? null,
        input.displayColor || (input.type !== before.type ? WAREHOUSE_TYPE_COLORS[input.type] : before.displayColor) || '',
        serializeConditions(input.storageConditions),
        input.designTempMax ?? null,
        input.designHumidityMax ?? null,
        JSON.stringify(doors),
        JSON.stringify(aisles),
        actor.id,
        id,
      );
    const after = getWarehouse(id);
    audit(actor, ip, 'WAREHOUSE_UPDATE', 'warehouses', id, before, after);
    return after;
  });
}

export const setWarehouseStatus = (id, status, actor, ip) => setStatus('warehouses', id, status, actor, ip, 'kho');

// ---------- Khu ----------

const mapZone = (r, groups = []) => ({
  id: r.id,
  warehouseId: r.warehouse_id,
  code: r.code,
  name: r.name,
  type: r.type,
  status: r.status,
  itemGroupIds: groups,
  xCm: r.x_cm ?? null,
  yCm: r.y_cm ?? null,
  lengthCm: r.length_cm ?? null,
  widthCm: r.width_cm ?? null,
  displayColor: r.display_color || ZONE_TYPE_COLORS[r.type] || '#95de64',
  storageConditions: parseConditions(r.storage_conditions_json),
  designTempMax: r.design_temp_max ?? null,
  designHumidityMax: r.design_humidity_max ?? null,
});

function zoneGroups(zoneId) {
  return db().prepare('SELECT item_group_id FROM zone_item_groups WHERE zone_id = ? ORDER BY 1').pluck().all(zoneId);
}

export function getZone(id) {
  return mapZone(mustGet('zones', id, 'khu'), zoneGroups(id));
}

function saveZoneGroups(zoneId, ids) {
  for (const gid of ids) mustBeActiveRef('item_groups', gid, 'Nhóm hàng', 'itemGroupIds');
  db().prepare('DELETE FROM zone_item_groups WHERE zone_id = ?').run(zoneId);
  const ins = db().prepare('INSERT OR IGNORE INTO zone_item_groups (zone_id, item_group_id) VALUES (?, ?)');
  for (const gid of ids) ins.run(zoneId, gid);
}

export function createZone(input, actor, ip) {
  // Phần D1: Loại khu "cách ly" (quarantine) giữ dữ liệu cũ, không cho tạo mới
  if (input.type === 'quarantine') {
    throw ruleViolation(
      'BR-WH3_QUARANTINE_ZONE_DEPRECATED',
      'Loại khu "Cách ly" đã được thay thế bằng loại kho "Kho xử lý", không cho phép tạo mới khu cách ly.',
      [{ field: 'type', message: 'Không tạo mới khu loại Cách ly; hãy dùng Kho xử lý.' }],
    );
  }
  mustBeActiveRef('warehouses', input.warehouseId, 'Kho', 'warehouseId');
  assertUniqueCode('zones', input.code, { scopeCol: 'warehouse_id', scopeVal: input.warehouseId, label: 'Mã khu' });

  const wh = mustGet('warehouses', input.warehouseId, 'kho');
  const zRect = zoneFootprint(input);
  const otherZones = db().prepare("SELECT * FROM zones WHERE warehouse_id = ? AND status = 'active'").all(input.warehouseId);
  assertZoneGeometry(zRect, warehouseBounds(wh), otherZones, `"${input.code}"`);

  return tx(() => {
    const newId = Number(
      db()
        .prepare(
          `INSERT INTO zones
            (warehouse_id, code, name, type, x_cm, y_cm, length_cm, width_cm, display_color,
             storage_conditions_json, design_temp_max, design_humidity_max, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.warehouseId,
          input.code,
          input.name,
          input.type,
          input.xCm ?? null,
          input.yCm ?? null,
          input.lengthCm ?? null,
          input.widthCm ?? null,
          input.displayColor || ZONE_TYPE_COLORS[input.type] || '',
          serializeConditions(input.storageConditions),
          input.designTempMax ?? null,
          input.designHumidityMax ?? null,
          actor.id,
        ).lastInsertRowid,
    );
    saveZoneGroups(newId, input.itemGroupIds);
    const after = getZone(newId);
    audit(actor, ip, 'ZONE_CREATE', 'zones', newId, undefined, after);
    return after;
  });
}

export function updateZone(id, input, actor, ip) {
  const before = getZone(id);
  if (input.warehouseId !== before.warehouseId) {
    throw ruleViolation('ZONE_MOVE', 'Không chuyển khu sang kho khác.', [{ field: 'warehouseId', message: 'Không chuyển khu sang kho khác.' }]);
  }
  if (input.type === 'quarantine' && before.type !== 'quarantine') {
    throw ruleViolation(
      'BR-WH3_QUARANTINE_ZONE_DEPRECATED',
      'Không thể đổi khu sang loại "Cách ly" (đã thay thế bằng Kho xử lý).',
      [{ field: 'type', message: 'Không dùng loại khu Cách ly.' }],
    );
  }
  assertUniqueCode('zones', input.code, { exceptId: id, scopeCol: 'warehouse_id', scopeVal: before.warehouseId, label: 'Mã khu' });

  const wh = mustGet('warehouses', before.warehouseId, 'kho');
  const zRect = zoneFootprint(input);
  const otherZones = db()
    .prepare("SELECT * FROM zones WHERE warehouse_id = ? AND id <> ? AND status = 'active'")
    .all(before.warehouseId, id);
  assertZoneGeometry(zRect, warehouseBounds(wh), otherZones, `"${input.code}"`);

  // A1: Không thu nhỏ / dịch chuyển khu làm kệ hoặc ô sàn bên trong nằm ra ngoài
  if (zRect) {
    const racks = db().prepare("SELECT * FROM racks WHERE zone_id = ? AND status = 'active'").all(id);
    for (const r of racks) {
      if (!rectInside(rackFootprint(r), zRect)) {
        throw ruleViolation(
          'BR-LY4_SHRINK_VIOLATION',
          `Không thể thu nhỏ/dịch chuyển khu "${before.code}" vì kệ "${r.code}" sẽ nằm ngoài phạm vi khu.`,
          [{ field: 'lengthCm', message: `Kệ "${r.code}" nằm ngoài phạm vi khu mới.` }],
        );
      }
    }
    const floorBins = db()
      .prepare("SELECT * FROM bins WHERE zone_id = ? AND rack_id IS NULL AND status <> 'inactive' AND x_cm IS NOT NULL AND y_cm IS NOT NULL AND width_cm IS NOT NULL AND depth_cm IS NOT NULL")
      .all(id);
    for (const fb of floorBins) {
      if (!rectInside({ x: fb.x_cm, y: fb.y_cm, w: fb.width_cm, h: fb.depth_cm }, zRect)) {
        throw ruleViolation(
          'BR-LY4_SHRINK_VIOLATION',
          `Không thể thu nhỏ/dịch chuyển khu "${before.code}" vì ô sàn "${fb.code}" sẽ nằm ngoài phạm vi khu.`,
          [{ field: 'lengthCm', message: `Ô sàn "${fb.code}" nằm ngoài phạm vi khu mới.` }],
        );
      }
    }
  }

  return tx(() => {
    db()
      .prepare(
        `UPDATE zones
         SET code = ?, name = ?, type = ?,
             x_cm = ?, y_cm = ?, length_cm = ?, width_cm = ?, display_color = ?,
             storage_conditions_json = ?, design_temp_max = ?, design_humidity_max = ?,
             updated_at = ${NOW}, updated_by = ?
         WHERE id = ?`,
      )
      .run(
        input.code,
        input.name,
        input.type,
        input.xCm ?? null,
        input.yCm ?? null,
        input.lengthCm ?? null,
        input.widthCm ?? null,
        input.displayColor || before.displayColor || ZONE_TYPE_COLORS[input.type] || '',
        serializeConditions(input.storageConditions),
        input.designTempMax ?? null,
        input.designHumidityMax ?? null,
        actor.id,
        id,
      );
    saveZoneGroups(id, input.itemGroupIds);
    const after = getZone(id);
    audit(actor, ip, 'ZONE_UPDATE', 'zones', id, before, after);
    return after;
  });
}

export const setZoneStatus = (id, status, actor, ip) => setStatus('zones', id, status, actor, ip, 'khu');

// ---------- Kệ (A1 – bảng `racks`) ----------

const RACK_SELECT = `SELECT r.*, w.code AS warehouse_code, z.code AS zone_code, z.name AS zone_name
  FROM racks r
  JOIN zones z ON z.id = r.zone_id
  JOIN warehouses w ON w.id = r.warehouse_id`;

const mapRack = (r) => ({
  id: r.id,
  warehouseId: r.warehouse_id,
  warehouseCode: r.warehouse_code,
  zoneId: r.zone_id,
  zoneCode: r.zone_code,
  zoneName: r.zone_name,
  code: r.code,
  xCm: r.x_cm,
  yCm: r.y_cm,
  lengthCm: r.length_cm,
  depthCm: r.depth_cm,
  orientation: r.orientation,
  heightCm: r.height_cm,
  levels: r.levels,
  baysPerLevel: r.bays_per_level,
  status: r.status,
  qrCode: `RCK:${r.warehouse_code}/${r.code}`,
});

export function getRack(id) {
  const r = db().prepare(`${RACK_SELECT} WHERE r.id = ?`).get(id);
  if (!r) throw notFound('Không tìm thấy kệ.');
  return mapRack(r);
}

export function listRacks({ warehouseId, zoneId, status } = {}) {
  const where = [];
  const params = [];
  if (warehouseId) {
    where.push('r.warehouse_id = ?');
    params.push(warehouseId);
  }
  if (zoneId) {
    where.push('r.zone_id = ?');
    params.push(zoneId);
  }
  if (status) {
    where.push('r.status = ?');
    params.push(status);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  return db().prepare(`${RACK_SELECT} ${w} ORDER BY w.code, z.code, r.code`).all(...params).map(mapRack);
}

export function createRack(input, actor, ip) {
  const zone = mustBeActiveRef('zones', input.zoneId, 'Khu', 'zoneId');
  const z = mustGet('zones', zone.id, 'khu');
  const wh = mustGet('warehouses', z.warehouse_id, 'kho');
  assertUniqueCode('racks', input.code, { scopeCol: 'warehouse_id', scopeVal: z.warehouse_id, label: 'Mã kệ' });

  const otherRacks = db().prepare("SELECT * FROM racks WHERE warehouse_id = ? AND status = 'active'").all(z.warehouse_id);
  assertRackGeometry(input, z, warehouseBounds(wh), otherRacks);

  return tx(() => {
    const id = Number(
      db()
        .prepare(
          `INSERT INTO racks
            (warehouse_id, zone_id, code, x_cm, y_cm, length_cm, depth_cm, orientation, height_cm, levels, bays_per_level, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          z.warehouse_id,
          z.id,
          input.code,
          input.xCm,
          input.yCm,
          input.lengthCm,
          input.depthCm,
          input.orientation,
          input.heightCm,
          input.levels,
          input.baysPerLevel,
          actor.id,
        ).lastInsertRowid,
    );
    const after = getRack(id);
    audit(actor, ip, 'RACK_CREATE', 'racks', id, undefined, after);
    return after;
  });
}

export function updateRack(id, input, actor, ip) {
  const before = getRack(id);
  const z = mustGet('zones', input.zoneId, 'khu');
  if (z.warehouse_id !== before.warehouseId) {
    throw ruleViolation('RACK_MOVE', 'Không chuyển kệ sang kho khác.', [{ field: 'zoneId', message: 'Khu phải thuộc cùng kho.' }]);
  }
  assertUniqueCode('racks', input.code, { exceptId: id, scopeCol: 'warehouse_id', scopeVal: before.warehouseId, label: 'Mã kệ' });

  const wh = mustGet('warehouses', before.warehouseId, 'kho');
  const otherRacks = db()
    .prepare("SELECT * FROM racks WHERE warehouse_id = ? AND id <> ? AND status = 'active'")
    .all(before.warehouseId, id);
  assertRackGeometry(input, z, warehouseBounds(wh), otherRacks);

  // A1: Không thu nhỏ kệ làm ô bên trong vượt số tầng/số ngăn/kích thước
  const rackBins = db().prepare("SELECT * FROM bins WHERE rack_id = ? AND status <> 'inactive'").all(id);
  const nextRackSim = {
    code: input.code,
    length_cm: input.lengthCm,
    depth_cm: input.depthCm,
    height_cm: input.heightCm,
    levels: input.levels,
    bays_per_level: input.baysPerLevel,
  };
  for (const b of rackBins) {
    if (z.id !== before.zoneId && (binHasStock(b.id) || binHasTransactions(b.id))) {
      throw ruleViolation(
        'BR-LY2_BIN_IN_USE',
        `Kệ "${before.code}" có ô "${b.code}" đang có tồn hoặc đã phát sinh, không thể chuyển sang khu khác.`,
      );
    }
    try {
      assertBinFitsRack(b, nextRackSim);
    } catch (e) {
      throw ruleViolation('BR-LY4_SHRINK_VIOLATION', `Không thể thu nhỏ kệ "${before.code}": ${e.message}`, e.details);
    }
  }

  return tx(() => {
    db()
      .prepare(
        `UPDATE racks
         SET zone_id = ?, code = ?, x_cm = ?, y_cm = ?, length_cm = ?, depth_cm = ?,
             orientation = ?, height_cm = ?, levels = ?, bays_per_level = ?,
             updated_at = ${NOW}, updated_by = ?
         WHERE id = ?`,
      )
      .run(
        z.id,
        input.code,
        input.xCm,
        input.yCm,
        input.lengthCm,
        input.depthCm,
        input.orientation,
        input.heightCm,
        input.levels,
        input.baysPerLevel,
        actor.id,
        id,
      );
    if (z.id !== before.zoneId) {
      db().prepare(`UPDATE bins SET zone_id = ?, updated_at = ${NOW}, updated_by = ? WHERE rack_id = ?`).run(z.id, actor.id, id);
    }
    const after = getRack(id);
    audit(actor, ip, 'RACK_UPDATE', 'racks', id, before, after);
    return after;
  });
}

export function setRackStatus(id, status, actor, ip) {
  const before = getRack(id);
  if (status === 'inactive') {
    const rackBins = db().prepare("SELECT id, code FROM bins WHERE rack_id = ? AND status <> 'inactive'").all(id);
    const inUse = rackBins.filter((b) => binHasStock(b.id) || binHasTransactions(b.id));
    if (inUse.length > 0) {
      throw ruleViolation(
        'BR-LY2_BIN_IN_USE',
        `Kệ "${before.code}" còn ô đang có tồn hoặc đã phát sinh (${inUse.map((b) => b.code).join(', ')}), không thể ngừng theo dõi.`,
      );
    }
  }
  return setStatus('racks', id, status, actor, ip, 'kệ');
}

// ---------- Ô ----------

const mapBin = (r, stock) => ({
  id: r.id,
  zoneId: r.zone_id,
  warehouseId: r.warehouse_id,
  warehouseCode: r.warehouse_code,
  zoneCode: r.zone_code,
  rackId: r.rack_id ?? null,
  rackCode: r.rack_code ?? null,
  levelNo: r.level_no ?? null,
  bayNo: r.bay_no ?? null,
  xCm: r.x_cm ?? null,
  yCm: r.y_cm ?? null,
  widthCm: r.width_cm ?? null,
  depthCm: r.depth_cm ?? null,
  heightCm: r.height_cm ?? null,
  code: r.code,
  binType: r.bin_type,
  capacity: fromMilli(r.capacity_milli),
  capacityUnit: r.capacity_unit,
  status: r.status,
  // Trống / Đang dùng tính từ tồn kho (có từ GĐ3)
  occupancy: r.status === 'locked' ? 'locked' : stock?.get(r.id) ? 'in_use' : 'empty',
  allowMixedItems: !!r.allow_mixed_items,
  allowMixedLots: !!r.allow_mixed_lots,
  qrCode: `LOC:${r.warehouse_code}/${r.code}`,
});

const BIN_SELECT = `SELECT b.*, w.code AS warehouse_code, z.code AS zone_code, rk.code AS rack_code
  FROM bins b
  JOIN zones z ON z.id = b.zone_id
  JOIN warehouses w ON w.id = b.warehouse_id
  LEFT JOIN racks rk ON rk.id = b.rack_id`;

export function getBin(id) {
  const r = db().prepare(`${BIN_SELECT} WHERE b.id = ?`).get(id);
  if (!r) throw notFound('Không tìm thấy ô.');
  return mapBin(r, binStockMap());
}

export function listBins({ warehouseId, zoneId, rackId, q, status }) {
  const where = [];
  const params = [];
  if (warehouseId) {
    where.push('b.warehouse_id = ?');
    params.push(warehouseId);
  }
  if (zoneId) {
    where.push('b.zone_id = ?');
    params.push(zoneId);
  }
  if (rackId) {
    where.push('b.rack_id = ?');
    params.push(rackId);
  }
  if (q) {
    where.push('b.code LIKE ?');
    params.push(`%${q}%`);
  }
  if (status) {
    where.push('b.status = ?');
    params.push(status);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const stock = binStockMap();
  return db().prepare(`${BIN_SELECT} ${w} ORDER BY w.code, z.code, COALESCE(rk.code, ''), COALESCE(b.level_no, 0), COALESCE(b.bay_no, 0), b.code`).all(...params).map((r) => mapBin(r, stock));
}

function validateBinPlacement(input, zone, wh) {
  if (input.rackId) {
    const rack = mustGet('racks', input.rackId, 'kệ');
    if (rack.zone_id !== zone.id) {
      throw ruleViolation('INVALID_REF', `Kệ "${rack.code}" không thuộc khu "${zone.code}".`, [{ field: 'rackId', message: 'Kệ không thuộc khu đã chọn.' }]);
    }
    assertBinFitsRack(input, rack);
  } else {
    assertFloorBinGeometry(input, zone, warehouseBounds(wh));
  }
}

export function createBin(input, actor, ip) {
  const zone = mustBeActiveRef('zones', input.zoneId, 'Khu', 'zoneId');
  const z = mustGet('zones', zone.id, 'khu');
  const wh = mustGet('warehouses', z.warehouse_id, 'kho');
  assertUniqueCode('bins', input.code, { scopeCol: 'warehouse_id', scopeVal: z.warehouse_id, label: 'Mã ô' });
  validateBinPlacement(input, z, wh);

  return tx(() => {
    const id = Number(
      db()
        .prepare(
          `INSERT INTO bins
            (zone_id, warehouse_id, code, bin_type, capacity_milli, capacity_unit, allow_mixed_items, allow_mixed_lots,
             rack_id, level_no, bay_no, x_cm, y_cm, width_cm, depth_cm, height_cm, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          z.id,
          z.warehouse_id,
          input.code,
          input.binType,
          toMilli(input.capacity),
          input.capacityUnit,
          input.allowMixedItems ? 1 : 0,
          input.allowMixedLots ? 1 : 0,
          input.rackId ?? null,
          input.levelNo ?? null,
          input.bayNo ?? null,
          input.xCm ?? null,
          input.yCm ?? null,
          input.widthCm ?? null,
          input.depthCm ?? null,
          input.heightCm ?? null,
          actor.id,
        ).lastInsertRowid,
    );
    const after = getBin(id);
    audit(actor, ip, 'BIN_CREATE', 'bins', id, undefined, after);
    return after;
  });
}

export function updateBin(id, input, actor, ip) {
  const before = getBin(id);
  const z = mustGet('zones', input.zoneId, 'khu');
  const wh = mustGet('warehouses', before.warehouseId, 'kho');
  if (z.warehouse_id !== before.warehouseId) {
    throw ruleViolation('BIN_MOVE', 'Chỉ chuyển ô sang khu khác trong cùng kho.', [{ field: 'zoneId', message: 'Khu phải thuộc cùng kho.' }]);
  }

  // A1: Ô đang có tồn hoặc đã có phát sinh: không đổi mã, không chuyển sang kệ/khu khác (chỉ được đổi kích thước nếu vẫn hợp lệ)
  const hasStock = binHasStock(id);
  const hasTx = binHasTransactions(id);
  if (hasStock || hasTx) {
    if (z.id !== before.zoneId) {
      throw ruleViolation(
        hasStock ? 'BR-V3_BIN_HAS_STOCK' : 'BR-LY2_BIN_IN_USE',
        'Ô đang có tồn hoặc đã có phát sinh, không chuyển khu được.',
        [{ field: 'zoneId', message: 'Ô đã có tồn/phát sinh, không chuyển khu.' }],
      );
    }
    if ((input.rackId ?? null) !== (before.rackId ?? null)) {
      throw ruleViolation('BR-LY2_BIN_IN_USE', 'Ô đang có tồn hoặc đã có phát sinh, không chuyển sang kệ khác được.', [
        { field: 'rackId', message: 'Ô đã có tồn/phát sinh, không chuyển kệ.' },
      ]);
    }
    if (input.code.toLowerCase() !== before.code.toLowerCase()) {
      throw ruleViolation('BR-LY2_BIN_IN_USE', 'Ô đang có tồn hoặc đã có phát sinh, không được đổi mã ô.', [
        { field: 'code', message: 'Ô đã có tồn/phát sinh, không đổi mã.' },
      ]);
    }
  }

  assertUniqueCode('bins', input.code, { exceptId: id, scopeCol: 'warehouse_id', scopeVal: before.warehouseId, label: 'Mã ô' });
  validateBinPlacement(input, z, wh);

  return tx(() => {
    db()
      .prepare(
        `UPDATE bins
         SET zone_id = ?, code = ?, bin_type = ?, capacity_milli = ?, capacity_unit = ?,
             allow_mixed_items = ?, allow_mixed_lots = ?,
             rack_id = ?, level_no = ?, bay_no = ?, x_cm = ?, y_cm = ?, width_cm = ?, depth_cm = ?, height_cm = ?,
             updated_at = ${NOW}, updated_by = ?
         WHERE id = ?`,
      )
      .run(
        z.id,
        input.code,
        input.binType,
        toMilli(input.capacity),
        input.capacityUnit,
        input.allowMixedItems ? 1 : 0,
        input.allowMixedLots ? 1 : 0,
        input.rackId ?? null,
        input.levelNo ?? null,
        input.bayNo ?? null,
        input.xCm ?? null,
        input.yCm ?? null,
        input.widthCm ?? null,
        input.depthCm ?? null,
        input.heightCm ?? null,
        actor.id,
        id,
      );
    const after = getBin(id);
    audit(actor, ip, 'BIN_UPDATE', 'bins', id, before, after);
    return after;
  });
}

/** Khóa / mở / ngừng theo dõi ô. BR-V3: ô đang có tồn không khóa, không ngừng được. */
export function setBinStatus(id, status, actor, ip) {
  getBin(id);
  if (status !== 'active' && binHasStock(id)) {
    throw ruleViolation('BR-V3_BIN_HAS_STOCK', 'Ô đang có tồn, không khóa hoặc ngừng theo dõi được.');
  }
  if (status === 'inactive' && binHasTransactions(id)) {
    throw ruleViolation('BR-LY2_BIN_IN_USE', 'Ô đã có phát sinh, không ngừng theo dõi được khi chưa xử lý tồn/chứng từ.');
  }
  setStatus('bins', id, status, actor, ip, 'ô');
}

/** Cây khu – kệ – ô của một kho. */
export function warehouseTree(warehouseId) {
  const warehouse = getWarehouse(warehouseId);
  const zones = db().prepare('SELECT * FROM zones WHERE warehouse_id = ? ORDER BY code').all(warehouseId);
  const racks = listRacks({ warehouseId });
  const bins = listBins({ warehouseId });
  const groupsByZone = new Map();
  for (const r of db().prepare('SELECT zig.* FROM zone_item_groups zig JOIN zones z ON z.id = zig.zone_id WHERE z.warehouse_id = ?').all(warehouseId)) {
    if (!groupsByZone.has(r.zone_id)) groupsByZone.set(r.zone_id, []);
    groupsByZone.get(r.zone_id).push(r.item_group_id);
  }
  return {
    ...warehouse,
    racks,
    zones: zones.map((z) => ({
      ...mapZone(z, groupsByZone.get(z.id) ?? []),
      racks: racks.filter((rk) => rk.zoneId === z.id),
      bins: bins.filter((b) => b.zoneId === z.id),
    })),
  };
}

// ---------- Quyền theo kho ----------

export function getUserWarehouseIds(userId) {
  return db().prepare('SELECT warehouse_id FROM user_warehouses WHERE user_id = ? ORDER BY 1').pluck().all(userId);
}

export function setUserWarehouses(userId, warehouseIds, actor, ip) {
  mustGet('users', userId, 'người dùng');
  for (const wid of warehouseIds) mustGet('warehouses', wid, 'kho');
  const before = getUserWarehouseIds(userId);
  tx(() => {
    db().prepare('DELETE FROM user_warehouses WHERE user_id = ?').run(userId);
    const ins = db().prepare('INSERT OR IGNORE INTO user_warehouses (user_id, warehouse_id) VALUES (?, ?)');
    for (const wid of warehouseIds) ins.run(userId, wid);
  });
  const after = getUserWarehouseIds(userId);
  audit(actor, ip, 'USER_WAREHOUSES_UPDATE', 'users', userId, before, after);
  return after;
}
