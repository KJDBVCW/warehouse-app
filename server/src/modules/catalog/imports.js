import ExcelJS from 'exceljs';
import { badRequest, ruleViolation } from '../../core/errors/index.js';
import { writeAudit } from '../../core/audit.js';
import { toMilli } from '../../core/qty.js';
import { db, tx } from './common.js';
import { insertItem, replaceItemUnits } from './items.js';
import { ITEM_TYPES, BIN_TYPES } from './schema.js';

/**
 * Nhập Excel danh mục (UC17). Hai bước: validate (trả lỗi theo dòng) rồi commit (ghi tất cả hoặc không gì).
 * Chỉ thêm mới; mã đã tồn tại báo lỗi, không ghi đè.
 */

const CODE_RE = /^[A-Za-z0-9._\-/]+$/;
const MAX_ROWS = 5000;

const yesNo = (v, def) => {
  if (v === '' || v === null || v === undefined) return def;
  const s = String(v).trim().toLowerCase();
  if (['có', 'co', 'x', '1', 'true', 'yes', 'y'].includes(s)) return true;
  if (['không', 'khong', '0', 'false', 'no', 'n'].includes(s)) return false;
  return undefined;
};

const num = (v) => {
  if (v === '' || v === null || v === undefined) return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
};

const ITEM_TYPE_ALIASES = {
  nvl: 'raw',
  tp: 'finished',
  btp: 'semi',
  ccdc: 'tool',
  pl: 'scrap',
  hh: 'goods',
  ...Object.fromEntries(Object.entries(ITEM_TYPES).map(([k, v]) => [v.toLowerCase(), k])),
  ...Object.fromEntries(Object.keys(ITEM_TYPES).map((k) => [k, k])),
};
const BIN_TYPE_ALIASES = {
  ...Object.fromEntries(Object.entries(BIN_TYPES).map(([k, v]) => [v.toLowerCase(), k])),
  ...Object.fromEntries(Object.keys(BIN_TYPES).map((k) => [k, k])),
  ke: 'shelf',
  san: 'floor',
};

export const TEMPLATES = {
  items: {
    name: 'Vật tư hàng hóa',
    columns: [
      { key: 'code', header: 'Mã hàng', required: true, example: 'HN-PP-001', note: 'Chữ không dấu, số, . _ - /' },
      { key: 'name', header: 'Tên hàng', required: true, example: 'Hạt nhựa PP H5300' },
      { key: 'type', header: 'Loại', required: true, example: 'NVL', note: 'NVL, TP, BTP, CCDC, PL, HH hoặc tên đầy đủ' },
      { key: 'group', header: 'Mã nhóm', example: 'HAT-NHUA', note: 'Phải có sẵn trong danh mục nhóm' },
      { key: 'unit', header: 'Mã ĐVT chính', required: true, example: 'KG', note: 'Phải có sẵn trong danh mục đơn vị' },
      { key: 'lot', header: 'Quản lý lô', example: 'Có', note: 'Có / Không (mặc định Không)' },
      { key: 'warehouse', header: 'Mã kho mặc định', example: 'K-NVL' },
      { key: 'min', header: 'Tồn tối thiểu', example: 500 },
      { key: 'max', header: 'Tồn tối đa', example: 5000 },
      { key: 'cost', header: 'Giá kế hoạch', example: 32000 },
      { key: 'byWh', header: 'Tính giá theo kho', example: 'Có', note: 'Có / Không (mặc định Có)' },
      { key: 'spec', header: 'Quy cách', example: 'Bao 25 kg' },
      { key: 'color', header: 'Màu', example: 'Trắng' },
      { key: 'alt1', header: 'Mã ĐVT phụ 1', example: 'BAO' },
      { key: 'ratio1', header: 'Tỷ lệ 1', example: 25, note: '1 ĐVT phụ = bao nhiêu ĐVT chính' },
      { key: 'alt2', header: 'Mã ĐVT phụ 2', example: 'TAN' },
      { key: 'ratio2', header: 'Tỷ lệ 2', example: 1000 },
    ],
  },
  bins: {
    name: 'Ô vị trí',
    columns: [
      { key: 'warehouse', header: 'Mã kho', required: true, example: 'K-NVL' },
      { key: 'zone', header: 'Mã khu', required: true, example: 'A' },
      { key: 'code', header: 'Mã ô', required: true, example: 'K-NVL-A-001', note: 'Duy nhất trong kho' },
      { key: 'binType', header: 'Loại ô', example: 'Pallet', note: 'Pallet / Kệ / Sàn (mặc định Pallet)' },
      { key: 'capacity', header: 'Sức chứa', example: 2 },
      { key: 'capacityUnit', header: 'Đơn vị sức chứa', example: 'pallet', note: 'pallet / kg' },
      { key: 'mixItems', header: 'Cho trộn mặt hàng', example: 'Không', note: 'Có / Không (mặc định Không)' },
      { key: 'mixLots', header: 'Cho trộn lô', example: 'Có', note: 'Có / Không (mặc định Có)' },
    ],
  },
};

function template(name) {
  const t = TEMPLATES[name];
  if (!t) throw badRequest('Mẫu nhập không hợp lệ.');
  return t;
}

export async function buildSample(name) {
  const t = template(name);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Dữ liệu');
  ws.columns = t.columns.map((c) => ({ header: c.required ? `${c.header} *` : c.header, key: c.key, width: Math.max(14, c.header.length + 6) }));
  ws.getRow(1).font = { bold: true };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9ECEF' } };
  ws.addRow(Object.fromEntries(t.columns.map((c) => [c.key, c.example ?? ''])));
  ws.views = [{ state: 'frozen', ySplit: 1 }];

  const guide = wb.addWorksheet('Hướng dẫn');
  guide.columns = [
    { header: 'Cột', key: 'h', width: 24 },
    { header: 'Bắt buộc', key: 'r', width: 10 },
    { header: 'Ghi chú', key: 'n', width: 60 },
  ];
  guide.getRow(1).font = { bold: true };
  t.columns.forEach((c) => guide.addRow({ h: c.header, r: c.required ? 'Có' : '', n: c.note ?? '' }));
  guide.addRow({});
  guide.addRow({ h: 'Lưu ý', n: 'Nhập từ dòng 2 của sheet "Dữ liệu". Dòng ví dụ có thể xóa hoặc sửa. Mã đã có trong hệ thống sẽ báo lỗi, không ghi đè.' });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function cellText(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if (v.richText) return v.richText.map((r) => r.text).join('');
    if ('result' in v) return cellText(v.result);
    if ('text' in v) return cellText(v.text);
    return '';
  }
  return v;
}

async function readRows(name, buffer) {
  const t = template(name);
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer);
  } catch {
    throw badRequest('File không đọc được. Hãy dùng file .xlsx theo mẫu.');
  }
  const ws = wb.getWorksheet('Dữ liệu') ?? wb.worksheets[0];
  if (!ws) throw badRequest('File không có sheet dữ liệu.');
  const header = ws.getRow(1).values.map((v) => String(cellText(v)).replace(/\*/g, '').trim().toLowerCase());
  const colIndex = {};
  for (const c of t.columns) {
    const idx = header.indexOf(c.header.toLowerCase());
    if (idx > 0) colIndex[c.key] = idx;
  }
  const missing = t.columns.filter((c) => c.required && !colIndex[c.key]);
  if (missing.length) throw badRequest(`Thiếu cột bắt buộc: ${missing.map((c) => c.header).join(', ')}.`);

  const rows = [];
  ws.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const rec = { _row: rowNumber };
    let any = false;
    for (const c of t.columns) {
      const raw = colIndex[c.key] ? cellText(row.getCell(colIndex[c.key]).value) : '';
      const v = typeof raw === 'string' ? raw.trim() : raw;
      rec[c.key] = v;
      if (v !== '' && v !== null) any = true;
    }
    if (any) rows.push(rec);
  });
  if (rows.length > MAX_ROWS) throw badRequest(`Tối đa ${MAX_ROWS} dòng mỗi lần nhập.`);
  return rows;
}

// ---------- Kiểm tra từng mẫu ----------

function lookup(sql) {
  const stmt = db().prepare(sql);
  const cache = new Map();
  return (...args) => {
    const k = args.join('\u0000').toLowerCase();
    if (!cache.has(k)) cache.set(k, stmt.get(...args) ?? null);
    return cache.get(k);
  };
}

function validateItems(rows) {
  const errors = [];
  const records = [];
  const seen = new Set();
  const unitBy = lookup("SELECT id, status FROM units WHERE code = ?");
  const groupBy = lookup("SELECT id, status FROM item_groups WHERE code = ?");
  const whBy = lookup("SELECT id, status FROM warehouses WHERE code = ?");
  const itemExists = lookup('SELECT 1 AS x FROM items WHERE code = ?');

  for (const r of rows) {
    const err = (field, message) => errors.push({ row: r._row, field, message });
    const code = String(r.code ?? '');
    if (!code) err('Mã hàng', 'Bắt buộc.');
    else if (!CODE_RE.test(code) || code.length > 50) err('Mã hàng', 'Chỉ gồm chữ không dấu, số và . _ - / (tối đa 50 ký tự).');
    else if (seen.has(code.toLowerCase())) err('Mã hàng', 'Bị lặp trong file.');
    else if (itemExists(code)) err('Mã hàng', 'Đã tồn tại trong hệ thống.');
    seen.add(code.toLowerCase());

    if (!r.name) err('Tên hàng', 'Bắt buộc.');
    const itemType = ITEM_TYPE_ALIASES[String(r.type ?? '').toLowerCase()];
    if (!itemType) err('Loại', 'Không hợp lệ. Dùng NVL, TP, BTP, CCDC, PL, HH.');

    const ref = (getter, value, field, label) => {
      if (!value) return null;
      const row = getter(String(value));
      if (!row) err(field, `${label} "${value}" không tồn tại.`);
      else if (row.status !== 'active') err(field, `${label} "${value}" đã ngừng theo dõi.`);
      return row?.id ?? null;
    };
    const baseUnitId = r.unit ? ref(unitBy, r.unit, 'Mã ĐVT chính', 'Đơn vị') : (err('Mã ĐVT chính', 'Bắt buộc.'), null);
    const groupId = ref(groupBy, r.group, 'Mã nhóm', 'Nhóm');
    const defaultWarehouseId = ref(whBy, r.warehouse, 'Mã kho mặc định', 'Kho');

    const lotTracked = yesNo(r.lot, false);
    if (lotTracked === undefined) err('Quản lý lô', 'Ghi Có hoặc Không.');
    const costingByWarehouse = yesNo(r.byWh, true);
    if (costingByWarehouse === undefined) err('Tính giá theo kho', 'Ghi Có hoặc Không.');

    const numField = (v, field) => {
      const n = num(v);
      if (Number.isNaN(n) || (n !== null && n < 0)) {
        err(field, 'Phải là số không âm.');
        return null;
      }
      return n;
    };
    const minStock = numField(r.min, 'Tồn tối thiểu');
    const maxStock = numField(r.max, 'Tồn tối đa');
    if (minStock !== null && maxStock !== null && minStock > maxStock) err('Tồn tối đa', 'Phải lớn hơn hoặc bằng tồn tối thiểu.');
    const plannedCost = numField(r.cost, 'Giá kế hoạch');

    const units = [];
    for (const [uk, rk, n] of [['alt1', 'ratio1', 1], ['alt2', 'ratio2', 2]]) {
      if (!r[uk] && (r[rk] === '' || r[rk] === null)) continue;
      const uid = r[uk] ? ref(unitBy, r[uk], `Mã ĐVT phụ ${n}`, 'Đơn vị') : (err(`Mã ĐVT phụ ${n}`, 'Thiếu mã đơn vị.'), null);
      const ratio = num(r[rk]);
      if (!(ratio > 0)) err(`Tỷ lệ ${n}`, 'Phải là số lớn hơn 0.');
      if (uid && uid === baseUnitId) err(`Mã ĐVT phụ ${n}`, 'Trùng đơn vị chính.');
      if (uid && units.some((u) => u.unitId === uid)) err(`Mã ĐVT phụ ${n}`, 'Bị lặp.');
      if (uid && ratio > 0) units.push({ unitId: uid, ratio });
    }

    records.push({
      code,
      name: String(r.name ?? '').slice(0, 300),
      itemType,
      groupId,
      baseUnitId,
      lotTracked: !!lotTracked,
      defaultWarehouseId,
      minStock,
      maxStock,
      plannedCost,
      costingByWarehouse: costingByWarehouse !== false,
      spec: String(r.spec ?? '').slice(0, 500),
      color: String(r.color ?? '').slice(0, 100),
      units,
    });
  }
  return { errors, records };
}

function validateBins(rows) {
  const errors = [];
  const records = [];
  const seen = new Set();
  const whBy = lookup('SELECT id, status FROM warehouses WHERE code = ?');
  const zoneBy = lookup('SELECT id, status FROM zones WHERE warehouse_id = ? AND code = ?');
  const binExists = lookup('SELECT 1 AS x FROM bins WHERE warehouse_id = ? AND code = ?');

  for (const r of rows) {
    const err = (field, message) => errors.push({ row: r._row, field, message });
    const wh = r.warehouse ? whBy(String(r.warehouse)) : null;
    if (!r.warehouse) err('Mã kho', 'Bắt buộc.');
    else if (!wh) err('Mã kho', `Kho "${r.warehouse}" không tồn tại.`);
    else if (wh.status !== 'active') err('Mã kho', `Kho "${r.warehouse}" đã ngừng theo dõi.`);

    const zone = wh && r.zone ? zoneBy(wh.id, String(r.zone)) : null;
    if (!r.zone) err('Mã khu', 'Bắt buộc.');
    else if (wh && !zone) err('Mã khu', `Khu "${r.zone}" không có trong kho "${r.warehouse}".`);
    else if (zone && zone.status !== 'active') err('Mã khu', `Khu "${r.zone}" đã ngừng theo dõi.`);

    const code = String(r.code ?? '');
    const key = `${wh?.id}|${code.toLowerCase()}`;
    if (!code) err('Mã ô', 'Bắt buộc.');
    else if (!CODE_RE.test(code) || code.length > 50) err('Mã ô', 'Chỉ gồm chữ không dấu, số và . _ - / (tối đa 50 ký tự).');
    else if (seen.has(key)) err('Mã ô', 'Bị lặp trong file.');
    else if (wh && binExists(wh.id, code)) err('Mã ô', 'Đã tồn tại trong kho.');
    seen.add(key);

    const binType = r.binType ? BIN_TYPE_ALIASES[String(r.binType).toLowerCase()] : 'pallet';
    if (!binType) err('Loại ô', 'Dùng Pallet, Kệ hoặc Sàn.');
    const capacity = num(r.capacity);
    const capacityUnit = r.capacityUnit ? String(r.capacityUnit).toLowerCase() : null;
    if (Number.isNaN(capacity) || (capacity !== null && capacity <= 0)) err('Sức chứa', 'Phải là số lớn hơn 0.');
    if (capacityUnit && !['pallet', 'kg'].includes(capacityUnit)) err('Đơn vị sức chứa', 'Dùng pallet hoặc kg.');
    if ((capacity === null) !== (capacityUnit === null)) err('Đơn vị sức chứa', 'Nhập cả sức chứa và đơn vị, hoặc để trống cả hai.');
    const mixItems = yesNo(r.mixItems, false);
    const mixLots = yesNo(r.mixLots, true);
    if (mixItems === undefined) err('Cho trộn mặt hàng', 'Ghi Có hoặc Không.');
    if (mixLots === undefined) err('Cho trộn lô', 'Ghi Có hoặc Không.');

    records.push({ warehouseId: wh?.id, zoneId: zone?.id, code, binType, capacity, capacityUnit, mixItems: !!mixItems, mixLots: mixLots !== false });
  }
  return { errors, records };
}

const VALIDATORS = { items: validateItems, bins: validateBins };

export async function validateImport(name, buffer) {
  if (!buffer) throw badRequest('Chưa chọn file.');
  const rows = await readRows(name, buffer);
  if (!rows.length) throw badRequest('File không có dòng dữ liệu nào.');
  const { errors, records } = VALIDATORS[name](rows);
  return { template: name, totalRows: rows.length, errors, records };
}

export async function commitImport(name, buffer, actor, ip) {
  const { totalRows, errors, records } = await validateImport(name, buffer);
  if (errors.length) {
    throw ruleViolation('IMPORT_HAS_ERRORS', `File còn ${errors.length} lỗi, chưa ghi dòng nào.`, errors.slice(0, 200).map((e) => ({ field: `Dòng ${e.row} – ${e.field}`, message: e.message })));
  }
  tx(() => {
    if (name === 'items') {
      for (const rec of records) {
        const id = insertItem(rec, actor.id);
        if (rec.units.length) replaceItemUnits(id, rec.units);
      }
    } else {
      const ins = db().prepare(
        `INSERT INTO bins (zone_id, warehouse_id, code, bin_type, capacity_milli, capacity_unit, allow_mixed_items, allow_mixed_lots, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of records) {
        ins.run(r.zoneId, r.warehouseId, r.code, r.binType, toMilli(r.capacity), r.capacityUnit, r.mixItems ? 1 : 0, r.mixLots ? 1 : 0, actor.id);
      }
    }
  });
  writeAudit({ userId: actor.id, action: `IMPORT_${name.toUpperCase()}`, entity: name, after: { rows: totalRows }, ip });
  return { template: name, imported: totalRows };
}
