import { z } from 'zod';
import { taxForms } from '../../../../shared/taxDeclarations.js';
import { draftSections, sumDraft, taxDraftHeaders, taxDraftPeriods, TAX_DRAFT_EFFECTIVE } from '../../../../shared/taxDrafts.js';
import { badRequest } from '../../core/errors/index.js';
import { isCalendarDate } from '../../core/calendarDate.js';

export const draftContent = z.object({
  header: z.object(Object.fromEntries(Object.keys(taxDraftHeaders).map((key) => [
    key, z.string().trim().max(key === 'annexes' ? 1500 : 250).optional(),
  ]))).extend({ taxpayerName: z.string().trim().min(1).max(250) }).strict(),
  indicators: z.record(z.string(), z.number()).default({}),
  sourceReference: z.string().trim().max(200).default(''),
  note: z.string().trim().max(500).default(''),
}).strict();

export const draftIdentity = {
  formCode: z.enum(Object.keys(taxForms)),
  periodType: z.enum(['month', 'quarter', 'year']),
  year: z.number().int().min(2026).max(2099),
  periodNumber: z.number().int().min(1).max(12).optional(),
  fiscalStart: z.string().optional(),
  fiscalEnd: z.string().optional(),
  taxpayerCode: z.string().trim().regex(/^\d{10}(?:-?\d{3})?$/).transform((value) => value.replace('-', '')),
  amendment: z.number().int().min(0).max(99),
};

export function draftPeriod(input) {
  const { formCode, periodType, year, periodNumber, fiscalStart, fiscalEnd } = input;
  if (!taxDraftPeriods[formCode].includes(periodType) ||
      (periodType === 'year' ? periodNumber !== undefined : !periodNumber || (periodType === 'quarter' && periodNumber > 4))) {
    throw badRequest('Kỳ kê khai không hợp lệ với mẫu tờ khai.');
  }
  if (fiscalStart || fiscalEnd) {
    if (formCode !== '03/TNDN' || !isCalendarDate(fiscalStart) || !isCalendarDate(fiscalEnd)
      || fiscalStart > fiscalEnd || !fiscalEnd.startsWith(String(year)) || fiscalEnd < TAX_DRAFT_EFFECTIVE) {
      throw badRequest('Kiểm tra lại kỳ tài chính. Ngày kết thúc phải thuộc năm kê khai và từ 01/07/2026 trở đi.');
    }
    return { start: fiscalStart, end: fiscalEnd };
  }
  const firstMonth = periodType === 'year' ? 1 : periodType === 'quarter' ? (periodNumber - 1) * 3 + 1 : periodNumber;
  const lastMonth = periodType === 'year' ? 12 : periodType === 'quarter' ? firstMonth + 2 : firstMonth;
  const start = new Date(Date.UTC(year, firstMonth - 1, 1)).toISOString().slice(0, 10);
  const end = new Date(Date.UTC(year, lastMonth, 0)).toISOString().slice(0, 10);
  if (end < TAX_DRAFT_EFFECTIVE || (periodType !== 'year' && start < TAX_DRAFT_EFFECTIVE)) {
    throw badRequest('Kỳ này dùng phiên bản mẫu cũ. Hãy lưu XML gốc của kỳ cần tra cứu.');
  }
  return { start, end };
}

export function draftAmounts(code, indicators) {
  const editable = new Map(draftSections(code).filter((section) => !section.calculated)
    .flatMap((section) => section.fields.map((field) => [field.key, field])));
  for (const [key, value] of Object.entries(indicators)) {
    const field = editable.get(key);
    if (!field) throw badRequest(`Chỉ tiêu [${key}] không cho phép nhập.`);
    const valid = field.unit === '%' ? value >= 0 && value <= 100
      : Number.isSafeInteger(value) && Math.abs(value) <= 1e14 && (field.unit !== 'người' || value >= 0);
    if (!valid) throw badRequest(`Giá trị chỉ tiêu [${key}] không hợp lệ.`);
  }
  const totals = sumDraft(code, indicators);
  if (code === '01/GTGT' && ['40b', '42'].some((key) => (indicators[key] ?? 0) < 0)) {
    throw badRequest('Nhập số bù trừ [40b] và đề nghị hoàn [42] từ 0 trở lên.');
  }
  if (code === '01/GTGT' && ((indicators['40b'] ?? 0) > totals['40a'] || (indicators['42'] ?? 0) > totals['41'])) {
    throw badRequest('Số bù trừ [40b] hoặc đề nghị hoàn [42] vượt số thuế được xử lý.');
  }
  return { input: indicators, totals };
}
