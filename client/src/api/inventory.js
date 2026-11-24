import { apiFetch, ApiError } from './client.js';
import { qs } from './admin.js';
import { fetchFile } from './catalog.js';

async function listFetch(path) {
  const res = await fetch(`/api${path}`, { credentials: 'include' });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const e = json?.error;
    throw new ApiError(res.status, e?.code ?? 'HTTP_' + res.status, e?.message ?? 'Lỗi tải dữ liệu.', e?.details ?? []);
  }
  return json;
}

async function uploadFile(path, file) {
  const fd = new FormData();
  fd.append('file', file);
  const res = await fetch(`/api${path}`, { method: 'POST', body: fd, credentials: 'include' });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const e = json?.error;
    throw new ApiError(res.status, e?.code ?? 'HTTP_' + res.status, e?.message ?? 'Tải tệp lỗi.', e?.details ?? []);
  }
  return json?.data;
}

export const inventoryApi = {
  list: (params) => listFetch(`/inventory-documents${qs(params)}`),
  get: (id) => apiFetch(`/inventory-documents/${id}`),
  create: (body) => apiFetch('/inventory-documents', { method: 'POST', body }),
  update: (id, body) => apiFetch(`/inventory-documents/${id}`, { method: 'PUT', body }),
  submit: (id, body) => apiFetch(`/inventory-documents/${id}/submit`, { method: 'POST', body }),
  approve: (id, body) => apiFetch(`/inventory-documents/${id}/approve`, { method: 'POST', body }),
  reject: (id, body) => apiFetch(`/inventory-documents/${id}/reject`, { method: 'POST', body }),
  cancel: (id, body) => apiFetch(`/inventory-documents/${id}/cancel`, { method: 'POST', body }),
  unpost: (id, body) => apiFetch(`/inventory-documents/${id}/unpost`, { method: 'POST', body }),
  history: (id) => apiFetch(`/inventory-documents/${id}/history`),

  attachments: (id) => apiFetch(`/inventory-documents/${id}/attachments`),
  uploadAttachment: (id, file) => uploadFile(`/inventory-documents/${id}/attachments`, file),
  downloadAttachment: (id, attId, filename) =>
    fetchFile(`/inventory-documents/${id}/attachments/${attId}/download`, { filename }),
  deleteAttachment: (id, attId, reason) =>
    apiFetch(`/inventory-documents/${id}/attachments/${attId}`, { method: 'DELETE', body: { reason } }),
  downloadImportFile: (id, filename) => fetchFile(`/inventory-documents/${id}/import-file`, { filename }),

  putaway: (params) => apiFetch(`/suggestions/putaway${qs(params)}`),
  picking: (params) => apiFetch(`/suggestions/picking${qs(params)}`),
  available: (params) => apiFetch(`/stock/available${qs(params)}`),
  lotsForItem: (itemId) => apiFetch(`/stock/lots${qs({ itemId })}`),

  pendingApprovals: () => apiFetch('/approvals/pending'),
  stockCard: (params) => apiFetch(`/reports/stock-card${qs(params)}`),
};

export const DOC_STATUS = {
  draft: { label: 'Nháp', color: 'default' },
  pending_l1: { label: 'Chờ duyệt cấp 1', color: 'gold' },
  pending_l2: { label: 'Chờ duyệt cấp 2', color: 'processing' },
  posted: { label: 'Đã ghi sổ', color: 'green' },
  cancelled: { label: 'Hủy', color: 'red' },
};

export const APPROVAL_ACTION_LABELS = {
  submit: 'Gửi duyệt',
  approve: 'Duyệt',
  reject: 'Từ chối',
  unpost: 'Bỏ ghi sổ',
  cancel: 'Hủy phiếu',
};

export const AUDIT_ACTION_LABELS = {
  DOC_CREATE: { label: 'Lập phiếu', color: 'blue' },
  DOC_UPDATE: { label: 'Sửa phiếu', color: 'cyan' },
  DOC_SUBMIT: { label: 'Gửi duyệt', color: 'gold' },
  DOC_APPROVE_L1: { label: 'Duyệt cấp 1', color: 'lime' },
  DOC_APPROVE_L2: { label: 'Duyệt cấp 2 & Ghi sổ', color: 'green' },
  DOC_REJECT: { label: 'Từ chối', color: 'red' },
  DOC_UNPOST: { label: 'Bỏ ghi sổ', color: 'orange' },
  DOC_CANCEL: { label: 'Hủy phiếu', color: 'red' },
  DOC_ATTACHMENT_ADD: { label: 'Thêm đính kèm', color: 'purple' },
  DOC_ATTACHMENT_DELETE: { label: 'Xóa đính kèm', color: 'magenta' },
};

export const DOC_CONFIG = {
  NK: {
    fn: 'INV_RECEIPT',
    title: 'Phiếu nhập kho',
    route: '/warehouse/receipts',
    defaultReason: 'purchase',
    reasons: {
      purchase: 'Mua hàng',
      production_finished: 'Thành phẩm sản xuất',
      production_scrap: 'Phế liệu sản xuất',
      sales_return: 'Hàng bán bị trả lại',
      material_return: 'NVL thừa trả về',
      other: 'Nhập khác',
    },
  },
  XK: {
    fn: 'INV_ISSUE',
    title: 'Phiếu xuất kho',
    route: '/warehouse/issues',
    defaultReason: 'sales',
    reasons: {
      sales: 'Bán hàng',
      production_material: 'Xuất NVL cho sản xuất',
      supplier_return: 'Trả hàng nhà cung cấp',
      disposal: 'Xuất hủy / thanh lý',
      other: 'Xuất khác',
    },
  },
  DK: {
    fn: 'OPENING_BALANCE',
    title: 'Phiếu số dư đầu kỳ',
    route: '/opening-balance',
    defaultReason: 'opening',
    reasons: {
      opening: 'Tồn đầu kỳ',
    },
  },
};

export const fmtMoney = (v) => (v === null || v === undefined ? '' : Math.round(Number(v)).toLocaleString('vi-VN'));

export function partnerRoleForReason(docType, reason) {
  if (docType === 'NK' && reason === 'purchase') return { role: 'supplier', required: true, label: 'Nhà cung cấp' };
  if (docType === 'NK' && reason === 'sales_return') return { role: 'customer', required: true, label: 'Khách hàng' };
  if (docType === 'XK' && reason === 'sales') return { role: 'customer', required: true, label: 'Khách hàng' };
  if (docType === 'XK' && reason === 'supplier_return') return { role: 'supplier', required: true, label: 'Nhà cung cấp' };
  return { role: null, required: false, label: 'Đối tác' };
}
