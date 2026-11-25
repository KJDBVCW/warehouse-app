import crypto from 'node:crypto';
import { config } from '../../config/index.js';
import { AppError } from '../../core/errors/index.js';

/**
 * Mã hóa / giải mã token Microsoft 365 của người dùng bằng AES-256-GCM (crypto built-in).
 * Không lưu plaintext token trong DB; không ghi token hay secret vào nhật ký.
 */
function encKey() {
  return crypto.createHash('sha256').update(`ms365-token:${config.jwtSecret}`).digest();
}

export function encryptToken(plain) {
  if (!plain) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encKey(), iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${tag.toString('base64')}.${enc.toString('base64')}`;
}

export function decryptToken(packed) {
  if (!packed) return '';
  const [ivB64, tagB64, dataB64] = String(packed).split('.');
  if (!ivB64 || !tagB64 || !dataB64) return '';
  const decipher = crypto.createDecipheriv('aes-256-gcm', encKey(), Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
}

export function isMs365Configured() {
  const m = config.ms365;
  return !!(m.tenantId && m.clientId && m.clientSecret && m.redirectUri);
}

/**
 * Graph client mặc định gọi Microsoft Graph qua `fetch` có sẵn của Node 22/24.
 * Trong kiểm thử có thể thay thế bằng giả lập qua `setGraphClientForTest` (không gọi Microsoft thật).
 */
const defaultGraphClient = {
  buildAuthUrl(state) {
    const m = config.ms365;
    const params = new URLSearchParams({
      client_id: m.clientId,
      response_type: 'code',
      redirect_uri: m.redirectUri,
      response_mode: 'query',
      scope: 'offline_access User.Read Files.ReadWrite.All',
      state,
    });
    return `https://login.microsoftonline.com/${encodeURIComponent(m.tenantId)}/oauth2/v2.0/authorize?${params.toString()}`;
  },

  async exchangeCodeForTokens(code) {
    const m = config.ms365;
    const url = `https://login.microsoftonline.com/${encodeURIComponent(m.tenantId)}/oauth2/v2.0/token`;
    const body = new URLSearchParams({
      client_id: m.clientId,
      client_secret: m.clientSecret,
      grant_type: 'authorization_code',
      code,
      redirect_uri: m.redirectUri,
      scope: 'offline_access User.Read Files.ReadWrite.All',
    });
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
    if (!res.ok) {
      throw new AppError(503, 'MS365_UNAVAILABLE', 'Không thể trao đổi mã xác thực với Microsoft 365.');
    }
    const json = await res.json();
    const meRes = await fetch('https://graph.microsoft.com/v1.0/me', {
      headers: { Authorization: `Bearer ${json.access_token}` },
    });
    const me = meRes.ok ? await meRes.json() : {};
    return {
      accessToken: json.access_token,
      refreshToken: json.refresh_token ?? '',
      expiresIn: Number(json.expires_in) || 3600,
      scope: json.scope ?? '',
      email: me.mail || me.userPrincipalName || '',
      displayName: me.displayName || '',
    };
  },

  async uploadWorkbook({ accessToken, driveId, folderPath, fileName, buffer }) {
    const cleanFolder = String(folderPath || '/SoDoKho').replace(/^\/+|\/+$/g, '');
    const encodedPath = `${cleanFolder}/${fileName}`.split('/').map(encodeURIComponent).join('/');
    const base = driveId
      ? `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(driveId)}`
      : 'https://graph.microsoft.com/v1.0/me/drive';
    const url = `${base}/root:/${encodedPath}:/content`;
    const res = await fetch(url, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      },
      body: buffer,
    });
    if (!res.ok) {
      throw new AppError(503, 'MS365_UNAVAILABLE', 'Không thể tải tệp sơ đồ lên Microsoft 365 (Excel Online).');
    }
    const item = await res.json();
    return {
      driveId: item.parentReference?.driveId ?? driveId ?? '',
      itemId: item.id,
      fileName: item.name ?? fileName,
      webUrl: item.webUrl ?? '',
      etag: item.eTag ?? '',
      lastModifiedBy: item.lastModifiedBy?.user?.displayName ?? '',
      lastModifiedAt: item.lastModifiedDateTime ?? new Date().toISOString(),
    };
  },

  async downloadWorkbook({ accessToken, driveId, itemId }) {
    const base = driveId
      ? `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(driveId)}`
      : 'https://graph.microsoft.com/v1.0/me/drive';
    const metaRes = await fetch(`${base}/items/${encodeURIComponent(itemId)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!metaRes.ok) {
      throw new AppError(503, 'MS365_UNAVAILABLE', 'Không thể đọc thông tin tệp từ Microsoft 365 (Excel Online).');
    }
    const meta = await metaRes.json();
    const contentRes = await fetch(`${base}/items/${encodeURIComponent(itemId)}/content`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!contentRes.ok) {
      throw new AppError(503, 'MS365_UNAVAILABLE', 'Không thể tải nội dung tệp từ Microsoft 365 (Excel Online).');
    }
    const arrBuf = await contentRes.arrayBuffer();
    return {
      buffer: Buffer.from(arrBuf),
      fileName: meta.name ?? 'so-do-kho.xlsx',
      etag: meta.eTag ?? '',
      lastModifiedBy: meta.lastModifiedBy?.user?.displayName ?? '',
      lastModifiedAt: meta.lastModifiedDateTime ?? null,
    };
  },
};

let activeClient = defaultGraphClient;

export function getGraphClient() {
  return activeClient;
}

/** Chỉ dùng cho kiểm thử tự động (giả lập Microsoft Graph, không gọi mạng thật). */
export function setGraphClientForTest(mockClient) {
  activeClient = mockClient ?? defaultGraphClient;
}
