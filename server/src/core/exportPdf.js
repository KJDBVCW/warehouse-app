import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const font = (suffix = '') => require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans' + suffix + '.ttf');

export function preparePdf(doc) {
  doc.registerFont('regular', font());
  doc.registerFont('bold', font('-Bold'));
  doc.registerFont('italic', font('-Oblique'));
  const chunks = [];
  return new Promise((resolve, reject) => {
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
}

export function numberPdfPages(doc) {
  const { start, count } = doc.bufferedPageRange();
  for (let index = start; index < start + count; index++) {
    doc.switchToPage(index);
    const { width, height, margins } = doc.page;
    const label = `Trang ${index - start + 1} / ${count}`;
    doc.font('regular').fontSize(8).fillColor('#526071')
      .text(label, width - margins.right - doc.widthOfString(label), height - margins.bottom + 8, { lineBreak: false });
  }
}

export function drawPdfTable(doc, {
  columns, rows, startY = doc.y, footerRow, caption, group, tailSpace = 0, fontSize = 8, minRowHeight = 18,
}) {
  const { margins, width, height } = doc.page;
  const availableWidth = width - margins.left - margins.right;
  const tableWidth = columns.reduce((sum, col) => sum + col.width, 0);
  const cols = columns.map((col) => ({ ...col, width: col.width * availableWidth / tableWidth }));
  const bottom = height - margins.bottom - 6;
  const xs = [margins.left];
  for (const col of cols) xs.push(xs.at(-1) + col.width);
  const colWidth = (first, span = 1) => xs[first + span] - xs[first];
  let y = startY;

  function sizeFor(text, index, face) {
    if (cols[index].align !== 'right' || !/^[+-]?\d[\d.,\s]*$/.test(text)) return fontSize;
    const measured = doc.font(face).fontSize(fontSize).widthOfString(text);
    return Math.max(6, Math.min(fontSize, fontSize * (cols[index].width - 8) / measured));
  }

  function cell(text, first, span, top, h, { header = false, total = false } = {}) {
    const w = colWidth(first, span);
    const x = xs[first];
    if (header || total) doc.rect(x, top, w, h).fill(header ? '#edf2f7' : '#f6f8fb');
    doc.lineWidth(0.45).strokeColor('#8a96a4').rect(x, top, w, h).stroke();
    const face = header || total ? 'bold' : 'regular';
    doc.font(face).fontSize(header ? fontSize : sizeFor(text, first, face)).fillColor('#1d2733');
    const options = { width: w - 7, align: header ? 'center' : cols[first].align ?? 'left' };
    const offset = header ? (h - doc.heightOfString(text, options)) / 2 : 4;
    doc.text(text, x + 3.5, top + offset, options);
  }

  doc.font('bold').fontSize(fontSize);
  const groupH = group ? Math.max(17, doc.heightOfString(group.title, { width: colWidth(group.start, group.span) - 7 }) + 7) : 0;
  const labelH = Math.max(20, ...cols.map((col, index) => {
    const h = doc.heightOfString(col.title, { width: col.width - 7 }) + 8;
    return group && (index < group.start || index >= group.start + group.span) ? h - groupH : h;
  }));
  const headerHeight = groupH + labelH;

  function tableHeader() {
    if (group) cell(group.title, group.start, group.span, y, groupH, { header: true });
    cols.forEach((col, index) => {
      const child = group && index >= group.start && index < group.start + group.span;
      cell(col.title, index, 1, y + (child ? groupH : 0), child ? labelH : headerHeight, { header: true });
    });
    y += headerHeight;
  }

  function nextPage() {
    doc.addPage();
    if (caption) doc.font('bold').fontSize(10).fillColor('#1d2733').text(caption, margins.left, margins.top, { width: availableWidth });
    y = caption ? doc.y + 8 : margins.top;
    tableHeader();
  }

  if (y + headerHeight + minRowHeight > bottom) nextPage();
  else tableHeader();

  function drawRow(source, total = false, reserve = 0) {
    let values = source.map((value) => String(value ?? ''));
    do {
      const face = total ? 'bold' : 'regular';
      const measuredHeight = (text, i) => doc.font(face).fontSize(sizeFor(text, i, face))
        .heightOfString(text, { width: cols[i].width - 7 });
      const h = Math.max(minRowHeight, ...values.map((text, i) => measuredHeight(text, i) + 8));
      if (y + h + reserve > bottom && (y > margins.top + headerHeight + 40 || y + minRowHeight > bottom)) nextPage();
      const free = Math.max(minRowHeight, bottom - y);
      let parts = values;
      if (h > free) {
        const split = values.map((text, i) => {
          let low = 0;
          let high = text.length;
          while (low < high) {
            const mid = Math.ceil((low + high) / 2);
            if (measuredHeight(text.slice(0, mid), i) + 8 <= free) low = mid;
            else high = mid - 1;
          }
          return low;
        });
        parts = values.map((text, i) => text.slice(0, split[i]));
        values = values.map((text, i) => text.slice(split[i]));
      } else {
        values = [];
      }
      const height = Math.min(h, free);
      parts.forEach((text, i) => cell(text, i, 1, y, height, { total }));
      y += height;
      if (values.some(Boolean)) nextPage();
    } while (values.some(Boolean));
  }

  for (const [index, row] of rows.entries()) {
    drawRow(cols.map((col) => col.render ? col.render(row) : row[col.key]), false,
      footerRow && index === rows.length - 1 ? tailSpace + 24 : 0);
  }
  if (footerRow) drawRow(footerRow, true, tailSpace);
  doc.x = margins.left;
  doc.y = y;
  return y;
}
