import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';
import ExcelJS from 'exceljs';

const require = createRequire(import.meta.url);
const FONT_REG = require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf');
const FONT_BOLD = require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf');
const FONT_OBLIQUE = require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans-Oblique.ttf');

function fmtDateVn(iso) {
  if (!iso) return '';
  const parts = String(iso).slice(0, 10).split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : iso;
}

function collectPdf(doc) {
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  return new Promise((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
}

/**
 * A5: Xuất PDF danh sách phục vụ kiểm kê (sắp theo đường đi khu → kệ → tầng → ngăn).
 */
export async function buildStocktakeSheetPdf(data) {
  const doc = new PDFDocument({
    size: 'A4',
    layout: 'landscape',
    margin: 28,
    info: { Title: `Danh sách kiểm kê - ${data.header.scopeLabel}` },
  });
  doc.registerFont('regular', FONT_REG);
  doc.registerFont('bold', FONT_BOLD);
  doc.registerFont('italic', FONT_OBLIQUE);
  const done = collectPdf(doc);

  const left = doc.page.margins.left;
  const usableW = doc.page.width - left * 2; // ~786pt

  // Đầu trang
  const topY = doc.y;
  doc.font('bold').fontSize(9.5).text(data.company.name, left, topY, { width: 420 });
  if (data.company.address) {
    doc.font('regular').fontSize(8).text(`Địa chỉ: ${data.company.address}`, left, doc.y + 1, { width: 420 });
  }

  doc.font('bold').fontSize(13).text('DANH SÁCH KIỂM KÊ HÀNG HÓA (THEO ĐƯỜNG ĐI)', left, topY + 22, { width: usableW, align: 'center' });
  doc.font('regular').fontSize(8.5).text(
    `Phạm vi: ${data.header.scopeLabel}   |   Ngày: ${fmtDateVn(data.header.postingDate)}   |   Chế độ: ${data.header.bookQtyNotice}`,
    left,
    doc.y + 3,
    { width: usableW, align: 'center' },
  );

  // Cấu hình cột (tổng = 786pt)
  const incBook = data.header.includeBookQty;
  const locationWidth = data.header.countingGroup ? 144 : 96;
  const cols = [
    { key: 'stt', title: 'STT', width: 28, align: 'center' },
    { key: 'binCode', title: data.header.countingGroup ? 'Vị trí kiểm đếm' : 'Mã ô', width: locationWidth },
    { key: 'itemCode', title: 'Mã hàng', width: 88 },
    { key: 'itemName', title: 'Tên vật tư hàng hóa', width: (incBook ? 270 : 324) - locationWidth },
    { key: 'lotNo', title: 'Số lô', width: 78 },
    { key: 'expDate', title: 'HSD', width: 60, align: 'center' },
    { key: 'unitCode', title: 'ĐVT', width: 42, align: 'center' },
    ...(incBook ? [{ key: 'bookQty', title: 'SL sổ sách', width: 58, align: 'right' }] : []),
    { key: 'countedQty', title: 'SL đếm\n(Ghi tay)', width: 64, align: 'right' },
    { key: 'note', title: 'Ghi chú', width: incBook ? 98 : 102 },
  ];

  if (data.header.countingGroup) {
    doc.font('regular').fontSize(8.5).text(`Nhóm đếm: ${data.header.countingGroup}   |   Kho làm việc: ${data.header.workplace}`,
      left, doc.y + 4, { width: usableW });
  }
  let y = Math.max(doc.y + 12, topY + 60);
  const pageBottom = doc.page.height - doc.page.margins.bottom - 20;

  const drawHeader = () => {
    const h = 24;
    let x = left;
    cols.forEach((c) => {
      doc.save().fillColor('#f0f2f5').rect(x, y, c.width, h).fill().restore();
      doc.strokeColor('#555').lineWidth(0.5).rect(x, y, c.width, h).stroke();
      doc.fillColor('#000').font('bold').fontSize(7.5).text(c.title, x + 2, y + 4, { width: c.width - 4, align: 'center' });
      x += c.width;
    });
    y += h;
  };

  drawHeader();

  for (const r of data.rows) {
    const rowH = 22;
    if (y + rowH > pageBottom) {
      doc.addPage();
      y = doc.page.margins.top;
      drawHeader();
    }
    let x = left;
    cols.forEach((c) => {
      doc.strokeColor('#777').lineWidth(0.4).rect(x, y, c.width, rowH).stroke();
      let val = '';
      if (c.key === 'expDate') val = fmtDateVn(r.expDate);
      else if (c.key === 'countedQty') val = '';
      else if (c.key === 'bookQty') val = r.bookQty !== undefined ? String(r.bookQty) : '';
      else val = String(r[c.key] ?? '');
      doc.fillColor('#000').font('regular').fontSize(7.5).text(val, x + 3, y + 5, {
        width: c.width - 6,
        height: rowH - 6,
        align: c.align ?? 'left',
        ellipsis: true,
      });
      x += c.width;
    });
    y += rowH;
  }

  // Khối chữ ký cuối trang
  if (y + 78 > doc.page.height - doc.page.margins.bottom) {
    doc.addPage();
    y = doc.page.margins.top;
  }
  const sigY = y + 14;
  doc.font('italic').fontSize(8.5).text(`Ngày kiểm kê: ...../...../..........`, left, sigY, { width: usableW, align: 'right' });
  const sigW = usableW / 3;
  ['Người đếm', 'Người kiểm tra', 'Thủ kho'].forEach((title, idx) => {
    const sx = left + idx * sigW;
    doc.font('bold').fontSize(8.5).text(title, sx, sigY + 16, { width: sigW, align: 'center' });
    doc.font('italic').fontSize(7.5).text('(Ký, họ tên)', sx, sigY + 30, { width: sigW, align: 'center' });
  });

  doc.end();
  return done;
}

/**
 * A5: Xuất Excel danh sách kiểm kê.
 * Sheet 'Dữ liệu' dùng đúng tiêu đề cột của mẫu `stocktake-counts` để nhập ngược lại được ngay!
 */
export async function buildStocktakeSheetExcel(data) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Dữ liệu');
  const incBook = data.header.includeBookQty;

  const columns = [
    { header: 'STT', key: 'stt', width: 6 },
    { header: 'Mã ô*', key: 'binCode', width: 18 },
    { header: 'Mã hàng*', key: 'itemCode', width: 16 },
    { header: 'Tên hàng', key: 'itemName', width: 32 },
    { header: 'Số lô', key: 'lotNo', width: 16 },
    { header: 'HSD', key: 'expDate', width: 13 },
    { header: 'ĐVT', key: 'unitCode', width: 8 },
    ...(incBook ? [{ header: 'SL sổ sách', key: 'bookQty', width: 13 }] : []),
    { header: 'Số lượng thực tế*', key: 'countedQty', width: 18 },
    { header: 'Nguyên nhân', key: 'reason', width: 22 },
    { header: 'Hướng xử lý', key: 'resolution', width: 22 },
    { header: 'Ghi chú', key: 'note', width: 20 },
  ];
  ws.columns = columns;
  ws.getRow(1).font = { bold: true };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F4FF' } };

  for (const r of data.rows) {
    ws.addRow({
      stt: r.stt,
      binCode: r.binCode,
      itemCode: r.itemCode,
      itemName: r.itemName,
      lotNo: r.lotNo,
      expDate: r.expDate,
      unitCode: r.unitCode,
      ...(incBook ? { bookQty: r.bookQty } : {}),
      countedQty: '',
      reason: '',
      resolution: '',
      note: '',
    });
  }

  // Sheet thông tin đầu trang & chữ ký
  const info = wb.addWorksheet('Thông tin kiểm kê');
  info.columns = [
    { width: 26 },
    { width: 50 },
  ];
  info.addRow(['Đơn vị', data.company.name]);
  info.addRow(['Phạm vi kiểm kê', data.header.scopeLabel]);
  if (data.header.docNo) info.addRow(['Số phiếu kiểm kê', data.header.docNo]);
  info.addRow(['Ngày chốt / ngày in', fmtDateVn(data.header.postingDate)]);
  info.addRow(['Chế độ in', data.header.bookQtyNotice]);
  info.addRow(['Người in', data.printedBy]);
  info.addRow(['Hướng dẫn', 'Điền cột "Số lượng thực tế*" trên sheet "Dữ liệu" rồi nhập ngược vào phiếu kiểm kê bằng chức năng Nhập Excel số đếm.']);
  info.addRow([]);
  info.addRow(['Người đếm (Ký, họ tên)', 'Người kiểm tra (Ký, họ tên)']);

  return Buffer.from(await wb.xlsx.writeBuffer());
}
