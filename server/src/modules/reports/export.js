import PDFDocument from 'pdfkit';
import ExcelJS from 'exceljs';
import QRCode from 'qrcode';

import { drawPdfTable, numberPdfPages, preparePdf } from '../../core/exportPdf.js';
import { excelDate, excelFormats, formatWorksheet } from '../../core/exportWorkbook.js';

function fmtDateVn(iso) {
  if (!iso) return '..../..../......';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function fmtLongDateVn(iso) {
  if (!iso) return 'Ngày .... tháng .... năm ......';
  const [y, m, d] = iso.split('-');
  return `Ngày ${d} tháng ${m} năm ${y}`;
}

function fmtNum(v, maxFrac = 3) {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(v);
  if (!Number.isFinite(n)) return '';
  return n.toLocaleString('vi-VN', { maximumFractionDigits: maxFrac });
}

function fmtVnd(v) {
  if (v === null || v === undefined || v === '') return '';
  return Math.round(Number(v)).toLocaleString('vi-VN');
}

// ---------- 1. PDF 01-VT / 02-VT ----------

/** Tính bố cục khối chữ ký 01-VT / 02-VT để tiêu đề nhiều dòng không bao giờ chồng lên "(Ký, họ tên)". */
export function computeVoucherSignatureLayout(form, usableW = 523) {
  const isReceipt = form === '01-VT';
  const sigCols = isReceipt
    ? [
        { title: 'Người lập phiếu' },
        { title: 'Người giao hàng' },
        { title: 'Thủ kho' },
        { title: 'Kế toán trưởng', sub: '(Hoặc bộ phận có nhu cầu nhập)' },
      ]
    : [
        { title: 'Người lập phiếu' },
        { title: 'Người nhận hàng' },
        { title: 'Thủ kho' },
        { title: 'Kế toán trưởng', sub: '(Hoặc bộ phận có nhu cầu xuất)' },
        { title: 'Giám đốc' },
      ];
  const measureDoc = new PDFDocument({ size: 'A4', margin: 36 });
  const measureDone = preparePdf(measureDoc);
  const sigW = usableW / sigCols.length;
  const colTextW = sigW - 6;
  let maxHeaderH = 0;
  const cols = sigCols.map((col) => {
    measureDoc.font('bold').fontSize(8.5);
    const titleH = measureDoc.heightOfString(col.title, { width: colTextW });
    let subH = 0;
    if (col.sub) {
      measureDoc.font('italic').fontSize(7.5);
      subH = measureDoc.heightOfString(col.sub, { width: colTextW }) + 2;
    }
    const totalH = titleH + subH;
    if (totalH > maxHeaderH) maxHeaderH = totalH;
    return { ...col, titleH, subH, totalH };
  });
  measureDoc.end();
  void measureDone;
  return { sigW, colTextW, maxHeaderH, hintOffsetY: maxHeaderH + 4, cols };
}

const voucherReference = 'Tham chiếu Phụ lục I, Thông tư 99/2025/TT-BTC';
const voucherColumns = (isReceipt) => [
  { title: 'STT', key: 'stt', width: 26, excelWidth: 6, align: 'center' },
  { title: 'Tên, nhãn hiệu, quy cách, phẩm chất vật tư, hàng hóa', key: 'description', width: 141, excelWidth: 33 },
  { title: 'Mã số', key: 'itemCode', width: 62, excelWidth: 16 },
  { title: 'Đơn vị tính', key: 'unitName', width: 40, excelWidth: 11, align: 'center' },
  { title: isReceipt ? 'Theo chứng từ' : 'Yêu cầu', key: 'docQty', width: 52, excelWidth: 14, align: 'right' },
  { title: isReceipt ? 'Thực nhập' : 'Thực xuất', key: 'actualQty', width: 52, excelWidth: 14, align: 'right' },
  { title: 'Đơn giá', key: 'unitCost', width: 70, excelWidth: 16, align: 'right' },
  { title: 'Thành tiền', key: 'amount', width: 80, excelWidth: 18, align: 'right' },
];
const voucherRows = (data) => data.lines.map((line) => ({
  ...line, description: line.itemName + (line.lotNo ? `\nLô: ${line.lotNo}` : ''),
}));
const voucherFootnotes = (data) => [
  `Tổng số tiền (viết bằng chữ): ${data.amountInWords}`,
  `Số chứng từ gốc kèm theo: ${data.attachedDocCount > 0 ? data.attachedDocCount : '........................'}`,
];
function voucherDetails(data) {
  const inbound = data.form === '01-VT';
  const warehouse = [data.warehouseCode, data.warehouseName].filter(Boolean).join(' - ');
  return [
    `Họ và tên người ${inbound ? 'giao' : 'nhận'} hàng: ${data.personName || '........................................................'}` +
      (!inbound ? `   |   Địa chỉ (bộ phận): ${data.partnerAddress || '........................'}` : ''),
    `Lý do ${inbound ? 'nhập' : 'xuất'} kho: ${data.reasonText}`,
    `Theo chứng từ số: ${data.refDocNo || '....................'}   ngày ${fmtDateVn(data.refDocDate)}`,
    `${inbound ? 'Nhập' : 'Xuất'} tại kho: ${warehouse}   |   Địa điểm: ${data.warehouseAddress || '........................'}${data.destWarehouseName ? '   |   Kho đến: ' + data.destWarehouseName : ''}`,
  ];
}

export async function buildVoucherExcel(data) {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(data.form);
  const columns = voucherColumns(data.form === '01-VT');
  sheet.columns = columns.map(({ excelWidth }) => ({ width: excelWidth }));
  sheet.addRow([`Đơn vị: ${data.company.name}`]).font = { bold: true };
  if (data.company.address || data.company.taxCode) {
    sheet.addRow([[data.company.address, data.company.taxCode && 'MST: ' + data.company.taxCode].filter(Boolean).join(' | ')]);
  }
  sheet.addRow(['Bộ phận: ........................']);
  sheet.addRow([`Mẫu số ${data.form} · ${voucherReference}`]);
  const title = sheet.addRow([data.title]);
  title.font = { bold: true, size: 14 };
  title.alignment = { horizontal: 'center' };
  sheet.addRow([`${fmtLongDateVn(data.docDate ?? data.postingDate)}   |   Số: ${data.docNo}`]).alignment = { horizontal: 'center' };
  sheet.addRow(['Nợ: ........................    Có: ........................']);
  for (const detail of voucherDetails(data)) sheet.addRow([detail]);
  if (data.isProvisionalCost) sheet.addRow([`Lưu ý: ${data.provisionalNote}`]).font = { bold: true, color: { argb: 'FFAD6800' } };

  const group = sheet.addRow(columns.map(({ title }, i) => i === 4 ? 'Số lượng' : i === 5 ? '' : title)).number;
  const labels = sheet.addRow(['', '', '', '', columns[4].title, columns[5].title, '', '']).number;
  sheet.mergeCells(group, 5, group, 6);
  for (const column of [1, 2, 3, 4, 7, 8]) sheet.mergeCells(group, column, labels, column);
  for (const row of voucherRows(data)) sheet.addRow(columns.map(({ key }) => row[key]));
  const total = sheet.addRow([null, 'Cộng', null, null, null, null, null, data.totalAmount]).number;
  sheet.getColumn(3).numFmt = '@';
  for (const [column, format] of [[5, excelFormats.quantity], [6, excelFormats.quantity], [7, excelFormats.unitCost], [8, excelFormats.money]]) {
    sheet.getColumn(column).numFmt = format;
  }
  for (const text of voucherFootnotes(data)) sheet.addRow([text]);
  sheet.addRow([fmtLongDateVn(data.postingDate)]).alignment = { horizontal: 'right' };
  const { cols } = computeVoucherSignatureLayout(data.form);
  const signatures = sheet.addRow([]);
  const names = sheet.addRow([]);
  const spans = data.form === '01-VT' ? [[1, 2], [3, 4], [5, 6], [7, 8]] : [[1, 2], [3, 4], [5, 5], [6, 7], [8, 8]];
  spans.forEach(([first, last], index) => {
    if (last > first) {
      sheet.mergeCells(signatures.number, first, signatures.number, last);
      sheet.mergeCells(names.number, first, names.number, last);
    }
    const role = cols[index];
    const cell = signatures.getCell(first);
    cell.value = [role.title, role.sub, '(Ký, họ tên)'].filter(Boolean).join('\n');
    cell.font = { bold: true, size: 9 };
    cell.alignment = { horizontal: 'center', vertical: 'top', wrapText: true };
  });
  signatures.height = 44;
  names.height = 46;
  names.getCell(1).value = data.createdByName || '';
  names.getCell(1).alignment = { horizontal: 'center', vertical: 'bottom', wrapText: true };
  for (let row = total + 1; row < signatures.number; row++) {
    sheet.mergeCells(row, 1, row, columns.length);
    const content = sheet.getRow(row);
    content.height = 20 + 14 * Math.floor(String(content.getCell(1).value).length / 115);
    content.getCell(1).alignment = { ...content.alignment, wrapText: true, vertical: 'middle' };
  }
  formatWorksheet(sheet, { header: group, headerEnd: labels, totals: [total], dataEnd: total, mergeIntro: true,
    runningTitle: `${data.form} · ${data.docNo}` });
  return Buffer.from(await book.xlsx.writeBuffer());
}

async function renderVoucherToDoc(doc, data) {
  const left = doc.page.margins.left;
  const usableW = doc.page.width - left * 2; // ~523pt

  // Đầu trang: Thông tin đơn vị (trái) & Mẫu số (phải)
  const topY = doc.page.margins.top;
  doc.font('bold').fontSize(9.5).text(data.company.name, left, topY, { width: 310 });
  if (data.company.address) {
    doc.font('regular').fontSize(8.5).text(`Địa chỉ: ${data.company.address}`, left, doc.y + 1, { width: 310 });
  }
  if (data.company.taxCode) {
    doc.font('regular').fontSize(8.5).text(`MST: ${data.company.taxCode}`, left, doc.y + 1, { width: 310 });
  }
  doc.font('regular').fontSize(8.5).text('Bộ phận: ........................', left, doc.y + 1, { width: 310 });
  const leftEndY = doc.y;

  doc.font('bold').fontSize(9.5).text(`Mẫu số ${data.form}`, left + 320, topY, { width: usableW - 320, align: 'center' });
  doc
    .font('italic')
    .fontSize(7.5)
    .text(voucherReference, left + 320, doc.y + 2, {
      width: usableW - 320,
      align: 'center',
    });

  // Tiêu đề & Nợ / Có (để trống theo SRS / GEMINI.md) + mã QR DOC:<số phiếu> góc trái (GĐ10 Nhóm 2)
  let y = Math.max(leftEndY, doc.y) + 10;

  let qrBottomY = y;
  if (data.docNo) {
    try {
      const qrPng = await QRCode.toBuffer(`DOC:${data.docNo}`, {
        type: 'png',
        errorCorrectionLevel: 'M',
        width: 160,
        margin: 1,
      });
      const qrSize = 46;
      doc.image(qrPng, left, y - 2, { width: qrSize, height: qrSize });
      doc.font('regular').fontSize(6.5).fillColor('#444').text('QR chứng từ', left, y + qrSize + 2, {
        width: qrSize,
        align: 'center',
        lineBreak: false,
      });
      doc.fillColor('#000');
      qrBottomY = y + qrSize + 9;
    } catch {
      // Không làm hỏng bản in nếu lỗi sinh QR phụ
    }
  }

  doc.font('bold').fontSize(15).text(data.title, left, y, { width: usableW, align: 'center' });
  const titleY = doc.y;
  doc.font('italic').fontSize(9.5).text(fmtLongDateVn(data.docDate ?? data.postingDate), left, titleY + 2, { width: usableW, align: 'center' });
  doc.font('regular').fontSize(9.5).text(`Số: ${data.docNo}`, left, doc.y + 2, { width: usableW, align: 'center' });

  // TK Nợ / TK Có góc phải (để trống)
  doc.font('regular').fontSize(8.5).text('Nợ: ................................', left + usableW - 140, titleY + 2, { width: 140 });
  doc.font('regular').fontSize(8.5).text('Có: ................................', left + usableW - 140, titleY + 15, { width: 140 });

  y = Math.max(doc.y, titleY + 34, qrBottomY) + 6;

  if (data.isProvisionalCost) {
    doc
      .save()
      .fillColor('#fffbe6')
      .strokeColor('#faad14')
      .rect(left, y, usableW, 20)
      .fillAndStroke()
      .restore();
    doc
      .fillColor('#ad6800')
      .font('bold')
      .fontSize(8.5)
      .text(`Lưu ý: ${data.provisionalNote}`, left + 8, y + 5, { width: usableW - 16 });
    doc.fillColor('#000');
    y += 26;
  }

  doc.font('regular').fontSize(9);
  for (const detail of voucherDetails(data)) {
    doc.text(detail, left, y, { width: usableW });
    y = doc.y + 3;
  }

  const caption = data.title + ' · ' + data.docNo;
  const columns = voucherColumns(data.form === '01-VT').map((column) => {
    const format = { docQty: fmtNum, actualQty: fmtNum, unitCost: (value) => fmtNum(value, 2), amount: fmtVnd }[column.key];
    return format ? { ...column, render: (row) => format(row[column.key]) } : column;
  });
  const afterTableY = drawPdfTable(doc, {
    columns, rows: voucherRows(data), startY: y + 7, caption,
    group: { title: 'Số lượng', start: 4, span: 2 },
    footerRow: ['', 'Cộng', '', '', '', '', '', fmtVnd(data.totalAmount)], tailSpace: 150,
  });

  let footY = afterTableY + 10;
  if (footY > doc.page.height - 150) {
    doc.addPage();
    doc.font('bold').fontSize(10).text(caption, left, doc.page.margins.top);
    footY = doc.y + 10;
  }
  doc.font('regular').fontSize(9);
  for (const note of voucherFootnotes(data)) {
    doc.text(note, left, footY, { width: usableW });
    footY = doc.y + 4;
  }

  // Chữ ký (tính động chiều cao tiêu đề để không chồng lên "(Ký, họ tên)")
  const sigLayout = computeVoucherSignatureLayout(data.form, usableW);
  const { sigW, colTextW, maxHeaderH, hintOffsetY, cols: sigMeasured } = sigLayout;

  let sigTop = doc.y + 14;
  if (sigTop + 16 + maxHeaderH + 72 > doc.page.height - doc.page.margins.bottom) {
    doc.addPage();
    doc.font('bold').fontSize(10).text(caption, left, doc.page.margins.top);
    sigTop = doc.y + 10;
  }
  doc.font('italic').fontSize(8.5).text(fmtLongDateVn(data.postingDate), left, sigTop, { width: usableW, align: 'right' });

  const sigLabelY = sigTop + 16;
  const signHintY = sigLabelY + hintOffsetY;
  sigMeasured.forEach((col, idx) => {
    const sx = left + idx * sigW + 3;
    doc.font('bold').fontSize(8.5).text(col.title, sx, sigLabelY, { width: colTextW, align: 'center' });
    if (col.sub) {
      doc.font('italic').fontSize(7.5).text(col.sub, sx, sigLabelY + col.titleH + 1, { width: colTextW, align: 'center' });
    }
    doc.font('italic').fontSize(7.5).text('(Ký, họ tên)', sx, signHintY, { width: colTextW, align: 'center' });
  });
  if (data.createdByName) {
    doc.font('regular').fontSize(8.5).text(data.createdByName, left + 3, signHintY + 48, { width: colTextW, align: 'center' });
  }
}

export async function buildVoucherPdf(data) {
  const doc = new PDFDocument({
    size: 'A4',
    bufferPages: true,
    margin: 36,
    info: { Title: `${data.form} - ${data.docNo}` },
  });
  const done = preparePdf(doc);
  await renderVoucherToDoc(doc, data);
  numberPdfPages(doc);
  doc.end();
  return done;
}

export async function buildBatchVouchersPdf(vouchers) {
  const doc = new PDFDocument({
    size: 'A4',
    bufferPages: true,
    margin: 36,
    info: { Title: `In hàng loạt (${vouchers.length} chứng từ)` },
  });
  const done = preparePdf(doc);
  for (let i = 0; i < vouchers.length; i++) {
    if (i > 0) doc.addPage();
    await renderVoucherToDoc(doc, vouchers[i]);
  }
  numberPdfPages(doc);
  doc.end();
  return done;
}

// ---------- 2. Thẻ kho S12-DN (Excel & PDF) ----------

export async function buildStockCardExcel(card, company) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('The kho S12-DN');

  ws.addRow([company.name]).font = { bold: true, size: 12 };
  if (company.address) ws.addRow([`Địa chỉ: ${company.address}${company.taxCode ? ` - MST: ${company.taxCode}` : ''}`]);
  ws.addRow(['THẺ KHO (MẪU SỐ S12-DN)']).font = { bold: true, size: 14 };
  ws.addRow([`Từ ngày ${fmtDateVn(card.from)} đến ngày ${fmtDateVn(card.to)}`]);
  ws.addRow([`Kho: ${card.warehouse.code} – ${card.warehouse.name}   |   Vật tư: ${card.item.code} – ${card.item.name} (${card.item.baseUnitCode})`]);
  if (card.isProvisionalCost) {
    const wr = ws.addRow([`Cảnh báo: ${card.provisionalNote}`]);
    wr.font = { bold: true, color: { argb: 'FFAD6800' } };
  }
  ws.addRow([]);

  const header = ws.addRow([
    'Ngày HT',
    'Số chứng từ',
    'Loại',
    'Ô',
    'Lô',
    'Diễn giải',
    'Đơn giá',
    'SL nhập',
    'GT nhập',
    'SL xuất',
    'GT xuất',
    'SL tồn',
    'GT tồn',
  ]);
  header.font = { bold: true };
  header.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF0F2F5' } };
    c.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
  });

  ws.addRow([
    '',
    '',
    '',
    '',
    '',
    'Số dư đầu kỳ',
    '',
    '',
    '',
    '',
    '',
    card.openingQty,
    card.openingValue,
  ]).font = { bold: true };

  for (const r of card.rows) {
    ws.addRow([
      excelDate(r.postingDate),
      r.docNo,
      r.docType,
      r.binCode,
      r.lotNo ?? '',
      r.note || r.reason,
      r.unitCost,
      r.qtyIn || '',
      r.valueIn || '',
      r.qtyOut || '',
      r.valueOut || '',
      r.balanceQty,
      r.balanceValue,
    ]);
  }

  const totalRow = ws.addRow([
    '',
    '',
    '',
    '',
    '',
    'Cộng phát sinh / Tồn cuối kỳ',
    '',
    card.totalInQty,
    card.totalInValue,
    card.totalOutQty,
    card.totalOutValue,
    card.closingQty,
    card.closingValue,
  ]);
  totalRow.font = { bold: true };

  ws.columns.forEach((col, i) => {
    col.width = [13, 16, 8, 12, 14, 28, 15, 13, 16, 13, 16, 13, 17][i] ?? 14;
    if (i >= 6) col.numFmt = i === 7 || i === 9 || i === 11 ? '#,##0.###' : '#,##0';
  });

  formatWorksheet(ws, { header: header.number, totals: [header.number + 1, totalRow.number], mergeIntro: true });

  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function buildStockCardPdf(card, company) {
  const doc = new PDFDocument({
    size: 'A4',
    bufferPages: true,
    layout: 'landscape',
    margin: 28,
    info: { Title: `The kho S12-DN - ${card.item.code}` },
  });
  const done = preparePdf(doc);
  const left = doc.page.margins.left;
  const usableW = doc.page.width - left * 2; // ~786pt

  doc.font('bold').fontSize(10).text(company.name, left, doc.y);
  if (company.address) doc.font('regular').fontSize(8.5).text(`Địa chỉ: ${company.address}`);
  doc.font('bold').fontSize(14).text('THẺ KHO (MẪU SỐ S12-DN)', left, doc.y + 4, { width: usableW, align: 'center' });
  doc
    .font('italic')
    .fontSize(9)
    .text(`Từ ngày ${fmtDateVn(card.from)} đến ngày ${fmtDateVn(card.to)}`, left, doc.y + 2, { width: usableW, align: 'center' });
  doc
    .font('regular')
    .fontSize(9)
    .text(
      `Kho: ${card.warehouse.code} – ${card.warehouse.name}   |   Vật tư: ${card.item.code} – ${card.item.name} (ĐVT: ${card.item.baseUnitCode})`,
      left,
      doc.y + 4,
    );
  if (card.isProvisionalCost) {
    doc.font('bold').fontSize(9).fillColor('#ad6800').text(`Lưu ý: ${card.provisionalNote}`, left, doc.y + 3);
    doc.fillColor('#000');
  }

  const columns = [
    { title: 'Ngày HT', width: 56, align: 'center', render: (r) => (r._opening ? '' : fmtDateVn(r.postingDate)) },
    { title: 'Số CT', key: 'docNo', width: 76 },
    { title: 'Loại', key: 'docType', width: 30, align: 'center' },
    { title: 'Ô', key: 'binCode', width: 46 },
    { title: 'Lô', key: 'lotNo', width: 50 },
    { title: 'Diễn giải', width: 102, render: (r) => (r._opening ? 'Số dư đầu kỳ' : r.note || r.reason) },
    { title: 'Đơn giá', width: 64, align: 'right', render: (r) => (r._opening ? '' : fmtNum(r.unitCost, 2)) },
    { title: 'SL nhập', width: 52, align: 'right', render: (r) => (r.qtyIn > 0 ? fmtNum(r.qtyIn) : '') },
    { title: 'GT nhập', width: 68, align: 'right', render: (r) => (r.valueIn > 0 ? fmtVnd(r.valueIn) : '') },
    { title: 'SL xuất', width: 52, align: 'right', render: (r) => (r.qtyOut > 0 ? fmtNum(r.qtyOut) : '') },
    { title: 'GT xuất', width: 68, align: 'right', render: (r) => (r.valueOut > 0 ? fmtVnd(r.valueOut) : '') },
    { title: 'SL tồn', width: 52, align: 'right', render: (r) => fmtNum(r.balanceQty) },
    { title: 'GT tồn', width: 70, align: 'right', render: (r) => fmtVnd(r.balanceValue) },
  ];

  const tableRows = [
    { _opening: true, balanceQty: card.openingQty, balanceValue: card.openingValue },
    ...card.rows,
  ];

  drawPdfTable(doc, {
    columns,
    rows: tableRows,
    startY: doc.y + 8,
    caption: 'THẺ KHO · ' + card.item.code + ' · ' + card.warehouse.code,
    footerRow: [
      '',
      '',
      '',
      '',
      '',
      'Cộng phát sinh / Tồn cuối',
      '',
      fmtNum(card.totalInQty),
      fmtVnd(card.totalInValue),
      fmtNum(card.totalOutQty),
      fmtVnd(card.totalOutValue),
      fmtNum(card.closingQty),
      fmtVnd(card.closingValue),
    ],
  });

  numberPdfPages(doc);
  doc.end();
  return done;
}

// ---------- 3. Báo cáo Nhập – Xuất – Tồn (Excel & PDF) ----------

export async function buildInventorySummaryExcel(summary) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Nhap Xuat Ton');

  ws.addRow([summary.company.name]).font = { bold: true, size: 12 };
  if (summary.company.address) {
    ws.addRow([`Địa chỉ: ${summary.company.address}${summary.company.taxCode ? ` - MST: ${summary.company.taxCode}` : ''}`]);
  }
  ws.addRow(['BÁO CÁO TỔNG HỢP NHẬP – XUẤT – TỒN KHO']).font = { bold: true, size: 14 };
  ws.addRow([
    `Từ ngày ${fmtDateVn(summary.from)} đến ngày ${fmtDateVn(summary.to)}   |   Kho: ${
      summary.warehouse ? `${summary.warehouse.code} – ${summary.warehouse.name}` : 'Tất cả kho được phân quyền'
    }`,
  ]);
  if (summary.isProvisionalCost) {
    const wr = ws.addRow([`Cảnh báo: ${summary.provisionalNote}`]);
    wr.font = { bold: true, color: { argb: 'FFAD6800' } };
  }
  ws.addRow([]);

  const cols = summary.groupByWarehouse
    ? ['Kho', 'Mã hàng', 'Tên hàng', 'ĐVT', 'SL đầu kỳ', 'GT đầu kỳ', 'SL nhập', 'GT nhập', 'SL xuất', 'GT xuất', 'SL cuối kỳ', 'GT cuối kỳ']
    : ['Mã hàng', 'Tên hàng', 'ĐVT', 'SL đầu kỳ', 'GT đầu kỳ', 'SL nhập', 'GT nhập', 'SL xuất', 'GT xuất', 'SL cuối kỳ', 'GT cuối kỳ'];
  const header = ws.addRow(cols);
  header.font = { bold: true };
  header.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF0F2F5' } };
    c.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
  });

  for (const r of summary.rows) {
    const arr = summary.groupByWarehouse
      ? [r.warehouseCode, r.itemCode, r.itemName, r.baseUnitCode, r.openingQty, r.openingValue, r.inQty, r.inValue, r.outQty, r.outValue, r.closingQty, r.closingValue]
      : [r.itemCode, r.itemName, r.baseUnitCode, r.openingQty, r.openingValue, r.inQty, r.inValue, r.outQty, r.outValue, r.closingQty, r.closingValue];
    ws.addRow(arr);
  }

  const t = summary.totals;
  const totalArr = summary.groupByWarehouse
    ? ['', '', 'Tổng cộng', '', t.openingQty, t.openingValue, t.inQty, t.inValue, t.outQty, t.outValue, t.closingQty, t.closingValue]
    : ['', 'Tổng cộng', '', t.openingQty, t.openingValue, t.inQty, t.inValue, t.outQty, t.outValue, t.closingQty, t.closingValue];
  ws.addRow(totalArr).font = { bold: true };

  const numStart = summary.groupByWarehouse ? 4 : 3;
  ws.columns.forEach((col, i) => {
    if (i < numStart) {
      col.width = i === numStart - 2 ? 32 : i === numStart - 1 ? 10 : 14;
    } else {
      const isQty = (i - numStart) % 2 === 0;
      col.width = isQty ? 14 : 17;
      col.numFmt = isQty ? '#,##0.###' : '#,##0';
    }
  });

  formatWorksheet(ws, { header: header.number, totals: [ws.rowCount], mergeIntro: true });

  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function buildInventorySummaryPdf(summary) {
  const doc = new PDFDocument({
    size: 'A4',
    bufferPages: true,
    layout: 'landscape',
    margin: 28,
    info: { Title: 'Bao cao Nhap Xuat Ton' },
  });
  const done = preparePdf(doc);
  const left = doc.page.margins.left;
  const usableW = doc.page.width - left * 2; // ~786pt

  doc.font('bold').fontSize(10).text(summary.company.name, left, doc.y);
  if (summary.company.address) doc.font('regular').fontSize(8.5).text(`Địa chỉ: ${summary.company.address}`);
  doc.font('bold').fontSize(14).text('BÁO CÁO TỔNG HỢP NHẬP – XUẤT – TỒN KHO', left, doc.y + 4, { width: usableW, align: 'center' });
  doc
    .font('italic')
    .fontSize(9)
    .text(
      `Từ ngày ${fmtDateVn(summary.from)} đến ngày ${fmtDateVn(summary.to)}   |   Kho: ${
        summary.warehouse ? `${summary.warehouse.code} – ${summary.warehouse.name}` : 'Tất cả kho được phân quyền'
      }`,
      left,
      doc.y + 2,
      { width: usableW, align: 'center' },
    );
  if (summary.isProvisionalCost) {
    doc.font('bold').fontSize(9).fillColor('#ad6800').text(`Lưu ý: ${summary.provisionalNote}`, left, doc.y + 3);
    doc.fillColor('#000');
  }

  const columns = [
    ...(summary.groupByWarehouse ? [{ title: 'Kho', key: 'warehouseCode', width: 52 }] : []),
    { title: 'Mã hàng', key: 'itemCode', width: 68 },
    { title: 'Tên vật tư hàng hóa', key: 'itemName', width: summary.groupByWarehouse ? 130 : 182 },
    { title: 'ĐVT', key: 'baseUnitCode', width: 40, align: 'center' },
    { title: 'SL đầu', width: 52, align: 'right', render: (r) => fmtNum(r.openingQty) },
    { title: 'GT đầu', width: 72, align: 'right', render: (r) => fmtVnd(r.openingValue) },
    { title: 'SL nhập', width: 52, align: 'right', render: (r) => fmtNum(r.inQty) },
    { title: 'GT nhập', width: 72, align: 'right', render: (r) => fmtVnd(r.inValue) },
    { title: 'SL xuất', width: 52, align: 'right', render: (r) => fmtNum(r.outQty) },
    { title: 'GT xuất', width: 72, align: 'right', render: (r) => fmtVnd(r.outValue) },
    { title: 'SL cuối', width: 52, align: 'right', render: (r) => fmtNum(r.closingQty) },
    { title: 'GT cuối', width: 72, align: 'right', render: (r) => fmtVnd(r.closingValue) },
  ];

  const t = summary.totals;
  const footerRow = [
    ...(summary.groupByWarehouse ? [''] : []),
    '',
    'Tổng cộng',
    '',
    fmtNum(t.openingQty),
    fmtVnd(t.openingValue),
    fmtNum(t.inQty),
    fmtVnd(t.inValue),
    fmtNum(t.outQty),
    fmtVnd(t.outValue),
    fmtNum(t.closingQty),
    fmtVnd(t.closingValue),
  ];

  drawPdfTable(doc, { columns, rows: summary.rows, startY: doc.y + 8, footerRow, caption: 'BÁO CÁO NHẬP - XUẤT - TỒN' });

  numberPdfPages(doc);
  doc.end();
  return done;
}
