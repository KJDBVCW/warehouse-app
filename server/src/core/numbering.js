import { getDb } from '../db/connection.js';
import { badRequest } from './errors/index.js';

/** Tiền tố số chứng từ (BR06) + phiếu vận hành GĐ10 (HH: hàng hư hỏng, BG: bàn giao ca, CG: chuyến giao hàng). */
export const DOC_PREFIXES = ['NK', 'XK', 'CK', 'LR', 'KK', 'DK', 'LSX', 'DMH', 'DBH', 'HH', 'BG', 'CG', 'PT', 'PC', 'BC', 'BN', 'SDQ', 'SDN', 'KQ', 'DCNH',
  'BGH', 'HDM', 'HDB', 'GGM', 'GGB'];

/**
 * Cấp số chứng từ tiếp theo, dạng NK2026-00001: tiền tố + năm của ngày chứng từ + số thứ tự 5 chữ số.
 * Gọi bên trong transaction lưu chứng từ để số không bị nhảy khi lưu lỗi.
 */
export function nextDocNumber(prefix, docDate) {
  if (!DOC_PREFIXES.includes(prefix)) throw new Error(`Tiền tố chứng từ không hợp lệ: ${prefix}`);
  const year = Number(String(docDate ?? '').slice(0, 4));
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw badRequest('Ngày chứng từ không hợp lệ.');
  const value = getDb()
    .prepare(
      `INSERT INTO doc_sequences (prefix, year, current_value) VALUES (?, ?, 1)
       ON CONFLICT (prefix, year) DO UPDATE SET current_value = current_value + 1
       RETURNING current_value`,
    )
    .pluck()
    .get(prefix, year);
  return `${prefix}${year}-${String(value).padStart(5, '0')}`;
}
