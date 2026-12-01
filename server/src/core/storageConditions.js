import { getDb } from '../db/connection.js';
import { ruleViolation } from './errors/index.js';

const db = () => getDb();

/** Danh sách điều kiện bảo quản chuẩn (Phần E – GĐ6B). */
export const STORAGE_CONDITIONS = {
  dry: 'Khô ráo / kiểm soát độ ẩm',
  no_sun_heat: 'Tránh nắng – nhiệt',
  flammable: 'Hàng dễ cháy',
  chemical: 'Hóa chất',
};

export const STORAGE_CONDITION_CODES = Object.keys(STORAGE_CONDITIONS);

/** Màu hiển thị mặc định theo loại kho (thống nhất ở mọi màn hình và Excel – Phần A0/A2/G4). */
export const WAREHOUSE_TYPE_COLORS = {
  raw: '#1677ff',       // Xanh dương – Nguyên vật liệu
  finished: '#52c41a',  // Xanh lá – Thành phẩm
  goods: '#13c2c2',     // Xanh ngọc – Hàng hóa
  processing: '#fa8c16', // Cam – Kho xử lý
  recycling: '#722ed1',  // Tím – Kho phế liệu tái chế
  disposal: '#cf1322',   // Đỏ đậm – Kho hủy
  new_items: '#eb2f96',  // Hồng đậm – Kho hàng mới (chờ xếp POG)
  scrap: '#cf1322',      // Tương thích ngược dữ liệu cũ (Kho hủy)
};

/** Màu hiển thị mặc định theo loại khu. */
export const ZONE_TYPE_COLORS = {
  receiving: '#4096ff',
  storage: '#95de64',
  quarantine: '#ffc069',
  shipping: '#5cdbd3',
  scrap: '#b37feb',
};

/** Bảng màu mức đầy kệ trên mặt bằng (H3 – A0 mục 2). */
export const RACK_FILL_COLORS = {
  empty: { color: '#f5f5f5', border: '#bfbfbf', label: 'Trống (0%)' },
  low: { color: '#b7eb8f', border: '#52c41a', label: 'Còn trống (< 40%)' },
  medium: { color: '#91caff', border: '#1677ff', label: 'Đang dùng (40–79%)' },
  nearly_full: { color: '#ffd591', border: '#fa8c16', label: 'Gần đầy (≥ 80%)' },
};

/** Bảng màu trạng thái ô thống nhất (A2 – màn hình & Excel). */
export const BIN_STATUS_COLORS = {
  empty: { color: '#f0f0f0', border: '#bfbfbf', label: 'Trống' },
  in_use: { color: '#91caff', border: '#1677ff', label: 'Đang dùng' },
  nearly_full: { color: '#ffd591', border: '#fa8c16', label: 'Gần đầy (≥ 80%)' },
  quarantine_lot: { color: '#d3adf7', border: '#722ed1', label: 'Có lô Chờ kiểm tra' },
  expired_lot: { color: '#ffa39e', border: '#cf1322', label: 'Có lô hết hạn' },
  locked: { color: '#8c8c8c', border: '#434343', label: 'Khóa' },
  wrong_condition: { color: '#ffadd2', border: '#c41d7f', label: 'Sai điều kiện bảo quản' },
  aisle: { color: '#d9d9d9', border: '#8c8c8c', label: 'Lối đi' },
};

export function parseConditions(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return [...new Set(raw.filter((c) => STORAGE_CONDITION_CODES.includes(c)))];
  }
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return [...new Set(arr.filter((c) => STORAGE_CONDITION_CODES.includes(c)))];
  } catch {
    return [];
  }
}

export function serializeConditions(arr) {
  return JSON.stringify(parseConditions(arr));
}

/** Khả năng đáp ứng hiệu lực của một khu (kết hợp khu + kho chứa nó). */
export function effectiveZoneCapabilities(zone, warehouse) {
  const whConds = parseConditions(warehouse?.storage_conditions_json ?? warehouse?.storageConditions);
  const zConds = parseConditions(zone?.storage_conditions_json ?? zone?.storageConditions);
  const conditions = new Set([...whConds, ...zConds]);

  const zTemp = zone?.design_temp_max ?? zone?.designTempMax ?? null;
  const wTemp = warehouse?.design_temp_max ?? warehouse?.designTempMax ?? null;
  const designTempMax = zTemp !== null && zTemp !== undefined ? Number(zTemp) : wTemp !== null && wTemp !== undefined ? Number(wTemp) : null;

  const zHum = zone?.design_humidity_max ?? zone?.designHumidityMax ?? null;
  const wHum = warehouse?.design_humidity_max ?? warehouse?.designHumidityMax ?? null;
  const designHumidityMax = zHum !== null && zHum !== undefined ? Number(zHum) : wHum !== null && wHum !== undefined ? Number(wHum) : null;

  return { conditions, designTempMax, designHumidityMax };
}

/**
 * Kiểm tra điều kiện bảo quản giữa mặt hàng và khu/kho (Phần E).
 * Trả về `{ ok: boolean, missing: string[] }`.
 */
export function evaluateStorageCondition(item, zone, warehouse) {
  if (!item || !zone) return { ok: true, missing: [] };
  const requiredConds = parseConditions(item.storage_conditions_json ?? item.storageConditions);
  const reqMaxTemp = item.max_temp ?? item.maxTemp ?? null;
  const reqMaxHumidity = item.max_humidity ?? item.maxHumidity ?? null;

  if (requiredConds.length === 0 && reqMaxTemp === null && reqMaxHumidity === null) {
    return { ok: true, missing: [] };
  }

  const cap = effectiveZoneCapabilities(zone, warehouse);
  const missing = [];

  for (const code of requiredConds) {
    if (!cap.conditions.has(code)) {
      missing.push(STORAGE_CONDITIONS[code] ?? code);
    }
  }
  if (reqMaxTemp !== null && reqMaxTemp !== undefined) {
    if (cap.designTempMax === null || cap.designTempMax > Number(reqMaxTemp)) {
      missing.push(
        cap.designTempMax === null
          ? `nhiệt độ tối đa ≤ ${reqMaxTemp}°C (khu/kho chưa khai báo nhiệt độ thiết kế)`
          : `nhiệt độ tối đa ≤ ${reqMaxTemp}°C (khu/kho thiết kế ${cap.designTempMax}°C)`,
      );
    }
  }
  if (reqMaxHumidity !== null && reqMaxHumidity !== undefined) {
    if (cap.designHumidityMax === null || cap.designHumidityMax > Number(reqMaxHumidity)) {
      missing.push(
        cap.designHumidityMax === null
          ? `độ ẩm tối đa ≤ ${reqMaxHumidity}% (khu/kho chưa khai báo độ ẩm thiết kế)`
          : `độ ẩm tối đa ≤ ${reqMaxHumidity}% (khu/kho thiết kế ${cap.designHumidityMax}%)`,
      );
    }
  }

  return { ok: missing.length === 0, missing };
}

/**
 * Chặn với `BR-ST1_STORAGE_CONDITION` khi ô thuộc khu/kho không đáp ứng đủ điều kiện bảo quản của mặt hàng.
 */
export function assertBinMeetsItemStorage(itemId, binId, { field = 'binId', prefix = '' } = {}) {
  const item = db()
    .prepare('SELECT id, code, name, storage_conditions_json, max_temp, max_humidity FROM items WHERE id = ?')
    .get(itemId);
  if (!item) return;
  const loc = db()
    .prepare(
      `SELECT b.id AS bin_id, b.code AS bin_code,
              z.id AS zone_id, z.code AS zone_code, z.name AS zone_name,
              z.storage_conditions_json AS z_conds, z.design_temp_max AS z_temp, z.design_humidity_max AS z_hum,
              w.id AS wh_id, w.code AS wh_code, w.name AS wh_name,
              w.storage_conditions_json AS w_conds, w.design_temp_max AS w_temp, w.design_humidity_max AS w_hum
       FROM bins b
       JOIN zones z ON z.id = b.zone_id
       JOIN warehouses w ON w.id = b.warehouse_id
       WHERE b.id = ?`,
    )
    .get(binId);
  if (!loc) return;

  const res = evaluateStorageCondition(
    item,
    { storage_conditions_json: loc.z_conds, design_temp_max: loc.z_temp, design_humidity_max: loc.z_hum },
    { storage_conditions_json: loc.w_conds, design_temp_max: loc.w_temp, design_humidity_max: loc.w_hum },
  );
  if (!res.ok) {
    const p = prefix ? `${prefix}: ` : '';
    const msg = `${p}Ô "${loc.bin_code}" (khu ${loc.zone_code}, kho ${loc.wh_code}) không đáp ứng điều kiện bảo quản của "${item.code}": thiếu ${res.missing.join('; ')}.`;
    throw ruleViolation('BR-ST1_STORAGE_CONDITION', msg, [{ field, message: msg }]);
  }
}

// =========================================================================
// Phần D: Quy tắc loại kho (Kho xử lý, Kho hủy, Kho phế liệu tái chế)
// =========================================================================

export const isProcessingWarehouse = (wh) => wh?.type === 'processing';
export const isDisposalWarehouse = (wh) => wh?.type === 'disposal' || wh?.type === 'scrap';

export const isDisposalTransfer = (docType, reason, from, to) =>
  docType === 'CK' && reason === 'transfer' && isProcessingWarehouse(from) && isDisposalWarehouse(to);

export function assertDisposalOrigin({ sourceType, sourceId, warehouseId, itemId, lotId, postingDate }) {
  const origin = ['NK', 'CK'].includes(sourceType) && db().prepare(
    `SELECT 1 FROM stock_ledger s JOIN inventory_documents d ON d.id = s.document_id
      WHERE d.id = ? AND d.doc_type = ? AND d.status = 'posted'
        AND s.warehouse_id = ? AND s.item_id = ? AND s.lot_id = ?
        AND s.qty_in_milli > 0 AND s.posting_date <= ? LIMIT 1`,
  ).get(sourceId, sourceType, warehouseId, itemId, lotId, postingDate);
  if (!origin) {
    throw ruleViolation('BR-WH5_DISPOSAL_ORIGIN_REQUIRED',
      'Chọn phiếu nhập hoặc phiếu chuyển kho gốc đã ghi nhận lô này vào Kho xử lý trước hoặc trong ngày hạch toán.',
      [{ field: 'sourceId', message: 'Chứng từ gốc phải có phát sinh nhập của đúng lô tại Kho xử lý.' }]);
  }
}
export const isRecyclingWarehouse = (wh) => wh?.type === 'recycling';
export const isNewItemsWarehouse = (wh) => wh?.type === 'new_items';
export const isNormalStorageWarehouse = (wh) => ['raw', 'finished', 'goods', 'recycling'].includes(wh?.type);

/**
 * Kiểm tra quy tắc loại kho cho chứng từ kho (Phần D1, D2, D3).
 * Áp dụng cả khi lưu, gửi duyệt và ghi sổ.
 */
export function assertWarehouseTypeDocRules({ docType, reason, warehouse, destWarehouse = null, inspectionResult = '', allowSystemReason = false }) {
  if (!warehouse) return;

  // D1: Kho xử lý – hàng ra khỏi kho xử lý chỉ theo 4 cách:
  // (1) XK sales (2) XK supplier_return (3) CK về kho thường kèm kết quả kiểm tra đạt (4) CK sang kho hủy
  if (isProcessingWarehouse(warehouse)) {
    if (docType === 'XK') {
      const allowed = new Set(['sales', 'supplier_return']);
      if (allowSystemReason) {
        allowed.add('stocktake_shortage');
        allowed.add('transfer_loss');
      }
      if (!allowed.has(reason)) {
        throw ruleViolation(
          'BR-WH1_PROCESSING_OUT_NOT_ALLOWED',
          `Kho xử lý "${warehouse.code}" chỉ được xuất theo 4 hướng: bán hàng, trả nhà cung cấp, chuyển về kho thường (khi đạt kiểm tra) hoặc chuyển sang kho hủy.`,
          [{ field: 'reason', message: 'Lý do xuất không được phép tại kho xử lý (BR-WH1).' }],
        );
      }
    } else if (docType === 'CK' && reason === 'transfer') {
      if (!destWarehouse) {
        throw ruleViolation('BR-WH1_PROCESSING_OUT_NOT_ALLOWED', 'Chuyển kho từ kho xử lý phải chọn kho đích hợp lệ.', [
          { field: 'destWarehouseId', message: 'Chọn kho đích hợp lệ.' },
        ]);
      }
      if (isDisposalWarehouse(destWarehouse)) {
        // Cách 4: Chuyển sang kho hủy → hợp lệ
      } else if (isNormalStorageWarehouse(destWarehouse)) {
        // Cách 3: Chuyển về kho thường khi kiểm tra đạt → bắt buộc ghi kết quả kiểm tra
        if (!String(inspectionResult ?? '').trim()) {
          throw ruleViolation(
            'BR-WH1_PROCESSING_OUT_NOT_ALLOWED',
            `Chuyển hàng từ kho xử lý "${warehouse.code}" về kho thường "${destWarehouse.code}" bắt buộc nhập kết quả kiểm tra đạt.`,
            [{ field: 'inspectionResult', message: 'Bắt buộc nhập kết quả kiểm tra đạt khi chuyển từ kho xử lý về kho thường.' }],
          );
        }
      } else {
        throw ruleViolation(
          'BR-WH1_PROCESSING_OUT_NOT_ALLOWED',
          `Từ kho xử lý "${warehouse.code}" chỉ được chuyển về kho thường (khi đạt kiểm tra) hoặc chuyển sang kho hủy.`,
          [{ field: 'destWarehouseId', message: 'Kho đích không hợp lệ đối với kho xử lý.' }],
        );
      }
    } else if (docType === 'LR') {
      throw ruleViolation(
        'BR-WH1_PROCESSING_OUT_NOT_ALLOWED',
        `Không được lập phiếu lắp ráp / tháo dỡ tại kho xử lý "${warehouse.code}".`,
        [{ field: 'warehouseId', message: 'Kho xử lý không cho phép lắp ráp / tháo dỡ.' }],
      );
    }
  }

  // D2: Kho hủy (disposal / scrap cũ) – chỉ xuất hủy (XK disposal); hàng vào chỉ qua chuyển kho (hoặc số dư đầu kỳ / kiểm kê)
  if (isDisposalWarehouse(warehouse)) {
    if (docType === 'XK') {
      const allowed = new Set(['disposal']);
      if (allowSystemReason) {
        allowed.add('stocktake_shortage');
        allowed.add('transfer_loss');
      }
      if (!allowed.has(reason)) {
        throw ruleViolation(
          'BR-WH2_DISPOSAL_OUT_ONLY',
          `Kho hủy "${warehouse.code}" chỉ được lập phiếu xuất hủy (không xuất bán, không xuất sản xuất, không xuất khác).`,
          [{ field: 'reason', message: 'Kho hủy chỉ cho phép xuất hủy (BR-WH2).' }],
        );
      }
    } else if (docType === 'CK' && reason === 'transfer') {
      throw ruleViolation(
        'BR-WH2_DISPOSAL_OUT_ONLY',
        `Kho hủy "${warehouse.code}" không được chuyển hàng sang kho khác; chỉ được xuất hủy.`,
        [{ field: 'warehouseId', message: 'Kho hủy không được chuyển đi (BR-WH2).' }],
      );
    } else if (docType === 'LR') {
      throw ruleViolation(
        'BR-WH2_DISPOSAL_OUT_ONLY',
        `Kho hủy "${warehouse.code}" không được lập phiếu lắp ráp / tháo dỡ.`,
        [{ field: 'warehouseId', message: 'Kho hủy chỉ cho phép xuất hủy (BR-WH2).' }],
      );
    } else if (docType === 'NK') {
      // Hàng vào kho hủy chỉ bằng chuyển kho (CK đến kho hủy) hoặc phiếu kiểm kê hệ thống
      if (!(allowSystemReason && reason === 'stocktake_surplus')) {
        throw ruleViolation(
          'BR-WH2_DISPOSAL_IN_TRANSFER_ONLY',
          `Hàng vào kho hủy "${warehouse.code}" chỉ đi qua phiếu chuyển kho (từ kho xử lý / kho khác), không nhập kho trực tiếp.`,
          [{ field: 'warehouseId', message: 'Hàng vào kho hủy chỉ đi qua chuyển kho (BR-WH2).' }],
        );
      }
    }
  }

  // G4: Kho hàng mới (`new_items`) – chỉ ra bằng chuyển kho (CK) sang kho có POG; chặn mọi lý do xuất / lắp ráp khác
  if (isNewItemsWarehouse(warehouse)) {
    if (docType === 'XK') {
      const allowed = new Set();
      if (allowSystemReason) {
        allowed.add('stocktake_shortage');
        allowed.add('transfer_loss');
      }
      if (!allowed.has(reason)) {
        throw ruleViolation(
          'BR-WH3_NEW_ITEMS_TRANSFER_ONLY',
          `Hàng từ Kho hàng mới "${warehouse.code}" chỉ được ra bằng phiếu chuyển kho sang kho đã có POG, không được xuất trực tiếp.`,
          [{ field: 'warehouseId', message: 'Kho hàng mới chỉ cho phép chuyển kho sang kho có POG (BR-WH3).' }],
        );
      }
    } else if (docType === 'LR') {
      throw ruleViolation(
        'BR-WH3_NEW_ITEMS_TRANSFER_ONLY',
        `Không được lập phiếu lắp ráp / tháo dỡ tại Kho hàng mới "${warehouse.code}".`,
        [{ field: 'warehouseId', message: 'Kho hàng mới chỉ cho phép chuyển kho sang kho có POG (BR-WH3).' }],
      );
    } else if (docType === 'CK' && reason === 'transfer') {
      if (!destWarehouse || !['raw', 'finished', 'goods'].includes(destWarehouse.type)) {
        throw ruleViolation(
          'BR-WH3_NEW_ITEMS_TRANSFER_ONLY',
          `Hàng từ Kho hàng mới "${warehouse.code}" chỉ được chuyển sang kho NVL / Thành phẩm / Hàng hóa có POG cho mặt hàng.`,
          [{ field: 'destWarehouseId', message: 'Kho đích phải là kho lưu trữ có POG (BR-WH3).' }],
        );
      }
    }
  }
}
