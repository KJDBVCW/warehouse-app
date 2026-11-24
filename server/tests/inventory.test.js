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
let staff2; // WH_STAFF khác ở K-NVL (kiểm tra B3: không phải người lập)
let keeper; // STOREKEEPER: duyệt cấp 1 ở K-NVL và K-DK
let accountant; // WH_ACCOUNTANT: duyệt cấp 2 + bỏ ghi sổ ở K-NVL và K-DK
let dualApprover; // giữ cả STOREKEEPER + WH_ACCOUNTANT để kiểm tra BR-D1 cùng người duyệt 2 cấp
let otherWhUser; // chỉ được phân quyền K-TP (không có K-NVL)
let adminWithApproveRoles; // ADMIN được gán thêm STOREKEEPER + WH_ACCOUNTANT (kiểm tra B2)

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

  // Mặt hàng không quản lý lô, có giá kế hoạch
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

  // Mặt hàng thành phẩm KHÔNG có giá kế hoạch (kiểm tra B1: BR-C2_PLANNED_COST_MISSING)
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

  // 3. Tạo người dùng và gán kho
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
});

afterAll(() => closeDb());

describe('phiếu nhập kho, duyệt 2 cấp, ghi sổ, quy đổi đơn vị và A3 (không tạo lô lúc nháp)', () => {
  it('lập phiếu nhập tạo lô mới: chưa tạo lô lúc nháp (A3), duyệt 2 cấp tự tạo lô và ghi sổ, cảnh báo vượt sức chứa (BR-V2)', async () => {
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
    expect(doc.lines[0].lotId).toBeNull();
    expect(doc.lines[0].isPendingNewLot).toBe(true);
    expect(doc.lines[0].lotNo).toBe('LO-2026-A');
    expect(doc.warnings.some((w) => w.code === 'BR-V2_BIN_OVER_CAPACITY')).toBe(true);
    ids.nk1 = doc.id;

    // A3: Lô chưa được tạo trong bảng `lots` khi chứng từ mới ở trạng thái Nháp
    expect(db.prepare("SELECT COUNT(*) FROM lots WHERE lot_no = 'LO-2026-A'").pluck().get()).toBe(0);

    // Khi đang ở Nháp, tồn kho chưa thay đổi (BR01)
    expect((await staff.get(`/api/stock/available?itemId=${ids.itemLot}&warehouseId=${ids.wh1}`)).body.data.totalQty).toBe(0);

    // Gửi duyệt → pending_l1
    const sub = await staff.post(`/api/inventory-documents/${doc.id}/submit`).send({ version: doc.version });
    expect(sub.status).toBe(200);
    expect(sub.body.data.status).toBe('pending_l1');

    // MH25: Thủ kho thấy phiếu trong danh sách chờ duyệt; Kế toán chưa thấy; Người lập không thấy; ADMIN không thấy
    expect((await keeper.get('/api/approvals/pending')).body.data.map((x) => x.id)).toContain(doc.id);
    expect((await accountant.get('/api/approvals/pending')).body.data.map((x) => x.id)).not.toContain(doc.id);
    expect((await staff.get('/api/approvals/pending')).body.data.map((x) => x.id)).not.toContain(doc.id);
    expect((await adminWithApproveRoles.get('/api/approvals/pending')).body.data).toEqual([]);

    // Kế toán không duyệt được cấp 1 (sai vai trò)
    const wrongRole = await accountant.post(`/api/inventory-documents/${doc.id}/approve`).send({ version: sub.body.data.version });
    expect(wrongRole.status).toBe(403);

    // Thủ kho duyệt cấp 1 → pending_l2 (vẫn chưa tạo lô vì chưa ghi sổ)
    const l1 = await keeper.post(`/api/inventory-documents/${doc.id}/approve`).send({ version: sub.body.data.version, comment: 'Đủ hàng' });
    expect(l1.status).toBe(200);
    expect(l1.body.data.status).toBe('pending_l2');
    expect(db.prepare("SELECT COUNT(*) FROM lots WHERE lot_no = 'LO-2026-A'").pluck().get()).toBe(0);

    // Kế toán duyệt cấp 2 → tự tạo lô và ghi sổ (posted)
    const l2 = await accountant.post(`/api/inventory-documents/${doc.id}/approve`).send({ version: l1.body.data.version, comment: 'Khớp giá' });
    expect(l2.status).toBe(200);
    expect(l2.body.data.status).toBe('posted');
    expect(l2.body.data.approvalHistories).toHaveLength(3);
    expect(l2.body.data.lines[0].lotId).toBeTruthy();
    ids.lotA = l2.body.data.lines[0].lotId;
    expect(db.prepare("SELECT COUNT(*) FROM lots WHERE lot_no = 'LO-2026-A'").pluck().get()).toBe(1);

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

  it('A3: khi ghi sổ trùng số lô với cùng mặt hàng mà khác HSD/NSX → báo BR-L1_LOT_MISMATCH', async () => {
    const c = await staff.post('/api/inventory-documents').send({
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
          newLot: { lotNo: 'LO-2026-A', mfgDate: '2026-05-01', expDate: '2028-01-01' }, // HSD khác 2027-05-01
          binId: ids.binSame,
          unitCost: 30000,
        },
      ],
    });
    expect(c.status).toBe(201);
    const s = await staff.post(`/api/inventory-documents/${c.body.data.id}/submit`).send({ version: c.body.data.version });
    const a1 = await keeper.post(`/api/inventory-documents/${c.body.data.id}/approve`).send({ version: s.body.data.version });
    const a2 = await accountant.post(`/api/inventory-documents/${c.body.data.id}/approve`).send({ version: a1.body.data.version });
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

describe('quy tắc B1 (đơn giá), B5 (ghi chú khi không có chứng từ gốc), A2 (bắt buộc version)', () => {
  it('B5: không có chứng từ gốc mà bỏ trống ghi chú → lỗi 400 tại trường note', async () => {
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
    // purchase / other với đơn giá 0 → BR-C1_UNIT_COST_REQUIRED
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

    // production_finished để trống đơn giá trên mặt hàng CÓ giá kế hoạch (15,000) → tự điền 15,000
    const autoPlan = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-05-11',
      reason: 'production_finished',
      warehouseId: ids.wh1,
      note: 'Nhập TP lấy giá kế hoạch',
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 2, binId: ids.binFree }],
    });
    expect(autoPlan.status).toBe(201);
    expect(autoPlan.body.data.lines[0].unitCost).toBe(15000);
    expect(autoPlan.body.data.lines[0].amount).toBe(30000);

    // production_finished trên mặt hàng CHƯA có giá kế hoạch → BR-C2_PLANNED_COST_MISSING
    const noPlan = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-05-11',
      reason: 'production_finished',
      warehouseId: ids.wh1,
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

    // Thiếu version → 400
    expect((await staff.post(`/api/inventory-documents/${doc.id}/submit`).send({})).status).toBe(400);
    expect((await staff.post(`/api/inventory-documents/${doc.id}/cancel`).send({})).status).toBe(400);
    // Sai version → 409
    const badVer = await staff.post(`/api/inventory-documents/${doc.id}/submit`).send({ version: 999 });
    expect(badVer.status).toBe(409);
    expect(badVer.body.error.code).toBe('VERSION_CONFLICT');

    const sub = await staff.post(`/api/inventory-documents/${doc.id}/submit`).send({ version: doc.version });
    expect((await keeper.post(`/api/inventory-documents/${doc.id}/approve`).send({})).status).toBe(400);
    expect((await keeper.post(`/api/inventory-documents/${doc.id}/reject`).send({ comment: 'Lý do' })).status).toBe(400);

    const a1 = await keeper.post(`/api/inventory-documents/${doc.id}/approve`).send({ version: sub.body.data.version });
    const a2 = await accountant.post(`/api/inventory-documents/${doc.id}/approve`).send({ version: a1.body.data.version });
    expect(a2.body.data.status).toBe('posted');
    expect((await accountant.post(`/api/inventory-documents/${doc.id}/unpost`).send({})).status).toBe(400);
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

    // ADMIN vẫn xem được phiếu
    expect((await adminWithApproveRoles.get(`/api/inventory-documents/${c.body.data.id}`)).status).toBe(200);
    // Nhưng bị chặn duyệt cấp 1
    const app1 = await adminWithApproveRoles
      .post(`/api/inventory-documents/${c.body.data.id}/approve`)
      .send({ version: sub.body.data.version });
    expect(app1.status).toBe(422);
    expect(app1.body.error.code).toBe('BR-D6_ADMIN_CANNOT_APPROVE');

    // Qua cấp 1 bởi keeper → ADMIN tiếp tục bị chặn duyệt cấp 2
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

    // nv2 (cùng quyền, cùng kho nhưng không phải người lập) bị chặn sửa / gửi duyệt / hủy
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

    const cancelOther = await staff2.post(`/api/inventory-documents/${doc.id}/cancel`).send({ version: doc.version });
    expect(cancelOther.status).toBe(422);
    expect(cancelOther.body.error.code).toBe('BR-D7_NOT_CREATOR');

    // Kiểm tra mở rộng BR-D1: nếu keeper có vết từng sửa phiếu (trong document_editors), keeper không được duyệt phiếu đó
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
      note: 'Xuất bán lần 1',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 200, lotId: ids.lotA, binId: ids.binPog }],
    });
    expect(posted.docNo).toBe('XK2026-00001');
    expect(posted.status).toBe('posted');
    expect(posted.lines[0].unitCost).toBe(32000);
    expect(posted.lines[0].amount).toBe(6400000);
    ids.xk1 = posted.id;

    expect((await staff.get(`/api/stock/available?itemId=${ids.itemLot}&warehouseId=${ids.wh1}`)).body.data.totalQty).toBe(425);

    const card1 = (
      await staff.get(`/api/reports/stock-card?itemId=${ids.itemLot}&warehouseId=${ids.wh1}&from=2026-05-01&to=2026-05-31`)
    ).body.data;
    expect(card1).toMatchObject({ openingQty: 0, totalInQty: 625, totalOutQty: 200, closingQty: 425 });
    expect(card1.rows).toHaveLength(2);
    expect(card1.rows[1].balanceQty).toBe(425);

    const card2 = (
      await staff.get(`/api/reports/stock-card?itemId=${ids.itemLot}&warehouseId=${ids.wh1}&from=2026-05-12&to=2026-05-31`)
    ).body.data;
    expect(card2).toMatchObject({ openingQty: 625, totalInQty: 0, totalOutQty: 200, closingQty: 425 });
  });

  it('A1: xuất lùi ngày làm âm thẻ kho bị chặn (nêu ngày bị âm); nhập và xuất cùng ngày hợp lệ; bỏ ghi sổ NK làm âm ngày trung gian bị chặn', async () => {
    // Lô A mới được nhập 625 KG ngày 2026-05-10 → xuất 10 KG lùi về ngày 2026-05-05 phải bị chặn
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

    // Nhập 50 KG ngày 2026-05-10 (đã có 625) và xuất 10 KG CÙNG NGÀY 2026-05-10 (nhập trước, xuất sau) → hợp lệ
    const sameDayXk = await postDocFlow(staff, keeper, accountant, {
      docType: 'XK',
      docDate: '2026-05-10',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Xuất cùng ngày nhập (nhập trước xuất sau)',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 10, lotId: ids.lotA, binId: ids.binPog }],
    });
    expect(sameDayXk.status).toBe('posted');

    // Thử kịch bản bỏ ghi sổ NK làm âm tồn tại ngày trung gian dù tồn cuối vẫn dương:
    // Nhập 30 ngày 2026-05-20 vào B-SAME (lô mới LO-A1) → Xuất 25 ngày 2026-05-22 → Nhập 100 ngày 2026-05-25
    // Tồn hiện tại = 105, nhưng bỏ ghi sổ NK ngày 20/05 sẽ làm tồn ngày 22/05 thành -25 → CHẶN!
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
      .send({ version: nkEarly.version });
    expect(unpostEarly.status).toBe(422);
    expect(unpostEarly.body.error.code).toBe('BR03_NEGATIVE_STOCK');
    expect(unpostEarly.body.error.message).toContain('2026-05-22');

    // Bỏ ghi sổ sameDayXk để tồn lô A ở B-POG quay lại 425 KG cho các ca tiếp theo
    await accountant.post(`/api/inventory-documents/${sameDayXk.id}/unpost`).send({ version: sameDayXk.version });
  });

  it('B7 & BR-D4: chặn cứng xuất vượt tồn ngay khi lưu, khi gửi duyệt và khi ghi sổ (2 phiếu cạnh tranh tồn)', async () => {
    // Tồn lô A ở B-POG hiện có 425 KG → lập phiếu xuất 500 KG bị chặn ngay lúc lưu (B7)
    const overOnCreate = await staff.post('/api/inventory-documents').send({
      docType: 'XK',
      docDate: '2026-05-16',
      reason: 'sales',
      warehouseId: ids.wh1,
      partnerId: ids.kh,
      note: 'Xuất vượt tồn ngay lúc lưu',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 500, lotId: ids.lotA, binId: ids.binPog }],
    });
    expect(overOnCreate.status).toBe(422);
    expect(overOnCreate.body.error.code).toBe('BR03_NEGATIVE_STOCK');

    // Lập 3 phiếu cùng xin xuất 300 KG (mỗi phiếu <= 425 nên lưu nháp được)
    const mkIssue = (note) =>
      staff.post('/api/inventory-documents').send({
        docType: 'XK',
        docDate: '2026-05-16',
        reason: 'sales',
        warehouseId: ids.wh1,
        partnerId: ids.kh,
        note,
        lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 300, lotId: ids.lotA, binId: ids.binPog }],
      });
    const d1 = (await mkIssue('Cạnh tranh 1')).body.data;
    const d2 = (await mkIssue('Cạnh tranh 2')).body.data;
    const d3 = (await mkIssue('Cạnh tranh 3 - chặn lúc gửi')).body.data;

    // d1 và d2 gửi duyệt + qua cấp 1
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

    // Phiếu 3 gửi duyệt lúc tồn chỉ còn 125 KG → bị chặn ngay lúc submit (B7)
    const d3Sub = await staff.post(`/api/inventory-documents/${d3.id}/submit`).send({ version: d3.version });
    expect(d3Sub.status).toBe(422);
    expect(d3Sub.body.error.code).toBe('BR03_NEGATIVE_STOCK');

    // Phiếu 2 duyệt cấp 2 → bị chặn BR03_NEGATIVE_STOCK và giữ nguyên pending_l2 (BR-D4)
    const d2L2 = await accountant.post(`/api/inventory-documents/${d2.id}/approve`).send({ version: d2L1.version });
    expect(d2L2.status).toBe(422);
    expect(d2L2.body.error.code).toBe('BR03_NEGATIVE_STOCK');
    expect(d2L2.body.error.details[0].field).toBe('lines.0.qty');
    expect((await staff.get(`/api/inventory-documents/${d2.id}`)).body.data.status).toBe('pending_l2');

    // Bỏ ghi sổ phiếu 1 → tồn khôi phục về 425 KG (T2)
    const unpost = await accountant.post(`/api/inventory-documents/${d1.id}/unpost`).send({ version: d1L2.body.data.version });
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
    // Nhập 1 lô đã hết hạn (2025-01-01) vào B-SAME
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

    // Xuất bán VÀ xuất sản xuất lô hết hạn đều bị chặn (BR-L2_LOT_EXPIRED)
    const sellExp = await staff.post('/api/inventory-documents').send({
      docType: 'XK',
      docDate: '2026-05-16',
      reason: 'sales',
      warehouseId: ids.wh1,
      partnerId: ids.kh,
      note: 'Thử bán lô hết hạn',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 10, lotId: lotExpId, binId: ids.binSame }],
    });
    expect(sellExp.status).toBe(422);
    expect(sellExp.body.error.code).toBe('BR-L2_LOT_EXPIRED');

    const prodExp = await staff.post('/api/inventory-documents').send({
      docType: 'XK',
      docDate: '2026-05-16',
      reason: 'production_material',
      warehouseId: ids.wh1,
      note: 'Thử xuất SX lô hết hạn',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 10, lotId: lotExpId, binId: ids.binSame }],
    });
    expect(prodExp.status).toBe(422);
    expect(prodExp.body.error.code).toBe('BR-L2_LOT_EXPIRED');

    // Xuất hủy (disposal) lô hết hạn được phép
    const disp = await postDocFlow(staff, keeper, accountant, {
      docType: 'XK',
      docDate: '2026-05-16',
      reason: 'disposal',
      warehouseId: ids.wh1,
      note: 'Xuất hủy lô hết hạn',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 10, lotId: lotExpId, binId: ids.binSame }],
    });
    expect(disp.status).toBe('posted');

    // Nhập 1 lô rồi chuyển sang trạng thái quarantine (cách ly)
    const nkQ = await postDocFlow(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-05-16',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Nhập lô chờ kiểm tra',
      lines: [
        {
          itemId: ids.itemLot,
          unitId: ids.kg,
          qty: 40,
          newLot: { lotNo: 'LO-CACH-LY', expDate: '2027-05-16' },
          binId: ids.binSame,
          unitCost: 25000,
        },
      ],
    });
    const lotQId = nkQ.lines[0].lotId;
    await admin.post(`/api/lots/${lotQId}/status`).send({ status: 'quarantine' });

    // Xuất bán / xuất khác / xuất SX lô cách ly đều bị chặn với BR-L2_LOT_NOT_AVAILABLE
    for (const reason of ['sales', 'production_material', 'other']) {
      const r = await staff.post('/api/inventory-documents').send({
        docType: 'XK',
        docDate: '2026-05-16',
        reason,
        warehouseId: ids.wh1,
        ...(reason === 'sales' ? { partnerId: ids.kh } : {}),
        note: `Thử xuất ${reason} lô cách ly`,
        lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 5, lotId: lotQId, binId: ids.binSame }],
      });
      expect(r.status, reason).toBe(422);
      expect(r.body.error.code, reason).toBe('BR-L2_LOT_NOT_AVAILABLE');
    }

    // Trả nhà cung cấp (supplier_return) lô cách ly được phép và ghi sổ thành công
    const retSup = await postDocFlow(staff, keeper, accountant, {
      docType: 'XK',
      docDate: '2026-05-16',
      reason: 'supplier_return',
      warehouseId: ids.wh1,
      partnerId: ids.ncc,
      note: 'Trả hàng NCC lô không đạt',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 5, lotId: lotQId, binId: ids.binSame }],
    });
    expect(retSup.status).toBe('posted');

    // BR-D4: lô khả dụng lúc lập phiếu, bị chuyển sang quarantine trước lúc duyệt cấp 2 → bị chặn lúc ghi sổ!
    const xkLock = (
      await staff.post('/api/inventory-documents').send({
        docType: 'XK',
        docDate: '2026-05-16',
        reason: 'sales',
        warehouseId: ids.wh1,
        partnerId: ids.kh,
        note: 'Thử lô bị cách ly giữa chừng',
        lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 5, lotId: ids.lotA, binId: ids.binPog }],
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
      note: 'Thử sửa phiếu đã ghi sổ',
      version: xk.version,
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 100, lotId: ids.lotA, binId: ids.binPog }],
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

    const lockedUnpost = await accountant.post(`/api/inventory-documents/${ids.xk1}/unpost`).send({ version: xk.version });
    expect(lockedUnpost.status).toBe(422);
    expect(lockedUnpost.body.error.code).toBe('BR08_PERIOD_LOCKED');

    db.prepare("UPDATE periods SET lock_status = 'open' WHERE year = 2026 AND month = 5").run();

    const nk1 = (await accountant.get(`/api/inventory-documents/${ids.nk1}`)).body.data;
    const unpostNk = await accountant.post(`/api/inventory-documents/${ids.nk1}/unpost`).send({ version: nk1.version });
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
    await postDocFlow(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-06-02',
      reason: 'other',
      warehouseId: ids.wh1,
      note: 'Nhập lô hạn sớm hơn để kiểm thử FEFO',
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
    });

    const pick = (
      await staff.get(`/api/suggestions/picking?itemId=${ids.itemLot}&warehouseId=${ids.wh1}&qty=100&reason=sales`)
    ).body.data;
    expect(pick.allocations.some((a) => a.lotNo === 'LO-HET-HAN')).toBe(false);
    expect(pick.allocations.some((a) => a.lotNo === 'LO-CACH-LY')).toBe(false);
    expect(pick.allocations[0]).toMatchObject({ lotNo: 'LO-SOM-HON', suggestedQty: 80 });
    expect(pick.allocations[1]).toMatchObject({ lotNo: 'LO-2026-A', suggestedQty: 20 });
    expect(pick.shortage).toBe(0);
  });
});

describe('số dư đầu kỳ (MH26, DK): Excel, A3 (không tạo lô lúc nhập), B1 (giá > 0) và B6 (khóa khi kho có NK/XK)', () => {
  it('nhập số dư đầu kỳ từ Excel trên kho chưa phát sinh: chưa tạo lô lúc nhập (A3), chặn giá 0 (B1), duyệt 2 cấp ghi sổ đúng', async () => {
    // B1: Excel thiếu đơn giá (0) bị chặn
    const badFile = await xlsx(
      ['Ngày chứng từ', 'Mã kho', 'Mã ô', 'Mã hàng', 'Mã ĐVT', 'Số lô', 'Ngày SX', 'Hạn dùng', 'Số lượng', 'Đơn giá', 'Thành tiền', 'Ghi chú'],
      [['2026-01-01', 'K-DK', 'DK-01', 'THUNG-01', '', '', '', '', 10, 0, '', 'Giá 0']],
    );
    const badCommit = await accountant.post('/api/imports/opening-balance/commit').attach('file', badFile, 'bad.xlsx');
    expect(badCommit.status).toBe(422);
    expect(badCommit.body.error.code).toBe('BR-C1_UNIT_COST_REQUIRED');

    // File hợp lệ trên kho K-DK (chưa có NK/XK)
    const file = await xlsx(
      ['Ngày chứng từ', 'Mã kho', 'Mã ô', 'Mã hàng', 'Mã ĐVT', 'Số lô', 'Ngày SX', 'Hạn dùng', 'Số lượng', 'Đơn giá', 'Thành tiền', 'Ghi chú'],
      [
        ['2026-01-01', 'K-DK', 'DK-01', 'PP-01', 'BAO', 'LO-DK-01', '2025-12-15', '2027-12-15', 4, 750000, '', 'Tồn đầu kỳ PP'],
        ['2026-01-01', 'K-DK', 'DK-01', 'THUNG-01', '', '', '', '', 100, 12000, 1200000, 'Tồn đầu kỳ thùng'],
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

    // A3: Lô LO-DK-01 CHƯA được tạo khi mới nhập Excel (nháp)
    expect(db.prepare("SELECT COUNT(*) FROM lots WHERE lot_no = 'LO-DK-01'").pluck().get()).toBe(0);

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

    const l1 = (await keeper.post(`/api/inventory-documents/${dkId}/approve`).send({ version: sub.version })).body.data;
    expect(l1.status).toBe('pending_l2');
    const l2 = (await ids.bodAgent.post(`/api/inventory-documents/${dkId}/approve`).send({ version: l1.version })).body.data;
    expect(l2.status).toBe('posted');

    // A3: Sau khi ghi sổ, lô LO-DK-01 mới được tạo và tồn tăng đúng
    expect(db.prepare("SELECT COUNT(*) FROM lots WHERE lot_no = 'LO-DK-01'").pluck().get()).toBe(1);
    const avail = (await accountant.get(`/api/stock/available?warehouseId=${ids.whDk}&binId=${ids.binDk}`)).body.data;
    expect(avail.byBinLot.find((x) => x.itemCode === 'PP-01')).toMatchObject({ lotNo: 'LO-DK-01', qty: 100 });
    expect(avail.byBinLot.find((x) => x.itemCode === 'THUNG-01')).toMatchObject({ qty: 100 });
    ids.dkPostedId = dkId;
    ids.dkPostedVersion = l2.version;
  });

  it('B6: kho đã có NK/XK đã ghi sổ thì chặn lập mới, sửa, gửi duyệt, bỏ ghi sổ DK và chặn nhập Excel đầu kỳ (BR-OB1_WAREHOUSE_HAS_TRANSACTIONS)', async () => {
    // Tạo 1 phiếu DK nháp ở K-DK trước khi có NK/XK
    const dkDraft = (
      await accountant.post('/api/inventory-documents').send({
        docType: 'DK',
        docDate: '2026-01-01',
        reason: 'opening',
        warehouseId: ids.whDk,
        note: 'Phiếu DK nháp lập trước khi có phát sinh',
        lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 10, binId: ids.binDk, unitCost: 12000 }],
      })
    ).body.data;

    // Ghi sổ 1 phiếu NK tại K-DK
    await postDocFlow(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-01-05',
      reason: 'other',
      warehouseId: ids.whDk,
      note: 'Phát sinh nhập kho đầu tiên tại K-DK',
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 5, binId: ids.binDk, unitCost: 12000 }],
    });

    // 1) Chặn lập mới DK trên K-DK
    const createBlocked = await accountant.post('/api/inventory-documents').send({
      docType: 'DK',
      docDate: '2026-01-01',
      reason: 'opening',
      warehouseId: ids.whDk,
      note: 'Thử lập DK sau phát sinh',
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 5, binId: ids.binDk, unitCost: 12000 }],
    });
    expect(createBlocked.status).toBe(422);
    expect(createBlocked.body.error.code).toBe('BR-OB1_WAREHOUSE_HAS_TRANSACTIONS');

    // 2) Chặn sửa phiếu DK nháp
    const updateBlocked = await accountant.put(`/api/inventory-documents/${dkDraft.id}`).send({
      docType: 'DK',
      docDate: '2026-01-01',
      reason: 'opening',
      warehouseId: ids.whDk,
      note: 'Thử sửa DK sau phát sinh',
      version: dkDraft.version,
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 15, binId: ids.binDk, unitCost: 12000 }],
    });
    expect(updateBlocked.status).toBe(422);
    expect(updateBlocked.body.error.code).toBe('BR-OB1_WAREHOUSE_HAS_TRANSACTIONS');

    // 3) Chặn gửi duyệt phiếu DK nháp
    const submitBlocked = await accountant
      .post(`/api/inventory-documents/${dkDraft.id}/submit`)
      .send({ version: dkDraft.version });
    expect(submitBlocked.status).toBe(422);
    expect(submitBlocked.body.error.code).toBe('BR-OB1_WAREHOUSE_HAS_TRANSACTIONS');

    // 4) Chặn bỏ ghi sổ phiếu DK đã ghi sổ
    const unpostBlocked = await accountant
      .post(`/api/inventory-documents/${ids.dkPostedId}/unpost`)
      .send({ version: ids.dkPostedVersion });
    expect(unpostBlocked.status).toBe(422);
    expect(unpostBlocked.body.error.code).toBe('BR-OB1_WAREHOUSE_HAS_TRANSACTIONS');

    // 5) Chặn nhập Excel số dư đầu kỳ vào K-DK
    const xlBlocked = await xlsx(
      ['Ngày chứng từ', 'Mã kho', 'Mã ô', 'Mã hàng', 'Mã ĐVT', 'Số lô', 'Ngày SX', 'Hạn dùng', 'Số lượng', 'Đơn giá', 'Thành tiền', 'Ghi chú'],
      [['2026-01-01', 'K-DK', 'DK-01', 'THUNG-01', '', '', '', '', 10, 12000, '', 'Nhập Excel sau phát sinh']],
    );
    const commitBlocked = await accountant.post('/api/imports/opening-balance/commit').attach('file', xlBlocked, 'dk2.xlsx');
    expect(commitBlocked.status).toBe(422);
    expect(commitBlocked.body.error.code).toBe('BR-OB1_WAREHOUSE_HAS_TRANSACTIONS');
  });
});
