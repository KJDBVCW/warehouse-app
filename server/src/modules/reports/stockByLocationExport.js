import { createRequire } from 'node:module';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { fitPdfCellContent, rebalancePdfColumnsForNumbers } from '../../core/exportPdf.js';
import { excelDate, formatWorksheet } from '../../core/exportWorkbook.js';

const require = createRequire(import.meta.url);
const FONT_REG = require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf');
const FONT_BOLD = require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf');
const FONT_OBLIQUE = require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans-Oblique.ttf');

function fmtDateVn(iso) {
  if (!iso) return '';
  const parts = String(iso).slice(0, 10).split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : iso;
}

function fmtDateTimeVn(dateObj = new Date()) {
  const vn = new Date(dateObj.getTime() + 7 * 3600 * 1000);
  const dd = String(vn.getUTCDate()).padStart(2, '0');
  const mm = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = vn.getUTCFullYear();
  const hh = String(vn.getUTCHours()).padStart(2, '0');
  const mi = String(vn.getUTCMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${mi}`;
}

function fmtNum(v, maxFrac = 3) {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(v);
  if (!Number.isFinite(n)) return '';
  return n.toLocaleString('vi-VN', { maximumFractionDigits: maxFrac });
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
 * GĐ6D Phần 3.6: Xuất Excel báo cáo "Tồn theo vị trí".
 * - Dòng đầu ghi đơn vị, tiêu đề, ngày chốt và bộ lọc.
 * - Giữ đúng nhóm (Kho → Khu / "Chưa xếp vào ô lưu trữ") và dòng cộng theo từng ĐVT (không cộng lẫn ĐVT).
 * - Số lượng ghi bằng kiểu Number thật (`numFmt = '#,##0.###'`), không phải chữ.
 */
export async function buildStockByLocationExcel(report) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Warehouse App';
  const ws = wb.addWorksheet('Tồn theo vị trí');

  ws.columns = [
    { key: 'wh', width: 14 },
    { key: 'zone', width: 22 },
    { key: 'rack', width: 12 },
    { key: 'bin', width: 16 },
    { key: 'itemCode', width: 16 },
    { key: 'itemName', width: 30 },
    { key: 'unit', width: 10 },
    { key: 'lot', width: 16 },
    { key: 'exp', width: 13 },
    { key: 'qty', width: 14 },
    { key: 'packs', width: 22 },
    { key: 'pog', width: 14 },
    { key: 'lastIn', width: 16 },
  ];

  // Đầu trang: thông tin công ty, tiêu đề, ngày chốt & bộ lọc
  ws.addRow([report.company.name]);
  ws.getRow(1).font = { bold: true, size: 11 };
  ws.mergeCells('A1:M1');

  ws.addRow(['BÁO CÁO TỒN KHO THEO VỊ TRÍ']);
  ws.getRow(2).font = { bold: true, size: 14 };
  ws.getRow(2).alignment = { horizontal: 'center' };
  ws.mergeCells('A2:M2');

  ws.addRow([`Ngày chốt: ${fmtDateVn(report.asOfDate)}   |   Bộ lọc: ${report.filterSummary}`]);
  ws.getRow(3).font = { italic: true, size: 10 };
  ws.mergeCells('A3:M3');

  ws.addRow([]);

  const hdr = ws.addRow([
    'Kho',
    'Khu',
    'Kệ',
    'Ô',
    'Mã hàng',
    'Tên hàng',
    'ĐVT',
    'Lô',
    'Hạn dùng',
    'Số lượng',
    'Số kiện (chẵn + lẻ)',
    'Đúng POG',
    'Ngày nhập gần nhất',
  ]);
  hdr.font = { bold: true };
  hdr.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  hdr.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9ECEF' } };
    c.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
  });

  const styleBorder = (row, bgArgb = null, bold = false) => {
    if (bold) row.font = { bold: true };
    row.eachCell({ includeEmpty: true }, (c, colIdx) => {
      if (colIdx > 13) return;
      if (bgArgb) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgArgb } };
      c.border = { top: { style: 'thin', color: { argb: 'FFD9D9D9' } }, left: { style: 'thin', color: { argb: 'FFD9D9D9' } }, bottom: { style: 'thin', color: { argb: 'FFD9D9D9' } }, right: { style: 'thin', color: { argb: 'FFD9D9D9' } } };
    });
  };

  for (const wh of report.warehouses) {
    const whRow = ws.addRow([`KHO ${wh.warehouseCode} – ${wh.warehouseName}`]);
    ws.mergeCells(whRow.number, 1, whRow.number, 13);
    styleBorder(whRow, 'FFE6F4FF', true);

    for (const grp of wh.groups) {
      const grpRow = ws.addRow(['', grp.label]);
      ws.mergeCells(grpRow.number, 2, grpRow.number, 13);
      styleBorder(grpRow, grp.isUnassignedStorage ? 'FFFFF7E6' : 'FFF5F5F5', true);

      for (const r of grp.rows) {
        const dataRow = ws.addRow({
          wh: r.warehouseCode,
          zone: r.isUnassignedStorage ? 'Chưa xếp vào ô lưu trữ' : `${r.zoneCode} – ${r.zoneName}`,
          rack: r.rackCode || (r.isUnassignedStorage ? '—' : 'Ô sàn'),
          bin: r.binCode,
          itemCode: r.itemCode,
          itemName: r.itemName,
          unit: r.baseUnitCode,
          lot: r.lotNo || '',
          exp: excelDate(r.expDate ?? ''),
          qty: Number(r.qty),
          packs: r.packDisplay,
          pog: r.pogLabel,
          lastIn: excelDate(r.lastInDate ?? ''),
        });
        dataRow.getCell('qty').numFmt = '#,##0.###';
        dataRow.getCell('qty').alignment = { horizontal: 'right' };
        styleBorder(dataRow);
      }

      // Dòng cộng theo từng ĐVT của khu / nhóm chưa xếp
      for (const sub of grp.subtotalsByUnit) {
        const subRow = ws.addRow({
          wh: '',
          zone: `Cộng ${grp.label} (${sub.unitCode})`,
          rack: '',
          bin: '',
          itemCode: '',
          itemName: '',
          unit: sub.unitCode,
          lot: '',
          exp: '',
          qty: Number(sub.qty),
          packs: `${sub.rowCount} dòng`,
          pog: '',
          lastIn: '',
        });
        subRow.getCell('qty').numFmt = '#,##0.###';
        subRow.getCell('qty').alignment = { horizontal: 'right' };
        styleBorder(subRow, 'FFFAFAFA', true);
      }
    }

    // Dòng cộng theo từng ĐVT của kho
    for (const sub of wh.subtotalsByUnit) {
      const whSubRow = ws.addRow({
        wh: wh.warehouseCode,
        zone: `Cộng kho ${wh.warehouseCode} (${sub.unitCode})`,
        rack: '',
        bin: '',
        itemCode: '',
        itemName: '',
        unit: sub.unitCode,
        lot: '',
        exp: '',
        qty: Number(sub.qty),
        packs: `${sub.rowCount} dòng`,
        pog: '',
        lastIn: '',
      });
      whSubRow.getCell('qty').numFmt = '#,##0.###';
      whSubRow.getCell('qty').alignment = { horizontal: 'right' };
      styleBorder(whSubRow, 'FFE6F4FF', true);
    }

    // Dòng đối chiếu cuối kho với báo cáo Nhập – Xuất – Tồn cùng ngày
    for (const rec of wh.reconciliation.byUnit) {
      const recRow = ws.addRow({
        wh: wh.warehouseCode,
        zone: `Đối chiếu kho ${wh.warehouseCode} (${rec.unitCode})`,
        rack: '',
        bin: '',
        itemCode: 'Tổng các ô',
        itemName: `NXT cùng ngày: ${fmtNum(rec.byNxtQty)} ${rec.unitCode}`,
        unit: rec.unitCode,
        lot: '',
        exp: '',
        qty: Number(rec.byLocationQty),
        packs: rec.isMatched ? 'Khớp (chênh 0)' : `LỆCH ${fmtNum(rec.diffQty)}`,
        pog: rec.isMatched ? 'Khớp' : 'LỆCH',
        lastIn: '',
      });
      recRow.getCell('qty').numFmt = '#,##0.###';
      recRow.getCell('qty').alignment = { horizontal: 'right' };
      styleBorder(recRow, rec.isMatched ? 'FFF6FFED' : 'FFFFF1F0', true);
    }
  }

  // Tổng cộng toàn báo cáo theo từng ĐVT
  for (const gt of report.grandTotalsByUnit) {
    const gtRow = ws.addRow({
      wh: 'TỔNG CỘNG',
      zone: `ĐVT: ${gt.unitCode}`,
      rack: '',
      bin: '',
      itemCode: '',
      itemName: '',
      unit: gt.unitCode,
      lot: '',
      exp: '',
      qty: Number(gt.qty),
      packs: `${gt.rowCount} dòng`,
      pog: '',
      lastIn: '',
    });
    gtRow.getCell('qty').numFmt = '#,##0.###';
    gtRow.getCell('qty').alignment = { horizontal: 'right' };
    styleBorder(gtRow, 'FFD9ECEF', true);
  }

  // Bảng riêng: Hàng đi đường (đang chuyển kho)
  if (report.inTransit?.rows?.length > 0) {
    ws.addRow([]);
    const tTitle = ws.addRow(['HÀNG ĐI ĐƯỜNG (ĐANG CHUYỂN KHO – KHÔNG THUỘC Ô NÀO)']);
    ws.mergeCells(tTitle.number, 1, tTitle.number, 13);
    styleBorder(tTitle, 'FFFFF7E6', true);

    const tHdr = ws.addRow([
      'Từ kho',
      'Sang kho',
      'Số phiếu CK',
      'Ngày xuất đi',
      'Mã hàng',
      'Tên hàng',
      'ĐVT',
      'Lô',
      'Hạn dùng',
      'Số lượng',
      'Số kiện (chẵn + lẻ)',
      '',
      '',
    ]);
    styleBorder(tHdr, 'FFD9ECEF', true);

    for (const tr of report.inTransit.rows) {
      const trRow = ws.addRow({
        wh: `${tr.fromWarehouseCode}`,
        zone: `${tr.toWarehouseCode} – ${tr.toWarehouseName}`,
        rack: tr.transferDocNo,
        bin: excelDate(tr.shipDate ?? ''),
        itemCode: tr.itemCode,
        itemName: tr.itemName,
        unit: tr.baseUnitCode,
        lot: tr.lotNo || '',
        exp: excelDate(tr.expDate ?? ''),
        qty: Number(tr.qty),
        packs: tr.packDisplay,
        pog: '',
        lastIn: '',
      });
      trRow.getCell('qty').numFmt = '#,##0.###';
      trRow.getCell('qty').alignment = { horizontal: 'right' };
      styleBorder(trRow);
    }

    for (const tSub of report.inTransit.totalsByUnit) {
      const tsRow = ws.addRow({
        wh: 'Cộng đi đường',
        zone: `ĐVT: ${tSub.unitCode}`,
        rack: '',
        bin: '',
        itemCode: '',
        itemName: '',
        unit: tSub.unitCode,
        lot: '',
        exp: '',
        qty: Number(tSub.qty),
        packs: `${tSub.rowCount} dòng`,
        pog: '',
        lastIn: '',
      });
      tsRow.getCell('qty').numFmt = '#,##0.###';
      tsRow.getCell('qty').alignment = { horizontal: 'right' };
      styleBorder(tsRow, 'FFFFF7E6', true);
    }
  }

  formatWorksheet(ws, { header: hdr.number });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/**
 * GĐ6D Phần 3.6: Xuất PDF A4 ngang (font DejaVu) cho báo cáo "Tồn theo vị trí".
 * - Đầu trang ghi tên công ty, bộ lọc, ngày chốt.
 * - Cuối mỗi trang ghi người in, thời điểm in và số trang `Trang i / N`.
 */
export async function buildStockByLocationPdf(report, actor) {
  const doc = new PDFDocument({
    size: 'A4',
    layout: 'landscape',
    margin: 24,
    bufferPages: true,
    info: { Title: `Báo cáo tồn theo vị trí - ${report.asOfDate}` },
  });
  doc.registerFont('regular', FONT_REG);
  doc.registerFont('bold', FONT_BOLD);
  doc.registerFont('italic', FONT_OBLIQUE);
  const done = collectPdf(doc);

  const left = doc.page.margins.left;
  const usableW = doc.page.width - left * 2; // ~794pt
  const pageBottom = doc.page.height - doc.page.margins.bottom - 24;
  const printedAt = new Date();

  const drawPageHeader = () => {
    const topY = doc.page.margins.top;
    doc.fillColor('#000').font('bold').fontSize(9).text(report.company.name, left, topY, { width: usableW });
    if (report.company.address) {
      doc.font('regular').fontSize(7.5).text(`Địa chỉ: ${report.company.address}`, left, doc.y + 1, { width: usableW });
    }
    doc.font('bold').fontSize(12.5).text('BÁO CÁO TỒN KHO THEO VỊ TRÍ', left, doc.y + 4, { width: usableW, align: 'center' });
    doc.font('regular').fontSize(8).text(
      `Ngày chốt: ${fmtDateVn(report.asOfDate)}   |   Bộ lọc: ${report.filterSummary}`,
      left,
      doc.y + 2,
      { width: usableW, align: 'center' },
    );
    return doc.y + 8;
  };

  // 13 cột (tổng = 794pt)
  const cols = [
    { key: 'wh', title: 'Kho', width: 46 },
    { key: 'zone', title: 'Khu', width: 66 },
    { key: 'rack', title: 'Kệ', width: 42 },
    { key: 'bin', title: 'Ô', width: 64 },
    { key: 'itemCode', title: 'Mã hàng', width: 64 },
    { key: 'itemName', title: 'Tên hàng', width: 118 },
    { key: 'unit', title: 'ĐVT', width: 34, align: 'center' },
    { key: 'lot', title: 'Lô', width: 58 },
    { key: 'exp', title: 'Hạn dùng', width: 54, align: 'center' },
    { key: 'qty', title: 'Số lượng', width: 56, align: 'right' },
    { key: 'packs', title: 'Số kiện\n(chẵn + lẻ)', width: 84 },
    { key: 'pog', title: 'Đúng\nPOG', width: 42, align: 'center' },
    { key: 'lastIn', title: 'Ngày nhập\ngần nhất', width: 66, align: 'center' },
  ];
  const nominalWidth = cols.reduce((sum, col) => sum + col.width, 0);
  for (const col of cols) col.width *= usableW / nominalWidth;

  // Tự động nới cột Số lượng (mượn bớt từ các cột chữ rộng) nếu có số lượng lớn
  const qtySamples = [];
  const pushQty = (val, bold = false) => {
    const row = new Array(cols.length).fill('');
    row[9] = fmtNum(val);
    qtySamples.push({ values: row, bold });
  };
  for (const wh of report.warehouses) {
    for (const grp of wh.groups) {
      for (const r of grp.rows) pushQty(r.qty, false);
      for (const sub of grp.subtotalsByUnit) pushQty(sub.qty, true);
    }
    for (const sub of wh.subtotalsByUnit) pushQty(sub.qty, true);
    for (const rec of wh.reconciliation.byUnit) pushQty(rec.byLocationQty, true);
  }
  for (const gt of report.grandTotalsByUnit) pushQty(gt.qty, true);
  for (const tr of report.inTransit?.rows ?? []) pushQty(tr.qty, false);
  for (const tSub of report.inTransit?.totalsByUnit ?? []) pushQty(tSub.qty, true);
  const balancedCols = rebalancePdfColumnsForNumbers(doc, cols, qtySamples, { fontSize: 7, padding: 4 });
  cols.forEach((col, i) => { col.width = balancedCols[i].width; });

  let y = drawPageHeader();

  let activeTitles = null;
  const drawTableHeader = () => {
    doc.font('bold').fontSize(7);
    const h = Math.max(
      24,
      ...cols.map((c, index) => doc.heightOfString(activeTitles ? activeTitles[index] : c.title, { width: c.width - 4 }) + 6),
    );
    let x = left;
    cols.forEach((c, index) => {
      doc.save().fillColor('#e6f4ff').rect(x, y, c.width, h).fill().restore();
      doc.strokeColor('#555').lineWidth(0.5).rect(x, y, c.width, h).stroke();
      doc.fillColor('#000').font('bold').fontSize(7).text(activeTitles ? activeTitles[index] : c.title, x + 2, y + 3, { width: c.width - 4, align: 'center' });
      x += c.width;
    });
    y += h;
  };

  const ensureSpace = (needH, redrawHdr = true) => {
    if (y + needH > pageBottom) {
      doc.addPage();
      y = drawPageHeader();
      if (redrawHdr) drawTableHeader();
    }
  };

  const drawBannerRow = (text, bg = '#f5f5f5', textColor = '#000') => {
    doc.font('bold').fontSize(7.5);
    const h = Math.max(16, doc.heightOfString(String(text ?? ''), { width: usableW - 8 }) + 6);
    ensureSpace(h);
    doc.save().fillColor(bg).rect(left, y, usableW, h).fill().restore();
    doc.strokeColor('#888').lineWidth(0.4).rect(left, y, usableW, h).stroke();
    doc.fillColor(textColor).font('bold').fontSize(7.5).text(String(text ?? ''), left + 4, y + 3, { width: usableW - 8 });
    doc.fillColor('#000');
    y += h;
  };

  const drawCellsRow = (cells, { bold = false, bg = null, textColor = '#000' } = {}) => {
    const fontName = bold ? 'bold' : 'regular';
    const fontSize = 7;
    const resolved = cells.map((txt, i) => fitPdfCellContent(doc, txt, {
      width: cols[i].width,
      font: fontName,
      fontSize,
      isNumeric: cols[i].align === 'right',
      padding: 4,
    }));
    let maxH = 16;
    resolved.forEach((entry, i) => {
      const h = entry.wrapText
        ? doc.font(fontName).fontSize(entry.fontSize).heightOfString(entry.text, { width: cols[i].width - 4 }) + 6
        : doc.font(fontName).fontSize(entry.fontSize).currentLineHeight() + 6;
      if (h > maxH) maxH = h;
    });
    ensureSpace(maxH);
    let x = left;
    resolved.forEach((entry, i) => {
      if (bg) doc.save().fillColor(bg).rect(x, y, cols[i].width, maxH).fill().restore();
      doc.strokeColor('#bbb').lineWidth(0.35).rect(x, y, cols[i].width, maxH).stroke();
      doc.fillColor(textColor).font(fontName).fontSize(entry.fontSize).text(entry.text, x + 2, y + 3, {
        width: cols[i].width - 4,
        align: cols[i].align ?? 'left',
        lineBreak: entry.wrapText,
      });
      x += cols[i].width;
    });
    doc.fillColor('#000');
    y += maxH;
  };

  drawTableHeader();

  for (const wh of report.warehouses) {
    drawBannerRow(`KHO ${wh.warehouseCode} – ${wh.warehouseName}`, '#e6f4ff', '#003a8c');
    for (const grp of wh.groups) {
      drawBannerRow(`  ${grp.label}`, grp.isUnassignedStorage ? '#fff7e6' : '#fafafa', '#262626');
      for (const r of grp.rows) {
        drawCellsRow([
          r.warehouseCode,
          r.isUnassignedStorage ? 'Chưa xếp vào ô lưu trữ' : r.zoneCode,
          r.rackCode || (r.isUnassignedStorage ? '—' : 'Ô sàn'),
          r.binCode,
          r.itemCode,
          r.itemName,
          r.baseUnitCode,
          r.lotNo || '—',
          fmtDateVn(r.expDate),
          fmtNum(r.qty),
          r.packDisplay,
          r.pogLabel,
          fmtDateVn(r.lastInDate),
        ]);
      }
      for (const sub of grp.subtotalsByUnit) {
        drawCellsRow(
          ['', `Cộng ${grp.label}`, '', '', '', '', sub.unitCode, '', '', fmtNum(sub.qty), `${sub.rowCount} dòng`, '', ''],
          { bold: true, bg: '#fafafa' },
        );
      }
    }
    for (const sub of wh.subtotalsByUnit) {
      drawCellsRow(
        [wh.warehouseCode, `Cộng kho ${wh.warehouseCode}`, '', '', '', '', sub.unitCode, '', '', fmtNum(sub.qty), `${sub.rowCount} dòng`, '', ''],
        { bold: true, bg: '#e6f4ff' },
      );
    }
    for (const rec of wh.reconciliation.byUnit) {
      drawCellsRow(
        [
          wh.warehouseCode,
          `Đối chiếu NXT`,
          '',
          '',
          'Tổng các ô',
          `NXT cùng ngày: ${fmtNum(rec.byNxtQty)} ${rec.unitCode}`,
          rec.unitCode,
          '',
          '',
          fmtNum(rec.byLocationQty),
          rec.isMatched ? 'Khớp (chênh 0)' : `LỆCH ${fmtNum(rec.diffQty)}`,
          rec.isMatched ? 'Khớp' : 'LỆCH',
          '',
        ],
        { bold: true, bg: rec.isMatched ? '#f6ffed' : '#fff1f0', textColor: rec.isMatched ? '#237804' : '#cf1322' },
      );
    }
  }

  for (const gt of report.grandTotalsByUnit) {
    drawCellsRow(
      ['TỔNG', `Tổng cộng (${gt.unitCode})`, '', '', '', '', gt.unitCode, '', '', fmtNum(gt.qty), `${gt.rowCount} dòng`, '', ''],
      { bold: true, bg: '#d9ecef' },
    );
  }

  // Bảng Hàng đi đường (nếu có)
  if (report.inTransit?.rows?.length > 0) {
    y += 8;
    ensureSpace(46, false);
    drawBannerRow('HÀNG ĐI ĐƯỜNG (ĐANG CHUYỂN KHO – KHÔNG THUỘC Ô NÀO)', '#fff7e6', '#ad4e00');
    activeTitles = ['Từ kho', 'Sang kho', 'Phiếu CK', 'Ngày đi', 'Mã hàng', 'Tên hàng', 'ĐVT', 'Lô', 'Hạn dùng', 'Số lượng', 'Số kiện', '', ''];
    drawTableHeader();
    for (const tr of report.inTransit.rows) {
      drawCellsRow([
        tr.fromWarehouseCode,
        `${tr.toWarehouseCode} – ${tr.toWarehouseName}`,
        tr.transferDocNo,
        fmtDateVn(tr.shipDate),
        tr.itemCode,
        tr.itemName,
        tr.baseUnitCode,
        tr.lotNo || '—',
        fmtDateVn(tr.expDate),
        fmtNum(tr.qty),
        tr.packDisplay,
        '',
        '',
      ]);
    }
    for (const tSub of report.inTransit.totalsByUnit) {
      drawCellsRow(
        ['Đi đường', `Cộng (${tSub.unitCode})`, '', '', '', '', tSub.unitCode, '', '', fmtNum(tSub.qty), `${tSub.rowCount} dòng`, '', ''],
        { bold: true, bg: '#fff7e6' },
      );
    }
  }

  // Đánh chân trang cho TẤT CẢ các trang: người in, thời điểm in và số trang
  const range = doc.bufferedPageRange();
  const totalPages = range.count;
  const printerName = actor?.fullName || actor?.username || '';
  const printedStr = fmtDateTimeVn(printedAt);
  for (let i = 0; i < totalPages; i++) {
    doc.switchToPage(range.start + i);
    const footY = doc.page.height - doc.page.margins.bottom - 12;
    doc.strokeColor('#d9d9d9').lineWidth(0.5).moveTo(left, footY - 3).lineTo(left + usableW, footY - 3).stroke();
    doc.fillColor('#595959').font('regular').fontSize(7.5).text(
      `Người in: ${printerName}   |   Thời điểm in: ${printedStr}`,
      left,
      footY,
      { width: usableW * 0.7, align: 'left', lineBreak: false },
    );
    doc.text(
      `Trang ${i + 1} / ${totalPages}`,
      left + usableW * 0.7,
      footY,
      { width: usableW * 0.3, align: 'right', lineBreak: false },
    );
  }

  doc.end();
  return done;
}
