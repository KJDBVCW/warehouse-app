import { getDb } from '../db/connection.js';
import { badRequest, ruleViolation } from './errors/index.js';

const DATE_RE = /^(\d{4})-(\d{2})-\d{2}$/;

function mapPeriod(r) {
  return {
    id: r.id,
    year: r.year,
    month: r.month,
    lockStatus: r.lock_status,
    costingStatus: r.costing_status,
    lastCostedAt: r.last_costed_at,
    lockedAt: r.locked_at,
    lockedBy: r.locked_by_name ?? null,
  };
}

/** Tạo đủ 12 kỳ tháng của một năm nếu chưa có. */
export function ensureYear(year) {
  const insert = getDb().prepare('INSERT OR IGNORE INTO periods (year, month) VALUES (?, ?)');
  getDb().transaction(() => {
    for (let m = 1; m <= 12; m++) insert.run(year, m);
  })();
}

export function listPeriods(year) {
  ensureYear(year);
  return getDb()
    .prepare(
      `SELECT p.*, u.full_name AS locked_by_name FROM periods p LEFT JOIN users u ON u.id = p.locked_by
       WHERE p.year = ? ORDER BY p.month`,
    )
    .all(year)
    .map(mapPeriod);
}

export function getPeriodByDate(date) {
  const m = DATE_RE.exec(date ?? '');
  if (!m) throw badRequest('Ngày không hợp lệ (định dạng YYYY-MM-DD).');
  const year = Number(m[1]);
  const month = Number(m[2]);
  ensureYear(year);
  return mapPeriod(getDb().prepare('SELECT * FROM periods WHERE year = ? AND month = ?').get(year, month));
}

/** BR08: không lập, sửa, duyệt hay ghi sổ chứng từ có ngày trong kỳ đã khóa. */
export function assertPeriodOpen(date) {
  const p = getPeriodByDate(date);
  if (p.lockStatus === 'locked') {
    throw ruleViolation('BR08_PERIOD_LOCKED', `Kỳ ${String(p.month).padStart(2, '0')}/${p.year} đã khóa sổ.`);
  }
  return p;
}
