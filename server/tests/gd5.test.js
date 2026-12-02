import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { openDb, closeDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { runSeed } from '../src/db/seed.js';
import { createApp } from '../src/app.js';
import { rebuildStockBalances } from '../src/core/posting/index.js';
import { uploadRootDir } from '../src/modules/inventory/attachments.js';
import { SERVER_ROOT } from '../src/config/index.js';

let app;
let db;
let admin;
let buyer;
let buyer2;
let seller;
let staff;
let keeper;
let accountant;
let bod;
let adminWithApprove;

const ids = {};

async function loginAs(username, password) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ username, password });
  expect(res.status, `login ${username}`).toBe(200);
  return agent;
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

const VALID_PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF');
const FAKE_PDF = Buffer.from('This is not a real PDF file');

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

beforeAll(async () => {
  db = openDb(':memory:');
  runMigrations(db);
  runSeed(db, { adminPassword: 'AdminPassword1' });
  app = createApp();
  admin = await loginAs('admin', 'AdminPassword1');

  // 1. Kho, khu, ô
  ids.wh1 = (await admin.post('/api/warehouses').send({ code: 'K-NVL', name: 'Kho NVL chính', type: 'raw' })).body.data.id;
  ids.wh2 = (await admin.post('/api/warehouses').send({ code: 'K-TP', name: 'Kho Thành phẩm', type: 'finished' })).body.data.id;
  ids.z1 = (await admin.post('/api/zones').send({ warehouseId: ids.wh1, code: 'Z1', name: 'Khu lưu trữ 1', type: 'storage' })).body.data.id;
  ids.z2 = (await admin.post('/api/zones').send({ warehouseId: ids.wh2, code: 'Z2', name: 'Khu lưu trữ 2', type: 'storage' })).body.data.id;
  ids.bin1 = (await admin.post('/api/bins').send({ zoneId: ids.z1, code: 'A-01' })).body.data.id;
  ids.bin2 = (await admin.post('/api/bins').send({ zoneId: ids.z2, code: 'B-01' })).body.data.id;

  // 2. ĐVT, mặt hàng, đối tác
  ids.kg = (await admin.post('/api/units').send({ code: 'KG', name: 'Kilogram' })).body.data.id;
  ids.bao = (await admin.post('/api/units').send({ code: 'BAO', name: 'Bao 25kg' })).body.data.id;
  ids.cai = (await admin.post('/api/units').send({ code: 'CAI', name: 'Cái' })).body.data.id;

  ids.itemLot = (
    await admin.post('/api/items').send({
      code: 'PP-G5',
      name: 'Hạt nhựa PP nguyên sinh',
      itemType: 'raw',
      baseUnitId: ids.kg,
      lotTracked: true,
      plannedCost: 30000,
    })
  ).body.data.id;
  await admin.put(`/api/items/${ids.itemLot}/units`).send({ units: [{ unitId: ids.bao, ratio: 25 }] });

  ids.itemPlain = (
    await admin.post('/api/items').send({
      code: 'THUNG-G5',
      name: 'Thùng carton 5 lớp',
      itemType: 'goods',
      baseUnitId: ids.cai,
      lotTracked: false,
      plannedCost: 15000,
    })
  ).body.data.id;

  ids.ncc1 = (await admin.post('/api/partners').send({ code: 'NCC-G5-1', name: 'NCC Nhựa A', isSupplier: true })).body.data.id;
  ids.ncc2 = (await admin.post('/api/partners').send({ code: 'NCC-G5-2', name: 'NCC Nhựa B', isSupplier: true })).body.data.id;
  ids.kh1 = (await admin.post('/api/partners').send({ code: 'KH-G5-1', name: 'Khách hàng X', isCustomer: true })).body.data.id;
  ids.kh2 = (await admin.post('/api/partners').send({ code: 'KH-G5-2', name: 'Khách hàng Y', isCustomer: true })).body.data.id;

  // 3. Mở kỳ 2026-07 và 2026-08
  db.prepare("INSERT OR IGNORE INTO periods (year, month, lock_status) VALUES (2026, 7, 'open'), (2026, 8, 'open')").run();

  // 4. Tạo vai trò & cấp quyền đầy đủ cho kịch bản GĐ5
  const allInvActions = ['view', 'create', 'update', 'cancel', 'approve', 'unpost'];
  await grantRolePerms('WH_STAFF', [
    ...['INV_RECEIPT', 'INV_ISSUE'].flatMap((fn) => ['view', 'create', 'update', 'cancel'].map((action) => ({ functionCode: fn, action }))),
    { functionCode: 'PURCHASE_ORDER', action: 'view' },
    { functionCode: 'SALES_ORDER', action: 'view' },
  ]);
  const rKeeper = await grantRolePerms('STOREKEEPER', [
    ...['INV_RECEIPT', 'INV_ISSUE'].flatMap((fn) => allInvActions.map((action) => ({ functionCode: fn, action }))),
    { functionCode: 'SALES_ORDER', action: 'view' },
    { functionCode: 'SALES_ORDER', action: 'approve' },
  ]);
  const rAcc = await grantRolePerms('WH_ACCOUNTANT', [
    ...['INV_RECEIPT', 'INV_ISSUE'].flatMap((fn) => allInvActions.map((action) => ({ functionCode: fn, action }))),
    ...['view', 'create', 'update', 'cancel'].map((action) => ({ functionCode: 'INVOICE', action })),
  ]);
  const rBod = await grantRolePerms('BOD', [
    { functionCode: 'PURCHASE_ORDER', action: 'view' },
    { functionCode: 'PURCHASE_ORDER', action: 'approve' },
    { functionCode: 'SALES_ORDER', action: 'view' },
    { functionCode: 'SALES_ORDER', action: 'approve' },
  ]);
  ids.roleKeeper = rKeeper.id;
  ids.roleAcc = rAcc.id;
  ids.roleBod = rBod.id;

  const rBuyer = await grantRolePerms('PURCHASER', [
    ...['view', 'create', 'update', 'cancel', 'approve'].map((action) => ({ functionCode: 'PURCHASE_ORDER', action })),
    { functionCode: 'CAT_ITEM', action: 'view' },
    { functionCode: 'CAT_PARTNER', action: 'view' },
  ]);
  ids.roleBuyer = rBuyer.id;

  const rSeller = await grantRolePerms('SALES', [
    ...['view', 'create', 'update', 'cancel', 'approve'].map((action) => ({ functionCode: 'SALES_ORDER', action })),
    { functionCode: 'CAT_ITEM', action: 'view' },
    { functionCode: 'CAT_PARTNER', action: 'view' },
  ]);
  ids.roleSeller = rSeller.id;

  const mkUser = async (username, fullName, roleCodes, whIds) => {
    const r = await admin.post('/api/users').send({ username, fullName, password: 'Password123', roleCodes });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const uid = r.body.data.id;
    await admin.put(`/api/users/${uid}/warehouses`).send({ warehouseIds: whIds });
    return await loginAs(username, 'Password123');
  };

  const allWhs = [ids.wh1, ids.wh2];
  buyer = await mkUser('buyer1', 'Cán bộ mua 1', ['PURCHASER'], allWhs);
  buyer2 = await mkUser('buyer2', 'Trưởng mua hàng', ['PURCHASER'], allWhs);
  seller = await mkUser('seller1', 'Cán bộ bán 1', ['SALES'], allWhs);
  staff = await mkUser('staff_g5', 'Nhân viên kho G5', ['WH_STAFF'], allWhs);
  keeper = await mkUser('keeper_g5', 'Thủ kho G5', ['STOREKEEPER'], allWhs);
  accountant = await mkUser('acc_g5', 'Kế toán kho G5', ['WH_ACCOUNTANT'], allWhs);
  bod = await mkUser('bod_g5', 'Giám đốc G5', ['BOD'], allWhs);
  adminWithApprove = await mkUser('adm_g5', 'Admin kiêm duyệt', ['ADMIN', 'PURCHASER', 'SALES', 'BOD'], allWhs);
});

afterAll(() => {
  const dir = uploadRootDir();
  closeDb();
  const realDataDir = path.resolve(SERVER_ROOT, 'data');
  if (!path.resolve(dir).startsWith(realDataDir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('GĐ5-1: Đơn mua hàng (DMH) – duyệt 2 cấp, không tự cấu hình duyệt, bất biến sau duyệt, đính kèm & lịch sử', () => {
  it('mặc định chưa cấu hình người duyệt DMH → APPROVAL_NOT_CONFIGURED; cấu hình xong duyệt 2 cấp, chặn ADMIN & người sửa, đơn đã duyệt không sửa được', async () => {
    // Hai ngày: postingDate < docDate bị chặn BR-D8
    const badDate = await buyer.post('/api/purchase-orders').send({
      docDate: '2026-07-10',
      postingDate: '2026-07-09',
      supplierId: ids.ncc1,
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 100, unitPrice: 30000, taxRate: 10 }],
    });
    expect(badDate.status).toBe(422);
    expect(badDate.body.error.code).toBe('BR-D8_POSTING_BEFORE_DOC_DATE');

    // Tạo đơn mua 1000 kg (40 bao × 25 kg)
    const created = await buyer.post('/api/purchase-orders').send({
      docDate: '2026-07-05',
      postingDate: '2026-07-05',
      expectedDate: '2026-07-10',
      supplierId: ids.ncc1,
      note: 'Đặt mua hạt nhựa PP tháng 7',
      lines: [
        { itemId: ids.itemLot, unitId: ids.bao, qty: 40, unitPrice: 750000, taxRate: 10 },
        { itemId: ids.itemPlain, unitId: ids.cai, qty: 200, unitPrice: 15000, taxRate: 8 },
      ],
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const po = created.body.data;
    expect(po.docNo).toBe('DMH2026-00001');
    expect(po.status).toBe('draft');
    expect(po.receiptStatus).toBe('not_received');
    expect(po.subtotal).toBe(33000000);
    expect(po.taxTotal).toBe(3240000);
    expect(po.grandTotal).toBe(36240000);
    ids.po1 = po.id;
    ids.po1Line1 = po.lines[0].id;
    ids.po1Line2 = po.lines[1].id;

    // Đính kèm L2 (file giả bị chặn BR-F1) & L4 (gỡ bắt buộc lý do)
    const badAtt = await buyer
      .post(`/api/purchase-orders/${po.id}/attachments`)
      .attach('file', FAKE_PDF, { filename: 'fake.pdf', contentType: 'application/pdf' });
    expect(badAtt.status).toBe(422);
    expect(badAtt.body.error.code).toBe('BR-F1_FILE_CONTENT_MISMATCH');

    const okAtt = await buyer
      .post(`/api/purchase-orders/${po.id}/attachments`)
      .attach('file', VALID_PDF, { filename: 'bao-gia.pdf', contentType: 'application/pdf' });
    expect(okAtt.status).toBe(201);

    const delNoReason = await buyer.delete(`/api/purchase-orders/${po.id}/attachments/${okAtt.body.data.id}`).send({});
    expect(delNoReason.status).toBe(422);
    expect(delNoReason.body.error.code).toBe('BR-D2_REASON_REQUIRED');

    const delOk = await buyer
      .delete(`/api/purchase-orders/${po.id}/attachments/${okAtt.body.data.id}`)
      .send({ reason: 'Đổi báo giá mới' });
    expect(delOk.status).toBe(200);

    // Chỉ người lập được sửa/gửi/hủy (BR-D7)
    const otherSubmit = await buyer2.post(`/api/purchase-orders/${po.id}/submit`).send({ version: po.version });
    expect(otherSubmit.status).toBe(422);
    expect(otherSubmit.body.error.code).toBe('BR-D7_NOT_CREATOR');

    // Gửi duyệt
    const sub = await buyer.post(`/api/purchase-orders/${po.id}/submit`).send({ version: po.version });
    expect(sub.status).toBe(200);
    expect(sub.body.data.status).toBe('pending_l1');

    // Chưa cấu hình người duyệt DMH → APPROVAL_NOT_CONFIGURED
    const noCfg = await buyer2.post(`/api/purchase-orders/${po.id}/approve`).send({ version: sub.body.data.version });
    expect(noCfg.status).toBe(422);
    expect(noCfg.body.error.code).toBe('APPROVAL_NOT_CONFIGURED');

    // Cấu hình duyệt 2 cấp cho PURCHASE_ORDER (Cấp 1 = BUYER_G5, Cấp 2 = BOD)
    const cfgRes = await admin.put('/api/approval-configs').send({
      items: [
        { docType: 'PURCHASE_ORDER', level: 1, roleId: ids.roleBuyer },
        { docType: 'PURCHASE_ORDER', level: 2, roleId: ids.roleBod },
      ],
    });
    expect(cfgRes.status).toBe(200);

    // ADMIN không được duyệt (dù có vai trò PURCHASER)
    const admApp = await adminWithApprove.post(`/api/purchase-orders/${po.id}/approve`).send({ version: sub.body.data.version });
    expect(admApp.status).toBe(422);
    expect(admApp.body.error.code).toBe('BR-D6_ADMIN_CANNOT_APPROVE');

    // Người lập không được tự duyệt (BR-D1)
    const selfApp = await buyer.post(`/api/purchase-orders/${po.id}/approve`).send({ version: sub.body.data.version });
    expect(selfApp.status).toBe(422);
    expect(selfApp.body.error.code).toBe('BR-D1_SELF_APPROVAL');

    // Từ chối không có lý do bị chặn BR-D2; có lý do quay về Nháp
    const rejNoReason = await buyer2.post(`/api/purchase-orders/${po.id}/reject`).send({ version: sub.body.data.version });
    expect(rejNoReason.status).toBe(422);
    expect(rejNoReason.body.error.code).toBe('BR-D2_REASON_REQUIRED');

    const rejOk = await buyer2
      .post(`/api/purchase-orders/${po.id}/reject`)
      .send({ version: sub.body.data.version, comment: 'Kiểm tra lại ngày giao' });
    expect(rejOk.status).toBe(200);
    expect(rejOk.body.data.status).toBe('draft');

    // Gửi duyệt lại và duyệt 2 cấp
    const sub2 = (await buyer.post(`/api/purchase-orders/${po.id}/submit`).send({ version: rejOk.body.data.version })).body.data;
    // Kiểm tra /api/approvals/pending có DMH cho buyer2
    const pendBuyer2 = (await buyer2.get('/api/approvals/pending')).body.data;
    expect(pendBuyer2.some((x) => x.docType === 'DMH' && x.id === po.id)).toBe(true);

    const l1 = (await buyer2.post(`/api/purchase-orders/${po.id}/approve`).send({ version: sub2.version })).body.data;
    expect(l1.status).toBe('pending_l2');
    const l2 = (await bod.post(`/api/purchase-orders/${po.id}/approve`).send({ version: l1.version })).body.data;
    expect(l2.status).toBe('approved');
    ids.po1Version = l2.version;

    // Đơn đã duyệt không sửa được (BR07)
    const editApproved = await buyer.put(`/api/purchase-orders/${po.id}`).send({
      docDate: '2026-07-05',
      postingDate: '2026-07-05',
      supplierId: ids.ncc1,
      note: 'Thử sửa đơn đã duyệt',
      version: l2.version,
      lines: [{ itemId: ids.itemLot, unitId: ids.bao, qty: 40, unitPrice: 750000, taxRate: 10 }],
    });
    expect(editApproved.status).toBe(422);
    expect(editApproved.body.error.code).toBe('BR07_POSTED_IMMUTABLE');

    // Lịch sử chứng từ có đủ nhật ký, duyệt và tệp đã gỡ (L4)
    const hist = (await buyer.get(`/api/purchase-orders/${po.id}/history`)).body.data;
    expect(hist.timeline.length).toBeGreaterThanOrEqual(5);
    expect(hist.approvalHistories.length).toBeGreaterThanOrEqual(4);
    expect(hist.removedAttachments).toHaveLength(1);
    expect(hist.removedAttachments[0].removeReason).toBe('Đổi báo giá mới');
  });

  it('hủy đơn mua nháp bắt buộc lý do và không xóa cứng', async () => {
    const c = (
      await buyer.post('/api/purchase-orders').send({
        docDate: '2026-07-06',
        supplierId: ids.ncc1,
        lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 10, unitPrice: 15000, taxRate: 0 }],
      })
    ).body.data;
    const noReason = await buyer.post(`/api/purchase-orders/${c.id}/cancel`).send({ version: c.version });
    expect(noReason.status).toBe(422);
    expect(noReason.body.error.code).toBe('BR-D2_REASON_REQUIRED');

    const ok = await buyer.post(`/api/purchase-orders/${c.id}/cancel`).send({ version: c.version, comment: 'NCC báo hết hàng' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.status).toBe('cancelled');
  });
});

describe('GĐ5-2: Nhập kho từ đơn mua (2 lần nhận, BR09, BR-MB1, BR-MB2, bỏ ghi sổ quay trạng thái) & Trả hàng NCC', () => {
  it('chặn NK purchase không gắn DMH (BR-MB1) và khác nhà cung cấp (BR-MB2)', async () => {
    const noSource = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-07-06',
      reason: 'purchase',
      warehouseId: ids.wh1,
      partnerId: ids.ncc1,
      note: 'Thử nhập mua không gắn DMH',
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 10, binId: ids.bin1, unitCost: 15000 }],
    });
    expect(noSource.status).toBe(422);
    expect(noSource.body.error.code).toBe('BR-MB1_SOURCE_REQUIRED');

    const wrongPartner = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-07-06',
      reason: 'purchase',
      warehouseId: ids.wh1,
      partnerId: ids.ncc2,
      sourceType: 'DMH',
      sourceId: ids.po1,
      note: 'Khác nhà cung cấp với đơn mua',
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 10, binId: ids.bin1, unitCost: 15000 }],
    });
    expect(wrongPartner.status).toBe(422);
    expect(wrongPartner.body.error.code).toBe('BR-MB2_PARTNER_MISMATCH');

    // Điểm nhỏ (gd5-lan1): NK mua từ đơn thiếu sourceLineId phải báo INVALID_SOURCE_ITEM (không báo BR09 gây hiểu nhầm)
    const missingSourceLine = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-07-06',
      reason: 'purchase',
      warehouseId: ids.wh1,
      partnerId: ids.ncc1,
      sourceType: 'DMH',
      sourceId: ids.po1,
      note: 'Thiếu sourceLineId trên dòng NK mua',
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 10, binId: ids.bin1, unitCost: 15000 }],
    });
    expect(missingSourceLine.status).toBe(422);
    expect(missingSourceLine.body.error.code).toBe('INVALID_SOURCE_ITEM');
  });

  it('nhận 2 lần: Nhận một phần → Đã nhận đủ; 2 phiếu nháp cộng vượt còn lại bị BR09; bỏ ghi sổ quay về Nhận một phần', async () => {
    // Lần 1 (nháp): 400 kg (16 bao) PP-G5 + 100 cái THUNG-G5
    const r1Draft = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-07-07',
      reason: 'purchase',
      warehouseId: ids.wh1,
      partnerId: ids.ncc1,
      sourceType: 'DMH',
      sourceId: ids.po1,
      note: 'Nhận đợt 1 theo DMH',
      lines: [
        {
          itemId: ids.itemLot,
          unitId: ids.bao,
          qty: 16,
          newLot: { lotNo: 'LO-G5-EARLY', mfgDate: '2026-07-01', expDate: '2090-12-01' },
          binId: ids.bin1,
          unitCost: 750000,
          sourceLineId: ids.po1Line1,
        },
        {
          itemId: ids.itemPlain,
          unitId: ids.cai,
          qty: 100,
          binId: ids.bin1,
          unitCost: 15000,
          sourceLineId: ids.po1Line2,
        },
      ],
    });
    expect(r1Draft.status, JSON.stringify(r1Draft.body)).toBe(201);

    // Lần 2 (nháp đồng thời khi Lần 1 còn nháp!): thử nhập 25 bao (16 + 25 = 41 > 40 bao = 1000 kg) → bị BR09!
    const r2Exceed = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-07-08',
      reason: 'purchase',
      warehouseId: ids.wh1,
      partnerId: ids.ncc1,
      sourceType: 'DMH',
      sourceId: ids.po1,
      note: 'Thử nhập vượt SL còn lại khi phiếu 1 còn nháp',
      lines: [
        {
          itemId: ids.itemLot,
          unitId: ids.bao,
          qty: 25,
          newLot: { lotNo: 'LO-G5-LATE', mfgDate: '2026-07-02', expDate: '2091-06-01' },
          binId: ids.bin1,
          unitCost: 750000,
          sourceLineId: ids.po1Line1,
        },
      ],
    });
    expect(r2Exceed.status).toBe(422);
    expect(r2Exceed.body.error.code).toBe('BR09_EXCEED_SOURCE_REMAINING');

    // Ghi sổ Phiếu nhập lần 1
    const r1Sub = (await staff.post(`/api/inventory-documents/${r1Draft.body.data.id}/submit`).send({ version: r1Draft.body.data.version })).body.data;
    const r1L1 = (await keeper.post(`/api/inventory-documents/${r1Draft.body.data.id}/approve`).send({ version: r1Sub.version })).body.data;
    const r1Posted = (await accountant.post(`/api/inventory-documents/${r1Draft.body.data.id}/approve`).send({ version: r1L1.version })).body.data;
    expect(r1Posted.status).toBe('posted');
    ids.nkPo1 = r1Posted.id;
    ids.lotEarly = r1Posted.lines[0].lotId;

    // Trạng thái đơn mua = partial (Nhận một phần)
    const poAfter1 = (await buyer.get(`/api/purchase-orders/${ids.po1}`)).body.data;
    expect(poAfter1.receiptStatus).toBe('partial');
    expect(poAfter1.lines[0].receivedBaseQty).toBe(400);
    expect(poAfter1.lines[1].receivedBaseQty).toBe(100);

    // Gợi ý dòng còn lại của DMH: 24 bao (600 kg) và 100 cái
    const rem1 = (await buyer.get(`/api/purchase-orders/${ids.po1}/remaining`)).body.data;
    expect(rem1.lines).toHaveLength(2);
    expect(rem1.lines[0].remainingQty).toBe(24);
    expect(rem1.lines[1].remainingQty).toBe(100);

    // Ghi sổ Phiếu nhập lần 2 (đủ phần còn lại: 24 bao + 100 cái)
    const r2Posted = await createAndPostInvDoc(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-07-08',
      reason: 'purchase',
      warehouseId: ids.wh1,
      partnerId: ids.ncc1,
      sourceType: 'DMH',
      sourceId: ids.po1,
      note: 'Nhận đợt 2 đủ đơn mua',
      lines: [
        {
          itemId: ids.itemLot,
          unitId: ids.bao,
          qty: 24,
          newLot: { lotNo: 'LO-G5-LATE', mfgDate: '2026-07-02', expDate: '2091-06-01' },
          binId: ids.bin1,
          unitCost: 750000,
          sourceLineId: ids.po1Line1,
        },
        {
          itemId: ids.itemPlain,
          unitId: ids.cai,
          qty: 100,
          binId: ids.bin1,
          unitCost: 15000,
          sourceLineId: ids.po1Line2,
        },
      ],
    });
    ids.nkPo2 = r2Posted.id;
    ids.lotLate = r2Posted.lines[0].lotId;

    // Trạng thái đơn mua = received (Đã nhận đủ)
    const poAfter2 = (await buyer.get(`/api/purchase-orders/${ids.po1}`)).body.data;
    expect(poAfter2.receiptStatus).toBe('received');
    expect(poAfter2.lines[0].receivedBaseQty).toBe(1000);
    expect((await buyer.get(`/api/purchase-orders/${ids.po1}/remaining`)).body.data.lines).toHaveLength(0);

    // Bỏ ghi sổ phiếu nhập lần 2 → trạng thái đơn mua quay về partial!
    const unpostR2 = await accountant
      .post(`/api/inventory-documents/${r2Posted.id}/unpost`)
      .send({ version: r2Posted.version, comment: 'Kiểm tra hoàn trạng thái đơn mua' });
    expect(unpostR2.status).toBe(200);

    const poAfterUnpost = (await buyer.get(`/api/purchase-orders/${ids.po1}`)).body.data;
    expect(poAfterUnpost.receiptStatus).toBe('partial');
    expect(poAfterUnpost.lines[0].receivedBaseQty).toBe(400);

    // Gửi duyệt & ghi sổ lại phiếu nhập lần 2 để dùng cho các bước sau
    const reSub = (await staff.post(`/api/inventory-documents/${r2Posted.id}/submit`).send({ version: unpostR2.body.data.version })).body.data;
    const reL1 = (await keeper.post(`/api/inventory-documents/${r2Posted.id}/approve`).send({ version: reSub.version })).body.data;
    const reL2 = (await accountant.post(`/api/inventory-documents/${r2Posted.id}/approve`).send({ version: reL1.version })).body.data;
    expect(reL2.status).toBe('posted');
    ids.nkPo2Version = reL2.version;
    expect((await buyer.get(`/api/purchase-orders/${ids.po1}`)).body.data.receiptStatus).toBe('received');
  });

  it('trả hàng nhà cung cấp: bắt buộc gắn phiếu NK mua đã ghi sổ, đúng NCC/kho/hàng/lô, không vượt SL đã nhận', async () => {
    // Thiếu phiếu NK gốc → BR-MB1
    const noSrc = await staff.post('/api/inventory-documents').send({
      docType: 'XK',
      docDate: '2026-07-09',
      reason: 'supplier_return',
      warehouseId: ids.wh1,
      partnerId: ids.ncc1,
      note: 'Thiếu phiếu nhập gốc',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 50, lotId: ids.lotEarly, binId: ids.bin1 }],
    });
    expect(noSrc.status).toBe(422);
    expect(noSrc.body.error.code).toBe('BR-MB1_SOURCE_REQUIRED');

    // Khác kho → INVALID_SOURCE_WAREHOUSE
    const wrongWh = await staff.post('/api/inventory-documents').send({
      docType: 'XK',
      docDate: '2026-07-09',
      reason: 'supplier_return',
      warehouseId: ids.wh2,
      partnerId: ids.ncc1,
      sourceType: 'NK',
      sourceId: ids.nkPo1,
      note: 'Khác kho',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 50, lotId: ids.lotEarly, binId: ids.bin2 }],
    });
    expect(wrongWh.status).toBe(422);
    expect(wrongWh.body.error.code).toBe('INVALID_SOURCE_WAREHOUSE');

    // Khác lô với phiếu nhập gốc → INVALID_SOURCE_ITEM
    const wrongLot = await staff.post('/api/inventory-documents').send({
      docType: 'XK',
      docDate: '2026-07-09',
      reason: 'supplier_return',
      warehouseId: ids.wh1,
      partnerId: ids.ncc1,
      sourceType: 'NK',
      sourceId: ids.nkPo1,
      note: 'Sai lô của phiếu nhập 1',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 50, lotId: ids.lotLate, binId: ids.bin1 }],
    });
    expect(wrongLot.status).toBe(422);
    expect(wrongLot.body.error.code).toBe('INVALID_SOURCE_ITEM');

    // Trả vượt SL đã nhận (nhập 400 kg, thử trả 450 kg) → BR09
    const exceed = await staff.post('/api/inventory-documents').send({
      docType: 'XK',
      docDate: '2026-07-09',
      reason: 'supplier_return',
      warehouseId: ids.wh1,
      partnerId: ids.ncc1,
      sourceType: 'NK',
      sourceId: ids.nkPo1,
      note: 'Trả vượt SL nhận',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 450, lotId: ids.lotEarly, binId: ids.bin1 }],
    });
    expect(exceed.status).toBe(422);
    expect(exceed.body.error.code).toBe('BR09_EXCEED_SOURCE_REMAINING');

    // Trả hợp lệ 100 kg lô LO-G5-EARLY cho NCC1 từ phiếu nkPo1
    const supRet = await createAndPostInvDoc(staff, keeper, accountant, {
      docType: 'XK',
      docDate: '2026-07-09',
      reason: 'supplier_return',
      warehouseId: ids.wh1,
      partnerId: ids.ncc1,
      sourceType: 'NK',
      sourceId: ids.nkPo1,
      note: 'Trả 100 kg lỗi bao bì cho NCC',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 100, lotId: ids.lotEarly, binId: ids.bin1 }],
    });
    ids.xkSupRet = supRet.id;

    // Kiểm tra /returnable còn lại 300 kg cho lô LO-G5-EARLY
    const retInfo = (await staff.get(`/api/inventory-documents/${ids.nkPo1}/returnable`)).body.data;
    expect(retInfo.lines.find((l) => l.itemId === ids.itemLot).remainingBaseQty).toBe(300);

    // Không cho bỏ ghi sổ phiếu nhập đã có phiếu trả hàng NCC
    const nk1Cur = (await staff.get(`/api/inventory-documents/${ids.nkPo1}`)).body.data;
    const unpostBlocked = await accountant
      .post(`/api/inventory-documents/${ids.nkPo1}/unpost`)
      .send({ version: nk1Cur.version, comment: 'Thử bỏ ghi sổ khi đã trả hàng NCC' });
    expect(unpostBlocked.status).toBe(422);
    expect(unpostBlocked.body.error.code).toBe('BR-MB3_HAS_RETURN_DOCS');
  });
});

describe('GĐ5-3: Đơn bán (DBH – BR05 cảnh báo tồn), Xuất bán (FEFO, 2 lần giao, BR09, BR03) & Hàng bán bị trả lại (giá theo XK gốc)', () => {
  it('đơn bán cảnh báo tồn khả dụng không đủ (BR05) nhưng vẫn lưu; duyệt 2 cấp sau khi cấu hình', async () => {
    // Tồn hiện tại của PP-G5 là 900 kg (300 LO-G5-EARLY + 600 LO-G5-LATE). Thử tạo đơn bán 1200 kg → cảnh báo BR05 nhưng lưu thành công!
    const warnSo = await seller.post('/api/sales-orders').send({
      docDate: '2026-07-10',
      customerId: ids.kh1,
      note: 'Đơn bán thử cảnh báo tồn BR05',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 1200, unitPrice: 45000, taxRate: 10 }],
    });
    expect(warnSo.status).toBe(201);
    expect(warnSo.body.data.warnings.some((w) => w.code === 'BR05_INSUFFICIENT_AVAILABLE_STOCK')).toBe(true);
    // Hủy đơn thử nghiệm này
    await seller.post(`/api/sales-orders/${warnSo.body.data.id}/cancel`).send({ version: warnSo.body.data.version, comment: 'Đơn thử BR05' });

    // Tạo đơn bán thực tế: 500 kg PP-G5 + 50 cái THUNG-G5
    const created = await seller.post('/api/sales-orders').send({
      docDate: '2026-07-10',
      postingDate: '2026-07-10',
      expectedDate: '2026-07-15',
      customerId: ids.kh1,
      note: 'Đơn bán hàng tháng 7 cho KH X',
      lines: [
        { itemId: ids.itemLot, unitId: ids.kg, qty: 500, unitPrice: 42000, taxRate: 10 },
        { itemId: ids.itemPlain, unitId: ids.cai, qty: 50, unitPrice: 25000, taxRate: 10 },
      ],
    });
    expect(created.status).toBe(201);
    const so = created.body.data;
    expect(so.docNo).toBe('DBH2026-00002');
    expect(so.deliveryStatus).toBe('not_delivered');
    expect(so.warnings).toHaveLength(0);
    ids.so1 = so.id;
    ids.so1Line1 = so.lines[0].id;
    ids.so1Line2 = so.lines[1].id;

    // Gửi duyệt: chưa cấu hình → APPROVAL_NOT_CONFIGURED
    const sub = (await seller.post(`/api/sales-orders/${so.id}/submit`).send({ version: so.version })).body.data;
    const noCfg = await bod.post(`/api/sales-orders/${so.id}/approve`).send({ version: sub.version });
    expect(noCfg.status).toBe(422);
    expect(noCfg.body.error.code).toBe('APPROVAL_NOT_CONFIGURED');

    // Cấu hình duyệt 2 cấp cho SALES_ORDER (Cấp 1 = STOREKEEPER, Cấp 2 = BOD)
    await admin.put('/api/approval-configs').send({
      items: [
        { docType: 'SALES_ORDER', level: 1, roleId: ids.roleKeeper },
        { docType: 'SALES_ORDER', level: 2, roleId: ids.roleBod },
      ],
    });

    const l1 = (await keeper.post(`/api/sales-orders/${so.id}/approve`).send({ version: sub.version })).body.data;
    expect(l1.status).toBe('pending_l2');
    const l2 = (await bod.post(`/api/sales-orders/${so.id}/approve`).send({ version: l1.version })).body.data;
    expect(l2.status).toBe('approved');
  });

  it('xuất bán từ DBH: FEFO gợi ý đúng lô hạn sớm, giao 2 lần (Giao một phần → Đã giao đủ), chặn BR-MB1 / BR09 / BR03', async () => {
    // Thiếu DBH → BR-MB1
    const noSrc = await staff.post('/api/inventory-documents').send({
      docType: 'XK',
      docDate: '2026-07-11',
      reason: 'sales',
      warehouseId: ids.wh1,
      partnerId: ids.kh1,
      note: 'Thử xuất bán không có DBH',
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 10, binId: ids.bin1 }],
    });
    expect(noSrc.status).toBe(422);
    expect(noSrc.body.error.code).toBe('BR-MB1_SOURCE_REQUIRED');

    // Điểm nhỏ (gd5-lan1): XK bán từ đơn bán với mặt hàng KHÔNG CÓ trong đơn → báo INVALID_SOURCE_ITEM (không báo BR09)
    ids.itemExtra = (
      await admin.post('/api/items').send({
        code: 'EXTRA-G5',
        name: 'Mặt hàng không nằm trong đơn bán',
        itemType: 'goods',
        baseUnitId: ids.cai,
        lotTracked: false,
        plannedCost: 10000,
      })
    ).body.data.id;
    const itemNotInSo = await staff.post('/api/inventory-documents').send({
      docType: 'XK',
      docDate: '2026-07-11',
      reason: 'sales',
      warehouseId: ids.wh1,
      partnerId: ids.kh1,
      sourceType: 'DBH',
      sourceId: ids.so1,
      note: 'Mặt hàng không có trên đơn bán',
      lines: [{ itemId: ids.itemExtra, unitId: ids.cai, qty: 1, binId: ids.bin1 }],
    });
    expect(itemNotInSo.status).toBe(422);
    expect(itemNotInSo.body.error.code).toBe('INVALID_SOURCE_ITEM');

    // XK bán từ đơn bán thiếu sourceLineId → báo INVALID_SOURCE_ITEM
    const xkMissingSrcLine = await staff.post('/api/inventory-documents').send({
      docType: 'XK',
      docDate: '2026-07-11',
      reason: 'sales',
      warehouseId: ids.wh1,
      partnerId: ids.kh1,
      sourceType: 'DBH',
      sourceId: ids.so1,
      note: 'Thiếu sourceLineId trên dòng XK bán',
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 10, binId: ids.bin1 }],
    });
    expect(xkMissingSrcLine.status).toBe(422);
    expect(xkMissingSrcLine.body.error.code).toBe('INVALID_SOURCE_ITEM');

    // Gợi ý FEFO: 300 kg từ LO-G5-EARLY rồi 200 kg từ LO-G5-LATE; HSD xa để ca không phụ thuộc ngày chạy test.
    const pick = (
      await staff.get(`/api/suggestions/picking?itemId=${ids.itemLot}&warehouseId=${ids.wh1}&qty=500&reason=sales`)
    ).body.data;
    expect(pick.allocations[0]).toMatchObject({ lotId: ids.lotEarly, suggestedQty: 300 });
    expect(pick.allocations[1]).toMatchObject({ lotId: ids.lotLate, suggestedQty: 200 });

    // Xuất vượt tồn lô (LO-G5-EARLY chỉ có 300 kg, thử xuất 350 kg) → BR03_NEGATIVE_STOCK
    const overStock = await staff.post('/api/inventory-documents').send({
      docType: 'XK',
      docDate: '2026-07-11',
      reason: 'sales',
      warehouseId: ids.wh1,
      partnerId: ids.kh1,
      sourceType: 'DBH',
      sourceId: ids.so1,
      note: 'Thử xuất vượt tồn lô',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 350, lotId: ids.lotEarly, binId: ids.bin1, sourceLineId: ids.so1Line1 }],
    });
    expect(overStock.status).toBe(422);
    expect(overStock.body.error.code).toBe('BR03_NEGATIVE_STOCK');

    // Giao lần 1: 300 kg LO-G5-EARLY + 50 cái THUNG-G5
    const xk1 = await createAndPostInvDoc(staff, keeper, accountant, {
      docType: 'XK',
      docDate: '2026-07-11',
      reason: 'sales',
      warehouseId: ids.wh1,
      partnerId: ids.kh1,
      sourceType: 'DBH',
      sourceId: ids.so1,
      note: 'Giao đợt 1 theo FEFO',
      lines: [
        { itemId: ids.itemLot, unitId: ids.kg, qty: 300, lotId: ids.lotEarly, binId: ids.bin1, sourceLineId: ids.so1Line1 },
        { itemId: ids.itemPlain, unitId: ids.cai, qty: 50, binId: ids.bin1, sourceLineId: ids.so1Line2 },
      ],
    });
    ids.xkSo1 = xk1.id;
    ids.xkSo1LotCost = xk1.lines[0].unitCost;
    expect(ids.xkSo1LotCost).toBe(30000);

    expect((await seller.get(`/api/sales-orders/${ids.so1}`)).body.data.deliveryStatus).toBe('partial');

    // Thử giao vượt còn lại (còn 200 kg, thử giao 250 kg) → BR09
    const overSo = await staff.post('/api/inventory-documents').send({
      docType: 'XK',
      docDate: '2026-07-12',
      reason: 'sales',
      warehouseId: ids.wh1,
      partnerId: ids.kh1,
      sourceType: 'DBH',
      sourceId: ids.so1,
      note: 'Thử giao vượt đơn bán',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 250, lotId: ids.lotLate, binId: ids.bin1, sourceLineId: ids.so1Line1 }],
    });
    expect(overSo.status).toBe(422);
    expect(overSo.body.error.code).toBe('BR09_EXCEED_SOURCE_REMAINING');

    // Giao lần 2: 200 kg LO-G5-LATE → Đã giao đủ
    const xk2 = await createAndPostInvDoc(staff, keeper, accountant, {
      docType: 'XK',
      docDate: '2026-07-12',
      reason: 'sales',
      warehouseId: ids.wh1,
      partnerId: ids.kh1,
      sourceType: 'DBH',
      sourceId: ids.so1,
      note: 'Giao đợt 2 đủ đơn bán',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 200, lotId: ids.lotLate, binId: ids.bin1, sourceLineId: ids.so1Line1 }],
    });
    ids.xkSo2 = xk2.id;
    expect((await seller.get(`/api/sales-orders/${ids.so1}`)).body.data.deliveryStatus).toBe('delivered');
  });

  it('hàng bán bị trả lại: bắt buộc gắn XK bán gốc, không vượt SL, đơn giá tự khóa = giá xuất gốc (bỏ qua giá nhập tay)', async () => {
    // Thiếu XK gốc → BR-MB1
    const noSrc = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-07-13',
      reason: 'sales_return',
      warehouseId: ids.wh1,
      partnerId: ids.kh1,
      note: 'Thiếu phiếu xuất gốc',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 50, lotId: ids.lotEarly, binId: ids.bin1 }],
    });
    expect(noSrc.status).toBe(422);
    expect(noSrc.body.error.code).toBe('BR-MB1_SOURCE_REQUIRED');

    // Vượt SL đã xuất (xuất 300, thử trả 310) → BR09
    const over = await staff.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-07-13',
      reason: 'sales_return',
      warehouseId: ids.wh1,
      partnerId: ids.kh1,
      sourceType: 'XK',
      sourceId: ids.xkSo1,
      note: 'Thử trả vượt SL đã xuất',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 310, lotId: ids.lotEarly, binId: ids.bin1 }],
    });
    expect(over.status).toBe(422);
    expect(over.body.error.code).toBe('BR09_EXCEED_SOURCE_REMAINING');

    // Hợp lệ: trả 50 kg lô LO-G5-EARLY; cố tình gửi unitCost = 999999 → server tự khóa = giá xuất gốc (30000)!
    const salRet = await createAndPostInvDoc(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-07-13',
      reason: 'sales_return',
      warehouseId: ids.wh1,
      partnerId: ids.kh1,
      sourceType: 'XK',
      sourceId: ids.xkSo1,
      note: 'Khách hàng trả lại 50 kg',
      lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 50, lotId: ids.lotEarly, binId: ids.bin1, unitCost: 999999 }],
    });
    expect(salRet.lines[0].unitCost).toBe(ids.xkSo1LotCost);
    expect(salRet.lines[0].amount).toBe(50 * ids.xkSo1LotCost);
    ids.nkSalRet = salRet.id;
  });
});

describe('GĐ5-4: Hóa đơn & Đối chiếu (tổng tự tính, chống trùng, kiểm tra liên kết, Khớp/Lệch, chưa đối chiếu, kỳ khóa, hủy có lý do)', () => {
  it('tự tính tổng (bỏ qua tổng client gửi), chặn trùng số hóa đơn, chặn liên kết sai đối tác/chiều/phiếu chưa ghi sổ', async () => {
    // Tạo hóa đơn mua vào (cố tình gửi subtotal/grandTotal sai → server tự tính)
    const created = await accountant.post('/api/invoices').send({
      direction: 'purchase',
      serialNo: '1C26TAA',
      invoiceNo: '0000101',
      invoiceDate: '2026-07-14',
      postingDate: '2026-07-14',
      partnerId: ids.ncc1,
      paymentStatus: 'unpaid',
      subtotal: 1,
      taxTotal: 1,
      grandTotal: 1,
      lines: [
        { itemId: ids.itemLot, unitId: ids.kg, qty: 1000, unitPrice: 30000, taxRate: 10 },
        { itemId: ids.itemPlain, unitId: ids.cai, qty: 200, unitPrice: 15000, taxRate: 8 },
      ],
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const inv = created.body.data;
    expect(inv.subtotal).toBe(33000000);
    expect(inv.taxTotal).toBe(3240000);
    expect(inv.grandTotal).toBe(36240000);
    expect(inv.reconciliationStatus).toBe('unlinked');
    ids.invBuy = inv.id;

    // Trùng (chiều + đối tác + ký hiệu + số, không phân biệt hoa thường) → BR-HD2
    const dup = await accountant.post('/api/invoices').send({
      direction: 'purchase',
      serialNo: '1c26taa',
      invoiceNo: '0000101',
      invoiceDate: '2026-07-15',
      partnerId: ids.ncc1,
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 1, unitPrice: 1000, taxRate: 0 }],
    });
    expect(dup.status).toBe(422);
    expect(dup.body.error.code).toBe('BR-HD2_DUPLICATE_INVOICE');

    // Tạo phiếu NK nháp (chưa ghi sổ) để test chặn liên kết BR-HD3
    const draftNk = (
      await staff.post('/api/inventory-documents').send({
        docType: 'NK',
        docDate: '2026-07-14',
        reason: 'other',
        warehouseId: ids.wh1,
        partnerId: ids.ncc1,
        note: 'Phiếu nháp test BR-HD3',
        lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 1, binId: ids.bin1, unitCost: 15000 }],
      })
    ).body.data;

    const linkDraft = await accountant.put(`/api/invoices/${inv.id}/documents`).send({
      version: inv.version,
      documentIds: [draftNk.id],
    });
    expect(linkDraft.status).toBe(422);
    expect(linkDraft.body.error.code).toBe('BR-HD3_DOC_NOT_POSTED');

    // Liên kết phiếu sai đối tác (xkSo1 thuộc kh1 ≠ ncc1) → BR-HD4
    const linkWrongPartner = await accountant.put(`/api/invoices/${inv.id}/documents`).send({
      version: inv.version,
      documentIds: [ids.xkSo1],
    });
    expect(linkWrongPartner.status).toBe(422);
    expect(linkWrongPartner.body.error.code).toBe('BR-HD4_PARTNER_MISMATCH');

    // Tạo phiếu NK other cùng ncc1 đã ghi sổ → liên kết hóa đơn mua bị BR-HD5 (sai chiều/lý do)
    const nkOtherNcc = await createAndPostInvDoc(staff, keeper, accountant, {
      docType: 'NK',
      docDate: '2026-07-14',
      reason: 'other',
      warehouseId: ids.wh1,
      partnerId: ids.ncc1,
      note: 'Nhập khác cùng NCC để test BR-HD5',
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 5, binId: ids.bin1, unitCost: 15000 }],
    });
    const linkWrongDir = await accountant.put(`/api/invoices/${inv.id}/documents`).send({
      version: inv.version,
      documentIds: [nkOtherNcc.id],
    });
    expect(linkWrongDir.status).toBe(422);
    expect(linkWrongDir.body.error.code).toBe('BR-HD5_DIRECTION_MISMATCH');

    // Liên kết hóa đơn mua với 2 phiếu NK mua (400 + 600 = 1000 kg, 200 cái) VÀ 1 phiếu trả hàng NCC (-100 kg)
    // → SL kho ròng = 900 kg PP-G5, 200 cái THUNG-G5; SL hóa đơn = 1000 kg → LỆCH (+100 kg)!
    const linked1 = await accountant.put(`/api/invoices/${inv.id}/documents`).send({
      version: inv.version,
      documentIds: [ids.nkPo1, ids.nkPo2, ids.xkSupRet],
    });
    expect(linked1.status, JSON.stringify(linked1.body)).toBe(200);
    expect(linked1.body.data.reconciliation.status).toBe('mismatched');
    const ppRow = linked1.body.data.reconciliation.items.find((x) => x.itemId === ids.itemLot);
    expect(ppRow).toMatchObject({ invoiceBaseQty: 1000, warehouseBaseQty: 900, diffBaseQty: 100, matched: false });

    // Không cho bỏ ghi sổ phiếu kho đang gắn với hóa đơn hiệu lực (BR-HD1)
    const nk2Cur = (await staff.get(`/api/inventory-documents/${ids.nkPo2}`)).body.data;
    const unpostLinked = await accountant
      .post(`/api/inventory-documents/${ids.nkPo2}/unpost`)
      .send({ version: nk2Cur.version, comment: 'Thử bỏ ghi sổ phiếu đã gắn hóa đơn' });
    expect(unpostLinked.status).toBe(422);
    expect(unpostLinked.body.error.code).toBe('BR-HD1_LINKED_TO_INVOICE');

    // Điều chỉnh hóa đơn về 900 kg PP-G5 + 200 cái THUNG-G5 → Đối chiếu KHỚP!
    const updMatch = await accountant.put(`/api/invoices/${inv.id}`).send({
      direction: 'purchase',
      serialNo: '1C26TAA',
      invoiceNo: '0000101',
      invoiceDate: '2026-07-14',
      postingDate: '2026-07-14',
      partnerId: ids.ncc1,
      paymentStatus: 'paid',
      version: linked1.body.data.version,
      lines: [
        { itemId: ids.itemLot, unitId: ids.kg, qty: 900, unitPrice: 30000, taxRate: 10 },
        { itemId: ids.itemPlain, unitId: ids.cai, qty: 200, unitPrice: 15000, taxRate: 8 },
      ],
    });
    expect(updMatch.status).toBe(200);
    expect(updMatch.body.data.reconciliation.status).toBe('matched');
    ids.invBuyVersion = updMatch.body.data.version;
  });

  it('hóa đơn bán ra đối chiếu với XK bán (+) và NK hàng bán bị trả lại (-); GET /api/invoices/unmatched chính xác', async () => {
    // Trước khi tạo hóa đơn bán: xkSo1, xkSo2, nkSalRet nằm trong uninvoicedDocuments
    const un1 = (await accountant.get('/api/invoices/unmatched')).body.data;
    const unDocIds1 = un1.uninvoicedDocuments.map((d) => d.id);
    expect(unDocIds1).toContain(ids.xkSo1);
    expect(unDocIds1).toContain(ids.xkSo2);
    expect(unDocIds1).toContain(ids.nkSalRet);
    // Hóa đơn mua đã khớp nên KHÔNG nằm trong unmatchedInvoices
    expect(un1.unmatchedInvoices.some((i) => i.id === ids.invBuy)).toBe(false);

    // Tạo hóa đơn bán ròng: 500 - 50 = 450 kg PP-G5 + 50 cái THUNG-G5
    const invSell = (
      await accountant.post('/api/invoices').send({
        direction: 'sales',
        serialNo: '1C26TBB',
        invoiceNo: '0000201',
        invoiceDate: '2026-07-15',
        postingDate: '2026-07-15',
        partnerId: ids.kh1,
        lines: [
          { itemId: ids.itemLot, unitId: ids.kg, qty: 450, unitPrice: 42000, taxRate: 10 },
          { itemId: ids.itemPlain, unitId: ids.cai, qty: 50, unitPrice: 25000, taxRate: 10 },
        ],
      })
    ).body.data;
    ids.invSell = invSell.id;

    // Liên kết với xkSo1, xkSo2, nkSalRet → Khớp!
    const linkedSell = await accountant.put(`/api/invoices/${invSell.id}/documents`).send({
      version: invSell.version,
      documentIds: [ids.xkSo1, ids.xkSo2, ids.nkSalRet],
    });
    expect(linkedSell.status).toBe(200);
    expect(linkedSell.body.data.reconciliation.status).toBe('matched');
    ids.invSellVersion = linkedSell.body.data.version;

    // Sau khi liên kết khớp: không còn chứng từ bán nào trong unmatched
    const un2 = (await accountant.get('/api/invoices/unmatched')).body.data;
    expect(un2.uninvoicedDocuments).toHaveLength(0);
    expect(un2.unmatchedInvoices).toHaveLength(0);
  });

  it('kỳ khóa chặn tạo/sửa/hủy hóa đơn (BR08); hủy hóa đơn bắt buộc lý do (BR-D2) và mở lại danh sách chưa đối chiếu', async () => {
    // Khóa kỳ 2026-07
    db.prepare("UPDATE periods SET lock_status = 'locked' WHERE year = 2026 AND month = 7").run();

    const createLocked = await accountant.post('/api/invoices').send({
      direction: 'sales',
      serialNo: '1C26TBB',
      invoiceNo: '0000999',
      invoiceDate: '2026-07-20',
      partnerId: ids.kh1,
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 1, unitPrice: 20000, taxRate: 0 }],
    });
    expect(createLocked.status).toBe(422);
    expect(createLocked.body.error.code).toBe('BR08_PERIOD_LOCKED');

    const cancelLocked = await accountant.post(`/api/invoices/${ids.invSell}/cancel`).send({
      version: ids.invSellVersion,
      comment: 'Thử hủy trong kỳ khóa',
    });
    expect(cancelLocked.status).toBe(422);
    expect(cancelLocked.body.error.code).toBe('BR08_PERIOD_LOCKED');

    // Mở lại kỳ 2026-07
    db.prepare("UPDATE periods SET lock_status = 'open' WHERE year = 2026 AND month = 7").run();

    // Hủy thiếu lý do → BR-D2
    const cancelNoReason = await accountant.post(`/api/invoices/${ids.invSell}/cancel`).send({
      version: ids.invSellVersion,
    });
    expect(cancelNoReason.status).toBe(422);
    expect(cancelNoReason.body.error.code).toBe('BR-D2_REASON_REQUIRED');

    // Hủy có lý do → cancelled, lịch sử ghi nhận, phiếu kho quay lại chưa đối chiếu
    const cancelOk = await accountant.post(`/api/invoices/${ids.invSell}/cancel`).send({
      version: ids.invSellVersion,
      comment: 'Xuất sai mã số thuế khách hàng',
    });
    expect(cancelOk.status).toBe(200);
    expect(cancelOk.body.data.status).toBe('cancelled');

    const hist = (await accountant.get(`/api/invoices/${ids.invSell}/history`)).body.data;
    expect(hist.auditLogs.some((a) => a.action === 'DOC_CANCEL' && a.after?.comment === 'Xuất sai mã số thuế khách hàng')).toBe(true);

    const un3 = (await accountant.get('/api/invoices/unmatched')).body.data;
    expect(un3.uninvoicedDocuments.map((d) => d.id)).toContain(ids.xkSo1);
  });

  it('H1: mỗi phiếu kho chỉ được liên kết với một hóa đơn chưa hủy (BR-HD3_DOCUMENT_ALREADY_INVOICED); hủy hóa đơn thì phiếu được giải phóng', async () => {
    // Tạo hóa đơn mua thứ 2 (HĐ B) cùng nhà cung cấp NCC1
    const invBuyB = (
      await accountant.post('/api/invoices').send({
        direction: 'purchase',
        serialNo: '1C26TAA',
        invoiceNo: '0000102',
        invoiceDate: '2026-07-16',
        postingDate: '2026-07-16',
        partnerId: ids.ncc1,
        lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 400, unitPrice: 30000, taxRate: 10 }],
      })
    ).body.data;

    // Danh sách phiếu có thể liên kết của HĐ B không chứa nkPo1 (đang gắn HĐ A: 1C26TAA/0000101)
    const linkableBefore = (await accountant.get(`/api/invoices/${invBuyB.id}/linkable-documents`)).body.data;
    expect(linkableBefore.map((d) => d.id)).not.toContain(ids.nkPo1);

    // Thử liên kết nkPo1 (đang gắn HĐ A chưa hủy) vào HĐ B → bị chặn BR-HD3_DOCUMENT_ALREADY_INVOICED và nêu số HĐ A
    const dupLink = await accountant.put(`/api/invoices/${invBuyB.id}/documents`).send({
      version: invBuyB.version,
      documentIds: [ids.nkPo1],
    });
    expect(dupLink.status).toBe(422);
    expect(dupLink.body.error.code).toBe('BR-HD3_DOCUMENT_ALREADY_INVOICED');
    expect(dupLink.body.error.message).toContain('1C26TAA/0000101');

    // Hủy HĐ A → giải phóng nkPo1, nkPo2, xkSupRet
    const cancelA = await accountant.post(`/api/invoices/${ids.invBuy}/cancel`).send({
      version: ids.invBuyVersion,
      comment: 'Hủy hóa đơn A để test giải phóng liên kết H1',
    });
    expect(cancelA.status).toBe(200);

    // Sau khi hủy HĐ A, nkPo1 xuất hiện lại trong linkable-documents của HĐ B và liên kết thành công!
    const linkableAfter = (await accountant.get(`/api/invoices/${invBuyB.id}/linkable-documents`)).body.data;
    expect(linkableAfter.map((d) => d.id)).toContain(ids.nkPo1);

    const linkOk = await accountant.put(`/api/invoices/${invBuyB.id}/documents`).send({
      version: invBuyB.version,
      documentIds: [ids.nkPo1],
    });
    expect(linkOk.status, JSON.stringify(linkOk.body)).toBe(200);
    expect(linkOk.body.data.linkedDocuments.map((d) => d.id)).toEqual([ids.nkPo1]);
  });
});

describe('GĐ5-5: Toàn vẹn sổ kho & cách ly thư mục test', () => {
  it('dựng lại stock_balances từ stock_ledger khớp 100% và không đụng server/data', () => {
    const before = db
      .prepare('SELECT warehouse_id, bin_id, item_id, lot_id, qty_milli FROM stock_balances ORDER BY warehouse_id, bin_id, item_id, lot_id')
      .all();
    rebuildStockBalances();
    const after = db
      .prepare('SELECT warehouse_id, bin_id, item_id, lot_id, qty_milli FROM stock_balances ORDER BY warehouse_id, bin_id, item_id, lot_id')
      .all();
    expect(after).toEqual(before);

    const realDataDir = path.resolve(SERVER_ROOT, 'data');
    expect(path.resolve(uploadRootDir()).startsWith(realDataDir)).toBe(false);
    expect(path.resolve(uploadRootDir()).startsWith(path.resolve(os.tmpdir()))).toBe(true);
  });
});

it('GĐ9 QC giữ riêng từng lô nhập mua, tách quyền và chỉ mở lô đạt', async () => {
  await grantRolePerms('STOCKTAKE_BOARD', [
    { functionCode: 'LOT_QUALITY', action: 'view' },
    { functionCode: 'LOT_QUALITY', action: 'approve' },
  ]);
  await grantRolePerms('WH_STAFF', [{ functionCode: 'LOT_QUALITY', action: 'approve' }]);
  for (const [username, warehouseId] of [['qc_g9', ids.wh1], ['qc_khac', ids.wh2]]) {
    const user = (await admin.post('/api/users').send({
      username, fullName: username, password: 'Password123', roleCodes: ['STOCKTAKE_BOARD'],
    }).expect(201)).body.data;
    await admin.put(`/api/users/${user.id}/warehouses`).send({ warehouseIds: [warehouseId] }).expect(200);
  }
  const qc = await loginAs('qc_g9', 'Password123');
  const other = await loginAs('qc_khac', 'Password123');
  const day = '2026-11-27';
  const item = (await admin.post('/api/items').send({
    code: 'PP-QC', name: 'Hạt nhựa kiểm tra chất lượng', itemType: 'raw', baseUnitId: ids.kg, lotTracked: true, incomingQuality: true,
  }).expect(201)).body.data;
  expect(item.incomingQuality).toBe(true);
  const order = (await buyer.post('/api/purchase-orders').send({
    docDate: day, supplierId: ids.ncc1, lines: [{ itemId: item.id, unitId: ids.kg, qty: 30, unitPrice: 10000 }],
  }).expect(201)).body.data;
  const url = `/api/purchase-orders/${order.id}`;
  const sub = (await buyer.post(url + '/submit').send({ version: order.version }).expect(200)).body.data;
  const a1 = (await buyer2.post(url + '/approve').send({ version: sub.version }).expect(200)).body.data;
  await bod.post(url + '/approve').send({ version: a1.version }).expect(200);
  const line = { itemId: item.id, unitId: ids.kg, qty: 10, binId: ids.bin1, sourceLineId: order.lines[0].id, unitCost: 10000 };
  const purchase = { docType: 'NK', docDate: day, reason: 'purchase', warehouseId: ids.wh1, partnerId: ids.ncc1, sourceType: 'DMH', sourceId: order.id };
  const receipt = await createAndPostInvDoc(staff, keeper, accountant, {
    ...purchase, lines: ['QC-A', 'QC-B'].map((lotNo) => ({ ...line, newLot: { lotNo, expDate: '2090-11-01' } })),
  });
  const { data: pending } = (await qc.get('/api/incoming-quality?status=pending&q=PP-QC').expect(200)).body;
  expect(pending).toHaveLength(2);
  expect(pending.every(row => row.lotStatus === 'quarantine' && row.documentId === receipt.id)).toBe(true);
  const good = pending.find(row => row.lotNo === 'QC-A');
  const bad = pending.find(row => row.lotNo === 'QC-B');
  expect((await other.get('/api/incoming-quality').expect(200)).body.total).toBe(0);
  const result = (status) => ({ status, criteria: 'Đối chiếu nhãn và kết quả kiểm', resultNote: 'Kết quả mẫu', evidenceRef: 'BB-01' });
  await other.post(`/api/incoming-quality/${good.lotId}/result`).send(result('passed')).expect(403);
  await staff.post(`/api/incoming-quality/${good.lotId}/result`).send(result('passed')).expect(403);
  await admin.post(`/api/lots/${good.lotId}/status`).send({ status: 'available' }).expect(422);
  const reuse = await staff.post('/api/inventory-documents').send({ ...purchase, lines: [{ ...line, lotId: good.lotId }] }).expect(422);
  expect(reuse.body.error.code).toBe('QC_NEW_LOT_REQUIRED');
  const issue = (lotId) => ({ docType: 'XK', docDate: day, reason: 'other', warehouseId: ids.wh1, note: 'Thử cấp lô đã kiểm',
    lines: [{ itemId: item.id, unitId: ids.kg, qty: 1, binId: ids.bin1, lotId }] });
  const blocked = await staff.post('/api/inventory-documents').send(issue(good.lotId)).expect(422);
  expect(blocked.body.error.code).toBe('BR-L2_LOT_NOT_AVAILABLE');
  const ledgerRows = db.prepare('SELECT COUNT(*) FROM stock_ledger').pluck();
  const before = ledgerRows.get();
  const damageInput = { warehouseId: ids.wh1, binId: ids.bin1, itemId: item.id, lotId: good.lotId,
    damagedQty: 1, severity: 'major', defectType: 'Bao rách', quarantineLot: true };
  const wrongLocation = await admin.post('/api/ops/damage-reports')
    .send({ ...damageInput, warehouseId: ids.wh2, binId: ids.bin2 }).expect(422);
  expect(wrongLocation.body.error.code).toBe('LOT_NOT_AT_DAMAGE_LOCATION');
  const damage = (await admin.post('/api/ops/damage-reports').send(damageInput).expect(201)).body.data;
  const held = await qc.post(`/api/incoming-quality/${good.lotId}/result`).send(result('passed')).expect(422);
  expect(held.body.error.code).toBe('LOT_DAMAGE_HELD');
  await admin.post(`/api/ops/damage-reports/${damage.id}/resolve`)
    .send({ resolutionNote: 'Đã xác minh và xử lý bao rách' }).expect(200);
  await qc.post(`/api/incoming-quality/${good.lotId}/result`).send(result('passed')).expect(200);
  await qc.post(`/api/incoming-quality/${good.lotId}/result`).send(result('failed')).expect(422);
  await qc.post(`/api/incoming-quality/${bad.lotId}/result`).send(result('failed')).expect(200);
  const supplierMetrics = (await qc.get('/api/incoming-quality/supplier-performance?from=2026-11-01&to=2026-11-30').expect(200)).body.data;
  expect(supplierMetrics).toContainEqual(expect.objectContaining({
    supplierId: ids.ncc1, checkedLots: 2, passedLots: 1, failedLots: 1, pendingLots: 0, failedRate: 50,
  }));
  expect((await other.get('/api/incoming-quality/supplier-performance?from=2026-11-01&to=2026-11-30').expect(200)).body.data).toEqual([]);
  expect(ledgerRows.get()).toBe(before);
  await staff.post('/api/inventory-documents').send(issue(bad.lotId)).expect(422);
  await createAndPostInvDoc(staff, keeper, accountant, issue(good.lotId));
  expect(db.prepare("SELECT COUNT(*) FROM audit_logs WHERE action = 'INCOMING_QUALITY_RESULT'").pluck().get()).toBe(2);
}, 30000);

it('Soạn đơn bán theo đúng ô/lô, lưu lượt sai, chặn ghi sổ và chặn giao cho đến khi thu đủ đợt bắt buộc', async () => {
  const day = '2026-11-29';
  const itemCode = db.prepare('SELECT code FROM items WHERE id=?').pluck().get(ids.itemLot);
  const lotNo = 'LO-DOI-CHIEU';
  await createAndPostInvDoc(staff, keeper, accountant, { docType: 'NK', docDate: day,
    reason: 'other', warehouseId: ids.wh1, note: 'Nhập lô thử soạn',
    lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 10, unitCost: 1000, binId: ids.bin1, newLot: { lotNo, expDate: '2090-01-01' } }] });
  const lotId = db.prepare('SELECT id FROM lots WHERE lot_no=?').pluck().get(lotNo);
  const order = (await seller.post('/api/sales-orders').send({ docDate: day, customerId: ids.kh1,
    lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 5, unitPrice: 2000 }] }).expect(201)).body.data;
  const saleUrl = `/api/sales-orders/${order.id}`;
  const submitted = (await seller.post(saleUrl + '/submit').send({ version: order.version }).expect(200)).body.data;
  const reviewed = (await keeper.post(saleUrl + '/approve').send({ version: submitted.version }).expect(200)).body.data;
  await bod.post(saleUrl + '/approve').send({ version: reviewed.version }).expect(200);

  const paymentUrl = saleUrl + '/payment-plan';
  const contract = { currency: 'USD', total: 10000, stages: [
    { description: 'Ký hợp đồng', amount: 3000, beforeDelivery: true },
    { description: 'Trước lúc giao', amount: 4000, beforeDelivery: true },
    { description: 'Sau khi nhận chứng từ', amount: 3000, beforeDelivery: false },
  ] };
  await seller.put(paymentUrl).send({ ...contract, total: 9999 }).expect(422);
  const payment = (await seller.put(paymentUrl).send(contract).expect(200)).body.data;
  expect(payment.status).toBe('waiting');

  const issuePayload = { docType: 'XK', docDate: day, reason: 'sales', warehouseId: ids.wh1, partnerId: ids.kh1,
    sourceType: 'DBH', sourceId: order.id, note: 'Xuất bán có kiểm soạn',
    lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 5, binId: ids.bin1, lotId, sourceLineId: order.lines[0].id }] };
  const draft = (await staff.post('/api/inventory-documents').send(issuePayload).expect(201)).body.data;
  const docUrl = `/api/inventory-documents/${draft.id}`;
  const pickingUrl = docUrl + '/picking';
  const shiftBefore = (await keeper.get(`/api/ops/shift-board?warehouseId=${ids.wh1}`).expect(200)).body.data;
  expect(shiftBefore).toContainEqual(expect.objectContaining({ kind: 'picking', source: draft.docNo, owner: null }));
  const shiftAssignment = { username: 'staff_g5', shift: 'Ca sáng', dueDate: day, version: 0 };
  const boardItem = `/api/ops/shift-board/picking-${draft.id}`;
  await admin.put(boardItem).send(shiftAssignment).expect(200);
  await admin.put(boardItem).send(shiftAssignment).expect(409);
  expect((await keeper.get('/api/ops/shift-board').query({ shift: 'ca sáng' }).expect(200)).body.data)
    .toContainEqual(expect.objectContaining({ kind: 'picking', source: draft.docNo, shift: 'Ca sáng', due: day }));
  expect((await keeper.get('/api/ops/shift-board').query({ shift: 'Ca đêm' }).expect(200)).body.data)
    .not.toContainEqual(expect.objectContaining({ source: draft.docNo }));
  await staff.post(pickingUrl + '/assign').send({ username: 'staff_g5' }).expect(403);
  const picking = (await keeper.post(pickingUrl + '/assign').send({ username: 'staff_g5' }).expect(200)).body.data;
  const early = await staff.post(docUrl + '/submit').send({ version: draft.version }).expect(422);
  expect(early.body.error.code).toBe('PICKING_REQUIRED');
  const scanned = { revision: picking.revision, lineId: picking.lines[0].id, locationCode: 'LOC:K-NVL/A-01',
    itemCode: 'ITM:' + itemCode, lotCode: 'LOT:' + itemCode + '/' + lotNo, qty: 5 };
  const wrong = (await staff.post(pickingUrl + '/scan').send({ ...scanned, itemCode: 'NHAM' }).expect(200)).body.data;
  expect(wrong).toMatchObject({ accepted: false, rejection: 'Sai mã hàng.' });
  expect((await staff.post(pickingUrl + '/scan').send(scanned).expect(200)).body.data.accepted).toBe(true);
  await staff.post(pickingUrl + '/confirm').send({ revision: picking.revision, handedTo: 'Điểm bàn giao A' }).expect(422);
  const verified = (await keeper.post(pickingUrl + '/confirm').send({ revision: picking.revision, handedTo: 'Điểm bàn giao A' }).expect(200)).body.data;
  expect(verified.scans).toHaveLength(2);
  expect(verified.checkedAt).toBeTruthy();
  const issueSent = (await staff.post(docUrl + '/submit').send({ version: draft.version }).expect(200)).body.data;
  const issueChecked = (await keeper.post(docUrl + '/approve').send({ version: issueSent.version }).expect(200)).body.data;
  const issuePosted = (await accountant.post(docUrl + '/approve').send({ version: issueChecked.version }).expect(200)).body.data;
  expect(issuePosted.status).toBe('posted');

  const trip = (await staff.post('/api/ops/delivery-trips').send({ plannedDate: day, warehouseId: ids.wh1, driverName: 'Tài xế mẫu',
    inventoryDocIds: [draft.id] }).expect(201)).body.data;
  const tripStatus = `/api/ops/delivery-trips/${trip.id}/status`;
  const beforeDelivery = (await seller.get(saleUrl).expect(200)).body.data;
  expect(beforeDelivery).toMatchObject({ deliveryStatus: 'delivered', receivedStatus: 'pending', shipping: {
    lines: [{ id: order.lines[0].id, issuedQty: 5, receivedQty: null }],
  } });
  expect((await keeper.get('/api/ops/shift-board').expect(200)).body.data)
    .toContainEqual(expect.objectContaining({ kind: 'blocked', source: trip.docNo, path: `/warehouse/delivery?open=${trip.id}` }));
  const receipt = (stageIndex) => `${paymentUrl}/stages/${payment.stages[stageIndex].id}/receipts`;
  const first = { amount: 3000, reference: 'UNC-1', receivedOn: day };
  const part = { amount: 2500, reference: 'UNC-2', receivedOn: day };
  await staff.post(receipt(0)).send(first).expect(403);
  await accountant.post(receipt(0)).send(first).expect(200);
  const partiallyPaid = (await accountant.post(receipt(1)).send(part).expect(200)).body.data;
  expect(partiallyPaid.stages[1].remaining).toBe(1500);
  await accountant.post(receipt(1)).send(part).expect(422);
  const blocked = await staff.post(tripStatus).send({ status: 'in_transit' }).expect(422);
  expect(blocked.body.error.code).toBe('DELIVERY_PAYMENT_PENDING');
  await staff.post(tripStatus).send({ status: 'issue', issueNote: 'Thử xác nhận đi vòng', docs: [
    { inventoryDocId: draft.id, deliveryStatus: 'partial' },
  ] }).expect(422);
  await staff.post(paymentUrl + '/delivery-exception').send({ reason: 'Thử vượt quyền' }).expect(403);
  const cleared = (await accountant.post(receipt(1)).send({ ...part, reference: 'UNC-3', amount: 1500 }).expect(200)).body.data;
  expect(cleared.status).toBe('ready');
  const handover = { receivedBy: 'Người nhận mẫu', reference: 'BBGN-DIEN-TAP', documents: [
    { documentId: draft.id, receivedBy: 'Người nhận mẫu', reference: 'BBGN-DIEN-TAP' },
  ], lines: [
    { lineId: trip.docs[0].lines[0].id, receivedQty: 4 },
  ] };
  await staff.post(tripStatus).send({ status: 'delivered', receipt: handover }).expect(422);
  await staff.post(tripStatus).send({ status: 'in_transit' }).expect(200);
  expect((await seller.get(saleUrl).expect(200)).body.data.receivedStatus).toBe('departed');
  await staff.post(tripStatus).send({ status: 'delivered' }).expect(422);
  const invalidReceipt = { ...handover, lines: [{ ...handover.lines[0], receivedQty: 6 }] };
  await staff.post(tripStatus).send({ status: 'delivered', receipt: invalidReceipt }).expect(422);
  const received = (await staff.post(tripStatus).send({ status: 'delivered', receipt: handover }).expect(200)).body.data;
  expect(received).toMatchObject({ status: 'delivered', receivedBy: handover.receivedBy, receiptReference: handover.reference,
    docs: [expect.objectContaining({ deliveryStatus: 'partial', lines: [expect.objectContaining({ issuedQty: 5, receivedQty: 4 })] })],
  });
  await staff.post(tripStatus).send({ status: 'delivered', receipt: handover }).expect(422);
  expect((await seller.get(saleUrl).expect(200)).body.data).toMatchObject({ receivedStatus: 'partial', shipping: {
    lines: [{ id: order.lines[0].id, issuedQty: 5, receivedQty: 4 }],
  } });
  expect(db.prepare("SELECT qty_milli FROM stock_balances WHERE lot_id=? AND bin_id=?").pluck().get(lotId, ids.bin1)).toBe(5000);

  const nextOrder = (await seller.post('/api/sales-orders').send({ docDate: day, customerId: ids.kh1,
    lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 2, unitPrice: 2000 }] }).expect(201)).body.data;
  const nextUrl = `/api/sales-orders/${nextOrder.id}`;
  const nextSubmitted = (await seller.post(nextUrl + '/submit').send({ version: nextOrder.version }).expect(200)).body.data;
  const nextReviewed = (await keeper.post(nextUrl + '/approve').send({ version: nextSubmitted.version }).expect(200)).body.data;
  await bod.post(nextUrl + '/approve').send({ version: nextReviewed.version }).expect(200);
  await seller.put(nextUrl + '/payment-plan').send(contract).expect(200);
  const exceptionReason = 'Cho giao theo phê duyệt của giám đốc';
  const exception = (await bod.post(nextUrl + '/payment-plan/delivery-exception').send({ reason: exceptionReason }).expect(200)).body.data;
  expect(exception).toMatchObject({ status: 'exception', exception: { reason: exceptionReason } });

  const lsxId = db.transaction(() => {
    const actorId = db.prepare("SELECT id FROM users WHERE username='staff_g5'").pluck().get();
    const bomId = db.prepare("INSERT INTO boms(item_id,bom_type,base_qty_milli) VALUES (?,'production',1000)").run(ids.itemPlain).lastInsertRowid;
    const id = db.prepare(`INSERT INTO production_orders (doc_no,doc_date,posting_date,item_id,bom_id,planned_qty_milli,
      material_warehouse_id,finished_warehouse_id,status,created_by) VALUES ('LSX-KIEM-SOAN',?,?,?,?,1000,?,?,'approved',?)`)
      .run(day, day, ids.itemPlain, bomId, ids.wh1, ids.wh2, actorId).lastInsertRowid;
    db.prepare('INSERT INTO production_order_materials (order_id,item_id,unit_id,bom_qty_milli) VALUES (?,?,?,1000)')
      .run(id, ids.itemLot, ids.kg);
    return id;
  })();
  const productionIssue = (await staff.post('/api/inventory-documents').send({
    docType: 'XK', docDate: day, reason: 'production_material', warehouseId: ids.wh1,
    sourceType: 'LSX', sourceId: lsxId, note: 'Cấp nguyên liệu cho sản xuất',
    lines: [{ itemId: ids.itemLot, unitId: ids.kg, qty: 1, binId: ids.bin1, lotId }],
  }).expect(201)).body.data;
  const productionPicking = `/api/inventory-documents/${productionIssue.id}/picking`;
  const productionTask = (await keeper.post(productionPicking + '/assign').send({ username: 'staff_g5' }).expect(200)).body.data;
  const material = { ...scanned, revision: productionTask.revision, lineId: productionTask.lines[0].id, qty: 1 };
  const wrongLot = (await staff.post(productionPicking + '/scan').send({ ...material, lotCode: 'SAI-LO' }).expect(200)).body.data;
  expect(wrongLot.accepted).toBe(false);
  expect((await staff.post(productionPicking + '/scan').send(material).expect(200)).body.data.accepted).toBe(true);
  await keeper.post(productionPicking + '/confirm').send({ revision: productionTask.revision, handedTo: 'Tổ ép nhựa' }).expect(200);
  await staff.post(`/api/inventory-documents/${productionIssue.id}/submit`).send({ version: productionIssue.version }).expect(200);
}, 30000);

it('Mẫu phiếu nhập cá nhân lưu cột, kiểm tra phiên bản và lưu trữ có nhật ký', async () => {
  const route = '/api/receipt-form-templates';
  const input = { name: 'Biểu mẫu nhận hạt nhựa', columns: ['Mã pallet', 'Số COA'] };
  const created = (await staff.post(route).send(input).expect(201)).body.data;
  expect(created).toMatchObject({ ...input, version: 1 });
  expect((await keeper.get(route).expect(200)).body.data).toEqual([]);
  await keeper.put(`${route}/${created.id}`).send({ ...input, version: 1 }).expect(404);
  await staff.post(route).send(input).expect(422);
  await staff.put(`${route}/${created.id}`).send({ ...input, version: 2 }).expect(409);
  const updated = (await staff.put(`${route}/${created.id}`).send({ ...input, columns: ['Số COA'], version: 1 }).expect(200)).body.data;
  await staff.put(`${route}/${created.id}`).send({ archived: true, version: updated.version }).expect(200);
  expect((await staff.get(route).expect(200)).body.data).toEqual([]);
  expect(db.prepare("SELECT COUNT(*) FROM audit_logs WHERE entity='receipt_form_templates' AND entity_id=?").pluck().get(created.id)).toBe(3);
});

it('Mẫu chứng từ tách theo loại và theo quyền xem nghiệp vụ', async () => {
  const templates = '/api/receipt-form-templates';
  const name = 'Mẫu theo nghiệp vụ';
  const create = (docType, field) => admin.post(templates).query({ docType }).send({
    name, columns: [], layout: {
      lines: [{ source: 'standard', field, label: 'Nhãn mẫu', visible: true, readOnly: false, pinned: false, width: 150 }],
      info: [],
    },
  });
  const receipt = (await create('NK', 'bin').expect(201)).body.data;
  const issue = (await create('XK', 'bin').expect(201)).body.data;
  const invoice = (await create('HD', 'vat').expect(201)).body.data;
  await create('HD', 'bin').expect(422);
  await staff.get(templates).query({ docType: 'LSX' }).expect(403);
  const listIds = async (docType) => (await admin.get(templates).query({ docType }).expect(200)).body.data.map((row) => row.id);
  expect(await listIds('NK')).toContain(receipt.id);
  expect(await listIds('XK')).toEqual([issue.id]);
  expect(await listIds('HD')).toEqual([invoice.id]);
  await admin.put(`${templates}/${issue.id}`).query({ docType: 'HD' }).send({ archived: true, version: issue.version }).expect(404);
  expect(await listIds('XK')).toEqual([issue.id]);
});

it('Mẫu phiếu nhập dùng chung chỉ do quản trị quản lý và bảo vệ các cột nghiệp vụ', async () => {
  const route = '/api/receipt-form-templates';
  const column = { label: 'Vật liệu nhập', visible: true, readOnly: false, width: 210, pinned: true };
  const input = {
    name: 'Nhập theo pallet', columns: ['Số pallet'], shared: true,
    layout: {
      lines: [
        { ...column, source: 'standard', field: 'item' },
        { ...column, source: 'custom', field: 'Số pallet', label: 'Pallet thực nhận', kind: 'number', pinned: false },
      ],
      info: [],
    },
  };
  await staff.post(route).send(input).expect(403);
  const created = (await admin.post(route).send(input).expect(201)).body.data;
  expect(created).toMatchObject({ ...input, canManage: true, version: 1 });
  expect((await staff.get(route).expect(200)).body.data).toEqual([{ ...created, canManage: false }]);
  await staff.put(`${route}/${created.id}`).send({ archived: true, version: 1 }).expect(404);
  const badLayout = { ...input.layout, lines: [{ ...input.layout.lines[0], visible: false }, input.layout.lines[1]] };
  await admin.put(`${route}/${created.id}`).send({ ...input, layout: badLayout, version: 1 }).expect(422);
  const updated = (await admin.put(`${route}/${created.id}`).send({ ...input, shared: false, version: 1 }).expect(200)).body.data;
  expect(updated).toMatchObject({ shared: false, version: 2, layout: input.layout });
  expect((await staff.get(route).expect(200)).body.data).toEqual([]);
});

it('Ghi nhận thiếu hàng mua: chờ giao bù, duyệt đóng phần còn thiếu và mua bù bằng đơn riêng', async () => {
  const day = '2026-12-01';
  await admin.put('/api/approval-configs').send({ items: [
    { docType: 'PURCHASE_ORDER', level: 1, roleId: ids.roleBuyer },
    { docType: 'PURCHASE_ORDER', level: 2, roleId: ids.roleBod },
  ] }).expect(200);
  const createApprovedOrder = async (qty, note) => {
    const order = (await buyer.post('/api/purchase-orders').send({ docDate: day, supplierId: ids.ncc1, note,
      lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty, unitPrice: 1000, taxRate: 0 }] }).expect(201)).body.data;
    const url = `/api/purchase-orders/${order.id}`;
    const submitted = (await buyer.post(url + '/submit').send({ version: order.version }).expect(200)).body.data;
    const level1 = (await buyer2.post(url + '/approve').send({ version: submitted.version }).expect(200)).body.data;
    const approved = (await bod.post(url + '/approve').send({ version: level1.version }).expect(200)).body.data;
    return { ...approved, url };
  };
  const receive = (order, qty, note) => createAndPostInvDoc(staff, keeper, accountant, {
    docType: 'NK', docDate: day, reason: 'purchase', warehouseId: ids.wh1, partnerId: ids.ncc1,
    sourceType: 'DMH', sourceId: order.id, note,
    lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty, binId: ids.bin1, unitCost: 1000, sourceLineId: order.lines[0].id }],
  });

  const closeOrder = await createApprovedOrder(10, 'Đơn thử đề nghị đóng phần giao thiếu');
  await receive(closeOrder, 4, 'Nhận lần đầu 4/10');
  const closeCase = (await staff.post(closeOrder.url + '/shortage-cases').send({
    resolutionType: 'close_shortage', dueDate: day, responsibleName: 'Ngân', reason: 'Nhà cung cấp xác nhận dừng giao phần còn lại.',
    evidenceReference: 'BB-THIEU-01', lines: [{ lineId: closeOrder.lines[0].id, qty: 6 }],
  }).expect(201)).body.data;
  expect(closeCase.status).toBe('awaiting_approval');
  const blockedReceipt = await staff.post('/api/inventory-documents').send({
    docType: 'NK', docDate: day, reason: 'purchase', warehouseId: ids.wh1, partnerId: ids.ncc1,
    sourceType: 'DMH', sourceId: closeOrder.id, lines: [{ itemId: ids.itemPlain, unitId: ids.cai, qty: 6,
      binId: ids.bin1, unitCost: 1000, sourceLineId: closeOrder.lines[0].id }],
  }).expect(422);
  expect(blockedReceipt.body.error.code).toBe('BR09_EXCEED_SOURCE_REMAINING');
  await staff.post(`${closeOrder.url}/shortage-cases/${closeCase.id}/review`).send({ decision: 'approve', decisionNote: 'Đã đối chiếu biên bản hai bên.' }).expect(403);
  const closed = (await buyer2.post(`${closeOrder.url}/shortage-cases/${closeCase.id}/review`)
    .send({ decision: 'approve', decisionNote: 'Đã xác minh biên bản đồng ý dừng.' }).expect(200)).body.data.case;
  expect(closed.status).toBe('approved');
  const closedOrder = (await buyer.get(closeOrder.url).expect(200)).body.data;
  expect(closedOrder.receiptStatus).toBe('closed_short');
  expect(closedOrder.lines[0]).toMatchObject({ receivedBaseQty: 4, closedBaseQty: 6 });
  expect((await buyer.get(closeOrder.url + '/remaining').expect(200)).body.data.lines).toHaveLength(0);

  const backorder = await createApprovedOrder(10, 'Đơn thử chờ giao bù');
  await receive(backorder, 4, 'Nhận lần đầu 4/10');
  const waiting = (await staff.post(backorder.url + '/shortage-cases').send({
    resolutionType: 'supplier_backorder', dueDate: day, supplierCommitmentDate: '2026-12-05',
    responsibleName: 'Đăng', reason: 'Nhà cung cấp hẹn giao bù.', evidenceReference: 'CAM-KET-05/12',
    lines: [{ lineId: backorder.lines[0].id, qty: 6 }],
  }).expect(201)).body.data;
  expect(waiting.status).toBe('waiting_supplier');
  await staff.post(`${backorder.url}/shortage-cases/${waiting.id}/complete`).send({ note: 'Chưa nhận bù.' }).expect(422);
  await receive(backorder, 6, 'Giao bù theo cam kết');
  const done = (await staff.post(`${backorder.url}/shortage-cases/${waiting.id}/complete`).send({ note: 'Đã đối chiếu phiếu nhập giao bù.' }).expect(200)).body.data;
  expect(done.status).toBe('completed');

  const emergency = await createApprovedOrder(5, 'Đơn thử mua bù khẩn cấp');
  await receive(emergency, 2, 'Nhận lần đầu 2/5');
  const urgent = (await staff.post(emergency.url + '/shortage-cases').send({
    resolutionType: 'emergency_purchase', dueDate: day, responsibleName: 'Linh', reason: 'Cần hàng cho kế hoạch sản xuất.',
    evidenceReference: 'BAO-GIA-MUA-BU-02', estimatedTotal: 3000,
    lines: [{ lineId: emergency.lines[0].id, qty: 3 }],
  }).expect(201)).body.data;
  await buyer2.post(`${emergency.url}/shortage-cases/${urgent.id}/review`).send({ decision: 'approve', decisionNote: 'Duyệt hạn mức mua bù.' }).expect(200);
  const replacement = await createApprovedOrder(3, 'Đơn mua bù theo hồ sơ ' + urgent.id);
  const completed = (await staff.post(`${emergency.url}/shortage-cases/${urgent.id}/complete`)
    .send({ note: 'Đã tạo đơn mua riêng.', replacementOrderNo: replacement.docNo }).expect(200)).body.data;
  expect(completed).toMatchObject({ status: 'completed', replacementOrderId: replacement.id });
});
