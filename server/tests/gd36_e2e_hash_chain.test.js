import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { closeDb, openDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { runSeed } from '../src/db/seed.js';
import { computeEventRowHash, GENESIS_HASH } from '../src/core/ledgerHashChain.js';

const PASSWORD = 'ExampleTestPassword1';
const DAY = '2026-11-15';
const DAY_NEXT_MONTH = '2026-12-05';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lB0AAAAASUVORK5CYII=',
  'base64',
);

let db;
let app;
let admin;
let tempCheckpointDir;
let prevCheckpointEnv;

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
    await admin.post('/api/users').send({
      username,
      fullName: username,
      password: PASSWORD,
      roleCodes: [roleCode],
    }).expect(201)
  ).body.data;
  await admin.put(`/api/users/${user.id}/warehouses`).send({ warehouseIds }).expect(200);
  return { id: user.id, agent: await login(username) };
}

async function submitAndApproveInvDoc(creator, approver1, approver2, payload) {
  const created = (await creator.post('/api/inventory-documents').send(payload).expect(201)).body.data;
  const submitted = (
    await creator.post(`/api/inventory-documents/${created.id}/submit`).send({ version: created.version }).expect(200)
  ).body.data;
  const l1 = (
    await approver1.post(`/api/inventory-documents/${created.id}/approve`).send({ version: submitted.version }).expect(200)
  ).body.data;
  const l2 = (
    await approver2.post(`/api/inventory-documents/${created.id}/approve`).send({ version: l1.version }).expect(200)
  ).body.data;
  expect(l2.status).toBe('posted');
  return l2;
}

/** Mô phỏng kẻ tấn công có quyền ghi trực tiếp SQLite tự tính lại toàn chuỗi + bảng neo từ 1 mốc seq trở đi. */
function attackerRewriteChainFrom(startSeq = 1) {
  const events = db.prepare('SELECT * FROM stock_ledger_events ORDER BY id ASC').all();
  const upd = db.prepare('UPDATE stock_ledger_events SET chain_seq = ?, prev_hash = ?, row_hash = ? WHERE id = ?');
  let prevHash = GENESIS_HASH;
  let seq = 0;
  for (const ev of events) {
    seq += 1;
    if (seq < startSeq) {
      prevHash = ev.row_hash;
      continue;
    }
    const rowHash = computeEventRowHash(ev, seq, prevHash);
    upd.run(seq, prevHash, rowHash, ev.id);
    prevHash = rowHash;
  }
  db.prepare(
    `UPDATE stock_ledger_chain_head SET head_seq = ?, head_hash = ?, row_count = ?, updated_at = datetime('now') WHERE id = 1`,
  ).run(seq, prevHash, events.length);
}

describe('GĐ36 – Sổ kho bất biến (dòng đảo, điều chỉnh giá), Checkpoint độc lập & Kiểm thử giả mạo', () => {
  const ctx = {};

  beforeAll(async () => {
    prevCheckpointEnv = process.env.LEDGER_CHECKPOINT_DIR;
    tempCheckpointDir = fs.mkdtempSync(path.join(os.tmpdir(), 'warehouse-cp-'));
    process.env.LEDGER_CHECKPOINT_DIR = tempCheckpointDir;

    db = openDb(':memory:');
    runMigrations(db);
    runSeed(db, { adminPassword: PASSWORD });
    app = createApp();
    admin = await login('admin');

    ctx.whNvl = (await admin.post('/api/warehouses').send({ code: 'NVL', name: 'Kho NVL thí điểm', type: 'raw' }).expect(201)).body.data.id;
    ctx.whTp = (await admin.post('/api/warehouses').send({ code: 'TP', name: 'Kho thành phẩm', type: 'finished' }).expect(201)).body.data.id;
    ctx.zoneRec = (await admin.post('/api/zones').send({ warehouseId: ctx.whNvl, code: 'NHAN', name: 'Khu nhận hàng', type: 'receiving' }).expect(201)).body.data.id;
    ctx.zoneStore = (await admin.post('/api/zones').send({ warehouseId: ctx.whNvl, code: 'A', name: 'Khu lưu trữ A', type: 'storage' }).expect(201)).body.data.id;
    ctx.binRec = (await admin.post('/api/bins').send({ zoneId: ctx.zoneRec, code: 'REC-01', allowMixedItems: true }).expect(201)).body.data.id;
    ctx.binStore = (await admin.post('/api/bins').send({ zoneId: ctx.zoneStore, code: 'A-01', allowMixedItems: true }).expect(201)).body.data.id;

    ctx.kg = (await admin.post('/api/units').send({ code: 'KG', name: 'Kilogram' }).expect(201)).body.data.id;
    ctx.cai = (await admin.post('/api/units').send({ code: 'CAI', name: 'Cái' }).expect(201)).body.data.id;
    ctx.resin = (
      await admin.post('/api/items').send({
        code: 'PP-T3034',
        name: 'Hạt nhựa PP nguyên sinh',
        itemType: 'raw',
        baseUnitId: ctx.kg,
        lotTracked: true,
        incomingQuality: true,
        plannedCost: 28000,
      }).expect(201)
    ).body.data;
    ctx.box = (
      await admin.post('/api/items').send({
        code: 'HOP-5L',
        name: 'Hộp nhựa 5L',
        itemType: 'finished',
        baseUnitId: ctx.cai,
        lotTracked: true,
        plannedCost: 15000,
      }).expect(201)
    ).body.data;
    await admin.post('/api/boms').send({
      itemId: ctx.box.id,
      bomType: 'production',
      baseQty: 100,
      lines: [{ itemId: ctx.resin.id, unitId: ctx.kg, qty: 40 }],
    }).expect(201);
    ctx.supplier = (
      await admin.post('/api/partners').send({ code: 'NCC-NHUA', name: 'Công ty Hạt Nhựa Việt', isSupplier: true }).expect(201)
    ).body.data;

    const roleStorekeeper = await grantRole('STOREKEEPER', [
      ['INV_RECEIPT', 'view'], ['INV_RECEIPT', 'approve'],
      ['INV_ISSUE', 'view'], ['INV_ISSUE', 'approve'],
      ['INV_TRANSFER', 'view'], ['INV_TRANSFER', 'approve'],
      ['PURCHASE_ORDER', 'view'], ['PURCHASE_ORDER', 'approve'],
      ['STOCKTAKE', 'view'], ['STOCKTAKE', 'create'], ['STOCKTAKE', 'update'],
    ]);
    await grantRole('WH_ACCOUNTANT', [
      ['INV_RECEIPT', 'view'], ['INV_RECEIPT', 'approve'], ['INV_RECEIPT', 'unpost'],
      ['INV_ISSUE', 'view'], ['INV_ISSUE', 'approve'], ['INV_ISSUE', 'unpost'],
      ['INV_TRANSFER', 'view'], ['INV_TRANSFER', 'approve'],
      ['STOCKTAKE', 'view'], ['STOCKTAKE', 'approve'],
      ['COSTING', 'view'], ['COSTING', 'run'],
      ['PERIOD_LOCK', 'view'], ['PERIOD_LOCK', 'run'],
      ['SYS_AUDIT', 'view'],
    ]);
    await grantRole('WH_STAFF', [
      ['INV_RECEIPT', 'view'], ['INV_RECEIPT', 'create'], ['INV_RECEIPT', 'update'],
      ['INV_ISSUE', 'view'], ['INV_ISSUE', 'create'], ['INV_ISSUE', 'update'],
      ['INV_TRANSFER', 'view'], ['INV_TRANSFER', 'create'], ['INV_TRANSFER', 'update'],
      ['STOCKTAKE', 'view'], ['STOCKTAKE', 'update'],
    ]);
    await grantRole('PURCHASER', [
      ['PURCHASE_ORDER', 'view'], ['PURCHASE_ORDER', 'create'], ['PURCHASE_ORDER', 'update'],
    ]);
    const roleProd = await grantRole('PRODUCTION', [
      ['PRODUCTION_ORDER', 'view'], ['PRODUCTION_ORDER', 'create'], ['PRODUCTION_ORDER', 'update'], ['PRODUCTION_ORDER', 'approve'],
    ]);
    await grantRole('STOCKTAKE_BOARD', [
      ['LOT_QUALITY', 'view'], ['LOT_QUALITY', 'approve'],
      ['STOCKTAKE', 'view'], ['STOCKTAKE', 'approve'],
    ]);
    const roleBod = await grantRole('BOD', [
      ['PURCHASE_ORDER', 'view'], ['PURCHASE_ORDER', 'approve'],
      ['PRODUCTION_ORDER', 'view'], ['PRODUCTION_ORDER', 'approve'],
      ['STOCKTAKE', 'view'], ['STOCKTAKE', 'approve'],
      ['COSTING', 'view'],
    ]);

    await admin.put('/api/approval-configs').send({
      modes: [
        { docType: 'PURCHASE_ORDER', mode: 'both' },
        { docType: 'PRODUCTION_ORDER', mode: 'both' },
      ],
      items: [
        { docType: 'PURCHASE_ORDER', level: 1, roleId: roleStorekeeper },
        { docType: 'PURCHASE_ORDER', level: 2, roleId: roleBod },
        { docType: 'PRODUCTION_ORDER', level: 1, roleId: roleProd },
        { docType: 'PRODUCTION_ORDER', level: 2, roleId: roleBod },
      ],
    }).expect(200);

    const allWh = [ctx.whNvl, ctx.whTp];
    ctx.buyer = await makeUser('mua-e2e', 'PURCHASER', allWh);
    ctx.staff = await makeUser('nv-kho-e2e', 'WH_STAFF', allWh);
    ctx.staff2 = await makeUser('nv-dem2-e2e', 'WH_STAFF', allWh);
    ctx.keeper = await makeUser('thu-kho-e2e', 'STOREKEEPER', allWh);
    ctx.accountant = await makeUser('ke-toan-e2e', 'WH_ACCOUNTANT', allWh);
    ctx.qc = await makeUser('qc-e2e', 'STOCKTAKE_BOARD', allWh);
    ctx.board = await makeUser('hoi-dong-e2e', 'STOCKTAKE_BOARD', allWh);
    ctx.prodMaker = await makeUser('sx-lap-e2e', 'PRODUCTION', allWh);
    ctx.prodApprover = await makeUser('sx-duyet-e2e', 'PRODUCTION', allWh);
    ctx.bod = await makeUser('giam-doc-e2e', 'BOD', allWh);
  }, 30000);

  afterAll(() => {
    closeDb();
    if (prevCheckpointEnv === undefined) delete process.env.LEDGER_CHECKPOINT_DIR;
    else process.env.LEDGER_CHECKPOINT_DIR = prevCheckpointEnv;
    if (tempCheckpointDir && fs.existsSync(tempCheckpointDir)) {
      fs.rmSync(tempCheckpointDir, { recursive: true, force: true });
    }
  });

  it('1. Luồng đầu cuối: nhận lô → QC → cất vị trí → cấp sản xuất → kiểm kê 2 vòng & điều chỉnh được duyệt', async () => {
    const po = (
      await ctx.buyer.agent.post('/api/purchase-orders').send({
        docDate: DAY,
        supplierId: ctx.supplier.id,
        note: 'Mua 100 kg hạt nhựa PP phục vụ ca kiểm thử',
        lines: [{ itemId: ctx.resin.id, unitId: ctx.kg, qty: 100, unitPrice: 28000 }],
      }).expect(201)
    ).body.data;
    const poSub = (await ctx.buyer.agent.post(`/api/purchase-orders/${po.id}/submit`).send({ version: po.version }).expect(200)).body.data;
    const poL1 = (await ctx.keeper.agent.post(`/api/purchase-orders/${po.id}/approve`).send({ version: poSub.version }).expect(200)).body.data;
    const poL2 = (await ctx.bod.agent.post(`/api/purchase-orders/${po.id}/approve`).send({ version: poL1.version }).expect(200)).body.data;
    expect(poL2.status).toBe('approved');

    const nk = await submitAndApproveInvDoc(ctx.staff.agent, ctx.keeper.agent, ctx.accountant.agent, {
      docType: 'NK',
      docDate: DAY,
      reason: 'purchase',
      warehouseId: ctx.whNvl,
      partnerId: ctx.supplier.id,
      sourceType: 'DMH',
      sourceId: po.id,
      note: 'Nhận lô LOT-E2E-01 vào ô nhận REC-01',
      lines: [
        {
          itemId: ctx.resin.id,
          unitId: ctx.kg,
          qty: 100,
          binId: ctx.binRec,
          unitCost: 28000,
          sourceLineId: po.lines[0].id,
          newLot: { lotNo: 'LOT-E2E-01', mfgDate: '2026-10-01', expDate: '2028-10-01' },
        },
      ],
    });
    const pendingQc = (await ctx.qc.agent.get('/api/incoming-quality?status=pending&q=PP-T3034').expect(200)).body.data;
    expect(pendingQc).toHaveLength(1);
    expect(pendingQc[0]).toMatchObject({ lotNo: 'LOT-E2E-01', lotStatus: 'quarantine', documentId: nk.id });
    ctx.lotId = pendingQc[0].lotId;

    await ctx.qc.agent.post(`/api/incoming-quality/${ctx.lotId}/result`).send({
      status: 'passed',
      criteria: 'Độ ẩm và ngoại quan bao đạt chuẩn',
      resultNote: 'Đạt yêu cầu nhập kho NVL',
      evidenceRef: 'QC-E2E-01',
    }).expect(200);

    await submitAndApproveInvDoc(ctx.staff.agent, ctx.keeper.agent, ctx.accountant.agent, {
      docType: 'CK',
      docDate: DAY,
      reason: 'relocate',
      warehouseId: ctx.whNvl,
      destWarehouseId: ctx.whNvl,
      note: 'Cất lô LOT-E2E-01 từ ô nhận REC-01 vào ô lưu trữ A-01',
      lines: [{ itemId: ctx.resin.id, unitId: ctx.kg, qty: 100, binId: ctx.binRec, destBinId: ctx.binStore, lotId: ctx.lotId }],
    });

    const lsx = (
      await ctx.prodMaker.agent.post('/api/production-orders').send({
        docDate: DAY,
        itemId: ctx.box.id,
        plannedQty: 100,
        materialWarehouseId: ctx.whNvl,
        finishedWarehouseId: ctx.whTp,
        note: 'LSX 100 hộp nhựa 5L',
      }).expect(201)
    ).body.data;
    const lsxSub = (await ctx.prodMaker.agent.post(`/api/production-orders/${lsx.id}/submit`).send({ version: lsx.version }).expect(200)).body.data;
    const lsxL1 = (await ctx.prodApprover.agent.post(`/api/production-orders/${lsx.id}/approve`).send({ version: lsxSub.version }).expect(200)).body.data;
    const lsxL2 = (await ctx.bod.agent.post(`/api/production-orders/${lsx.id}/approve`).send({ version: lsxL1.version }).expect(200)).body.data;
    expect(lsxL2.status).toBe('approved');

    await submitAndApproveInvDoc(ctx.staff.agent, ctx.keeper.agent, ctx.accountant.agent, {
      docType: 'XK',
      docDate: DAY,
      reason: 'production_material',
      warehouseId: ctx.whNvl,
      sourceType: 'LSX',
      sourceId: lsx.id,
      note: 'Cấp 40 kg hạt nhựa cho lệnh sản xuất',
      lines: [{ itemId: ctx.resin.id, unitId: ctx.kg, qty: 40, binId: ctx.binStore, lotId: ctx.lotId }],
    });

    const st = (
      await ctx.keeper.agent.post('/api/stocktakes').send({
        docDate: DAY,
        warehouseId: ctx.whNvl,
        scopeType: 'zone',
        scopeId: ctx.zoneStore,
        note: 'Kiểm kê 2 vòng khu A sau cấp sản xuất',
        twoRounds: true,
      }).expect(201)
    ).body.data;
    const stUrl = `/api/stocktakes/${st.id}`;
    await ctx.keeper.agent.post(`${stUrl}/snapshot`).send({ version: st.version }).expect(200);
    const countedValues = [{ binId: ctx.binStore, itemId: ctx.resin.id, lotId: ctx.lotId, qty: 58 }];
    for (const [round, username, counter] of [
      [1, 'nv-kho-e2e', ctx.staff.agent],
      [2, 'nv-dem2-e2e', ctx.staff2.agent],
    ]) {
      await ctx.board.agent.post(`${stUrl}/rounds/assign`).send({ round, username, teamNames: `Nhóm ${round}`, workplace: 'Kho NVL' }).expect(200);
      await counter.post(`${stUrl}/rounds`).field('record', JSON.stringify({ round, values: countedValues, kind: 'count' }))
        .attach('file', PNG, { filename: `vong-${round}.png`, contentType: 'image/png' }).expect(201);
      await ctx.board.agent.post(`${stUrl}/rounds`).field('record', JSON.stringify({ round, values: countedValues, kind: 'verify' })).expect(201);
    }
    const compRows = (await ctx.board.agent.get(`${stUrl}/rounds`).expect(200)).body.data.comparison;
    const searchUrl = `${stUrl}/rounds/search/${compRows[0].id}`;
    await ctx.board.agent.post(`${searchUrl}/assign`).send({ username: 'nv-kho-e2e', instructions: 'Kiểm tra bao rách' }).expect(200);
    await ctx.staff.agent.post(`${searchUrl}/report`).send({ searchedArea: 'Khu A / A-01', result: 'Hao hụt rách bao 2 kg', qty: 58 }).expect(200);
    await ctx.board.agent.post(`${searchUrl}/confirm`).send({ qty: 58, reason: 'Chốt thực tế 58 kg, thiếu 2 kg' }).expect(200);
    const minCreated = (
      await ctx.board.agent.post(`${stUrl}/minutes`).send({ explanation: 'Thiếu 2 kg do rách bao', pairs: [] }).expect(201)
    ).body.data.current;
    await ctx.accountant.agent.post(`${stUrl}/minutes/check`).send({ minutesId: minCreated.id, note: 'Đã đối chiếu sổ' }).expect(200);
    const minApproved = (
      await ctx.bod.agent.post(`${stUrl}/minutes/approve`).send({ minutesId: minCreated.id, note: 'Duyệt điều chỉnh thiếu 2 kg' }).expect(200)
    ).body.data;
    expect(minApproved.current.status).toBe('posted');

    const bal = db
      .prepare('SELECT qty_milli FROM stock_balances WHERE warehouse_id = ? AND bin_id = ? AND item_id = ? AND lot_id = ?')
      .pluck()
      .get(ctx.whNvl, ctx.binStore, ctx.resin.id, ctx.lotId);
    expect(bal).toBe(58000);
  }, 30000);

  it('2. Bỏ ghi sổ hợp lệ tạo dòng đảo & Tính giá lại hợp lệ tạo sự kiện điều chỉnh giá (không xóa/sửa đè, giữ hash cũ/mới)', async () => {
    const eventsBeforeUnpost = db.prepare('SELECT * FROM stock_ledger_events ORDER BY chain_seq ASC').all();
    expect(eventsBeforeUnpost).toHaveLength(5);

    // 2a. Ghi sổ 1 phiếu NK khác (20 kg @ 32.000) rồi bỏ ghi sổ có lý do → phải sinh UNPOST_REVERSAL chứ không xóa dòng POST gốc
    const extraNk = await submitAndApproveInvDoc(ctx.staff.agent, ctx.keeper.agent, ctx.accountant.agent, {
      docType: 'NK',
      docDate: DAY,
      reason: 'other',
      warehouseId: ctx.whNvl,
      note: 'Nhập bổ sung thử bỏ ghi sổ tạo dòng đảo',
      lines: [{ itemId: ctx.resin.id, unitId: ctx.kg, qty: 20, binId: ctx.binStore, lotId: ctx.lotId, unitCost: 32000 }],
    });
    const postEventOfExtra = db
      .prepare("SELECT * FROM stock_ledger_events WHERE document_id = ? AND event_type = 'POST'")
      .get(extraNk.id);
    expect(postEventOfExtra).toBeTruthy();

    await ctx.accountant.agent
      .post(`/api/inventory-documents/${extraNk.id}/unpost`)
      .send({ version: extraNk.version, comment: 'Nhập nhầm số lượng cần lập lại phiếu' })
      .expect(200);

    // Dòng POST cũ vẫn nguyên vẹn 100%, không bị xóa hay thay đổi hash
    const postEventStillIntact = db.prepare('SELECT * FROM stock_ledger_events WHERE id = ?').get(postEventOfExtra.id);
    expect(postEventStillIntact.row_hash).toBe(postEventOfExtra.row_hash);

    // Có dòng đảo UNPOST_REVERSAL liên kết chứng từ gốc + người thao tác + lý do + before/after
    const reversal = db
      .prepare("SELECT * FROM stock_ledger_events WHERE document_id = ? AND event_type = 'UNPOST_REVERSAL'")
      .get(extraNk.id);
    expect(reversal).toBeTruthy();
    expect(reversal.ref_ledger_id).toBe(postEventOfExtra.ledger_id);
    expect(reversal.actor_user_id).toBe(ctx.accountant.id);
    expect(reversal.reason).toContain('Nhập nhầm số lượng');
    expect(reversal.qty_out_milli).toBe(20000);
    expect(reversal.value_in_delta).toBe(-640000);
    expect(reversal.prev_hash).toBe(postEventOfExtra.row_hash);

    // Có audit log LEDGER_CHAIN_APPEND ghi rõ hash chain cũ/mới
    const unpostAudit = db
      .prepare("SELECT * FROM audit_logs WHERE action = 'LEDGER_CHAIN_APPEND' AND entity_id = ? ORDER BY id DESC LIMIT 1")
      .get(extraNk.id);
    expect(unpostAudit).toBeTruthy();
    const unpostBefore = JSON.parse(unpostAudit.before_json);
    const unpostAfter = JSON.parse(unpostAudit.after_json);
    expect(unpostBefore.headHash).toBe(postEventOfExtra.row_hash);
    expect(unpostAfter.headHash).toBe(reversal.row_hash);
    expect(unpostAfter.reason).toContain('Nhập nhầm số lượng');

    // Xác minh toàn vẹn sau bỏ ghi sổ hợp lệ → valid: true
    const verifyAfterUnpost = (await ctx.accountant.agent.get('/api/audit-logs/stock-ledger-integrity').expect(200)).body.data;
    expect(verifyAfterUnpost.issues).toEqual([]);
    expect(verifyAfterUnpost.valid).toBe(true);

    // 2b. Nhập thêm 20 kg @ 40.000 đ/kg (làm đơn giá bình quân tháng 11 đổi từ 28.000 → 30.000 đ/kg) rồi chạy Tính giá cuối kỳ
    await submitAndApproveInvDoc(ctx.staff.agent, ctx.keeper.agent, ctx.accountant.agent, {
      docType: 'NK',
      docDate: DAY,
      reason: 'other',
      warehouseId: ctx.whNvl,
      note: 'Nhập thêm lô giá 40.000 để kích hoạt điều chỉnh giá bình quân cuối kỳ',
      lines: [{ itemId: ctx.resin.id, unitId: ctx.kg, qty: 20, binId: ctx.binStore, lotId: ctx.lotId, unitCost: 40000 }],
    });
    const hashBeforeCosting = db.prepare('SELECT head_hash FROM stock_ledger_chain_head WHERE id = 1').pluck().get();

    await ctx.accountant.agent
      .post('/api/costing-runs')
      .send({ fromDate: '2026-11-01', toDate: '2026-11-30', scope: 'all' })
      .expect(201);

    // Sự kiện COST_ADJUST được nối thêm, các dòng POST cũ không bị sửa đè
    const costEvents = db.prepare("SELECT * FROM stock_ledger_events WHERE event_type = 'COST_ADJUST' ORDER BY chain_seq ASC").all();
    expect(costEvents.length).toBeGreaterThan(0);
    expect(costEvents[0].actor_user_id).toBe(ctx.accountant.id);
    expect(costEvents[0].prev_hash).toBe(hashBeforeCosting);
    expect(JSON.parse(costEvents[0].before_json).unitCost).not.toBe(JSON.parse(costEvents[0].after_json).unitCost);

    const verifyAfterCosting = (await ctx.accountant.agent.get('/api/audit-logs/stock-ledger-integrity').expect(200)).body.data;
    expect(verifyAfterCosting.valid).toBe(true);
  }, 30000);

  it('3. Checkpoint độc lập ngoài SQLite (cuối ca & khóa kỳ) và 7 ca thử giả mạo có ghi dấu thao tác thật', async () => {
    // 3a. Xuất checkpoint cuối ca qua API thật (lưu tệp JSON chỉ đọc ngoài SQLite)
    const shiftCp = (
      await ctx.accountant.agent
        .post('/api/audit-logs/ledger-checkpoints')
        .send({ checkpointType: 'shift_end', reason: 'Chốt cuối ca ngày 15/11/2026 kho NVL' })
        .expect(201)
    ).body.data;
    const shiftFile = path.join(tempCheckpointDir, `${shiftCp.checkpointId}.json`);
    expect(fs.existsSync(shiftFile)).toBe(true);
    expect(shiftCp.merkleRoot).toHaveLength(64);

    // 3b. Khóa sổ kỳ 11/2026 → tự động xuất checkpoint loại period_lock ngoài SQLite
    const periods = (await ctx.accountant.agent.get('/api/periods?year=2026').expect(200)).body.data;
    const novPeriod = periods.find((p) => p.month === 11);
    const lockedRes = (await ctx.accountant.agent.post(`/api/periods/${novPeriod.id}/lock`).expect(200)).body.data;
    expect(lockedRes.checkpoint).toBeTruthy();
    expect(lockedRes.checkpoint.checkpointType).toBe('period_lock');
    const periodCp = lockedRes.checkpoint;

    const listedCps = (await ctx.accountant.agent.get('/api/audit-logs/ledger-checkpoints').expect(200)).body.data;
    expect(listedCps.map((c) => c.checkpointId)).toEqual(expect.arrayContaining([shiftCp.checkpointId, periodCp.checkpointId]));

    // Đối chiếu checkpoint khi dữ liệu nguyên vẹn → valid: true
    const cpVerifyOk = (
      await ctx.accountant.agent
        .post('/api/audit-logs/ledger-checkpoints/verify')
        .send({ checkpointId: periodCp.checkpointId })
        .expect(200)
    ).body.data;
    expect(cpVerifyOk.valid).toBe(true);
    expect(cpVerifyOk.newEventsSinceCheckpoint).toBe(0);

    // Lưu snapshot bảng stock_ledger_events, stock_ledger & head để khôi phục giữa các ca giả mạo
    const snapEvents = db.prepare('SELECT * FROM stock_ledger_events ORDER BY id ASC').all();
    const snapLedger = db.prepare('SELECT * FROM stock_ledger ORDER BY id ASC').all();
    const snapHead = db.prepare('SELECT * FROM stock_ledger_chain_head WHERE id = 1').get();
    const restoreAll = () => {
      db.transaction(() => {
        db.prepare('DELETE FROM stock_ledger_events').run();
        const insEv = db.prepare(
          `INSERT INTO stock_ledger_events
            (id, chain_seq, event_type, ledger_id, ref_ledger_id, document_id, line_id,
             posting_date, period_ym, warehouse_id, bin_id, item_id, lot_id,
             qty_in_milli, qty_out_milli, unit_cost, value_in, value_out,
             value_in_delta, value_out_delta, cost_source,
             actor_user_id, occurred_at, reason, before_json, after_json, prev_hash, row_hash)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        for (const e of snapEvents) {
          insEv.run(
            e.id, e.chain_seq, e.event_type, e.ledger_id, e.ref_ledger_id, e.document_id, e.line_id,
            e.posting_date, e.period_ym, e.warehouse_id, e.bin_id, e.item_id, e.lot_id,
            e.qty_in_milli, e.qty_out_milli, e.unit_cost, e.value_in, e.value_out,
            e.value_in_delta, e.value_out_delta, e.cost_source,
            e.actor_user_id, e.occurred_at, e.reason, e.before_json, e.after_json, e.prev_hash, e.row_hash,
          );
        }
        db.prepare('DELETE FROM stock_ledger').run();
        const insLed = db.prepare(
          `INSERT INTO stock_ledger
            (id, posting_date, period_ym, document_id, line_id, warehouse_id, bin_id, item_id, lot_id,
             qty_in_milli, qty_out_milli, unit_cost, value_in, value_out, cost_source, created_at,
             chain_seq, prev_hash, row_hash)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        for (const l of snapLedger) {
          insLed.run(
            l.id, l.posting_date, l.period_ym, l.document_id, l.line_id, l.warehouse_id, l.bin_id,
            l.item_id, l.lot_id, l.qty_in_milli, l.qty_out_milli, l.unit_cost, l.value_in, l.value_out,
            l.cost_source, l.created_at, l.chain_seq, l.prev_hash, l.row_hash,
          );
        }
        db.prepare(
          'UPDATE stock_ledger_chain_head SET head_seq = ?, head_hash = ?, row_count = ?, updated_at = ? WHERE id = 1',
        ).run(snapHead.head_seq, snapHead.head_hash, snapHead.row_count, snapHead.updated_at);
      })();
    };

    const verifyApi = async () => (await ctx.accountant.agent.get('/api/audit-logs/stock-ledger-integrity').expect(200)).body.data;
    const verifyCpApi = async (cpId) =>
      (await ctx.accountant.agent.post('/api/audit-logs/ledger-checkpoints/verify').send({ checkpointId: cpId }).expect(200)).body.data;

    // Ca 1: Sửa nội dung 1 dòng sự kiện (UPDATE) → PHÁT HIỆN
    const ev4 = snapEvents.find((e) => e.chain_seq === 4);
    db.prepare('UPDATE stock_ledger_events SET qty_out_milli = 39000 WHERE id = ?').run(ev4.id);
    const rModify = await verifyApi();
    expect(rModify.valid).toBe(false);
    expect(rModify.issues.some((i) => i.type === 'ROW_HASH_MISMATCH' && i.eventId === ev4.id)).toBe(true);
    restoreAll();

    // Ca 2: Xóa dòng ở giữa chuỗi (DELETE seq=2) → PHÁT HIỆN
    const ev2 = snapEvents.find((e) => e.chain_seq === 2);
    db.prepare('DELETE FROM stock_ledger_events WHERE id = ?').run(ev2.id);
    const rDelMid = await verifyApi();
    expect(rDelMid.valid).toBe(false);
    expect(rDelMid.issues.some((i) => i.type === 'SEQUENCE_MISMATCH')).toBe(true);
    expect(rDelMid.issues.some((i) => i.type === 'PREV_HASH_MISMATCH')).toBe(true);
    expect(rDelMid.issues.some((i) => i.type === 'HEAD_MISMATCH')).toBe(true);
    restoreAll();

    // Ca 3: Xóa dòng cuối chuỗi (DELETE last seq) → PHÁT HIỆN nhờ bảng neo head
    const evLast = snapEvents[snapEvents.length - 1];
    db.prepare('DELETE FROM stock_ledger_events WHERE id = ?').run(evLast.id);
    const rDelTail = await verifyApi();
    expect(rDelTail.valid).toBe(false);
    expect(rDelTail.issues.some((i) => i.type === 'HEAD_MISMATCH')).toBe(true);
    restoreAll();

    // Ca 4: Đổi thứ tự 2 dòng liền kề (hoán đổi seq=2 và seq=3) → PHÁT HIỆN
    const ev3 = snapEvents.find((e) => e.chain_seq === 3);
    db.transaction(() => {
      // Đổi tạm chain_seq để tránh đụng ràng buộc UNIQUE trong quá trình hoán đổi
      db.prepare('UPDATE stock_ledger_events SET chain_seq = -2 WHERE id = ?').run(ev2.id);
      db.prepare('UPDATE stock_ledger_events SET chain_seq = 2, prev_hash = ?, row_hash = ? WHERE id = ?').run(ev2.prev_hash, ev2.row_hash, ev3.id);
      db.prepare('UPDATE stock_ledger_events SET chain_seq = 3, prev_hash = ?, row_hash = ? WHERE id = ?').run(ev3.prev_hash, ev3.row_hash, ev2.id);
    })();
    const rReorder = await verifyApi();
    expect(rReorder.valid).toBe(false);
    expect(rReorder.issues.some((i) => i.type === 'SEQUENCE_MISMATCH' || i.type === 'ROW_HASH_MISMATCH')).toBe(true);
    restoreAll();

    // Ca 5: Sửa trực tiếp bảng stock_ledger (không đụng stock_ledger_events) → PHÁT HIỆN đối chiếu chéo
    const led1 = snapLedger[0];
    db.prepare('UPDATE stock_ledger SET qty_in_milli = 95000 WHERE id = ?').run(led1.id);
    const rDirectLedger = await verifyApi();
    expect(rDirectLedger.valid).toBe(false);
    expect(rDirectLedger.issues.some((i) => i.type === 'LEDGER_EVENT_BALANCE_MISMATCH')).toBe(true);
    restoreAll();

    // Ca 6: Sửa dữ liệu TRƯỚC mốc checkpoint VÀ viết lại toàn bộ chuỗi + head trong SQLite
    db.prepare('UPDATE stock_ledger_events SET qty_out_milli = 39000 WHERE id = ?').run(ev4.id);
    db.prepare('UPDATE stock_ledger SET qty_out_milli = 39000 WHERE id = ?').run(ev4.ledger_id);
    attackerRewriteChainFrom(1);
    // 6a. Kiểm tra nội bộ không đối chiếu checkpoint ngoài → KHÔNG PHÁT HIỆN (giới hạn 1 file SQLite)
    const rRewriteNoCp = await verifyApi();
    expect(rRewriteNoCp.valid).toBe(true);
    // 6b. Đối chiếu với Checkpoint độc lập ngoài SQLite → PHÁT HIỆN NGAY
    const rRewriteWithCp = await verifyCpApi(periodCp.checkpointId);
    expect(rRewriteWithCp.valid).toBe(false);
    expect(rRewriteWithCp.issues.some((i) => i.type === 'CHECKPOINT_HISTORY_TAMPERED')).toBe(true);
    expect(rRewriteWithCp.issues.some((i) => i.type === 'CHECKPOINT_MERKLE_MISMATCH')).toBe(true);
    restoreAll();

    // Ca 7: Phát sinh MỚI sau checkpoint (tháng 12), sau đó kẻ tấn công sửa dòng MỚI này
    await submitAndApproveInvDoc(ctx.staff.agent, ctx.keeper.agent, ctx.accountant.agent, {
      docType: 'NK',
      docDate: DAY_NEXT_MONTH,
      reason: 'other',
      warehouseId: ctx.whNvl,
      note: 'Phát sinh tháng 12 sau checkpoint khóa kỳ tháng 11',
      lines: [{ itemId: ctx.resin.id, unitId: ctx.kg, qty: 15, binId: ctx.binStore, lotId: ctx.lotId, unitCost: 30000 }],
    });
    const cpWithNewValid = await verifyCpApi(periodCp.checkpointId);
    expect(cpWithNewValid.valid).toBe(true);
    expect(cpWithNewValid.newEventsSinceCheckpoint).toBe(1);

    const decEvent = db.prepare('SELECT * FROM stock_ledger_events ORDER BY chain_seq DESC LIMIT 1').get();
    // 7a. Sửa dòng mới sau checkpoint mà KHÔNG tính lại chuỗi → PHÁT HIỆN ngay
    db.prepare('UPDATE stock_ledger_events SET qty_in_milli = 14000 WHERE id = ?').run(decEvent.id);
    const rAfterCpNoRewrite = await verifyCpApi(periodCp.checkpointId);
    expect(rAfterCpNoRewrite.valid).toBe(false);
    expect(rAfterCpNoRewrite.issues.some((i) => i.type === 'ROW_HASH_MISMATCH')).toBe(true);

    // 7b. Kẻ tấn công toàn quyền SQLite sửa dòng mới sau checkpoint VÀ tính lại chuỗi từ sau mốc checkpoint (trước khi có checkpoint mới)
    db.prepare('UPDATE stock_ledger SET qty_in_milli = 14000 WHERE id = ?').run(decEvent.ledger_id);
    attackerRewriteChainFrom(decEvent.chain_seq);
    // Checkpoint cũ tháng 11 KHÔNG PHÁT HIỆN được vì dữ liệu từ 1..periodCp.headSeq không đổi (giới hạn cửa sổ giữa 2 checkpoint)
    const rAfterCpRewrite = await verifyCpApi(periodCp.checkpointId);
    expect(rAfterCpRewrite.valid).toBe(true);

    // Kiểm tra toàn bộ thao tác kiểm thử đã được ghi lại trên hệ thống như thao tác thật trong audit_logs
    const auditCounts = Object.fromEntries(
      db
        .prepare(
          `SELECT action, COUNT(*) AS cnt FROM audit_logs
           WHERE action IN ('LEDGER_CHAIN_APPEND', 'LEDGER_CHECKPOINT_CREATE', 'LEDGER_INTEGRITY_VERIFY', 'LEDGER_CHECKPOINT_VERIFY')
           GROUP BY action`,
        )
        .all()
        .map((r) => [r.action, r.cnt]),
    );
    expect(auditCounts.LEDGER_CHAIN_APPEND).toBeGreaterThanOrEqual(2); // unpost + costing
    expect(auditCounts.LEDGER_CHECKPOINT_CREATE).toBeGreaterThanOrEqual(2); // shift_end + period_lock
    expect(auditCounts.LEDGER_INTEGRITY_VERIFY).toBeGreaterThanOrEqual(8);
    expect(auditCounts.LEDGER_CHECKPOINT_VERIFY).toBeGreaterThanOrEqual(5);
  }, 30000);
});
