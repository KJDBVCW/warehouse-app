import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { openDb, closeDb } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { runSeed, ROLES } from '../src/db/seed.js';
import { createApp } from '../src/app.js';

const PASSWORD = 'test-admin-pass';
let app;
let db;

beforeAll(() => {
  db = openDb(':memory:');
  runMigrations(db);
  runSeed(db, { adminPassword: PASSWORD });
  app = createApp();
});

afterAll(() => closeDb());

describe('migration và seed', () => {
  it('chạy lại migration không áp dụng lần hai', () => {
    expect(runMigrations(db)).toEqual([]);
  });

  it('tạo đủ 9 vai trò và không tạo lại admin', () => {
    expect(db.prepare('SELECT COUNT(*) FROM roles').pluck().get()).toBe(ROLES.length);
    expect(runSeed(db, { adminPassword: PASSWORD }).adminCreated).toBe(false);
  });
});

describe('đăng nhập', () => {
  it('sai mật khẩu trả 401 và ghi nhật ký', async () => {
    const res = await request(app).post('/api/auth/login').send({ username: 'admin', password: 'sai' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
    const n = db.prepare("SELECT COUNT(*) FROM audit_logs WHERE action = 'LOGIN_FAILED'").pluck().get();
    expect(n).toBeGreaterThan(0);
  });

  it('thiếu trường trả 400 kèm lỗi theo trường', async () => {
    const res = await request(app).post('/api/auth/login').send({ username: 'admin' });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].field).toBe('password');
  });

  it('chưa đăng nhập thì /me trả 401', async () => {
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
  });

  it('đăng nhập đúng, đọc /me, đổi mật khẩu, đăng xuất', async () => {
    const agent = request.agent(app);
    const login = await agent.post('/api/auth/login').send({ username: 'ADMIN', password: PASSWORD });
    expect(login.status).toBe(200);
    expect(login.headers['set-cookie'][0]).toMatch(/HttpOnly/);

    const me = await agent.get('/api/auth/me');
    expect(me.body.data.username).toBe('admin');
    expect(me.body.data.roles.map((r) => r.code)).toContain('ADMIN');

    const bad = await agent.post('/api/auth/change-password').send({ currentPassword: 'x', newPassword: 'y' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('WRONG_PASSWORD');

    const ok = await agent.post('/api/auth/change-password').send({ currentPassword: PASSWORD, newPassword: 'MatKhauMoi123' });
    expect(ok.status).toBe(200);

    const out = await agent.post('/api/auth/logout');
    expect(out.status).toBe(200);

    const relogin = await request(app).post('/api/auth/login').send({ username: 'admin', password: 'MatKhauMoi123' });
    expect(relogin.status).toBe(200);
  });

  it('API không tồn tại trả 404 định dạng chuẩn', async () => {
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ username: 'admin', password: 'MatKhauMoi123' });
    const res = await agent.get('/api/khong-co');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});
