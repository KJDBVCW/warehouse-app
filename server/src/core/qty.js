/**
 * Số lượng lưu dạng số nguyên × 1000 (tối đa 3 chữ số lẻ) để tránh sai số khi cộng dồn.
 * API nhận và trả số thập phân bình thường.
 */
export const toMilli = (v) => (v === null || v === undefined || v === '' ? null : Math.round(Number(v) * 1000));
export const fromMilli = (v) => (v === null || v === undefined ? null : v / 1000);
