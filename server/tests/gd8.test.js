import { afterAll, beforeAll, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { closeDb, openDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { runSeed } from '../src/db/seed.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lB0AAAAASUVORK5CYII=', 'base64');
const secret = 'ExampleTestPassword1';
let db, admin, reader, app, warehouse, otherWarehouse, ownZone, otherZone;

beforeAll(async () => {
  db = openDb(':memory:');
  runMigrations(db);
  runSeed(db, { adminPassword: secret });
  app = createApp();
  admin = request.agent(app);
  await admin.post('/api/auth/login').send({ username: 'admin', password: secret }).expect(200);
  for (const code of ['HH', 'NVL']) {
    const { body: { data } } = await admin.post('/api/warehouses').send({ code, name: `Kho ${code}`, type: 'goods' }).expect(201);
    const { body: { data: zone } } = await admin.post('/api/zones').send({ warehouseId: data.id, code: 'A', name: 'Khu A', type: 'storage' }).expect(201);
    if (code === 'HH') { warehouse = data.id; ownZone = zone.id; } else { otherWarehouse = data.id; otherZone = zone.id; }
  }
  const { body: { data: user } } = await admin.post('/api/users').send({ username: 'reviewer', fullName: 'Người xem', password: secret, roleCodes: ['WH_STAFF'] }).expect(201);
  const roleId = db.prepare("SELECT id FROM roles WHERE code = 'WH_STAFF'").pluck().get();
  db.prepare("INSERT INTO role_permissions(role_id, function_code, action) VALUES (?, 'CAT_WAREHOUSE', 'view')").run(roleId);
  db.prepare('INSERT INTO user_warehouses(user_id, warehouse_id) VALUES (?, ?)').run(user.id, warehouse);
  reader = request.agent(app);
  await reader.post('/api/auth/login').send({ username: 'reviewer', password: secret }).expect(200);
});

afterAll(closeDb);

it('GĐ8A xuất bản có kiểm tra phiên bản, lịch sử, phạm vi kho và tệp ảnh', async () => {
  const url = `/api/layout/warehouses/${warehouse}/map`;
  const draft = { baseVersion: 0, marks: [{ kind: 'zone', locationId: ownZone, label: 'nhãn nháp', x: 0.1, y: 0.2, width: 0.3, height: 0.4 }], reason: 'Kiểm tra sơ đồ' };
  await reader.post(url).field('map', JSON.stringify(draft)).expect(403);
  await admin.post(url).field('map', JSON.stringify(draft)).attach('file', Buffer.from('invalid'), { filename: 'floor.png', contentType: 'image/png' }).expect(400);
  await admin.post(url).field('map', JSON.stringify({ ...draft, marks: [{ ...draft.marks[0], locationId: otherZone }] }))
    .attach('file', PNG, { filename: 'floor.png', contentType: 'image/png' }).expect(400);
  const first = await admin.post(url).field('map', JSON.stringify(draft)).attach('file', PNG, { filename: 'floor.png', contentType: 'image/png' }).expect(201);
  expect(first.body.data).toMatchObject({ version: 1, marks: [{ label: 'A', locationId: ownZone }] });
  const stale = await admin.post(url).field('map', JSON.stringify(draft)).expect(409);
  expect(stale.body.error.code).toBe('WAREHOUSE_MAP_STALE');
  const second = await admin.post(url).field('map', JSON.stringify({ ...draft, baseVersion: 1, reason: 'Cập nhật bản in' })).expect(201);
  expect(second.body.data.version).toBe(2);
  expect((await reader.get(url).expect(200)).body.data.version).toBe(2);
  await reader.get(`${url}/1/image`).expect('Content-Type', /image\/png/).expect(200);
  await reader.get(`/api/layout/warehouses/${otherWarehouse}/map`).expect(403);
  await reader.get(`/api/warehouses/${otherWarehouse}/tree`).expect(403);
  expect(db.prepare('SELECT COUNT(*) FROM warehouse_map_images').pluck().get()).toBe(1);
  expect(db.prepare("SELECT COUNT(*) FROM audit_logs WHERE action = 'WAREHOUSE_MAP_PUBLISH'").pluck().get()).toBe(2);
  expect(db.prepare('SELECT COUNT(*) FROM stock_ledger').pluck().get()).toBe(0);
});

it('GĐ8B gợi ý đủ các ô nguồn hiện có và báo lượng còn thiếu', async () => {
  const ids = [];
  for (const code of ['O-01', 'O-02', 'O-03']) {
    const result = await admin.post('/api/bins').send({ zoneId: ownZone, code }).expect(201);
    ids.push(result.body.data.id);
  }
  const unit = (await admin.post('/api/units').send({ code: 'CAI', name: 'Cái' }).expect(201)).body.data.id;
  const item = (await admin.post('/api/items').send({ code: 'HH-01', name: 'Hàng thử', itemType: 'goods', baseUnitId: unit,
    packType: 'box', packQty: 5, packLengthCm: 10, packWidthCm: 10, packHeightCm: 10 }).expect(201)).body.data.id;

  const stock = db.prepare('INSERT INTO stock_balances (warehouse_id, bin_id, item_id, qty_milli) VALUES (?, ?, ?, ?)');
  stock.run(warehouse, ids[1], item, 4000);
  stock.run(warehouse, ids[2], item, 3000);
  db.prepare(`INSERT INTO replenishment_tasks (warehouse_id, bin_id, item_id, min_packs, max_packs, needed_packs)
    VALUES (?, ?, ?, 1, 2, 2)`).run(warehouse, ids[0], item);
  const { body: { data } } = await reader.get(`/api/layout/replenishment-tasks?warehouseId=${warehouse}`).expect(200);
  expect(data[0]).toMatchObject({ neededQty: 10, suggestedShortageQty: 3, suggestedSources: [
    { binId: ids[1], suggestedQty: 4 }, { binId: ids[2], suggestedQty: 3 },
  ] });
});
