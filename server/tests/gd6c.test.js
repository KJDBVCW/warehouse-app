import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { openDb, closeDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { runSeed } from '../src/db/seed.js';
import { createApp } from '../src/app.js';
import { buildDocumentListWorkbook } from '../src/modules/documents/routes.js';
import { SERVER_ROOT } from '../src/config/index.js';

let app;
let db;
let admin;
let staff;
let keeper;
let accountant;
let bod;
let poOnlyUser;
let invOnlyUser;
let bothPurchaseUser;
let salesOnlyUser;
let bothSalesUser;
let wh3OnlyUser;

const ids = {};
let dataSnapshotBefore = [];

function snapshotServerData() {
  const dataDir = path.join(SERVER_ROOT, 'data');
  if (!fs.existsSync(dataDir)) return [];
  const walk = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) return walk(full);
      if (/\.sqlite-(wal|shm|journal)$/i.test(e.name)) return [];
      const st = fs.statSync(full);
      return [`${path.relative(dataDir, full)}:${st.size}:${st.mtimeMs}`];
    });
  return walk(dataDir).sort();
}

async function loginAs(username, password) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ username, password });
  expect(res.status, `login ${username}`).toBe(200);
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

async function setExactRolePerms(roleCode, perms) {
  const roles = (await admin.get('/api/roles')).body.data;
  const role = roles.find((r) => r.code === roleCode);
  const r = await admin.put(`/api/roles/${role.id}/permissions`).send({ permissions: perms });
  expect(r.status).toBe(200);
  return role;
}

async function createAndPostInvDoc(creator, l1, l2, payload) {
  const c = await creator.post('/api/inventory-documents').send(payload);
  expect(c.status, JSON.stringify(c.body)).toBe(201);
  const sub = await creator.post(`/api/inventory-documents/${c.body.data.id}/submit`).send({ version: c.body.data.version });
  expect(sub.status, JSON.stringify(sub.body)).toBe(200);
  const a1 = await l1.post(`/api/inventory-documents/${c.body.data.id}/approve`).send({ version: sub.body.data.version });
  expect(a1.status, JSON.stringify(a1.body)).toBe(200);
  const a2 = await l2.post(`/api/inventory-documents/${c.body.data.id}/approve`).send({ version: a1.body.data.version });
  expect(a2.status, JSON.stringify(a2.body)).toBe(200);
  expect(a2.body.data.status).toBe('posted');
  return a2.body.data;
}

beforeAll(async () => {
  dataSnapshotBefore = snapshotServerData();
  db = openDb(':memory:');
  runMigrations(db);
  runSeed(db, { adminPassword: 'AdminPassword1' });
  app = createApp();
  admin = await loginAs('admin', 'AdminPassword1');

  // 1. Kho, khu, ô
  ids.wh1 = (await admin.post('/api/warehouses').send({ code: 'K1-6C', name: 'Kho NVL 6C', type: 'raw' })).body.data.id;
  ids.wh2 = (await admin.post('/api/warehouses').send({ code: 'K2-6C', name: 'Kho TP 6C', type: 'finished' })).body.data.id;
  ids.wh3 = (await admin.post('/api/warehouses').send({ code: 'K3-6C', name: 'Kho Riêng 6C', type: 'goods' })).body.data.id;
  ids.z1 = (await admin.post('/api/zones').send({ warehouseId: ids.wh1, code: 'Z1', name: 'Khu 1', type: 'storage' })).body.data.id;
  ids.z2 = (await admin.post('/api/zones').send({ warehouseId: ids.wh2, code: 'Z2', name: 'Khu 2', type: 'storage' })).body.data.id;
  ids.z3 = (await admin.post('/api/zones').send({ warehouseId: ids.wh3, code: 'Z3', name: 'Khu 3', type: 'storage' })).body.data.id;
  ids.bin1 = (await admin.post('/api/bins').send({ zoneId: ids.z1, code: 'A-01' })).body.data.id;
  ids.bin2 = (await admin.post('/api/bins').send({ zoneId: ids.z2, code: 'B-01' })).body.data.id;
  ids.bin3 = (await admin.post('/api/bins').send({ zoneId: ids.z3, code: 'C-01' })).body.data.id;

  // 2. ĐVT, mặt hàng, BOM, đối tác
  ids.kg = (await admin.post('/api/units').send({ code: 'KG', name: 'Kilogram' })).body.data.id;
  ids.cai = (await admin.post('/api/units').send({ code: 'CAI', name: 'Cái' })).body.data.id;

  ids.itemRaw = (
    await admin.post('/api/items').send({
      code: 'HAT-PP-6C',
      name: 'Hạt nhựa PP chuẩn 6C',
      itemType: 'raw',
      baseUnitId: ids.kg,
      lotTracked: false,
      plannedCost: 25000,
    })
  ).body.data.id;

  ids.itemFin = (
    await admin.post('/api/items').send({
      code: 'CHAI-6C',
      name: 'Chai nhựa PET 500ml 6C',
      itemType: 'finished',
      baseUnitId: ids.cai,
      lotTracked: false,
      plannedCost: 12000,
    })
  ).body.data.id;

  const bomRes = await admin.post('/api/boms').send({
    itemId: ids.itemFin,
    bomType: 'production',
    versionNo: 1,
    baseQty: 10,
    isActive: true,
    lines: [{ itemId: ids.itemRaw, unitId: ids.kg, qty: 2 }],
  });
  expect(bomRes.status, JSON.stringify(bomRes.body)).toBe(201);

  ids.ncc = (
    await admin.post('/api/partners').send({
      code: 'NCC-6C',
      name: 'Công ty Nhựa Đầu Vào 6C',
      address: '123 Đường KCN, Bình Dương',
      isSupplier: true,
    })
  ).body.data.id;
  ids.kh = (
    await admin.post('/api/partners').send({
      code: 'KH-6C',
      name: 'Công ty Bao Bì 6C',
      address: '456 Quốc Lộ 1A, TP.HCM',
      isCustomer: true,
    })
  ).body.data.id;

  // Mở kỳ 2026-09 và 2026-10
  db.prepare("INSERT OR IGNORE INTO periods (year, month, lock_status) VALUES (2026, 9, 'open'), (2026, 10, 'open')").run();

  // 3. Cấu hình quyền cho vai trò (chỉ gán hành động hợp lệ theo catalog)
  const invFns = ['INV_RECEIPT', 'INV_ISSUE', 'INV_TRANSFER', 'INV_ASSEMBLY'];
  const allInvActions = ['view', 'create', 'update', 'cancel', 'approve', 'unpost', 'print', 'export'];

  const roleList = (await admin.get('/api/roles')).body.data;
  const roleIdOf = (code) => roleList.find((r) => r.code === code).id;

  await grantRolePerms('WH_STAFF', [
    ...invFns.flatMap((fn) => ['view', 'create', 'update', 'cancel', 'print', 'export'].map((a) => ({ functionCode: fn, action: a }))),
    ...['view', 'create', 'update', 'cancel', 'export'].map((a) => ({ functionCode: 'OPENING_BALANCE', action: a })),
    ...['PRODUCTION_ORDER', 'STOCKTAKE', 'PURCHASE_ORDER', 'SALES_ORDER', 'INVOICE'].flatMap((fn) =>
      ['view', 'create', 'update', 'cancel'].map((a) => ({ functionCode: fn, action: a })),
    ),
    { functionCode: 'REPORT', action: 'view' },
    { functionCode: 'REPORT', action: 'print' },
    { functionCode: 'REPORT', action: 'export' },
  ]);

  await grantRolePerms('STOREKEEPER', [
    ...invFns.flatMap((fn) => allInvActions.map((a) => ({ functionCode: fn, action: a }))),
    ...['view', 'create', 'update', 'cancel', 'approve', 'unpost', 'export'].map((a) => ({ functionCode: 'OPENING_BALANCE', action: a })),
    ...['PRODUCTION_ORDER', 'STOCKTAKE', 'PURCHASE_ORDER', 'SALES_ORDER'].flatMap((fn) =>
      ['view', 'approve'].map((a) => ({ functionCode: fn, action: a })),
    ),
    { functionCode: 'PRODUCTION_ORDER', action: 'run' },
    { functionCode: 'INVOICE', action: 'view' },
    { functionCode: 'REPORT', action: 'view' },
    { functionCode: 'REPORT', action: 'print' },
    { functionCode: 'REPORT', action: 'export' },
  ]);

  await grantRolePerms('WH_ACCOUNTANT', [
    ...invFns.flatMap((fn) => allInvActions.map((a) => ({ functionCode: fn, action: a }))),
    ...['view', 'create', 'update', 'cancel', 'approve', 'unpost', 'export'].map((a) => ({ functionCode: 'OPENING_BALANCE', action: a })),
    ...['PRODUCTION_ORDER', 'STOCKTAKE', 'PURCHASE_ORDER', 'SALES_ORDER'].flatMap((fn) =>
      ['view', 'create', 'update', 'approve', 'cancel'].map((a) => ({ functionCode: fn, action: a })),
    ),
    { functionCode: 'PRODUCTION_ORDER', action: 'run' },
    ...['view', 'create', 'update', 'cancel', 'export'].map((a) => ({ functionCode: 'INVOICE', action: a })),
    { functionCode: 'REPORT', action: 'view' },
    { functionCode: 'REPORT', action: 'print' },
    { functionCode: 'REPORT', action: 'export' },
  ]);

  await grantRolePerms('BOD', [
    ...invFns.flatMap((fn) => ['view', 'approve'].map((a) => ({ functionCode: fn, action: a }))),
    ...['view', 'approve'].map((a) => ({ functionCode: 'OPENING_BALANCE', action: a })),
    ...['PRODUCTION_ORDER', 'STOCKTAKE', 'PURCHASE_ORDER', 'SALES_ORDER'].flatMap((fn) =>
      ['view', 'approve'].map((a) => ({ functionCode: fn, action: a })),
    ),
    { functionCode: 'INVOICE', action: 'view' },
  ]);

  await grantRolePerms('STOCKTAKE_BOARD', [
    { functionCode: 'STOCKTAKE', action: 'view' },
    { functionCode: 'STOCKTAKE', action: 'approve' },
  ]);

  // Thiết lập quyền chính xác cho các vai trò kiểm tra phân quyền C4 & B2
  await setExactRolePerms('PURCHASER', [{ functionCode: 'PURCHASE_ORDER', action: 'view' }]);
  await setExactRolePerms('SALES', [{ functionCode: 'SALES_ORDER', action: 'view' }]);
  await setExactRolePerms('PRODUCTION', [
    { functionCode: 'INV_RECEIPT', action: 'view' },
    { functionCode: 'INV_ISSUE', action: 'view' },
  ]);

  // Cấu hình duyệt cho các loại chứng từ
  const cfgItems = [];
  for (const dt of ['PRODUCTION_ORDER', 'PURCHASE_ORDER', 'SALES_ORDER', 'OPENING_BALANCE']) {
    cfgItems.push({ docType: dt, level: 1, roleId: roleIdOf('STOREKEEPER') });
    cfgItems.push({ docType: dt, level: 2, roleId: roleIdOf('WH_ACCOUNTANT') });
  }
  const cfgPut = await admin.put('/api/approval-configs').send({ items: cfgItems });
  expect(cfgPut.status, JSON.stringify(cfgPut.body)).toBe(200);

  // 4. Tạo người dùng kiểm thử
  const mkUser = async (username, fullName, roleCodes, warehouseIds) => {
    const r = await admin.post('/api/users').send({
      username,
      fullName,
      password: 'Password123',
      roleCodes,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const uid = r.body.data.id;
    const rw = await admin.put(`/api/users/${uid}/warehouses`).send({ warehouseIds });
    expect(rw.status, JSON.stringify(rw.body)).toBe(200);
    return { id: uid, agent: await loginAs(username, 'Password123') };
  };

  const uStaff = await mkUser('staff6c', 'Nhân viên Kho 6C', ['WH_STAFF'], [ids.wh1, ids.wh2]);
  staff = uStaff.agent;
  ids.staffId = uStaff.id;

  const uKeeper = await mkUser('keeper6c', 'Thủ kho 6C', ['STOREKEEPER', 'STOCKTAKE_BOARD'], [ids.wh1, ids.wh2]);
  keeper = uKeeper.agent;

  const uAcc = await mkUser('acc6c', 'Kế toán Kho 6C', ['WH_ACCOUNTANT'], [ids.wh1, ids.wh2]);
  accountant = uAcc.agent;

  const uBod = await mkUser('bod6c', 'Ban Giám Đốc 6C', ['BOD'], [ids.wh1, ids.wh2]);
  bod = uBod.agent;

  poOnlyUser = (await mkUser('poonly6c', 'Chỉ Xem Mua Hàng', ['PURCHASER'], [ids.wh1, ids.wh2])).agent;
  invOnlyUser = (await mkUser('invonly6c', 'Chỉ Xem Kho', ['PRODUCTION'], [ids.wh1, ids.wh2])).agent;
  bothPurchaseUser = (await mkUser('bothpo6c', 'Mua Hàng + Kho', ['PURCHASER', 'PRODUCTION'], [ids.wh1, ids.wh2])).agent;
  salesOnlyUser = (await mkUser('soonly6c', 'Chỉ Xem Bán Hàng', ['SALES'], [ids.wh1, ids.wh2])).agent;
  bothSalesUser = (await mkUser('bothso6c', 'Bán Hàng + Kho', ['SALES', 'PRODUCTION'], [ids.wh1, ids.wh2])).agent;
  wh3OnlyUser = (await mkUser('wh3only6c', 'Thủ kho Kho 3', ['WH_STAFF'], [ids.wh3])).agent;

  // 5. Tạo bộ chứng từ liên kết đủ tất cả các cặp của Bảng B (GĐ6C)
  // (a) DMH → NK purchase → HD purchase + XK supplier_return
  const poC = await staff.post('/api/purchase-orders').send({
    docDate: '2026-09-01',
    postingDate: '2026-09-01',
    supplierId: ids.ncc,
    note: 'Đơn mua hạt nhựa PP cho 6C',
    lines: [{ itemId: ids.itemRaw, unitId: ids.kg, qty: 100, unitPrice: 25000, taxRate: 10 }],
  });
  expect(poC.status, JSON.stringify(poC.body)).toBe(201);
  const poSub = await staff.post(`/api/purchase-orders/${poC.body.data.id}/submit`).send({ version: poC.body.data.version });
  const poA1 = await keeper.post(`/api/purchase-orders/${poC.body.data.id}/approve`).send({ version: poSub.body.data.version });
  const poA2 = await accountant.post(`/api/purchase-orders/${poC.body.data.id}/approve`).send({ version: poA1.body.data.version });
  expect(poA2.body.data.status).toBe('approved');
  ids.dmh = poA2.body.data;

  ids.nkPurchase = await createAndPostInvDoc(staff, keeper, accountant, {
    docType: 'NK',
    docDate: '2026-09-02',
    postingDate: '2026-09-02',
    reason: 'purchase',
    warehouseId: ids.wh1,
    partnerId: ids.ncc,
    sourceType: 'DMH',
    sourceId: ids.dmh.id,
    note: 'Nhập mua lô đầu 6C',
    lines: [
      {
        itemId: ids.itemRaw,
        unitId: ids.kg,
        qty: 100,
        binId: ids.bin1,
        unitCost: 25000,
        sourceLineId: ids.dmh.lines[0].id,
      },
    ],
  });

  ids.xkReturnNcc = await createAndPostInvDoc(staff, keeper, accountant, {
    docType: 'XK',
    docDate: '2026-09-03',
    postingDate: '2026-09-03',
    reason: 'supplier_return',
    warehouseId: ids.wh1,
    partnerId: ids.ncc,
    sourceType: 'NK',
    sourceId: ids.nkPurchase.id,
    note: 'Trả hàng lỗi cho NCC 6C',
    lines: [
      {
        itemId: ids.itemRaw,
        unitId: ids.kg,
        qty: 5,
        binId: ids.bin1,
        unitCost: 25000,
        sourceLineId: ids.nkPurchase.lines[0].id,
      },
    ],
  });

  const hdMuaC = await accountant.post('/api/invoices').send({
    direction: 'purchase',
    serialNo: '1C26TAA',
    invoiceNo: '0000601',
    invoiceDate: '2026-09-04',
    postingDate: '2026-09-04',
    partnerId: ids.ncc,
    note: 'Hóa đơn mua PP 6C',
    lines: [{ itemId: ids.itemRaw, unitId: ids.kg, qty: 95, unitPrice: 25000, taxRate: 10 }],
  });
  expect(hdMuaC.status, JSON.stringify(hdMuaC.body)).toBe(201);
  const hdMuaLink = await accountant.put(`/api/invoices/${hdMuaC.body.data.id}/documents`).send({
    version: hdMuaC.body.data.version,
    documentIds: [ids.nkPurchase.id, ids.xkReturnNcc.id],
  });
  expect(hdMuaLink.status, JSON.stringify(hdMuaLink.body)).toBe(200);
  ids.hdMua = hdMuaLink.body.data;

  // (b) Phiếu điều chỉnh (TV5) trỏ về NK purchase
  ids.nkAdj = await createAndPostInvDoc(staff, keeper, accountant, {
    docType: 'NK',
    docDate: '2026-09-05',
    postingDate: '2026-09-05',
    reason: 'other',
    warehouseId: ids.wh1,
    adjustedDocumentId: ids.nkPurchase.id,
    note: 'Phiếu điều chỉnh bổ sung cho nhập mua',
    lines: [{ itemId: ids.itemRaw, unitId: ids.kg, qty: 2, binId: ids.bin1, unitCost: 25000 }],
  });

  // (c) LSX → XK NVL + NK TP
  const lsxC = await staff.post('/api/production-orders').send({
    docDate: '2026-09-06',
    postingDate: '2026-09-06',
    itemId: ids.itemFin,
    plannedQty: 20,
    materialWarehouseId: ids.wh1,
    finishedWarehouseId: ids.wh2,
    note: 'Lệnh SX chai 6C',
  });
  expect(lsxC.status, JSON.stringify(lsxC.body)).toBe(201);
  const lsxSub = await staff.post(`/api/production-orders/${lsxC.body.data.id}/submit`).send({ version: lsxC.body.data.version });
  const lsxA1 = await keeper.post(`/api/production-orders/${lsxC.body.data.id}/approve`).send({ version: lsxSub.body.data.version });
  const lsxA2 = await accountant.post(`/api/production-orders/${lsxC.body.data.id}/approve`).send({ version: lsxA1.body.data.version });
  expect(lsxA2.body.data.status).toBe('approved');
  ids.lsx = lsxA2.body.data;

  ids.xkProd = await createAndPostInvDoc(staff, keeper, accountant, {
    docType: 'XK',
    docDate: '2026-09-07',
    postingDate: '2026-09-07',
    reason: 'production_material',
    warehouseId: ids.wh1,
    sourceType: 'LSX',
    sourceId: ids.lsx.id,
    note: 'Xuất hạt nhựa cho LSX 6C',
    lines: [{ itemId: ids.itemRaw, unitId: ids.kg, qty: 4, binId: ids.bin1 }],
  });

  ids.nkProdFin = await createAndPostInvDoc(staff, keeper, accountant, {
    docType: 'NK',
    docDate: '2026-09-08',
    postingDate: '2026-09-08',
    reason: 'production_finished',
    warehouseId: ids.wh2,
    sourceType: 'LSX',
    sourceId: ids.lsx.id,
    note: 'Nhập thành phẩm từ LSX 6C',
    lines: [{ itemId: ids.itemFin, unitId: ids.cai, qty: 20, binId: ids.bin2, unitCost: 12000 }],
  });

  // (d) DBH → XK sales → HD sales + NK sales_return
  const soC = await staff.post('/api/sales-orders').send({
    docDate: '2026-09-09',
    postingDate: '2026-09-09',
    customerId: ids.kh,
    note: 'Đơn bán chai nhựa 6C',
    lines: [{ itemId: ids.itemFin, unitId: ids.cai, qty: 10, unitPrice: 18000, taxRate: 10 }],
  });
  expect(soC.status, JSON.stringify(soC.body)).toBe(201);
  const soSub = await staff.post(`/api/sales-orders/${soC.body.data.id}/submit`).send({ version: soC.body.data.version });
  const soA1 = await keeper.post(`/api/sales-orders/${soC.body.data.id}/approve`).send({ version: soSub.body.data.version });
  const soA2 = await accountant.post(`/api/sales-orders/${soC.body.data.id}/approve`).send({ version: soA1.body.data.version });
  expect(soA2.body.data.status).toBe('approved');
  ids.dbh = soA2.body.data;

  ids.xkSales = await createAndPostInvDoc(staff, keeper, accountant, {
    docType: 'XK',
    docDate: '2026-09-10',
    postingDate: '2026-09-10',
    reason: 'sales',
    warehouseId: ids.wh2,
    partnerId: ids.kh,
    sourceType: 'DBH',
    sourceId: ids.dbh.id,
    note: 'Xuất bán chai 6C',
    lines: [
      {
        itemId: ids.itemFin,
        unitId: ids.cai,
        qty: 10,
        binId: ids.bin2,
        sourceLineId: ids.dbh.lines[0].id,
      },
    ],
  });

  ids.nkSalesReturn = await createAndPostInvDoc(staff, keeper, accountant, {
    docType: 'NK',
    docDate: '2026-09-11',
    postingDate: '2026-09-11',
    reason: 'sales_return',
    warehouseId: ids.wh2,
    partnerId: ids.kh,
    sourceType: 'XK',
    sourceId: ids.xkSales.id,
    note: 'Khách trả lại 2 chai 6C',
    lines: [
      {
        itemId: ids.itemFin,
        unitId: ids.cai,
        qty: 2,
        binId: ids.bin2,
        sourceLineId: ids.xkSales.lines[0].id,
      },
    ],
  });

  const hdBanC = await accountant.post('/api/invoices').send({
    direction: 'sales',
    serialNo: '1C26TAB',
    invoiceNo: '0000701',
    invoiceDate: '2026-09-12',
    postingDate: '2026-09-12',
    partnerId: ids.kh,
    note: 'Hóa đơn bán chai 6C',
    lines: [{ itemId: ids.itemFin, unitId: ids.cai, qty: 8, unitPrice: 18000, taxRate: 10 }],
  });
  expect(hdBanC.status, JSON.stringify(hdBanC.body)).toBe(201);
  const hdBanLink = await accountant.put(`/api/invoices/${hdBanC.body.data.id}/documents`).send({
    version: hdBanC.body.data.version,
    documentIds: [ids.xkSales.id, ids.nkSalesReturn.id],
  });
  expect(hdBanLink.status, JSON.stringify(hdBanLink.body)).toBe(200);
  ids.hdBan = hdBanLink.body.data;

  // (e) CK 2 bước → nhận thiếu → BBCL → xử lý XK hao hụt
  ids.ck = await createAndPostInvDoc(staff, keeper, accountant, {
    docType: 'CK',
    docDate: '2026-09-13',
    postingDate: '2026-09-13',
    reason: 'transfer',
    warehouseId: ids.wh1,
    destWarehouseId: ids.wh2,
    note: 'Chuyển hạt nhựa sang K2',
    lines: [{ itemId: ids.itemRaw, unitId: ids.kg, qty: 10, binId: ids.bin1 }],
  });
  const rec = await keeper.post(`/api/inventory-documents/${ids.ck.id}/receive`).send({
    version: ids.ck.version,
    receivedDate: '2026-09-14',
    note: 'Nhận thiếu 2kg do rách bao',
    lines: [{ lineId: ids.ck.lines[0].id, destBinId: ids.bin2, receivedQty: 8 }],
  });
  expect(rec.status, JSON.stringify(rec.body)).toBe(200);
  ids.bbcl = rec.body.data.discrepancies[0];

  const resolved = await keeper.post(`/api/transfer-discrepancies/${ids.bbcl.id}/resolve`).send({
    resolutionType: 'transfer_loss',
    note: 'Xuất hao hụt vận chuyển 2kg',
  });
  expect(resolved.status, JSON.stringify(resolved.body)).toBe(200);
  ids.xkLoss = resolved.body.data.generatedDocument;

  // (f) KK → duyệt 2 cấp → tự sinh NK thừa kiểm kê
  const kkC = await staff.post('/api/stocktakes').send({
    docDate: '2026-09-15',
    postingDate: '2026-09-15',
    warehouseId: ids.wh1,
    scopeType: 'warehouse',
    note: 'Kiểm kê kho NVL 6C',
  });
  expect(kkC.status, JSON.stringify(kkC.body)).toBe(201);
  const kkSnap = await staff.post(`/api/stocktakes/${kkC.body.data.id}/snapshot`).send({ version: kkC.body.data.version });
  expect(kkSnap.status, JSON.stringify(kkSnap.body)).toBe(200);
  const line0 = kkSnap.body.data.lines[0];
  const kkCnt = await staff.put(`/api/stocktakes/${kkC.body.data.id}/counts`).send({
    version: kkSnap.body.data.version,
    lines: [
      {
        binId: line0.binId,
        itemId: line0.itemId,
        countedQty: line0.bookQty + 3,
        reason: 'Kiểm đếm thừa thực tế',
        resolution: 'Nhập bổ sung thừa kiểm kê',
      },
    ],
  });
  expect(kkCnt.status, JSON.stringify(kkCnt.body)).toBe(200);
  const kkSub = await staff.post(`/api/stocktakes/${kkC.body.data.id}/submit`).send({ version: kkCnt.body.data.version });
  const kkA1 = await keeper.post(`/api/stocktakes/${kkC.body.data.id}/approve`).send({ version: kkSub.body.data.version });
  const kkA2 = await bod.post(`/api/stocktakes/${kkC.body.data.id}/approve`).send({ version: kkA1.body.data.version });
  expect(kkA2.status, JSON.stringify(kkA2.body)).toBe(200);
  expect(kkA2.body.data.status).toBe('posted');
  ids.kk = kkA2.body.data;
}, 30000);

afterAll(() => {
  closeDb();
  expect(snapshotServerData()).toEqual(dataSnapshotBefore);
});

describe('GĐ6C – Tham chiếu 2 chiều (Phần B)', () => {
  it('B1: Chuỗi Mua hàng (DMH ↔ NK purchase ↔ HD mua ↔ XK trả NCC) liên kết đầy đủ 2 chiều', async () => {
    const dmhRefs = (await staff.get(`/api/documents/DMH/${ids.dmh.id}/references`)).body.data;
    expect(dmhRefs.map((r) => r.docNo)).toEqual(
      expect.arrayContaining([ids.nkPurchase.docNo, ids.xkReturnNcc.docNo, `${ids.hdMua.serialNo}/${ids.hdMua.invoiceNo}`]),
    );
    expect(dmhRefs.every((r) => r.canOpen === true)).toBe(true);

    const nkRefs = (await staff.get(`/api/documents/NK/${ids.nkPurchase.id}/references`)).body.data;
    expect(nkRefs.map((r) => r.docNo)).toEqual(
      expect.arrayContaining([ids.dmh.docNo, ids.xkReturnNcc.docNo, `${ids.hdMua.serialNo}/${ids.hdMua.invoiceNo}`, ids.nkAdj.docNo]),
    );

    const hdRefs = (await accountant.get(`/api/documents/HD/${ids.hdMua.id}/references`)).body.data;
    expect(hdRefs.map((r) => r.docNo)).toEqual(expect.arrayContaining([ids.nkPurchase.docNo, ids.xkReturnNcc.docNo, ids.dmh.docNo]));

    const retRefs = (await staff.get(`/api/documents/XK/${ids.xkReturnNcc.id}/references`)).body.data;
    expect(retRefs.map((r) => r.docNo)).toEqual(
      expect.arrayContaining([ids.nkPurchase.docNo, `${ids.hdMua.serialNo}/${ids.hdMua.invoiceNo}`]),
    );
  });

  it('B1: Chuỗi Bán hàng (DBH ↔ XK sales ↔ HD bán ↔ NK hàng bán trả lại) liên kết đầy đủ 2 chiều', async () => {
    const dbhRefs = (await staff.get(`/api/documents/DBH/${ids.dbh.id}/references`)).body.data;
    expect(dbhRefs.map((r) => r.docNo)).toEqual(
      expect.arrayContaining([ids.xkSales.docNo, ids.nkSalesReturn.docNo, `${ids.hdBan.serialNo}/${ids.hdBan.invoiceNo}`]),
    );

    const xkRefs = (await staff.get(`/api/documents/XK/${ids.xkSales.id}/references`)).body.data;
    expect(xkRefs.map((r) => r.docNo)).toEqual(
      expect.arrayContaining([ids.dbh.docNo, ids.nkSalesReturn.docNo, `${ids.hdBan.serialNo}/${ids.hdBan.invoiceNo}`]),
    );

    const srRefs = (await staff.get(`/api/documents/NK/${ids.nkSalesReturn.id}/references`)).body.data;
    expect(srRefs.map((r) => r.docNo)).toEqual(
      expect.arrayContaining([ids.xkSales.docNo, `${ids.hdBan.serialNo}/${ids.hdBan.invoiceNo}`]),
    );
  });

  it('B1: LSX ↔ phiếu kho SX; CK ↔ BBCL ↔ phiếu xử lý; KK ↔ NK thừa kiểm kê; TV5 phiếu điều chỉnh ↔ phiếu gốc', async () => {
    const lsxRefs = (await staff.get(`/api/documents/LSX/${ids.lsx.id}/references`)).body.data;
    expect(lsxRefs.map((r) => r.docNo)).toEqual(expect.arrayContaining([ids.xkProd.docNo, ids.nkProdFin.docNo]));

    const xkProdRefs = (await staff.get(`/api/documents/XK/${ids.xkProd.id}/references`)).body.data;
    expect(xkProdRefs.map((r) => r.docNo)).toContain(ids.lsx.docNo);

    const ckRefs = (await staff.get(`/api/documents/CK/${ids.ck.id}/references`)).body.data;
    expect(ckRefs.map((r) => r.docNo)).toEqual(expect.arrayContaining([ids.bbcl.docNo, ids.xkLoss.docNo]));

    const bbclRefs = (await staff.get(`/api/documents/BBCL/${ids.bbcl.id}/references`)).body.data;
    expect(bbclRefs.map((r) => r.docNo)).toEqual(expect.arrayContaining([ids.ck.docNo, ids.xkLoss.docNo]));

    const xkLossRefs = (await staff.get(`/api/documents/XK/${ids.xkLoss.id}/references`)).body.data;
    expect(xkLossRefs.map((r) => r.docNo)).toEqual(expect.arrayContaining([ids.bbcl.docNo, ids.ck.docNo]));

    const kkRefs = (await staff.get(`/api/documents/KK/${ids.kk.id}/references`)).body.data;
    expect(kkRefs.map((r) => r.docNo)).toContain(ids.kk.surplusDocNo);

    const surplusRefs = (await staff.get(`/api/documents/NK/${ids.kk.surplusDocId}/references`)).body.data;
    expect(surplusRefs.map((r) => r.docNo)).toContain(ids.kk.docNo);

    const adjRefs = (await staff.get(`/api/documents/NK/${ids.nkAdj.id}/references`)).body.data;
    expect(adjRefs.map((r) => r.docNo)).toContain(ids.nkPurchase.docNo);
  });

  it('B2: Lọc theo quyền & quyền kho – user không có quyền vẫn thấy số chứng từ nhưng canOpen=false, id=null và bị chặn gọi trực tiếp', async () => {
    // poOnlyUser chỉ có PURCHASE_ORDER:view (không có INV_RECEIPT, INV_ISSUE, INVOICE)
    const res = await poOnlyUser.get(`/api/documents/DMH/${ids.dmh.id}/references`);
    expect(res.status).toBe(200);
    const nkRef = res.body.data.find((r) => r.docNo === ids.nkPurchase.docNo);
    const hdRef = res.body.data.find((r) => r.docNo === `${ids.hdMua.serialNo}/${ids.hdMua.invoiceNo}`);
    expect(nkRef).toBeTruthy();
    expect(nkRef.canOpen).toBe(false);
    expect(nkRef.id).toBeNull();
    expect(nkRef.denyReason).toContain('không có quyền');
    expect(hdRef).toBeTruthy();
    expect(hdRef.canOpen).toBe(false);
    expect(hdRef.id).toBeNull();

    // Gọi trực tiếp /references cho chứng từ ngoài quyền kho (wh3OnlyUser không được xem kho 1) → 403
    const denied = await wh3OnlyUser.get(`/api/documents/NK/${ids.nkPurchase.id}/references`);
    expect(denied.status).toBe(403);
  });

  it('H1: giữ riêng hóa đơn đã hủy và hóa đơn thay thế dùng cùng ký hiệu và số', async () => {
    const original = await accountant.post('/api/invoices').send({
      direction: 'purchase', serialNo: 'H1-REVIEW', invoiceNo: '0000001',
      invoiceDate: '2026-10-01', postingDate: '2026-10-01', partnerId: ids.ncc,
      lines: [{ itemId: ids.itemRaw, unitId: ids.kg, qty: 100, unitPrice: 25000, taxRate: 10 }],
    }).expect(201);
    const oldId = original.body.data.id;
    const newId = db.transaction(() => {
      // Dựng lịch sử hóa đơn trong bộ dữ liệu thử, tách khỏi hóa đơn của các ca B1.
      const insertLink = db.prepare('INSERT INTO invoice_document_links (invoice_id, document_id, created_by) VALUES (?, ?, ?)');
      insertLink.run(oldId, ids.nkPurchase.id, ids.staffId);
      db.prepare("UPDATE invoices SET status = 'cancelled' WHERE id = ?").run(oldId);
      const replacement = db.prepare(`
        INSERT INTO invoices (direction, serial_no, invoice_no, invoice_date, posting_date, partner_id, created_by)
        SELECT direction, serial_no, invoice_no, invoice_date, posting_date, partner_id, created_by FROM invoices WHERE id = ?
      `).run(oldId).lastInsertRowid;
      insertLink.run(replacement, ids.nkPurchase.id, ids.staffId);
      return replacement;
    })();

    for (const [type, id] of [['NK', ids.nkPurchase.id], ['DMH', ids.dmh.id]]) {
      const refs = await staff.get(`/api/documents/${type}/${id}/references`).expect(200);
      expect(refs.body.data.filter((ref) => ref.docNo === 'H1-REVIEW/0000001')).toMatchObject([
        { id: oldId, status: 'cancelled' }, { id: newId, status: 'active' },
      ]);
    }
    for (const id of [oldId, newId]) {
      const refs = await accountant.get(`/api/documents/HD/${id}/references`).expect(200);
      expect(refs.body.data).toEqual(expect.arrayContaining([expect.objectContaining({ id: ids.nkPurchase.id, type: 'NK' })]));
    }
    const masked = await poOnlyUser.get(`/api/documents/DMH/${ids.dmh.id}/references`).expect(200);
    expect(masked.body.data.filter((ref) => ref.docNo === 'H1-REVIEW/0000001')).toMatchObject([
      { id: null, status: null, canOpen: false }, { id: null, status: null, canOpen: false },
    ]);
  });
});

describe('GĐ6C – Khung danh sách, lọc, tìm theo mã hàng, dòng Tổng & phân trang (Phần A)', () => {
  it('A2 & A4: filteredTotalAmount tính tổng toàn bộ bản ghi đã lọc (không chỉ trang hiện tại) và tìm theo mã/tên hàng trong dòng', async () => {
    // Tìm theo mã hàng HAT-PP-6C trên phiếu NK với pageSize=1
    const res = await staff.get('/api/inventory-documents').query({
      type: 'NK',
      q: 'HAT-PP-6C',
      page: 1,
      pageSize: 1,
      sortBy: 'totalAmount',
      sortDir: 'desc',
    });
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBe(1);
    expect(res.body.total).toBeGreaterThanOrEqual(3); // nkPurchase + nkAdj + nk surplus KK
    const expectedMin = ids.nkPurchase.totalAmount + ids.nkAdj.totalAmount;
    expect(res.body.filteredTotalAmount).toBeGreaterThanOrEqual(expectedMin);
    expect(Array.isArray(res.body.data[0].references)).toBe(true);

    // Tìm theo mã hàng trên DMH, DBH, HD, LSX, KK
    expect((await staff.get('/api/purchase-orders').query({ q: 'HAT-PP-6C' })).body.total).toBe(1);
    expect((await staff.get('/api/sales-orders').query({ q: 'CHAI-6C' })).body.total).toBe(1);
    expect((await accountant.get('/api/invoices').query({ q: 'CHAI-6C' })).body.total).toBe(1);
    expect((await staff.get('/api/production-orders').query({ q: 'HAT-PP-6C' })).body.total).toBe(1);
    expect((await staff.get('/api/stocktakes').query({ q: 'HAT-PP-6C' })).body.total).toBe(1);

    // Lọc theo người lập (createdBy) & đối tác (partnerId)
    const byCreator = await staff.get('/api/inventory-documents').query({
      type: 'NK',
      createdBy: ids.staffId,
      partnerId: ids.ncc,
    });
    expect(byCreator.status).toBe(200);
    expect(byCreator.body.data.every((r) => r.createdBy === ids.staffId && r.partnerId === ids.ncc)).toBe(true);

    // Biên bản chênh lệch: vừa giữ tương thích trả mảng (không truyền page), vừa hỗ trợ phân trang khi truyền page/pageSize
    const bbclOld = await staff.get('/api/transfer-discrepancies');
    expect(bbclOld.status).toBe(200);
    expect(Array.isArray(bbclOld.body.data)).toBe(true);

    const bbclPaged = await staff.get('/api/transfer-discrepancies').query({ page: 1, pageSize: 20, q: 'HAT-PP-6C' });
    expect(bbclPaged.status).toBe(200);
    expect(bbclPaged.body.total).toBe(1);
    expect(bbclPaged.body.data[0].references.map((r) => r.docNo)).toContain(ids.ck.docNo);
  });

  it('A1 & A5: Cài đặt cột dùng chung – chỉ ADMIN được sửa (ghi audit), user thường bị 403 khi PUT nhưng vẫn đọc được', async () => {
    const cols = [
      { key: 'postingDate', visible: true, order: 0 },
      { key: 'docNo', visible: true, order: 1 },
      { key: 'note', visible: false, order: 2 },
    ];
    const denied = await staff.put('/api/list-column-configs/NK').send({ columns: cols });
    expect(denied.status).toBe(403);

    const saved = await admin.put('/api/list-column-configs/NK').send({ columns: cols });
    expect(saved.status).toBe(200);
    expect(saved.body.data.columns).toHaveLength(3);

    const readByStaff = await staff.get('/api/list-column-configs/NK');
    expect(readByStaff.status).toBe(200);
    expect(readByStaff.body.data.columns[2].visible).toBe(false);

    const audit = db
      .prepare("SELECT * FROM audit_logs WHERE action = 'LIST_COLUMN_CONFIG_UPDATE' ORDER BY id DESC LIMIT 1")
      .get();
    expect(audit).toBeTruthy();
  });

  it('A1: In hàng loạt 01-VT/02-VT & Xuất Excel danh sách (cả toàn bộ và chọn dòng) kiểm tra đúng quyền', async () => {
    // In hàng loạt 2 phiếu NK đã ghi sổ
    const pdfRes = await staff
      .post('/api/documents/batch-print')
      .send({ ids: [ids.nkPurchase.id, ids.nkAdj.id], form: '01-VT' })
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    expect(pdfRes.body.slice(0, 4).toString()).toBe('%PDF');

    // User kho 3 không được in chứng từ kho 1
    const pdfDenied = await wh3OnlyUser.post('/api/documents/batch-print').send({ ids: [ids.nkPurchase.id], form: '01-VT' });
    expect(pdfDenied.status).toBe(403);

    // Xuất Excel danh sách (chỉ dòng đã chọn)
    const xlsxRes = await staff
      .post('/api/documents/export-excel')
      .send({ screenKey: 'NK', ids: [ids.nkPurchase.id] })
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(xlsxRes.status).toBe(200);
    expect(xlsxRes.headers['content-type']).toContain('spreadsheetml');
    expect(xlsxRes.body.slice(0, 2).toString()).toBe('PK');

    // Xuất Excel viewContext purchasing với user thiếu quyền Kho → 403
    const xlsxDenied = await poOnlyUser.post('/api/documents/export-excel').send({ screenKey: 'PURCHASE_NK' });
    expect(xlsxDenied.status).toBe(403);
  });

  it('H2: xuất đủ 5.001 chứng từ và xuất riêng chứng từ ở sau mốc 5.000', async () => {
    db.prepare(`
      WITH RECURSIVE records(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM records WHERE n < 5001)
      INSERT INTO inventory_documents (doc_no, doc_date, posting_date, doc_type, reason, warehouse_id, created_by)
      SELECT printf('H2-EXPORT-%05d', n), '2026-10-01', '2026-10-01', 'NK', 'other', ?, ? FROM records
    `).run(ids.wh1, ids.staffId);
    const last = db.prepare("SELECT id FROM inventory_documents WHERE doc_no = 'H2-EXPORT-05001'").pluck().get();
    db.prepare(`
      INSERT INTO inventory_document_lines (document_id, line_no, item_id, unit_id, qty_milli, base_qty_milli, bin_id, amount)
      VALUES (?, 1, ?, ?, 1000, 1000, ?, 25000)
    `).run(last, ids.itemRaw, ids.kg, ids.bin1);

    async function exportList(idsToExport) {
      const { workbook: generated } = buildDocumentListWorkbook({
        screenKey: 'NK', ids: idsToExport,
        filters: { q: 'H2-EXPORT-', sortBy: 'docNo', sortDir: 'asc' },
        columns: [{ key: 'docNo', title: 'Số chứng từ' }, { key: 'totalAmount', title: 'Tổng tiền' }],
      }, { id: ids.staffId });
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(await generated.xlsx.writeBuffer());
      return workbook.worksheets[0];
    }

    try {
      const complete = await exportList();
      expect(complete.getCell('A2').value).toBe('Tổng số: 5001 bản ghi');
      expect(complete.getCell('B5005').value).toBe('H2-EXPORT-05001');
      expect(complete.getCell('C5006').value).toBe(25000);
      const selected = await exportList([last]);
      expect(selected.getCell('A2').value).toBe('Tổng số: 1 bản ghi');
      expect(selected.getCell('B5').value).toBe('H2-EXPORT-05001');
      expect(selected.getCell('C6').value).toBe(25000);
    } finally {
      db.prepare("DELETE FROM inventory_documents WHERE doc_no LIKE 'H2-EXPORT-%'").run();
    }
  }, 20000);

  it('H4: tìm phiếu nhập mua đã ghi sổ theo số trước khi phân trang và loại phiếu khác lý do', async () => {
    db.prepare(`
      WITH RECURSIVE records(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM records WHERE n < 100)
      INSERT INTO inventory_documents (doc_no, doc_date, posting_date, doc_type, reason, warehouse_id, created_by, status)
      SELECT printf('H4-SOURCE-%03d', n), '2026-10-01', '2026-10-01', 'NK', 'purchase', ?, ?, 'posted' FROM records
    `).run(ids.wh1, ids.staffId);
    const filters = { type: 'NK', status: 'posted', reason: 'purchase', pageSize: 100 };
    try {
      const moreRecent = db.prepare(`
        SELECT COUNT(*) FROM inventory_documents
        WHERE doc_type = 'NK' AND status = 'posted' AND reason = 'purchase'
          AND warehouse_id = ? AND posting_date > ?
      `).pluck().get(ids.wh1, ids.nkPurchase.postingDate);
      expect(moreRecent).toBeGreaterThanOrEqual(filters.pageSize);
      const search = await staff.get('/api/inventory-documents').query({ ...filters, q: ids.nkPurchase.docNo }).expect(200);
      expect(search.body.data.map((doc) => doc.id)).toEqual([ids.nkPurchase.id]);
      const otherReason = await staff.get('/api/inventory-documents').query({ ...filters, q: ids.nkSalesReturn.docNo }).expect(200);
      expect(otherReason.body.data).toEqual([]);
    } finally {
      db.prepare("DELETE FROM inventory_documents WHERE doc_no LIKE 'H4-SOURCE-%'").run();
    }
  }, 20000);
});

describe('GĐ6C – Một chứng từ, nhiều góc nhìn & phân quyền kép (Phần C)', () => {
  it('C1 & C4: Tab Nhập mua (viewContext=purchasing) yêu cầu đồng thời PURCHASE_ORDER:view & INV_RECEIPT:view và trả đúng 1 bản ghi NK gốc', async () => {
    const rPoOnly = await poOnlyUser.get('/api/inventory-documents').query({
      type: 'NK',
      reason: 'purchase',
      viewContext: 'purchasing',
    });
    expect(rPoOnly.status).toBe(403);

    const rInvOnly = await invOnlyUser.get('/api/inventory-documents').query({
      type: 'NK',
      reason: 'purchase',
      viewContext: 'purchasing',
    });
    expect(rInvOnly.status).toBe(403);

    const rBoth = await bothPurchaseUser.get('/api/inventory-documents').query({
      type: 'NK',
      reason: 'purchase',
      viewContext: 'purchasing',
    });
    expect(rBoth.status).toBe(200);
    expect(rBoth.body.data).toHaveLength(1);
    const row = rBoth.body.data[0];
    // Cùng đúng 1 bản ghi NK, không nhân đôi dữ liệu
    expect(row.id).toBe(ids.nkPurchase.id);
    expect(row.docNo).toBe(ids.nkPurchase.docNo);
    expect(row.linkedInvoiceNos).toContain(`${ids.hdMua.serialNo}/${ids.hdMua.invoiceNo}`);
    expect(row.purchaserName).toBe('Nhân viên Kho 6C');
    expect(row.partnerAddress).toBe('123 Đường KCN, Bình Dương');
  });

  it('C2 & C4: Tab Xuất bán (viewContext=sales) yêu cầu đồng thời SALES_ORDER:view & INV_ISSUE:view và trả đúng 1 bản ghi XK gốc', async () => {
    const rSoOnly = await salesOnlyUser.get('/api/inventory-documents').query({
      type: 'XK',
      reason: 'sales',
      viewContext: 'sales',
    });
    expect(rSoOnly.status).toBe(403);

    const rInvOnly = await invOnlyUser.get('/api/inventory-documents').query({
      type: 'XK',
      reason: 'sales',
      viewContext: 'sales',
    });
    expect(rInvOnly.status).toBe(403);

    const rBoth = await bothSalesUser.get('/api/inventory-documents').query({
      type: 'XK',
      reason: 'sales',
      viewContext: 'sales',
    });
    expect(rBoth.status).toBe(200);
    expect(rBoth.body.data).toHaveLength(1);
    expect(rBoth.body.data[0].id).toBe(ids.xkSales.id);
    expect(rBoth.body.data[0].docNo).toBe(ids.xkSales.docNo);
    expect(rBoth.body.data[0].linkedInvoiceNos).toContain(`${ids.hdBan.serialNo}/${ids.hdBan.invoiceNo}`);
  });
});
