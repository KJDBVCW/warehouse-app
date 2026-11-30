import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { drawPdfTable, numberPdfPages, preparePdf } from '../../core/exportPdf.js';
import { excelDate, excelFormats, formatWorksheet } from '../../core/exportWorkbook.js';

const fmt = (value) => value == null ? '' : value.toLocaleString('vi-VN', { maximumFractionDigits: 3 });
const signed = (value) => value == null ? '' : `${value > 0 ? '+' : ''}${fmt(value)}`;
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
  const sheet = workbook.addWorksheet('Đối chiếu hai vòng');
  sheet.addRow([`ĐỐI CHIẾU KIỂM KÊ HAI VÒNG · ${data.docNo}`]).font = { bold: true, size: 14 };
  sheet.addRow([`${data.warehouseCode} - ${data.warehouseName} | ${data.scopeLabel} | Ngày chốt ${data.postingDate}`]);
  data.assignments.forEach((row) => sheet.addRow([`Vòng ${row.round}: ${row.teamNames} (${row.workplace})`]));
  const heading = sheet.addRow(header).number;
  sheet.addRows(rows.map((row) => row.map((value, index) => header[index] === 'Hạn dùng' ? excelDate(value) : value)));
  sheet.columns.forEach((column, index) => {
    column.width = ['Tên hàng', 'Kết quả', 'Bằng chứng', 'Lý do xác nhận'].includes(header[index]) ? 30 : 16;
    if (['Chênh lệch', 'Giá trị lệch'].includes(header[index])) column.numFmt = '+0.###;-0.###;0';
    else if (['Đơn giá', 'Giá trị sổ'].includes(header[index])) column.numFmt = excelFormats.money;
    else if (index >= 9 && index <= 14 || header[index] === 'Số tìm thấy') column.numFmt = excelFormats.quantity;
  });
  formatWorksheet(sheet, { header: heading, filter: true, mergeIntro: true });
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export function comparisonPdf(data, showValue, minutes = null) {
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 32, bufferPages: true });
  const done = preparePdf(doc);
  const caption = minutes ? `BIÊN BẢN XỬ LÝ CHÊNH LỆCH - ${data.docNo} · Bản ${minutes.current.revision}`
    : `ĐỐI CHIẾU KIỂM KÊ HAI VÒNG - ${data.docNo}`;
  doc.font('bold').fontSize(14).text(caption, { align: 'center' });
  doc.font('regular').fontSize(10).text(`${data.warehouseCode} - ${data.warehouseName}   |   ${data.scopeLabel}   |   Ngày chốt ${data.postingDate}`);
  for (const group of data.assignments) doc.text(`Vòng ${group.round}: ${group.teamNames} (${group.workplace})`);
  if (minutes) {
    const m = minutes.current;
    const statuses = { pending_accountant: 'Chờ kế toán', pending_director: 'Chờ giám đốc', rejected: 'Đã từ chối', posted: 'Đã ghi sổ' };
    doc.moveDown().text(`Trạng thái: ${statuses[m.status]} · Hội đồng lập: ${m.createdBy} · ${m.createdAt}`);
    doc.text(`Giải trình và đề xuất: ${m.explanation}`);
    if (m.accountant) doc.text(`Kế toán kiểm tra: ${m.accountant} · ${m.accountantAt} · ${m.accountantNote}`);
    if (m.director) doc.text(`Giám đốc phê duyệt: ${m.director} · ${m.directorAt} · ${m.directorNote}`);
    if (m.rejectedBy) doc.text(`Từ chối: ${m.rejectedBy} · ${m.rejectedAt} · ${m.rejectNote}`);
    for (const pair of minutes.pairs) {
      doc.text(`Sai vị trí: ${pair.itemCode} / lô ${pair.lotNo ?? '–'} / ${pair.fromBin} → ${pair.toBin} / ${pair.qtyMilli / 1000} · ${pair.note}`);
    }
    if (minutes.documents.length) doc.text(`Chứng từ kho: ${minutes.documents.map((entry) => entry.docNo).join(', ')}`);
  }
  const detail = data.comparison.map((row, index) => ({ ...row, stt: index + 1 }));
  const numeric = (title, render, width = 48) => ({ title, render, width, align: 'right' });
  drawPdfTable(doc, {
    caption, startY: doc.y + 12, rows: detail,
    columns: [
      { title: 'STT', key: 'stt', width: 30, align: 'center' },
      { title: 'Khu / Kệ / Tầng / Ô', width: 110, render: (r) => [r.zoneCode, r.rackCode ?? 'Sàn', r.levelNo, r.binCode].filter(Boolean).join(' / ') },
      { title: 'Mã và tên hàng', width: 175, render: (r) => r.itemCode + '\n' + r.itemName },
      { title: 'Lô / Hạn dùng', width: 87, render: (r) => [r.lotNo, r.expDate].filter(Boolean).join('\n') },
      { title: 'ĐVT', key: 'baseUnitCode', width: 40, align: 'center' },
      numeric('Sổ sách', (r) => fmt(r.bookQty)),
      ...['Đếm 1', 'Xác minh 1', 'Đếm 2', 'Xác minh 2'].map((title, index) => numeric(title, (r) => fmt(r.amounts[index]))),
      numeric('Số cuối', (r) => r.finalQty == null ? 'Chờ xác minh' : fmt(r.finalQty), 55),
      numeric('Chênh lệch', (r) => signed(r.delta), 58),
    ],
  });
  if (showValue || detail.some((row) => row.search)) {
    const supporting = 'GIÁ TRỊ VÀ KẾT QUẢ XÁC MINH · ' + data.docNo;
    if (doc.y + 85 > doc.page.height - doc.page.margins.bottom) doc.addPage();
    doc.font('bold').fontSize(10).text(supporting, doc.page.margins.left, doc.y + 12);
    drawPdfTable(doc, {
      caption: supporting, startY: doc.y + 6,
      rows: detail.filter((row) => showValue || row.search),
      columns: [
        { title: 'STT', key: 'stt', width: 32, align: 'center' },
        { title: 'Mã hàng', key: 'itemCode', width: 96 },
        ...(showValue ? [
          numeric('Đơn giá', (r) => fmt(r.unitCost), 67),
          numeric('Giá trị sổ', (r) => fmt(r.bookValue), 80),
          numeric('Giá trị lệch', (r) => signed(r.deltaValue), 78),
          { title: 'Trạng thái giá', width: 72, render: (r) => costLabel[r.costingStatus] },
        ] : []),
        { title: 'Phụ trách / Số tìm thấy', width: 114, render: ({ search: s }) => s && [s.assigneeName, s.qty != null ? fmt(s.qty) : null].filter(Boolean).join('\n') },
        { title: 'Khu đã tìm, kết quả và bằng chứng', width: 248,
          render: ({ search: s }) => s && [s.searchedArea, s.result, s.evidence, s.finalReason].filter(Boolean).join('\n') },
      ],
    });
  }
  if (minutes) {
    if (doc.y + 88 > doc.page.height - doc.page.margins.bottom) {
      doc.addPage();
      doc.font('bold').fontSize(10).text(caption);
    }
    const left = doc.page.margins.left;
    const top = doc.y + 16;
    const width = (doc.page.width - left - doc.page.margins.right) / 3;
    ['Hội đồng kiểm kê', 'Kế toán', 'Giám đốc'].forEach((title, index) => {
      doc.font('bold').fontSize(10).text(title, left + index * width, top, { width, align: 'center' });
      doc.font('italic').fontSize(8).text('(Ký, họ tên)', left + index * width, top + 15, { width, align: 'center' });
    });
  }
  numberPdfPages(doc);
  doc.end();
  return done;
}
