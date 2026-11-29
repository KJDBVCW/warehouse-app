import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { openDb, closeDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { runSeed } from '../src/db/seed.js';
import { createApp } from '../src/app.js';

describe('GĐ10 – Hồ sơ & Bảo mật, Tìm kiếm thông minh AI, Tra cứu chứng từ & Dashboard', () => {
  let app;
  let admin;

  beforeEach(async () => {
    closeDb();
    const db = openDb(':memory:');
    runMigrations(db);
    runSeed(db, { adminPassword: 'admin' });
    app = createApp();
    admin = request.agent(app);
    await admin.post('/api/auth/login').send({ username: 'admin', password: 'admin' }).expect(200);
  });

  it('Cập nhật hồ sơ tài khoản, ngôn ngữ, xem nhật ký bảo mật và đăng xuất các thiết bị khác', async () => {
    // Tạo phiên đăng nhập thứ 2 trên thiết bị khác
    const device2 = request.agent(app);
    await device2.post('/api/auth/login').send({ username: 'admin', password: 'admin' }).expect(200);

    // Cập nhật hồ sơ (email, phone, language)
    const profRes = await admin
      .put('/api/auth/profile')
      .send({ fullName: 'Quản trị viên Kho', email: 'admin@nhua.vn', phone: '0909123456', language: 'vi' })
      .expect(200);
    expect(profRes.body.data.email).toBe('admin@nhua.vn');
    expect(profRes.body.data.phone).toBe('0909123456');
    expect(profRes.body.data.companyName).toBeTruthy();

    // Xem thông tin bảo mật
    const secRes = await admin.get('/api/auth/security').expect(200);
    expect(secRes.body.data.recentEvents.length).toBeGreaterThan(0);

    // Đăng xuất các thiết bị khác → thiết bị 1 vẫn dùng bình thường, thiết bị 2 bị 401
    await admin.post('/api/auth/logout-all').expect(200);
    await admin.get('/api/auth/me').expect(200);
    await device2.get('/api/auth/me').expect(401);
  });

  it('Tìm kiếm thông minh AI trả về gợi ý, nhận diện ý định và tra cứu dữ liệu thật theo quyền', async () => {
    const sug = await admin.get('/api/ai/suggestions').expect(200);
    expect(sug.body.data.basic.length).toBeGreaterThan(0);
    expect(sug.body.data.multi.length).toBeGreaterThan(0);
    expect(sug.body.data.operators.length).toBeGreaterThan(0);

    // Tạo kho, khu, ô, đơn vị, mặt hàng dưới định mức & nhập kho
    const whRes = await admin.post('/api/warehouses').send({ code: 'KAI', name: 'Kho AI', type: 'raw' }).expect(201);
    const whId = whRes.body.data.id;
    const zRes = await admin.post('/api/zones').send({ warehouseId: whId, code: 'ZA', name: 'Khu A', type: 'storage' }).expect(201);
    const bRes = await admin.post('/api/bins').send({ zoneId: zRes.body.data.id, code: 'A-01' }).expect(201);
    const uRes = await admin.post('/api/units').send({ code: 'KG', name: 'Kilogam' }).expect(201);
    const itRes = await admin
      .post('/api/items')
      .send({
        code: 'PP-AI',
        name: 'Hạt nhựa PP AI',
        itemType: 'raw',
        baseUnitId: uRes.body.data.id,
        minStock: 100,
      })
      .expect(201);

    // Nháp phiếu nhập kho để kiểm tra tra cứu chứng từ + AI
    const docRes = await admin
      .post('/api/inventory-documents')
      .send({
        docType: 'NK',
        docDate: '2026-11-28',
        postingDate: '2026-11-28',
        warehouseId: whId,
        reason: 'other',
        note: 'Nhập hạt nhựa PP AI',
        lines: [{ itemId: itRes.body.data.id, binId: bRes.body.data.id, unitId: uRes.body.data.id, qty: 20, unitCost: 30000 }],
      })
      .expect(201);
    const docNo = docRes.body.data.docNo;

    // 1. Tìm theo mã phiếu
    const sDoc = await admin.post('/api/ai/search').send({ q: docNo }).expect(200);
    expect(sDoc.body.data.intent).toBe('document_lookup');
    expect(sDoc.body.data.documents.some((d) => d.docNo === docNo)).toBe(true);

    // 2. Hỏi hàng tồn thấp dưới định mức
    const sLow = await admin.post('/api/ai/search').send({ q: 'hàng tồn thấp dưới định mức' }).expect(200);
    expect(sLow.body.data.intent).toBe('low_stock');
    expect(sLow.body.data.lowStocks.some((x) => x.itemCode === 'PP-AI')).toBe(true);

    // 3. Hỏi phiếu chờ duyệt
    const sAppr = await admin.post('/api/ai/search').send({ q: 'phiếu chờ duyệt' }).expect(200);
    expect(sAppr.body.data.intent).toBe('pending_approvals');

    // 3b. Tìm kiếm nhiều điều kiện (loai + kho + trangthai + thang)
    const sMulti = await admin.post('/api/ai/search').send({ q: 'loai:NK kho:KAI trangthai:nhap thang:11/2026' }).expect(200);
    expect(sMulti.body.data.intent).toBe('multi_condition');
    expect(sMulti.body.data.parsedConditions.length).toBe(4);
    expect(sMulti.body.data.documents.some((d) => d.docNo === docNo)).toBe(true);

    // 4. Tra cứu chứng từ toàn hệ thống (DOC_SEARCH)
    const docSearch = await admin.get(`/api/documents/quick-search?q=${encodeURIComponent(docNo)}`).expect(200);
    expect(docSearch.body.data.some((d) => d.docNo === docNo && d.docType === 'NK')).toBe(true);

    // 5. Dashboard tổng quan & Biểu đồ kho
    const dash = await admin.get('/api/dashboard/overview?days=14').expect(200);
    expect(dash.body.data.movementTrend.length).toBe(14);
    expect(dash.body.data.warehouseUtilization.some((w) => w.code === 'KAI')).toBe(true);
    expect(dash.body.data.lowStockAlerts.some((a) => a.itemCode === 'PP-AI')).toBe(true);

    const charts = await admin.get('/api/dashboard/warehouse-charts?days=30').expect(200);
    expect(charts.body.data.movementTrend.length).toBe(30);
    expect(charts.body.data.agingBuckets.length).toBe(4);
  });
});
