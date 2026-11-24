/**
 * Lỗi nghiệp vụ có mã. Mã quy tắc theo SRS (ví dụ BR03_NEGATIVE_STOCK)
 * để giao diện báo đúng lý do.
 */
export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (message, details) => new AppError(400, 'BAD_REQUEST', message, details);
export const unauthorized = (message = 'Bạn chưa đăng nhập.') => new AppError(401, 'UNAUTHORIZED', message);
export const forbidden = (message = 'Bạn không có quyền thực hiện thao tác này.') =>
  new AppError(403, 'FORBIDDEN', message);
export const notFound = (message = 'Không tìm thấy.') => new AppError(404, 'NOT_FOUND', message);
export const conflict = (message, code = 'CONFLICT') => new AppError(409, code, message);
export const ruleViolation = (code, message, details) => new AppError(422, code, message, details);
