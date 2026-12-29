import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { openDb, closeDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { runSeed } from '../src/db/seed.js';
import { createApp } from '../src/app.js';
import { SERVER_ROOT } from '../src/config/index.js';

let app;
let db;
let admin;
let staff;
let keeper;
let accountant;
let noReportUser;
let restrictedWhUser;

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

/** Tạo nhanh file Excel khuôn viên 1 m/ô (sheet Hướng dẫn + sheet Khuôn viên). */
async function buildFactoryExcel({ lenM = 40, widM = 25, blocks = [] }) {
  const wb = new ExcelJS.Workbook();
  const guide = wb.addWorksheet('Hướng dẫn');
  guide.addRow(['Mục', 'Mô tả']);
  guide.addRow(['Tỷ lệ', '1 m/ô']);

  const ws = wb.addWorksheet('Khuôn viên');
  ws.getCell('A1').value = 'Đơn vị';
  ws.getCell('B1').value = 'Nhà máy nhựa';
  ws.getCell('C1').value = 'Chiều dài (m)';
  ws.getCell('D1').value = lenM;
  ws.getCell('E1').value = 'Chiều rộng (m)';
  ws.getCell('F1').value = widM;

  // B4 = (x=0, y=0) m
  for (const b of blocks) {
    const r1 = 4 + b.y;
    const c1 = 2 + b.x;
    const r2 = r1 + b.h - 1;
    const c2 = c1 + b.w - 1;
    if (r1 !== r2 || c1 !== c2) ws.mergeCells(r1, c1, r2, c2);
    ws.getCell(r1, c1).value = b.text;
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

beforeAll(async () => {
  dataDirSnapshotBefore = snapshotServerData();
  db = openDb(':memory:');
  runMigrations(db);
  runSeed(db, { adminPassword: 'AdminPassword1' });
  app = createApp();
  admin = await loginAs('admin', 'AdminPassword1');

  // Tạo kho: K-NVL (có layout POG), K-TP, K-MOI (Kho hàng mới)
  ids.whRaw = (
    await admin.post('/api/warehouses').send({
      code: 'K-NVL',
      name: 'Kho Nguyên vật liệu',
      type: 'raw',
      lengthCm: 1000,
      widthCm: 800,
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

  ids.whNew = (
    await admin.post('/api/warehouses').send({
      code: 'K-MOI',
      name: 'Kho Hàng mới',
      type: 'new_items',
    })
  ).body.data.id;

  // Khu lưu trữ & Khu nhận hàng cho K-NVL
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
    })
  ).body.data.id;

  ids.zRawRecv = (
    await admin.post('/api/zones').send({
      warehouseId: ids.whRaw,
      code: 'NH',
      name: 'Khu nhận hàng',
      type: 'receiving',
      xCm: 600,
      yCm: 0,
      lengthCm: 400,
      widthCm: 400,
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

  // K-TP: khu chưa có kệ (kiểm thử nhóm "Chưa xếp vào ô lưu trữ")
  ids.zFin = (
    await admin.post('/api/zones').send({
      warehouseId: ids.whFin,
      code: 'F',
      name: 'Khu TP chưa có kệ',
      type: 'storage',
    })
  ).body.data.id;
  ids.binFin = (await admin.post('/api/bins').send({ zoneId: ids.zFin, code: 'F-01', binType: 'floor' })).body.data.id;

  // Kho hàng mới
  ids.zNew = (await admin.post('/api/zones').send({ warehouseId: ids.whNew, code: 'M', name: 'Khu hàng mới', type: 'storage' })).body.data.id;
  ids.binNew = (await admin.post('/api/bins').send({ zoneId: ids.zNew, code: 'MOI-01' })).body.data.id;

  // ĐVT & Nhóm hàng & Vật tư (2 ĐVT khác nhau: KG và CAI để kiểm chứng không cộng lẫn ĐVT)
  ids.kg = (await admin.post('/api/units').send({ code: 'KG', name: 'Kilogram' })).body.data.id;
  ids.cai = (await admin.post('/api/units').send({ code: 'CAI', name: 'Cái' })).body.data.id;
  ids.grpRaw = (await admin.post('/api/item-groups').send({ code: 'GRP-HN', name: 'Hạt nhựa' })).body.data.id;
  ids.grpBox = (await admin.post('/api/item-groups').send({ code: 'GRP-TP', name: 'Bao bì / Hộp' })).body.data.id;

  ids.itemBag = (
    await admin.post('/api/items').send({
      code: 'PP-25',
      name: 'Hạt nhựa PP bao 25kg',
      itemType: 'raw',
      groupId: ids.grpRaw,
      baseUnitId: ids.kg,
      lotTracked: true,
      plannedCost: 30000,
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

  ids.itemBox = (
    await admin.post('/api/items').send({
      code: 'HOP-50',
      name: 'Hộp nhựa 50 cái/thùng',
      itemType: 'raw',
      groupId: ids.grpBox,
      baseUnitId: ids.cai,
      lotTracked: false,
      plannedCost: 5000,
      packType: 'box',
      packQty: 50,
      packLengthCm: 50,
      packWidthCm: 40,
      packHeightCm: 30,
      packWeightKg: 10,
      packMaxStack: 3,
      packOrientation: 'upright',
    })
  ).body.data.id;

  ids.itemNoPog = (
    await admin.post('/api/items').send({
      code: 'VT-CHUA-POG',
      name: 'Vật tư chưa có POG',
      itemType: 'raw',
      groupId: ids.grpRaw,
      baseUnitId: ids.kg,
      lotTracked: false,
      plannedCost: 20000,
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

  // Kỳ mở 2026-10
  db.prepare("INSERT OR IGNORE INTO periods (year, month, lock_status) VALUES (2026, 10, 'open')").run();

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
    { functionCode: 'REPORT', action: 'view' },
    { functionCode: 'REPORT', action: 'export' },
    { functionCode: 'REPORT', action: 'print' },
  ]);
  await grantRolePerms('STOREKEEPER', [
    { functionCode: 'CAT_WAREHOUSE', action: 'view' },
    { functionCode: 'CAT_WAREHOUSE', action: 'update' },
    { functionCode: 'CAT_WAREHOUSE', action: 'print' },
    { functionCode: 'INV_RECEIPT', action: 'view' },
    { functionCode: 'INV_RECEIPT', action: 'approve' },
    { functionCode: 'INV_ISSUE', action: 'view' },
    { functionCode: 'INV_ISSUE', action: 'approve' },
    { functionCode: 'INV_TRANSFER', action: 'view' },
    { functionCode: 'INV_TRANSFER', action: 'update' },
    { functionCode: 'INV_TRANSFER', action: 'approve' },
    { functionCode: 'REPORT', action: 'view' },
    { functionCode: 'REPORT', action: 'export' },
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
    { functionCode: 'REPORT', action: 'view' },
  ]);
  await grantRolePerms('PRODUCTION', [
    { functionCode: 'CAT_WAREHOUSE', action: 'view' },
  ]);

  const allWhs = [ids.whRaw, ids.whFin, ids.whNew];
  staff = await mkUser('staff6d', 'NV Kho 6D', ['WH_STAFF'], allWhs);
  keeper = await mkUser('keeper6d', 'Thủ kho 6D', ['STOREKEEPER'], allWhs);
  accountant = await mkUser('acc6d', 'KT Kho 6D', ['WH_ACCOUNTANT'], allWhs);
  noReportUser = await mkUser('norep6d', 'NV không quyền BC', ['PRODUCTION'], allWhs);
  restrictedWhUser = await mkUser('rest6d', 'NV chỉ K-TP', ['WH_STAFF'], [ids.whFin]);

  // Nạp sơ đồ kho K-NVL bằng Excel 50 cm/ô (tự sinh → tải lên → xác nhận) để có kệ A-01 với 4 ô
  const genBuf = (
    await keeper
      .post('/api/layout/generate/excel')
      .send({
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
      })
      .buffer(true)
      .parse(binaryParser)
  ).body;

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(genBuf);
  wb.removeWorksheet('POG');
  const pogWs = wb.addWorksheet('POG');
  pogWs.addRow(['Mã ô *', 'Mã hàng *', 'Ưu tiên', 'Tối đa kiện', 'Tối thiểu kiện']);
  pogWs.addRow(['A-01-01-01', 'PP-25', 1, 4, 1]); // sức chứa 4 kiện (100 kg)
  pogWs.addRow(['A-01-01-02', 'PP-25', 2, 10, 2]); // sức chứa 10 kiện (250 kg)
  pogWs.addRow(['A-01-02-01', 'HOP-50', 1, 6, 1]); // mặt hàng ĐVT = CAI
  const layBuf = Buffer.from(await wb.xlsx.writeBuffer());

  const up = await keeper.post(`/api/layout/warehouses/${ids.whRaw}/excel-upload`).attach('file', layBuf, 'k-nvl.xlsx');
  expect(up.body.data.canConfirm, JSON.stringify(up.body.data.errors)).toBe(true);
  const cf = await keeper.post(`/api/layout/warehouses/${ids.whRaw}/excel-upload/${up.body.data.importId}/confirm`);
  expect(cf.status).toBe(200);

  ids.rackA1 = db.prepare("SELECT id FROM racks WHERE warehouse_id = ? AND code = 'A-01'").pluck().get(ids.whRaw);
  ids.binA11 = db.prepare("SELECT id FROM bins WHERE warehouse_id = ? AND code = 'A-01-01-01'").pluck().get(ids.whRaw);
  ids.binA12 = db.prepare("SELECT id FROM bins WHERE warehouse_id = ? AND code = 'A-01-01-02'").pluck().get(ids.whRaw);
  ids.binA21 = db.prepare("SELECT id FROM bins WHERE warehouse_id = ? AND code = 'A-01-02-01'").pluck().get(ids.whRaw);
  ids.binA22 = db.prepare("SELECT id FROM bins WHERE warehouse_id = ? AND code = 'A-01-02-02'").pluck().get(ids.whRaw);
});

afterAll(() => {
  closeDb();
  expect(snapshotServerData()).toEqual(dataDirSnapshotBefore);
});

describe('GĐ6D Phần 1: Sơ đồ khuôn viên Excel 1 m/ô, bỏ kéo thả, khóa sửa tọa độ/kích thước trên form', () => {
  it('bỏ kéo thả PUT /layout/factory; tải mẫu 1 m/ô; từ chối tệp sai mã kho/cổng giữa sân kèm Sheet!Cell và vẫn lưu tệp; xác nhận khuôn viên chuẩn & chặn xác nhận lần 2', async () => {
    // 1. PUT /layout/factory đã bỏ
    expect((await keeper.put('/api/layout/factory').send({ siteLengthCm: 5000, siteWidthCm: 4000 })).status).toBe(404);

    // 2. Tải tệp mẫu 1 m/ô
    const tpl = await keeper.get('/api/layout/factory/excel-template').buffer(true).parse(binaryParser);
    expect(tpl.status).toBe(200);
    const tplWb = new ExcelJS.Workbook();
    await tplWb.xlsx.load(tpl.body);
    expect(tplWb.worksheets.map((s) => s.name)).toEqual(['Hướng dẫn', 'Khuôn viên']);

    // 3. Tệp lỗi: mã kho không tồn tại + cổng đặt giữa sân (không ở mép biên)
    const badBuf = await buildFactoryExcel({
      lenM: 40,
      widM: 25,
      blocks: [
        { x: 2, y: 2, w: 10, h: 6, text: 'KHO:K-MA-SAI' },
        { x: 15, y: 10, w: 4, h: 1, text: 'CONG:Cổng giữa sân' },
      ],
    });
    const badUp = await keeper.post('/api/layout/factory/excel-upload').attach('file', badBuf, 'khuon-vien-loi.xlsx');
    expect(badUp.status).toBe(200);
    expect(badUp.body.data.status).toBe('rejected');
    expect(badUp.body.data.canConfirm).toBe(false);
    expect(badUp.body.data.errors.some((e) => e.address === 'Khuôn viên!D6' && e.code === 'FACTORY_WAREHOUSE_NOT_FOUND')).toBe(true);
    expect(badUp.body.data.errors.some((e) => e.address === 'Khuôn viên!Q14' && e.code === 'BR-LY1_OUT_OF_BOUNDS')).toBe(true);

    // Không cho xác nhận tệp bị từ chối
    expect((await keeper.post(`/api/layout/factory/excel-upload/${badUp.body.data.importId}/confirm`)).status).toBe(422);

    // Tệp bị từ chối vẫn được lưu và tải lại được
    const dlBad = await keeper
      .get(`/api/layout/factory/excel-uploads/${badUp.body.data.importId}/download`)
      .buffer(true)
      .parse(binaryParser);
    expect(dlBad.status).toBe(200);
    expect(dlBad.body.length).toBe(badBuf.length);

    // 4. Tệp có cổng, đường và các loại công trình trong bản minh họa.
    const okBuf = await buildFactoryExcel({
      lenM: 40,
      widM: 25,
      blocks: [
        { x: 2, y: 2, w: 12, h: 8, text: 'KHO:K-NVL' },
        { x: 16, y: 2, w: 10, h: 8, text: 'KHO:K-TP' },
        { x: 0, y: 12, w: 40, h: 4, text: 'DUONG 4' },
        { x: 28, y: 2, w: 8, h: 4, text: 'VP:Văn phòng' },
        { x: 28, y: 6, w: 4, h: 4, text: 'NHAN:Khu nhận hàng' },
        { x: 32, y: 6, w: 4, h: 4, text: 'XUAT:Khu xuất hàng' },
        { x: 2, y: 17, w: 12, h: 6, text: 'XUONG:Xưởng ép nhựa' },
        { x: 16, y: 17, w: 10, h: 6, text: 'BAI:Bãi container' },
        { x: 28, y: 17, w: 8, h: 6, text: 'KHAC:Nhà văn phòng' },
        { x: 18, y: 24, w: 6, h: 1, text: 'CONG:Cổng Nam' },
      ],
    });
    const okUp = await keeper.post('/api/layout/factory/excel-upload').attach('file', okBuf, 'khuon-vien-chuan.xlsx');
    expect(okUp.status).toBe(200);
    expect(okUp.body.data.status, JSON.stringify(okUp.body.data.errors)).toBe('preview');
    expect(okUp.body.data.canConfirm).toBe(true);
    expect(okUp.body.data.diff.warehousesCount).toBe(2);

    // Xác nhận áp dụng
    const conf = await keeper.post(`/api/layout/factory/excel-upload/${okUp.body.data.importId}/confirm`);
    expect(conf.status, JSON.stringify(conf.body)).toBe(200);
    expect(conf.body.data.siteLengthCm).toBe(4000);
    expect(conf.body.data.siteWidthCm).toBe(2500);

    // Chặn xác nhận lần 2 cho cùng tệp
    const conf2 = await keeper.post(`/api/layout/factory/excel-upload/${okUp.body.data.importId}/confirm`);
    expect(conf2.status).toBe(422);
    expect(conf2.body.error.code).toBe('FACTORY_IMPORT_ALREADY_APPLIED');

    // Tổng quan khuôn viên: cổng ở mép dưới, KHÔNG còn gateLabel cố định ở mép trên
    const ov = (await keeper.get('/api/layout/overview')).body.data;
    expect(ov.gateLabel).toBeUndefined();
    expect(ov.site.gates).toEqual([{ label: 'Cổng Nam', wall: 'bottom', offsetCm: 1800, widthCm: 600 }]);
    expect(ov.placedWarehouses.map((w) => w.code).sort()).toEqual(['K-NVL', 'K-TP']);
    expect(ov.unplacedWarehouses.some((w) => w.code === 'K-MOI')).toBe(true);
    expect(ov.site.structures).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'office', label: 'Văn phòng', xCm: 2800, yCm: 200 }),
      expect.objectContaining({ kind: 'staging_in', label: 'Khu nhận hàng' }),
      expect.objectContaining({ kind: 'staging_out', label: 'Khu xuất hàng' }),
    ]));
    const savedTemplate = await keeper.get('/api/layout/factory/excel-template').buffer(true).parse(binaryParser);
    expect(savedTemplate.status).toBe(200);
    const savedWorkbook = new ExcelJS.Workbook();
    await savedWorkbook.xlsx.load(savedTemplate.body);
    const savedSheet = savedWorkbook.getWorksheet('Khuôn viên');
    expect(savedSheet.getCell('AD6').value).toBe('VP:Văn phòng');
    expect(savedSheet.getCell('AD10').value).toBe('NHAN:Khu nhận hàng');
    expect(savedSheet.getCell('AH10').value).toBe('XUAT:Khu xuất hàng');

    // Nhật ký có before & after cho FACTORY_EXCEL_APPLY
    const auditRow = db.prepare("SELECT before_json, after_json FROM audit_logs WHERE action = 'FACTORY_EXCEL_APPLY' ORDER BY id DESC LIMIT 1").get();
    expect(auditRow).toBeTruthy();
    expect(JSON.parse(auditRow.before_json)).toHaveProperty('site');
    expect(JSON.parse(auditRow.after_json)).toHaveProperty('site');
  });

  it('khóa sửa tọa độ và kích thước khu, kệ, ô qua form API (BR-LY5_GEOMETRY_EXCEL_ONLY); vẫn cho sửa tên & thuộc tính khác', async () => {
    // 1. Sửa tọa độ khu → bị chặn BR-LY5
    const badZone = await admin.put(`/api/zones/${ids.zRawA}`).send({
      warehouseId: ids.whRaw,
      code: 'A',
      name: 'Khu A đổi tên',
      type: 'storage',
      xCm: 50,
    });
    expect(badZone.status).toBe(422);
    expect(badZone.body.error.code).toBe('BR-LY5_GEOMETRY_EXCEL_ONLY');

    // Sửa tên & điều kiện bảo quản khu (không truyền tọa độ) → thành công & giữ nguyên tọa độ cũ
    const okZone = await admin.put(`/api/zones/${ids.zRawA}`).send({
      warehouseId: ids.whRaw,
      code: 'A',
      name: 'Khu lưu trữ A (đã cập nhật)',
      type: 'storage',
      storageConditions: ['dry'],
    });
    expect(okZone.status, JSON.stringify(okZone.body)).toBe(200);
    expect(okZone.body.data.name).toBe('Khu lưu trữ A (đã cập nhật)');
    expect(okZone.body.data.xCm).toBe(0);
    expect(okZone.body.data.lengthCm).toBe(600);

    // 2. Sửa kích thước kệ → bị chặn BR-LY5
    const badRack = await admin.put(`/api/racks/${ids.rackA1}`).send({
      zoneId: ids.zRawA,
      code: 'A-01',
      lengthCm: 500,
    });
    expect(badRack.status).toBe(422);
    expect(badRack.body.error.code).toBe('BR-LY5_GEOMETRY_EXCEL_ONLY');

    // 3. Sửa kích thước ô → bị chặn BR-LY5; sửa trộn hàng/sức chứa → thành công & giữ nguyên kích thước ô
    const badBin = await admin.put(`/api/bins/${ids.binA11}`).send({
      zoneId: ids.zRawA,
      code: 'A-01-01-01',
      widthCm: 200,
    });
    expect(badBin.status).toBe(422);
    expect(badBin.body.error.code).toBe('BR-LY5_GEOMETRY_EXCEL_ONLY');

    const okBin = await admin.put(`/api/bins/${ids.binA11}`).send({
      zoneId: ids.zRawA,
      code: 'A-01-01-01',
      binType: 'pallet',
      allowMixedItems: false,
      allowMixedLots: true,
    });
    expect(okBin.status, JSON.stringify(okBin.body)).toBe(200);
    expect(okBin.body.data.widthCm).toBe(120);
  });
});

describe('GĐ6D Phần 2: Bỏ QR hoàn toàn, nhãn chữ to, ô chọn vị trí lọc POG & sức chứa', () => {
  it('đã gỡ route QR cũ, giữ bảng qr_scan_logs và in nhãn vị trí chữ to', async () => {
    expect((await admin.get('/api/scan?code=PP-25')).status).toBe(404);
    expect((await admin.post('/api/labels/qr').send({ type: 'bin', ids: [ids.binA11] })).status).toBe(404);
    expect((await admin.get('/api/qr-ops/lookup?code=PP-25')).status).toBe(404);
    expect((await admin.post('/api/qr-ops/quick-relocate').send({})).status).toBe(404);
    expect((await admin.get('/api/qr-ops/logs')).status).toBe(404);

    // Không xóa cứng bảng qr_scan_logs cũ
    const hasOldTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'qr_scan_logs'").get();
    expect(hasOldTable).toBeTruthy();

    // Lưu ý: GĐ10 đã bổ sung lại html5-qrcode và qrcode theo phê duyệt chủ dự án cho luồng quét QR Webcam/tệp ảnh (/api/qr/*);
    // các tuyến QR cũ trước GĐ6D (/api/scan, /api/labels/qr, /api/qr-ops/*) vẫn giữ trạng thái đã gỡ (404 ở trên).

    // In nhãn vị trí chữ to cho kệ & ô thành công, không cần QR
    const binPdf = await keeper.post('/api/labels/locations').send({ type: 'bin', ids: [ids.binA11, ids.binA12] }).buffer(true).parse(binaryParser);
    expect(binPdf.status).toBe(200);
    expect(binPdf.body.subarray(0, 4).toString()).toBe('%PDF');

    const rackPdf = await keeper.post('/api/labels/locations').send({ type: 'rack', ids: [ids.rackA1] }).buffer(true).parse(binaryParser);
    expect(rackPdf.status).toBe(200);
    expect(rackPdf.body.subarray(0, 4).toString()).toBe('%PDF');

    // Người không có quyền CAT_WAREHOUSE:print bị 403
    expect((await noReportUser.post('/api/labels/locations').send({ type: 'bin', ids: [ids.binA11] })).status).toBe(403);
  });

  it('ô chọn vị trí /api/bins/for-item chỉ trả ô POG của mặt hàng, xếp ô còn chỗ trước, ô đầy bị mờ (disabled); gọi API thẳng với ô sai vẫn bị chặn BR-PG2', async () => {
    // Nhập đầy ô A-01-01-01 (4 kiện × 25 kg = 100 kg) và nhập một phần vào A-01-01-02 (6 kiện × 25 kg = 150 kg, max 10 → còn 4/10 kiện)
    await postDoc(staff, keeper, accountant, {
      docType: 'NK',
      reason: 'other',
      docDate: '2026-10-01',
      postingDate: '2026-10-01',
      warehouseId: ids.whRaw,
      note: 'Nhập ngày 01/10 vào 2 ô POG + khu nhận hàng',
      lines: [
        { itemId: ids.itemBag, unitId: ids.kg, qty: 100, binId: ids.binA11, unitCost: 30000, newLot: { lotNo: 'L-EXP', expDate: '2026-10-15' } },
        { itemId: ids.itemBag, unitId: ids.kg, qty: 150, binId: ids.binA12, unitCost: 30000, newLot: { lotNo: 'L-OK', expDate: '2027-08-01' } },
        { itemId: ids.itemBag, unitId: ids.kg, qty: 50, binId: ids.binRecv, unitCost: 30000, newLot: { lotNo: 'L-RECV', expDate: '2027-09-01' } },
      ],
    });
    ids.lotExp = db.prepare("SELECT id FROM lots WHERE item_id = ? AND lot_no = 'L-EXP'").pluck().get(ids.itemBag);
    ids.lotOk = db.prepare("SELECT id FROM lots WHERE item_id = ? AND lot_no = 'L-OK'").pluck().get(ids.itemBag);

    // Gọi /api/bins/for-item cho PP-25 tại K-NVL
    const res = await staff.get(`/api/bins/for-item?warehouseId=${ids.whRaw}&itemId=${ids.itemBag}&mode=inbound`);
    expect(res.status).toBe(200);
    const bins = res.body.data.bins;
    // Chỉ hiện đúng 2 ô POG của PP-25 (không có A-01-02-01, A-01-02-02, NH-01)
    expect(bins.map((b) => b.code)).toEqual(['A-01-01-02', 'A-01-01-01']);
    // Ô còn chỗ xếp trước với nhãn "còn 4/10 kiện", disabled = false
    expect(bins[0].isFull).toBe(false);
    expect(bins[0].disabled).toBe(false);
    expect(bins[0].label).toContain('còn 4/10 kiện');
    // Ô đã đầy xếp sau, disabled = true (hiển thị mờ, không chọn được)
    expect(bins[1].isFull).toBe(true);
    expect(bins[1].disabled).toBe(true);

    // Mặt hàng chưa có POG ở K-NVL → trả danh sách rỗng kèm gợi ý Kho hàng mới
    const noPog = await staff.get(`/api/bins/for-item?warehouseId=${ids.whRaw}&itemId=${ids.itemNoPog}&mode=inbound`);
    expect(noPog.body.data.bins).toEqual([]);
    expect(noPog.body.data.newItemsWarehouse?.code).toBe('K-MOI');

    // Gọi thẳng API lập phiếu nhập vào ô ngoài POG (A-01-02-02) vẫn bị chặn cứng BR-PG2
    const badApi = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      reason: 'other',
      docDate: '2026-10-02',
      postingDate: '2026-10-02',
      warehouseId: ids.whRaw,
      note: 'Thử gọi API thẳng vào ô ngoài POG',
      lines: [{ itemId: ids.itemBag, unitId: ids.kg, qty: 25, binId: ids.binA22, unitCost: 30000, lotId: ids.lotOk }],
    });
    expect(badApi.status).toBe(422);
    expect(badApi.body.error.code).toBe('BR-PG2_NOT_IN_POG');
  });
});

describe('GĐ6D Phần 3: Báo cáo Tồn theo vị trí, đối chiếu NXT, quá khứ, hàng đi đường, xem nguồn, Excel/PDF & nâng cấp CSDL', () => {
  it('khớp số 100% với NXT ở ngày quá khứ và ngày hiện tại, nhóm Chưa xếp vào ô lưu trữ, không cộng lẫn ĐVT, hàng đi đường, xem nguồn & xuất Excel/PDF có nhật ký', async () => {
    // Ngày 02/10: nhập HOP-50 (ĐVT = CAI, 110 cái = 2 Thùng + 10 CAI lẻ) vào A-01-02-01,
    // tạo 1 dòng tồn sai POG tại A-01-02-02 (gán POG tạm → nhập → gỡ POG),
    // nhập vào K-TP (khu chưa có kệ) và tạo 1 phiếu CK đang vận chuyển K-NVL → K-TP
    await postDoc(staff, keeper, accountant, {
      docType: 'NK',
      reason: 'other',
      docDate: '2026-10-02',
      postingDate: '2026-10-02',
      warehouseId: ids.whRaw,
      note: 'Nhập hộp nhựa ngày 02/10',
      lines: [{ itemId: ids.itemBox, unitId: ids.cai, qty: 110, binId: ids.binA21, unitCost: 5000 }],
    });

    await keeper.put(`/api/layout/bins/${ids.binA22}/pog`).send({ items: [{ itemId: ids.itemBox, priority: 1 }] });
    await postDoc(staff, keeper, accountant, {
      docType: 'NK',
      reason: 'other',
      docDate: '2026-10-02',
      postingDate: '2026-10-02',
      warehouseId: ids.whRaw,
      note: 'Tồn cũ trước khi gỡ POG',
      lines: [{ itemId: ids.itemBox, unitId: ids.cai, qty: 40, binId: ids.binA22, unitCost: 5000 }],
    });
    await keeper.put(`/api/layout/bins/${ids.binA22}/pog`).send({ items: [] });

    await postDoc(staff, keeper, accountant, {
      docType: 'NK',
      reason: 'other',
      docDate: '2026-10-02',
      postingDate: '2026-10-02',
      warehouseId: ids.whFin,
      note: 'Nhập kho TP khu chưa có kệ',
      lines: [{ itemId: ids.itemBox, unitId: ids.cai, qty: 60, binId: ids.binFin, unitCost: 5000 }],
    });

    // Chuyển kho 50 kg PP-25 từ K-NVL (A-01-01-02) sang K-TP (chưa nhận → hàng đi đường ngày 02/10)
    const ck = await postDoc(staff, keeper, accountant, {
      docType: 'CK',
      reason: 'transfer',
      docDate: '2026-10-02',
      postingDate: '2026-10-02',
      warehouseId: ids.whRaw,
      destWarehouseId: ids.whFin,
      note: 'Chuyển kho đang đi đường ngày 02/10',
      lines: [{ itemId: ids.itemBag, unitId: ids.kg, qty: 50, binId: ids.binA12, lotId: ids.lotOk }],
    });

    // 1. Kiểm tra NGÀY QUÁ KHỨ (2026-10-01): chỉ có 300 kg PP-25 (250 trên kệ + 50 khu nhận hàng), chưa có HOP-50 hay CK ngày 02/10
    const past = (await staff.get('/api/reports/stock-by-location?asOfDate=2026-10-01')).body.data;
    expect(past.hasReconciliationError).toBe(false);
    expect(past.canExport).toBe(true);
    expect(past.warehouses).toHaveLength(1);
    const whPast = past.warehouses[0];
    expect(whPast.warehouseCode).toBe('K-NVL');
    expect(whPast.subtotalsByUnit).toEqual([{ unitCode: 'KG', unitName: 'Kilogram', qty: 300, rowCount: 3 }]);
    expect(whPast.groups.some((g) => g.label === 'Chưa xếp vào ô lưu trữ' && g.subtotalsByUnit[0].qty === 50)).toBe(true);
    expect(whPast.reconciliation.isMatched).toBe(true);
    expect(whPast.reconciliation.byUnit[0]).toMatchObject({ unitCode: 'KG', byLocationQty: 300, byNxtQty: 300, diffQty: 0 });
    expect(past.inTransit.rows).toHaveLength(0);

    // 2. Kiểm tra NGÀY 2026-10-02:
    //    - K-NVL: PP-25 còn 250 KG (100 A-01-01-01 + 100 A-01-01-02 + 50 NH-01), HOP-50 có 150 CAI (110 A-01-02-01 + 40 A-01-02-02 sai POG)
    //    - K-TP: HOP-50 có 60 CAI trong nhóm "Chưa xếp vào ô lưu trữ"
    //    - Hàng đi đường: 50 KG PP-25 từ K-NVL → K-TP
    const cur = (await staff.get('/api/reports/stock-by-location?asOfDate=2026-10-02')).body.data;
    expect(cur.hasReconciliationError).toBe(false);
    expect(cur.canExport).toBe(true);
    // Tổng cộng không cộng lẫn KG và CAI
    expect(cur.grandTotalsByUnit).toEqual([
      { unitCode: 'CAI', unitName: 'Cái', qty: 210, rowCount: 3 },
      { unitCode: 'KG', unitName: 'Kilogram', qty: 250, rowCount: 3 },
    ]);
    const whRawCur = cur.warehouses.find((w) => w.warehouseCode === 'K-NVL');
    const whFinCur = cur.warehouses.find((w) => w.warehouseCode === 'K-TP');
    expect(whRawCur.reconciliation.isMatched).toBe(true);
    expect(whFinCur.reconciliation.isMatched).toBe(true);
    expect(whFinCur.groups[0].label).toBe('Chưa xếp vào ô lưu trữ');

    // Số kiện chẵn + lẻ: 110 cái / 50 = "2 Thùng + 10 CAI lẻ"
    const boxRow = whRawCur.groups.flatMap((g) => g.rows).find((r) => r.binCode === 'A-01-02-01');
    expect(boxRow.packDisplay).toBe('2 Thùng + 10 CAI lẻ');
    expect(boxRow.pogLabel).toBe('Có');

    // Hàng đi đường ghi rõ từ kho nào sang kho nào
    expect(cur.inTransit.rows).toHaveLength(1);
    expect(cur.inTransit.rows[0]).toMatchObject({
      transferDocNo: ck.docNo,
      fromWarehouseCode: 'K-NVL',
      toWarehouseCode: 'K-TP',
      itemCode: 'PP-25',
      qty: 50,
    });

    // 3. Lọc "Chỉ hàng sai POG" & "Chỉ lô sắp hết hạn / đã hết hạn"
    const wrongPog = (await staff.get('/api/reports/stock-by-location?asOfDate=2026-10-02&wrongPogOnly=true')).body.data;
    expect(wrongPog.totalRows).toBe(1);
    expect(wrongPog.warehouses[0].groups[0].rows[0]).toMatchObject({ binCode: 'A-01-02-02', itemCode: 'HOP-50', pogLabel: 'Không' });

    const expOnly = (await staff.get('/api/reports/stock-by-location?asOfDate=2026-10-20&expiringOrExpiredOnly=true')).body.data;
    expect(expOnly.totalRows).toBe(1);
    expect(expOnly.warehouses[0].groups[0].rows[0]).toMatchObject({ lotNo: 'L-EXP', isExpired: true });

    // 4. Xem nguồn chứng từ của ô A-01-01-02 (nhập 150 ngày 01/10, xuất CK 50 ngày 02/10 → tồn 100)
    const src = (
      await staff.get(
        `/api/reports/stock-by-location/sources?warehouseId=${ids.whRaw}&binId=${ids.binA12}&itemId=${ids.itemBag}&lotId=${ids.lotOk}&asOfDate=2026-10-02`,
      )
    ).body.data;
    expect(src.closingQty).toBe(100);
    expect(src.rows).toHaveLength(2);
    expect(src.rows[0].direction).toBe('in');
    expect(src.rows[1].direction).toBe('out');
    expect(src.rows[1].docNo).toBe(ck.docNo);

    // 5. Quyền báo cáo & quyền kho BR17
    expect((await noReportUser.get('/api/reports/stock-by-location?asOfDate=2026-10-02')).status).toBe(403);
    const restRep = (await restrictedWhUser.get('/api/reports/stock-by-location?asOfDate=2026-10-02')).body.data;
    expect(restRep.warehouses.map((w) => w.warehouseCode)).toEqual(['K-TP']);

    // 6. Xuất Excel: mở được bằng ExcelJS, có dòng bộ lọc/ngày chốt, số là Number thật
    const xlsRes = await staff
      .get('/api/reports/stock-by-location?asOfDate=2026-10-02&format=xlsx')
      .buffer(true)
      .parse(binaryParser);
    expect(xlsRes.status).toBe(200);
    const exWb = new ExcelJS.Workbook();
    await exWb.xlsx.load(xlsRes.body);
    const exWs = exWb.getWorksheet('Tồn theo vị trí');
    expect(String(exWs.getCell('A3').value)).toContain('02/10/2026');
    let numericQtyFound = 0;
    exWs.eachRow((row, rowNum) => {
      if (rowNum > 5 && typeof row.getCell(10).value === 'number') numericQtyFound += 1;
    });
    expect(numericQtyFound).toBeGreaterThanOrEqual(6);

    // 7. Xuất PDF A4 ngang (font DejaVu) & kiểm tra nhật ký xuất báo cáo
    const pdfRes = await staff
      .get('/api/reports/stock-by-location?asOfDate=2026-10-02&format=pdf')
      .buffer(true)
      .parse(binaryParser);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.body.subarray(0, 4).toString()).toBe('%PDF');

    const exportAudits = db.prepare("SELECT COUNT(*) FROM audit_logs WHERE action = 'REPORT_LOCATION_EXPORT'").pluck().get();
    expect(exportAudits).toBeGreaterThanOrEqual(2);
  });

  it('trường hợp lệch đối chiếu giữa tồn theo vị trí và NXT: tô đỏ/ghi rõ số chênh và CHẶN xuất Excel & PDF (422 BR-RPT1_RECONCILIATION_MISMATCH)', async () => {
    // Tạo tình huống dữ liệu lỗi trong stock_ledger: 1 dòng ghi nhận warehouse_id = K-NVL nhưng bin_id lại thuộc K-TP
    const sampleDoc = db.prepare("SELECT id FROM inventory_documents WHERE status = 'posted' AND warehouse_id = ? LIMIT 1").get(ids.whRaw);
    const sampleLine = db.prepare('SELECT id FROM inventory_document_lines WHERE document_id = ? LIMIT 1').get(sampleDoc.id);
    const corruptId = Number(
      db
        .prepare(
          `INSERT INTO stock_ledger
            (posting_date, period_ym, document_id, line_id, warehouse_id, bin_id, item_id, lot_id, qty_in_milli, qty_out_milli, unit_cost, value_in, value_out, cost_source)
           VALUES ('2026-10-02', 202610, ?, ?, ?, ?, ?, NULL, 7000, 0, 5000, 35000, 0, 'receipt')`,
        )
        .run(sampleDoc.id, sampleLine.id, ids.whRaw, ids.binFin, ids.itemBox).lastInsertRowid,
    );

    try {
      const rep = (await staff.get('/api/reports/stock-by-location?asOfDate=2026-10-02')).body.data;
      expect(rep.hasReconciliationError).toBe(true);
      expect(rep.canExport).toBe(false);
      const whRaw = rep.warehouses.find((w) => w.warehouseCode === 'K-NVL');
      expect(whRaw.reconciliation.isMatched).toBe(false);
      expect(whRaw.reconciliation.itemMismatches.some((m) => m.itemCode === 'HOP-50' && m.diffQty === -7)).toBe(true);

      // Chặn xuất Excel và PDF khi có lệch đối chiếu
      const blockXls = await staff.get('/api/reports/stock-by-location?asOfDate=2026-10-02&format=xlsx');
      expect(blockXls.status).toBe(422);
      expect(blockXls.body.error.code).toBe('BR-RPT1_RECONCILIATION_MISMATCH');

      const blockPdf = await staff.get('/api/reports/stock-by-location?asOfDate=2026-10-02&format=pdf');
      expect(blockPdf.status).toBe(422);
      expect(blockPdf.body.error.code).toBe('BR-RPT1_RECONCILIATION_MISMATCH');
    } finally {
      // Dọn dòng lỗi giả lập để DB sạch
      db.prepare('DELETE FROM stock_ledger WHERE id = ?').run(corruptId);
    }
  });

  it('nâng cấp từ CSDL main (014_) qua 015_ không mất dữ liệu, giữ nguyên bảng qr_scan_logs và chuyển quyền in nhãn', () => {
    const Database = db.constructor;
    const oldDb = new Database(':memory:');
    oldDb.pragma('foreign_keys = ON');
    const migDir = path.join(SERVER_ROOT, 'src', 'db', 'migrations');
    const files = fs.readdirSync(migDir).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort();

    oldDb.exec("CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT '')");
    for (const f of files.filter((x) => x <= '014_z')) {
      const sql = fs.readFileSync(path.join(migDir, f), 'utf8');
      const fkOff = /^\s*--\s*pragma:foreign_keys_off/i.test(sql);
      if (fkOff) oldDb.pragma('foreign_keys = OFF');
      oldDb.exec(sql);
      if (fkOff) oldDb.pragma('foreign_keys = ON');
      oldDb.prepare('INSERT INTO schema_migrations (name) VALUES (?)').run(f);
    }

    // Tạo dữ liệu cũ: user + role có quyền CAT_QR:print + dòng nhật ký qr_scan_logs
    oldDb.prepare("INSERT INTO users (username, full_name, password_hash) VALUES ('u_old', 'Old User', 'x')").run();
    const uid = oldDb.prepare("SELECT id FROM users WHERE username = 'u_old'").pluck().get();
    oldDb.prepare("INSERT INTO roles (code, name) VALUES ('OLD_ROLE', 'Vai trò cũ')").run();
    const rid = oldDb.prepare("SELECT id FROM roles WHERE code = 'OLD_ROLE'").pluck().get();
    oldDb.prepare("INSERT INTO role_permissions (role_id, function_code, action) VALUES (?, 'CAT_QR', 'print')").run(rid);
    oldDb
      .prepare("INSERT INTO qr_scan_logs (context_type, raw_code, result_status, scanned_by) VALUES ('lookup', 'ITM:OLD', 'confirmed', ?)")
      .run(uid);

    // Chạy migration 015_
    const applied = runMigrations(oldDb);
    expect(applied).toContain('015_gd6d_factory_excel_imports.sql');
    expect(oldDb.pragma('foreign_key_check')).toEqual([]);
    expect(oldDb.pragma('integrity_check', { simple: true })).toBe('ok');

    // Dữ liệu qr_scan_logs cũ được giữ nguyên
    expect(oldDb.prepare('SELECT COUNT(*) FROM qr_scan_logs').pluck().get()).toBe(1);
    // Quyền in nhãn đã được chuyển sang CAT_WAREHOUSE:print
    const migratedPerm = oldDb
      .prepare("SELECT 1 FROM role_permissions WHERE role_id = ? AND function_code = 'CAT_WAREHOUSE' AND action = 'print'")
      .get(rid);
    expect(migratedPerm).toBeTruthy();
    oldDb.close();
  });
});
