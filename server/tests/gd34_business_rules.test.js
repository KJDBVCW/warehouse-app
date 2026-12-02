import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { openDb, closeDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { runSeed } from '../src/db/seed.js';
import { createApp } from '../src/app.js';
import { getVoucherPrintData } from '../src/modules/reports/service.js';

const ADMIN_PASS = 'AdminPass123';
let db;
let app;
let admin;

beforeAll(async () => {
  db = openDb(':memory:');
  runMigrations(db);
  runSeed(db, { adminPassword: ADMIN_PASS });
  app = createApp();
  admin = request.agent(app);
  const res = await admin.post('/api/auth/login').send({ username: 'admin', password: ADMIN_PASS });
  expect(res.status).toBe(200);
});

afterAll(() => closeDb());

describe('GĐ34 – Cấu hình quy tắc nghiệp vụ & chính sách bảo mật', () => {
  it('đọc và cập nhật cấu hình hệ thống có ghi nhật ký', async () => {
    const getRes = await admin.get('/api/settings');
    expect(getRes.status).toBe(200);
    const map = Object.fromEntries(getRes.body.data.map((r) => [r.key, r.value]));
    expect(map.po_underdelivery_tolerance_pct).toBe('5');
    expect(map.lot_expiry_warning_days).toBe('30');
    expect(map.production_over_issue_tolerance_pct).toBe('5');
    expect(map.session_ttl_hours).toBe('8');

    const upd = await admin.put('/api/settings').send({ lot_expiry_warning_days: 45 });
    expect(upd.status).toBe(200);
    const updatedMap = Object.fromEntries(upd.body.data.map((r) => [r.key, r.value]));
    expect(updatedMap.lot_expiry_warning_days).toBe('45');

    // Khôi phục lại 30 ngày cho các test sau
    await admin.put('/api/settings').send({ lot_expiry_warning_days: 30 });
    const audit = db.prepare("SELECT COUNT(*) FROM audit_logs WHERE action = 'UPDATE_SYSTEM_SETTINGS'").pluck().get();
    expect(audit).toBeGreaterThanOrEqual(2);
  });

  it('Khâu 2: gợi ý mã lô dạng LOT-YYYYMMDD-XXXX tăng dần và cảnh báo lô sắp hết hạn', async () => {
    const s1 = await admin.get('/api/stock/lots/suggest-code?date=2026-12-02');
    expect(s1.status).toBe(200);
    expect(s1.body.data.lotNo).toBe('LOT-20261202-0001');

    // Tạo dữ liệu mẫu để kiểm tra lô tăng dần & cảnh báo hết hạn
    const unitId = Number(db.prepare("INSERT INTO units (code, name, created_by) VALUES ('KG', 'Kilogram', 1)").run().lastInsertRowid);
    const whId = Number(db.prepare("INSERT INTO warehouses (code, name, type, created_by) VALUES ('K-TEST', 'Kho Test', 'raw', 1)").run().lastInsertRowid);
    const zoneId = Number(db.prepare("INSERT INTO zones (warehouse_id, code, name, type, created_by) VALUES (?, 'Z1', 'Khu 1', 'storage', 1)").run(whId).lastInsertRowid);
    const binId = Number(db.prepare("INSERT INTO bins (warehouse_id, zone_id, code, created_by) VALUES (?, ?, 'B-01', 1)").run(whId, zoneId).lastInsertRowid);
    const itemId = Number(
      db.prepare("INSERT INTO items (code, name, item_type, base_unit_id, lot_tracked, created_by) VALUES ('NVL-01', 'Hạt nhựa PP', 'raw', ?, 1, 1)").run(unitId).lastInsertRowid,
    );

    const lot1Id = Number(
      db.prepare("INSERT INTO lots (item_id, lot_no, mfg_date, exp_date, status, created_by) VALUES (?, 'LOT-20261202-0001', '2026-01-01', '2026-12-15', 'available', 1)").run(itemId).lastInsertRowid,
    );
    const lot2Id = Number(
      db.prepare("INSERT INTO lots (item_id, lot_no, mfg_date, exp_date, status, created_by) VALUES (?, 'LOT-EXPIRED', '2025-01-01', '2026-11-01', 'available', 1)").run(itemId).lastInsertRowid,
    );
    const lot3Id = Number(
      db.prepare("INSERT INTO lots (item_id, lot_no, mfg_date, exp_date, status, created_by) VALUES (?, 'LOT-SAFE', '2026-01-01', '2027-06-01', 'available', 1)").run(itemId).lastInsertRowid,
    );
    db.prepare('INSERT INTO stock_balances (warehouse_id, bin_id, item_id, lot_id, qty_milli) VALUES (?, ?, ?, ?, 10000)').run(whId, binId, itemId, lot1Id);
    db.prepare('INSERT INTO stock_balances (warehouse_id, bin_id, item_id, lot_id, qty_milli) VALUES (?, ?, ?, ?, 5000)').run(whId, binId, itemId, lot2Id);
    db.prepare('INSERT INTO stock_balances (warehouse_id, bin_id, item_id, lot_id, qty_milli) VALUES (?, ?, ?, ?, 8000)').run(whId, binId, itemId, lot3Id);

    const s2 = await admin.get('/api/stock/lots/suggest-code?date=2026-12-02');
    expect(s2.body.data.lotNo).toBe('LOT-20261202-0002');

    const exp = await admin.get(`/api/stock/lots/expiring?warehouseId=${whId}&asOfDate=2026-12-02`);
    expect(exp.status).toBe(200);
    expect(exp.body.data.rows.map((r) => r.lotNo)).toEqual(['LOT-EXPIRED', 'LOT-20261202-0001']);
    expect(exp.body.data.rows[0].severity).toBe('expired');
    expect(exp.body.data.rows[1].severity).toBe('expiring_soon');
  });

  it('Khâu 8: từ chối mật khẩu yếu, khóa tạm sau 5 lần sai và mở khóa khi admin reset', { timeout: 15000 }, async () => {
    const create = await admin.post('/api/users').send({
      username: 'tester_sec',
      fullName: 'Người thử bảo mật',
      password: 'OldPassword1',
      roleIds: [2],
    });
    expect(create.status).toBe(201);
    const userId = create.body.data.id;

    const u = request.agent(app);
    const okLogin = await u.post('/api/auth/login').send({ username: 'tester_sec', password: 'OldPassword1' });
    expect(okLogin.status).toBe(200);

    const sec = await u.get('/api/auth/security');
    expect(sec.status).toBe(200);
    expect(sec.body.data.policy.passwordMinLength).toBe(8);
    expect(sec.body.data.policy.sessionTtlHours).toBe(8);

    // Đổi sang mật khẩu yếu → chặn PASSWORD_POLICY_VIOLATION
    const weak = await u.post('/api/auth/change-password').send({ currentPassword: 'OldPassword1', newPassword: 'abc' });
    expect(weak.status).toBe(422);
    expect(weak.body.error.code).toBe('PASSWORD_POLICY_VIOLATION');

    // Sai 5 lần liên tiếp → khóa tạm 423
    for (let i = 0; i < 4; i += 1) {
      const fail = await request(app).post('/api/auth/login').send({ username: 'tester_sec', password: 'WrongPassword1' });
      expect(fail.status).toBe(401);
    }
    const fifth = await request(app).post('/api/auth/login').send({ username: 'tester_sec', password: 'WrongPassword1' });
    expect(fifth.status).toBe(423);
    expect(fifth.body.error.code).toBe('ACCOUNT_TEMP_LOCKED');

    // Đăng nhập đúng mật khẩu trong khi đang bị khóa tạm → vẫn 423
    const blocked = await request(app).post('/api/auth/login').send({ username: 'tester_sec', password: 'OldPassword1' });
    expect(blocked.status).toBe(423);

    // Admin reset mật khẩu → tự mở khóa tạm
    const reset = await admin.post(`/api/users/${userId}/reset-password`).send({ newPassword: 'NewPassword2' });
    expect(reset.status).toBe(200);
    const unlocked = await request(app).post('/api/auth/login').send({ username: 'tester_sec', password: 'NewPassword2' });
    expect(unlocked.status).toBe(200);
  });

  it('Khâu 1 & Khâu 7: cảnh báo dung sai giao thiếu PO và tự điền SL theo chứng từ trên 01-VT', async () => {
    const unitId = db.prepare("SELECT id FROM units WHERE code = 'KG'").pluck().get();
    const whId = db.prepare("SELECT id FROM warehouses WHERE code = 'K-TEST'").pluck().get();
    const binId = db.prepare("SELECT id FROM bins WHERE code = 'B-01'").pluck().get();
    const itemId = db.prepare("SELECT id FROM items WHERE code = 'NVL-01'").pluck().get();
    const supId = Number(
      db.prepare("INSERT INTO partners (code, name, is_supplier, created_by) VALUES ('NCC-34', 'NCC 34', 1, 1)").run().lastInsertRowid,
    );

    // Tạo PO đặt 100 kg, đã nhận 96 kg (thiếu 4% ≤ dung sai 5%)
    const poId = Number(
      db
        .prepare(
          `INSERT INTO purchase_orders (doc_no, doc_date, posting_date, supplier_id, status, receipt_status, created_by)
           VALUES ('DMH2026-09999', '2026-12-01', '2026-12-01', ?, 'approved', 'partial', 1)`,
        )
        .run(supId).lastInsertRowid,
    );
    const poLineId = Number(
      db
        .prepare(
          `INSERT INTO purchase_order_lines (order_id, line_no, item_id, unit_id, qty_milli, ratio, base_qty_milli, unit_price, tax_rate, line_amount, tax_amount, received_base_qty_milli)
           VALUES (?, 1, ?, ?, 100000, 1, 100000, 10000, 0, 1000000, 0, 96000)`,
        )
        .run(poId, itemId, unitId).lastInsertRowid,
    );

    const poRes = await admin.get(`/api/purchase-orders/${poId}`);
    expect(poRes.status).toBe(200);
    const line = poRes.body.data.lines[0];
    expect(line.shortagePct).toBe(4);
    expect(line.underdeliveryTolerancePct).toBe(5);
    expect(line.withinUnderdeliveryTolerance).toBe(true);
    expect(line.closeSuggestion).toContain('4%');

    // Phiếu NK đã ghi sổ liên kết DMH → in 01-VT tự điền docQty = 100, actualQty = 96
    const nkId = Number(
      db
        .prepare(
          `INSERT INTO inventory_documents (doc_no, doc_type, reason, doc_date, posting_date, warehouse_id, partner_id, source_type, source_id, status, created_by)
           VALUES ('NK2026-09999', 'NK', 'purchase', '2026-12-01', '2026-12-01', ?, ?, 'DMH', ?, 'posted', 1)`,
        )
        .run(whId, supId, poId).lastInsertRowid,
    );
    db.prepare(
      `INSERT INTO inventory_document_lines (document_id, line_no, line_role, item_id, unit_id, qty_milli, ratio, base_qty_milli, bin_id, unit_cost, amount, source_line_id)
       VALUES (?, 1, NULL, ?, ?, 96000, 1, 96000, ?, 10000, 960000, ?)`,
    ).run(nkId, itemId, unitId, binId, poLineId);

    const adminActor = { id: 1, roles: [{ code: 'ADMIN' }] };
    const printLinked = getVoucherPrintData(nkId, '01-VT', adminActor, 'print');
    expect(printLinked.lines[0].docQty).toBe(100);
    expect(printLinked.lines[0].actualQty).toBe(96);
    const pdfRes = await admin.get(`/api/documents/${nkId}/print?form=01-VT&format=pdf`);
    expect(pdfRes.status).toBe(200);

    // Phiếu NK độc lập (không gắn DMH) → docQty = null
    const nkIndId = Number(
      db
        .prepare(
          `INSERT INTO inventory_documents (doc_no, doc_type, reason, doc_date, posting_date, warehouse_id, status, created_by)
           VALUES ('NK2026-09998', 'NK', 'other', '2026-12-01', '2026-12-01', ?, 'posted', 1)`,
        )
        .run(whId).lastInsertRowid,
    );
    db.prepare(
      `INSERT INTO inventory_document_lines (document_id, line_no, line_role, item_id, unit_id, qty_milli, ratio, base_qty_milli, bin_id, unit_cost, amount)
       VALUES (?, 1, NULL, ?, ?, 10000, 1, 10000, ?, 10000, 100000)`,
    ).run(nkIndId, itemId, unitId, binId);

    const printInd = getVoucherPrintData(nkIndId, '01-VT', adminActor, 'print');
    expect(printInd.lines[0].docQty).toBeNull();
  });

  it('Khâu 4: tạo phiếu xử lý liên kết từ dòng khách xác nhận nhận thiếu và chặn vượt lượng thiếu', async () => {
    const unitId = db.prepare("SELECT id FROM units WHERE code = 'KG'").pluck().get();
    const whId = db.prepare("SELECT id FROM warehouses WHERE code = 'K-TEST'").pluck().get();
    const binId = db.prepare("SELECT id FROM bins WHERE code = 'B-01'").pluck().get();
    const itemId = db.prepare("SELECT id FROM items WHERE code = 'NVL-01'").pluck().get();
    const lotId = db.prepare("SELECT id FROM lots WHERE lot_no = 'LOT-SAFE'").pluck().get();
    const custId = Number(
      db.prepare("INSERT INTO partners (code, name, is_customer, created_by) VALUES ('KH-34', 'Khách 34', 1, 1)").run().lastInsertRowid,
    );

    const xkId = Number(
      db
        .prepare(
          `INSERT INTO inventory_documents (doc_no, doc_type, reason, doc_date, posting_date, warehouse_id, partner_id, status, created_by)
           VALUES ('XK2026-09999', 'XK', 'sales', '2026-12-01', '2026-12-01', ?, ?, 'posted', 1)`,
        )
        .run(whId, custId).lastInsertRowid,
    );
    const xkLineId = Number(
      db
        .prepare(
          `INSERT INTO inventory_document_lines (document_id, line_no, line_role, item_id, unit_id, qty_milli, ratio, base_qty_milli, lot_id, bin_id, unit_cost, amount)
           VALUES (?, 1, NULL, ?, ?, 200000, 1, 200000, ?, ?, 10000, 2000000)`,
        )
        .run(xkId, itemId, unitId, lotId, binId).lastInsertRowid,
    );

    const tripId = Number(
      db
        .prepare(
          `INSERT INTO delivery_trips (doc_no, warehouse_id, planned_date, status, actual_depart_at, received_by, receipt_reference, received_recorded_by, received_recorded_at, created_by)
           VALUES ('CG2026-09999', ?, '2026-12-01', 'delivered', '2026-12-01T08:00:00Z', 'Anh Nam', 'BBGN-34', 1, '2026-12-01T10:00:00Z', 1)`,
        )
        .run(whId).lastInsertRowid,
    );
    const tripDocId = Number(
      db
        .prepare(
          `INSERT INTO delivery_trip_docs (trip_id, inventory_doc_id, customer_name, delivery_status, received_by, receipt_reference)
           VALUES (?, ?, 'Khách 34', 'partial', 'Anh Nam', 'BBGN-34')`,
        )
        .run(tripId, xkId).lastInsertRowid,
    );
    db.prepare(
      'INSERT INTO delivery_receipt_lines (trip_doc_id, line_id, received_milli) VALUES (?, ?, 180000)',
    ).run(tripDocId, xkLineId);

    // Xử lý 15 kg bằng phiếu nhập trả lại (trong 20 kg thiếu) → thành công
    const okRes = await admin.post(`/api/ops/delivery-trips/${tripId}/shortage-resolutions`).send({
      tripDocId,
      lineId: xkLineId,
      actionType: 'sales_return',
      qty: 15,
      docDate: '2026-12-02',
      note: 'Nhận hàng hoàn trả 15kg thiếu',
    });
    expect(okRes.status).toBe(201);
    expect(okRes.body.data.followUpDocType).toBe('NK');
    expect(okRes.body.data.followUpStatus).toBe('draft');

    // Xử lý thêm 10 kg (vượt 5 kg còn lại) → chặn DELIVERY_SHORTAGE_EXCEEDED
    const overRes = await admin.post(`/api/ops/delivery-trips/${tripId}/shortage-resolutions`).send({
      tripDocId,
      lineId: xkLineId,
      actionType: 'reship_issue',
      qty: 10,
      docDate: '2026-12-02',
    });
    expect(overRes.status).toBe(422);
    expect(overRes.body.error.code).toBe('DELIVERY_SHORTAGE_EXCEEDED');

    // Kiểm tra listDeliveryTrips trả đủ thông tin thiếu & đã xử lý
    const tripsRes = await admin.get(`/api/ops/delivery-trips?warehouseId=${whId}`);
    expect(tripsRes.status).toBe(200);
    const trip = tripsRes.body.data.find((t) => t.id === tripId);
    const tLine = trip.docs[0].lines[0];
    expect(tLine.shortageQty).toBe(20);
    expect(tLine.resolvedShortageQty).toBe(15);
    expect(tLine.unresolvedShortageQty).toBe(5);
    expect(tLine.resolutions).toHaveLength(1);
  });
});
