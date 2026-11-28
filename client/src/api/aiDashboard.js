import { apiFetch } from './client.js';

const qs = (params = {}) => {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
  });
  const s = sp.toString();
  return s ? `?${s}` : '';
};

export const aiApi = {
  suggestions: () => apiFetch('/ai/suggestions'),
  search: (q) => apiFetch('/ai/search', { method: 'POST', body: { q } }),
};

export const dashboardApi = {
  overview: (params) => apiFetch(`/dashboard/overview${qs(params)}`),
  warehouseCharts: (params) => apiFetch(`/dashboard/warehouse-charts${qs(params)}`),
};

export const documentSearchApi = {
  search: (params) => apiFetch(`/documents/search${qs(params)}`, { raw: true }),
};
