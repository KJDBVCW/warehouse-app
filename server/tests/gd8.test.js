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
  db.prepare('UPDATE warehouses SET length_cm = 1000, width_cm = 1000 WHERE id = ?').run(warehouse);
  db.prepare('INSERT INTO item_bin_assignments (item_id, bin_id, priority, max_packs, min_packs) VALUES (?, ?, 1, 2, 1)').run(item, ids[0]);
  db.prepare('UPDATE items SET default_warehouse_id = ? WHERE id = ?').run(otherWarehouse, item);
  const staging = (await admin.post('/api/warehouses').send({ code: 'MOI', name: 'Kho hàng mới', type: 'new_items' }).expect(201)).body.data.id;
  const zone = (await admin.post('/api/zones').send({ warehouseId: staging, code: 'A', name: 'Khu chờ', type: 'storage' }).expect(201)).body.data.id;
  const bin = (await admin.post('/api/bins').send({ zoneId: zone, code: 'CHO-01' }).expect(201)).body.data.id;
  stock.run(staging, bin, item, 2000);
  db.prepare("INSERT INTO user_warehouses (user_id, warehouse_id) SELECT id, ? FROM users WHERE username = 'reviewer'").run(staging);
  const path = '/api/layout/pog-worklist';
  const adminWork = (await admin.get(path).expect(200)).body.data.rows;
  expect(adminWork.map((row) => row.kind)).toEqual(['wrong', 'wrong', 'replenish', 'waiting']);
  expect(adminWork[2]).toMatchObject({ binId: ids[0], suggestedShortageQty: 3, packQty: 5 });
  expect(adminWork[3].targetWarehouse).toMatchObject({ id: otherWarehouse, code: 'NVL' });
  const scoped = (await reader.get(path).expect(200)).body.data.rows;
  expect(scoped[3].targetWarehouse).toBeNull();
  expect((await reader.get(path).query({ warehouseId: staging }).expect(200)).body.data.rows.map((row) => row.kind)).toEqual(['waiting']);
  await reader.get(path).query({ warehouseId: otherWarehouse }).expect(403);
  expect(db.prepare('SELECT COUNT(*) FROM stock_ledger').pluck().get()).toBe(0);
});

it('GĐ8C đếm mù hai vòng, lưu phiếu ký, đối chiếu và tìm hàng mà chưa ghi sổ', async () => {
  async function account(username, role, actions) {
    const { body: { data } } = await admin.post('/api/users').send({ username, fullName: username, password: secret, roleCodes: [role] }).expect(201);
    const roleId = db.prepare('SELECT id FROM roles WHERE code = ?').pluck().get(role);
    for (const action of actions) db.prepare("INSERT OR IGNORE INTO role_permissions(role_id, function_code, action) VALUES (?, 'STOCKTAKE', ?)").run(roleId, action);
    db.prepare('INSERT INTO user_warehouses(user_id, warehouse_id) VALUES (?, ?)').run(data.id, warehouse);
    const session = request.agent(app);
    await session.post('/api/auth/login').send({ username, password: secret }).expect(200);
    return session;
  }
  const first = await account('nhom-mot', 'WH_STAFF', ['view', 'update']);
  const second = await account('nhom-hai', 'WH_STAFF', ['view', 'update']);
  const board = await account('hoi-dong', 'STOCKTAKE_BOARD', ['view', 'approve']);
  const st = (await admin.post('/api/stocktakes').send({ docDate: '2026-11-01', warehouseId: warehouse,
    scopeType: 'zone', scopeId: ownZone, twoRounds: true, note: 'Kiểm kê thử hai vòng' }).expect(201)).body.data;
  const bins = [];
  for (const code of ['KK-01', 'KK-02']) {
    bins.push((await admin.post('/api/bins').send({ zoneId: ownZone, code }).expect(201)).body.data.id);
  }
  const unitId = (await admin.post('/api/units').send({ code: 'KG', name: 'Kilôgam' }).expect(201)).body.data.id;
  const itemId = (await admin.post('/api/items').send({ code: 'KK-01', name: 'Hàng kiểm kê', itemType: 'goods', baseUnitId: unitId }).expect(201)).body.data.id;
  await admin.post(`/api/stocktakes/${st.id}/snapshot`).send({ version: st.version }).expect(200);
  db.prepare('INSERT INTO stocktake_lines (stocktake_id, bin_id, item_id, book_qty_milli, unit_cost) VALUES (?, ?, ?, 5000, 1000)')
    .run(st.id, bins[0], itemId);
  const line = { itemId, binId: bins[0], lotId: null };
  const found = { itemId, binId: bins[1], lotId: null };
  const rounds = `/api/stocktakes/${st.id}/rounds`;
  for (const [round, username] of [[1, 'nhom-mot'], [2, 'nhom-hai']]) {
    await board.post(`${rounds}/assign`).send({ round, username, teamNames: `Nhóm ${round}`, workplace: 'Kho HH' }).expect(200);
  }
  const initial = (await first.get(rounds).expect(200)).body.data;
  expect(initial.canSubmit).toBe(true);
  expect(initial.lines[0]).not.toHaveProperty('bookQty');
  expect((await first.get(`/api/stocktakes/${st.id}`).expect(200)).body.data.lines).toEqual([]);
  await first.get(`${rounds}/sheet`).expect(200).expect('Content-Type', /application\/pdf/);
  await admin.get(`/api/layout/stocktake-sheet?stocktakeId=${st.id}&format=pdf`).expect(422);
  function save(agent, round, kind, values, sign = false) {
    const call = agent.post(rounds).field('record', JSON.stringify({ round, kind, values }));
    return sign ? call.attach('file', PNG, { filename: 'phieu.png', contentType: 'image/png' }) : call;
  }
  await save(first, 1, 'count', [{ ...line, qty: 0 }]).expect(400);
  await save(second, 1, 'count', [{ ...line, qty: 8 }], true).expect(403);
  await save(first, 1, 'count', [{ ...line, qty: 0 }, { ...found, qty: 3 }], true).expect(201);
  await save(first, 1, 'count', [{ ...line, qty: 99 }], true).expect(409);
  await save(admin, 1, 'verify', [{ ...line, qty: 1 }]).expect(403);
  await save(board, 1, 'verify', [{ ...line, qty: 1 }, { ...found, qty: 3 }]).expect(201);
  const secondView = (await second.get(rounds).expect(200)).body.data;
  expect(secondView.lines).toHaveLength(1);
  expect(JSON.stringify(secondView)).not.toMatch(/"bookQty"|"amounts"|"unitCost"/);
  await save(second, 2, 'count', [{ ...found, qty: 3 }], true).expect(201);
  await save(board, 2, 'verify', [{ ...line, qty: 1 }, { ...found, qty: 3 }]).expect(201);
  const report = (await board.get(rounds).expect(200)).body.data;
  expect(report.comparison.find((row) => row.binId === bins[0]).amounts).toEqual([0, 1, null, 1]);
  expect(report.comparison[0]).not.toHaveProperty('unitCost');
  await board.get(`${rounds}/${report.records[0].id}/signed`).expect(200).expect('Content-Type', /image\/png/);
  await second.get(`${rounds}/${report.records[0].id}/signed`).expect(403);
  await second.get(`${rounds}/comparison?format=pdf`).expect(403);
  await admin.get(`${rounds}/comparison?format=pdf`).expect(200).expect('Content-Type', /application\/pdf/);
  await admin.get(`${rounds}/comparison?format=xlsx`).expect(200).expect('Content-Type', /spreadsheetml/);
  const search = `${rounds}/search/${report.comparison.find((row) => row.binId === bins[0]).id}`;
  await board.post(`${search}/assign`).send({ username: 'nhom-hai', instructions: 'Tìm các ô cạnh nhau' }).expect(200);
  await first.post(`${search}/report`).send({ searchedArea: 'Khu A', result: 'Không tìm thấy', qty: 1 }).expect(403);
  await second.post(`${search}/report`).send({ searchedArea: 'Khu A', result: 'Còn một', qty: 1 }).expect(200);
  const result = (await board.post(`${search}/confirm`).send({ qty: 1, reason: 'Đã kiểm tra lại' }).expect(200)).body.data;
  expect(result.comparison.find((row) => row.binId === bins[0])).toMatchObject({ finalQty: 1, delta: -4 });
  const withValue = (await admin.get(rounds).expect(200)).body.data.comparison.find((row) => row.binId === bins[0]);
  expect(withValue).toMatchObject({ deltaValue: -4000, bookValue: 5000 });
  const after = (await admin.get(`/api/stocktakes/${st.id}`).expect(200)).body.data;
  await admin.post(`/api/stocktakes/${st.id}/submit`).send({ version: after.version }).expect(422);
  expect(after.status).toBe('counting');
  expect(db.prepare('SELECT COUNT(*) FROM stock_ledger').pluck().get()).toBe(0);
});
