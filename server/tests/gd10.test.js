import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import request from 'supertest';

process.env.DB_PATH = ':memory:';
process.env.JWT_SECRET = 'test-secret-gd10-qr-webcam-image-0123456789';
process.env.ADMIN_PASSWORD = 'AdminPassword123!';

import { openDb, closeDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { runSeed } from '../src/db/seed.js';
import { createApp } from '../src/app.js';
import { SERVER_ROOT } from '../src/config/index.js';

const binaryParser = (res, cb) => {
  res.setEncoding('binary');
  let data = '';
  res.on('data', (c) => {
    data += c;
  });
  res.on('end', () => cb(null, Buffer.from(data, 'binary')));
};

function snapshotDataDir() {
  const dir = path.join(SERVER_ROOT, 'data');
  if (!fs.existsSync(dir)) return [];
  const walk = (cur) =>
    fs.readdirSync(cur, { withFileTypes: true }).flatMap((e) => {
      const full = path.join(cur, e.name);
      if (e.isDirectory()) return walk(full);
      const st = fs.statSync(full);
      return [`${path.relative(dir, full)}:${st.size}:${st.mtimeMs}`];
    });
  return walk(dir).sort();
}

let app;
let db;
let dataBefore;
let admin;
let staff1;
const ids = {};

async function login(username, password) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ username, password });
  expect(res.status, `Đăng nhập ${username}`).toBe(200);
  return agent;
}

beforeAll(async () => {
  dataBefore = snapshotDataDir();
  db = openDb(':memory:');
  runMigrations(db);
  runSeed(db, { adminPassword: 'AdminPassword123!' });
  app = createApp();
  admin = await login('admin', 'AdminPassword123!');

  // Tạo 2 kho: K-NVL (staff1 có quyền) và K-TP (staff1 KHÔNG có quyền)
  ids.wh1 = (
    await admin.post('/api/warehouses').send({
      code: 'K-NVL',
      name: 'Kho NVL',
      type: 'raw',
      lengthCm: 1000,
      widthCm: 800,
    })
  ).body.data.id;
  ids.wh2 = (
    await admin.post('/api/warehouses').send({
      code: 'K-TP',
      name: 'Kho Thành phẩm',
      type: 'finished',
      lengthCm: 1000,
      widthCm: 800,
    })
  ).body.data.id;

  ids.z1 = (
    await admin.post('/api/zones').send({
      warehouseId: ids.wh1,
      code: 'A',
      name: 'Khu A',
      type: 'storage',
      xCm: 0,
      yCm: 0,
      lengthCm: 600,
      widthCm: 400,
    })
  ).body.data.id;
  ids.z2 = (
    await admin.post('/api/zones').send({
      warehouseId: ids.wh2,
      code: 'B',
      name: 'Khu B',
      type: 'storage',
      xCm: 0,
      yCm: 0,
      lengthCm: 600,
      widthCm: 400,
    })
  ).body.data.id;

  ids.rack1 = (
    await admin.post('/api/racks').send({
      zoneId: ids.z1,
      code: 'A-01',
      xCm: 50,
      yCm: 50,
      lengthCm: 240,
      depthCm: 100,
      heightCm: 300,
      levels: 2,
      baysPerLevel: 2,
    })
  ).body.data.id;
  ids.rack2 = (
    await admin.post('/api/racks').send({
      zoneId: ids.z2,
      code: 'B-01',
      xCm: 50,
      yCm: 50,
      lengthCm: 240,
      depthCm: 100,
      heightCm: 300,
      levels: 1,
      baysPerLevel: 1,
    })
  ).body.data.id;

  ids.bin1 = (
    await admin.post('/api/bins').send({
      zoneId: ids.z1,
      rackId: ids.rack1,
      levelNo: 1,
      bayNo: 1,
      code: 'A-01-01-01',
      widthCm: 120,
      depthCm: 100,
      heightCm: 120,
    })
  ).body.data.id;
  ids.bin1Other = (
    await admin.post('/api/bins').send({
      zoneId: ids.z1,
      rackId: ids.rack1,
      levelNo: 1,
      bayNo: 2,
      code: 'A-01-01-02',
      widthCm: 120,
      depthCm: 100,
      heightCm: 120,
    })
  ).body.data.id;
  ids.bin2 = (
    await admin.post('/api/bins').send({
      zoneId: ids.z2,
      rackId: ids.rack2,
      levelNo: 1,
      bayNo: 1,
      code: 'B-01-01-01',
      widthCm: 120,
      depthCm: 100,
      heightCm: 120,
    })
  ).body.data.id;

  ids.kg = (await admin.post('/api/units').send({ code: 'KG', name: 'Kilogam' })).body.data.id;
  ids.item = (
    await admin.post('/api/items').send({
      code: 'PP-25',
      name: 'Hạt nhựa PP bao 25kg',
      itemType: 'raw',
      baseUnitId: ids.kg,
      lotTracked: true,
      packType: 'bag',
      packQty: 25,
      packLengthCm: 60,
      packWidthCm: 40,
      packHeightCm: 30,
      packWeightKg: 25,
      packMaxStack: 4,
      packOrientation: 'flat',
      plannedCost: 30000,
    })
  ).body.data.id;

  // Gán POG cho bin1 (ở K-NVL, bin1Other không thuộc POG) và bin2 (ở K-TP)
  const pogRes = await admin.put(`/api/items/${ids.item}/bins`).send({
    bins: [
      { binId: ids.bin1, priority: 1, maxPacks: 10, minPacks: 2 },
      { binId: ids.bin2, priority: 2, maxPacks: 10, minPacks: 2 },
    ],
  });
  expect(pogRes.status).toBe(200);

  // Tạo 1 lô còn hạn & 1 lô hết hạn
  db.prepare("INSERT INTO lots (item_id, lot_no, mfg_date, exp_date, status) VALUES (?, 'LO-2026-01', '2026-01-01', '2028-12-31', 'available')").run(ids.item);
  db.prepare("INSERT INTO lots (item_id, lot_no, mfg_date, exp_date, status) VALUES (?, 'LO-CU-01', '2020-01-01', '2021-01-01', 'available')").run(ids.item);
  ids.lotGood = db.prepare("SELECT id FROM lots WHERE lot_no = 'LO-2026-01'").pluck().get();
  ids.lotExpired = db.prepare("SELECT id FROM lots WHERE lot_no = 'LO-CU-01'").pluck().get();

  // Tạo user staff1 (chỉ kho K-NVL, có INV_RECEIPT:view/create, KHÔNG có INV_ISSUE:view),
  // cùng keeper & accountant để duyệt ghi sổ 1 phiếu NK thật có tồn kho
  const roles = (await admin.get('/api/roles')).body.data;
  const staffRoleId = roles.find((r) => r.code === 'WH_STAFF').id;
  const keeperRoleId = roles.find((r) => r.code === 'STOREKEEPER').id;
  const accRoleId = roles.find((r) => r.code === 'WH_ACCOUNTANT').id;
  await admin.put(`/api/roles/${staffRoleId}/permissions`).send({
    permissions: [
      { functionCode: 'CAT_WAREHOUSE', action: 'view' },
      { functionCode: 'CAT_ITEM', action: 'view' },
      { functionCode: 'CAT_LOT', action: 'view' },
      { functionCode: 'INV_RECEIPT', action: 'view' },
      { functionCode: 'INV_RECEIPT', action: 'create' },
    ],
  });
  await admin.put(`/api/roles/${keeperRoleId}/permissions`).send({
    permissions: [
      { functionCode: 'INV_RECEIPT', action: 'view' },
      { functionCode: 'INV_RECEIPT', action: 'approve' },
    ],
  });
  await admin.put(`/api/roles/${accRoleId}/permissions`).send({
    permissions: [
      { functionCode: 'INV_RECEIPT', action: 'view' },
      { functionCode: 'INV_RECEIPT', action: 'approve' },
    ],
  });
  const u1 = await admin.post('/api/users').send({
    username: 'staff_qr1',
    fullName: 'Nhân viên kho 1',
    password: 'Password123!',
    roleCodes: ['WH_STAFF'],
  });
  expect(u1.status).toBe(201);
  await admin.put(`/api/users/${u1.body.data.id}/warehouses`).send({ warehouseIds: [ids.wh1] });
  staff1 = await login('staff_qr1', 'Password123!');

  const uKeeper = await admin.post('/api/users').send({
    username: 'keeper_qr1',
    fullName: 'Thủ kho 1',
    password: 'Password123!',
    roleCodes: ['STOREKEEPER'],
  });
  await admin.put(`/api/users/${uKeeper.body.data.id}/warehouses`).send({ warehouseIds: [ids.wh1, ids.wh2] });
  const keeper = await login('keeper_qr1', 'Password123!');

  const uAcc = await admin.post('/api/users').send({
    username: 'acc_qr1',
    fullName: 'Kế toán kho 1',
    password: 'Password123!',
    roleCodes: ['WH_ACCOUNTANT'],
  });
  await admin.put(`/api/users/${uAcc.body.data.id}/warehouses`).send({ warehouseIds: [ids.wh1, ids.wh2] });
  const accountant = await login('acc_qr1', 'Password123!');

  // Tạo & ghi sổ 1 phiếu NK ở K-NVL (50 kg) để có tồn thật, 1 phiếu NK ở K-TP và 1 phiếu XK ở K-NVL
  const nk1 = await staff1.post('/api/inventory-documents').send({
    docType: 'NK',
    docDate: '2026-10-15',
    postingDate: '2026-10-15',
    reason: 'other',
    note: 'Nhập mẫu kiểm thử GĐ10 kho 1',
    warehouseId: ids.wh1,
    lines: [{ itemId: ids.item, unitId: ids.kg, qty: 50, lotId: ids.lotGood, binId: ids.bin1, unitCost: 30000 }],
  });
  expect(nk1.status, JSON.stringify(nk1.body)).toBe(201);
  const sub1 = await staff1.post(`/api/inventory-documents/${nk1.body.data.id}/submit`).send({ version: nk1.body.data.version });
  const a1 = await keeper.post(`/api/inventory-documents/${nk1.body.data.id}/approve`).send({ version: sub1.body.data.version });
  const a2 = await accountant.post(`/api/inventory-documents/${nk1.body.data.id}/approve`).send({ version: a1.body.data.version });
  expect(a2.status, JSON.stringify(a2.body)).toBe(200);
  ids.nk1 = a2.body.data;

  const nk2 = await admin.post('/api/inventory-documents').send({
    docType: 'NK',
    docDate: '2026-10-15',
    postingDate: '2026-10-15',
    reason: 'other',
    note: 'Nhập mẫu kiểm thử GĐ10 kho 2',
    warehouseId: ids.wh2,
    lines: [{ itemId: ids.item, unitId: ids.kg, qty: 25, lotId: ids.lotGood, binId: ids.bin2, unitCost: 30000 }],
  });
  expect(nk2.status, JSON.stringify(nk2.body)).toBe(201);
  ids.nk2 = nk2.body.data;

  // Tạo 1 phiếu XK nháp ở K-NVL để test quyền chức năng INV_ISSUE:view
  const xk1 = await admin.post('/api/inventory-documents').send({
    docType: 'XK',
    docDate: '2026-10-16',
    postingDate: '2026-10-16',
    reason: 'other',
    note: 'Xuất mẫu kiểm thử GĐ10 kho 1',
    warehouseId: ids.wh1,
    lines: [{ itemId: ids.item, unitId: ids.kg, qty: 25, lotId: ids.lotGood, binId: ids.bin1, unitCost: 0 }],
  });
  expect(xk1.status, JSON.stringify(xk1.body)).toBe(201);
  ids.xk1 = xk1.body.data;
});

afterAll(() => {
  closeDb();
  expect(snapshotDataDir()).toEqual(dataBefore);
});

describe('GĐ10 – Quét mã QR qua Webcam laptop & tệp ảnh QR', () => {
  it('giải mã đầy đủ 5 loại mã QR (LOC, RCK, ITM, LOT, DOC) & mã trần, ghi đầy đủ nguồn webcam/image/usb/manual vào qr_scan_logs', async () => {
    const rLoc = await staff1.get(`/api/qr/resolve/${encodeURIComponent('LOC:K-NVL/A-01-01-01')}?source=webcam&contextType=putaway`);
    expect(rLoc.status, JSON.stringify(rLoc.body)).toBe(200);
    expect(rLoc.body.data).toMatchObject({
      type: 'bin',
      id: ids.bin1,
      normalizedCode: 'LOC:K-NVL/A-01-01-01',
      source: 'webcam',
      route: `/catalog/layout?warehouseId=${ids.wh1}&binId=${ids.bin1}&rackId=${ids.rack1}`,
    });

    const rRck = await staff1.get(`/api/qr/resolve/${encodeURIComponent('RCK:K-NVL/A-01')}?source=image`);
    expect(rRck.status).toBe(200);
    expect(rRck.body.data).toMatchObject({
      type: 'rack',
      id: ids.rack1,
      normalizedCode: 'RCK:K-NVL/A-01',
      source: 'image',
      route: `/catalog/layout?warehouseId=${ids.wh1}&rackId=${ids.rack1}`,
    });

    const rItm = await staff1.get(`/api/qr/resolve/${encodeURIComponent('ITM:PP-25')}?source=usb`);
    expect(rItm.status).toBe(200);
    expect(rItm.body.data).toMatchObject({ type: 'item', id: ids.item, normalizedCode: 'ITM:PP-25', source: 'usb' });

    // Mã trần không prefix (tự nhận diện mặt hàng)
    const rBare = await staff1.get(`/api/qr/resolve/PP-25?source=manual`);
    expect(rBare.status).toBe(200);
    expect(rBare.body.data).toMatchObject({ type: 'item', id: ids.item });

    // Lô hết hạn: vẫn giải mã được nhưng trả cảnh báo & ghi result_status = 'warning'
    const rLotExp = await staff1.get(`/api/qr/resolve/${encodeURIComponent('LOT:PP-25/LO-CU-01')}?source=image`);
    expect(rLotExp.status).toBe(200);
    expect(rLotExp.body.data.type).toBe('lot');
    expect(rLotExp.body.data.detail.isExpired).toBe(true);
    expect(rLotExp.body.data.warnings.length).toBeGreaterThan(0);

    // Chứng từ trong quyền kho & quyền chức năng
    const rDoc = await staff1.get(`/api/qr/resolve/${encodeURIComponent(`DOC:${ids.nk1.docNo}`)}?source=webcam`);
    expect(rDoc.status).toBe(200);
    expect(rDoc.body.data).toMatchObject({ type: 'document', id: ids.nk1.id, normalizedCode: `DOC:${ids.nk1.docNo}` });

    // Mã không tồn tại → 404 và ghi log lỗi
    const r404 = await staff1.get('/api/qr/resolve/ITM:KHONG-TON-TAI?source=image');
    expect(r404.status).toBe(404);

    // Kiểm tra qr_scan_logs đã ghi đủ các nguồn & trạng thái
    const logs = (await staff1.get('/api/qr/logs?pageSize=50')).body.data;
    expect(logs.some((l) => l.source === 'webcam' && l.resultStatus === 'confirmed')).toBe(true);
    expect(logs.some((l) => l.source === 'image' && l.resultStatus === 'warning')).toBe(true);
    expect(logs.some((l) => l.source === 'image' && l.resultStatus === 'error')).toBe(true);
    expect(logs.some((l) => l.source === 'usb' && l.rawCode === 'ITM:PP-25')).toBe(true);
  });

  it('kiểm tra chặt quyền chức năng & quyền kho (BR17): trả 403 khi quét hoặc tạo QR đối tượng ngoài quyền, không rò rỉ dữ liệu & log', async () => {
    // 1. Quét ô, kệ, phiếu thuộc kho K-TP (ngoài quyền staff1) → 403
    expect((await staff1.get(`/api/qr/resolve/${encodeURIComponent('LOC:K-TP/B-01-01-01')}?source=webcam`)).status).toBe(403);
    expect((await staff1.get(`/api/qr/resolve/${encodeURIComponent('RCK:K-TP/B-01')}?source=image`)).status).toBe(403);
    expect((await staff1.get(`/api/qr/resolve/${encodeURIComponent(`DOC:${ids.nk2.docNo}`)}?source=manual`)).status).toBe(403);

    // 2. Quét phiếu XK thuộc đúng kho K-NVL nhưng thiếu quyền INV_ISSUE:view → 403
    expect((await staff1.get(`/api/qr/resolve/${encodeURIComponent(`DOC:${ids.xk1.docNo}`)}?source=webcam`)).status).toBe(403);

    // 3. Tạo ảnh PNG / PDF cho ô hoặc phiếu ngoài quyền → 403
    expect((await staff1.post('/api/qr/generate-png').send({ type: 'bin', id: ids.bin2 })).status).toBe(403);
    expect((await staff1.post('/api/qr/generate-sheet').send({ items: [{ type: 'bin', id: ids.bin1 }, { type: 'bin', id: ids.bin2 }] })).status).toBe(403);
    expect((await staff1.post('/api/qr/generate-png').send({ type: 'document', id: ids.xk1.id, docKind: 'XK' })).status).toBe(403);

    // 4. Danh sách đối tượng tạo QR lọc đúng phạm vi kho (không lộ B-01-01-01 của K-TP)
    const binTargets = (await staff1.get('/api/qr/targets?type=bin')).body.data;
    expect(binTargets.some((b) => b.qrText === 'LOC:K-NVL/A-01-01-01')).toBe(true);
    expect(binTargets.some((b) => b.qrText === 'LOC:K-TP/B-01-01-01')).toBe(false);

    // 5. Log của admin không bị rò sang staff1
    await admin.get(`/api/qr/resolve/${encodeURIComponent('LOC:K-TP/B-01-01-01')}?source=webcam`);
    const staffLogs = (await staff1.get('/api/qr/logs?pageSize=100')).body.data;
    expect(staffLogs.every((l) => l.username === 'staff_qr1')).toBe(true);
    const adminLogs = (await admin.get('/api/qr/logs?pageSize=100')).body.data;
    expect(adminLogs.some((l) => l.username === 'admin')).toBe(true);
    expect(adminLogs.some((l) => l.username === 'staff_qr1')).toBe(true);
  });

  it('sinh ảnh PNG QR mẫu và tờ PDF khổ lớn (6×6 cm) hợp lệ để kiểm thử trên máy tính, ghi nhật ký QR_GENERATE', async () => {
    const pngRes = await staff1
      .post('/api/qr/generate-png')
      .send({ type: 'bin', id: ids.bin1, errorCorrectionLevel: 'Q' })
      .buffer(true)
      .parse(binaryParser);
    expect(pngRes.status).toBe(200);
    expect(pngRes.headers['content-type']).toContain('image/png');
    expect(decodeURIComponent(pngRes.headers['x-qr-text'])).toBe('LOC:K-NVL/A-01-01-01');
    // Chữ ký chuẩn file PNG: 89 50 4E 47
    expect(pngRes.body.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(true);
    expect(pngRes.body.length).toBeGreaterThan(300);

    const pdfRes = await staff1
      .post('/api/qr/generate-sheet')
      .send({
        items: [
          { type: 'bin', id: ids.bin1 },
          { type: 'item', id: ids.item },
          { type: 'lot', id: ids.lotGood },
          { type: 'document', id: ids.nk1.id, docKind: 'NK' },
        ],
      })
      .buffer(true)
      .parse(binaryParser);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    expect(pdfRes.body.subarray(0, 4).toString()).toBe('%PDF');

    const auditCount = db.prepare("SELECT COUNT(*) FROM audit_logs WHERE action = 'QR_GENERATE'").pluck().get();
    expect(auditCount).toBeGreaterThanOrEqual(2);

    // Nhóm 2: Phiếu in 01-VT đã ghi sổ xuất PDF hợp lệ có nhúng ảnh QR DOC:<số phiếu>
    const v01 = await admin
      .get(`/api/documents/${ids.nk1.id}/print?form=01-VT`)
      .buffer(true)
      .parse(binaryParser);
    expect(v01.status).toBe(200);
    expect(v01.body.subarray(0, 4).toString()).toBe('%PDF');
    // PDF có nhúng đối tượng ảnh XObject (/Subtype /Image) của mã QR DOC:
    expect(v01.body.toString('latin1')).toContain('/Subtype /Image');
  });

  it('quét QR không nới lỏng quy tắc kho: quét ô không thuộc POG vẫn bị chặn BR-PG2_NOT_IN_POG khi lưu phiếu', async () => {
    // Quét QR ô A-01-01-02 thành công (ô hợp lệ trong kho K-NVL)
    const scanned = await staff1.get(`/api/qr/resolve/${encodeURIComponent('LOC:K-NVL/A-01-01-02')}?source=image&contextType=putaway`);
    expect(scanned.status).toBe(200);
    expect(scanned.body.data.detail.binId).toBe(ids.bin1Other);

    // Nhưng khi dùng ô đó nhập PP-25 (chỉ có POG tại A-01-01-01) vẫn bị chặn cứng BR-PG2
    const badDoc = await staff1.post('/api/inventory-documents').send({
      docType: 'NK',
      docDate: '2026-10-17',
      postingDate: '2026-10-17',
      reason: 'other',
      note: 'Thử nhập vào ô ngoài POG sau khi quét QR',
      warehouseId: ids.wh1,
      lines: [{ itemId: ids.item, unitId: ids.kg, qty: 25, lotId: ids.lotGood, binId: ids.bin1Other, unitCost: 30000 }],
    });
    expect(badDoc.status).toBe(422);
    expect(badDoc.body.error.code).toBe('BR-PG2_NOT_IN_POG');
  });

  it('nâng cấp migration 015_ → 016_ giữ nguyên toàn bộ qr_scan_logs cũ và bổ sung cột source hợp lệ', () => {
    const oldDb = new Database(':memory:');
    oldDb.pragma('foreign_keys = ON');
    oldDb.exec(`
      CREATE TABLE schema_migrations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
    `);
    const migDir = path.join(SERVER_ROOT, 'src', 'db', 'migrations');
    const files = fs
      .readdirSync(migDir)
      .filter((f) => f.endsWith('.sql') && f <= '015_gd6d_factory_excel_imports.sql')
      .sort();
    for (const f of files) {
      const sql = fs.readFileSync(path.join(migDir, f), 'utf8');
      const fkOff = /--\s*PRAGMA\s+foreign_keys\s*=\s*OFF/i.test(sql);
      if (fkOff) oldDb.pragma('foreign_keys = OFF');
      oldDb.exec(sql);
      if (fkOff) oldDb.pragma('foreign_keys = ON');
      oldDb.prepare('INSERT INTO schema_migrations (name) VALUES (?)').run(f);
    }

    oldDb.prepare("INSERT INTO users (username, full_name, password_hash) VALUES ('u_old_qr', 'Old QR User', 'x')").run();
    const uid = oldDb.prepare("SELECT id FROM users WHERE username = 'u_old_qr'").pluck().get();
    oldDb
      .prepare("INSERT INTO qr_scan_logs (context_type, raw_code, result_status, scanned_by) VALUES ('lookup', 'ITM:OLD-1', 'confirmed', ?)")
      .run(uid);

    const applied = runMigrations(oldDb);
    expect(applied).toContain('016_gd10_qr_webcam_image.sql');
    expect(oldDb.pragma('foreign_key_check')).toEqual([]);
    expect(oldDb.pragma('integrity_check', { simple: true })).toBe('ok');

    const row = oldDb.prepare("SELECT raw_code, source FROM qr_scan_logs WHERE raw_code = 'ITM:OLD-1'").get();
    expect(row).toEqual({ raw_code: 'ITM:OLD-1', source: 'manual' });
    oldDb.close();
  });
});
