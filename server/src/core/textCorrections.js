import { getDb } from '../db/connection.js';

export function getTextCorrections(entity, entityId) {
  const rows = getDb().prepare(`
    SELECT field_path AS fieldPath, corrected_text AS correctedText
    FROM text_corrections
    WHERE entity = ? AND entity_id = ?
    ORDER BY id ASC
  `).all(entity, entityId);
  return new Map(rows.map((row) => [row.fieldPath, row.correctedText]));
}

export function getTextCorrection(entity, entityId, fieldPath) {
  return getDb().prepare(`
    SELECT corrected_text FROM text_corrections
    WHERE entity = ? AND entity_id = ? AND field_path = ?
    ORDER BY id DESC LIMIT 1
  `).pluck().get(entity, entityId, fieldPath) ?? null;
}

export function applyJsonTextCorrections(value, corrections, prefix) {
  if (!value || typeof value !== 'object') return value;
  const result = structuredClone(value);
  for (const [path, correctedText] of corrections) {
    if (!path.startsWith(`${prefix}.`)) continue;
    const parts = path.slice(prefix.length + 1).split('.');
    let target = result;
    for (const part of parts.slice(0, -1)) {
      if (target == null || typeof target !== 'object') break;
      target = target[Array.isArray(target) ? Number(part) : part];
    }
    if (target == null || typeof target !== 'object') continue;
    const last = parts.at(-1);
    if (Object.hasOwn(target, last)) target[last] = correctedText;
  }
  return result;
}
