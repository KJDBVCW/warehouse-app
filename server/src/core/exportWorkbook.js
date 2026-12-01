const border = { style: 'thin', color: { argb: 'FFD5DCE3' } };
const grid = { top: border, bottom: border, left: border, right: border };

export const excelFormats = { date: 'dd/mm/yyyy', quantity: '#,##0.###', money: '#,##0', unitCost: '#,##0.##' };
export const EXCEL_NUMERIC_OVERFLOW = '####';

export function excelDate(value) {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) ? new Date(value + 'T00:00:00Z') : value;
}

function colLettersToIndex(letters) {
  let result = 0;
  for (const ch of letters.toUpperCase()) result = result * 26 + (ch.charCodeAt(0) - 64);
  return result;
}

/** Tính chiều rộng hiển thị ước lượng (số ký tự) của một giá trị số trong Excel theo numFmt. */
export function estimateExcelNumericLength(value, numFmt = '') {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  const fmt = String(numFmt || '');
  const hasGrouping = fmt.includes(',');
  const decMatch = fmt.match(/\.([0#]+)/);
  const maxFrac = decMatch ? decMatch[1].length : (Number.isInteger(value) ? 0 : 3);
  const hasExplicitPlus = fmt.startsWith('+') && value > 0;
  const formatted = Math.abs(value).toLocaleString('en-US', {
    useGrouping: hasGrouping,
    maximumFractionDigits: maxFrac,
  });
  const signLen = value < 0 || hasExplicitPlus ? 1 : 0;
  return formatted.length + signLen;
}

/** Kiểm tra cột Excel có quá hẹp để hiển thị số hay không (Excel sẽ hiển thị ####). */
export function isExcelNumericOverflow(value, numFmt, colWidth) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return false;
  const width = Number(colWidth ?? 12);
  return estimateExcelNumericLength(value, numFmt) + 1 > width;
}

/**
 * Áp dụng quy tắc hiển thị ô Excel:
 * - Ô số / ngày: tắt wrapText & shrinkToFit để Excel tự động hiển thị #### khi cột quá hẹp (không bẻ dòng số).
 * - Ô nội dung / tiêu đề: bật wrapText = true để tự động xuống dòng.
 */
export function applyExcelCellDisplayPolicy(cell, {
  isHeader = false,
  colWidth = 12,
  replaceOverflowWithHash = false,
} = {}) {
  const value = cell.value;
  const isNumeric = !isHeader && typeof value === 'number';
  const isDate = !isHeader && value instanceof Date;
  const horizontal = isHeader
    ? 'center'
    : (isNumeric ? 'right' : isDate ? 'center' : cell.alignment?.horizontal);
  const wrapText = !(isNumeric || isDate);

  cell.alignment = {
    ...cell.alignment,
    vertical: 'middle',
    ...(horizontal && { horizontal }),
    wrapText,
    shrinkToFit: false,
  };

  if (isNumeric && replaceOverflowWithHash && isExcelNumericOverflow(value, cell.numFmt, colWidth)) {
    cell.value = EXCEL_NUMERIC_OVERFLOW;
    cell.numFmt = '@';
    return { overflowed: true, wrapText: false };
  }
  return { overflowed: isNumeric && isExcelNumericOverflow(value, cell.numFmt, colWidth), wrapText };
}

function buildMergedSpanMap(sheet) {
  const map = new Map();
  const merges = sheet.model?.merges ?? [];
  for (const range of merges) {
    const match = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/i.exec(range);
    if (!match) continue;
    const startCol = colLettersToIndex(match[1]);
    const startRow = Number(match[2]);
    const endCol = colLettersToIndex(match[3]);
    map.set(`${startRow}:${startCol}`, { startCol, endCol });
  }
  return map;
}

/** Tự động nới độ rộng các cột số / ngày theo giá trị dài nhất thực tế (tối đa maxWidth) để tránh #### không cần thiết. */
export function autoFitNumericColumns(sheet, { headerEnd = 1, dataEnd = sheet.rowCount, maxWidth = 26 } = {}) {
  const count = sheet.columnCount;
  if (!count) return;
  const mergedSpans = buildMergedSpanMap(sheet);
  const needed = new Array(count + 1).fill(0);

  for (let r = headerEnd + 1; r <= dataEnd; r++) {
    const row = sheet.getRow(r);
    for (let col = 1; col <= count; col++) {
      const cell = row.getCell(col);
      if (cell.isMerged && cell.master !== cell) continue;
      const span = mergedSpans.get(`${r}:${col}`);
      if (span && span.endCol > span.startCol) continue;
      const value = cell.value;
      if (typeof value === 'number' && Number.isFinite(value)) {
        const fmt = cell.numFmt || sheet.getColumn(col).numFmt || '';
        const w = estimateExcelNumericLength(value, fmt) + 2;
        if (w > needed[col]) needed[col] = w;
      } else if (value instanceof Date) {
        if (12 > needed[col]) needed[col] = 12;
      }
    }
  }

  for (let col = 1; col <= count; col++) {
    if (needed[col] <= 0) continue;
    const column = sheet.getColumn(col);
    const current = column.width ?? 12;
    if (needed[col] > current) {
      column.width = Math.min(maxWidth, needed[col]);
    }
  }
}

function buildMergedWidthMap(sheet) {
  const map = new Map();
  const spans = buildMergedSpanMap(sheet);
  for (const [key, { startCol, endCol }] of spans.entries()) {
    let totalWidth = 0;
    for (let c = startCol; c <= endCol; c++) totalWidth += sheet.getColumn(c).width ?? 12;
    map.set(key, totalWidth);
  }
  return map;
}

/** Apply print and reading defaults after the exporter has written its rows and column widths. */
export function formatWorksheet(sheet, {
  header = 1, headerEnd = header, totals = [], dataEnd = sheet.rowCount, filter = false,
  orientation = sheet.columnCount > 8 ? 'landscape' : 'portrait', runningTitle, freeze = true,
  mergeIntro = false, replaceOverflowWithHash = false, autoFitNumbers = true, maxNumericColWidth = 26,
} = {}) {
  const count = sheet.columnCount;
  if (!count) return;
  const lastColumn = sheet.getColumn(count).letter;
  const wide = count > 17;
  sheet.views = [{ state: freeze ? 'frozen' : 'normal', ...(freeze && { ySplit: headerEnd }), showGridLines: false }];
  sheet.pageSetup = {
    paperSize: wide ? 8 : 9, orientation, fitToPage: true, fitToWidth: wide ? 0 : 1, fitToHeight: 0,
    printArea: `A1:${lastColumn}${sheet.rowCount}`, printTitlesRow: `${header}:${headerEnd}`,
    ...(wide && { printTitlesColumn: 'A:C' }),
    margins: { left: 0.35, right: 0.35, top: 0.45, bottom: 0.45, header: 0.2, footer: 0.2 },
  };
  sheet.headerFooter.oddFooter = '&L' + (runningTitle ?? sheet.name).replaceAll('&', '&&') + '&RTrang &P / &N';
  if (filter) sheet.autoFilter = { from: { row: headerEnd, column: 1 }, to: { row: headerEnd, column: count } };

  const totalRows = new Set(totals);
  for (let index = 1; index < header; index++) {
    const row = sheet.getRow(index);
    if (mergeIntro && count > 1 && !row.getCell(1).isMerged && row.getCell(1).value &&
        row.values.slice(2).every((value) => value == null || value === '')) {
      sheet.mergeCells(index, 1, index, count);
    }
  }
  if (autoFitNumbers) {
    autoFitNumericColumns(sheet, { headerEnd, dataEnd, maxWidth: maxNumericColWidth });
  }
  const mergedWidths = buildMergedWidthMap(sheet);

  for (let index = 1; index <= dataEnd; index++) {
    const row = sheet.getRow(index);
    const heading = index >= header && index <= headerEnd;
    const total = totalRows.has(index);
    let lines = 1;
    for (let col = 1; col <= count; col++) {
      if (index < header && col > row.cellCount) break;
      const cell = row.getCell(col);
      if (cell.isMerged && cell.master !== cell) continue;
      const value = cell.value;
      const colWidth = mergedWidths.get(`${index}:${col}`) ?? sheet.getColumn(col).width ?? 12;
      if (value instanceof Date) cell.numFmt = excelFormats.date;
      applyExcelCellDisplayPolicy(cell, { isHeader: heading, colWidth, replaceOverflowWithHash });
      cell.font = { name: 'Calibri', size: 10, ...cell.font, ...(heading || total ? { bold: true } : {}) };
      if (index >= header) {
        cell.border = grid;
        if (heading || total) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: heading ? 'FFE4ECF5' : 'FFF0F4F8' } };
        }
      }
      if (typeof cell.value === 'string' && cell.alignment?.wrapText) {
        const capacity = Math.max(6, Math.floor(colWidth * 0.9));
        const wrapped = cell.value.split(/\r?\n/).reduce((sum, text) => sum + Math.max(1, Math.ceil(text.length / capacity)), 0);
        lines = Math.max(lines, wrapped);
      }
    }
    row.height = Math.min(409, Math.max(row.height ?? 0, heading ? 22 : 17, lines * 14 + 4));
  }
}
