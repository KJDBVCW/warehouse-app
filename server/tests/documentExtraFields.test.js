import { afterAll, beforeAll, expect, it } from 'vitest';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { createApp } from '../src/app.js';
import { closeDb, openDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { runSeed } from '../src/db/seed.js';

let app, admin, db, warehouse, outsider;
const day = '2026-11-29';
const password = 'SamplePassword123';

async function login(username) {
  const agent = request.agent(app);
  await agent.post('/api/auth/login').send({ username, password }).expect(200);
  return agent;
}

beforeAll(async () => {
  db = openDb(':memory:');
  runMigrations(db);
  runSeed(db, { adminPassword: password });
  app = createApp();
  admin = await login('admin');
  warehouse = (await admin.post('/api/warehouses').send({ code: 'W', name: 'Kho mẫu', type: 'raw' }).expect(201)).body.data;
  await admin.post('/api/users').send({ username: 'outsider', fullName: 'Nhân viên ngoài kho', password }).expect(201);
  outsider = await login('outsider');
});

afterAll(closeDb);

it('lưu trường cùng phiếu, xuất đúng kiểu, duy trì lịch sử khi ngừng trường và lọc quyền đọc', async () => {
  const template = { label: 'Số xe', kind: 'text', hint: 'Nhập biển số theo phiếu giao hàng' };
  const define = '/api/document-fields/KK';
  await outsider.post(define).send(template).expect(403);
  const field = (await admin.post(define).send(template).expect(201)).body.data;
  const dup = await admin.post(define).send({ ...template, label: 'số xe' }).expect(409);
  expect(dup.body.error.code).toBe('EXTRA_FIELD_DUPLICATE');
  const date = (await admin.post(define).send({ label: 'Ngày đối chiếu', kind: 'date', hint: 'Chọn ngày đối chiếu' })
    .expect(201)).body.data;
  const payload = { docDate: day, warehouseId: warehouse.id, scopeType: 'warehouse', note: 'Phiếu mẫu' };

  await admin.post('/api/stocktakes').send({ ...payload, extraFields: { [date.id]: '2026-02-30' } }).expect(400);
  expect(db.prepare('SELECT count(*) FROM stocktakes').pluck().get()).toBe(0);

  const extras = { [field.id]: '29A-12345', [date.id]: day };
  const created = (await admin.post('/api/stocktakes').send({ ...payload, extraFields: extras }).expect(201)).body.data;
  const path = '/api/document-field-values/KK/query';
  const read = async (agent) => (await agent.post(path).send({ ids: [created.id] }).expect(200)).body.data;
  expect(await read(admin)).toEqual({ [created.id]: extras });
  expect(await read(outsider)).toEqual({});
  expect((await admin.get('/api/document-fields/NK').expect(200)).body.data).toEqual([]);

  const file = await admin.post('/api/documents/export-excel').send({ screenKey: 'KK', ids: [created.id] })
    .buffer(true).parse((response, done) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => done(null, Buffer.concat(chunks)));
    }).expect(200);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(file.body);
  const sheet = workbook.getWorksheet(1);
  expect(sheet.getRow(4).values).toContain('Số xe');
  expect(sheet.getRow(5).values).toContain('29A-12345');

  const changed = (await admin.put('/api/stocktakes/' + created.id)
    .send({ ...payload, version: created.version, extraFields: { [field.id]: null } }).expect(200)).body.data;
  expect(await read(admin)).toEqual({ [created.id]: { [date.id]: day } });
  await admin.put(define + '/' + date.id).send({ active: false }).expect(200);
  await admin.put('/api/stocktakes/' + created.id)
    .send({ ...payload, version: changed.version, extraFields: { [date.id]: '2026-11-30' } }).expect(400);
  expect(await read(admin)).toEqual({ [created.id]: { [date.id]: day } });
  expect(db.prepare("SELECT count(*) FROM audit_logs WHERE action = 'DOCUMENT_EXTRA_VALUES_UPDATE'").pluck().get()).toBe(2);
});
