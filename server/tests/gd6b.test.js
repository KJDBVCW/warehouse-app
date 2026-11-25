import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { openDb, closeDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { runSeed } from '../src/db/seed.js';
import { createApp } from '../src/app.js';
import { SERVER_ROOT, config } from '../src/config/index.js';
import { backupDir } from '../src/core/backup.js';
import { setGraphClientForTest } from '../src/modules/excelOnline/graph.js';
import { evaluateSensorSignals } from '../src/modules/sensors/service.js';

let app;
let db;
let admin;
let staff;
let keeper;
let accountant;
let board;
let bod;
let restrictedK2;

const ids = {};

const binaryParser = (res, callback) => {
  res.setEncoding('binary');
  let data = '';
  res.on('data', (chunk) => {
    data += chunk;
  });
  res.on('end', () => callback(null, Buffer.from(data, 'binary')));
};

async function loginAs(username, password) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ username, password });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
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
  db = openDb(':memory:');
  runMigrations(db);
  runSeed(db, { adminPassword: 'AdminPassword1' });
  app = createApp();
  admin = await loginAs('admin', 'AdminPassword1');

  await admin.put('/api/company-info').send({
    name: 'CÔNG TY NHỰA GĐ6B',
    address: 'KCN Vĩnh Lộc, TP.HCM',
    taxCode: '0309998887',
  });

  // 1. Tạo các kho theo Phần A & Phần D (NVL, TP, Xử lý, Tái chế, Hủy)
  ids.whRaw = (
    await admin.post('/api/warehouses').send({
      code: 'K-NVL',
      name: 'Kho Nguyên vật liệu',
      type: 'raw',
      lengthCm: 2000,
      widthCm: 1200,
      storageConditions: ['dry', 'no_sun_heat'],
      designTempMax: 30,
      designHumidityMax: 65,
      doors: [{ type: 'in', label: 'Cửa nhập 1', wall: 'top', offsetCm: 100, widthCm: 250 }],
      aisles: [{ code: 'LD-CHINH', kind: 'main', xCm: 0, yCm: 500, lengthCm: 2000, widthCm: 200 }],
    })
  ).body.data.id;

  ids.whFin = (
    await admin.post('/api/warehouses').send({
      code: 'K-TP',
      name: 'Kho Thành phẩm',
      type: 'finished',
      lengthCm: 1600,
      widthCm: 1000,
      storageConditions: [],
    })
  ).body.data.id;

  ids.whProc = (
    await admin.post('/api/warehouses').send({
      code: 'K-XL',
      name: 'Kho Xử lý',
      type: 'processing',
      lengthCm: 1000,
      widthCm: 800,
      storageConditions: ['dry', 'no_sun_heat'],
      designTempMax: 25,
      designHumidityMax: 60,
    })
  ).body.data.id;

  ids.whRecycle = (
    await admin.post('/api/warehouses').send({
      code: 'K-TC',
      name: 'Kho Phế liệu tái chế',
      type: 'recycling',
      lengthCm: 1000,
      widthCm: 800,
    })
  ).body.data.id;

  ids.whDisp = (
    await admin.post('/api/warehouses').send({
      code: 'K-HUY',
      name: 'Kho Hủy',
      type: 'disposal',
      lengthCm: 800,
      widthCm: 600,
    })
  ).body.data.id;

  // 2. Tạo khu chuẩn có tọa độ cm
  ids.zDry = (
    await admin.post('/api/zones').send({
      warehouseId: ids.whRaw,
      code: 'A',
      name: 'Khu A – Hạt nhựa khô',
      type: 'storage',
      xCm: 0,
      yCm: 0,
      lengthCm: 1000,
      widthCm: 500,
      storageConditions: ['dry', 'no_sun_heat'],
      designTempMax: 25,
      designHumidityMax: 60,
    })
  ).body.data.id;

  ids.zGen = (
    await admin.post('/api/zones').send({
      warehouseId: ids.whRaw,
      code: 'B',
      name: 'Khu B – Thường',
      type: 'storage',
      xCm: 1000,
      yCm: 0,
      lengthCm: 1000,
      widthCm: 500,
    })
  ).body.data.id;

  ids.zFin = (
    await admin.post('/api/zones').send({
      warehouseId: ids.whFin,
      code: 'F',
      name: 'Khu TP',
      type: 'storage',
      xCm: 0,
      yCm: 0,
      lengthCm: 1200,
      widthCm: 800,
    })
  ).body.data.id;

  ids.zProc = (
    await admin.post('/api/zones').send({ warehouseId: ids.whProc, code: 'XL', name: 'Khu Xử lý', type: 'storage' })
  ).body.data.id;
  ids.zRec = (
    await admin.post('/api/zones').send({ warehouseId: ids.whRecycle, code: 'TC', name: 'Khu Tái chế', type: 'scrap' })
  ).body.data.id;
  ids.zDisp = (
    await admin.post('/api/zones').send({ warehouseId: ids.whDisp, code: 'HUY', name: 'Khu Hủy', type: 'scrap' })
  ).body.data.id;

  ids.binFin = (await admin.post('/api/bins').send({ zoneId: ids.zFin, code: 'F-01', binType: 'floor' })).body.data.id;
  ids.binProc = (await admin.post('/api/bins').send({ zoneId: ids.zProc, code: 'XL-01', binType: 'floor' })).body.data.id;
  ids.binRec = (await admin.post('/api/bins').send({ zoneId: ids.zRec, code: 'TC-01', binType: 'floor' })).body.data.id;
  ids.binDisp = (await admin.post('/api/bins').send({ zoneId: ids.zDisp, code: 'HUY-01', binType: 'floor' })).body.data.id;

  // 3. ĐVT, nhóm, vật tư, đối tác
  ids.kg = (await admin.post('/api/units').send({ code: 'KG', name: 'Kilogram' })).body.data.id;
  ids.bao = (await admin.post('/api/units').send({ code: 'BAO', name: 'Bao 25kg' })).body.data.id;
  ids.grp = (await admin.post('/api/item-groups').send({ code: 'G6B', name: 'Nhóm GĐ6B' })).body.data.id;

  ids.itemPlain = (
    await admin.post('/api/items').send({
      code: 'PP-01',
      name: 'Hạt nhựa PP chuẩn',
      itemType: 'raw',
      groupId: ids.grp,
      baseUnitId: ids.kg,
      lotTracked: true,
      plannedCost: 25000,
      spec: 'Bao 25 kg',
    })
  ).body.data.id;
  await admin.put(`/api/items/${ids.itemPlain}/units`).send({ units: [{ unitId: ids.bao, ratio: 25 }] });

  ids.itemDry = (
    await admin.post('/api/items').send({
      code: 'PA-HYGRO',
      name: 'Hạt nhựa PA hút ẩm mạnh',
      itemType: 'raw',
      groupId: ids.grp,
      baseUnitId: ids.kg,
      lotTracked: false,
      plannedCost: 40000,
      storageConditions: ['dry', 'no_sun_heat'],
      maxTemp: 25,
      maxHumidity: 60,
    })
  ).body.data.id;

  ids.itemScrap = (
    await admin.post('/api/items').send({
      code: 'PL-NHUA',
      name: 'Phế liệu nhựa nghiền',
      itemType: 'scrap',
      groupId: ids.grp,
      baseUnitId: ids.kg,
      lotTracked: false,
      plannedCost: 8000,
    })
  ).body.data.id;

  ids.ncc = (await admin.post('/api/partners').send({ code: 'NCC-6B', name: 'NCC 6B', isSupplier: true })).body.data.id;
  ids.kh = (await admin.post('/api/partners').send({ code: 'KH-6B', name: 'KH 6B', isCustomer: true })).body.data.id;

  // 4. Quyền & Người dùng
  const allWhs = [ids.whRaw, ids.whFin, ids.whProc, ids.whRecycle, ids.whDisp];
  const allInv = ['view', 'create', 'update', 'cancel', 'approve', 'unpost', 'print'];
  const roles = (await admin.get('/api/roles')).body.data;
  const roleId = (code) => roles.find((r) => r.code === code).id;

  await admin.put(`/api/roles/${roleId('WH_STAFF')}/permissions`).send({
    permissions: [
      ...['INV_RECEIPT', 'INV_ISSUE', 'INV_TRANSFER', 'INV_ASSEMBLY'].flatMap((fn) =>
        ['view', 'create', 'update', 'cancel'].map((action) => ({ functionCode: fn, action })),
      ),
      { functionCode: 'CAT_WAREHOUSE', action: 'view' },
      { functionCode: 'STOCKTAKE', action: 'view' },
      { functionCode: 'STOCKTAKE', action: 'update' },
    ],
  });
  await admin.put(`/api/roles/${roleId('STOREKEEPER')}/permissions`).send({
    permissions: [
      ...['INV_RECEIPT', 'INV_ISSUE', 'INV_TRANSFER', 'INV_ASSEMBLY'].flatMap((fn) =>
        allInv.map((action) => ({ functionCode: fn, action })),
      ),
      { functionCode: 'CAT_WAREHOUSE', action: 'view' },
      { functionCode: 'CAT_WAREHOUSE', action: 'update' },
      { functionCode: 'CAT_QR', action: 'view' },
      { functionCode: 'CAT_QR', action: 'print' },
      ...['view', 'create', 'update', 'cancel', 'import'].map((action) => ({ functionCode: 'STOCKTAKE', action })),
    ],
  });
  await admin.put(`/api/roles/${roleId('WH_ACCOUNTANT')}/permissions`).send({
    permissions: [
      ...['INV_RECEIPT', 'INV_ISSUE', 'INV_TRANSFER', 'INV_ASSEMBLY'].flatMap((fn) =>
        allInv.map((action) => ({ functionCode: fn, action })),
      ),
      { functionCode: 'CAT_WAREHOUSE', action: 'view' },
      { functionCode: 'REPORT', action: 'view' },
      { functionCode: 'REPORT', action: 'print' },
      { functionCode: 'STOCKTAKE', action: 'view' },
    ],
  });
  await admin.put(`/api/roles/${roleId('STOCKTAKE_BOARD')}/permissions`).send({
    permissions: [
      { functionCode: 'STOCKTAKE', action: 'view' },
      { functionCode: 'STOCKTAKE', action: 'approve' },
      { functionCode: 'CAT_WAREHOUSE', action: 'view' },
    ],
  });
  await admin.put(`/api/roles/${roleId('BOD')}/permissions`).send({
    permissions: [
      { functionCode: 'STOCKTAKE', action: 'view' },
      { functionCode: 'STOCKTAKE', action: 'approve' },
      { functionCode: 'CAT_WAREHOUSE', action: 'view' },
    ],
  });

  const mkUser = async (username, fullName, roleCodes, whs) => {
    const r = await admin.post('/api/users').send({ username, fullName, password: 'Password123', roleCodes });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    await admin.put(`/api/users/${r.body.data.id}/warehouses`).send({ warehouseIds: whs });
    return { id: r.body.data.id, agent: await loginAs(username, 'Password123') };
  };

  staff = (await mkUser('staff_6b', 'NV Kho 6B', ['WH_STAFF'], allWhs)).agent;
  keeper = (await mkUser('keeper_6b', 'Thủ kho 6B', ['STOREKEEPER'], allWhs)).agent;
  accountant = (await mkUser('acc_6b', 'Kế toán 6B', ['WH_ACCOUNTANT'], allWhs)).agent;
  board = (await mkUser('board_6b', 'Hội đồng KK 6B', ['STOCKTAKE_BOARD'], allWhs)).agent;
  bod = (await mkUser('bod_6b', 'Giám đốc 6B', ['BOD'], allWhs)).agent;
  restrictedK2 = (await mkUser('keeper_k2_only', 'Thủ kho chỉ K-TP', ['STOREKEEPER'], [ids.whFin])).agent;
});

afterAll(() => {
  setGraphClientForTest(null);
  const upDir = config.uploadDir;
  const bkDir = backupDir();
  closeDb();
  const realDataDir = path.resolve(SERVER_ROOT, 'data');
  for (const d of [upDir, bkDir]) {
    if (!path.resolve(d).startsWith(realDataDir)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  }
});

describe('GĐ6B-A1: Ràng buộc kích thước (cm), chống chồng lấn, không thu nhỏ làm rơi, khóa ô đang dùng', () => {
  it('chặn khu/kệ nằm ngoài biên, chồng lấn, thu nhỏ làm rơi đối tượng và bảo vệ ô đã có tồn/phát sinh', async () => {
    // 1. Khu vượt ngoài mặt bằng kho (2000×1200) → BR-LY1_OUT_OF_BOUNDS
    const zOut = await admin.post('/api/zones').send({
      warehouseId: ids.whRaw,
      code: 'OUT',
      name: 'Khu ngoài kho',
      type: 'storage',
      xCm: 1800,
      yCm: 0,
      lengthCm: 500,
      widthCm: 400,
    });
    expect(zOut.status).toBe(422);
    expect(zOut.body.error.code).toBe('BR-LY1_OUT_OF_BOUNDS');

    // 2. Khu chồng lấn với Khu A (0..1000, 0..500) → BR-LY3_OVERLAP
    const zOv = await admin.post('/api/zones').send({
      warehouseId: ids.whRaw,
      code: 'OV',
      name: 'Khu chồng A',
      type: 'storage',
      xCm: 900,
      yCm: 100,
      lengthCm: 300,
      widthCm: 300,
    });
    expect(zOv.status).toBe(422);
    expect(zOv.body.error.code).toBe('BR-LY3_OVERLAP');

    // 3. Tạo kệ hợp lệ trong Khu B (1000..2000, 0..500)
    const rk1 = await admin.post('/api/racks').send({
      zoneId: ids.zGen,
      code: 'B-01',
      xCm: 1050,
      yCm: 50,
      lengthCm: 300,
      depthCm: 100,
      orientation: 'horizontal',
      heightCm: 400,
      levels: 2,
      baysPerLevel: 2,
    });
    expect(rk1.status, JSON.stringify(rk1.body)).toBe(201);
    ids.rackB1 = rk1.body.data.id;

    // 4. Kệ nằm ngoài Khu B → BR-LY1
    const rkOut = await admin.post('/api/racks').send({
      zoneId: ids.zGen,
      code: 'B-OUT',
      xCm: 1900,
      yCm: 50,
      lengthCm: 200,
      depthCm: 100,
      orientation: 'horizontal',
      heightCm: 300,
      levels: 2,
      baysPerLevel: 2,
    });
    expect(rkOut.status).toBe(422);
    expect(rkOut.body.error.code).toBe('BR-LY1_OUT_OF_BOUNDS');

    // 5. Kệ chồng lên B-01 → BR-LY3_OVERLAP
    const rkOv = await admin.post('/api/racks').send({
      zoneId: ids.zGen,
      code: 'B-OV',
      xCm: 1200,
      yCm: 80,
      lengthCm: 200,
      depthCm: 100,
      orientation: 'horizontal',
      heightCm: 300,
      levels: 2,
      baysPerLevel: 2,
    });
    expect(rkOv.status).toBe(422);
    expect(rkOv.body.error.code).toBe('BR-LY3_OVERLAP');

    // 6. Ô vượt kích thước kệ (width 200 × 2 ngăn = 400 > rack 300) → BR-LY1
    const binBig = await admin.post('/api/bins').send({
      zoneId: ids.zGen,
      rackId: ids.rackB1,
      code: 'B-01-01-01',
      levelNo: 1,
      bayNo: 1,
      widthCm: 200,
      depthCm: 100,
      heightCm: 150,
    });
    expect(binBig.status).toBe(422);
    expect(binBig.body.error.code).toBe('BR-LY1_OUT_OF_BOUNDS');

    // Tạo ô hợp lệ trên B-01
    const binOk = await admin.post('/api/bins').send({
      zoneId: ids.zGen,
      rackId: ids.rackB1,
      code: 'B-01-01-01',
      levelNo: 1,
      bayNo: 1,
      widthCm: 140,
      depthCm: 90,
      heightCm: 150,
      capacity: 100,
      capacityUnit: 'kg',
    });
    expect(binOk.status, JSON.stringify(binOk.body)).toBe(201);
    ids.binB1 = binOk.body.data.id;

    // 7. Thu nhỏ kho làm Khu B rơi ra ngoài → BR-LY4_SHRINK_VIOLATION
    const whCur = (await admin.get(`/api/warehouses/${ids.whRaw}`)).body.data;
    const shrinkWh = await admin.put(`/api/warehouses/${ids.whRaw}`).send({
      ...whCur,
      lengthCm: 1500,
    });
    expect(shrinkWh.status).toBe(422);
    expect(shrinkWh.body.error.code).toBe('BR-LY4_SHRINK_VIOLATION');

    // 8. Thu nhỏ kệ làm ô B-01-01-01 (rộng 140×2=280) vượt kệ → BR-LY4
    const shrinkRk = await admin.put(`/api/racks/${ids.rackB1}`).send({
      zoneId: ids.zGen,
      code: 'B-01',
      xCm: 1050,
      yCm: 50,
      lengthCm: 250,
      depthCm: 100,
      orientation: 'horizontal',
      heightCm: 400,
      levels: 2,
      baysPerLevel: 2,
    });
    expect(shrinkRk.status).toBe(422);
    expect(shrinkRk.body.error.code).toBe('BR-LY4_SHRINK_VIOLATION');

    // 9. Nhập tồn vào ô B-01-01-01 (90/100 kg = 90% → gần đầy) → kiểm tra khóa đổi mã / chuyển khu / ngừng dùng
    await postDoc(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-07-02',
      reason: 'other',
      warehouseId: ids.whRaw,
      note: 'Nhập tồn test bảo vệ ô',
      lines: [
        {
          itemId: ids.itemPlain,
          unitId: ids.kg,
          qty: 90,
          binId: ids.binB1,
          unitCost: 25000,
          newLot: { lotNo: 'LO-6B-01', mfgDate: '2026-07-01', expDate: '2027-07-01' },
        },
      ],
    });
    ids.lot01 = db.prepare("SELECT id FROM lots WHERE lot_no = 'LO-6B-01'").pluck().get();

    // Không đổi mã ô khi có tồn
    const renameBin = await admin.put(`/api/bins/${ids.binB1}`).send({
      zoneId: ids.zGen,
      rackId: ids.rackB1,
      code: 'B-01-RENAMED',
      levelNo: 1,
      bayNo: 1,
      widthCm: 140,
      depthCm: 90,
      heightCm: 150,
      capacity: 100,
      capacityUnit: 'kg',
    });
    expect(renameBin.status).toBe(422);
    expect(renameBin.body.error.code).toBe('BR-LY2_BIN_IN_USE');

    // Không chuyển khu khi có tồn
    const moveBin = await admin.put(`/api/bins/${ids.binB1}`).send({
      zoneId: ids.zDry,
      code: 'B-01-01-01',
      widthCm: 140,
      depthCm: 90,
      heightCm: 150,
      capacity: 100,
      capacityUnit: 'kg',
    });
    expect(moveBin.status).toBe(422);
    expect(['BR-V3_BIN_HAS_STOCK', 'BR-LY2_BIN_IN_USE']).toContain(moveBin.body.error.code);

    // ĐƯỢC đổi kích thước ô nếu vẫn hợp lệ với kệ
    const resizeBin = await admin.put(`/api/bins/${ids.binB1}`).send({
      zoneId: ids.zGen,
      rackId: ids.rackB1,
      code: 'B-01-01-01',
      levelNo: 1,
      bayNo: 1,
      widthCm: 145,
      depthCm: 95,
      heightCm: 160,
      capacity: 100,
      capacityUnit: 'kg',
    });
    expect(resizeBin.status, JSON.stringify(resizeBin.body)).toBe(200);
    expect(resizeBin.body.data.widthCm).toBe(145);
  });
});

describe('GĐ6B-A2/A3/A4: Sơ đồ 4 cấp & Sinh sơ đồ POG (xem trước, xác nhận, chặn ô đang dùng)', () => {
  it('sinh sơ đồ Khu A: xem trước không ghi DB, xác nhận sinh đúng mã Khu-Kệ-Tầng-Ngăn, ngừng ô trống cũ & chặn nếu ô có tồn', async () => {
    // Tạo trước 1 ô trống cũ ở Khu A để kiểm tra chuyển Ngừng theo dõi
    const oldEmpty = (await admin.post('/api/bins').send({ zoneId: ids.zDry, code: 'A-CU-TRONG', binType: 'floor' })).body.data.id;

    const genBody = {
      warehouseId: ids.whRaw,
      zoneId: ids.zDry,
      rackLengthCm: 400,
      rackDepthCm: 120,
      rackHeightCm: 360,
      levels: 2,
      baysPerLevel: 2,
      binWidthCm: 180,
      binDepthCm: 110,
      binHeightCm: 160,
      aisleWidthCm: 150,
      orientation: 'horizontal',
    };

    const racksBefore = db.prepare('SELECT COUNT(*) FROM racks').pluck().get();
    const binsBefore = db.prepare('SELECT COUNT(*) FROM bins').pluck().get();

    // 1. Xem trước → KHÔNG ghi gì vào DB
    const prev = await keeper.post('/api/layout/generate/preview').send(genBody);
    expect(prev.status, JSON.stringify(prev.body)).toBe(200);
    expect(prev.body.data.canCommit).toBe(true);
    // Khu A = 1000×500; ngang 400 + lối 150 → cols = floor(1150/550)=2; rows = floor(650/270)=2 → 4 kệ × 4 ô = 16 ô
    expect(prev.body.data.rackCount).toBe(4);
    expect(prev.body.data.binCount).toBe(16);
    expect(prev.body.data.binsToDeactivateCount).toBe(1);
    expect(db.prepare('SELECT COUNT(*) FROM racks').pluck().get()).toBe(racksBefore);
    expect(db.prepare('SELECT COUNT(*) FROM bins').pluck().get()).toBe(binsBefore);

    // 2. Xác nhận sinh sơ đồ
    const commit = await keeper.post('/api/layout/generate/commit').send(genBody);
    expect(commit.status, JSON.stringify(commit.body)).toBe(201);
    expect(commit.body.data.rackCount).toBe(4);
    expect(commit.body.data.binsCreatedCount).toBe(16);
    expect(commit.body.data.binsDeactivatedCount).toBe(1);

    // Ô trống cũ chuyển inactive (không xóa cứng)
    expect(db.prepare('SELECT status FROM bins WHERE id = ?').pluck().get(oldEmpty)).toBe('inactive');

    // Mã ô đúng chuẩn Khu-Kệ-Tầng-Ngăn
    const a010101 = db.prepare("SELECT id FROM bins WHERE warehouse_id = ? AND code = 'A-01-01-01'").pluck().get(ids.whRaw);
    const a040202 = db.prepare("SELECT id FROM bins WHERE warehouse_id = ? AND code = 'A-04-02-02'").pluck().get(ids.whRaw);
    expect(a010101).toBeTruthy();
    expect(a040202).toBeTruthy();
    ids.binA1 = a010101;
    ids.binA4 = a040202;
    ids.rackA1 = db.prepare("SELECT id FROM racks WHERE warehouse_id = ? AND code = 'A-01'").pluck().get(ids.whRaw);

    // 3. Nhập hàng vào ô A-04-02-02 rồi thử sinh bố cục nhỏ hơn (chỉ còn 1 kệ → mất A-04-02-02) → BR-LY2_BIN_IN_USE, không ghi gì!
    await postDoc(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-07-03',
      reason: 'other',
      warehouseId: ids.whRaw,
      note: 'Nhập vào A-04-02-02 để test BR-LY2',
      lines: [{ itemId: ids.itemDry, unitId: ids.kg, qty: 50, binId: ids.binA4, unitCost: 40000 }],
    });

    const shrinkGen = await keeper.post('/api/layout/generate/commit').send({
      ...genBody,
      rackLengthCm: 900, // chỉ xếp vừa 1 cột × 2 hàng = 2 kệ (mất kệ A-03, A-04!)
      binWidthCm: 400,
    });
    expect(shrinkGen.status).toBe(422);
    expect(shrinkGen.body.error.code).toBe('BR-LY2_BIN_IN_USE');
    // Ô A-04-02-02 vẫn active!
    expect(db.prepare('SELECT status FROM bins WHERE id = ?').pluck().get(ids.binA4)).toBe('active');

    // 4. Kiểm tra Sơ đồ tổng quan (A2) + phân quyền kho & Mặt bằng kho (A3) + Chi tiết ô (A0.4)
    const ovAll = (await keeper.get('/api/layout/overview')).body.data;
    expect(ovAll.warehouses.some((w) => w.id === ids.whRaw)).toBe(true);
    const ovK2 = (await restrictedK2.get('/api/layout/overview')).body.data;
    expect(ovK2.warehouses.every((w) => w.id === ids.whFin)).toBe(true);

    const fp = (await keeper.get(`/api/layout/warehouses/${ids.whRaw}?itemId=${ids.itemPlain}`)).body.data;
    expect(fp.highlightedBinIds).toContain(ids.binB1);
    const b1Detail = (await keeper.get(`/api/layout/bins/${ids.binB1}`)).body.data;
    expect(b1Detail.displayStatus).toBe('nearly_full'); // 90 / 100 kg = 90% >= 80%
    expect(b1Detail.fillPct).toBe(90);
    expect(b1Detail.qrCode).toBe('LOC:K-NVL/B-01-01-01');
  });
});

describe('GĐ6B-A5: Danh sách in kiểm kê theo đường đi (đếm mù mặc định, PDF có QR, Excel nhập ngược)', () => {
  it('chặn người không có quyền duyệt kiểm kê in SL sổ sách; xuất PDF/Excel từ phiếu kiểm kê và nhập ngược thành công', async () => {
    // Tạo & chụp tồn phiếu kiểm kê trên kho K-NVL
    const stCreate = await keeper.post('/api/stocktakes').send({
      docDate: '2026-07-05',
      postingDate: '2026-07-05',
      warehouseId: ids.whRaw,
      scopeType: 'warehouse',
      note: 'Kiểm kê test A5 & B5',
    });
    expect(stCreate.status).toBe(201);
    ids.stocktakeId = stCreate.body.data.id;

    const snap = await keeper
      .post(`/api/stocktakes/${ids.stocktakeId}/snapshot`)
      .send({ version: stCreate.body.data.version });
    expect(snap.status).toBe(200);

    // 1. Mặc định đếm mù (không có bookQty), sắp theo đường đi Khu A trước Khu B
    const blindJson = await keeper.get(`/api/layout/stocktake-sheet?stocktakeId=${ids.stocktakeId}`);
    expect(blindJson.status).toBe(200);
    expect(blindJson.body.data.header.includeBookQty).toBe(false);
    expect(blindJson.body.data.rows[0].zoneCode).toBe('A');
    expect(blindJson.body.data.rows[0].bookQty).toBeUndefined();

    // 2. Thủ kho (không có STOCKTAKE approve) đòi in kèm SL sổ sách → 403
    const forbiddenBook = await keeper.get(`/api/layout/stocktake-sheet?stocktakeId=${ids.stocktakeId}&includeBookQty=true`);
    expect(forbiddenBook.status).toBe(403);

    // 3. Hội đồng kiểm kê (có STOCKTAKE approve) in kèm SL sổ sách → 200
    const allowedBook = await board.get(`/api/layout/stocktake-sheet?stocktakeId=${ids.stocktakeId}&includeBookQty=true`);
    expect(allowedBook.status).toBe(200);
    expect(allowedBook.body.data.header.bookQtyNotice).toBe('Có SL sổ sách');
    expect(allowedBook.body.data.rows[0].bookQty).toBe(50);

    // 4. In PDF hợp lệ
    const pdfRes = await keeper
      .get(`/api/layout/stocktake-sheet?stocktakeId=${ids.stocktakeId}&format=pdf`)
      .buffer()
      .parse(binaryParser);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.body.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    // 5. Xuất Excel → điền cột "Số lượng thực tế*" → nhập ngược lại vào `stocktake-counts`!
    const xlsxRes = await keeper
      .get(`/api/layout/stocktake-sheet?stocktakeId=${ids.stocktakeId}&format=xlsx`)
      .buffer()
      .parse(binaryParser);
    expect(xlsxRes.status).toBe(200);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxRes.body);
    const ws = wb.getWorksheet('Dữ liệu');
    expect(ws).toBeTruthy();
    // Tìm cột "Số lượng thực tế*" và điền đúng SL sổ sách để test nhập ngược
    let qtyCol = -1;
    let binCol = -1;
    ws.getRow(1).eachCell((cell, colNumber) => {
      const h = String(cell.value ?? '').trim();
      if (h.startsWith('Số lượng thực tế')) qtyCol = colNumber;
      if (h.startsWith('Mã ô')) binCol = colNumber;
    });
    expect(qtyCol).toBeGreaterThan(0);
    expect(binCol).toBeGreaterThan(0);
    ws.eachRow((row, rn) => {
      if (rn === 1) return;
      const bCode = String(row.getCell(binCol).value ?? '');
      row.getCell(qtyCol).value = bCode === 'A-04-02-02' ? 50 : 90;
    });
    const filledBuf = Buffer.from(await wb.xlsx.writeBuffer());

    const valRes = await keeper
      .post(`/api/imports/stocktake-counts/validate?stocktakeId=${ids.stocktakeId}`)
      .attach('file', filledBuf, 'filled-stocktake.xlsx');
    expect(valRes.status, JSON.stringify(valRes.body)).toBe(200);
    expect(valRes.body.data.errors).toHaveLength(0);

    // 6. Đã ghi nhật ký in kiểm kê `STOCKTAKE_SHEET_PRINT`
    const auditPrint = db.prepare("SELECT COUNT(*) FROM audit_logs WHERE action = 'STOCKTAKE_SHEET_PRINT'").pluck().get();
    expect(auditPrint).toBeGreaterThanOrEqual(4);
  });
});

describe('GĐ6B-B1..B7: QR trong vận hành kho (tra cứu RCK/BR17, Putaway, Soạn hàng B3, Kiểm kê phát sinh B5, Chuyển vị trí B6, Nhãn kệ B7)', () => {
  it('B1, B5, B7: giải mã RCK:, chặn BR17 khi quét kho ngoài quyền, kiểm kê QR thêm dòng phát sinh khi đếm, in nhãn kệ & 01-VT có QR DOC:', async () => {
    // B1: Quét RCK:K-NVL/A-01
    const rckScan = await keeper.get('/api/scan?code=RCK:K-NVL/A-01');
    expect(rckScan.status).toBe(200);
    expect(rckScan.body.data).toMatchObject({ type: 'rack', id: ids.rackA1, warehouseId: ids.whRaw });

    // BR17: Người chỉ có quyền K-TP không được quét LOC hoặc RCK của K-NVL → 403
    const deniedBin = await restrictedK2.get('/api/scan?code=LOC:K-NVL/A-01-01-01');
    expect(deniedBin.status).toBe(403);
    const deniedRck = await restrictedK2.get('/api/scan?code=RCK:K-NVL/A-01');
    expect(deniedRck.status).toBe(403);

    // B5: Kiểm kê QR – quét mặt hàng `PA-HYGRO` tại ô `A-01-01-01` (không có trong danh sách chụp tồn) → tự thêm dòng phát sinh khi đếm (SL sổ = 0)
    const scanCnt = await keeper.post(`/api/stocktakes/${ids.stocktakeId}/scan-count`).send({
      binScan: 'LOC:K-NVL/A-01-01-01',
      itemOrLotScan: 'ITM:PA-HYGRO',
      countedQty: 5,
      reason: 'Hàng mới phát hiện khi đếm',
      resolution: 'Bổ sung tồn',
    });
    expect(scanCnt.status, JSON.stringify(scanCnt.body)).toBe(200);
    expect(scanCnt.body.data).toMatchObject({ isUnexpected: true, bookQty: 0, countedQty: 5, diffQty: 5 });

    // Hủy phiếu kiểm kê để mở khóa BR-K1 cho các test sau trên K-NVL
    const stLatest = (await keeper.get(`/api/stocktakes/${ids.stocktakeId}`)).body.data;
    const stCancel = await keeper
      .post(`/api/stocktakes/${ids.stocktakeId}/cancel`)
      .send({ version: stLatest.version, comment: 'Dọn dẹp sau test B5' });
    expect(stCancel.status, JSON.stringify(stCancel.body)).toBe(200);

    // B7: In nhãn QR kệ (RCK:) ra PDF hợp lệ
    const rckPdf = await keeper
      .post('/api/labels/qr')
      .send({ type: 'rack', ids: [ids.rackA1] })
      .buffer()
      .parse(binaryParser);
    expect(rckPdf.status).toBe(200);
    expect(rckPdf.body.subarray(0, 5).toString('ascii')).toBe('%PDF-');
  });

  it('B2, B3, B6: kiểm tra Putaway QR, soạn hàng QR (chặn sai ô/lô, lưu vết, không tự ghi sổ) và chuyển vị trí nhanh tạo phiếu nháp', async () => {
    // B2: Gán POG cho PP-01 tại A-01-01-01, quét ô khác (B-01-01-01) → cảnh báo khác gợi ý POG
    await admin.put(`/api/items/${ids.itemPlain}/bins`).send({ bins: [{ binId: ids.binA1, priority: 1 }] });
    const putWarn = await keeper.post('/api/qr-ops/putaway-check').send({
      warehouseId: ids.whRaw,
      itemId: ids.itemPlain,
      binScan: 'LOC:K-NVL/B-01-01-01',
      qty: 5,
    });
    expect(putWarn.status, JSON.stringify(putWarn.body)).toBe(200);
    expect(putWarn.body.data.warning).toContain('khác gợi ý Putaway/POG');

    // B3: Lập nháp phiếu xuất kho XK từ B-01-01-01 lô LO-6B-01
    const xkDraft = (
      await staff.post('/api/inventory-documents').send({
        docType: 'XK',
        docDate: '2026-07-06',
        reason: 'other',
        warehouseId: ids.whRaw,
        note: 'Xuất test soạn hàng QR B3',
        lines: [{ itemId: ids.itemPlain, unitId: ids.kg, qty: 10, binId: ids.binB1, lotId: ids.lot01 }],
      })
    ).body.data;
    const xkLineId = xkDraft.lines[0].id;

    // Quét sai ô → 422 QR_SCAN_MISMATCH, KHÔNG đánh dấu xác nhận, vẫn lưu vết lỗi
    const wrongBin = await keeper.post(`/api/inventory-documents/${xkDraft.id}/scan-confirm`).send({
      lineId: xkLineId,
      binScan: 'LOC:K-NVL/A-01-01-01',
      itemOrLotScan: 'LOT:PP-01/LO-6B-01',
    });
    expect(wrongBin.status).toBe(422);
    expect(wrongBin.body.error.code).toBe('QR_SCAN_MISMATCH');

    // Quét đúng ô & đúng lô → xác nhận thành công, 1/1 dòng đã quét, phiếu vẫn ở trạng thái draft (không tự gửi/ghi sổ!)
    const rightScan = await keeper.post(`/api/inventory-documents/${xkDraft.id}/scan-confirm`).send({
      lineId: xkLineId,
      binScan: 'LOC:K-NVL/B-01-01-01',
      itemOrLotScan: 'LOT:PP-01/LO-6B-01',
    });
    expect(rightScan.status, JSON.stringify(rightScan.body)).toBe(200);
    expect(rightScan.body.data.progressText).toBe('1/1 dòng đã quét');
    expect(rightScan.body.data.status).toBe('draft');
    expect(rightScan.body.data.logs.length).toBeGreaterThanOrEqual(2);

    // B6: Chuyển vị trí nhanh bằng QR → tạo phiếu NHÁP CK relocate
    const reloc = await keeper.post('/api/qr-ops/quick-relocate').send({
      fromBinScan: 'LOC:K-NVL/B-01-01-01',
      itemOrLotScan: 'LOT:PP-01/LO-6B-01',
      toBinScan: 'LOC:K-NVL/A-01-01-01',
      qty: 5,
      docDate: '2026-07-06',
    });
    expect(reloc.status, JSON.stringify(reloc.body)).toBe(201);
    expect(reloc.body.data).toMatchObject({ docType: 'CK', reason: 'relocate', status: 'draft' });
  });
});

describe('GĐ6B-C: Sơ đồ kho trên Excel Online (Microsoft 365 giả lập) & dự phòng tải/nhập file', () => {
  it('xuất có sheet Sơ đồ + Khu/Kệ/Ô; kiểm tra ràng buộc (1 dòng lỗi không ghi gì); áp dụng diff trước/sau & không lộ bí mật', async () => {
    // 1. Khi chưa kết nối M365 vẫn tải file Excel về máy được (dự phòng)
    const dlRes = await keeper
      .get(`/api/layout/warehouses/${ids.whRaw}/excel/download`)
      .buffer()
      .parse(binaryParser);
    expect(dlRes.status).toBe(200);
    const wbCheck = new ExcelJS.Workbook();
    await wbCheck.xlsx.load(dlRes.body);
    expect(wbCheck.worksheets.map((w) => w.name)).toEqual(['Sơ đồ', 'Khu', 'Kệ', 'Ô']);

    // 2. Giả lập Microsoft Graph (không gọi mạng thật)
    let storedOnlineBuf = null;
    setGraphClientForTest({
      buildAuthUrl: (state) => `https://mock.microsoft.test/auth?state=${state}`,
      async exchangeCodeForTokens() {
        return {
          accessToken: 'SUPER_SECRET_ACCESS_TOKEN_XYZ',
          refreshToken: 'SUPER_SECRET_REFRESH_TOKEN_XYZ',
          expiresIn: 3600,
          scope: 'Files.ReadWrite.All',
          email: 'keeper@nhua.test',
          displayName: 'Thủ kho M365',
        };
      },
      async uploadWorkbook({ fileName, buffer }) {
        storedOnlineBuf = Buffer.from(buffer);
        return {
          driveId: 'drive-mock-1',
          itemId: 'item-mock-1',
          fileName,
          webUrl: 'https://mock.sharepoint.test/SoDoKho-K-NVL.xlsx',
          etag: 'etag-v1',
          lastModifiedBy: 'Thủ kho M365',
          lastModifiedAt: '2026-07-07T08:00:00Z',
        };
      },
      async downloadWorkbook() {
        return {
          buffer: storedOnlineBuf,
          fileName: 'SoDoKho-K-NVL.xlsx',
          etag: 'etag-v2',
          lastModifiedBy: 'Kỹ sư Kho M365',
          lastModifiedAt: '2026-07-07T09:30:00Z',
        };
      },
    });

    // Liên kết tài khoản M365 → token lưu mã hóa, không xuất hiện plaintext trong DB hay audit_logs!
    const cb = await keeper.post('/api/ms365/callback').send({ code: 'mock-oauth-code' });
    expect(cb.status).toBe(200);
    expect(cb.body.data.connected).toBe(true);
    const rawTokRow = db.prepare('SELECT access_token_enc FROM ms365_user_tokens').pluck().get();
    expect(rawTokRow).not.toContain('SUPER_SECRET_ACCESS_TOKEN_XYZ');
    const leakedAudit = db
      .prepare("SELECT COUNT(*) FROM audit_logs WHERE after_json LIKE '%SUPER_SECRET%'")
      .pluck()
      .get();
    expect(leakedAudit).toBe(0);

    // Xuất lên Excel Online
    const expOnline = await keeper.post(`/api/layout/warehouses/${ids.whRaw}/excel-online/export`);
    expect(expOnline.status).toBe(200);
    expect(expOnline.body.data.link.webUrl).toContain('mock.sharepoint.test');

    // 3. Người dùng sửa trên Excel Online làm 1 dòng sai (ngừng ô B-01-01-01 đang có tồn!) → preview báo lỗi & apply chặn, không ghi gì
    const wbBad = new ExcelJS.Workbook();
    await wbBad.xlsx.load(storedOnlineBuf);
    const wsBinsBad = wbBad.getWorksheet('Ô');
    wsBinsBad.eachRow((row, rn) => {
      if (rn > 1 && String(row.getCell(1).value) === 'B-01-01-01') {
        row.getCell(16).value = 'inactive'; // Trạng thái = inactive cho ô đang có tồn!
      }
    });
    // Thêm luôn 1 khu mới hợp lệ để chứng minh sai 1 dòng là KHÔNG ghi gì cả
    wbBad.getWorksheet('Khu').addRow(['C', 'Khu C mới', 'storage', 0, 700, 800, 400, '#95de64', '', '', '', 'active']);
    storedOnlineBuf = Buffer.from(await wbBad.xlsx.writeBuffer());

    const prevBad = await keeper.post(`/api/layout/warehouses/${ids.whRaw}/excel-online/preview`);
    expect(prevBad.status).toBe(200);
    expect(prevBad.body.data.canApply).toBe(false);
    expect(prevBad.body.data.errors.some((e) => e.code === 'BR-V3_BIN_HAS_STOCK' || e.code === 'BR-LY2_BIN_IN_USE')).toBe(true);

    const applyBad = await keeper.post(`/api/layout/warehouses/${ids.whRaw}/excel-online/apply`);
    expect(applyBad.status).toBe(422);
    expect(applyBad.body.error.code).toBe('EXCEL_LAYOUT_INVALID');
    expect(db.prepare("SELECT 1 FROM zones WHERE warehouse_id = ? AND code = 'C'").get(ids.whRaw)).toBeUndefined();

    // 4. Sửa hợp lệ (khôi phục trạng thái B-01-01-01 = active, giữ Khu C mới) → preview ra diff & apply thành công!
    const wbGood = new ExcelJS.Workbook();
    await wbGood.xlsx.load(storedOnlineBuf);
    wbGood.getWorksheet('Ô').eachRow((row, rn) => {
      if (rn > 1 && String(row.getCell(1).value) === 'B-01-01-01') {
        row.getCell(16).value = 'active';
      }
    });
    storedOnlineBuf = Buffer.from(await wbGood.xlsx.writeBuffer());

    const prevGood = await keeper.post(`/api/layout/warehouses/${ids.whRaw}/excel-online/preview`);
    expect(prevGood.status).toBe(200);
    expect(prevGood.body.data.canApply).toBe(true);
    expect(prevGood.body.data.lastModifiedBy).toBe('Kỹ sư Kho M365');
    expect(prevGood.body.data.diff.zones.created).toHaveLength(1);

    const applyGood = await keeper.post(`/api/layout/warehouses/${ids.whRaw}/excel-online/apply`);
    expect(applyGood.status, JSON.stringify(applyGood.body)).toBe(200);
    expect(db.prepare("SELECT 1 FROM zones WHERE warehouse_id = ? AND code = 'C'").get(ids.whRaw)).toBeTruthy();
    expect(db.prepare("SELECT COUNT(*) FROM audit_logs WHERE action = 'EXCEL_LAYOUT_APPLY'").pluck().get()).toBe(1);
  });
});

describe('GĐ6B-D & E: Kho xử lý, Kho hủy, Kho tái chế, Khu cách ly, Đổi loại kho & Điều kiện bảo quản (chặn BR-ST1)', () => {
  it('D1–D4: chặn tạo mới khu cách ly; kho xử lý chỉ ra theo 4 hướng; kho hủy chỉ xuất hủy; đổi loại kho chỉ khi kho trống', async () => {
    // D1: Không tạo mới khu loại quarantine
    const qZone = await admin.post('/api/zones').send({
      warehouseId: ids.whRaw,
      code: 'CL-NEW',
      name: 'Khu cách ly mới',
      type: 'quarantine',
    });
    expect(qZone.status).toBe(422);
    expect(qZone.body.error.code).toBe('BR-WH3_QUARANTINE_ZONE_DEPRECATED');

    // Nhập hàng vào Kho xử lý (K-XL)
    await postDoc(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-07-08',
      reason: 'other',
      warehouseId: ids.whProc,
      note: 'Hàng lỗi đưa vào kho xử lý',
      lines: [{ itemId: ids.itemDry, unitId: ids.kg, qty: 40, binId: ids.binProc, unitCost: 40000 }],
    });

    // D4: Kho xử lý đang có tồn → không đổi loại kho được
    const curProc = (await admin.get(`/api/warehouses/${ids.whProc}`)).body.data;
    const chgLocked = await admin.put(`/api/warehouses/${ids.whProc}`).send({ ...curProc, type: 'raw' });
    expect(chgLocked.status).toBe(422);
    expect(chgLocked.body.error.code).toBe('BR-WH4_WAREHOUSE_TYPE_LOCKED');

    // Kho trống hoàn toàn → đổi loại kho ĐƯỢC
    const whEmpty = (await admin.post('/api/warehouses').send({ code: 'K-TRONG', name: 'Kho trống', type: 'goods' })).body.data;
    const chgOk = await admin.put(`/api/warehouses/${whEmpty.id}`).send({ ...whEmpty, type: 'processing' });
    expect(chgOk.status).toBe(200);
    expect(chgOk.body.data.type).toBe('processing');

    // D1: Từ kho xử lý xuất lý do `other` hoặc `disposal` → chặn BR-WH1
    const procBadXk = await staff.post('/api/inventory-documents').send({
      docType: 'XK',
      docDate: '2026-07-09',
      reason: 'other',
      warehouseId: ids.whProc,
      note: 'Thử xuất khác từ kho xử lý',
      lines: [{ itemId: ids.itemDry, unitId: ids.kg, qty: 5, binId: ids.binProc }],
    });
    expect(procBadXk.status).toBe(422);
    expect(procBadXk.body.error.code).toBe('BR-WH1_PROCESSING_OUT_NOT_ALLOWED');

    // D1: Từ kho xử lý chuyển về kho thường thiếu kết quả kiểm tra → chặn BR-WH1
    const procNoInspect = await staff.post('/api/inventory-documents').send({
      docType: 'CK',
      docDate: '2026-07-09',
      reason: 'transfer',
      warehouseId: ids.whProc,
      destWarehouseId: ids.whRaw,
      note: 'Chuyển về kho thường quên kết quả QC',
      lines: [{ itemId: ids.itemDry, unitId: ids.kg, qty: 10, binId: ids.binProc }],
    });
    expect(procNoInspect.status).toBe(422);
    expect(procNoInspect.body.error.code).toBe('BR-WH1_PROCESSING_OUT_NOT_ALLOWED');

    // D1: Chuyển từ kho xử lý về kho thường CÓ kết quả kiểm tra đạt → 201 OK!
    const procInspectOk = await staff.post('/api/inventory-documents').send({
      docType: 'CK',
      docDate: '2026-07-09',
      reason: 'transfer',
      warehouseId: ids.whProc,
      destWarehouseId: ids.whRaw,
      inspectionResult: 'Đạt QC theo biên bản BB-QC-09',
      note: 'Đạt kiểm tra chuyển về kho NVL',
      lines: [{ itemId: ids.itemDry, unitId: ids.kg, qty: 10, binId: ids.binProc }],
    });
    expect(procInspectOk.status, JSON.stringify(procInspectOk.body)).toBe(201);

    // D1 + D2: Chuyển từ kho xử lý sang KHO HỦY → ghi sổ & nhận vào kho hủy
    const ckToDisp = await postDoc(staff, keeper, accountant, {
      docType: 'CK',
      docDate: '2026-07-09',
      reason: 'transfer',
      warehouseId: ids.whProc,
      destWarehouseId: ids.whDisp,
      note: 'Chuyển hàng hỏng sang kho hủy',
      lines: [{ itemId: ids.itemDry, unitId: ids.kg, qty: 10, binId: ids.binProc }],
    });
    // Cấp điều kiện bảo quản cho kho hủy hoặc dùng itemPlain để test kho hủy thuần túy (ở đây test tiếp bằng itemPlain vào kho hủy):
    // Kho hủy KHÔNG cho nhập trực tiếp NK
    const dispDirectNk = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-07-09',
      reason: 'other',
      warehouseId: ids.whDisp,
      note: 'Thử nhập thẳng kho hủy',
      lines: [{ itemId: ids.itemScrap, unitId: ids.kg, qty: 5, binId: ids.binDisp, unitCost: 1000 }],
    });
    expect(dispDirectNk.status).toBe(422);
    expect(dispDirectNk.body.error.code).toBe('BR-WH2_DISPOSAL_OUT_ONLY');

    // Chuyển itemScrap từ K-XL sang K-HUY để kiểm tra xuất từ K-HUY
    await postDoc(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-07-09',
      reason: 'other',
      warehouseId: ids.whProc,
      note: 'Nhập hàng hỏng',
      lines: [{ itemId: ids.itemScrap, unitId: ids.kg, qty: 20, binId: ids.binProc, unitCost: 5000 }],
    });
    const ckScrapDisp = await postDoc(staff, keeper, accountant, {
      docType: 'CK',
      docDate: '2026-07-09',
      reason: 'transfer',
      warehouseId: ids.whProc,
      destWarehouseId: ids.whDisp,
      note: 'Chuyển sang kho hủy',
      lines: [{ itemId: ids.itemScrap, unitId: ids.kg, qty: 15, binId: ids.binProc }],
    });
    const recDisp = await keeper.post(`/api/inventory-documents/${ckScrapDisp.id}/receive`).send({
      version: ckScrapDisp.version,
      receivedDate: '2026-07-09',
      lines: [{ lineId: ckScrapDisp.lines[0].id, receivedQty: 15, destBinId: ids.binDisp }],
    });
    expect(recDisp.status, JSON.stringify(recDisp.body)).toBe(200);

    // Kho hủy xuất lý do khác (other) → chặn BR-WH2_DISPOSAL_OUT_ONLY
    const dispBadOut = await staff.post('/api/inventory-documents').send({
      docType: 'XK',
      docDate: '2026-07-10',
      reason: 'other',
      warehouseId: ids.whDisp,
      note: 'Thử xuất khác từ kho hủy',
      lines: [{ itemId: ids.itemScrap, unitId: ids.kg, qty: 5, binId: ids.binDisp }],
    });
    expect(dispBadOut.status).toBe(422);
    expect(dispBadOut.body.error.code).toBe('BR-WH2_DISPOSAL_OUT_ONLY');

    // Kho hủy xuất hủy (`disposal`) → thành công!
    const dispOkOut = await postDoc(staff, keeper, accountant, {
      docType: 'XK',
      docDate: '2026-07-10',
      reason: 'disposal',
      warehouseId: ids.whDisp,
      note: 'Xuất hủy phế phẩm',
      lines: [{ itemId: ids.itemScrap, unitId: ids.kg, qty: 5, binId: ids.binDisp }],
    });
    expect(dispOkOut.status).toBe('posted');

    // Phần E: Nhận chuyển kho `ckToDisp` (hàng PA-HYGRO cần khô ráo & <=25°C) vào K-HUY không có ĐK bảo quản → chặn BR-ST1_STORAGE_CONDITION!
    const recBadCond = await keeper.post(`/api/inventory-documents/${ckToDisp.id}/receive`).send({
      version: ckToDisp.version,
      receivedDate: '2026-07-10',
      lines: [{ lineId: ckToDisp.lines[0].id, receivedQty: 10, destBinId: ids.binDisp }],
    });
    expect(recBadCond.status).toBe(422);
    expect(recBadCond.body.error.code).toBe('BR-ST1_STORAGE_CONDITION');
  });

  it('E: Điều kiện bảo quản chặn POG, chặn lưu phiếu NK, lọc Putaway chỉ ô đạt và lọc hàng sai ĐK trên sơ đồ kho', async () => {
    // Khu F của K-TP KHÔNG khai báo điều kiện `dry` / nhiệt độ 25°C → gán POG cho PA-HYGRO bị chặn BR-ST1
    const badPog = await admin.put(`/api/items/${ids.itemDry}/bins`).send({ bins: [{ binId: ids.binFin, priority: 1 }] });
    expect(badPog.status).toBe(422);
    expect(badPog.body.error.code).toBe('BR-ST1_STORAGE_CONDITION');

    // Lưu phiếu NK PA-HYGRO vào K-TP (không đạt ĐK bảo quản) → chặn BR-ST1
    const badNk = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-07-10',
      reason: 'other',
      warehouseId: ids.whFin,
      note: 'Thử nhập PA-HYGRO vào kho không khô ráo',
      lines: [{ itemId: ids.itemDry, unitId: ids.kg, qty: 10, binId: ids.binFin, unitCost: 40000 }],
    });
    expect(badNk.status).toBe(422);
    expect(badNk.body.error.code).toBe('BR-ST1_STORAGE_CONDITION');

    // Putaway trên K-NVL cho PA-HYGRO: Khu A đạt (25°C/60%), Khu B kế thừa kho (30°C/65% > 25°C/60%) → CHỈ gợi ý ô thuộc Khu A!
    const putSug = (
      await keeper.get(`/api/suggestions/putaway?itemId=${ids.itemDry}&warehouseId=${ids.whRaw}&qty=10`)
    ).body.data;
    expect(putSug.length).toBeGreaterThan(0);
    expect(putSug.every((s) => s.zoneCode === 'A')).toBe(true);

    // Hàng đã nằm sẵn trong kho trước khi khai báo ĐK bảo quản:
    // Nhập itemScrap vào K-TP (F-01), sau đó cập nhật itemScrap yêu cầu điều kiện `flammable` → sơ đồ lọc wrongConditionOnly=true tô sáng đúng F-01!
    await postDoc(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-07-10',
      reason: 'other',
      warehouseId: ids.whFin,
      note: 'Nhập hàng trước khi khai báo ĐK bảo quản',
      lines: [{ itemId: ids.itemScrap, unitId: ids.kg, qty: 10, binId: ids.binFin, unitCost: 8000 }],
    });
    const curScrap = (await admin.get(`/api/items/${ids.itemScrap}`)).body.data;
    const updScrap = await admin.put(`/api/items/${ids.itemScrap}`).send({
      code: curScrap.code,
      name: curScrap.name,
      itemType: curScrap.itemType,
      groupId: curScrap.groupId,
      baseUnitId: curScrap.baseUnitId,
      lotTracked: curScrap.lotTracked,
      plannedCost: curScrap.plannedCost,
      costingByWarehouse: curScrap.costingByWarehouse,
      storageConditions: ['flammable'],
    });
    expect(updScrap.status, JSON.stringify(updScrap.body)).toBe(200);

    const fpWrong = (await keeper.get(`/api/layout/warehouses/${ids.whFin}?wrongConditionOnly=true`)).body.data;
    expect(fpWrong.highlightedBinIds).toContain(ids.binFin);
  });
});

describe('GĐ6B-F: Cảm biến nhiệt độ/độ ẩm (khóa API băm, bất thường, mất tín hiệu 3 chu kỳ / 15p, việc ghi tay, append-only)', () => {
  it('tạo thiết bị (khóa băm 1 lần), nhận số đo, cảnh báo vượt ngưỡng, bất thường, mất tín hiệu 6p/15p, ghi tay & khôi phục', async () => {
    // 1. Tạo thiết bị CB-A chu kỳ 2 phút (ngưỡng mất tín hiệu = min(3×2, 15) = 6 phút)
    const devA = (
      await admin.post('/api/sensor-devices').send({
        code: 'CB-K1-A',
        name: 'Cảm biến Khu A (2p)',
        warehouseId: ids.whRaw,
        zoneId: ids.zDry,
        intervalMinutes: 2,
        tempMin: -10,
        tempMax: 60,
        humidityMin: 0,
        humidityMax: 100,
      })
    ).body.data;
    expect(devA.apiKey).toMatch(/^whs_/);
    expect(devA.signalTimeoutMinutes).toBe(6);

    // Khóa API lưu dạng băm trong DB, KHÔNG có plaintext trong DB hay audit_logs
    const rawHash = db.prepare('SELECT api_key_hash FROM sensor_devices WHERE id = ?').pluck().get(devA.id);
    expect(rawHash).not.toBe(devA.apiKey);
    expect(db.prepare('SELECT COUNT(*) FROM audit_logs WHERE after_json LIKE ?').pluck().get(`%${devA.apiKey}%`)).toBe(0);

    // Tạo thêm thiết bị CB-B chu kỳ 10 phút (ngưỡng mất tín hiệu = min(3×10, 15) = 15 phút)
    const devB = (
      await admin.post('/api/sensor-devices').send({
        code: 'CB-K1-B',
        name: 'Cảm biến Khu B (10p)',
        warehouseId: ids.whRaw,
        zoneId: ids.zGen,
        intervalMinutes: 10,
      })
    ).body.data;
    expect(devB.signalTimeoutMinutes).toBe(15);

    const t0 = new Date(Date.now() - 20 * 60_000).toISOString();
    const tFuture = new Date(Date.now() + 60 * 60_000).toISOString();

    // 2. Gửi số đo không có khóa → 401; thời điểm tương lai → 422 BR-SN1
    expect((await request(app).post('/api/sensor-readings').send({ measuredAt: t0, temperature: 22, humidity: 50 })).status).toBe(401);
    const futRes = await request(app)
      .post('/api/sensor-readings')
      .set('X-Sensor-Key', devA.apiKey)
      .send({ measuredAt: tFuture, temperature: 22, humidity: 50 });
    expect(futRes.status).toBe(422);
    expect(futRes.body.error.code).toBe('BR-SN1_FUTURE_TIMESTAMP');

    // 3. Gửi số đo vượt ngưỡng thiết kế Khu A (25°C / 60%): 29°C, 72% → cảnh báo vượt ngưỡng!
    const alertRead = await request(app)
      .post('/api/sensor-readings')
      .set('X-Sensor-Key', devA.apiKey)
      .send({ measuredAt: t0, temperature: 29, humidity: 72 });
    expect(alertRead.status, JSON.stringify(alertRead.body)).toBe(201);
    expect(alertRead.body.data).toMatchObject({ isAnomaly: false, isTempAlert: true, isHumidityAlert: true });

    // Gửi trùng cùng thời điểm → 409
    const dupRead = await request(app)
      .post('/api/sensor-readings')
      .set('X-Sensor-Key', devA.apiKey)
      .send({ measuredAt: t0, temperature: 29, humidity: 72 });
    expect(dupRead.status).toBe(409);

    // 4. Số đo bất thường về vật lý (nhiệt độ 150°C > max 60°C) → isAnomaly=true, KHÔNG báo vượt ngưỡng, báo mất tín hiệu + tạo việc ghi tay!
    const tAnom = new Date(Date.parse(t0) + 60_000).toISOString();
    const anomRes = await request(app)
      .post('/api/sensor-readings')
      .set('X-Sensor-Key', devA.apiKey)
      .send({ measuredAt: tAnom, temperature: 150, humidity: 50 });
    expect(anomRes.status).toBe(201);
    expect(anomRes.body.data).toMatchObject({ isAnomaly: true, isTempAlert: false, isHumidityAlert: false });
    const devAAfterAnom = (await keeper.get(`/api/sensor-devices/${devA.id}`)).body.data;
    expect(devAAfterAnom.isSignalLost).toBe(true);

    // 5. Gửi lại số đo hợp lệ cho CB-A tại t1 → khôi phục tín hiệu & dừng việc ghi tay!
    const t1 = new Date(Date.parse(t0) + 2 * 60_000).toISOString();
    const okRestore = await request(app)
      .post('/api/sensor-readings')
      .set('X-Sensor-Key', devA.apiKey)
      .send({ measuredAt: t1, temperature: 23, humidity: 52 });
    expect(okRestore.status).toBe(201);
    expect((await keeper.get(`/api/sensor-devices/${devA.id}`)).body.data.isSignalLost).toBe(false);
    expect(db.prepare("SELECT COUNT(*) FROM manual_reading_tasks WHERE zone_id = ? AND status = 'open'").pluck().get(ids.zDry)).toBe(0);

    // Gửi số đo ban đầu cho CB-B tại t1
    await request(app).post('/api/sensor-readings').set('X-Sensor-Key', devB.apiKey).send({ measuredAt: t1, temperature: 26, humidity: 55 });

    // 6. Kiểm tra mốc mất tín hiệu:
    // +7 phút sau t1: CB-A (ngưỡng 6p) MẤT TÍN HIỆU, CB-B (ngưỡng 15p) VẪN BÌNH THƯỜNG!
    const tPlus7 = new Date(Date.parse(t1) + 7 * 60_000).toISOString();
    const chk7 = evaluateSensorSignals(tPlus7);
    expect(chk7.newlyLost.map((x) => x.code)).toContain('CB-K1-A');
    expect(chk7.newlyLost.map((x) => x.code)).not.toContain('CB-K1-B');

    // +16 phút sau t1: CB-B (ngưỡng 15p) cũng chuyển MẤT TÍN HIỆU!
    const tPlus16 = new Date(Date.parse(t1) + 16 * 60_000).toISOString();
    const chk16 = evaluateSensorSignals(tPlus16);
    expect(chk16.newlyLost.map((x) => x.code)).toContain('CB-K1-B');

    // 7. Quá hạn 2 giờ chưa ghi tay → cảnh báo lên Trưởng kho (`escalatedAt`)
    const tPlus3h = new Date(Date.parse(tPlus7) + 3 * 3600_000).toISOString();
    const chkEsc = evaluateSensorSignals(tPlus3h);
    expect(chkEsc.newlyEscalated.length).toBeGreaterThanOrEqual(1);

    // 8. Ghi tay dự phòng & bản điều chỉnh (append-only, không có API sửa/xóa)
    const manualRes = await keeper.post('/api/sensor-readings/manual').send({
      warehouseId: ids.whRaw,
      zoneId: ids.zDry,
      measuredAt: new Date(Date.now() - 5 * 60_000).toISOString(),
      temperature: 27,
      humidity: 58,
      note: 'Đọc tay nhiệt kế treo tường',
    });
    expect(manualRes.status, JSON.stringify(manualRes.body)).toBe(201);
    expect(manualRes.body.data).toMatchObject({ source: 'manual', isTempAlert: true, isHumidityAlert: false });

    // Không có API sửa / xóa số đo
    expect((await admin.put(`/api/sensor-readings/${manualRes.body.data.id}`).send({ temperature: 20 })).status).toBe(404);
    expect((await admin.delete(`/api/sensor-readings/${manualRes.body.data.id}`)).status).toBe(404);

    // Thêm bản điều chỉnh thiếu lý do → BR-D2; có lý do → 201 giữ nguyên bản cũ!
    const adjNoReason = await keeper.post('/api/sensor-readings/manual').send({
      warehouseId: ids.whRaw,
      zoneId: ids.zDry,
      measuredAt: new Date(Date.now() - 4 * 60_000).toISOString(),
      temperature: 24,
      humidity: 55,
      adjustsReadingId: manualRes.body.data.id,
    });
    expect(adjNoReason.status).toBe(422);
    expect(adjNoReason.body.error.code).toBe('BR-D2_REASON_REQUIRED');

    const adjOk = await keeper.post('/api/sensor-readings/manual').send({
      warehouseId: ids.whRaw,
      zoneId: ids.zDry,
      measuredAt: new Date(Date.now() - 4 * 60_000).toISOString(),
      temperature: 24,
      humidity: 55,
      adjustsReadingId: manualRes.body.data.id,
      adjustReason: 'Đọc nhầm vạch chia trên nhiệt kế thủy ngân',
    });
    expect(adjOk.status).toBe(201);
    expect(adjOk.body.data.adjustsReadingId).toBe(manualRes.body.data.id);

    // 9. Thu hồi khóa API → gửi số đo bằng khóa cũ bị 401!
    const rev = await admin.post(`/api/sensor-devices/${devA.id}/revoke`);
    expect(rev.status).toBe(200);
    const afterRev = await request(app)
      .post('/api/sensor-readings')
      .set('X-Sensor-Key', devA.apiKey)
      .send({ measuredAt: new Date().toISOString(), temperature: 22, humidity: 50 });
    expect(afterRev.status).toBe(401);

    // 10. Đảm bảo kiểm thử tuyệt đối không đụng `server/data`
    const realDataDir = path.resolve(SERVER_ROOT, 'data');
    expect(path.resolve(config.uploadDir).startsWith(realDataDir)).toBe(false);
    expect(path.resolve(config.uploadDir).startsWith(path.resolve(os.tmpdir()))).toBe(true);
    expect(path.resolve(backupDir()).startsWith(realDataDir)).toBe(false);
  });
});
