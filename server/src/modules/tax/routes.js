import { Router } from 'express';
import { createHash } from 'node:crypto';
import multer from 'multer';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { taxForms, TAX_DECLARATION_PERMISSION as permission } from '../../../../shared/taxDeclarations.js';
import { draftSections, taxDraftHeaders, TAX_DRAFT_REFERENCE } from '../../../../shared/taxDrafts.js';
import { writeAudit } from '../../core/audit.js';
import { badRequest, conflict, notFound } from '../../core/errors/index.js';
import { pageResult, parsePaging } from '../../core/paging.js';
import { getDb } from '../../db/connection.js';
import { requireAuth } from '../../middlewares/auth.js';
import { requirePermission } from '../../middlewares/permission.js';
import { readTaxDeclaration } from './xml.js';
import { draftAmounts, draftContent, draftIdentity, draftPeriod } from './drafts.js';

const router = Router();
router.use(requireAuth);
const periodType = z.enum(['month', 'quarter', 'year']);
const version = z.number().int().positive();
const recordId = z.coerce.number().int().positive();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 4 } });
const content = z.object({
  sourceReference: z.string().trim().max(200).default(''),
  note: z.string().trim().max(500).default(''),
});
const createInput = content.extend({
  formCode: z.enum(Object.keys(taxForms)),
  periodType,
});
const selectRows = `SELECT t.*, u.full_name AS created_by_name, x.original_name, x.sha256
  FROM tax_declarations t JOIN users u ON u.id = t.created_by
  LEFT JOIN tax_declaration_xml x ON x.declaration_id = t.id`;
const decode = ({ amounts_json, draft_header_json, ...row }) => ({
  ...row, amounts: JSON.parse(amounts_json), draftHeader: draft_header_json ? JSON.parse(draft_header_json) : null,
});

function getRow(db, id) {
  const row = db.prepare(`${selectRows} WHERE t.id = ?`).get(id);
  if (!row) throw notFound('Không tìm thấy tờ khai.');
  return decode(row);
}

function audit(req, action, before, after) {
  writeAudit({ userId: req.user.id, action, entity: 'tax_declarations', entityId: after.id, before, after, ip: req.ip });
}

router.get('/', requirePermission(permission, 'view'), (req, res) => {
  const paging = parsePaging(req.query);
  const type = periodType.optional().parse(req.query.periodType);
  const db = getDb();
  const where = type ? 'WHERE t.period_type = ?' : '';
  const params = type ? [type] : [];
  const total = db.prepare(`SELECT count(*) FROM tax_declarations t ${where}`).pluck().get(...params);
  const rows = db.prepare(`${selectRows} ${where} ORDER BY t.period_end DESC, t.id DESC LIMIT ? OFFSET ?`)
    .all(...params, paging.limit, paging.offset).map(decode);
  res.json(pageResult(rows, total, paging));
});

router.post('/', requirePermission(permission, 'create'), upload.single('file'), (req, res) => {
  if (!req.file?.buffer?.length || !/\.xml$/i.test(req.file.originalname)) {
    throw badRequest('Chọn tệp XML gốc từ HTKK hoặc cổng Thuế điện tử.');
  }
  const input = createInput.parse(req.body);
  const { start, end, year, periodNumber, taxpayerCode, amendment, reference, xmlVersion } =
    readTaxDeclaration(req.file.buffer, input.formCode, input.periodType);
  const originalName = req.file.originalname.slice(-200);
  const sha256 = createHash('sha256').update(req.file.buffer).digest('hex');
  const db = getDb();
  const data = db.transaction(() => {
    const companyTaxCode = db.prepare('SELECT tax_code FROM company_info WHERE id = 1').pluck().get()?.replace(/[-\s]/g, '');
    if (companyTaxCode && companyTaxCode !== taxpayerCode) {
      throw badRequest('Mã số thuế trong XML không trùng mã số thuế của doanh nghiệp đã khai báo.');
    }
    const overlapping = db.prepare(`SELECT 1 FROM tax_declarations
      WHERE taxpayer_code = ? AND form_code = ? AND status = 'draft' AND draft_header_json IS NULL
      AND period_start <= ? AND period_end >= ?
      AND (period_start <> ? OR period_end <> ? OR amendment_no = ?)`)
      .get(taxpayerCode, input.formCode, end, start, start, end, amendment);
    if (overlapping) throw conflict('Hồ sơ đã có cùng kỳ và lần khai, hoặc bị chồng lấn kỳ.', 'TAX_PERIOD_OVERLAP');
    const { lastInsertRowid } = db.prepare(`INSERT INTO tax_declarations
      (form_code, period_type, period_year, period_number, period_start, period_end, amounts_json, source_reference, note,
        created_by, taxpayer_code, amendment_no, form_reference, xml_version)
      VALUES (?, ?, ?, ?, ?, ?, '{}', ?, ?, ?, ?, ?, ?, ?)`).run(input.formCode, input.periodType, year, periodNumber,
      start, end, input.sourceReference, input.note, req.user.id, taxpayerCode, amendment, reference, xmlVersion);
    db.prepare('INSERT INTO tax_declaration_xml(declaration_id, original_name, sha256, xml_bytes) VALUES (?, ?, ?, ?)')
      .run(lastInsertRowid, originalName, sha256, req.file.buffer);
    const row = getRow(db, lastInsertRowid);
    audit(req, 'TAX_DECLARATION_CREATE', null, row);
    return row;
  }).immediate();
  res.status(201).json({ data });
});

router.get('/:id/xml', requirePermission(permission, 'view'), (req, res) => {
  const id = recordId.parse(req.params.id);
  const row = getDb().prepare(`SELECT t.form_code, t.period_start, t.amendment_no, x.xml_bytes
    FROM tax_declarations t JOIN tax_declaration_xml x ON x.declaration_id = t.id WHERE t.id = ?`).get(id);
  if (!row) throw notFound('Hồ sơ chưa có tệp XML gốc.');
  const name = `${row.form_code.replace('/', '-')}-${row.period_start}-L${row.amendment_no}.xml`;
  res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.attachment(name).type('application/octet-stream').send(row.xml_bytes);
});

function changeDraft(req, action, update) {
  const id = recordId.parse(req.params.id);
  const currentVersion = version.parse(req.body?.version);
  const db = getDb();
  return db.transaction(() => {
    const before = getRow(db, id);
    if (before.version !== currentVersion || before.status !== 'draft') {
      throw conflict('Tờ khai đã thay đổi hoặc đã hủy. Hãy tải lại danh sách.');
    }
    update(db, before);
    const after = getRow(db, id);
    audit(req, action, before, after);
    return after;
  }).immediate();
}

router.get('/draft-defaults', requirePermission(permission, 'create'), (req, res) => {
  const db = getDb();
  const data = db.prepare('SELECT name AS taxpayerName, address, tax_code AS taxpayerCode FROM company_info WHERE id = 1').get();
  res.json({ data });
});

router.post('/drafts', requirePermission(permission, 'create'), (req, res) => {
  const input = draftContent.extend(draftIdentity).parse(req.body);
  const { start, end } = draftPeriod(input);
  const amounts = draftAmounts(input.formCode, input.indicators);
  const db = getDb();
  const data = db.transaction(() => {
    const taxCode = db.prepare('SELECT tax_code FROM company_info WHERE id = 1').pluck().get()?.replace(/[-\s]/g, '');
    if (taxCode && taxCode !== input.taxpayerCode) {
      throw badRequest('Mã số thuế không trùng với mã số thuế doanh nghiệp đã khai báo.');
    }
    const existing = db.prepare(`SELECT 1 FROM tax_declarations
      WHERE taxpayer_code = ? AND form_code = ? AND status = 'draft' AND draft_header_json IS NOT NULL
      AND period_start <= ? AND period_end >= ?
      AND (period_start <> ? OR period_end <> ? OR amendment_no = ?)`)
      .get(input.taxpayerCode, input.formCode, end, start, start, end, input.amendment);
    if (existing) throw conflict('Đã có bản nháp cùng kỳ và lần khai hoặc bị chồng lấn kỳ.', 'TAX_PERIOD_OVERLAP');
    const { lastInsertRowid } = db.prepare(`INSERT INTO tax_declarations
      (form_code, period_type, period_year, period_number, period_start, period_end, amounts_json, source_reference, note,
        created_by, taxpayer_code, amendment_no, form_reference, draft_header_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      input.formCode, input.periodType, input.year, input.periodNumber ?? null, start, end, JSON.stringify(amounts),
      input.sourceReference, input.note, req.user.id, input.taxpayerCode, input.amendment, TAX_DRAFT_REFERENCE,
      JSON.stringify(input.header),
    );
    const row = getRow(db, lastInsertRowid);
    audit(req, 'TAX_DRAFT_CREATE', null, row);
    return row;
  }).immediate();
  res.status(201).json({ data });
});

router.put('/drafts/:id', requirePermission(permission, 'update'), (req, res) => {
  const input = draftContent.extend({ version }).parse(req.body);
  const data = changeDraft(req, 'TAX_DRAFT_UPDATE', (db, before) => {
    if (!before.draftHeader) throw notFound('Không tìm thấy bản nháp lập trong phần mềm.');
    const amounts = draftAmounts(before.form_code, input.indicators);
    db.prepare(`UPDATE tax_declarations SET draft_header_json = ?, amounts_json = ?, source_reference = ?, note = ?,
      version = version + 1, updated_at = datetime('now') WHERE id = ?`).run(
      JSON.stringify(input.header), JSON.stringify(amounts), input.sourceReference, input.note, before.id,
    );
  });
  res.json({ data });
});

router.get('/drafts/:id/excel', requirePermission(permission, 'view'), async (req, res) => {
  const row = getRow(getDb(), recordId.parse(req.params.id));
  if (!row.draftHeader) throw notFound('Không tìm thấy bản nháp lập trong phần mềm.');
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Tờ khai');
  sheet.columns = [{ width: 17 }, { width: 64 }, { width: 15 }, { width: 23 }];
  sheet.mergeCells('A1:D1');
  sheet.getCell('A1').value = row.status === 'cancelled' ? 'BẢN NHÁP ĐỐI CHIẾU · ĐÃ HỦY' : 'BẢN NHÁP ĐỐI CHIẾU';
  sheet.getRow(1).font = { bold: true, size: 15 };
  const metadata = [
    ['Mẫu', row.form_code], ['Tên mẫu', taxForms[row.form_code].title], ['Căn cứ', row.form_reference],
    ['Kỳ', `${row.period_start} – ${row.period_end}`], ['Lần khai', row.amendment_no || 'Lần đầu'],
    ['Mã số thuế', row.taxpayer_code], ['Nguồn', row.source_reference], ['Ghi chú', row.note],
    ...Object.entries(taxDraftHeaders).map(([key, label]) => [label, row.draftHeader[key]]),
  ];
  for (const [label, value] of metadata) {
    if (value !== undefined && value !== '') sheet.addRow([null, label, null, value]);
  }
  for (const section of draftSections(row.form_code)) {
    const heading = sheet.addRow(['Mã chỉ tiêu', section.title, 'ĐVT', 'Giá trị']);
    heading.font = { bold: true };
    heading.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0EDF4' } };
    for (const { key, label, unit } of section.fields) {
      const values = section.calculated ? row.amounts.totals : row.amounts.input;
      const line = sheet.addRow([key, label, unit, values[key] ?? null]);
      line.getCell(4).numFmt = unit === '%' ? '#,##0.##' : '#,##0;[Red]-#,##0';
    }
  }
  sheet.getColumn(2).alignment = { wrapText: true, vertical: 'middle' };
  sheet.getColumn(4).alignment = { wrapText: true, vertical: 'middle' };
  sheet.pageSetup = { paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  const bytes = await workbook.xlsx.writeBuffer();
  res.set('Cache-Control', 'no-store');
  res.attachment(`ban-nhap-${row.form_code.replace('/', '-')}-${row.period_end}-L${row.amendment_no}.xlsx`).send(Buffer.from(bytes));
});

router.put('/:id', requirePermission(permission, 'update'), (req, res) => {
  const input = content.extend({ version }).strict().parse(req.body);
  const data = changeDraft(req, 'TAX_DECLARATION_UPDATE', (db, before) => {
    if (!before.sha256) throw conflict('Bản tổng hợp cũ chỉ dùng để tra cứu.');
    db.prepare(`UPDATE tax_declarations SET source_reference = ?, note = ?, version = version + 1,
      updated_at = datetime('now') WHERE id = ?`).run(input.sourceReference, input.note, before.id);
  });
  res.json({ data });
});

router.post('/:id/cancel', requirePermission(permission, 'cancel'), (req, res) => {
  const reason = z.string().trim().min(1).max(500).parse(req.body?.reason);
  const data = changeDraft(req, 'TAX_DECLARATION_CANCEL', (db, before) => {
    db.prepare(`UPDATE tax_declarations SET status = 'cancelled', cancel_reason = ?, version = version + 1,
      updated_at = datetime('now') WHERE id = ?`).run(reason, before.id);
  });
  res.json({ data });
});

export default router;
