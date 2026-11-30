const border = { style: 'thin', color: { argb: 'FFD5DCE3' } };
const grid = { top: border, bottom: border, left: border, right: border };

export const excelFormats = { date: 'dd/mm/yyyy', quantity: '#,##0.###', money: '#,##0', unitCost: '#,##0.##' };
export function excelDate(value) {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) ? new Date(value + 'T00:00:00Z') : value;
}

/** Apply print and reading defaults after the exporter has written its rows and column widths. */
export function formatWorksheet(sheet, {
  header = 1, headerEnd = header, totals = [], dataEnd = sheet.rowCount, filter = false,
  orientation = sheet.columnCount > 8 ? 'landscape' : 'portrait', runningTitle, freeze = true,
  mergeIntro = false,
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
  for (let index = 1; index <= dataEnd; index++) {
    const row = sheet.getRow(index);
    const heading = index >= header && index <= headerEnd;
    const total = totalRows.has(index);
    if (index < header && mergeIntro && count > 1 && !row.getCell(1).isMerged && row.getCell(1).value &&
        row.values.slice(2).every((value) => value == null || value === '')) {
      sheet.mergeCells(index, 1, index, count);
    }
    let lines = 1;
    for (let col = 1; col <= count; col++) {
      if (index < header && col > row.cellCount) break;
      const cell = row.getCell(col);
      if (cell.isMerged && cell.master !== cell) continue;
      const value = cell.value;
      const horizontal = heading ? 'center' : (typeof value === 'number' ? 'right' : value instanceof Date ? 'center' : undefined);
      cell.alignment = { ...cell.alignment, vertical: 'middle', ...(horizontal && { horizontal }), wrapText: true };
      cell.font = { name: 'Calibri', size: 10, ...cell.font, ...(heading || total ? { bold: true } : {}) };
      if (index >= header) {
        cell.border = grid;
        if (heading || total) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: heading ? 'FFE4ECF5' : 'FFF0F4F8' } };
        }
      }
      if (value instanceof Date) cell.numFmt = excelFormats.date;
      const width = index < header && cell.isMerged ? sheet.columns.reduce((sum, column) => sum + (column.width ?? 12), 0)
        : sheet.getColumn(col).width ?? 12;
      if (typeof value === 'string') {
        const capacity = Math.max(6, Math.floor(width * 0.9));
        const wrapped = value.split(/\r?\n/).reduce((sum, text) => sum + Math.max(1, Math.ceil(text.length / capacity)), 0);
        lines = Math.max(lines, wrapped);
      }
    }
    row.height = Math.min(409, Math.max(row.height ?? 0, heading ? 22 : 17, lines * 14 + 4));
  }
}
