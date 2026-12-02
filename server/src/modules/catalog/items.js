import fs from 'node:fs';
import path from 'node:path';
import { itemImageDir } from '../../core/itemImagePath.js';
import { assertBinMeetsItemStorage, parseConditions, serializeConditions } from '../../core/storageConditions.js';
import {
  PACK_TYPES,
  calcSuggestedMaxPacks,
  hasPackagingSpec,
  isBinPogLayoutManaged,
  resolveAndValidatePogLimits,
} from '../../core/pog.js';
import { notFound, ruleViolation, badRequest } from '../../core/errors/index.js';
import { itemHasTransactions } from '../../core/usage.js';
import { fromMilli, toMilli } from '../../core/qty.js';
import { NOW, tx, db, assertUniqueCode, mustGet, mustBeActiveRef, setStatus, audit, searchWhere } from './common.js';

// ---------- Nhóm vật tư (dạng cây) ----------

const mapGroup = (r) => ({ id: r.id, code: r.code, name: r.name, parentId: r.parent_id, status: r.status, itemCount: r.item_count ?? 0 });

export function listGroups() {
  return db()
    .prepare('SELECT g.*, (SELECT COUNT(*) FROM items i WHERE i.group_id = g.id) AS item_count FROM item_groups g ORDER BY g.code')
    .all()
    .map(mapGroup);
}

function assertNoCycle(id, parentId) {
  let cur = parentId;
  const seen = new Set();
  while (cur) {
    if (cur === id) {
      throw ruleViolation('GROUP_CYCLE', 'Nhóm cha không được là chính nó hoặc nhóm con của nó.', [{ field: 'parentId', message: 'Nhóm cha không hợp lệ.' }]);
    }
    if (seen.has(cur)) break;
    seen.add(cur);
    cur = db().prepare('SELECT parent_id FROM item_groups WHERE id = ?').pluck().get(cur);
  }
}

export function createGroup(input, actor, ip) {
  assertUniqueCode('item_groups', input.code, { label: 'Mã nhóm' });
  mustBeActiveRef('item_groups', input.parentId, 'Nhóm cha', 'parentId');
  const id = Number(
    db().prepare('INSERT INTO item_groups (code, name, parent_id, created_by) VALUES (?, ?, ?, ?)').run(input.code, input.name, input.parentId, actor.id)
      .lastInsertRowid,
  );
  const after = mapGroup(mustGet('item_groups', id, 'nhóm'));
  audit(actor, ip, 'ITEM_GROUP_CREATE', 'item_groups', id, undefined, after);
  return after;
}

export function updateGroup(id, input, actor, ip) {
  const before = mapGroup(mustGet('item_groups', id, 'nhóm'));
  assertUniqueCode('item_groups', input.code, { exceptId: id, label: 'Mã nhóm' });
  mustBeActiveRef('item_groups', input.parentId, 'Nhóm cha', 'parentId');
  assertNoCycle(id, input.parentId);
  db()
    .prepare(`UPDATE item_groups SET code = ?, name = ?, parent_id = ?, updated_at = ${NOW}, updated_by = ? WHERE id = ?`)
    .run(input.code, input.name, input.parentId, actor.id, id);
  const after = mapGroup(mustGet('item_groups', id, 'nhóm'));
  audit(actor, ip, 'ITEM_GROUP_UPDATE', 'item_groups', id, before, after);
  return after;
}

export const setGroupStatus = (id, status, actor, ip) => setStatus('item_groups', id, status, actor, ip, 'nhóm');

// ---------- Đơn vị tính ----------

const mapUnit = (r) => ({ id: r.id, code: r.code, name: r.name, status: r.status });

export function listUnits(filters) {
  const { where, params } = searchWhere(filters);
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  return db().prepare(`SELECT * FROM units ${w} ORDER BY code`).all(...params).map(mapUnit);
}

export function createUnit(input, actor, ip) {
  assertUniqueCode('units', input.code, { label: 'Mã đơn vị' });
  const id = Number(db().prepare('INSERT INTO units (code, name, created_by) VALUES (?, ?, ?)').run(input.code, input.name, actor.id).lastInsertRowid);
  const after = mapUnit(mustGet('units', id, 'đơn vị'));
  audit(actor, ip, 'UNIT_CREATE', 'units', id, undefined, after);
  return after;
}

export function updateUnit(id, input, actor, ip) {
  const before = mapUnit(mustGet('units', id, 'đơn vị'));
  assertUniqueCode('units', input.code, { exceptId: id, label: 'Mã đơn vị' });
  db().prepare(`UPDATE units SET code = ?, name = ?, updated_at = ${NOW}, updated_by = ? WHERE id = ?`).run(input.code, input.name, actor.id, id);
  const after = mapUnit(mustGet('units', id, 'đơn vị'));
  audit(actor, ip, 'UNIT_UPDATE', 'units', id, before, after);
  return after;
}

export const setUnitStatus = (id, status, actor, ip) => setStatus('units', id, status, actor, ip, 'đơn vị');

// ---------- Vật tư hàng hóa ----------

const ITEM_SELECT = `SELECT i.*, g.code AS group_code, g.name AS group_name, u.code AS unit_code, u.name AS unit_name,
    w.code AS warehouse_code, w.name AS warehouse_name
  FROM items i
  LEFT JOIN item_groups g ON g.id = i.group_id
  JOIN units u ON u.id = i.base_unit_id
  LEFT JOIN warehouses w ON w.id = i.default_warehouse_id`;

const mapItem = (r) => ({
  id: r.id,
  code: r.code,
  name: r.name,
  itemType: r.item_type,
  groupId: r.group_id,
  groupName: r.group_name,
  baseUnitId: r.base_unit_id,
  baseUnitCode: r.unit_code,
  baseUnitName: r.unit_name,
  lotTracked: !!r.lot_tracked,
  incomingQuality: !!r.incoming_quality,
  defaultWarehouseId: r.default_warehouse_id,
  defaultWarehouseName: r.warehouse_name,
  minStock: fromMilli(r.min_stock_milli),
  maxStock: fromMilli(r.max_stock_milli),
  plannedCost: r.planned_cost,
  costingByWarehouse: !!r.costing_by_warehouse,
  spec: r.spec,
  color: r.color,
  storageConditions: parseConditions(r.storage_conditions_json),
  maxTemp: r.max_temp ?? null,
  maxHumidity: r.max_humidity ?? null,
  packType: r.pack_type ?? null,
  packTypeLabel: r.pack_type ? PACK_TYPES[r.pack_type] ?? r.pack_type : null,
  packQty: fromMilli(r.pack_qty_milli),
  packLengthCm: r.pack_length_cm ?? null,
  packWidthCm: r.pack_width_cm ?? null,
  packHeightCm: r.pack_height_cm ?? null,
  packWeightKg: r.pack_weight_kg ?? null,
  packMaxStack: r.pack_max_stack ?? null,
  packOrientation: r.pack_orientation ?? null,
  hasPackaging: hasPackagingSpec(r),
  hasImage: !!r.image_file,
  underdeliveryTolerancePct: r.underdelivery_tolerance_pct ?? null,
  expiryWarningDays: r.expiry_warning_days ?? null,
  status: r.status,
});

/** Lấy cả nhóm con khi lọc theo nhóm. */
function groupAndDescendants(groupId) {
  return db()
    .prepare(
      `WITH RECURSIVE t(id) AS (SELECT ? UNION ALL SELECT g.id FROM item_groups g JOIN t ON g.parent_id = t.id) SELECT id FROM t`,
    )
    .pluck()
    .all(groupId);
}

export function listItems({ q, status, groupId, itemType, lotTracked }, { limit, offset }) {
  const { where, params } = searchWhere({ q, status }, 'i');
  if (groupId) {
    const ids = groupAndDescendants(groupId);
    where.push(`i.group_id IN (${ids.map(() => '?').join(',')})`);
    params.push(...ids);
  }
  if (itemType) {
    where.push('i.item_type = ?');
    params.push(itemType);
  }
  if (lotTracked !== undefined) {
    where.push('i.lot_tracked = ?');
    params.push(lotTracked ? 1 : 0);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = db().prepare(`SELECT COUNT(*) FROM items i ${w}`).pluck().get(...params);
  const rows = db().prepare(`${ITEM_SELECT} ${w} ORDER BY i.code LIMIT ? OFFSET ?`).all(...params, limit, offset);
  return { rows: rows.map(mapItem), total };
}

export function getItem(id) {
  const r = db().prepare(`${ITEM_SELECT} WHERE i.id = ?`).get(id);
  if (!r) throw notFound('Không tìm thấy vật tư hàng hóa.');
  return {
    ...mapItem(r),
    units: getItemUnits(id),
    bins: getItemBins(id),
    hasTransactions: itemHasTransactions(id),
  };
}

function checkItemRefs(input) {
  if (input.incomingQuality && !input.lotTracked) {
    throw ruleViolation('QC_LOT_REQUIRED', 'Kiểm tra chất lượng đầu vào yêu cầu mặt hàng quản lý theo lô.');
  }
  mustBeActiveRef('units', input.baseUnitId, 'Đơn vị tính chính', 'baseUnitId');
  mustBeActiveRef('item_groups', input.groupId, 'Nhóm hàng', 'groupId');
  mustBeActiveRef('warehouses', input.defaultWarehouseId, 'Kho mặc định', 'defaultWarehouseId');
}

const itemParams = (i) => [
  i.code,
  i.name,
  i.itemType,
  i.groupId,
  i.baseUnitId,
  i.lotTracked ? 1 : 0,
  i.incomingQuality ? 1 : 0,
  i.defaultWarehouseId,
  toMilli(i.minStock),
  toMilli(i.maxStock),
  i.plannedCost,
  i.costingByWarehouse ? 1 : 0,
  i.spec,
  i.color,
  serializeConditions(i.storageConditions),
  i.maxTemp ?? null,
  i.maxHumidity ?? null,
  i.packType ?? null,
  toMilli(i.packQty),
  i.packLengthCm ?? null,
  i.packWidthCm ?? null,
  i.packHeightCm ?? null,
  i.packWeightKg ?? null,
  i.packMaxStack ?? null,
  i.packOrientation ?? null,
  i.underdeliveryTolerancePct ?? null,
  i.expiryWarningDays ?? null,
];

/** Thêm vật tư (không ghi nhật ký; dùng chung cho nhập Excel). */
export function insertItem(input, actorId) {
  return Number(
    db()
      .prepare(
        `INSERT INTO items (code, name, item_type, group_id, base_unit_id, lot_tracked, incoming_quality, default_warehouse_id, min_stock_milli,
           max_stock_milli, planned_cost, costing_by_warehouse, spec, color, storage_conditions_json, max_temp, max_humidity,
           pack_type, pack_qty_milli, pack_length_cm, pack_width_cm, pack_height_cm, pack_weight_kg, pack_max_stack, pack_orientation,
           underdelivery_tolerance_pct, expiry_warning_days, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(...itemParams(input), actorId).lastInsertRowid,
  );
}

export function createItem(input, actor, ip) {
  assertUniqueCode('items', input.code, { label: 'Mã hàng' });
  checkItemRefs(input);
  const id = insertItem(input, actor.id);
  const after = getItem(id);
  audit(actor, ip, 'ITEM_CREATE', 'items', id, undefined, after);
  return after;
}

export function updateItem(id, input, actor, ip) {
  const before = getItem(id);
  input = { ...input, incomingQuality: input.incomingQuality ?? before.incomingQuality };
  assertUniqueCode('items', input.code, { exceptId: id, label: 'Mã hàng' });
  checkItemRefs(input);
  if (before.hasTransactions) {
    // BR12: không đổi đơn vị chính khi đã phát sinh; đổi cách quản lý lô cũng làm lệch tồn theo lô
    if (input.baseUnitId !== before.baseUnitId) {
      throw ruleViolation('BR12_BASE_UNIT_LOCKED', 'Mặt hàng đã có phát sinh, không đổi được đơn vị tính chính.', [
        { field: 'baseUnitId', message: 'Đã có phát sinh, không đổi được.' },
      ]);
    }
    if (input.lotTracked !== before.lotTracked) {
      throw ruleViolation('LOT_TRACKING_LOCKED', 'Mặt hàng đã có phát sinh, không đổi được cách quản lý lô.', [
        { field: 'lotTracked', message: 'Đã có phát sinh, không đổi được.' },
      ]);
    }
  }
  // BR14: Không đổi phương pháp "tính giá theo kho" khi mặt hàng đã có phát sinh trong năm tài chính hiện tại
  if (input.costingByWarehouse !== before.costingByWarehouse) {
    const hasLedgerTable = !!db().prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'stock_ledger'").get();
    if (hasLedgerTable) {
      const currentYear = new Date().getFullYear();
      const hasTxThisYear = !!db()
        .prepare('SELECT 1 FROM stock_ledger WHERE item_id = ? AND period_ym BETWEEN ? AND ? LIMIT 1')
        .get(id, currentYear * 100 + 1, currentYear * 100 + 12);
      if (hasTxThisYear) {
        throw ruleViolation(
          'BR14_COSTING_METHOD_LOCKED',
          `Mặt hàng đã có phát sinh trong năm tài chính ${currentYear}, không được đổi thiết lập tính giá theo kho (BR14).`,
          [{ field: 'costingByWarehouse', message: `Đã có phát sinh trong năm tài chính ${currentYear}.` }],
        );
      }
    }
  }
  if (before.units.some((u) => u.unitId === input.baseUnitId)) {
    throw ruleViolation('BASE_UNIT_IS_ALT', 'Đơn vị này đang là đơn vị quy đổi của mặt hàng. Xóa quy đổi trước.', [
      { field: 'baseUnitId', message: 'Đang là đơn vị quy đổi.' },
    ]);
  }
  db()
    .prepare(
      `UPDATE items SET code = ?, name = ?, item_type = ?, group_id = ?, base_unit_id = ?, lot_tracked = ?, incoming_quality = ?, default_warehouse_id = ?,
         min_stock_milli = ?, max_stock_milli = ?, planned_cost = ?, costing_by_warehouse = ?, spec = ?, color = ?,
         storage_conditions_json = ?, max_temp = ?, max_humidity = ?,
         pack_type = ?, pack_qty_milli = ?, pack_length_cm = ?, pack_width_cm = ?, pack_height_cm = ?,
         pack_weight_kg = ?, pack_max_stack = ?, pack_orientation = ?,
         underdelivery_tolerance_pct = ?, expiry_warning_days = ?,
         updated_at = ${NOW}, updated_by = ? WHERE id = ?`,
    )
    .run(...itemParams(input), actor.id, id);
  const after = getItem(id);
  audit(actor, ip, 'ITEM_UPDATE', 'items', id, before, after);
  return after;
}

export const setItemStatus = (id, status, actor, ip) => setStatus('items', id, status, actor, ip, 'vật tư hàng hóa');

// ---------- Đơn vị quy đổi ----------

export function getItemUnits(itemId) {
  return db()
    .prepare(
      `SELECT iu.unit_id AS unitId, u.code AS unitCode, u.name AS unitName, iu.ratio
       FROM item_units iu JOIN units u ON u.id = iu.unit_id WHERE iu.item_id = ? ORDER BY u.code`,
    )
    .all(itemId);
}

export function replaceItemUnits(itemId, units) {
  const item = mustGet('items', itemId, 'vật tư hàng hóa');
  const seen = new Set();
  units.forEach((u, i) => {
    if (u.unitId === item.base_unit_id) {
      throw ruleViolation('ALT_IS_BASE', 'Đơn vị quy đổi không được trùng đơn vị chính.', [{ field: `units.${i}.unitId`, message: 'Trùng đơn vị chính.' }]);
    }
    if (seen.has(u.unitId)) {
      throw ruleViolation('ALT_DUPLICATE', 'Đơn vị quy đổi bị lặp.', [{ field: `units.${i}.unitId`, message: 'Bị lặp.' }]);
    }
    seen.add(u.unitId);
    mustBeActiveRef('units', u.unitId, 'Đơn vị', `units.${i}.unitId`);
  });
  db().prepare('DELETE FROM item_units WHERE item_id = ?').run(itemId);
  const ins = db().prepare('INSERT INTO item_units (item_id, unit_id, ratio) VALUES (?, ?, ?)');
  for (const u of units) ins.run(itemId, u.unitId, u.ratio);
}

export function setItemUnits(itemId, units, actor, ip) {
  const before = getItemUnits(itemId);
  tx(() => replaceItemUnits(itemId, units));
  const after = getItemUnits(itemId);
  audit(actor, ip, 'ITEM_UNITS_UPDATE', 'items', itemId, before, after);
  return after;
}

// ---------- Vị trí cố định (POG) ----------

export function getItemBins(itemId) {
  const item = db().prepare('SELECT * FROM items WHERE id = ?').get(itemId);
  return db()
    .prepare(
      `SELECT a.bin_id AS binId, a.priority, a.max_packs AS maxPacks, a.min_packs AS minPacks,
              b.code AS binCode, b.width_cm, b.depth_cm, b.height_cm,
              w.id AS warehouseId, w.code AS warehouseCode, z.code AS zoneCode
       FROM item_bin_assignments a JOIN bins b ON b.id = a.bin_id JOIN zones z ON z.id = b.zone_id JOIN warehouses w ON w.id = b.warehouse_id
       WHERE a.item_id = ? ORDER BY a.priority, w.code, b.code`,
    )
    .all(itemId)
    .map((r) => ({
      binId: r.binId,
      priority: r.priority,
      maxPacks: r.maxPacks ?? null,
      minPacks: r.minPacks ?? null,
      suggestedMaxPacks: item ? calcSuggestedMaxPacks(r, item) : null,
      binCode: r.binCode,
      warehouseId: r.warehouseId,
      warehouseCode: r.warehouseCode,
      zoneCode: r.zoneCode,
    }));
}

export function setItemBins(itemId, bins, actor, ip) {
  const item = mustGet('items', itemId, 'vật tư hàng hóa');
  const before = getItemBins(itemId);
  const resolved = [];
  bins.forEach((b, i) => {
    const row = db()
      .prepare(
        `SELECT b.*, w.length_cm AS w_length_cm, w.width_cm AS w_width_cm, w.type AS w_type
         FROM bins b JOIN warehouses w ON w.id = b.warehouse_id WHERE b.id = ?`,
      )
      .get(b.binId);
    if (!row || row.status === 'inactive') {
      throw ruleViolation('INVALID_REF', 'Ô không tồn tại hoặc đã ngừng theo dõi.', [{ field: `bins.${i}.binId`, message: 'Ô không hợp lệ.' }]);
    }
    // Phần E: Chặn gán POG vào ô thuộc khu không đáp ứng điều kiện bảo quản của mặt hàng
    assertBinMeetsItemStorage(itemId, b.binId, { field: `bins.${i}.binId`, prefix: `POG dòng ${i + 1}` });
    // Phần G1 & G2: Khi ô thuộc sơ đồ POG (hoặc có nhập maxPacks/minPacks), bắt buộc mặt hàng có quy cách đóng gói & kiểm tra sức chứa gợi ý
    const whLike = { length_cm: row.w_length_cm, width_cm: row.w_width_cm, type: row.w_type };
    const requirePack = isBinPogLayoutManaged(row, whLike) || b.maxPacks != null || b.minPacks != null;
    const limits = resolveAndValidatePogLimits(row, item, {
      maxPacks: b.maxPacks ?? null,
      minPacks: b.minPacks ?? null,
      field: `bins.${i}.maxPacks`,
      requirePackaging: requirePack,
    });
    resolved.push({ binId: b.binId, priority: b.priority, maxPacks: limits.maxPacks, minPacks: limits.minPacks });
  });
  tx(() => {
    db().prepare('DELETE FROM item_bin_assignments WHERE item_id = ?').run(itemId);
    const ins = db().prepare('INSERT OR REPLACE INTO item_bin_assignments (item_id, bin_id, priority, max_packs, min_packs) VALUES (?, ?, ?, ?, ?)');
    for (const b of resolved) ins.run(itemId, b.binId, b.priority, b.maxPacks, b.minPacks);
  });
  const after = getItemBins(itemId);
  audit(actor, ip, 'ITEM_BINS_UPDATE', 'items', itemId, before, after);
  return after;
}

// ---------- Ảnh vật tư ----------

const IMAGE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

export function saveItemImage(itemId, file, actor, ip) {
  const item = mustGet('items', itemId, 'vật tư hàng hóa');
  if (!file) throw badRequest('Chưa chọn ảnh.');
  const ext = IMAGE_TYPES[file.mimetype];
  if (!ext) throw badRequest('Chỉ nhận ảnh PNG, JPG hoặc WEBP.');
  const dir = itemImageDir();
  fs.mkdirSync(dir, { recursive: true });
  const name = `${itemId}-${Date.now()}.${ext}`;
  fs.writeFileSync(path.join(dir, name), file.buffer);
  if (item.image_file) fs.rmSync(path.join(dir, item.image_file), { force: true });
  db().prepare(`UPDATE items SET image_file = ?, updated_at = ${NOW}, updated_by = ? WHERE id = ?`).run(name, actor.id, itemId);
  audit(actor, ip, 'ITEM_IMAGE_UPDATE', 'items', itemId, { image: item.image_file }, { image: name });
}

export function deleteItemImage(itemId, actor, ip) {
  const item = mustGet('items', itemId, 'vật tư hàng hóa');
  if (item.image_file) fs.rmSync(path.join(itemImageDir(), item.image_file), { force: true });
  db().prepare(`UPDATE items SET image_file = NULL, updated_at = ${NOW}, updated_by = ? WHERE id = ?`).run(actor.id, itemId);
  audit(actor, ip, 'ITEM_IMAGE_DELETE', 'items', itemId, { image: item.image_file }, { image: null });
}

export function itemImagePath(itemId) {
  const item = mustGet('items', itemId, 'vật tư hàng hóa');
  if (!item.image_file) throw notFound('Mặt hàng chưa có ảnh.');
  const p = path.join(itemImageDir(), item.image_file);
  if (!fs.existsSync(p)) throw notFound('Không tìm thấy file ảnh.');
  return p;
}
