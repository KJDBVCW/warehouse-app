import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { openDb, closeDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { runSeed } from '../src/db/seed.js';
import { createApp } from '../src/app.js';

let app;
let db;
let admin;

beforeAll(async () => {
  db = openDb(':memory:');
  runMigrations(db);
  runSeed(db, { adminPassword: 'AdminPassword1' });
  app = createApp();
  admin = request.agent(app);
  const login = await admin.post('/api/auth/login').send({ username: 'admin', password: 'AdminPassword1' });
  expect(login.status).toBe(200);
});

afterAll(() => closeDb());

describe('UTF-8 business data', () => {
  it('round-trips Vietnamese text through warehouse, item, and receipt workflows', async () => {
    const warehouseName = 'Kho nguy\u00ean v\u1eadt li\u1ec7u ch\u00ednh';
    const zoneName = 'Khu ti\u1ebfp nh\u1eadn v\u00e0 ki\u1ec3m tra ch\u1ea5t l\u01b0\u1ee3ng';
    const itemName = 'H\u1ea1t nh\u1ef1a PP nguy\u00ean sinh m\u00e0u tr\u1eafng';
    const documentNote = 'Nh\u1eadp h\u00e0ng theo bi\u00ean b\u1ea3n giao nh\u1eadn v\u00e0 ki\u1ec3m tra ch\u1ea5t l\u01b0\u1ee3ng \u0111\u1ea7u v\u00e0o.';
    const lineNote = 'Bao b\u00ec nguy\u00ean v\u1eb9n, ch\u1edd x\u00e1c nh\u1eadn k\u1ebft qu\u1ea3 ki\u1ec3m tra.';

    const warehouse = await admin.post('/api/warehouses').send({
      code: 'K-NVL-UTF8', name: warehouseName, type: 'raw', address: 'L\u00f4 A, \u0111\u01b0\u1eddng s\u1ed1 2',
    });
    expect(warehouse.status, JSON.stringify(warehouse.body)).toBe(201);

    const zone = await admin.post('/api/zones').send({
      warehouseId: warehouse.body.data.id, code: 'KTT-01', name: zoneName, type: 'receiving',
    });
    expect(zone.status, JSON.stringify(zone.body)).toBe(201);

    const bin = await admin.post('/api/bins').send({ zoneId: zone.body.data.id, code: 'KTT-01-01' });
    expect(bin.status, JSON.stringify(bin.body)).toBe(201);

    const unit = await admin.post('/api/units').send({ code: 'KG-UTF8', name: 'Kil\u00f4gam' });
    expect(unit.status, JSON.stringify(unit.body)).toBe(201);

    const item = await admin.post('/api/items').send({
      code: 'PP-UTF8-01', name: itemName, itemType: 'raw', baseUnitId: unit.body.data.id,
      lotTracked: false, spec: 'H\u1ea1t nh\u1ef1a d\u00f9ng cho \u00e9p phun; b\u1ea3o qu\u1ea3n n\u01a1i kh\u00f4 r\u00e1o.',
    });
    expect(item.status, JSON.stringify(item.body)).toBe(201);

    const created = await admin.post('/api/inventory-documents').send({
      docType: 'NK', docDate: '2026-12-03', reason: 'other', warehouseId: warehouse.body.data.id,
      note: documentNote,
      lines: [{
        itemId: item.body.data.id, unitId: unit.body.data.id, qty: 12.5, binId: bin.body.data.id,
        unitCost: 32500, amount: 406250, note: lineNote,
      }],
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);

    const readBack = await admin.get(`/api/inventory-documents/${created.body.data.id}`);
    expect(readBack.status).toBe(200);
    expect(readBack.body.data.note).toBe(documentNote);
    expect(readBack.body.data.lines[0].note).toBe(lineNote);
    expect((await admin.get(`/api/warehouses/${warehouse.body.data.id}`)).body.data.name).toBe(warehouseName);
    expect((await admin.get(`/api/zones/${zone.body.data.id}`)).body.data.name).toBe(zoneName);
    expect((await admin.get(`/api/items/${item.body.data.id}`)).body.data.name).toBe(itemName);
  });

  it('rejects damaged Vietnamese text before it is persisted', async () => {
    const response = await admin.post('/api/warehouses').send({
      code: 'K-NVL-CORRUPT', name: 'Kho nguy\u00ean v?t li\u1ec7u', type: 'raw',
    });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('BAD_REQUEST');
    expect(response.body.error.details).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: 'name' }),
    ]));
    expect((await admin.get('/api/warehouses')).body.data.some((row) => row.code === 'K-NVL-CORRUPT')).toBe(false);
  });

  it('preserves UTF-8 supplier, purchase order, and line notes', async () => {
    const unit = await admin.post('/api/units').send({ code: 'KG-PO-UTF8', name: 'Kil\u00f4gam' }).expect(201);
    const item = await admin.post('/api/items').send({
      code: 'PP-PO-UTF8', name: 'H\u1ea1t nh\u1ef1a nguy\u00ean sinh', itemType: 'raw', baseUnitId: unit.body.data.id,
    }).expect(201);
    const supplierName = 'C\u00f4ng ty Nh\u1ef1a B\u00ecnh Minh';
    const supplier = await admin.post('/api/partners').send({
      code: 'NCC-UTF8-01', name: supplierName, isSupplier: true, address: 'Khu c\u00f4ng nghi\u1ec7p T\u00e2n B\u00ecnh',
    }).expect(201);
    const note = 'Mua h\u1ea1t nh\u1ef1a theo b\u00e1o gi\u00e1 \u0111\u00e3 x\u00e1c nh\u1eadn.';
    const lineNote = 'Giao h\u00e0ng nguy\u00ean bao, k\u00e8m ch\u1ee9ng nh\u1eadn ch\u1ea5t l\u01b0\u1ee3ng.';
    const order = await admin.post('/api/purchase-orders').send({
      docDate: '2026-12-03', supplierId: supplier.body.data.id, note,
      lines: [{ itemId: item.body.data.id, unitId: unit.body.data.id, qty: 25, unitPrice: 42000, note: lineNote }],
    }).expect(201);

    const readBack = await admin.get(`/api/purchase-orders/${order.body.data.id}`).expect(200);
    expect(readBack.body.data.note).toBe(note);
    expect(readBack.body.data.lines[0].note).toBe(lineNote);
    expect(readBack.body.data.supplierName).toBe(supplierName);
  });

  it('preserves UTF-8 customer, sales order, and delivery notes', async () => {
    const unit = await admin.post('/api/units').send({ code: 'CAI-SO-UTF8', name: 'C\u00e1i' }).expect(201);
    const item = await admin.post('/api/items').send({
      code: 'TP-SO-UTF8', name: 'H\u1ed9p nh\u1ef1a th\u1ef1c ph\u1ea9m', itemType: 'finished', baseUnitId: unit.body.data.id,
    }).expect(201);
    const customerName = 'C\u00f4ng ty Th\u1ef1c ph\u1ea9m An Ph\u00fac';
    const customer = await admin.post('/api/partners').send({
      code: 'KH-UTF8-01', name: customerName, isCustomer: true, address: 'Qu\u1eadn B\u00ecnh Th\u1ea1nh, Th\u00e0nh ph\u1ed1 H\u1ed3 Ch\u00ed Minh',
    }).expect(201);
    const note = 'Giao h\u00e0ng theo l\u1ecbch \u0111\u00e3 th\u1ed1ng nh\u1ea5t.';
    const lineNote = 'Ki\u1ec3m tra s\u1ed1 l\u01b0\u1ee3ng v\u00e0 t\u00ecnh tr\u1ea1ng bao b\u00ec tr\u01b0\u1edbc khi b\u00e0n giao.';
    const order = await admin.post('/api/sales-orders').send({
      docDate: '2026-12-03', customerId: customer.body.data.id, note,
      lines: [{ itemId: item.body.data.id, unitId: unit.body.data.id, qty: 8, unitPrice: 65000, note: lineNote }],
    }).expect(201);

    const readBack = await admin.get(`/api/sales-orders/${order.body.data.id}`).expect(200);
    expect(readBack.body.data.note).toBe(note);
    expect(readBack.body.data.lines[0].note).toBe(lineNote);
    expect(readBack.body.data.customerName).toBe(customerName);
  });
});
