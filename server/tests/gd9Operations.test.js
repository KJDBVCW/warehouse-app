import { afterAll, beforeAll, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { closeDb, openDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { runSeed } from '../src/db/seed.js';
import { postInventoryDocument } from '../src/core/posting/index.js';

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

it('Giữ đúng ô, luồng xuất cho nhu cầu khác bị chặn và số giữ giảm sau xuất cho đơn gốc', async () => {
  const actor = db.prepare("SELECT id FROM users WHERE username='admin'").pluck().get();
  const customer = await add('partners', { code: 'KH-GD9', name: 'Khách kiểm thử', isCustomer: true });
  const sale = db.prepare(`INSERT INTO sales_orders(doc_no,doc_date,posting_date,customer_id,status,created_by)
    VALUES ('DBH-MAU',?,?,?,'approved',?)`).run(today, today, customer.id, actor).lastInsertRowid;
  const saleLine = db.prepare(`INSERT INTO sales_order_lines(order_id,line_no,item_id,unit_id,qty_milli,base_qty_milli)
    VALUES (?,1,?,?,8000,8000)`).run(sale, item.id, unit.id).lastInsertRowid;
  const writeStock = (type, docNo, reason, amount, sourceType = null, sourceId = null, sourceLineId = null) => db.transaction(() => {
    const id = db.prepare(`INSERT INTO inventory_documents(doc_type,doc_no,doc_date,posting_date,reason,warehouse_id,partner_id,status,source_type,source_id,created_by)
      VALUES (?,?,?,?,?,?,?,'posted',?,?,?)`).run(type, docNo, today, today, reason, warehouse.id, customer.id, sourceType, sourceId, actor).lastInsertRowid;
    db.prepare(`INSERT INTO inventory_document_lines(document_id,line_no,item_id,unit_id,qty_milli,base_qty_milli,bin_id,unit_cost,source_line_id)
      VALUES (?,1,?,?,?,?,?,1000,?)`).run(id, item.id, unit.id, amount, amount, bin.id, sourceLineId);
    postInventoryDocument(id, { userId: actor });
  })();
  writeStock('DK', 'DK-MAU', 'opening', 10000);
  const balanceId = db.prepare('SELECT id FROM stock_balances WHERE item_id=? AND bin_id=?').pluck().get(item.id, bin.id);
  const request = { warehouseId: warehouse.id, balanceId, sourceType: 'DBH', sourceNo: 'DBH-MAU', expiresOn: today, qty: 8 };
  await admin.post('/api/stock-reservations').send({ ...request, qty: 9 }).expect(422);
  const hold = await add('stock-reservations', request);
  await admin.post('/api/stock-reservations').send(request).expect(409);
  const issue = await admin.post('/api/inventory-documents').send({ docType: 'XK', docDate: today, warehouseId: warehouse.id,
    reason: 'other', note: 'Xuất khác', lines: [{ itemId: item.id, unitId: unit.id, qty: 3, binId: bin.id }] }).expect(422);
  expect(issue.body.error.code).toBe('STOCK_RESERVED');
  writeStock('XK', 'XK-MAU', 'sales', 3000, 'DBH', sale, saleLine);
  const state = (await admin.get('/api/stock-reservations').query({ warehouseId: warehouse.id }).expect(200)).body.data[0];
  expect(state).toMatchObject({ id: hold.id, status: 'active', remainingQty: 5 });
  await admin.post(`/api/stock-reservations/${hold.id}/release`).send({ note: 'Đổi kế hoạch' }).expect(200);
  await add('inventory-documents', { docType: 'XK', docDate: today, warehouseId: warehouse.id, reason: 'other', note: 'Xuất khác',
    lines: [{ itemId: item.id, unitId: unit.id, qty: 3, binId: bin.id }] });
}, 20000);

it('Đề nghị mua tính theo lệnh đã duyệt, giữ đơn nháp duy nhất và tính lại sau duyệt', async () => {
  const actor = db.prepare("SELECT id FROM users WHERE username='admin'").pluck().get();
  const raw = await add('items', { code: 'PP-GD9', name: 'Hạt nhựa', itemType: 'raw', baseUnitId: unit.id });
  const supplier = await add('partners', { code: 'NCC-GD9', name: 'Nhà cung cấp mẫu', isSupplier: true });
  const bom = db.prepare("INSERT INTO boms(item_id,bom_type,base_qty_milli) VALUES (?,'production',1000)").run(item.id).lastInsertRowid;
  const order = db.prepare(`INSERT INTO production_orders (doc_no,doc_date,posting_date,item_id,bom_id,planned_qty_milli,
    material_warehouse_id,finished_warehouse_id,status,created_by) VALUES ('LSX-MAU',?,?,?,?,1000,?,?,'approved',?)`)
    .run(today, today, item.id, bom, warehouse.id, otherWarehouse.id, actor).lastInsertRowid;
  db.prepare('INSERT INTO production_order_materials(order_id,item_id,unit_id,bom_qty_milli) VALUES (?,?,?,12000)').run(order, raw.id, unit.id);
  const filters = { warehouseId: warehouse.id, needBy: today };
  const get = async () => (await admin.get('/api/material-purchase-needs').query(filters).expect(200)).body.data;
  expect((await get())[0]).toMatchObject({ itemId: raw.id, requiredQty: 12, shortageQty: 12, incomingQty: 0 });
  const payload = { ...filters, itemId: raw.id, supplierId: supplier.id, expectedDate: today, unitPrice: 100, taxRate: 0 };
  const first = (await admin.post('/api/material-purchase-needs/draft').send(payload).expect(200)).body.data;
  const again = (await admin.post('/api/material-purchase-needs/draft').send(payload).expect(200)).body.data;
  expect(again.id).toBe(first.id);
  const draft = (await admin.get(`/api/purchase-orders/${first.id}`).expect(200)).body.data;
  expect(draft).toMatchObject({ status: 'draft', lines: [{ itemId: raw.id, qty: 12 }] });
  db.prepare("UPDATE purchase_orders SET status='approved' WHERE id=?").run(first.id);
  expect((await get())[0]).toMatchObject({ incomingQty: 12, shortageQty: 0 });
  await admin.post('/api/material-purchase-needs/draft').send(payload).expect(422);
}, 20000);

it('Truy xuất từ hạt nhựa đến thành phẩm đã giao và giới hạn theo quyền kho', async () => {
  const actor = db.prepare("SELECT id FROM users WHERE username='admin'").pluck().get();
  const raw = await add('items', { code: 'PP-TRACE', name: 'Hạt nhựa truy xuất', itemType: 'raw', baseUnitId: unit.id, lotTracked: true });
  const lot = db.prepare("INSERT INTO lots(item_id,lot_no) VALUES (?,'LO-MAU')").run(raw.id).lastInsertRowid;
  const finished = await add('items', { code: 'TP-TRACE', name: 'Thành phẩm truy xuất', itemType: 'finished', baseUnitId: unit.id, lotTracked: true, plannedCost: 1000 });
  const customer = await add('partners', { code: 'KH-TRACE', name: 'Khách truy xuất', isCustomer: true });
  const finishedBin = await add('bins', { zoneId: outsideZone.id, code: 'TP-01' });
  const write = (type, no, reason, wh, location, product, lotId, amount, sourceType = null, sourceId = null, newLot = null, sourceLineId = null) => {
    const doc = db.prepare(`INSERT INTO inventory_documents(doc_type,doc_no,doc_date,posting_date,reason,warehouse_id,status,source_type,source_id,partner_id,created_by)
      VALUES (?,?,?,?,?,?,'posted',?,?,?,?)`).run(type, no, today, today, reason, wh, sourceType, sourceId, customer.id, actor).lastInsertRowid;
    db.prepare(`INSERT INTO inventory_document_lines(document_id,line_no,item_id,unit_id,qty_milli,base_qty_milli,bin_id,lot_id,unit_cost,new_lot_no,source_line_id)
      VALUES (?,1,?,?,?,?,?,?,1000,?,?)`).run(doc, product, unit.id, amount, amount, location, lotId, newLot, sourceLineId);
    postInventoryDocument(doc, { userId: actor });
    return doc;
  };
  db.transaction(() => {
    write('DK', 'DK-TRACE', 'opening', warehouse.id, bin.id, raw.id, lot, 5000);
    const bom = db.prepare("INSERT INTO boms(item_id,bom_type,base_qty_milli) VALUES (?,'production',1000)").run(finished.id).lastInsertRowid;
    const production = db.prepare(`INSERT INTO production_orders (doc_no,doc_date,posting_date,item_id,bom_id,planned_qty_milli,
      material_warehouse_id,finished_warehouse_id,status,created_by) VALUES ('LSX-TRACE',?,?,?,?,1000,?,?,'approved',?)`)
      .run(today, today, finished.id, bom, warehouse.id, otherWarehouse.id, actor).lastInsertRowid;
    db.prepare('INSERT INTO production_order_materials(order_id,item_id,unit_id,bom_qty_milli) VALUES (?,?,?,2000)').run(production, raw.id, unit.id);
    write('XK', 'XK-CAP-TRACE', 'production_material', warehouse.id, bin.id, raw.id, lot, 2000, 'LSX', production);
    write('NK', 'NK-TP-TRACE', 'production_finished', otherWarehouse.id, finishedBin.id, finished.id, null, 4000, 'LSX', production, 'TP-MAU');
    const finishedLot = db.prepare("SELECT id FROM lots WHERE item_id=? AND lot_no='TP-MAU'").pluck().get(finished.id);
    const sale = db.prepare(`INSERT INTO sales_orders(doc_no,doc_date,posting_date,customer_id,status,created_by)
      VALUES ('DBH-TRACE',?,?,?,'approved',?)`).run(today, today, customer.id, actor).lastInsertRowid;
    const saleLine = db.prepare(`INSERT INTO sales_order_lines(order_id,line_no,item_id,unit_id,qty_milli,base_qty_milli)
      VALUES (?,1,?,?,3000,3000)`).run(sale, finished.id, unit.id).lastInsertRowid;
    const ship = write('XK', 'XK-TRACE', 'sales', otherWarehouse.id, finishedBin.id, finished.id, finishedLot, 3000, 'DBH', sale, null, saleLine);
    const originalLine = db.prepare('SELECT id FROM inventory_document_lines WHERE document_id=?').pluck().get(ship);
    write('NK', 'NK-TRA-TRACE', 'sales_return', otherWarehouse.id, finishedBin.id, finished.id, finishedLot, 1000, 'XK', ship, null, originalLine);
  })();
  const permission = db.prepare("SELECT id FROM roles WHERE code = 'WH_STAFF'").pluck().get();
  db.prepare("INSERT INTO role_permissions(role_id,function_code,action) VALUES (?,'LOT_RECALL','view')").run(permission);
  const filters = { itemCode: raw.code, lotNo: 'LO-MAU' };
  const report = (await worker.get('/api/lot-recall-impact').query(filters).expect(200)).body.data;
  expect(report.stock).toMatchObject([{ lotId: lot, warehouseCode: warehouse.code, qty: 3 }]);
  expect(report.shipments).toEqual([]);
  await other.get('/api/lot-recall-impact').query(filters).expect(404);
  const complete = (await admin.get('/api/lot-recall-impact').query(filters).expect(200)).body.data;
  expect(complete.lots.map(row => row.lotNo)).toEqual(['LO-MAU', 'TP-MAU']);
  expect(complete.shipments).toMatchObject([{ docNo: 'XK-TRACE', customer: customer.name, shipped: 3, returned: 1, remaining: 2 }]);
}, 20000);

afterAll(closeDb);

it('Giao theo kho và nguồn, chỉ người nhận cập nhật, lưu ngoại lệ riêng với ghi sổ', async () => {
  const ledgerRows = db.prepare('SELECT COUNT(*) FROM stock_ledger').pluck();
  const baseline = ledgerRows.get();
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
  expect(ledgerRows.get()).toBe(baseline);
  expect((await admin.get(`/api/inventory-documents/${doc.id}`).expect(200)).body.data.status).toBe('draft');

  const replenishmentId = Number(db.prepare(`INSERT INTO replenishment_tasks (warehouse_id, bin_id, item_id, min_packs, max_packs, needed_packs)
    VALUES (?, ?, ?, 1, 2, 2)`).run(warehouse.id, bin.id, item.id).lastInsertRowid);
  const pogTask = await add('warehouse-tasks', { ...input, title: 'Bổ sung POG', documentNo: undefined, replenishmentId });
  expect(pogTask).toMatchObject({ replenishmentId, replenishmentBin: bin.code });
  await admin.post(`/api/warehouse-tasks/${pogTask.id}/cancel`).send({ version: pogTask.version, note: 'Chờ xác minh vị trí' }).expect(200);
  expect(db.prepare('SELECT status FROM replenishment_tasks WHERE id = ?').pluck().get(replenishmentId)).toBe('open');
}, 20000);

it('Lịch theo khu chỉ tạo một phiếu nháp hai vòng, tính kỳ mới sau ghi sổ và giữ lịch sử', async () => {
  const ledgerRows = db.prepare('SELECT COUNT(*) FROM stock_ledger').pluck();
  const baseline = ledgerRows.get();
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
  expect(ledgerRows.get()).toBe(baseline);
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
