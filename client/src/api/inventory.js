import { apiFetch, apiRequest, ApiError } from './client.js';
import { qs } from './admin.js';
import { fetchFile } from './catalog.js';

async function listFetch(path) {
  const res = await apiRequest(path);
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const e = json?.error;
    throw new ApiError(res.status, e?.code ?? 'HTTP_' + res.status, e?.message ?? 'Lỗi tải dữ liệu.', e?.details ?? []);
  }
  return json;
}

async function uploadFile(path, file, fields = {}) {
  const fd = new FormData();
  if (file) fd.append('file', file);
  for (const [name, value] of Object.entries(fields)) fd.append(name, value);
  const res = await apiRequest(path, { method: 'POST', body: fd });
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
  receive: (id, body) => apiFetch(`/inventory-documents/${id}/receive`, { method: 'POST', body }),
  returnable: (id) => apiFetch(`/inventory-documents/${id}/returnable`),
  history: (id) => apiFetch(`/inventory-documents/${id}/history`),

  discrepancies: (params) => apiFetch(`/transfer-discrepancies${qs(params)}`),
  discrepanciesPaged: (params) => listFetch(`/transfer-discrepancies${qs(params)}`),
  getDiscrepancy: (id) => apiFetch(`/transfer-discrepancies/${id}`),
  resolveDiscrepancy: (id, body) => apiFetch(`/transfer-discrepancies/${id}/resolve`, { method: 'POST', body }),

  attachments: (id) => apiFetch(`/inventory-documents/${id}/attachments`),
  uploadAttachment: (id, file) => uploadFile(`/inventory-documents/${id}/attachments`, file),
  downloadAttachment: (id, attId, filename) =>
    fetchFile(`/inventory-documents/${id}/attachments/${attId}/download`, { filename }),
  deleteAttachment: (id, attId, reason) =>
    apiFetch(`/inventory-documents/${id}/attachments/${attId}`, { method: 'DELETE', body: { reason } }),
  downloadImportFile: (id, filename) => fetchFile(`/inventory-documents/${id}/import-file`, { filename }),

  putaway: (params) => apiFetch(`/suggestions/putaway${qs(params)}`),
  picking: (params) => apiFetch(`/suggestions/picking${qs(params)}`),
  assemblyBom: (params) => apiFetch(`/suggestions/assembly-bom${qs(params)}`),
  available: (params) => apiFetch(`/stock/available${qs(params)}`),
  inTransit: (params) => apiFetch(`/stock/in-transit${qs(params)}`),
  lotsForItem: (itemId) => apiFetch(`/stock/lots${qs({ itemId })}`),
  suggestLotCode: (date) => apiFetch(`/stock/lots/suggest-code${qs(date ? { date } : {})}`),
  expiringLots: (params) => apiFetch(`/stock/lots/expiring${qs(params)}`),

  pendingApprovals: (scope = 'mine') => apiFetch(`/approvals/pending${qs({ scope })}`),
  stockCard: (params) => apiFetch(`/reports/stock-card${qs(params)}`),
  traceLot: (id) => apiFetch(`/lots/${id}/trace`),
};

export const productionApi = {
  list: (params) => listFetch(`/production-orders${qs(params)}`),
  get: (id) => apiFetch(`/production-orders/${id}`),
  create: (body) => apiFetch('/production-orders', { method: 'POST', body }),
  update: (id, body) => apiFetch(`/production-orders/${id}`, { method: 'PUT', body }),
  submit: (id, body) => apiFetch(`/production-orders/${id}/submit`, { method: 'POST', body }),
  approve: (id, body) => apiFetch(`/production-orders/${id}/approve`, { method: 'POST', body }),
  reject: (id, body) => apiFetch(`/production-orders/${id}/reject`, { method: 'POST', body }),
  cancel: (id, body) => apiFetch(`/production-orders/${id}/cancel`, { method: 'POST', body }),
  close: (id, body) => apiFetch(`/production-orders/${id}/close`, { method: 'POST', body }),
  variance: (id) => apiFetch(`/production-orders/${id}/variance`),
  history: (id) => apiFetch(`/production-orders/${id}/history`),
};

export const stocktakeApi = {
  list: (params) => listFetch(`/stocktakes${qs(params)}`),
  get: (id) => apiFetch(`/stocktakes/${id}`),
  create: (body) => apiFetch('/stocktakes', { method: 'POST', body }),
  update: (id, body) => apiFetch(`/stocktakes/${id}`, { method: 'PUT', body }),
  snapshot: (id, body) => apiFetch(`/stocktakes/${id}/snapshot`, { method: 'POST', body }),
  updateCounts: (id, body) => apiFetch(`/stocktakes/${id}/counts`, { method: 'PUT', body }),
  submit: (id, body) => apiFetch(`/stocktakes/${id}/submit`, { method: 'POST', body }),
  approve: (id, body) => apiFetch(`/stocktakes/${id}/approve`, { method: 'POST', body }),
  reject: (id, body) => apiFetch(`/stocktakes/${id}/reject`, { method: 'POST', body }),
  cancel: (id, body) => apiFetch(`/stocktakes/${id}/cancel`, { method: 'POST', body }),
  history: (id) => apiFetch(`/stocktakes/${id}/history`),
  rounds: (id) => apiFetch(`/stocktakes/${id}/rounds`),
  assignRound: (id, body) => apiFetch(`/stocktakes/${id}/rounds/assign`, { method: 'POST', body }),
  recordRound: (id, record, file) => uploadFile(`/stocktakes/${id}/rounds`, file, { record: JSON.stringify(record) }),
  printRound: (id) => fetchFile(`/stocktakes/${id}/rounds/sheet`, { filename: 'phieu-dem-kiem-ke.pdf' }),
  downloadSignedRound: (id, recordId) => fetchFile(`/stocktakes/${id}/rounds/${recordId}/signed`),
  exportRoundComparison: (id, format) => fetchFile(`/stocktakes/${id}/rounds/comparison${qs({ format })}`, { filename: `doi-chieu-hai-vong.${format}` }),
  updateRoundSearch: (id, lineId, action, body) => apiFetch(`/stocktakes/${id}/rounds/search/${lineId}/${action}`, { method: 'POST', body }),
  minutes: (id) => apiFetch(`/stocktakes/${id}/minutes`),
  createMinutes: (id, body) => apiFetch(`/stocktakes/${id}/minutes`, { method: 'POST', body }),
  actOnMinutes: (id, action, body) => apiFetch(`/stocktakes/${id}/minutes/${action}`, { method: 'POST', body }),
  printMinutes: (id) => fetchFile(`/stocktakes/${id}/minutes/pdf`, { filename: 'bien-ban-xu-ly-chenh-lech.pdf' }),
  validateCountsImport: (stocktakeId, file) =>
    uploadFile(`/imports/stocktake-counts/validate${qs({ stocktakeId })}`, file),
  commitCountsImport: (stocktakeId, file) =>
    uploadFile(`/imports/stocktake-counts/commit${qs({ stocktakeId })}`, file),
  downloadCountsSample: () =>
    fetchFile('/imports/stocktake-counts/sample', { filename: 'mau-nhap-stocktake-counts.xlsx' }),
};

export const purchaseOrderApi = {
  list: (params) => listFetch(`/purchase-orders${qs(params)}`),
  get: (id) => apiFetch(`/purchase-orders/${id}`),
  remaining: (id) => apiFetch(`/purchase-orders/${id}/remaining`),
  shortageCases: (id) => apiFetch(`/purchase-orders/${id}/shortage-cases`),
  createShortageCase: (id, body) => apiFetch(`/purchase-orders/${id}/shortage-cases`, { method: 'POST', body }),
  reviewShortageCase: (id, caseId, body) => apiFetch(`/purchase-orders/${id}/shortage-cases/${caseId}/review`, { method: 'POST', body }),
  completeShortageCase: (id, caseId, body) => apiFetch(`/purchase-orders/${id}/shortage-cases/${caseId}/complete`, { method: 'POST', body }),
  create: (body) => apiFetch('/purchase-orders', { method: 'POST', body }),
  update: (id, body) => apiFetch(`/purchase-orders/${id}`, { method: 'PUT', body }),
  submit: (id, body) => apiFetch(`/purchase-orders/${id}/submit`, { method: 'POST', body }),
  approve: (id, body) => apiFetch(`/purchase-orders/${id}/approve`, { method: 'POST', body }),
  reject: (id, body) => apiFetch(`/purchase-orders/${id}/reject`, { method: 'POST', body }),
  cancel: (id, body) => apiFetch(`/purchase-orders/${id}/cancel`, { method: 'POST', body }),
  history: (id) => apiFetch(`/purchase-orders/${id}/history`),
  attachments: (id) => apiFetch(`/purchase-orders/${id}/attachments`),
  uploadAttachment: (id, file) => uploadFile(`/purchase-orders/${id}/attachments`, file),
  downloadAttachment: (id, attId, filename) =>
    fetchFile(`/purchase-orders/${id}/attachments/${attId}/download`, { filename }),
  deleteAttachment: (id, attId, reason) =>
    apiFetch(`/purchase-orders/${id}/attachments/${attId}`, { method: 'DELETE', body: { reason } }),
};

export const salesOrderApi = {
  list: (params) => listFetch(`/sales-orders${qs(params)}`),
  get: (id) => apiFetch(`/sales-orders/${id}`),
  remaining: (id) => apiFetch(`/sales-orders/${id}/remaining`),
  create: (body) => apiFetch('/sales-orders', { method: 'POST', body }),
  update: (id, body) => apiFetch(`/sales-orders/${id}`, { method: 'PUT', body }),
  submit: (id, body) => apiFetch(`/sales-orders/${id}/submit`, { method: 'POST', body }),
  approve: (id, body) => apiFetch(`/sales-orders/${id}/approve`, { method: 'POST', body }),
  reject: (id, body) => apiFetch(`/sales-orders/${id}/reject`, { method: 'POST', body }),
  cancel: (id, body) => apiFetch(`/sales-orders/${id}/cancel`, { method: 'POST', body }),
  history: (id) => apiFetch(`/sales-orders/${id}/history`),
  attachments: (id) => apiFetch(`/sales-orders/${id}/attachments`),
  uploadAttachment: (id, file) => uploadFile(`/sales-orders/${id}/attachments`, file),
  downloadAttachment: (id, attId, filename) =>
    fetchFile(`/sales-orders/${id}/attachments/${attId}/download`, { filename }),
  deleteAttachment: (id, attId, reason) =>
    apiFetch(`/sales-orders/${id}/attachments/${attId}`, { method: 'DELETE', body: { reason } }),
};

export const invoiceApi = {
  list: (params) => listFetch(`/invoices${qs(params)}`),
  get: (id) => apiFetch(`/invoices/${id}`),
  unmatched: () => apiFetch('/invoices/unmatched'),
  linkableDocuments: (id) => apiFetch(`/invoices/${id}/linkable-documents`),
  create: (body) => apiFetch('/invoices', { method: 'POST', body }),
  update: (id, body) => apiFetch(`/invoices/${id}`, { method: 'PUT', body }),
  cancel: (id, body) => apiFetch(`/invoices/${id}/cancel`, { method: 'POST', body }),
  linkDocuments: (id, body) => apiFetch(`/invoices/${id}/documents`, { method: 'PUT', body }),
  history: (id) => apiFetch(`/invoices/${id}/history`),
  attachments: (id) => apiFetch(`/invoices/${id}/attachments`),
  uploadAttachment: (id, file) => uploadFile(`/invoices/${id}/attachments`, file),
  downloadAttachment: (id, attId, filename) =>
    fetchFile(`/invoices/${id}/attachments/${attId}/download`, { filename }),
  deleteAttachment: (id, attId, reason) =>
    apiFetch(`/invoices/${id}/attachments/${attId}`, { method: 'DELETE', body: { reason } }),
};

export const costingApi = {
  last: () => apiFetch('/costing-runs/last'),
  list: (params) => listFetch(`/costing-runs${qs(params)}`),
  get: (id) => apiFetch(`/costing-runs/${id}`),
  run: (body) => apiFetch('/costing-runs', { method: 'POST', body }),
};

async function postFile(path, body, { filename } = {}) {
  const res = await apiRequest(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  if (!res.ok) {
    let json = null;
    try {
      json = await res.json();
    } catch {
      // ignore
    }
    const e = json?.error;
    throw new ApiError(res.status, e?.code ?? 'HTTP_' + res.status, e?.message ?? 'Không thể tải tệp.', e?.details ?? []);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  if (filename) {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  } else {
    window.open(url, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
}

export const documentApi = {
  fieldDefinitions: (type) => apiFetch(`/document-fields/${type}`),
  createField: (type, body) => apiFetch(`/document-fields/${type}`, { method: 'POST', body }),
  activateField: (type, id, active) => apiFetch(`/document-fields/${type}/${id}`, { method: 'PUT', body: { active } }),
  fieldValues: (type, ids) => apiFetch(`/document-field-values/${type}/query`, { method: 'POST', body: { ids } }),
  saveDiscrepancyFields: (id, body) => apiFetch(`/discrepancy-field-values/${id}`, { method: 'PUT', body }),
  search: (params) => listFetch(`/documents/search${qs(params)}`),
  exportSearch: (params) => fetchFile(`/documents/search/export${qs(params)}`, { filename: 'tra-cuu-chung-tu.xlsx' }),
  references: (type, id) => apiFetch(`/documents/${type}/${id}/references`),
  creators: () => apiFetch('/documents/creators'),
  getColumnConfig: (screenKey) => apiFetch(`/list-column-configs/${screenKey}`),
  saveColumnConfig: (screenKey, columns) =>
    apiFetch(`/list-column-configs/${screenKey}`, { method: 'PUT', body: { columns } }),
  batchPrint: (ids, form) => postFile('/documents/batch-print', { ids, form }),
  exportExcel: (payload, filename = 'danh-sach.xlsx') =>
    postFile('/documents/export-excel', payload, { filename }),
};

export const dashboardApi = {
  overview: (month) => apiFetch(`/dashboard${qs({ month })}`),
  warehouse: (id, month) => apiFetch(`/dashboard/warehouse/${id}${qs({ month })}`),
};

export const reportApi = {
  printVoucher: (docId, form) =>
    fetchFile(`/documents/${docId}/print${qs({ form })}`),
  exportVoucher: (docId, form, docNo) =>
    fetchFile(`/documents/${docId}/print${qs({ form, format: 'xlsx' })}`, { filename: `${form}-${docNo}.xlsx` }),
  stockCardExport: (params, format) =>
    fetchFile(
      `/reports/stock-card${qs({ ...params, format })}`,
      format === 'xlsx' ? { filename: 'S12-DN.xlsx' } : {},
    ),
  inventorySummary: (params) => apiFetch(`/reports/inventory-summary${qs(params)}`),
  inventorySummaryExport: (params, format) =>
    fetchFile(
      `/reports/inventory-summary${qs({ ...params, format })}`,
      format === 'xlsx' ? { filename: 'Nhap-Xuat-Ton.xlsx' } : {},
    ),
  stockByLocation: (params) => apiFetch(`/reports/stock-by-location${qs({ ...params, format: 'json' })}`),
  stockByLocationSources: (params) => apiFetch(`/reports/stock-by-location/sources${qs(params)}`),
  stockByLocationExport: (params, format) =>
    fetchFile(
      `/reports/stock-by-location${qs({ ...params, format })}`,
      format === 'xlsx' ? { filename: `Ton-theo-vi-tri-${params.asOfDate || 'hien-tai'}.xlsx` } : {},
    ),
};

export const RECEIPT_STATUS = {
  not_received: { label: 'Chưa nhận', color: 'default' },
  partial: { label: 'Nhận một phần', color: 'orange' },
  received: { label: 'Đã nhận đủ', color: 'green' },
  closed_short: { label: 'Kết thúc, có phần không nhận', color: 'blue' },
};

export const DELIVERY_STATUS = {
  not_delivered: { label: 'Chưa ghi sổ xuất', color: 'default' },
  partial: { label: 'Đã ghi sổ xuất một phần', color: 'orange' },
  delivered: { label: 'Đã ghi sổ xuất đủ', color: 'blue' },
};

export const PAYMENT_STATUS = {
  unpaid: { label: 'Chưa thanh toán', color: 'default' },
  partial: { label: 'Thanh toán một phần', color: 'orange' },
  paid: { label: 'Đã thanh toán', color: 'green' },
};

export const INVOICE_STATUS = {
  active: { label: 'Hiệu lực', color: 'green' },
  cancelled: { label: 'Đã hủy', color: 'red' },
};

export const RECONCILIATION_STATUS = {
  unlinked: { label: 'Chưa liên kết', color: 'default' },
  matched: { label: 'Khớp', color: 'green' },
  mismatched: { label: 'Lệch', color: 'red' },
};

export const DOC_STATUS = {
  draft: { label: 'Nháp', color: 'default' },
  counting: { label: 'Đang kiểm kê', color: 'cyan' },
  pending_l1: { label: 'Chờ duyệt cấp 1', color: 'gold' },
  pending_l2: { label: 'Chờ duyệt cấp 2', color: 'processing' },
  approved: { label: 'Đã duyệt', color: 'blue' },
  posted: { label: 'Đã ghi sổ', color: 'green' },
  closed: { label: 'Đã đóng', color: 'purple' },
  cancelled: { label: 'Hủy', color: 'red' },
};

export const TRANSFER_STATUS = {
  in_transit: { label: 'Đang vận chuyển', color: 'orange' },
  received: { label: 'Đã nhận đủ', color: 'green' },
  discrepancy: { label: 'Có chênh lệch', color: 'red' },
};

export const STOCKTAKE_SCOPES = {
  warehouse: 'Toàn kho',
  item_group: 'Theo nhóm hàng',
  zone: 'Theo khu',
  bin: 'Theo ô',
};

export const APPROVAL_ACTION_LABELS = {
  submit: 'Gửi duyệt',
  approve: 'Duyệt',
  reject: 'Từ chối',
  unpost: 'Bỏ ghi sổ',
  cancel: 'Hủy phiếu',
};

export const AUDIT_ACTION_LABELS = {
  TEXT_ENCODING_CORRECTION: { label: 'Hiệu chỉnh văn bản', color: 'purple' },
  DOC_CREATE: { label: 'Lập phiếu', color: 'blue' },
  DOC_UPDATE: { label: 'Sửa phiếu', color: 'cyan' },
  DOC_SUBMIT: { label: 'Gửi duyệt', color: 'gold' },
  DOC_APPROVE_L1: { label: 'Duyệt cấp 1', color: 'lime' },
  DOC_APPROVE_L2: { label: 'Duyệt cấp 2 & Hoàn tất', color: 'green' },
  DOC_REJECT: { label: 'Từ chối', color: 'red' },
  DOC_UNPOST: { label: 'Bỏ ghi sổ', color: 'orange' },
  DOC_CANCEL: { label: 'Hủy phiếu', color: 'red' },
  DOC_ATTACHMENT_ADD: { label: 'Thêm đính kèm', color: 'purple' },
  DOC_ATTACHMENT_DELETE: { label: 'Gỡ đính kèm', color: 'magenta' },
  DOC_TRANSFER_RECEIVE: { label: 'Nhận chuyển kho', color: 'green' },
  DOC_AUTO_POST_STOCKTAKE: { label: 'Tự sinh từ kiểm kê', color: 'green' },
  PROD_ORDER_CLOSE: { label: 'Đóng lệnh SX', color: 'purple' },
  STOCKTAKE_SNAPSHOT: { label: 'Chụp tồn sổ sách', color: 'blue' },
  STOCKTAKE_COUNTS_UPDATE: { label: 'Cập nhật số đếm', color: 'cyan' },
  STOCKTAKE_COUNTS_IMPORT: { label: 'Nhập Excel số đếm', color: 'geekblue' },
  STOCKTAKE_ROUND_ASSIGN: { label: 'Phân công vòng đếm', color: 'blue' },
  STOCKTAKE_ROUND_RECORD: { label: 'Lưu lượt đếm hoặc xác minh', color: 'cyan' },
  STOCKTAKE_SEARCH_ASSIGN: { label: 'Giao tìm hàng', color: 'blue' },
  STOCKTAKE_SEARCH_REPORT: { label: 'Ghi kết quả tìm hàng', color: 'cyan' },
  STOCKTAKE_SEARCH_CONFIRM: { label: 'Xác nhận số cuối', color: 'geekblue' },
  STOCKTAKE_MINUTES_CREATE: { label: 'Lập biên bản xử lý', color: 'gold' },
  STOCKTAKE_MINUTES_CHECK: { label: 'Kế toán kiểm tra biên bản', color: 'blue' },
  STOCKTAKE_MINUTES_REJECT: { label: 'Từ chối biên bản', color: 'red' },
  STOCKTAKE_MINUTES_APPROVE: { label: 'Giám đốc duyệt và ghi sổ', color: 'green' },
  INVOICE_LINK_DOCS: { label: 'Liên kết phiếu kho', color: 'geekblue' },
  COSTING_RUN: { label: 'Tính giá xuất kho', color: 'blue' },
  PERIOD_LOCK: { label: 'Khóa sổ kỳ', color: 'red' },
  PERIOD_UNLOCK: { label: 'Mở khóa kỳ', color: 'orange' },
};

export const SYSTEM_ONLY_REASONS = new Set(['stocktake_surplus', 'stocktake_shortage', 'transfer_loss']);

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
      stocktake_surplus: 'Thừa kiểm kê',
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
      stocktake_shortage: 'Thiếu kiểm kê',
      transfer_loss: 'Hao hụt chuyển kho',
      other: 'Xuất khác',
    },
  },
  CK: {
    fn: 'INV_TRANSFER',
    title: 'Phiếu chuyển kho',
    route: '/warehouse/transfers',
    defaultReason: 'transfer',
    reasons: {
      transfer: 'Chuyển giữa hai kho',
      relocate: 'Chuyển vị trí trong kho',
    },
  },
  LR: {
    fn: 'INV_ASSEMBLY',
    title: 'Phiếu lắp ráp / tháo dỡ',
    route: '/warehouse/assembly',
    defaultReason: 'assembly',
    reasons: {
      assembly: 'Lắp ráp thành bộ',
      disassembly: 'Tháo dỡ bộ',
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
  LSX: {
    fn: 'PRODUCTION_ORDER',
    title: 'Lệnh sản xuất',
    route: '/warehouse/production',
    reasons: {},
  },
  KK: {
    fn: 'STOCKTAKE',
    title: 'Phiếu kiểm kê',
    route: '/warehouse/stocktake',
    reasons: {},
  },
  DMH: {
    fn: 'PURCHASE_ORDER',
    title: 'Đơn mua hàng',
    route: '/purchasing',
    reasons: {},
  },
  DBH: {
    fn: 'SALES_ORDER',
    title: 'Đơn bán hàng',
    route: '/sales',
    reasons: {},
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
