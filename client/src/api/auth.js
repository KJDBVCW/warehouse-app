import { apiFetch } from './client.js';

export const authApi = {
  me: () => apiFetch('/auth/me'),
  login: (username, password) => apiFetch('/auth/login', { method: 'POST', body: { username, password } }),
  logout: () => apiFetch('/auth/logout', { method: 'POST' }),
  changePassword: (currentPassword, newPassword) =>
    apiFetch('/auth/change-password', { method: 'POST', body: { currentPassword, newPassword } }),
  updateProfile: (body) => apiFetch('/auth/profile', { method: 'PUT', body }),
  securityInfo: () => apiFetch('/auth/security'),
  logoutAll: () => apiFetch('/auth/logout-all', { method: 'POST' }),
};
