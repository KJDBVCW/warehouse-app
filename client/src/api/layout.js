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

export const MISA_EXCEL_GUIDE_URL = 'https://amis.misa.vn/236409/ve-so-do-kho-hang-trong-excel/';

export const STORAGE_CONDITION_LABELS = {
  dry: 'Khô ráo / kiểm soát độ ẩm',
  no_sun_heat: 'Tránh nắng – nhiệt',
  flammable: 'Hàng dễ cháy',
  chemical: 'Hóa chất',
};

export const PACK_TYPE_LABELS = {
  bag: 'Bao',
  box: 'Thùng',
  roll: 'Cuộn',
  tube: 'Ống / thanh',
  bottle: 'Chai / can',
  drum: 'Phuy',
  pallet: 'Pallet',
  other: 'Khác',
};

export const PACK_ORIENTATION_LABELS = {
  flat: 'Nằm',
  upright: 'Đứng',
};

export const WAREHOUSE_TYPE_COLORS = {
  raw: '#1677ff',
  finished: '#52c41a',
  goods: '#13c2c2',
  processing: '#fa8c16',
  recycling: '#722ed1',
  disposal: '#cf1322',
  new_items: '#eb2f96',
  scrap: '#cf1322',
};

export const STRUCTURE_KIND_LABELS = {
  factory: 'Xưởng sản xuất',
  parking: 'Bãi xe / container',
  staging_in: 'Khu nhận tạm ngoài trời',
  staging_out: 'Khu xuất tạm ngoài trời',
  office: 'Văn phòng',
  other: 'Công trình khác',
};

export const layoutApi = {
  // GĐ6D Phần 1: Sơ đồ tổng quan khuôn viên nhà máy – chỉ xem và tải Excel 1 m/ô
  overview: () => apiFetch('/layout/overview'),
  downloadFactoryExcelTemplate: () =>
    fetchFile('/layout/factory/excel-template', { filename: 'so-do-khuon-vien-nha-may.xlsx' }),
  uploadFactoryExcel: (file) => uploadMultipart('/layout/factory/excel-upload', file),
  confirmFactoryExcelUpload: (importId) =>
    apiFetch(`/layout/factory/excel-upload/${importId}/confirm`, { method: 'POST' }),
  listFactoryExcelUploads: () => apiFetch('/layout/factory/excel-uploads'),
  downloadFactoryExcelUpload: (importId, fileName = 'so-do-khuon-vien.xlsx') =>
    fetchFile(`/layout/factory/excel-uploads/${importId}/download`, { filename: fileName }),

  // A0.2–A0.4, H3, H4: Mặt bằng kho, mặt đứng kệ, chi tiết ô & POG trực tiếp trên ô
  floorPlan: (warehouseId, params) => apiFetch(`/layout/warehouses/${warehouseId}${qs(params)}`),
  warehouseMap: (warehouseId) => apiFetch(`/layout/warehouses/${warehouseId}/map`),
  warehouseMapImage: (warehouseId, version) => `/api/layout/warehouses/${warehouseId}/map/${version}/image`,
  publishWarehouseMap: (warehouseId, map, file) =>
    uploadMultipart(`/layout/warehouses/${warehouseId}/map`, file, { map: JSON.stringify(map) }),
  binDetail: (binId) => apiFetch(`/layout/bins/${binId}`),
  updateBinPog: (binId, items) => apiFetch(`/layout/bins/${binId}/pog`, { method: 'PUT', body: { items } }),

  // A4 mới: Tự sinh sơ đồ → CHỈ xem trước & xuất tệp Excel đúng mẫu Phần C (không ghi CSDL)
  previewGenerate: (body) => apiFetch('/layout/generate/preview', { method: 'POST', body }),
  exportGeneratedExcel: (body, filename = 'tu-sinh-so-do.xlsx') =>
    fetchFile('/layout/generate/excel', { method: 'POST', body, filename }),

  // Phần C mới: Tải tệp mẫu 50cm/ô, tải lên xem trước/lỗi, xác nhận áp dụng, lịch sử & tải lại tệp cũ
  downloadExcelTemplate: (warehouseId, code = '') =>
    fetchFile(`/layout/excel-template${qs({ warehouseId })}`, { filename: `so-do-kho-${code || warehouseId}.xlsx` }),
  uploadExcel: (warehouseId, file) => uploadMultipart(`/layout/warehouses/${warehouseId}/excel-upload`, file),
  confirmExcelUpload: (warehouseId, importId) =>
    apiFetch(`/layout/warehouses/${warehouseId}/excel-upload/${importId}/confirm`, { method: 'POST' }),
  listExcelUploads: (warehouseId) => apiFetch(`/layout/warehouses/${warehouseId}/excel-uploads`),
  downloadExcelUpload: (warehouseId, importId, fileName = 'so-do-kho.xlsx') =>
    fetchFile(`/layout/warehouses/${warehouseId}/excel-uploads/${importId}/download`, { filename: fileName }),

  // G5: Việc bổ sung hàng
  replenishmentTasks: (params) => apiFetch(`/layout/replenishment-tasks${qs(params)}`),
  pogWorklist: (params) => apiFetch(`/layout/pog-worklist${qs(params)}`),
  cancelReplenishmentTask: (id, reason) =>
    apiFetch(`/layout/replenishment-tasks/${id}/cancel`, { method: 'POST', body: { reason } }),

  // G6 & G4: Báo cáo tuân thủ POG & Hàng chờ xếp POG
  pogCompliance: (params) => apiFetch(`/layout/pog-compliance${qs({ ...params, format: 'json' })}`),
  pogComplianceExport: (params, format) =>
    fetchFile(
      `/layout/pog-compliance${qs({ ...params, format })}`,
      format === 'xlsx' ? { filename: 'bao-cao-tuan-thu-pog.xlsx' } : {},
    ),

  // A5: Danh sách kiểm kê theo đường đi
  stocktakeSheetData: (params) => apiFetch(`/layout/stocktake-sheet${qs({ ...params, format: 'json' })}`),
  stocktakeSheetExport: (params, format) =>
    fetchFile(
      `/layout/stocktake-sheet${qs({ ...params, format })}`,
      format === 'xlsx' ? { filename: 'danh-sach-kiem-ke.xlsx' } : {},
    ),
};
