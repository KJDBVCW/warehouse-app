import ExcelJS from 'exceljs';
import { BIN_STATUS_COLORS, STORAGE_CONDITIONS } from '../../core/storageConditions.js';

function hexToArgb(hex) {
  const clean = String(hex || '#f0f0f0').replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '0').slice(0, 6);
  return `FF${full.toUpperCase()}`;
}

function cellText(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if (v.richText) return v.richText.map((x) => x.text).join('');
    if ('result' in v) return cellText(v.result);
    if ('text' in v) return cellText(v.text);
    return '';
  }
  return v;
}

const optInt = (v) => {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(String(v).replace(/\s/g, ''));
  return Number.isInteger(n) ? n : NaN;
};

const optNum = (v) => {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(String(v).replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
};

const parseYesNo = (v, def = false) => {
  if (v === '' || v === null || v === undefined) return def;
  const s = String(v).trim().toLowerCase();
  if (['có', 'co', '1', 'true', 'yes', 'x'].includes(s)) return true;
  if (['không', 'khong', '0', 'false', 'no'].includes(s)) return false;
  return undefined;
};

/**
 * Phần C: Xuất tệp Excel sơ đồ kho gồm:
 * - Sheet `Sơ đồ`: mặt bằng + mặt đứng kệ tô màu theo tỷ lệ (CHỈ ĐỂ XEM, IN – không đọc ngược)
 * - Sheet `Khu`, `Kệ`, `Ô`: bảng số liệu ĐƯỢC SỬA VÀ ĐỌC NGƯỢC LẠI
 */
export async function buildWarehouseLayoutExcel(floorPlan) {
  const wb = new ExcelJS.Workbook();
  const { warehouse, zones, racks, bins } = floorPlan;

  // =========================================================================
  // 1. Sheet `Sơ đồ` (chỉ xem / in)
  // =========================================================================
  const wsMap = wb.addWorksheet('Sơ đồ');
  wsMap.addRow([`SƠ ĐỒ MẶT BẰNG KHO: ${warehouse.code} – ${warehouse.name} (${warehouse.lengthCm ?? '?'} × ${warehouse.widthCm ?? '?'} cm)`]);
  wsMap.getRow(1).font = { bold: true, size: 13 };
  wsMap.addRow(['Lưu ý: Sheet "Sơ đồ" chỉ để xem và in. Muốn chỉnh sửa bố cục để lấy lại vào phần mềm, hãy sửa các sheet "Khu", "Kệ", "Ô".']);
  wsMap.getRow(2).font = { italic: true, size: 9, color: { argb: 'FF555555' } };

  // Vẽ lưới mặt bằng theo bước 100 cm (tối đa 40×25 ô lưới để gọn khi in)
  const whLen = warehouse.lengthCm || 2000;
  const whWid = warehouse.widthCm || 1200;
  const stepX = Math.max(50, Math.ceil(whLen / 32 / 50) * 50);
  const stepY = Math.max(50, Math.ceil(whWid / 20 / 50) * 50);
  const gridCols = Math.max(4, Math.ceil(whLen / stepX));
  const gridRows = Math.max(4, Math.ceil(whWid / stepY));

  wsMap.addRow([`Tỷ lệ lưới mặt bằng: mỗi ô ≈ ${stepX} × ${stepY} cm`]);
  const startRow = 5;

  // Đặt độ rộng cột lưới
  for (let c = 1; c <= gridCols + 1; c++) {
    wsMap.getColumn(c).width = c === 1 ? 8 : 5;
  }

  // Nhãn trục X
  for (let c = 0; c < gridCols; c++) {
    const cell = wsMap.getRow(startRow - 1).getCell(c + 2);
    cell.value = `${c * stepX}`;
    cell.font = { size: 7, color: { argb: 'FF666666' } };
    cell.alignment = { horizontal: 'center' };
  }

  // Tô nền lưới theo Khu -> Lối đi -> Kệ
  for (let r = 0; r < gridRows; r++) {
    const rowObj = wsMap.getRow(startRow + r);
    rowObj.height = 18;
    const lbl = rowObj.getCell(1);
    lbl.value = `${r * stepY}`;
    lbl.font = { size: 7, color: { argb: 'FF666666' } };
    for (let c = 0; c < gridCols; c++) {
      const cx = c * stepX + stepX / 2;
      const cy = r * stepY + stepY / 2;
      const cell = rowObj.getCell(c + 2);
      cell.border = {
        top: { style: 'hair', color: { argb: 'FFD9D9D9' } },
        bottom: { style: 'hair', color: { argb: 'FFD9D9D9' } },
        left: { style: 'hair', color: { argb: 'FFD9D9D9' } },
        right: { style: 'hair', color: { argb: 'FFD9D9D9' } },
      };

      // Tìm khu
      const z = zones.find(
        (zn) => zn.xCm !== null && zn.lengthCm && cx >= zn.xCm && cx <= zn.xCm + zn.lengthCm && cy >= zn.yCm && cy <= zn.yCm + zn.widthCm,
      );
      if (z) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: hexToArgb(z.displayColor) } };
      }

      // Lối đi
      const aisle = (warehouse.aisles ?? []).find(
        (a) => cx >= a.xCm && cx <= a.xCm + a.lengthCm && cy >= a.yCm && cy <= a.yCm + a.widthCm,
      );
      if (aisle) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: hexToArgb(BIN_STATUS_COLORS.aisle.color) } };
      }

      // Kệ (tô theo trạng thái đầy / cảnh báo)
      const rk = racks.find(
        (k) => cx >= k.xCm && cx <= k.xCm + k.footprintW && cy >= k.yCm && cy <= k.yCm + k.footprintH,
      );
      if (rk) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: hexToArgb(rk.statusColor) } };
        cell.border = {
          top: { style: 'thin', color: { argb: hexToArgb(rk.statusBorder) } },
          bottom: { style: 'thin', color: { argb: hexToArgb(rk.statusBorder) } },
          left: { style: 'thin', color: { argb: hexToArgb(rk.statusBorder) } },
          right: { style: 'thin', color: { argb: hexToArgb(rk.statusBorder) } },
        };
        const isTopLeft = Math.floor(rk.xCm / stepX) === c && Math.floor(rk.yCm / stepY) === r;
        if (isTopLeft) {
          cell.value = rk.code;
          cell.font = { bold: true, size: 7 };
        }
      }
    }
  }

  // Chú giải màu thống nhất ngay dưới mặt bằng
  let curRow = startRow + gridRows + 2;
  wsMap.getRow(curRow).getCell(1).value = 'CHÚ GIẢI MÀU TRẠNG THÁI Ô';
  wsMap.getRow(curRow).font = { bold: true };
  curRow += 1;
  Object.entries(BIN_STATUS_COLORS).forEach(([, meta]) => {
    const rr = wsMap.getRow(curRow);
    rr.getCell(2).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: hexToArgb(meta.color) } };
    rr.getCell(3).value = meta.label;
    curRow += 1;
  });

  // Vẽ mặt đứng tóm tắt từng kệ (tầng × ngăn)
  curRow += 1;
  wsMap.getRow(curRow).getCell(1).value = 'MẶT ĐỨNG KỆ (TẦNG × NGĂN)';
  wsMap.getRow(curRow).font = { bold: true };
  curRow += 1;
  for (const rk of racks) {
    wsMap.getRow(curRow).getCell(1).value = `Kệ ${rk.code} (${rk.levels}T×${rk.baysPerLevel}N · ${rk.fillPct}%)`;
    wsMap.getRow(curRow).font = { bold: true, size: 9 };
    curRow += 1;
    for (let lv = rk.levels; lv >= 1; lv--) {
      const rr = wsMap.getRow(curRow);
      rr.getCell(1).value = `T${lv}`;
      for (let bay = 1; bay <= rk.baysPerLevel; bay++) {
        const b = rk.bins.find((x) => x.levelNo === lv && x.bayNo === bay);
        const cell = rr.getCell(bay + 1);
        cell.value = b ? b.code : '-';
        cell.font = { size: 7 };
        if (b) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: hexToArgb(b.statusColor) } };
        }
      }
      curRow += 1;
    }
    curRow += 1;
  }

  // =========================================================================
  // 2. Sheet `Khu` (số liệu sửa được & đọc ngược)
  // =========================================================================
  const wsZones = wb.addWorksheet('Khu');
  wsZones.columns = [
    { header: 'Mã khu*', key: 'code', width: 14 },
    { header: 'Tên khu*', key: 'name', width: 24 },
    { header: 'Loại khu*', key: 'type', width: 14 },
    { header: 'X (cm)', key: 'xCm', width: 10 },
    { header: 'Y (cm)', key: 'yCm', width: 10 },
    { header: 'Dài (cm)', key: 'lengthCm', width: 11 },
    { header: 'Rộng (cm)', key: 'widthCm', width: 11 },
    { header: 'Màu', key: 'displayColor', width: 12 },
    { header: 'ĐK bảo quản', key: 'storageConditions', width: 26 },
    { header: 'Nhiệt độ max', key: 'designTempMax', width: 14 },
    { header: 'Độ ẩm max', key: 'designHumidityMax', width: 12 },
    { header: 'Trạng thái', key: 'status', width: 12 },
  ];
  wsZones.getRow(1).font = { bold: true };
  for (const z of zones) {
    wsZones.addRow({
      code: z.code,
      name: z.name,
      type: z.type,
      xCm: z.xCm ?? '',
      yCm: z.yCm ?? '',
      lengthCm: z.lengthCm ?? '',
      widthCm: z.widthCm ?? '',
      displayColor: z.displayColor ?? '',
      storageConditions: (z.storageConditions ?? []).join(','),
      designTempMax: z.designTempMax ?? '',
      designHumidityMax: z.designHumidityMax ?? '',
      status: 'active',
    });
  }

  // =========================================================================
  // 3. Sheet `Kệ` (số liệu sửa được & đọc ngược)
  // =========================================================================
  const wsRacks = wb.addWorksheet('Kệ');
  wsRacks.columns = [
    { header: 'Mã kệ*', key: 'code', width: 14 },
    { header: 'Mã khu*', key: 'zoneCode', width: 12 },
    { header: 'X (cm)*', key: 'xCm', width: 10 },
    { header: 'Y (cm)*', key: 'yCm', width: 10 },
    { header: 'Dài (cm)*', key: 'lengthCm', width: 11 },
    { header: 'Sâu (cm)*', key: 'depthCm', width: 11 },
    { header: 'Hướng*', key: 'orientation', width: 13 },
    { header: 'Cao (cm)*', key: 'heightCm', width: 11 },
    { header: 'Số tầng*', key: 'levels', width: 10 },
    { header: 'Số ngăn/tầng*', key: 'baysPerLevel', width: 14 },
    { header: 'Trạng thái', key: 'status', width: 12 },
  ];
  wsRacks.getRow(1).font = { bold: true };
  for (const r of racks) {
    wsRacks.addRow({
      code: r.code,
      zoneCode: r.zoneCode,
      xCm: r.xCm,
      yCm: r.yCm,
      lengthCm: r.lengthCm,
      depthCm: r.depthCm,
      orientation: r.orientation,
      heightCm: r.heightCm,
      levels: r.levels,
      baysPerLevel: r.baysPerLevel,
      status: 'active',
    });
  }

  // =========================================================================
  // 4. Sheet `Ô` (số liệu sửa được & đọc ngược)
  // =========================================================================
  const wsBins = wb.addWorksheet('Ô');
  wsBins.columns = [
    { header: 'Mã ô*', key: 'code', width: 18 },
    { header: 'Mã khu*', key: 'zoneCode', width: 12 },
    { header: 'Mã kệ', key: 'rackCode', width: 12 },
    { header: 'Tầng', key: 'levelNo', width: 8 },
    { header: 'Ngăn', key: 'bayNo', width: 8 },
    { header: 'X (cm)', key: 'xCm', width: 9 },
    { header: 'Y (cm)', key: 'yCm', width: 9 },
    { header: 'Rộng (cm)', key: 'widthCm', width: 11 },
    { header: 'Sâu (cm)', key: 'depthCm', width: 10 },
    { header: 'Cao (cm)', key: 'heightCm', width: 10 },
    { header: 'Loại ô', key: 'binType', width: 10 },
    { header: 'Sức chứa', key: 'capacity', width: 10 },
    { header: 'ĐV sức chứa', key: 'capacityUnit', width: 12 },
    { header: 'Trộn hàng', key: 'allowMixedItems', width: 11 },
    { header: 'Trộn lô', key: 'allowMixedLots', width: 10 },
    { header: 'Trạng thái', key: 'status', width: 12 },
  ];
  wsBins.getRow(1).font = { bold: true };
  for (const b of bins) {
    wsBins.addRow({
      code: b.code,
      zoneCode: b.zoneCode,
      rackCode: b.rackCode ?? '',
      levelNo: b.levelNo ?? '',
      bayNo: b.bayNo ?? '',
      xCm: b.xCm ?? '',
      yCm: b.yCm ?? '',
      widthCm: b.widthCm ?? '',
      depthCm: b.depthCm ?? '',
      heightCm: b.heightCm ?? '',
      binType: b.binType,
      capacity: b.capacity ?? '',
      capacityUnit: b.capacityUnit ?? '',
      allowMixedItems: b.allowMixedItems ? 'Có' : 'Không',
      allowMixedLots: b.allowMixedLots ? 'Có' : 'Không',
      status: b.status,
    });
  }

  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Đọc 3 sheet số liệu (`Khu`, `Kệ`, `Ô`) từ buffer `.xlsx` (bỏ qua sheet `Sơ đồ`). */
export async function parseWarehouseLayoutExcel(buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);

  const readSheet = (name, headerMap) => {
    const ws = wb.getWorksheet(name);
    if (!ws) return [];
    const headerRow = ws.getRow(1).values.map((v) => String(cellText(v)).replace(/\*/g, '').trim().toLowerCase());
    const colIdx = {};
    for (const [key, labels] of Object.entries(headerMap)) {
      for (const lbl of labels) {
        const i = headerRow.indexOf(lbl.toLowerCase());
        if (i > 0) {
          colIdx[key] = i;
          break;
        }
      }
    }
    const list = [];
    ws.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const obj = { _row: rowNumber };
      let any = false;
      for (const key of Object.keys(headerMap)) {
        const raw = colIdx[key] ? cellText(row.getCell(colIdx[key]).value) : '';
        const val = typeof raw === 'string' ? raw.trim() : raw;
        obj[key] = val;
        if (val !== '' && val !== null && val !== undefined) any = true;
      }
      if (any) list.push(obj);
    });
    return list;
  };

  const rawZones = readSheet('Khu', {
    code: ['mã khu'],
    name: ['tên khu'],
    type: ['loại khu'],
    xCm: ['x (cm)'],
    yCm: ['y (cm)'],
    lengthCm: ['dài (cm)'],
    widthCm: ['rộng (cm)'],
    displayColor: ['màu'],
    storageConditions: ['đk bảo quản'],
    designTempMax: ['nhiệt độ max'],
    designHumidityMax: ['độ ẩm max'],
    status: ['trạng thái'],
  });

  const rawRacks = readSheet('Kệ', {
    code: ['mã kệ'],
    zoneCode: ['mã khu'],
    xCm: ['x (cm)'],
    yCm: ['y (cm)'],
    lengthCm: ['dài (cm)'],
    depthCm: ['sâu (cm)'],
    orientation: ['hướng'],
    heightCm: ['cao (cm)'],
    levels: ['số tầng'],
    baysPerLevel: ['số ngăn/tầng'],
    status: ['trạng thái'],
  });

  const rawBins = readSheet('Ô', {
    code: ['mã ô'],
    zoneCode: ['mã khu'],
    rackCode: ['mã kệ'],
    levelNo: ['tầng'],
    bayNo: ['ngăn'],
    xCm: ['x (cm)'],
    yCm: ['y (cm)'],
    widthCm: ['rộng (cm)'],
    depthCm: ['sâu (cm)'],
    heightCm: ['cao (cm)'],
    binType: ['loại ô'],
    capacity: ['sức chứa'],
    capacityUnit: ['đv sức chứa'],
    allowMixedItems: ['trộn hàng'],
    allowMixedLots: ['trộn lô'],
    status: ['trạng thái'],
  });

  const validCondKeys = Object.keys(STORAGE_CONDITIONS);
  const parseCondList = (s) =>
    String(s || '')
      .split(/[,;]/)
      .map((x) => x.trim())
      .filter((x) => x && validCondKeys.includes(x));

  return {
    zones: rawZones.map((r) => ({
      _row: r._row,
      code: String(r.code ?? '').trim(),
      name: String(r.name ?? '').trim(),
      type: String(r.type ?? '').trim().toLowerCase(),
      xCm: optInt(r.xCm),
      yCm: optInt(r.yCm),
      lengthCm: optInt(r.lengthCm),
      widthCm: optInt(r.widthCm),
      displayColor: String(r.displayColor ?? '').trim(),
      storageConditions: parseCondList(r.storageConditions),
      designTempMax: optNum(r.designTempMax),
      designHumidityMax: optNum(r.designHumidityMax),
      status: String(r.status || 'active').trim().toLowerCase(),
    })),
    racks: rawRacks.map((r) => ({
      _row: r._row,
      code: String(r.code ?? '').trim(),
      zoneCode: String(r.zoneCode ?? '').trim(),
      xCm: optInt(r.xCm),
      yCm: optInt(r.yCm),
      lengthCm: optInt(r.lengthCm),
      depthCm: optInt(r.depthCm),
      orientation: String(r.orientation || 'horizontal').trim().toLowerCase(),
      heightCm: optInt(r.heightCm),
      levels: optInt(r.levels),
      baysPerLevel: optInt(r.baysPerLevel),
      status: String(r.status || 'active').trim().toLowerCase(),
    })),
    bins: rawBins.map((r) => ({
      _row: r._row,
      code: String(r.code ?? '').trim(),
      zoneCode: String(r.zoneCode ?? '').trim(),
      rackCode: String(r.rackCode ?? '').trim() || null,
      levelNo: optInt(r.levelNo),
      bayNo: optInt(r.bayNo),
      xCm: optInt(r.xCm),
      yCm: optInt(r.yCm),
      widthCm: optInt(r.widthCm),
      depthCm: optInt(r.depthCm),
      heightCm: optInt(r.heightCm),
      binType: String(r.binType || 'pallet').trim().toLowerCase(),
      capacity: optNum(r.capacity),
      capacityUnit: String(r.capacityUnit ?? '').trim().toLowerCase() || null,
      allowMixedItems: parseYesNo(r.allowMixedItems, false),
      allowMixedLots: parseYesNo(r.allowMixedLots, true),
      status: String(r.status || 'active').trim().toLowerCase(),
    })),
  };
}
