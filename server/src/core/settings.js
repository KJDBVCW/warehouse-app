import { getDb } from '../db/connection.js';
import { writeAudit } from './audit.js';

export const DEFAULT_SETTINGS = {
  po_underdelivery_tolerance_pct: 5,
  lot_expiry_warning_days: 30,
  production_over_issue_tolerance_pct: 5,
  password_min_length: 8,
  login_max_attempts: 5,
  login_lockout_minutes: 15,
  session_ttl_hours: 8,
};

function hasTable() {
  return Boolean(
    getDb()
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'system_settings'")
      .get()
  );
}

export function getSetting(key, fallback = undefined) {
  if (!hasTable()) return fallback ?? DEFAULT_SETTINGS[key];
  const row = getDb().prepare('SELECT value FROM system_settings WHERE key = ?').get(key);
  if (!row) return fallback ?? DEFAULT_SETTINGS[key];
  return row.value;
}

export function getNumberSetting(key, fallback = undefined) {
  const raw = getSetting(key, fallback);
  const num = Number(raw);
  if (Number.isFinite(num)) return num;
  return fallback ?? DEFAULT_SETTINGS[key] ?? 0;
}

export function getAllSettings() {
  if (!hasTable()) {
    return Object.entries(DEFAULT_SETTINGS).map(([key, value]) => ({
      key,
      value: String(value),
      description: '',
      updatedAt: null,
    }));
  }
  const rows = getDb()
    .prepare('SELECT key, value, description, updated_by AS updatedBy, updated_at AS updatedAt FROM system_settings ORDER BY key')
    .all();
  return rows;
}

export function updateSettings(updates, actor, ip) {
  const db = getDb();
  const keys = Object.keys(updates).filter((k) => Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, k));
  if (!keys.length) return getAllSettings();
  return db.transaction(() => {
    const before = {};
    const after = {};
    const upsert = db.prepare(
      `INSERT INTO system_settings (key, value, updated_by, updated_at)
       VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
       ON CONFLICT(key) DO UPDATE SET
         value = excluded.value,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`
    );
    for (const k of keys) {
      before[k] = getSetting(k);
      const val = String(updates[k]);
      upsert.run(k, val, actor?.id ?? null);
      after[k] = val;
    }
    writeAudit({
      userId: actor?.id ?? null,
      action: 'UPDATE_SYSTEM_SETTINGS',
      entity: 'system_settings',
      entityId: 0,
      before,
      after,
      ip,
    });
    return getAllSettings();
  })();
}
