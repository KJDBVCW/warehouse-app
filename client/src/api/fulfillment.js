import { apiFetch } from './client.js';

const picking = (id, suffix = '') => `/inventory-documents/${id}/picking${suffix}`;
const payments = (id, suffix = '') => `/sales-orders/${id}/payment-plan${suffix}`;
const post = (path, body) => apiFetch(path, { method: 'POST', body });

export const fulfillmentApi = {
  picking: (id) => apiFetch(picking(id)),
  assignPicking: (id, username) => post(picking(id, '/assign'), { username }),
  scanPicking: (id, body) => post(picking(id, '/scan'), body),
  confirmPicking: (id, body) => post(picking(id, '/confirm'), body),
  paymentPlan: (id) => apiFetch(payments(id)),
  configurePayment: (id, body) => apiFetch(payments(id), { method: 'PUT', body }),
  recordPayment: (id, stageId, body) => post(payments(id, `/stages/${stageId}/receipts`), body),
  approveException: (id, reason) => post(payments(id, '/delivery-exception'), { reason }),
};
