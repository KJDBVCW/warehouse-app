/** Lỗi trả về từ API theo định dạng { error: { code, message, details } } */
export class ApiError extends Error {
  constructor(status, code, message, details = []) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let sessionRevision = 0;
export const sessionExpiredEvent = 'warehouse-session-expired';

export function markSessionChanged() {
  sessionRevision += 1;
}

export async function apiRequest(path, options) {
  const revision = sessionRevision;
  const response = await fetch(`/api${path}`, { credentials: 'include', ...options });
  if (response.status === 401 && !path.startsWith('/auth/') && revision === sessionRevision) {
    window.dispatchEvent(new Event(sessionExpiredEvent));
  }
  return response;
}

export async function apiFetch(path, { method = 'GET', body, signal } = {}) {
  const res = await apiRequest(path, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    // phản hồi không phải JSON
  }
  if (!res.ok) {
    const e = json?.error;
    throw new ApiError(res.status, e?.code ?? 'HTTP_' + res.status, e?.message ?? 'Không kết nối được máy chủ.', e?.details ?? []);
  }
  return json?.data;
}

/** Chuyển details của ApiError thành lỗi cho Form của Ant Design. */
export function toFormErrors(err) {
  return (err?.details ?? []).filter((d) => d.field).map((d) => ({ name: d.field.split('.'), errors: [d.message] }));
}
