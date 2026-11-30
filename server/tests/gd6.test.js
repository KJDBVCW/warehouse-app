import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { openDb, closeDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { runSeed } from '../src/db/seed.js';
import { createApp } from '../src/app.js';
import { SERVER_ROOT } from '../src/config/index.js';
import { backupDir } from '../src/core/backup.js';
import { uploadRootDir } from '../src/modules/inventory/attachments.js';
import { rebuildStockBalances, setCostingInProgress } from '../src/core/posting/index.js';
import { runCosting } from '../src/modules/costing/service.js';
import { numberToVietnameseMoney } from '../src/modules/reports/vietnameseMoney.js';
import { computeVoucherSignatureLayout } from '../src/modules/reports/export.js';

let app;
let db;
let admin;
let staff;
let keeper;
let accountant;
let restrictedUser;

const ids = {};

const binaryParser = (res, callback) => {
  res.setEncoding('binary');
  let data = '';
  res.on('data', (chunk) => {
    data += chunk;
  });
  res.on('end', () => callback(null, Buffer.from(data, 'binary')));
};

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

async function postDoc(creator, l1, l2, payload) {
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
  db = openDb(':memory:');
  runMigrations(db);
  runSeed(db, { adminPassword: 'AdminPassword1' });
  app = createApp();
  admin = await loginAs('admin', 'AdminPassword1');

  // Thông tin doanh nghiệp in trên mẫu biểu
  await admin.put('/api/company-info').send({
    name: 'CÔNG TY TNHH NHỰA MINH HỌA',
    address: 'KCN Tân Bình, TP. Hồ Chí Minh',
    taxCode: '0301234567',
  });

  // 1. Kho, khu, ô
  ids.wh1 = (await admin.post('/api/warehouses').send({ code: 'K1', name: 'Kho 1', type: 'raw' })).body.data.id;
  ids.wh2 = (await admin.post('/api/warehouses').send({ code: 'K2', name: 'Kho 2', type: 'finished' })).body.data.id;
  ids.z1 = (await admin.post('/api/zones').send({ warehouseId: ids.wh1, code: 'Z1', name: 'Khu 1', type: 'storage' })).body.data.id;
  ids.z2 = (await admin.post('/api/zones').send({ warehouseId: ids.wh2, code: 'Z2', name: 'Khu 2', type: 'storage' })).body.data.id;
  ids.bin1 = (await admin.post('/api/bins').send({ zoneId: ids.z1, code: 'K1-01' })).body.data.id;
  ids.bin2 = (await admin.post('/api/bins').send({ zoneId: ids.z2, code: 'K2-01' })).body.data.id;

  // 2. ĐVT, nhóm, vật tư, đối tác
  ids.kg = (await admin.post('/api/units').send({ code: 'KG', name: 'Kilogram' })).body.data.id;
  ids.cai = (await admin.post('/api/units').send({ code: 'CAI', name: 'Cái' })).body.data.id;
  ids.bo = (await admin.post('/api/units').send({ code: 'BO', name: 'Bộ' })).body.data.id;
  ids.grp = (await admin.post('/api/item-groups').send({ code: 'G-G6', name: 'Nhóm GĐ6' })).body.data.id;

  const mkItem = async (code, name, opts = {}) =>
    (
      await admin.post('/api/items').send({
        code,
        name,
        itemType: opts.itemType ?? 'raw',
        groupId: ids.grp,
        baseUnitId: opts.unitId ?? ids.kg,
        lotTracked: false,
        plannedCost: opts.plannedCost ?? 10000,
        costingByWarehouse: opts.byWh ?? true,
      })
    ).body.data.id;

  // Item A: theo kho
  ids.itemA = await mkItem('ITEM-A', 'Hạt nhựa A (theo kho)', { byWh: true, plannedCost: 11000 });
  // Item B: không theo kho (toàn công ty)
  ids.itemB = await mkItem('ITEM-B', 'Hạt nhựa B (toàn công ty)', { byWh: false, plannedCost: 12000 });
  // Item C: theo kho, kiểm thử CK vòng A -> B -> A cùng tháng
  ids.itemC = await mkItem('ITEM-C', 'Hạt nhựa C (CK vòng)', { byWh: true, plannedCost: 10000 });
  // Item D: hàng bán trả lại (không tham gia bình quân)
  ids.itemD = await mkItem('ITEM-D', 'Hàng bán D (trả lại)', { byWh: true, plannedCost: 10000 });
  // Item Body, Lid, Combo: lắp ráp (giá bộ = tổng thành phần) + giữ giá tay
  ids.itemBody = await mkItem('COMP-BODY', 'Thân hộp', { byWh: true, unitId: ids.cai, plannedCost: 12000 });
  ids.itemLid = await mkItem('COMP-LID', 'Nắp hộp', { byWh: true, unitId: ids.cai, plannedCost: 4000 });
  ids.itemSet = await mkItem('SET-BOX', 'Bộ hộp nhựa', { byWh: true, itemType: 'finished', unitId: ids.bo, plannedCost: 20000 });
  // Item R: làm tròn tồn cuối SL = 0 -> GT = 0
  ids.itemRound = await mkItem('ITEM-R', 'Vật tư làm tròn', { byWh: true, unitId: ids.cai, plannedCost: 10000 });
  // Item Unused: kiểm thử BR14 (chưa phát sinh đổi được)
  ids.itemUnused = await mkItem('ITEM-NEW', 'Vật tư chưa phát sinh', { byWh: true, unitId: ids.cai, plannedCost: 10000 });

  ids.kh = (await admin.post('/api/partners').send({ code: 'KH-G6', name: 'Khách hàng GĐ6', isCustomer: true })).body.data.id;

  // 3. Quyền & người dùng
  const allInv = ['view', 'create', 'update', 'cancel', 'approve', 'unpost', 'print'];
  await grantRolePerms('WH_STAFF', [
    ...['INV_RECEIPT', 'INV_ISSUE', 'INV_TRANSFER', 'INV_ASSEMBLY'].flatMap((fn) =>
      ['view', 'create', 'update', 'cancel'].map((action) => ({ functionCode: fn, action })),
    ),
    { functionCode: 'STOCK_CARD', action: 'view' },
  ]);
  await grantRolePerms('STOREKEEPER', [
    ...['INV_RECEIPT', 'INV_ISSUE', 'INV_TRANSFER', 'INV_ASSEMBLY'].flatMap((fn) =>
      allInv.map((action) => ({ functionCode: fn, action })),
    ),
    ...['view', 'create', 'update', 'cancel'].map((action) => ({ functionCode: 'STOCKTAKE', action })),
  ]);
  await grantRolePerms('WH_ACCOUNTANT', [
    ...['INV_RECEIPT', 'INV_ISSUE', 'INV_TRANSFER', 'INV_ASSEMBLY'].flatMap((fn) =>
      allInv.map((action) => ({ functionCode: fn, action })),
    ),
    { functionCode: 'COSTING', action: 'view' },
    { functionCode: 'COSTING', action: 'run' },
    { functionCode: 'PERIOD_LOCK', action: 'view' },
    { functionCode: 'PERIOD_LOCK', action: 'run' },
    { functionCode: 'STOCK_CARD', action: 'view' },
    { functionCode: 'REPORT', action: 'view' },
    { functionCode: 'REPORT', action: 'print' },
    { functionCode: 'REPORT', action: 'export' },
    { functionCode: 'CAT_ITEM', action: 'view' },
    { functionCode: 'CAT_ITEM', action: 'update' },
  ]);

  const mkUser = async (username, fullName, roleCodes, whIds) => {
    const r = await admin.post('/api/users').send({ username, fullName, password: 'Password123', roleCodes });
    expect(r.status).toBe(201);
    const uid = r.body.data.id;
    await admin.put(`/api/users/${uid}/warehouses`).send({ warehouseIds: whIds });
    return { id: uid, agent: await loginAs(username, 'Password123') };
  };

  staff = (await mkUser('staff_g6', 'NV kho G6', ['WH_STAFF'], [ids.wh1, ids.wh2])).agent;
  const k = await mkUser('keeper_g6', 'Thủ kho G6', ['STOREKEEPER'], [ids.wh1, ids.wh2]);
  keeper = k.agent;
  ids.keeperId = k.id;
  const acc = await mkUser('acc_g6', 'Kế toán kho G6', ['WH_ACCOUNTANT'], [ids.wh1, ids.wh2]);
  accountant = acc.agent;
  ids.accId = acc.id;
  // Người chỉ có quyền kho K2 (không có quyền K1)
  restrictedUser = (await mkUser('acc_k2', 'Kế toán chỉ K2', ['WH_ACCOUNTANT'], [ids.wh2])).agent;

  // Đơn bán đã duyệt cho Item D để lập XK sales + NK sales_return
  ids.dbhD = Number(
    db
      .prepare(
        `INSERT INTO sales_orders (doc_no, doc_date, posting_date, customer_id, status, subtotal, tax_total, grand_total, note, version, created_by)
         VALUES ('DBH2026-00099', '2026-05-01', '2026-05-01', ?, 'approved', 10000000, 0, 10000000, 'Đơn bán test GĐ6', 1, ?)`,
      )
      .run(ids.kh, ids.keeperId).lastInsertRowid,
  );
  ids.dbhDLine1 = Number(
    db
      .prepare(
        `INSERT INTO sales_order_lines (order_id, line_no, item_id, unit_id, qty_milli, ratio, base_qty_milli, unit_price, tax_rate, line_amount, tax_amount)
         VALUES (?, 1, ?, ?, 500000, 1, 500000, 20000, 0, 10000000, 0)`,
      )
      .run(ids.dbhD, ids.itemD, ids.kg).lastInsertRowid,
  );
});

afterAll(() => {
  const upDir = uploadRootDir();
  const bkDir = backupDir();
  closeDb();
  const realDataDir = path.resolve(SERVER_ROOT, 'data');
  for (const d of [upDir, bkDir]) {
    if (!path.resolve(d).startsWith(realDataDir)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  }
});

describe('GĐ6-1: Đọc tiền bằng chữ tiếng Việt', () => {
  it('đọc chính xác các mốc số tiền đồng tiếng Việt', () => {
    expect(numberToVietnameseMoney(0)).toBe('Không đồng');
    expect(numberToVietnameseMoney(150000)).toBe('Một trăm năm mươi nghìn đồng');
    expect(numberToVietnameseMoney(1205000)).toBe('Một triệu hai trăm lẻ năm nghìn đồng');
    expect(numberToVietnameseMoney(1005015)).toBe('Một triệu không trăm lẻ năm nghìn không trăm mười lăm đồng');
    expect(numberToVietnameseMoney(21000000)).toBe('Hai mươi mốt triệu đồng');
  });
});

describe('GĐ6-2: Tính giá bình quân gia quyền cuối kỳ – khớp bảng tính tay 100%', () => {
  it('chuẩn bị phát sinh Tháng 05/2026 và Tháng 06/2026 cho toàn bộ các trường hợp rồi chạy tính giá và đối chiếu bảng tính tay', async () => {
    /*
     * =========================================================================================
     * BẢNG TÍNH TAY (THÁNG 05/2026) – ĐỐI CHIẾU TỪNG MẶT HÀNG
     * =========================================================================================
     *
     * 1) ITEM-A (theo kho = true):
     *    - K1: NK1 100 kg @ 10.000 = 1.000.000; NK2 100 kg @ 14.000 = 1.400.000
     *      → Đơn giá BQ K1 = (1.000.000 + 1.400.000) / 200 = 12.000 đ/kg
     *    - CK1 (2 bước K1 → K2): 50 kg (nhận trong T05)
     *      → Xuất K1 = 50 × 12.000 = 600.000 đ
     *      → Nhập K2 = 50 × 12.000 = 600.000 đ
     *    - CK_IN_TRANSIT (2 bước K1 → K2): 10 kg (CHƯA nhận ở T05, nằm trên in_transit_ledger)
     *      → Xuất K1 = 10 × 12.000 = 120.000 đ; in_transit_ledger = 120.000 đ
     *    - Tồn cuối T05 K1: SL = 200 - 50 - 10 = 140 kg; GT = 2.400.000 - 600.000 - 120.000 = 1.680.000 đ
     *    - K2: NK 100 kg @ 20.000 = 2.000.000 + CK1 đến 50 kg @ 12.000 = 600.000
     *      → Đơn giá BQ K2 = 2.600.000 / 150 = 17.333,333333... đ/kg
     *    - XK K2: 60 kg → GT xuất = round(60 × 2.600.000 / 150) = 1.040.000 đ
     *    - Tồn cuối T05 K2: SL = 150 - 60 = 90 kg; GT = 2.600.000 - 1.040.000 = 1.560.000 đ
     *
     * 2) ITEM-B (không theo kho = false – toàn công ty):
     *    - K1: NK 100 kg @ 10.000 = 1.000.000; K2: NK 100 kg @ 20.000 = 2.000.000
     *    - CK nội bộ K1 → K2: 50 kg (LOẠI khỏi nhập & xuất bình quân!)
     *      → Đơn giá BQ toàn công ty = (1.000.000 + 2.000.000) / (100 + 100) = 15.000 đ/kg
     *      → CK xuất K1 & nhập K2 đều cập nhật = 50 × 15.000 = 750.000 đ
     *    - XK K2: 40 kg → GT xuất = 40 × 15.000 = 600.000 đ
     *    - Tồn cuối T05 toàn công ty: SL = 200 - 40 = 160 kg; GT = 3.000.000 - 600.000 = 2.400.000 đ
     *
     * 3) ITEM-C (theo kho = true – CHUYỂN KHO VÒNG K1 → K2 và K2 → K1 cùng tháng T05):
     *    - K1: NK 100 kg @ 10.000 = 1.000.000; K2: NK 100 kg @ 20.000 = 2.000.000
     *    - CK_C1: 50 kg K1 → K2; CK_C2: 50 kg K2 → K1 (đều nhận trong T05)
     *    - Hệ phương trình:
     *        c1 = (1.000.000 + 50 * c2) / 150
     *        c2 = (2.000.000 + 50 * c1) / 150
     *      Giải đúng: c1 = 12.500 đ/kg; c2 = 17.500 đ/kg!
     *    - K1: Xuất 50 @ 12.500 = 625.000; Nhập 50 @ 17.500 = 875.000; Tồn cuối = 100 kg, GT = 1.250.000 đ
     *    - K2: Xuất 50 @ 17.500 = 875.000; Nhập 50 @ 12.500 = 625.000; Tồn cuối = 100 kg, GT = 1.750.000 đ
     *    - Tổng GT bảo toàn = 1.250.000 + 1.750.000 = 3.000.000 đ!
     *
     * 4) ITEM-D (HÀNG BÁN BỊ TRẢ LẠI – không tham gia bình quân):
     *    - Ngày 05/05: NK 100 kg @ 10.000 = 1.000.000
     *    - Ngày 10/05: XK bán 80 kg (giá tạm lúc ghi sổ = 10.000)
     *    - Ngày 15/05: NK hàng bán trả lại 20 kg từ XK bán ngày 10/05 (giá tạm 10.000)
     *    - Ngày 20/05: NK 100 kg @ 20.000 = 2.000.000
     *    - Tính giá cuối tháng T05 (trả lại KHÔNG tham gia bình quân):
     *      → Đơn giá BQ = (1.000.000 + 2.000.000) / (100 + 100) = 15.000 đ/kg
     *      → XK bán 80 kg cập nhật = 80 × 15.000 = 1.200.000 đ
     *      → NK hàng bán trả lại 20 kg cập nhật = 20 × 15.000 = 300.000 đ
     *      → Tồn cuối = 200 - 80 + 20 = 140 kg; GT = 3.000.000 + 300.000 - 1.200.000 = 2.100.000 đ
     *
     * 5) LẮP RÁP (COMP-BODY, COMP-LID → SET-BOX) & GIỮ GIÁ TAY (keepManualCost):
     *    - COMP-BODY: NK 10 @ 10.000 + NK 10 @ 20.000 → BQ = 15.000 đ/cái
     *    - COMP-LID:  NK 20 @ 5.000 → BQ = 5.000 đ/cái
     *    - LR lắp ráp 4 SET-BOX từ 4 COMP-BODY + 8 COMP-LID:
     *      → Xuất 4 BODY = 60.000 đ; Xuất 8 LID = 40.000 đ
     *      → Nhập 4 SET-BOX = 60.000 + 40.000 = 100.000 đ (25.000 đ/bộ)
     *    - XK 2 SET-BOX → 2 × 25.000 = 50.000 đ; tồn cuối 2 bộ = 50.000 đ
     *    - XK 2 COMP-BODY tích keepManualCost=true, giá tay 18.000 → giữ nguyên 36.000 đ!
     *
     * 6) LÀM TRÒN KHI TỒN CUỐI SL = 0 (ITEM-R):
     *    - NK1: 1 cái @ 10.000 = 10.000; NK2: 2 cái @ 10.002 = 20.004 → Tổng nhập 3 cái = 30.004 đ
     *      → BQ = 30.004 / 3 = 10.001,333333... đ
     *    - XK1 (1 cái): 10.001 đ; XK2 (1 cái): 10.001 đ; XK3 (1 cái cuối cùng): 10.001 + 1 = 10.002 đ!
     *    - Tổng GT xuất = 10.001 + 10.001 + 10.002 = 30.004 đ; Tồn cuối SL = 0 → GT = 0 đ!
     *
     * 7) NHIỀU THÁNG LIÊN TIẾP (THÁNG 06/2026 – ITEM-A tại K1):
     *    - Tồn đầu T06 K1 = Tồn cuối T05 K1 = 140 kg, GT = 1.680.000 đ (12.000 đ/kg)
     *    - Ngày 05/06: NK 60 kg @ 22.000 = 1.320.000 đ
     *      → BQ T06 K1 = (1.680.000 + 1.320.000) / (140 + 60) = 3.000.000 / 200 = 15.000 đ/kg
     *    - Ngày 10/06: XK 50 kg → GT xuất = 50 × 15.000 = 750.000 đ
     *    - Tồn cuối T06 K1: SL = 150 kg; GT = 3.000.000 - 750.000 = 2.250.000 đ
     * =========================================================================================
     */

    // --- 1) ITEM-A ---
    ids.nkA1 = (
      await postDoc(staff, keeper, accountant, {
        docType: 'NK',
        docDate: '2026-05-02',
        reason: 'other',
        warehouseId: ids.wh1,
        note: 'Nhập A đợt 1 K1',
        lines: [{ itemId: ids.itemA, unitId: ids.kg, qty: 100, binId: ids.bin1, unitCost: 10000 }],
      })
    ).id;
    await postDoc(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-05-20',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Nhập A đợt 2 K1',
      lines: [{ itemId: ids.itemA, unitId: ids.kg, qty: 100, binId: ids.bin1, unitCost: 14000 }],
    });
    await postDoc(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-05-03',
      reason: 'other',
      warehouseId: ids.wh2,
      note: 'Nhập A tại K2',
      lines: [{ itemId: ids.itemA, unitId: ids.kg, qty: 100, binId: ids.bin2, unitCost: 20000 }],
    });
    const ckA1 = await postDoc(staff, keeper, accountant, {
      docType: 'CK',
      docDate: '2026-05-05',
      reason: 'transfer',
      warehouseId: ids.wh1,
      destWarehouseId: ids.wh2,
      note: 'Chuyển A K1->K2 nhận trong T05',
      lines: [{ itemId: ids.itemA, unitId: ids.kg, qty: 50, binId: ids.bin1 }],
    });
    ids.ckA1 = ckA1.id;
    const recA1 = await keeper.post(`/api/inventory-documents/${ckA1.id}/receive`).send({
      version: ckA1.version,
      receivedDate: '2026-05-06',
      lines: [{ lineId: ckA1.lines[0].id, destBinId: ids.bin2, receivedQty: 50 }],
    });
    expect(recA1.status).toBe(200);

    // CK đang vận chuyển cuối tháng T05 (chưa nhận)
    const ckATransit = await postDoc(staff, keeper, accountant, {
      docType: 'CK',
      docDate: '2026-05-28',
      reason: 'transfer',
      warehouseId: ids.wh1,
      destWarehouseId: ids.wh2,
      note: 'Chuyển A đang vận chuyển cuối T05',
      lines: [{ itemId: ids.itemA, unitId: ids.kg, qty: 10, binId: ids.bin1 }],
    });
    ids.ckATransit = ckATransit.id;

    ids.xkAWh2 = (
      await postDoc(staff, keeper, accountant, {
        docType: 'XK',
        docDate: '2026-05-15',
        reason: 'other',
        warehouseId: ids.wh2,
        note: 'Xuất A tại K2',
        lines: [{ itemId: ids.itemA, unitId: ids.kg, qty: 60, binId: ids.bin2 }],
      })
    ).id;

    // --- 2) ITEM-B (không theo kho) ---
    await postDoc(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-05-02',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Nhập B K1',
      lines: [{ itemId: ids.itemB, unitId: ids.kg, qty: 100, binId: ids.bin1, unitCost: 10000 }],
    });
    await postDoc(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-05-03',
      reason: 'other',
      warehouseId: ids.wh2,
      note: 'Nhập B K2',
      lines: [{ itemId: ids.itemB, unitId: ids.kg, qty: 100, binId: ids.bin2, unitCost: 20000 }],
    });
    const ckB = await postDoc(staff, keeper, accountant, {
      docType: 'CK',
      docDate: '2026-05-10',
      reason: 'transfer',
      warehouseId: ids.wh1,
      destWarehouseId: ids.wh2,
      note: 'Chuyển B nội bộ K1->K2',
      lines: [{ itemId: ids.itemB, unitId: ids.kg, qty: 50, binId: ids.bin1 }],
    });
    ids.ckB = ckB.id;
    await keeper.post(`/api/inventory-documents/${ckB.id}/receive`).send({
      version: ckB.version,
      receivedDate: '2026-05-11',
      lines: [{ lineId: ckB.lines[0].id, destBinId: ids.bin2, receivedQty: 50 }],
    });
    ids.xkB = (
      await postDoc(staff, keeper, accountant, {
        docType: 'XK',
        docDate: '2026-05-15',
        reason: 'other',
        warehouseId: ids.wh2,
        note: 'Xuất B tại K2',
        lines: [{ itemId: ids.itemB, unitId: ids.kg, qty: 40, binId: ids.bin2 }],
      })
    ).id;

    // --- 3) ITEM-C (CK vòng K1 -> K2 và K2 -> K1) ---
    await postDoc(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-05-02',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Nhập C K1',
      lines: [{ itemId: ids.itemC, unitId: ids.kg, qty: 100, binId: ids.bin1, unitCost: 10000 }],
    });
    await postDoc(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-05-02',
      reason: 'other',
      warehouseId: ids.wh2,
      note: 'Nhập C K2',
      lines: [{ itemId: ids.itemC, unitId: ids.kg, qty: 100, binId: ids.bin2, unitCost: 20000 }],
    });
    const ckC1 = await postDoc(staff, keeper, accountant, {
      docType: 'CK',
      docDate: '2026-05-08',
      reason: 'transfer',
      warehouseId: ids.wh1,
      destWarehouseId: ids.wh2,
      note: 'CK vòng C: K1 -> K2',
      lines: [{ itemId: ids.itemC, unitId: ids.kg, qty: 50, binId: ids.bin1 }],
    });
    await keeper.post(`/api/inventory-documents/${ckC1.id}/receive`).send({
      version: ckC1.version,
      receivedDate: '2026-05-09',
      lines: [{ lineId: ckC1.lines[0].id, destBinId: ids.bin2, receivedQty: 50 }],
    });
    const ckC2 = await postDoc(staff, keeper, accountant, {
      docType: 'CK',
      docDate: '2026-05-12',
      reason: 'transfer',
      warehouseId: ids.wh2,
      destWarehouseId: ids.wh1,
      note: 'CK vòng C: K2 -> K1',
      lines: [{ itemId: ids.itemC, unitId: ids.kg, qty: 50, binId: ids.bin2 }],
    });
    await keeper.post(`/api/inventory-documents/${ckC2.id}/receive`).send({
      version: ckC2.version,
      receivedDate: '2026-05-13',
      lines: [{ lineId: ckC2.lines[0].id, destBinId: ids.bin1, receivedQty: 50 }],
    });

    // --- 4) ITEM-D (Hàng bán bị trả lại) ---
    await postDoc(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-05-05',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Nhập D đợt 1',
      lines: [{ itemId: ids.itemD, unitId: ids.kg, qty: 100, binId: ids.bin1, unitCost: 10000 }],
    });
    const xkD = await postDoc(staff, keeper, accountant, {
      docType: 'XK',
      docDate: '2026-05-10',
      reason: 'sales',
      warehouseId: ids.wh1,
      partnerId: ids.kh,
      sourceType: 'DBH',
      sourceId: ids.dbhD,
      note: 'Xuất bán D',
      lines: [{ itemId: ids.itemD, unitId: ids.kg, qty: 80, binId: ids.bin1, sourceLineId: ids.dbhDLine1 }],
    });
    ids.xkD = xkD.id;
    const nkDRet = await postDoc(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-05-15',
      reason: 'sales_return',
      warehouseId: ids.wh1,
      partnerId: ids.kh,
      sourceType: 'XK',
      sourceId: xkD.id,
      note: 'Hàng bán D bị trả lại',
      lines: [{ itemId: ids.itemD, unitId: ids.kg, qty: 20, binId: ids.bin1 }],
    });
    ids.nkDRet = nkDRet.id;
    await postDoc(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-05-20',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Nhập D đợt 2 giá 20.000',
      lines: [{ itemId: ids.itemD, unitId: ids.kg, qty: 100, binId: ids.bin1, unitCost: 20000 }],
    });

    // --- 5) LẮP RÁP (LR) + GIỮ GIÁ TAY (keepManualCost) ---
    await postDoc(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-05-02',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Nhập Body 1 + Lid',
      lines: [
        { itemId: ids.itemBody, unitId: ids.cai, qty: 10, binId: ids.bin1, unitCost: 10000 },
        { itemId: ids.itemLid, unitId: ids.cai, qty: 20, binId: ids.bin1, unitCost: 5000 },
      ],
    });
    await postDoc(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-05-18',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Nhập Body 2 giá 20.000',
      lines: [{ itemId: ids.itemBody, unitId: ids.cai, qty: 10, binId: ids.bin1, unitCost: 20000 }],
    });
    const lrDoc = await postDoc(staff, keeper, accountant, {
      docType: 'LR',
      docDate: '2026-05-10',
      reason: 'assembly',
      warehouseId: ids.wh1,
      note: 'Lắp ráp 4 bộ hộp',
      lines: [
        { lineRole: 'component', itemId: ids.itemBody, unitId: ids.cai, qty: 4, binId: ids.bin1 },
        { lineRole: 'component', itemId: ids.itemLid, unitId: ids.cai, qty: 8, binId: ids.bin1 },
        { lineRole: 'finished', itemId: ids.itemSet, unitId: ids.bo, qty: 4, binId: ids.bin1 },
      ],
    });
    ids.lrDoc = lrDoc.id;
    ids.xkSet = (
      await postDoc(staff, keeper, accountant, {
        docType: 'XK',
        docDate: '2026-05-12',
        reason: 'other',
        warehouseId: ids.wh1,
        note: 'Xuất 2 bộ hộp',
        lines: [{ itemId: ids.itemSet, unitId: ids.bo, qty: 2, binId: ids.bin1 }],
      })
    ).id;
    ids.xkManual = (
      await postDoc(staff, keeper, accountant, {
        docType: 'XK',
        docDate: '2026-05-14',
        reason: 'other',
        warehouseId: ids.wh1,
        note: 'Xuất Body giữ giá tay',
        lines: [{ itemId: ids.itemBody, unitId: ids.cai, qty: 2, binId: ids.bin1, unitCost: 18000, keepManualCost: true }],
      })
    ).id;

    // --- 6) LÀM TRÒN TỒN CUỐI SL = 0 (ITEM-R) ---
    await postDoc(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-05-02',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Nhập R tổng 30.004 cho 3 cái',
      lines: [
        { itemId: ids.itemRound, unitId: ids.cai, qty: 1, binId: ids.bin1, unitCost: 10000 },
        { itemId: ids.itemRound, unitId: ids.cai, qty: 2, binId: ids.bin1, unitCost: 10002 },
      ],
    });
    ids.xkR1 = (
      await postDoc(staff, keeper, accountant, {
        docType: 'XK',
        docDate: '2026-05-05',
        reason: 'other',
        warehouseId: ids.wh1,
        note: 'Xuất R lần 1',
        lines: [{ itemId: ids.itemRound, unitId: ids.cai, qty: 1, binId: ids.bin1 }],
      })
    ).id;
    ids.xkR2 = (
      await postDoc(staff, keeper, accountant, {
        docType: 'XK',
        docDate: '2026-05-06',
        reason: 'other',
        warehouseId: ids.wh1,
        note: 'Xuất R lần 2',
        lines: [{ itemId: ids.itemRound, unitId: ids.cai, qty: 1, binId: ids.bin1 }],
      })
    ).id;
    ids.xkR3 = (
      await postDoc(staff, keeper, accountant, {
        docType: 'XK',
        docDate: '2026-05-07',
        reason: 'other',
        warehouseId: ids.wh1,
        note: 'Xuất R lần 3 hết tồn',
        lines: [{ itemId: ids.itemRound, unitId: ids.cai, qty: 1, binId: ids.bin1 }],
      })
    ).id;

    // --- 7) THÁNG 06/2026 (nhiều tháng liên tiếp cho ITEM-A tại K1) ---
    await postDoc(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-06-05',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Nhập A Tháng 06 K1',
      lines: [{ itemId: ids.itemA, unitId: ids.kg, qty: 60, binId: ids.bin1, unitCost: 22000 }],
    });
    ids.xkAJun = (
      await postDoc(staff, keeper, accountant, {
        docType: 'XK',
        docDate: '2026-06-10',
        reason: 'other',
        warehouseId: ids.wh1,
        note: 'Xuất A Tháng 06 K1',
        lines: [{ itemId: ids.itemA, unitId: ids.kg, qty: 50, binId: ids.bin1 }],
      })
    ).id;

    // Tạo thêm 1 phiếu NHÁP trong Tháng 05 để kiểm tra cảnh báo (không chặn)
    await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-05-25',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Phiếu nháp test cảnh báo tính giá',
      lines: [{ itemId: ids.itemA, unitId: ids.kg, qty: 5, binId: ids.bin1, unitCost: 10000 }],
    });

    // Trước khi chạy tính giá: báo cáo Thẻ kho & NXT phải ghi "Giá tạm – kỳ chưa tính giá"
    const preCard = (
      await accountant.get(`/api/reports/stock-card?itemId=${ids.itemA}&warehouseId=${ids.wh1}&from=2026-05-01&to=2026-05-31`)
    ).body.data;
    expect(preCard.isProvisionalCost).toBe(true);
    expect(preCard.provisionalNote).toBe('Giá tạm – kỳ chưa tính giá');

    // CHẠY TÍNH GIÁ LIÊN TIẾP 2 THÁNG: 2026-05-01 → 2026-06-30
    const runRes = await accountant.post('/api/costing-runs').send({
      fromDate: '2026-05-01',
      toDate: '2026-06-30',
      scope: 'all',
      byWarehouseMode: 'item_default',
    });
    expect(runRes.status, JSON.stringify(runRes.body)).toBe(201);
    const run = runRes.body.data;
    expect(run.status).toBe('succeeded');
    expect(run.backupFile).toMatch(/^warehouse-.*-truoc-tinh-gia\.sqlite$/);
    expect(fs.existsSync(path.join(backupDir(), run.backupFile))).toBe(true);
    expect(run.warnings.length).toBeGreaterThanOrEqual(1);

    const findCost = (ym, itemId, whId = null) =>
      run.itemCosts.find((c) => c.periodYm === ym && c.itemId === itemId && c.warehouseId === whId);

    // ĐỐI CHIẾU 1) ITEM-A (theo kho)
    expect(findCost(202605, ids.itemA, ids.wh1)).toMatchObject({
      unitCost: 12000,
      inQty: 200,
      inValue: 2400000,
      outQty: 60,
      outValue: 720000,
      closingQty: 140,
      closingValue: 1680000,
    });
    expect(findCost(202605, ids.itemA, ids.wh2)).toMatchObject({
      inQty: 150,
      inValue: 2600000,
      outQty: 60,
      outValue: 1040000,
      closingQty: 90,
      closingValue: 1560000,
    });
    expect(db.prepare('SELECT value_out FROM stock_ledger WHERE document_id = ?').pluck().get(ids.xkAWh2)).toBe(1040000);
    // Hàng đang vận chuyển cập nhật cùng giá xuất kho đi (10 kg × 12.000 = 120.000)
    const transitRow = db.prepare('SELECT unit_cost, value_in FROM in_transit_ledger WHERE transfer_document_id = ?').get(ids.ckATransit);
    expect(transitRow).toMatchObject({ unit_cost: 12000, value_in: 120000 });

    // ĐỐI CHIẾU 2) ITEM-B (không theo kho – CK nội bộ loại khỏi bình quân và loại khỏi cột nhập/xuất của period_item_costs)
    expect(findCost(202605, ids.itemB, null)).toMatchObject({
      unitCost: 15000,
      inQty: 200,
      inValue: 3000000,
      outQty: 40,
      outValue: 600000,
      closingQty: 160,
      closingValue: 2400000,
    });
    expect(db.prepare('SELECT value_out FROM stock_ledger WHERE document_id = ?').pluck().get(ids.xkB)).toBe(600000);
    const ckBLedger = db.prepare('SELECT qty_in_milli, qty_out_milli, value_in, value_out FROM stock_ledger WHERE document_id = ?').all(ids.ckB);
    expect(ckBLedger.find((x) => x.qty_out_milli > 0).value_out).toBe(750000);
    expect(ckBLedger.find((x) => x.qty_in_milli > 0).value_in).toBe(750000);

    // ĐỐI CHIẾU 3) ITEM-C (CK vòng A → B → A hội tụ chính xác c1=12.500, c2=17.500)
    const cK1 = findCost(202605, ids.itemC, ids.wh1);
    const cK2 = findCost(202605, ids.itemC, ids.wh2);
    expect(Math.round(cK1.unitCost)).toBe(12500);
    expect(Math.round(cK2.unitCost)).toBe(17500);
    expect(cK1).toMatchObject({ inQty: 150, inValue: 1875000, outQty: 50, outValue: 625000, closingQty: 100, closingValue: 1250000 });
    expect(cK2).toMatchObject({ inQty: 150, inValue: 2625000, outQty: 50, outValue: 875000, closingQty: 100, closingValue: 1750000 });
    expect(cK1.closingValue + cK2.closingValue).toBe(3000000);

    // ĐỐI CHIẾU 4) ITEM-D (Hàng bán bị trả lại không tham gia bình quân)
    expect(findCost(202605, ids.itemD, ids.wh1)).toMatchObject({
      unitCost: 15000,
      inQty: 220,
      inValue: 3300000,
      outQty: 80,
      outValue: 1200000,
      closingQty: 140,
      closingValue: 2100000,
    });
    expect(db.prepare('SELECT value_out FROM stock_ledger WHERE document_id = ?').pluck().get(ids.xkD)).toBe(1200000);
    expect(db.prepare('SELECT value_in FROM stock_ledger WHERE document_id = ?').pluck().get(ids.nkDRet)).toBe(300000);

    // ĐỐI CHIẾU 5) LẮP RÁP (LR) & GIỮ GIÁ TAY (keepManualCost)
    expect(findCost(202605, ids.itemBody, ids.wh1).unitCost).toBe(15000);
    expect(findCost(202605, ids.itemLid, ids.wh1).unitCost).toBe(5000);
    expect(findCost(202605, ids.itemSet, ids.wh1)).toMatchObject({
      unitCost: 25000,
      inQty: 4,
      inValue: 100000,
      outQty: 2,
      outValue: 50000,
      closingQty: 2,
      closingValue: 50000,
    });
    expect(db.prepare('SELECT value_out FROM stock_ledger WHERE document_id = ?').pluck().get(ids.xkSet)).toBe(50000);
    // Dòng giữ giá tay (keepManualCost) KHÔNG bị ghi đè!
    expect(db.prepare('SELECT value_out FROM stock_ledger WHERE document_id = ?').pluck().get(ids.xkManual)).toBe(36000);

    // ĐỐI CHIẾU 6) LÀM TRÒN TỒN CUỐI SL = 0 → GT = 0
    const rCost = findCost(202605, ids.itemRound, ids.wh1);
    expect(rCost).toMatchObject({
      openingQty: 0,
      openingValue: 0,
      inQty: 3,
      inValue: 30004,
      outQty: 3,
      outValue: 30004,
      closingQty: 0,
      closingValue: 0,
    });
    expect(db.prepare('SELECT value_out FROM stock_ledger WHERE document_id = ?').pluck().get(ids.xkR1)).toBe(10001);
    expect(db.prepare('SELECT value_out FROM stock_ledger WHERE document_id = ?').pluck().get(ids.xkR2)).toBe(10001);
    expect(db.prepare('SELECT value_out FROM stock_ledger WHERE document_id = ?').pluck().get(ids.xkR3)).toBe(10002);

    // ĐỐI CHIẾU 7) THÁNG 06/2026 (nhiều tháng liên tiếp: tồn cuối T05 → tồn đầu T06)
    expect(findCost(202606, ids.itemA, ids.wh1)).toMatchObject({
      openingQty: 140,
      openingValue: 1680000,
      inQty: 60,
      inValue: 1320000,
      outQty: 50,
      outValue: 750000,
      closingQty: 150,
      closingValue: 2250000,
      unitCost: 15000,
    });
    expect(db.prepare('SELECT value_out FROM stock_ledger WHERE document_id = ?').pluck().get(ids.xkAJun)).toBe(750000);

    // Đẳng thức kế toán bảo toàn trên MỌI dòng period_item_costs: openingValue + inValue === outValue + closingValue
    for (const pc of run.itemCosts) {
      expect(pc.openingValue + pc.inValue).toBe(pc.outValue + pc.closingValue);
      if (pc.closingQty === 0) expect(pc.closingValue).toBe(0);
    }

    // Kiểm tra GET /api/costing-runs/last và /api/costing-runs
    const lastRes = await accountant.get('/api/costing-runs/last');
    expect(lastRes.status).toBe(200);
    expect(lastRes.body.data.id).toBe(run.id);
  });
});

describe('GĐ6-3: An toàn vận hành (BR-C1, BR-C3, BR-C4, rollback lỗi giữa chừng) & BR14', () => {
  it('chặn ghi sổ / bỏ ghi sổ / tính giá đồng thời khi đang tính giá (BR-C3_COSTING_IN_PROGRESS)', async () => {
    const draft = (
      await staff.post('/api/inventory-documents').send({
        docType: 'NK',
        docDate: '2026-06-20',
        reason: 'other',
        warehouseId: ids.wh1,
        note: 'Test khóa BR-C3',
        lines: [{ itemId: ids.itemA, unitId: ids.kg, qty: 1, binId: ids.bin1, unitCost: 15000 }],
      })
    ).body.data;
    const sub = (await staff.post(`/api/inventory-documents/${draft.id}/submit`).send({ version: draft.version })).body.data;
    const l1 = (await keeper.post(`/api/inventory-documents/${draft.id}/approve`).send({ version: sub.version })).body.data;

    setCostingInProgress(true);
    try {
      const postBlocked = await accountant.post(`/api/inventory-documents/${draft.id}/approve`).send({ version: l1.version });
      expect(postBlocked.status).toBe(422);
      expect(postBlocked.body.error.code).toBe('BR-C3_COSTING_IN_PROGRESS');

      const costingBlocked = await accountant.post('/api/costing-runs').send({ year: 2026, month: 6, scope: 'all' });
      expect(costingBlocked.status).toBe(422);
      expect(costingBlocked.body.error.code).toBe('BR-C3_COSTING_IN_PROGRESS');
    } finally {
      setCostingInProgress(false);
    }
    // Hủy phiếu thử nghiệm (về nháp rồi hủy)
    const rej = (await accountant.post(`/api/inventory-documents/${draft.id}/reject`).send({ version: l1.version, comment: 'Dọn test BR-C3' })).body.data;
    await staff.post(`/api/inventory-documents/${draft.id}/cancel`).send({ version: rej.version, comment: 'Dọn test BR-C3' });
  });

  it('lỗi giữa chừng hoặc không hội tụ (BR-C4_COSTING_NOT_CONVERGED) rollback toàn bộ, không để lại thay đổi', async () => {
    const beforeRuns = db.prepare('SELECT COUNT(*) FROM costing_runs').pluck().get();
    const beforeLedger = db.prepare('SELECT id, unit_cost, value_in, value_out FROM stock_ledger ORDER BY id').all();

    // 1) Giả lập không hội tụ (maxIterations = 1 với CK vòng C ở tháng 05)
    await expect(
      runCosting(
        { year: 2026, month: 5, scope: 'all', byWarehouseMode: 'item_default' },
        { id: ids.accId },
        '127.0.0.1',
        { maxIterations: 1 },
      ),
    ).rejects.toMatchObject({ code: 'BR-C4_COSTING_NOT_CONVERGED' });

    // 2) Giả lập lỗi bất ngờ giữa chừng trong transaction
    await expect(
      runCosting(
        { year: 2026, month: 5, scope: 'all', byWarehouseMode: 'item_default' },
        { id: ids.accId },
        '127.0.0.1',
        {
          _simulateFailureHook: () => {
            throw new Error('SIMULATED_CRASH');
          },
        },
      ),
    ).rejects.toThrow('SIMULATED_CRASH');

    expect(db.prepare('SELECT COUNT(*) FROM costing_runs').pluck().get()).toBe(beforeRuns);
    expect(db.prepare('SELECT id, unit_cost, value_in, value_out FROM stock_ledger ORDER BY id').all()).toEqual(beforeLedger);
  });

  it('chặn tính giá khi có phiếu kiểm kê chưa hoàn tất trong khoảng (BR-C1_STOCKTAKE_PENDING)', async () => {
    const st = (
      await keeper.post('/api/stocktakes').send({
        docDate: '2026-06-25',
        postingDate: '2026-06-25',
        warehouseId: ids.wh1,
        scopeType: 'warehouse',
        note: 'Kiểm kê chưa xong test BR-C1',
      })
    ).body.data;
    const blocked = await accountant.post('/api/costing-runs').send({ year: 2026, month: 6, scope: 'all' });
    expect(blocked.status).toBe(422);
    expect(blocked.body.error.code).toBe('BR-C1_STOCKTAKE_PENDING');
    // Hủy phiếu kiểm kê thử nghiệm
    await keeper.post(`/api/stocktakes/${st.id}/cancel`).send({ version: st.version, comment: 'Dọn test BR-C1' });
  });

  it('BR14: chặn đổi "tính giá theo kho" khi mặt hàng đã phát sinh trong năm tài chính hiện tại; mặt hàng chưa phát sinh đổi được', async () => {
    const curA = (await accountant.get(`/api/items/${ids.itemA}`)).body.data;
    const locked = await accountant.put(`/api/items/${ids.itemA}`).send({
      code: curA.code,
      name: curA.name,
      itemType: curA.itemType,
      groupId: curA.groupId,
      baseUnitId: curA.baseUnitId,
      lotTracked: curA.lotTracked,
      plannedCost: curA.plannedCost,
      costingByWarehouse: !curA.costingByWarehouse,
    });
    expect(locked.status).toBe(422);
    expect(locked.body.error.code).toBe('BR14_COSTING_METHOD_LOCKED');

    const curNew = (await accountant.get(`/api/items/${ids.itemUnused}`)).body.data;
    const ok = await accountant.put(`/api/items/${ids.itemUnused}`).send({
      code: curNew.code,
      name: curNew.name,
      itemType: curNew.itemType,
      groupId: curNew.groupId,
      baseUnitId: curNew.baseUnitId,
      lotTracked: curNew.lotTracked,
      plannedCost: curNew.plannedCost,
      costingByWarehouse: !curNew.costingByWarehouse,
    });
    expect(ok.status).toBe(200);
    expect(ok.body.data.costingByWarehouse).toBe(!curNew.costingByWarehouse);
  });
});

describe('GĐ6-4: Kỳ cần tính lại (needs_recost), Khóa sổ theo thứ tự & Mở khóa kỳ gần nhất (MH29)', () => {
  it('ghi sổ thêm chứng từ → needs_recost → chặn khóa; tính lại → khóa theo thứ tự; mở khóa chỉ kỳ gần nhất kèm lý do', async () => {
    // 1. Ghi sổ thêm 1 phiếu trong T05 → cả T05 và T06 chuyển needs_recost
    const extraNk = await postDoc(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-05-29',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Phiếu bổ sung gây needs_recost',
      lines: [{ itemId: ids.itemA, unitId: ids.kg, qty: 10, binId: ids.bin1, unitCost: 12000 }],
    });

    const periodsAfter = (await accountant.get('/api/periods?year=2026')).body.data;
    const p5 = periodsAfter.find((p) => p.month === 5);
    const p6 = periodsAfter.find((p) => p.month === 6);
    expect(p5.costingStatus).toBe('needs_recost');
    expect(p6.costingStatus).toBe('needs_recost');

    // Không khóa được khi needs_recost
    const lockNeedRecost = await accountant.post(`/api/periods/${p5.id}/lock`).send();
    expect(lockNeedRecost.status).toBe(422);
    expect(lockNeedRecost.body.error.code).toBe('BR-P1_PERIOD_NOT_COSTED');

    // Bỏ ghi sổ phiếu bổ sung rồi tính giá lại T05–T06
    await accountant.post(`/api/inventory-documents/${extraNk.id}/unpost`).send({ version: extraNk.version, comment: 'Bỏ phiếu test recost' });
    const recost = await accountant.post('/api/costing-runs').send({ fromDate: '2026-05-01', toDate: '2026-06-30', scope: 'all' });
    expect(recost.status).toBe(201);

    // 2. Không được khóa T06 khi T05 (có phát sinh) chưa khóa!
    const lockOutOfOrder = await accountant.post(`/api/periods/${p6.id}/lock`).send();
    expect(lockOutOfOrder.status).toBe(422);
    expect(lockOutOfOrder.body.error.code).toBe('BR-P2_PREVIOUS_PERIOD_NOT_LOCKED');

    // 3. Khóa T05 rồi khóa T06 → thành công!
    const lock5 = await accountant.post(`/api/periods/${p5.id}/lock`).send();
    expect(lock5.status).toBe(200);
    expect(lock5.body.data.lockStatus).toBe('locked');

    const lock6 = await accountant.post(`/api/periods/${p6.id}/lock`).send();
    expect(lock6.status).toBe(200);
    expect(lock6.body.data.lockStatus).toBe('locked');

    // Không chạy tính giá được trên kỳ đã khóa (BR08)
    const costLocked = await accountant.post('/api/costing-runs').send({ year: 2026, month: 5, scope: 'all' });
    expect(costLocked.status).toBe(422);
    expect(costLocked.body.error.code).toBe('BR08_PERIOD_LOCKED');

    // 4. Mở khóa T05 khi T06 đang khóa → bị chặn (chỉ mở khóa kỳ khóa gần nhất)
    const unlock5Blocked = await accountant.post(`/api/periods/${p5.id}/unlock`).send({ comment: 'Thử mở kỳ cũ hơn' });
    expect(unlock5Blocked.status).toBe(422);
    expect(unlock5Blocked.body.error.code).toBe('BR-P3_ONLY_LATEST_LOCKED_CAN_UNLOCK');

    // Mở khóa T06 thiếu lý do → BR-D2
    const unlock6NoReason = await accountant.post(`/api/periods/${p6.id}/unlock`).send({});
    expect(unlock6NoReason.status).toBe(422);
    expect(unlock6NoReason.body.error.code).toBe('BR-D2_REASON_REQUIRED');

    // Mở khóa T06 có lý do → thành công!
    const unlock6Ok = await accountant.post(`/api/periods/${p6.id}/unlock`).send({ comment: 'Điều chỉnh bổ sung chứng từ tháng 6' });
    expect(unlock6Ok.status).toBe(200);
    expect(unlock6Ok.body.data.lockStatus).toBe('open');
  });
});

describe('GĐ6-5: Báo cáo 01-VT, 02-VT, S12-DN, Nhập-Xuất-Tồn (JSON / Excel / PDF) & toàn vẹn tồn kho', () => {
  it('in 01-VT (NK) và 02-VT (XK, CK, LR) ra PDF hợp lệ, chặn người ngoài kho (403) và phiếu chưa ghi sổ', async () => {
    const pdf01 = await accountant
      .get(`/api/documents/${ids.nkA1}/print?form=01-VT`)
      .buffer()
      .parse(binaryParser);
    expect(pdf01.status).toBe(200);
    expect(pdf01.headers['content-type']).toContain('application/pdf');
    expect(pdf01.body.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(pdf01.body.length).toBeGreaterThan(2000);

    for (const [id, form, quantityLabel] of [[ids.nkA1, '01-VT', 'Thực nhập'], [ids.xkAJun, '02-VT', 'Thực xuất']]) {
      const file = await admin.get(`/api/documents/${id}/print?form=${form}&format=xlsx`)
        .buffer(true).parse(binaryParser).expect(200);
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(file.body);
      const sheet = workbook.getWorksheet(form);
      let labels;
      sheet.eachRow((row) => { if (row.getCell(6).value === quantityLabel) labels = row.number; });
      expect(labels).toBeGreaterThan(0);
      expect(sheet.getCell(labels - 1, 5).value).toBe('Số lượng');
      expect(sheet.getCell(labels - 1, 6).master.address).toBe(sheet.getCell(labels - 1, 5).address);
      expect(sheet.getCell(labels + 1, 5).value).toBeNull();
      expect(typeof sheet.getCell(labels + 1, 6).value).toBe('number');
      expect(sheet.getCell(labels + 1, 6).numFmt).toBe('#,##0.###');
      expect(sheet.getCell('H1').master.address).toBe('A1');
      expect(sheet.pageSetup.printTitlesRow).toBe(`${labels - 1}:${labels}`);
      expect(sheet.pageSetup.orientation).toBe('portrait');
    }

    // 02-VT cho XK, CK và LR (phần xuất)
    for (const docId of [ids.xkD, ids.ckA1, ids.lrDoc]) {
      const pdf02 = await accountant
        .get(`/api/documents/${docId}/print?form=02-VT`)
        .buffer()
        .parse(binaryParser);
      expect(pdf02.status).toBe(200);
      expect(pdf02.body.subarray(0, 5).toString('ascii')).toBe('%PDF-');
      expect(pdf02.body.length).toBeGreaterThan(2000);
    }

    // Người chỉ có quyền K2 không được in phiếu của K1 (403)
    const denied = await restrictedUser.get(`/api/documents/${ids.nkA1}/print?form=01-VT`);
    expect(denied.status).toBe(403);
  });

  it('S12-DN Thẻ kho và Nhập-Xuất-Tồn xuất JSON / Excel / PDF khớp 100% stock_balances và stock_ledger', async () => {
    // 1) S12-DN JSON
    const cardRes = await accountant.get(
      `/api/reports/stock-card?itemId=${ids.itemA}&warehouseId=${ids.wh1}&from=2026-06-01&to=2026-06-30`,
    );
    expect(cardRes.status).toBe(200);
    expect(cardRes.body.data).toMatchObject({
      isProvisionalCost: false,
      openingQty: 140,
      openingValue: 1680000,
      totalInQty: 60,
      totalInValue: 1320000,
      totalOutQty: 50,
      totalOutValue: 750000,
      closingQty: 150,
      closingValue: 2250000,
    });

    // S12-DN Excel & PDF
    const cardXlsx = await accountant
      .get(`/api/reports/stock-card?itemId=${ids.itemA}&warehouseId=${ids.wh1}&from=2026-06-01&to=2026-06-30&format=xlsx`)
      .buffer()
      .parse(binaryParser);
    expect(cardXlsx.status).toBe(200);
    const wbCard = new ExcelJS.Workbook();
    await wbCard.xlsx.load(cardXlsx.body);
    expect(wbCard.worksheets[0].rowCount).toBeGreaterThanOrEqual(8);

    const cardPdf = await accountant
      .get(`/api/reports/stock-card?itemId=${ids.itemA}&warehouseId=${ids.wh1}&from=2026-06-01&to=2026-06-30&format=pdf`)
      .buffer()
      .parse(binaryParser);
    expect(cardPdf.status).toBe(200);
    expect(cardPdf.body.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    // 2) Báo cáo Nhập – Xuất – Tồn (JSON): tổng SL cuối khớp 100% stock_balances!
    const nxtRes = await accountant.get('/api/reports/inventory-summary?from=2026-05-01&to=2026-06-30&groupByWarehouse=true');
    expect(nxtRes.status).toBe(200);
    const nxt = nxtRes.body.data;
    expect(nxt.isProvisionalCost).toBe(false);

    const balTotalMilli = db.prepare('SELECT COALESCE(SUM(qty_milli), 0) FROM stock_balances').pluck().get();
    const ledgerValTotal = db.prepare('SELECT COALESCE(SUM(value_in - value_out), 0) FROM stock_ledger').pluck().get();
    expect(Math.round(nxt.totals.closingQty * 1000)).toBe(balTotalMilli);
    expect(nxt.totals.closingValue).toBe(ledgerValTotal);

    // NXT Excel & PDF
    const nxtXlsx = await accountant
      .get('/api/reports/inventory-summary?from=2026-05-01&to=2026-06-30&format=xlsx')
      .buffer()
      .parse(binaryParser);
    expect(nxtXlsx.status).toBe(200);
    const wbNxt = new ExcelJS.Workbook();
    await wbNxt.xlsx.load(nxtXlsx.body);
    expect(wbNxt.worksheets[0].rowCount).toBeGreaterThanOrEqual(8);

    const nxtPdf = await accountant
      .get('/api/reports/inventory-summary?from=2026-05-01&to=2026-06-30&format=pdf')
      .buffer()
      .parse(binaryParser);
    expect(nxtPdf.status).toBe(200);
    expect(nxtPdf.body.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    // Dựng lại stock_balances từ stock_ledger khớp 100% và không đụng server/data
    const beforeBal = db
      .prepare('SELECT warehouse_id, bin_id, item_id, lot_id, qty_milli FROM stock_balances ORDER BY warehouse_id, bin_id, item_id, lot_id')
      .all();
    rebuildStockBalances();
    const afterBal = db
      .prepare('SELECT warehouse_id, bin_id, item_id, lot_id, qty_milli FROM stock_balances ORDER BY warehouse_id, bin_id, item_id, lot_id')
      .all();
    expect(afterBal).toEqual(beforeBal);

    const realDataDir = path.resolve(SERVER_ROOT, 'data');
    expect(path.resolve(backupDir()).startsWith(realDataDir)).toBe(false);
    expect(path.resolve(backupDir()).startsWith(path.resolve(os.tmpdir()))).toBe(true);
    expect(path.resolve(uploadRootDir()).startsWith(realDataDir)).toBe(false);
  });
});

describe('GĐ6-6: Sửa review lần 1 (K1, K2, điểm nhỏ chữ ký 01-VT / 02-VT)', () => {
  let itemK1Nw;
  let itemK2Bw;

  it('K1: mặt hàng không theo kho & báo cáo NXT toàn công ty loại CK nội bộ; NXT lọc theo 1 kho vẫn hiện CK đi/đến (bộ số tháng 08/2026)', async () => {
    // Tạo 2 mặt hàng mới cho tháng 08/2026: 1 không theo kho (K1), 1 theo kho (K1 + K2)
    itemK1Nw = (
      await admin.post('/api/items').send({
        code: 'ITEM-K1-NW',
        name: 'Vật tư K1 không theo kho',
        itemType: 'raw',
        groupId: ids.grp,
        baseUnitId: ids.kg,
        lotTracked: false,
        plannedCost: 10000,
        costingByWarehouse: false,
      })
    ).body.data.id;
    itemK2Bw = (
      await admin.post('/api/items').send({
        code: 'ITEM-K2-BW',
        name: 'Vật tư K2 theo kho',
        itemType: 'raw',
        groupId: ids.grp,
        baseUnitId: ids.kg,
        lotTracked: false,
        plannedCost: 10000,
        costingByWarehouse: true,
      })
    ).body.data.id;

    // Bộ số liệu độc lập tháng 08/2026 (áp dụng giống nhau cho cả itemK1Nw và itemK2Bw):
    // K1 nhập 100×10.000 và 50×13.000; K2 nhập 20×12.000; K1 xuất 60; CK K1→K2 30 (nhận đủ); K2 xuất 40.
    for (const itemId of [itemK1Nw, itemK2Bw]) {
      await postDoc(staff, keeper, accountant, {
        docType: 'NK',
        docDate: '2026-08-02',
        reason: 'other',
        warehouseId: ids.wh1,
        note: 'K1 nhập đợt 1',
        lines: [{ itemId, unitId: ids.kg, qty: 100, binId: ids.bin1, unitCost: 10000 }],
      });
      await postDoc(staff, keeper, accountant, {
        docType: 'NK',
        docDate: '2026-08-05',
        reason: 'other',
        warehouseId: ids.wh1,
        note: 'K1 nhập đợt 2',
        lines: [{ itemId, unitId: ids.kg, qty: 50, binId: ids.bin1, unitCost: 13000 }],
      });
      await postDoc(staff, keeper, accountant, {
        docType: 'NK',
        docDate: '2026-08-06',
        reason: 'other',
        warehouseId: ids.wh2,
        note: 'K2 nhập',
        lines: [{ itemId, unitId: ids.kg, qty: 20, binId: ids.bin2, unitCost: 12000 }],
      });
      await postDoc(staff, keeper, accountant, {
        docType: 'XK',
        docDate: '2026-08-10',
        reason: 'other',
        warehouseId: ids.wh1,
        note: 'K1 xuất 60',
        lines: [{ itemId, unitId: ids.kg, qty: 60, binId: ids.bin1 }],
      });
      const ck = await postDoc(staff, keeper, accountant, {
        docType: 'CK',
        docDate: '2026-08-12',
        reason: 'transfer',
        warehouseId: ids.wh1,
        destWarehouseId: ids.wh2,
        note: 'CK K1 -> K2 30',
        lines: [{ itemId, unitId: ids.kg, qty: 30, binId: ids.bin1, destBinId: ids.bin2 }],
      });
      const rec = await keeper.post(`/api/inventory-documents/${ck.id}/receive`).send({
        version: ck.version,
        receivedDate: '2026-08-13',
        lines: [{ lineId: ck.lines[0].id, receivedQty: 30, destBinId: ids.bin2 }],
      });
      expect(rec.status, JSON.stringify(rec.body)).toBe(200);
      await postDoc(staff, keeper, accountant, {
        docType: 'XK',
        docDate: '2026-08-18',
        reason: 'other',
        warehouseId: ids.wh2,
        note: 'K2 xuất 40',
        lines: [{ itemId, unitId: ids.kg, qty: 40, binId: ids.bin2 }],
      });
    }

    // Chạy tính giá tháng 08/2026 (mặc định theo thiết lập từng mặt hàng)
    const run8 = await accountant.post('/api/costing-runs').send({
      year: 2026,
      month: 8,
      scope: 'all',
      byWarehouseMode: 'item_default',
    });
    expect(run8.status, JSON.stringify(run8.body)).toBe(201);
    const costs8 = run8.body.data.itemCosts;

    // 1) period_item_costs mặt hàng KHÔNG theo kho: CK nội bộ loại hoàn toàn khỏi nhập & xuất
    const nwCost = costs8.find((c) => c.periodYm === 202608 && c.itemId === itemK1Nw && c.warehouseId === null);
    expect(nwCost).toMatchObject({
      openingQty: 0,
      openingValue: 0,
      inQty: 170,
      inValue: 1890000,
      outQty: 100,
      outValue: 1111765,
      closingQty: 70,
      closingValue: 778235,
    });

    // 2) period_item_costs mặt hàng THEO kho: K1 và K2 vẫn tính CK đi/đến
    const bwK1 = costs8.find((c) => c.periodYm === 202608 && c.itemId === itemK2Bw && c.warehouseId === ids.wh1);
    const bwK2 = costs8.find((c) => c.periodYm === 202608 && c.itemId === itemK2Bw && c.warehouseId === ids.wh2);
    expect(bwK1).toMatchObject({ unitCost: 11000, inQty: 150, inValue: 1650000, outQty: 90, outValue: 990000, closingQty: 60, closingValue: 660000 });
    expect(bwK2).toMatchObject({ unitCost: 11400, inQty: 50, inValue: 570000, outQty: 40, outValue: 456000, closingQty: 10, closingValue: 114000 });

    // 3) Báo cáo NXT TOÀN CÔNG TY (không lọc kho): loại CK nội bộ cho CẢ mặt hàng không theo kho lẫn theo kho!
    const nxtAllNw = (
      await accountant.get(`/api/reports/inventory-summary?from=2026-08-01&to=2026-08-31&itemId=${itemK1Nw}`)
    ).body.data;
    expect(nxtAllNw.rows).toHaveLength(1);
    expect(nxtAllNw.rows[0]).toMatchObject({
      openingQty: 0,
      openingValue: 0,
      inQty: 170,
      inValue: 1890000,
      outQty: 100,
      outValue: 1111765,
      closingQty: 70,
      closingValue: 778235,
    });

    const nxtAllBw = (
      await accountant.get(`/api/reports/inventory-summary?from=2026-08-01&to=2026-08-31&itemId=${itemK2Bw}`)
    ).body.data;
    expect(nxtAllBw.rows).toHaveLength(1);
    expect(nxtAllBw.rows[0]).toMatchObject({
      inQty: 170,
      inValue: 1890000,
      outQty: 100,
      outValue: 1116000, // K1 XK 60×11.000 (660.000) + K2 XK 40×11.400 (456.000)
      closingQty: 70,
      closingValue: 774000, // 660.000 + 114.000
    });

    // 4) Báo cáo NXT LỌC THEO MỘT KHO: vẫn hiện CK đi của K1 và CK đến của K2!
    const nxtK1Nw = (
      await accountant.get(`/api/reports/inventory-summary?from=2026-08-01&to=2026-08-31&warehouseId=${ids.wh1}&itemId=${itemK1Nw}`)
    ).body.data;
    expect(nxtK1Nw.rows[0]).toMatchObject({ inQty: 150, inValue: 1650000, outQty: 90, closingQty: 60 });

    const nxtK2Nw = (
      await accountant.get(`/api/reports/inventory-summary?from=2026-08-01&to=2026-08-31&warehouseId=${ids.wh2}&itemId=${itemK1Nw}`)
    ).body.data;
    expect(nxtK2Nw.rows[0]).toMatchObject({ inQty: 50, outQty: 40, closingQty: 10 });
  });

  it('K2 (BR14): chặn đổi chế độ theo kho / không theo kho khi chạy tính giá trong cùng năm tài chính', async () => {
    // Phát sinh tháng 09/2026: xuất hết 60 tồn K1 của itemK2Bw
    const xk9 = await postDoc(staff, keeper, accountant, {
      docType: 'XK',
      docDate: '2026-09-05',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Xuất hết 60 tồn K1 tháng 09',
      lines: [{ itemId: itemK2Bw, unitId: ids.kg, qty: 60, binId: ids.bin1 }],
    });

    const runsBefore = db.prepare('SELECT COUNT(*) FROM costing_runs').pluck().get();
    const ledgerBefore = db.prepare('SELECT id, unit_cost, value_in, value_out FROM stock_ledger ORDER BY id').all();

    // 1) Tháng 09 chạy company_wide cho toàn bộ (itemK2Bw đã tính theo kho ở T08) → 422 BR14_COSTING_METHOD_LOCKED
    const conflictAll = await accountant.post('/api/costing-runs').send({
      year: 2026,
      month: 9,
      scope: 'all',
      byWarehouseMode: 'company_wide',
    });
    expect(conflictAll.status).toBe(422);
    expect(conflictAll.body.error.code).toBe('BR14_COSTING_METHOD_LOCKED');

    // 2) Tháng 09 chạy company_wide riêng cho itemK2Bw → cũng bị chặn BR14
    const conflictSelBw = await accountant.post('/api/costing-runs').send({
      year: 2026,
      month: 9,
      scope: 'selected',
      itemIds: [itemK2Bw],
      byWarehouseMode: 'company_wide',
    });
    expect(conflictSelBw.status).toBe(422);
    expect(conflictSelBw.body.error.code).toBe('BR14_COSTING_METHOD_LOCKED');

    // 3) Tháng 09 chạy by_warehouse riêng cho itemK1Nw (đã tính không theo kho ở T08) → cũng bị chặn BR14
    const conflictSelNw = await accountant.post('/api/costing-runs').send({
      year: 2026,
      month: 9,
      scope: 'selected',
      itemIds: [itemK1Nw],
      byWarehouseMode: 'by_warehouse',
    });
    expect(conflictSelNw.status).toBe(422);
    expect(conflictSelNw.body.error.code).toBe('BR14_COSTING_METHOD_LOCKED');

    // 4) Thử chạy lại chính tháng 08 bằng company_wide cho itemK2Bw → vẫn bị chặn BR14 (lần tính đầu tiên trong năm quyết định)
    const conflictSameMonth = await accountant.post('/api/costing-runs').send({
      year: 2026,
      month: 8,
      scope: 'selected',
      itemIds: [itemK2Bw],
      byWarehouseMode: 'company_wide',
    });
    expect(conflictSameMonth.status).toBe(422);
    expect(conflictSameMonth.body.error.code).toBe('BR14_COSTING_METHOD_LOCKED');

    // Không ghi gì vào DB khi bị chặn
    expect(db.prepare('SELECT COUNT(*) FROM costing_runs').pluck().get()).toBe(runsBefore);
    expect(db.prepare('SELECT id, unit_cost, value_in, value_out FROM stock_ledger ORDER BY id').all()).toEqual(ledgerBefore);

    // 5) Chạy tháng 09 đúng phương pháp đã dùng trong năm (item_default) → 201 và xuất hết 60 tồn K1 = 660.000đ, tồn 0 = 0đ
    const ok9 = await accountant.post('/api/costing-runs').send({
      year: 2026,
      month: 9,
      scope: 'all',
      byWarehouseMode: 'item_default',
    });
    expect(ok9.status, JSON.stringify(ok9.body)).toBe(201);
    expect(db.prepare('SELECT value_out FROM stock_ledger WHERE document_id = ?').pluck().get(xk9.id)).toBe(660000);
    const c9K1 = ok9.body.data.itemCosts.find((c) => c.periodYm === 202609 && c.itemId === itemK2Bw && c.warehouseId === ids.wh1);
    expect(c9K1).toMatchObject({ openingQty: 60, openingValue: 660000, outQty: 60, outValue: 660000, closingQty: 0, closingValue: 0 });
  });

  it('Điểm nhỏ 01-VT / 02-VT: tiêu đề cột chữ ký nhiều dòng không chồng lên dòng "(Ký, họ tên)"', () => {
    for (const form of ['01-VT', '02-VT']) {
      const layout = computeVoucherSignatureLayout(form);
      expect(layout.cols.length).toBe(form === '01-VT' ? 4 : 5);
      const chiefCol = layout.cols.find((c) => c.title.includes('Kế toán trưởng'));
      expect(chiefCol).toBeTruthy();
      expect(chiefCol.sub).toBeTruthy();
      // Dòng "(Ký, họ tên)" nằm hoàn toàn bên dưới tiêu đề cao nhất (kể cả dòng phụ xuống nhiều dòng), cách ít nhất 4pt
      for (const col of layout.cols) {
        expect(layout.hintOffsetY).toBeGreaterThanOrEqual(col.totalH + 4);
      }
      expect(layout.hintOffsetY).toBeGreaterThan(24);
    }
  });
});
