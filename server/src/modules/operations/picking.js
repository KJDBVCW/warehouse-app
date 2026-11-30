import { getDb } from '../../db/connection.js';
import { normalizeUsername } from '../../core/username.js';
import { writeAudit } from '../../core/audit.js';
import { forbidden, notFound, ruleViolation } from '../../core/errors/index.js';
import { hasPermission } from '../../core/permissions/index.js';
import { toMilli } from '../../core/qty.js';
import { assertWarehouseAccess } from '../../core/warehouseScope.js';
import { findActiveUserById } from '../auth/repository.js';

const db = getDb;
const supported = (doc) => doc?.doc_type === 'XK' && doc.source_id &&
  ((doc.source_type === 'DBH' && doc.reason === 'sales') || (doc.source_type === 'LSX' && doc.reason === 'production_material'));
const now = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const code = (value) => String(value ?? '').trim().toUpperCase();

function getDocument(id, actor) {
  const doc = db().prepare('SELECT * FROM inventory_documents WHERE id = ?').get(id);
  if (!supported(doc)) throw notFound('Không tìm thấy phiếu xuất bán hoặc phiếu cấp nguyên liệu.');
  if (!hasPermission(actor, 'INV_ISSUE', 'view') && !hasPermission(actor, 'INV_ISSUE', 'approve')) throw forbidden();
  assertWarehouseAccess(actor, doc.warehouse_id);
  return doc;
}

function linesFor(id) {
  return db().prepare(`SELECT l.id, l.line_no AS lineNo, l.source_line_id AS sourceLineId, l.item_id AS itemId,
      i.code AS itemCode, i.name AS itemName, i.lot_tracked AS lotTracked, l.lot_id AS lotId, o.lot_no AS lotNo,
      l.bin_id AS binId, b.code AS binCode, b.status AS binStatus, w.code AS warehouseCode, l.qty_milli AS qtyMilli,
      l.base_qty_milli AS baseQtyMilli, u.code AS unitCode
    FROM inventory_document_lines l
    JOIN inventory_documents d ON d.id = l.document_id JOIN warehouses w ON w.id = d.warehouse_id
    JOIN items i ON i.id = l.item_id JOIN units u ON u.id = l.unit_id
    LEFT JOIN lots o ON o.id = l.lot_id LEFT JOIN bins b ON b.id = l.bin_id
    WHERE l.document_id = ? ORDER BY l.line_no`).all(id);
}

function checkFor(id) {
  return db().prepare('SELECT * FROM picking_checks WHERE document_id = ?').get(id);
}

function isRequired(doc) {
  return !!db().prepare('SELECT 1 FROM picking_sources WHERE source_type = ? AND source_id = ?')
    .get(doc.source_type, doc.source_id);
}

function checkMatches(doc, check, lines) {
  return check?.snapshot_json === JSON.stringify([doc.source_type, doc.source_id, doc.warehouse_id, lines]);
}

export function getPicking(id, actor) {
  const doc = getDocument(id, actor);
  const lines = linesFor(id);
  const check = checkFor(id);
  const valid = checkMatches(doc, check, lines);
  const scans = check ? db().prepare(`SELECT s.id, s.line_id AS lineId, s.location_code AS locationCode, s.item_code AS itemCode,
      s.lot_code AS lotCode, s.qty_milli AS qtyMilli, s.rejection, s.scanned_at AS scannedAt, u.full_name AS actorName,
      s.revision FROM picking_scans s JOIN users u ON u.id = s.actor_id WHERE s.document_id = ? ORDER BY s.id DESC`).all(id) : [];
  const userName = (userId) => userId ? db().prepare('SELECT full_name FROM users WHERE id = ?').pluck().get(userId) : null;
  const lastResult = new Map();
  if (valid) for (const scan of scans) {
    if (scan.revision === check.revision && !lastResult.has(scan.lineId)) lastResult.set(scan.lineId, !scan.rejection);
  }
  const sourceTable = doc.source_type === 'DBH' ? 'sales_orders' : 'production_orders';
  const sourceNo = db().prepare(`SELECT doc_no FROM ${sourceTable} WHERE id = ?`).pluck().get(doc.source_id);
  return { sourceNo, required: isRequired(doc), revision: check?.revision ?? null, stale: !!check && !valid,
    checkedAt: valid ? check.checked_at : null, handedTo: valid ? check.handed_to : null,
    workerName: userName(check?.worker_id), checkerName: valid ? userName(check.checker_id) : null,
    canAssign: doc.status === 'draft' && hasPermission(actor, 'INV_ISSUE', 'approve'),
    canScan: doc.status === 'draft' && valid && !check.checked_at && check.worker_id === actor.id,
    canConfirm: doc.status === 'draft' && valid && !check.checked_at && check.worker_id !== actor.id &&
      hasPermission(actor, 'INV_ISSUE', 'approve') && lines.length > 0 && lines.every((line) => lastResult.get(line.id)),
    lines: lines.map((line) => ({ ...line, accepted: lastResult.get(line.id) === true })), scans };
}

export function assignPicking(id, username, actor, ip) {
  if (!hasPermission(actor, 'INV_ISSUE', 'approve')) throw forbidden('Chỉ người có quyền duyệt xuất kho được giao soạn.');
  return db().transaction(() => {
    const doc = getDocument(id, actor);
    if (doc.status !== 'draft') throw ruleViolation('PICKING_NOT_DRAFT', 'Chỉ giao soạn đối với phiếu xuất nháp.');
    const before = checkFor(id);
    const lines = linesFor(id);
    if (before?.checked_at && checkMatches(doc, before, lines)) {
      throw ruleViolation('PICKING_ALREADY_CHECKED', 'Phiếu này đã kiểm soạn.');
    }
    if (!lines.length || lines.some((line) => !line.binId || (line.lotTracked && !line.lotId))) {
      throw ruleViolation('PICKING_INCOMPLETE_LINES', 'Chọn ô lấy và lô bắt buộc trên các dòng, rồi lưu phiếu nháp trước khi giao soạn.');
    }
    const uid = db().prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE').pluck().get(normalizeUsername(username));
    const worker = findActiveUserById(uid ?? 0);
    if (!worker || !hasPermission(worker, 'INV_ISSUE', 'view')) throw ruleViolation('PICKING_WORKER', 'Kiểm tra tài khoản và quyền xem phiếu xuất của người soạn.');
    assertWarehouseAccess(worker, doc.warehouse_id);
    const revision = (before?.revision ?? 0) + 1;
    db().prepare('INSERT OR IGNORE INTO picking_sources (source_type, source_id) VALUES (?, ?)').run(doc.source_type, doc.source_id);
    db().prepare(`INSERT INTO picking_checks (document_id, revision, snapshot_json, worker_id) VALUES (?, ?, ?, ?)
      ON CONFLICT(document_id) DO UPDATE SET revision=excluded.revision, snapshot_json=excluded.snapshot_json,
      worker_id=excluded.worker_id, checker_id=NULL, handed_to=NULL, checked_at=NULL`)
      .run(id, revision, JSON.stringify([doc.source_type, doc.source_id, doc.warehouse_id, lines]), worker.id);
    writeAudit({ userId: actor.id, ip, action: 'PICKING_ASSIGN', entity: 'inventory_documents', entityId: id,
      before: before ? { revision: before.revision, workerId: before.worker_id } : null, after: { revision, workerId: worker.id } });
    return getPicking(id, actor);
  })();
}

export function scanPicking(id, input, actor, ip) {
  return db().transaction(() => {
    const doc = getDocument(id, actor);
    const detail = getPicking(id, actor);
    if (!detail.canScan || detail.revision !== input.revision) throw forbidden('Phiên soạn không còn hiệu lực hoặc không thuộc tài khoản này.');
    const line = detail.lines.find((row) => row.id === input.lineId);
    if (!line) throw notFound('Không tìm thấy dòng cần soạn.');
    const actual = [input.locationCode, input.itemCode, input.lotCode].map(code);
    const qty = toMilli(input.qty);
    const lot = line.lotId ? db().prepare('SELECT status, exp_date FROM lots WHERE id = ?').get(line.lotId) : null;
    const stock = db().prepare('SELECT qty_milli FROM stock_balances WHERE warehouse_id = ? AND item_id = ? AND bin_id = ? AND lot_id IS ?')
      .pluck().get(doc.warehouse_id, line.itemId, line.binId, line.lotId);
    const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
    let rejection = null;
    if (![code(line.binCode), `LOC:${code(line.warehouseCode)}/${code(line.binCode)}`].includes(actual[0])) rejection = 'Sai ô lấy hàng.';
    else if (line.binStatus !== 'active') rejection = 'Ô lấy hàng đang bị khóa hoặc ngừng sử dụng.';
    else if (![code(line.itemCode), `ITM:${code(line.itemCode)}`].includes(actual[1])) rejection = 'Sai mã hàng.';
    else if (![code(line.lotNo), ...(line.lotId ? [`LOT:${code(line.itemCode)}/${code(line.lotNo)}`] : [])].includes(actual[2])) rejection = 'Sai số lô.';
    else if (lot && (lot.status !== 'available' || (lot.exp_date && lot.exp_date < today))) rejection = 'Lô không khả dụng hoặc đã hết hạn.';
    else if (qty !== line.qtyMilli) rejection = 'Số lượng quét phải bằng số lượng của dòng đã lưu.';
    else if ((stock ?? 0) < line.baseQtyMilli) rejection = 'Tồn tại ô và lô đã chọn không đủ.';
    db().prepare(`INSERT INTO picking_scans (document_id,revision,line_id,actor_id,location_code,item_code,lot_code,qty_milli,rejection)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(id, input.revision, line.id, actor.id, ...actual, qty, rejection);
    writeAudit({ userId: actor.id, ip, action: rejection ? 'PICKING_SCAN_REJECT' : 'PICKING_SCAN_OK', entity: 'inventory_documents',
      entityId: id, after: { lineId: line.id, revision: input.revision, rejection } });
    return { accepted: !rejection, rejection, picking: getPicking(id, actor) };
  })();
}

export function confirmPicking(id, input, actor, ip) {
  return db().transaction(() => {
    const detail = getPicking(id, actor);
    if (!detail.canConfirm || detail.revision !== input.revision) {
      throw ruleViolation('PICKING_NOT_READY', 'Cần quét đúng tất cả dòng. Người kiểm bàn giao phải khác người soạn và có quyền duyệt xuất kho.');
    }
    db().prepare(`UPDATE picking_checks SET checker_id = ?, handed_to = ?, checked_at = ${now} WHERE document_id = ?`)
      .run(actor.id, input.handedTo, id);
    writeAudit({ userId: actor.id, ip, action: 'PICKING_CONFIRM', entity: 'inventory_documents', entityId: id,
      after: { revision: input.revision, handedTo: input.handedTo } });
    return getPicking(id, actor);
  })();
}

export function assertPickingReady(doc) {
  if (!supported(doc) || !isRequired(doc)) return;
  const check = checkFor(doc.id);
  if (!check?.checked_at || !checkMatches(doc, check, linesFor(doc.id))) {
    throw ruleViolation('PICKING_REQUIRED', 'Cần hoàn tất soạn và kiểm bàn giao theo phiên bản hiện tại của phiếu xuất.');
  }
}
