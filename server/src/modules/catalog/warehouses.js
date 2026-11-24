import { ruleViolation, notFound } from '../../core/errors/index.js';
import { binHasStock, binStockMap } from '../../core/usage.js';
import { fromMilli, toMilli } from '../../core/qty.js';
import { NOW, tx, db, assertUniqueCode, mustGet, mustBeActiveRef, setStatus, audit, searchWhere } from './common.js';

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
  const id = Number(
    db()
      .prepare('INSERT INTO warehouses (code, name, address, type, keeper_user_id, created_by) VALUES (?, ?, ?, ?, ?, ?)')
      .run(input.code, input.name, input.address, input.type, input.keeperUserId, actor.id).lastInsertRowid,
  );
  const after = getWarehouse(id);
  audit(actor, ip, 'WAREHOUSE_CREATE', 'warehouses', id, undefined, after);
  return after;
}

export function updateWarehouse(id, input, actor, ip) {
  const before = getWarehouse(id);
  assertUniqueCode('warehouses', input.code, { exceptId: id, label: 'Mã kho' });
  checkKeeper(input.keeperUserId);
  db()
    .prepare(`UPDATE warehouses SET code = ?, name = ?, address = ?, type = ?, keeper_user_id = ?, updated_at = ${NOW}, updated_by = ? WHERE id = ?`)
    .run(input.code, input.name, input.address, input.type, input.keeperUserId, actor.id, id);
  const after = getWarehouse(id);
  audit(actor, ip, 'WAREHOUSE_UPDATE', 'warehouses', id, before, after);
  return after;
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
  mustBeActiveRef('warehouses', input.warehouseId, 'Kho', 'warehouseId');
  assertUniqueCode('zones', input.code, { scopeCol: 'warehouse_id', scopeVal: input.warehouseId, label: 'Mã khu' });
  const id = tx(() => {
    const newId = Number(
      db()
        .prepare('INSERT INTO zones (warehouse_id, code, name, type, created_by) VALUES (?, ?, ?, ?, ?)')
        .run(input.warehouseId, input.code, input.name, input.type, actor.id).lastInsertRowid,
    );
    saveZoneGroups(newId, input.itemGroupIds);
    return newId;
  });
  const after = getZone(id);
  audit(actor, ip, 'ZONE_CREATE', 'zones', id, undefined, after);
  return after;
}

export function updateZone(id, input, actor, ip) {
  const before = getZone(id);
  if (input.warehouseId !== before.warehouseId) {
    throw ruleViolation('ZONE_MOVE', 'Không chuyển khu sang kho khác.', [{ field: 'warehouseId', message: 'Không chuyển khu sang kho khác.' }]);
  }
  assertUniqueCode('zones', input.code, { exceptId: id, scopeCol: 'warehouse_id', scopeVal: before.warehouseId, label: 'Mã khu' });
  tx(() => {
    db()
      .prepare(`UPDATE zones SET code = ?, name = ?, type = ?, updated_at = ${NOW}, updated_by = ? WHERE id = ?`)
      .run(input.code, input.name, input.type, actor.id, id);
    saveZoneGroups(id, input.itemGroupIds);
  });
  const after = getZone(id);
  audit(actor, ip, 'ZONE_UPDATE', 'zones', id, before, after);
  return after;
}

export const setZoneStatus = (id, status, actor, ip) => setStatus('zones', id, status, actor, ip, 'khu');

// ---------- Ô ----------

const mapBin = (r, stock) => ({
  id: r.id,
  zoneId: r.zone_id,
  warehouseId: r.warehouse_id,
  warehouseCode: r.warehouse_code,
  zoneCode: r.zone_code,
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

const BIN_SELECT = `SELECT b.*, w.code AS warehouse_code, z.code AS zone_code
  FROM bins b JOIN zones z ON z.id = b.zone_id JOIN warehouses w ON w.id = b.warehouse_id`;

export function getBin(id) {
  const r = db().prepare(`${BIN_SELECT} WHERE b.id = ?`).get(id);
  if (!r) throw notFound('Không tìm thấy ô.');
  return mapBin(r, binStockMap());
}

export function listBins({ warehouseId, zoneId, q, status }) {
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
  return db().prepare(`${BIN_SELECT} ${w} ORDER BY w.code, z.code, b.code`).all(...params).map((r) => mapBin(r, stock));
}

export function createBin(input, actor, ip) {
  const zone = mustBeActiveRef('zones', input.zoneId, 'Khu', 'zoneId');
  const z = mustGet('zones', zone.id, 'khu');
  assertUniqueCode('bins', input.code, { scopeCol: 'warehouse_id', scopeVal: z.warehouse_id, label: 'Mã ô' });
  const id = Number(
    db()
      .prepare(
        `INSERT INTO bins (zone_id, warehouse_id, code, bin_type, capacity_milli, capacity_unit, allow_mixed_items, allow_mixed_lots, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        actor.id,
      ).lastInsertRowid,
  );
  const after = getBin(id);
  audit(actor, ip, 'BIN_CREATE', 'bins', id, undefined, after);
  return after;
}

export function updateBin(id, input, actor, ip) {
  const before = getBin(id);
  const z = mustGet('zones', input.zoneId, 'khu');
  if (z.warehouse_id !== before.warehouseId) {
    throw ruleViolation('BIN_MOVE', 'Chỉ chuyển ô sang khu khác trong cùng kho.', [{ field: 'zoneId', message: 'Khu phải thuộc cùng kho.' }]);
  }
  if (z.id !== before.zoneId && binHasStock(id)) {
    throw ruleViolation('BR-V3_BIN_HAS_STOCK', 'Ô đang có tồn, không chuyển khu được.');
  }
  assertUniqueCode('bins', input.code, { exceptId: id, scopeCol: 'warehouse_id', scopeVal: before.warehouseId, label: 'Mã ô' });
  db()
    .prepare(
      `UPDATE bins SET zone_id = ?, code = ?, bin_type = ?, capacity_milli = ?, capacity_unit = ?, allow_mixed_items = ?,
         allow_mixed_lots = ?, updated_at = ${NOW}, updated_by = ? WHERE id = ?`,
    )
    .run(z.id, input.code, input.binType, toMilli(input.capacity), input.capacityUnit, input.allowMixedItems ? 1 : 0, input.allowMixedLots ? 1 : 0, actor.id, id);
  const after = getBin(id);
  audit(actor, ip, 'BIN_UPDATE', 'bins', id, before, after);
  return after;
}

/** Khóa / mở / ngừng theo dõi ô. BR-V3: ô đang có tồn không khóa, không ngừng được. */
export function setBinStatus(id, status, actor, ip) {
  getBin(id);
  if (status !== 'active' && binHasStock(id)) {
    throw ruleViolation('BR-V3_BIN_HAS_STOCK', 'Ô đang có tồn, không khóa hoặc ngừng theo dõi được.');
  }
  setStatus('bins', id, status, actor, ip, 'ô');
}

/** Cây khu – ô của một kho. */
export function warehouseTree(warehouseId) {
  const warehouse = getWarehouse(warehouseId);
  const zones = db().prepare('SELECT * FROM zones WHERE warehouse_id = ? ORDER BY code').all(warehouseId);
  const bins = listBins({ warehouseId });
  const groupsByZone = new Map();
  for (const r of db().prepare('SELECT zig.* FROM zone_item_groups zig JOIN zones z ON z.id = zig.zone_id WHERE z.warehouse_id = ?').all(warehouseId)) {
    if (!groupsByZone.has(r.zone_id)) groupsByZone.set(r.zone_id, []);
    groupsByZone.get(r.zone_id).push(r.item_group_id);
  }
  return {
    ...warehouse,
    zones: zones.map((z) => ({ ...mapZone(z, groupsByZone.get(z.id) ?? []), bins: bins.filter((b) => b.zoneId === z.id) })),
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
