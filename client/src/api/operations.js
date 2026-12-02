import { apiFetch } from './client.js';
import { qs } from './admin.js';
import { fetchFile } from './catalog.js';

export const SHIFT_LABELS = {
  morning: 'Ca sáng',
  afternoon: 'Ca chiều',
  night: 'Ca đêm',
};

export const SEVERITY_META = {
  minor: { label: 'Nhẹ (còn dùng được)', color: 'gold' },
  major: { label: 'Nặng (cần xử lý/tái chế)', color: 'orange' },
  unusable: { label: 'Hỏng hoàn toàn (chờ hủy)', color: 'red' },
};

export const DAMAGE_STATUS_META = {
  open: { label: 'Chờ xử lý', color: 'volcano' },
  in_progress: { label: 'Đang xử lý', color: 'blue' },
  resolved: { label: 'Đã xử lý', color: 'green' },
  cancelled: { label: 'Đã hủy', color: 'default' },
};

export const HANDOVER_STATUS_META = {
  pending: { label: 'Chờ người nhận xác nhận', color: 'orange' },
  confirmed: { label: 'Đã xác nhận bàn giao', color: 'green' },
  cancelled: { label: 'Đã hủy', color: 'default' },
};

export const TRIP_STATUS_META = {
  planned: { label: 'Lên lịch giao', color: 'default' },
  loading: { label: 'Đang bốc xếp', color: 'cyan' },
  in_transit: { label: 'Đang giao hàng', color: 'blue' },
  delivered: { label: 'Đã chốt thực nhận', color: 'green' },
  issue: { label: 'Có phát sinh', color: 'red' },
  cancelled: { label: 'Đã hủy', color: 'default' },
};

export const operationsApi = {
  // Tuần 5: Báo cáo Tuổi tồn kho & Hàng chậm luân chuyển
  stockAging: (params) => apiFetch(`/reports/stock-aging${qs(params)}`),
  stockAgingExcel: (params) =>
    fetchFile(`/reports/stock-aging${qs({ ...params, format: 'xlsx' })}`, {
      filename: `Tuoi-ton-kho-${params?.asOfDate || 'hien-tai'}.xlsx`,
    }),

  // Tuần 7: Nhiệt độ / Độ ẩm, An toàn PCCC, Hàng hư hỏng & Báo cáo kiểm soát
  listEnvChecks: (params) => apiFetch(`/ops/env-checks${qs(params)}`),
  createEnvCheck: (body) => apiFetch('/ops/env-checks', { method: 'POST', body }),

  listSafetyChecks: (params) => apiFetch(`/ops/safety-checks${qs(params)}`),
  createSafetyCheck: (body) => apiFetch('/ops/safety-checks', { method: 'POST', body }),
  updateSafetyAction: (id, body) => apiFetch(`/ops/safety-checks/${id}/action`, { method: 'POST', body }),

  listDamageReports: (params) => apiFetch(`/ops/damage-reports${qs(params)}`),
  createDamageReport: (body) => apiFetch('/ops/damage-reports', { method: 'POST', body }),
  resolveDamageReport: (id, body) => apiFetch(`/ops/damage-reports/${id}/resolve`, { method: 'POST', body }),
  cancelDamageReport: (id, reason) => apiFetch(`/ops/damage-reports/${id}/cancel`, { method: 'POST', body: { reason } }),

  controlSummary: (params) => apiFetch(`/ops/control-summary${qs(params)}`),
  controlSummaryExcel: (params) =>
    fetchFile(`/ops/control-summary${qs({ ...params, format: 'xlsx' })}`, { filename: 'Bao-cao-kiem-soat-kho.xlsx' }),

  // Tuần 8: Bàn giao ca kho vận
  previewHandover: (warehouseId) => apiFetch(`/ops/handovers/preview${qs({ warehouseId })}`),
  listHandovers: (params) => apiFetch(`/ops/handovers${qs(params)}`),
  createHandover: (body) => apiFetch('/ops/handovers', { method: 'POST', body }),
  confirmHandover: (id, confirmNote = '') =>
    apiFetch(`/ops/handovers/${id}/confirm`, { method: 'POST', body: { confirmNote } }),
  cancelHandover: (id, reason) => apiFetch(`/ops/handovers/${id}/cancel`, { method: 'POST', body: { reason } }),

  // Tuần 6: Điều phối vận chuyển & Giao nhận
  availableIssues: (warehouseId) => apiFetch(`/ops/delivery-trips/available-issues${qs({ warehouseId })}`),
  listDeliveryTrips: (params) => apiFetch(`/ops/delivery-trips${qs(params)}`),
  createDeliveryTrip: (body) => apiFetch('/ops/delivery-trips', { method: 'POST', body }),
  updateDeliveryTripStatus: (id, body) => apiFetch(`/ops/delivery-trips/${id}/status`, { method: 'POST', body }),
  cancelDeliveryTrip: (id, reason) => apiFetch(`/ops/delivery-trips/${id}/cancel`, { method: 'POST', body: { reason } }),
  createDeliveryShortageResolution: (tripId, body) =>
    apiFetch(`/ops/delivery-trips/${tripId}/shortage-resolutions`, { method: 'POST', body }),
  deliveryReport: (params) => apiFetch(`/ops/delivery-trips/report${qs(params)}`),
  deliveryReportExcel: (params) =>
    fetchFile(`/ops/delivery-trips/report${qs({ ...params, format: 'xlsx' })}`, { filename: 'Bao-cao-giao-nhan.xlsx' }),
};
