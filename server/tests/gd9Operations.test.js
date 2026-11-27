import { afterAll, beforeAll, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { closeDb, openDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { runSeed } from '../src/db/seed.js';

const password = 'ExampleTestPassword1';
const today = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
let db, app, admin, worker, other, warehouse, otherWarehouse, zone, outsideZone, bin, item, unit;

async function login(username) {
  const agent = request.agent(app);
  await agent.post('/api/auth/login').send({ username, password }).expect(200);
  return agent;
}

async function add(path, body) {
  return (await admin.post('/api/' + path).send(body).expect(201)).body.data;
}

beforeAll(async () => {
  db = openDb(':memory:');
  runMigrations(db);
  runSeed(db, { adminPassword: password });
  app = createApp();
  admin = await login('admin');
  warehouse = await add('warehouses', { code: 'HH', name: 'Kho mẫu', type: 'goods' });
  otherWarehouse = await add('warehouses', { code: 'HH-KHAC', name: 'Kho khác', type: 'goods' });
  zone = await add('zones', { warehouseId: warehouse.id, code: 'A', name: 'Khu A', type: 'storage' });
  outsideZone = await add('zones', { warehouseId: otherWarehouse.id, code: 'B', name: 'Khu B', type: 'storage' });
  bin = await add('bins', { zoneId: zone.id, code: 'A-01' });
  unit = await add('units', { code: 'CAI', name: 'Cái' });
  item = await add('items', { code: 'MAU', name: 'Hàng mẫu', itemType: 'goods', baseUnitId: unit.id });
  const roleId = db.prepare("SELECT id FROM roles WHERE code = 'WH_STAFF'").pluck().get();
  const grant = db.prepare('INSERT INTO role_permissions (role_id, function_code, action) VALUES (?, ?, ?)');
  grant.run(roleId, 'WH_TASK', 'view');
  grant.run(roleId, 'WH_TASK', 'update');
  grant.run(roleId, 'CYCLE_COUNT', 'view');
  for (const [username, warehouseId] of [['nhan-vien', warehouse.id], ['nguoi-khac', otherWarehouse.id]]) {
    const user = await add('users', { username, fullName: username, password, roleCodes: ['WH_STAFF'] });
    await admin.put(`/api/users/${user.id}/warehouses`).send({ warehouseIds: [warehouseId] }).expect(200);
  }
  worker = await login('nhan-vien');
  other = await login('nguoi-khac');
}, 20000);

afterAll(closeDb);

it('Giao theo kho và nguồn, chỉ người nhận cập nhật, lưu ngoại lệ riêng với ghi sổ', async () => {
  const doc = await add('inventory-documents', { docType: 'NK', docDate: today, warehouseId: warehouse.id,
    reason: 'other', note: 'Nhập thử', lines: [{ itemId: item.id, unitId: unit.id, qty: 1, unitCost: 1000, binId: bin.id }] });
  const input = { warehouseId: warehouse.id, title: 'Cất hàng', username: 'nhan-vien', shiftName: 'Ca sáng',
    dueDate: today, instructions: 'Đối chiếu nhãn vị trí', documentNo: doc.docNo };
  await admin.post('/api/warehouse-tasks').send({ ...input, username: 'nguoi-khac' }).expect(422);
  await worker.post('/api/warehouse-tasks').send(input).expect(403);
  const row = await add('warehouse-tasks', input);
  await admin.post('/api/warehouse-tasks').send(input).expect(409);
  expect((await other.get('/api/warehouse-tasks').expect(200)).body.total).toBe(0);
  const mine = (await worker.get('/api/warehouse-tasks').expect(200)).body.data;
  expect(mine[0]).toMatchObject({ id: row.id, status: 'assigned', documentNo: doc.docNo });
  const progress = `/api/warehouse-tasks/${row.id}/progress`;
  await other.post(progress).send({ version: row.version, status: 'in_progress' }).expect(403);
  await admin.post(progress).send({ version: row.version, status: 'in_progress' }).expect(403);
  const started = (await worker.post(progress).send({ version: row.version, status: 'in_progress' }).expect(200)).body.data;
  await worker.post(progress).send({ version: row.version, status: 'done' }).expect(409);
  await worker.post(progress).send({ version: started.version, status: 'exception' }).expect(422);
  const report = (await worker.post(progress).send({ version: started.version, status: 'exception', note: 'Nhãn ô bị mất' }).expect(200)).body.data;
  expect(report.resultNote).toBe('Nhãn ô bị mất');
  expect(db.prepare('SELECT COUNT(*) FROM stock_ledger').pluck().get()).toBe(0);
  expect((await admin.get(`/api/inventory-documents/${doc.id}`).expect(200)).body.data.status).toBe('draft');

  const replenishmentId = Number(db.prepare(`INSERT INTO replenishment_tasks (warehouse_id, bin_id, item_id, min_packs, max_packs, needed_packs)
    VALUES (?, ?, ?, 1, 2, 2)`).run(warehouse.id, bin.id, item.id).lastInsertRowid);
  const pogTask = await add('warehouse-tasks', { ...input, title: 'Bổ sung POG', documentNo: undefined, replenishmentId });
  expect(pogTask).toMatchObject({ replenishmentId, replenishmentBin: bin.code });
  await admin.post(`/api/warehouse-tasks/${pogTask.id}/cancel`).send({ version: pogTask.version, note: 'Chờ xác minh vị trí' }).expect(200);
  expect(db.prepare('SELECT status FROM replenishment_tasks WHERE id = ?').pluck().get(replenishmentId)).toBe('open');
}, 20000);

it('Lịch theo khu chỉ tạo một phiếu nháp hai vòng, tính kỳ mới sau ghi sổ và giữ lịch sử', async () => {
  const input = { warehouseId: warehouse.id, zoneId: zone.id, firstDate: today, intervalDays: 14 };
  await admin.post('/api/cycle-count-plans').send({ ...input, zoneId: outsideZone.id }).expect(422);
  const schedule = await add('cycle-count-plans', input);
  await admin.post('/api/cycle-count-plans').send(input).expect(409);
  expect((await other.get('/api/cycle-count-plans').expect(200)).body.total).toBe(0);
  const url = `/api/cycle-count-plans/${schedule.id}`;
  await worker.post(url + '/open').expect(403);
  const opened = (await admin.post(url + '/open').expect(200)).body.data;
  const again = (await admin.post(url + '/open').expect(200)).body.data;
  expect(again.stocktakeId).toBe(opened.stocktakeId);
  const stocktakeUrl = `/api/stocktakes/${opened.stocktakeId}`;
  const st = (await admin.get(stocktakeUrl).expect(200)).body.data;
  expect(st).toMatchObject({ twoRounds: true, scopeType: 'zone', scopeId: zone.id, status: 'draft', snapshotAt: null });
  const changed = await admin.put(stocktakeUrl).send({ warehouseId: warehouse.id, scopeType: 'warehouse',
    docDate: today, version: st.version, twoRounds: false, note: 'Thử đổi phạm vi' }).expect(422);
  expect(changed.body.error.code).toBe('CYCLE_COUNT_SCOPE_LOCKED');
  expect(db.prepare('SELECT COUNT(*) FROM stock_ledger').pluck().get()).toBe(0);
  await admin.post(stocktakeUrl + '/cancel').send({ version: st.version, comment: 'Dời nhóm kiểm' }).expect(200);
  const retried = (await admin.post(url + '/open').expect(200)).body.data;
  expect(retried.stocktakeId).not.toBe(st.id);
  // Mô phỏng trạng thái cuối từ luồng ghi sổ kiểm kê đã có ca kiểm thử riêng.
  db.prepare("UPDATE stocktakes SET status = 'posted' WHERE id = ?").run(retried.stocktakeId);
  const nextDate = db.prepare("SELECT date(?, '+14 days')").pluck().get(today);
  expect((await worker.get('/api/cycle-count-plans').expect(200)).body.data[0].dueDate).toBe(nextDate);
  await admin.post(url + '/open').expect(422);
  await admin.post(url + '/stop').send({ note: 'Tạm dừng khu' }).expect(200);
  expect(db.prepare('SELECT COUNT(*) FROM cycle_count_runs WHERE plan_id = ?').pluck().get(schedule.id)).toBe(2);
}, 20000);
