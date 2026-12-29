import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { closeDb, openDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { runSeed } from '../src/db/seed.js';
import { documentsUploadDir } from '../src/modules/inventory/attachments.js';

const PASSWORD = 'ExampleTestPassword1';
const DAY = '2026-11-20';
let db;
let app;
let admin;

async function login(username) {
  const agent = request.agent(app);
  await agent.post('/api/auth/login').send({ username, password: PASSWORD }).expect(200);
  return agent;
}

async function grantRole(roleCode, perms) {
  const roleId = db.prepare('SELECT id FROM roles WHERE code = ?').pluck().get(roleCode);
  const stmt = db.prepare('INSERT OR IGNORE INTO role_permissions (role_id, function_code, action) VALUES (?, ?, ?)');
  for (const [fn, action] of perms) stmt.run(roleId, fn, action);
  return roleId;
}

async function makeUser(username, roleCode, warehouseIds) {
  const user = (
    await admin.post('/api/users').send({ username, fullName: username, password: PASSWORD, roleCodes: [roleCode] }).expect(201)
  ).body.data;
  await admin.put(`/api/users/${user.id}/warehouses`).send({ warehouseIds }).expect(200);
  return { id: user.id, agent: await login(username) };
}

async function postInvDoc(creator, app1, app2, payload) {
  const createdRes = await creator.post('/api/inventory-documents').send(payload);
  if (createdRes.status !== 201) throw new Error(`Create ${payload.docType}/${payload.reason} failed ${createdRes.status}: ${JSON.stringify(createdRes.body)}`);
  const created = createdRes.body.data;
  const sub = (await creator.post(`/api/inventory-documents/${created.id}/submit`).send({ version: created.version }).expect(200)).body.data;
  const l1 = (await app1.post(`/api/inventory-documents/${created.id}/approve`).send({ version: sub.version }).expect(200)).body.data;
  const l2 = (await app2.post(`/api/inventory-documents/${created.id}/approve`).send({ version: l1.version }).expect(200)).body.data;
  expect(l2.status).toBe('posted');
  return l2;
}

describe('GĐ37 – Định nghĩa 5 loại tồn, biến thể nhận/giao/điều chỉnh & truy vết sản xuất nhựa', () => {
  const ctx = {};

  beforeAll(async () => {
    db = openDb(':memory:');
    runMigrations(db);
    runSeed(db, { adminPassword: PASSWORD });
    app = createApp();
    admin = await login('admin');

    ctx.whNvl = (await admin.post('/api/warehouses').send({ code: 'NVL37', name: 'Kho NVL', type: 'raw' }).expect(201)).body.data.id;
    ctx.whTp = (await admin.post('/api/warehouses').send({ code: 'TP37', name: 'Kho thành phẩm', type: 'finished' }).expect(201)).body.data.id;
    ctx.whScrap = (await admin.post('/api/warehouses').send({ code: 'TC37', name: 'Kho tái chế nhựa nghiền', type: 'recycling' }).expect(201)).body.data.id;
    ctx.whBranch = (await admin.post('/api/warehouses').send({ code: 'KHO2', name: 'Kho phụ', type: 'raw' }).expect(201)).body.data.id;

    const zNvl = (await admin.post('/api/zones').send({ warehouseId: ctx.whNvl, code: 'A', name: 'Khu A', type: 'storage' }).expect(201)).body.data.id;
    const zTp = (await admin.post('/api/zones').send({ warehouseId: ctx.whTp, code: 'T', name: 'Khu TP', type: 'storage' }).expect(201)).body.data.id;
    const zScrap = (await admin.post('/api/zones').send({ warehouseId: ctx.whScrap, code: 'P', name: 'Khu phế liệu', type: 'scrap' }).expect(201)).body.data.id;
    const zBr = (await admin.post('/api/zones').send({ warehouseId: ctx.whBranch, code: 'B', name: 'Khu B', type: 'storage' }).expect(201)).body.data.id;

    ctx.binNvl = (await admin.post('/api/bins').send({ zoneId: zNvl, code: 'A-01', allowMixedItems: true }).expect(201)).body.data.id;
    ctx.binTp = (await admin.post('/api/bins').send({ zoneId: zTp, code: 'T-01', allowMixedItems: true }).expect(201)).body.data.id;
    ctx.binScrap = (await admin.post('/api/bins').send({ zoneId: zScrap, code: 'P-01', allowMixedItems: true }).expect(201)).body.data.id;
    ctx.binBr = (await admin.post('/api/bins').send({ zoneId: zBr, code: 'B-01', allowMixedItems: true }).expect(201)).body.data.id;

    ctx.kg = (await admin.post('/api/units').send({ code: 'KG', name: 'Kilogram' }).expect(201)).body.data.id;
    ctx.cai = (await admin.post('/api/units').send({ code: 'CAI', name: 'Cái' }).expect(201)).body.data.id;

    ctx.resin = (
      await admin.post('/api/items').send({
        code: 'PP-37', name: 'Hạt nhựa PP nguyên sinh', itemType: 'raw', baseUnitId: ctx.kg,
        lotTracked: true, incomingQuality: true, plannedCost: 28000,
      }).expect(201)
    ).body.data;
    ctx.regrind = (
      await admin.post('/api/items').send({
        code: 'NGHIEN-37', name: 'Nhựa PP nghiền tái chế', itemType: 'scrap', baseUnitId: ctx.kg,
        lotTracked: true, plannedCost: 14000,
      }).expect(201)
    ).body.data;
    ctx.altAdditive = (
      await admin.post('/api/items').send({
        code: 'PG-ALT', name: 'Phụ gia ổn định nhiệt thay thế', itemType: 'raw', baseUnitId: ctx.kg,
        lotTracked: false, plannedCost: 45000,
      }).expect(201)
    ).body.data;
    ctx.box = (
      await admin.post('/api/items').send({
        code: 'HOP-37', name: 'Hộp nhựa 5L', itemType: 'finished', baseUnitId: ctx.cai,
        lotTracked: true, plannedCost: 18000,
      }).expect(201)
    ).body.data;

    await admin.post('/api/boms').send({
      itemId: ctx.box.id, bomType: 'production', baseQty: 100,
      lines: [
        { itemId: ctx.resin.id, unitId: ctx.kg, qty: 40 },
        { itemId: ctx.regrind.id, unitId: ctx.kg, qty: 5 },
      ],
    }).expect(201);

    ctx.supplier = (await admin.post('/api/partners').send({ code: 'NCC37', name: 'Công ty Nhựa Việt', isSupplier: true }).expect(201)).body.data;
    ctx.customer = (await admin.post('/api/partners').send({ code: 'KH37', name: 'Công ty Bao Bì Minh Phát', isCustomer: true }).expect(201)).body.data;

    const rSk = await grantRole('STOREKEEPER', [
      ['INV_RECEIPT', 'view'], ['INV_RECEIPT', 'approve'],
      ['INV_ISSUE', 'view'], ['INV_ISSUE', 'approve'],
      ['INV_TRANSFER', 'view'], ['INV_TRANSFER', 'approve'],
      ['PURCHASE_ORDER', 'view'], ['PURCHASE_ORDER', 'approve'],
      ['SALES_ORDER', 'view'], ['SALES_ORDER', 'approve'],
      ['STOCK_RESERVATION', 'view'], ['STOCK_RESERVATION', 'create'], ['STOCK_RESERVATION', 'cancel'],
      ['CAT_WAREHOUSE', 'view'], ['CAT_WAREHOUSE', 'update'],
    ]);
    await grantRole('WH_ACCOUNTANT', [
      ['INV_RECEIPT', 'view'], ['INV_RECEIPT', 'approve'],
      ['INV_ISSUE', 'view'], ['INV_ISSUE', 'approve'],
      ['INV_TRANSFER', 'view'], ['INV_TRANSFER', 'approve'],
      ['LOT_RECALL', 'view'],
    ]);
    await grantRole('WH_STAFF', [
      ['INV_RECEIPT', 'view'], ['INV_RECEIPT', 'create'], ['INV_RECEIPT', 'update'],
      ['INV_ISSUE', 'view'], ['INV_ISSUE', 'create'], ['INV_ISSUE', 'update'],
      ['INV_TRANSFER', 'view'], ['INV_TRANSFER', 'create'], ['INV_TRANSFER', 'update'],
      ['CAT_WAREHOUSE', 'view'], ['CAT_WAREHOUSE', 'update'],
    ]);
    await grantRole('PURCHASER', [['PURCHASE_ORDER', 'view'], ['PURCHASE_ORDER', 'create'], ['PURCHASE_ORDER', 'update']]);
    await grantRole('SALES', [['SALES_ORDER', 'view'], ['SALES_ORDER', 'create'], ['SALES_ORDER', 'update']]);
    const rProd = await grantRole('PRODUCTION', [
      ['PRODUCTION_ORDER', 'view'], ['PRODUCTION_ORDER', 'create'], ['PRODUCTION_ORDER', 'update'], ['PRODUCTION_ORDER', 'approve'], ['PRODUCTION_ORDER', 'run'],
    ]);
    await grantRole('STOCKTAKE_BOARD', [['LOT_QUALITY', 'view'], ['LOT_QUALITY', 'approve']]);
    const rBod = await grantRole('BOD', [
      ['PURCHASE_ORDER', 'view'], ['PURCHASE_ORDER', 'approve'],
      ['SALES_ORDER', 'view'], ['SALES_ORDER', 'approve'],
      ['PRODUCTION_ORDER', 'view'], ['PRODUCTION_ORDER', 'approve'],
    ]);

    await admin.put('/api/approval-configs').send({
      modes: [
        { docType: 'PURCHASE_ORDER', mode: 'both' },
        { docType: 'SALES_ORDER', mode: 'both' },
        { docType: 'PRODUCTION_ORDER', mode: 'both' },
      ],
      items: [
        { docType: 'PURCHASE_ORDER', level: 1, roleId: rSk },
        { docType: 'PURCHASE_ORDER', level: 2, roleId: rBod },
        { docType: 'SALES_ORDER', level: 1, roleId: rSk },
        { docType: 'SALES_ORDER', level: 2, roleId: rBod },
        { docType: 'PRODUCTION_ORDER', level: 1, roleId: rProd },
        { docType: 'PRODUCTION_ORDER', level: 2, roleId: rBod },
      ],
    }).expect(200);

    const allWh = [ctx.whNvl, ctx.whTp, ctx.whScrap, ctx.whBranch];
    ctx.buyer = await makeUser('mua-37', 'PURCHASER', allWh);
    ctx.seller = await makeUser('ban-37', 'SALES', allWh);
    ctx.staff = await makeUser('nv-37', 'WH_STAFF', allWh);
    ctx.keeper = await makeUser('tk-37', 'STOREKEEPER', allWh);
    ctx.accountant = await makeUser('kt-37', 'WH_ACCOUNTANT', allWh);
    ctx.qc = await makeUser('qc-37', 'STOCKTAKE_BOARD', allWh);
    ctx.prodMaker = await makeUser('sx1-37', 'PRODUCTION', allWh);
    ctx.prodApp = await makeUser('sx2-37', 'PRODUCTION', allWh);
    ctx.bod = await makeUser('gd-37', 'BOD', allWh);
  }, 30000);

  afterAll(closeDb);

  it('1. Định nghĩa 5 trạng thái tồn thống nhất (thực tế, cách ly/QC, đã giữ, khả dụng, đang vận chuyển) & nhận nhiều đợt từ 1 đơn mua', async () => {
    // Tạo & duyệt 1 đơn mua 180 kg hạt nhựa PP
    const po = (
      await ctx.buyer.agent.post('/api/purchase-orders').send({
        docDate: DAY, supplierId: ctx.supplier.id, note: 'Đặt mua 180 kg nhận 2 đợt',
        lines: [{ itemId: ctx.resin.id, unitId: ctx.kg, qty: 180, unitPrice: 28000 }],
      }).expect(201)
    ).body.data;
    const poSub = (await ctx.buyer.agent.post(`/api/purchase-orders/${po.id}/submit`).send({ version: po.version }).expect(200)).body.data;
    const poL1 = (await ctx.keeper.agent.post(`/api/purchase-orders/${po.id}/approve`).send({ version: poSub.version }).expect(200)).body.data;
    await ctx.bod.agent.post(`/api/purchase-orders/${po.id}/approve`).send({ version: poL1.version }).expect(200);

    // Đợt 1: nhận 80 kg lô LOT-PP-A → đơn chuyển trạng thái partial
    await postInvDoc(ctx.staff.agent, ctx.keeper.agent, ctx.accountant.agent, {
      docType: 'NK', docDate: DAY, reason: 'purchase', warehouseId: ctx.whNvl, partnerId: ctx.supplier.id,
      sourceType: 'DMH', sourceId: po.id, note: 'Nhận đợt 1 (80/180 kg)',
      lines: [{ itemId: ctx.resin.id, unitId: ctx.kg, qty: 80, binId: ctx.binNvl, unitCost: 28000, sourceLineId: po.lines[0].id,
        newLot: { lotNo: 'LOT-PP-A', expDate: '2028-12-31' } }],
    });
    const poAfter1 = (await ctx.buyer.agent.get(`/api/purchase-orders/${po.id}`).expect(200)).body.data;
    expect(poAfter1.receiptStatus).toBe('partial');

    // Đợt 2: nhận 100 kg lô LOT-PP-B → đơn chuyển trạng thái received
    const nk2 = await postInvDoc(ctx.staff.agent, ctx.keeper.agent, ctx.accountant.agent, {
      docType: 'NK', docDate: DAY, reason: 'purchase', warehouseId: ctx.whNvl, partnerId: ctx.supplier.id,
      sourceType: 'DMH', sourceId: po.id, note: 'Nhận đợt 2 đủ 100/180 kg',
      lines: [{ itemId: ctx.resin.id, unitId: ctx.kg, qty: 100, binId: ctx.binNvl, unitCost: 28000, sourceLineId: po.lines[0].id,
        newLot: { lotNo: 'LOT-PP-B', expDate: '2028-12-31' } }],
    });
    ctx.nk2Id = nk2.id;
    const poAfter2 = (await ctx.buyer.agent.get(`/api/purchase-orders/${po.id}`).expect(200)).body.data;
    expect(poAfter2.receiptStatus).toBe('received');

    // QC Đạt cho LOT-PP-A (lưu rõ tiêu chí + link COA), giữ LOT-PP-B ở trạng thái chờ QC (quarantine)
    const lotA = db.prepare("SELECT id FROM lots WHERE lot_no = 'LOT-PP-A'").pluck().get();
    const lotB = db.prepare("SELECT id FROM lots WHERE lot_no = 'LOT-PP-B'").pluck().get();
    ctx.lotA = lotA;
    ctx.lotB = lotB;
    await ctx.qc.agent.post(`/api/incoming-quality/${lotA}/result`).send({
      status: 'passed',
      criteria: 'Độ ẩm ≤ 0.1%, ngoại quan bao nguyên vẹn',
      resultNote: 'Đạt chuẩn sản xuất',
      evidenceRef: 'https://docs.example.local/coa/COA-PP-A-2026.pdf',
    }).expect(200);

    // Tạo & duyệt 1 đơn bán 30 kg, rồi giữ hàng chủ động 30 kg từ LOT-PP-A
    const so = (
      await ctx.seller.agent.post('/api/sales-orders').send({
        docDate: DAY, customerId: ctx.customer.id, note: 'Đơn bán thử giữ hàng & giao thiếu',
        lines: [{ itemId: ctx.resin.id, unitId: ctx.kg, qty: 30, unitPrice: 35000 }],
      }).expect(201)
    ).body.data;
    const soSub = (await ctx.seller.agent.post(`/api/sales-orders/${so.id}/submit`).send({ version: so.version }).expect(200)).body.data;
    const soL1 = (await ctx.keeper.agent.post(`/api/sales-orders/${so.id}/approve`).send({ version: soSub.version }).expect(200)).body.data;
    await ctx.bod.agent.post(`/api/sales-orders/${so.id}/approve`).send({ version: soL1.version }).expect(200);
    ctx.so = so;

    const balA = db.prepare('SELECT id FROM stock_balances WHERE bin_id = ? AND item_id = ? AND lot_id = ?').pluck().get(ctx.binNvl, ctx.resin.id, lotA);
    const futureDate = '2027-06-30';
    await ctx.keeper.agent.post('/api/stock-reservations').send({
      warehouseId: ctx.whNvl, balanceId: balA, sourceType: 'DBH', sourceNo: so.docNo, expiresOn: futureDate, qty: 30,
    }).expect(201);

    // Xuất chuyển kho 2 bước 20 kg từ LOT-PP-A sang KHO2 (chưa nhận → nằm ở hàng đang vận chuyển)
    await postInvDoc(ctx.staff.agent, ctx.keeper.agent, ctx.accountant.agent, {
      docType: 'CK', docDate: DAY, reason: 'transfer', warehouseId: ctx.whNvl, destWarehouseId: ctx.whBranch,
      note: 'Chuyển 20 kg sang kho phụ',
      lines: [{ itemId: ctx.resin.id, unitId: ctx.kg, qty: 20, binId: ctx.binNvl, lotId: lotA }],
    });

    // Kiểm tra đúng 5 chỉ số tồn thống nhất qua GET /api/stock/available
    const stockState = (await ctx.keeper.agent.get(`/api/stock/available?itemId=${ctx.resin.id}&warehouseId=${ctx.whNvl}`).expect(200)).body.data;
    expect(stockState.summary).toEqual({
      physicalQty: 160,    // 60 kg LOT-PP-A + 100 kg LOT-PP-B tại NVL37
      unavailableQty: 100, // 100 kg LOT-PP-B đang chờ QC (quarantine)
      reservedQty: 30,     // 30 kg giữ chủ động cho DBH
      availableQty: 30,    // 160 - 100 - 30 = 30 kg khả dụng
      inTransitQty: 20,    // 20 kg đang vận chuyển sang KHO2
    });
  }, 30000);

  it('2. Biến thể hàng hỏng khóa lô, giao hàng xe trễ/khách nhận thiếu + trả lại/xuất bù & chứng từ điều chỉnh', async () => {
    // 2a. Báo hàng hỏng trên LOT-PP-B (đang ở NVL37/A-01) → chặn QC kết luận cho tới khi xử lý phiếu hư hỏng
    const dmg = (
      await ctx.staff.agent.post('/api/ops/damage-reports').send({
        warehouseId: ctx.whNvl, binId: ctx.binNvl, itemId: ctx.resin.id, lotId: ctx.lotB,
        damagedQty: 5, severity: 'major', defectType: 'Rách bao khi hạ pallet', quarantineLot: true,
      }).expect(201)
    ).body.data;
    const qcBlocked = await ctx.qc.agent.post(`/api/incoming-quality/${ctx.lotB}/result`).send({
      status: 'passed', criteria: 'Kiểm tra ngoại quan', resultNote: 'Thử mở khi đang giữ hàng hỏng', evidenceRef: 'QC-B',
    }).expect(422);
    expect(qcBlocked.body.error.code).toBe('LOT_DAMAGE_HELD');

    await ctx.keeper.agent.post(`/api/ops/damage-reports/${dmg.id}/resolve`).send({
      resolutionNote: 'Đã thay bao mới, xác nhận nguyên liệu sạch',
    }).expect(200);
    await ctx.qc.agent.post(`/api/incoming-quality/${ctx.lotB}/result`).send({
      status: 'passed', criteria: 'Độ ẩm ≤ 0.1%, bao thay mới đạt chuẩn', resultNote: 'Đạt yêu cầu', evidenceRef: 'COA-PP-B-2026',
    }).expect(200);

    // 2b. Xuất bán 30 kg cho đơn bán (dùng đúng phần đã giữ), tạo chuyến giao hàng (xe rời kho, khách chỉ nhận 22 kg → thiếu 8 kg)
    const xkSales = await postInvDoc(ctx.staff.agent, ctx.keeper.agent, ctx.accountant.agent, {
      docType: 'XK', docDate: DAY, reason: 'sales', warehouseId: ctx.whNvl, partnerId: ctx.customer.id,
      sourceType: 'DBH', sourceId: ctx.so.id, note: 'Xuất bán 30 kg theo đơn',
      lines: [{ itemId: ctx.resin.id, unitId: ctx.kg, qty: 30, binId: ctx.binNvl, lotId: ctx.lotA, sourceLineId: ctx.so.lines[0].id }],
    });
    const trip = (
      await ctx.staff.agent.post('/api/ops/delivery-trips').send({
        warehouseId: ctx.whNvl, plannedDate: DAY, driverName: 'Nguyễn Văn Tài', vehicleNo: '29C-55678',
        inventoryDocIds: [xkSales.id], note: 'Giao đợt 1 – báo xe trễ 2 giờ do kẹt đường',
      }).expect(201)
    ).body.data;
    await ctx.keeper.agent.post(`/api/ops/delivery-trips/${trip.id}/status`).send({ status: 'in_transit' }).expect(200);
    // Ghi nhận sự cố xe trễ trước khi giao được
    await ctx.keeper.agent.post(`/api/ops/delivery-trips/${trip.id}/status`).send({
      status: 'issue',
      issueNote: 'Xe trễ 2 giờ do kẹt đường tại cửa ngõ',
      issueResolution: 'Đã báo khách lùi giờ nhận sang 16h00',
    }).expect(200);
    const deliveredTrip = (
      await ctx.keeper.agent.post(`/api/ops/delivery-trips/${trip.id}/status`).send({
        status: 'delivered',
        receipt: {
          receivedBy: 'Nguyễn Văn Nam',
          reference: 'BBGN-37-01',
          lines: [{ lineId: xkSales.lines[0].id, receivedQty: 22 }],
        },
      }).expect(200)
    ).body.data;
    const tripDocId = deliveredTrip.docs[0].id;

    // Lập phiếu nhập trả lại (5 kg) + phiếu xuất bù (3 kg) từ đúng dòng thiếu, chặn vượt 8 kg
    const retDraft = (
      await ctx.staff.agent.post(`/api/ops/delivery-trips/${trip.id}/shortage-resolutions`).send({
        tripDocId, lineId: xkSales.lines[0].id, actionType: 'sales_return',
        binId: ctx.binNvl, docDate: DAY, qty: 5, note: 'Khách hoàn 5 kg bao móp',
      }).expect(201)
    ).body.data;
    expect(retDraft.followUpDocType).toBe('NK');
    const reshipDraft = (
      await ctx.staff.agent.post(`/api/ops/delivery-trips/${trip.id}/shortage-resolutions`).send({
        tripDocId, lineId: xkSales.lines[0].id, actionType: 'reship_issue',
        binId: ctx.binNvl, docDate: DAY, qty: 3, note: 'Xuất bù 3 kg cho khách',
      }).expect(201)
    ).body.data;
    expect(reshipDraft.followUpDocType).toBe('XK');
    await ctx.staff.agent.post(`/api/ops/delivery-trips/${trip.id}/shortage-resolutions`).send({
      tripDocId, lineId: xkSales.lines[0].id, actionType: 'reship_issue',
      binId: ctx.binNvl, docDate: DAY, qty: 1, note: 'Thử vượt phần thiếu 8 kg',
    }).expect(422);

    // 2c. Chứng từ điều chỉnh liên kết trực tiếp phiếu gốc đã ghi sổ (adjustedDocumentId)
    const adjDoc = await postInvDoc(ctx.staff.agent, ctx.keeper.agent, ctx.accountant.agent, {
      docType: 'NK', docDate: DAY, reason: 'other', warehouseId: ctx.whNvl,
      adjustedDocumentId: ctx.nk2Id,
      note: 'Điều chỉnh bổ sung 2 kg chênh cân phiếu nhập gốc',
      lines: [{ itemId: ctx.resin.id, unitId: ctx.kg, qty: 2, binId: ctx.binNvl, lotId: ctx.lotB, unitCost: 28000 }],
    });
    expect(adjDoc.adjustedDocumentId).toBe(ctx.nk2Id);
  }, 30000);

  it('3. Sản xuất nhựa: trộn nhiều lô NVL + dùng nhựa nghiền + thay NVL + nhập TP nhiều đợt (dở dang) & truy xuất ngược', async () => {
    // Chuẩn bị tồn nhựa nghiền tái chế ở kho phế liệu (tồn đầu kỳ DK) và phụ gia thay thế ở kho NVL
    await admin.put('/api/approval-configs').send({
      modes: [{ docType: 'OPENING_BALANCE', mode: 'both' }],
      items: [
        { docType: 'OPENING_BALANCE', level: 1, roleId: db.prepare("SELECT id FROM roles WHERE code = 'STOREKEEPER'").pluck().get() },
        { docType: 'OPENING_BALANCE', level: 2, roleId: db.prepare("SELECT id FROM roles WHERE code = 'WH_ACCOUNTANT'").pluck().get() },
      ],
    }).expect(200);
    await grantRole('WH_STAFF', [['OPENING_BALANCE', 'view'], ['OPENING_BALANCE', 'create']]);
    await grantRole('STOREKEEPER', [['OPENING_BALANCE', 'view'], ['OPENING_BALANCE', 'approve']]);
    await grantRole('WH_ACCOUNTANT', [['OPENING_BALANCE', 'view'], ['OPENING_BALANCE', 'approve']]);

    await postInvDoc(ctx.staff.agent, ctx.keeper.agent, ctx.accountant.agent, {
      docType: 'DK', docDate: DAY, reason: 'opening', warehouseId: ctx.whScrap, note: 'Tồn đầu kỳ nhựa nghiền tái chế',
      lines: [{ itemId: ctx.regrind.id, unitId: ctx.kg, qty: 15, binId: ctx.binScrap, unitCost: 14000,
        newLot: { lotNo: 'LOT-NGHIEN-01', expDate: '2029-01-01' } }],
    });
    const lotRegrind = db.prepare("SELECT id FROM lots WHERE lot_no = 'LOT-NGHIEN-01'").pluck().get();
    await postInvDoc(ctx.staff.agent, ctx.keeper.agent, ctx.accountant.agent, {
      docType: 'NK', docDate: DAY, reason: 'other', warehouseId: ctx.whNvl, note: 'Nhập phụ gia thay thế',
      lines: [{ itemId: ctx.altAdditive.id, unitId: ctx.kg, qty: 10, binId: ctx.binNvl, unitCost: 45000 }],
    });

    // Lập & duyệt lệnh sản xuất 100 hộp nhựa 5L
    const lsx = (
      await ctx.prodMaker.agent.post('/api/production-orders').send({
        docDate: DAY, itemId: ctx.box.id, plannedQty: 100,
        materialWarehouseId: ctx.whNvl, finishedWarehouseId: ctx.whTp,
        note: 'LSX trộn 2 lô PP + nhựa nghiền + phụ gia thay thế',
      }).expect(201)
    ).body.data;
    const lsxSub = (await ctx.prodMaker.agent.post(`/api/production-orders/${lsx.id}/submit`).send({ version: lsx.version }).expect(200)).body.data;
    const lsxL1 = (await ctx.prodApp.agent.post(`/api/production-orders/${lsx.id}/approve`).send({ version: lsxSub.version }).expect(200)).body.data;
    await ctx.bod.agent.post(`/api/production-orders/${lsx.id}/approve`).send({ version: lsxL1.version }).expect(200);

    // Xuất trộn 2 lô hạt nhựa PP (LOT-PP-A 25 kg + LOT-PP-B 15 kg) + phụ gia thay thế ngoài BOM (2 kg)
    await postInvDoc(ctx.staff.agent, ctx.keeper.agent, ctx.accountant.agent, {
      docType: 'XK', docDate: DAY, reason: 'production_material', warehouseId: ctx.whNvl,
      sourceType: 'LSX', sourceId: lsx.id, note: 'Cấp trộn 2 lô PP và phụ gia thay thế',
      lines: [
        { itemId: ctx.resin.id, unitId: ctx.kg, qty: 25, binId: ctx.binNvl, lotId: ctx.lotA },
        { itemId: ctx.resin.id, unitId: ctx.kg, qty: 15, binId: ctx.binNvl, lotId: ctx.lotB },
        { itemId: ctx.altAdditive.id, unitId: ctx.kg, qty: 2, binId: ctx.binNvl, overBomReason: 'Bổ sung phụ gia ổn định nhiệt thay thế theo phiếu kỹ thuật xưởng ép' },
      ],
    });
    // Xuất nhựa nghiền tái chế từ kho phế liệu cho cùng lệnh SX
    await postInvDoc(ctx.staff.agent, ctx.keeper.agent, ctx.accountant.agent, {
      docType: 'XK', docDate: DAY, reason: 'production_material', warehouseId: ctx.whScrap,
      sourceType: 'LSX', sourceId: lsx.id, note: 'Cấp 5 kg nhựa nghiền tái chế',
      lines: [{ itemId: ctx.regrind.id, unitId: ctx.kg, qty: 5, binId: ctx.binScrap, lotId: lotRegrind }],
    });

    // Nhập thành phẩm đợt 1 (60/100 hộp — sản xuất dở dang, lệnh vẫn đang mở approved)
    await postInvDoc(ctx.staff.agent, ctx.keeper.agent, ctx.accountant.agent, {
      docType: 'NK', docDate: DAY, reason: 'production_finished', warehouseId: ctx.whTp,
      sourceType: 'LSX', sourceId: lsx.id, note: 'Nhập TP đợt 1 (60/100 hộp – đang sản xuất dở dang)',
      lines: [{ itemId: ctx.box.id, unitId: ctx.cai, qty: 60, binId: ctx.binTp,
        newLot: { lotNo: 'TP-37-DOT1', expDate: '2029-12-31' } }],
    });
    const lsxMid = (await ctx.prodMaker.agent.get(`/api/production-orders/${lsx.id}`).expect(200)).body.data;
    expect(lsxMid.status).toBe('approved'); // vẫn đang mở cho sản xuất dở dang

    // Truy xuất từ cả 3 lô nguồn (LOT-PP-A, LOT-PP-B, LOT-NGHIEN-01) đều phải truy ra lô TP-37-DOT1
    for (const [code, lotNo] of [
      ['PP-37', 'LOT-PP-A'],
      ['PP-37', 'LOT-PP-B'],
      ['NGHIEN-37', 'LOT-NGHIEN-01'],
    ]) {
      const recall = (
        await ctx.accountant.agent
          .get(`/api/lot-recall-impact?itemCode=${encodeURIComponent(code)}&lotNo=${encodeURIComponent(lotNo)}`)
          .expect(200)
      ).body.data;
      expect(recall.lots.some((l) => l.lotNo === 'TP-37-DOT1')).toBe(true);
    }

    // Nhập TP đợt 2 (40/100 hộp) rồi đóng lệnh & kiểm tra báo cáo định mức – thực tế
    await postInvDoc(ctx.staff.agent, ctx.keeper.agent, ctx.accountant.agent, {
      docType: 'NK', docDate: DAY, reason: 'production_finished', warehouseId: ctx.whTp,
      sourceType: 'LSX', sourceId: lsx.id, note: 'Nhập TP đợt 2 hoàn thành đủ 100/100 hộp',
      lines: [{ itemId: ctx.box.id, unitId: ctx.cai, qty: 40, binId: ctx.binTp,
        newLot: { lotNo: 'TP-37-DOT2', expDate: '2029-12-31' } }],
    });
    await ctx.prodMaker.agent.post(`/api/production-orders/${lsx.id}/close`).send({ version: lsxMid.version }).expect(200);
    const variance = (await ctx.prodMaker.agent.get(`/api/production-orders/${lsx.id}/variance`).expect(200)).body.data;
    expect(variance.summary.completionPct).toBe(100);
  }, 30000);

  it('4. Diễn tập phục hồi gói sao lưu đầy đủ xác minh tệp đính kèm, số dư, sổ kho, hash chain và checkpoint độc lập', async () => {
    const prevCpDir = process.env.LEDGER_CHECKPOINT_DIR;
    const tmpCpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-gd37-cp-'));
    process.env.LEDGER_CHECKPOINT_DIR = tmpCpDir;
    let storedAttachment = null;
    try {
      const doc = await postInvDoc(ctx.staff.agent, ctx.keeper.agent, ctx.accountant.agent, {
        docType: 'NK',
        docDate: DAY,
        reason: 'other',
        warehouseId: ctx.whNvl,
        note: 'Chứng từ diễn tập phục hồi toàn vẹn sổ kho',
        lines: [{ itemId: ctx.resin.id, unitId: ctx.kg, qty: 12, unitCost: 24000, binId: ctx.binNvl,
          newLot: { lotNo: 'LOT-BACKUP-37', expDate: '2029-12-31' } }],
      });

      const pdfBuffer = Buffer.from('%PDF-1.4\nBien ban dien tap phuc hoi GD37\n%%EOF');
      await admin
        .post(`/api/inventory-documents/${doc.id}/attachments`)
        .attach('file', pdfBuffer, { filename: 'bien-ban-phuc-hoi.pdf', contentType: 'application/pdf' })
        .expect(201);

      const storedFile = db
        .prepare('SELECT stored_file FROM document_attachments WHERE document_id = ?')
        .pluck()
        .get(doc.id);
      storedAttachment = path.join(documentsUploadDir(), storedFile);

      const cpRes = await admin
        .post('/api/audit-logs/ledger-checkpoints')
        .send({ checkpointType: 'shift_end', label: 'Mốc trước diễn tập phục hồi', reason: 'Diễn tập phục hồi bản triển khai' })
        .expect(201);
      const cp = cpRes.body.data.checkpoint ?? cpRes.body.data;

      const created = (await admin.post('/api/complete-backups').expect(201)).body.data;
      expect(created.fileCount).toBeGreaterThanOrEqual(1);

      const rehearsed = (await admin.post(`/api/complete-backups/${created.name}/rehearse`).expect(200)).body.data;
      expect(rehearsed.fileCount).toBe(created.fileCount);
      expect(rehearsed.tables.stock_balances).toBeGreaterThan(0);
      expect(rehearsed.tables.stock_ledger).toBeGreaterThan(0);
      expect(rehearsed.tables.stock_ledger_events).toBeGreaterThan(0);
      expect(rehearsed.hashChain.valid).toBe(true);
      expect(rehearsed.hashChain.headHash).toBe(cp.headHash);
      expect(rehearsed.hashChain.merkleRoot).toBe(cp.merkleRoot);
      expect(rehearsed.checkpoints.verifiedCount).toBeGreaterThanOrEqual(1);
      expect(rehearsed.checkpoints.latestVerifiedId).toBe(cp.checkpointId);
    } finally {
      if (prevCpDir === undefined) delete process.env.LEDGER_CHECKPOINT_DIR;
      else process.env.LEDGER_CHECKPOINT_DIR = prevCpDir;
      fs.rmSync(tmpCpDir, { recursive: true, force: true });
      if (storedAttachment) fs.rmSync(storedAttachment, { force: true });
    }
  }, 30000);
});
