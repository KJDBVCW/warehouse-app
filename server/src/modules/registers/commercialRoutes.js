import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../../db/connection.js';
import { requireAuth } from '../../middlewares/auth.js';
import { requirePermission } from '../../middlewares/permission.js';
import { hasPermission } from '../../core/permissions/index.js';
import { calendarDate } from '../../core/calendarDate.js';
import { parsePaging, pageResult } from '../../core/paging.js';
import { writeAudit } from '../../core/audit.js';
import { assertPeriodOpen } from '../../core/periods.js';
import { nextDocNumber } from '../../core/numbering.js';
import { badRequest, conflict, forbidden, notFound, ruleViolation } from '../../core/errors/index.js';
import { createSalesOrder } from '../sales/service.js';
import { createSalesOrderSchema } from '../sales/schema.js';

const router = Router();
router.use(requireAuth);
const id = z.coerce.number().int().positive();
const note = z.string().trim().min(3).max(500);
const amount = z.number().int().positive().max(1e12);
const reference = z.string().trim().min(1).max(120);
const isoToday = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
const inputs = {
  quotation: createSalesOrderSchema.pick({ lines: true }).extend({ docDate: calendarDate, validTo: calendarDate, partnerId: id, note }),
  contract: z.object({ docDate: calendarDate, validTo: calendarDate, partnerId: id, reference, note, amount }),
  discount: z.object({ docDate: calendarDate, invoiceId: id, note, amount }),
};
const prefixes = { purchase: { contract: 'HDM', discount: 'GGM' }, sales: { quotation: 'BGH', contract: 'HDB', discount: 'GGB' } };
const display = ({ lines_json, ...row }) => ({ ...row, lines: JSON.parse(lines_json) });

function audit(req, action, before, after) {
  writeAudit({ userId: req.user.id, ip: req.ip, action, entity: 'commercial_documents', entityId: after.id, before, after });
}

function invoiceFor(direction, invoiceId, date) {
  const invoice = getDb().prepare("SELECT * FROM invoices WHERE id = ? AND direction = ? AND status = 'active'").get(invoiceId, direction);
  if (!invoice || invoice.invoice_date > date) throw badRequest('Chọn hóa đơn còn hiệu lực cùng chiều và có ngày không sau ngày giảm giá.');
  return invoice;
}

function validatePartner(partnerId, direction) {
  const partner = getDb().prepare("SELECT * FROM partners WHERE id = ? AND status = 'active'").get(partnerId);
  if (!partner || !(direction === 'purchase' ? partner.is_supplier : partner.is_customer)) {
    throw badRequest('Đối tác không còn hoạt động hoặc không thuộc đúng nghiệp vụ.');
  }
}

function quoteTotals(lines) {
  const db = getDb();
  let total = 0;
  for (const line of lines) {
    const item = db.prepare("SELECT base_unit_id FROM items WHERE id = ? AND status = 'active'").get(line.itemId);
    if (!item || (item.base_unit_id !== line.unitId && !db.prepare('SELECT 1 FROM item_units WHERE item_id = ? AND unit_id = ?').get(line.itemId, line.unitId))) {
      throw badRequest('Mặt hàng hoặc đơn vị tính trên báo giá không hợp lệ.');
    }
    if (line.qty > 1e9 || Math.abs(line.qty * 1000 - Math.round(line.qty * 1000)) > 1e-4) {
      throw badRequest('Số lượng phải trong giới hạn và có tối đa 3 chữ số thập phân.');
    }
    const subtotal = Math.round(line.qty * line.unitPrice);
    total += subtotal + Math.round(subtotal * line.taxRate / 100);
    if (!Number.isSafeInteger(total) || total > 1e12) throw badRequest('Giá trị báo giá vượt phạm vi cho phép.');
  }
  return total;
}

for (const [direction, kinds] of Object.entries(prefixes)) {
  const permission = direction === 'purchase' ? 'PURCHASE_ORDER' : 'SALES_ORDER';
  for (const [kind, prefix] of Object.entries(kinds)) {
    const base = `/${direction}/${kind}`;
    const extraInvoicePermission = (req, _res, next) => {
      if (kind === 'discount' && !hasPermission(req.user, 'INVOICE', 'view')) return next(forbidden());
      return next();
    };
    const find = (rowId) => {
      const row = getDb().prepare('SELECT * FROM commercial_documents WHERE id = ? AND direction = ? AND kind = ?').get(rowId, direction, kind);
      if (!row) throw notFound('Không tìm thấy hồ sơ thương mại.');
      return row;
    };
    router.get(base, requirePermission(permission, 'view'), extraInvoicePermission, (req, res) => {
      const paging = parsePaging(req.query);
      const db = getDb();
      const total = db.prepare('SELECT COUNT(*) FROM commercial_documents WHERE direction = ? AND kind = ?').pluck().get(direction, kind);
      const data = db.prepare(`SELECT d.*, p.name AS partner_name, s.doc_no AS sales_order_no, i.invoice_no
        FROM commercial_documents d JOIN partners p ON p.id = d.partner_id LEFT JOIN sales_orders s ON s.id = d.sales_order_id
        LEFT JOIN invoices i ON i.id = d.invoice_id WHERE d.direction = ? AND d.kind = ?
        ORDER BY d.doc_date DESC, d.id DESC LIMIT ? OFFSET ?`).all(direction, kind, paging.limit, paging.offset).map(display);
      res.json(pageResult(data, total, paging));
    });
    router.post(base, requirePermission(permission, 'create'), extraInvoicePermission, (req, res) => {
      const input = inputs[kind].parse(req.body);
      const db = getDb();
      const data = db.transaction(() => {
        assertPeriodOpen(input.docDate);
        if (input.validTo && input.validTo < input.docDate) throw badRequest('Ngày hết hiệu lực phải từ ngày chứng từ trở đi.');
        const invoice = kind === 'discount' ? invoiceFor(direction, input.invoiceId, input.docDate) : null;
        const partnerId = invoice?.partner_id ?? input.partnerId;
        validatePartner(partnerId, direction);
        if (invoice && input.amount > invoice.grand_total) throw badRequest('Giá trị đề nghị giảm vượt tổng tiền hóa đơn.');
        const total = kind === 'quotation' ? quoteTotals(input.lines) : input.amount;
        const row = db.prepare(`INSERT INTO commercial_documents(doc_no, direction, kind, doc_date, valid_to, partner_id, reference,
          note, amount, lines_json, invoice_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`)
          .get(nextDocNumber(prefix, input.docDate), direction, kind, input.docDate, input.validTo ?? null, partnerId,
            input.reference ?? '', input.note, total, JSON.stringify(input.lines ?? []), invoice?.id ?? null, req.user.id);
        audit(req, 'COMMERCIAL_CREATE', null, row);
        return display(row);
      })();
      res.status(201).json({ data });
    });
    for (const [action, requiredAction] of [['confirm', 'approve'], ['cancel', 'cancel']]) {
      router.post(`${base}/:id/${action}`, requirePermission(permission, requiredAction), extraInvoicePermission, (req, res) => {
        const db = getDb();
        const reason = note.parse(req.body?.reason);
        const data = db.transaction(() => {
          const before = find(id.parse(req.params.id));
          const confirm = action === 'confirm';
          if (before.status !== 'draft') throw conflict('Hồ sơ không còn ở trạng thái nháp.');
          assertPeriodOpen(before.doc_date);
          if (confirm) {
            if (before.created_by === req.user.id) throw ruleViolation('BR-D1_SELF_APPROVAL', 'Người lập không được tự xác nhận hồ sơ.');
            validatePartner(before.partner_id, direction);
            if (before.invoice_id) {
              const original = invoiceFor(direction, before.invoice_id, before.doc_date);
              const previous = db.prepare("SELECT COALESCE(SUM(amount), 0) FROM commercial_documents WHERE invoice_id = ? AND status = 'confirmed'").pluck().get(original.id);
              if (previous + before.amount > original.grand_total) throw badRequest('Tổng giảm giá đã xác nhận vượt tổng hóa đơn.');
            }
          }
          const after = db.prepare('UPDATE commercial_documents SET status = ?, confirmed_by = ? WHERE id = ? RETURNING *')
            .get(confirm ? 'confirmed' : 'cancelled', confirm ? req.user.id : null, before.id);
          audit(req, confirm ? 'COMMERCIAL_CONFIRM' : 'COMMERCIAL_CANCEL', before, { ...after, reason });
          return display(after);
        })();
        res.json({ data });
      });
    }
    if (kind === 'quotation') router.post(`${base}/:id/convert`, requirePermission(permission, 'create'), (req, res) => {
      const db = getDb();
      const docDate = calendarDate.parse(req.body?.docDate);
      const data = db.transaction(() => {
        const before = find(id.parse(req.params.id));
        if (before.status !== 'confirmed') throw conflict('Chỉ báo giá đã xác nhận và chưa chuyển đơn mới được chuyển.');
        if (docDate < before.doc_date || docDate > before.valid_to || isoToday() > before.valid_to) throw badRequest('Báo giá đã hết hiệu lực hoặc ngày đơn nằm ngoài thời hạn báo giá.');
        const input = createSalesOrderSchema.parse({
          docDate, customerId: before.partner_id, note: before.doc_no, lines: JSON.parse(before.lines_json),
        });
        const order = createSalesOrder(input, req.user, req.ip);
        const after = db.prepare("UPDATE commercial_documents SET status = 'converted', sales_order_id = ? WHERE id = ? RETURNING *")
          .get(order.id, before.id);
        audit(req, 'COMMERCIAL_CONVERT', before, after);
        return order;
      })();
      res.status(201).json({ data });
    });
    if (kind === 'contract') {
      const orderTable = direction === 'purchase' ? 'purchase_orders' : 'sales_orders';
      const orderPartner = direction === 'purchase' ? 'supplier_id' : 'customer_id';
      const orderColumn = direction === 'purchase' ? 'purchase_order_id' : 'sales_order_id';
      router.get(`${base}/:id/orders`, requirePermission(permission, 'view'), (req, res) => {
        const contract = find(id.parse(req.params.id));
        const data = getDb().prepare(`SELECT o.id, o.doc_no, o.doc_date, o.status, o.grand_total
          FROM commercial_contract_orders link JOIN ${orderTable} o ON o.id = link.${orderColumn}
          WHERE link.contract_id = ? ORDER BY link.id DESC`).all(contract.id);
        res.json({ data });
      });
      router.post(`${base}/:id/orders`, requirePermission(permission, 'update'), (req, res) => {
        const input = z.object({ orderId: id, note }).parse(req.body);
        const db = getDb();
        const data = db.transaction(() => {
          const contract = find(id.parse(req.params.id));
          if (contract.status !== 'confirmed') throw conflict('Hợp đồng phải được xác nhận trước khi liên kết.');
          const order = db.prepare(`SELECT * FROM ${orderTable} WHERE id = ? AND status = 'approved'`).get(input.orderId);
          if (!order || order[orderPartner] !== contract.partner_id || order.doc_date < contract.doc_date || order.doc_date > contract.valid_to) {
            throw badRequest('Đơn phải đã duyệt, cùng đối tác và nằm trong thời hạn hợp đồng.');
          }
          if (db.prepare(`SELECT 1 FROM commercial_contract_orders WHERE ${orderColumn} = ?`).get(order.id)) {
            throw conflict('Đơn đã liên kết hợp đồng.');
          }
          const link = db.prepare(`INSERT INTO commercial_contract_orders(contract_id, ${orderColumn}, linked_by)
            VALUES (?, ?, ?) RETURNING *`).get(contract.id, order.id, req.user.id);
          audit(req, 'COMMERCIAL_LINK_ORDER', contract, { ...contract, orderNo: order.doc_no, note: input.note, linkId: link.id });
          return link;
        })();
        res.status(201).json({ data });
      });
    }
  }
}

export default router;
