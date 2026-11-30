import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { openDb, closeDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { runSeed } from '../src/db/seed.js';
import { createApp } from '../src/app.js';
import { nextDocNumber } from '../src/core/numbering.js';
import { assertPeriodOpen, getPeriodByDate } from '../src/core/periods.js';
import { backupDir } from '../src/core/backup.js';
import { documentsUploadDir } from '../src/modules/inventory/attachments.js';
import { itemImageDir } from '../src/core/itemImagePath.js';

let app;
let db;
let admin;

async function loginAs(username, password) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ username, password });
  expect(res.status).toBe(200);
  return agent;
}

beforeAll(async () => {
  db = openDb(':memory:');
  runMigrations(db);
  runSeed(db, { adminPassword: 'admin-pass' });
  app = createApp();
  admin = await loginAs('admin', 'admin-pass');
});

afterAll(() => {
  closeDb();
  fs.rmSync(backupDir(), { recursive: true, force: true });
});

const roleId = (code) => db.prepare('SELECT id FROM roles WHERE code = ?').pluck().get(code);

describe('điều kiện hoàn thành GĐ1: người dùng không có quyền bị chặn đúng chỗ', () => {
  it('admin tạo người dùng không có vai trò', async () => {
    const res = await admin.post('/api/users').send({ username: 'khongquyen', fullName: 'Không Quyền', password: 'p1' });
    expect(res.status).toBe(201);
    expect(res.body.data.roles).toEqual([]);
  });

  it('người đó đăng nhập được nhưng không có quyền nào và bị chặn 403', async () => {
    const u = await loginAs('khongquyen', 'p1');
    const me = await u.get('/api/auth/me');
    expect(me.body.data.permissions).toEqual([]);
    expect(me.body.data.isAdmin).toBe(false);

    for (const url of ['/api/users', '/api/roles', '/api/approval-configs', '/api/audit-logs', '/api/backups', '/api/company-info', '/api/periods']) {
      const res = await u.get(url);
      expect(res.status, url).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    }
  });

  it('cấp quyền Xem người dùng cho vai trò Thủ kho rồi gán vai trò: được xem nhưng vẫn không được thêm', async () => {
    const r = await admin
      .put(`/api/roles/${roleId('STOREKEEPER')}/permissions`)
      .send({ permissions: [{ functionCode: 'SYS_USER', action: 'view' }] });
    expect(r.status).toBe(200);

    const list = await admin.get('/api/users?q=khongquyen');
    const id = list.body.data[0].id;
    const upd = await admin.put(`/api/users/${id}`).send({ fullName: 'Không Quyền', roleCodes: ['STOREKEEPER'], status: 'active' });
    expect(upd.status).toBe(200);

    const u = await loginAs('khongquyen', 'p1');
    expect((await u.get('/api/users')).status).toBe(200);
    const create = await u.post('/api/users').send({ username: 'x', fullName: 'X', password: 'x' });
    expect(create.status).toBe(403);
  });

  it('khóa tài khoản thì phiên đang mở bị chặn ngay', async () => {
    const u = await loginAs('khongquyen', 'p1');
    const id = (await admin.get('/api/users?q=khongquyen')).body.data[0].id;
    await admin.put(`/api/users/${id}`).send({ fullName: 'Không Quyền', roleCodes: [], status: 'locked' });
    expect((await u.get('/api/auth/me')).status).toBe(401);
    const relogin = await request(app).post('/api/auth/login').send({ username: 'khongquyen', password: 'p1' });
    expect(relogin.body.error.code).toBe('ACCOUNT_LOCKED');
  });
});

describe('người dùng', () => {
  it('trùng tên đăng nhập trả 409', async () => {
    const res = await admin.post('/api/users').send({ username: 'ADMIN', fullName: 'Trùng', password: 'x' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('USERNAME_TAKEN');
  });

  it('tên đăng nhập có ký tự điều khiển bị từ chối theo trường', async () => {
    const res = await admin.post('/api/users').send({ username: 'thủ\nkho', fullName: 'A', password: 'x' });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].field).toBe('username');
  });

  it('lưu tên đăng nhập không dấu, giữ họ tên và mật khẩu, chặn trùng sau chuẩn hóa', async () => {
    const created = await admin.post('/api/users').send({
      username: 'nhanvien-rename', fullName: 'Nhân viên thử đổi tên', password: 'Password123',
      roleCodes: ['WH_STAFF'],
    }).expect(201);
    const id = created.body.data.id;
    const input = { fullName: 'Nguyễn Văn An', roleCodes: ['WH_STAFF'], status: 'active' };
    const renamed = await admin.put(`/api/users/${id}`).send({ ...input, username: '  Nguye\u0302\u0303n  Va\u0306n An ' }).expect(200);
    expect(renamed.body.data).toMatchObject({ id, username: 'Nguyen Van An', fullName: input.fullName });
    await request.agent(app).post('/api/auth/login').send({ username: 'Nguyen Van An', password: 'Password123' }).expect(200);
    const login = await request.agent(app).post('/api/auth/login').send({ username: 'NGUYỄN  VĂN an', password: 'Password123' }).expect(200);
    expect(login.body.data.username).toBe('Nguyen Van An');
    await request.agent(app).post('/api/auth/login').send({ username: 'nhanvien-rename', password: 'Password123' }).expect(401);
    await admin.post('/api/users').send({ username: 'nguyễn văn AN', fullName: 'Tên trùng', password: 'Password123' }).expect(409);
    const second = await admin.post('/api/users').send({ username: 'linh', fullName: 'Linh', password: 'Password123' }).expect(201);
    await admin.put(`/api/users/${second.body.data.id}`).send({ ...input, username: 'NGUYỄN VĂN AN' }).expect(409);
    await admin.put(`/api/users/${id}`).send(input).expect(200);
    expect((await admin.get(`/api/users/${id}`)).body.data.username).toBe('Nguyen Van An');
    const found = await admin.get('/api/users').query({ q: 'NGUYỄN  VĂN AN' }).expect(200);
    expect(found.body.data.some((row) => row.id === id)).toBe(true);
    const legacy = await admin.post('/api/users').send({ username: 'Dang Thi Mai', fullName: 'Đặng Thị Mai', password: 'Password123' }).expect(201);
    db.prepare('UPDATE users SET username = ?, username_display = ? WHERE id = ?').run('đặng thị mai', 'Đặng Thị Mai', legacy.body.data.id);
    await request.agent(app).post('/api/auth/login').send({ username: 'Đặng Thị Mai', password: 'Password123' }).expect(200);
    await admin.post('/api/users').send({ username: 'Dang Thi Mai', fullName: 'Tên trùng', password: 'Password123' }).expect(409);
    const updated = await admin.put(`/api/users/${legacy.body.data.id}`).send({
      username: 'Đặng Thị Mai', fullName: 'Đặng Thị Mai', status: 'active',
    }).expect(200);
    expect(updated.body.data.username).toBe('Dang Thi Mai');
    await request.agent(app).post('/api/auth/login').send({ username: 'Dang Thi Mai', password: 'Password123' }).expect(200);
  });

  it('không tự khóa mình, không bỏ admin cuối cùng', async () => {
    const meId = (await admin.get('/api/auth/me')).body.data.id;
    const lock = await admin.put(`/api/users/${meId}`).send({ fullName: 'QT', roleCodes: ['ADMIN'], status: 'locked' });
    expect(lock.body.error.code).toBe('SELF_LOCK');
    const drop = await admin.put(`/api/users/${meId}`).send({ fullName: 'QT', roleCodes: [], status: 'active' });
    expect(drop.body.error.code).toBe('LAST_ADMIN');
  });

  it('đặt lại mật khẩu cho người khác', async () => {
    const c = await admin.post('/api/users').send({ username: 'kt1', fullName: 'Kế toán 1', password: 'cu', roleCodes: ['WH_ACCOUNTANT'] });
    const r = await admin.post(`/api/users/${c.body.data.id}/reset-password`).send({ newPassword: 'moi' });
    expect(r.status).toBe(200);
    await loginAs('kt1', 'moi');
  });
});

describe('vai trò và quyền', () => {
  it('có đủ 9 vai trò, ADMIN không chỉnh quyền được', async () => {
    const roles = (await admin.get('/api/roles')).body.data;
    expect(roles).toHaveLength(9);
    const r = await admin.put(`/api/roles/${roleId('ADMIN')}/permissions`).send({ permissions: [] });
    expect(r.body.error.code).toBe('ADMIN_FULL_ACCESS');
  });

  it('từ chối quyền không có trong danh mục', async () => {
    const r = await admin
      .put(`/api/roles/${roleId('SALES')}/permissions`)
      .send({ permissions: [{ functionCode: 'SYS_AUDIT', action: 'approve' }] });
    expect(r.status).toBe(400);
  });

  it('sửa tên và mô tả có phân quyền, giữ mã, người dùng, ma trận và cấp duyệt', async () => {
    const id = roleId('STOREKEEPER');
    const before = (await admin.get(`/api/roles/${id}`).expect(200)).body.data;
    const assignments = db.prepare('SELECT * FROM user_roles WHERE role_id = ? ORDER BY user_id').all(id);
    const approvals = db.prepare('SELECT * FROM approval_configs WHERE role_id = ? ORDER BY doc_type, level').all(id);
    await admin.post('/api/users').send({ username: 'role-read-test', fullName: 'Nhân viên thử quyền vai trò', password: 'p1' }).expect(201);
    const noAccess = await loginAs('role-read-test', 'p1');
    await noAccess.put(`/api/roles/${id}`).send({ name: 'Tên trái quyền' }).expect(403);
    await admin.put(`/api/roles/${id}`).send({ name: '   ' }).expect(400);
    const adminRole = (await admin.get(`/api/roles/${roleId('ADMIN')}`).expect(200)).body.data;
    const duplicate = await admin.put(`/api/roles/${id}`).send({ name: adminRole.name.toUpperCase() }).expect(409);
    expect(duplicate.body.error.code).toBe('ROLE_NAME_TAKEN');

    const details = { name: 'Điều phối kho nguyên vật liệu', description: 'Duyệt nhập kho và phân công ca.' };
    await admin.put(`/api/roles/${id}`).send({ ...details, code: 'ADMIN' }).expect(200);
    const updated = (await admin.get(`/api/roles/${id}`).expect(200)).body.data;
    expect(updated).toEqual({ ...before, ...details });
    expect(db.prepare('SELECT * FROM user_roles WHERE role_id = ? ORDER BY user_id').all(id)).toEqual(assignments);
    expect(db.prepare('SELECT * FROM approval_configs WHERE role_id = ? ORDER BY doc_type, level').all(id)).toEqual(approvals);
    expect((await admin.get('/api/approval-configs')).body.data.find((x) => x.docType === 'INV_RECEIPT').level1.roleName).toBe(details.name);
    const audit = db.prepare("SELECT before_json, after_json FROM audit_logs WHERE action = 'ROLE_DETAILS_UPDATE' AND entity_id = ?").get(id);
    expect(JSON.parse(audit.before_json).name).toBe(before.name);
    expect(JSON.parse(audit.after_json)).toMatchObject(details);
    await admin.put(`/api/roles/${id}`).send({ name: before.name, description: before.description }).expect(200);
  });
});

describe('cấu hình duyệt', () => {
  it('mặc định theo SRS, 3 loại chưa chốt để trống', async () => {
    const list = (await admin.get('/api/approval-configs')).body.data;
    const nk = list.find((x) => x.docType === 'INV_RECEIPT');
    expect(nk.level1.roleId).toBe(roleId('STOREKEEPER'));
    expect(nk.level2.roleId).toBe(roleId('WH_ACCOUNTANT'));
    for (const t of ['PRODUCTION_ORDER', 'PURCHASE_ORDER', 'SALES_ORDER']) {
      const row = list.find((x) => x.docType === t);
      expect(row.level1.roleId).toBeNull();
      expect(row.level2.roleId).toBeNull();
    }
  });

  it('lưu và xóa trắng một cấp', async () => {
    const r = await admin.put('/api/approval-configs').send({
      items: [
        { docType: 'PURCHASE_ORDER', level: 1, roleId: roleId('PURCHASER') },
        { docType: 'INV_RECEIPT', level: 1, roleId: null },
      ],
    });
    expect(r.status).toBe(200);
    expect(r.body.data.find((x) => x.docType === 'PURCHASE_ORDER').level1.roleId).toBe(roleId('PURCHASER'));
    expect(r.body.data.find((x) => x.docType === 'INV_RECEIPT').level1.roleId).toBeNull();
  });
});

describe('kỳ, số chứng từ', () => {
  it('từ chối ngày sai lịch và chấp nhận ngày nhuận', async () => {
    expect(() => assertPeriodOpen('2026-13-01')).toThrow(/Ngày không hợp lệ/);
    expect(() => assertPeriodOpen('2026-02-29')).toThrow(/Ngày không hợp lệ/);
    expect(assertPeriodOpen('2028-02-29')).toMatchObject({ year: 2028, month: 2 });

    for (const url of ['/api/reports/inventory-summary', '/api/purchase-orders', '/api/stocktakes']) {
      const response = await admin.get(url).query({ from: '2026-02-31', to: '2026-03-01' });
      expect(response.status, url).toBe(400);
      expect(response.body.error.details, url).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'from' })]),
      );
    }
  });

  it('tự tạo 12 kỳ của năm', async () => {
    const r = await admin.get('/api/periods?year=2026');
    expect(r.body.data).toHaveLength(12);
    expect(r.body.data[0]).toMatchObject({ month: 1, lockStatus: 'open', costingStatus: 'not_costed' });
  });

  it('BR08: chặn ngày thuộc kỳ đã khóa', () => {
    expect(assertPeriodOpen('2026-03-15').month).toBe(3);
    db.prepare("UPDATE periods SET lock_status = 'locked' WHERE year = 2026 AND month = 3").run();
    expect(() => assertPeriodOpen('2026-03-15')).toThrow(/đã khóa sổ/);
    expect(getPeriodByDate('2026-04-01').lockStatus).toBe('open');
  });

  it('số chứng từ tăng dần theo tiền tố và năm', () => {
    expect(nextDocNumber('NK', '2026-01-05')).toBe('NK2026-00001');
    expect(nextDocNumber('NK', '2026-12-31')).toBe('NK2026-00002');
    expect(nextDocNumber('XK', '2026-01-05')).toBe('XK2026-00001');
    expect(nextDocNumber('NK', '2027-01-01')).toBe('NK2027-00001');
  });
});

describe('nhật ký, doanh nghiệp, sao lưu', () => {
  it('nhật ký có thao tác tạo người dùng, lọc được theo hành động', async () => {
    const r = await admin.get('/api/audit-logs?action=USER_CREATE');
    expect(r.body.total).toBeGreaterThanOrEqual(2);
    expect(r.body.data.every((x) => x.action === 'USER_CREATE')).toBe(true);
  });

  it('cập nhật thông tin doanh nghiệp', async () => {
    const r = await admin.put('/api/company-info').send({ name: 'Công ty Nhựa ABC', address: 'Hà Nội', taxCode: '0101234567' });
    expect(r.body.data.name).toBe('Công ty Nhựa ABC');
  });

  it('tạo và liệt kê bản sao lưu', async () => {
    const c = await admin.post('/api/backups');
    expect(c.status).toBe(201);
    expect(fs.existsSync(path.join(backupDir(), c.body.data.name))).toBe(true);
    const list = (await admin.get('/api/backups')).body.data;
    expect(list.map((b) => b.name)).toContain(c.body.data.name);
  });

  it('chặn tên file sao lưu lạ khi phục hồi', async () => {
    const r = await admin.post('/api/backups/..%2F..%2Fetc/restore');
    expect([400, 404]).toContain(r.status);
  });
});

it('Phục hồi thử gói đầy đủ giữ tệp hồ sơ, chặn sai checksum và để nguyên dữ liệu đang chạy', async () => {
  async function add(url, body) {
    return (await admin.post('/api/' + url).send(body).expect(201)).body.data;
  }
  const warehouse = await add('warehouses', { code: 'BK-HH', name: 'Kho sao lưu mẫu', type: 'goods' });
  const zone = await add('zones', { warehouseId: warehouse.id, code: 'A', name: 'Khu A', type: 'storage' });
  const bin = await add('bins', { zoneId: zone.id, code: 'A-01' });
  const unit = await add('units', { code: 'BK-CAI', name: 'Cái' });
  const item = await add('items', { code: 'BK-HH-01', name: 'Hàng sao lưu', itemType: 'goods', baseUnitId: unit.id });
  const doc = await add('inventory-documents', { docType: 'NK', docDate: '2026-11-27', warehouseId: warehouse.id,
    reason: 'other', note: 'Hồ sơ thử phục hồi', lines: [{ itemId: item.id, unitId: unit.id, qty: 1, unitCost: 1000, binId: bin.id }] });
  const pdfBuffer = Buffer.from('%PDF-1.4\nHồ sơ thử phục hồi\n%%EOF');
  const pngBuffer = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lB0AAAAASUVORK5CYII=', 'base64');
  const docFiles = `/api/inventory-documents/${doc.id}/attachments`;
  await admin.post(docFiles).attach('file', pdfBuffer, { filename: 'phieu-mau.pdf', contentType: 'application/pdf' }).expect(201);
  await admin.post(`/api/items/${item.id}/image`).attach('file', pngBuffer, { filename: 'anh.png', contentType: 'image/png' }).expect(200);
  const storedDoc = db.prepare('SELECT stored_file FROM document_attachments WHERE document_id = ?').pluck().get(doc.id);
  const storedImage = db.prepare('SELECT image_file FROM items WHERE id = ?').pluck().get(item.id);
  const originalPDF = path.join(documentsUploadDir(), storedDoc);
  const originalImage = path.join(itemImageDir(), storedImage);
  try {
    const created = (await admin.post('/api/complete-backups').expect(201)).body.data;
    expect(created.fileCount).toBe(2);
    expect(fs.readFileSync(path.join(created.directory, 'uploads', 'documents', storedDoc))).toEqual(pdfBuffer);
    expect(fs.readFileSync(path.join(created.directory, 'uploads', 'items', storedImage))).toEqual(pngBuffer);
    db.prepare("UPDATE items SET name = 'Tên sau khi sao lưu' WHERE id = ?").run(item.id);
    const url = `/api/complete-backups/${created.name}/rehearse`;
    const checked = (await admin.post(url).expect(200)).body.data;
    expect(checked.fileCount).toBe(2);
    const candidate = new Database(path.join(checked.directory, 'warehouse.sqlite'), { readonly: true, fileMustExist: true });
    try {
      expect(candidate.prepare('SELECT name FROM items WHERE id=?').pluck().get(item.id)).toBe(item.name);
      expect(db.prepare('SELECT name FROM items WHERE id=?').pluck().get(item.id)).toBe('Tên sau khi sao lưu');
      expect(fs.readFileSync(path.join(checked.directory, 'uploads', 'items', storedImage))).toEqual(pngBuffer);
    } finally {
      candidate.close();
    }
    const second = (await admin.post(url).expect(200)).body.data;
    expect(second.directory).not.toBe(checked.directory);
    expect((await admin.get('/api/complete-backups').expect(200)).body.data[0].lastRehearsal.rehearsal).toBe(second.rehearsal);
    fs.appendFileSync(path.join(created.directory, 'uploads', 'documents', storedDoc), 'tampered');
    const invalid = await admin.post(url).expect(422);
    expect(invalid.body.error.code).toBe('BACKUP_CHECKSUM_MISMATCH');
    fs.unlinkSync(originalPDF);
    const missing = await admin.post('/api/complete-backups').expect(422);
    expect(missing.body.error.code).toBe('BACKUP_FILE_MISSING');
    expect((await admin.get('/api/complete-backups').expect(200)).body.data.length).toBe(1);
    expect(fs.readFileSync(originalImage)).toEqual(pngBuffer);
  } finally {
    fs.rmSync(originalPDF, { force: true });
    fs.rmSync(originalImage, { force: true });
  }
}, 20000);
