import { apiFetch, ApiError } from './client.js';
import { qs } from './admin.js';
import { fetchFile } from './catalog.js';

async function uploadMultipart(path, file, extraFields = {}) {
  const fd = new FormData();
  if (file) fd.append('file', file);
  for (const [k, v] of Object.entries(extraFields)) {
    if (v !== undefined && v !== null) fd.append(k, String(v));
  }
  const res = await fetch(`/api${path}`, { method: 'POST', body: fd, credentials: 'include' });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const e = json?.error;
    throw new ApiError(res.status, e?.code ?? 'HTTP_' + res.status, e?.message ?? 'Tải tệp lỗi.', e?.details ?? []);
  }
  return json?.data;
}

export const STORAGE_CONDITION_LABELS = {
  dry: 'Khô ráo / kiểm soát độ ẩm',
  no_sun_heat: 'Tránh nắng – nhiệt',
  flammable: 'Hàng dễ cháy',
  chemical: 'Hóa chất',
};

export const WAREHOUSE_TYPE_COLORS = {
  raw: '#1677ff',
  finished: '#52c41a',
  goods: '#13c2c2',
  processing: '#fa8c16',
  recycling: '#722ed1',
  disposal: '#cf1322',
  scrap: '#cf1322',
};

export const layoutApi = {
  overview: () => apiFetch('/layout/overview'),
  floorPlan: (warehouseId, params) => apiFetch(`/layout/warehouses/${warehouseId}${qs(params)}`),
  binDetail: (binId) => apiFetch(`/layout/bins/${binId}`),
  previewGenerate: (body) => apiFetch('/layout/generate/preview', { method: 'POST', body }),
  commitGenerate: (body) => apiFetch('/layout/generate/commit', { method: 'POST', body }),
  stocktakeSheetData: (params) => apiFetch(`/layout/stocktake-sheet${qs({ ...params, format: 'json' })}`),
  stocktakeSheetExport: (params, format) =>
    fetchFile(
      `/layout/stocktake-sheet${qs({ ...params, format })}`,
      format === 'xlsx' ? { filename: 'danh-sach-kiem-ke.xlsx' } : {},
    ),
};

export const qrOpsApi = {
  lookup: (code) => apiFetch(`/qr-ops/lookup${qs({ code })}`),
  putawayCheck: (body) => apiFetch('/qr-ops/putaway-check', { method: 'POST', body }),
  pickingList: (docId) => apiFetch(`/inventory-documents/${docId}/picking-list`),
  confirmPicking: (docId, body) => apiFetch(`/inventory-documents/${docId}/scan-confirm`, { method: 'POST', body }),
  stocktakeBinItems: (stocktakeId, binCode) => apiFetch(`/stocktakes/${stocktakeId}/bin-items${qs({ binCode })}`),
  stocktakeScanCount: (stocktakeId, body) => apiFetch(`/stocktakes/${stocktakeId}/scan-count`, { method: 'POST', body }),
  quickRelocate: (body) => apiFetch('/qr-ops/quick-relocate', { method: 'POST', body }),
  logs: (params) => apiFetch(`/qr-ops/logs${qs(params)}`),
};

export const excelOnlineApi = {
  ms365Status: () => apiFetch('/ms365/status'),
  ms365AuthUrl: () => apiFetch('/ms365/auth-url'),
  ms365Callback: (code) => apiFetch('/ms365/callback', { method: 'POST', body: { code } }),
  ms365Disconnect: () => apiFetch('/ms365/disconnect', { method: 'DELETE' }),
  download: (warehouseId, code = '') =>
    fetchFile(`/layout/warehouses/${warehouseId}/excel/download`, { filename: `SoDoKho-${code || warehouseId}.xlsx` }),
  linkInfo: (warehouseId) => apiFetch(`/layout/warehouses/${warehouseId}/excel-online`),
  exportOnline: (warehouseId) => apiFetch(`/layout/warehouses/${warehouseId}/excel-online/export`, { method: 'POST' }),
  previewOnline: (warehouseId) => apiFetch(`/layout/warehouses/${warehouseId}/excel-online/preview`, { method: 'POST' }),
  applyOnline: (warehouseId) => apiFetch(`/layout/warehouses/${warehouseId}/excel-online/apply`, { method: 'POST' }),
  previewUpload: (warehouseId, file) => uploadMultipart(`/layout/warehouses/${warehouseId}/excel/preview`, file),
  applyUpload: (warehouseId, file) => uploadMultipart(`/layout/warehouses/${warehouseId}/excel/apply`, file),
};

export const sensorsApi = {
  devices: (params) => apiFetch(`/sensor-devices${qs(params)}`),
  createDevice: (body) => apiFetch('/sensor-devices', { method: 'POST', body }),
  updateDevice: (id, body) => apiFetch(`/sensor-devices/${id}`, { method: 'PUT', body }),
  revokeDevice: (id) => apiFetch(`/sensor-devices/${id}/revoke`, { method: 'POST' }),
  rotateKey: (id) => apiFetch(`/sensor-devices/${id}/rotate-key`, { method: 'POST' }),
  simulate: (id, body) => apiFetch(`/sensor-devices/${id}/simulate`, { method: 'POST', body }),
  readings: (params) => apiFetch(`/sensor-readings${qs(params)}`),
  recordManual: (body, attachment) => {
    if (!attachment) return apiFetch('/sensor-readings/manual', { method: 'POST', body });
    const fd = new FormData();
    fd.append('attachment', attachment);
    for (const [k, v] of Object.entries(body)) {
      if (v !== undefined && v !== null) fd.append(k, String(v));
    }
    return fetch('/api/sensor-readings/manual', { method: 'POST', body: fd, credentials: 'include' }).then(async (res) => {
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        const e = json?.error;
        throw new ApiError(res.status, e?.code ?? 'HTTP_' + res.status, e?.message ?? 'Lỗi ghi tay.', e?.details ?? []);
      }
      return json?.data;
    });
  },
  alerts: (params) => apiFetch(`/sensors/alerts${qs(params)}`),
  checkSignals: (nowIso) => apiFetch('/sensors/check-signals', { method: 'POST', body: nowIso ? { nowIso } : {} }),
};
