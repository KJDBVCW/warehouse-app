import { z } from 'zod';
import { calendarDate } from '../../core/calendarDate.js';
import { ruleViolation } from '../../core/errors/index.js';

const section = (title, fields) => ({ title, fields: fields.map(([key, label]) => ({ key, label })) });
const position = section('Tình hình tài chính', [
  ['cash', 'Tiền và tương đương tiền'], ['receivables', 'Phải thu ngắn hạn'], ['inventory', 'Hàng tồn kho'],
  ['otherCurrent', 'Tài sản ngắn hạn khác'], ['fixedAssets', 'Tài sản cố định (giá trị còn lại)'], ['otherNonCurrent', 'Tài sản dài hạn khác'],
  ['currentLiability', 'Nợ ngắn hạn'], ['nonCurrentLiability', 'Nợ dài hạn'], ['equity', 'Vốn chủ sở hữu (bao gồm kết quả lũy kế)'],
]);
const income = section('Kết quả hoạt động kinh doanh', [
  ['revenue', 'Doanh thu bán hàng'], ['deductions', 'Các khoản giảm trừ doanh thu'], ['costOfSales', 'Giá vốn hàng bán'],
  ['financialIncome', 'Doanh thu hoạt động tài chính'], ['financialExpense', 'Chi phí tài chính'],
  ['sellingExpense', 'Chi phí bán hàng'], ['adminExpense', 'Chi phí quản lý'], ['otherIncome', 'Thu nhập khác'],
  ['otherExpense', 'Chi phí khác'], ['incomeTax', 'Chi phí thuế thu nhập doanh nghiệp'],
]);
const cashflow = section('Lưu chuyển tiền tệ (trực tiếp)', [
  ['operatingIn', 'Thu từ hoạt động kinh doanh'], ['operatingOut', 'Chi cho hoạt động kinh doanh'],
  ['investingIn', 'Thu từ hoạt động đầu tư'], ['investingOut', 'Chi cho hoạt động đầu tư'],
  ['financingIn', 'Thu từ hoạt động tài chính'], ['financingOut', 'Chi cho hoạt động tài chính'],
  ['exchange', 'Ảnh hưởng của thay đổi tỷ giá'],
]);
export const template = { position, income, cashflow };
const signed = z.number().int().min(-1e12).max(1e12);
const unsigned = z.number().int().min(0).max(1e12);
const group = (definition, signedKeys = []) => z.object(Object.fromEntries(
  definition.fields.map(({ key }) => [key, signedKeys.includes(key) ? signed : unsigned]),
)).strict();
const balance = group(position, ['equity']);

export const snapshotSchema = z.object({
  from: calendarDate,
  to: calendarDate,
  sourceReference: z.string().trim().min(3).max(500),
  data: z.object({
    opening: balance, closing: balance, income: group(income, ['incomeTax']), cashflow: group(cashflow, ['exchange']),
  }).strict(),
}).superRefine((value, ctx) => {
  if (value.from > value.to) ctx.addIssue({ code: 'custom', path: ['to'], message: 'Ngày cuối kỳ phải từ ngày đầu kỳ trở đi.' });
});

const row = (label, value, total = false) => ({ label, value, total });

function positionRows(p) {
  const current = p.cash + p.receivables + p.inventory + p.otherCurrent;
  const nonCurrent = p.fixedAssets + p.otherNonCurrent;
  const assets = current + nonCurrent;
  const liabilities = p.currentLiability + p.nonCurrentLiability;
  const funding = liabilities + p.equity;
  return {
    gap: assets - funding,
    rows: [
      row('TÀI SẢN NGẮN HẠN', current, true),
      ...position.fields.slice(0, 4).map(({ key, label }) => row(label, p[key])),
      row('TÀI SẢN DÀI HẠN', nonCurrent, true),
      ...position.fields.slice(4, 6).map(({ key, label }) => row(label, p[key])),
      row('TỔNG TÀI SẢN', assets, true),
      row('NỢ PHẢI TRẢ', liabilities, true),
      ...position.fields.slice(6).map(({ key, label }) => row(label, p[key])),
      row('TỔNG NGUỒN VỐN', funding, true),
    ],
  };
}

export function buildStatements(data) {
  const opening = positionRows(data.opening);
  const closing = positionRows(data.closing);
  const p = data.income;
  const f = data.cashflow;
  const netRevenue = p.revenue - p.deductions;
  const grossProfit = netRevenue - p.costOfSales;
  const operatingProfit = grossProfit + p.financialIncome - p.financialExpense - p.sellingExpense - p.adminExpense;
  const beforeTax = operatingProfit + p.otherIncome - p.otherExpense;
  const operating = f.operatingIn - f.operatingOut;
  const investing = f.investingIn - f.investingOut;
  const financing = f.financingIn - f.financingOut;
  const netCash = operating + investing + financing;
  const endingCash = data.opening.cash + netCash + f.exchange;

  for (const [key, label, gap] of [
    ['opening', 'Tài sản và nguồn vốn đầu kỳ', opening.gap],
    ['closing', 'Tài sản và nguồn vốn cuối kỳ', closing.gap],
    ['cashflow', 'Tiền cuối kỳ giữa lưu chuyển tiền tệ và tình hình tài chính', endingCash - data.closing.cash],
  ]) {
    if (gap !== 0) {
      const message = `${label} đang lệch ${gap.toLocaleString('vi-VN')} đồng.`;
      throw ruleViolation('FINANCIAL_STATEMENT_MISMATCH', message, [{ field: key, message }]);
    }
  }

  return {
    position: closing.rows.map((item, index) => ({ ...item, opening: opening.rows[index].value })),
    income: [
      row('Doanh thu bán hàng', p.revenue), row('Giảm trừ doanh thu', p.deductions), row('Doanh thu thuần', netRevenue, true),
      row('Giá vốn hàng bán', p.costOfSales), row('Lợi nhuận gộp', grossProfit, true),
      ...income.fields.slice(3, 7).map(({ key, label }) => row(label, p[key])),
      row('Lợi nhuận thuần từ hoạt động kinh doanh', operatingProfit, true),
      row('Thu nhập khác', p.otherIncome), row('Chi phí khác', p.otherExpense),
      row('Tổng lợi nhuận trước thuế', beforeTax, true),
      row('Chi phí thuế thu nhập doanh nghiệp', p.incomeTax), row('Lợi nhuận sau thuế', beforeTax - p.incomeTax, true),
    ],
    cashflow: [
      ...cashflow.fields.slice(0, 2).map(({ key, label }) => row(label, f[key])),
      row('Lưu chuyển tiền thuần từ hoạt động kinh doanh', operating, true),
      ...cashflow.fields.slice(2, 4).map(({ key, label }) => row(label, f[key])),
      row('Lưu chuyển tiền thuần từ hoạt động đầu tư', investing, true),
      ...cashflow.fields.slice(4, 6).map(({ key, label }) => row(label, f[key])),
      row('Lưu chuyển tiền thuần từ hoạt động tài chính', financing, true),
      row('Lưu chuyển tiền thuần trong kỳ', netCash, true),
      row('Tiền và tương đương tiền đầu kỳ', data.opening.cash),
      row('Ảnh hưởng của thay đổi tỷ giá', f.exchange),
      row('Tiền và tương đương tiền cuối kỳ', endingCash, true),
    ],
  };
}
