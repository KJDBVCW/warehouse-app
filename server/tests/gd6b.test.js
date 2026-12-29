import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { openDb, closeDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { runSeed } from '../src/db/seed.js';
import { createApp } from '../src/app.js';
import { SERVER_ROOT, config } from '../src/config/index.js';
import { calcSuggestedMaxPacks, calcPackCount } from '../src/core/pog.js';
import { MISA_GUIDE_URL } from '../src/modules/layout/excelLayout.js';

let app;
let db;
let admin;
let staff;
let keeper;
let accountant;
let restricted;

const ids = {};
let dataDirSnapshotBefore = [];

const binaryParser = (res, callback) => {
  res.setEncoding('binary');
  let data = '';
  res.on('data', (chunk) => {
    data += chunk;
  });
  res.on('end', () => callback(null, Buffer.from(data, 'binary')));
};

function snapshotServerData() {
  const dir = path.join(SERVER_ROOT, 'data');
  if (!fs.existsSync(dir)) return [];
  const list = [];
  const walk = (p) => {
    for (const ent of fs.readdirSync(p, { withFileTypes: true })) {
      const full = path.join(p, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (!/\.sqlite-(wal|shm|journal)$/i.test(ent.name)) {
        list.push(`${path.relative(dir, full)}:${fs.statSync(full).size}`);
      }
    }
  };
  walk(dir);
  return list.sort();
}

async function loginAs(username, password) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ username, password });
  expect(res.status, `login ${username}`).toBe(200);
  return agent;
}

async function grantRolePerms(roleCode, perms) {
  const roles = (await admin.get('/api/roles')).body.data;
  const role = roles.find((r) => r.code === roleCode);
  const current = (await admin.get(`/api/roles/${role.id}`)).body.data.permissions;
  const merged = [...current];
  for (const p of perms) {
    if (!merged.some((x) => x.functionCode === p.functionCode && x.action === p.action)) merged.push(p);
  }
  const r = await admin.put(`/api/roles/${role.id}/permissions`).send({ permissions: merged });
  expect(r.status).toBe(200);
}

async function mkUser(username, fullName, roleCodes, warehouseIds) {
  const res = await admin.post('/api/users').send({ username, fullName, password: 'Password123', roleCodes });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const uid = res.body.data.id;
  await admin.put(`/api/users/${uid}/warehouses`).send({ warehouseIds });
  return loginAs(username, 'Password123');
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
  dataDirSnapshotBefore = snapshotServerData();
  db = openDb(':memory:');
  runMigrations(db);
  runSeed(db, { adminPassword: 'AdminPassword1' });
  app = createApp();
  admin = await loginAs('admin', 'AdminPassword1');

  // Kho: NVL (có layout POG), Thành phẩm, Kho xử lý, Kho tái chế, Kho hủy, Kho hàng mới
  ids.whRaw = (
    await admin.post('/api/warehouses').send({
      code: 'K-NVL',
      name: 'Kho Nguyên vật liệu',
      type: 'raw',
      lengthCm: 1000,
      widthCm: 800,
      storageConditions: ['dry', 'no_sun_heat'],
      designTempMax: 28,
      designHumidityMax: 60,
      doors: [{ type: 'in', label: 'Cửa nhập', wall: 'top', offsetCm: 100, widthCm: 200 }],
    })
  ).body.data.id;

  ids.whFin = (
    await admin.post('/api/warehouses').send({
      code: 'K-TP',
      name: 'Kho Thành phẩm',
      type: 'finished',
      lengthCm: 1000,
      widthCm: 600,
    })
  ).body.data.id;

  ids.whProc = (
    await admin.post('/api/warehouses').send({
      code: 'K-XL',
      name: 'Kho Xử lý',
      type: 'processing',
      storageConditions: ['dry', 'no_sun_heat'],
      designTempMax: 25,
      designHumidityMax: 60,
    })
  ).body.data.id;

  ids.whRec = (
    await admin.post('/api/warehouses').send({
      code: 'K-TC',
      name: 'Kho Tái chế',
      type: 'recycling',
    })
  ).body.data.id;

  ids.whDisp = (
    await admin.post('/api/warehouses').send({
      code: 'K-HUY',
      name: 'Kho Hủy',
      type: 'disposal',
    })
  ).body.data.id;

  ids.whNew = (
    await admin.post('/api/warehouses').send({
      code: 'K-MOI',
      name: 'Kho Hàng mới',
      type: 'new_items',
      storageConditions: ['dry', 'no_sun_heat'],
      designTempMax: 25,
      designHumidityMax: 60,
    })
  ).body.data.id;

  // Khu & Ô
  ids.zRawA = (
    await admin.post('/api/zones').send({
      warehouseId: ids.whRaw,
      code: 'A',
      name: 'Khu lưu trữ A',
      type: 'storage',
      xCm: 0,
      yCm: 0,
      lengthCm: 600,
      widthCm: 600,
      storageConditions: ['dry'],
      designTempMax: 25,
      designHumidityMax: 55,
    })
  ).body.data.id;

  ids.zRawRecv = (
    await admin.post('/api/zones').send({
      warehouseId: ids.whRaw,
      code: 'NH',
      name: 'Khu nhận hàng tạm',
      type: 'receiving',
      xCm: 600,
      yCm: 0,
      lengthCm: 400,
      widthCm: 400,
      storageConditions: ['dry'],
      designTempMax: 25,
      designHumidityMax: 55,
    })
  ).body.data.id;
  ids.binRecv = (
    await admin.post('/api/bins').send({
      zoneId: ids.zRawRecv,
      code: 'NH-01',
      binType: 'floor',
      xCm: 650,
      yCm: 100,
      widthCm: 150,
      depthCm: 150,
    })
  ).body.data.id;

  ids.zFinA = (await admin.post('/api/zones').send({ warehouseId: ids.whFin, code: 'F', name: 'Khu F', type: 'storage', xCm: 0, yCm: 0, lengthCm: 600, widthCm: 400 })).body.data.id;
  ids.binFinFloor = (await admin.post('/api/bins').send({ zoneId: ids.zFinA, code: 'F-SAN-01', binType: 'floor' })).body.data.id;

  ids.zProc = (await admin.post('/api/zones').send({ warehouseId: ids.whProc, code: 'P', name: 'Khu xử lý', type: 'storage' })).body.data.id;
  ids.binProc = (await admin.post('/api/bins').send({ zoneId: ids.zProc, code: 'XL-01' })).body.data.id;

  ids.zRec = (await admin.post('/api/zones').send({ warehouseId: ids.whRec, code: 'R', name: 'Khu tái chế', type: 'scrap' })).body.data.id;
  ids.binRec = (await admin.post('/api/bins').send({ zoneId: ids.zRec, code: 'TC-01' })).body.data.id;

  ids.zDisp = (await admin.post('/api/zones').send({ warehouseId: ids.whDisp, code: 'D', name: 'Khu hủy', type: 'storage' })).body.data.id;
  ids.binDisp = (await admin.post('/api/bins').send({ zoneId: ids.zDisp, code: 'HUY-01' })).body.data.id;

  ids.zNew = (await admin.post('/api/zones').send({ warehouseId: ids.whNew, code: 'M', name: 'Khu hàng mới', type: 'storage' })).body.data.id;
  ids.binNew = (await admin.post('/api/bins').send({ zoneId: ids.zNew, code: 'MOI-01' })).body.data.id;

  // ĐVT & Vật tư
  ids.kg = (await admin.post('/api/units').send({ code: 'KG', name: 'Kilogram' })).body.data.id;
  ids.cai = (await admin.post('/api/units').send({ code: 'CAI', name: 'Cái' })).body.data.id;

  // Vật tư 1: Hạt nhựa PP có đủ quy cách đóng gói (bao 25 kg, 60×40×30 cm, maxStack = 4) + yêu cầu khô ráo <= 25°C
  ids.itemBag = (
    await admin.post('/api/items').send({
      code: 'PP-BAO25',
      name: 'Hạt nhựa PP bao 25kg',
      itemType: 'raw',
      baseUnitId: ids.kg,
      lotTracked: true,
      plannedCost: 30000,
      storageConditions: ['dry'],
      maxTemp: 25,
      packType: 'bag',
      packQty: 25,
      packLengthCm: 60,
      packWidthCm: 40,
      packHeightCm: 30,
      packWeightKg: 25,
      packMaxStack: 4,
      packOrientation: 'flat',
    })
  ).body.data.id;

  // Vật tư 2: Hàng mới chưa khai báo quy cách đóng gói (để test BR-PG0 & Kho hàng mới)
  ids.itemNoPack = (
    await admin.post('/api/items').send({
      code: 'VT-MOI',
      name: 'Vật tư mới chưa có quy cách',
      itemType: 'raw',
      baseUnitId: ids.kg,
      lotTracked: false,
      plannedCost: 20000,
    })
  ).body.data.id;

  // Vật tư 3: Có quy cách nhưng chưa gán POG ở K-NVL
  ids.itemBox = (
    await admin.post('/api/items').send({
      code: 'THUNG-50',
      name: 'Phụ gia thùng 50 cái',
      itemType: 'raw',
      baseUnitId: ids.cai,
      lotTracked: false,
      plannedCost: 5000,
      packType: 'box',
      packQty: 50,
      packLengthCm: 50,
      packWidthCm: 40,
      packHeightCm: 30,
      packWeightKg: 12,
      packMaxStack: 3,
      packOrientation: 'upright',
    })
  ).body.data.id;

  ids.ncc = (await admin.post('/api/partners').send({ code: 'NCC-6B', name: 'NCC Nhựa', isSupplier: true })).body.data.id;
  ids.kh = (await admin.post('/api/partners').send({ code: 'KH-6B', name: 'KH Nhựa', isCustomer: true })).body.data.id;

  // Kỳ mở 2026-09
  db.prepare("INSERT OR IGNORE INTO periods (year, month, lock_status) VALUES (2026, 9, 'open')").run();

  // Quyền & Người dùng
  await grantRolePerms('WH_STAFF', [
    { functionCode: 'CAT_WAREHOUSE', action: 'view' },
    { functionCode: 'INV_RECEIPT', action: 'view' },
    { functionCode: 'INV_RECEIPT', action: 'create' },
    { functionCode: 'INV_RECEIPT', action: 'update' },
    { functionCode: 'INV_ISSUE', action: 'view' },
    { functionCode: 'INV_ISSUE', action: 'create' },
    { functionCode: 'INV_ISSUE', action: 'update' },
    { functionCode: 'INV_TRANSFER', action: 'view' },
    { functionCode: 'INV_TRANSFER', action: 'create' },
    { functionCode: 'INV_TRANSFER', action: 'update' },
    { functionCode: 'STOCKTAKE', action: 'view' },
    { functionCode: 'STOCKTAKE', action: 'create' },
    { functionCode: 'STOCKTAKE', action: 'update' },
    { functionCode: 'REPORT', action: 'print' },
  ]);
  await grantRolePerms('STOREKEEPER', [
    { functionCode: 'CAT_WAREHOUSE', action: 'view' },
    { functionCode: 'CAT_WAREHOUSE', action: 'update' },
    { functionCode: 'INV_RECEIPT', action: 'view' },
    { functionCode: 'INV_RECEIPT', action: 'approve' },
    { functionCode: 'INV_ISSUE', action: 'view' },
    { functionCode: 'INV_ISSUE', action: 'approve' },
    { functionCode: 'INV_TRANSFER', action: 'view' },
    { functionCode: 'INV_TRANSFER', action: 'update' },
    { functionCode: 'INV_TRANSFER', action: 'approve' },
    { functionCode: 'STOCKTAKE', action: 'view' },
    { functionCode: 'STOCKTAKE', action: 'approve' },
    { functionCode: 'REPORT', action: 'print' },
  ]);
  await grantRolePerms('WH_ACCOUNTANT', [
    { functionCode: 'CAT_WAREHOUSE', action: 'view' },
    { functionCode: 'INV_RECEIPT', action: 'view' },
    { functionCode: 'INV_RECEIPT', action: 'approve' },
    { functionCode: 'INV_ISSUE', action: 'view' },
    { functionCode: 'INV_ISSUE', action: 'approve' },
    { functionCode: 'INV_TRANSFER', action: 'view' },
    { functionCode: 'INV_TRANSFER', action: 'approve' },
    { functionCode: 'REPORT', action: 'print' },
  ]);

  const allWhs = [ids.whRaw, ids.whFin, ids.whProc, ids.whRec, ids.whDisp, ids.whNew];
  staff = await mkUser('staff6b', 'NV Kho 6B', ['WH_STAFF'], allWhs);
  keeper = await mkUser('keeper6b', 'Thủ kho 6B', ['STOREKEEPER'], allWhs);
  accountant = await mkUser('acc6b', 'KT Kho 6B', ['WH_ACCOUNTANT'], allWhs);
  restricted = await mkUser('rest6b', 'NV chỉ K-TP', ['WH_STAFF'], [ids.whFin]);
});

afterAll(() => {
  closeDb();
  expect(snapshotServerData()).toEqual(dataDirSnapshotBefore);
});

describe('GĐ6B-H1 & H2: Đã gỡ sạch cảm biến và Microsoft 365 + điểm nhỏ migrate.js', () => {
  it('không còn bảng cảm biến / M365, route trả 404, config không còn ms365', async () => {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all();
    for (const removed of [
      'sensor_devices',
      'sensor_readings',
      'manual_reading_tasks',
      'sensor_signal_events',
      'ms365_user_tokens',
      'warehouse_excel_links',
    ]) {
      expect(tables).not.toContain(removed);
    }
    expect(config.ms365).toBeUndefined();
    const envExample = fs.readFileSync(path.join(SERVER_ROOT, '.env.example'), 'utf8');
    expect(envExample).not.toContain('MS365_');

    expect((await admin.get('/api/sensor-devices')).status).toBe(404);
    expect((await admin.post('/api/sensor-readings').send({})).status).toBe(404);
    expect((await admin.get('/api/ms365/status')).status).toBe(404);
    expect((await admin.post('/api/layout/generate/commit').send({})).status).toBe(404);
  });

  it('nâng cấp CSDL từ main (011_) qua 012_ và 013_ an toàn, khóa ngoại sạch', () => {
    // Mở một DB tạm thứ 2 để kiểm tra đường nâng cấp thực tế từ dữ liệu cũ có kho scrap & khu quarantine
    const Database = db.constructor;
    const oldDb = new Database(':memory:');
    oldDb.pragma('foreign_keys = ON');
    const migDir = path.join(SERVER_ROOT, 'src', 'db', 'migrations');
    const files = fs.readdirSync(migDir).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort();

    // Chạy tới 011_
    oldDb.exec("CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT '')");
    for (const f of files.filter((x) => x <= '011_z')) {
      oldDb.exec(fs.readFileSync(path.join(migDir, f), 'utf8'));
      oldDb.prepare('INSERT INTO schema_migrations (name) VALUES (?)').run(f);
    }
    // Chèn dữ liệu cũ kiểu main: kho scrap + khu quarantine + ô
    oldDb.prepare("INSERT INTO warehouses (code, name, type) VALUES ('K-OLD', 'Kho phế liệu cũ', 'scrap')").run();
    const whId = oldDb.prepare("SELECT id FROM warehouses WHERE code = 'K-OLD'").pluck().get();
    oldDb.prepare("INSERT INTO zones (warehouse_id, code, name, type) VALUES (?, 'CL', 'Khu cách ly cũ', 'quarantine')").run(whId);
    const zId = oldDb.prepare("SELECT id FROM zones WHERE code = 'CL'").pluck().get();
    oldDb.prepare("INSERT INTO bins (zone_id, warehouse_id, code) VALUES (?, ?, 'CL-01')").run(zId, whId);

    // Nâng cấp bằng runMigrations (áp 012_ và 013_)
    const applied = runMigrations(oldDb);
    expect(applied).toContain('012_gd6b_layout_qr_storage_sensors.sql');
    expect(applied).toContain('013_gd6b_lan2_pog_factory_cleanup.sql');
    expect(oldDb.pragma('foreign_keys', { simple: true })).toBe(1);
    expect(oldDb.pragma('foreign_key_check')).toEqual([]);
    expect(oldDb.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(oldDb.prepare("SELECT type FROM warehouses WHERE code = 'K-OLD'").pluck().get()).toBe('scrap');
    expect(oldDb.prepare("SELECT type FROM zones WHERE code = 'CL'").pluck().get()).toBe('quarantine');
    oldDb.close();
  });
});

describe('GĐ6B-H5 → GĐ6D: Bỏ kéo thả PUT /layout/factory, thay bằng tải Excel khuôn viên 1 m/ô', () => {
  it('PUT /api/layout/factory trả 404 (đã bỏ kéo thả ở GĐ6D); GET /api/layout/overview vẫn hoạt động', async () => {
    const res = await keeper.put('/api/layout/factory').send({ siteLengthCm: 12000, siteWidthCm: 8000 });
    expect(res.status).toBe(404);
    const ov = await keeper.get('/api/layout/overview');
    expect(ov.status).toBe(200);
    expect(ov.body.data.warehouses.length).toBeGreaterThanOrEqual(3);
  });
});

describe('GĐ6B-A4 mới & Phần C mới: Tự sinh chỉ xuất Excel; vẽ Excel 50cm/ô & tải lên đối chiếu', () => {
  let generatedBuf;

  it('A4 tự sinh xem trước & xuất tệp Excel đúng mẫu (có link MISA), KHÔNG ghi gì vào CSDL', async () => {
    const genPayload = {
      warehouseId: ids.whRaw,
      zoneId: ids.zRawA,
      warehouseLengthCm: 1000,
      warehouseWidthCm: 800,
      rackLengthCm: 250,
      rackDepthCm: 100,
      rackHeightCm: 300,
      levels: 2,
      baysPerLevel: 2,
      binWidthCm: 120,
      binDepthCm: 100,
      binHeightCm: 150,
      aisleWidthCm: 150,
      orientation: 'horizontal',
      pogItemIds: [ids.itemBag],
    };

    const prev = await keeper.post('/api/layout/generate/preview').send(genPayload);
    expect(prev.status, JSON.stringify(prev.body)).toBe(200);
    expect(prev.body.data.rackCount).toBeGreaterThanOrEqual(2);
    expect(prev.body.data.binCount).toBe(prev.body.data.rackCount * 4);

    // Xuất tệp Excel
    const expRes = await keeper
      .post('/api/layout/generate/excel')
      .send(genPayload)
      .buffer(true)
      .parse(binaryParser);
    expect(expRes.status).toBe(200);
    generatedBuf = expRes.body;

    // Kiểm tra CSDL vẫn CHƯA có kệ nào (A4 tuyệt đối không ghi DB)
    const rackCountInDb = db.prepare('SELECT COUNT(*) FROM racks WHERE warehouse_id = ?').pluck().get(ids.whRaw);
    expect(rackCountInDb).toBe(0);

    // Kiểm tra workbook có đủ 5 sheet và link hướng dẫn MISA
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(generatedBuf);
    const names = wb.worksheets.map((w) => w.name);
    expect(names).toEqual(['Hướng dẫn', 'Mặt bằng', 'Kệ', 'Ô sàn', 'POG']);
    let hasMisa = false;
    wb.getWorksheet('Hướng dẫn').eachRow((row) => {
      row.eachCell((c) => {
        if (JSON.stringify(c.value ?? '').includes(MISA_GUIDE_URL)) hasMisa = true;
      });
    });
    expect(hasMisa).toBe(true);
  });

  it('Phần C: tải lên tệp lỗi (lệch Mặt bằng ↔ Kệ) → từ chối kèm địa chỉ Sheet!Cell, vẫn lưu tệp lịch sử; tải lên tệp đúng → xem trước → xác nhận ghi nguyên tử', async () => {
    // 1. Tải tệp mẫu
    const tpl = await keeper.get(`/api/layout/excel-template?warehouseId=${ids.whRaw}`).buffer(true).parse(binaryParser);
    expect(tpl.status).toBe(200);

    // 2. Tạo bản lỗi: xóa dòng kệ cuối ở sheet Kệ → lệch giữa Mặt bằng và Kệ
    const badWb = new ExcelJS.Workbook();
    await badWb.xlsx.load(generatedBuf);
    const rackWs = badWb.getWorksheet('Kệ');
    rackWs.spliceRows(2, 1);
    const badBuf = Buffer.from(await badWb.xlsx.writeBuffer());

    const badUp = await keeper
      .post(`/api/layout/warehouses/${ids.whRaw}/excel-upload`)
      .attach('file', badBuf, 'so-do-loi.xlsx');
    expect(badUp.status, JSON.stringify(badUp.body)).toBe(200);
    expect(badUp.body.data.status).toBe('rejected');
    expect(badUp.body.data.canConfirm).toBe(false);
    expect(badUp.body.data.errors.some((e) => e.address.startsWith('Mặt bằng!') && e.message.includes('không có trong sheet Kệ'))).toBe(true);

    // Không cho xác nhận lần tải bị từ chối
    const tryConfirmBad = await keeper.post(`/api/layout/warehouses/${ids.whRaw}/excel-upload/${badUp.body.data.importId}/confirm`);
    expect(tryConfirmBad.status).toBe(422);

    // Tải lại được tệp gốc đã bị từ chối
    const dlBad = await keeper
      .get(`/api/layout/warehouses/${ids.whRaw}/excel-uploads/${badUp.body.data.importId}/download`)
      .buffer(true)
      .parse(binaryParser);
    expect(dlBad.status).toBe(200);
    expect(dlBad.body.length).toBeGreaterThan(1000);

    // 3. Tải lên tệp đúng (từ A4) → xem trước → xác nhận áp dụng
    // Đặt lại sheet POG: chỉ gán POG cho A-01-01-01 (max=16, min=4) và A-01-01-02 (max=16, min=0) để dễ test Phần G
    const okWb = new ExcelJS.Workbook();
    await okWb.xlsx.load(generatedBuf);
    okWb.removeWorksheet('POG');
    const pogWs = okWb.addWorksheet('POG');
    pogWs.addRow(['Mã ô *', 'Mã hàng *', 'Ưu tiên', 'Tối đa kiện', 'Tối thiểu kiện']);
    pogWs.addRow(['A-01-01-01', 'PP-BAO25', 1, 16, 4]);
    pogWs.addRow(['A-01-01-02', 'PP-BAO25', 2, 16, 0]);
    const okBuf = Buffer.from(await okWb.xlsx.writeBuffer());

    const up = await keeper
      .post(`/api/layout/warehouses/${ids.whRaw}/excel-upload`)
      .attach('file', okBuf, 'so-do-chuan.xlsx');
    expect(up.status, JSON.stringify(up.body)).toBe(200);
    expect(up.body.data.status, JSON.stringify(up.body.data.errors)).toBe('preview');
    expect(up.body.data.canConfirm).toBe(true);
    expect(up.body.data.diff.racksCount).toBeGreaterThanOrEqual(2);

    const conf = await keeper.post(`/api/layout/warehouses/${ids.whRaw}/excel-upload/${up.body.data.importId}/confirm`);
    expect(conf.status, JSON.stringify(conf.body)).toBe(200);
    expect(conf.body.data.racksCount).toBeGreaterThanOrEqual(2);

    const hist = await keeper.get(`/api/layout/warehouses/${ids.whRaw}/excel-uploads`);
    expect(hist.status).toBe(200);
    expect(hist.body.data.length).toBeGreaterThanOrEqual(2);
    expect(hist.body.data[0].status).toBe('applied');
    expect(hist.body.data[1].status).toBe('rejected');

    // Lưu id các ô vừa sinh để dùng cho các test Phần G, H3, H4
    ids.binA11 = db.prepare("SELECT id FROM bins WHERE warehouse_id = ? AND code = 'A-01-01-01'").pluck().get(ids.whRaw);
    ids.binA12 = db.prepare("SELECT id FROM bins WHERE warehouse_id = ? AND code = 'A-01-01-02'").pluck().get(ids.whRaw);
    ids.binA21 = db.prepare("SELECT id FROM bins WHERE warehouse_id = ? AND code = 'A-01-02-01'").pluck().get(ids.whRaw);
    ids.binA22 = db.prepare("SELECT id FROM bins WHERE warehouse_id = ? AND code = 'A-01-02-02'").pluck().get(ids.whRaw);
    expect(ids.binA11).toBeTruthy();
    expect(ids.binA12).toBeTruthy();
    expect(ids.binA21).toBeTruthy();
  });
});

describe('GĐ6B-Phần G (G1–G7): POG có chức năng thật, Kho hàng mới, Bổ sung hàng, Báo cáo tuân thủ & H3/H4', () => {
  it('G1 & G2: công thức gợi ý sức chứa 2 hướng xoay + giới hạn số lớp; chặn BR-PG0 và sửa tối đa > gợi ý', async () => {
    // Bin 120×100×150 cm, kiện 60×40×30 cm, maxStack = 4:
    // layers = min(floor(150/30)=5, 4) = 4
    // opt1 = floor(120/40)*floor(100/60)*4 = 3*1*4 = 12
    // opt2 = floor(120/60)*floor(100/40)*4 = 2*2*4 = 16  => suggested = 16
    const sug = calcSuggestedMaxPacks(
      { width_cm: 120, depth_cm: 100, height_cm: 150 },
      { pack_length_cm: 60, pack_width_cm: 40, pack_height_cm: 30, pack_max_stack: 4 },
    );
    expect(sug).toBe(16);
    // Kiện lẻ tính 1 kiện (26 kg / 25 kg = 2 kiện)
    expect(calcPackCount(26000, 25000)).toBe(2);
    expect(calcPackCount(25000, 25000)).toBe(1);

    // Chặn gán POG cho mặt hàng chưa khai báo quy cách đóng gói (BR-PG0)
    const noPackPog = await keeper.put(`/api/layout/bins/${ids.binA21}/pog`).send({
      items: [{ itemId: ids.itemNoPack, priority: 1 }],
    });
    expect(noPackPog.status).toBe(422);
    expect(noPackPog.body.error.code).toBe('BR-PG0_PACKAGING_REQUIRED');

    // Chặn sửa tối đa > gợi ý (17 > 16)
    const overSug = await keeper.put(`/api/layout/bins/${ids.binA11}/pog`).send({
      items: [{ itemId: ids.itemBag, priority: 1, maxPacks: 17, minPacks: 4 }],
    });
    expect(overSug.status).toBe(422);
    expect(overSug.body.error.code).toBe('BR-PG1_MAX_PACKS_EXCEEDED_SUGGESTED');
  });

  it('G3: chặn ngoài POG (BR-PG2) & vượt sức chứa theo kiện (BR-PG1); ngoại lệ khu nhận hàng; tồn cũ sai POG vẫn xuất được', async () => {
    // 1. Cất vào ô lưu trữ không có POG (A-01-02-01) → BR-PG2_NOT_IN_POG + gợi ý ô POG còn chỗ
    const notInPog = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      reason: 'other',
      docDate: '2026-09-02',
      warehouseId: ids.whRaw,
      note: 'Thử nhập ngoài POG',
      lines: [{ itemId: ids.itemBag, unitId: ids.kg, qty: 200, binId: ids.binA21, unitCost: 30000, newLot: { lotNo: 'L-POG-1', expDate: '2027-09-01' } }],
    });
    expect(notInPog.status).toBe(422);
    expect(notInPog.body.error.code).toBe('BR-PG2_NOT_IN_POG');
    expect(notInPog.body.error.message).toContain('A-01-01-01');

    // 2. Cất vượt sức chứa 16 kiện (401 kg = 17 kiện > 16) → BR-PG1_BIN_CAPACITY_EXCEEDED
    const overCap = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      reason: 'other',
      docDate: '2026-09-02',
      warehouseId: ids.whRaw,
      note: 'Thử nhập quá sức chứa 16 kiện',
      lines: [{ itemId: ids.itemBag, unitId: ids.kg, qty: 401, binId: ids.binA11, unitCost: 30000, newLot: { lotNo: 'L-POG-1', expDate: '2027-09-01' } }],
    });
    expect(overCap.status).toBe(422);
    expect(overCap.body.error.code).toBe('BR-PG1_BIN_CAPACITY_EXCEEDED');

    // 3. Nhập vào khu nhận hàng tạm (NH-01, không áp POG) → thành công dù không có POG
    const recvOk = await postDoc(staff, keeper, accountant, {
      docType: 'NK',
      reason: 'other',
      docDate: '2026-09-02',
      warehouseId: ids.whRaw,
      note: 'Nhập khu nhận hàng tạm (ngoại lệ G3)',
      lines: [{ itemId: ids.itemNoPack, unitId: ids.kg, qty: 100, binId: ids.binRecv, unitCost: 20000 }],
    });
    expect(recvOk.status).toBe('posted');

    // 4. Nhập đúng POG vào A-01-01-01 (200 kg = 8 bao) và A-01-01-02 (300 kg = 12 bao, dự trữ)
    await postDoc(staff, keeper, accountant, {
      docType: 'NK',
      reason: 'other',
      docDate: '2026-09-02',
      warehouseId: ids.whRaw,
      note: 'Nhập đúng POG vào 2 ô kệ A-01',
      lines: [
        { itemId: ids.itemBag, unitId: ids.kg, qty: 200, binId: ids.binA11, unitCost: 30000, newLot: { lotNo: 'L-EARLY', expDate: '2027-01-01' } },
        { itemId: ids.itemBag, unitId: ids.kg, qty: 300, binId: ids.binA12, unitCost: 30000, newLot: { lotNo: 'L-LATE', expDate: '2027-06-01' } },
      ],
    });
    ids.lotEarly = db.prepare("SELECT id FROM lots WHERE item_id = ? AND lot_no = 'L-EARLY'").pluck().get(ids.itemBag);
    ids.lotLate = db.prepare("SELECT id FROM lots WHERE item_id = ? AND lot_no = 'L-LATE'").pluck().get(ids.itemBag);

    // 5. Mô phỏng tồn cũ sai POG tại A-01-02-01 (hàng nằm sẵn trước khi áp POG) → kiểm tra xuất ra KHÔNG bị chặn, và báo cáo tuân thủ G6 phát hiện!
    // Gán tạm POG cho itemBox vào A-01-02-01 rồi nhập, sau đó xóa POG đi (mô phỏng tồn cũ sai POG hợp lệ qua API)
    await keeper.put(`/api/layout/bins/${ids.binA21}/pog`).send({ items: [{ itemId: ids.itemBox, priority: 1 }] });
    await postDoc(staff, keeper, accountant, {
      docType: 'NK',
      reason: 'other',
      docDate: '2026-09-02',
      warehouseId: ids.whRaw,
      note: 'Tồn cũ trước khi gỡ POG',
      lines: [{ itemId: ids.itemBox, unitId: ids.cai, qty: 100, binId: ids.binA21, unitCost: 5000 }],
    });
    await keeper.put(`/api/layout/bins/${ids.binA21}/pog`).send({ items: [] });

    // Xuất 20 cái từ tồn cũ sai POG → KHÔNG bị chặn
    const issueLegacy = await postDoc(staff, keeper, accountant, {
      docType: 'XK',
      reason: 'other',
      docDate: '2026-09-03',
      warehouseId: ids.whRaw,
      note: 'Xuất tồn cũ sai POG',
      lines: [{ itemId: ids.itemBox, unitId: ids.cai, qty: 20, binId: ids.binA21 }],
    });
    expect(issueLegacy.status).toBe('posted');
  });

  it('H3 & H4: kệ 50–75% tô màu theo mức đầy (không bị ghi đè bởi cảnh báo), khối hàng planogram đúng số kiện thực có', async () => {
    // Khóa ô A-01-02-02 (tạo cảnh báo trên kệ A-01) trong khi kệ A-01 đang dùng 3/4 ô = 75% (< 80% → medium)
    await keeper.post(`/api/bins/${ids.binA22}/status`).send({ status: 'locked' });
    const fp = (await keeper.get(`/api/layout/warehouses/${ids.whRaw}`)).body.data;
    const rackA1 = fp.racks.find((r) => r.code === 'A-01');
    expect(rackA1.usedBins).toBe(3);
    expect(rackA1.fillPct).toBe(75);
    // H3: 75% phải là 'medium' (Đang dùng 40–79%), KHÔNG được biến thành 'nearly_full' hay 'locked'!
    expect(rackA1.fillLevelStatus).toBe('medium');
    expect(rackA1.alerts.hasLockedBin).toBe(true);

    // H4: Ô A-01-01-01 (200 kg / 25 kg = 8 bao) và A-01-01-02 (300 kg / 25 kg = 12 bao) có số khối khác nhau đúng tỷ lệ
    const b11 = rackA1.bins.find((b) => b.code === 'A-01-01-01');
    const b12 = rackA1.bins.find((b) => b.code === 'A-01-01-02');
    expect(b11.stocks[0].shape).toBe('bag');
    expect(b11.stocks[0].packCount).toBe(8);
    expect(b11.stocks[0].blockCount).toBe(8);
    expect(b12.stocks[0].packCount).toBe(12);
    expect(b12.stocks[0].blockCount).toBe(12);
    expect(b11.emptyPackSlots).toBe(8); // max 16 - 8

    // Mở khóa lại ô A-01-02-02
    await keeper.post(`/api/bins/${ids.binA22}/status`).send({ status: 'active' });
  });

  it('G5: xuất dưới mức tối thiểu tự tạo 1 việc bổ sung (không trùng, gợi ý ô nguồn FEFO) → bổ sung bằng B6 tự đóng', async () => {
    // Ô A-01-01-01 đang có 8 bao (200 kg), min_packs = 4, max_packs = 16.
    // Xuất 150 kg (6 bao) → còn 50 kg (2 bao < 4) → tự tạo 1 việc bổ sung (cần thêm 14 bao) gợi ý ô nguồn A-01-01-02
    await postDoc(staff, keeper, accountant, {
      docType: 'XK',
      reason: 'other',
      docDate: '2026-09-04',
      warehouseId: ids.whRaw,
      note: 'Xuất kéo tồn A-01-01-01 xuống dưới min',
      lines: [{ itemId: ids.itemBag, unitId: ids.kg, qty: 150, binId: ids.binA11, lotId: ids.lotEarly }],
    });

    const tasks1 = (await keeper.get(`/api/layout/replenishment-tasks?warehouseId=${ids.whRaw}&status=open`)).body.data;
    expect(tasks1.length).toBe(1);
    expect(tasks1[0].binCode).toBe('A-01-01-01');
    expect(tasks1[0].currentPacks).toBe(2);
    expect(tasks1[0].neededPacks).toBe(14);
    expect(tasks1[0].suggestedSourceBinCode).toBe('A-01-01-02');

    // Xuất tiếp 25 kg nữa từ cùng ô → KHÔNG tạo trùng việc bổ sung
    await postDoc(staff, keeper, accountant, {
      docType: 'XK',
      reason: 'other',
      docDate: '2026-09-04',
      warehouseId: ids.whRaw,
      note: 'Xuất thêm kiểm tra không tạo trùng việc bổ sung',
      lines: [{ itemId: ids.itemBag, unitId: ids.kg, qty: 25, binId: ids.binA11, lotId: ids.lotEarly }],
    });
    const tasks2 = (await keeper.get(`/api/layout/replenishment-tasks?warehouseId=${ids.whRaw}&status=open`)).body.data;
    expect(tasks2.length).toBe(1);
    expect(tasks2[0].currentPacks).toBe(1);
    expect(tasks2[0].neededPacks).toBe(15);

    // Thực hiện bổ sung bằng phiếu chuyển vị trí (CK relocate 100 kg = 4 bao từ A-01-01-02 sang A-01-01-01) → lên 5 bao >= 4 → tự đóng việc!
    const relocPosted = await postDoc(staff, keeper, accountant, {
      docType: 'CK',
      reason: 'relocate',
      docDate: '2026-09-05',
      warehouseId: ids.whRaw,
      note: 'Bổ sung hàng theo việc G5',
      lines: [{ itemId: ids.itemBag, unitId: ids.kg, qty: 100, binId: ids.binA12, destBinId: ids.binA11, lotId: ids.lotLate }],
    });
    expect(relocPosted.status).toBe('posted');

    const openAfter = (await keeper.get(`/api/layout/replenishment-tasks?warehouseId=${ids.whRaw}&status=open`)).body.data;
    expect(openAfter.length).toBe(0);
    const completedAfter = (await keeper.get(`/api/layout/replenishment-tasks?warehouseId=${ids.whRaw}&status=completed`)).body.data;
    expect(completedAfter.length).toBe(1);
  });

  it('G4 (Kho hàng mới), G6 (Báo cáo tuân thủ POG) và G7 (soạn hàng & kiểm kê theo kiện)', async () => {
    // 1. Nhập hàng mới vào Kho hàng mới (K-MOI) → thành công
    await postDoc(staff, keeper, accountant, {
      docType: 'NK',
      reason: 'other',
      docDate: '2026-09-01',
      warehouseId: ids.whNew,
      note: 'Nhập hàng chưa có POG vào Kho hàng mới',
      lines: [{ itemId: ids.itemBox, unitId: ids.cai, qty: 100, binId: ids.binNew, unitCost: 5000 }],
    });

    // Chặn xuất trực tiếp từ Kho hàng mới (BR-WH3_NEW_ITEMS_TRANSFER_ONLY)
    const badIssueNew = await staff.post('/api/inventory-documents').send({
      docType: 'XK',
      reason: 'other',
      docDate: '2026-09-05',
      warehouseId: ids.whNew,
      note: 'Thử xuất thẳng từ Kho hàng mới',
      lines: [{ itemId: ids.itemBox, unitId: ids.cai, qty: 10, binId: ids.binNew }],
    });
    expect(badIssueNew.status).toBe(422);
    expect(badIssueNew.body.error.code).toBe('BR-WH3_NEW_ITEMS_TRANSFER_ONLY');

    // Chặn chuyển từ Kho hàng mới sang K-NVL khi itemBox CHƯA có POG ở K-NVL
    const badTransferNew = await staff.post('/api/inventory-documents').send({
      docType: 'CK',
      reason: 'transfer',
      docDate: '2026-09-05',
      warehouseId: ids.whNew,
      destWarehouseId: ids.whRaw,
      note: 'Thử chuyển khi chưa có POG',
      lines: [{ itemId: ids.itemBox, unitId: ids.cai, qty: 50, binId: ids.binNew }],
    });
    expect(badTransferNew.status).toBe(422);
    expect(badTransferNew.body.error.code).toBe('BR-WH3_NEW_ITEMS_TRANSFER_ONLY');

    // Gán POG cho itemBox vào A-01-02-02 (trống) → chuyển kho từ Kho hàng mới sang K-NVL thành công!
    await keeper.put(`/api/layout/bins/${ids.binA22}/pog`).send({ items: [{ itemId: ids.itemBox, priority: 1, maxPacks: 10, minPacks: 2 }] });
    const ckNew = await postDoc(staff, keeper, accountant, {
      docType: 'CK',
      reason: 'transfer',
      docDate: '2026-09-05',
      warehouseId: ids.whNew,
      destWarehouseId: ids.whRaw,
      note: 'Chuyển hàng đã có POG từ Kho hàng mới',
      lines: [{ itemId: ids.itemBox, unitId: ids.cai, qty: 50, binId: ids.binNew }],
    });
    const recNew = await keeper.post(`/api/inventory-documents/${ckNew.id}/receive`).send({
      version: ckNew.version,
      receivedDate: '2026-09-05',
      lines: [{ lineId: ckNew.lines[0].id, destBinId: ids.binA22, receivedQty: 50 }],
    });
    expect(recNew.status, JSON.stringify(recNew.body)).toBe(200);

    // 2. G6: Báo cáo tuân thủ POG (JSON, Excel, PDF)
    const rep = (await keeper.get('/api/layout/pog-compliance')).body.data;
    expect(rep.wrongPogStocks.some((x) => x.binCode === 'A-01-02-01' && x.itemCode === 'THUNG-50')).toBe(true);
    expect(rep.newItemsWaiting.some((x) => x.warehouseCode === 'K-MOI' && x.itemCode === 'THUNG-50' && x.daysWaiting >= 0)).toBe(true);
    expect(rep.fillRates.byWarehouse.length).toBeGreaterThanOrEqual(1);

    const repXlsx = await keeper.get('/api/layout/pog-compliance?format=xlsx').buffer(true).parse(binaryParser);
    expect(repXlsx.status).toBe(200);
    expect(repXlsx.body.length).toBeGreaterThan(2000);

    const repPdf = await keeper.get('/api/layout/pog-compliance?format=pdf').buffer(true).parse(binaryParser);
    expect(repPdf.status).toBe(200);
    expect(repPdf.body.slice(0, 4).toString()).toBe('%PDF');

    // 3. G7: Soạn hàng theo kiện + số lẻ
    const pick = (await staff.get(`/api/suggestions/picking?itemId=${ids.itemBag}&warehouseId=${ids.whRaw}&qty=60`)).body.data;
    expect(pick.packQty).toBe(25);
    expect(pick.allocations.length).toBeGreaterThanOrEqual(1);
    expect(pick.allocations[0].packLabel).toBeTruthy();

    // 4. G7: Kiểm kê nhập theo kiện quy đổi & cảnh báo khi số đếm vượt sức chứa ô
    const stCreate = await staff.post('/api/stocktakes').send({
      docDate: '2026-09-06',
      warehouseId: ids.whRaw,
      scopeType: 'bin',
      scopeId: ids.binA11,
      note: 'Kiểm kê kiểm thử G7',
    });
    expect(stCreate.status).toBe(201);
    const snap = await staff.post(`/api/stocktakes/${stCreate.body.data.id}/snapshot`).send({ version: stCreate.body.data.version });
    expect(snap.status).toBe(200);
    // Nhập 20 kiện (> maxPacks 16) bằng countedPacks
    const cnt = await staff.put(`/api/stocktakes/${stCreate.body.data.id}/counts`).send({
      version: snap.body.data.version,
      lines: [{ binId: ids.binA11, itemId: ids.itemBag, lotId: ids.lotEarly, countedPacks: 20, reason: 'Thử nhập nhầm', resolution: 'Kiểm tra lại' }],
    });
    expect(cnt.status, JSON.stringify(cnt.body)).toBe(200);
    expect(cnt.body.data.warnings.some((w) => w.code === 'STOCKTAKE_OVER_BIN_CAPACITY')).toBe(true);
    // Hủy phiếu kiểm kê để không khóa BR-K1
    await staff.post(`/api/stocktakes/${stCreate.body.data.id}/cancel`).send({ version: cnt.body.data.version, comment: 'Dọn sau test G7' });
  });
});

describe('GĐ6B-D, E, Điểm nhỏ 2, A5 & B1–B7: Loại kho, bảo quản, QR & danh sách kiểm kê', () => {
  it('Điểm nhỏ 2 + D1–D4 + E: NK vào kho hủy trả BR-WH2_DISPOSAL_IN_TRANSFER_ONLY; BR-WH1/3/4 & BR-ST1', async () => {
    // Điểm nhỏ 2: NK thẳng vào kho hủy → mã lỗi riêng đúng chiều vào
    const nkDisp = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      reason: 'other',
      docDate: '2026-09-06',
      warehouseId: ids.whDisp,
      note: 'Thử NK thẳng kho hủy',
      lines: [{ itemId: ids.itemNoPack, unitId: ids.kg, qty: 5, binId: ids.binDisp, unitCost: 1000 }],
    });
    expect(nkDisp.status).toBe(422);
    expect(nkDisp.body.error.code).toBe('BR-WH2_DISPOSAL_IN_TRANSFER_ONLY');

    // D1: Chặn tạo khu cách ly mới
    const badZone = await admin.post('/api/zones').send({ warehouseId: ids.whRaw, code: 'CL-NEW', name: 'CL', type: 'quarantine' });
    expect(badZone.status).toBe(422);
    expect(badZone.body.error.code).toBe('BR-WH3_QUARANTINE_ZONE_DEPRECATED');

    // E: Chặn nhập mặt hàng yêu cầu khô ráo <= 25°C vào kho K-TP chưa đáp ứng
    const badCond = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      reason: 'other',
      docDate: '2026-09-06',
      warehouseId: ids.whFin,
      note: 'Thử nhập sai điều kiện bảo quản',
      lines: [{ itemId: ids.itemBag, unitId: ids.kg, qty: 25, binId: ids.binFinFloor, unitCost: 30000, newLot: { lotNo: 'L-BAD-COND' } }],
    });
    expect(badCond.status).toBe(422);
    expect(badCond.body.error.code).toBe('BR-ST1_STORAGE_CONDITION');

    // A5: Danh sách kiểm kê đếm mù mặc định, chặn staff bật SL sổ sách (403)
    const denyBook = await staff.get(`/api/layout/stocktake-sheet?warehouseId=${ids.whRaw}&includeBookQty=true`);
    expect(denyBook.status).toBe(403);
    const blindPdf = await staff
      .get(`/api/layout/stocktake-sheet?warehouseId=${ids.whRaw}&format=pdf`)
      .buffer(true)
      .parse(binaryParser);
    expect(blindPdf.status).toBe(200);
    expect(blindPdf.body.slice(0, 4).toString()).toBe('%PDF');

    // GĐ6D đã gỡ /api/qr-ops/* → trả 404
    const rck = await staff.get('/api/qr-ops/lookup?code=RCK:K-NVL/A-01');
    expect(rck.status).toBe(404);
    const rckDenied = await restricted.get('/api/qr-ops/lookup?code=RCK:K-NVL/A-01');
    expect(rckDenied.status).toBe(404);

    // Phần C + A1: Tải tệp Excel bỏ ô đang có tồn (A-01-01-01) → từ chối với BR-LY2_BIN_IN_USE, không ghi gì
    const curTpl = await keeper.get(`/api/layout/excel-template?warehouseId=${ids.whRaw}`).buffer(true).parse(binaryParser);
    const dropWb = new ExcelJS.Workbook();
    await dropWb.xlsx.load(curTpl.body);
    // Xóa kệ A-01 khỏi cả Mặt bằng và Kệ để bỏ ô A-01-01-01 đang có tồn
    const mWs = dropWb.getWorksheet('Mặt bằng');
    mWs.eachRow((row) => {
      row.eachCell((cell) => {
        if (String(cell.value ?? '').trim() === 'KE:A-01') cell.value = null;
      });
    });
    const rWs = dropWb.getWorksheet('Kệ');
    const keepRacks = [];
    rWs.eachRow((row, i) => {
      if (i > 1 && String(row.getCell(1).value ?? '').trim() !== 'A-01') keepRacks.push(row.values.slice(1));
    });
    dropWb.removeWorksheet('Kệ');
    const newRWs = dropWb.addWorksheet('Kệ');
    newRWs.addRow(['Mã kệ *', 'Mã khu *', 'Số tầng *', 'Số ngăn *', 'Chiều cao từng tầng (cm) *', 'Rộng ô (cm) *', 'Sâu ô (cm) *', 'Cao ô (cm) *', 'Sức chứa ô', 'ĐVT sức chứa', 'Cho trộn hàng', 'Cho trộn lô']);
    keepRacks.forEach((rv) => newRWs.addRow(rv));
    dropWb.removeWorksheet('POG');
    const dropBuf = Buffer.from(await dropWb.xlsx.writeBuffer());

    const dropRes = await keeper
      .post(`/api/layout/warehouses/${ids.whRaw}/excel-upload`)
      .attach('file', dropBuf, 'bo-o-co-ton.xlsx');
    expect(dropRes.status).toBe(200);
    expect(dropRes.body.data.status).toBe('rejected');
    expect(dropRes.body.data.errors.some((e) => e.code === 'BR-LY2_BIN_IN_USE')).toBe(true);
  });
});

describe('Kiểm thử bổ sung quản lý kho và xử lý hàng', () => {
  const docDate = '2026-09-06';
  const line = (binId, qty = 1) => ({ itemId: ids.itemNoPack, unitId: ids.kg, qty, binId, unitCost: 20000 });
  const payload = (docType, reason, warehouseId, binId, extra = {}) => ({
    docType, reason, warehouseId, docDate, note: 'Kiểm thử nghiệp vụ kho', lines: [line(binId)], ...extra,
  });
  const stock = (binId) => db.prepare('SELECT COALESCE(SUM(qty_milli),0) FROM stock_balances WHERE bin_id=? AND item_id=?')
    .pluck().get(binId, ids.itemNoPack);
  const receive = (doc, destBinId, receivedQty, actor = keeper) => actor.post(`/api/inventory-documents/${doc.id}/receive`)
    .send({ version: doc.version, receivedDate: docDate, lines: [{ lineId: doc.lines[0].id, destBinId, receivedQty }] });
  const error = async (input, code, actor = staff) => {
    const response = await actor.post('/api/inventory-documents').send(input).expect(422);
    expect(response.body.error.code).toBe(code);
  };

  it('kho trống được ngừng theo dõi và dùng lại, giữ mã, cây vị trí và nhật ký', async () => {
    const input = { code: 'K-QA-TRONG', name: 'Kho thử vòng đời', type: 'goods' };
    const { id } = (await admin.post('/api/warehouses').send(input).expect(201)).body.data;
    const zone = (await admin.post('/api/zones').send({ warehouseId: id, code: 'QA', name: 'Khu thử', type: 'storage' }).expect(201)).body.data;
    const bin = (await admin.post('/api/bins').send({ zoneId: zone.id, code: 'QA-01' }).expect(201)).body.data;
    await staff.post(`/api/warehouses/${id}/deactivate`).expect(403);
    await admin.delete(`/api/warehouses/${id}`).expect(404);
    await admin.put(`/api/warehouses/${id}`).send({ ...input, type: 'processing' }).expect(200);
    await admin.post(`/api/warehouses/${id}/deactivate`).expect(200);
    const tree = (await admin.get(`/api/warehouses/${id}/tree`).expect(200)).body.data;
    expect(tree.status).toBe('inactive');
    expect(tree.zones[0].bins[0].id).toBe(bin.id);
    expect((await admin.get('/api/warehouses').query({ status: 'active' }).expect(200)).body.data.some((wh) => wh.id === id)).toBe(false);
    await admin.post('/api/warehouses').send(input).expect(409);
    await admin.post(`/api/warehouses/${id}/activate`).expect(200);
    expect(db.prepare('SELECT status FROM warehouses WHERE id=?').pluck().get(id)).toBe('active');
    const history = db.prepare("SELECT action FROM audit_logs WHERE entity='warehouses' AND entity_id=? ORDER BY id").pluck().all(id);
    expect(history).toEqual(['WAREHOUSE_CREATE', 'WAREHOUSE_UPDATE', 'CATALOG_DEACTIVATE', 'CATALOG_ACTIVATE']);
  });

  it('kho xử lý chặn hướng không hợp lệ và hoàn tất chuyển về kho thường sau kiểm tra', async () => {
    await postDoc(staff, keeper, accountant, payload('NK', 'other', ids.whProc, ids.binProc, { lines: [line(ids.binProc, 10)] }));
    const move = payload('CK', 'transfer', ids.whProc, ids.binProc, { destWarehouseId: ids.whRaw });
    await error(move, 'BR-WH1_PROCESSING_OUT_NOT_ALLOWED');
    await error({ ...move, destWarehouseId: ids.whNew, inspectionResult: 'Đạt QC' }, 'BR-WH1_PROCESSING_OUT_NOT_ALLOWED');
    for (const reason of ['other', 'disposal']) {
      await error(payload('XK', reason, ids.whProc, ids.binProc), 'BR-WH1_PROCESSING_OUT_NOT_ALLOWED');
    }
    for (const [reason, partnerId] of [['sales', ids.kh], ['supplier_return', ids.ncc]]) {
      await error(payload('XK', reason, ids.whProc, ids.binProc, { partnerId }), 'BR-MB1_SOURCE_REQUIRED');
    }
    const restrictedResponse = await restricted.post('/api/inventory-documents')
      .send({ ...move, inspectionResult: 'Đạt QC' });
    expect(restrictedResponse.status).toBe(403);
    const rawBefore = stock(ids.binRecv);
    const approved = await postDoc(staff, keeper, accountant, { ...move, inspectionResult: 'Đạt QC, hồ sơ BB-QC-01' });
    expect(approved.transferStatus).toBe('in_transit');
    expect(stock(ids.binProc)).toBe(9000);
    expect(stock(ids.binRecv)).toBe(rawBefore);
    await receive(approved, ids.binFinFloor, 1).expect(422);
    const received = await receive(approved, ids.binRecv, 1).expect(200);
    expect(received.body.data.transferStatus).toBe('received');
    expect(stock(ids.binRecv)).toBe(rawBefore + 1000);
    expect((await receive(approved, ids.binRecv, 1)).status).toBe(422);
    expect(stock(ids.binRecv)).toBe(rawBefore + 1000);
  });

  it('chuyển hàng từ kho xử lý sang kho hủy, nhận đủ và ghi sổ xuất hủy', async () => {
    const move = payload('CK', 'transfer', ids.whProc, ids.binProc,
      { destWarehouseId: ids.whDisp, lines: [line(ids.binProc, 2)] });
    const approved = await postDoc(staff, keeper, accountant, move);
    expect(stock(ids.binDisp)).toBe(0);
    await receive(approved, ids.binDisp, 2).expect(200);
    expect(stock(ids.binDisp)).toBe(2000);

    const changed = await admin.put(`/api/warehouses/${ids.whDisp}`).send({ code: 'K-HUY', name: 'Kho Hủy', type: 'goods' }).expect(422);
    expect(changed.body.error.code).toBe('BR-WH4_WAREHOUSE_TYPE_LOCKED');
    await error(payload('NK', 'other', ids.whDisp, ids.binDisp), 'BR-WH2_DISPOSAL_IN_TRANSFER_ONLY');
    await error(payload('XK', 'other', ids.whDisp, ids.binDisp), 'BR-WH2_DISPOSAL_OUT_ONLY');
    await error(payload('CK', 'transfer', ids.whDisp, ids.binDisp, { destWarehouseId: ids.whRec }), 'BR-WH2_DISPOSAL_OUT_ONLY');
    const disposed = await postDoc(staff, keeper, accountant, payload('XK', 'disposal', ids.whDisp, ids.binDisp,
      { lines: [line(ids.binDisp, 2)] }));
    expect(disposed.status).toBe('posted');
    expect(stock(ids.binDisp)).toBe(0);
    expect(db.prepare('SELECT SUM(qty_out_milli) FROM stock_ledger WHERE document_id=?').pluck().get(disposed.id)).toBe(2000);
  });

  it('chuyển lô cách ly đúng tuyến, giữ chứng từ nguồn và ghi nhận thiếu đúng một lần', async () => {
    const item = (await admin.post('/api/items').send({
      code: 'NVL-CACH-LY-HUY', name: 'Nguyên liệu xử lý', itemType: 'raw', baseUnitId: ids.kg, lotTracked: true,
    }).expect(201)).body.data;
    const receivedLine = { ...line(ids.binProc, 10), itemId: item.id, newLot: { lotNo: 'LO-CACH-LY-HUY' } };
    const origin = await postDoc(staff, keeper, accountant, payload('NK', 'other', ids.whProc, ids.binProc, { lines: [receivedLine] }));
    const lotId = origin.lines[0].lotId;
    await admin.post(`/api/lots/${lotId}/status`).send({ status: 'quarantine' }).expect(200);
    const move = payload('CK', 'transfer', ids.whProc, ids.binProc, {
      destWarehouseId: ids.whDisp,
      lines: [{ ...line(ids.binProc, 6), itemId: item.id, lotId }],
    });
    await error(move, 'BR-WH5_DISPOSAL_ORIGIN_REQUIRED');
    await error({ ...move, destWarehouseId: ids.whRaw, inspectionResult: 'Kiểm thử tuyến sai' }, 'BR-L2_LOT_NOT_AVAILABLE');
    const unrelatedOrigin = await postDoc(staff, keeper, accountant, payload('NK', 'other', ids.whProc, ids.binProc));
    await error({ ...move, sourceType: 'NK', sourceId: unrelatedOrigin.id }, 'BR-WH5_DISPOSAL_ORIGIN_REQUIRED');
    const approved = await postDoc(staff, keeper, accountant, { ...move, sourceType: 'NK', sourceId: origin.id });
    expect(approved).toMatchObject({ sourceId: origin.id, sourceDocNo: origin.docNo, transferStatus: 'in_transit' });

    const getLotStock = (binId) => db.prepare('SELECT COALESCE(SUM(qty_milli), 0) FROM stock_balances WHERE bin_id = ? AND lot_id = ?')
      .pluck().get(binId, lotId);
    const keeperOutside = await mkUser('keep6b-huy-ngoai', 'Thủ kho ngoài kho hủy', ['STOREKEEPER'], [ids.whProc]);
    await receive(approved, ids.binDisp, 5, keeperOutside).expect(403);
    expect(getLotStock(ids.binDisp)).toBe(0);
    const result = (await receive(approved, ids.binDisp, 5).expect(200)).body.data;
    expect(result.transferStatus).toBe('discrepancy');
    await receive(approved, ids.binDisp, 5).expect(422);
    expect(getLotStock(ids.binProc)).toBe(4000);
    expect(getLotStock(ids.binDisp)).toBe(5000);
    expect(db.prepare('SELECT status FROM lots WHERE id = ?').pluck().get(lotId)).toBe('quarantine');
    expect(db.prepare('SELECT lot_id, diff_base_qty_milli FROM transfer_discrepancies WHERE document_id = ?').all(approved.id))
      .toEqual([{ lot_id: lotId, diff_base_qty_milli: -1000 }]);
    expect(db.prepare('SELECT COUNT(*) FROM stock_ledger WHERE document_id = ? AND warehouse_id = ? AND qty_in_milli > 0').pluck()
      .get(approved.id, ids.whDisp)).toBe(1);
  });
});
