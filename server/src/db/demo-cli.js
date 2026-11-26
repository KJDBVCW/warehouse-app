import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';

const serverRoot = fileURLToPath(new URL('../..', import.meta.url));
const output = path.join(serverRoot, 'data', 'demo.sqlite');
if (fs.existsSync(output)) throw new Error(`Đã có ${output}. Dừng để giữ tệp hiện có.`);

const staging = fs.mkdtempSync(path.join(serverRoot, '.demo-'));
process.env.DB_PATH = path.join(staging, 'warehouse.sqlite');
process.env.UPLOAD_DIR = path.join(staging, 'uploads');
process.env.JWT_SECRET = crypto.randomBytes(48).toString('hex');
process.env.COOKIE_SECURE = 'false';

const [{ createApp }, { openDb, closeDb }, { runMigrations }, { runSeed }, { populateDemo }] = await Promise.all([
  import('../app.js'), import('./connection.js'), import('./migrate.js'), import('./seed.js'), import('./demo.js'),
]);
const password = process.env.DEMO_PASSWORD || `Demo-${crypto.randomBytes(12).toString('hex')}`;
let server;
try {
  const db = openDb();
  runMigrations(db);
  runSeed(db, { adminPassword: password });
  server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api`;

  async function call(method, endpoint, body, cookie) {
    const response = await fetch(`${base}${endpoint}`, {
      method,
      headers: { ...(cookie && { cookie }), ...(body !== undefined && { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await response.json();
    if (!response.ok) throw new Error(`${method} ${endpoint} (${response.status}) ${JSON.stringify(json.error)}`);
    return { data: json.data, cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }

  async function login(username, password) {
    const { cookie } = await call('POST', '/auth/login', { username, password });
    return async (method, endpoint, body) => (await call(method, endpoint, body, cookie)).data;
  }

  const admin = await login('admin', password);
  await populateDemo({ admin, login, password, progress: (month) => console.log(`Đã tính giá và khóa sổ ${month}`) });
  const assembled = path.join(staging, 'demo.sqlite');
  await db.backup(assembled);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.copyFileSync(assembled, output, fs.constants.COPYFILE_EXCL);
  console.log(`Dữ liệu mẫu: ${output}`);
  if (!process.env.DEMO_PASSWORD) console.log(`Mật khẩu chỉ dùng cho dữ liệu mẫu: ${password}`);
} finally {
  if (server?.listening) await new Promise((resolve) => server.close(resolve));
  closeDb();
  fs.rmSync(staging, { recursive: true, force: true });
}
