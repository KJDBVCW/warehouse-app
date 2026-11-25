import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { openDb, closeDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { runSeed } from '../src/db/seed.js';
import { createApp } from '../src/app.js';
import { SERVER_ROOT, config } from '../src/config/index.js';
import { rebuildStockBalances } from '../src/core/posting/index.js';

let app;
let db;
let admin;
let staff; // WH_STAFF (wh1, wh2, whScrap)
let keeper1; // STOREKEEPER (wh1, whScrap)
let keeper2; // STOREKEEPER (wh2)
let accountant; // WH_ACCOUNTANT (wh1, wh2, whScrap)
let prodUser; // PRODUCTION (wh1, wh2, whScrap)
let prodApprover; // PRODUCTION (wh1, wh2, whScrap) — dùng làm người duyệt cấp 1 LSX
let board; // STOCKTAKE_BOARD (wh1, wh2, whScrap)
let bod; // BOD (wh1, wh2, whScrap)

const ids = {};

async function loginAs(username, password) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ username, password });
  expect(res.status).toBe(200);
  return agent;
}

async function grantRolePerms(roleCode, perms) {
  const roles = (await admin.get('/api/roles')).body.data;
  const role = roles.find((r) => r.code === roleCode);
  const current = (await admin.get(`/api/roles/${role.id}`)).body.data.permissions;
  const merged = [...current];
  for (const p of perms) {
    if (!merged.some((x) => x.functionCode === p.functionCode && x.action === p.action)) {
      merged.push(p);
    }
  }
  const r = await admin.put(`/api/roles/${role.id}/permissions`).send({ permissions: merged });
  expect(r.status).toBe(200);
  return role;
}

async function makeUser(username, fullName, roleCodes, warehouseIds) {
  const created = await admin.post('/api/users').send({
    username,
    fullName,
    password: 'Password123',
    roleCodes,
  });
  expect(created.status).toBe(201);
  const uid = created.body.data.id;
  const whRes = await admin.put(`/api/users/${uid}/warehouses`).send({ warehouseIds });
  expect(whRes.status).toBe(200);
  return loginAs(username, 'Password123');
}

async function createAndPostInvDoc(creatorAgent, approver1Agent, approver2Agent, payload) {
  const c = await creatorAgent.post('/api/inventory-documents').send(payload);
  expect(c.status, JSON.stringify(c.body)).toBe(201);
  const d0 = c.body.data;
  const s = await creatorAgent.post(`/api/inventory-documents/${d0.id}/submit`).send({ version: d0.version });
  expect(s.status, JSON.stringify(s.body)).toBe(200);
  const a1 = await approver1Agent.post(`/api/inventory-documents/${d0.id}/approve`).send({ version: s.body.data.version });
  expect(a1.status, JSON.stringify(a1.body)).toBe(200);
  const a2 = await approver2Agent.post(`/api/inventory-documents/${d0.id}/approve`).send({ version: a1.body.data.version });
  expect(a2.status, JSON.stringify(a2.body)).toBe(200);
  return a2.body.data;
}

async function makeStocktakeExcel(rows) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Dữ liệu');
  ws.addRow(['Mã ô *', 'Mã hàng *', 'Số lô', 'Số lượng thực tế *', 'Nguyên nhân', 'Hướng xử lý']);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

beforeAll(async () => {
  db = openDb(':memory:');
  runMigrations(db);
  runSeed(db, { adminPassword: 'AdminPassword1' });
  app = createApp();
  admin = await loginAs('admin', 'AdminPassword1');

  // 1. Tạo danh mục kho (NVL, TP, Phế liệu), khu, ô
  ids.wh1 = (await admin.post('/api/warehouses').send({ code: 'K-NVL', name: 'Kho NVL', type: 'raw' })).body.data.id;
  ids.wh2 = (await admin.post('/api/warehouses').send({ code: 'K-TP', name: 'Kho Thành phẩm', type: 'finished' })).body.data.id;
  ids.whScrap = (await admin.post('/api/warehouses').send({ code: 'K-PL', name: 'Kho Phế liệu', type: 'scrap' })).body.data.id;

  ids.z1 = (await admin.post('/api/zones').send({ warehouseId: ids.wh1, code: 'A', name: 'Khu A', type: 'storage' })).body.data.id;
  ids.z2 = (await admin.post('/api/zones').send({ warehouseId: ids.wh2, code: 'B', name: 'Khu B', type: 'storage' })).body.data.id;
  ids.zScrap = (await admin.post('/api/zones').send({ warehouseId: ids.whScrap, code: 'S', name: 'Khu PL', type: 'scrap' })).body.data.id;

  ids.bin1A = (await admin.post('/api/bins').send({ warehouseId: ids.wh1, zoneId: ids.z1, code: 'NVL-01', binType: 'pallet', allowMixedItems: true, allowMixedLots: true })).body.data.id;
  ids.bin1B = (await admin.post('/api/bins').send({ warehouseId: ids.wh1, zoneId: ids.z1, code: 'NVL-02', binType: 'pallet', allowMixedItems: true, allowMixedLots: true })).body.data.id;
  ids.bin2A = (await admin.post('/api/bins').send({ warehouseId: ids.wh2, zoneId: ids.z2, code: 'TP-01', binType: 'pallet', allowMixedItems: true, allowMixedLots: true })).body.data.id;
  ids.bin2B = (await admin.post('/api/bins').send({ warehouseId: ids.wh2, zoneId: ids.z2, code: 'TP-02', binType: 'pallet', allowMixedItems: true, allowMixedLots: true })).body.data.id;
  ids.binScrap = (await admin.post('/api/bins').send({ warehouseId: ids.whScrap, zoneId: ids.zScrap, code: 'PL-01', binType: 'floor', allowMixedItems: true, allowMixedLots: true })).body.data.id;

  // 2. Đơn vị, nhóm, vật tư, đối tác
  ids.kg = (await admin.post('/api/units').send({ code: 'KG', name: 'Kilogram' })).body.data.id;
  ids.cai = (await admin.post('/api/units').send({ code: 'CAI', name: 'Cái' })).body.data.id;
  ids.bo = (await admin.post('/api/units').send({ code: 'BO', name: 'Bộ' })).body.data.id;

  ids.grpRaw = (await admin.post('/api/item-groups').send({ code: 'NVL', name: 'Hạt nhựa' })).body.data.id;
  ids.grpFin = (await admin.post('/api/item-groups').send({ code: 'TP', name: 'Thành phẩm' })).body.data.id;

  // Hạt nhựa PP (quản lý lô)
  ids.resin = (
    await admin.post('/api/items').send({
      code: 'HN-PP',
      name: 'Hạt nhựa PP nguyên sinh',
      itemType: 'raw',
      groupId: ids.grpRaw,
      baseUnitId: ids.kg,
      lotTracked: true,
      plannedCost: 30000,
    })
  ).body.data.id;

  // Hạt màu (không lô)
  ids.color = (
    await admin.post('/api/items').send({
      code: 'HM-XANH',
      name: 'Hạt màu xanh',
      itemType: 'raw',
      groupId: ids.grpRaw,
      baseUnitId: ids.kg,
      lotTracked: false,
      plannedCost: 50000,
    })
  ).body.data.id;

  // Thành phẩm Hộp nhựa (quản lý lô)
  ids.box = (
    await admin.post('/api/items').send({
      code: 'TP-HOP',
      name: 'Hộp nhựa 5L',
      itemType: 'finished',
      groupId: ids.grpFin,
      baseUnitId: ids.cai,
      lotTracked: true,
      plannedCost: 25000,
    })
  ).body.data.id;

  // Phế liệu nhựa nghiền (không lô)
  ids.scrap = (
    await admin.post('/api/items').send({
      code: 'PL-PP',
      name: 'Phế liệu PP nghiền lại',
      itemType: 'scrap',
      groupId: ids.grpRaw,
      baseUnitId: ids.kg,
      lotTracked: false,
      plannedCost: 12000,
    })
  ).body.data.id;

  // Thành phần lắp ráp & Bộ lắp ráp
  ids.body = (
    await admin.post('/api/items').send({
      code: 'LK-THAN',
      name: 'Thân bình',
      itemType: 'semi',
      groupId: ids.grpFin,
      baseUnitId: ids.cai,
      lotTracked: false,
      plannedCost: 15000,
    })
  ).body.data.id;
  ids.lid = (
    await admin.post('/api/items').send({
      code: 'LK-NAP',
      name: 'Nắp bình',
      itemType: 'semi',
      groupId: ids.grpFin,
      baseUnitId: ids.cai,
      lotTracked: false,
      plannedCost: 5000,
    })
  ).body.data.id;
  ids.kit = (
    await admin.post('/api/items').send({
      code: 'BO-BINH',
      name: 'Bộ bình hoàn chỉnh',
      itemType: 'finished',
      groupId: ids.grpFin,
      baseUnitId: ids.bo,
      lotTracked: false,
      plannedCost: 20000,
    })
  ).body.data.id;

  ids.supplier = (
    await admin.post('/api/partners').send({ code: 'NCC-HN', name: 'NCC Hạt Nhựa', isSupplier: true, isCustomer: false })
  ).body.data.id;

  // 3. Định mức sản xuất & lắp ráp
  ids.prodBom = (
    await admin.post('/api/boms').send({
      itemId: ids.box,
      bomType: 'production',
      baseQty: 100, // 100 hộp cần 20kg PP + 1kg màu
      isActive: true,
      lines: [
        { itemId: ids.resin, qty: 20, unitId: ids.kg },
        { itemId: ids.color, qty: 1, unitId: ids.kg },
      ],
    })
  ).body.data.id;

  ids.asmBom = (
    await admin.post('/api/boms').send({
      itemId: ids.kit,
      bomType: 'assembly',
      baseQty: 1,
      isActive: true,
      lines: [
        { itemId: ids.body, qty: 1, unitId: ids.cai },
        { itemId: ids.lid, qty: 2, unitId: ids.cai },
      ],
    })
  ).body.data.id;

  // 4. Phân quyền vai trò & tạo user
  const allInvActions = ['view', 'create', 'update', 'cancel', 'approve', 'unpost'];
  const rStaff = await grantRolePerms('WH_STAFF', [
    ...['INV_RECEIPT', 'INV_ISSUE', 'INV_TRANSFER', 'INV_ASSEMBLY'].flatMap((fn) =>
      ['view', 'create', 'update', 'cancel'].map((action) => ({ functionCode: fn, action })),
    ),
    { functionCode: 'STOCK_CARD', action: 'view' },
    { functionCode: 'CAT_LOT', action: 'view' },
  ]);
  const rKeeper = await grantRolePerms('STOREKEEPER', [
    ...['INV_RECEIPT', 'INV_ISSUE', 'INV_TRANSFER', 'INV_ASSEMBLY'].flatMap((fn) =>
      allInvActions.map((action) => ({ functionCode: fn, action })),
    ),
    ...['view', 'create', 'update', 'cancel', 'import'].map((action) => ({ functionCode: 'STOCKTAKE', action })),
    { functionCode: 'STOCK_CARD', action: 'view' },
    { functionCode: 'CAT_LOT', action: 'view' },
  ]);
  const rAcc = await grantRolePerms('WH_ACCOUNTANT', [
    ...['INV_RECEIPT', 'INV_ISSUE', 'INV_TRANSFER', 'INV_ASSEMBLY'].flatMap((fn) =>
      allInvActions.map((action) => ({ functionCode: fn, action })),
    ),
    { functionCode: 'STOCKTAKE', action: 'view' },
    { functionCode: 'STOCK_CARD', action: 'view' },
  ]);
  const rProd = await grantRolePerms('PRODUCTION', [
    ...['view', 'create', 'update', 'cancel', 'approve', 'run'].map((action) => ({ functionCode: 'PRODUCTION_ORDER', action })),
    { functionCode: 'CAT_LOT', action: 'view' },
  ]);
  const rBoard = await grantRolePerms('STOCKTAKE_BOARD', [
    { functionCode: 'STOCKTAKE', action: 'view' },
    { functionCode: 'STOCKTAKE', action: 'approve' },
  ]);
  const rBod = await grantRolePerms('BOD', [
    { functionCode: 'STOCKTAKE', action: 'view' },
    { functionCode: 'STOCKTAKE', action: 'approve' },
    { functionCode: 'PRODUCTION_ORDER', action: 'view' },
    { functionCode: 'PRODUCTION_ORDER', action: 'approve' },
  ]);

  const allWhs = [ids.wh1, ids.wh2, ids.whScrap];
  staff = await makeUser('staff1', 'Nhân viên kho', ['WH_STAFF'], allWhs);
  keeper1 = await makeUser('keeper1', 'Thủ kho NVL', ['STOREKEEPER'], [ids.wh1, ids.whScrap]);
  keeper2 = await makeUser('keeper2', 'Thủ kho TP', ['STOREKEEPER'], [ids.wh2]);
  accountant = await makeUser('acc1', 'Kế toán kho', ['WH_ACCOUNTANT'], allWhs);
  prodUser = await makeUser('prod1', 'Cán bộ SX 1', ['PRODUCTION'], allWhs);
  prodApprover = await makeUser('prod2', 'Trưởng ca SX', ['PRODUCTION'], allWhs);
  board = await makeUser('board1', 'Hội đồng KK', ['STOCKTAKE_BOARD'], allWhs);
  bod = await makeUser('bod1', 'Giám đốc', ['BOD'], allWhs);

  ids.roleProd = rProd.id;
  ids.roleBod = rBod.id;

  // 5. Nhập tồn ban đầu để phục vụ toàn bộ kịch bản GĐ4
  const nkInit = await createAndPostInvDoc(staff, keeper1, accountant, {
    docType: 'NK',
    docDate: '2026-06-01',
    reason: 'purchase',
    warehouseId: ids.wh1,
    partnerId: ids.supplier,
    note: 'Nhập tồn NVL và linh kiện ban đầu cho GĐ4',
    lines: [
      {
        itemId: ids.resin,
        unitId: ids.kg,
        qty: 500,
        newLot: { lotNo: 'LO-HN-01', mfgDate: '2026-05-01', expDate: '2027-05-01' },
        binId: ids.bin1A,
        unitCost: 30000,
      },
      {
        itemId: ids.resin,
        unitId: ids.kg,
        qty: 300,
        newLot: { lotNo: 'LO-HN-02', mfgDate: '2026-05-15', expDate: '2027-05-15' },
        binId: ids.bin1A,
        unitCost: 32000,
      },
      { itemId: ids.color, unitId: ids.kg, qty: 100, binId: ids.bin1A, unitCost: 50000 },
      { itemId: ids.body, unitId: ids.cai, qty: 50, binId: ids.bin1A, unitCost: 15000 },
      { itemId: ids.lid, unitId: ids.cai, qty: 100, binId: ids.bin1A, unitCost: 5000 },
    ],
  });
  ids.lotResin1 = nkInit.lines[0].lotId;
  ids.lotResin2 = nkInit.lines[1].lotId;

  // Nhập sẵn 50kg phế liệu ở kho phế liệu để test xuất phế liệu nghiền lại cho LSX
  await createAndPostInvDoc(staff, keeper1, accountant, {
    docType: 'NK',
    docDate: '2026-06-01',
    reason: 'other',
    warehouseId: ids.whScrap,
    note: 'Tồn phế liệu tái chế',
    lines: [{ itemId: ids.scrap, unitId: ids.kg, qty: 50, binId: ids.binScrap, unitCost: 12000 }],
  });
});

afterAll(() => {
  closeDb();
  if (fs.existsSync(config.memoryUploadDir)) {
    fs.rmSync(config.memoryUploadDir, { recursive: true, force: true });
  }
});

describe('GĐ4.1 – Chuyển kho 2 bước, hàng đang vận chuyển, biên bản chênh lệch & chuyển vị trí', () => {
  it('chặn chuyển kho cùng kho (BR10) và chuyển vị trí cùng ô', async () => {
    const sameWh = await staff.post('/api/inventory-documents').send({
      docType: 'CK',
      docDate: '2026-06-02',
      reason: 'transfer',
      warehouseId: ids.wh1,
      destWarehouseId: ids.wh1,
      note: 'Cùng kho phải chặn',
      lines: [{ itemId: ids.color, unitId: ids.kg, qty: 5, binId: ids.bin1A }],
    });
    expect(sameWh.status).toBe(422);
    expect(sameWh.body.error.code).toBe('BR10_SAME_WAREHOUSE');

    const sameBin = await staff.post('/api/inventory-documents').send({
      docType: 'CK',
      docDate: '2026-06-02',
      reason: 'relocate',
      warehouseId: ids.wh1,
      note: 'Cùng ô phải chặn',
      lines: [{ itemId: ids.color, unitId: ids.kg, qty: 5, binId: ids.bin1A, destBinId: ids.bin1A }],
    });
    expect(sameBin.status).toBe(422);
    expect(sameBin.body.error.code).toBe('BR10_SAME_BIN');
  });

  it('chuyển vị trí trong cùng kho (1 bước): ô cũ giảm, ô mới tăng, tổng kho không đổi', async () => {
    const beforeWh = (await staff.get(`/api/stock/available?itemId=${ids.color}&warehouseId=${ids.wh1}`)).body.data.totalQty;
    const doc = await createAndPostInvDoc(staff, keeper1, accountant, {
      docType: 'CK',
      docDate: '2026-06-02',
      reason: 'relocate',
      warehouseId: ids.wh1,
      note: 'Chuyển 20kg màu từ NVL-01 sang NVL-02',
      lines: [{ itemId: ids.color, unitId: ids.kg, qty: 20, binId: ids.bin1A, destBinId: ids.bin1B }],
    });
    expect(doc.status).toBe('posted');
    const afterWh = (await staff.get(`/api/stock/available?itemId=${ids.color}&warehouseId=${ids.wh1}`)).body.data;
    expect(afterWh.totalQty).toBe(beforeWh);
    expect(afterWh.byBinLot.find((x) => x.binId === ids.bin1A).qty).toBe(80);
    expect(afterWh.byBinLot.find((x) => x.binId === ids.bin1B).qty).toBe(20);
  });

  it('chuyển kho 2 bước nhận đủ: kho đi giảm → đang vận chuyển → quét QR → Thủ kho kho đến nhận → kho đến tăng, chặn người không quyền kho đến và chặn bỏ ghi sổ sau khi nhận', async () => {
    const ck = await createAndPostInvDoc(staff, keeper1, accountant, {
      docType: 'CK',
      docDate: '2026-06-03',
      postingDate: '2026-06-03',
      reason: 'transfer',
      warehouseId: ids.wh1,
      destWarehouseId: ids.wh2,
      note: 'Chuyển 10kg màu sang kho TP',
      lines: [{ itemId: ids.color, unitId: ids.kg, qty: 10, binId: ids.bin1B }],
    });
    expect(ck.transferStatus).toBe('in_transit');

    // Kho đi giảm từ 20 → 10; Kho đến chưa tăng; Hàng đang vận chuyển = 10
    expect((await staff.get(`/api/stock/available?itemId=${ids.color}&binId=${ids.bin1B}`)).body.data.totalQty).toBe(10);
    expect((await staff.get(`/api/stock/available?itemId=${ids.color}&warehouseId=${ids.wh2}`)).body.data.totalQty).toBe(0);
    const transit1 = (await staff.get(`/api/stock/in-transit?itemId=${ids.color}`)).body.data;
    expect(transit1.totalQty).toBe(10);

    // Quét QR mở đúng phiếu CK
    const scan = await keeper2.get('/api/scan/' + encodeURIComponent(`DOC:${ck.docNo}`));
    expect(scan.status).toBe(200);
    expect(scan.body.data).toMatchObject({ type: 'document', docType: 'CK', id: ck.id });

    // Người không có quyền kho đến (keeper1 chỉ có wh1) bị chặn
    const noScope = await keeper1.post(`/api/inventory-documents/${ck.id}/receive`).send({
      version: ck.version,
      receivedDate: '2026-06-03',
      lines: [{ lineId: ck.lines[0].id, destBinId: ids.bin2A, receivedQty: 10 }],
    });
    expect(noScope.status).toBe(403);

    // ADMIN bị chặn nhận hàng
    const adminRecv = await admin.post(`/api/inventory-documents/${ck.id}/receive`).send({
      version: ck.version,
      receivedDate: '2026-06-03',
      lines: [{ lineId: ck.lines[0].id, destBinId: ids.bin2A, receivedQty: 10 }],
    });
    expect(adminRecv.status).toBe(422);

    // Ngày nhận < ngày xuất bị chặn BR-D8
    const earlyDate = await keeper2.post(`/api/inventory-documents/${ck.id}/receive`).send({
      version: ck.version,
      receivedDate: '2026-06-02',
      lines: [{ lineId: ck.lines[0].id, destBinId: ids.bin2A, receivedQty: 10 }],
    });
    expect(earlyDate.status).toBe(422);
    expect(earlyDate.body.error.code).toBe('BR-D8_RECEIVE_BEFORE_SHIP');

    // Thủ kho kho đến nhận đủ 10kg
    const rec = await keeper2.post(`/api/inventory-documents/${ck.id}/receive`).send({
      version: ck.version,
      receivedDate: '2026-06-04',
      note: 'Đã nhận đủ tại TP-01',
      lines: [{ lineId: ck.lines[0].id, destBinId: ids.bin2A, receivedQty: 10 }],
    });
    expect(rec.status).toBe(200);
    expect(rec.body.data.transferStatus).toBe('received');
    expect(rec.body.data.discrepancies).toHaveLength(0);

    // Kho đến tăng 10kg, giá = giá xuất kho đi (50.000), đang vận chuyển = 0
    expect((await staff.get(`/api/stock/available?itemId=${ids.color}&warehouseId=${ids.wh2}`)).body.data.totalQty).toBe(10);
    expect((await staff.get(`/api/stock/in-transit?itemId=${ids.color}`)).body.data.totalQty).toBe(0);
    const destLedger = db.prepare('SELECT unit_cost, value_in FROM stock_ledger WHERE document_id = ? AND qty_in_milli > 0').get(ck.id);
    expect(destLedger.unit_cost).toBe(50000);
    expect(destLedger.value_in).toBe(500000);

    // Không bỏ ghi sổ được phiếu CK đã nhận
    const unpostReceived = await accountant.post(`/api/inventory-documents/${ck.id}/unpost`).send({
      version: rec.body.data.version,
      comment: 'Thử bỏ ghi sổ CK đã nhận',
    });
    expect(unpostReceived.status).toBe(422);
    expect(unpostReceived.body.error.code).toBe('BR-CK1_ALREADY_RECEIVED');
  });

  it('nhận thiếu tạo biên bản chênh lệch → xử lý xuất hao hụt & xử lý trả về kho đi đều khớp sổ kho và in-transit về 0', async () => {
    // Trường hợp A: Xuất 10kg, nhận 7kg (thiếu 3kg) → xử lý xuất hao hụt (transfer_loss)
    const ckA = await createAndPostInvDoc(staff, keeper1, accountant, {
      docType: 'CK',
      docDate: '2026-06-05',
      reason: 'transfer',
      warehouseId: ids.wh1,
      destWarehouseId: ids.wh2,
      note: 'Chuyển 10kg màu đợt 2',
      lines: [{ itemId: ids.color, unitId: ids.kg, qty: 10, binId: ids.bin1A }],
    });
    const recA = await keeper2.post(`/api/inventory-documents/${ckA.id}/receive`).send({
      version: ckA.version,
      receivedDate: '2026-06-05',
      lines: [{ lineId: ckA.lines[0].id, destBinId: ids.bin2A, receivedQty: 7 }],
    });
    expect(recA.status).toBe(200);
    expect(recA.body.data.transferStatus).toBe('discrepancy');
    expect(recA.body.data.discrepancies).toHaveLength(1);
    const discA = recA.body.data.discrepancies[0];
    expect(discA.diffBaseQty).toBe(-3);

    // Hàng đang vận chuyển còn 3kg
    expect((await staff.get(`/api/stock/in-transit?itemId=${ids.color}`)).body.data.totalQty).toBe(3);

    // Người dùng không được lập tay XK lý do transfer_loss
    const manualLoss = await staff.post('/api/inventory-documents').send({
      docType: 'XK',
      docDate: '2026-06-05',
      reason: 'transfer_loss',
      warehouseId: ids.wh1,
      note: 'Lập tay transfer_loss phải chặn',
      lines: [{ itemId: ids.color, unitId: ids.kg, qty: 1, binId: ids.bin1A }],
    });
    expect(manualLoss.status).toBe(422);
    expect(manualLoss.body.error.code).toBe('BR-R1_SYSTEM_REASON_ONLY');

    // G3: keeper2 (chỉ có quyền wh2, không có quyền wh1) xử lý transfer_loss (tạo XK ở wh1) → bị chặn 403, không sinh phiếu, biên bản vẫn 'pending'
    const resNoWh = await keeper2.post(`/api/transfer-discrepancies/${discA.id}/resolve`).send({
      resolutionType: 'transfer_loss',
      note: 'Thủ kho kho đến không có quyền kho đi phải bị chặn',
    });
    expect(resNoWh.status).toBe(403);
    const discStillPending = (await keeper1.get(`/api/transfer-discrepancies?documentId=${ckA.id}`)).body.data[0];
    expect(discStillPending.status).toBe('pending');
    expect(discStillPending.resolutionDocId).toBeNull();

    // Tạo keeperAll có cả wh1 & wh2 để kiểm tra trọn vòng G3 (pending -> in_progress -> hủy về pending -> duyệt ghi sổ -> resolved)
    const keeperAll = await makeUser('keeper_all', 'Thủ kho tổng', ['STOREKEEPER'], [ids.wh1, ids.wh2, ids.whScrap]);

    // Xử lý biên bản A → biên bản chuyển 'in_progress' (KHÔNG phải 'resolved' ngay!)
    const resA1 = await keeperAll.post(`/api/transfer-discrepancies/${discA.id}/resolve`).send({
      resolutionType: 'transfer_loss',
      note: 'Tạo nháp rồi thử hủy',
    });
    expect(resA1.status).toBe(200);
    expect(resA1.body.data.discrepancy.status).toBe('in_progress');
    const draftLossAId = resA1.body.data.generatedDocument.id;

    // Hủy phiếu nháp → biên bản quay lại 'pending' (G3)
    const cancelLossA = await keeperAll.post(`/api/inventory-documents/${draftLossAId}/cancel`).send({
      version: 1,
      comment: 'Lập nhầm phương án',
    });
    expect(cancelLossA.status).toBe(200);
    const discReopened = (await keeper1.get(`/api/transfer-discrepancies?documentId=${ckA.id}`)).body.data[0];
    expect(discReopened.status).toBe('pending');
    expect(discReopened.resolutionDocId).toBeNull();

    // Xử lý lại biên bản A bằng transfer_loss → duyệt 2 cấp → ghi sổ → biên bản chuyển 'resolved'
    const resA2 = await keeperAll.post(`/api/transfer-discrepancies/${discA.id}/resolve`).send({
      resolutionType: 'transfer_loss',
      note: 'Rách bao khi vận chuyển 3kg',
    });
    expect(resA2.status).toBe(200);
    expect(resA2.body.data.discrepancy.status).toBe('in_progress');
    const lossAId = resA2.body.data.generatedDocument.id;
    const sA = await keeperAll.post(`/api/inventory-documents/${lossAId}/submit`).send({ version: 1 });
    expect(sA.status).toBe(200);
    const a1A = await keeper1.post(`/api/inventory-documents/${lossAId}/approve`).send({ version: sA.body.data.version });
    expect(a1A.status).toBe(200);
    const a2A = await accountant.post(`/api/inventory-documents/${lossAId}/approve`).send({ version: a1A.body.data.version });
    expect(a2A.status).toBe(200);

    // G3: Sau khi phiếu xử lý đã ghi sổ, biên bản mới sang 'resolved'
    const discADone = (await keeper1.get(`/api/transfer-discrepancies?documentId=${ckA.id}`)).body.data[0];
    expect(discADone.status).toBe('resolved');

    // G4: Phiếu transfer_loss KHÔNG ghi dòng nhập/xuất ảo nào vào stock_ledger / thẻ kho của kho đi!
    expect(db.prepare('SELECT COUNT(*) FROM stock_ledger WHERE document_id = ?').pluck().get(lossAId)).toBe(0);
    expect(db.prepare("SELECT COUNT(*) FROM in_transit_ledger WHERE document_id = ? AND entry_type = 'loss'").pluck().get(lossAId)).toBe(1);
    const cardWh1 = (await staff.get(`/api/reports/stock-card?itemId=${ids.color}&warehouseId=${ids.wh1}&from=2026-06-01&to=2026-06-30`)).body.data;
    expect(cardWh1.rows.some((r) => r.documentId === lossAId)).toBe(false);

    // G1 & G3: Phiếu xử lý biên bản chênh lệch đã ghi sổ KHÔNG được bỏ ghi sổ riêng lẻ
    const unpostLoss = await accountant.post(`/api/inventory-documents/${lossAId}/unpost`).send({
      version: a2A.body.data.version,
      comment: 'Thử bỏ ghi sổ phiếu xử lý biên bản',
    });
    expect(unpostLoss.status).toBe(422);
    expect(unpostLoss.body.error.code).toBe('BR-CK2_DISCREPANCY_DOC_LOCKED');

    // Trường hợp B: Xuất 10kg, nhận 6kg (thiếu 4kg) → trả về kho đi (CK ngược từ sổ vận chuyển)
    const ckB = await createAndPostInvDoc(staff, keeper1, accountant, {
      docType: 'CK',
      docDate: '2026-06-06',
      reason: 'transfer',
      warehouseId: ids.wh1,
      destWarehouseId: ids.wh2,
      note: 'Chuyển 10kg màu đợt 3',
      lines: [{ itemId: ids.color, unitId: ids.kg, qty: 10, binId: ids.bin1A }],
    });
    const recB = await keeper2.post(`/api/inventory-documents/${ckB.id}/receive`).send({
      version: ckB.version,
      receivedDate: '2026-06-06',
      lines: [{ lineId: ckB.lines[0].id, destBinId: ids.bin2A, receivedQty: 6 }],
    });
    const discB = recB.body.data.discrepancies[0];
    expect(discB.diffBaseQty).toBe(-4);

    const wh1BeforeReturn = (await staff.get(`/api/stock/available?itemId=${ids.color}&binId=${ids.bin1A}`)).body.data.totalQty;
    const resB = await keeperAll.post(`/api/transfer-discrepancies/${discB.id}/resolve`).send({
      resolutionType: 'return_transfer',
      note: 'Xe giao nhầm còn 4kg trả về kho NVL',
    });
    expect(resB.status).toBe(200);
    expect(resB.body.data.discrepancy.status).toBe('in_progress');
    const retDocId = resB.body.data.generatedDocument.id;
    const sB = await keeperAll.post(`/api/inventory-documents/${retDocId}/submit`).send({ version: 1 });
    expect(sB.status).toBe(200);
    const a1B = await keeper2.post(`/api/inventory-documents/${retDocId}/approve`).send({ version: sB.body.data.version });
    expect(a1B.status).toBe(200);
    const a2B = await accountant.post(`/api/inventory-documents/${retDocId}/approve`).send({ version: a1B.body.data.version });
    expect(a2B.status).toBe(200);
    expect(a2B.body.data.status).toBe('posted');

    const wh1AfterReturn = (await staff.get(`/api/stock/available?itemId=${ids.color}&binId=${ids.bin1A}`)).body.data.totalQty;
    expect(wh1AfterReturn).toBe(wh1BeforeReturn + 4);
    expect((await staff.get(`/api/stock/in-transit?itemId=${ids.color}`)).body.data.totalQty).toBe(0);

    // Dựng lại toàn bộ tồn từ sổ kho phải khớp 100%
    const snapBefore = db.prepare('SELECT warehouse_id, bin_id, item_id, lot_id, qty_milli FROM stock_balances ORDER BY 1,2,3,4').all();
    rebuildStockBalances();
    const snapAfter = db.prepare('SELECT warehouse_id, bin_id, item_id, lot_id, qty_milli FROM stock_balances ORDER BY 1,2,3,4').all();
    expect(snapAfter).toEqual(snapBefore);
  });

  it('G2: nhận thừa khi chuyển kho không tạo tồn ảo — tối đa bằng SL xuất, xử lý 2 hướng (CK bổ sung / trả hàng thừa ngoài sổ) và tổng tồn công ty không đổi', async () => {
    const totalCompanyColor = async () => {
      const phys = (await staff.get(`/api/stock/available?itemId=${ids.color}`)).body.data.totalQty;
      const transit = (await staff.get(`/api/stock/in-transit?itemId=${ids.color}`)).body.data.totalQty;
      return phys + transit;
    };

    const totalStart = await totalCompanyColor();
    const wh1Start = (await staff.get(`/api/stock/available?itemId=${ids.color}&warehouseId=${ids.wh1}`)).body.data.totalQty;
    const wh2Start = (await staff.get(`/api/stock/available?itemId=${ids.color}&warehouseId=${ids.wh2}`)).body.data.totalQty;

    // 1) CK xuất 5kg, kho đến thực nhận 8kg (thừa 3kg)
    const ck1 = await createAndPostInvDoc(staff, keeper1, accountant, {
      docType: 'CK',
      docDate: '2026-06-06',
      reason: 'transfer',
      warehouseId: ids.wh1,
      destWarehouseId: ids.wh2,
      note: 'Chuyển 5kg test nhận thừa 8kg',
      lines: [{ itemId: ids.color, unitId: ids.kg, qty: 5, binId: ids.bin1A }],
    });
    expect(await totalCompanyColor()).toBe(totalStart);

    const rec1 = await keeper2.post(`/api/inventory-documents/${ck1.id}/receive`).send({
      version: ck1.version,
      receivedDate: '2026-06-06',
      lines: [{ lineId: ck1.lines[0].id, destBinId: ids.bin2A, receivedQty: 8 }],
    });
    expect(rec1.status).toBe(200);
    // Kho đến chỉ tăng TỐI ĐA 5kg (KHÔNG tăng 8kg!), đang vận chuyển = 0, tổng công ty KHÔNG đổi!
    expect((await staff.get(`/api/stock/available?itemId=${ids.color}&warehouseId=${ids.wh2}`)).body.data.totalQty).toBe(wh2Start + 5);
    expect((await staff.get(`/api/stock/in-transit?itemId=${ids.color}`)).body.data.totalQty).toBe(0);
    expect(await totalCompanyColor()).toBe(totalStart);

    const disc1 = rec1.body.data.discrepancies[0];
    expect(disc1.diffBaseQty).toBe(3);

    // 2a) Hướng (a): xác nhận kho đi xuất thiếu sổ → sinh CK bổ sung 3kg (kho đi -> kho đến), duyệt 2 cấp
    const keeperAll2 = await loginAs('keeper_all', 'Password123');
    const sup = await keeperAll2.post(`/api/transfer-discrepancies/${disc1.id}/resolve`).send({
      resolutionType: 'supplement_transfer',
      note: 'Xác nhận kho đi giao dư 3kg so với phiếu',
    });
    expect(sup.status).toBe(200);
    expect(sup.body.data.discrepancy.status).toBe('in_progress');
    const supId = sup.body.data.generatedDocument.id;
    const sSup = await keeperAll2.post(`/api/inventory-documents/${supId}/submit`).send({ version: 1 });
    const a1Sup = await keeper1.post(`/api/inventory-documents/${supId}/approve`).send({ version: sSup.body.data.version });
    const a2Sup = await accountant.post(`/api/inventory-documents/${supId}/approve`).send({ version: a1Sup.body.data.version });
    expect(a2Sup.status).toBe(200);

    // Sau duyệt CK bổ sung: kho đi -8, kho đến +8, tổng công ty vẫn KHÔNG đổi, biên bản 'resolved'
    expect((await staff.get(`/api/stock/available?itemId=${ids.color}&warehouseId=${ids.wh1}`)).body.data.totalQty).toBe(wh1Start - 8);
    expect((await staff.get(`/api/stock/available?itemId=${ids.color}&warehouseId=${ids.wh2}`)).body.data.totalQty).toBe(wh2Start + 8);
    expect(await totalCompanyColor()).toBe(totalStart);
    expect((await keeper1.get(`/api/transfer-discrepancies?documentId=${ck1.id}`)).body.data[0].status).toBe('resolved');

    // 2b) Hướng (b): CK xuất 4kg, thực nhận 6kg (thừa 2kg) → trả lại hàng thừa ngoài sổ, không ghi sổ kho
    const ck2 = await createAndPostInvDoc(staff, keeper1, accountant, {
      docType: 'CK',
      docDate: '2026-06-06',
      reason: 'transfer',
      warehouseId: ids.wh1,
      destWarehouseId: ids.wh2,
      note: 'Chuyển 4kg test trả lại hàng thừa ngoài sổ',
      lines: [{ itemId: ids.color, unitId: ids.kg, qty: 4, binId: ids.bin1A }],
    });
    const rec2 = await keeper2.post(`/api/inventory-documents/${ck2.id}/receive`).send({
      version: ck2.version,
      receivedDate: '2026-06-06',
      lines: [{ lineId: ck2.lines[0].id, destBinId: ids.bin2A, receivedQty: 6 }],
    });
    const disc2 = rec2.body.data.discrepancies[0];
    const ledgerCountBefore = db.prepare('SELECT COUNT(*) FROM stock_ledger').pluck().get();
    const retPhys = await keeper2.post(`/api/transfer-discrepancies/${disc2.id}/resolve`).send({
      resolutionType: 'return_surplus_physical',
      note: 'Đã trả 2kg hàng giao nhầm trực tiếp về xe kho NVL',
    });
    expect(retPhys.status).toBe(200);
    expect(retPhys.body.data.generatedDocument).toBeNull();
    expect(retPhys.body.data.discrepancy.status).toBe('resolved');
    expect(db.prepare('SELECT COUNT(*) FROM stock_ledger').pluck().get()).toBe(ledgerCountBefore);
    expect(await totalCompanyColor()).toBe(totalStart);
  });
});

describe('GĐ4.2 – Lắp ráp / tháo dỡ (LR)', () => {
  it('gợi ý định mức lắp ráp, chặn thiếu thành phần (BR03), lắp ráp và tháo dỡ trong một transaction với đúng giá trị', async () => {
    const sug = await staff.get(`/api/suggestions/assembly-bom?itemId=${ids.kit}&qty=10`);
    expect(sug.status).toBe(200);
    expect(sug.body.data.components).toHaveLength(2);
    expect(sug.body.data.components.find((c) => c.itemId === ids.lid).qty).toBe(20);

    // Thiếu thành phần (cần 999 thân bình, chỉ có 50) → BR03_NEGATIVE_STOCK, không ghi sổ
    const ledgerCountBefore = db.prepare('SELECT COUNT(*) FROM stock_ledger').pluck().get();
    const shortage = await staff.post('/api/inventory-documents').send({
      docType: 'LR',
      docDate: '2026-06-07',
      reason: 'assembly',
      warehouseId: ids.wh1,
      note: 'Lắp vượt tồn thành phần',
      lines: [
        { lineRole: 'component', itemId: ids.body, unitId: ids.cai, qty: 999, binId: ids.bin1A },
        { lineRole: 'finished', itemId: ids.kit, unitId: ids.bo, qty: 999, binId: ids.bin1B },
      ],
    });
    expect(shortage.status).toBe(422);
    expect(shortage.body.error.code).toBe('BR03_NEGATIVE_STOCK');
    expect(db.prepare('SELECT COUNT(*) FROM stock_ledger').pluck().get()).toBe(ledgerCountBefore);

    // Lắp ráp 10 bộ = 10 thân (15.000) + 20 nắp (5.000) = 250.000 → giá bộ = 25.000/bộ
    const asm = await createAndPostInvDoc(staff, keeper1, accountant, {
      docType: 'LR',
      docDate: '2026-06-07',
      reason: 'assembly',
      warehouseId: ids.wh1,
      note: 'Lắp ráp 10 bộ bình',
      lines: [
        { lineRole: 'component', itemId: ids.body, unitId: ids.cai, qty: 10, binId: ids.bin1A },
        { lineRole: 'component', itemId: ids.lid, unitId: ids.cai, qty: 20, binId: ids.bin1A },
        { lineRole: 'finished', itemId: ids.kit, unitId: ids.bo, qty: 10, binId: ids.bin1B },
      ],
    });
    expect(asm.status).toBe('posted');
    expect((await staff.get(`/api/stock/available?itemId=${ids.body}&warehouseId=${ids.wh1}`)).body.data.totalQty).toBe(40);
    expect((await staff.get(`/api/stock/available?itemId=${ids.lid}&warehouseId=${ids.wh1}`)).body.data.totalQty).toBe(80);
    expect((await staff.get(`/api/stock/available?itemId=${ids.kit}&warehouseId=${ids.wh1}`)).body.data.totalQty).toBe(10);
    const kitLedger = db.prepare('SELECT unit_cost, value_in FROM stock_ledger WHERE document_id = ? AND item_id = ?').get(asm.id, ids.kit);
    expect(kitLedger.value_in).toBe(250000);
    expect(kitLedger.unit_cost).toBe(25000);

    // Tháo dỡ 4 bộ → bộ giảm 4 (còn 6), thân tăng 4 (44), nắp tăng 8 (88)
    const dis = await createAndPostInvDoc(staff, keeper1, accountant, {
      docType: 'LR',
      docDate: '2026-06-08',
      reason: 'disassembly',
      warehouseId: ids.wh1,
      note: 'Tháo dỡ 4 bộ bình',
      lines: [
        { lineRole: 'finished', itemId: ids.kit, unitId: ids.bo, qty: 4, binId: ids.bin1B },
        { lineRole: 'component', itemId: ids.body, unitId: ids.cai, qty: 4, binId: ids.bin1A },
        { lineRole: 'component', itemId: ids.lid, unitId: ids.cai, qty: 8, binId: ids.bin1A },
      ],
    });
    expect(dis.status).toBe('posted');
    expect((await staff.get(`/api/stock/available?itemId=${ids.kit}&warehouseId=${ids.wh1}`)).body.data.totalQty).toBe(6);
    expect((await staff.get(`/api/stock/available?itemId=${ids.body}&warehouseId=${ids.wh1}`)).body.data.totalQty).toBe(44);
    expect((await staff.get(`/api/stock/available?itemId=${ids.lid}&warehouseId=${ids.wh1}`)).body.data.totalQty).toBe(88);
  });
});

describe('GĐ4.3 – Lệnh sản xuất (LSX) trọn vòng, vượt định mức, đóng lệnh & truy xuất lô', () => {
  it('chạy trọn vòng LSX: cấu hình duyệt → lập → duyệt → xuất NVL 2 lần có lô + phế liệu tái chế + vượt ĐM → nhập TP tự sinh lô → nhập phế liệu → trả NVL thừa → đóng lệnh → báo cáo ĐM–TT & truy xuất lô', async () => {
    // 1. Tạo LSX cho 500 hộp (ĐM = 100kg PP + 5kg màu)
    const created = await prodUser.post('/api/production-orders').send({
      docDate: '2026-06-10',
      postingDate: '2026-06-10',
      itemId: ids.box,
      plannedQty: 500,
      materialWarehouseId: ids.wh1,
      finishedWarehouseId: ids.wh2,
      note: 'Lệnh sản xuất 500 hộp nhựa 5L',
    });
    expect(created.status).toBe(201);
    const po = created.body.data;
    expect(po.docNo).toMatch(/^LSX2026-/);
    expect(po.materials.find((m) => m.itemId === ids.resin).bomBaseQty).toBe(100);
    expect(po.materials.find((m) => m.itemId === ids.color).bomBaseQty).toBe(5);

    // 2. Mặc định approval_configs cho PRODUCTION_ORDER để trống → duyệt phải báo APPROVAL_NOT_CONFIGURED
    const sub1 = await prodUser.post(`/api/production-orders/${po.id}/submit`).send({ version: po.version });
    expect(sub1.status).toBe(200);
    const unconfigured = await prodApprover.post(`/api/production-orders/${po.id}/approve`).send({ version: sub1.body.data.version });
    expect(unconfigured.status).toBe(422);
    expect(unconfigured.body.error.code).toBe('APPROVAL_NOT_CONFIGURED');

    // 3. Cấu hình duyệt LSX: Cấp 1 = PRODUCTION, Cấp 2 = BOD
    const cfgRes = await admin.put('/api/approval-configs').send({
      items: [
        { docType: 'PRODUCTION_ORDER', level: 1, roleId: ids.roleProd },
        { docType: 'PRODUCTION_ORDER', level: 2, roleId: ids.roleBod },
      ],
    });
    expect(cfgRes.status).toBe(200);

    // ADMIN không được duyệt, người lập không được tự duyệt
    expect((await prodUser.post(`/api/production-orders/${po.id}/approve`).send({ version: sub1.body.data.version })).status).toBe(422);
    expect((await admin.post(`/api/production-orders/${po.id}/approve`).send({ version: sub1.body.data.version })).status).toBe(422);

    // Danh sách chờ duyệt của prodApprover phải có LSX này
    const pendProd = (await prodApprover.get('/api/approvals/pending')).body.data;
    expect(pendProd.some((x) => x.docType === 'LSX' && x.id === po.id)).toBe(true);

    // Duyệt cấp 1 & cấp 2
    const ap1 = await prodApprover.post(`/api/production-orders/${po.id}/approve`).send({ version: sub1.body.data.version, comment: 'Đủ định mức' });
    expect(ap1.status).toBe(200);
    expect(ap1.body.data.status).toBe('pending_l2');
    const ap2 = await bod.post(`/api/production-orders/${po.id}/approve`).send({ version: ap1.body.data.version, comment: 'Duyệt sản xuất' });
    expect(ap2.status).toBe(200);
    expect(ap2.body.data.status).toBe('approved');
    let curVersion = ap2.body.data.version;

    // 4. Xuất NVL lần 1 (60kg lô LO-HN-01 + 5kg hạt màu)
    await createAndPostInvDoc(staff, keeper1, accountant, {
      docType: 'XK',
      docDate: '2026-06-11',
      reason: 'production_material',
      warehouseId: ids.wh1,
      sourceType: 'LSX',
      sourceId: po.id,
      note: 'Xuất NVL đợt 1',
      lines: [
        { itemId: ids.resin, unitId: ids.kg, qty: 60, lotId: ids.lotResin1, binId: ids.bin1A },
        { itemId: ids.color, unitId: ids.kg, qty: 5, binId: ids.bin1A },
      ],
    });

    // 5. Xuất NVL lần 2 vượt định mức (50kg lô LO-HN-02 → tổng 110kg > 100kg ĐM)
    // Thiếu overBomReason → bị chặn BR-SX1_OVER_BOM_REASON_REQUIRED
    const overNoReason = await staff.post('/api/inventory-documents').send({
      docType: 'XK',
      docDate: '2026-06-11',
      reason: 'production_material',
      warehouseId: ids.wh1,
      sourceType: 'LSX',
      sourceId: po.id,
      note: 'Xuất NVL đợt 2 vượt ĐM thiếu lý do',
      lines: [{ itemId: ids.resin, unitId: ids.kg, qty: 50, lotId: ids.lotResin2, binId: ids.bin1A }],
    });
    expect(overNoReason.status).toBe(422);
    expect(overNoReason.body.error.code).toBe('BR-SX1_OVER_BOM_REASON_REQUIRED');

    // Có overBomReason → cho lưu, trả cảnh báo BR-SX1_OVER_BOM, và duyệt ghi sổ thành công
    const overCreate = await staff.post('/api/inventory-documents').send({
      docType: 'XK',
      docDate: '2026-06-11',
      reason: 'production_material',
      warehouseId: ids.wh1,
      sourceType: 'LSX',
      sourceId: po.id,
      note: 'Xuất NVL đợt 2 có lý do vượt',
      lines: [
        {
          itemId: ids.resin,
          unitId: ids.kg,
          qty: 50,
          lotId: ids.lotResin2,
          binId: ids.bin1A,
          overBomReason: 'Hao hụt chạy thử khuôn mới 10kg',
        },
      ],
    });
    expect(overCreate.status).toBe(201);
    expect(overCreate.body.data.warnings.some((w) => w.code === 'BR-SX1_OVER_BOM')).toBe(true);
    const s2 = await staff.post(`/api/inventory-documents/${overCreate.body.data.id}/submit`).send({ version: overCreate.body.data.version });
    const a12 = await keeper1.post(`/api/inventory-documents/${overCreate.body.data.id}/approve`).send({ version: s2.body.data.version });
    const a22 = await accountant.post(`/api/inventory-documents/${overCreate.body.data.id}/approve`).send({ version: a12.body.data.version });
    expect(a22.status).toBe(200);

    // 5b. Xuất phế liệu nghiền lại từ kho phế liệu làm NVL cho LSX (cho phép)
    await createAndPostInvDoc(staff, keeper1, accountant, {
      docType: 'XK',
      docDate: '2026-06-11',
      reason: 'production_material',
      warehouseId: ids.whScrap,
      sourceType: 'LSX',
      sourceId: po.id,
      note: 'Xuất 5kg phế liệu nghiền lại',
      lines: [{ itemId: ids.scrap, unitId: ids.kg, qty: 5, binId: ids.binScrap, overBomReason: 'Bổ sung nhựa tái chế' }],
    });

    // 6. Nhập thành phẩm (bỏ trống lô → tự sinh `<số LSX>-01`, giá kế hoạch = 25.000)
    const nkFin = await createAndPostInvDoc(staff, keeper2, accountant, {
      docType: 'NK',
      docDate: '2026-06-12',
      reason: 'production_finished',
      warehouseId: ids.wh2,
      sourceType: 'LSX',
      sourceId: po.id,
      note: 'Nhập 495 hộp thành phẩm',
      lines: [{ itemId: ids.box, unitId: ids.cai, qty: 495, binId: ids.bin2A }],
    });
    expect(nkFin.lines[0].lotNo).toBe(`${po.docNo}-01`);
    expect(nkFin.lines[0].unitCost).toBe(25000);
    const finishedLotId = nkFin.lines[0].lotId;

    // 7. Nhập phế liệu vào kho phế liệu
    await createAndPostInvDoc(staff, keeper1, accountant, {
      docType: 'NK',
      docDate: '2026-06-12',
      reason: 'production_scrap',
      warehouseId: ids.whScrap,
      sourceType: 'LSX',
      sourceId: po.id,
      note: 'Nhập 4kg phế liệu ba via',
      lines: [{ itemId: ids.scrap, unitId: ids.kg, qty: 4, binId: ids.binScrap }],
    });

    // 8. Trả NVL thừa (3kg lô LO-HN-02 về kho NVL)
    await createAndPostInvDoc(staff, keeper1, accountant, {
      docType: 'NK',
      docDate: '2026-06-12',
      reason: 'material_return',
      warehouseId: ids.wh1,
      sourceType: 'LSX',
      sourceId: po.id,
      note: 'Trả 3kg hạt nhựa thừa',
      lines: [{ itemId: ids.resin, unitId: ids.kg, qty: 3, lotId: ids.lotResin2, binId: ids.bin1A, unitCost: 32000 }],
    });

    // 9. Thử đóng lệnh khi còn 1 phiếu nháp → bị chặn BR16_OPEN_DOCS_EXIST
    const draftExtra = (
      await staff.post('/api/inventory-documents').send({
        docType: 'NK',
        docDate: '2026-06-12',
        reason: 'production_scrap',
        warehouseId: ids.whScrap,
        sourceType: 'LSX',
        sourceId: po.id,
        note: 'Phiếu nháp đang treo',
        lines: [{ itemId: ids.scrap, unitId: ids.kg, qty: 1, binId: ids.binScrap }],
      })
    ).body.data;
    const closeBlocked = await prodUser.post(`/api/production-orders/${po.id}/close`).send({ version: curVersion });
    expect(closeBlocked.status).toBe(422);
    expect(closeBlocked.body.error.code).toBe('BR16_OPEN_DOCS_EXIST');

    // Hủy phiếu nháp đang treo rồi đóng lệnh thành công
    await staff.post(`/api/inventory-documents/${draftExtra.id}/cancel`).send({ version: draftExtra.version, comment: 'Không cần nữa' });
    const closed = await prodUser.post(`/api/production-orders/${po.id}/close`).send({ version: curVersion, comment: 'Hoàn tất lệnh' });
    expect(closed.status).toBe(200);
    expect(closed.body.data.status).toBe('closed');

    // Sau khi đóng lệnh không lập thêm được phiếu (BR16)
    const afterClose = await staff.post('/api/inventory-documents').send({
      docType: 'XK',
      docDate: '2026-06-13',
      reason: 'production_material',
      warehouseId: ids.wh1,
      sourceType: 'LSX',
      sourceId: po.id,
      note: 'Xuất sau khi đóng lệnh phải chặn',
      lines: [{ itemId: ids.color, unitId: ids.kg, qty: 1, binId: ids.bin1A, overBomReason: 'test' }],
    });
    expect(afterClose.status).toBe(422);
    expect(afterClose.body.error.code).toBe('BR16_PRODUCTION_ORDER_CLOSED');

    // 10. Báo cáo định mức – thực tế chính xác: PP ĐM=100, xuất=110, trả=3, thực dùng=107, lệch=+7
    const variance = (await prodUser.get(`/api/production-orders/${po.id}/variance`)).body.data;
    const resinVar = variance.materials.find((m) => m.itemId === ids.resin);
    expect(resinVar).toMatchObject({ bomBaseQty: 100, issuedQty: 110, returnedQty: 3, netUsedQty: 107, varianceQty: 7 });
    expect(resinVar.overBomReasons.some((x) => x.reason.includes('Hao hụt chạy thử khuôn mới'))).toBe(true);
    expect(variance.order.finishedQty).toBe(495);
    expect(variance.order.scrapQty).toBe(4);

    // 11. Truy xuất nguồn gốc lô TP → LSX → 2 lô hạt nhựa (LO-HN-01, LO-HN-02)
    const traceFin = (await prodUser.get(`/api/lots/${finishedLotId}/trace`)).body.data;
    expect(traceFin.productionOrder.docNo).toBe(po.docNo);
    const matLotNos = traceFin.materialLots.map((m) => m.lotNo).filter(Boolean);
    expect(matLotNos).toContain('LO-HN-01');
    expect(matLotNos).toContain('LO-HN-02');

    // Truy xuôi từ lô hạt nhựa LO-HN-01 → thấy LSX & lô TP
    const traceRaw = (await prodUser.get(`/api/lots/${ids.lotResin1}/trace`)).body.data;
    expect(traceRaw.usedInOrders.some((o) => o.orderDocNo === po.docNo && o.producedLots.some((pl) => pl.lotNo === `${po.docNo}-01`))).toBe(true);

    // Quét QR LSX
    const scanPo = await prodUser.get('/api/scan/' + encodeURIComponent(`DOC:${po.docNo}`));
    expect(scanPo.status).toBe(200);
    expect(scanPo.body.data).toMatchObject({ type: 'document', docType: 'LSX', id: po.id });

    // G5: Nhập thành phẩm / phế liệu / trả NVL thừa / xuất NVL sản xuất lập tay không gắn LSX → BR-SX2_PRODUCTION_ORDER_REQUIRED
    for (const [docType, reason, whId, binId, itemId, unitId, extra] of [
      ['NK', 'production_finished', ids.wh2, ids.bin2A, ids.box, ids.cai, { newLot: { lotNo: 'TAY-01' } }],
      ['NK', 'production_scrap', ids.whScrap, ids.binScrap, ids.scrap, ids.kg, {}],
      ['NK', 'material_return', ids.wh1, ids.bin1A, ids.color, ids.kg, { unitCost: 50000 }],
      ['XK', 'production_material', ids.wh1, ids.bin1A, ids.color, ids.kg, {}],
    ]) {
      const noLsx = await staff.post('/api/inventory-documents').send({
        docType,
        docDate: '2026-06-14',
        reason,
        warehouseId: whId,
        note: `Lập tay ${reason} không LSX phải chặn`,
        lines: [{ itemId, unitId, qty: 1, binId, ...extra }],
      });
      expect(noLsx.status, reason).toBe(422);
      expect(noLsx.body.error.code, reason).toBe('BR-SX2_PRODUCTION_ORDER_REQUIRED');
    }
  });
});

describe('GĐ4.4 – Kiểm kê kho (KK), khóa BR-K1, nhập tay & Excel, duyệt 2 cấp tự ghi sổ thừa/thiếu', () => {
  it('chụp tồn → khóa BR-K1 → nhập số đếm tay & Excel → bắt buộc nguyên nhân chênh lệch → duyệt Hội đồng & BGĐ tự sinh NK thừa / XK thiếu', async () => {
    // 1. Chặn lập tay lý do kiểm kê
    const manualSurplus = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-06-20',
      reason: 'stocktake_surplus',
      warehouseId: ids.wh1,
      note: 'Lập tay thừa kiểm kê phải chặn',
      lines: [{ itemId: ids.color, unitId: ids.kg, qty: 1, binId: ids.bin1A, unitCost: 50000 }],
    });
    expect(manualSurplus.status).toBe(422);
    expect(manualSurplus.body.error.code).toBe('BR-R1_SYSTEM_REASON_ONLY');

    // 2. Thủ kho lập phiếu kiểm kê phạm vi ô NVL-01 tại ngày chốt 2026-06-20
    const created = await keeper1.post('/api/stocktakes').send({
      docDate: '2026-06-20',
      postingDate: '2026-06-20',
      warehouseId: ids.wh1,
      scopeType: 'bin',
      scopeId: ids.bin1A,
      note: 'Kiểm kê định kỳ ô NVL-01 ngày 20/06',
    });
    expect(created.status).toBe(201);
    const st0 = created.body.data;
    expect(st0.docNo).toMatch(/^KK2026-/);

    // 3. Chụp tồn sổ sách
    const snap = await keeper1.post(`/api/stocktakes/${st0.id}/snapshot`).send({ version: st0.version });
    expect(snap.status).toBe(200);
    const st1 = snap.body.data;
    expect(st1.status).toBe('counting');
    expect(st1.lines.length).toBeGreaterThanOrEqual(3);

    // 4. Trong lúc kiểm kê chưa xong, ghi sổ phiếu chạm ô NVL-01 với ngày HT <= 2026-06-20 bị chặn BR-K1
    const blockedDoc = (
      await staff.post('/api/inventory-documents').send({
        docType: 'NK',
        docDate: '2026-06-20',
        postingDate: '2026-06-20',
        reason: 'other',
        warehouseId: ids.wh1,
        note: 'Nhập vào ô đang kiểm kê ngày <= chốt',
        lines: [{ itemId: ids.color, unitId: ids.kg, qty: 2, binId: ids.bin1A, unitCost: 50000 }],
      })
    ).body.data;
    const bs = await staff.post(`/api/inventory-documents/${blockedDoc.id}/submit`).send({ version: blockedDoc.version });
    const ba1 = await keeper1.post(`/api/inventory-documents/${blockedDoc.id}/approve`).send({ version: bs.body.data.version });
    const ba2 = await accountant.post(`/api/inventory-documents/${blockedDoc.id}/approve`).send({ version: ba1.body.data.version });
    expect(ba2.status).toBe(422);
    expect(ba2.body.error.code).toBe('BR-K1_STOCKTAKE_IN_PROGRESS');

    // Phiếu ngày HT > 2026-06-20 vẫn được ghi sổ bình thường
    const afterCutoffDoc = await createAndPostInvDoc(staff, keeper1, accountant, {
      docType: 'NK',
      docDate: '2026-06-21',
      postingDate: '2026-06-21',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Nhập sau thời điểm chốt 21/06',
      lines: [{ itemId: ids.color, unitId: ids.kg, qty: 2, binId: ids.bin1A, unitCost: 50000 }],
    });
    expect(afterCutoffDoc.status).toBe('posted');

    // 5. Nhập số đếm bằng tay trước (tạo chênh lệch thiếu 2kg cho HM-XANH, thừa 3 cái cho LK-THAN, còn lại khớp)
    const colorLine = st1.lines.find((l) => l.itemId === ids.color);
    const bodyLine = st1.lines.find((l) => l.itemId === ids.body);
    const manualLines = st1.lines.map((l) => ({
      lineId: l.id,
      binId: l.binId,
      itemId: l.itemId,
      lotId: l.lotId,
      countedQty: l.id === colorLine.id ? colorLine.bookQty - 2 : l.id === bodyLine.id ? bodyLine.bookQty + 3 : l.bookQty,
      reason: '',
      resolution: '',
    }));
    const cnt1 = await keeper1.put(`/api/stocktakes/${st1.id}/counts`).send({ version: st1.version, lines: manualLines });
    expect(cnt1.status).toBe(200);
    expect(cnt1.body.data.lines.find((l) => l.itemId === ids.color).diffQty).toBe(-2);
    expect(cnt1.body.data.lines.find((l) => l.itemId === ids.body).diffQty).toBe(3);

    // Gửi duyệt khi thiếu nguyên nhân / hướng xử lý → bị chặn BR-K2_DIFF_REASON_REQUIRED
    const subNoReason = await keeper1.post(`/api/stocktakes/${st1.id}/submit`).send({ version: cnt1.body.data.version });
    expect(subNoReason.status).toBe(422);
    expect(subNoReason.body.error.code).toBe('BR-K2_DIFF_REASON_REQUIRED');

    // 6. Nhập lại số đếm + nguyên nhân & hướng xử lý qua Excel `stocktake-counts`
    const xlsxBuf = await makeStocktakeExcel([
      ['NVL-01', 'HM-XANH', '', colorLine.bookQty - 2, 'Hao hụt cân đong', 'Điều chỉnh giảm tồn kho'],
      ['NVL-01', 'LK-THAN', '', bodyLine.bookQty + 3, 'Nhập sót từ xưởng', 'Điều chỉnh tăng tồn kho'],
    ]);
    const valRes = await keeper1
      .post(`/api/imports/stocktake-counts/validate?stocktakeId=${st1.id}`)
      .attach('file', xlsxBuf, 'dem-kiem-ke.xlsx');
    expect(valRes.status).toBe(200);
    expect(valRes.body.data.errorCount).toBe(0);

    const comRes = await keeper1
      .post(`/api/imports/stocktake-counts/commit?stocktakeId=${st1.id}`)
      .attach('file', xlsxBuf, 'dem-kiem-ke.xlsx');
    expect(comRes.status).toBe(200);

    const st2 = (await keeper1.get(`/api/stocktakes/${st1.id}`)).body.data;
    expect(st2.lines.find((l) => l.itemId === ids.color).reason).toBe('Hao hụt cân đong');
    expect(st2.lines.find((l) => l.itemId === ids.body).resolution).toBe('Điều chỉnh tăng tồn kho');

    // 7. Gửi duyệt → Hội đồng kiểm kê duyệt cấp 1 → BGĐ duyệt cấp 2
    const subOk = await keeper1.post(`/api/stocktakes/${st2.id}/submit`).send({ version: st2.version });
    expect(subOk.status).toBe(200);

    // Danh sách chờ duyệt của Hội đồng KK phải có phiếu KK này
    expect((await board.get('/api/approvals/pending')).body.data.some((x) => x.docType === 'KK' && x.id === st2.id)).toBe(true);

    const colorBefore = (await staff.get(`/api/stock/available?itemId=${ids.color}&binId=${ids.bin1A}`)).body.data.totalQty;
    const bodyBefore = (await staff.get(`/api/stock/available?itemId=${ids.body}&binId=${ids.bin1A}`)).body.data.totalQty;

    const ap1 = await board.post(`/api/stocktakes/${st2.id}/approve`).send({ version: subOk.body.data.version, comment: 'Hội đồng thống nhất' });
    expect(ap1.status).toBe(200);
    expect(ap1.body.data.status).toBe('pending_l2');

    const ap2 = await bod.post(`/api/stocktakes/${st2.id}/approve`).send({ version: ap1.body.data.version, comment: 'BGĐ phê duyệt xử lý' });
    expect(ap2.status).toBe(200);
    const stPosted = ap2.body.data;
    expect(stPosted.status).toBe('posted');
    expect(stPosted.surplusDocId).toBeTruthy();
    expect(stPosted.shortageDocId).toBeTruthy();

    // Kiểm tra phiếu NK thừa & XK thiếu đã tự ghi sổ đúng ngày chốt 2026-06-20
    const nkSurplus = db.prepare('SELECT * FROM inventory_documents WHERE id = ?').get(stPosted.surplusDocId);
    const xkShortage = db.prepare('SELECT * FROM inventory_documents WHERE id = ?').get(stPosted.shortageDocId);
    expect(nkSurplus).toMatchObject({ doc_type: 'NK', reason: 'stocktake_surplus', posting_date: '2026-06-20', status: 'posted', source_type: 'KK', source_id: stPosted.id });
    expect(xkShortage).toMatchObject({ doc_type: 'XK', reason: 'stocktake_shortage', posting_date: '2026-06-20', status: 'posted', source_type: 'KK', source_id: stPosted.id });

    // G1: Phiếu thừa/thiếu sinh từ kiểm kê KHÔNG được bỏ ghi sổ riêng lẻ (BR-K2_STOCKTAKE_DOC_LOCKED)
    const unpostShortage = await accountant.post(`/api/inventory-documents/${stPosted.shortageDocId}/unpost`).send({
      version: xkShortage.version,
      comment: 'Thử bỏ ghi sổ phiếu thiếu kiểm kê',
    });
    expect(unpostShortage.status).toBe(422);
    expect(unpostShortage.body.error.code).toBe('BR-K2_STOCKTAKE_DOC_LOCKED');

    const unpostSurplus = await accountant.post(`/api/inventory-documents/${stPosted.surplusDocId}/unpost`).send({
      version: nkSurplus.version,
      comment: 'Thử bỏ ghi sổ phiếu thừa kiểm kê',
    });
    expect(unpostSurplus.status).toBe(422);
    expect(unpostSurplus.body.error.code).toBe('BR-K2_STOCKTAKE_DOC_LOCKED');

    // Tồn kho cập nhật chính xác: HM-XANH giảm 2, LK-THAN tăng 3
    expect((await staff.get(`/api/stock/available?itemId=${ids.color}&binId=${ids.bin1A}`)).body.data.totalQty).toBe(colorBefore - 2);
    expect((await staff.get(`/api/stock/available?itemId=${ids.body}&binId=${ids.bin1A}`)).body.data.totalQty).toBe(bodyBefore + 3);

    // Quét QR KK & Lịch sử chỉ đọc
    const scanKk = await keeper1.get('/api/scan/' + encodeURIComponent(`DOC:${stPosted.docNo}`));
    expect(scanKk.status).toBe(200);
    expect(scanKk.body.data).toMatchObject({ type: 'document', docType: 'KK', id: stPosted.id });

    const hist = await keeper1.get(`/api/stocktakes/${stPosted.id}/history`);
    expect(hist.status).toBe(200);
    expect(hist.body.data.timeline.some((t) => t.action === 'STOCKTAKE_SNAPSHOT')).toBe(true);
    expect(hist.body.data.timeline.some((t) => t.action === 'STOCKTAKE_COUNTS_IMPORT')).toBe(true);

    // Dựng lại toàn bộ tồn từ sổ kho cuối cùng phải khớp 100% và không đụng server/data
    const finalBefore = db.prepare('SELECT warehouse_id, bin_id, item_id, lot_id, qty_milli FROM stock_balances ORDER BY 1,2,3,4').all();
    rebuildStockBalances();
    const finalAfter = db.prepare('SELECT warehouse_id, bin_id, item_id, lot_id, qty_milli FROM stock_balances ORDER BY 1,2,3,4').all();
    expect(finalAfter).toEqual(finalBefore);

    // Kiểm tra thư mục server/data thật không bị test tạo file rác
    const realDataUploads = path.join(SERVER_ROOT, 'data', 'uploads', 'imports');
    if (fs.existsSync(realDataUploads)) {
      const files = fs.readdirSync(realDataUploads);
      expect(files.some((f) => f.includes('stocktake-counts'))).toBe(false);
    }
  });

  it('G6: chặn 2 phiếu kiểm kê đang mở cùng kho có phạm vi giao nhau (BR-K3_STOCKTAKE_OVERLAP), cho phép 2 ô rời nhau', async () => {
    // 1. Tạo & chụp tồn phiếu kiểm kê ô NVL-02
    const stBin2 = (
      await keeper1.post('/api/stocktakes').send({
        docDate: '2026-06-22',
        postingDate: '2026-06-22',
        warehouseId: ids.wh1,
        scopeType: 'bin',
        scopeId: ids.bin1B,
        note: 'Kiểm kê ô NVL-02',
      })
    ).body.data;
    const snapBin2 = await keeper1.post(`/api/stocktakes/${stBin2.id}/snapshot`).send({ version: stBin2.version });
    expect(snapBin2.status).toBe(200);

    // 2. Tạo phiếu kiểm kê toàn kho K-NVL → chụp tồn bị chặn BR-K3_STOCKTAKE_OVERLAP
    const stAll = (
      await keeper1.post('/api/stocktakes').send({
        docDate: '2026-06-22',
        postingDate: '2026-06-22',
        warehouseId: ids.wh1,
        scopeType: 'warehouse',
        note: 'Kiểm kê toàn kho trùng ô NVL-02',
      })
    ).body.data;
    const snapAllBlocked = await keeper1.post(`/api/stocktakes/${stAll.id}/snapshot`).send({ version: stAll.version });
    expect(snapAllBlocked.status).toBe(422);
    expect(snapAllBlocked.body.error.code).toBe('BR-K3_STOCKTAKE_OVERLAP');

    // 3. Tạo phiếu kiểm kê khu A (chứa ô NVL-02) → chụp tồn bị chặn BR-K3_STOCKTAKE_OVERLAP
    const stZone = (
      await keeper1.post('/api/stocktakes').send({
        docDate: '2026-06-22',
        postingDate: '2026-06-22',
        warehouseId: ids.wh1,
        scopeType: 'zone',
        scopeId: ids.z1,
        note: 'Kiểm kê khu A trùng ô NVL-02',
      })
    ).body.data;
    const snapZoneBlocked = await keeper1.post(`/api/stocktakes/${stZone.id}/snapshot`).send({ version: stZone.version });
    expect(snapZoneBlocked.status).toBe(422);
    expect(snapZoneBlocked.body.error.code).toBe('BR-K3_STOCKTAKE_OVERLAP');

    // 4. Phiếu kiểm kê ô NVL-01 (rời nhau với NVL-02) → chụp tồn được phép!
    const stBin1 = (
      await keeper1.post('/api/stocktakes').send({
        docDate: '2026-06-22',
        postingDate: '2026-06-22',
        warehouseId: ids.wh1,
        scopeType: 'bin',
        scopeId: ids.bin1A,
        note: 'Kiểm kê ô NVL-01 rời nhau',
      })
    ).body.data;
    const snapBin1 = await keeper1.post(`/api/stocktakes/${stBin1.id}/snapshot`).send({ version: stBin1.version });
    expect(snapBin1.status).toBe(200);

    // 5. Hủy cả 2 phiếu đang mở → phiếu toàn kho K-NVL chụp tồn thành công, rồi hủy gọn để không ảnh hưởng test sau
    await keeper1.post(`/api/stocktakes/${stBin2.id}/cancel`).send({ version: snapBin2.body.data.version, comment: 'Dọn test G6' });
    await keeper1.post(`/api/stocktakes/${stBin1.id}/cancel`).send({ version: snapBin1.body.data.version, comment: 'Dọn test G6' });
    const snapAllOk = await keeper1.post(`/api/stocktakes/${stAll.id}/snapshot`).send({ version: stAll.version });
    expect(snapAllOk.status).toBe(200);
    await keeper1.post(`/api/stocktakes/${stAll.id}/cancel`).send({ version: snapAllOk.body.data.version, comment: 'Dọn test G6' });
    await keeper1.post(`/api/stocktakes/${stZone.id}/cancel`).send({ version: stZone.version, comment: 'Dọn test G6' });
  });
});

describe('GĐ4.5 – Quy tắc GĐ3 áp dụng cho CK, LR, LSX, KK (version, người lập, ADMIN, lý do, khóa kỳ, TV7–TV8)', () => {
  it('kiểm tra A2 (version), B3 (chỉ người lập sửa/hủy), TV2 (bắt buộc lý do từ chối/hủy), BR08 (khóa kỳ), TV8 (lịch sử chỉ đọc)', async () => {
    // 1) LSX: thiếu version khi submit → 400; người khác sửa → BR-D7; hủy thiếu lý do → BR-D2
    const po = (
      await prodUser.post('/api/production-orders').send({
        docDate: '2026-06-25',
        itemId: ids.box,
        plannedQty: 100,
        materialWarehouseId: ids.wh1,
        finishedWarehouseId: ids.wh2,
        note: 'LSX kiểm tra quy tắc GĐ3',
      })
    ).body.data;
    expect((await prodUser.post(`/api/production-orders/${po.id}/submit`).send({})).status).toBe(400);
    const otherEdit = await prodApprover.put(`/api/production-orders/${po.id}`).send({
      docDate: '2026-06-25',
      itemId: ids.box,
      plannedQty: 120,
      materialWarehouseId: ids.wh1,
      finishedWarehouseId: ids.wh2,
      note: 'Người khác sửa phải chặn',
      version: po.version,
    });
    expect(otherEdit.status).toBe(422);
    expect(otherEdit.body.error.code).toBe('BR-D7_NOT_CREATOR');

    const cancelNoReason = await prodUser.post(`/api/production-orders/${po.id}/cancel`).send({ version: po.version, comment: '' });
    expect(cancelNoReason.status).toBe(422);
    expect(cancelNoReason.body.error.code).toBe('BR-D2_REASON_REQUIRED');

    const cancelOk = await prodUser.post(`/api/production-orders/${po.id}/cancel`).send({ version: po.version, comment: 'Hủy kế hoạch' });
    expect(cancelOk.status).toBe(200);
    expect(cancelOk.body.data.status).toBe('cancelled');

    // TV8: Không có route sửa/xóa lịch sử LSX / KK
    expect((await admin.delete(`/api/production-orders/${po.id}/history`)).status).toBe(404);
    expect((await admin.put(`/api/stocktakes/1/history`).send({})).status).toBe(404);

    // 2) KK: sai version → 409, từ chối thiếu lý do → BR-D2, ADMIN duyệt → BR-D6
    const st = (
      await keeper1.post('/api/stocktakes').send({
        docDate: '2026-06-25',
        postingDate: '2026-06-25',
        warehouseId: ids.wh1,
        scopeType: 'bin',
        scopeId: ids.bin1B,
        note: 'KK kiểm tra quy tắc GĐ3',
      })
    ).body.data;
    const wrongVer = await keeper1.post(`/api/stocktakes/${st.id}/snapshot`).send({ version: 99 });
    expect(wrongVer.status).toBe(409);

    const snap = (await keeper1.post(`/api/stocktakes/${st.id}/snapshot`).send({ version: st.version })).body.data;
    const cnt = (
      await keeper1.put(`/api/stocktakes/${st.id}/counts`).send({
        version: snap.version,
        lines: snap.lines.map((l) => ({ lineId: l.id, binId: l.binId, itemId: l.itemId, lotId: l.lotId, countedQty: l.bookQty })),
      })
    ).body.data;
    const sub = (await keeper1.post(`/api/stocktakes/${st.id}/submit`).send({ version: cnt.version })).body.data;

    // ADMIN không được duyệt KK
    const admAp = await admin.post(`/api/stocktakes/${st.id}/approve`).send({ version: sub.version });
    expect(admAp.status).toBe(422);
    expect(admAp.body.error.code).toBe('BR-D6_ADMIN_CANNOT_APPROVE');

    // Từ chối thiếu lý do → BR-D2
    const rejNoReason = await board.post(`/api/stocktakes/${st.id}/reject`).send({ version: sub.version, comment: '' });
    expect(rejNoReason.status).toBe(422);
    expect(rejNoReason.body.error.code).toBe('BR-D2_REASON_REQUIRED');

    // Từ chối có lý do → quay về counting, rồi hủy có lý do để gỡ khóa BR-K1
    const rejOk = await board.post(`/api/stocktakes/${st.id}/reject`).send({ version: sub.version, comment: 'Đếm lại' });
    expect(rejOk.status).toBe(200);
    expect(rejOk.body.data.status).toBe('counting');
    const stCancel = await keeper1.post(`/api/stocktakes/${st.id}/cancel`).send({ version: rejOk.body.data.version, comment: 'Hoãn kiểm kê' });
    expect(stCancel.status).toBe(200);

    // 3) BR08 khóa kỳ chặn lập CK, LR, LSX, KK trong kỳ đã khóa (2026-04)
    db.prepare("INSERT OR IGNORE INTO periods (year, month, lock_status) VALUES (2026, 4, 'locked')").run();
    db.prepare("UPDATE periods SET lock_status = 'locked' WHERE year = 2026 AND month = 4").run();
    const lockedPo = await prodUser.post('/api/production-orders').send({
      docDate: '2026-04-10',
      itemId: ids.box,
      plannedQty: 10,
      materialWarehouseId: ids.wh1,
      finishedWarehouseId: ids.wh2,
      note: 'Kỳ khóa',
    });
    expect(lockedPo.status).toBe(422);
    expect(lockedPo.body.error.code).toBe('BR08_PERIOD_LOCKED');

    const lockedSt = await keeper1.post('/api/stocktakes').send({
      docDate: '2026-04-10',
      warehouseId: ids.wh1,
      scopeType: 'warehouse',
      note: 'Kỳ khóa',
    });
    expect(lockedSt.status).toBe(422);
    expect(lockedSt.body.error.code).toBe('BR08_PERIOD_LOCKED');
  });
});
