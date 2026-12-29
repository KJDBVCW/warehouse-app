import { apiFetch, apiRequest, ApiError } from './client.js';

/** Ghép query string, bỏ giá trị rỗng. */
export function qs(params = {}) {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') s.set(k, v);
  }
  const str = s.toString();
  return str ? `?${str}` : '';
}

/** apiFetch cho API danh sách: trả nguyên { data, page, pageSize, total }. */
async function listFetch(path) {
  const res = await apiRequest(path);
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const e = json?.error;
    throw new ApiError(res.status, e?.code ?? 'HTTP_' + res.status, e?.message ?? 'Lỗi tải dữ liệu.', e?.details ?? []);
  }
  return json;
}

export const adminApi = {
  permissionCatalog: () => apiFetch('/permission-catalog'),

  listUsers: (params) => listFetch(`/users${qs(params)}`),
  createUser: (body) => apiFetch('/users', { method: 'POST', body }),
  updateUser: (id, body) => apiFetch(`/users/${id}`, { method: 'PUT', body }),
  resetPassword: (id, newPassword) => apiFetch(`/users/${id}/reset-password`, { method: 'POST', body: { newPassword } }),

  listRoles: () => apiFetch('/roles'),
  getRole: (id) => apiFetch(`/roles/${id}`),
  updateRoleDetails: (id, body) => apiFetch(`/roles/${id}`, { method: 'PUT', body }),
  setRolePermissions: (id, permissions) => apiFetch(`/roles/${id}/permissions`, { method: 'PUT', body: { permissions } }),

  approvalConfigs: () => apiFetch('/approval-configs'),
  saveApprovalConfigs: (items, modes) => apiFetch('/approval-configs', { method: 'PUT', body: { items, modes } }),

  auditLogs: (params) => listFetch(`/audit-logs${qs(params)}`),
  auditActions: () => apiFetch('/audit-logs/actions'),
  stockLedgerIntegrity: (params) => apiFetch(`/audit-logs/stock-ledger-integrity${qs(params)}`),
  listLedgerCheckpoints: () => apiFetch('/audit-logs/ledger-checkpoints'),
  createLedgerCheckpoint: (body) => apiFetch('/audit-logs/ledger-checkpoints', { method: 'POST', body }),
  verifyLedgerCheckpoint: (body) => apiFetch('/audit-logs/ledger-checkpoints/verify', { method: 'POST', body }),

  company: () => apiFetch('/company-info'),
  saveCompany: (body) => apiFetch('/company-info', { method: 'PUT', body }),

  backups: () => apiFetch('/backups'),
  completeBackups: () => apiFetch('/complete-backups'),
  createCompleteBackup: () => apiFetch('/complete-backups', { method: 'POST' }),
  rehearseCompleteBackup: (name) => apiFetch(`/complete-backups/${encodeURIComponent(name)}/rehearse`, { method: 'POST' }),
  createBackup: () => apiFetch('/backups', { method: 'POST' }),
  restoreBackup: (name) => apiFetch(`/backups/${encodeURIComponent(name)}/restore`, { method: 'POST' }),

  periods: (year) => apiFetch(`/periods${qs({ year })}`),
  lockPeriod: (id) => apiFetch(`/periods/${id}/lock`, { method: 'POST' }),
  unlockPeriod: (id, comment) => apiFetch(`/periods/${id}/unlock`, { method: 'POST', body: { comment } }),
};
