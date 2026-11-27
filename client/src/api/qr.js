import { ApiError, apiFetch } from './client.js';

function toQuery(params = {}) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
  }
  const s = qs.toString();
  return s ? `?${s}` : '';
}

async function fetchBinary(path, body) {
  const res = await fetch(`/api${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    let json = null;
    try {
      json = await res.json();
    } catch {
      // không phải JSON
    }
    const e = json?.error;
    throw new ApiError(res.status, e?.code ?? 'HTTP_' + res.status, e?.message ?? 'Không tạo được mã QR.', e?.details ?? []);
  }
  const blob = await res.blob();
  const cd = res.headers.get('Content-Disposition') || '';
  const m = cd.match(/filename="?([^"]+)"?/i);
  const fileName = m?.[1] || 'qr-code.png';
  const qrText = res.headers.get('X-QR-Text') ? decodeURIComponent(res.headers.get('X-QR-Text')) : '';
  return { blob, fileName, qrText };
}

export const qrApi = {
  resolve: (code, opts = {}) =>
    apiFetch(`/qr/resolve/${encodeURIComponent(String(code ?? '').trim())}${toQuery(opts)}`),

  targets: (type, q = '') => apiFetch(`/qr/targets${toQuery({ type, q })}`),

  logs: (params = {}) =>
    fetch(`/api/qr/logs${toQuery(params)}`, { credentials: 'include' }).then(async (r) => {
      const json = await r.json();
      if (!r.ok) {
        const e = json?.error;
        throw new ApiError(r.status, e?.code ?? 'HTTP_' + r.status, e?.message ?? 'Không tải được lịch sử quét QR.');
      }
      return json;
    }),

  generatePngBlob: (payload) => fetchBinary('/qr/generate-png', payload),

  downloadPng: async (payload) => {
    const { blob, fileName, qrText } = await fetchBinary('/qr/generate-png', payload);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { fileName, qrText };
  },

  openSheetPdf: async (payload) => {
    const { blob } = await fetchBinary('/qr/generate-sheet', payload);
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  },
};
