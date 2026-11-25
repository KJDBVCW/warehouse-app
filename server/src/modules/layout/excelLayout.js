import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import ExcelJS from 'exceljs';
import { getDb } from '../../db/connection.js';
import { config } from '../../config/index.js';
import { badRequest, notFound, ruleViolation } from '../../core/errors/index.js';
import { writeAudit } from '../../core/audit.js';
import { fromMilli, toMilli } from '../../core/qty.js';
import { assertWarehouseAccess } from '../../core/warehouseScope.js';
import { binHasStock, binHasTransactions } from '../../core/usage.js';
import {
  WAREHOUSE_TYPE_COLORS,
  ZONE_TYPE_COLORS,
  evaluateStorageCondition,
} from '../../core/storageConditions.js';
import { rectInside, rectsOverlap } from '../../core/layoutGeometry.js';
import {
  assertItemHasPackaging,
  calcSuggestedMaxPacks,
  hasPackagingSpec,
  resolveAndValidatePogLimits,
} from '../../core/pog.js';

const db = () => getDb();
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

export const CELL_CM = 50; // Quy ước Phần C: mỗi ô Excel = 50 cm
export const MISA_GUIDE_URL = 'https://amis.misa.vn/236409/ve-so-do-kho-hang-trong-excel/';

// Tọa độ lưới trên sheet `Mặt bằng`: cột B (col 2), dòng 4 (row 4) là ô (0, 0) cm
const GRID_START_ROW = 4;
const GRID_START_COL = 2;

const ZONE_TYPE_FROM_TOKEN = {
  NHAN: 'receiving',
  RECEIVING: 'receiving',
  LUUTRU: 'storage',
  STORAGE: 'storage',
  XUAT: 'shipping',
  SHIPPING: 'shipping',
  PHELIEU: 'scrap',
  TAICHE: 'scrap',
  SCRAP: 'scrap',
  CACHLY: 'quarantine',
  QUARANTINE: 'quarantine',
};

const ZONE_TOKEN_BY_TYPE = {
  receiving: 'NHAN',
  storage: 'LUUTRU',
  shipping: 'XUAT',
  scrap: 'PHELIEU',
  quarantine: 'CACHLY',
};

export function layoutUploadsDir() {
  return path.join(config.uploadDir, 'layout-excel');
}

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

function hexToArgb(hex, fallback = 'FFE6F4FF') {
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

function parseBool(v, def = false) {
  const s = String(v ?? '').trim().toLowerCase();
  if (!s) return def;
  if (['có', 'co', 'yes', 'y', '1', 'true', 'x'].includes(s)) return true;
  if (['không', 'khong', 'no', 'n', '0', 'false'].includes(s)) return false;
  return null;
}

function parseNum(v) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  const n = Number(s.replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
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

/** Ghi workbook chuẩn Phần C từ dữ liệu mặt bằng (dùng chung cho Tệp mẫu & A4 Tự sinh ra Excel). */
export async function buildLayoutWorkbookBuffer({
  warehouse,
  zones = [],
  racks = [],
  floorBins = [],
  aisles = [],
  doors = [],
  pogs = [],
}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Warehouse App';

  // 1. Sheet Hướng dẫn
  const guide = wb.addWorksheet('Hướng dẫn');
  guide.columns = [
    { header: 'Mục', key: 'item', width: 28 },
    { header: 'Quy ước / Hướng dẫn chi tiết', key: 'desc', width: 92 },
  ];
  guide.getRow(1).font = { bold: true };
  guide.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9ECEF' } };
  const guideRows = [
    ['Bài hướng dẫn tham khảo (MISA AMIS)', { text: MISA_GUIDE_URL, hyperlink: MISA_GUIDE_URL }],
    ['Tỷ lệ lưới trên sheet Mặt bằng', `Mỗi ô Excel = ${CELL_CM} cm × ${CELL_CM} cm. Góc trên trái lưới là ô B4 = tọa độ (0, 0) cm của kho.`],
    ['Kích thước kho', 'Ghi tại dòng 1 sheet Mặt bằng: D1 = Chiều dài kho (cm), F1 = Chiều rộng kho (cm).'],
    ['Vẽ Khu (KHU:)', 'Gộp ô theo vùng hoặc thanh tiêu đề trên cùng của khu, ghi: KHU:<mã khu> <loại>. Loại hợp lệ: NHAN, LUUTRU, XUAT, PHELIEU. Không tạo mới CACHLY.'],
    ['Vẽ Kệ (KE:)', 'Gộp ô đúng vùng chiếm chỗ của kệ trên mặt bằng, ghi: KE:<mã kệ>. Mã kệ phải khớp đúng với sheet "Kệ".'],
    ['Vẽ Ô sàn (SAN:)', 'Gộp ô đúng vị trí ô sàn, ghi: SAN:<mã ô sàn>. Thông tin chi tiết (nếu có) khai báo tại sheet "Ô sàn".'],
    ['Vẽ Lối đi (LOIDI)', 'Gộp ô theo dọc/ngang lối đi, ghi: LOIDI <bề rộng cm> (ví dụ: LOIDI 200).'],
    ['Vẽ Cửa (CUA:)', 'Đặt trên mép biên kho (dòng/cột sát biên), ghi: CUA:NHAP hoặc CUA:XUAT.'],
    ['Quy tắc đọc màu', 'Màu tô trên sheet Mặt bằng chỉ để nhìn trực quan, hệ thống đọc theo mã chữ và vùng ô gộp.'],
    ['Sheet Kệ', 'Mỗi kệ một dòng: Mã kệ, Mã khu, Số tầng, Số ngăn, Chiều cao từng tầng (cm, cách nhau dấu ;), Rộng ô (cm), Sâu ô (cm), Cao ô (cm), Sức chứa ô, ĐVT sức chứa (kg/pallet), Cho trộn hàng (Có/Không), Cho trộn lô (Có/Không).'],
    ['Sheet Ô sàn', 'Khai báo các ô sàn (SAN:) với: Mã ô sàn, Mã khu, Rộng (cm), Sâu (cm), Cao (cm), Sức chứa, ĐVT sức chứa, Cho trộn hàng, Cho trộn lô.'],
    ['Sheet POG (Phần G)', 'Mỗi dòng: Mã ô, Mã hàng, Ưu tiên (1..99), Tối đa kiện (để trống = gợi ý theo kích thước), Tối thiểu kiện (tạo việc bổ sung khi tồn < mức này). Mặt hàng phải đã khai báo quy cách đóng gói.'],
    ['Mã ô sinh tự động', 'Hệ thống sinh mã ô kệ theo cấu trúc Khu-Kệ-Tầng-Ngăn (ví dụ: A-01-02-03).'],
  ];
  guideRows.forEach(([item, desc]) => guide.addRow({ item, desc }));

  // 2. Sheet Mặt bằng (50 cm / ô)
  const whLen = Number(warehouse.lengthCm || warehouse.length_cm || 2000);
  const whWid = Number(warehouse.widthCm || warehouse.width_cm || 1200);
  const gridCols = Math.max(4, Math.ceil(whLen / CELL_CM));
  const gridRows = Math.max(4, Math.ceil(whWid / CELL_CM));

  const mapWs = wb.addWorksheet('Mặt bằng');
  mapWs.getCell('A1').value = 'Mã kho';
  mapWs.getCell('B1').value = warehouse.code;
  mapWs.getCell('C1').value = 'Chiều dài (cm)';
  mapWs.getCell('D1').value = whLen;
  mapWs.getCell('E1').value = 'Chiều rộng (cm)';
  mapWs.getCell('F1').value = whWid;
  mapWs.getCell('G1').value = `1 ô = ${CELL_CM} cm`;
  mapWs.getRow(1).font = { bold: true };

  mapWs.getCell('A3').value = 'Y\\X (cm)';
  mapWs.getCell('A3').font = { bold: true, size: 9 };
  mapWs.getColumn(1).width = 9;
  for (let c = 0; c < gridCols; c++) {
    const colIdx = GRID_START_COL + c;
    mapWs.getColumn(colIdx).width = 4.2;
    const hdr = mapWs.getCell(GRID_START_ROW - 1, colIdx);
    hdr.value = c * CELL_CM;
    hdr.font = { size: 8, color: { argb: 'FF595959' } };
    hdr.alignment = { horizontal: 'center' };
  }
  for (let r = 0; r < gridRows; r++) {
    const rowIdx = GRID_START_ROW + r;
    mapWs.getRow(rowIdx).height = 20;
    const hdr = mapWs.getCell(rowIdx, 1);
    hdr.value = r * CELL_CM;
    hdr.font = { size: 8, color: { argb: 'FF595959' } };
    hdr.alignment = { horizontal: 'right', vertical: 'middle' };
  }

  // Theo dõi ô đã gộp để không bao giờ gây lỗi merge chồng trong ExcelJS
  const occupied = new Set();
  const markOccupied = (r1, c1, r2, c2) => {
    for (let r = r1; r <= r2; r++) {
      for (let c = c1; c <= c2; c++) occupied.add(`${r},${c}`);
    }
  };
  const isAreaFree = (r1, c1, r2, c2) => {
    for (let r = r1; r <= r2; r++) {
      for (let c = c1; c <= c2; c++) {
        if (occupied.has(`${r},${c}`)) return false;
      }
    }
    return true;
  };
  const placeBlock = (r1, c1, r2, c2, text, fillArgb, fontColor = 'FF000000') => {
    const cr1 = Math.max(GRID_START_ROW, Math.min(GRID_START_ROW + gridRows - 1, r1));
    const cc1 = Math.max(GRID_START_COL, Math.min(GRID_START_COL + gridCols - 1, c1));
    const cr2 = Math.max(cr1, Math.min(GRID_START_ROW + gridRows - 1, r2));
    const cc2 = Math.max(cc1, Math.min(GRID_START_COL + gridCols - 1, c2));
    if (!isAreaFree(cr1, cc1, cr2, cc2)) return false;
    if (cr1 !== cr2 || cc1 !== cc2) {
      mapWs.mergeCells(cr1, cc1, cr2, cc2);
    }
    markOccupied(cr1, cc1, cr2, cc2);
    const cell = mapWs.getCell(cr1, cc1);
    cell.value = text;
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillArgb } };
    cell.font = { bold: true, size: 9, color: { argb: fontColor } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    for (let r = cr1; r <= cr2; r++) {
      for (let c = cc1; c <= cc2; c++) {
        mapWs.getCell(r, c).border = {
          top: { style: 'thin', color: { argb: 'FF595959' } },
          left: { style: 'thin', color: { argb: 'FF595959' } },
          bottom: { style: 'thin', color: { argb: 'FF595959' } },
          right: { style: 'thin', color: { argb: 'FF595959' } },
        };
      }
    }
    return true;
  };

  // Tô nền mờ cho toàn lưới kho
  for (let r = 0; r < gridRows; r++) {
    for (let c = 0; c < gridCols; c++) {
      const cell = mapWs.getCell(GRID_START_ROW + r, GRID_START_COL + c);
      cell.border = {
        top: { style: 'hair', color: { argb: 'FFD9D9D9' } },
        left: { style: 'hair', color: { argb: 'FFD9D9D9' } },
        bottom: { style: 'hair', color: { argb: 'FFD9D9D9' } },
        right: { style: 'hair', color: { argb: 'FFD9D9D9' } },
      };
    }
  }

  // Kệ trước (ưu tiên đúng vị trí tọa độ)
  const racksByZone = new Map();
  for (const r of racks) {
    const zCode = r.zoneCode ?? '';
    if (!racksByZone.has(zCode)) racksByZone.set(zCode, []);
    racksByZone.get(zCode).push(r);
  }

  // Đặt KHU: nếu khu có kệ thì vẽ thanh tiêu đề 1 dòng ở đầu khu (không đè lên kệ), nếu khu trống thì gộp cả vùng khu
  for (const z of zones) {
    if (z.xCm == null || z.yCm == null || z.lengthCm == null || z.widthCm == null) continue;
    const c1 = GRID_START_COL + Math.floor(z.xCm / CELL_CM);
    const r1 = GRID_START_ROW + Math.floor(z.yCm / CELL_CM);
    const c2 = GRID_START_COL + Math.max(Math.floor(z.xCm / CELL_CM), Math.ceil((z.xCm + z.lengthCm) / CELL_CM) - 1);
    const r2 = GRID_START_ROW + Math.max(Math.floor(z.yCm / CELL_CM), Math.ceil((z.yCm + z.widthCm) / CELL_CM) - 1);
    const zToken = ZONE_TOKEN_BY_TYPE[z.type] ?? 'LUUTRU';
    const label = `KHU:${z.code} ${zToken}`;
    const bg = hexToArgb(z.displayColor || ZONE_TYPE_COLORS[z.type], 'FFE6F7FF');

    // Tô nền nhẹ toàn vùng khu
    for (let r = r1; r <= Math.min(r2, GRID_START_ROW + gridRows - 1); r++) {
      for (let c = c1; c <= Math.min(c2, GRID_START_COL + gridCols - 1); c++) {
        mapWs.getCell(r, c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF6FFED' } };
      }
    }

    const zRacks = racksByZone.get(z.code) ?? [];
    const zFloorBins = floorBins.filter((fb) => fb.zoneCode === z.code && fb.xCm != null);
    if (zRacks.length === 0 && zFloorBins.length === 0) {
      placeBlock(r1, c1, r2, c2, label, bg);
    } else {
      // Kiểm tra xem dòng đầu của khu (r1) có trống so với kệ không
      const anyAtTopRow =
        zRacks.some((rk) => Math.floor(rk.yCm / CELL_CM) === Math.floor(z.yCm / CELL_CM)) ||
        zFloorBins.some((fb) => Math.floor(fb.yCm / CELL_CM) === Math.floor(z.yCm / CELL_CM));
      if (!anyAtTopRow) {
        placeBlock(r1, c1, r1, c2, label, bg);
      } else {
        // Nếu kệ nằm sát y = z.yCm, đặt nhãn KHU vào dòng r1 (nếu đủ ô trống) hoặc giữ trên dòng 2 của tiêu đề
        // Dùng dòng r1 nếu còn đoạn trống ở góc trên trái, nếu không đặt ở r2 cuối
        const topFree = isAreaFree(r1, c1, r1, c2);
        if (topFree) {
          // Sẽ đặt kệ trước rồi tìm vị trí trống cho KHU bên dưới
        }
      }
    }
  }

  // Đặt Kệ
  for (const r of racks) {
    const fpW = r.orientation === 'vertical' ? r.depthCm : r.lengthCm;
    const fpH = r.orientation === 'vertical' ? r.lengthCm : r.depthCm;
    const c1 = GRID_START_COL + Math.floor(r.xCm / CELL_CM);
    const r1 = GRID_START_ROW + Math.floor(r.yCm / CELL_CM);
    const c2 = GRID_START_COL + Math.max(Math.floor(r.xCm / CELL_CM), Math.ceil((r.xCm + fpW) / CELL_CM) - 1);
    const r2 = GRID_START_ROW + Math.max(Math.floor(r.yCm / CELL_CM), Math.ceil((r.yCm + fpH) / CELL_CM) - 1);
    placeBlock(r1, c1, r2, c2, `KE:${r.code}`, 'FF91CAFF', 'FF003A8C');
  }

  // Đặt Ô sàn
  for (const fb of floorBins) {
    if (fb.xCm == null || fb.yCm == null || fb.widthCm == null || fb.depthCm == null) continue;
    const c1 = GRID_START_COL + Math.floor(fb.xCm / CELL_CM);
    const r1 = GRID_START_ROW + Math.floor(fb.yCm / CELL_CM);
    const c2 = GRID_START_COL + Math.max(Math.floor(fb.xCm / CELL_CM), Math.ceil((fb.xCm + fb.widthCm) / CELL_CM) - 1);
    const r2 = GRID_START_ROW + Math.max(Math.floor(fb.yCm / CELL_CM), Math.ceil((fb.yCm + fb.depthCm) / CELL_CM) - 1);
    placeBlock(r1, c1, r2, c2, `SAN:${fb.code}`, 'FFFFD591', 'FF873800');
  }

  // Đặt Lối đi
  for (const a of aisles) {
    const c1 = GRID_START_COL + Math.floor((a.xCm ?? 0) / CELL_CM);
    const r1 = GRID_START_ROW + Math.floor((a.yCm ?? 0) / CELL_CM);
    const c2 = GRID_START_COL + Math.max(Math.floor((a.xCm ?? 0) / CELL_CM), Math.ceil(((a.xCm ?? 0) + (a.lengthCm ?? 100)) / CELL_CM) - 1);
    const r2 = GRID_START_ROW + Math.max(Math.floor((a.yCm ?? 0) / CELL_CM), Math.ceil(((a.yCm ?? 0) + (a.widthCm ?? 100)) / CELL_CM) - 1);
    const wCm = Math.min(a.lengthCm ?? 100, a.widthCm ?? 100);
    placeBlock(r1, c1, r2, c2, `LOIDI ${wCm}`, 'FFD9D9D9', 'FF262626');
  }

  // Đảm bảo mỗi khu đã có nhãn `KHU:` trên sheet Mặt bằng (nếu chưa đặt ở bước trên)
  for (const z of zones) {
    if (z.xCm == null || z.yCm == null || z.lengthCm == null || z.widthCm == null) continue;
    const zToken = ZONE_TOKEN_BY_TYPE[z.type] ?? 'LUUTRU';
    const label = `KHU:${z.code} ${zToken}`;
    const c1 = GRID_START_COL + Math.floor(z.xCm / CELL_CM);
    const r1 = GRID_START_ROW + Math.floor(z.yCm / CELL_CM);
    const c2 = GRID_START_COL + Math.max(Math.floor(z.xCm / CELL_CM), Math.ceil((z.xCm + z.lengthCm) / CELL_CM) - 1);
    const r2 = GRID_START_ROW + Math.max(Math.floor(z.yCm / CELL_CM), Math.ceil((z.yCm + z.widthCm) / CELL_CM) - 1);
    let alreadyHas = false;
    for (let r = r1; r <= r2 && !alreadyHas; r++) {
      for (let c = c1; c <= c2 && !alreadyHas; c++) {
        if (String(mapWs.getCell(r, c).value ?? '').trim() === label) alreadyHas = true;
      }
    }
    if (!alreadyHas) {
      const bg = hexToArgb(z.displayColor || ZONE_TYPE_COLORS[z.type], 'FFE6F7FF');
      // Tìm ô trống đầu tiên trong khu
      outer: for (let r = r1; r <= r2; r++) {
        for (let c = c1; c <= c2; c++) {
          if (placeBlock(r, c, r, c, label, bg)) break outer;
        }
      }
    }
  }

  // Đặt Cửa trên mép kho (hoặc dòng biên dưới/phải nếu trùng)
  for (const d of doors) {
    const dLabel = d.type === 'out' ? 'CUA:XUAT' : 'CUA:NHAP';
    const offset = Math.floor((d.offsetCm ?? 0) / CELL_CM);
    const span = Math.max(1, Math.ceil((d.widthCm ?? 100) / CELL_CM));
    const fill = d.type === 'out' ? 'FFFFCCC7' : 'FFB7EB8F';
    if (d.wall === 'top') {
      placeBlock(GRID_START_ROW, GRID_START_COL + offset, GRID_START_ROW, GRID_START_COL + offset + span - 1, dLabel, fill);
    } else if (d.wall === 'bottom') {
      const row = GRID_START_ROW + gridRows - 1;
      placeBlock(row, GRID_START_COL + offset, row, GRID_START_COL + offset + span - 1, dLabel, fill);
    } else if (d.wall === 'left') {
      placeBlock(GRID_START_ROW + offset, GRID_START_COL, GRID_START_ROW + offset + span - 1, GRID_START_COL, dLabel, fill);
    } else if (d.wall === 'right') {
      const col = GRID_START_COL + gridCols - 1;
      placeBlock(GRID_START_ROW + offset, col, GRID_START_ROW + offset + span - 1, col, dLabel, fill);
    }
  }

  // 3. Sheet Kệ
  const rackWs = wb.addWorksheet('Kệ');
  rackWs.columns = [
    { header: 'Mã kệ *', key: 'code', width: 14 },
    { header: 'Mã khu *', key: 'zoneCode', width: 12 },
    { header: 'Số tầng *', key: 'levels', width: 11 },
    { header: 'Số ngăn *', key: 'baysPerLevel', width: 11 },
    { header: 'Chiều cao từng tầng (cm) *', key: 'levelHeights', width: 28 },
    { header: 'Rộng ô (cm) *', key: 'binWidthCm', width: 14 },
    { header: 'Sâu ô (cm) *', key: 'binDepthCm', width: 14 },
    { header: 'Cao ô (cm) *', key: 'binHeightCm', width: 14 },
    { header: 'Sức chứa ô', key: 'capacity', width: 13 },
    { header: 'ĐVT sức chứa', key: 'capacityUnit', width: 14 },
    { header: 'Cho trộn hàng', key: 'allowMixedItems', width: 15 },
    { header: 'Cho trộn lô', key: 'allowMixedLots', width: 13 },
  ];
  rackWs.getRow(1).font = { bold: true };
  rackWs.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9ECEF' } };
  for (const r of racks) {
    const lvs = r.levels || 1;
    const heights =
      Array.isArray(r.levelHeightsCm) && r.levelHeightsCm.length === lvs
        ? r.levelHeightsCm
        : Array.from({ length: lvs }, () => Math.round((r.heightCm || lvs * 150) / lvs));
    rackWs.addRow({
      code: r.code,
      zoneCode: r.zoneCode,
      levels: lvs,
      baysPerLevel: r.baysPerLevel,
      levelHeights: heights.join(';'),
      binWidthCm: r.binWidthCm ?? Math.floor((r.lengthCm || 200) / (r.baysPerLevel || 1)),
      binDepthCm: r.binDepthCm ?? r.depthCm ?? 100,
      binHeightCm: r.binHeightCm ?? heights[0] ?? 150,
      capacity: r.capacity ?? '',
      capacityUnit: r.capacityUnit ?? '',
      allowMixedItems: r.allowMixedItems ? 'Có' : 'Không',
      allowMixedLots: r.allowMixedLots === false ? 'Không' : 'Có',
    });
  }

  // 4. Sheet Ô sàn
  const floorWs = wb.addWorksheet('Ô sàn');
  floorWs.columns = [
    { header: 'Mã ô sàn *', key: 'code', width: 18 },
    { header: 'Mã khu *', key: 'zoneCode', width: 12 },
    { header: 'Rộng (cm)', key: 'widthCm', width: 13 },
    { header: 'Sâu (cm)', key: 'depthCm', width: 13 },
    { header: 'Cao (cm)', key: 'heightCm', width: 13 },
    { header: 'Sức chứa', key: 'capacity', width: 12 },
    { header: 'ĐVT sức chứa', key: 'capacityUnit', width: 14 },
    { header: 'Cho trộn hàng', key: 'allowMixedItems', width: 15 },
    { header: 'Cho trộn lô', key: 'allowMixedLots', width: 13 },
  ];
  floorWs.getRow(1).font = { bold: true };
  floorWs.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9ECEF' } };
  for (const fb of floorBins) {
    floorWs.addRow({
      code: fb.code,
      zoneCode: fb.zoneCode,
      widthCm: fb.widthCm ?? '',
      depthCm: fb.depthCm ?? '',
      heightCm: fb.heightCm ?? '',
      capacity: fb.capacity ?? '',
      capacityUnit: fb.capacityUnit ?? '',
      allowMixedItems: fb.allowMixedItems ? 'Có' : 'Không',
      allowMixedLots: fb.allowMixedLots === false ? 'Không' : 'Có',
    });
  }

  // 5. Sheet POG (G2)
  const pogWs = wb.addWorksheet('POG');
  pogWs.columns = [
    { header: 'Mã ô *', key: 'binCode', width: 18 },
    { header: 'Mã hàng *', key: 'itemCode', width: 18 },
    { header: 'Ưu tiên', key: 'priority', width: 11 },
    { header: 'Tối đa kiện', key: 'maxPacks', width: 14 },
    { header: 'Tối thiểu kiện', key: 'minPacks', width: 15 },
  ];
  pogWs.getRow(1).font = { bold: true };
  pogWs.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9ECEF' } };
  for (const p of pogs) {
    pogWs.addRow({
      binCode: p.binCode,
      itemCode: p.itemCode,
      priority: p.priority ?? 1,
      maxPacks: p.maxPacks ?? '',
      minPacks: p.minPacks ?? '',
    });
  }

  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Phần C: Xuất tệp mẫu sơ đồ kho (có sẵn dữ liệu hiện tại của kho, kho mới thì trống). */
export async function exportLayoutExcelTemplate(warehouseId, actor) {
  assertWarehouseAccess(actor, warehouseId);
  const wh = db().prepare('SELECT * FROM warehouses WHERE id = ?').get(warehouseId);
  if (!wh) throw notFound('Không tìm thấy kho.');

  const zones = db()
    .prepare("SELECT * FROM zones WHERE warehouse_id = ? AND status = 'active' ORDER BY code")
    .all(warehouseId)
    .map((z) => ({
      code: z.code,
      name: z.name,
      type: z.type,
      xCm: z.x_cm,
      yCm: z.y_cm,
      lengthCm: z.length_cm,
      widthCm: z.width_cm,
      displayColor: z.display_color,
    }));

  const rawRacks = db()
    .prepare(
      `SELECT r.*, z.code AS zone_code
       FROM racks r JOIN zones z ON z.id = r.zone_id
       WHERE r.warehouse_id = ? AND r.status = 'active' ORDER BY r.code`,
    )
    .all(warehouseId);

  const sampleBinByRack = new Map();
  const rackBins = db()
    .prepare("SELECT * FROM bins WHERE warehouse_id = ? AND rack_id IS NOT NULL AND status <> 'inactive'")
    .all(warehouseId);
  for (const b of rackBins) {
    if (!sampleBinByRack.has(b.rack_id)) sampleBinByRack.set(b.rack_id, b);
  }

  const racks = rawRacks.map((r) => {
    const sb = sampleBinByRack.get(r.id);
    const lvs = parseJsonArr(r.level_heights_json);
    return {
      code: r.code,
      zoneCode: r.zone_code,
      xCm: r.x_cm,
      yCm: r.y_cm,
      lengthCm: r.length_cm,
      depthCm: r.depth_cm,
      orientation: r.orientation,
      heightCm: r.height_cm,
      levels: r.levels,
      baysPerLevel: r.bays_per_level,
      levelHeightsCm: lvs.length === r.levels ? lvs : null,
      binWidthCm: sb?.width_cm ?? Math.floor(r.length_cm / r.bays_per_level),
      binDepthCm: sb?.depth_cm ?? r.depth_cm,
      binHeightCm: sb?.height_cm ?? Math.floor(r.height_cm / r.levels),
      capacity: sb?.capacity_milli ? fromMilli(sb.capacity_milli) : null,
      capacityUnit: sb?.capacity_unit ?? null,
      allowMixedItems: sb ? !!sb.allow_mixed_items : false,
      allowMixedLots: sb ? !!sb.allow_mixed_lots : true,
    };
  });

  const floorBins = db()
    .prepare(
      `SELECT b.*, z.code AS zone_code
       FROM bins b JOIN zones z ON z.id = b.zone_id
       WHERE b.warehouse_id = ? AND b.rack_id IS NULL AND b.status <> 'inactive' ORDER BY b.code`,
    )
    .all(warehouseId)
    .map((fb) => ({
      code: fb.code,
      zoneCode: fb.zone_code,
      xCm: fb.x_cm,
      yCm: fb.y_cm,
      widthCm: fb.width_cm,
      depthCm: fb.depth_cm,
      heightCm: fb.height_cm,
      capacity: fb.capacity_milli ? fromMilli(fb.capacity_milli) : null,
      capacityUnit: fb.capacity_unit ?? null,
      allowMixedItems: !!fb.allow_mixed_items,
      allowMixedLots: !!fb.allow_mixed_lots,
    }));

  const pogs = db()
    .prepare(
      `SELECT b.code AS binCode, i.code AS itemCode, a.priority, a.max_packs AS maxPacks, a.min_packs AS minPacks
       FROM item_bin_assignments a
       JOIN bins b ON b.id = a.bin_id
       JOIN items i ON i.id = a.item_id
       WHERE b.warehouse_id = ? AND b.status <> 'inactive'
       ORDER BY b.code, a.priority, i.code`,
    )
    .all(warehouseId);

  const buffer = await buildLayoutWorkbookBuffer({
    warehouse: {
      code: wh.code,
      name: wh.name,
      lengthCm: wh.length_cm,
      widthCm: wh.width_cm,
    },
    zones,
    racks,
    floorBins,
    aisles: parseJsonArr(wh.aisles_json),
    doors: parseJsonArr(wh.doors_json),
    pogs,
  });

  return { fileName: `so-do-kho-${wh.code}.xlsx`, buffer };
}

// =========================================================================
// Phần C: Đọc, kiểm tra đối chiếu & áp dụng tệp Excel sơ đồ kho
// =========================================================================

const pad2 = (n) => String(n).padStart(2, '0');
const CODE_RE = /^[A-Za-z0-9._\-/]+$/;

/** Đọc workbook Excel Phần C và kiểm tra toàn bộ quy tắc (mỗi lỗi có Sheet!Cell). */
async function parseAndValidateLayoutWorkbook(warehouseId, buffer) {
  const wh = db().prepare('SELECT * FROM warehouses WHERE id = ?').get(warehouseId);
  if (!wh) throw notFound('Không tìm thấy kho.');

  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer);
  } catch {
    throw badRequest('Không đọc được tệp Excel. Hãy sử dụng tệp .xlsx đúng mẫu.');
  }

  const errors = [];
  const addErr = (sheet, cell, message, code = 'LAYOUT_EXCEL_ERROR') => {
    errors.push({ sheet, cell, address: `${sheet}!${cell}`, message, code });
  };

  const mapWs = wb.getWorksheet('Mặt bằng');
  const rackWs = wb.getWorksheet('Kệ');
  const floorWs = wb.getWorksheet('Ô sàn');
  const pogWs = wb.getWorksheet('POG');

  if (!mapWs) {
    addErr('Mặt bằng', 'A1', 'Thiếu sheet "Mặt bằng".');
    return { errors, plan: null };
  }
  if (!rackWs) {
    addErr('Kệ', 'A1', 'Thiếu sheet "Kệ".');
    return { errors, plan: null };
  }

  // 1. Kích thước kho ở dòng 1 sheet Mặt bằng (D1 = dài cm, F1 = rộng cm)
  const whLen = parseNum(cellText(mapWs.getCell('D1').value));
  const whWid = parseNum(cellText(mapWs.getCell('F1').value));
  if (!whLen || Number.isNaN(whLen) || whLen <= 0 || !Number.isInteger(whLen)) {
    addErr('Mặt bằng', 'D1', 'Chiều dài kho (cm) tại D1 phải là số nguyên dương.', 'BR-LY1_OUT_OF_BOUNDS');
  }
  if (!whWid || Number.isNaN(whWid) || whWid <= 0 || !Number.isInteger(whWid)) {
    addErr('Mặt bằng', 'F1', 'Chiều rộng kho (cm) tại F1 phải là số nguyên dương.', 'BR-LY1_OUT_OF_BOUNDS');
  }
  const safeWhLen = Number.isInteger(whLen) && whLen > 0 ? whLen : wh.length_cm || 2000;
  const safeWhWid = Number.isInteger(whWid) && whWid > 0 ? whWid : wh.width_cm || 1200;
  const whBounds = { x: 0, y: 0, w: safeWhLen, h: safeWhWid };

  // 2. Thu thập tất cả khối (vùng ô gộp + ô đơn có nội dung) trong lưới từ B4 trở đi
  const mergedRanges = [];
  const inMergeSet = new Set();
  const rawMerges = mapWs.model?.merges ?? [];
  for (const mStr of rawMerges) {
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
    const txt = cellText(mapWs.getCell(rng.r1, rng.c1).value).trim();
    if (!txt) continue;
    blocks.push({ ...rng, text: txt, addr: cellAddr(rng.r1, rng.c1), isMerged: true });
  }
  mapWs.eachRow((row, r) => {
    if (r < GRID_START_ROW) return;
    row.eachCell((cell, c) => {
      if (c < GRID_START_COL) return;
      if (inMergeSet.has(`${r},${c}`)) return;
      const txt = cellText(cell.value).trim();
      if (!txt) return;
      blocks.push({ r1: r, c1: c, r2: r, c2: c, text: txt, addr: cellAddr(r, c), isMerged: false });
    });
  });

  const existingZones = db().prepare('SELECT * FROM zones WHERE warehouse_id = ?').all(warehouseId);
  const existingZonesByLower = new Map(existingZones.map((z) => [z.code.toLowerCase(), z]));

  const parsedZones = [];
  const zoneByLower = new Map();
  const parsedMapRacks = [];
  const mapRackByLower = new Map();
  const parsedMapFloorBins = [];
  const mapFloorByLower = new Map();
  const parsedAisles = [];
  const parsedDoors = [];

  for (const b of blocks) {
    const xCm = (b.c1 - GRID_START_COL) * CELL_CM;
    const yCm = (b.r1 - GRID_START_ROW) * CELL_CM;
    const wCm = (b.c2 - b.c1 + 1) * CELL_CM;
    const hCm = (b.r2 - b.r1 + 1) * CELL_CM;
    const rect = { x: xCm, y: yCm, w: wCm, h: hCm };

    const t = b.text;
    const upper = t.toUpperCase();

    if (upper.startsWith('KHU:')) {
      const rest = t.slice(4).trim();
      const parts = rest.split(/\s+/);
      const zCode = parts[0] ?? '';
      const zToken = (parts[1] ?? 'LUUTRU').toUpperCase();
      const zType = ZONE_TYPE_FROM_TOKEN[zToken];
      if (!zCode || !CODE_RE.test(zCode)) {
        addErr('Mặt bằng', b.addr, `Mã khu "${zCode}" không hợp lệ.`);
        continue;
      }
      if (!zType) {
        addErr('Mặt bằng', b.addr, `Loại khu "${parts[1]}" không hợp lệ (dùng NHAN, LUUTRU, XUAT, PHELIEU).`);
        continue;
      }
      if (zType === 'quarantine') {
        const prev = existingZonesByLower.get(zCode.toLowerCase());
        if (!prev || prev.type !== 'quarantine') {
          addErr('Mặt bằng', b.addr, `Không cho phép tạo mới khu loại Cách ly ("${zCode}") – hãy dùng Kho xử lý.`, 'BR-WH3_QUARANTINE_ZONE_DEPRECATED');
          continue;
        }
      }
      if (zoneByLower.has(zCode.toLowerCase())) {
        addErr('Mặt bằng', b.addr, `Mã khu "${zCode}" bị lặp trên sheet Mặt bằng.`, 'DUPLICATE_CODE');
        continue;
      }
      if (!rectInside(rect, whBounds)) {
        addErr('Mặt bằng', b.addr, `Khu "${zCode}" nằm ra ngoài kích thước kho (${safeWhLen}×${safeWhWid} cm).`, 'BR-LY1_OUT_OF_BOUNDS');
      }
      const zObj = {
        code: zCode,
        name: existingZonesByLower.get(zCode.toLowerCase())?.name ?? `Khu ${zCode}`,
        type: zType,
        xCm,
        yCm,
        lengthCm: wCm,
        widthCm: hCm,
        isBannerRow: b.r1 === b.r2,
        addr: b.addr,
      };
      parsedZones.push(zObj);
      zoneByLower.set(zCode.toLowerCase(), zObj);
    } else if (upper.startsWith('KE:')) {
      const rCode = t.slice(3).trim();
      if (!rCode || !CODE_RE.test(rCode)) {
        addErr('Mặt bằng', b.addr, `Mã kệ "${rCode}" không hợp lệ.`);
        continue;
      }
      if (mapRackByLower.has(rCode.toLowerCase())) {
        addErr('Mặt bằng', b.addr, `Mã kệ "${rCode}" bị lặp trên sheet Mặt bằng.`, 'DUPLICATE_CODE');
        continue;
      }
      if (!rectInside(rect, whBounds)) {
        addErr('Mặt bằng', b.addr, `Kệ "${rCode}" nằm ra ngoài kích thước kho (${safeWhLen}×${safeWhWid} cm).`, 'BR-LY1_OUT_OF_BOUNDS');
      }
      const orientation = hCm > wCm ? 'vertical' : 'horizontal';
      const rkObj = {
        code: rCode,
        xCm,
        yCm,
        footprintW: wCm,
        footprintH: hCm,
        lengthCm: orientation === 'vertical' ? hCm : wCm,
        depthCm: orientation === 'vertical' ? wCm : hCm,
        orientation,
        addr: b.addr,
      };
      parsedMapRacks.push(rkObj);
      mapRackByLower.set(rCode.toLowerCase(), rkObj);
    } else if (upper.startsWith('SAN:')) {
      const fCode = t.slice(4).trim();
      if (!fCode || !CODE_RE.test(fCode)) {
        addErr('Mặt bằng', b.addr, `Mã ô sàn "${fCode}" không hợp lệ.`);
        continue;
      }
      if (mapFloorByLower.has(fCode.toLowerCase())) {
        addErr('Mặt bằng', b.addr, `Mã ô sàn "${fCode}" bị lặp trên sheet Mặt bằng.`, 'DUPLICATE_CODE');
        continue;
      }
      if (!rectInside(rect, whBounds)) {
        addErr('Mặt bằng', b.addr, `Ô sàn "${fCode}" nằm ra ngoài kích thước kho.`, 'BR-LY1_OUT_OF_BOUNDS');
      }
      const fbObj = { code: fCode, xCm, yCm, widthCm: wCm, depthCm: hCm, addr: b.addr };
      parsedMapFloorBins.push(fbObj);
      mapFloorByLower.set(fCode.toLowerCase(), fbObj);
    } else if (upper.startsWith('LOIDI')) {
      const numPart = parseNum(t.slice(5).trim());
      if (!rectInside(rect, whBounds)) {
        addErr('Mặt bằng', b.addr, `Lối đi tại ${b.addr} nằm ngoài kích thước kho.`, 'BR-LY1_OUT_OF_BOUNDS');
      }
      parsedAisles.push({
        code: `LD-${parsedAisles.length + 1}`,
        kind: (numPart || Math.min(wCm, hCm)) >= 200 ? 'main' : 'sub',
        xCm,
        yCm,
        lengthCm: wCm,
        widthCm: hCm,
        declaredWidthCm: numPart && !Number.isNaN(numPart) ? Math.round(numPart) : Math.min(wCm, hCm),
        addr: b.addr,
      });
    } else if (upper.startsWith('CUA:')) {
      const kind = upper.slice(4).trim();
      const dType = kind.startsWith('XUAT') ? 'out' : kind.startsWith('NHAP') ? 'in' : null;
      if (!dType) {
        addErr('Mặt bằng', b.addr, `Cửa "${t}" không hợp lệ (dùng CUA:NHAP hoặc CUA:XUAT).`);
        continue;
      }
      // Xác định mép tường đặt cửa
      let wall = null;
      let offsetCm = 0;
      let widthCm = wCm;
      if (yCm === 0) {
        wall = 'top';
        offsetCm = xCm;
        widthCm = wCm;
      } else if (yCm + hCm >= safeWhWid) {
        wall = 'bottom';
        offsetCm = xCm;
        widthCm = wCm;
      } else if (xCm === 0) {
        wall = 'left';
        offsetCm = yCm;
        widthCm = hCm;
      } else if (xCm + wCm >= safeWhLen) {
        wall = 'right';
        offsetCm = yCm;
        widthCm = hCm;
      }
      if (!wall) {
        addErr('Mặt bằng', b.addr, `Cửa "${t}" phải đặt sát mép kho (trên, dưới, trái hoặc phải).`, 'BR-LY1_OUT_OF_BOUNDS');
        continue;
      }
      parsedDoors.push({
        type: dType,
        label: dType === 'in' ? 'Cửa nhập' : 'Cửa xuất',
        wall,
        offsetCm,
        widthCm,
      });
    } else {
      addErr('Mặt bằng', b.addr, `Nội dung "${t}" không đúng quy ước (KHU:, KE:, SAN:, LOIDI, CUA:NHAP/CUA:XUAT).`);
    }
  }

  // 3. Đọc sheet Kệ
  const rackSheetRows = [];
  const rackSheetByLower = new Map();
  rackWs.eachRow((row, rIdx) => {
    if (rIdx === 1) return;
    const code = cellText(row.getCell(1).value).trim();
    const zoneCode = cellText(row.getCell(2).value).trim();
    const levels = parseNum(cellText(row.getCell(3).value));
    const baysPerLevel = parseNum(cellText(row.getCell(4).value));
    const levelHeightsRaw = cellText(row.getCell(5).value).trim();
    const binWidthCm = parseNum(cellText(row.getCell(6).value));
    const binDepthCm = parseNum(cellText(row.getCell(7).value));
    const binHeightCm = parseNum(cellText(row.getCell(8).value));
    const capacity = parseNum(cellText(row.getCell(9).value));
    const capacityUnitRaw = cellText(row.getCell(10).value).trim().toLowerCase();
    const allowMixedItems = parseBool(row.getCell(11).value, false);
    const allowMixedLots = parseBool(row.getCell(12).value, true);

    if (!code && !zoneCode && levels === null) return; // dòng trống

    if (!code || !CODE_RE.test(code)) {
      addErr('Kệ', `A${rIdx}`, `Mã kệ "${code}" không hợp lệ.`);
      return;
    }
    if (rackSheetByLower.has(code.toLowerCase())) {
      addErr('Kệ', `A${rIdx}`, `Mã kệ "${code}" bị trùng trong sheet Kệ.`, 'DUPLICATE_CODE');
      return;
    }
    if (!zoneCode || !zoneByLower.has(zoneCode.toLowerCase())) {
      addErr('Kệ', `B${rIdx}`, `Khu "${zoneCode}" của kệ "${code}" không có trên sheet Mặt bằng.`);
    }
    if (!Number.isInteger(levels) || levels < 1 || levels > 30) {
      addErr('Kệ', `C${rIdx}`, `Số tầng của kệ "${code}" phải là số nguyên 1..30.`);
    }
    if (!Number.isInteger(baysPerLevel) || baysPerLevel < 1 || baysPerLevel > 100) {
      addErr('Kệ', `D${rIdx}`, `Số ngăn của kệ "${code}" phải là số nguyên 1..100.`);
    }
    let levelHeightsCm = [];
    if (levelHeightsRaw) {
      const parts = levelHeightsRaw.split(';').map((x) => parseNum(x));
      if (parts.some((n) => !Number.isInteger(n) || n <= 0)) {
        addErr('Kệ', `E${rIdx}`, `Chiều cao từng tầng của kệ "${code}" phải gồm các số nguyên dương cách nhau dấu ";".`);
      } else if (parts.length === 1 && Number.isInteger(levels) && levels >= 1) {
        levelHeightsCm = Array.from({ length: levels }, () => parts[0]);
      } else if (Number.isInteger(levels) && parts.length !== levels) {
        addErr('Kệ', `E${rIdx}`, `Kệ "${code}" có ${levels} tầng nhưng khai báo ${parts.length} giá trị chiều cao tầng.`);
      } else {
        levelHeightsCm = parts;
      }
    } else if (Number.isInteger(binHeightCm) && binHeightCm > 0 && Number.isInteger(levels) && levels >= 1) {
      levelHeightsCm = Array.from({ length: levels }, () => binHeightCm);
    } else {
      addErr('Kệ', `E${rIdx}`, `Thiếu chiều cao từng tầng (cm) cho kệ "${code}".`);
    }

    if (!Number.isInteger(binWidthCm) || binWidthCm <= 0) addErr('Kệ', `F${rIdx}`, `Rộng ô (cm) của kệ "${code}" phải là số nguyên dương.`);
    if (!Number.isInteger(binDepthCm) || binDepthCm <= 0) addErr('Kệ', `G${rIdx}`, `Sâu ô (cm) của kệ "${code}" phải là số nguyên dương.`);
    if (!Number.isInteger(binHeightCm) || binHeightCm <= 0) addErr('Kệ', `H${rIdx}`, `Cao ô (cm) của kệ "${code}" phải là số nguyên dương.`);

    const capacityUnit = capacityUnitRaw ? (['kg', 'pallet'].includes(capacityUnitRaw) ? capacityUnitRaw : null) : null;
    if (capacityUnitRaw && !capacityUnit) {
      addErr('Kệ', `J${rIdx}`, `ĐVT sức chứa "${capacityUnitRaw}" không hợp lệ (dùng kg hoặc pallet).`);
    }
    if ((capacity !== null && !Number.isNaN(capacity)) !== !!capacityUnit) {
      if (capacity !== null || capacityUnit) {
        addErr('Kệ', `I${rIdx}`, `Kệ "${code}": nhập cả sức chứa và ĐVT sức chứa, hoặc để trống cả hai.`);
      }
    }
    if (allowMixedItems === null) addErr('Kệ', `K${rIdx}`, 'Cho trộn hàng ghi Có hoặc Không.');
    if (allowMixedLots === null) addErr('Kệ', `L${rIdx}`, 'Cho trộn lô ghi Có hoặc Không.');

    const mapRk = mapRackByLower.get(code.toLowerCase());
    if (!mapRk) {
      addErr('Kệ', `A${rIdx}`, `Kệ "${code}" có trong sheet Kệ nhưng không có trên sheet Mặt bằng.`);
    } else {
      if (Number.isInteger(binWidthCm) && Number.isInteger(baysPerLevel) && binWidthCm * baysPerLevel > mapRk.lengthCm) {
        addErr(
          'Kệ',
          `F${rIdx}`,
          `Kệ "${code}": ${baysPerLevel} ngăn × ${binWidthCm} cm = ${baysPerLevel * binWidthCm} cm vượt chiều dài kệ trên Mặt bằng (${mapRk.lengthCm} cm).`,
          'BR-LY1_OUT_OF_BOUNDS',
        );
      }
      if (Number.isInteger(binDepthCm) && binDepthCm > mapRk.depthCm) {
        addErr(
          'Kệ',
          `G${rIdx}`,
          `Kệ "${code}": sâu ô (${binDepthCm} cm) vượt chiều sâu kệ trên Mặt bằng (${mapRk.depthCm} cm).`,
          'BR-LY1_OUT_OF_BOUNDS',
        );
      }
      const totalHeightCm = levelHeightsCm.reduce((s, v) => s + v, 0);
      if (Number.isInteger(binHeightCm) && levelHeightsCm.some((lh) => binHeightCm > lh)) {
        addErr('Kệ', `H${rIdx}`, `Kệ "${code}": chiều cao ô (${binHeightCm} cm) lớn hơn chiều cao tầng nhỏ nhất.`, 'BR-LY1_OUT_OF_BOUNDS');
      }
      const merged = {
        ...mapRk,
        zoneCode,
        levels,
        baysPerLevel,
        levelHeightsCm,
        heightCm: totalHeightCm || (levels || 1) * (binHeightCm || 150),
        binWidthCm,
        binDepthCm,
        binHeightCm,
        capacity: capacity !== null && !Number.isNaN(capacity) ? capacity : null,
        capacityUnit,
        allowMixedItems: !!allowMixedItems,
        allowMixedLots: allowMixedLots !== false,
        sheetRow: rIdx,
      };
      rackSheetRows.push(merged);
      rackSheetByLower.set(code.toLowerCase(), merged);
    }
  });

  // Đối chiếu ngược: Kệ trên Mặt bằng mà thiếu trong sheet Kệ
  for (const mr of parsedMapRacks) {
    if (!rackSheetByLower.has(mr.code.toLowerCase())) {
      addErr('Mặt bằng', mr.addr, `Kệ "${mr.code}" trên Mặt bằng không có trong sheet Kệ.`);
    }
  }

  // 4. Đọc sheet Ô sàn (nếu có)
  const floorSheetByLower = new Map();
  if (floorWs) {
    floorWs.eachRow((row, rIdx) => {
      if (rIdx === 1) return;
      const code = cellText(row.getCell(1).value).trim();
      const zoneCode = cellText(row.getCell(2).value).trim();
      if (!code && !zoneCode) return;
      if (!code || !CODE_RE.test(code)) {
        addErr('Ô sàn', `A${rIdx}`, `Mã ô sàn "${code}" không hợp lệ.`);
        return;
      }
      if (!mapFloorByLower.has(code.toLowerCase())) {
        addErr('Ô sàn', `A${rIdx}`, `Ô sàn "${code}" có trong sheet Ô sàn nhưng không có trên sheet Mặt bằng.`);
        return;
      }
      if (zoneCode && !zoneByLower.has(zoneCode.toLowerCase())) {
        addErr('Ô sàn', `B${rIdx}`, `Khu "${zoneCode}" của ô sàn "${code}" không có trên sheet Mặt bằng.`);
      }
      const wCm = parseNum(cellText(row.getCell(3).value));
      const dCm = parseNum(cellText(row.getCell(4).value));
      const hCm = parseNum(cellText(row.getCell(5).value));
      const cap = parseNum(cellText(row.getCell(6).value));
      const capUnitRaw = cellText(row.getCell(7).value).trim().toLowerCase();
      const capUnit = capUnitRaw ? (['kg', 'pallet'].includes(capUnitRaw) ? capUnitRaw : null) : null;
      if (capUnitRaw && !capUnit) addErr('Ô sàn', `G${rIdx}`, `ĐVT sức chứa "${capUnitRaw}" không hợp lệ.`);
      floorSheetByLower.set(code.toLowerCase(), {
        zoneCode,
        widthCm: wCm && !Number.isNaN(wCm) ? Math.round(wCm) : null,
        depthCm: dCm && !Number.isNaN(dCm) ? Math.round(dCm) : null,
        heightCm: hCm && !Number.isNaN(hCm) ? Math.round(hCm) : null,
        capacity: cap && !Number.isNaN(cap) ? cap : null,
        capacityUnit: capUnit,
        allowMixedItems: parseBool(row.getCell(8).value, false) ?? false,
        allowMixedLots: parseBool(row.getCell(9).value, true) ?? true,
        sheetRow: rIdx,
      });
    });
  }

  // Mở rộng chiều cao khu (với khu vẽ dạng thanh tiêu đề 1 dòng) theo các kệ/ô sàn thuộc khu đó,
  // đồng thời kiểm tra kệ nằm trong phạm vi ngang/dọc của khu và không chồng lấn giữa các khu / kệ.
  const floorBinPlans = [];
  for (const fb of parsedMapFloorBins) {
    const meta = floorSheetByLower.get(fb.code.toLowerCase());
    let zCode = meta?.zoneCode ?? '';
    if (!zCode) {
      // Tìm khu bao quanh ô sàn
      const hitZ = parsedZones.find(
        (z) => fb.xCm >= z.xCm && fb.xCm + fb.widthCm <= z.xCm + z.lengthCm && fb.yCm >= z.yCm,
      );
      zCode = hitZ?.code ?? parsedZones[0]?.code ?? '';
    }
    if (!zCode || !zoneByLower.has(zCode.toLowerCase())) {
      addErr('Mặt bằng', fb.addr, `Ô sàn "${fb.code}" chưa xác định được khu thuộc về (khai báo ở sheet Ô sàn hoặc đặt trong khu).`);
      continue;
    }
    floorBinPlans.push({
      code: fb.code,
      zoneCode: zCode,
      xCm: fb.xCm,
      yCm: fb.yCm,
      widthCm: meta?.widthCm ?? fb.widthCm,
      depthCm: meta?.depthCm ?? fb.depthCm,
      heightCm: meta?.heightCm ?? null,
      capacity: meta?.capacity ?? null,
      capacityUnit: meta?.capacityUnit ?? null,
      allowMixedItems: meta?.allowMixedItems ?? false,
      allowMixedLots: meta?.allowMixedLots ?? true,
      addr: fb.addr,
    });
  }

  // Tính bounding rect thực tế của từng khu (nếu là thanh banner 1 dòng, mở rộng xuống đáy kệ/ô sàn cùng khu)
  for (const z of parsedZones) {
    if (!z.isBannerRow) continue;
    const zRacks = rackSheetRows.filter((r) => r.zoneCode.toLowerCase() === z.code.toLowerCase());
    const zFloors = floorBinPlans.filter((f) => f.zoneCode.toLowerCase() === z.code.toLowerCase());
    let maxBottom = z.yCm + z.widthCm;
    for (const r of zRacks) {
      if (r.xCm >= z.xCm && r.xCm + r.footprintW <= z.xCm + z.lengthCm && r.yCm >= z.yCm) {
        maxBottom = Math.max(maxBottom, r.yCm + r.footprintH);
      }
    }
    for (const f of zFloors) {
      if (f.xCm >= z.xCm && f.xCm + f.widthCm <= z.xCm + z.lengthCm && f.yCm >= z.yCm) {
        maxBottom = Math.max(maxBottom, f.yCm + f.depthCm);
      }
    }
    z.widthCm = Math.min(safeWhWid - z.yCm, maxBottom - z.yCm);
  }

  // Kiểm tra các khu không chồng nhau
  for (let i = 0; i < parsedZones.length; i++) {
    for (let j = i + 1; j < parsedZones.length; j++) {
      const a = { x: parsedZones[i].xCm, y: parsedZones[i].yCm, w: parsedZones[i].lengthCm, h: parsedZones[i].widthCm };
      const b = { x: parsedZones[j].xCm, y: parsedZones[j].yCm, w: parsedZones[j].lengthCm, h: parsedZones[j].widthCm };
      if (rectsOverlap(a, b)) {
        addErr(
          'Mặt bằng',
          parsedZones[j].addr,
          `Khu "${parsedZones[j].code}" bị chồng lấn với khu "${parsedZones[i].code}".`,
          'BR-LY3_OVERLAP',
        );
      }
    }
  }

  // Kiểm tra kệ nằm trong khu và không chồng nhau
  for (let i = 0; i < rackSheetRows.length; i++) {
    const r = rackSheetRows[i];
    const z = zoneByLower.get(r.zoneCode.toLowerCase());
    const rRect = { x: r.xCm, y: r.yCm, w: r.footprintW, h: r.footprintH };
    if (z) {
      const zRect = { x: z.xCm, y: z.yCm, w: z.lengthCm, h: z.widthCm };
      if (!rectInside(rRect, zRect)) {
        addErr(
          'Mặt bằng',
          r.addr,
          `Kệ "${r.code}" nằm ngoài phạm vi khu "${z.code}" (${z.xCm},${z.yCm} ${z.lengthCm}×${z.widthCm} cm).`,
          'BR-LY1_OUT_OF_BOUNDS',
        );
      }
    }
    for (let j = i + 1; j < rackSheetRows.length; j++) {
      const r2 = rackSheetRows[j];
      if (rectsOverlap(rRect, { x: r2.xCm, y: r2.yCm, w: r2.footprintW, h: r2.footprintH })) {
        addErr('Mặt bằng', r2.addr, `Kệ "${r2.code}" chồng lấn với kệ "${r.code}".`, 'BR-LY3_OVERLAP');
      }
    }
  }

  // 5. Sinh danh sách ô theo mã `Khu-Kệ-Tầng-Ngăn` (nếu mã kệ đã bắt đầu bằng `Khu-` thì không lặp `Khu-`)
  const plannedBins = [];
  const plannedBinByLower = new Map();
  for (const r of rackSheetRows) {
    const prefix = r.code.toLowerCase().startsWith(`${r.zoneCode.toLowerCase()}-`) ? r.code : `${r.zoneCode}-${r.code}`;
    for (let lv = 1; lv <= (r.levels || 0); lv++) {
      const lvH = r.levelHeightsCm?.[lv - 1] ?? r.binHeightCm;
      for (let bay = 1; bay <= (r.baysPerLevel || 0); bay++) {
        const bCode = `${prefix}-${pad2(lv)}-${pad2(bay)}`;
        if (plannedBinByLower.has(bCode.toLowerCase())) {
          addErr('Kệ', `A${r.sheetRow}`, `Mã ô sinh ra "${bCode}" bị trùng lặp.`, 'DUPLICATE_CODE');
          continue;
        }
        const bObj = {
          code: bCode,
          zoneCode: r.zoneCode,
          rackCode: r.code,
          levelNo: lv,
          bayNo: bay,
          binType: 'pallet',
          widthCm: r.binWidthCm,
          depthCm: r.binDepthCm,
          heightCm: Math.min(r.binHeightCm, lvH),
          capacity: r.capacity,
          capacityUnit: r.capacityUnit,
          allowMixedItems: r.allowMixedItems,
          allowMixedLots: r.allowMixedLots,
          isFloor: false,
        };
        plannedBins.push(bObj);
        plannedBinByLower.set(bCode.toLowerCase(), bObj);
      }
    }
  }
  for (const fb of floorBinPlans) {
    if (plannedBinByLower.has(fb.code.toLowerCase())) {
      addErr('Mặt bằng', fb.addr, `Mã ô sàn "${fb.code}" bị trùng với mã ô kệ.`, 'DUPLICATE_CODE');
      continue;
    }
    const bObj = {
      code: fb.code,
      zoneCode: fb.zoneCode,
      rackCode: null,
      levelNo: null,
      bayNo: null,
      binType: 'floor',
      xCm: fb.xCm,
      yCm: fb.yCm,
      widthCm: fb.widthCm,
      depthCm: fb.depthCm,
      heightCm: fb.heightCm,
      capacity: fb.capacity,
      capacityUnit: fb.capacityUnit,
      allowMixedItems: fb.allowMixedItems,
      allowMixedLots: fb.allowMixedLots,
      isFloor: true,
    };
    plannedBins.push(bObj);
    plannedBinByLower.set(fb.code.toLowerCase(), bObj);
  }

  // 6. Ràng buộc A1: Ô hiện có đang có tồn / đã phát sinh không được xóa hoặc chuyển sang kệ/khu khác (BR-LY2)
  const existingBins = db()
    .prepare(
      `SELECT b.*, z.code AS zone_code, rk.code AS rack_code
       FROM bins b
       JOIN zones z ON z.id = b.zone_id
       LEFT JOIN racks rk ON rk.id = b.rack_id
       WHERE b.warehouse_id = ?`,
    )
    .all(warehouseId);
  const existingBinByLower = new Map(existingBins.map((b) => [b.code.toLowerCase(), b]));

  const binsToDeactivate = [];
  const binsToCreate = [];
  const binsToUpdate = [];

  for (const eb of existingBins) {
    if (eb.status === 'inactive') continue;
    const next = plannedBinByLower.get(eb.code.toLowerCase());
    const inUse = binHasStock(eb.id) || binHasTransactions(eb.id);
    if (!next) {
      if (inUse) {
        addErr(
          'Mặt bằng',
          'B4',
          `Ô "${eb.code}" đang có tồn kho hoặc đã phát sinh chứng từ, không thể loại bỏ khỏi sơ đồ mới (BR-LY2).`,
          'BR-LY2_BIN_IN_USE',
        );
      } else {
        binsToDeactivate.push({ id: eb.id, code: eb.code });
      }
    } else if (inUse) {
      const sameZone = eb.zone_code.toLowerCase() === next.zoneCode.toLowerCase();
      const sameRack = (eb.rack_code ?? '').toLowerCase() === (next.rackCode ?? '').toLowerCase();
      if (!sameZone || !sameRack) {
        addErr(
          'Kệ',
          'A2',
          `Ô "${eb.code}" đang có tồn hoặc đã phát sinh, không được chuyển sang khu/kệ khác (BR-LY2).`,
          'BR-LY2_BIN_IN_USE',
        );
      }
    }
  }

  for (const pb of plannedBins) {
    if (existingBinByLower.has(pb.code.toLowerCase())) binsToUpdate.push(pb.code);
    else binsToCreate.push(pb.code);
  }

  // 7. Đọc và kiểm tra sheet POG (G2 + G1 + Phần E)
  const plannedPogs = [];
  const pogSeen = new Set();
  if (pogWs) {
    pogWs.eachRow((row, rIdx) => {
      if (rIdx === 1) return;
      const binCode = cellText(row.getCell(1).value).trim();
      const itemCode = cellText(row.getCell(2).value).trim();
      const priorityRaw = parseNum(cellText(row.getCell(3).value));
      const maxPacksRaw = parseNum(cellText(row.getCell(4).value));
      const minPacksRaw = parseNum(cellText(row.getCell(5).value));
      if (!binCode && !itemCode) return;

      const targetBin = plannedBinByLower.get(binCode.toLowerCase());
      if (!binCode || !targetBin) {
        addErr('POG', `A${rIdx}`, `Ô "${binCode}" không có trong sơ đồ mới của kho "${wh.code}".`);
        return;
      }
      const item = db().prepare('SELECT * FROM items WHERE code = ?').get(itemCode);
      if (!item || item.status !== 'active') {
        addErr('POG', `B${rIdx}`, `Mặt hàng "${itemCode}" không tồn tại hoặc đã ngừng theo dõi.`);
        return;
      }
      const dupKey = `${binCode.toLowerCase()}|${item.id}`;
      if (pogSeen.has(dupKey)) {
        addErr('POG', `A${rIdx}`, `Trùng dòng POG cho ô "${binCode}" và mặt hàng "${itemCode}".`);
        return;
      }
      pogSeen.add(dupKey);

      const priority = priorityRaw === null ? 1 : priorityRaw;
      if (!Number.isInteger(priority) || priority < 1 || priority > 99) {
        addErr('POG', `C${rIdx}`, `Ưu tiên phải là số nguyên từ 1 đến 99.`);
      }

      // Phần E: kiểm tra điều kiện bảo quản của khu đích
      const targetZone = zoneByLower.get(targetBin.zoneCode.toLowerCase());
      const prevZoneRow = existingZonesByLower.get(targetBin.zoneCode.toLowerCase());
      const zForCond = {
        storage_conditions_json: prevZoneRow?.storage_conditions_json ?? '[]',
        design_temp_max: prevZoneRow?.design_temp_max ?? null,
        design_humidity_max: prevZoneRow?.design_humidity_max ?? null,
      };
      const cond = evaluateStorageCondition(item, zForCond, wh);
      if (!cond.ok) {
        addErr(
          'POG',
          `B${rIdx}`,
          `Ô "${binCode}" (khu ${targetZone?.code ?? targetBin.zoneCode}) không đáp ứng điều kiện bảo quản của "${item.code}": thiếu ${cond.missing.join('; ')}.`,
          'BR-ST1_STORAGE_CONDITION',
        );
        return;
      }

      // Phần G1 & G2: kiểm tra quy cách đóng gói và sức chứa gợi ý
      if (!hasPackagingSpec(item)) {
        addErr(
          'POG',
          `B${rIdx}`,
          `Mặt hàng "${item.code}" chưa khai báo đủ quy cách đóng gói, không thể gán POG (BR-PG0).`,
          'BR-PG0_PACKAGING_REQUIRED',
        );
        return;
      }

      try {
        const limits = resolveAndValidatePogLimits(
          { code: targetBin.code, width_cm: targetBin.widthCm, depth_cm: targetBin.depthCm, height_cm: targetBin.heightCm },
          item,
          {
            maxPacks: maxPacksRaw !== null && !Number.isNaN(maxPacksRaw) ? maxPacksRaw : null,
            minPacks: minPacksRaw !== null && !Number.isNaN(minPacksRaw) ? minPacksRaw : null,
            requirePackaging: true,
          },
        );
        plannedPogs.push({
          binCode: targetBin.code,
          itemId: item.id,
          itemCode: item.code,
          priority: Number.isInteger(priority) ? priority : 1,
          maxPacks: limits.maxPacks,
          minPacks: limits.minPacks,
          suggestedMaxPacks: limits.suggestedMaxPacks,
        });
      } catch (e) {
        addErr('POG', `D${rIdx}`, e.message, e.code ?? 'BR-PG1_MAX_PACKS_EXCEEDED_SUGGESTED');
      }
    });
  }

  const diff = {
    warehouseDimensions: {
      before: { lengthCm: wh.length_cm, widthCm: wh.width_cm },
      after: { lengthCm: safeWhLen, widthCm: safeWhWid },
    },
    zonesCount: parsedZones.length,
    racksCount: rackSheetRows.length,
    floorBinsCount: floorBinPlans.length,
    binsTotalCount: plannedBins.length,
    binsToCreateCount: binsToCreate.length,
    binsToUpdateCount: binsToUpdate.length,
    binsToDeactivateCount: binsToDeactivate.length,
    binsToDeactivate: binsToDeactivate.map((b) => b.code),
    pogCount: plannedPogs.length,
    hasPogSheet: !!pogWs,
  };

  return {
    errors,
    diff,
    plan: {
      warehouse: { id: wh.id, code: wh.code, lengthCm: safeWhLen, widthCm: safeWhWid },
      zones: parsedZones,
      racks: rackSheetRows,
      floorBins: floorBinPlans,
      bins: plannedBins,
      aisles: parsedAisles,
      doors: parsedDoors,
      pogs: plannedPogs,
      hasPogSheet: !!pogWs,
    },
  };
}

/**
 * Phần C: Tải lên tệp Excel sơ đồ kho – luôn lưu tệp gốc lên đĩa, kiểm tra toàn bộ.
 * - Có lỗi → lưu lịch sử trạng thái `rejected`, không ghi vào bảng sơ đồ, trả danh sách lỗi theo `Sheet!Cell`.
 * - Không lỗi → lưu lịch sử trạng thái `preview`, trả bản xem trước + bảng thay đổi để người dùng bấm Xác nhận.
 */
export async function uploadLayoutExcel(warehouseId, file, actor, ip) {
  assertWarehouseAccess(actor, warehouseId);
  const wh = db().prepare('SELECT * FROM warehouses WHERE id = ?').get(warehouseId);
  if (!wh) throw notFound('Không tìm thấy kho.');
  if (!file?.buffer) throw badRequest('Chưa chọn tệp Excel (.xlsx).');

  // Lưu tệp gốc lên đĩa cho MỌI lần tải (kể cả bị từ chối)
  const dir = layoutUploadsDir();
  fs.mkdirSync(dir, { recursive: true });
  const originalName = file.originalname || `so-do-${wh.code}.xlsx`;
  const storedFile = `layout-${wh.id}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.xlsx`;
  fs.writeFileSync(path.join(dir, storedFile), file.buffer);

  const parsed = await parseAndValidateLayoutWorkbook(warehouseId, file.buffer);
  const status = parsed.errors.length > 0 ? 'rejected' : 'preview';

  const importId = db().transaction(() => {
    const id = Number(
      db()
        .prepare(
          `INSERT INTO warehouse_excel_imports
            (warehouse_id, file_name, stored_file, file_size, status, errors_json, diff_json, plan_json, uploaded_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          warehouseId,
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
      action: status === 'rejected' ? 'LAYOUT_EXCEL_REJECTED' : 'LAYOUT_EXCEL_PREVIEW',
      entity: 'warehouse_excel_imports',
      entityId: id,
      after: {
        warehouseId,
        warehouseCode: wh.code,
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
    warehouseId,
    fileName: originalName,
    status,
    canConfirm: status === 'preview',
    errors: parsed.errors,
    diff: parsed.diff ?? null,
    previewLayout:
      status === 'preview'
        ? {
            warehouse: parsed.plan.warehouse,
            zones: parsed.plan.zones,
            racks: parsed.plan.racks,
            floorBins: parsed.plan.floorBins,
            aisles: parsed.plan.aisles,
            doors: parsed.plan.doors,
          }
        : null,
  };
}

/** Phần C: Xác nhận áp dụng lần tải Excel đang ở trạng thái `preview` – ghi nguyên tử trong 1 transaction. */
export function confirmLayoutExcelUpload(warehouseId, importId, actor, ip) {
  assertWarehouseAccess(actor, warehouseId);
  const imp = db()
    .prepare('SELECT * FROM warehouse_excel_imports WHERE id = ? AND warehouse_id = ?')
    .get(importId, warehouseId);
  if (!imp) throw notFound('Không tìm thấy lần tải tệp Excel sơ đồ.');
  if (imp.status === 'rejected') {
    throw ruleViolation('LAYOUT_IMPORT_REJECTED', 'Tệp Excel này có lỗi và đã bị từ chối, không thể xác nhận áp dụng.');
  }
  if (imp.status === 'applied') {
    throw ruleViolation('LAYOUT_IMPORT_ALREADY_APPLIED', 'Lần tải tệp Excel này đã được áp dụng trước đó.');
  }

  const plan = JSON.parse(imp.plan_json || '{}');
  if (!plan?.warehouse) throw ruleViolation('INVALID_IMPORT_PLAN', 'Dữ liệu xem trước không hợp lệ.');

  const result = db().transaction(() => {
    const whBefore = db()
      .prepare('SELECT length_cm, width_cm, doors_json, aisles_json FROM warehouses WHERE id = ?')
      .get(warehouseId);

    // Kiểm tra lại BR-LY2 bên trong transaction để tránh race condition
    const plannedBinSet = new Set(plan.bins.map((b) => b.code.toLowerCase()));
    const existingBins = db()
      .prepare(
        `SELECT b.*, z.code AS zone_code, rk.code AS rack_code
         FROM bins b JOIN zones z ON z.id = b.zone_id LEFT JOIN racks rk ON rk.id = b.rack_id
         WHERE b.warehouse_id = ?`,
      )
      .all(warehouseId);

    const binsToDeactivate = [];
    for (const eb of existingBins) {
      if (eb.status === 'inactive') continue;
      if (!plannedBinSet.has(eb.code.toLowerCase())) {
        if (binHasStock(eb.id) || binHasTransactions(eb.id)) {
          throw ruleViolation(
            'BR-LY2_BIN_IN_USE',
            `Ô "${eb.code}" đang có tồn kho hoặc đã phát sinh chứng từ, không thể loại bỏ khỏi sơ đồ (BR-LY2).`,
          );
        }
        binsToDeactivate.push(eb);
      }
    }

    // 1. Cập nhật kích thước, cửa, lối đi kho
    db()
      .prepare(
        `UPDATE warehouses
         SET length_cm = ?, width_cm = ?, doors_json = ?, aisles_json = ?,
             updated_at = ${NOW}, updated_by = ?
         WHERE id = ?`,
      )
      .run(
        plan.warehouse.lengthCm,
        plan.warehouse.widthCm,
        JSON.stringify(plan.doors ?? []),
        JSON.stringify(plan.aisles ?? []),
        actor.id,
        warehouseId,
      );

    // 2. Upsert các khu
    const existingZones = db().prepare('SELECT * FROM zones WHERE warehouse_id = ?').all(warehouseId);
    const existingZoneByLower = new Map(existingZones.map((z) => [z.code.toLowerCase(), z]));
    const zoneIdByLower = new Map();
    const plannedZoneSet = new Set(plan.zones.map((z) => z.code.toLowerCase()));

    for (const z of plan.zones) {
      const ex = existingZoneByLower.get(z.code.toLowerCase());
      if (ex) {
        db()
          .prepare(
            `UPDATE zones
             SET type = ?, x_cm = ?, y_cm = ?, length_cm = ?, width_cm = ?, status = 'active',
                 updated_at = ${NOW}, updated_by = ?
             WHERE id = ?`,
          )
          .run(z.type, z.xCm, z.yCm, z.lengthCm, z.widthCm, actor.id, ex.id);
        zoneIdByLower.set(z.code.toLowerCase(), ex.id);
      } else {
        const zid = Number(
          db()
            .prepare(
              `INSERT INTO zones
                (warehouse_id, code, name, type, x_cm, y_cm, length_cm, width_cm, display_color, status, created_by)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
            )
            .run(
              warehouseId,
              z.code,
              z.name || `Khu ${z.code}`,
              z.type,
              z.xCm,
              z.yCm,
              z.lengthCm,
              z.widthCm,
              ZONE_TYPE_COLORS[z.type] || '#95de64',
              actor.id,
            ).lastInsertRowid,
        );
        zoneIdByLower.set(z.code.toLowerCase(), zid);
      }
    }

    // 3. Upsert các kệ (ngừng theo dõi kệ không còn trong sơ đồ mới)
    const existingRacks = db().prepare('SELECT * FROM racks WHERE warehouse_id = ?').all(warehouseId);
    const existingRackByLower = new Map(existingRacks.map((r) => [r.code.toLowerCase(), r]));
    const plannedRackSet = new Set(plan.racks.map((r) => r.code.toLowerCase()));
    for (const er of existingRacks) {
      if (!plannedRackSet.has(er.code.toLowerCase())) {
        db().prepare(`UPDATE racks SET status = 'inactive', updated_at = ${NOW}, updated_by = ? WHERE id = ?`).run(actor.id, er.id);
      }
    }

    const rackIdByLower = new Map();
    for (const r of plan.racks) {
      const zoneId = zoneIdByLower.get(r.zoneCode.toLowerCase());
      const ex = existingRackByLower.get(r.code.toLowerCase());
      if (ex) {
        db()
          .prepare(
            `UPDATE racks
             SET zone_id = ?, x_cm = ?, y_cm = ?, length_cm = ?, depth_cm = ?, orientation = ?,
                 height_cm = ?, levels = ?, bays_per_level = ?, level_heights_json = ?,
                 status = 'active', updated_at = ${NOW}, updated_by = ?
             WHERE id = ?`,
          )
          .run(
            zoneId,
            r.xCm,
            r.yCm,
            r.lengthCm,
            r.depthCm,
            r.orientation,
            r.heightCm,
            r.levels,
            r.baysPerLevel,
            JSON.stringify(r.levelHeightsCm ?? []),
            actor.id,
            ex.id,
          );
        rackIdByLower.set(r.code.toLowerCase(), ex.id);
      } else {
        const rid = Number(
          db()
            .prepare(
              `INSERT INTO racks
                (warehouse_id, zone_id, code, x_cm, y_cm, length_cm, depth_cm, orientation,
                 height_cm, levels, bays_per_level, level_heights_json, status, created_by)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
            )
            .run(
              warehouseId,
              zoneId,
              r.code,
              r.xCm,
              r.yCm,
              r.lengthCm,
              r.depthCm,
              r.orientation,
              r.heightCm,
              r.levels,
              r.baysPerLevel,
              JSON.stringify(r.levelHeightsCm ?? []),
              actor.id,
            ).lastInsertRowid,
        );
        rackIdByLower.set(r.code.toLowerCase(), rid);
      }
    }

    // 4. Ngừng theo dõi ô trống chưa phát sinh không còn trên sơ đồ mới (BR11)
    for (const dbBin of binsToDeactivate) {
      db().prepare(`UPDATE bins SET status = 'inactive', updated_at = ${NOW}, updated_by = ? WHERE id = ?`).run(actor.id, dbBin.id);
    }

    // 5. Upsert ô mới/cập nhật
    const existingBinByLower = new Map(existingBins.map((b) => [b.code.toLowerCase(), b]));
    const binIdByLower = new Map();
    for (const b of plan.bins) {
      const zoneId = zoneIdByLower.get(b.zoneCode.toLowerCase());
      const rackId = b.rackCode ? rackIdByLower.get(b.rackCode.toLowerCase()) : null;
      const ex = existingBinByLower.get(b.code.toLowerCase());
      if (ex) {
        db()
          .prepare(
            `UPDATE bins
             SET zone_id = ?, rack_id = ?, level_no = ?, bay_no = ?, bin_type = ?,
                 x_cm = ?, y_cm = ?, width_cm = ?, depth_cm = ?, height_cm = ?,
                 capacity_milli = ?, capacity_unit = ?, allow_mixed_items = ?, allow_mixed_lots = ?,
                 status = CASE WHEN status = 'inactive' THEN 'active' ELSE status END,
                 updated_at = ${NOW}, updated_by = ?
             WHERE id = ?`,
          )
          .run(
            zoneId,
            rackId,
            b.levelNo ?? null,
            b.bayNo ?? null,
            b.binType,
            b.xCm ?? null,
            b.yCm ?? null,
            b.widthCm ?? null,
            b.depthCm ?? null,
            b.heightCm ?? null,
            toMilli(b.capacity),
            b.capacityUnit ?? null,
            b.allowMixedItems ? 1 : 0,
            b.allowMixedLots ? 1 : 0,
            actor.id,
            ex.id,
          );
        binIdByLower.set(b.code.toLowerCase(), ex.id);
      } else {
        const bid = Number(
          db()
            .prepare(
              `INSERT INTO bins
                (zone_id, warehouse_id, code, bin_type, capacity_milli, capacity_unit, allow_mixed_items, allow_mixed_lots,
                 rack_id, level_no, bay_no, x_cm, y_cm, width_cm, depth_cm, height_cm, status, created_by)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
            )
            .run(
              zoneId,
              warehouseId,
              b.code,
              b.binType,
              toMilli(b.capacity),
              b.capacityUnit ?? null,
              b.allowMixedItems ? 1 : 0,
              b.allowMixedLots ? 1 : 0,
              rackId,
              b.levelNo ?? null,
              b.bayNo ?? null,
              b.xCm ?? null,
              b.yCm ?? null,
              b.widthCm ?? null,
              b.depthCm ?? null,
              b.heightCm ?? null,
              actor.id,
            ).lastInsertRowid,
        );
        binIdByLower.set(b.code.toLowerCase(), bid);
      }
    }

    // Ngừng khu không còn trong sơ đồ mới nếu không còn ô đang hoạt động
    for (const ez of existingZones) {
      if (ez.status !== 'active' || plannedZoneSet.has(ez.code.toLowerCase())) continue;
      const activeBinCnt = db()
        .prepare("SELECT COUNT(*) FROM bins WHERE zone_id = ? AND status <> 'inactive'")
        .pluck()
        .get(ez.id);
      if (activeBinCnt === 0) {
        db().prepare(`UPDATE zones SET status = 'inactive', updated_at = ${NOW}, updated_by = ? WHERE id = ?`).run(actor.id, ez.id);
      }
    }

    // 6. Áp dụng POG nếu có sheet POG
    if (plan.hasPogSheet) {
      db()
        .prepare('DELETE FROM item_bin_assignments WHERE bin_id IN (SELECT id FROM bins WHERE warehouse_id = ?)')
        .run(warehouseId);
      const insPog = db().prepare(
        'INSERT OR REPLACE INTO item_bin_assignments (item_id, bin_id, priority, max_packs, min_packs) VALUES (?, ?, ?, ?, ?)',
      );
      for (const p of plan.pogs ?? []) {
        const bid = binIdByLower.get(p.binCode.toLowerCase());
        if (bid) insPog.run(p.itemId, bid, p.priority, p.maxPacks ?? null, p.minPacks ?? null);
      }
    }

    // 7. Đánh dấu lần tải đã áp dụng & ghi nhật ký trong cùng transaction
    db()
      .prepare(
        `UPDATE warehouse_excel_imports
         SET status = 'applied', confirmed_by = ?, confirmed_at = ${NOW}
         WHERE id = ?`,
      )
      .run(actor.id, importId);

    const summary = {
      importId,
      fileName: imp.file_name,
      warehouseLengthCm: plan.warehouse.lengthCm,
      warehouseWidthCm: plan.warehouse.widthCm,
      zonesCount: plan.zones.length,
      racksCount: plan.racks.length,
      binsCount: plan.bins.length,
      binsDeactivated: binsToDeactivate.map((b) => b.code),
      pogCount: (plan.pogs ?? []).length,
    };

    writeAudit({
      userId: actor.id,
      action: 'LAYOUT_EXCEL_APPLY',
      entity: 'warehouses',
      entityId: warehouseId,
      before: whBefore,
      after: summary,
      ip,
    });

    return summary;
  })();

  return result;
}

/** Danh sách lịch sử các lần tải tệp Excel sơ đồ của kho (kể cả lần bị từ chối). */
export function listLayoutExcelUploads(warehouseId, actor) {
  assertWarehouseAccess(actor, warehouseId);
  return db()
    .prepare(
      `SELECT i.*, u.full_name AS uploaded_by_name, c.full_name AS confirmed_by_name
       FROM warehouse_excel_imports i
       JOIN users u ON u.id = i.uploaded_by
       LEFT JOIN users c ON c.id = i.confirmed_by
       WHERE i.warehouse_id = ?
       ORDER BY i.id DESC`,
    )
    .all(warehouseId)
    .map((r) => ({
      id: r.id,
      warehouseId: r.warehouse_id,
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

/** Tải lại đúng tệp Excel gốc của một lần tải (kể cả lần bị từ chối). */
export function getLayoutExcelUploadFile(warehouseId, importId, actor) {
  assertWarehouseAccess(actor, warehouseId);
  const imp = db()
    .prepare('SELECT id, file_name, stored_file FROM warehouse_excel_imports WHERE id = ? AND warehouse_id = ?')
    .get(importId, warehouseId);
  if (!imp) throw notFound('Không tìm thấy tệp Excel sơ đồ đã lưu.');
  const fullPath = path.join(layoutUploadsDir(), imp.stored_file);
  if (!fs.existsSync(fullPath)) throw notFound('Tệp gốc không còn trên máy chủ.');
  return { fileName: imp.file_name, fullPath };
}
