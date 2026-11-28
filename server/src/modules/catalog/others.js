import { notFound, ruleViolation } from '../../core/errors/index.js';
import { fromMilli, toMilli } from '../../core/qty.js';
import { assertNoDamageHold } from '../operations/damageHold.js';
import { NOW, tx, db, assertUniqueCode, mustGet, mustBeActiveRef, setStatus, audit, searchWhere } from './common.js';

// ---------- Khách hàng, nhà cung cấp ----------

const mapPartner = (r) => ({
  id: r.id,
  code: r.code,
  name: r.name,
  isCustomer: !!r.is_customer,
  isSupplier: !!r.is_supplier,
  taxCode: r.tax_code,
  address: r.address,
  phone: r.phone,
  status: r.status,
});

export function listPartners({ q, status, role }, { limit, offset }) {
  const { where, params } = searchWhere({ q, status });
  if (role === 'customer') where.push('is_customer = 1');
  if (role === 'supplier') where.push('is_supplier = 1');
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = db().prepare(`SELECT COUNT(*) FROM partners ${w}`).pluck().get(...params);
  const rows = db().prepare(`SELECT * FROM partners ${w} ORDER BY code LIMIT ? OFFSET ?`).all(...params, limit, offset);
  return { rows: rows.map(mapPartner), total };
}

export const getPartner = (id) => mapPartner(mustGet('partners', id, 'đối tác'));

export function createPartner(input, actor, ip) {
  assertUniqueCode('partners', input.code, { label: 'Mã đối tác' });
  const id = Number(
    db()
      .prepare('INSERT INTO partners (code, name, is_customer, is_supplier, tax_code, address, phone, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(input.code, input.name, input.isCustomer ? 1 : 0, input.isSupplier ? 1 : 0, input.taxCode, input.address, input.phone, actor.id)
      .lastInsertRowid,
  );
  const after = getPartner(id);
  audit(actor, ip, 'PARTNER_CREATE', 'partners', id, undefined, after);
  return after;
}

export function updatePartner(id, input, actor, ip) {
  const before = getPartner(id);
  assertUniqueCode('partners', input.code, { exceptId: id, label: 'Mã đối tác' });
  db()
    .prepare(
      `UPDATE partners SET code = ?, name = ?, is_customer = ?, is_supplier = ?, tax_code = ?, address = ?, phone = ?,
         updated_at = ${NOW}, updated_by = ? WHERE id = ?`,
    )
    .run(input.code, input.name, input.isCustomer ? 1 : 0, input.isSupplier ? 1 : 0, input.taxCode, input.address, input.phone, actor.id, id);
  const after = getPartner(id);
  audit(actor, ip, 'PARTNER_UPDATE', 'partners', id, before, after);
  return after;
}

export const setPartnerStatus = (id, status, actor, ip) => setStatus('partners', id, status, actor, ip, 'đối tác');

// ---------- Định mức ----------

function bomLines(bomId) {
  return db()
    .prepare(
      `SELECT l.id, l.item_id AS itemId, i.code AS itemCode, i.name AS itemName, l.qty_milli, l.unit_id AS unitId, u.code AS unitCode
       FROM bom_lines l JOIN items i ON i.id = l.item_id JOIN units u ON u.id = l.unit_id WHERE l.bom_id = ? ORDER BY l.id`,
    )
    .all(bomId)
    .map(({ qty_milli: q, ...l }) => ({ ...l, qty: fromMilli(q) }));
}

const BOM_SELECT = `SELECT b.*, i.code AS item_code, i.name AS item_name, u.code AS unit_code
  FROM boms b JOIN items i ON i.id = b.item_id JOIN units u ON u.id = i.base_unit_id`;

const mapBom = (r) => ({
  id: r.id,
  itemId: r.item_id,
  itemCode: r.item_code,
  itemName: r.item_name,
  baseUnitCode: r.unit_code,
  bomType: r.bom_type,
  baseQty: fromMilli(r.base_qty_milli),
  validFrom: r.valid_from,
  validTo: r.valid_to,
  isActive: !!r.is_active,
  note: r.note,
  lineCount: r.line_count,
});

export function listBoms({ itemId, bomType, q, active }) {
  const where = [];
  const params = [];
  if (itemId) {
    where.push('b.item_id = ?');
    params.push(itemId);
  }
  if (bomType) {
    where.push('b.bom_type = ?');
    params.push(bomType);
  }
  if (active !== undefined) {
    where.push('b.is_active = ?');
    params.push(active ? 1 : 0);
  }
  if (q) {
    where.push('(i.code LIKE ? OR i.name LIKE ?)');
    params.push(`%${q}%`, `%${q}%`);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const select = BOM_SELECT.replace('SELECT b.*', 'SELECT b.*, (SELECT COUNT(*) FROM bom_lines l WHERE l.bom_id = b.id) AS line_count');
  return db()
    .prepare(`${select} ${w} ORDER BY i.code, b.bom_type, b.is_active DESC, b.id DESC`)
    .all(...params)
    .map(mapBom);
}

export function getBom(id) {
  const r = db().prepare(`${BOM_SELECT} WHERE b.id = ?`).get(id);
  if (!r) throw notFound('Không tìm thấy định mức.');
  return { ...mapBom(r), lines: bomLines(id) };
}

function validateBom(input, exceptId = 0) {
  mustBeActiveRef('items', input.itemId, 'Thành phẩm', 'itemId');
  if (input.validFrom && input.validTo && input.validFrom > input.validTo) {
    throw ruleViolation('INVALID_DATES', 'Ngày hiệu lực không hợp lệ.', [{ field: 'validTo', message: 'Phải sau ngày bắt đầu.' }]);
  }
  input.lines.forEach((l, i) => {
    mustBeActiveRef('items', l.itemId, 'Vật tư', `lines.${i}.itemId`);
    mustBeActiveRef('units', l.unitId, 'Đơn vị', `lines.${i}.unitId`);
    if (l.itemId === input.itemId) {
      throw ruleViolation('BOM_SELF', 'Thành phần không được là chính thành phẩm.', [{ field: `lines.${i}.itemId`, message: 'Trùng thành phẩm.' }]);
    }
    const item = db().prepare('SELECT base_unit_id FROM items WHERE id = ?').get(l.itemId);
    const okUnit = l.unitId === item.base_unit_id || db().prepare('SELECT 1 FROM item_units WHERE item_id = ? AND unit_id = ?').get(l.itemId, l.unitId);
    if (!okUnit) {
      throw ruleViolation('UNIT_NOT_OF_ITEM', 'Đơn vị không thuộc vật tư này.', [{ field: `lines.${i}.unitId`, message: 'Đơn vị không thuộc vật tư.' }]);
    }
  });
  // BR13: mỗi thành phẩm có tối đa một định mức đang hiệu lực (theo loại)
  if (input.isActive) {
    const other = db()
      .prepare('SELECT id FROM boms WHERE item_id = ? AND bom_type = ? AND is_active = 1 AND id <> ?')
      .get(input.itemId, input.bomType, exceptId);
    if (other) {
      throw ruleViolation('BR13_ONE_ACTIVE_BOM', 'Thành phẩm đã có định mức đang hiệu lực. Ngừng định mức cũ trước.', [
        { field: 'isActive', message: 'Đã có định mức đang hiệu lực.' },
      ]);
    }
  }
}

function saveLines(bomId, lines) {
  db().prepare('DELETE FROM bom_lines WHERE bom_id = ?').run(bomId);
  const ins = db().prepare('INSERT INTO bom_lines (bom_id, item_id, qty_milli, unit_id) VALUES (?, ?, ?, ?)');
  for (const l of lines) ins.run(bomId, l.itemId, toMilli(l.qty), l.unitId);
}

export function createBom(input, actor, ip) {
  validateBom(input);
  const id = tx(() => {
    const newId = Number(
      db()
        .prepare('INSERT INTO boms (item_id, bom_type, base_qty_milli, valid_from, valid_to, is_active, note, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(input.itemId, input.bomType, toMilli(input.baseQty), input.validFrom, input.validTo, input.isActive ? 1 : 0, input.note, actor.id)
        .lastInsertRowid,
    );
    saveLines(newId, input.lines);
    return newId;
  });
  const after = getBom(id);
  audit(actor, ip, 'BOM_CREATE', 'boms', id, undefined, after);
  return after;
}

export function updateBom(id, input, actor, ip) {
  const before = getBom(id);
  validateBom(input, id);
  tx(() => {
    db()
      .prepare(
        `UPDATE boms SET item_id = ?, bom_type = ?, base_qty_milli = ?, valid_from = ?, valid_to = ?, is_active = ?, note = ?,
           updated_at = ${NOW}, updated_by = ? WHERE id = ?`,
      )
      .run(input.itemId, input.bomType, toMilli(input.baseQty), input.validFrom, input.validTo, input.isActive ? 1 : 0, input.note, actor.id, id);
    saveLines(id, input.lines);
  });
  const after = getBom(id);
  audit(actor, ip, 'BOM_UPDATE', 'boms', id, before, after);
  return after;
}

// ---------- Lô hàng ----------

const LOT_SELECT = `SELECT l.*, i.code AS item_code, i.name AS item_name, p.name AS supplier_name
  FROM lots l JOIN items i ON i.id = l.item_id LEFT JOIN partners p ON p.id = l.supplier_id`;

const today = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);

const mapLot = (r) => ({
  id: r.id,
  itemId: r.item_id,
  itemCode: r.item_code,
  itemName: r.item_name,
  lotNo: r.lot_no,
  mfgDate: r.mfg_date,
  expDate: r.exp_date,
  supplierId: r.supplier_id,
  supplierName: r.supplier_name,
  productionOrderId: r.production_order_id,
  status: r.status,
  // Quá hạn dùng thì coi là hết hạn dù trạng thái lưu chưa đổi
  isExpired: r.status === 'expired' || (!!r.exp_date && r.exp_date < today()),
});

export function listLots({ q, itemId, status, expiringWithinDays }, { limit, offset }) {
  const where = [];
  const params = [];
  if (q) {
    where.push('(l.lot_no LIKE ? OR i.code LIKE ? OR i.name LIKE ?)');
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (itemId) {
    where.push('l.item_id = ?');
    params.push(itemId);
  }
  if (status) {
    where.push('l.status = ?');
    params.push(status);
  }
  if (expiringWithinDays !== undefined) {
    where.push("l.exp_date IS NOT NULL AND l.exp_date <= date(?, '+' || ? || ' days')");
    params.push(today(), expiringWithinDays);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = db().prepare(`SELECT COUNT(*) FROM lots l JOIN items i ON i.id = l.item_id ${w}`).pluck().get(...params);
  const rows = db()
    .prepare(`${LOT_SELECT} ${w} ORDER BY l.exp_date IS NULL, l.exp_date, i.code, l.lot_no LIMIT ? OFFSET ?`)
    .all(...params, limit, offset);
  return { rows: rows.map(mapLot), total };
}

export function getLot(id) {
  const r = db().prepare(`${LOT_SELECT} WHERE l.id = ?`).get(id);
  if (!r) throw notFound('Không tìm thấy lô.');
  return mapLot(r);
}

export function setLotStatus(id, status, actor, ip) {
  return db().transaction(() => {
    const before = getLot(id);
    if (db().prepare("SELECT 1 FROM incoming_quality_checks WHERE lot_id = ? AND status IN ('pending', 'failed')").get(id)) {
      throw ruleViolation('QC_LOT_HELD', 'Lô chờ kiểm hoặc không đạt được quản lý theo hồ sơ kiểm tra chất lượng.');
    }
    if (status === 'available') assertNoDamageHold(id);
    db().prepare(`UPDATE lots SET status = ?, updated_at = ${NOW}, updated_by = ? WHERE id = ?`).run(status, actor.id, id);
    const after = getLot(id);
    audit(actor, ip, 'LOT_STATUS_UPDATE', 'lots', id, { status: before.status }, { status });
    return after;
  })();
}

/**
 * GĐ4 – Truy xuất nguồn gốc lô hàng:
 * - Chiều ngược (lô TP): lô TP → lệnh sản xuất → các lô NVL đã xuất cho lệnh.
 * - Chiều xuôi (lô NVL): các lệnh sản xuất đã sử dụng lô này và các lô TP được sinh ra.
 */
export function traceLot(id) {
  const lot = getLot(id);

  let productionOrder = null;
  let materialLots = [];

  if (lot.productionOrderId) {
    const po = db()
      .prepare(
        `SELECT p.id, p.doc_no AS docNo, p.doc_date AS docDate, p.posting_date AS postingDate,
                p.planned_qty_milli, p.status,
                i.code AS itemCode, i.name AS itemName, u.code AS baseUnitCode,
                mw.code AS materialWarehouseCode, fw.code AS finishedWarehouseCode
         FROM production_orders p
         JOIN items i ON i.id = p.item_id
         JOIN units u ON u.id = i.base_unit_id
         JOIN warehouses mw ON mw.id = p.material_warehouse_id
         JOIN warehouses fw ON fw.id = p.finished_warehouse_id
         WHERE p.id = ?`,
      )
      .get(lot.productionOrderId);

    if (po) {
      productionOrder = {
        ...po,
        plannedQty: fromMilli(po.planned_qty_milli),
      };
      delete productionOrder.planned_qty_milli;

      materialLots = db()
        .prepare(
          `SELECT sl.item_id AS itemId, i.code AS itemCode, i.name AS itemName, u.code AS baseUnitCode,
                  sl.lot_id AS lotId, lt.lot_no AS lotNo, lt.mfg_date AS mfgDate, lt.exp_date AS expDate,
                  sup.name AS supplierName,
                  d.id AS documentId, d.doc_no AS docNo, sl.posting_date AS postingDate,
                  SUM(sl.qty_out_milli) AS qty_milli
           FROM stock_ledger sl
           JOIN inventory_documents d ON d.id = sl.document_id
           JOIN items i ON i.id = sl.item_id
           JOIN units u ON u.id = i.base_unit_id
           LEFT JOIN lots lt ON lt.id = sl.lot_id
           LEFT JOIN partners sup ON sup.id = lt.supplier_id
           WHERE d.source_type = 'LSX' AND d.source_id = ? AND d.doc_type = 'XK'
             AND d.reason = 'production_material' AND d.status = 'posted'
           GROUP BY sl.item_id, sl.lot_id, d.id
           ORDER BY sl.posting_date ASC, d.id ASC`,
        )
        .all(po.id)
        .map(({ qty_milli, ...rest }) => ({
          ...rest,
          qty: fromMilli(qty_milli),
        }));
    }
  }

  // Truy xuôi: nếu lô này là lô NVL được xuất cho các lệnh sản xuất
  const usedInOrders = db()
    .prepare(
      `SELECT DISTINCT p.id AS orderId, p.doc_no AS orderDocNo, p.doc_date AS orderDate, p.status,
              i.code AS finishedItemCode, i.name AS finishedItemName,
              SUM(sl.qty_out_milli) AS issued_milli
       FROM stock_ledger sl
       JOIN inventory_documents d ON d.id = sl.document_id
       JOIN production_orders p ON p.id = d.source_id
       JOIN items i ON i.id = p.item_id
       WHERE sl.lot_id = ? AND d.source_type = 'LSX' AND d.doc_type = 'XK'
         AND d.reason = 'production_material' AND d.status = 'posted'
       GROUP BY p.id
       ORDER BY p.id ASC`,
    )
    .all(lot.id)
    .map(({ issued_milli, ...rest }) => {
      const producedLots = db()
        .prepare(
          `SELECT l.id, l.lot_no AS lotNo, l.mfg_date AS mfgDate, l.exp_date AS expDate, i.code AS itemCode
           FROM lots l JOIN items i ON i.id = l.item_id
           WHERE l.production_order_id = ? ORDER BY l.id ASC`,
        )
        .all(rest.orderId);
      return {
        ...rest,
        issuedQty: fromMilli(issued_milli),
        producedLots,
      };
    });

  return { lot, productionOrder, materialLots, usedInOrders };
}
