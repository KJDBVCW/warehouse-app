import { createRequire } from 'node:module';
import { isCalendarDate } from '../../core/calendarDate.js';
import { badRequest } from '../../core/errors/index.js';
import { taxForms } from '../../../../shared/taxDeclarations.js';

// ExcelJS đã mang theo SAXES trong lockfile. Nạp từ đúng vị trí của ExcelJS.
const require = createRequire(import.meta.url);
const { SaxesParser } = createRequire(require.resolve('exceljs'))('saxes');
const headerPath = 'HSoThueDTu/HSoKhaiThue/TTinChung/TTinTKhaiThue';
const formPath = headerPath + '/TKhaiThue';
const tags = {
  formTitle: formPath + '/tenTKhai',
  reference: formPath + '/moTaBMau',
  version: formPath + '/pbanTKhaiXML',
  periodLabel: formPath + '/KyKKhaiThue/kyKKhai',
  filingType: formPath + '/loaiTKhai',
  amendment: formPath + '/soLan',
  periodType: formPath + '/KyKKhaiThue/kieuKy',
  start: formPath + '/KyKKhaiThue/kyKKhaiTuNgay',
  end: formPath + '/KyKKhaiThue/kyKKhaiDenNgay',
  startMonth: formPath + '/KyKKhaiThue/kyKKhaiTuThang',
  endMonth: formPath + '/KyKKhaiThue/kyKKhaiDenThang',
  taxpayerCode: headerPath + '/NNT/mst',
};
const acceptedPaths = new Set(Object.values(tags));
const acceptedNamespaces = new Set([
  'kekhaithue.gdt.gov/TKhaiThue', 'kekhaithue.gdt.gov.vn/TKhaiThue', 'http://kekhaithue.gdt.gov.vn',
]);

function readHeader(bytes) {
  const values = new Map();
  const stack = [];
  const parser = new SaxesParser({ xmlns: true });
  let hasMainForm = false;
  let rootNamespace;
  let current;
  parser.on('doctype', () => { throw new Error('DTD'); });
  parser.on('opentag', (tag) => {
    if (!stack.length) {
      rootNamespace = tag.uri;
      if (tag.local !== 'HSoThueDTu' || !acceptedNamespaces.has(rootNamespace)) {
        throw new Error('root');
      }
    }
    if (stack.length >= 64 || current) throw new Error('depth or nested metadata');
    stack.push(tag.uri === rootNamespace ? tag.local : '');
    const path = stack.join('/');
    if (path === formPath) {
      if (hasMainForm) throw new Error('duplicate form');
      hasMainForm = true;
    }
    if (acceptedPaths.has(path)) {
      if (values.has(path)) throw new Error('duplicate metadata');
      current = { path, value: '' };
    }
  });
  parser.on('text', (text) => {
    if (!current) return;
    current.value += text;
    if (current.value.length > 1000) throw new Error('metadata length');
  });
  parser.on('cdata', () => { if (current) throw new Error('CDATA metadata'); });
  parser.on('closetag', () => {
    if (current) values.set(current.path, current.value.trim());
    current = null;
    stack.pop();
  });
  try {
    parser.write(new TextDecoder('utf-8', { fatal: true }).decode(bytes)).close();
    if (!hasMainForm) throw new Error('missing form');
  } catch {
    throw badRequest('Tệp XML UTF-8 không có cấu trúc hồ sơ khai thuế được hỗ trợ.');
  }
  return Object.fromEntries(Object.entries(tags).map(([name, path]) => [name, values.get(path) ?? '']));
}

function toDate(value) {
  const vietnamese = value.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  return vietnamese ? `${vietnamese[3]}-${vietnamese[2]}-${vietnamese[1]}` : value;
}

function monthBoundary(value, end) {
  const match = value.match(/^(0[1-9]|1[0-2])\/(\d{4})$/);
  if (!match) return '';
  const [, month, year] = match;
  const day = end ? new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate() : 1;
  return `${year}-${month}-${String(day).padStart(2, '0')}`;
}

export function readTaxDeclaration(bytes, expectedForm, expectedPeriod) {
  const header = readHeader(bytes);
  const formText = `${header.formTitle} ${header.reference}`;
  const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const codes = Object.keys(taxForms).filter((code) => new RegExp(`(?:^|[^A-Z0-9/-])${escape(code)}(?![A-Z0-9/-])`, 'i').test(formText));
  if (codes.length !== 1 || codes[0] !== expectedForm) {
    throw badRequest('Mã mẫu trong XML không khớp hoặc không xác định được. Kiểm tra lại tệp kết xuất.');
  }
  const periodType = { M: 'month', Q: 'quarter', Y: 'year' }[header.periodType];
  if (periodType !== expectedPeriod || !taxForms[expectedForm].periods.includes(periodType)) {
    throw badRequest('Loại kỳ trong XML không khớp mẫu hoặc nhóm kỳ đã chọn.');
  }
  const start = header.start ? toDate(header.start) : monthBoundary(header.startMonth, false);
  const end = header.end ? toDate(header.end) : monthBoundary(header.endMonth, true);
  if (!isCalendarDate(start) || !isCalendarDate(end) || end < start) {
    throw badRequest('Không đọc được khoảng kỳ kê khai hợp lệ trong XML.');
  }
  const year = Number(periodType === 'year' && /^\d{4}$/.test(header.periodLabel) ? header.periodLabel : start.slice(0, 4));
  const month = Number(start.slice(5, 7));
  const periodNumber = periodType === 'month' ? month : periodType === 'quarter' ? Math.ceil(month / 3) : null;
  const taxpayerCode = header.taxpayerCode.replace(/-(?=\d{3}$)/, '');
  if (!/^\d{10}(?:\d{3})?$/.test(taxpayerCode)) throw badRequest('Mã số thuế trong XML không hợp lệ.');
  const amendment = /^\d{1,3}$/.test(header.amendment) ? Number(header.amendment) : -1;
  if (!(header.filingType === 'C' && amendment === 0) && !(header.filingType === 'B' && amendment > 0)) {
    throw badRequest('Loại tờ khai hoặc số lần bổ sung trong XML không hợp lệ.');
  }
  const reference = formText.match(/\b\d{1,3}\/20\d{2}\/TT-BTC\b/i)?.[0].toUpperCase() ?? null;
  if (reference === '89/2026/TT-BTC' && end < '2026-07-01') {
    throw badRequest('Đối chiếu lại mẫu chuyển tiếp. Kỳ này kết thúc trước ngày 01/07/2026.');
  }
  return { start, end, year, periodNumber, taxpayerCode, amendment, reference, xmlVersion: header.version || null };
}
