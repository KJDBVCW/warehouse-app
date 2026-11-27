import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const font = require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf');
const signed = (value) => value == null ? '' : `${value > 0 ? '+' : ''}${value}`;
const costLabel = { not_costed: 'Giá tạm', needs_recost: 'Cần tính lại', costed: 'Đã tính giá' };

function comparisonTable(data, showValue) {
  const header = ['Khu', 'Kệ', 'Tầng', 'Ô', 'Mã hàng', 'Tên hàng', 'Lô', 'Hạn dùng', 'ĐVT', 'Sổ sách',
    'Đếm 1', 'Xác minh 1', 'Đếm 2', 'Xác minh 2', 'Số cuối', 'Chênh lệch',
    ...(showValue ? ['Đơn giá', 'Giá trị sổ', 'Giá trị lệch', 'Trạng thái giá'] : []),
    'Người phụ trách', 'Khu đã tìm', 'Kết quả', 'Số tìm thấy', 'Bằng chứng', 'Lý do xác nhận', 'Trạng thái'];
  const rows = data.comparison.map((line) => [line.zoneCode, line.rackCode, line.levelNo, line.binCode, line.itemCode, line.itemName,
    line.lotNo, line.expDate, line.baseUnitCode, line.bookQty, ...line.amounts, line.finalQty, line.delta,
    ...(showValue ? [line.unitCost, line.bookValue, line.deltaValue, costLabel[line.costingStatus]] : []),
    line.search?.assigneeName, line.search?.searchedArea, line.search?.result, line.search?.qty, line.search?.evidence,
    line.search?.finalReason, line.finalQty === null ? 'Chờ xác minh' : 'Đã xác nhận']);
  return { header, rows };
}

export async function comparisonExcel(data, showValue) {
  const { header, rows } = comparisonTable(data, showValue);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Đối chiếu hai vòng', { views: [{ state: 'frozen', ySplit: 3 }] });
  sheet.addRow([`Kiểm kê ${data.docNo}`, data.warehouseCode, data.warehouseName, data.scopeLabel, data.postingDate]);
  sheet.addRow(data.assignments.map((row) => `Vòng ${row.round}: ${row.teamNames} (${row.workplace})`));
  sheet.addRow(header).font = { bold: true };
  sheet.addRows(rows);
  sheet.columns.forEach((column, index) => {
    column.width = ['Tên hàng', 'Kết quả', 'Bằng chứng', 'Lý do xác nhận'].includes(header[index]) ? 30 : 16;
    if (['Chênh lệch', 'Giá trị lệch'].includes(header[index])) column.numFmt = '+0.###;-0.###;0';
  });
  sheet.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3, column: header.length } };
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export function comparisonPdf(data, showValue) {
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 32 });
  const chunks = [];
  const done = new Promise((resolve, reject) => {
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  doc.font(font).fontSize(14).text(`ĐỐI CHIẾU KIỂM KÊ HAI VÒNG – ${data.docNo}`);
  doc.fontSize(10).text(`${data.warehouseCode} – ${data.warehouseName}   |   ${data.scopeLabel}   |   Ngày chốt ${data.postingDate}`);
  for (const group of data.assignments) doc.text(`Vòng ${group.round}: ${group.teamNames} (${group.workplace})`);
  doc.moveDown();
  for (const [index, row] of data.comparison.entries()) {
    const counts = row.amounts.map((n) => n == null ? 'chưa đếm' : String(n));
    doc.fontSize(9).text(`${index + 1}. ${row.zoneCode} / ${row.rackCode ?? 'Sàn'} / ${row.levelNo ?? '–'} / ${row.binCode}    ${row.itemCode} – ${row.itemName}    Lô ${row.lotNo ?? '–'}    HSD ${row.expDate ?? '–'}    ĐVT ${row.baseUnitCode}`);
    doc.text(`Sổ ${row.bookQty}   |   Đếm 1 ${counts[0]} · Xác minh 1 ${counts[1]}   |   Đếm 2 ${counts[2]} · Xác minh 2 ${counts[3]}   |   Số cuối ${row.finalQty ?? 'chờ xác minh'}   |   Lệch ${signed(row.delta)}`);
    if (showValue) doc.text(`Đơn giá ${row.unitCost} · Giá trị sổ ${row.bookValue} · Giá trị lệch ${signed(row.deltaValue)} · ${costLabel[row.costingStatus]}`);
    if (row.search) doc.text(`Phụ trách ${row.search.assigneeName} · ${[row.search.searchedArea, row.search.result, row.search.evidence, row.search.finalReason].filter(Boolean).join(' · ')}`);
    doc.moveDown(0.5);
  }
  doc.end();
  return done;
}
