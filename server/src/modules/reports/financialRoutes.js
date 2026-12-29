import { Router } from 'express';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { getDb } from '../../db/connection.js';
import { requireAuth } from '../../middlewares/auth.js';
import { requirePermission, asyncHandler } from '../../middlewares/permission.js';
import { parsePaging, pageResult } from '../../core/paging.js';
import { writeAudit } from '../../core/audit.js';
import { notFound } from '../../core/errors/index.js';
import { buildStatements, snapshotSchema, template } from './financialStatements.js';

const router = Router();
router.use(requireAuth);
const permission = 'FINANCIAL_REPORT';
const rowId = z.coerce.number().int().positive();
const fields = `f.id, f.period_from AS "from", f.period_to AS "to", f.revision, f.source_reference AS sourceReference,
  f.created_at AS createdAt, u.full_name AS createdBy`;

function detail(id) {
  const found = getDb().prepare(`SELECT ${fields}, f.data_json FROM financial_report_snapshots f
    JOIN users u ON u.id = f.created_by WHERE f.id = ?`).get(id);
  if (!found) throw notFound('Không tìm thấy bộ báo cáo tài chính.');
  const { data_json, ...header } = found;
  return { ...header, statements: buildStatements(JSON.parse(data_json)) };
}

router.get('/template', requirePermission(permission, 'view'), (_req, res) => res.json({ data: template }));

router.get('/', requirePermission(permission, 'view'), (req, res) => {
  const paging = parsePaging(req.query);
  const db = getDb();
  const data = db.prepare(`SELECT ${fields} FROM financial_report_snapshots f JOIN users u ON u.id = f.created_by
    ORDER BY f.period_to DESC, f.period_from DESC, f.revision DESC LIMIT ? OFFSET ?`).all(paging.limit, paging.offset);
  const total = db.prepare('SELECT COUNT(*) FROM financial_report_snapshots').pluck().get();
  res.json(pageResult(data, total, paging));
});

router.post('/', requirePermission(permission, 'create'), (req, res) => {
  const input = snapshotSchema.parse(req.body);
  buildStatements(input.data);
  const db = getDb();
  const data = db.transaction(() => {
    const revision = db.prepare('SELECT COALESCE(MAX(revision), 0) + 1 FROM financial_report_snapshots WHERE period_from = ? AND period_to = ?')
      .pluck().get(input.from, input.to);
    const saved = db.prepare(`INSERT INTO financial_report_snapshots(period_from, period_to, revision, source_reference, data_json, created_by)
      VALUES (?, ?, ?, ?, ?, ?) RETURNING id`)
      .get(input.from, input.to, revision, input.sourceReference, JSON.stringify(input.data), req.user.id);
    writeAudit({ userId: req.user.id, ip: req.ip, action: 'FINANCIAL_REPORT_CREATE', entity: 'financial_report_snapshots',
      entityId: saved.id, before: null, after: { from: input.from, to: input.to, sourceReference: input.sourceReference, revision } });
    return detail(saved.id);
  })();
  res.status(201).json({ data });
});

router.get('/:id', requirePermission(permission, 'view'), (req, res) => {
  res.json({ data: detail(rowId.parse(req.params.id)) });
});

router.get('/:id/excel', requirePermission(permission, 'view'), requirePermission(permission, 'export'), asyncHandler(async (req, res) => {
  const report = detail(rowId.parse(req.params.id));
  const workbook = new ExcelJS.Workbook();
  const labels = { position: 'Tình hình tài chính', income: 'Kết quả kinh doanh', cashflow: 'Lưu chuyển tiền tệ' };
  for (const [key, lines] of Object.entries(report.statements)) {
    const position = key === 'position';
    const columnCount = position ? 3 : 2;
    const sheet = workbook.addWorksheet(labels[key], {
      views: [{ state: 'frozen', ySplit: 4 }],
      pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    });
    sheet.columns = position ? [{ width: 56 }, { width: 22 }, { width: 22 }] : [{ width: 66 }, { width: 25 }];
    for (const [index, line] of [
      `${labels[key]} – BẢN NỘI BỘ`,
      `Kỳ ${report.from} đến ${report.to} · Lần lập ${report.revision} · Đơn vị: VND`,
      `Nguồn số liệu: ${report.sourceReference}`,
    ].entries()) {
      const n = index + 1;
      sheet.mergeCells(n, 1, n, columnCount);
      sheet.getCell(n, 1).value = line;
      sheet.getCell(n, 1).alignment = { wrapText: true, vertical: 'middle' };
      sheet.getRow(n).height = n === 3 ? Math.max(24, Math.ceil(line.length / 76) * 16) : 24;
    }
    sheet.getCell('A1').font = { bold: true, size: 14 };
    const header = sheet.addRow(position ? ['Chỉ tiêu', 'Đầu kỳ', 'Cuối kỳ'] : ['Chỉ tiêu', 'Số tiền trong kỳ']);
    header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF287B85' } };
    for (const item of lines) {
      const line = sheet.addRow(position ? [item.label, item.opening, item.value] : [item.label, item.value]);
      line.height = item.label.length > 48 ? 31 : 21;
      line.getCell(1).alignment = { wrapText: true, vertical: 'middle' };
      if (item.total) line.font = { bold: true };
    }
    for (let index = 2; index <= columnCount; index++) sheet.getColumn(index).numFmt = '#,##0;[Red](#,##0);0';
    sheet.pageSetup.printTitlesRow = '1:4';
  }
  const buffer = await workbook.xlsx.writeBuffer();
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.attachment(`bao-cao-tai-chinh-${report.to}-lan-${report.revision}.xlsx`);
  res.send(Buffer.from(buffer));
}));

export default router;
