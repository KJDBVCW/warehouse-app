import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { openDb, closeDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { runSeed } from '../src/db/seed.js';
import { populateDemo } from '../src/db/demo.js';
import { createApp } from '../src/app.js';

const password = 'DemoTest1234';
let db;
let app;
let admin;
let staffGoods;
let seller;
let lockedMonth;
let goodsId;
let rawId;

async function authenticate(username) {
  const agent = request.agent(app);
  await agent.post('/api/auth/login').send({ username, password }).expect(200);
  return agent;
}

async function login(username) {
  const agent = await authenticate(username);
  return async (method, endpoint, body) => {
    const call = agent[method.toLowerCase()](`/api${endpoint}`);
    if (body !== undefined) call.send(body);
    const response = await call;
    expect(response.status, `${method} ${endpoint}: ${JSON.stringify(response.body?.error)}`).toBeLessThan(300);
    return response.body.data;
  };
}

beforeAll(async () => {
  db = openDb(':memory:');
  runMigrations(db);
  runSeed(db, { adminPassword: password });
  app = createApp();
  await populateDemo({ admin: await login('admin'), login, password, months: 1, itemCount: 14, progress: (month) => { lockedMonth = month; } });
  admin = await authenticate('admin');
  staffGoods = await authenticate('demo-staffgoods');
  seller = await authenticate('demo-seller');
  goodsId = db.prepare("SELECT id FROM warehouses WHERE code = 'HH'").pluck().get();
  rawId = db.prepare("SELECT id FROM warehouses WHERE code = 'NVL'").pluck().get();
}, 90000);

afterAll(closeDb);

it('GĐ7: một tháng qua API từ số dư đầu, mua/sản xuất/bán và kiểm kê tới tính giá, khóa sổ', async () => {
  const [year, month] = lockedMonth.split('-').map(Number);
  expect(db.prepare('SELECT lock_status, costing_status FROM periods WHERE year = ? AND month = ?').get(year, month))
    .toEqual({ lock_status: 'locked', costing_status: 'costed' });
  expect(db.prepare('SELECT COUNT(*) FROM items').pluck().get()).toBe(14);
  expect(db.prepare('SELECT COUNT(*) FROM users').pluck().get()).toBe(10);
  expect(db.prepare('SELECT status FROM production_orders').pluck().get()).toBe('closed');
  expect(db.prepare('SELECT status FROM stocktakes').pluck().get()).toBe('posted');
  expect(db.prepare('SELECT COUNT(*) FROM invoice_document_links').pluck().get()).toBe(5);
  expect(db.prepare('SELECT status FROM transfer_discrepancies').pluck().get()).toBe('resolved');
  expect(db.prepare('SELECT COUNT(*) FROM stock_ledger').pluck().get()).toBeGreaterThan(14);
  expect(db.prepare(`
    WITH ledger AS (
      SELECT warehouse_id, bin_id, item_id, COALESCE(lot_id, 0) AS lot, SUM(qty_in_milli - qty_out_milli) AS qty
      FROM stock_ledger GROUP BY warehouse_id, bin_id, item_id, lot HAVING qty <> 0
    )
    SELECT * FROM ledger EXCEPT SELECT warehouse_id, bin_id, item_id, COALESCE(lot_id, 0), qty_milli
    FROM stock_balances WHERE qty_milli <> 0
  `).all()).toEqual([]);
  expect(db.prepare(`
    WITH ledger AS (
      SELECT warehouse_id, bin_id, item_id, COALESCE(lot_id, 0) AS lot, SUM(qty_in_milli - qty_out_milli) AS qty
      FROM stock_ledger GROUP BY warehouse_id, bin_id, item_id, lot
    )
    SELECT * FROM stock_balances b LEFT JOIN ledger l
      ON l.warehouse_id = b.warehouse_id AND l.bin_id = b.bin_id AND l.item_id = b.item_id AND l.lot = COALESCE(b.lot_id, 0)
    WHERE b.qty_milli <> COALESCE(l.qty, 0)
  `).all()).toEqual([]);
  const doc = db.prepare("SELECT id, doc_no, version FROM inventory_documents WHERE reason = 'purchase' ORDER BY id LIMIT 1").get();
  const rejected = await admin.post(`/api/inventory-documents/${doc.id}/unpost`).send({ version: doc.version, comment: 'Kiểm tra kỳ đã khóa' });
  expect(rejected.body.error?.code).toBe('BR08_PERIOD_LOCKED');
});

it('GĐ7: biểu đồ khớp báo cáo NXT theo kỳ đã khóa, cảnh báo đúng và chặn truy cập ngoài kho', async () => {
  await request(app).get('/api/dashboard').expect(401);
  await staffGoods.get('/api/dashboard').expect(403);
  await staffGoods.get(`/api/dashboard/warehouse/${rawId}`).expect(403);
  const warehouse = (await staffGoods.get(`/api/dashboard/warehouse/${goodsId}`).expect(200)).body.data;
  expect(warehouse.warehouse.code).toBe('HH');
  expect(warehouse.indicators.expiringLotCount).toBe(0);
  expect(warehouse.indicators.lowStockCount).toBe(0);
  expect(warehouse.indicators.pendingCount).toBe(0);

  const overview = (await admin.get('/api/dashboard').query({ month: lockedMonth }).expect(200)).body.data;
  expect(overview.series).toHaveLength(12);
  expect(overview.indicators).toMatchObject({ itemCount: 14, pendingCount: 1, expiringLotCount: 1 });
  const lastDay = new Date(Date.UTC(...lockedMonth.split('-').map(Number), 0)).getUTCDate();
  const report = (await admin.get('/api/reports/inventory-summary').query({ from: `${lockedMonth}-01`, to: `${lockedMonth}-${lastDay}` }).expect(200)).body.data;
  const { inValue, outValue, closingValue } = report.totals;
  expect(overview.series.at(-1)).toEqual({ month: lockedMonth, inValue, outValue, closingValue, provisional: false });
  expect(overview.indicators.stockValue).toBe(closingValue);
});

it('GĐ7: tra cứu phân trang, lọc quyền chứng từ và kho, xuất Excel theo bộ lọc', async () => {
  await seller.get('/api/documents/search').expect(403);
  await staffGoods.get('/api/documents/search/export').expect(403);
  await staffGoods.get('/api/documents/search').query({ warehouseId: rawId }).expect(403);
  const visible = (await staffGoods.get('/api/documents/search').expect(200)).body.data;
  expect(visible.length).toBeGreaterThan(0);
  expect(visible.every((row) => row.warehouseId === goodsId || row.destWarehouseId === goodsId)).toBe(true);
  const invoice = (await admin.get('/api/documents/search').query({ type: 'HD', q: 'DEMO/', pageSize: 1 }).expect(200)).body;
  expect(invoice.total).toBe(2);
  expect(invoice.data).toHaveLength(1);
  const partnerName = invoice.data[0].partnerName;
  expect(partnerName).toBeTruthy();
  const byPartner = await admin.get('/api/documents/search').query({ type: 'HD', q: partnerName }).expect(200);
  expect(byPartner.body.data).toContainEqual(expect.objectContaining({ docNo: invoice.data[0].docNo, partnerName }));
  const byTypes = await admin.get('/api/documents/search').query({ types: 'HD,NK' }).expect(200);
  expect(new Set(byTypes.body.data.map((row) => row.type))).toEqual(new Set(['HD', 'NK']));
  await admin.get('/api/documents/search').query({ types: 'HD,INVALID' }).expect(400);
  const discrepancies = (await staffGoods.get('/api/documents/search').query({ type: 'BBCL', warehouseId: goodsId }).expect(200)).body.data;
  expect(discrepancies).toMatchObject([{ status: 'resolved', warehouseId: goodsId }]);
  const hidden = (await staffGoods.get('/api/documents/search').query({ type: 'HD' }).expect(200)).body;
  expect(hidden.total).toBe(0);
  await admin.get('/api/documents/search').query({ from: `${lockedMonth}-20`, to: `${lockedMonth}-01` }).expect(400);
  const response = await admin.get('/api/documents/search/export').query({ type: 'HD', q: 'DEMO/' }).buffer(true)
    .parse((res, done) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('error', done);
      res.on('end', () => done(null, Buffer.concat(chunks)));
    }).expect(200);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(response.body);
  expect(workbook.worksheets[0].rowCount).toBe(3);
  expect(workbook.worksheets[0].getCell('A2').value).toBe(invoice.data[0].docNo);
  expect(workbook.worksheets[0].getCell('F2').value).toBe(partnerName);
});

it('GĐ7: tra cứu theo mã hàng trên chứng từ và giữ phạm vi quyền kho', async () => {
  const cases = {
    NK: 'pp-001', XK: 'PP-001', CK: 'BB-001', LR: 'BB-001', DK: 'BB-001', LSX: 'TP-001',
    KK: 'PL-001', DMH: 'PP-001', DBH: 'TP-001', HD: 'PP-001', BBCL: 'BB-001',
  };
  for (const [type, q] of Object.entries(cases)) {
    const response = await admin.get('/api/documents/search').query({ type, q }).expect(200);
    expect(response.body.total, type).toBeGreaterThan(0);
    expect(new Set(response.body.data.map((row) => row.id)).size).toBe(response.body.total);
  }
  const goods = await staffGoods.get('/api/documents/search').query({ q: 'BB-001' }).expect(200);
  expect(goods.body.data.some((row) => row.type === 'CK')).toBe(true);
  expect(goods.body.data.every((row) => row.warehouseId === goodsId || row.destWarehouseId === goodsId)).toBe(true);
  const outside = await staffGoods.get('/api/documents/search').query({ q: 'PP-001' }).expect(200);
  expect(outside.body.total).toBe(0);
  const literal = await admin.get('/api/documents/search').query({ q: '%001' }).expect(200);
  expect(literal.body.total).toBe(0);
});

it('GĐ7: chỉ tính tồn, tồn tối thiểu và lô sắp hết hạn từ ngày hạch toán', async () => {
  const endpoint = `/api/dashboard/warehouse/${rawId}`;
  const unitId = db.prepare("SELECT id FROM units WHERE code = 'KG'").pluck().get();
  const binId = db.prepare(`SELECT b.id FROM bins b JOIN zones z ON z.id = b.zone_id
    WHERE z.warehouse_id = ? ORDER BY b.id DESC LIMIT 1`).pluck().get(rawId);
  const item = (await admin.post('/api/items').send({ code: 'DEMO-CUTOFF', name: 'Mã thử ngày chốt',
    itemType: 'raw', baseUnitId: unitId, defaultWarehouseId: rawId, minStock: 8, lotTracked: true }).expect(201)).body.data;
  const before = (await admin.get(endpoint).expect(200)).body.data;
  const day = (offset) => new Date(Date.parse(before.asOf) + offset * 86_400_000).toISOString().slice(0, 10);
  const postingDate = day(2);
  const [staff, keeper, accountant] = await Promise.all(['demo-staff', 'demo-keeper', 'demo-accountant'].map(authenticate));
  const draft = (await staff.post('/api/inventory-documents').send({
    docType: 'NK', docDate: postingDate, postingDate, reason: 'other', warehouseId: rawId, note: 'Hạch toán tương lai',
    lines: [{ itemId: item.id, unitId, binId, qty: 10, unitCost: 100,
      newLot: { lotNo: 'DEMO-CUTOFF-LOT', mfgDate: postingDate, expDate: day(15) } }],
  }).expect(201)).body.data;
  const path = `/api/inventory-documents/${draft.id}`;
  const submitted = (await staff.post(`${path}/submit`).send({ version: draft.version }).expect(200)).body.data;
  const approved = (await keeper.post(`${path}/approve`).send({ version: submitted.version }).expect(200)).body.data;
  const posted = (await accountant.post(`${path}/approve`).send({ version: approved.version }).expect(200)).body.data;
  expect(posted.status).toBe('posted');
  expect((await admin.get(endpoint).expect(200)).body.data.indicators).toEqual(before.indicators);

  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date(`${postingDate}T05:00:00.000Z`));
    const onDay = (await (await authenticate('admin')).get(endpoint).expect(200)).body.data;
    expect(onDay.asOf).toBe(postingDate);
    expect(onDay.indicators).toMatchObject({
      itemCount: before.indicators.itemCount + 1,
      lowStockCount: before.indicators.lowStockCount - 1,
      expiringLotCount: before.indicators.expiringLotCount + 1,
      stockValue: before.indicators.stockValue + 1000,
    });
  } finally {
    vi.useRealTimers();
  }
});
