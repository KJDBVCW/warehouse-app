import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import ExcelJS from 'exceljs';
import { getDb } from '../../db/connection.js';
import { badRequest, notFound, ruleViolation } from '../../core/errors/index.js';
import { writeAudit } from '../../core/audit.js';
import { allowedWarehouseIds, canUseWarehouse } from '../../core/warehouseScope.js';
import { rectInside, rectsOverlap } from '../../core/layoutGeometry.js';
import { WAREHOUSE_TYPE_COLORS } from '../../core/storageConditions.js';
import { layoutUploadsDir } from './excelLayout.js';

const db = () => getDb();
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

export const FACTORY_CELL_CM = 100; // GĐ6D Phần 1: mỗi ô Excel khuôn viên = 1 m = 100 cm
const GRID_START_ROW = 4;
const GRID_START_COL = 2;
const structureKinds = {
  XUONG: { kind: 'factory', fill: 'FFE9E1F0' },
  BAI: { kind: 'parking', fill: 'FFE6F4FF' },
  VP: { kind: 'office', fill: 'FFF3DDE7' },
  NHAN: { kind: 'staging_in', fill: 'FFFFE7BA' },
  XUAT: { kind: 'staging_out', fill: 'FFF2E4DB' },
  KHAC: { kind: 'other', fill: 'FFF0F0F0' },
};

function colToLetter(col) {
  let c = col;
  let out = '';
  while (c > 0) {
    const rem = (c - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    c = Math.floor((c - 1) / 26);
  }
  return out;
}

function cellAddr(row, col) {
  return `${colToLetter(col)}${row}`;
}

function hexToArgb(hex, fallback = 'FF1677FF') {
  if (!hex || typeof hex !== 'string') return fallback;
  const clean = hex.replace('#', '').trim();
  if (/^[0-9A-Fa-f]{6}$/.test(clean)) return `FF${clean.toUpperCase()}`;
  return fallback;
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
  return String(v);
}

function parseNum(v) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  const n = Number(s.replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}

function parseRangeA1(rangeStr) {
  const m = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/i.exec(String(rangeStr).trim());
  if (!m) return null;
  const letterToCol = (s) => {
    let n = 0;
    for (const ch of s.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
    return n;
  };
  return {
    r1: Number(m[2]),
    c1: letterToCol(m[1]),
    r2: Number(m[4]),
    c2: letterToCol(m[3]),
  };
}

function parseSiteLayout(raw) {
  const def = { gates: [], roads: [], structures: [] };
  if (!raw) return def;
  try {
    const v = JSON.parse(raw);
    return {
      gates: Array.isArray(v?.gates) ? v.gates : [],
      roads: Array.isArray(v?.roads) ? v.roads : [],
      structures: Array.isArray(v?.structures) ? v.structures : [],
    };
  } catch {
    return def;
  }
}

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

/**
 * GĐ6D Phần 1: Xuất tệp mẫu Excel sơ đồ khuôn viên nhà máy (tỷ lệ 1 m/ô).
 * Gồm sheet "Hướng dẫn" và sheet "Khuôn viên" nạp sẵn dữ liệu hiện tại của nhà máy.
 */
export async function exportFactoryExcelTemplate(actor) {
  const company = db()
    .prepare('SELECT name, site_length_cm, site_width_cm, site_layout_json FROM company_info WHERE id = 1')
    .get();
  const siteLayout = parseSiteLayout(company?.site_layout_json);
  const siteLenM = Math.max(10, Math.round((company?.site_length_cm || 6000) / FACTORY_CELL_CM));
  const siteWidM = Math.max(10, Math.round((company?.site_width_cm || 4000) / FACTORY_CELL_CM));

  const allowed = allowedWarehouseIds(actor);
  const whQuery =
    allowed === null
      ? "SELECT * FROM warehouses WHERE status = 'active' ORDER BY code"
      : allowed.length
        ? `SELECT * FROM warehouses WHERE status = 'active' AND id IN (${allowed.map(() => '?').join(',')}) ORDER BY code`
        : null;
  const warehouses = whQuery ? db().prepare(whQuery).all(...(allowed ?? [])) : [];

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Warehouse App';

  // 1. Sheet Hướng dẫn
  const guide = wb.addWorksheet('Hướng dẫn');
  guide.columns = [
    { header: 'Mục', key: 'item', width: 28 },
    { header: 'Quy ước vẽ sơ đồ khuôn viên nhà máy (tỷ lệ 1 m/ô)', key: 'desc', width: 96 },
  ];
  guide.getRow(1).font = { bold: true };
  guide.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9ECEF' } };
  const guideRows = [
    ['Tỷ lệ lưới trên sheet Khuôn viên', 'Mỗi ô Excel = 1 m × 1 m (100 cm × 100 cm). Ô B4 là tọa độ (0, 0) m góc trên-trái khuôn viên.'],
    ['Kích thước khuôn viên (m)', 'Ghi tại dòng 1 sheet Khuôn viên: D1 = Chiều dài (m, số nguyên dương), F1 = Chiều rộng (m, số nguyên dương).'],
    ['Kho (KHO:)', 'Gộp ô theo vùng chiếm chỗ của kho, ghi: KHO:<mã kho> (ví dụ: KHO:K-NVL). Mã kho PHẢI có sẵn trong danh mục kho.'],
    ['Cổng (CONG:)', 'Đặt sát mép biên trên, dưới, trái hoặc phải của khuôn viên, ghi: CONG:<tên cổng> (ví dụ: CONG:Cổng chính).'],
    ['Đường nội bộ (DUONG)', 'Gộp ô dọc/ngang theo đường đi, ghi: DUONG <bề rộng m> (ví dụ: DUONG 6).'],
    ['Xưởng (XUONG:)', 'Gộp ô vùng nhà xưởng, ghi: XUONG:<tên xưởng> (ví dụ: XUONG:Xưởng ép nhựa).'],
    ['Bãi xe / container (BAI:)', 'Gộp ô vùng bãi đỗ, ghi: BAI:<tên bãi> (ví dụ: BAI:Bãi container).'],
    ['Văn phòng (VP:)', 'Gộp ô vùng văn phòng, ghi: VP:<tên văn phòng>.'],
    ['Khu nhận và khu xuất (NHAN: / XUAT:)', 'Gộp ô từng khu, ghi: NHAN:<tên khu nhận> hoặc XUAT:<tên khu xuất>.'],
    ['Công trình khác (KHAC:)', 'Gộp ô vùng công trình khác, ghi: KHAC:<tên> (ví dụ: KHAC:Văn phòng).'],
    ['Kiểm tra toàn vẹn', 'Sai mã kho, chồng lấn, vượt khuôn viên hoặc cổng không nằm ở mép biên sẽ từ chối cả tệp và báo lỗi theo địa chỉ ô.'],
    ['Danh mục kho đang hoạt động', warehouses.length ? warehouses.map((w) => `${w.code} (${w.name})`).join(', ') : '(Chưa có kho nào)'],
  ];
  guideRows.forEach(([item, desc]) => guide.addRow({ item, desc }));

  // 2. Sheet Khuôn viên (1 m / ô)
  const ws = wb.addWorksheet('Khuôn viên');
  ws.getCell('A1').value = 'Đơn vị';
  ws.getCell('B1').value = company?.name || 'Khuôn viên nhà máy';
  ws.getCell('C1').value = 'Chiều dài (m)';
  ws.getCell('D1').value = siteLenM;
  ws.getCell('E1').value = 'Chiều rộng (m)';
  ws.getCell('F1').value = siteWidM;
  ws.getCell('G1').value = '1 ô = 1 m';
  ws.getRow(1).font = { bold: true };

  ws.getCell('A3').value = 'Y\\X (m)';
  ws.getCell('A3').font = { bold: true, size: 9 };
  ws.getColumn(1).width = 8;
  for (let c = 0; c < siteLenM; c++) {
    const colIdx = GRID_START_COL + c;
    ws.getColumn(colIdx).width = 3.6;
    const hdr = ws.getCell(GRID_START_ROW - 1, colIdx);
    hdr.value = c;
    hdr.font = { size: 8, color: { argb: 'FF595959' } };
    hdr.alignment = { horizontal: 'center' };
  }
  for (let r = 0; r < siteWidM; r++) {
    const rowIdx = GRID_START_ROW + r;
    ws.getRow(rowIdx).height = 18;
    const hdr = ws.getCell(rowIdx, 1);
    hdr.value = r;
    hdr.font = { size: 8, color: { argb: 'FF595959' } };
    hdr.alignment = { horizontal: 'right', vertical: 'middle' };
  }

  for (let r = 0; r < siteWidM; r++) {
    for (let c = 0; c < siteLenM; c++) {
      ws.getCell(GRID_START_ROW + r, GRID_START_COL + c).border = {
        top: { style: 'hair', color: { argb: 'FFD9D9D9' } },
        left: { style: 'hair', color: { argb: 'FFD9D9D9' } },
        bottom: { style: 'hair', color: { argb: 'FFD9D9D9' } },
        right: { style: 'hair', color: { argb: 'FFD9D9D9' } },
      };
    }
  }

  const occupied = new Set();
  const isAreaFree = (r1, c1, r2, c2) => {
    for (let r = r1; r <= r2; r++) {
      for (let c = c1; c <= c2; c++) {
        if (occupied.has(`${r},${c}`)) return false;
      }
    }
    return true;
  };
  const placeBlock = (r1, c1, r2, c2, text, fillArgb, fontColor = 'FF000000') => {
    const cr1 = Math.max(GRID_START_ROW, Math.min(GRID_START_ROW + siteWidM - 1, r1));
    const cc1 = Math.max(GRID_START_COL, Math.min(GRID_START_COL + siteLenM - 1, c1));
    const cr2 = Math.max(cr1, Math.min(GRID_START_ROW + siteWidM - 1, r2));
    const cc2 = Math.max(cc1, Math.min(GRID_START_COL + siteLenM - 1, c2));
    if (!isAreaFree(cr1, cc1, cr2, cc2)) return false;
    if (cr1 !== cr2 || cc1 !== cc2) ws.mergeCells(cr1, cc1, cr2, cc2);
    for (let r = cr1; r <= cr2; r++) {
      for (let c = cc1; c <= cc2; c++) {
        occupied.add(`${r},${c}`);
        ws.getCell(r, c).border = {
          top: { style: 'thin', color: { argb: 'FF595959' } },
          left: { style: 'thin', color: { argb: 'FF595959' } },
          bottom: { style: 'thin', color: { argb: 'FF595959' } },
          right: { style: 'thin', color: { argb: 'FF595959' } },
        };
      }
    }
    const cell = ws.getCell(cr1, cc1);
    cell.value = text;
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillArgb } };
    cell.font = { bold: true, size: 9, color: { argb: fontColor } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    return true;
  };

  // Đặt các kho đã có vị trí
  for (const w of warehouses) {
    if (w.site_x_cm == null || w.site_y_cm == null) continue;
    const rot = w.site_rotation === 90 ? 90 : 0;
    const rawLen = w.site_length_cm || w.length_cm || 1600;
    const rawWid = w.site_width_cm || w.width_cm || 1000;
    const fpW = rot === 90 ? rawWid : rawLen;
    const fpH = rot === 90 ? rawLen : rawWid;
    const c1 = GRID_START_COL + Math.floor(w.site_x_cm / FACTORY_CELL_CM);
    const r1 = GRID_START_ROW + Math.floor(w.site_y_cm / FACTORY_CELL_CM);
    const c2 = GRID_START_COL + Math.max(Math.floor(w.site_x_cm / FACTORY_CELL_CM), Math.ceil((w.site_x_cm + fpW) / FACTORY_CELL_CM) - 1);
    const r2 = GRID_START_ROW + Math.max(Math.floor(w.site_y_cm / FACTORY_CELL_CM), Math.ceil((w.site_y_cm + fpH) / FACTORY_CELL_CM) - 1);
    const color = hexToArgb(w.display_color || WAREHOUSE_TYPE_COLORS[w.type], 'FF1677FF');
    placeBlock(r1, c1, r2, c2, `KHO:${w.code}`, color, 'FFFFFFFF');
  }

  // Đặt đường nội bộ
  for (const rd of siteLayout.roads) {
    const c1 = GRID_START_COL + Math.floor((rd.xCm ?? 0) / FACTORY_CELL_CM);
    const r1 = GRID_START_ROW + Math.floor((rd.yCm ?? 0) / FACTORY_CELL_CM);
    const c2 = GRID_START_COL + Math.max(Math.floor((rd.xCm ?? 0) / FACTORY_CELL_CM), Math.ceil(((rd.xCm ?? 0) + (rd.lengthCm ?? 400)) / FACTORY_CELL_CM) - 1);
    const r2 = GRID_START_ROW + Math.max(Math.floor((rd.yCm ?? 0) / FACTORY_CELL_CM), Math.ceil(((rd.yCm ?? 0) + (rd.widthCm ?? 400)) / FACTORY_CELL_CM) - 1);
    const widthM = Math.max(1, Math.round(Math.min(rd.lengthCm ?? 400, rd.widthCm ?? 400) / FACTORY_CELL_CM));
    placeBlock(r1, c1, r2, c2, `DUONG ${widthM}`, 'FFD9D9D9', 'FF262626');
  }

  // Đặt công trình (XUONG / BAI / KHAC)
  for (const st of siteLayout.structures) {
    const c1 = GRID_START_COL + Math.floor((st.xCm ?? 0) / FACTORY_CELL_CM);
    const r1 = GRID_START_ROW + Math.floor((st.yCm ?? 0) / FACTORY_CELL_CM);
    const c2 = GRID_START_COL + Math.max(Math.floor((st.xCm ?? 0) / FACTORY_CELL_CM), Math.ceil(((st.xCm ?? 0) + (st.lengthCm ?? 400)) / FACTORY_CELL_CM) - 1);
    const r2 = GRID_START_ROW + Math.max(Math.floor((st.yCm ?? 0) / FACTORY_CELL_CM), Math.ceil(((st.yCm ?? 0) + (st.widthCm ?? 400)) / FACTORY_CELL_CM) - 1);
    const prefix = Object.keys(structureKinds).find((key) => structureKinds[key].kind === st.kind) ?? 'KHAC';
    const { fill } = structureKinds[prefix];
    placeBlock(r1, c1, r2, c2, `${prefix}:${st.label || 'Công trình'}`, fill, 'FF262626');
  }

  // Đặt cổng ở mép biên
  for (const g of siteLayout.gates) {
    const off = Math.floor((g.offsetCm ?? 0) / FACTORY_CELL_CM);
    const span = Math.max(1, Math.ceil((g.widthCm ?? 400) / FACTORY_CELL_CM));
    const label = `CONG:${g.label || 'Cổng chính'}`;
    if (g.wall === 'top') {
      placeBlock(GRID_START_ROW, GRID_START_COL + off, GRID_START_ROW, GRID_START_COL + off + span - 1, label, 'FF262626', 'FFFFFFFF');
    } else if (g.wall === 'bottom') {
      const row = GRID_START_ROW + siteWidM - 1;
      placeBlock(row, GRID_START_COL + off, row, GRID_START_COL + off + span - 1, label, 'FF262626', 'FFFFFFFF');
    } else if (g.wall === 'left') {
      placeBlock(GRID_START_ROW + off, GRID_START_COL, GRID_START_ROW + off + span - 1, GRID_START_COL, label, 'FF262626', 'FFFFFFFF');
    } else if (g.wall === 'right') {
      const col = GRID_START_COL + siteLenM - 1;
      placeBlock(GRID_START_ROW + off, col, GRID_START_ROW + off + span - 1, col, label, 'FF262626', 'FFFFFFFF');
    }
  }

  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  return { fileName: 'so-do-khuon-vien-nha-may.xlsx', buffer };
}

/** Đọc và kiểm tra toàn bộ tệp Excel khuôn viên 1 m/ô; báo lỗi theo địa chỉ Sheet!Cell. */
async function parseAndValidateFactoryWorkbook(buffer, actor) {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer);
  } catch {
    throw badRequest('Không đọc được tệp Excel. Hãy sử dụng tệp .xlsx đúng mẫu khuôn viên.');
  }

  const errors = [];
  const addErr = (sheet, cell, message, code = 'FACTORY_EXCEL_ERROR') => {
    errors.push({ sheet, cell, address: `${sheet}!${cell}`, message, code });
  };

  const ws = wb.getWorksheet('Khuôn viên');
  if (!ws) {
    addErr('Khuôn viên', 'A1', 'Thiếu sheet "Khuôn viên".');
    return { errors, diff: null, plan: null };
  }

  const lenM = parseNum(cellText(ws.getCell('D1').value));
  const widM = parseNum(cellText(ws.getCell('F1').value));
  if (!lenM || Number.isNaN(lenM) || lenM <= 0 || !Number.isInteger(lenM)) {
    addErr('Khuôn viên', 'D1', 'Chiều dài khuôn viên (m) tại D1 phải là số nguyên dương.', 'BR-LY1_OUT_OF_BOUNDS');
  }
  if (!widM || Number.isNaN(widM) || widM <= 0 || !Number.isInteger(widM)) {
    addErr('Khuôn viên', 'F1', 'Chiều rộng khuôn viên (m) tại F1 phải là số nguyên dương.', 'BR-LY1_OUT_OF_BOUNDS');
  }
  const safeLenM = Number.isInteger(lenM) && lenM > 0 ? lenM : 60;
  const safeWidM = Number.isInteger(widM) && widM > 0 ? widM : 40;
  const siteLengthCm = safeLenM * FACTORY_CELL_CM;
  const siteWidthCm = safeWidM * FACTORY_CELL_CM;
  const siteBounds = { x: 0, y: 0, w: siteLengthCm, h: siteWidthCm };

  // Thu thập khối ô gộp và ô đơn từ B4 trở đi
  const mergedRanges = [];
  const inMergeSet = new Set();
  for (const mStr of ws.model?.merges ?? []) {
    const rng = parseRangeA1(mStr);
    if (!rng) continue;
    if (rng.r2 < GRID_START_ROW || rng.c2 < GRID_START_COL) continue;
    mergedRanges.push(rng);
    for (let r = rng.r1; r <= rng.r2; r++) {
      for (let c = rng.c1; c <= rng.c2; c++) {
        inMergeSet.add(`${r},${c}`);
      }
    }
  }

  const blocks = [];
  for (const rng of mergedRanges) {
    const txt = cellText(ws.getCell(rng.r1, rng.c1).value).trim();
    if (!txt) continue;
    blocks.push({ ...rng, text: txt, addr: cellAddr(rng.r1, rng.c1) });
  }
  ws.eachRow((row, r) => {
    if (r < GRID_START_ROW) return;
    row.eachCell((cell, c) => {
      if (c < GRID_START_COL) return;
      if (inMergeSet.has(`${r},${c}`)) return;
      const txt = cellText(cell.value).trim();
      if (!txt) return;
      blocks.push({ r1: r, c1: c, r2: r, c2: c, text: txt, addr: cellAddr(r, c) });
    });
  });

  const allWarehouses = db().prepare('SELECT * FROM warehouses').all();
  const whByLower = new Map(allWarehouses.map((w) => [w.code.toLowerCase(), w]));

  const parsedWarehouses = [];
  const seenWhIds = new Set();
  const parsedGates = [];
  const parsedRoads = [];
  const parsedStructures = [];

  const lastRow = GRID_START_ROW + safeWidM - 1;
  const lastCol = GRID_START_COL + safeLenM - 1;

  for (const b of blocks) {
    const xCm = (b.c1 - GRID_START_COL) * FACTORY_CELL_CM;
    const yCm = (b.r1 - GRID_START_ROW) * FACTORY_CELL_CM;
    const wCm = (b.c2 - b.c1 + 1) * FACTORY_CELL_CM;
    const hCm = (b.r2 - b.r1 + 1) * FACTORY_CELL_CM;
    const rect = { x: xCm, y: yCm, w: wCm, h: hCm };

    const t = b.text;
    const upper = t.toUpperCase();

    if (upper.startsWith('KHO:')) {
      const code = t.slice(4).trim();
      if (!code) {
        addErr('Khuôn viên', b.addr, 'Thiếu mã kho sau "KHO:".', 'FACTORY_WAREHOUSE_NOT_FOUND');
        continue;
      }
      const wh = whByLower.get(code.toLowerCase());
      if (!wh) {
        addErr('Khuôn viên', b.addr, `Mã kho "${code}" không tồn tại trong danh mục kho.`, 'FACTORY_WAREHOUSE_NOT_FOUND');
        continue;
      }
      if (wh.status !== 'active') {
        addErr('Khuôn viên', b.addr, `Kho "${wh.code}" đã ngừng theo dõi, không thể đưa lên sơ đồ.`, 'FACTORY_WAREHOUSE_INACTIVE');
        continue;
      }
      if (!canUseWarehouse(actor, wh.id)) {
        addErr('Khuôn viên', b.addr, `Bạn không có quyền cập nhật sơ đồ cho kho "${wh.code}" (BR17).`, 'FORBIDDEN_WAREHOUSE');
        continue;
      }
      if (seenWhIds.has(wh.id)) {
        addErr('Khuôn viên', b.addr, `Kho "${wh.code}" bị lặp nhiều lần trên bản vẽ khuôn viên.`, 'DUPLICATE_CODE');
        continue;
      }
      seenWhIds.add(wh.id);
      if (!rectInside(rect, siteBounds)) {
        addErr('Khuôn viên', b.addr, `Kho "${wh.code}" nằm ngoài kích thước khuôn viên (${safeLenM}×${safeWidM} m).`, 'BR-LY1_OUT_OF_BOUNDS');
      }
      parsedWarehouses.push({
        warehouseId: wh.id,
        code: wh.code,
        name: wh.name,
        type: wh.type,
        displayColor: wh.display_color || WAREHOUSE_TYPE_COLORS[wh.type] || '#1677ff',
        siteXCm: xCm,
        siteYCm: yCm,
        siteLengthCm: wCm,
        siteWidthCm: hCm,
        siteRotation: 0,
        rect,
        addr: b.addr,
      });
    } else if (upper.startsWith('CONG:')) {
      const label = t.slice(5).trim();
      if (!label) {
        addErr('Khuôn viên', b.addr, 'Thiếu tên cổng sau "CONG:".');
        continue;
      }
      if (!rectInside(rect, siteBounds)) {
        addErr('Khuôn viên', b.addr, `Cổng "${label}" nằm ngoài phạm vi khuôn viên (${safeLenM}×${safeWidM} m).`, 'BR-LY1_OUT_OF_BOUNDS');
        continue;
      }
      let wall = null;
      let offsetCm = 0;
      let widthCm = FACTORY_CELL_CM;
      if (b.r1 === GRID_START_ROW && b.r2 === GRID_START_ROW) {
        wall = 'top';
        offsetCm = xCm;
        widthCm = wCm;
      } else if (b.r1 === lastRow && b.r2 === lastRow) {
        wall = 'bottom';
        offsetCm = xCm;
        widthCm = wCm;
      } else if (b.c1 === GRID_START_COL && b.c2 === GRID_START_COL) {
        wall = 'left';
        offsetCm = yCm;
        widthCm = hCm;
      } else if (b.c1 === lastCol && b.c2 === lastCol) {
        wall = 'right';
        offsetCm = yCm;
        widthCm = hCm;
      } else {
        addErr(
          'Khuôn viên',
          b.addr,
          `Cổng "${label}" phải đặt sát một mép biên khuôn viên (dòng ${GRID_START_ROW}, dòng ${lastRow}, cột ${colToLetter(GRID_START_COL)} hoặc cột ${colToLetter(lastCol)}).`,
          'BR-LY1_OUT_OF_BOUNDS',
        );
        continue;
      }
      parsedGates.push({ label, wall, offsetCm, widthCm, addr: b.addr });
    } else if (upper === 'DUONG' || upper.startsWith('DUONG ')) {
      const widthText = t.slice(5).trim();
      const declaredM = widthText ? parseNum(widthText) : Math.min(wCm, hCm) / FACTORY_CELL_CM;
      if (Number.isNaN(declaredM) || declaredM <= 0) {
        addErr('Khuôn viên', b.addr, `Bề rộng đường "${widthText}" không hợp lệ (ví dụ: DUONG 6).`);
        continue;
      }
      if (!rectInside(rect, siteBounds)) {
        addErr('Khuôn viên', b.addr, `Đường nội bộ tại ${b.addr} nằm ngoài khuôn viên (${safeLenM}×${safeWidM} m).`, 'BR-LY1_OUT_OF_BOUNDS');
      }
      parsedRoads.push({
        label: `Đường nội bộ (${declaredM}m)`,
        xCm,
        yCm,
        lengthCm: wCm,
        widthCm: hCm,
        declaredWidthM: declaredM,
        rect,
        addr: b.addr,
      });
    } else if (Object.hasOwn(structureKinds, upper.split(':', 1)[0]) && t.includes(':')) {
      const colonIdx = t.indexOf(':');
      const prefix = t.slice(0, colonIdx).toUpperCase();
      const label = t.slice(colonIdx + 1).trim();
      if (!label) {
        addErr('Khuôn viên', b.addr, `Thiếu tên công trình sau "${prefix}:".`);
        continue;
      }
      if (!rectInside(rect, siteBounds)) {
        addErr('Khuôn viên', b.addr, `Công trình "${label}" nằm ngoài khuôn viên (${safeLenM}×${safeWidM} m).`, 'BR-LY1_OUT_OF_BOUNDS');
      }
      const { kind } = structureKinds[prefix];
      parsedStructures.push({ kind, label, xCm, yCm, lengthCm: wCm, widthCm: hCm, rect, addr: b.addr });
    } else {
      addErr(
        'Khuôn viên',
        b.addr,
        `Mã ô "${t}" không đúng quy ước. Dùng KHO:<mã kho>, CONG:<tên>, DUONG <bề rộng m>, ${Object.keys(structureKinds).map((prefix) => `${prefix}:<tên>`).join(', ')}.`,
      );
    }
  }

  // Kiểm tra chồng lấn giữa các đối tượng
  for (let i = 0; i < parsedWarehouses.length; i++) {
    const a = parsedWarehouses[i];
    for (let j = i + 1; j < parsedWarehouses.length; j++) {
      const c = parsedWarehouses[j];
      if (rectsOverlap(a.rect, c.rect)) {
        addErr('Khuôn viên', c.addr, `Kho "${c.code}" chồng lấn với kho "${a.code}".`, 'BR-LY3_OVERLAP');
      }
    }
    for (const rd of parsedRoads) {
      if (rectsOverlap(a.rect, rd.rect)) {
        addErr('Khuôn viên', a.addr, `Kho "${a.code}" chồng lấn với đường nội bộ tại ${rd.addr}.`, 'BR-LY3_OVERLAP');
      }
    }
    for (const st of parsedStructures) {
      if (rectsOverlap(a.rect, st.rect)) {
        addErr('Khuôn viên', a.addr, `Kho "${a.code}" chồng lấn với công trình "${st.label}".`, 'BR-LY3_OVERLAP');
      }
    }
  }

  const companyBefore = db()
    .prepare('SELECT site_length_cm, site_width_cm, site_layout_json FROM company_info WHERE id = 1')
    .get();
  const prevLayout = parseSiteLayout(companyBefore?.site_layout_json);
  const allowedIds = allowedWarehouseIds(actor);
  const activeWhs = allWarehouses.filter((w) => w.status === 'active' && (allowedIds === null || allowedIds.includes(w.id)));
  const unplacedCodes = activeWhs.filter((w) => !seenWhIds.has(w.id)).map((w) => w.code);

  const diff = {
    siteDimensions: {
      before: { lengthCm: companyBefore?.site_length_cm ?? null, widthCm: companyBefore?.site_width_cm ?? null },
      after: { lengthCm: siteLengthCm, widthCm: siteWidthCm },
    },
    warehousesCount: parsedWarehouses.length,
    placedWarehouseCodes: parsedWarehouses.map((w) => w.code),
    unplacedWarehouseCodes: unplacedCodes,
    gatesCount: parsedGates.length,
    prevGatesCount: prevLayout.gates.length,
    roadsCount: parsedRoads.length,
    prevRoadsCount: prevLayout.roads.length,
    structuresCount: parsedStructures.length,
    prevStructuresCount: prevLayout.structures.length,
  };

  const plan = {
    siteLengthCm,
    siteWidthCm,
    gates: parsedGates.map(({ label, wall, offsetCm, widthCm }) => ({ label, wall, offsetCm, widthCm })),
    roads: parsedRoads.map(({ label, xCm, yCm, lengthCm, widthCm }) => ({ label, xCm, yCm, lengthCm, widthCm })),
    structures: parsedStructures.map(({ kind, label, xCm, yCm, lengthCm, widthCm }) => ({ kind, label, xCm, yCm, lengthCm, widthCm })),
    warehouses: parsedWarehouses.map(({ warehouseId, code, name, type, displayColor, siteXCm, siteYCm, siteLengthCm, siteWidthCm, siteRotation }) => ({
      warehouseId,
      code,
      name,
      type,
      displayColor,
      siteXCm,
      siteYCm,
      siteLengthCm,
      siteWidthCm,
      siteRotation,
    })),
  };

  return { errors, diff, plan };
}

/** GĐ6D Phần 1: Tải lên tệp Excel khuôn viên (lưu mọi tệp kể cả bị từ chối, kiểm tra lỗi theo ô, trả xem trước). */
export async function uploadFactoryExcel(file, actor, ip) {
  if (!file?.buffer) throw badRequest('Chưa chọn tệp Excel khuôn viên (.xlsx).');

  const dir = layoutUploadsDir();
  fs.mkdirSync(dir, { recursive: true });
  const originalName = file.originalname || 'so-do-khuon-vien.xlsx';
  const storedFile = `factory-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.xlsx`;
  fs.writeFileSync(path.join(dir, storedFile), file.buffer);

  const parsed = await parseAndValidateFactoryWorkbook(file.buffer, actor);
  const status = parsed.errors.length > 0 ? 'rejected' : 'preview';

  const importId = db().transaction(() => {
    const id = Number(
      db()
        .prepare(
          `INSERT INTO factory_excel_imports
            (file_name, stored_file, file_size, status, errors_json, diff_json, plan_json, uploaded_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          originalName,
          storedFile,
          file.buffer.length,
          status,
          JSON.stringify(parsed.errors),
          JSON.stringify(parsed.diff ?? {}),
          status === 'preview' ? JSON.stringify(parsed.plan) : '{}',
          actor.id,
        ).lastInsertRowid,
    );

    writeAudit({
      userId: actor.id,
      action: status === 'rejected' ? 'FACTORY_EXCEL_REJECTED' : 'FACTORY_EXCEL_PREVIEW',
      entity: 'factory_excel_imports',
      entityId: id,
      after: {
        fileName: originalName,
        storedFile,
        status,
        errorCount: parsed.errors.length,
        diff: parsed.diff,
      },
      ip,
    });
    return id;
  })();

  return {
    importId,
    fileName: originalName,
    status,
    canConfirm: status === 'preview',
    errors: parsed.errors,
    diff: parsed.diff ?? null,
    previewLayout: status === 'preview' ? parsed.plan : null,
  };
}

/** GĐ6D Phần 1: Xác nhận áp dụng lần tải Excel khuôn viên (chặn xác nhận lần 2, ghi nguyên tử + audit trước/sau). */
export function confirmFactoryExcelUpload(importId, actor, ip) {
  const imp = db().prepare('SELECT * FROM factory_excel_imports WHERE id = ?').get(importId);
  if (!imp) throw notFound('Không tìm thấy lần tải tệp Excel khuôn viên.');
  if (imp.status === 'rejected') {
    throw ruleViolation('FACTORY_IMPORT_REJECTED', 'Tệp Excel khuôn viên này có lỗi và đã bị từ chối, không thể xác nhận.');
  }
  if (imp.status === 'applied') {
    throw ruleViolation('FACTORY_IMPORT_ALREADY_APPLIED', 'Lần tải tệp Excel khuôn viên này đã được xác nhận áp dụng trước đó.');
  }

  const plan = JSON.parse(imp.plan_json || '{}');
  if (!plan?.siteLengthCm || !plan?.siteWidthCm) {
    throw ruleViolation('INVALID_IMPORT_PLAN', 'Dữ liệu xem trước khuôn viên không hợp lệ.');
  }

  return db().transaction(() => {
    const beforeCompany = db()
      .prepare('SELECT site_length_cm, site_width_cm, site_layout_json FROM company_info WHERE id = 1')
      .get();
    const beforeWhs = db()
      .prepare('SELECT id, code, site_x_cm, site_y_cm, site_length_cm, site_width_cm, site_rotation FROM warehouses ORDER BY id')
      .all();

    // Kiểm tra lại mã kho và quyền kho bên trong transaction
    const placedIds = new Set();
    for (const w of plan.warehouses ?? []) {
      const row = db().prepare("SELECT id, code, status FROM warehouses WHERE id = ? AND status = 'active'").get(w.warehouseId);
      if (!row) {
        throw ruleViolation('FACTORY_WAREHOUSE_NOT_FOUND', `Kho "${w.code}" không còn tồn tại hoặc đã ngừng theo dõi.`);
      }
      if (!canUseWarehouse(actor, row.id)) {
        throw ruleViolation('FORBIDDEN_WAREHOUSE', `Bạn không có quyền cập nhật kho "${row.code}" (BR17).`);
      }
      placedIds.add(row.id);
    }

    const layoutJson = JSON.stringify({
      gates: plan.gates ?? [],
      roads: plan.roads ?? [],
      structures: plan.structures ?? [],
    });
    db()
      .prepare(
        `UPDATE company_info
         SET site_length_cm = ?, site_width_cm = ?, site_layout_json = ?, updated_at = ${NOW}, updated_by = ?
         WHERE id = 1`,
      )
      .run(plan.siteLengthCm, plan.siteWidthCm, layoutJson, actor.id);

    // Xóa vị trí các kho trong phạm vi quyền không còn có mặt trên bản vẽ mới (đưa về khay "Chưa xếp vị trí")
    const allowed = allowedWarehouseIds(actor);
    const updWh = db().prepare(
      `UPDATE warehouses
       SET site_x_cm = ?, site_y_cm = ?, site_length_cm = ?, site_width_cm = ?, site_rotation = ?,
           updated_at = ${NOW}, updated_by = ?
       WHERE id = ?`,
    );
    for (const bw of beforeWhs) {
      if (allowed !== null && !allowed.includes(bw.id)) continue;
      if (!placedIds.has(bw.id) && (bw.site_x_cm != null || bw.site_y_cm != null)) {
        updWh.run(null, null, null, null, 0, actor.id, bw.id);
      }
    }
    for (const w of plan.warehouses ?? []) {
      updWh.run(w.siteXCm, w.siteYCm, w.siteLengthCm, w.siteWidthCm, 0, actor.id, w.warehouseId);
    }

    db()
      .prepare(
        `UPDATE factory_excel_imports
         SET status = 'applied', confirmed_by = ?, confirmed_at = ${NOW}
         WHERE id = ?`,
      )
      .run(actor.id, importId);

    const afterCompany = db()
      .prepare('SELECT site_length_cm, site_width_cm, site_layout_json FROM company_info WHERE id = 1')
      .get();
    const afterWhs = db()
      .prepare('SELECT id, code, site_x_cm, site_y_cm, site_length_cm, site_width_cm, site_rotation FROM warehouses ORDER BY id')
      .all();

    writeAudit({
      userId: actor.id,
      action: 'FACTORY_EXCEL_APPLY',
      entity: 'company_info',
      entityId: 1,
      before: { site: beforeCompany, warehouses: beforeWhs },
      after: { importId, fileName: imp.file_name, site: afterCompany, warehouses: afterWhs },
      ip,
    });

    return {
      importId,
      fileName: imp.file_name,
      siteLengthCm: plan.siteLengthCm,
      siteWidthCm: plan.siteWidthCm,
      warehousesCount: (plan.warehouses ?? []).length,
      gatesCount: (plan.gates ?? []).length,
      roadsCount: (plan.roads ?? []).length,
      structuresCount: (plan.structures ?? []).length,
    };
  })();
}

/** Danh sách lịch sử các lần tải tệp Excel khuôn viên (kể cả tệp bị từ chối). */
export function listFactoryExcelUploads() {
  return db()
    .prepare(
      `SELECT i.*, u.full_name AS uploaded_by_name, c.full_name AS confirmed_by_name
       FROM factory_excel_imports i
       JOIN users u ON u.id = i.uploaded_by
       LEFT JOIN users c ON c.id = i.confirmed_by
       ORDER BY i.id DESC`,
    )
    .all()
    .map((r) => ({
      id: r.id,
      fileName: r.file_name,
      fileSize: r.file_size,
      status: r.status,
      errors: parseJsonArr(r.errors_json),
      diff: (() => {
        try {
          return JSON.parse(r.diff_json || '{}');
        } catch {
          return {};
        }
      })(),
      uploadedBy: r.uploaded_by,
      uploadedByName: r.uploaded_by_name,
      uploadedAt: r.uploaded_at,
      confirmedBy: r.confirmed_by ?? null,
      confirmedByName: r.confirmed_by_name ?? null,
      confirmedAt: r.confirmed_at ?? null,
    }));
}

/** Tải lại tệp Excel khuôn viên gốc của một lần tải (kể cả bị từ chối). */
export function getFactoryExcelUploadFile(importId) {
  const imp = db().prepare('SELECT id, file_name, stored_file FROM factory_excel_imports WHERE id = ?').get(importId);
  if (!imp) throw notFound('Không tìm thấy tệp Excel khuôn viên đã lưu.');
  const fullPath = path.join(layoutUploadsDir(), imp.stored_file);
  if (!fs.existsSync(fullPath)) throw notFound('Tệp gốc không còn trên máy chủ.');
  return { fileName: imp.file_name, fullPath };
}
