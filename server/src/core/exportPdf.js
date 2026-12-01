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

export const PDF_NUMERIC_OVERFLOW = '####';

/** Kiểm tra chuỗi có phải giá trị số hiển thị (số nguyên, thập phân, dấu +/-, phần trăm) hay không. */
export function isNumericDisplayText(value) {
  if (typeof value === 'number') return Number.isFinite(value);
  const text = String(value ?? '').trim();
  return text.length > 0 && /^[+-]?\d[\d.,\s]*%?$/.test(text);
}

/**
 * Chuẩn hóa nội dung ô PDF theo độ rộng cột:
 * - Nếu là số và quá hẹp để hiển thị trên 1 dòng → hiển thị '####' (không xuống dòng vỡ số).
 * - Nếu là nội dung chữ → tự động xuống dòng (wrapText = true).
 */
export function fitPdfCellContent(doc, rawText, {
  width, font = 'regular', fontSize = 8, isNumeric = false, padding = 7, overflowToken = PDF_NUMERIC_OVERFLOW,
}) {
  const text = String(rawText ?? '');
  const innerWidth = Math.max(4, width - padding);
  if (isNumeric && isNumericDisplayText(text)) {
    const trimmed = text.trim();
    const measured = doc.font(font).fontSize(fontSize).widthOfString(trimmed);
    if (measured <= innerWidth) {
      return { text: trimmed, fontSize, wrapText: false, overflowed: false };
    }
    const tokenWidth = doc.font(font).fontSize(fontSize).widthOfString(overflowToken);
    const fittedSize = tokenWidth <= innerWidth
      ? fontSize
      : Math.max(4, fontSize * innerWidth / tokenWidth);
    return { text: overflowToken, fontSize: fittedSize, wrapText: false, overflowed: true };
  }
  return { text, fontSize, wrapText: true, overflowed: false };
}

/**
 * Tự động nới cột số trên PDF bằng cách mượn bớt độ rộng từ các cột chữ rộng (như Tên hàng, Diễn giải)
 * mà vẫn giữ nguyên tổng chiều rộng bảng. Nếu sau khi mượn vẫn không đủ chỗ, fitPdfCellContent sẽ hiển thị ####.
 */
export function rebalancePdfColumnsForNumbers(doc, cols, sampleRows, {
  fontSize = 8, padding = 7, minTextColWidth = 55, maxDonorRatio = 0.45,
} = {}) {
  const result = cols.map((col) => ({ ...col }));
  const numericIndices = result
    .map((col, i) => (col.numeric !== false && (col.numeric === true || col.align === 'right') ? i : -1))
    .filter((i) => i >= 0);
  if (!numericIndices.length || !sampleRows?.length) return result;

  const deficits = new Map();
  let totalDeficit = 0;
  for (const idx of numericIndices) {
    let maxNeed = 0;
    for (const entry of sampleRows) {
      const cells = Array.isArray(entry) ? entry : entry.values;
      const face = !Array.isArray(entry) && entry.bold ? 'bold' : 'regular';
      const text = String(cells?.[idx] ?? '').trim();
      if (!isNumericDisplayText(text)) continue;
      const w = doc.font(face).fontSize(fontSize).widthOfString(text) + padding + 1;
      if (w > maxNeed) maxNeed = w;
    }
    const deficit = Math.max(0, maxNeed - result[idx].width);
    if (deficit > 0) {
      deficits.set(idx, deficit);
      totalDeficit += deficit;
    }
  }
  if (totalDeficit <= 0) return result;

  const numericSet = new Set(numericIndices);
  const donors = [];
  let totalSlack = 0;
  result.forEach((col, i) => {
    if (numericSet.has(i)) return;
    const minW = Math.max(minTextColWidth, col.width * (1 - maxDonorRatio));
    const slack = Math.max(0, col.width - minW);
    if (slack > 1) {
      donors.push({ index: i, slack });
      totalSlack += slack;
    }
  });
  if (totalSlack <= 0) return result;

  const grant = Math.min(totalDeficit, totalSlack);
  for (const [idx, deficit] of deficits.entries()) {
    result[idx].width += grant * (deficit / totalDeficit);
  }
  for (const donor of donors) {
    result[donor.index].width -= grant * (donor.slack / totalSlack);
  }
  return result;
}

export function drawPdfTable(doc, {
  columns, rows, startY = doc.y, footerRow, caption, group, tailSpace = 0, fontSize = 8, minRowHeight = 18,
  autoFitNumbers = true,
}) {
  const { margins, width, height } = doc.page;
  const availableWidth = width - margins.left - margins.right;
  const tableWidth = columns.reduce((sum, col) => sum + col.width, 0);
  const scaledCols = columns.map((col) => ({ ...col, width: col.width * availableWidth / tableWidth }));
  const renderedRows = rows.map((row) => scaledCols.map((col) => (col.render ? col.render(row) : row[col.key])));
  const cols = autoFitNumbers
    ? rebalancePdfColumnsForNumbers(doc, scaledCols, [
      ...renderedRows.map((values) => ({ values, bold: false })),
      ...(footerRow ? [{ values: footerRow, bold: true }] : []),
    ], { fontSize })
    : scaledCols;
  const bottom = height - margins.bottom - 6;
  const xs = [margins.left];
  for (const col of cols) xs.push(xs.at(-1) + col.width);
  const colWidth = (first, span = 1) => xs[first + span] - xs[first];
  let y = startY;

  function isNumericCol(index, text) {
    const col = cols[index];
    if (!col || col.numeric === false) return false;
    if (col.numeric === true) return isNumericDisplayText(text);
    if (col.align === 'right') return isNumericDisplayText(text);
    return col.align === 'center' && /^\d+$/.test(String(text ?? '').trim());
  }

  function cell(text, first, span, top, h, { header = false, total = false, fitted = null } = {}) {
    const w = colWidth(first, span);
    const x = xs[first];
    if (header || total) doc.rect(x, top, w, h).fill(header ? '#edf2f7' : '#f6f8fb');
    doc.lineWidth(0.45).strokeColor('#8a96a4').rect(x, top, w, h).stroke();
    const face = header || total ? 'bold' : 'regular';
    const resolved = header
      ? { text: String(text ?? ''), fontSize, wrapText: true }
      : (fitted ?? fitPdfCellContent(doc, text, {
        width: w, font: face, fontSize, isNumeric: isNumericCol(first, text),
      }));
    doc.font(face).fontSize(resolved.fontSize).fillColor('#1d2733');
    const options = {
      width: w - 7,
      align: header ? 'center' : cols[first].align ?? 'left',
      lineBreak: resolved.wrapText,
    };
    const offset = header ? (h - doc.heightOfString(resolved.text, options)) / 2 : 4;
    doc.text(resolved.text, x + 3.5, top + offset, options);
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
    const face = total ? 'bold' : 'regular';
    let entries = source.map((value, i) => fitPdfCellContent(doc, value, {
      width: cols[i].width, font: face, fontSize, isNumeric: isNumericCol(i, value),
    }));
    do {
      const measuredHeight = (entry, i) => {
        if (!entry.text) return 0;
        if (!entry.wrapText) return doc.font(face).fontSize(entry.fontSize).currentLineHeight();
        return doc.font(face).fontSize(entry.fontSize).heightOfString(entry.text, { width: cols[i].width - 7 });
      };
      const h = Math.max(minRowHeight, ...entries.map((entry, i) => measuredHeight(entry, i) + 8));
      if (y + h + reserve > bottom && (y > margins.top + headerHeight + 40 || y + minRowHeight > bottom)) nextPage();
      const free = Math.max(minRowHeight, bottom - y);
      let parts = entries;
      if (h > free) {
        const split = entries.map((entry, i) => {
          if (!entry.wrapText) return entry.text.length;
          let low = 0;
          let high = entry.text.length;
          while (low < high) {
            const mid = Math.ceil((low + high) / 2);
            if (measuredHeight({ ...entry, text: entry.text.slice(0, mid) }, i) + 8 <= free) low = mid;
            else high = mid - 1;
          }
          return low;
        });
        parts = entries.map((entry, i) => ({ ...entry, text: entry.text.slice(0, split[i]) }));
        entries = entries.map((entry, i) => ({ ...entry, text: entry.text.slice(split[i]) }));
      } else {
        entries = [];
      }
      const height = Math.min(h, free);
      parts.forEach((entry, i) => cell(entry.text, i, 1, y, height, { total, fitted: entry }));
      y += height;
      if (entries.some((entry) => entry.text)) nextPage();
    } while (entries.some((entry) => entry.text));
  }

  for (const [index, values] of renderedRows.entries()) {
    drawRow(values, false,
      footerRow && index === renderedRows.length - 1 ? tailSpace + 24 : 0);
  }
  if (footerRow) drawRow(footerRow, true, tailSpace);
  doc.x = margins.left;
  doc.y = y;
  return y;
}
