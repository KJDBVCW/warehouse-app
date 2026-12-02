import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import ExcelJS from 'exceljs';
import { isCalendarDate } from '../../core/calendarDate.js';
import { badRequest, ruleViolation } from '../../core/errors/index.js';
import { writeAudit } from '../../core/audit.js';
import { toMilli } from '../../core/qty.js';
import { nextDocNumber } from '../../core/numbering.js';
import { getPeriodByDate } from '../../core/periods.js';
import { canUseWarehouse } from '../../core/warehouseScope.js';
import { recordDocumentEditor } from '../../core/approval/index.js';
import { assertOpeningBalancePreconditions } from '../inventory/service.js';
import { importsUploadDir } from '../inventory/attachments.js';
import { applyStocktakeCounts, isEntryInStocktakeScope } from '../stocktake/service.js';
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
      { key: 'packType', header: 'Dạng kiện', example: 'Bao', note: 'Bao, Thùng, Cuộn, Ống / thanh, Chai / can, Phuy, Pallet, Khác (hoặc bag/box/roll/tube/bottle/drum/pallet/other)' },
      { key: 'packQty', header: 'SL mỗi kiện', example: 25, note: 'Số lượng theo ĐVT chính trong 1 kiện' },
      { key: 'packLengthCm', header: 'Dài kiện (cm)', example: 60 },
      { key: 'packWidthCm', header: 'Rộng kiện (cm)', example: 40 },
      { key: 'packHeightCm', header: 'Cao kiện (cm)', example: 20 },
      { key: 'packWeightKg', header: 'Trọng lượng kiện (kg)', example: 25 },
      { key: 'packMaxStack', header: 'Số lớp tối đa', example: 5 },
      { key: 'packOrientation', header: 'Hướng đặt', example: 'Nằm', note: 'Nằm (flat) hoặc Đứng (upright)' },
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
  'opening-balance': {
    name: 'Số dư đầu kỳ',
    columns: [
      { key: 'docDate', header: 'Ngày chứng từ', required: true, example: '2026-01-01', note: 'Định dạng YYYY-MM-DD' },
      { key: 'postingDate', header: 'Ngày hạch toán', example: '2026-01-01', note: 'Mặc định bằng Ngày chứng từ; phải >= Ngày chứng từ và thuộc kỳ chưa khóa' },
      { key: 'warehouse', header: 'Mã kho', required: true, example: 'K-NVL', note: 'Kho đang dùng, được phân quyền và chưa có phát sinh NK/XK' },
      { key: 'bin', header: 'Mã ô', required: true, example: 'K-NVL-A-001', note: 'Ô đang hoạt động thuộc kho' },
      { key: 'item', header: 'Mã hàng', required: true, example: 'HN-PP-001' },
      { key: 'unit', header: 'Mã ĐVT', example: 'KG', note: 'Để trống dùng ĐVT chính của mặt hàng' },
      { key: 'lotNo', header: 'Số lô', example: 'LO-DK-01', note: 'Bắt buộc nếu mặt hàng quản lý lô; nếu chưa có hệ thống tự tạo' },
      { key: 'mfgDate', header: 'Ngày SX', example: '2025-12-01', note: 'YYYY-MM-DD (dùng khi tạo lô mới)' },
      { key: 'expDate', header: 'Hạn dùng', example: '2027-12-01', note: 'YYYY-MM-DD (dùng khi tạo lô mới)' },
      { key: 'initialStatus', header: 'Trạng thái tồn đầu', example: 'available', note: 'available / quarantine / locked; áp dụng cho lô mới, để trống = available' },
      { key: 'qty', header: 'Số lượng', required: true, example: 1000, note: 'Phải lớn hơn 0' },
      { key: 'unitCost', header: 'Đơn giá', example: 32000, note: 'Đơn giá theo ĐVT trên dòng' },
      { key: 'amount', header: 'Thành tiền', example: 32000000, note: 'Nếu bỏ trống sẽ tự tính = SL × Đơn giá' },
      { key: 'note', header: 'Ghi chú', example: 'Tồn đầu năm 2026' },
    ],
  },
  'stocktake-counts': {
    name: 'Số đếm kiểm kê',
    columns: [
      { key: 'bin', header: 'Mã ô', required: true, example: 'K-NVL-A-001', note: 'Ô thuộc kho và phạm vi của phiếu kiểm kê' },
      { key: 'item', header: 'Mã hàng', required: true, example: 'HN-PP-001', note: 'Mã vật tư hàng hóa đang dùng' },
      { key: 'lotNo', header: 'Số lô', example: 'LO-2026-01', note: 'Bắt buộc nếu mặt hàng quản lý theo lô' },
      { key: 'countedQty', header: 'Số lượng thực tế', required: true, example: 100, note: 'Số lượng thực đếm theo ĐVT chính (>= 0)' },
      { key: 'reason', header: 'Nguyên nhân', example: 'Hao hụt kiểm kê', note: 'Bắt buộc nếu có chênh lệch khi gửi duyệt' },
      { key: 'resolution', header: 'Hướng xử lý', example: 'Điều chỉnh giảm tồn', note: 'Bắt buộc nếu có chênh lệch khi gửi duyệt' },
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

    const PACK_TYPE_ALIASES = {
      bao: 'bag', bag: 'bag',
      thùng: 'box', thung: 'box', box: 'box',
      cuộn: 'roll', cuon: 'roll', roll: 'roll',
      'ống / thanh': 'tube', 'ống/thanh': 'tube', ong: 'tube', thanh: 'tube', tube: 'tube',
      'chai / can': 'bottle', 'chai/can': 'bottle', chai: 'bottle', can: 'bottle', bottle: 'bottle',
      phuy: 'drum', drum: 'drum',
      pallet: 'pallet',
      khác: 'other', khac: 'other', other: 'other',
    };
    const PACK_ORIENT_ALIASES = { nằm: 'flat', nam: 'flat', flat: 'flat', đứng: 'upright', dung: 'upright', upright: 'upright' };
    let packType = null;
    if (r.packType) {
      packType = PACK_TYPE_ALIASES[String(r.packType).toLowerCase()];
      if (!packType) err('Dạng kiện', 'Không hợp lệ. Dùng Bao, Thùng, Cuộn, Ống / thanh, Chai / can, Phuy, Pallet, Khác.');
    }
    const posNumField = (v, field, intOnly = false) => {
      const n = num(v);
      if (n === null) return null;
      if (Number.isNaN(n) || n <= 0 || (intOnly && !Number.isInteger(n))) {
        err(field, intOnly ? 'Phải là số nguyên dương.' : 'Phải là số lớn hơn 0.');
        return null;
      }
      return n;
    };
    const packQty = posNumField(r.packQty, 'SL mỗi kiện');
    const packLengthCm = posNumField(r.packLengthCm, 'Dài kiện (cm)', true);
    const packWidthCm = posNumField(r.packWidthCm, 'Rộng kiện (cm)', true);
    const packHeightCm = posNumField(r.packHeightCm, 'Cao kiện (cm)', true);
    const packWeightKg = posNumField(r.packWeightKg, 'Trọng lượng kiện (kg)');
    const packMaxStack = posNumField(r.packMaxStack, 'Số lớp tối đa', true);
    let packOrientation = null;
    if (r.packOrientation) {
      packOrientation = PACK_ORIENT_ALIASES[String(r.packOrientation).toLowerCase()];
      if (!packOrientation) err('Hướng đặt', 'Ghi Nằm hoặc Đứng.');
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
      packType,
      packQty,
      packLengthCm,
      packWidthCm,
      packHeightCm,
      packWeightKg,
      packMaxStack,
      packOrientation,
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

function validateOpeningBalance(rows, actor) {
  const errors = [];
  const records = [];
  const whBy = lookup('SELECT id, code, status FROM warehouses WHERE code = ?');
  const binBy = lookup('SELECT id, status FROM bins WHERE warehouse_id = ? AND code = ?');
  const itemBy = lookup('SELECT id, code, base_unit_id, lot_tracked, status FROM items WHERE code = ?');
  const unitBy = lookup('SELECT id, status FROM units WHERE code = ?');
  const altUnitBy = lookup('SELECT ratio FROM item_units WHERE item_id = ? AND unit_id = ?');
  const lotBy = lookup('SELECT id, mfg_date, exp_date, status FROM lots WHERE item_id = ? AND lot_no = ?');
  const cutoverChecked = new Set();
  const snapshotDateByWarehouse = new Map();

  for (const r of rows) {
    const err = (field, message, code) => errors.push({ row: r._row, field, message, ...(code ? { code } : {}) });

    const docDate = String(r.docDate ?? '').trim();
    const rawPostingDate = String(r.postingDate ?? '').trim();
    const postingDate = rawPostingDate || docDate;
    const validDocDate = isCalendarDate(docDate);
    const validPostingDate = isCalendarDate(postingDate);
    if (!docDate) err('Ngày chứng từ', 'Bắt buộc.');
    else if (!validDocDate) err('Ngày chứng từ', 'Ngày không hợp lệ. Dùng YYYY-MM-DD.');

    if (rawPostingDate && !validPostingDate) {
      err('Ngày hạch toán', 'Ngày không hợp lệ. Dùng YYYY-MM-DD.');
    } else if (validDocDate && validPostingDate) {
      if (postingDate < docDate) {
        err('Ngày hạch toán', 'Ngày hạch toán không được nhỏ hơn ngày chứng từ (BR-D8).', 'BR-D8_POSTING_BEFORE_DOC_DATE');
      } else {
        const p = getPeriodByDate(postingDate);
        if (p.lockStatus === 'locked') err('Ngày hạch toán', `Kỳ ${String(p.month).padStart(2, '0')}/${p.year} đã khóa sổ (BR08).`);
      }
    }

    const wh = r.warehouse ? whBy(String(r.warehouse)) : null;
    if (!r.warehouse) err('Mã kho', 'Bắt buộc.');
    else if (!wh) err('Mã kho', `Kho "${r.warehouse}" không tồn tại.`);
    else if (wh.status !== 'active') err('Mã kho', `Kho "${r.warehouse}" đã ngừng theo dõi.`);
    else if (actor && !canUseWarehouse(actor, wh.id)) err('Mã kho', `Bạn không được phân quyền trên kho "${r.warehouse}".`);
    else if (wh) {
      const snapshotDate = `${docDate}|${postingDate}`;
      const priorSnapshot = snapshotDateByWarehouse.get(wh.id);
      if (priorSnapshot && priorSnapshot !== snapshotDate) {
        err('Ngày chứng từ', 'Mỗi kho chỉ được nạp một ngày chốt tồn đầu kỳ trong một lần nhập.', 'BR-OB5_MIXED_CUTOVER_DATE');
      } else {
        snapshotDateByWarehouse.set(wh.id, snapshotDate);
      }
      if (!cutoverChecked.has(wh.id)) {
        cutoverChecked.add(wh.id);
        try {
          assertOpeningBalancePreconditions(wh.id);
        } catch (error) {
          err('Mã kho', error.message, error.code);
        }
      }
    }

    const bin = wh && r.bin ? binBy(wh.id, String(r.bin)) : null;
    if (!r.bin) err('Mã ô', 'Bắt buộc.');
    else if (wh && !bin) err('Mã ô', `Ô "${r.bin}" không có trong kho "${r.warehouse}".`);
    else if (bin && bin.status !== 'active') err('Mã ô', `Ô "${r.bin}" đang khóa hoặc ngừng theo dõi.`);

    const item = r.item ? itemBy(String(r.item)) : null;
    if (!r.item) err('Mã hàng', 'Bắt buộc.');
    else if (!item) err('Mã hàng', `Mặt hàng "${r.item}" không tồn tại.`);
    else if (item.status !== 'active') err('Mã hàng', `Mặt hàng "${r.item}" đã ngừng theo dõi.`);

    let unitId = item?.base_unit_id ?? null;
    let ratio = 1;
    if (r.unit) {
      const u = unitBy(String(r.unit));
      if (!u) err('Mã ĐVT', `Đơn vị "${r.unit}" không tồn tại.`);
      else if (u.status !== 'active') err('Mã ĐVT', `Đơn vị "${r.unit}" đã ngừng theo dõi.`);
      else if (item && u.id !== item.base_unit_id) {
        const alt = altUnitBy(item.id, u.id);
        if (!alt) err('Mã ĐVT', `Đơn vị "${r.unit}" không thuộc mặt hàng "${r.item}".`);
        else {
          unitId = u.id;
          ratio = alt.ratio;
        }
      } else {
        unitId = u.id;
      }
    }

    const lotNo = String(r.lotNo ?? '').trim();
    const mfgDate = String(r.mfgDate ?? '').trim() || null;
    const expDate = String(r.expDate ?? '').trim() || null;
    const rawInitialStatus = String(r.initialStatus ?? '').trim().toLowerCase();
    const initialStatusAliases = {
      '': 'available', available: 'available', 'khả dụng': 'available',
      quarantine: 'quarantine', 'chờ kiểm tra': 'quarantine', 'chờ kiểm tra chất lượng': 'quarantine',
      locked: 'locked', khóa: 'locked', 'khóa sử dụng': 'locked',
    };
    const initialStatus = initialStatusAliases[rawInitialStatus] ?? rawInitialStatus;
    if (!['available', 'quarantine', 'locked'].includes(initialStatus)) {
      err('Trạng thái tồn đầu', 'Chỉ nhận available, quarantine hoặc locked.');
    }
    if (item && !item.lot_tracked && initialStatus !== 'available') {
      err('Trạng thái tồn đầu', 'Chỉ mặt hàng theo dõi lô mới có thể nạp trạng thái chờ kiểm tra hoặc khóa.');
    }
    if (item) {
      if (item.lot_tracked && !lotNo) err('Số lô', 'Mặt hàng quản lý theo lô bắt buộc nhập số lô (BR-L1).');
      if (!item.lot_tracked && lotNo) err('Số lô', 'Mặt hàng không quản lý theo lô, để trống cột này.');
    }
    const validMfgDate = !mfgDate || isCalendarDate(mfgDate);
    const validExpDate = !expDate || isCalendarDate(expDate);
    if (!validMfgDate) err('Ngày SX', 'Ngày không hợp lệ. Dùng YYYY-MM-DD.');
    if (!validExpDate) err('Hạn dùng', 'Ngày không hợp lệ. Dùng YYYY-MM-DD.');
    if (mfgDate && expDate && validMfgDate && validExpDate && expDate < mfgDate) {
      err('Hạn dùng', 'Phải sau hoặc bằng ngày SX.');
    }
    // A3-a: kiểm tra lệch NSX/HSD nếu số lô đã tồn tại cho mặt hàng này
    if (item && item.lot_tracked && lotNo && validMfgDate && validExpDate) {
      const existingLot = lotBy(item.id, lotNo);
      if (existingLot && ((existingLot.mfg_date ?? null) !== mfgDate || (existingLot.exp_date ?? null) !== expDate)) {
        err('Số lô', `Lô "${lotNo}" đã tồn tại nhưng khác ngày SX hoặc hạn dùng (BR-L1).`, 'BR-L1_LOT_MISMATCH');
      }
      if (existingLot && existingLot.status !== initialStatus) {
        err('Trạng thái tồn đầu', `Lô "${lotNo}" đã tồn tại với trạng thái ${existingLot.status}; không thể nạp lại cùng lô bằng trạng thái khác.`);
      }
    }

    const qty = num(r.qty);
    if (qty === null || Number.isNaN(qty) || qty <= 0) err('Số lượng', 'Phải là số lớn hơn 0.');

    const rawCost = num(r.unitCost);
    const rawAmount = num(r.amount);
    if (Number.isNaN(rawCost) || (rawCost !== null && rawCost < 0)) err('Đơn giá', 'Phải là số không âm.');
    if (Number.isNaN(rawAmount) || (rawAmount !== null && rawAmount < 0)) err('Thành tiền', 'Phải là số không âm.');

    let unitCost = rawCost ?? 0;
    let amount = rawAmount !== null ? Math.round(rawAmount) : Math.round((qty ?? 0) * unitCost);
    if (rawCost === null && rawAmount !== null && qty > 0) {
      unitCost = Number((amount / qty).toFixed(4));
    }
    // B1: Số dư đầu kỳ bắt buộc đơn giá > 0
    if (qty > 0 && !(unitCost > 0)) {
      err('Đơn giá', 'Số dư đầu kỳ bắt buộc đơn giá lớn hơn 0 (BR-C1).', 'BR-C1_UNIT_COST_REQUIRED');
    }

    records.push({
      docDate,
      postingDate,
      warehouseId: wh?.id,
      warehouseCode: wh?.code,
      binId: bin?.id,
      itemId: item?.id,
      lotTracked: !!item?.lot_tracked,
      unitId,
      ratio,
      qty: qty ?? 0,
      lotNo: lotNo || null,
      mfgDate,
      expDate,
      initialStatus,
      unitCost,
      amount,
      note: String(r.note ?? '').slice(0, 300),
    });
  }
  return { errors, records };
}

function validateStocktakeCounts(rows, actor, options = {}) {
  const stocktakeId = Number(options.stocktakeId);
  if (!Number.isInteger(stocktakeId) || stocktakeId <= 0) {
    throw badRequest('Thiếu mã phiếu kiểm kê (stocktakeId) khi nhập Excel số đếm.');
  }
  const st = db().prepare('SELECT * FROM stocktakes WHERE id = ?').get(stocktakeId);
  if (!st) throw badRequest('Không tìm thấy phiếu kiểm kê.');
  if (st.status !== 'counting') {
    throw ruleViolation('INVALID_STATUS', 'Chỉ nhập Excel số đếm khi phiếu kiểm kê đang ở trạng thái Đang kiểm kê (đã chụp tồn).');
  }
  if (actor && !canUseWarehouse(actor, st.warehouse_id)) {
    throw ruleViolation('WAREHOUSE_FORBIDDEN', 'Bạn không được phân quyền trên kho của phiếu kiểm kê này.');
  }
  if (actor && actor.id !== st.created_by) {
    throw ruleViolation('BR-D7_NOT_CREATOR', 'Chỉ người lập phiếu kiểm kê mới được nhập số đếm.');
  }

  const errors = [];
  const records = [];
  const seen = new Set();
  const binBy = lookup('SELECT id, code, warehouse_id, zone_id, status FROM bins WHERE warehouse_id = ? AND code = ?');
  const itemBy = lookup('SELECT id, code, group_id, lot_tracked, status FROM items WHERE code = ?');
  const lotBy = lookup('SELECT id, lot_no FROM lots WHERE item_id = ? AND lot_no = ?');

  for (const r of rows) {
    const err = (field, message) => errors.push({ row: r._row, field, message });
    const bin = r.bin ? binBy(st.warehouse_id, String(r.bin)) : null;
    if (!r.bin) err('Mã ô', 'Bắt buộc.');
    else if (!bin) err('Mã ô', `Ô "${r.bin}" không có trong kho kiểm kê.`);

    const item = r.item ? itemBy(String(r.item)) : null;
    if (!r.item) err('Mã hàng', 'Bắt buộc.');
    else if (!item) err('Mã hàng', `Mặt hàng "${r.item}" không tồn tại.`);
    else if (item.status !== 'active') err('Mã hàng', `Mặt hàng "${r.item}" đã ngừng theo dõi.`);

    if (bin && item && !isEntryInStocktakeScope(st, bin, item)) {
      err('Mã ô', `Ô "${r.bin}" / hàng "${r.item}" nằm ngoài phạm vi kiểm kê của phiếu ${st.doc_no}.`);
    }

    let lotId = null;
    const lotNo = String(r.lotNo ?? '').trim();
    if (item) {
      if (item.lot_tracked) {
        if (!lotNo) err('Số lô', 'Mặt hàng quản lý theo lô bắt buộc nhập số lô.');
        else {
          const lot = lotBy(item.id, lotNo);
          if (!lot) err('Số lô', `Không tìm thấy lô "${lotNo}" của mặt hàng "${r.item}".`);
          else lotId = lot.id;
        }
      } else if (lotNo) {
        err('Số lô', 'Mặt hàng không quản lý theo lô, để trống cột này.');
      }
    }

    const countedQty = num(r.countedQty);
    if (countedQty === null || Number.isNaN(countedQty) || countedQty < 0) {
      err('Số lượng thực tế', 'Phải là số lớn hơn hoặc bằng 0.');
    }

    const key = `${bin?.id}|${item?.id}|${lotId ?? 0}`;
    if (bin && item) {
      if (seen.has(key)) err('Mã hàng', 'Trùng dòng (Ô + Hàng + Lô) trong file.');
      seen.add(key);
    }

    records.push({
      binId: bin?.id,
      itemId: item?.id,
      lotId,
      countedQty: countedQty ?? 0,
      reason: String(r.reason ?? '').trim().slice(0, 300),
      resolution: String(r.resolution ?? '').trim().slice(0, 300),
    });
  }
  return { errors, records };
}

const VALIDATORS = {
  items: validateItems,
  bins: validateBins,
  'opening-balance': validateOpeningBalance,
  'stocktake-counts': validateStocktakeCounts,
};

export async function validateImport(name, buffer, actor = null, options = {}) {
  if (!buffer) throw badRequest('Chưa chọn file.');
  const rows = await readRows(name, buffer);
  if (!rows.length) throw badRequest('File không có dòng dữ liệu nào.');
  const { errors, records } = VALIDATORS[name](rows, actor, options);
  return { template: name, totalRows: rows.length, errors, records };
}

export async function commitImport(name, buffer, actor, ip, fileMeta = null, options = {}) {
  const { totalRows, errors, records } = await validateImport(name, buffer, actor, options);
  if (errors.length) {
    for (const code of [
      'BR-OB1_WAREHOUSE_HAS_TRANSACTIONS',
      'BR-D8_POSTING_BEFORE_DOC_DATE',
      'BR-L1_LOT_MISMATCH',
      'BR-C1_UNIT_COST_REQUIRED',
    ]) {
      const hit = errors.find((e) => e.code === code);
      if (hit) {
        throw ruleViolation(
          code,
          hit.message,
          errors.slice(0, 200).map((e) => ({ field: `Dòng ${e.row} – ${e.field}`, message: e.message })),
        );
      }
    }
    throw ruleViolation('IMPORT_HAS_ERRORS', `File còn ${errors.length} lỗi, chưa ghi dòng nào.`, errors.slice(0, 200).map((e) => ({ field: `Dòng ${e.row} – ${e.field}`, message: e.message })));
  }

  // TV6: Lưu file Excel gốc lên đĩa server
  const dir = importsUploadDir();
  fs.mkdirSync(dir, { recursive: true });
  const originalName = fileMeta?.originalname || `import-${name}.xlsx`;
  const mimeType = fileMeta?.mimetype || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const storedFile = `imp-${name}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.xlsx`;
  const fullPath = path.join(dir, storedFile);
  fs.writeFileSync(fullPath, buffer);

  let createdDocs;
  let importRunId;
  try {
    tx(() => {
      importRunId = Number(
        db()
          .prepare(
            `INSERT INTO import_runs (template, original_name, stored_file, mime_type, file_size, total_rows, result_json, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(name, originalName, storedFile, mimeType, buffer.length, totalRows, '{}', actor.id).lastInsertRowid,
      );

      if (name === 'items') {
        for (const rec of records) {
          const id = insertItem(rec, actor.id);
          if (rec.units.length) replaceItemUnits(id, rec.units);
        }
      } else if (name === 'bins') {
        const ins = db().prepare(
          `INSERT INTO bins (zone_id, warehouse_id, code, bin_type, capacity_milli, capacity_unit, allow_mixed_items, allow_mixed_lots, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        for (const r of records) {
          ins.run(r.zoneId, r.warehouseId, r.code, r.binType, toMilli(r.capacity), r.capacityUnit, r.mixItems ? 1 : 0, r.mixLots ? 1 : 0, actor.id);
        }
      } else if (name === 'opening-balance') {
        // Gom các dòng theo (Ngày chứng từ, Ngày hạch toán, Kho) để sinh phiếu Số dư đầu kỳ (DK) ở trạng thái Nháp.
        // A3: KHÔNG tạo bản ghi `lots` lúc nhập Excel (chỉ lưu thông tin lô trên dòng phiếu; tạo lô khi ghi sổ).
        const groups = new Map();
        for (const r of records) {
          const key = `${r.docDate}|${r.postingDate}|${r.warehouseId}`;
          if (!groups.has(key)) {
            groups.set(key, { docDate: r.docDate, postingDate: r.postingDate, warehouseId: r.warehouseId, warehouseCode: r.warehouseCode, rows: [] });
          }
          groups.get(key).rows.push(r);
        }
        const insDoc = db().prepare(
          `INSERT INTO inventory_documents
            (doc_no, doc_date, posting_date, doc_type, reason, warehouse_id, import_run_id, status, note, version, created_by)
           VALUES (?, ?, ?, 'DK', 'opening', ?, ?, 'draft', ?, 1, ?)`,
        );
        const insLine = db().prepare(
          `INSERT INTO inventory_document_lines
            (document_id, line_no, item_id, unit_id, qty_milli, ratio, base_qty_milli, lot_id,
             new_lot_no, new_lot_mfg_date, new_lot_exp_date, new_lot_status, bin_id, unit_cost, amount, keep_manual_cost, note)
           VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
        );
        createdDocs = [];
        for (const g of groups.values()) {
          assertOpeningBalancePreconditions(g.warehouseId);
          const docNo = nextDocNumber('DK', g.docDate);
          const docId = Number(
            insDoc.run(docNo, g.docDate, g.postingDate, g.warehouseId, importRunId, `Nhập số dư đầu kỳ từ Excel (${originalName})`, actor.id)
              .lastInsertRowid,
          );
          g.rows.forEach((r, idx) => {
            insLine.run(
              docId,
              idx + 1,
              r.itemId,
              r.unitId,
              toMilli(r.qty),
              r.ratio,
              toMilli(r.qty * r.ratio),
              r.lotTracked ? r.lotNo : null,
              r.lotTracked ? r.mfgDate : null,
              r.lotTracked ? r.expDate : null,
              r.lotTracked ? r.initialStatus : 'available',
              r.binId,
              r.unitCost,
              r.amount,
              r.note,
            );
          });
          recordDocumentEditor('OPENING_BALANCE', docId, actor.id);
          writeAudit({
            userId: actor.id,
            action: 'DOC_CREATE',
            entity: 'inventory_documents',
            entityId: docId,
            after: { docNo, docType: 'DK', docDate: g.docDate, postingDate: g.postingDate, importRunId, lineCount: g.rows.length },
            ip,
          });
          createdDocs.push({ id: docId, docNo, docDate: g.docDate, postingDate: g.postingDate, warehouseCode: g.warehouseCode, lineCount: g.rows.length });
        }
      } else if (name === 'stocktake-counts') {
        applyStocktakeCounts(Number(options.stocktakeId), records, { source: 'import', importRunId }, actor, ip);
      }

      const resultSummary = { imported: totalRows, ...(createdDocs ? { documents: createdDocs } : {}) };
      db().prepare('UPDATE import_runs SET result_json = ? WHERE id = ?').run(JSON.stringify(resultSummary), importRunId);

      // TV1: Ghi nhật ký nhập Excel TRONG CÙNG TRANSACTION
      writeAudit({
        userId: actor.id,
        action: `IMPORT_${name.toUpperCase().replace(/-/g, '_')}`,
        entity: 'import_runs',
        entityId: importRunId,
        after: { template: name, originalName, rows: totalRows, documents: createdDocs },
        ip,
      });
    });
  } catch (err) {
    fs.rmSync(fullPath, { force: true });
    throw err;
  }

  return { template: name, importRunId, imported: totalRows, ...(createdDocs ? { documents: createdDocs } : {}) };
}
