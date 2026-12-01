import { describe, expect, it } from 'vitest';
import PDFDocument from 'pdfkit';
import ExcelJS from 'exceljs';

import {
  PDF_NUMERIC_OVERFLOW,
  drawPdfTable,
  fitPdfCellContent,
  isNumericDisplayText,
  preparePdf,
  rebalancePdfColumnsForNumbers,
} from '../src/core/exportPdf.js';
import {
  EXCEL_NUMERIC_OVERFLOW,
  applyExcelCellDisplayPolicy,
  autoFitNumericColumns,
  excelFormats,
  formatWorksheet,
  isExcelNumericOverflow,
} from '../src/core/exportWorkbook.js';
import { buildStockByLocationExcel, buildStockByLocationPdf } from '../src/modules/reports/stockByLocationExport.js';

describe('Định dạng cột bản in, PDF và Excel (#### khi cột số quá hẹp, wrapText cho nội dung)', () => {
  it('nhận diện đúng chuỗi số và không nhầm với ngày hay mã chứng từ', () => {
    expect(isNumericDisplayText('1.234.567')).toBe(true);
    expect(isNumericDisplayText('-12.345,678')).toBe(true);
    expect(isNumericDisplayText('+500')).toBe(true);
    expect(isNumericDisplayText('99,5%')).toBe(true);
    expect(isNumericDisplayText('01/12/2026')).toBe(false);
    expect(isNumericDisplayText('NK2026-00001')).toBe(false);
    expect(isNumericDisplayText('Chờ xác minh')).toBe(false);
  });

  it('PDF: hiển thị #### khi cột quá hẹp cho số và bật wrapText cho nội dung chữ', async () => {
    const doc = new PDFDocument({ size: 'A4', margin: 36, bufferPages: true });
    const done = preparePdf(doc);

    const fits = fitPdfCellContent(doc, '125.000', { width: 65, font: 'regular', fontSize: 8, isNumeric: true });
    expect(fits).toMatchObject({ text: '125.000', wrapText: false, overflowed: false });

    const overflow = fitPdfCellContent(doc, '12.345.678.901.234', { width: 42, font: 'regular', fontSize: 8, isNumeric: true });
    expect(overflow.text).toBe(PDF_NUMERIC_OVERFLOW);
    expect(overflow.wrapText).toBe(false);
    expect(overflow.overflowed).toBe(true);

    const textCell = fitPdfCellContent(doc, 'Hạt nhựa nguyên sinh HDPE thổi can công nghiệp loại đặc biệt', {
      width: 60, font: 'regular', fontSize: 8, isNumeric: false,
    });
    expect(textCell.wrapText).toBe(true);
    expect(textCell.overflowed).toBe(false);
    expect(textCell.text).toContain('Hạt nhựa nguyên sinh');

    const startY = doc.y;
    const endY = drawPdfTable(doc, {
      startY,
      columns: [
        { title: 'Nội dung', key: 'desc', width: 90 },
        { title: 'Số tiền', key: 'amount', width: 20, align: 'right' },
      ],
      rows: [
        {
          desc: 'Diễn giải rất dài cần tự động xuống dòng nhiều lần để không bị cắt chữ trên bản in PDF. '.repeat(4),
          amount: '999.999.999.999.999.999.999',
        },
      ],
    });
    expect(endY - startY).toBeGreaterThan(50);

    doc.end();
    const buf = await done;
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('Excel: tắt wrapText trên ô số để Excel hiện #### khi hẹp, bật wrapText và tăng chiều cao dòng cho nội dung', async () => {
    expect(isExcelNumericOverflow(1234567890123, excelFormats.money, 10)).toBe(true);
    expect(isExcelNumericOverflow(12345, excelFormats.money, 14)).toBe(false);

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Kiem tra');
    ws.columns = [
      { header: 'Nội dung', key: 'desc', width: 20 },
      { header: 'Giá trị', key: 'amount', width: 10 },
    ];
    ws.addRow({
      desc: 'Mô tả dài nhiều từ để kiểm tra tự động xuống dòng wrapText và giãn chiều cao dòng trong Excel',
      amount: 1234567890123,
    });
    ws.getColumn(2).numFmt = excelFormats.money;

    formatWorksheet(ws, { header: 1 });

    const textCell = ws.getRow(2).getCell(1);
    const numCell = ws.getRow(2).getCell(2);
    expect(textCell.alignment.wrapText).toBe(true);
    expect(numCell.alignment.wrapText).toBe(false);
    expect(numCell.alignment.shrinkToFit).toBe(false);
    expect(typeof numCell.value).toBe('number');
    expect(ws.getRow(2).height).toBeGreaterThan(30);

    // Chế độ thay trực tiếp #### khi yêu cầu replaceOverflowWithHash
    const wbStrict = new ExcelJS.Workbook();
    const wsStrict = wbStrict.addWorksheet('Strict');
    wsStrict.columns = [{ header: 'Số', key: 'n', width: 8 }];
    wsStrict.addRow({ n: 9876543210 });
    wsStrict.getColumn(1).numFmt = excelFormats.money;
    const res = applyExcelCellDisplayPolicy(wsStrict.getRow(2).getCell(1), {
      colWidth: 8,
      replaceOverflowWithHash: true,
    });
    expect(res.overflowed).toBe(true);
    expect(wsStrict.getRow(2).getCell(1).value).toBe(EXCEL_NUMERIC_OVERFLOW);
  });

  it('Báo cáo Tồn theo vị trí (PDF & Excel) xử lý an toàn số rất lớn và tên hàng dài', async () => {
    const mockReport = {
      company: { name: 'Công ty Nhựa Thí Điểm', address: 'KCN Tân Bình, TP.HCM' },
      asOfDate: '2026-12-01',
      filterSummary: 'Tất cả kho',
      warehouses: [
        {
          warehouseCode: 'KHO-NVL',
          warehouseName: 'Kho Nguyên Vật Liệu Chính - Khu Sản Xuất Ép Phun Nhựa Công Nghiệp',
          groups: [
            {
              label: 'Khu A – Hạt nhựa nguyên sinh nhiệt độ tiêu chuẩn',
              isUnassignedStorage: false,
              rows: [
                {
                  warehouseCode: 'KHO-NVL',
                  zoneCode: 'A1',
                  zoneName: 'Khu A1',
                  rackCode: 'K01',
                  binCode: 'A1-K01-T1-O1',
                  itemCode: 'NVL-HDPE-001',
                  itemName: 'Hạt nhựa HDPE nguyên sinh mật độ cao chuyên dùng ép thùng công nghiệp 200L',
                  baseUnitCode: 'KG',
                  lotNo: 'LO-2026-12-001',
                  expDate: '2027-12-01',
                  qty: 999999999999.125,
                  packDisplay: '40.000.000.000 bao',
                  pogLabel: 'Đúng POG',
                  lastInDate: '2026-12-01',
                  isUnassignedStorage: false,
                },
              ],
              subtotalsByUnit: [{ unitCode: 'KG', qty: 999999999999.125, rowCount: 1 }],
            },
          ],
          subtotalsByUnit: [{ unitCode: 'KG', qty: 999999999999.125, rowCount: 1 }],
          reconciliation: {
            byUnit: [{ unitCode: 'KG', byLocationQty: 999999999999.125, byNxtQty: 999999999999.125, diffQty: 0, isMatched: true }],
          },
        },
      ],
      grandTotalsByUnit: [{ unitCode: 'KG', qty: 999999999999.125, rowCount: 1 }],
      inTransit: { rows: [], totalsByUnit: [] },
    };

    const pdfBuf = await buildStockByLocationPdf(mockReport, { fullName: 'Thủ kho thí điểm' });
    expect(pdfBuf.subarray(0, 5).toString()).toBe('%PDF-');

    const xlsxBuf = await buildStockByLocationExcel(mockReport);
    const loaded = new ExcelJS.Workbook();
    await loaded.xlsx.load(xlsxBuf);
    const sheet = loaded.worksheets[0];
    // Kiểm tra ô tên hàng có wrapText = true, ô số lượng không bật wrapText (để Excel hiển thị #### khi hẹp)
    const dataRow = sheet.getRow(8);
    expect(dataRow.getCell(6).alignment.wrapText).toBe(true);
    expect(Boolean(dataRow.getCell(10).alignment?.wrapText)).toBe(false);
    // Cột số lượng tự động nới rộng theo số lớn (ban đầu 14 → tự nới > 14)
    expect(sheet.getColumn(10).width).toBeGreaterThan(14);
  });

  it('Tự động nới cột số trên PDF (mượn từ cột chữ) và Excel (autoFitNumericColumns)', async () => {
    const doc = new PDFDocument({ size: 'A4', margin: 36 });
    const done = preparePdf(doc);
    const cols = [
      { title: 'STT', width: 26, align: 'center' },
      { title: 'Tên hàng', width: 200 },
      { title: 'Thành tiền', width: 55, align: 'right' },
    ];
    const balanced = rebalancePdfColumnsForNumbers(doc, cols, [
      { values: ['1', 'Hạt nhựa HDPE', '12.345.678.900'], bold: true },
    ], { fontSize: 8 });
    const totalBefore = cols.reduce((s, c) => s + c.width, 0);
    const totalAfter = balanced.reduce((s, c) => s + c.width, 0);
    expect(totalAfter).toBeCloseTo(totalBefore, 5);
    expect(balanced[2].width).toBeGreaterThan(cols[2].width);
    expect(balanced[1].width).toBeLessThan(cols[1].width);
    expect(balanced[0].width).toBe(cols[0].width);
    // Sau khi mượn cột, số 12.345.678.900 hiển thị đầy đủ không còn bị ####
    const fitted = fitPdfCellContent(doc, '12.345.678.900', {
      width: balanced[2].width, font: 'bold', fontSize: 8, isNumeric: true,
    });
    expect(fitted.overflowed).toBe(false);
    expect(fitted.text).toBe('12.345.678.900');
    doc.end();
    await done;

    // Excel autoFitNumericColumns nới cột theo số lớn nhất, có trần maxWidth
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('AutoFit');
    ws.columns = [
      { header: 'Tên', key: 'name', width: 20 },
      { header: 'Thành tiền', key: 'amt', width: 12 },
    ];
    ws.addRow({ name: 'Hàng A', amt: 123456789012 });
    ws.getColumn(2).numFmt = excelFormats.money;
    autoFitNumericColumns(ws, { headerEnd: 1, dataEnd: 2, maxWidth: 26 });
    expect(ws.getColumn(2).width).toBeGreaterThanOrEqual(17);
    expect(isExcelNumericOverflow(123456789012, excelFormats.money, ws.getColumn(2).width)).toBe(false);
  });
});
