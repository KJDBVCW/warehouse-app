import { afterAll, beforeAll, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { closeDb, openDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { runSeed } from '../src/db/seed.js';
import { postInventoryDocument } from '../src/core/posting/index.js';

const password = 'ExampleTestPassword1';
const day = '2026-11-01';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lB0AAAAASUVORK5CYII=', 'base64');
let db, admin, app, warehouse, zone, bins, items;

async function as(username) {
  const client = request.agent(app);
  await client.post('/api/auth/login').send({ username, password }).expect(200);
  return client;
}

async function account(code, role, permissions) {
  const { body: { data } } = await admin.post('/api/users').send({ username: code, fullName: code, password, roleCodes: [role] }).expect(201);
  const roleId = db.prepare('SELECT id FROM roles WHERE code = ?').pluck().get(role);
  const grant = db.prepare('INSERT OR IGNORE INTO role_permissions(role_id, function_code, action) VALUES (?, ?, ?)');
  permissions.forEach(([fn, action]) => grant.run(roleId, fn, action));
  db.prepare('INSERT INTO user_warehouses(user_id, warehouse_id) VALUES (?, ?)').run(data.id, warehouse);
  return as(code);
}

async function add(path, input) {
  return (await admin.post(`/api/${path}`).send(input).expect(201)).body.data.id;
}

beforeAll(async () => {
  db = openDb(':memory:');
  runMigrations(db); runSeed(db, { adminPassword: password });
  app = createApp(); admin = await as('admin');
  warehouse = await add('warehouses', { code: 'HH', name: 'Kho hàng', type: 'goods' });
  zone = await add('zones', { code: 'A', name: 'Khu A', type: 'storage', warehouseId: warehouse });
  bins = await Promise.all(['A1', 'A2'].map((code) => add('bins', { zoneId: zone, code, allowMixedItems: true })));
  const unitId = await add('units', { code: 'CAI', name: 'Cái' });
  items = await Promise.all(['HH1', 'HH2'].map((code) => add('items', { code, name: code, itemType: 'goods', baseUnitId: unitId, plannedCost: 1200 })));
  const adminId = db.prepare("SELECT id FROM users WHERE username = 'admin'").pluck().get();
  db.transaction(() => {
    const opening = db.prepare(`INSERT INTO inventory_documents (doc_type, doc_no, doc_date, posting_date, reason, warehouse_id, status, created_by, posted_by)
      VALUES ('DK', 'DK2026-09999', ?, ?, 'opening', ?, 'posted', ?, ?)`).run(day, day, warehouse, adminId, adminId).lastInsertRowid;
    db.prepare(`INSERT INTO inventory_document_lines (document_id, line_no, item_id, unit_id, qty_milli, base_qty_milli, bin_id, unit_cost, amount)
      VALUES (?, 1, ?, ?, 10000, 10000, ?, 1200, 12000)`).run(opening, items[0], unitId, bins[0]);
    postInventoryDocument(opening, { userId: adminId });
  })();
}, 30000);

afterAll(closeDb);

it('GĐ8D giữ biên bản, tách người duyệt, ghi một lần và đối chiếu tồn theo ô', async () => {
  const staff = await account('nhom-dem', 'WH_STAFF', [['STOCKTAKE', 'view'], ['STOCKTAKE', 'update']]);
  const board = await account('hoi-dong', 'STOCKTAKE_BOARD', [['STOCKTAKE', 'view'], ['STOCKTAKE', 'approve']]);
  const finance = [['STOCKTAKE', 'view'], ['STOCKTAKE', 'approve'], ['COSTING', 'view']];
  const accountant = await account('ke-toan', 'WH_ACCOUNTANT', finance);
  const director = await account('giam-doc', 'BOD', finance);
  const keeper = (await admin.post('/api/stocktakes').send({ docDate: day, warehouseId: warehouse, scopeType: 'zone',
    scopeId: zone, note: 'Kiểm kê cả sai ô và thừa thiếu thực', twoRounds: true }).expect(201)).body.data;
  const stocktake = `/api/stocktakes/${keeper.id}`;
  const rounds = `${stocktake}/rounds`;
  const minutes = `${stocktake}/minutes`;
  const baseline = db.prepare('SELECT COUNT(*) FROM stock_ledger').pluck().get();
  await admin.post(`${stocktake}/snapshot`).send({ version: keeper.version }).expect(200);
  const values = [
    { binId: bins[0], itemId: items[0], lotId: null, qty: 5 },
    { binId: bins[1], itemId: items[0], lotId: null, qty: 3 },
    { binId: bins[1], itemId: items[1], lotId: null, qty: 1 },
  ];
  for (const round of [1, 2]) {
    await board.post(`${rounds}/assign`).send({ round, username: 'nhom-dem', teamNames: `Nhóm ${round}`, workplace: 'Kho HH' }).expect(200);
    await staff.post(rounds).field('record', JSON.stringify({ round, values, kind: 'count' }))
      .attach('file', png, { filename: 'phieu.png', contentType: 'image/png' }).expect(201);
    await board.post(rounds).field('record', JSON.stringify({ round, values, kind: 'verify' })).expect(201);
  }
  await board.post(minutes).send({ explanation: 'Số cuối còn thiếu', pairs: [] }).expect(422);
  const rows = (await board.get(rounds).expect(200)).body.data.comparison;
  for (const value of values) {
    const row = rows.find((line) => line.binId === value.binId && line.itemId === value.itemId);
    const url = `${rounds}/search/${row.id}`;
    await board.post(`${url}/assign`).send({ username: 'nhom-dem', instructions: 'Tìm và giải trình' }).expect(200);
    await staff.post(`${url}/report`).send({ searchedArea: 'Khu A', result: 'Đã kiểm tra', qty: value.qty }).expect(200);
    await board.post(`${url}/confirm`).send({ qty: value.qty, reason: 'Đã xác minh số cuối' }).expect(200);
  }
  const source = rows.find((line) => line.binId === bins[0]);
  const dest = rows.find((line) => line.binId === bins[1] && line.itemId === items[0]);
  const other = rows.find((line) => line.itemId === items[1]);
  const pair = { fromId: source.id, toId: dest.id, qty: 3, note: 'Xác định chuyển nhầm ô' };
  const proposal = { explanation: 'Chuyển ba, xuất thiếu hai, nhập thừa một mã khác', pairs: [pair] };
  await board.post(minutes).send({ ...proposal, pairs: [{ ...pair, toId: other.id }] }).expect(422);
  await board.post(minutes).send({ ...proposal, pairs: [{ ...pair, qty: 4 }] }).expect(422);
  const first = (await board.post(minutes).send(proposal).expect(201)).body.data.current;
  await director.post(`${minutes}/approve`).send({ minutesId: first.id, note: 'Trước kế toán' }).expect(403);
  await admin.post(`${minutes}/check`).send({ minutesId: first.id, note: 'Sai vai trò' }).expect(403);
  await accountant.post(`${minutes}/reject`).send({ minutesId: first.id, note: 'Yêu cầu xác nhận giải trình' }).expect(200);
  const next = (await board.post(minutes).send(proposal).expect(201)).body.data;
  expect(next.history.map((row) => row.status)).toEqual(['pending_accountant', 'rejected']);
  const action = { minutesId: next.current.id, note: 'Số lượng và giá trị đã kiểm tra' };
  await accountant.post(`${minutes}/check`).send(action).expect(200);
  expect(db.prepare('SELECT COUNT(*) FROM stock_ledger').pluck().get()).toBe(baseline);
  db.prepare(`INSERT INTO user_roles (user_id, role_id) SELECT u.id, r.id FROM users u CROSS JOIN roles r
    WHERE u.username = 'ke-toan' AND r.code = 'BOD'`).run();
  await accountant.post(`${minutes}/approve`).send(action).expect(403);
  await admin.post(`${minutes}/approve`).send(action).expect(403);
  await staff.get(minutes).expect(403);
  await accountant.get(`${minutes}/pdf`).expect('Content-Type', /application\/pdf/).expect(200);
  db.prepare("UPDATE periods SET lock_status = 'locked' WHERE year = 2026 AND month = 11").run();
  await director.post(`${minutes}/approve`).send(action).expect(422);
  expect(db.prepare('SELECT COUNT(*) FROM stock_ledger').pluck().get()).toBe(baseline);
  db.prepare("UPDATE periods SET lock_status = 'open' WHERE year = 2026 AND month = 11").run();
  db.prepare("UPDATE bins SET status = 'locked' WHERE id = ?").run(bins[1]);
  await director.post(`${minutes}/approve`).send(action).expect(422);
  expect(db.prepare("SELECT COUNT(*) FROM inventory_documents WHERE source_type = 'KK' AND source_id = ?").pluck().get(keeper.id)).toBe(0);
  expect(db.prepare('SELECT COUNT(*) FROM stock_ledger').pluck().get()).toBe(baseline);
  expect(db.prepare('SELECT COUNT(*) FROM stocktake_lines WHERE stocktake_id = ? AND counted_qty_milli IS NOT NULL').pluck().get(keeper.id)).toBe(0);
  db.prepare("UPDATE bins SET status = 'active' WHERE id = ?").run(bins[1]);
  const done = (await director.post(`${minutes}/approve`).send(action).expect(200)).body.data;
  expect(done.current.status).toBe('posted');
  expect(done.documents.map((row) => row.type)).toEqual(['CK', 'NK', 'XK']);
  await director.post(`${minutes}/approve`).send(action).expect(200);
  const balance = db.prepare('SELECT qty_milli FROM stock_balances WHERE bin_id = ? AND item_id = ?').pluck();
  for (const value of values) expect(balance.get(value.binId, value.itemId)).toBe(value.qty * 1000);
  const totals = db.prepare('SELECT SUM(qty_in_milli - qty_out_milli) AS qty, SUM(value_in - value_out) AS value FROM stock_ledger WHERE document_id = ?')
    .get(done.documents[0].id);
  expect(totals).toEqual({ qty: 0, value: 0 });
  expect(db.prepare('SELECT COUNT(*) FROM stock_ledger').pluck().get()).toBe(baseline + 4);
  expect((await admin.get(stocktake).expect(200)).body.data.status).toBe('posted');
  const location = (await admin.get('/api/reports/stock-by-location').query({ warehouseIds: warehouse, asOfDate: day }).expect(200)).body.data;
  expect(location.warehouses[0].reconciliation.isMatched).toBe(true);
  const nxt = (await admin.get('/api/reports/inventory-summary').query({ warehouseId: warehouse, from: day, to: day }).expect(200)).body.data;
  expect(nxt.totals.closingQty).toBe(9);
}, 30000);
