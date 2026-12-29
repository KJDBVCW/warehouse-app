import { getDb } from '../db/connection.js';
import { badRequest, notFound, ruleViolation } from './errors/index.js';
import { writeAudit } from './audit.js';
import { createLedgerCheckpoint } from './ledgerCheckpoints.js';
import { isCalendarDate } from './calendarDate.js';
import { assertNoCostingInProgress } from './posting/index.js';

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

function pad2(n) {
  return String(n).padStart(2, '0');
}

function mapPeriod(r, latestLockedId = null) {
  return {
    id: r.id,
    year: r.year,
    month: r.month,
    lockStatus: r.lock_status,
    costingStatus: r.costing_status,
    lastCostedAt: r.last_costed_at,
    lockedAt: r.locked_at,
    lockedBy: r.locked_by_name ?? null,
    isLatestLocked: latestLockedId !== null && r.id === latestLockedId,
  };
}

function getLatestLockedPeriod() {
  return getDb()
    .prepare("SELECT id, year, month FROM periods WHERE lock_status = 'locked' ORDER BY year DESC, month DESC LIMIT 1")
    .get();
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
  const latestLocked = getLatestLockedPeriod();
  return getDb()
    .prepare(
      `SELECT p.*, u.full_name AS locked_by_name FROM periods p LEFT JOIN users u ON u.id = p.locked_by
       WHERE p.year = ? ORDER BY p.month`,
    )
    .all(year)
    .map((r) => mapPeriod(r, latestLocked?.id ?? null));
}

export function getPeriodById(id) {
  const latestLocked = getLatestLockedPeriod();
  const row = getDb()
    .prepare(
      `SELECT p.*, u.full_name AS locked_by_name FROM periods p LEFT JOIN users u ON u.id = p.locked_by WHERE p.id = ?`,
    )
    .get(id);
  return row ? mapPeriod(row, latestLocked?.id ?? null) : null;
}

export function getPeriodByDate(date) {
  if (!isCalendarDate(date)) throw badRequest('Ngày không hợp lệ (định dạng YYYY-MM-DD).');
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  ensureYear(year);
  const latestLocked = getLatestLockedPeriod();
  return mapPeriod(
    getDb().prepare('SELECT * FROM periods WHERE year = ? AND month = ?').get(year, month),
    latestLocked?.id ?? null,
  );
}

/** BR08: không lập, sửa, duyệt hay ghi sổ chứng từ có ngày trong kỳ đã khóa. */
export function assertPeriodOpen(date) {
  const p = getPeriodByDate(date);
  if (p.lockStatus === 'locked') {
    throw ruleViolation('BR08_PERIOD_LOCKED', `Kỳ ${pad2(p.month)}/${p.year} đã khóa sổ.`);
  }
  return p;
}

/**
 * GĐ6 – MH29: Khóa sổ kỳ tháng.
 * - Chỉ khóa kỳ đã tính giá (`costing_status = 'costed'`, không `not_costed` / `needs_recost`).
 * - Khóa theo thứ tự: không khóa tháng M khi tháng trước đó (có phát sinh trên `stock_ledger`) chưa khóa.
 * - Tồn cuối kỳ khóa trong `period_item_costs` là tồn đầu kỳ sau.
 */
export function lockPeriod(periodId, actor, ip) {
  assertNoCostingInProgress();
  const db = getDb();
  const raw = db.prepare('SELECT * FROM periods WHERE id = ?').get(periodId);
  if (!raw) throw notFound('Không tìm thấy kỳ kế toán.');

  if (raw.lock_status === 'locked') {
    throw ruleViolation('PERIOD_ALREADY_LOCKED', `Kỳ ${pad2(raw.month)}/${raw.year} đã được khóa sổ trước đó.`);
  }
  if (raw.costing_status !== 'costed') {
    const statusText = raw.costing_status === 'needs_recost' ? 'cần tính giá lại' : 'chưa tính giá xuất kho';
    throw ruleViolation(
      'BR-P1_PERIOD_NOT_COSTED',
      `Kỳ ${pad2(raw.month)}/${raw.year} đang ở trạng thái ${statusText}. Phải chạy tính giá xuất kho trước khi khóa sổ.`,
    );
  }

  const periodYm = raw.year * 100 + raw.month;

  // Kiểm tra không có phiếu kiểm kê chưa hoàn tất trong kỳ
  const hasStocktakes = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'stocktakes'").get();
  if (hasStocktakes) {
    const mStart = `${raw.year}-${pad2(raw.month)}-01`;
    const lastDay = new Date(Date.UTC(raw.year, raw.month, 0)).getUTCDate();
    const mEnd = `${raw.year}-${pad2(raw.month)}-${pad2(lastDay)}`;
    const pendingSt = db
      .prepare(
        `SELECT doc_no FROM stocktakes
         WHERE status IN ('draft', 'counting', 'pending_l1', 'pending_l2')
           AND posting_date >= ? AND posting_date <= ?
         LIMIT 1`,
      )
      .get(mStart, mEnd);
    if (pendingSt) {
      throw ruleViolation(
        'BR-C1_STOCKTAKE_PENDING',
        `Kỳ ${pad2(raw.month)}/${raw.year} còn phiếu kiểm kê chưa hoàn tất (${pendingSt.doc_no}), không thể khóa sổ.`,
      );
    }
  }

  // Khóa theo thứ tự: kiểm tra các tháng trước có phát sinh trên sổ kho đã khóa hết chưa
  const hasLedger = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'stock_ledger'").get();
  if (hasLedger) {
    const unlockedPrev = db
      .prepare(
        `SELECT DISTINCT sl.period_ym
         FROM stock_ledger sl
         LEFT JOIN periods prev ON prev.year = (sl.period_ym / 100) AND prev.month = (sl.period_ym % 100)
         WHERE sl.period_ym < ? AND COALESCE(prev.lock_status, 'open') <> 'locked'
         ORDER BY sl.period_ym ASC
         LIMIT 1`,
      )
      .get(periodYm);
    if (unlockedPrev) {
      const py = Math.floor(unlockedPrev.period_ym / 100);
      const pm = unlockedPrev.period_ym % 100;
      throw ruleViolation(
        'BR-P2_PREVIOUS_PERIOD_NOT_LOCKED',
        `Không thể khóa kỳ ${pad2(raw.month)}/${raw.year} vì kỳ trước có phát sinh (${pad2(pm)}/${py}) chưa được khóa sổ.`,
      );
    }
  }

  const before = {
    year: raw.year,
    month: raw.month,
    lockStatus: raw.lock_status,
    costingStatus: raw.costing_status,
  };

  let checkpoint = null;
  db.transaction(() => {
    db.prepare(`UPDATE periods SET lock_status = 'locked', locked_at = ${NOW}, locked_by = ? WHERE id = ?`).run(
      actor.id,
      periodId,
    );
    writeAudit({
      userId: actor.id,
      action: 'PERIOD_LOCK',
      entity: 'periods',
      entityId: periodId,
      before,
      after: {
        year: raw.year,
        month: raw.month,
        lockStatus: 'locked',
        costingStatus: raw.costing_status,
      },
      ip,
    });
    const cp = createLedgerCheckpoint(
      {
        checkpointType: 'period_lock',
        label: `Khóa sổ kỳ ${pad2(raw.month)}/${raw.year}`,
        periodYm: `${raw.year}-${pad2(raw.month)}`,
        reason: `Tự động xuất mốc hash khi khóa sổ kỳ ${pad2(raw.month)}/${raw.year}`,
      },
      actor,
      ip,
      db,
    );
    checkpoint = cp.checkpoint;
  })();

  return { ...getPeriodById(periodId), checkpoint };
}

/**
 * GĐ6 – MH29: Mở khóa kỳ đã khóa.
 * - Chỉ mở khóa được kỳ đã khóa gần nhất (tháng/năm lớn nhất trong các kỳ đang khóa).
 * - Bắt buộc nhập lý do (`BR-D2_REASON_REQUIRED`).
 */
export function unlockPeriod(periodId, rawReason, actor, ip) {
  assertNoCostingInProgress();
  const db = getDb();
  const raw = db.prepare('SELECT * FROM periods WHERE id = ?').get(periodId);
  if (!raw) throw notFound('Không tìm thấy kỳ kế toán.');

  if (raw.lock_status !== 'locked') {
    throw ruleViolation('PERIOD_NOT_LOCKED', `Kỳ ${pad2(raw.month)}/${raw.year} đang mở, không cần mở khóa.`);
  }

  const reason = String(rawReason ?? '').trim();
  if (!reason) {
    throw ruleViolation('BR-D2_REASON_REQUIRED', 'Bắt buộc nhập lý do khi mở khóa sổ kỳ.', [
      { field: 'comment', message: 'Bắt buộc nhập lý do mở khóa sổ.' },
    ]);
  }

  const latest = getLatestLockedPeriod();
  if (latest && latest.id !== raw.id) {
    throw ruleViolation(
      'BR-P3_ONLY_LATEST_LOCKED_CAN_UNLOCK',
      `Chỉ được mở khóa kỳ đã khóa gần nhất (${pad2(latest.month)}/${latest.year}). Phải mở khóa ngược thứ tự từ kỳ gần nhất.`,
    );
  }

  const before = {
    year: raw.year,
    month: raw.month,
    lockStatus: raw.lock_status,
    costingStatus: raw.costing_status,
  };

  db.transaction(() => {
    db.prepare("UPDATE periods SET lock_status = 'open', locked_at = NULL, locked_by = NULL WHERE id = ?").run(periodId);
    writeAudit({
      userId: actor.id,
      action: 'PERIOD_UNLOCK',
      entity: 'periods',
      entityId: periodId,
      before,
      after: {
        year: raw.year,
        month: raw.month,
        lockStatus: 'open',
        costingStatus: raw.costing_status,
        comment: reason,
      },
      ip,
    });
  })();

  return getPeriodById(periodId);
}
