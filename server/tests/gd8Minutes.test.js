import { afterAll, beforeAll, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { closeDb, openDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { runSeed } from '../src/db/seed.js';
import { postInventoryDocument } from '../src/core/posting/index.js';
import { getRoundSheet } from '../src/modules/stocktake/rounds.js';

const password = 'ExampleTestPassword1';
const day = '2026-11-01';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lB0AAAAASUVORK5CYII=', 'base64');
let db, admin, app, warehouse, zone, rack, bins, items, lots;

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
  warehouse = await add('warehouses', { code: 'HH', name: 'Kho hàng', type: 'goods', lengthCm: 1000, widthCm: 1000 });
  zone = await add('zones', { code: 'A', name: 'Khu A', type: 'storage', warehouseId: warehouse, xCm: 0, yCm: 0, lengthCm: 1000, widthCm: 1000 });
  rack = await add('racks', { zoneId: zone, code: 'K03', xCm: 100, yCm: 100, lengthCm: 250, depthCm: 70, heightCm: 200, levels: 2, baysPerLevel: 4 });
  bins = [
    await add('bins', { zoneId: zone, code: 'HH-A-K03-T02-O04', binType: 'shelf', rackId: rack, levelNo: 2, bayNo: 4 }),
    await add('bins', { zoneId: zone, code: 'HH-A-S05', binType: 'floor', xCm: 500, yCm: 100, widthCm: 120, depthCm: 120, allowMixedItems: true }),
  ];
  const unitId = await add('units', { code: 'CAI', name: 'Cái' });
  items = await Promise.all(['HH1', 'HH2'].map((code, index) => add('items', {
    code, name: code, itemType: 'goods', baseUnitId: unitId, plannedCost: 1200, lotTracked: index === 0,
    packType: 'box', packQty: 5, packLengthCm: 10, packWidthCm: 10, packHeightCm: 10, packMaxStack: 2,
  })));
  await admin.put(`/api/layout/bins/${bins[0]}/pog`).send({ items: [{ itemId: items[0], maxPacks: 2 }] }).expect(200);
  const adminId = db.prepare("SELECT id FROM users WHERE username = 'admin'").pluck().get();
  db.transaction(() => {
    const createLot = db.prepare('INSERT INTO lots (item_id, lot_no, exp_date) VALUES (?, ?, ?)');
    lots = ['LO-A', 'LO-B'].map((code) => Number(createLot.run(items[0], code, '2027-06-30').lastInsertRowid));
    const opening = db.prepare(`INSERT INTO inventory_documents (doc_type, doc_no, doc_date, posting_date, reason, warehouse_id, status, created_by, posted_by)
      VALUES ('DK', 'DK2026-09999', ?, ?, 'opening', ?, 'posted', ?, ?)`).run(day, day, warehouse, adminId, adminId).lastInsertRowid;
    db.prepare(`INSERT INTO inventory_document_lines (document_id, line_no, item_id, unit_id, qty_milli, base_qty_milli, bin_id, lot_id, unit_cost, amount)
      VALUES (?, 1, ?, ?, 10000, 10000, ?, ?, 1200, 12000)`).run(opening, items[0], unitId, bins[0], lots[0]);
    postInventoryDocument(opening, { userId: adminId });
  })();
}, 30000);

afterAll(closeDb);

it('GĐ8D đối chiếu theo kệ, tầng, ô sàn và lô, tách người duyệt và ghi một lần', async () => {
  const staff = await account('nhom-dem', 'WH_STAFF', [
    ['STOCKTAKE', 'view'], ['STOCKTAKE', 'update'], ['CAT_WAREHOUSE', 'view'], ['CAT_WAREHOUSE', 'print'],
  ]);
  const secondStaff = await account('nhom-dem-hai', 'WH_STAFF', []);
  const board = await account('hoi-dong', 'STOCKTAKE_BOARD', [['STOCKTAKE', 'view'], ['STOCKTAKE', 'approve']]);
  const finance = [['STOCKTAKE', 'view'], ['STOCKTAKE', 'approve'], ['COSTING', 'view']];
  const accountant = await account('ke-toan', 'WH_ACCOUNTANT', finance);
  const director = await account('giam-doc', 'BOD', finance);
  const mapUrl = `/api/layout/warehouses/${warehouse}/map`;
  const image = { filename: 'mat-bang-mau.png', contentType: 'image/png' };
  const layout = { baseVersion: 0, reason: 'Sơ đồ khu A mẫu', marks: [
    { kind: 'rack', locationId: rack, label: '', x: 0.1, y: 0.1, width: 0.25, height: 0.07 },
    { kind: 'bin', locationId: bins[1], label: '', x: 0.5, y: 0.1, width: 0.12, height: 0.12 },
  ] };
  await admin.post(mapUrl).field('map', JSON.stringify(layout)).attach('file', png, image).expect(201);
  expect((await staff.get(mapUrl).expect(200)).body.data.marks.map((mark) => mark.label)).toEqual(['K03', 'HH-A-S05']);
  for (const [type, ids] of [['rack', [rack]], ['bin', bins]]) {
    await staff.post('/api/labels/locations').send({ type, ids }).expect('Content-Type', /application\/pdf/).expect(200);
  }
  const outside = await add('warehouses', { code: 'HH-KHAC', name: 'Kho ngoài quyền nhóm đếm', type: 'goods', lengthCm: 1000, widthCm: 1000 });
  const outsideZone = await add('zones', { code: 'B', name: 'Khu B', type: 'storage', warehouseId: outside });
  const outsideRack = await add('racks', { zoneId: outsideZone, code: 'K01', xCm: 100, yCm: 100, lengthCm: 250, depthCm: 70, heightCm: 200, levels: 2, baysPerLevel: 4 });
  const outsideBin = await add('bins', { zoneId: outsideZone, code: 'B-S01', binType: 'floor' });
  await staff.post('/api/labels/locations').send({ type: 'rack', ids: [outsideRack] }).expect(403);
  await staff.post('/api/labels/locations').send({ type: 'bin', ids: [bins[1], outsideBin] }).expect(403);
  const userIdByName = db.prepare('SELECT id FROM users WHERE username = ?').pluck();
  const keeper = (await admin.post('/api/stocktakes').send({ docDate: day, warehouseId: warehouse, scopeType: 'zone',
    scopeId: zone, note: 'Kiểm kê cả sai ô và thừa thiếu thực', twoRounds: true }).expect(201)).body.data;
  const stocktake = `/api/stocktakes/${keeper.id}`;
  const rounds = `${stocktake}/rounds`;
  const minutes = `${stocktake}/minutes`;
  const baseline = db.prepare('SELECT COUNT(*) FROM stock_ledger').pluck().get();
  await admin.post(`${stocktake}/snapshot`).send({ version: keeper.version }).expect(200);
  const values = [
    { binId: bins[0], itemId: items[0], lotId: lots[0], qty: 5 },
    { binId: bins[1], itemId: items[0], lotId: lots[0], qty: 3 },
    { binId: bins[1], itemId: items[0], lotId: lots[1], qty: 2 },
    { binId: bins[1], itemId: items[1], lotId: null, qty: 1 },
  ];
  for (const [round, username, counter] of [[1, 'nhom-dem', staff], [2, 'nhom-dem-hai', secondStaff]]) {
    await board.post(`${rounds}/assign`).send({ round, username, teamNames: `Nhóm ${round}`, workplace: 'Kho HH' }).expect(200);
    await counter.get(`${rounds}/sheet`).expect('Content-Type', /application\/pdf/).expect(200);
    const sheet = getRoundSheet(keeper.id, { id: userIdByName.get(username), roles: [{ code: 'WH_STAFF' }] });
    expect(sheet.header.includeBookQty).toBe(false);
    expect(sheet.rows[0]).toMatchObject({ binCode: 'A / K03 / T2 / HH-A-K03-T02-O04', lotNo: 'LO-A', expDate: '2027-06-30' });
    await counter.post(rounds).field('record', JSON.stringify({ round, values, kind: 'count' }))
      .attach('file', png, { filename: 'phieu.png', contentType: 'image/png' }).expect(201);
    await board.post(rounds).field('record', JSON.stringify({ round, values, kind: 'verify' })).expect(201);
  }
  await board.post(minutes).send({ explanation: 'Số cuối còn thiếu', pairs: [] }).expect(422);
  const rows = (await board.get(rounds).expect(200)).body.data.comparison;
  for (const value of values) {
    const row = rows.find((line) => line.binId === value.binId && line.itemId === value.itemId && line.lotId === value.lotId);
    const url = `${rounds}/search/${row.id}`;
    await board.post(`${url}/assign`).send({ username: 'nhom-dem', instructions: 'Tìm và giải trình' }).expect(200);
    await staff.post(`${url}/report`).send({ searchedArea: 'Khu A', result: 'Đã kiểm tra', qty: value.qty }).expect(200);
    await board.post(`${url}/confirm`).send({ qty: value.qty, reason: 'Đã xác minh số cuối' }).expect(200);
  }
  const source = rows.find((line) => line.binId === bins[0]);
  const dest = rows.find((line) => line.binId === bins[1] && line.lotId === lots[0]);
  const differentLot = rows.find((line) => line.binId === bins[1] && line.lotId === lots[1]);
  const other = rows.find((line) => line.itemId === items[1]);
  expect(source).toMatchObject({ zoneCode: 'A', rackCode: 'K03', levelNo: 2, binCode: 'HH-A-K03-T02-O04', lotNo: 'LO-A' });
  expect(dest).toMatchObject({ rackCode: null, levelNo: null, binCode: 'HH-A-S05', lotNo: 'LO-A' });
  const pair = { fromId: source.id, toId: dest.id, qty: 3, note: 'Xác định chuyển nhầm ô' };
  const proposal = { explanation: 'Chuyển ba cùng lô, xuất thiếu hai, nhập thừa hai của lô khác và một mã khác', pairs: [pair] };
  await board.post(minutes).send({ ...proposal, pairs: [{ ...pair, toId: other.id }] }).expect(422);
  await board.post(minutes).send({ ...proposal, pairs: [{ ...pair, toId: differentLot.id, qty: 2 }] }).expect(422);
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
  const balance = db.prepare('SELECT qty_milli FROM stock_balances WHERE bin_id = ? AND item_id = ? AND lot_id IS ?').pluck();
  for (const value of values) expect(balance.get(value.binId, value.itemId, value.lotId)).toBe(value.qty * 1000);
  const transferLots = db.prepare('SELECT DISTINCT lot_id FROM stock_ledger WHERE document_id = ?').pluck().all(done.documents[0].id);
  expect(transferLots).toEqual([lots[0]]);
  const totals = db.prepare('SELECT SUM(qty_in_milli - qty_out_milli) AS qty, SUM(value_in - value_out) AS value FROM stock_ledger WHERE document_id = ?')
    .get(done.documents[0].id);
  expect(totals).toEqual({ qty: 0, value: 0 });
  expect(db.prepare('SELECT COUNT(*) FROM stock_ledger').pluck().get()).toBe(baseline + 5);
  expect((await admin.get(stocktake).expect(200)).body.data.status).toBe('posted');
  const location = (await admin.get('/api/reports/stock-by-location').query({ warehouseIds: warehouse, asOfDate: day }).expect(200)).body.data;
  expect(location.warehouses[0].reconciliation.isMatched).toBe(true);
  const byLot = (await admin.get('/api/reports/stock-by-location')
    .query({ warehouseIds: warehouse, asOfDate: day, lotQ: 'LO-B' }).expect(200)).body.data;
  const lotRows = byLot.warehouses[0].groups.flatMap((group) => group.rows);
  expect(lotRows).toHaveLength(1);
  expect(lotRows[0]).toMatchObject({ binCode: 'HH-A-S05', lotNo: 'LO-B', qty: 2 });
  const nxt = (await admin.get('/api/reports/inventory-summary').query({ warehouseId: warehouse, from: day, to: day }).expect(200)).body.data;
  expect(nxt.totals.closingQty).toBe(11);
}, 30000);
