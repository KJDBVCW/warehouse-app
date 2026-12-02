import { getDb } from '../../db/connection.js';
import { forbidden, notFound, ruleViolation } from '../../core/errors/index.js';
import { fromMilli } from '../../core/qty.js';
import { allowedWarehouseIds, assertWarehouseAccess, canUseWarehouse } from '../../core/warehouseScope.js';
import { hasPermission } from '../../core/permissions/index.js';
import { numberToVietnameseMoney } from './vietnameseMoney.js';

const db = () => getDb();

const DOC_FN = {
  NK: 'INV_RECEIPT',
  XK: 'INV_ISSUE',
  CK: 'INV_TRANSFER',
  LR: 'INV_ASSEMBLY',
  DK: 'OPENING_BALANCE',
};

const REASON_LABELS = {
  purchase: 'Mua hàng',
  production_finished: 'Nhập thành phẩm sản xuất',
  production_scrap: 'Nhập phế liệu sản xuất',
  sales_return: 'Hàng bán bị trả lại',
  material_return: 'NVL thừa trả về kho',
  stocktake_surplus: 'Thừa kiểm kê',
  sales: 'Xuất bán hàng',
  production_material: 'Xuất NVL cho sản xuất',
  supplier_return: 'Trả hàng nhà cung cấp',
  disposal: 'Xuất hủy / thanh lý',
  stocktake_shortage: 'Thiếu kiểm kê',
  transfer_loss: 'Hao hụt chuyển kho',
  transfer: 'Chuyển kho nội bộ',
  relocate: 'Chuyển vị trí trong kho',
  assembly: 'Lắp ráp thành bộ',
  disassembly: 'Tháo dỡ bộ',
  opening: 'Số dư đầu kỳ',
  other: 'Khác',
};

export function getCompanyInfo() {
  const r = db().prepare('SELECT name, address, tax_code FROM company_info WHERE id = 1').get();
  return {
    name: r?.name || 'CÔNG TY SẢN XUẤT NHỰA (CHƯA KHAI BÁO TÊN ĐƠN VỊ)',
    address: r?.address || '',
    taxCode: r?.tax_code || '',
  };
}

export function isRangeProvisional(fromDate, toDate) {
  const y1 = Number(fromDate.slice(0, 4));
  const m1 = Number(fromDate.slice(5, 7));
  const y2 = Number(toDate.slice(0, 4));
  const m2 = Number(toDate.slice(5, 7));
  let cy = y1;
  let cm = m1;
  while (cy < y2 || (cy === y2 && cm <= m2)) {
    const pr = db().prepare('SELECT costing_status FROM periods WHERE year = ? AND month = ?').get(cy, cm);
    if (!pr || pr.costing_status !== 'costed') return true;
    cm += 1;
    if (cm > 12) {
      cm = 1;
      cy += 1;
    }
  }
  return false;
}

function getGroupAndDescendants(groupId) {
  return db()
    .prepare(
      `WITH RECURSIVE t(id) AS (SELECT ? UNION ALL SELECT g.id FROM item_groups g JOIN t ON g.parent_id = t.id)
       SELECT id FROM t`,
    )
    .pluck()
    .all(groupId);
}

/**
 * MH30 – Báo cáo Nhập – Xuất – Tồn (SL và Giá trị tồn đầu, nhập, xuất, tồn cuối).
 * Tổng khớp `stock_balances` và `stock_ledger`.
 */
export function getInventorySummary({ from, to, warehouseId, groupId, itemId, groupByWarehouse = false }, actor) {
  if (from > to) {
    throw ruleViolation('INVALID_DATES', 'Từ ngày phải nhỏ hơn hoặc bằng đến ngày.', [
      { field: 'to', message: 'Đến ngày phải sau hoặc bằng từ ngày.' },
    ]);
  }

  let warehouse = null;
  let whIds = null;
  if (warehouseId) {
    assertWarehouseAccess(actor, warehouseId);
    warehouse = db().prepare('SELECT id, code, name FROM warehouses WHERE id = ?').get(warehouseId);
    if (!warehouse) throw notFound('Không tìm thấy kho.');
    whIds = [warehouseId];
  } else {
    whIds = allowedWarehouseIds(actor);
  }

  const company = getCompanyInfo();
  const provisional = isRangeProvisional(from, to);

  if (whIds !== null && whIds.length === 0) {
    return {
      company,
      from,
      to,
      warehouse: null,
      groupByWarehouse: !!groupByWarehouse,
      isProvisionalCost: provisional,
      provisionalNote: provisional ? 'Giá tạm – kỳ chưa tính giá' : null,
      totals: {
        openingQty: 0,
        openingValue: 0,
        inQty: 0,
        inValue: 0,
        outQty: 0,
        outValue: 0,
        closingQty: 0,
        closingValue: 0,
      },
      rows: [],
    };
  }

  const byWh = !!groupByWarehouse || !!warehouseId;
  // K1: Báo cáo toàn công ty (không lọc kho, không tách theo kho) loại 2 bước chuyển kho nội bộ khỏi nhập & xuất
  const excludeInternalCk = !byWh && (whIds === null || whIds.length > 1);

  const where = ['sl.posting_date <= ?'];
  const params = [to];

  if (whIds !== null) {
    where.push(`sl.warehouse_id IN (${whIds.map(() => '?').join(',')})`);
    params.push(...whIds);
  }
  if (itemId) {
    where.push('sl.item_id = ?');
    params.push(itemId);
  }
  if (groupId) {
    const gIds = getGroupAndDescendants(groupId);
    where.push(`i.group_id IN (${gIds.map(() => '?').join(',')})`);
    params.push(...gIds);
  }
  if (excludeInternalCk) {
    if (whIds === null) {
      where.push(`d.doc_type <> 'CK'`);
    } else {
      const ph = whIds.map(() => '?').join(',');
      where.push(`NOT (d.doc_type = 'CK' AND d.warehouse_id IN (${ph}) AND (d.dest_warehouse_id IS NULL OR d.dest_warehouse_id IN (${ph})))`);
      params.push(...whIds, ...whIds);
    }
  } else {
    // Báo cáo theo 1 kho / tách theo kho vẫn hiện CK đi/đến giữa các kho, chỉ loại chuyển vị trí nội bộ trong cùng kho
    where.push(`NOT (d.doc_type = 'CK' AND d.reason = 'relocate')`);
  }

  const groupCols = byWh ? 'sl.warehouse_id, sl.item_id' : 'sl.item_id';
  const selectWh = byWh ? 'sl.warehouse_id, w.code AS warehouse_code, w.name AS warehouse_name,' : 'NULL AS warehouse_id, NULL AS warehouse_code, NULL AS warehouse_name,';
  const joinWh = byWh ? 'JOIN warehouses w ON w.id = sl.warehouse_id' : '';
  const orderCols = byWh ? 'w.code ASC, i.code ASC' : 'i.code ASC';

  const rawRows = db()
    .prepare(
      `SELECT ${selectWh}
              sl.item_id, i.code AS item_code, i.name AS item_name,
              g.code AS group_code, g.name AS group_name,
              u.code AS base_unit_code, u.name AS base_unit_name,
              COALESCE(SUM(CASE WHEN sl.posting_date < ? THEN sl.qty_in_milli - sl.qty_out_milli ELSE 0 END), 0) AS open_qty_milli,
              COALESCE(SUM(CASE WHEN sl.posting_date < ? THEN sl.value_in - sl.value_out ELSE 0 END), 0) AS open_val,
              COALESCE(SUM(CASE WHEN sl.posting_date >= ? AND sl.posting_date <= ? THEN sl.qty_in_milli ELSE 0 END), 0) AS in_qty_milli,
              COALESCE(SUM(CASE WHEN sl.posting_date >= ? AND sl.posting_date <= ? THEN sl.value_in ELSE 0 END), 0) AS in_val,
              COALESCE(SUM(CASE WHEN sl.posting_date >= ? AND sl.posting_date <= ? THEN sl.qty_out_milli ELSE 0 END), 0) AS out_qty_milli,
              COALESCE(SUM(CASE WHEN sl.posting_date >= ? AND sl.posting_date <= ? THEN sl.value_out ELSE 0 END), 0) AS out_val
       FROM stock_ledger sl
       JOIN inventory_documents d ON d.id = sl.document_id
       JOIN items i ON i.id = sl.item_id
       JOIN units u ON u.id = i.base_unit_id
       LEFT JOIN item_groups g ON g.id = i.group_id
       ${joinWh}
       WHERE ${where.join(' AND ')}
       GROUP BY ${groupCols}
       ORDER BY ${orderCols}`,
    )
    .all(from, from, from, to, from, to, from, to, from, to, ...params);

  // K1: Khi báo cáo toàn công ty loại CK nội bộ, cộng thêm hao hụt vận chuyển (XK transfer_loss trong in_transit_ledger) vào cột Xuất
  if (excludeInternalCk) {
    const hasTransit = !!db().prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'in_transit_ledger'").get();
    if (hasTransit) {
      const lossWhere = [`tl.entry_type = 'loss'`, 'tl.posting_date <= ?'];
      const lossParams = [to];
      if (whIds !== null) {
        const ph = whIds.map(() => '?').join(',');
        lossWhere.push(`tl.from_warehouse_id IN (${ph})`);
        lossParams.push(...whIds);
      }
      if (itemId) {
        lossWhere.push('tl.item_id = ?');
        lossParams.push(itemId);
      }
      if (groupId) {
        const gIds = getGroupAndDescendants(groupId);
        lossWhere.push(`i.group_id IN (${gIds.map(() => '?').join(',')})`);
        lossParams.push(...gIds);
      }
      const lossRows = db()
        .prepare(
          `SELECT tl.item_id,
                  COALESCE(SUM(CASE WHEN tl.posting_date < ? THEN tl.qty_out_milli ELSE 0 END), 0) AS open_loss_qty_milli,
                  COALESCE(SUM(CASE WHEN tl.posting_date < ? THEN tl.value_out ELSE 0 END), 0) AS open_loss_val,
                  COALESCE(SUM(CASE WHEN tl.posting_date >= ? AND tl.posting_date <= ? THEN tl.qty_out_milli ELSE 0 END), 0) AS loss_qty_milli,
                  COALESCE(SUM(CASE WHEN tl.posting_date >= ? AND tl.posting_date <= ? THEN tl.value_out ELSE 0 END), 0) AS loss_val
           FROM in_transit_ledger tl
           JOIN items i ON i.id = tl.item_id
           WHERE ${lossWhere.join(' AND ')}
           GROUP BY tl.item_id`,
        )
        .all(from, from, from, to, from, to, ...lossParams);
      const byItem = new Map(rawRows.map((r) => [r.item_id, r]));
      for (const lr of lossRows) {
        const target = byItem.get(lr.item_id);
        if (target) {
          target.open_qty_milli -= lr.open_loss_qty_milli;
          target.open_val -= lr.open_loss_val;
          target.out_qty_milli += lr.loss_qty_milli;
          target.out_val += lr.loss_val;
        }
      }
    }
  }

  let totOpenQty = 0;
  let totOpenVal = 0;
  let totInQty = 0;
  let totInVal = 0;
  let totOutQty = 0;
  let totOutVal = 0;
  let totCloseQty = 0;
  let totCloseVal = 0;

  const rows = rawRows
    .map((r) => {
      const closeQtyMilli = r.open_qty_milli + r.in_qty_milli - r.out_qty_milli;
      const closeVal = r.open_val + r.in_val - r.out_val;
      // Bỏ dòng hoàn toàn bằng 0 (không tồn đầu, không phát sinh)
      if (
        r.open_qty_milli === 0 &&
        r.open_val === 0 &&
        r.in_qty_milli === 0 &&
        r.in_val === 0 &&
        r.out_qty_milli === 0 &&
        r.out_val === 0
      ) {
        return null;
      }
      totOpenQty += r.open_qty_milli;
      totOpenVal += r.open_val;
      totInQty += r.in_qty_milli;
      totInVal += r.in_val;
      totOutQty += r.out_qty_milli;
      totOutVal += r.out_val;
      totCloseQty += closeQtyMilli;
      totCloseVal += closeVal;
      return {
        warehouseId: r.warehouse_id,
        warehouseCode: r.warehouse_code,
        warehouseName: r.warehouse_name,
        itemId: r.item_id,
        itemCode: r.item_code,
        itemName: r.item_name,
        groupCode: r.group_code ?? null,
        groupName: r.group_name ?? null,
        baseUnitCode: r.base_unit_code,
        baseUnitName: r.base_unit_name,
        openingQty: fromMilli(r.open_qty_milli),
        openingValue: r.open_val,
        inQty: fromMilli(r.in_qty_milli),
        inValue: r.in_val,
        outQty: fromMilli(r.out_qty_milli),
        outValue: r.out_val,
        closingQty: fromMilli(closeQtyMilli),
        closingValue: closeVal,
      };
    })
    .filter(Boolean);

  return {
    company,
    from,
    to,
    warehouse,
    groupByWarehouse: byWh,
    isProvisionalCost: provisional,
    provisionalNote: provisional ? 'Giá tạm – kỳ chưa tính giá' : null,
    totals: {
      openingQty: fromMilli(totOpenQty),
      openingValue: totOpenVal,
      inQty: fromMilli(totInQty),
      inValue: totInVal,
      outQty: fromMilli(totOutQty),
      outValue: totOutVal,
      closingQty: fromMilli(totCloseQty),
      closingValue: totCloseVal,
    },
    rows,
  };
}

/**
 * Dữ liệu in Phiếu nhập kho (01-VT) / Phiếu xuất kho (02-VT) từ phiếu đã ghi sổ.
 * - 01-VT: NK, DK, LR (phần nhập)
 * - 02-VT: XK, CK, LR (phần xuất)
 */
export function getVoucherPrintData(docId, requestedForm, actor, action = 'print') {
  const doc = db()
    .prepare(
      `SELECT d.*,
              w.code AS warehouse_code, w.name AS warehouse_name, w.address AS warehouse_address,
              dw.code AS dest_warehouse_code, dw.name AS dest_warehouse_name,
              p.code AS partner_code, p.name AS partner_name, p.address AS partner_address,
              cu.full_name AS created_by_name
       FROM inventory_documents d
       JOIN warehouses w ON w.id = d.warehouse_id
       LEFT JOIN warehouses dw ON dw.id = d.dest_warehouse_id
       LEFT JOIN partners p ON p.id = d.partner_id
       LEFT JOIN users cu ON cu.id = d.created_by
       WHERE d.id = ?`,
    )
    .get(docId);
  if (!doc) throw notFound('Không tìm thấy chứng từ kho.');

  const fn = DOC_FN[doc.doc_type];
  if (!hasPermission(actor, 'REPORT', action) && !(fn && hasPermission(actor, fn, action))) {
    throw forbidden(action === 'export' ? 'Bạn không có quyền xuất Excel phiếu kho.' : 'Bạn không có quyền in phiếu nhập / xuất kho.');
  }

  // Quyền kho (BR17)
  if (doc.doc_type === 'CK' && doc.dest_warehouse_id) {
    if (!canUseWarehouse(actor, doc.warehouse_id) && !canUseWarehouse(actor, doc.dest_warehouse_id)) {
      throw forbidden('Bạn không có quyền xem/in chứng từ của kho này.');
    }
  } else {
    assertWarehouseAccess(actor, doc.warehouse_id);
  }

  if (doc.status !== 'posted') {
    throw ruleViolation('DOC_NOT_POSTED', 'Chỉ in được mẫu 01-VT / 02-VT cho chứng từ đã ghi sổ.');
  }

  const form =
    requestedForm ||
    (doc.doc_type === 'NK' || doc.doc_type === 'DK' ? '01-VT' : '02-VT');

  if (form !== '01-VT' && form !== '02-VT') {
    throw ruleViolation('INVALID_FORM', 'Mẫu in chỉ hỗ trợ 01-VT hoặc 02-VT.');
  }
  if (form === '01-VT' && !['NK', 'DK', 'LR'].includes(doc.doc_type)) {
    throw ruleViolation('INVALID_FORM', `Phiếu loại ${doc.doc_type} không dùng mẫu 01-VT (Phiếu nhập kho).`);
  }
  if (form === '02-VT' && !['XK', 'CK', 'LR'].includes(doc.doc_type)) {
    throw ruleViolation('INVALID_FORM', `Phiếu loại ${doc.doc_type} không dùng mẫu 02-VT (Phiếu xuất kho).`);
  }

  const allLines = db()
    .prepare(
      `SELECT l.*, i.code AS item_code, i.name AS item_name, i.spec,
              u.code AS unit_code, u.name AS unit_name,
              b.code AS bin_code, lt.lot_no
       FROM inventory_document_lines l
       JOIN items i ON i.id = l.item_id
       JOIN units u ON u.id = l.unit_id
       JOIN bins b ON b.id = l.bin_id
       LEFT JOIN lots lt ON lt.id = l.lot_id
       WHERE l.document_id = ?
       ORDER BY l.line_no ASC, l.id ASC`,
    )
    .all(docId);

  let filteredLines = allLines;
  if (doc.doc_type === 'LR') {
    if (form === '01-VT') {
      const targetRole = doc.reason === 'assembly' ? 'finished' : 'component';
      filteredLines = allLines.filter((l) => l.line_role === targetRole);
    } else {
      const targetRole = doc.reason === 'assembly' ? 'component' : 'finished';
      filteredLines = allLines.filter((l) => l.line_role === targetRole);
    }
  }

  // GĐ34 (Khâu 7): Tự điền cột "SL theo chứng từ" khi phiếu liên kết DMH / DBH / LSX; phiếu độc lập để trống.
  const resolveDocQty = (l) => {
    if (!doc.source_type || !doc.source_id) return null;
    const ratio = l.ratio && l.ratio > 0 ? l.ratio : 1;
    if (doc.source_type === 'DMH') {
      const poLine = l.source_line_id
        ? db().prepare('SELECT qty_milli, unit_id, base_qty_milli FROM purchase_order_lines WHERE id = ?').get(l.source_line_id)
        : db()
            .prepare(
              `SELECT qty_milli, unit_id, base_qty_milli FROM purchase_order_lines
               WHERE order_id = ? AND item_id = ?
               HAVING COUNT(*) = 1`,
            )
            .get(doc.source_id, l.item_id);
      if (!poLine) return null;
      return poLine.unit_id === l.unit_id
        ? fromMilli(poLine.qty_milli)
        : Number((fromMilli(poLine.base_qty_milli) / ratio).toFixed(3));
    }
    if (doc.source_type === 'DBH') {
      const soLine = l.source_line_id
        ? db().prepare('SELECT qty_milli, unit_id, base_qty_milli FROM sales_order_lines WHERE id = ?').get(l.source_line_id)
        : db()
            .prepare(
              `SELECT qty_milli, unit_id, base_qty_milli FROM sales_order_lines
               WHERE order_id = ? AND item_id = ?
               HAVING COUNT(*) = 1`,
            )
            .get(doc.source_id, l.item_id);
      if (!soLine) return null;
      return soLine.unit_id === l.unit_id
        ? fromMilli(soLine.qty_milli)
        : Number((fromMilli(soLine.base_qty_milli) / ratio).toFixed(3));
    }
    if (doc.source_type === 'LSX') {
      if (doc.doc_type === 'XK' && doc.reason === 'production_material') {
        const mat = db()
          .prepare(
            `SELECT m.bom_qty_milli, m.unit_id, i.base_unit_id,
                    COALESCE((SELECT iu.ratio FROM item_units iu WHERE iu.item_id = m.item_id AND iu.unit_id = m.unit_id), 1) AS mat_ratio
             FROM production_order_materials m
             JOIN items i ON i.id = m.item_id
             WHERE m.order_id = ? AND m.item_id = ?`,
          )
          .get(doc.source_id, l.item_id);
        if (!mat) return null;
        if (mat.unit_id === l.unit_id) return fromMilli(mat.bom_qty_milli);
        const matBase = fromMilli(mat.bom_qty_milli) * (mat.unit_id === mat.base_unit_id ? 1 : mat.mat_ratio);
        return Number((matBase / ratio).toFixed(3));
      }
      if (doc.doc_type === 'NK' && doc.reason === 'production_finished') {
        const po = db()
          .prepare('SELECT item_id, planned_qty_milli FROM production_orders WHERE id = ?')
          .get(doc.source_id);
        if (!po || po.item_id !== l.item_id) return null;
        return Number((fromMilli(po.planned_qty_milli) / ratio).toFixed(3));
      }
    }
    return null;
  };

  const lines = filteredLines.map((l, idx) => ({
    stt: idx + 1,
    itemCode: l.item_code,
    itemName: l.item_name + (l.spec ? ` (${l.spec})` : ''),
    unitName: l.unit_name || l.unit_code,
    unitCode: l.unit_code,
    docQty: resolveDocQty(l),
    actualQty: fromMilli(l.qty_milli),
    unitCost: l.unit_cost,
    amount: l.amount,
    binCode: l.bin_code,
    lotNo: l.lot_no ?? null,
  }));

  const totalAmount = lines.reduce((s, l) => s + (l.amount || 0), 0);
  const postingDate = doc.posting_date ?? doc.doc_date;
  const provisional = isRangeProvisional(postingDate, postingDate);

  // Số chứng từ gốc tham chiếu (ưu tiên external_doc_no, sau đó source_doc_no)
  let refDocNo = doc.external_doc_no || '';
  let refDocDate = doc.external_doc_date || null;
  if (!refDocNo && doc.source_type && doc.source_id) {
    const tblMap = {
      DMH: 'purchase_orders',
      DBH: 'sales_orders',
      LSX: 'production_orders',
      KK: 'stocktakes',
      NK: 'inventory_documents',
      XK: 'inventory_documents',
    };
    const tbl = tblMap[doc.source_type];
    if (tbl) {
      const src = db().prepare(`SELECT doc_no, doc_date FROM ${tbl} WHERE id = ?`).get(doc.source_id);
      if (src) {
        refDocNo = src.doc_no;
        refDocDate = src.doc_date;
      }
    }
  }

  const personName = doc.contact_name || doc.partner_name || '';
  const reasonText = doc.note || REASON_LABELS[doc.reason] || doc.reason;

  return {
    form,
    title: form === '01-VT' ? 'PHIẾU NHẬP KHO' : 'PHIẾU XUẤT KHO',
    company: getCompanyInfo(),
    documentId: doc.id,
    docNo: doc.doc_no,
    docType: doc.doc_type,
    docDate: doc.doc_date,
    postingDate,
    reason: doc.reason,
    reasonText,
    personName,
    partnerName: doc.partner_name || '',
    partnerAddress: doc.partner_address || '',
    refDocNo,
    refDocDate,
    warehouseCode: doc.warehouse_code,
    warehouseName: doc.warehouse_name,
    warehouseAddress: doc.warehouse_address || '',
    destWarehouseName: doc.dest_warehouse_name || '',
    attachedDocCount: doc.attached_doc_count ?? 0,
    createdByName: doc.created_by_name || '',
    isProvisionalCost: provisional,
    provisionalNote: provisional ? 'Giá tạm – kỳ chưa tính giá' : null,
    lines,
    totalAmount,
    amountInWords: numberToVietnameseMoney(totalAmount),
  };
}
