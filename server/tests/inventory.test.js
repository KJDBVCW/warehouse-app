import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { openDb, closeDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { runSeed } from '../src/db/seed.js';
import { createApp } from '../src/app.js';
import { rebuildStockBalances } from '../src/core/posting/index.js';

let app;
let db;
let admin;
let staff; // WH_STAFF: lập phiếu ở K-NVL
let keeper; // STOREKEEPER: duyệt cấp 1 ở K-NVL
let accountant; // WH_ACCOUNTANT: duyệt cấp 2 + bỏ ghi sổ ở K-NVL
let dualApprover; // giữ cả STOREKEEPER + WH_ACCOUNTANT để kiểm tra BR-D1 cùng người duyệt 2 cấp
let otherWhUser; // chỉ được phân quyền K-TP (không có K-NVL)

const ids = {};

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

  ids.binPog = (
    await admin.post('/api/bins').send({ zoneId: ids.zoneStorage, code: 'B-POG', capacity: 500, capacityUnit: 'kg', allowMixedLots: true })
  ).body.data.id;
  ids.binSame = (
    await admin.post('/api/bins').send({ zoneId: ids.zoneStorage, code: 'B-SAME', capacity: 1000, capacityUnit: 'kg', allowMixedLots: true })
  ).body.data.id;
  ids.binGrp = (await admin.post('/api/bins').send({ zoneId: ids.zoneGroup, code: 'B-GRP', capacity: 2000, capacityUnit: 'kg' })).body.data.id;
  ids.binFree = (await admin.post('/api/bins').send({ zoneId: ids.zoneStorage, code: 'B-FREE' })).body.data.id;
  ids.binWh2 = (await admin.post('/api/bins').send({ zoneId: ids.zoneWh2, code: 'TP-01' })).body.data.id;

  // Mặt hàng quản lý lô có quy đổi 1 BAO = 25 KG và POG = B-POG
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

  // Mặt hàng không quản lý lô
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

  ids.ncc = (await admin.post('/api/partners').send({ code: 'NCC-1', name: 'Công ty Hạt Nhựa', isSupplier: true })).body.data.id;
  ids.kh = (await admin.post('/api/partners').send({ code: 'KH-1', name: 'Công ty Bao Bì', isCustomer: true })).body.data.id;

  // 3. Tạo người dùng và gán kho
  const mkUser = async (username, fullName, roleCodes, whIds) => {
    const r = await admin.post('/api/users').send({ username, fullName, password: 'p1', roleCodes });
    expect(r.status).toBe(201);
    const uid = r.body.data.id;
    await admin.put(`/api/users/${uid}/warehouses`).send({ warehouseIds: whIds });
    return { id: uid, agent: await loginAs(username, 'p1') };
  };

  staff = (await mkUser('nv1', 'Nhân viên kho 1', ['WH_STAFF'], [ids.wh1])).agent;
  keeper = (await mkUser('tk1', 'Thủ kho 1', ['STOREKEEPER'], [ids.wh1])).agent;
  accountant = (await mkUser('kt1', 'Kế toán kho 1', ['WH_ACCOUNTANT'], [ids.wh1])).agent;
  dualApprover = (await mkUser('dual', 'Kiêm nhiệm', ['STOREKEEPER', 'WH_ACCOUNTANT'], [ids.wh1])).agent;
  otherWhUser = (await mkUser('tk2', 'Thủ kho TP', ['STOREKEEPER', 'WH_STAFF'], [ids.wh2])).agent;
  ids.bodAgent = (await mkUser('bod1', 'Giám đốc', ['BOD'], [ids.wh1])).agent;
});

afterAll(() => closeDb());

describe('phiếu nhập kho, duyệt 2 cấp, ghi sổ và quy đổi đơn vị', () => {
  it('lập phiếu nhập tạo lô mới (quy đổi BAO → KG), duyệt 2 cấp tự ghi sổ, tồn tăng đúng và cảnh báo vượt sức chứa (BR-V2)', async () => {
    // Nhập 25 BAO (= 625 KG) vào ô B-POG sức chứa 500 KG → cảnh báo BR-V2 nhưng KHÔNG chặn
    const create = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-05-10',
      reason: 'purchase',
      warehouseId: ids.wh1,
      partnerId: ids.ncc,
      note: 'Nhập lô PP đầu tiên',
      lines: [
        {
          itemId: ids.itemLot,
          unitId: ids.bao,
          qty: 25,
          newLot: { lotNo: 'LO-2026-A', mfgDate: '2026-05-01', expDate: '2027-05-01' },
          binId: ids.binPog,
          unitCost: 800000, // 800,000 đ/bao = 32,000 đ/kg
        },
      ],
    });
    expect(create.status).toBe(201);
    const doc = create.body.data;
    expect(doc.docNo).toBe('NK2026-00001');
    expect(doc.status).toBe('draft');
    expect(doc.lines[0].baseQty).toBe(625);
    expect(doc.lines[0].amount).toBe(20000000);
    expect(doc.warnings.some((w) => w.code === 'BR-V2_BIN_OVER_CAPACITY')).toBe(true);
    ids.nk1 = doc.id;
    ids.lotA = doc.lines[0].lotId;

    // Khi đang ở Nháp, tồn kho chưa thay đổi (BR01)
    expect((await staff.get(`/api/stock/available?itemId=${ids.itemLot}&warehouseId=${ids.wh1}`)).body.data.totalQty).toBe(0);

    // Gửi duyệt → pending_l1
    const sub = await staff.post(`/api/inventory-documents/${doc.id}/submit`).send({ version: doc.version });
    expect(sub.status).toBe(200);
    expect(sub.body.data.status).toBe('pending_l1');

    // MH25: Thủ kho thấy phiếu trong danh sách chờ duyệt; Kế toán chưa thấy; Người lập không thấy
    expect((await keeper.get('/api/approvals/pending')).body.data.map((x) => x.id)).toContain(doc.id);
    expect((await accountant.get('/api/approvals/pending')).body.data.map((x) => x.id)).not.toContain(doc.id);
    expect((await staff.get('/api/approvals/pending')).body.data.map((x) => x.id)).not.toContain(doc.id);

    // Kế toán không duyệt được cấp 1 (sai vai trò)
    const wrongRole = await accountant.post(`/api/inventory-documents/${doc.id}/approve`).send({ version: sub.body.data.version });
    expect(wrongRole.status).toBe(403);

    // Thủ kho duyệt cấp 1 → pending_l2
    const l1 = await keeper.post(`/api/inventory-documents/${doc.id}/approve`).send({ version: sub.body.data.version, comment: 'Đủ hàng' });
    expect(l1.status).toBe(200);
    expect(l1.body.data.status).toBe('pending_l2');

    // MH25: Kế toán thấy phiếu; Thủ kho không còn thấy
    expect((await accountant.get('/api/approvals/pending')).body.data.map((x) => x.id)).toContain(doc.id);
    expect((await keeper.get('/api/approvals/pending')).body.data.map((x) => x.id)).not.toContain(doc.id);

    // Kế toán duyệt cấp 2 → tự ghi sổ (posted)
    const l2 = await accountant.post(`/api/inventory-documents/${doc.id}/approve`).send({ version: l1.body.data.version, comment: 'Khớp giá' });
    expect(l2.status).toBe(200);
    expect(l2.body.data.status).toBe('posted');
    expect(l2.body.data.approvalHistories).toHaveLength(3); // submit + L1 + L2

    // Kiểm tra tồn kho theo kho/ô/lô (BR04)
    const stock = (await staff.get(`/api/stock/available?itemId=${ids.itemLot}&warehouseId=${ids.wh1}`)).body.data;
    expect(stock.totalQty).toBe(625);
    expect(stock.byBinLot).toHaveLength(1);
    expect(stock.byBinLot[0]).toMatchObject({ binId: ids.binPog, lotId: ids.lotA, qty: 625 });

    // Quét QR DOC:NK2026-00001 và số phiếu trần mở đúng phiếu
    const scan1 = await staff.get('/api/scan/' + encodeURIComponent('DOC:NK2026-00001'));
    expect(scan1.status).toBe(200);
    expect(scan1.body.data).toMatchObject({ type: 'document', id: doc.id, docType: 'NK', docNo: 'NK2026-00001' });
    const scan2 = await staff.get('/api/scan/NK2026-00001');
    expect(scan2.body.data.id).toBe(doc.id);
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
      baseUnitId: ids.cai, // đổi từ KG → CAI
      lotTracked: true,
    });
    expect(changeUnit.status).toBe(422);
    expect(changeUnit.body.error.code).toBe('BR12_BASE_UNIT_LOCKED');
  });
});

describe('quy tắc duyệt (BR-D1..BR-D7), version 409, quyền kho (BR17)', () => {
  it('BR-D1: người lập không tự duyệt; một người không duyệt cả 2 cấp; BR-D2: từ chối bắt buộc lý do về Nháp', async () => {
    // Thủ kho tự lập phiếu → không được tự duyệt cấp 1
    const c = await keeper.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-05-11',
      reason: 'other',
      warehouseId: ids.wh1,
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 10, binId: ids.binFree, unitCost: 15000 }],
    });
    const doc = c.body.data;
    const sub = await keeper.post(`/api/inventory-documents/${doc.id}/submit`).send({ version: doc.version });
    const selfApp = await keeper.post(`/api/inventory-documents/${doc.id}/approve`).send({ version: sub.body.data.version });
    expect(selfApp.status).toBe(422);
    expect(selfApp.body.error.code).toBe('BR-D1_SELF_APPROVAL');

    // Từ chối không có lý do bị chặn (BR-D2)
    const badRej = await dualApprover.post(`/api/inventory-documents/${doc.id}/reject`).send({ version: sub.body.data.version, comment: '   ' });
    expect(badRej.status).toBe(422);
    expect(badRej.body.error.code).toBe('BR-D2_REASON_REQUIRED');

    // Từ chối có lý do → về Nháp
    const rej = await dualApprover
      .post(`/api/inventory-documents/${doc.id}/reject`)
      .send({ version: sub.body.data.version, comment: 'Sai số lượng' });
    expect(rej.status).toBe(200);
    expect(rej.body.data.status).toBe('draft');

    // Gửi lại → dualApprover duyệt cấp 1 → không được duyệt tiếp cấp 2
    const sub2 = await keeper.post(`/api/inventory-documents/${doc.id}/submit`).send({ version: rej.body.data.version });
    const l1 = await dualApprover.post(`/api/inventory-documents/${doc.id}/approve`).send({ version: sub2.body.data.version });
    expect(l1.body.data.status).toBe('pending_l2');
    const samePersonL2 = await dualApprover.post(`/api/inventory-documents/${doc.id}/approve`).send({ version: l1.body.data.version });
    expect(samePersonL2.status).toBe(422);
    expect(samePersonL2.body.error.code).toBe('BR-D1_SAME_APPROVER');

    // Kế toán khác duyệt cấp 2 thành công
    const l2 = await accountant.post(`/api/inventory-documents/${doc.id}/approve`).send({ version: l1.body.data.version });
    expect(l2.body.data.status).toBe('posted');
  });

  it('BR-D3: sửa phiếu đang chờ duyệt → về Nháp, mất lượt duyệt; version lệch trả 409', async () => {
    const c = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-05-12',
      reason: 'other',
      warehouseId: ids.wh1,
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 5, binId: ids.binFree, unitCost: 10000 }],
    });
    const doc = c.body.data;
    const sub = await staff.post(`/api/inventory-documents/${doc.id}/submit`).send({ version: doc.version });
    const l1 = await keeper.post(`/api/inventory-documents/${doc.id}/approve`).send({ version: sub.body.data.version });
    expect(l1.body.data.status).toBe('pending_l2');

    // Gửi version cũ (1) bị 409 VERSION_CONFLICT
    const stale = await staff.put(`/api/inventory-documents/${doc.id}`).send({
      docType: 'NK',
      docDate: '2026-05-12',
      reason: 'other',
      warehouseId: ids.wh1,
      version: doc.version,
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 6, binId: ids.binFree, unitCost: 10000 }],
    });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');

    // Sửa với version mới nhất khi đang pending_l2 → về Nháp
    const upd = await staff.put(`/api/inventory-documents/${doc.id}`).send({
      docType: 'NK',
      docDate: '2026-05-12',
      reason: 'other',
      warehouseId: ids.wh1,
      version: l1.body.data.version,
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 6, binId: ids.binFree, unitCost: 10000 }],
    });
    expect(upd.status).toBe(200);
    expect(upd.body.data.status).toBe('draft');

    // Hủy phiếu Nháp thành công
    const cancel = await staff.post(`/api/inventory-documents/${doc.id}/cancel`).send({ version: upd.body.data.version });
    expect(cancel.status).toBe(200);
    expect(cancel.body.data.status).toBe('cancelled');
  });

  it('BR17 & BR-D5: người không được phân kho không lập, xem hay duyệt được phiếu của kho đó', async () => {
    const createDenied = await otherWhUser.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-05-12',
      reason: 'other',
      warehouseId: ids.wh1,
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 1, binId: ids.binFree }],
    });
    expect(createDenied.status).toBe(403);

    const viewDenied = await otherWhUser.get(`/api/inventory-documents/${ids.nk1}`);
    expect(viewDenied.status).toBe(403);

    // Tạo phiếu ở K-NVL và gửi duyệt → otherWhUser (dù có vai trò STOREKEEPER) không duyệt được
    const c = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-05-12',
      reason: 'other',
      warehouseId: ids.wh1,
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 1, binId: ids.binFree }],
    });
    const sub = await staff.post(`/api/inventory-documents/${c.body.data.id}/submit`).send({ version: c.body.data.version });
    const appDenied = await otherWhUser.post(`/api/inventory-documents/${c.body.data.id}/approve`).send({ version: sub.body.data.version });
    expect(appDenied.status).toBe(403);
    expect((await otherWhUser.get('/api/approvals/pending')).body.data.map((x) => x.id)).not.toContain(c.body.data.id);
  });
});

describe('phiếu xuất kho, BR03 (xuất âm), BR-L2 (lô hết hạn/khóa), thẻ kho và bỏ ghi sổ', () => {
  it('xuất kho qua 2 cấp → tồn giảm, có giá tạm tính, thẻ kho đúng tồn đầu/nhập/xuất/cuối', async () => {
    const c = await staff.post('/api/inventory-documents').send({
      docType: 'XK',
      docDate: '2026-05-15',
      reason: 'sales',
      warehouseId: ids.wh1,
      partnerId: ids.kh,
      note: 'Xuất bán lần 1',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 200, lotId: ids.lotA, binId: ids.binPog }],
    });
    expect(c.status).toBe(201);
    const doc = c.body.data;
    expect(doc.docNo).toBe('XK2026-00001');

    const sub = await staff.post(`/api/inventory-documents/${doc.id}/submit`).send({ version: doc.version });
    const l1 = await keeper.post(`/api/inventory-documents/${doc.id}/approve`).send({ version: sub.body.data.version });
    const l2 = await accountant.post(`/api/inventory-documents/${doc.id}/approve`).send({ version: l1.body.data.version });
    expect(l2.status).toBe(200);
    expect(l2.body.data.status).toBe('posted');
    // Giá tạm = 32,000 đ/kg (từ phiếu nhập NK1) → 200 × 32,000 = 6,400,000 đ
    expect(l2.body.data.lines[0].unitCost).toBe(32000);
    expect(l2.body.data.lines[0].amount).toBe(6400000);
    ids.xk1 = doc.id;

    // Tồn còn 625 - 200 = 425 KG
    expect((await staff.get(`/api/stock/available?itemId=${ids.itemLot}&warehouseId=${ids.wh1}`)).body.data.totalQty).toBe(425);

    // Thẻ kho cả tháng 5: tồn đầu 0, nhập 625, xuất 200, tồn cuối 425
    const card1 = (
      await staff.get(`/api/reports/stock-card?itemId=${ids.itemLot}&warehouseId=${ids.wh1}&from=2026-05-01&to=2026-05-31`)
    ).body.data;
    expect(card1).toMatchObject({ openingQty: 0, totalInQty: 625, totalOutQty: 200, closingQty: 425 });
    expect(card1.rows).toHaveLength(2);
    expect(card1.rows[1].balanceQty).toBe(425);

    // Thẻ kho từ 12/05 đến 31/05: tồn đầu = 625, nhập = 0, xuất = 200, tồn cuối = 425
    const card2 = (
      await staff.get(`/api/reports/stock-card?itemId=${ids.itemLot}&warehouseId=${ids.wh1}&from=2026-05-12&to=2026-05-31`)
    ).body.data;
    expect(card2).toMatchObject({ openingQty: 625, totalInQty: 0, totalOutQty: 200, closingQty: 425 });
  });

  it('BR03 & BR-D4: xuất vượt tồn bị chặn tại thời điểm ghi sổ (kể cả khi 2 phiếu cạnh tranh tồn)', async () => {
    // Tồn hiện có 425 KG; lập 2 phiếu cùng xin xuất 300 KG
    const mkIssue = () =>
      staff.post('/api/inventory-documents').send({
        docType: 'XK',
        docDate: '2026-05-16',
        reason: 'sales',
        warehouseId: ids.wh1,
        partnerId: ids.kh,
        lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 300, lotId: ids.lotA, binId: ids.binPog }],
      });
    const d1 = (await mkIssue()).body.data;
    const d2 = (await mkIssue()).body.data;

    // Cả hai gửi duyệt và qua cấp 1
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

    // Phiếu 1 duyệt cấp 2 thành công → tồn còn 125 KG
    const d1L2 = await accountant.post(`/api/inventory-documents/${d1.id}/approve`).send({ version: d1L1.version });
    expect(d1L2.status).toBe(200);
    expect(d1L2.body.data.status).toBe('posted');

    // Phiếu 2 duyệt cấp 2 → bị chặn BR03_NEGATIVE_STOCK và giữ nguyên trạng thái pending_l2
    const d2L2 = await accountant.post(`/api/inventory-documents/${d2.id}/approve`).send({ version: d2L1.version });
    expect(d2L2.status).toBe(422);
    expect(d2L2.body.error.code).toBe('BR03_NEGATIVE_STOCK');
    expect(d2L2.body.error.details[0].field).toBe('lines.0.qty');
    expect((await staff.get(`/api/inventory-documents/${d2.id}`)).body.data.status).toBe('pending_l2');

    // Bỏ ghi sổ phiếu 1 → tồn khôi phục về 425 KG (T2)
    const unpost = await accountant.post(`/api/inventory-documents/${d1.id}/unpost`).send({ version: d1L2.body.data.version });
    expect(unpost.status).toBe(200);
    expect(unpost.body.data.status).toBe('draft');
    expect((await staff.get(`/api/stock/available?itemId=${ids.itemLot}&warehouseId=${ids.wh1}`)).body.data.totalQty).toBe(425);

    // Dựng lại stock_balances từ stock_ledger cho kết quả khớp hoàn toàn
    rebuildStockBalances();
    expect((await staff.get(`/api/stock/available?itemId=${ids.itemLot}&warehouseId=${ids.wh1}`)).body.data.totalQty).toBe(425);
  });

  it('BR-L2: xuất bán lô hết hạn / khóa bị chặn, xuất hủy lô hết hạn được phép', async () => {
    // Nhập 1 lô đã hết hạn (2025-01-01) vào B-SAME
    const nk = (
      await staff.post('/api/inventory-documents').send({
        docType: 'NK',
        docDate: '2026-05-16',
        reason: 'other',
        warehouseId: ids.wh1,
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
      })
    ).body.data;
    const lotExpId = nk.lines[0].lotId;
    const s1 = (await staff.post(`/api/inventory-documents/${nk.id}/submit`).send({ version: nk.version })).body.data;
    const s2 = (await keeper.post(`/api/inventory-documents/${nk.id}/approve`).send({ version: s1.version })).body.data;
    await accountant.post(`/api/inventory-documents/${nk.id}/approve`).send({ version: s2.version });

    // Xuất bán lô hết hạn bị chặn ngay (BR-L2_LOT_EXPIRED)
    const sellExp = await staff.post('/api/inventory-documents').send({
      docType: 'XK',
      docDate: '2026-05-16',
      reason: 'sales',
      warehouseId: ids.wh1,
      partnerId: ids.kh,
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 10, lotId: lotExpId, binId: ids.binSame }],
    });
    expect(sellExp.status).toBe(422);
    expect(sellExp.body.error.code).toBe('BR-L2_LOT_EXPIRED');

    // Xuất hủy (disposal) lô hết hạn được phép và ghi sổ bình thường
    const disp = (
      await staff.post('/api/inventory-documents').send({
        docType: 'XK',
        docDate: '2026-05-16',
        reason: 'disposal',
        warehouseId: ids.wh1,
        lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 10, lotId: lotExpId, binId: ids.binSame }],
      })
    ).body.data;
    const ds1 = (await staff.post(`/api/inventory-documents/${disp.id}/submit`).send({ version: disp.version })).body.data;
    const ds2 = (await keeper.post(`/api/inventory-documents/${disp.id}/approve`).send({ version: ds1.version })).body.data;
    const ds3 = await accountant.post(`/api/inventory-documents/${disp.id}/approve`).send({ version: ds2.version });
    expect(ds3.status).toBe(200);
    expect(ds3.body.data.status).toBe('posted');

    // BR-D4: lô còn hạn lúc lập phiếu, nhưng bị khóa trước lúc duyệt cấp 2 → bị chặn lúc ghi sổ!
    const xkLock = (
      await staff.post('/api/inventory-documents').send({
        docType: 'XK',
        docDate: '2026-05-16',
        reason: 'sales',
        warehouseId: ids.wh1,
        partnerId: ids.kh,
        lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 5, lotId: ids.lotA, binId: ids.binPog }],
      })
    ).body.data;
    const ls1 = (await staff.post(`/api/inventory-documents/${xkLock.id}/submit`).send({ version: xkLock.version })).body.data;
    const ls2 = (await keeper.post(`/api/inventory-documents/${xkLock.id}/approve`).send({ version: ls1.version })).body.data;
    await admin.post(`/api/lots/${ids.lotA}/status`).send({ status: 'locked' });
    const ls3 = await accountant.post(`/api/inventory-documents/${xkLock.id}/approve`).send({ version: ls2.version });
    expect(ls3.status).toBe(422);
    expect(ls3.body.error.code).toBe('BR-L2_LOT_LOCKED');
    // Mở khóa lại lô A
    await admin.post(`/api/lots/${ids.lotA}/status`).send({ status: 'available' });
  });

  it('BR08 & BR07: không lập, sửa, bỏ ghi sổ trong kỳ đã khóa; không sửa chứng từ đã ghi sổ', async () => {
    // Chứng từ đã ghi sổ không sửa được (BR07)
    const xk = (await staff.get(`/api/inventory-documents/${ids.xk1}`)).body.data;
    const editPosted = await staff.put(`/api/inventory-documents/${ids.xk1}`).send({
      docType: 'XK',
      docDate: '2026-05-15',
      reason: 'sales',
      warehouseId: ids.wh1,
      partnerId: ids.kh,
      version: xk.version,
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 100, lotId: ids.lotA, binId: ids.binPog }],
    });
    expect(editPosted.status).toBe(422);
    expect(editPosted.body.error.code).toBe('BR07_POSTED_IMMUTABLE');

    // Khóa kỳ 05/2026 → chặn lập phiếu mới và chặn bỏ ghi sổ (BR08)
    db.prepare("UPDATE periods SET lock_status = 'locked' WHERE year = 2026 AND month = 5").run();
    const lockedCreate = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-05-20',
      reason: 'other',
      warehouseId: ids.wh1,
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 1, binId: ids.binFree }],
    });
    expect(lockedCreate.status).toBe(422);
    expect(lockedCreate.body.error.code).toBe('BR08_PERIOD_LOCKED');

    const lockedUnpost = await accountant.post(`/api/inventory-documents/${ids.xk1}/unpost`).send({ version: xk.version });
    expect(lockedUnpost.status).toBe(422);
    expect(lockedUnpost.body.error.code).toBe('BR08_PERIOD_LOCKED');

    // Mở lại kỳ 05/2026
    db.prepare("UPDATE periods SET lock_status = 'open' WHERE year = 2026 AND month = 5").run();

    // Không thể bỏ ghi sổ NK1 khi 200 KG đã được xuất ở XK1 nếu tồn âm (ở đây tồn 425 < 625)
    const nk1 = (await accountant.get(`/api/inventory-documents/${ids.nk1}`)).body.data;
    const unpostNk = await accountant.post(`/api/inventory-documents/${ids.nk1}/unpost`).send({ version: nk1.version });
    expect(unpostNk.status).toBe(422);
    expect(unpostNk.body.error.code).toBe('BR03_NEGATIVE_STOCK');
  });
});

describe('gợi ý Putaway 4 bước và FEFO', () => {
  it('Putaway trả về đúng thứ tự bước 1 (POG) → bước 2 (cùng hàng/lô) → bước 3 (khu nhóm) → bước 4 (ô trống khu lưu trữ)', async () => {
    // Đưa thêm 10 KG lô A vào B-SAME để B-SAME có cùng mặt hàng & lô (bước 2)
    const nk = (
      await staff.post('/api/inventory-documents').send({
        docType: 'NK',
        docDate: '2026-06-01',
        reason: 'other',
        warehouseId: ids.wh1,
        lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 10, lotId: ids.lotA, binId: ids.binSame, unitCost: 30000 }],
      })
    ).body.data;
    const s1 = (await staff.post(`/api/inventory-documents/${nk.id}/submit`).send({ version: nk.version })).body.data;
    const s2 = (await keeper.post(`/api/inventory-documents/${nk.id}/approve`).send({ version: s1.version })).body.data;
    await accountant.post(`/api/inventory-documents/${nk.id}/approve`).send({ version: s2.version });

    // Tạo thêm 1 ô trống tinh trong khu lưu trữ để xuất hiện ở bước 4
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

  it('FEFO ưu tiên lô hạn dùng sớm hơn và loại lô hết hạn khi bán hàng', async () => {
    // Nhập lô B hạn dùng sớm hơn lô A (2026-12-01 < 2027-05-01) vào B-GRP
    const nk = (
      await staff.post('/api/inventory-documents').send({
        docType: 'NK',
        docDate: '2026-06-02',
        reason: 'other',
        warehouseId: ids.wh1,
        lines: [
          {
            itemId: ids.itemLot,
            unitId: ids.kg,
            qty: 80,
            newLot: { lotNo: 'LO-SOM-HON', expDate: '2026-12-01' },
            binId: ids.binGrp,
            unitCost: 31000,
          },
        ],
      })
    ).body.data;
    const s1 = (await staff.post(`/api/inventory-documents/${nk.id}/submit`).send({ version: nk.version })).body.data;
    const s2 = (await keeper.post(`/api/inventory-documents/${nk.id}/approve`).send({ version: s1.version })).body.data;
    await accountant.post(`/api/inventory-documents/${nk.id}/approve`).send({ version: s2.version });

    const pick = (
      await staff.get(`/api/suggestions/picking?itemId=${ids.itemLot}&warehouseId=${ids.wh1}&qty=100&reason=sales`)
    ).body.data;
    // Không chứa LO-HET-HAN
    expect(pick.allocations.some((a) => a.lotNo === 'LO-HET-HAN')).toBe(false);
    // Dòng đầu tiên phải là LO-SOM-HON (80 KG), dòng kế tiếp là LO-2026-A (20 KG)
    expect(pick.allocations[0]).toMatchObject({ lotNo: 'LO-SOM-HON', suggestedQty: 80 });
    expect(pick.allocations[1]).toMatchObject({ lotNo: 'LO-2026-A', suggestedQty: 20 });
    expect(pick.shortage).toBe(0);
  });
});

describe('số dư đầu kỳ (MH26, DK) nhập từ Excel và cấu hình duyệt', () => {
  it('nhập số dư đầu kỳ từ Excel, chặn duyệt khi chưa cấu hình, cấu hình xong duyệt 2 cấp ghi sổ đúng', async () => {
    const file = await xlsx(
      ['Ngày chứng từ', 'Mã kho', 'Mã ô', 'Mã hàng', 'Mã ĐVT', 'Số lô', 'Ngày SX', 'Hạn dùng', 'Số lượng', 'Đơn giá', 'Thành tiền', 'Ghi chú'],
      [
        ['2026-01-01', 'K-NVL', 'B-EMPTY-4', 'PP-01', 'BAO', 'LO-DK-01', '2025-12-15', '2027-12-15', 4, 750000, '', 'Tồn đầu kỳ PP'],
        ['2026-01-01', 'K-NVL', 'B-EMPTY-4', 'THUNG-01', '', '', '', '', 100, 12000, 1200000, 'Tồn đầu kỳ thùng'],
      ],
    );

    const val = await accountant.post('/api/imports/opening-balance/validate').attach('file', file, 'dk.xlsx');
    expect(val.status).toBe(200);
    expect(val.body.data).toMatchObject({ totalRows: 2, errorCount: 0 });

    const com = await accountant.post('/api/imports/opening-balance/commit').attach('file', file, 'dk.xlsx');
    expect(com.status).toBe(200);
    expect(com.body.data.imported).toBe(2);
    expect(com.body.data.documents).toHaveLength(1);
    const dkId = com.body.data.documents[0].id;
    expect(com.body.data.documents[0].docNo).toBe('DK2026-00001');

    // Gửi duyệt phiếu DK
    const dk = (await accountant.get(`/api/inventory-documents/${dkId}`)).body.data;
    const sub = (await accountant.post(`/api/inventory-documents/${dkId}/submit`).send({ version: dk.version })).body.data;
    expect(sub.status).toBe('pending_l1');

    // OPENING_BALANCE đang để trống trong approval_configs → không ai duyệt được
    const noCfg = await keeper.post(`/api/inventory-documents/${dkId}/approve`).send({ version: sub.version });
    expect(noCfg.status).toBe(422);
    expect(noCfg.body.error.code).toBe('APPROVAL_NOT_CONFIGURED');

    // Cấu hình duyệt cho OPENING_BALANCE: cấp 1 = STOREKEEPER, cấp 2 = BOD
    await admin.put('/api/approval-configs').send({
      items: [
        { docType: 'OPENING_BALANCE', level: 1, roleId: roleId('STOREKEEPER') },
        { docType: 'OPENING_BALANCE', level: 2, roleId: roleId('BOD') },
      ],
    });

    // Duyệt 2 cấp → tự ghi sổ → tồn tăng 4 BAO (= 100 KG) PP-01 lô LO-DK-01 và 100 CAI THUNG-01 tại B-EMPTY-4
    const l1 = (await keeper.post(`/api/inventory-documents/${dkId}/approve`).send({ version: sub.version })).body.data;
    expect(l1.status).toBe('pending_l2');
    const l2 = (await ids.bodAgent.post(`/api/inventory-documents/${dkId}/approve`).send({ version: l1.version })).body.data;
    expect(l2.status).toBe('posted');

    const avail = (await accountant.get(`/api/stock/available?warehouseId=${ids.wh1}&binId=${ids.binEmpty4}`)).body.data;
    expect(avail.byBinLot.find((x) => x.itemCode === 'PP-01')).toMatchObject({ lotNo: 'LO-DK-01', qty: 100 });
    expect(avail.byBinLot.find((x) => x.itemCode === 'THUNG-01')).toMatchObject({ qty: 100 });
  });
});
