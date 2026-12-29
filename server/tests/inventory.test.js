import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { openDb, closeDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { runSeed } from '../src/db/seed.js';
import { createApp } from '../src/app.js';
import { SERVER_ROOT, config } from '../src/config/index.js';
import { rebuildStockBalances } from '../src/core/posting/index.js';
import { documentsUploadDir, importsUploadDir, uploadRootDir } from '../src/modules/inventory/attachments.js';

let app;
let db;
let admin;
let staff; // WH_STAFF: lập phiếu ở K-NVL và K-DK
let staff2; // WH_STAFF khác ở K-NVL (kiểm tra B3: không phải người lập)
let keeper; // STOREKEEPER: duyệt cấp 1 ở K-NVL và K-DK
let accountant; // WH_ACCOUNTANT: duyệt cấp 2 + bỏ ghi sổ ở K-NVL và K-DK
let dualApprover; // giữ cả STOREKEEPER + WH_ACCOUNTANT để kiểm tra BR-D1 cùng người duyệt 2 cấp
let otherWhUser; // chỉ được phân quyền K-TP (không có K-NVL)
let adminWithApproveRoles; // ADMIN được gán thêm STOREKEEPER + WH_ACCOUNTANT (kiểm tra B2)

const ids = {};

const binaryParser = (res, cb) => {
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

async function loginAs(username, password) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ username, password });
  expect(res.status, `login ${username}`).toBe(200);
  return agent;
}

async function xlsx(headers, rows) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Dữ liệu');
  ws.addRow(headers);
  rows.forEach((r) => ws.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const roleId = (code) => db.prepare('SELECT id FROM roles WHERE code = ?').pluck().get(code);

/** Helper lập + gửi + duyệt 2 cấp nhanh cho 1 chứng từ. */
async function postDocFlow(creatorAgent, l1Agent, l2Agent, payload) {
  const c = await creatorAgent.post('/api/inventory-documents').send(payload);
  expect(c.status, JSON.stringify(c.body)).toBe(201);
  const s = await creatorAgent.post(`/api/inventory-documents/${c.body.data.id}/submit`).send({ version: c.body.data.version });
  expect(s.status, JSON.stringify(s.body)).toBe(200);
  const a1 = await l1Agent.post(`/api/inventory-documents/${c.body.data.id}/approve`).send({ version: s.body.data.version });
  expect(a1.status, JSON.stringify(a1.body)).toBe(200);
  const a2 = await l2Agent.post(`/api/inventory-documents/${c.body.data.id}/approve`).send({ version: a1.body.data.version });
  expect(a2.status, JSON.stringify(a2.body)).toBe(200);
  return a2.body.data;
}

beforeAll(async () => {
  db = openDb(':memory:');
  runMigrations(db);
  runSeed(db, { adminPassword: 'admin-pass' });
  app = createApp();
  admin = await loginAs('admin', 'admin-pass');

  // 1. Thiết lập quyền cho các vai trò
  await admin.put(`/api/roles/${roleId('WH_STAFF')}/permissions`).send({
    permissions: [
      { functionCode: 'INV_RECEIPT', action: 'view' },
      { functionCode: 'INV_RECEIPT', action: 'create' },
      { functionCode: 'INV_RECEIPT', action: 'update' },
      { functionCode: 'INV_RECEIPT', action: 'cancel' },
      { functionCode: 'INV_ISSUE', action: 'view' },
      { functionCode: 'INV_ISSUE', action: 'create' },
      { functionCode: 'INV_ISSUE', action: 'update' },
      { functionCode: 'INV_ISSUE', action: 'cancel' },
      { functionCode: 'STOCK_CARD', action: 'view' },
    ],
  });
  await admin.put(`/api/roles/${roleId('STOREKEEPER')}/permissions`).send({
    permissions: [
      { functionCode: 'INV_RECEIPT', action: 'view' },
      { functionCode: 'INV_RECEIPT', action: 'create' },
      { functionCode: 'INV_RECEIPT', action: 'update' },
      { functionCode: 'INV_RECEIPT', action: 'approve' },
      { functionCode: 'INV_ISSUE', action: 'view' },
      { functionCode: 'INV_ISSUE', action: 'create' },
      { functionCode: 'INV_ISSUE', action: 'approve' },
      { functionCode: 'OPENING_BALANCE', action: 'view' },
      { functionCode: 'OPENING_BALANCE', action: 'approve' },
      { functionCode: 'STOCK_CARD', action: 'view' },
    ],
  });
  await admin.put(`/api/roles/${roleId('WH_ACCOUNTANT')}/permissions`).send({
    permissions: [
      { functionCode: 'INV_RECEIPT', action: 'view' },
      { functionCode: 'INV_RECEIPT', action: 'approve' },
      { functionCode: 'INV_RECEIPT', action: 'unpost' },
      { functionCode: 'INV_ISSUE', action: 'view' },
      { functionCode: 'INV_ISSUE', action: 'approve' },
      { functionCode: 'INV_ISSUE', action: 'unpost' },
      { functionCode: 'OPENING_BALANCE', action: 'view' },
      { functionCode: 'OPENING_BALANCE', action: 'create' },
      { functionCode: 'OPENING_BALANCE', action: 'update' },
      { functionCode: 'OPENING_BALANCE', action: 'cancel' },
      { functionCode: 'OPENING_BALANCE', action: 'import' },
      { functionCode: 'OPENING_BALANCE', action: 'approve' },
      { functionCode: 'OPENING_BALANCE', action: 'unpost' },
      { functionCode: 'STOCK_CARD', action: 'view' },
    ],
  });
  await admin.put(`/api/roles/${roleId('BOD')}/permissions`).send({
    permissions: [
      { functionCode: 'OPENING_BALANCE', action: 'view' },
      { functionCode: 'OPENING_BALANCE', action: 'approve' },
    ],
  });

  // 2. Tạo danh mục kho, khu, ô, đơn vị, nhóm, vật tư, đối tác
  ids.wh1 = (await admin.post('/api/warehouses').send({ code: 'K-NVL', name: 'Kho NVL', type: 'raw' })).body.data.id;
  ids.wh2 = (await admin.post('/api/warehouses').send({ code: 'K-TP', name: 'Kho TP', type: 'finished' })).body.data.id;
  ids.whDk = (await admin.post('/api/warehouses').send({ code: 'K-DK', name: 'Kho thử đầu kỳ', type: 'raw' })).body.data.id;

  ids.kg = (await admin.post('/api/units').send({ code: 'KG', name: 'Kilogam' })).body.data.id;
  ids.bao = (await admin.post('/api/units').send({ code: 'BAO', name: 'Bao' })).body.data.id;
  ids.cai = (await admin.post('/api/units').send({ code: 'CAI', name: 'Cái' })).body.data.id;

  ids.grp = (await admin.post('/api/item-groups').send({ code: 'NHUA', name: 'Hạt nhựa' })).body.data.id;

  ids.zoneGroup = (
    await admin.post('/api/zones').send({ warehouseId: ids.wh1, code: 'G', name: 'Khu nhóm nhựa', type: 'storage', itemGroupIds: [ids.grp] })
  ).body.data.id;
  ids.zoneStorage = (
    await admin.post('/api/zones').send({ warehouseId: ids.wh1, code: 'S', name: 'Khu lưu trữ chung', type: 'storage' })
  ).body.data.id;
  ids.zoneWh2 = (await admin.post('/api/zones').send({ warehouseId: ids.wh2, code: 'A', name: 'Khu TP', type: 'storage' })).body.data.id;
  ids.zoneDk = (await admin.post('/api/zones').send({ warehouseId: ids.whDk, code: 'A', name: 'Khu DK', type: 'storage' })).body.data.id;

  ids.binPog = (
    await admin.post('/api/bins').send({ zoneId: ids.zoneStorage, code: 'B-POG', capacity: 500, capacityUnit: 'kg', allowMixedLots: true })
  ).body.data.id;
  ids.binSame = (
    await admin.post('/api/bins').send({ zoneId: ids.zoneStorage, code: 'B-SAME', capacity: 1000, capacityUnit: 'kg', allowMixedLots: true })
  ).body.data.id;
  ids.binGrp = (await admin.post('/api/bins').send({ zoneId: ids.zoneGroup, code: 'B-GRP', capacity: 2000, capacityUnit: 'kg' })).body.data.id;
  ids.binFree = (await admin.post('/api/bins').send({ zoneId: ids.zoneStorage, code: 'B-FREE' })).body.data.id;
  ids.binWh2 = (await admin.post('/api/bins').send({ zoneId: ids.zoneWh2, code: 'TP-01' })).body.data.id;
  ids.binDk = (await admin.post('/api/bins').send({ zoneId: ids.zoneDk, code: 'DK-01' })).body.data.id;

  ids.itemLot = (
    await admin.post('/api/items').send({
      code: 'PP-01',
      name: 'Hạt nhựa PP',
      itemType: 'raw',
      groupId: ids.grp,
      baseUnitId: ids.kg,
      lotTracked: true,
      plannedCost: 30000,
    })
  ).body.data.id;
  await admin.put(`/api/items/${ids.itemLot}/units`).send({ units: [{ unitId: ids.bao, ratio: 25 }] });
  await admin.put(`/api/items/${ids.itemLot}/bins`).send({ bins: [{ binId: ids.binPog, priority: 1 }] });

  ids.itemPlain = (
    await admin.post('/api/items').send({
      code: 'THUNG-01',
      name: 'Thùng carton',
      itemType: 'goods',
      baseUnitId: ids.cai,
      lotTracked: false,
      plannedCost: 15000,
    })
  ).body.data.id;

  ids.itemNoPlan = (
    await admin.post('/api/items').send({
      code: 'TP-NO-PLAN',
      name: 'Thành phẩm chưa có giá kế hoạch',
      itemType: 'finished',
      baseUnitId: ids.cai,
      lotTracked: false,
    })
  ).body.data.id;

  ids.ncc = (await admin.post('/api/partners').send({ code: 'NCC-1', name: 'Công ty Hạt Nhựa', isSupplier: true })).body.data.id;
  ids.kh = (await admin.post('/api/partners').send({ code: 'KH-1', name: 'Công ty Bao Bì', isCustomer: true })).body.data.id;

  const mkUser = async (username, fullName, roleCodes, whIds) => {
    const r = await admin.post('/api/users').send({ username, fullName, password: 'p1', roleCodes });
    expect(r.status).toBe(201);
    const uid = r.body.data.id;
    await admin.put(`/api/users/${uid}/warehouses`).send({ warehouseIds: whIds });
    return { id: uid, agent: await loginAs(username, 'p1') };
  };

  staff = (await mkUser('nv1', 'Nhân viên kho 1', ['WH_STAFF'], [ids.wh1, ids.whDk])).agent;
  staff2 = (await mkUser('nv2', 'Nhân viên kho 2', ['WH_STAFF'], [ids.wh1])).agent;
  const k = await mkUser('tk1', 'Thủ kho 1', ['STOREKEEPER'], [ids.wh1, ids.whDk]);
  keeper = k.agent;
  ids.keeperId = k.id;
  accountant = (await mkUser('kt1', 'Kế toán kho 1', ['WH_ACCOUNTANT'], [ids.wh1, ids.whDk])).agent;
  dualApprover = (await mkUser('dual', 'Kiêm nhiệm', ['STOREKEEPER', 'WH_ACCOUNTANT'], [ids.wh1])).agent;
  otherWhUser = (await mkUser('tk2', 'Thủ kho TP', ['STOREKEEPER', 'WH_STAFF'], [ids.wh2])).agent;
  ids.bodAgent = (await mkUser('bod1', 'Giám đốc', ['BOD'], [ids.wh1, ids.whDk])).agent;
  adminWithApproveRoles = (
    await mkUser('admin2', 'Admin kiêm duyệt', ['ADMIN', 'STOREKEEPER', 'WH_ACCOUNTANT'], [ids.wh1])
  ).agent;

  // GĐ5: Tạo sẵn đơn mua (DMH) và đơn bán (DBH) đã duyệt để các phiếu NK purchase / XK sales trong kịch bản GĐ3 tuân thủ BR-MB1
  ids.dmh1 = Number(
    db
      .prepare(
        `INSERT INTO purchase_orders (doc_no, doc_date, posting_date, supplier_id, status, subtotal, tax_total, grand_total, note, version, created_by)
         VALUES ('DMH2026-00001', '2026-05-01', '2026-05-01', ?, 'approved', 160000000, 0, 160000000, 'Đơn mua test GĐ3', 1, ?)`,
      )
      .run(ids.ncc, ids.keeperId).lastInsertRowid,
  );
  ids.dmh1Line1 = Number(
    db
      .prepare(
        `INSERT INTO purchase_order_lines (order_id, line_no, item_id, unit_id, qty_milli, ratio, base_qty_milli, unit_price, tax_rate, line_amount, tax_amount)
         VALUES (?, 1, ?, ?, 5000000, 1, 5000000, 32000, 0, 160000000, 0)`,
      )
      .run(ids.dmh1, ids.itemLot, ids.kg).lastInsertRowid,
  );

  ids.dbh1 = Number(
    db
      .prepare(
        `INSERT INTO sales_orders (doc_no, doc_date, posting_date, customer_id, status, subtotal, tax_total, grand_total, note, version, created_by)
         VALUES ('DBH2026-00001', '2026-05-01', '2026-05-01', ?, 'approved', 200000000, 0, 200000000, 'Đơn bán test GĐ3', 1, ?)`,
      )
      .run(ids.kh, ids.keeperId).lastInsertRowid,
  );
  ids.dbh1Line1 = Number(
    db
      .prepare(
        `INSERT INTO sales_order_lines (order_id, line_no, item_id, unit_id, qty_milli, ratio, base_qty_milli, unit_price, tax_rate, line_amount, tax_amount)
         VALUES (?, 1, ?, ?, 5000000, 1, 5000000, 40000, 0, 200000000, 0)`,
      )
      .run(ids.dbh1, ids.itemLot, ids.kg).lastInsertRowid,
  );
});

afterAll(() => {
  const dir = uploadRootDir();
  closeDb();
  // L1: Chỉ xóa thư mục tạm của tiến trình test, tuyệt đối không đụng server/data
  const realDataDir = path.resolve(SERVER_ROOT, 'data');
  if (!path.resolve(dir).startsWith(realDataDir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('phiếu nhập kho, duyệt 2 cấp, ghi sổ, quy đổi đơn vị và A3 / A3-a', () => {
  it('lập phiếu nhập tạo lô mới: chưa tạo lô lúc nháp (A3), duyệt 2 cấp tự tạo lô và ghi sổ, cảnh báo vượt sức chứa (BR-V2)', async () => {
    const create = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-05-10',
      reason: 'purchase',
      warehouseId: ids.wh1,
      partnerId: ids.ncc,
      sourceType: 'DMH',
      sourceId: ids.dmh1,
      contactPartnerId: ids.ncc,
      attachedDocCount: 2,
      externalDocNo: 'HD-00123',
      externalDocDate: '2026-05-09',
      note: 'Nhập lô PP đầu tiên',
      lines: [
        {
          itemId: ids.itemLot,
          unitId: ids.bao,
          qty: 25,
          newLot: { lotNo: 'LO-2026-A', mfgDate: '2026-05-01', expDate: '2027-05-01' },
          binId: ids.binPog,
          unitCost: 800000,
          sourceLineId: ids.dmh1Line1,
        },
      ],
    });
    expect(create.status).toBe(201);
    const doc = create.body.data;
    expect(doc.docNo).toBe('NK2026-00001');
    expect(doc.postingDate).toBe('2026-05-10');
    expect(doc.contactName).toBe('Công ty Hạt Nhựa');
    expect(doc.attachedDocCount).toBe(2);
    expect(doc.externalDocNo).toBe('HD-00123');
    expect(doc.externalDocDate).toBe('2026-05-09');
    expect(doc.status).toBe('draft');
    expect(doc.lines[0].baseQty).toBe(625);
    expect(doc.lines[0].amount).toBe(20000000);
    expect(doc.lines[0].lotId).toBeNull();
    expect(doc.lines[0].isPendingNewLot).toBe(true);
    expect(doc.warnings.some((w) => w.code === 'BR-V2_BIN_OVER_CAPACITY')).toBe(true);
    ids.nk1 = doc.id;

    // A3: Lô chưa được tạo trong bảng `lots` khi chứng từ mới ở trạng thái Nháp
    expect(db.prepare("SELECT COUNT(*) FROM lots WHERE lot_no = 'LO-2026-A'").pluck().get()).toBe(0);
    expect((await staff.get(`/api/stock/available?itemId=${ids.itemLot}&warehouseId=${ids.wh1}`)).body.data.totalQty).toBe(0);

    const sub = await staff.post(`/api/inventory-documents/${doc.id}/submit`).send({ version: doc.version });
    expect(sub.status).toBe(200);
    expect(sub.body.data.status).toBe('pending_l1');

    expect((await keeper.get('/api/approvals/pending')).body.data.map((x) => x.id)).toContain(doc.id);
    expect((await accountant.get('/api/approvals/pending')).body.data.map((x) => x.id)).not.toContain(doc.id);
    expect((await staff.get('/api/approvals/pending')).body.data.map((x) => x.id)).not.toContain(doc.id);
    expect((await adminWithApproveRoles.get('/api/approvals/pending')).body.data).toEqual([]);
    await keeper.get('/api/approvals/pending?scope=all').expect(403);
    const adminOverview = await admin.get('/api/approvals/pending?scope=all').expect(200);
    expect(adminOverview.body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: doc.id, docNo: doc.docNo, pendingLevel: 1 }),
    ]));

    const wrongRole = await accountant.post(`/api/inventory-documents/${doc.id}/approve`).send({ version: sub.body.data.version });
    expect(wrongRole.status).toBe(403);

    const l1 = await keeper.post(`/api/inventory-documents/${doc.id}/approve`).send({ version: sub.body.data.version, comment: 'Đủ hàng' });
    expect(l1.status).toBe(200);
    expect(l1.body.data.status).toBe('pending_l2');
    expect(db.prepare("SELECT COUNT(*) FROM lots WHERE lot_no = 'LO-2026-A'").pluck().get()).toBe(0);

    const l2 = await accountant.post(`/api/inventory-documents/${doc.id}/approve`).send({ version: l1.body.data.version, comment: 'Khớp giá' });
    expect(l2.status).toBe(200);
    expect(l2.body.data.status).toBe('posted');
    expect(l2.body.data.postingCount).toBe(1);
    expect(l2.body.data.approvalHistories).toHaveLength(3);
    expect(l2.body.data.lines[0].lotId).toBeTruthy();
    ids.lotA = l2.body.data.lines[0].lotId;
    expect(db.prepare("SELECT COUNT(*) FROM lots WHERE lot_no = 'LO-2026-A'").pluck().get()).toBe(1);

    const stock = (await staff.get(`/api/stock/available?itemId=${ids.itemLot}&warehouseId=${ids.wh1}`)).body.data;
    expect(stock.totalQty).toBe(625);
    expect(stock.byBinLot[0]).toMatchObject({ binId: ids.binPog, lotId: ids.lotA, qty: 625 });

    // GĐ6D đã gỡ bỏ hoàn toàn tuyến quét QR
    const scan1 = await staff.get('/api/scan/' + encodeURIComponent('DOC:NK2026-00001'));
    expect(scan1.status).toBe(404);
  });

  it('A3-a: trùng số lô với lô đã có nhưng khác NSX/HSD báo BR-L1_LOT_MISMATCH ngay khi lưu, khi gửi duyệt và khi ghi sổ', async () => {
    // 1) Chặn ngay lúc lưu (POST) vì LO-2026-A đã có HSD = 2027-05-01
    const onSave = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-05-11',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Nhập lô trùng số nhưng khác hạn dùng',
      lines: [
        {
          itemId: ids.itemLot,
          unitId: ids.kg,
          qty: 10,
          newLot: { lotNo: 'LO-2026-A', mfgDate: '2026-05-01', expDate: '2028-01-01' },
          binId: ids.binSame,
          unitCost: 30000,
        },
      ],
    });
    expect(onSave.status).toBe(422);
    expect(onSave.body.error.code).toBe('BR-L1_LOT_MISMATCH');

    // 2) Chặn lúc gửi duyệt (submit) nếu lô được tạo giữa chừng với HSD khác
    const draft1 = (
      await staff.post('/api/inventory-documents').send({
        docType: 'NK',
        docDate: '2026-05-11',
        reason: 'other',
        warehouseId: ids.wh1,
        note: 'Nháp tạo lô LO-RACE-1',
        lines: [
          {
            itemId: ids.itemLot,
            unitId: ids.kg,
            qty: 10,
            newLot: { lotNo: 'LO-RACE-1', mfgDate: '2026-05-01', expDate: '2027-06-01' },
            binId: ids.binSame,
            unitCost: 30000,
          },
        ],
      })
    ).body.data;
    // Lô LO-RACE-1 được tạo bởi phiếu khác với HSD khác
    db.prepare("INSERT INTO lots (item_id, lot_no, mfg_date, exp_date) VALUES (?, 'LO-RACE-1', '2026-05-01', '2027-12-01')").run(ids.itemLot);
    const onSubmit = await staff.post(`/api/inventory-documents/${draft1.id}/submit`).send({ version: draft1.version });
    expect(onSubmit.status).toBe(422);
    expect(onSubmit.body.error.code).toBe('BR-L1_LOT_MISMATCH');

    // 3) Chặn lúc ghi sổ (approve L2) nếu lô bị tạo giữa chừng sau khi submit
    const draft2 = (
      await staff.post('/api/inventory-documents').send({
        docType: 'NK',
        docDate: '2026-05-11',
        reason: 'other',
        warehouseId: ids.wh1,
        note: 'Nháp tạo lô LO-RACE-2',
        lines: [
          {
            itemId: ids.itemLot,
            unitId: ids.kg,
            qty: 10,
            newLot: { lotNo: 'LO-RACE-2', mfgDate: '2026-05-01', expDate: '2027-06-01' },
            binId: ids.binSame,
            unitCost: 30000,
          },
        ],
      })
    ).body.data;
    const s2 = (await staff.post(`/api/inventory-documents/${draft2.id}/submit`).send({ version: draft2.version })).body.data;
    const a1 = (await keeper.post(`/api/inventory-documents/${draft2.id}/approve`).send({ version: s2.version })).body.data;
    db.prepare("INSERT INTO lots (item_id, lot_no, mfg_date, exp_date) VALUES (?, 'LO-RACE-2', '2026-05-01', '2028-06-01')").run(ids.itemLot);
    const a2 = await accountant.post(`/api/inventory-documents/${draft2.id}/approve`).send({ version: a1.version });
    expect(a2.status).toBe(422);
    expect(a2.body.error.code).toBe('BR-L1_LOT_MISMATCH');
  });

  it('hiệu lực liên kết GĐ2: ô đang dùng hiện đúng, không khóa được ô có tồn (BR-V3), không đổi ĐVT chính khi đã phát sinh (BR12)', async () => {
    const bin = (await admin.get(`/api/bins/${ids.binPog}`)).body.data;
    expect(bin.occupancy).toBe('in_use');

    const lockBin = await admin.post(`/api/bins/${ids.binPog}/status`).send({ status: 'locked' });
    expect(lockBin.status).toBe(422);
    expect(lockBin.body.error.code).toBe('BR-V3_BIN_HAS_STOCK');

    const changeUnit = await admin.put(`/api/items/${ids.itemLot}`).send({
      code: 'PP-01',
      name: 'Hạt nhựa PP',
      itemType: 'raw',
      groupId: ids.grp,
      baseUnitId: ids.cai,
      lotTracked: true,
    });
    expect(changeUnit.status).toBe(422);
    expect(changeUnit.body.error.code).toBe('BR12_BASE_UNIT_LOCKED');
  });
});

describe('B8 (hai ngày, không sửa số chứng từ, trường thông tin, đính kèm) & B5-a', () => {
  it('B5-a: gửi sourceType hoặc sourceId bị từ chối 400 (không lách được bắt buộc diễn giải)', async () => {
    const r1 = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-05-11',
      reason: 'other',
      warehouseId: ids.wh1,
      sourceId: 999,
      note: '',
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 1, binId: ids.binFree, unitCost: 15000 }],
    });
    expect(r1.status).toBe(400);
    expect(r1.body.error.details.some((d) => d.field === 'sourceId')).toBe(true);

    const r2 = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-05-11',
      reason: 'other',
      warehouseId: ids.wh1,
      sourceType: 'PURCHASE_ORDER',
      note: 'Có diễn giải vẫn phải chặn sourceType ở GĐ3',
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 1, binId: ids.binFree, unitCost: 15000 }],
    });
    expect(r2.status).toBe(400);
    expect(r2.body.error.details.some((d) => d.field === 'sourceType')).toBe(true);
  });

  it('B8: ngày hạch toán >= ngày chứng từ; sổ kho/thẻ kho/khóa kỳ/giá tạm/BR03/HSD tính theo ngày hạch toán; số phiếu theo năm ngày chứng từ; không sửa số chứng từ', async () => {
    // 1) postingDate < docDate → BR-D8_POSTING_BEFORE_DOC_DATE
    const badDate = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-07-10',
      postingDate: '2026-07-05',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Ngày HT trước ngày CT',
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 1, binId: ids.binFree, unitCost: 15000 }],
    });
    expect(badDate.status).toBe(422);
    expect(badDate.body.error.code).toBe('BR-D8_POSTING_BEFORE_DOC_DATE');

    // 2) Không cho sửa tay docNo + docNo sinh theo năm của docDate (2026) dù postingDate ở năm 2027
    //    Và khóa kỳ 2026-12 vẫn cho lập vì postingDate = 2027-01-03 (kỳ 2027-01 đang mở)!
    db.prepare('INSERT OR IGNORE INTO periods (year, month, lock_status) VALUES (2026, 12, ?), (2027, 1, ?)').run('locked', 'open');
    db.prepare("UPDATE periods SET lock_status = 'locked' WHERE year = 2026 AND month = 12").run();

    const crossYear = await staff.post('/api/inventory-documents').send({
      docNo: 'TU-DAT-999', // phải bị bỏ qua
      docType: 'NK',
      docDate: '2026-12-30',
      postingDate: '2027-01-03',
      reason: 'other',
      warehouseId: ids.wh1,
      contactName: 'Nguyễn Văn Giao',
      note: 'Nhập cuối năm, hạch toán đầu năm sau',
      lines: [
        {
          itemId: ids.itemLot,
          unitId: ids.kg,
          qty: 20,
          newLot: { lotNo: 'LO-B8', expDate: '2027-01-10' },
          binId: ids.binFree,
          unitCost: 40000,
        },
      ],
    });
    expect(crossYear.status).toBe(201);
    expect(crossYear.body.data.docNo).toMatch(/^NK2026-/); // năm ngày chứng từ, không phải TU-DAT-999
    expect(crossYear.body.data.postingDate).toBe('2027-01-03');
    expect(crossYear.body.data.contactName).toBe('Nguyễn Văn Giao');

    // Sửa phiếu thử gửi docNo khác → docNo không đổi
    const updNo = await staff.put(`/api/inventory-documents/${crossYear.body.data.id}`).send({
      docNo: 'SUA-SO-999',
      docType: 'NK',
      docDate: '2026-12-30',
      postingDate: '2027-01-03',
      reason: 'other',
      warehouseId: ids.wh1,
      contactName: 'Nguyễn Văn Giao',
      note: 'Sửa diễn giải, giữ nguyên số phiếu',
      version: crossYear.body.data.version,
      lines: [
        {
          itemId: ids.itemLot,
          unitId: ids.kg,
          qty: 20,
          newLot: { lotNo: 'LO-B8', expDate: '2027-01-10' },
          binId: ids.binFree,
          unitCost: 40000,
        },
      ],
    });
    expect(updNo.status).toBe(200);
    expect(updNo.body.data.docNo).toBe(crossYear.body.data.docNo);

    // Khóa kỳ 2027-01 → chặn submit dù 2026-12 mở
    db.prepare("UPDATE periods SET lock_status = 'open' WHERE year = 2026 AND month = 12").run();
    db.prepare("UPDATE periods SET lock_status = 'locked' WHERE year = 2027 AND month = 1").run();
    const blockedPostPeriod = await staff
      .post(`/api/inventory-documents/${crossYear.body.data.id}/submit`)
      .send({ version: updNo.body.data.version });
    expect(blockedPostPeriod.status).toBe(422);
    expect(blockedPostPeriod.body.error.code).toBe('BR08_PERIOD_LOCKED');

    // Mở kỳ 2027-01 rồi duyệt 2 cấp
    db.prepare("UPDATE periods SET lock_status = 'open' WHERE year = 2027 AND month = 1").run();
    const s = (await staff.post(`/api/inventory-documents/${crossYear.body.data.id}/submit`).send({ version: updNo.body.data.version })).body.data;
    const a1 = (await keeper.post(`/api/inventory-documents/${crossYear.body.data.id}/approve`).send({ version: s.version })).body.data;
    const a2 = (await accountant.post(`/api/inventory-documents/${crossYear.body.data.id}/approve`).send({ version: a1.version })).body.data;
    expect(a2.status).toBe('posted');
    const lotB8Id = a2.lines[0].lotId;

    // Kiểm tra sổ kho dùng posting_date = 2027-01-03 và period_ym = 202701
    const ledgerRow = db.prepare('SELECT posting_date, period_ym FROM stock_ledger WHERE document_id = ?').get(a2.id);
    expect(ledgerRow).toEqual({ posting_date: '2027-01-03', period_ym: 202701 });

    // Thẻ kho tháng 01/2027 có dòng này (tháng 12/2026 không có)
    const cardDec = (
      await staff.get(`/api/reports/stock-card?itemId=${ids.itemLot}&warehouseId=${ids.wh1}&from=2026-12-01&to=2026-12-31&lotId=${lotB8Id}`)
    ).body.data;
    expect(cardDec.totalInQty).toBe(0);
    const cardJan = (
      await staff.get(`/api/reports/stock-card?itemId=${ids.itemLot}&warehouseId=${ids.wh1}&from=2027-01-01&to=2027-01-31&lotId=${lotB8Id}`)
    ).body.data;
    expect(cardJan.totalInQty).toBe(20);

    // BR03 lũy kế tính theo postingDate: docDate = 2027-01-01, postingDate = 2027-01-02 (trước 2027-01-03) → bị chặn nêu 2027-01-02
    const xkBefore = await staff.post('/api/inventory-documents').send({
      docType: 'XK',
      docDate: '2027-01-01',
      postingDate: '2027-01-02',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Xuất ngày HT trước ngày nhập',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 5, lotId: lotB8Id, binId: ids.binFree }],
    });
    expect(xkBefore.status).toBe(422);
    expect(xkBefore.body.error.code).toBe('BR03_NEGATIVE_STOCK');
    expect(xkBefore.body.error.message).toContain('2027-01-02');

    // BR-L2 HSD lô tính theo postingDate: lô LO-B8 có HSD 2027-01-10; xuất docDate = 2027-01-08 nhưng postingDate = 2027-01-12 → chặn BR-L2_LOT_EXPIRED!
    const xkExpiredByPostDate = await staff.post('/api/inventory-documents').send({
      docType: 'XK',
      docDate: '2027-01-08',
      postingDate: '2027-01-12',
      reason: 'sales',
      warehouseId: ids.wh1,
      partnerId: ids.kh,
      sourceType: 'DBH',
      sourceId: ids.dbh1,
      note: 'Xuất bán có ngày HT sau HSD lô',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 5, lotId: lotB8Id, binId: ids.binFree, sourceLineId: ids.dbh1Line1 }],
    });
    expect(xkExpiredByPostDate.status).toBe(422);
    expect(xkExpiredByPostDate.body.error.code).toBe('BR-L2_LOT_EXPIRED');

    // Xuất hợp lệ ngày HT 2027-01-05 (<= HSD 2027-01-10, >= ngày nhập 2027-01-03)
    const xkOk = await postDocFlow(staff, keeper, accountant, {
      docType: 'XK',
      docDate: '2027-01-04',
      postingDate: '2027-01-05',
      reason: 'sales',
      warehouseId: ids.wh1,
      partnerId: ids.kh,
      sourceType: 'DBH',
      sourceId: ids.dbh1,
      contactName: 'Trần Thị Nhận',
      note: 'Xuất bán đúng hạn theo ngày HT',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 5, lotId: lotB8Id, binId: ids.binFree, sourceLineId: ids.dbh1Line1 }],
    });
    expect(xkOk.status).toBe('posted');
    expect(xkOk.contactName).toBe('Trần Thị Nhận');
  });

  it('L1: khi chạy DB :memory:, thư mục upload nằm trong thư mục tạm os.tmpdir(), không nằm trong server/data', () => {
    const realDataDir = path.resolve(SERVER_ROOT, 'data');
    const tmpDir = path.resolve(os.tmpdir());
    for (const p of [config.uploadDir, uploadRootDir(), documentsUploadDir(), importsUploadDir()]) {
      const resolved = path.resolve(p);
      expect(resolved.startsWith(realDataDir), `${resolved} không được nằm trong server/data`).toBe(false);
      expect(resolved.startsWith(tmpDir), `${resolved} phải nằm trong os.tmpdir()`).toBe(true);
    }
  });

  it('B8 & L2–L4 đính kèm: chữ ký tệp (BR-F1), phân quyền theo trạng thái (L3), gỡ tệp giữ file trên đĩa và lưu lịch sử (L4)', async () => {
    const draft = (
      await staff.post('/api/inventory-documents').send({
        docType: 'NK',
        docDate: '2026-05-12',
        reason: 'other',
        warehouseId: ids.wh1,
        note: 'Kiểm thử đính kèm L2-L4',
        lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 2, binId: ids.binFree, unitCost: 15000 }],
      })
    ).body.data;

    // Chặn định dạng không cho phép (.txt)
    const badType = await staff
      .post(`/api/inventory-documents/${draft.id}/attachments`)
      .attach('file', Buffer.from('hello'), { filename: 'note.txt', contentType: 'text/plain' });
    expect(badType.status).toBe(400);

    // L2: Chặn tệp giả mạo đuôi/MIME (.pdf nhưng nội dung là MZ executable, .png/.jpg/.xlsx sai chữ ký)
    const fakePdf = await staff
      .post(`/api/inventory-documents/${draft.id}/attachments`)
      .attach('file', Buffer.from('MZ\x90\x00fake-exe'), { filename: 'malware.pdf', contentType: 'application/pdf' });
    expect(fakePdf.status).toBe(422);
    expect(fakePdf.body.error.code).toBe('BR-F1_FILE_CONTENT_MISMATCH');

    const fakePng = await staff
      .post(`/api/inventory-documents/${draft.id}/attachments`)
      .attach('file', Buffer.from('not-a-png'), { filename: 'fake.png', contentType: 'image/png' });
    expect(fakePng.status).toBe(422);
    expect(fakePng.body.error.code).toBe('BR-F1_FILE_CONTENT_MISMATCH');

    const fakeJpg = await staff
      .post(`/api/inventory-documents/${draft.id}/attachments`)
      .attach('file', Buffer.from('not-a-jpg'), { filename: 'fake.jpg', contentType: 'image/jpeg' });
    expect(fakeJpg.status).toBe(422);
    expect(fakeJpg.body.error.code).toBe('BR-F1_FILE_CONTENT_MISMATCH');

    const fakeXlsx = await staff
      .post(`/api/inventory-documents/${draft.id}/attachments`)
      .attach('file', Buffer.from('not-a-zip'), {
        filename: 'fake.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
    expect(fakeXlsx.status).toBe(422);
    expect(fakeXlsx.body.error.code).toBe('BR-F1_FILE_CONTENT_MISMATCH');

    // L3: Người KHÔNG phải người lập (thủ kho / nv2) không được thêm tệp vào phiếu nháp của nv1
    const pdfBuf = Buffer.from('%PDF-1.4\n%test\n');
    const keeperAddDraft = await keeper
      .post(`/api/inventory-documents/${draft.id}/attachments`)
      .attach('file', pdfBuf, { filename: 'thu-kho.pdf', contentType: 'application/pdf' });
    expect(keeperAddDraft.status).toBe(422);
    expect(keeperAddDraft.body.error.code).toBe('BR-D7_NOT_CREATOR');

    // Tải lên PDF hợp lệ + JPG hợp lệ + XLSX hợp lệ bởi chính người lập → thành công
    const up1 = await staff
      .post(`/api/inventory-documents/${draft.id}/attachments`)
      .attach('file', pdfBuf, { filename: 'chung-tu.pdf', contentType: 'application/pdf' });
    expect(up1.status).toBe(201);
    const att1Id = up1.body.data.id;

    const jpgBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const upJpg = await staff
      .post(`/api/inventory-documents/${draft.id}/attachments`)
      .attach('file', jpgBuf, { filename: 'anh.jpg', contentType: 'image/jpeg' });
    expect(upJpg.status).toBe(201);

    const zipBuf = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
    const upXlsx = await staff
      .post(`/api/inventory-documents/${draft.id}/attachments`)
      .attach('file', zipBuf, {
        filename: 'bang-ke.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
    expect(upXlsx.status).toBe(201);

    // Người có quyền kho tải về thành công; người khác kho bị chặn 403
    const dlOk = await keeper
      .get(`/api/inventory-documents/${draft.id}/attachments/${att1Id}/download`)
      .buffer()
      .parse(binaryParser);
    expect(dlOk.status).toBe(200);
    expect(dlOk.body.toString()).toBe(pdfBuf.toString());
    expect((await otherWhUser.get(`/api/inventory-documents/${draft.id}/attachments/${att1Id}/download`)).status).toBe(403);

    // L4: Gỡ tệp trên phiếu Nháp không có lý do → BR-D2_REASON_REQUIRED
    const delNoReason = await staff.delete(`/api/inventory-documents/${draft.id}/attachments/${att1Id}`).send({});
    expect(delNoReason.status).toBe(422);
    expect(delNoReason.body.error.code).toBe('BR-D2_REASON_REQUIRED');

    // L3: Người khác không được gỡ tệp trên phiếu Nháp
    const delOther = await staff2
      .delete(`/api/inventory-documents/${draft.id}/attachments/${att1Id}`)
      .send({ reason: 'Gỡ hộ' });
    expect(delOther.status).toBe(422);
    expect(delOther.body.error.code).toBe('BR-D7_NOT_CREATOR');

    // L4: Gỡ tệp có lý do → ẩn khỏi danh sách thường, NHƯNG tệp vẫn còn trên đĩa, hiện trong Lịch sử chứng từ và vẫn tải được
    const storedFile = db.prepare('SELECT stored_file FROM document_attachments WHERE id = ?').pluck().get(att1Id);
    const diskPath = path.join(documentsUploadDir(), storedFile);
    const delDraft = await staff
      .delete(`/api/inventory-documents/${draft.id}/attachments/${att1Id}`)
      .send({ reason: 'Tải nhầm bản nháp cũ' });
    expect(delDraft.status).toBe(200);
    expect(fs.existsSync(diskPath)).toBe(true);

    const activeAtts = (await staff.get(`/api/inventory-documents/${draft.id}/attachments`)).body.data;
    expect(activeAtts.some((a) => a.id === att1Id)).toBe(false);

    const hist = (await keeper.get(`/api/inventory-documents/${draft.id}/history`)).body.data;
    expect(hist.removedAttachments).toHaveLength(1);
    expect(hist.removedAttachments[0]).toMatchObject({ id: att1Id, removeReason: 'Tải nhầm bản nháp cũ' });

    // Người có quyền xem phiếu vẫn tải lại được tệp đã gỡ để đối chiếu
    const dlRemoved = await keeper
      .get(`/api/inventory-documents/${draft.id}/attachments/${att1Id}/download`)
      .buffer()
      .parse(binaryParser);
    expect(dlRemoved.status).toBe(200);
    expect(dlRemoved.body.toString()).toBe(pdfBuf.toString());

    // Tải lên 1 ảnh PNG rồi gửi duyệt → kiểm tra L3 trên phiếu chờ duyệt → ghi sổ
    const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const up2 = await staff
      .post(`/api/inventory-documents/${draft.id}/attachments`)
      .attach('file', pngBuf, { filename: 'bien-ban.png', contentType: 'image/png' });
    expect(up2.status).toBe(201);
    const att2Id = up2.body.data.id;

    const s = (await staff.post(`/api/inventory-documents/${draft.id}/submit`).send({ version: draft.version })).body.data;
    // L3: Phiếu đang chờ duyệt → người không phải người lập vẫn không được thêm tệp
    const keeperAddPending = await keeper
      .post(`/api/inventory-documents/${draft.id}/attachments`)
      .attach('file', pdfBuf, { filename: 'them-luc-cho.pdf', contentType: 'application/pdf' });
    expect(keeperAddPending.status).toBe(422);
    expect(keeperAddPending.body.error.code).toBe('BR-D7_NOT_CREATOR');

    const a1 = (await keeper.post(`/api/inventory-documents/${draft.id}/approve`).send({ version: s.version })).body.data;
    await accountant.post(`/api/inventory-documents/${draft.id}/approve`).send({ version: a1.version });

    // L3: Phiếu đã ghi sổ: người có quyền update (staff) hoặc approve (accountant) cùng kho ĐƯỢC thêm; người chỉ có view (BOD không có INV_RECEIPT:update/approve) bị chặn 403
    const upByAcc = await accountant
      .post(`/api/inventory-documents/${draft.id}/attachments`)
      .attach('file', pdfBuf, { filename: 'bo-sung-kt.pdf', contentType: 'application/pdf' });
    expect(upByAcc.status).toBe(201);

    const upByOtherWh = await otherWhUser
      .post(`/api/inventory-documents/${draft.id}/attachments`)
      .attach('file', pdfBuf, { filename: 'khac-kho.pdf', contentType: 'application/pdf' });
    expect(upByOtherWh.status).toBe(403);

    // Phiếu đã ghi sổ: KHÔNG ĐƯỢC gỡ/xóa đính kèm
    const delPosted = await staff
      .delete(`/api/inventory-documents/${draft.id}/attachments/${att2Id}`)
      .send({ reason: 'Thử xóa sau ghi sổ' });
    expect(delPosted.status).toBe(422);
    expect(delPosted.body.error.code).toBe('BR07_POSTED_ATTACHMENT_IMMUTABLE');
  });
});

describe('quy tắc B1 (đơn giá), B5 (diễn giải), A2 (bắt buộc version)', () => {
  it('B5: không có chứng từ gốc mà bỏ trống diễn giải → lỗi 400 tại trường note', async () => {
    const r = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-05-11',
      reason: 'other',
      warehouseId: ids.wh1,
      note: '   ',
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 1, binId: ids.binFree, unitCost: 15000 }],
    });
    expect(r.status).toBe(400);
    expect(r.body.error.details.some((d) => d.field === 'note')).toBe(true);
  });

  it('B1: lý do nhập bắt buộc đơn giá > 0 (BR-C1); TP/phế liệu lấy giá kế hoạch và chặn nếu thiếu (BR-C2)', async () => {
    // GĐ4 (G5): lý do sản xuất yêu cầu gắn LSX đã duyệt
    const bomPlain = Number(
      db.prepare("INSERT INTO boms (item_id, bom_type, base_qty_milli, is_active, created_by) VALUES (?, 'production', 1000, 1, 1)").run(ids.itemPlain).lastInsertRowid,
    );
    const bomNoPlan = Number(
      db.prepare("INSERT INTO boms (item_id, bom_type, base_qty_milli, is_active, created_by) VALUES (?, 'production', 1000, 1, 1)").run(ids.itemNoPlan).lastInsertRowid,
    );
    const lsxPlain = Number(
      db.prepare(
        "INSERT INTO production_orders (doc_no, doc_date, posting_date, item_id, bom_id, planned_qty_milli, material_warehouse_id, finished_warehouse_id, status, note, created_by) VALUES ('LSX2026-B101', '2026-05-10', '2026-05-10', ?, ?, 10000, ?, ?, 'approved', 'Test B1', 1)",
      ).run(ids.itemPlain, bomPlain, ids.wh1, ids.wh1).lastInsertRowid,
    );
    const lsxNoPlan = Number(
      db.prepare(
        "INSERT INTO production_orders (doc_no, doc_date, posting_date, item_id, bom_id, planned_qty_milli, material_warehouse_id, finished_warehouse_id, status, note, created_by) VALUES ('LSX2026-B102', '2026-05-10', '2026-05-10', ?, ?, 10000, ?, ?, 'approved', 'Test B1 no plan', 1)",
      ).run(ids.itemNoPlan, bomNoPlan, ids.wh1, ids.wh1).lastInsertRowid,
    );
    ids.lsxB1 = lsxPlain;

    const zeroOther = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-05-11',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Nhập khác không giá',
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 5, binId: ids.binFree, unitCost: 0 }],
    });
    expect(zeroOther.status).toBe(422);
    expect(zeroOther.body.error.code).toBe('BR-C1_UNIT_COST_REQUIRED');

    const autoPlan = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-05-11',
      reason: 'production_finished',
      warehouseId: ids.wh1,
      sourceType: 'LSX',
      sourceId: lsxPlain,
      note: 'Nhập TP lấy giá kế hoạch',
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 2, binId: ids.binFree }],
    });
    expect(autoPlan.status).toBe(201);
    expect(autoPlan.body.data.lines[0].unitCost).toBe(15000);
    expect(autoPlan.body.data.lines[0].amount).toBe(30000);

    const noPlan = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-05-11',
      reason: 'production_finished',
      warehouseId: ids.wh1,
      sourceType: 'LSX',
      sourceId: lsxNoPlan,
      note: 'Nhập TP thiếu giá kế hoạch',
      lines: [{ itemId: ids.itemNoPlan, unitId: ids.cai, qty: 2, binId: ids.binFree }],
    });
    expect(noPlan.status).toBe(422);
    expect(noPlan.body.error.code).toBe('BR-C2_PLANNED_COST_MISSING');
  });

  it('A2: thiếu version trên submit/approve/reject/cancel/unpost trả 400; sai version trả 409', async () => {
    const c = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-05-11',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Kiểm tra version bắt buộc',
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 2, binId: ids.binFree, unitCost: 15000 }],
    });
    const doc = c.body.data;

    expect((await staff.post(`/api/inventory-documents/${doc.id}/submit`).send({})).status).toBe(400);
    expect((await staff.post(`/api/inventory-documents/${doc.id}/cancel`).send({ comment: 'Lý do' })).status).toBe(400);
    const badVer = await staff.post(`/api/inventory-documents/${doc.id}/submit`).send({ version: 999 });
    expect(badVer.status).toBe(409);
    expect(badVer.body.error.code).toBe('VERSION_CONFLICT');

    const sub = await staff.post(`/api/inventory-documents/${doc.id}/submit`).send({ version: doc.version });
    expect((await keeper.post(`/api/inventory-documents/${doc.id}/approve`).send({})).status).toBe(400);
    expect((await keeper.post(`/api/inventory-documents/${doc.id}/reject`).send({ comment: 'Lý do' })).status).toBe(400);

    const a1 = await keeper.post(`/api/inventory-documents/${doc.id}/approve`).send({ version: sub.body.data.version });
    const a2 = await accountant.post(`/api/inventory-documents/${doc.id}/approve`).send({ version: a1.body.data.version });
    expect(a2.body.data.status).toBe('posted');
    expect((await accountant.post(`/api/inventory-documents/${doc.id}/unpost`).send({ comment: 'Lý do' })).status).toBe(400);
  });
});

describe('truy vết sai sót (TV1–TV8)', () => {
  it('TV1, TV2, TV3, TV4, TV7: audit trong transaction kèm đủ dòng trước/sau, bắt buộc lý do hủy/bỏ ghi sổ, lưu trữ sổ kho cũ, lần ghi sổ & ảnh chụp, lịch sử chứng từ', async () => {
    // 1) TV2: Hủy phiếu không lý do → BR-D2_REASON_REQUIRED
    const dCancel = (
      await staff.post('/api/inventory-documents').send({
        docType: 'NK',
        docDate: '2026-05-12',
        reason: 'other',
        warehouseId: ids.wh1,
        note: 'Phiếu thử hủy bắt buộc lý do',
        lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 3, binId: ids.binFree, unitCost: 15000 }],
      })
    ).body.data;
    const noReasonCancel = await staff
      .post(`/api/inventory-documents/${dCancel.id}/cancel`)
      .send({ version: dCancel.version, comment: '   ' });
    expect(noReasonCancel.status).toBe(422);
    expect(noReasonCancel.body.error.code).toBe('BR-D2_REASON_REQUIRED');

    const okCancel = await staff
      .post(`/api/inventory-documents/${dCancel.id}/cancel`)
      .send({ version: dCancel.version, comment: 'Nhập trùng phiếu' });
    expect(okCancel.status).toBe(200);
    expect(okCancel.body.data.approvalHistories.at(-1)).toMatchObject({ action: 'cancel', comment: 'Nhập trùng phiếu' });

    // 2) Tạo phiếu NK, sửa phiếu (kiểm tra TV1 before/after đủ dòng), ghi sổ lần 1 → thử bỏ ghi sổ không lý do (TV2) → bỏ ghi sổ có lý do (TV3) → sửa & ghi sổ lần 2 (TV4)
    const d = (
      await staff.post('/api/inventory-documents').send({
        docType: 'NK',
        docDate: '2026-05-12',
        reason: 'other',
        warehouseId: ids.wh1,
        note: 'Phiếu kiểm thử TV1..TV4',
        lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 10, binId: ids.binFree, unitCost: 15000 }],
      })
    ).body.data;

    const u1 = (
      await staff.put(`/api/inventory-documents/${d.id}`).send({
        docType: 'NK',
        docDate: '2026-05-12',
        reason: 'other',
        warehouseId: ids.wh1,
        note: 'Phiếu kiểm thử TV1..TV4 - sửa SL thành 12',
        version: d.version,
        lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 12, binId: ids.binFree, unitCost: 15000 }],
      })
    ).body.data;

    // TV1: Audit log của DOC_CREATE và DOC_UPDATE đều có đủ đầu phiếu + lines
    const updateAudit = db
      .prepare("SELECT before_json, after_json FROM audit_logs WHERE entity = 'inventory_documents' AND entity_id = ? AND action = 'DOC_UPDATE' ORDER BY id DESC LIMIT 1")
      .get(d.id);
    expect(JSON.parse(updateAudit.before_json).lines[0].qty).toBe(10);
    expect(JSON.parse(updateAudit.after_json).lines[0].qty).toBe(12);

    // Ghi sổ lần 1 (SL = 12)
    const s1 = (await staff.post(`/api/inventory-documents/${d.id}/submit`).send({ version: u1.version })).body.data;
    const a1 = (await keeper.post(`/api/inventory-documents/${d.id}/approve`).send({ version: s1.version })).body.data;
    const p1 = (await accountant.post(`/api/inventory-documents/${d.id}/approve`).send({ version: a1.version })).body.data;
    expect(p1.postingCount).toBe(1);

    // TV2: Bỏ ghi sổ không lý do → BR-D2_REASON_REQUIRED
    const badUnpost = await accountant.post(`/api/inventory-documents/${d.id}/unpost`).send({ version: p1.version, comment: '' });
    expect(badUnpost.status).toBe(422);
    expect(badUnpost.body.error.code).toBe('BR-D2_REASON_REQUIRED');

    // TV3: Bỏ ghi sổ có lý do → lưu bản cũ dòng sổ kho sang stock_ledger_archives
    const unp = (
      await accountant
        .post(`/api/inventory-documents/${d.id}/unpost`)
        .send({ version: p1.version, comment: 'Sai đơn giá cần nhập lại' })
    ).body.data;
    expect(unp.status).toBe('draft');
    const archives = db.prepare('SELECT * FROM stock_ledger_archives WHERE document_id = ?').all(d.id);
    expect(archives).toHaveLength(1);
    expect(archives[0]).toMatchObject({ posting_seq: 1, unpost_reason: 'Sai đơn giá cần nhập lại', qty_in_milli: 12000 });

    // Sửa đơn giá thành 18,000 và ghi sổ lần 2 (TV4)
    const u2 = (
      await staff.put(`/api/inventory-documents/${d.id}`).send({
        docType: 'NK',
        docDate: '2026-05-12',
        reason: 'other',
        warehouseId: ids.wh1,
        note: 'Sửa lại đơn giá đúng 18,000',
        version: unp.version,
        lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 12, binId: ids.binFree, unitCost: 18000 }],
      })
    ).body.data;
    const s2 = (await staff.post(`/api/inventory-documents/${d.id}/submit`).send({ version: u2.version })).body.data;
    const a21 = (await keeper.post(`/api/inventory-documents/${d.id}/approve`).send({ version: s2.version })).body.data;
    const p2 = (await accountant.post(`/api/inventory-documents/${d.id}/approve`).send({ version: a21.version })).body.data;
    expect(p2.postingCount).toBe(2);

    // TV7: API Lịch sử chứng từ trả về đủ timeline, 2 ảnh chụp ghi sổ (15,000 vs 18,000) và 1 dòng sổ kho đã gỡ
    const hist = (await staff.get(`/api/inventory-documents/${d.id}/history`)).body.data;
    expect(hist.timeline.length).toBeGreaterThanOrEqual(8);
    expect(hist.postingSnapshots).toHaveLength(2);
    expect(hist.postingSnapshots[0].snapshot.lines[0].unitCost).toBe(15000);
    expect(hist.postingSnapshots[1].snapshot.lines[0].unitCost).toBe(18000);
    expect(hist.archivedLedgers).toHaveLength(1);
    expect(hist.archivedLedgers[0]).toMatchObject({ postingSeq: 1, unpostReason: 'Sai đơn giá cần nhập lại', qtyIn: 12 });
  });

  it('TV5: chứng từ điều chỉnh chỉ liên kết tới phiếu đã ghi sổ cùng kho; phiếu gốc hiển thị danh sách phiếu điều chỉnh', async () => {
    // Tạo 1 phiếu Nháp → thử điều chỉnh cho phiếu Nháp bị chặn
    const draft = (
      await staff.post('/api/inventory-documents').send({
        docType: 'NK',
        docDate: '2026-05-12',
        reason: 'other',
        warehouseId: ids.wh1,
        note: 'Phiếu nháp chưa ghi sổ',
        lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 1, binId: ids.binFree, unitCost: 15000 }],
      })
    ).body.data;
    const badAdjDraft = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-05-13',
      reason: 'other',
      warehouseId: ids.wh1,
      adjustedDocumentId: draft.id,
      note: 'Thử điều chỉnh phiếu nháp',
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 1, binId: ids.binFree, unitCost: 15000 }],
    });
    expect(badAdjDraft.status).toBe(422);
    expect(badAdjDraft.body.error.code).toBe('INVALID_ADJUSTED_DOC');

    // Điều chỉnh cho phiếu NK1 đã ghi sổ cùng kho K-NVL → thành công
    const adj = (
      await staff.post('/api/inventory-documents').send({
        docType: 'NK',
        docDate: '2026-05-13',
        reason: 'other',
        warehouseId: ids.wh1,
        adjustedDocumentId: ids.nk1,
        note: 'Điều chỉnh bổ sung thiếu số lượng của NK2026-00001',
        lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 2, binId: ids.binFree, unitCost: 15000 }],
      })
    ).body.data;
    expect(adj.adjustedDocument).toMatchObject({ id: ids.nk1, docNo: 'NK2026-00001' });

    const orig = (await staff.get(`/api/inventory-documents/${ids.nk1}`)).body.data;
    expect(orig.adjustmentDocuments.some((x) => x.id === adj.id)).toBe(true);
  });

  it('TV8: không có API sửa hay xóa nhật ký, lịch sử chứng từ, lịch sử duyệt hay bảng lưu trữ sổ kho', async () => {
    expect((await admin.delete('/api/audit-logs/1')).status).toBe(404);
    expect((await admin.put('/api/audit-logs/1').send({})).status).toBe(404);
    expect((await admin.delete(`/api/inventory-documents/${ids.nk1}/history`)).status).toBe(404);
    expect((await admin.put(`/api/inventory-documents/${ids.nk1}/history`).send({})).status).toBe(404);
    expect((await admin.delete('/api/stock-ledger-archives/1')).status).toBe(404);
    expect((await admin.delete('/api/approval-histories/1')).status).toBe(404);
  });
});

describe('quy tắc duyệt (BR-D1..BR-D7), B2 (ADMIN không duyệt), B3 (chỉ người lập sửa), quyền kho (BR17)', () => {
  it('B2: tài khoản ADMIN (kể cả được gán thêm vai trò duyệt) không được duyệt bất kỳ cấp nào (BR-D6_ADMIN_CANNOT_APPROVE)', async () => {
    const c = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-05-11',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Kiểm tra chặn ADMIN duyệt',
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 1, binId: ids.binFree, unitCost: 15000 }],
    });
    const sub = await staff.post(`/api/inventory-documents/${c.body.data.id}/submit`).send({ version: c.body.data.version });

    expect((await adminWithApproveRoles.get(`/api/inventory-documents/${c.body.data.id}`)).status).toBe(200);
    const app1 = await adminWithApproveRoles
      .post(`/api/inventory-documents/${c.body.data.id}/approve`)
      .send({ version: sub.body.data.version });
    expect(app1.status).toBe(422);
    expect(app1.body.error.code).toBe('BR-D6_ADMIN_CANNOT_APPROVE');

    const l1 = await keeper.post(`/api/inventory-documents/${c.body.data.id}/approve`).send({ version: sub.body.data.version });
    const app2 = await adminWithApproveRoles
      .post(`/api/inventory-documents/${c.body.data.id}/approve`)
      .send({ version: l1.body.data.version });
    expect(app2.status).toBe(422);
    expect(app2.body.error.code).toBe('BR-D6_ADMIN_CANNOT_APPROVE');
  });

  it('B3: chỉ người lập được sửa/gửi duyệt/hủy (BR-D7_NOT_CREATOR); ai từng sửa phiếu không được duyệt (BR-D1)', async () => {
    const c = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-05-11',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Phiếu do nv1 lập',
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 3, binId: ids.binFree, unitCost: 15000 }],
    });
    const doc = c.body.data;

    const editOther = await staff2.put(`/api/inventory-documents/${doc.id}`).send({
      docType: 'NK',
      docDate: '2026-05-11',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'nv2 sửa hộ',
      version: doc.version,
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 4, binId: ids.binFree, unitCost: 15000 }],
    });
    expect(editOther.status).toBe(422);
    expect(editOther.body.error.code).toBe('BR-D7_NOT_CREATOR');

    const subOther = await staff2.post(`/api/inventory-documents/${doc.id}/submit`).send({ version: doc.version });
    expect(subOther.status).toBe(422);
    expect(subOther.body.error.code).toBe('BR-D7_NOT_CREATOR');

    const cancelOther = await staff2.post(`/api/inventory-documents/${doc.id}/cancel`).send({ version: doc.version, comment: 'Hủy hộ' });
    expect(cancelOther.status).toBe(422);
    expect(cancelOther.body.error.code).toBe('BR-D7_NOT_CREATOR');

    const sub = await staff.post(`/api/inventory-documents/${doc.id}/submit`).send({ version: doc.version });
    db.prepare("INSERT OR IGNORE INTO document_editors (doc_type, doc_id, user_id) VALUES ('INV_RECEIPT', ?, ?)").run(
      doc.id,
      ids.keeperId,
    );
    const appByEditor = await keeper.post(`/api/inventory-documents/${doc.id}/approve`).send({ version: sub.body.data.version });
    expect(appByEditor.status).toBe(422);
    expect(appByEditor.body.error.code).toBe('BR-D1_SELF_APPROVAL');
    expect((await keeper.get('/api/approvals/pending')).body.data.map((x) => x.id)).not.toContain(doc.id);
  });

  it('BR-D1: người lập không tự duyệt; một người không duyệt cả 2 cấp; BR-D2: từ chối bắt buộc lý do về Nháp', async () => {
    const c = await keeper.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-05-11',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Thủ kho lập nhập thùng',
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 10, binId: ids.binFree, unitCost: 15000 }],
    });
    const doc = c.body.data;
    const sub = await keeper.post(`/api/inventory-documents/${doc.id}/submit`).send({ version: doc.version });
    const selfApp = await keeper.post(`/api/inventory-documents/${doc.id}/approve`).send({ version: sub.body.data.version });
    expect(selfApp.status).toBe(422);
    expect(selfApp.body.error.code).toBe('BR-D1_SELF_APPROVAL');

    const badRej = await dualApprover.post(`/api/inventory-documents/${doc.id}/reject`).send({ version: sub.body.data.version, comment: '   ' });
    expect(badRej.status).toBe(422);
    expect(badRej.body.error.code).toBe('BR-D2_REASON_REQUIRED');

    const rej = await dualApprover
      .post(`/api/inventory-documents/${doc.id}/reject`)
      .send({ version: sub.body.data.version, comment: 'Sai số lượng' });
    expect(rej.status).toBe(200);
    expect(rej.body.data.status).toBe('draft');

    const sub2 = await keeper.post(`/api/inventory-documents/${doc.id}/submit`).send({ version: rej.body.data.version });
    const l1 = await dualApprover.post(`/api/inventory-documents/${doc.id}/approve`).send({ version: sub2.body.data.version });
    expect(l1.body.data.status).toBe('pending_l2');
    const samePersonL2 = await dualApprover.post(`/api/inventory-documents/${doc.id}/approve`).send({ version: l1.body.data.version });
    expect(samePersonL2.status).toBe(422);
    expect(samePersonL2.body.error.code).toBe('BR-D1_SAME_APPROVER');

    const l2 = await accountant.post(`/api/inventory-documents/${doc.id}/approve`).send({ version: l1.body.data.version });
    expect(l2.body.data.status).toBe('posted');
  });

  it('BR-D3: sửa phiếu đang chờ duyệt → về Nháp, mất lượt duyệt; version lệch trả 409', async () => {
    const c = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-05-12',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Phiếu thử sửa khi chờ duyệt',
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 5, binId: ids.binFree, unitCost: 10000 }],
    });
    const doc = c.body.data;
    const sub = await staff.post(`/api/inventory-documents/${doc.id}/submit`).send({ version: doc.version });
    const l1 = await keeper.post(`/api/inventory-documents/${doc.id}/approve`).send({ version: sub.body.data.version });
    expect(l1.body.data.status).toBe('pending_l2');

    const stale = await staff.put(`/api/inventory-documents/${doc.id}`).send({
      docType: 'NK',
      docDate: '2026-05-12',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Sửa version cũ',
      version: doc.version,
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 6, binId: ids.binFree, unitCost: 10000 }],
    });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');

    const upd = await staff.put(`/api/inventory-documents/${doc.id}`).send({
      docType: 'NK',
      docDate: '2026-05-12',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Sửa tăng lên 6',
      version: l1.body.data.version,
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 6, binId: ids.binFree, unitCost: 10000 }],
    });
    expect(upd.status).toBe(200);
    expect(upd.body.data.status).toBe('draft');

    const cancel = await staff
      .post(`/api/inventory-documents/${doc.id}/cancel`)
      .send({ version: upd.body.data.version, comment: 'Không còn nhu cầu nhập' });
    expect(cancel.status).toBe(200);
    expect(cancel.body.data.status).toBe('cancelled');
  });

  it('BR17 & BR-D5: người không được phân kho không lập, xem hay duyệt được phiếu của kho đó', async () => {
    const createDenied = await otherWhUser.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-05-12',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Nhập ngoài kho',
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 1, binId: ids.binFree, unitCost: 10000 }],
    });
    expect(createDenied.status).toBe(403);

    const viewDenied = await otherWhUser.get(`/api/inventory-documents/${ids.nk1}`);
    expect(viewDenied.status).toBe(403);

    const c = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-05-12',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Thử quyền duyệt theo kho',
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 1, binId: ids.binFree, unitCost: 10000 }],
    });
    const sub = await staff.post(`/api/inventory-documents/${c.body.data.id}/submit`).send({ version: c.body.data.version });
    const appDenied = await otherWhUser.post(`/api/inventory-documents/${c.body.data.id}/approve`).send({ version: sub.body.data.version });
    expect(appDenied.status).toBe(403);
    expect((await otherWhUser.get('/api/approvals/pending')).body.data.map((x) => x.id)).not.toContain(c.body.data.id);
  });
});

describe('phiếu xuất kho, A1 (lùi ngày), B7 (chặn lưu/gửi vượt tồn), B4 (lô cách ly/khóa/hết hạn), thẻ kho và bỏ ghi sổ', () => {
  it('xuất kho qua 2 cấp → tồn giảm, có giá tạm tính, thẻ kho đúng tồn đầu/nhập/xuất/cuối', async () => {
    const posted = await postDocFlow(staff, keeper, accountant, {
      docType: 'XK',
      docDate: '2026-05-15',
      reason: 'sales',
      warehouseId: ids.wh1,
      partnerId: ids.kh,
      sourceType: 'DBH',
      sourceId: ids.dbh1,
      note: 'Xuất bán lần 1',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 200, lotId: ids.lotA, binId: ids.binPog, sourceLineId: ids.dbh1Line1 }],
    });
    expect(posted.docNo).toBe('XK2026-00001');
    expect(posted.status).toBe('posted');
    expect(posted.lines[0].unitCost).toBe(32000);
    expect(posted.lines[0].amount).toBe(6400000);
    ids.xk1 = posted.id;

    expect(
      (await staff.get(`/api/stock/available?itemId=${ids.itemLot}&warehouseId=${ids.wh1}&lotId=${ids.lotA}`)).body.data.totalQty,
    ).toBe(425);

    const card1 = (
      await staff.get(`/api/reports/stock-card?itemId=${ids.itemLot}&warehouseId=${ids.wh1}&from=2026-05-01&to=2026-05-31&lotId=${ids.lotA}`)
    ).body.data;
    expect(card1).toMatchObject({ openingQty: 0, totalInQty: 625, totalOutQty: 200, closingQty: 425 });
    expect(card1.rows).toHaveLength(2);
    expect(card1.rows[1].balanceQty).toBe(425);

    const card2 = (
      await staff.get(`/api/reports/stock-card?itemId=${ids.itemLot}&warehouseId=${ids.wh1}&from=2026-05-12&to=2026-05-31&lotId=${ids.lotA}`)
    ).body.data;
    expect(card2).toMatchObject({ openingQty: 625, totalInQty: 0, totalOutQty: 200, closingQty: 425 });
  });

  it('A1: xuất lùi ngày làm âm thẻ kho bị chặn (nêu ngày bị âm); nhập và xuất cùng ngày hợp lệ; bỏ ghi sổ NK làm âm ngày trung gian bị chặn', async () => {
    const backdate = await staff.post('/api/inventory-documents').send({
      docType: 'XK',
      docDate: '2026-05-05',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Thử xuất lùi ngày trước khi nhập',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 10, lotId: ids.lotA, binId: ids.binPog }],
    });
    expect(backdate.status).toBe(422);
    expect(backdate.body.error.code).toBe('BR03_NEGATIVE_STOCK');
    expect(backdate.body.error.message).toContain('2026-05-05');

    const sameDayXk = await postDocFlow(staff, keeper, accountant, {
      docType: 'XK',
      docDate: '2026-05-10',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Xuất cùng ngày nhập (nhập trước xuất sau)',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 10, lotId: ids.lotA, binId: ids.binPog }],
    });
    expect(sameDayXk.status).toBe('posted');

    const nkEarly = await postDocFlow(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-05-20',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Nhập đợt 1 test timeline unpost',
      lines: [
        {
          itemId: ids.itemLot,
          unitId: ids.kg,
          qty: 30,
          newLot: { lotNo: 'LO-A1', expDate: '2027-05-20' },
          binId: ids.binSame,
          unitCost: 30000,
        },
      ],
    });
    const lotA1Id = nkEarly.lines[0].lotId;

    await postDocFlow(staff, keeper, accountant, {
      docType: 'XK',
      docDate: '2026-05-22',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Xuất 25 ngày 22/05',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 25, lotId: lotA1Id, binId: ids.binSame }],
    });

    await postDocFlow(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-05-25',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Nhập thêm 100 ngày 25/05',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 100, lotId: lotA1Id, binId: ids.binSame, unitCost: 30000 }],
    });

    const unpostEarly = await accountant
      .post(`/api/inventory-documents/${nkEarly.id}/unpost`)
      .send({ version: nkEarly.version, comment: 'Thử bỏ ghi sổ đợt 1' });
    expect(unpostEarly.status).toBe(422);
    expect(unpostEarly.body.error.code).toBe('BR03_NEGATIVE_STOCK');
    expect(unpostEarly.body.error.message).toContain('2026-05-22');

    await accountant
      .post(`/api/inventory-documents/${sameDayXk.id}/unpost`)
      .send({ version: sameDayXk.version, comment: 'Hoàn lại sau kiểm thử cùng ngày' });
  });

  it('B7 & BR-D4: chặn cứng xuất vượt tồn ngay khi lưu, khi gửi duyệt và khi ghi sổ (2 phiếu cạnh tranh tồn)', async () => {
    const overOnCreate = await staff.post('/api/inventory-documents').send({
      docType: 'XK',
      docDate: '2026-05-16',
      reason: 'sales',
      warehouseId: ids.wh1,
      partnerId: ids.kh,
      sourceType: 'DBH',
      sourceId: ids.dbh1,
      note: 'Xuất vượt tồn ngay lúc lưu',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 500, lotId: ids.lotA, binId: ids.binPog, sourceLineId: ids.dbh1Line1 }],
    });
    expect(overOnCreate.status).toBe(422);
    expect(overOnCreate.body.error.code).toBe('BR03_NEGATIVE_STOCK');

    const mkIssue = (note) =>
      staff.post('/api/inventory-documents').send({
        docType: 'XK',
        docDate: '2026-05-16',
        reason: 'sales',
        warehouseId: ids.wh1,
        partnerId: ids.kh,
        sourceType: 'DBH',
        sourceId: ids.dbh1,
        note,
        lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 300, lotId: ids.lotA, binId: ids.binPog, sourceLineId: ids.dbh1Line1 }],
      });
    const d1 = (await mkIssue('Cạnh tranh 1')).body.data;
    const d2 = (await mkIssue('Cạnh tranh 2')).body.data;
    const d3 = (await mkIssue('Cạnh tranh 3 - chặn lúc gửi')).body.data;

    const d1L1 = (
      await keeper.post(`/api/inventory-documents/${d1.id}/approve`).send({
        version: (await staff.post(`/api/inventory-documents/${d1.id}/submit`).send({ version: d1.version })).body.data.version,
      })
    ).body.data;
    const d2L1 = (
      await keeper.post(`/api/inventory-documents/${d2.id}/approve`).send({
        version: (await staff.post(`/api/inventory-documents/${d2.id}/submit`).send({ version: d2.version })).body.data.version,
      })
    ).body.data;

    const d1L2 = await accountant.post(`/api/inventory-documents/${d1.id}/approve`).send({ version: d1L1.version });
    expect(d1L2.status).toBe(200);
    expect(d1L2.body.data.status).toBe('posted');

    const d3Sub = await staff.post(`/api/inventory-documents/${d3.id}/submit`).send({ version: d3.version });
    expect(d3Sub.status).toBe(422);
    expect(d3Sub.body.error.code).toBe('BR03_NEGATIVE_STOCK');

    const d2L2 = await accountant.post(`/api/inventory-documents/${d2.id}/approve`).send({ version: d2L1.version });
    expect(d2L2.status).toBe(422);
    expect(d2L2.body.error.code).toBe('BR03_NEGATIVE_STOCK');
    expect(d2L2.body.error.details[0].field).toBe('lines.0.qty');
    expect((await staff.get(`/api/inventory-documents/${d2.id}`)).body.data.status).toBe('pending_l2');

    const unpost = await accountant
      .post(`/api/inventory-documents/${d1.id}/unpost`)
      .send({ version: d1L2.body.data.version, comment: 'Hoàn tồn sau test cạnh tranh' });
    expect(unpost.status).toBe(200);
    expect(unpost.body.data.status).toBe('draft');
    expect(
      (await staff.get(`/api/stock/available?itemId=${ids.itemLot}&warehouseId=${ids.wh1}&binId=${ids.binPog}&lotId=${ids.lotA}`)).body.data.totalQty,
    ).toBe(425);

    rebuildStockBalances();
    expect(
      (await staff.get(`/api/stock/available?itemId=${ids.itemLot}&warehouseId=${ids.wh1}&binId=${ids.binPog}&lotId=${ids.lotA}`)).body.data.totalQty,
    ).toBe(425);
  });

  it('B4: lô quarantine/locked/expired bị chặn trên mọi phiếu xuất (BR-L2_LOT_NOT_AVAILABLE / BR-L2_LOT_EXPIRED), chỉ trừ supplier_return và disposal', async () => {
    const nkExp = await postDocFlow(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-05-16',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Nhập lô hết hạn để kiểm thử B4',
      lines: [
        {
          itemId: ids.itemLot,
          unitId: ids.kg,
          qty: 50,
          newLot: { lotNo: 'LO-HET-HAN', expDate: '2025-01-01' },
          binId: ids.binSame,
          unitCost: 20000,
        },
      ],
    });
    const lotExpId = nkExp.lines[0].lotId;

    const sellExp = await staff.post('/api/inventory-documents').send({
      docType: 'XK',
      docDate: '2026-05-16',
      reason: 'sales',
      warehouseId: ids.wh1,
      partnerId: ids.kh,
      sourceType: 'DBH',
      sourceId: ids.dbh1,
      note: 'Thử bán lô hết hạn',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 10, lotId: lotExpId, binId: ids.binSame, sourceLineId: ids.dbh1Line1 }],
    });
    expect(sellExp.status).toBe(422);
    expect(sellExp.body.error.code).toBe('BR-L2_LOT_EXPIRED');

    const prodExp = await staff.post('/api/inventory-documents').send({
      docType: 'XK',
      docDate: '2026-05-16',
      reason: 'production_material',
      warehouseId: ids.wh1,
      sourceType: 'LSX',
      sourceId: ids.lsxB1,
      note: 'Thử xuất SX lô hết hạn',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 10, lotId: lotExpId, binId: ids.binSame, overBomReason: 'test' }],
    });
    expect(prodExp.status).toBe(422);
    expect(prodExp.body.error.code).toBe('BR-L2_LOT_EXPIRED');

    const disp = await postDocFlow(staff, keeper, accountant, {
      docType: 'XK',
      docDate: '2026-05-16',
      reason: 'disposal',
      warehouseId: ids.wh1,
      note: 'Xuất hủy lô hết hạn',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 10, lotId: lotExpId, binId: ids.binSame }],
    });
    expect(disp.status).toBe('posted');

    const nkQ = await postDocFlow(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-05-16',
      reason: 'purchase',
      warehouseId: ids.wh1,
      partnerId: ids.ncc,
      sourceType: 'DMH',
      sourceId: ids.dmh1,
      note: 'Nhập lô chờ kiểm tra',
      lines: [
        {
          itemId: ids.itemLot,
          unitId: ids.kg,
          qty: 40,
          newLot: { lotNo: 'LO-CACH-LY', expDate: '2027-05-16' },
          binId: ids.binSame,
          unitCost: 25000,
          sourceLineId: ids.dmh1Line1,
        },
      ],
    });
    const lotQId = nkQ.lines[0].lotId;
    await admin.post(`/api/lots/${lotQId}/status`).send({ status: 'quarantine' });

    for (const reason of ['sales', 'production_material', 'other']) {
      const r = await staff.post('/api/inventory-documents').send({
        docType: 'XK',
        docDate: '2026-05-16',
        reason,
        warehouseId: ids.wh1,
        ...(reason === 'sales' ? { partnerId: ids.kh, sourceType: 'DBH', sourceId: ids.dbh1 } : {}),
        ...(reason === 'production_material' ? { sourceType: 'LSX', sourceId: ids.lsxB1 } : {}),
        note: `Thử xuất ${reason} lô cách ly`,
        lines: [
          {
            itemId: ids.itemLot,
            unitId: ids.kg,
            qty: 5,
            lotId: lotQId,
            binId: ids.binSame,
            ...(reason === 'sales' ? { sourceLineId: ids.dbh1Line1 } : {}),
            ...(reason === 'production_material' ? { overBomReason: 'test' } : {}),
          },
        ],
      });
      expect(r.status, reason).toBe(422);
      expect(r.body.error.code, reason).toBe('BR-L2_LOT_NOT_AVAILABLE');
    }

    const retSup = await postDocFlow(staff, keeper, accountant, {
      docType: 'XK',
      docDate: '2026-05-16',
      reason: 'supplier_return',
      warehouseId: ids.wh1,
      partnerId: ids.ncc,
      sourceType: 'NK',
      sourceId: nkQ.id,
      note: 'Trả hàng NCC lô không đạt',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 5, lotId: lotQId, binId: ids.binSame }],
    });
    expect(retSup.status).toBe('posted');

    const xkLock = (
      await staff.post('/api/inventory-documents').send({
        docType: 'XK',
        docDate: '2026-05-16',
        reason: 'sales',
        warehouseId: ids.wh1,
        partnerId: ids.kh,
        sourceType: 'DBH',
        sourceId: ids.dbh1,
        note: 'Thử lô bị cách ly giữa chừng',
        lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 5, lotId: ids.lotA, binId: ids.binPog, sourceLineId: ids.dbh1Line1 }],
      })
    ).body.data;
    const ls1 = (await staff.post(`/api/inventory-documents/${xkLock.id}/submit`).send({ version: xkLock.version })).body.data;
    const ls2 = (await keeper.post(`/api/inventory-documents/${xkLock.id}/approve`).send({ version: ls1.version })).body.data;
    await admin.post(`/api/lots/${ids.lotA}/status`).send({ status: 'quarantine' });
    const ls3 = await accountant.post(`/api/inventory-documents/${xkLock.id}/approve`).send({ version: ls2.version });
    expect(ls3.status).toBe(422);
    expect(ls3.body.error.code).toBe('BR-L2_LOT_NOT_AVAILABLE');
    await admin.post(`/api/lots/${ids.lotA}/status`).send({ status: 'available' });
  });

  it('BR08 & BR07: không lập, sửa, bỏ ghi sổ trong kỳ đã khóa; không sửa chứng từ đã ghi sổ', async () => {
    const xk = (await staff.get(`/api/inventory-documents/${ids.xk1}`)).body.data;
    const editPosted = await staff.put(`/api/inventory-documents/${ids.xk1}`).send({
      docType: 'XK',
      docDate: '2026-05-15',
      reason: 'sales',
      warehouseId: ids.wh1,
      partnerId: ids.kh,
      sourceType: 'DBH',
      sourceId: ids.dbh1,
      note: 'Thử sửa phiếu đã ghi sổ',
      version: xk.version,
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 100, lotId: ids.lotA, binId: ids.binPog, sourceLineId: ids.dbh1Line1 }],
    });
    expect(editPosted.status).toBe(422);
    expect(editPosted.body.error.code).toBe('BR07_POSTED_IMMUTABLE');

    db.prepare("UPDATE periods SET lock_status = 'locked' WHERE year = 2026 AND month = 5").run();
    const lockedCreate = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-05-20',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Nhập trong kỳ khóa',
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 1, binId: ids.binFree, unitCost: 15000 }],
    });
    expect(lockedCreate.status).toBe(422);
    expect(lockedCreate.body.error.code).toBe('BR08_PERIOD_LOCKED');

    const lockedUnpost = await accountant
      .post(`/api/inventory-documents/${ids.xk1}/unpost`)
      .send({ version: xk.version, comment: 'Thử bỏ ghi sổ kỳ khóa' });
    expect(lockedUnpost.status).toBe(422);
    expect(lockedUnpost.body.error.code).toBe('BR08_PERIOD_LOCKED');

    db.prepare("UPDATE periods SET lock_status = 'open' WHERE year = 2026 AND month = 5").run();

    const nk1 = (await accountant.get(`/api/inventory-documents/${ids.nk1}`)).body.data;
    const unpostNk = await accountant
      .post(`/api/inventory-documents/${ids.nk1}/unpost`)
      .send({ version: nk1.version, comment: 'Thử bỏ ghi sổ NK đã xuất' });
    expect(unpostNk.status).toBe(422);
    expect(unpostNk.body.error.code).toBe('BR03_NEGATIVE_STOCK');
  });
});

describe('gợi ý Putaway 4 bước và FEFO', () => {
  it('Putaway trả về đúng thứ tự bước 1 (POG) → bước 2 (cùng hàng/lô) → bước 3 (khu nhóm) → bước 4 (ô trống khu lưu trữ)', async () => {
    await postDocFlow(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-06-01',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Nhập lô A vào B-SAME để kiểm thử bước 2 Putaway',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 10, lotId: ids.lotA, binId: ids.binSame, unitCost: 30000 }],
    });

    ids.binEmpty4 = (await admin.post('/api/bins').send({ zoneId: ids.zoneStorage, code: 'B-EMPTY-4' })).body.data.id;

    const sug = (
      await staff.get(`/api/suggestions/putaway?itemId=${ids.itemLot}&warehouseId=${ids.wh1}&lotId=${ids.lotA}&qty=50`)
    ).body.data;
    expect(sug.find((x) => x.binId === ids.binPog)?.step).toBe(1);
    expect(sug.find((x) => x.binId === ids.binSame)?.step).toBe(2);
    expect(sug.find((x) => x.binId === ids.binGrp)?.step).toBe(3);
    expect(sug.find((x) => x.binId === ids.binEmpty4)?.step).toBe(4);
    expect(sug.map((x) => x.step)).toEqual([...sug.map((x) => x.step)].sort((a, b) => a - b));
  });

  it('FEFO ưu tiên lô hạn dùng sớm hơn và loại lô hết hạn / cách ly khi bán hàng', async () => {
    const fefoItem = (await admin.post('/api/items').send({
      code: 'FEFO-ISOLATED', name: 'Mặt hàng riêng kiểm tra FEFO', itemType: 'raw', baseUnitId: ids.kg, lotTracked: true,
    }).expect(201)).body.data;
    await postDocFlow(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-06-02',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Nhập bộ lô độc lập để kiểm thử FEFO',
      lines: [
        {
          itemId: fefoItem.id,
          unitId: ids.kg,
          qty: 80,
          newLot: { lotNo: 'FEFO-EARLY', expDate: '2090-12-01' },
          binId: ids.binGrp,
          unitCost: 31000,
        },
        { itemId: fefoItem.id, unitId: ids.kg, qty: 15, newLot: { lotNo: 'FEFO-MIDDLE', expDate: '2091-01-10' }, binId: ids.binGrp, unitCost: 31000 },
        { itemId: fefoItem.id, unitId: ids.kg, qty: 5, newLot: { lotNo: 'FEFO-LATE', expDate: '2092-05-01' }, binId: ids.binGrp, unitCost: 31000 },
        { itemId: fefoItem.id, unitId: ids.kg, qty: 20, newLot: { lotNo: 'FEFO-EXPIRED', expDate: '2025-01-01' }, binId: ids.binGrp, unitCost: 31000 },
        { itemId: fefoItem.id, unitId: ids.kg, qty: 10, newLot: { lotNo: 'FEFO-QUARANTINE', expDate: '2090-11-01' }, binId: ids.binGrp, unitCost: 31000 },
      ],
    });
    const quarantinedLotId = db.prepare("SELECT id FROM lots WHERE lot_no = 'FEFO-QUARANTINE'").pluck().get();
    await admin.post(`/api/lots/${quarantinedLotId}/status`).send({ status: 'quarantine' }).expect(200);

    const pick = (
      await staff.get(`/api/suggestions/picking?itemId=${fefoItem.id}&warehouseId=${ids.wh1}&qty=100&reason=sales`)
    ).body.data;
    expect(pick.allocations.some((a) => a.lotNo === 'FEFO-EXPIRED')).toBe(false);
    expect(pick.allocations.some((a) => a.lotNo === 'FEFO-QUARANTINE')).toBe(false);
    expect(pick.allocations[0]).toMatchObject({ lotNo: 'FEFO-EARLY', suggestedQty: 80 });
    expect(pick.allocations[1]).toMatchObject({ lotNo: 'FEFO-MIDDLE', suggestedQty: 15 });
    expect(pick.allocations[2]).toMatchObject({ lotNo: 'FEFO-LATE', suggestedQty: 5 });
    expect(pick.shortage).toBe(0);
  });
});

describe('số dư đầu kỳ (MH26, DK): Excel, TV6 (lưu file gốc), A3, B1 và B6', () => {
  it('nhập số dư đầu kỳ từ Excel trên kho chưa phát sinh: lưu file gốc (TV6), chưa tạo lô lúc nhập (A3), chặn giá 0 (B1), duyệt 2 cấp ghi sổ đúng', async () => {
    const badFile = await xlsx(
      ['Ngày chứng từ', 'Mã kho', 'Mã ô', 'Mã hàng', 'Mã ĐVT', 'Số lô', 'Ngày SX', 'Hạn dùng', 'Số lượng', 'Đơn giá', 'Thành tiền', 'Ghi chú'],
      [['2026-01-01', 'K-DK', 'DK-01', 'THUNG-01', '', '', '', '', 10, 0, '', 'Giá 0']],
    );
    const badCommit = await accountant.post('/api/imports/opening-balance/commit').attach('file', badFile, 'bad.xlsx');
    expect(badCommit.status).toBe(422);
    expect(badCommit.body.error.code).toBe('BR-C1_UNIT_COST_REQUIRED');

    const file = await xlsx(
      ['Ngày chứng từ', 'Mã kho', 'Mã ô', 'Mã hàng', 'Mã ĐVT', 'Số lô', 'Ngày SX', 'Hạn dùng', 'Số lượng', 'Đơn giá', 'Thành tiền', 'Ghi chú'],
      [
        ['2026-01-01', 'K-DK', 'DK-01', 'PP-01', 'BAO', 'LO-DK-01', '2025-12-15', '2027-12-15', 4, 750000, '', 'Tồn đầu kỳ PP'],
        ['2026-01-01', 'K-DK', 'DK-01', 'THUNG-01', '', '', '', '', 100, 12000, 1200000, 'Tồn đầu kỳ thùng'],
      ],
    );

    const val = await accountant.post('/api/imports/opening-balance/validate').attach('file', file, 'dk-2026.xlsx');
    expect(val.status).toBe(200);
    expect(val.body.data).toMatchObject({ totalRows: 2, errorCount: 0 });

    const com = await accountant.post('/api/imports/opening-balance/commit').attach('file', file, 'dk-2026.xlsx');
    expect(com.status).toBe(200);
    expect(com.body.data.imported).toBe(2);
    expect(com.body.data.importRunId).toBeTruthy();
    expect(com.body.data.documents).toHaveLength(1);
    const dkId = com.body.data.documents[0].id;
    expect(com.body.data.documents[0].docNo).toBe('DK2026-00001');

    // TV6: File Excel gốc được lưu và liên kết với phiếu DK; tải về được (và chặn kho ngoài quyền)
    const dk = (await accountant.get(`/api/inventory-documents/${dkId}`)).body.data;
    expect(dk.importRun).toMatchObject({ id: com.body.data.importRunId, originalName: 'dk-2026.xlsx', totalRows: 2 });
    const dlExcel = await accountant.get(`/api/inventory-documents/${dkId}/import-file`).buffer().parse(binaryParser);
    expect(dlExcel.status).toBe(200);
    expect(dlExcel.body.equals(file)).toBe(true);
    expect((await otherWhUser.get(`/api/inventory-documents/${dkId}/import-file`)).status).toBe(403);

    // A3: Lô LO-DK-01 CHƯA được tạo khi mới nhập Excel (nháp)
    expect(db.prepare("SELECT COUNT(*) FROM lots WHERE lot_no = 'LO-DK-01'").pluck().get()).toBe(0);

    // Chưa cấu hình vai trò duyệt OPENING_BALANCE → chặn ngay bước gửi duyệt
    const noCfg = await accountant.post(`/api/inventory-documents/${dkId}/submit`).send({ version: dk.version });
    expect(noCfg.status).toBe(422);
    expect(noCfg.body.error.code).toBe('APPROVAL_NOT_CONFIGURED');

    await admin.put('/api/approval-configs').send({
      items: [
        { docType: 'OPENING_BALANCE', level: 1, roleId: roleId('STOREKEEPER') },
        { docType: 'OPENING_BALANCE', level: 2, roleId: roleId('BOD') },
      ],
    }).expect(200);

    const sub = (await accountant.post(`/api/inventory-documents/${dkId}/submit`).send({ version: dk.version }).expect(200)).body.data;
    expect(sub.status).toBe('pending_l1');

    const l1 = (await keeper.post(`/api/inventory-documents/${dkId}/approve`).send({ version: sub.version })).body.data;
    expect(l1.status).toBe('pending_l2');
    const l2 = (await ids.bodAgent.post(`/api/inventory-documents/${dkId}/approve`).send({ version: l1.version })).body.data;
    expect(l2.status).toBe('posted');

    expect(db.prepare("SELECT COUNT(*) FROM lots WHERE lot_no = 'LO-DK-01'").pluck().get()).toBe(1);
    const avail = (await accountant.get(`/api/stock/available?warehouseId=${ids.whDk}&binId=${ids.binDk}`)).body.data;
    expect(avail.byBinLot.find((x) => x.itemCode === 'PP-01')).toMatchObject({ lotNo: 'LO-DK-01', qty: 100 });
    expect(avail.byBinLot.find((x) => x.itemCode === 'THUNG-01')).toMatchObject({ qty: 100 });
    ids.dkPostedId = dkId;
    ids.dkPostedVersion = l2.version;
  });

  it('B6: kho đã có NK/XK đã ghi sổ thì chặn lập mới, sửa, gửi duyệt, bỏ ghi sổ DK và chặn nhập Excel đầu kỳ (BR-OB1_WAREHOUSE_HAS_TRANSACTIONS)', async () => {
    // Tạo kho riêng K-DK2 để lập phiếu DK nháp trước khi có phát sinh (tôn trọng quy tắc 1 phiếu DK/kho của GĐ35)
    const whDk2 = (await admin.post('/api/warehouses').send({ code: 'K-DK2', name: 'Kho thử B6', type: 'goods' }).expect(201)).body.data.id;
    const zoneDk2 = (await admin.post('/api/zones').send({ warehouseId: whDk2, code: 'Z-DK2', name: 'Khu DK2', type: 'storage' }).expect(201)).body.data.id;
    const binDk2 = (await admin.post('/api/bins').send({ zoneId: zoneDk2, code: 'DK2-01' }).expect(201)).body.data.id;
    db.prepare(
      'INSERT OR IGNORE INTO user_warehouses (user_id, warehouse_id) SELECT user_id, ? FROM user_warehouses WHERE warehouse_id = ?',
    ).run(whDk2, ids.whDk);

    const dkDraft = (
      await accountant.post('/api/inventory-documents').send({
        docType: 'DK',
        docDate: '2026-01-01',
        reason: 'opening',
        warehouseId: whDk2,
        note: 'Phiếu DK nháp lập trước khi có phát sinh',
        lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 10, binId: binDk2, unitCost: 12000 }],
      }).expect(201)
    ).body.data;

    await postDocFlow(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-01-05',
      reason: 'other',
      warehouseId: whDk2,
      note: 'Phát sinh nhập kho đầu tiên tại K-DK2',
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 5, binId: binDk2, unitCost: 12000 }],
    });
    await postDocFlow(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-01-05',
      reason: 'other',
      warehouseId: ids.whDk,
      note: 'Phát sinh nhập kho đầu tiên tại K-DK',
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 5, binId: ids.binDk, unitCost: 12000 }],
    });

    const createBlocked = await accountant.post('/api/inventory-documents').send({
      docType: 'DK',
      docDate: '2026-01-01',
      reason: 'opening',
      warehouseId: whDk2,
      note: 'Thử lập DK sau phát sinh',
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 5, binId: binDk2, unitCost: 12000 }],
    });
    expect(createBlocked.status).toBe(422);
    expect(createBlocked.body.error.code).toBe('BR-OB1_WAREHOUSE_HAS_TRANSACTIONS');

    const updateBlocked = await accountant.put(`/api/inventory-documents/${dkDraft.id}`).send({
      docType: 'DK',
      docDate: '2026-01-01',
      reason: 'opening',
      warehouseId: whDk2,
      note: 'Thử sửa DK sau phát sinh',
      version: dkDraft.version,
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 15, binId: binDk2, unitCost: 12000 }],
    });
    expect(updateBlocked.status).toBe(422);
    expect(updateBlocked.body.error.code).toBe('BR-OB1_WAREHOUSE_HAS_TRANSACTIONS');

    const submitBlocked = await accountant
      .post(`/api/inventory-documents/${dkDraft.id}/submit`)
      .send({ version: dkDraft.version });
    expect(submitBlocked.status).toBe(422);
    expect(submitBlocked.body.error.code).toBe('BR-OB1_WAREHOUSE_HAS_TRANSACTIONS');

    const unpostBlocked = await accountant
      .post(`/api/inventory-documents/${ids.dkPostedId}/unpost`)
      .send({ version: ids.dkPostedVersion, comment: 'Thử bỏ ghi sổ DK sau phát sinh' });
    expect(unpostBlocked.status).toBe(422);
    expect(unpostBlocked.body.error.code).toBe('BR-OB1_WAREHOUSE_HAS_TRANSACTIONS');

    const xlBlocked = await xlsx(
      ['Ngày chứng từ', 'Mã kho', 'Mã ô', 'Mã hàng', 'Mã ĐVT', 'Số lô', 'Ngày SX', 'Hạn dùng', 'Số lượng', 'Đơn giá', 'Thành tiền', 'Ghi chú'],
      [['2026-01-01', 'K-DK', 'DK-01', 'THUNG-01', '', '', '', '', 10, 12000, '', 'Nhập Excel sau phát sinh']],
    );
    const commitBlocked = await accountant.post('/api/imports/opening-balance/commit').attach('file', xlBlocked, 'dk2.xlsx');
    expect(commitBlocked.status).toBe(422);
    expect(commitBlocked.body.error.code).toBe('BR-OB1_WAREHOUSE_HAS_TRANSACTIONS');
  });
});

describe('cấp duyệt theo loại chứng từ', () => {
  it('ghi sổ ở cấp cuối và giữ số cấp của lần gửi duyệt khi đổi cấu hình', async () => {
    const docType = 'INV_RECEIPT';
    const configure = (mode) => admin.put('/api/approval-configs').send({ modes: [{ docType, mode }] }).expect(200);
    const submit = async () => {
      const created = await staff.post('/api/inventory-documents').send({
        docType: 'NK', docDate: '2026-07-01', reason: 'other', warehouseId: ids.wh1,
        note: 'Nhập thử cấu hình duyệt', lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 1, binId: ids.binSame, unitCost: 12000 }],
      }).expect(201);
      const { id, version } = created.body.data;
      return (await staff.post(`/api/inventory-documents/${id}/submit`).send({ version }).expect(200)).body.data;
    };
    const approval = (agent, doc) => agent.post(`/api/inventory-documents/${doc.id}/approve`).send({ version: doc.version });
    const postings = (doc) => db.prepare('SELECT COUNT(*) FROM stock_ledger WHERE document_id = ?').pluck().get(doc.id);

    // Migration 038 cho phép lưu vai trò cấp duyệt = null ("Để trống – chưa chốt") và chặn ở bước gửi duyệt
    await admin.put('/api/approval-configs').send({
      modes: [{ docType, mode: 'level1' }], items: [{ docType, level: 1, roleId: null }],
    }).expect(200);
    const draftForBlank = (await staff.post('/api/inventory-documents').send({
      docType: 'NK', docDate: '2026-07-01', reason: 'other', warehouseId: ids.wh1,
      note: 'Thử gửi khi cấp 1 để trống', lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 1, binId: ids.binSame, unitCost: 12000 }],
    }).expect(201)).body.data;
    const blockedBlank = await staff.post(`/api/inventory-documents/${draftForBlank.id}/submit`)
      .send({ version: draftForBlank.version }).expect(422);
    expect(blockedBlank.body.error.code).toBe('APPROVAL_NOT_CONFIGURED');

    // Khôi phục lại vai trò cấp 1 và chế độ 2 cấp
    await admin.put('/api/approval-configs').send({
      modes: [{ docType, mode: 'both' }], items: [{ docType, level: 1, roleId: roleId('STOREKEEPER') }],
    }).expect(200);
    const originalPlan = (await admin.get('/api/approval-configs')).body.data.find((row) => row.docType === docType);
    expect(originalPlan.mode).toBe('both');
    expect(originalPlan.level1.roleId).toBe(roleId('STOREKEEPER'));
    await configure('both');
    const both = await submit();
    expect(both).toMatchObject({ status: 'pending_l1', isFinalApproval: false, approvalConfig: { mode: 'both' } });

    await configure('level1');
    const first = await submit();
    expect(first).toMatchObject({ status: 'pending_l1', isFinalApproval: true, approvalConfig: { mode: 'level1' } });

    await configure('level2');
    const second = await submit();
    expect(second).toMatchObject({ status: 'pending_l2', isFinalApproval: true, approvalConfig: { mode: 'level2' } });
    await approval(keeper, second).expect(403);
    expect(postings(second)).toBe(0);
    expect((await approval(accountant, second).expect(200)).body.data.status).toBe('posted');
    expect((await approval(keeper, first).expect(200)).body.data.status).toBe('posted');

    const middle = (await approval(keeper, both).expect(200)).body.data;
    expect(middle).toMatchObject({ status: 'pending_l2', approvalConfig: { mode: 'both' } });
    expect(postings(both)).toBe(0);
    expect((await approval(accountant, middle).expect(200)).body.data.status).toBe('posted');
    expect([first, second, both].map(postings)).toEqual([1, 1, 1]);
    const approvedLevels = db.prepare("SELECT level FROM approval_histories WHERE doc_type = ? AND doc_id = ? AND action = 'approve' ORDER BY id").pluck();
    expect([first, second, both].map((doc) => approvedLevels.all(docType, doc.id))).toEqual([[1], [2], [1, 2]]);
    await configure('both');
  });
});
