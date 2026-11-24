import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { openDb, closeDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { runSeed } from '../src/db/seed.js';
import { createApp } from '../src/app.js';
import { SERVER_ROOT } from '../src/config/index.js';
import { uploadRootDir } from '../src/modules/inventory/attachments.js';

let app;
let db;
let admin;
const ids = {};

const binaryParser = (res, cb) => {
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

async function xlsx(headers, rows) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Dữ liệu');
  ws.addRow(headers);
  rows.forEach((r) => ws.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

beforeAll(async () => {
  db = openDb(':memory:');
  runMigrations(db);
  runSeed(db, { adminPassword: 'admin-pass' });
  app = createApp();
  admin = request.agent(app);
  await admin.post('/api/auth/login').send({ username: 'admin', password: 'admin-pass' });
});

afterAll(() => {
  const dir = uploadRootDir();
  closeDb();
  const realDataDir = path.resolve(SERVER_ROOT, 'data');
  if (!path.resolve(dir).startsWith(realDataDir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('kho, khu, ô', () => {
  it('tạo kho, khu, ô và đọc cây', async () => {
    const w = await admin.post('/api/warehouses').send({ code: 'K-NVL', name: 'Kho nguyên vật liệu', type: 'raw' });
    expect(w.status).toBe(201);
    ids.wh = w.body.data.id;
    const z = await admin.post('/api/zones').send({ warehouseId: ids.wh, code: 'A', name: 'Khu A', type: 'storage' });
    expect(z.status).toBe(201);
    ids.zone = z.body.data.id;
    const b = await admin.post('/api/bins').send({ zoneId: ids.zone, code: 'K-NVL-A-001', capacity: 2, capacityUnit: 'pallet' });
    expect(b.status).toBe(201);
    expect(b.body.data.qrCode).toBe('LOC:K-NVL/K-NVL-A-001');
    expect(b.body.data.occupancy).toBe('empty');
    ids.bin = b.body.data.id;
    const tree = await admin.get(`/api/warehouses/${ids.wh}/tree`);
    expect(tree.body.data.zones[0].bins).toHaveLength(1);
  });

  it('mã ô trùng trong cùng kho bị từ chối, sức chứa phải đi kèm đơn vị', async () => {
    const dup = await admin.post('/api/bins').send({ zoneId: ids.zone, code: 'k-nvl-a-001' });
    expect(dup.body.error.code).toBe('CODE_TAKEN');
    const bad = await admin.post('/api/bins').send({ zoneId: ids.zone, code: 'X1', capacity: 5 });
    expect(bad.status).toBe(400);
  });

  it('ngừng theo dõi kho thì không chọn được làm kho mặc định', async () => {
    const w2 = await admin.post('/api/warehouses').send({ code: 'K-CU', name: 'Kho cũ', type: 'goods' });
    await admin.post(`/api/warehouses/${w2.body.data.id}/deactivate`);
    const u = await admin.post('/api/units').send({ code: 'CAI', name: 'Cái' });
    const r = await admin.post('/api/items').send({ code: 'T1', name: 'Thử', itemType: 'goods', baseUnitId: u.body.data.id, defaultWarehouseId: w2.body.data.id });
    expect(r.body.error.code).toBe('INACTIVE_REF');
  });
});

describe('vật tư, đơn vị, định mức', () => {
  it('tạo đơn vị, nhóm, vật tư có quy đổi và POG', async () => {
    ids.kg = (await admin.post('/api/units').send({ code: 'KG', name: 'Kilogam' })).body.data.id;
    ids.bao = (await admin.post('/api/units').send({ code: 'BAO', name: 'Bao' })).body.data.id;
    ids.tan = (await admin.post('/api/units').send({ code: 'TAN', name: 'Tấn' })).body.data.id;
    ids.group = (await admin.post('/api/item-groups').send({ code: 'HAT-NHUA', name: 'Hạt nhựa' })).body.data.id;
    const it = await admin.post('/api/items').send({
      code: 'HN-PP-001',
      name: 'Hạt nhựa PP',
      itemType: 'raw',
      groupId: ids.group,
      baseUnitId: ids.kg,
      lotTracked: true,
      minStock: 500.5,
      maxStock: 5000,
      plannedCost: 32000,
    });
    expect(it.status).toBe(201);
    expect(it.body.data.minStock).toBe(500.5);
    ids.item = it.body.data.id;

    const units = await admin.put(`/api/items/${ids.item}/units`).send({ units: [{ unitId: ids.bao, ratio: 25 }] });
    expect(units.body.data[0]).toMatchObject({ unitCode: 'BAO', ratio: 25 });
    const sameAsBase = await admin.put(`/api/items/${ids.item}/units`).send({ units: [{ unitId: ids.kg, ratio: 1 }] });
    expect(sameAsBase.body.error.code).toBe('ALT_IS_BASE');

    const pog = await admin.put(`/api/items/${ids.item}/bins`).send({ bins: [{ binId: ids.bin, priority: 1 }] });
    expect(pog.body.data[0].binCode).toBe('K-NVL-A-001');
  });

  it('tồn tối đa nhỏ hơn tối thiểu bị từ chối', async () => {
    const r = await admin.post('/api/items').send({ code: 'X2', name: 'X', itemType: 'raw', baseUnitId: ids.kg, minStock: 10, maxStock: 5 });
    expect(r.status).toBe(400);
    expect(r.body.error.details[0].field).toBe('maxStock');
  });

  it('BR13: chỉ một định mức đang hiệu lực mỗi thành phẩm', async () => {
    ids.cai = (await admin.get('/api/units?q=CAI')).body.data[0].id;
    const tp = await admin.post('/api/items').send({ code: 'TP-CHAI-500', name: 'Chai PET 500ml', itemType: 'finished', baseUnitId: ids.cai });
    const body = {
      itemId: tp.body.data.id,
      bomType: 'production',
      baseQty: 1000,
      lines: [{ itemId: ids.item, qty: 18, unitId: ids.kg }],
    };
    expect((await admin.post('/api/boms').send(body)).status).toBe(201);
    const second = await admin.post('/api/boms').send(body);
    expect(second.body.error.code).toBe('BR13_ONE_ACTIVE_BOM');
    const inactive = await admin.post('/api/boms').send({ ...body, isActive: false });
    expect(inactive.status).toBe(201);
    const wrongUnit = await admin.post('/api/boms').send({ ...body, isActive: false, lines: [{ itemId: ids.item, qty: 1, unitId: ids.tan }] });
    expect(wrongUnit.body.error.code).toBe('UNIT_NOT_OF_ITEM');
  });
});

describe('đối tác, lô, quét QR', () => {
  it('đối tác phải là khách hàng hoặc nhà cung cấp', async () => {
    const bad = await admin.post('/api/partners').send({ code: 'NCC01', name: 'A' });
    expect(bad.status).toBe(400);
    const ok = await admin.post('/api/partners').send({ code: 'NCC01', name: 'Công ty Hạt nhựa A', isSupplier: true });
    expect(ok.status).toBe(201);
    const list = await admin.get('/api/partners?role=customer');
    expect(list.body.total).toBe(0);
  });

  it('đổi trạng thái lô và nhận biết lô quá hạn', async () => {
    db.prepare("INSERT INTO lots (item_id, lot_no, exp_date) VALUES (?, 'L-CU', '2020-01-01'), (?, 'L-MOI', '2099-01-01')").run(ids.item, ids.item);
    const list = (await admin.get('/api/lots')).body.data;
    expect(list.find((l) => l.lotNo === 'L-CU').isExpired).toBe(true);
    expect(list.find((l) => l.lotNo === 'L-MOI').isExpired).toBe(false);
    const id = list.find((l) => l.lotNo === 'L-MOI').id;
    const r = await admin.post(`/api/lots/${id}/status`).send({ status: 'quarantine' });
    expect(r.body.data.status).toBe('quarantine');
  });

  it('giải mã QR ô, mặt hàng, lô và mã không tiền tố', async () => {
    expect((await admin.get('/api/scan/' + encodeURIComponent('LOC:K-NVL/K-NVL-A-001'))).body.data).toMatchObject({ type: 'bin', id: ids.bin });
    expect((await admin.get('/api/scan/ITM:HN-PP-001')).body.data).toMatchObject({ type: 'item', id: ids.item });
    expect((await admin.get('/api/scan/' + encodeURIComponent('LOT:HN-PP-001/L-MOI'))).body.data.type).toBe('lot');
    expect((await admin.get('/api/scan/HN-PP-001')).body.data.type).toBe('item');
    expect((await admin.get('/api/scan/KHONG-CO')).status).toBe(404);
  });
});

describe('điều kiện hoàn thành GĐ2: nhập Excel 500 mã hàng, in nhãn QR ô', () => {
  it('file mẫu tải về được', async () => {
    const r = await admin.get('/api/imports/items/sample').buffer().parse(binaryParser);
    expect(r.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(r.body);
    expect(wb.getWorksheet('Dữ liệu').getRow(1).getCell(1).value).toBe('Mã hàng *');
  });

  it('validate báo lỗi theo dòng và commit không ghi gì khi còn lỗi', async () => {
    const file = await xlsx(['Mã hàng *', 'Tên hàng *', 'Loại *', 'Mã ĐVT chính *', 'Quản lý lô'], [
      ['OK-1', 'Hợp lệ', 'NVL', 'KG', 'Có'],
      ['HN-PP-001', 'Trùng mã có sẵn', 'NVL', 'KG', ''],
      ['OK-2', 'Sai loại', 'ABC', 'KG', ''],
      ['OK-3', 'Sai đơn vị', 'TP', 'LIT', 'hmm'],
    ]);
    const v = await admin.post('/api/imports/items/validate').attach('file', file, 'a.xlsx');
    expect(v.body.data.totalRows).toBe(4);
    expect(v.body.data.errors.map((e) => e.row)).toEqual([3, 4, 5, 5]);
    const c = await admin.post('/api/imports/items/commit').attach('file', file, 'a.xlsx');
    expect(c.body.error.code).toBe('IMPORT_HAS_ERRORS');
    expect(db.prepare("SELECT COUNT(*) FROM items WHERE code = 'OK-1'").pluck().get()).toBe(0);
  });

  it('nhập 500 mã hàng có quy đổi đơn vị', async () => {
    const rows = Array.from({ length: 500 }, (_, i) => [
      `VT-${String(i + 1).padStart(4, '0')}`,
      `Vật tư thử ${i + 1}`,
      i % 2 ? 'TP' : 'Nguyên vật liệu',
      'HAT-NHUA',
      'KG',
      i % 3 ? 'Không' : 'Có',
      'K-NVL',
      10,
      100,
      1000 + i,
      '',
      '',
      '',
      'BAO',
      25,
    ]);
    const file = await xlsx(
      ['Mã hàng', 'Tên hàng', 'Loại', 'Mã nhóm', 'Mã ĐVT chính', 'Quản lý lô', 'Mã kho mặc định', 'Tồn tối thiểu', 'Tồn tối đa', 'Giá kế hoạch', 'Tính giá theo kho', 'Quy cách', 'Màu', 'Mã ĐVT phụ 1', 'Tỷ lệ 1'],
      rows,
    );
    const v = await admin.post('/api/imports/items/validate').attach('file', file, 'items.xlsx');
    expect(v.body.data).toMatchObject({ totalRows: 500, errorCount: 0 });
    const c = await admin.post('/api/imports/items/commit').attach('file', file, 'items.xlsx');
    expect(c.body.data.imported).toBe(500);
    expect(db.prepare("SELECT COUNT(*) FROM items WHERE code LIKE 'VT-%'").pluck().get()).toBe(500);
    expect(db.prepare("SELECT COUNT(*) FROM item_units iu JOIN items i ON i.id = iu.item_id WHERE i.code LIKE 'VT-%'").pluck().get()).toBe(500);
    const list = await admin.get('/api/items?q=VT-&pageSize=5');
    expect(list.body.total).toBe(500);
  });

  it('nhập ô từ Excel rồi in nhãn QR thành PDF', async () => {
    const file = await xlsx(
      ['Mã kho', 'Mã khu', 'Mã ô', 'Loại ô', 'Sức chứa', 'Đơn vị sức chứa'],
      Array.from({ length: 30 }, (_, i) => ['K-NVL', 'A', `K-NVL-A-${String(i + 2).padStart(3, '0')}`, i % 2 ? 'Kệ' : 'Pallet', 1000, 'kg']),
    );
    const c = await admin.post('/api/imports/bins/commit').attach('file', file, 'bins.xlsx');
    expect(c.body.data.imported).toBe(30);
    const binIds = (await admin.get(`/api/bins?warehouseId=${ids.wh}`)).body.data.map((b) => b.id);
    expect(binIds).toHaveLength(31);
    const pdf = await admin.post('/api/labels/qr').send({ type: 'bin', ids: binIds }).buffer().parse(binaryParser);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
    // 31 nhãn, 24 nhãn mỗi trang → 2 trang
    expect((pdf.body.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length).toBe(2);
  });
});

describe('quyền', () => {
  it('người chưa có quyền xem được danh sách tra cứu nhưng không thêm được, và không in nhãn', async () => {
    await admin.post('/api/users').send({ username: 'nv', fullName: 'NV', password: 'p' });
    const u = request.agent(app);
    await u.post('/api/auth/login').send({ username: 'nv', password: 'p' });
    expect((await u.get('/api/items')).status).toBe(200);
    expect((await u.post('/api/units').send({ code: 'L', name: 'Lít' })).status).toBe(403);
    expect((await u.post('/api/labels/qr').send({ type: 'bin', ids: [ids.bin] })).status).toBe(403);
    expect((await u.get('/api/imports/items/sample')).status).toBe(403);
  });

  it('gán kho cho người dùng', async () => {
    const uid = (await admin.get('/api/users?q=nv')).body.data.find((x) => x.username === 'nv').id;
    const r = await admin.put(`/api/users/${uid}/warehouses`).send({ warehouseIds: [ids.wh] });
    expect(r.body.data).toEqual([ids.wh]);
    const u = request.agent(app);
    await u.post('/api/auth/login').send({ username: 'nv', password: 'p' });
    const mine = await u.get('/api/warehouses?mine=true');
    expect(mine.body.data.map((w) => w.id)).toEqual([ids.wh]);
  });
});
