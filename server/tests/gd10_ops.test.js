import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import request from 'supertest';

process.env.DB_PATH = ':memory:';
process.env.JWT_SECRET = 'test-secret-gd10-ops-aging-safety-delivery-0123456789';

import { openDb, closeDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { runSeed } from '../src/db/seed.js';
import { createApp } from '../src/app.js';
import { SERVER_ROOT } from '../src/config/index.js';

const binaryParser = (res, cb) => {
  res.setEncoding('binary');
  let data = '';
  res.on('data', (c) => {
    data += c;
  });
  res.on('end', () => cb(null, Buffer.from(data, 'binary')));
};

function snapshotDataDir() {
  const dir = path.join(SERVER_ROOT, 'data');
  if (!fs.existsSync(dir)) return [];
  const walk = (cur) =>
    fs.readdirSync(cur, { withFileTypes: true }).flatMap((e) => {
      const full = path.join(cur, e.name);
      if (e.isDirectory()) return walk(full);
      const st = fs.statSync(full);
      return [`${path.relative(dir, full)}:${st.size}:${st.mtimeMs}`];
    });
  return walk(dir).sort();
}

let app;
let db;
let dataBefore;
let admin;
let staff1;
let keeper;
let accountant;
const ids = {};

async function login(username, password) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ username, password });
  expect(res.status, `Đăng nhập ${username}`).toBe(200);
  return agent;
}

async function postDoc(creator, l1, l2, payload) {
  const c = await creator.post('/api/inventory-documents').send(payload);
  expect(c.status, JSON.stringify(c.body)).toBe(201);
  const sub = await creator.post(`/api/inventory-documents/${c.body.data.id}/submit`).send({ version: c.body.data.version });
  expect(sub.status, JSON.stringify(sub.body)).toBe(200);
  const a1 = await l1.post(`/api/inventory-documents/${c.body.data.id}/approve`).send({ version: sub.body.data.version });
  expect(a1.status, JSON.stringify(a1.body)).toBe(200);
  const a2 = await l2.post(`/api/inventory-documents/${c.body.data.id}/approve`).send({ version: a1.body.data.version });
  expect(a2.status, JSON.stringify(a2.body)).toBe(200);
  return a2.body.data;
}

beforeAll(async () => {
  dataBefore = snapshotDataDir();
  db = openDb(':memory:');
  runMigrations(db);
  runSeed(db, { adminPassword: 'AdminPassword123!' });
  app = createApp();
  admin = await login('admin', 'AdminPassword123!');

  // 2 kho: K-NVL (có ngưỡng nhiệt độ 30°C, độ ẩm 65%) và K-TP (ngoài quyền staff1)
  ids.wh1 = (
    await admin.post('/api/warehouses').send({
      code: 'K-NVL',
      name: 'Kho NVL',
      type: 'raw',
      designTempMax: 30,
      designHumidityMax: 65,
    })
  ).body.data.id;
  ids.wh2 = (await admin.post('/api/warehouses').send({ code: 'K-TP', name: 'Kho TP', type: 'finished' })).body.data.id;

  ids.z1 = (
    await admin.post('/api/zones').send({
      warehouseId: ids.wh1,
      code: 'A',
      name: 'Khu hạt nhựa khô',
      type: 'storage',
      designTempMax: 30,
      designHumidityMax: 65,
    })
  ).body.data.id;
  ids.z2 = (await admin.post('/api/zones').send({ warehouseId: ids.wh2, code: 'B', name: 'Khu B', type: 'storage' })).body.data.id;

  ids.bin1 = (await admin.post('/api/bins').send({ zoneId: ids.z1, code: 'A-01' })).body.data.id;
  ids.bin2 = (await admin.post('/api/bins').send({ zoneId: ids.z2, code: 'B-01' })).body.data.id;

  ids.kg = (await admin.post('/api/units').send({ code: 'KG', name: 'Kilogam' })).body.data.id;
  ids.itemSlow = (
    await admin.post('/api/items').send({
      code: 'PP-CHAM',
      name: 'Hạt nhựa chậm luân chuyển',
      itemType: 'raw',
      baseUnitId: ids.kg,
      lotTracked: true,
      plannedCost: 30000,
    })
  ).body.data.id;
  ids.itemFast = (
    await admin.post('/api/items').send({
      code: 'PP-NHANH',
      name: 'Hạt nhựa xuất đều',
      itemType: 'raw',
      baseUnitId: ids.kg,
      lotTracked: false,
      plannedCost: 28000,
    })
  ).body.data.id;

  db.prepare("INSERT INTO lots (item_id, lot_no, mfg_date, exp_date, status) VALUES (?, 'LO-CHAM-01', '2026-01-01', '2026-11-15', 'available')").run(ids.itemSlow);
  ids.lotSlow = db.prepare("SELECT id FROM lots WHERE lot_no = 'LO-CHAM-01'").pluck().get();

  // Phân quyền user
  const roles = (await admin.get('/api/roles')).body.data;
  const staffRoleId = roles.find((r) => r.code === 'WH_STAFF').id;
  const keeperRoleId = roles.find((r) => r.code === 'STOREKEEPER').id;
  const accRoleId = roles.find((r) => r.code === 'WH_ACCOUNTANT').id;
  await admin.put(`/api/roles/${staffRoleId}/permissions`).send({
    permissions: [
      { functionCode: 'CAT_WAREHOUSE', action: 'view' },
      { functionCode: 'INV_RECEIPT', action: 'view' },
      { functionCode: 'INV_RECEIPT', action: 'create' },
      { functionCode: 'INV_ISSUE', action: 'view' },
      { functionCode: 'INV_ISSUE', action: 'create' },
      { functionCode: 'REPORT', action: 'view' },
      { functionCode: 'REPORT', action: 'export' },
    ],
  });
  await admin.put(`/api/roles/${keeperRoleId}/permissions`).send({
    permissions: [
      { functionCode: 'CAT_WAREHOUSE', action: 'view' },
      { functionCode: 'INV_RECEIPT', action: 'view' },
      { functionCode: 'INV_RECEIPT', action: 'approve' },
      { functionCode: 'INV_ISSUE', action: 'view' },
      { functionCode: 'INV_ISSUE', action: 'approve' },
    ],
  });
  await admin.put(`/api/roles/${accRoleId}/permissions`).send({
    permissions: [
      { functionCode: 'INV_RECEIPT', action: 'view' },
      { functionCode: 'INV_RECEIPT', action: 'approve' },
      { functionCode: 'INV_ISSUE', action: 'view' },
      { functionCode: 'INV_ISSUE', action: 'approve' },
    ],
  });

  const u1 = await admin.post('/api/users').send({ username: 'ops_staff1', fullName: 'NV Kho 1', password: 'Password123!', roleCodes: ['WH_STAFF'] });
  await admin.put(`/api/users/${u1.body.data.id}/warehouses`).send({ warehouseIds: [ids.wh1] });
  staff1 = await login('ops_staff1', 'Password123!');

  const uK = await admin.post('/api/users').send({ username: 'ops_keeper', fullName: 'Thủ kho', password: 'Password123!', roleCodes: ['STOREKEEPER'] });
  await admin.put(`/api/users/${uK.body.data.id}/warehouses`).send({ warehouseIds: [ids.wh1, ids.wh2] });
  keeper = await login('ops_keeper', 'Password123!');

  const uA = await admin.post('/api/users').send({ username: 'ops_acc', fullName: 'Kế toán', password: 'Password123!', roleCodes: ['WH_ACCOUNTANT'] });
  await admin.put(`/api/users/${uA.body.data.id}/warehouses`).send({ warehouseIds: [ids.wh1, ids.wh2] });
  accountant = await login('ops_acc', 'Password123!');

  // Nhập tồn từ 2026-06-01 (PP-CHAM chưa từng xuất → chậm luân chuyển & tồn > 90 ngày ở mốc 2026-11-01)
  await postDoc(staff1, keeper, accountant, {
    docType: 'NK',
    docDate: '2026-06-01',
    postingDate: '2026-06-01',
    reason: 'other',
    note: 'Nhập đầu kỳ lô chậm luân chuyển',
    warehouseId: ids.wh1,
    lines: [
      { itemId: ids.itemSlow, unitId: ids.kg, qty: 100, lotId: ids.lotSlow, binId: ids.bin1, unitCost: 30000 },
      { itemId: ids.itemFast, unitId: ids.kg, qty: 100, binId: ids.bin1, unitCost: 28000 },
    ],
  });

  // Xuất PP-NHANH ngày 2026-10-20 (để có phiếu XK posted xếp chuyến giao và PP-NHANH mới xuất gần đây)
  ids.xkPosted = await postDoc(staff1, keeper, accountant, {
    docType: 'XK',
    docDate: '2026-10-20',
    postingDate: '2026-10-20',
    reason: 'other',
    note: 'Xuất giao đơn khách hàng A',
    warehouseId: ids.wh1,
    lines: [{ itemId: ids.itemFast, unitId: ids.kg, qty: 40, binId: ids.bin1, unitCost: 0 }],
  });

  // Tạo thêm 1 phiếu XK nháp (chưa ghi sổ) để test chặn xếp chuyến
  ids.xkDraft = (
    await staff1.post('/api/inventory-documents').send({
      docType: 'XK',
      docDate: '2026-10-25',
      postingDate: '2026-10-25',
      reason: 'other',
      note: 'Phiếu XK nháp',
      warehouseId: ids.wh1,
      lines: [{ itemId: ids.itemFast, unitId: ids.kg, qty: 10, binId: ids.bin1, unitCost: 0 }],
    })
  ).body.data;
});

afterAll(() => {
  closeDb();
  expect(snapshotDataDir()).toEqual(dataBefore);
});

describe('Gói 1 + Gói 2: Tuổi tồn kho, Kiểm soát an toàn & hàng lỗi, Bàn giao ca & Giao nhận hàng', () => {
  it('Tuần 5: Báo cáo Tuổi tồn kho & Hàng chậm luân chuyển (FIFO/FEFO) trả đúng số liệu, xuất Excel và ghi nhật ký', async () => {
    const res = await staff1.get('/api/reports/stock-aging?asOfDate=2026-11-01&slowDays=60');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const data = res.body.data;
    expect(data.rows).toHaveLength(2);

    const slowRow = data.rows.find((r) => r.itemCode === 'PP-CHAM');
    const fastRow = data.rows.find((r) => r.itemCode === 'PP-NHANH');
    expect(slowRow.firstInDate).toBe('2026-06-01');
    expect(slowRow.ageDays).toBeGreaterThan(90);
    expect(slowRow.bucket).toBe('>90');
    expect(slowRow.isSlowMoving).toBe(true);
    expect(slowRow.isExpiringSoon).toBe(true); // HSD 2026-11-15 cách 2026-11-01 đúng 14 ngày
    expect(fastRow.lastOutDate).toBe('2026-10-20');
    expect(fastRow.isSlowMoving).toBe(false);

    // Xuất Excel hợp lệ (chữ ký PK\x03\x04) và ghi REPORT_AGING_EXPORT
    const xlsx = await staff1.get('/api/reports/stock-aging?asOfDate=2026-11-01&format=xlsx').buffer(true).parse(binaryParser);
    expect(xlsx.status).toBe(200);
    expect(xlsx.body.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true);
    expect(db.prepare("SELECT COUNT(*) FROM audit_logs WHERE action = 'REPORT_AGING_EXPORT'").pluck().get()).toBeGreaterThanOrEqual(1);
  });

  it('Tuần 7: Nhiệt độ/độ ẩm tự cảnh báo vượt chuẩn, Checklist PCCC bắt buộc mô tả khi không đạt, Hàng hư hỏng tự cách ly lô & xuất báo cáo Excel', async () => {
    // 1. Đo nhiệt độ 35°C (> 30°C) và độ ẩm 72% (> 65%) → tự bật isOutOfRange
    const envAlert = await staff1.post('/api/ops/env-checks').send({
      warehouseId: ids.wh1,
      zoneId: ids.z1,
      checkDate: '2026-11-01',
      shift: 'morning',
      temperature: 35,
      humidity: 72,
      note: 'Quạt thông gió lỗi',
    });
    expect(envAlert.status, JSON.stringify(envAlert.body)).toBe(201);
    expect(envAlert.body.data.isOutOfRange).toBe(true);
    expect(envAlert.body.data.alertMessage).toContain('35°C');

    // Chặn ghi đo kho ngoài quyền (BR17)
    expect(
      (await staff1.post('/api/ops/env-checks').send({ warehouseId: ids.wh2, zoneId: ids.z2, checkDate: '2026-11-01', temperature: 25 })).status,
    ).toBe(403);

    // 2. Checklist an toàn PCCC: không đạt mà bỏ trống findings → 400; có findings → 201 overallStatus = 'fail'
    const badSafety = await staff1.post('/api/ops/safety-checks').send({
      warehouseId: ids.wh1,
      checkDate: '2026-11-01',
      aisleClear: false,
      fireSafetyOk: true,
      stackingOk: true,
      housekeepingOk: true,
      findings: '',
    });
    expect(badSafety.status).toBe(400);

    const failSafety = await staff1.post('/api/ops/safety-checks').send({
      warehouseId: ids.wh1,
      checkDate: '2026-11-01',
      aisleClear: false,
      fireSafetyOk: true,
      stackingOk: true,
      housekeepingOk: true,
      findings: 'Pallet để lấn vạch lối đi khu A',
      actionPlan: 'Đã sắp xếp gọn lại cuối ca',
    });
    expect(failSafety.status).toBe(201);
    expect(failSafety.body.data.overallStatus).toBe('fail');
    expect(failSafety.body.data.actionStatus).toBe('open');
    await staff1.post(`/api/ops/safety-checks/${failSafety.body.data.id}/action`)
      .send({ status: 'closed', closureNote: 'Đã khắc phục' }).expect(403);
    await admin.post(`/api/ops/safety-checks/${failSafety.body.data.id}/action`)
      .send({ status: 'closed', closureNote: '' }).expect(400);
    const safetyClosed = await admin.post(`/api/ops/safety-checks/${failSafety.body.data.id}/action`)
      .send({ status: 'closed', closureNote: 'Đã dời pallet, kiểm tra lại lối đi thông thoáng' }).expect(200);
    expect(safetyClosed.body.data.actionStatus).toBe('closed');
    expect(safetyClosed.body.data.closureNote).toContain('kiểm tra lại');
    expect(db.prepare("SELECT COUNT(*) FROM audit_logs WHERE action = 'OPS_SAFETY_ACTION_CLOSE' AND entity_id = ?")
      .pluck().get(failSafety.body.data.id)).toBe(1);

    // 3. Báo cáo hàng hư hỏng có quarantineLot = true → tự chuyển lô sang quarantine
    const dmg = await staff1.post('/api/ops/damage-reports').send({
      warehouseId: ids.wh1,
      binId: ids.bin1,
      itemId: ids.itemSlow,
      lotId: ids.lotSlow,
      damagedQty: 25,
      severity: 'major',
      defectType: 'Bao hạt nhựa bị rách ẩm',
      quarantineLot: true,
    });
    expect(dmg.status, JSON.stringify(dmg.body)).toBe(201);
    expect(dmg.body.data.docNo).toMatch(/^HH\d{4}-\d{5}$/);
    expect(dmg.body.data.lotQuarantined).toBe(true);
    expect((await staff1.get('/api/ops/shift-board').expect(200)).body.data).toContainEqual(expect.objectContaining({
      kind: 'damage', source: dmg.body.data.docNo, path: `/warehouse/control?view=damage&warehouseId=${ids.wh1}`,
    }));
    expect(db.prepare('SELECT status FROM lots WHERE id = ?').pluck().get(ids.lotSlow)).toBe('quarantine');

    // Xử lý phiếu hàng hư hỏng
    const resolved = await staff1.post(`/api/ops/damage-reports/${dmg.body.data.id}/resolve`).send({
      resolutionNote: 'Đã chuyển sang khu chờ tái chế và dán nhãn phân loại',
    });
    expect(resolved.status).toBe(200);
    expect(resolved.body.data.status).toBe('resolved');
    expect((await staff1.get('/api/ops/shift-board').expect(200)).body.data)
      .not.toContainEqual(expect.objectContaining({ kind: 'damage', source: dmg.body.data.docNo }));

    // Xuất Excel Báo cáo kiểm soát kho tổng hợp
    const sumXlsx = await staff1.get('/api/ops/control-summary?format=xlsx').buffer(true).parse(binaryParser);
    expect(sumXlsx.status).toBe(200);
    expect(sumXlsx.body.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true);
  });

  it('Tuần 8: Bàn giao ca tự chụp tồn việc cuối ca, chặn người lập tự xác nhận (BR-HG1) và cho người ca sau xác nhận', async () => {
    const prev = await staff1.get(`/api/ops/handovers/preview?warehouseId=${ids.wh1}`);
    expect(prev.status).toBe(200);
    expect(prev.body.data.pendingDocsCount).toBeGreaterThanOrEqual(1); // có xkDraft đang nháp

    const created = await staff1.post('/api/ops/handovers').send({
      warehouseId: ids.wh1,
      handoverDate: '2026-11-01',
      fromShift: 'morning',
      toShift: 'afternoon',
      notes: 'Còn 1 phiếu XK nháp chờ kiểm đếm',
      instructions: 'Kiểm tra lại quạt thông gió khu A',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const hid = created.body.data.id;
    expect(created.body.data.docNo).toMatch(/^BG\d{4}-\d{5}$/);

    // Người lập không được tự xác nhận nhận ca
    const selfConfirm = await staff1.post(`/api/ops/handovers/${hid}/confirm`).send({ confirmNote: 'Tự nhận' });
    expect(selfConfirm.status).toBe(422);
    expect(selfConfirm.body.error.code).toBe('BR-HG1_NO_SELF_CONFIRM');

    // Thủ kho ca sau xác nhận thành công
    const okConfirm = await keeper.post(`/api/ops/handovers/${hid}/confirm`).send({ confirmNote: 'Đã tiếp nhận đủ hồ sơ ca chiều' });
    expect(okConfirm.status).toBe(200);
    expect(okConfirm.body.data.status).toBe('confirmed');
  });

  it('Tuần 6: Điều phối chuyến giao hàng gom phiếu XK đã ghi sổ, chặn XK nháp/trùng chuyến, cập nhật phát sinh & xuất báo cáo Excel', async () => {
    // 1. Chặn xếp phiếu XK nháp chưa ghi sổ (BR-DL1)
    const badTrip = await staff1.post('/api/ops/delivery-trips').send({
      warehouseId: ids.wh1,
      plannedDate: '2026-10-21',
      driverName: 'Nguyễn Văn Tài',
      inventoryDocIds: [ids.xkDraft.id],
    });
    expect(badTrip.status).toBe(422);
    expect(badTrip.body.error.code).toBe('BR-DL1_ONLY_POSTED_ISSUE');

    // 2. Tạo chuyến hợp lệ với phiếu XK đã ghi sổ
    const trip = await staff1.post('/api/ops/delivery-trips').send({
      warehouseId: ids.wh1,
      plannedDate: '2026-10-21',
      plannedTime: '08:30',
      carrierName: 'Xe tải công ty',
      driverName: 'Nguyễn Văn Tài',
      driverPhone: '0909123456',
      vehiclePlate: '51C-888.99',
      inventoryDocIds: [ids.xkPosted.id],
    });
    expect(trip.status, JSON.stringify(trip.body)).toBe(201);
    const tid = trip.body.data.id;
    expect(trip.body.data.docNo).toMatch(/^CG\d{4}-\d{5}$/);
    expect(trip.body.data.docs).toHaveLength(1);

    // 3. Chặn xếp trùng phiếu XK đã nằm trong chuyến khác (BR-DL3)
    const dup = await staff1.post('/api/ops/delivery-trips').send({
      warehouseId: ids.wh1,
      plannedDate: '2026-10-22',
      driverName: 'Tài xế 2',
      inventoryDocIds: [ids.xkPosted.id],
    });
    expect(dup.status).toBe(422);
    expect(dup.body.error.code).toBe('BR-DL3_ALREADY_ASSIGNED');

    // 4. Cập nhật tiến độ: loading → in_transit → issue (bắt buộc issueNote) → delivered
    expect((await staff1.post(`/api/ops/delivery-trips/${tid}/status`).send({ status: 'loading' })).status).toBe(200);
    expect((await staff1.post(`/api/ops/delivery-trips/${tid}/status`).send({ status: 'in_transit' })).status).toBe(200);
    expect((await staff1.post(`/api/ops/delivery-trips/${tid}/status`).send({ status: 'issue', issueNote: '' })).status).toBe(400);
    const iss = await staff1.post(`/api/ops/delivery-trips/${tid}/status`).send({
      status: 'issue',
      issueNote: 'Khách hẹn giao lại sau 14h',
      issueResolution: 'Đã điều chỉnh giờ giao thành công',
    });
    expect(iss.status).toBe(200);
    const done = await staff1.post(`/api/ops/delivery-trips/${tid}/status`).send({ status: 'delivered' });
    expect(done.status).toBe(200);
    expect(done.body.data.status).toBe('delivered');
    expect(done.body.data.docs[0].deliveryStatus).toBe('delivered');

    // 5. Báo cáo kết quả giao nhận (JSON & Excel)
    const rep = await staff1.get('/api/ops/delivery-trips/report');
    expect(rep.status).toBe(200);
    expect(rep.body.data.summary.deliveredCount).toBe(1);

    const repXlsx = await staff1.get('/api/ops/delivery-trips/report?format=xlsx').buffer(true).parse(binaryParser);
    expect(repXlsx.status).toBe(200);
    expect(repXlsx.body.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true);
  });

  it('Nâng cấp migration 016_ → 017_ sạch khóa ngoại và toàn vẹn CSDL', () => {
    const oldDb = new Database(':memory:');
    oldDb.pragma('foreign_keys = ON');
    oldDb.exec(`
      CREATE TABLE schema_migrations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
    `);
    const migDir = path.join(SERVER_ROOT, 'src', 'db', 'migrations');
    const files = fs
      .readdirSync(migDir)
      .filter((f) => f.endsWith('.sql') && f <= '016_gd10_qr_webcam_image.sql')
      .sort();
    for (const f of files) {
      const sql = fs.readFileSync(path.join(migDir, f), 'utf8');
      const fkOff = /--\s*PRAGMA\s+foreign_keys\s*=\s*OFF/i.test(sql);
      if (fkOff) oldDb.pragma('foreign_keys = OFF');
      oldDb.exec(sql);
      if (fkOff) oldDb.pragma('foreign_keys = ON');
      oldDb.prepare('INSERT INTO schema_migrations (name) VALUES (?)').run(f);
    }

    const applied = runMigrations(oldDb);
    expect(applied).toContain('017_gd10_ops_aging_safety_delivery_handover.sql');
    expect(oldDb.pragma('foreign_key_check')).toEqual([]);
    expect(oldDb.pragma('integrity_check', { simple: true })).toBe('ok');
    oldDb.close();
  });
});
