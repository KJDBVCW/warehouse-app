import { apiFetch, apiRequest, ApiError } from './client.js';
import { qs } from './admin.js';

export async function listFetch(path) {
  const res = await apiRequest(path);
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const e = json?.error;
    throw new ApiError(res.status, e?.code ?? 'HTTP_' + res.status, e?.message ?? 'Lỗi tải dữ liệu.', e?.details ?? []);
  }
  return json;
}

/** Gửi multipart (file Excel, ảnh). */
async function upload(path, file) {
  const fd = new FormData();
  fd.append('file', file);
  const res = await apiRequest(path, { method: 'POST', body: fd });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const e = json?.error;
    throw new ApiError(res.status, e?.code ?? 'HTTP_' + res.status, e?.message ?? 'Tải file lỗi.', e?.details ?? []);
  }
  return json?.data;
}

/** Gọi API trả file (PDF/Excel) rồi mở hoặc tải về. */
export async function fetchFile(path, { method = 'GET', body, filename } = {}) {
  const res = await apiRequest(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const json = await res.json().catch(() => null);
    const e = json?.error;
    throw new ApiError(res.status, e?.code ?? 'HTTP_' + res.status, e?.message ?? 'Không tải được file.', e?.details ?? []);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  if (filename) {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
  } else {
    window.open(url, '_blank');
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const crud = (base) => ({
  create: (body) => apiFetch(base, { method: 'POST', body }),
  update: (id, body) => apiFetch(`${base}/${id}`, { method: 'PUT', body }),
  deactivate: (id) => apiFetch(`${base}/${id}/deactivate`, { method: 'POST' }),
  activate: (id) => apiFetch(`${base}/${id}/activate`, { method: 'POST' }),
});

export const catalogApi = {
  warehouses: (params) => apiFetch(`/warehouses${qs(params)}`),
  warehouseTree: (id) => apiFetch(`/warehouses/${id}/tree`),
  warehouse: crud('/warehouses'),
  zone: crud('/zones'),
  bins: (params) => apiFetch(`/bins${qs(params)}`),
  binsForItem: (params) => apiFetch(`/bins/for-item${qs(params)}`),
  bin: { ...crud('/bins'), setStatus: (id, status) => apiFetch(`/bins/${id}/status`, { method: 'POST', body: { status } }) },
  racks: (params) => apiFetch(`/racks${qs(params)}`),
  rack: crud('/racks'),

  groups: () => apiFetch('/item-groups'),
  group: crud('/item-groups'),
  units: (params) => apiFetch(`/units${qs(params)}`),
  unit: crud('/units'),

  items: (params) => listFetch(`/items${qs(params)}`),
  getItem: (id) => apiFetch(`/items/${id}`),
  item: crud('/items'),
  setItemUnits: (id, units) => apiFetch(`/items/${id}/units`, { method: 'PUT', body: { units } }),
  setItemBins: (id, bins) => apiFetch(`/items/${id}/bins`, { method: 'PUT', body: { bins } }),
  uploadItemImage: (id, file) => upload(`/items/${id}/image`, file),
  deleteItemImage: (id) => apiFetch(`/items/${id}/image`, { method: 'DELETE' }),

  boms: (params) => apiFetch(`/boms${qs(params)}`),
  getBom: (id) => apiFetch(`/boms/${id}`),
  bom: crud('/boms'),

  partners: (params) => listFetch(`/partners${qs(params)}`),
  partner: crud('/partners'),

  lots: (params) => listFetch(`/lots${qs(params)}`),
  incomingQuality: (params) => listFetch(`/incoming-quality${qs(params)}`),
  supplierQualityPerformance: (params) => listFetch(`/incoming-quality/supplier-performance${qs(params)}`),
  recordIncomingQuality: (lotId, body) => apiFetch(`/incoming-quality/${lotId}/result`, { method: 'POST', body }),
  setLotStatus: (id, status) => apiFetch(`/lots/${id}/status`, { method: 'POST', body: { status } }),

  userWarehouses: (userId) => apiFetch(`/users/${userId}/warehouses`),
  setUserWarehouses: (userId, warehouseIds) => apiFetch(`/users/${userId}/warehouses`, { method: 'PUT', body: { warehouseIds } }),

  printLocationLabels: (type, ids) => fetchFile('/labels/locations', { method: 'POST', body: { type, ids } }),

  importSample: (template) => fetchFile(`/imports/${template}/sample`, { filename: `mau-nhap-${template}.xlsx` }),
  importValidate: (template, file) => upload(`/imports/${template}/validate`, file),
  importCommit: (template, file) => upload(`/imports/${template}/commit`, file),
};

export const LABELS = {
  warehouseType: {
    raw: 'Nguyên vật liệu',
    finished: 'Thành phẩm',
    goods: 'Hàng hóa',
    processing: 'Kho xử lý',
    recycling: 'Kho phế liệu tái chế',
    disposal: 'Kho hủy',
    new_items: 'Kho hàng mới',
    scrap: 'Kho hủy (cũ)',
  },
  zoneType: {
    receiving: 'Nhận hàng',
    storage: 'Lưu trữ',
    shipping: 'Xuất hàng',
    scrap: 'Phế liệu',
    quarantine: 'Cách ly (cũ)',
  },
  binType: { pallet: 'Pallet', shelf: 'Kệ', floor: 'Sàn' },
  itemType: { raw: 'Nguyên vật liệu', finished: 'Thành phẩm', semi: 'Bán thành phẩm', tool: 'Công cụ dụng cụ', scrap: 'Phế liệu', goods: 'Hàng hóa' },
  lotStatus: { available: 'Khả dụng', quarantine: 'Chờ kiểm tra', expired: 'Hết hạn', locked: 'Khóa' },
  bomType: { production: 'Sản xuất', assembly: 'Lắp ráp' },
};

export const toOptions = (map) => Object.entries(map).map(([value, label]) => ({ value, label }));
