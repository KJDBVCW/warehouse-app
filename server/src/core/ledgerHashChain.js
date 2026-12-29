import crypto from 'node:crypto';
import { getDb } from '../db/connection.js';
import { writeAudit } from './audit.js';

export const GENESIS_HASH = '0'.repeat(64);

function normalizeText(value) {
  if (value === null || value === undefined) return null;
  return String(value).normalize('NFC');
}

function sha256Hex(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * Chuỗi JSON chuẩn hóa cố định thứ tự khóa + chuẩn hóa Unicode NFC cho 1 dòng sự kiện sổ kho bất biến.
 */
export function canonicalEventPayload(ev, chainSeq, prevHash) {
  return JSON.stringify({
    chain_seq: chainSeq,
    prev_hash: prevHash,
    event_type: normalizeText(ev.event_type),
    ledger_id: ev.ledger_id ?? null,
    ref_ledger_id: ev.ref_ledger_id ?? null,
    document_id: ev.document_id,
    line_id: ev.line_id,
    posting_date: normalizeText(ev.posting_date),
    period_ym: Number(ev.period_ym),
    warehouse_id: ev.warehouse_id,
    bin_id: ev.bin_id,
    item_id: ev.item_id,
    lot_id: ev.lot_id ?? null,
    qty_in_milli: ev.qty_in_milli,
    qty_out_milli: ev.qty_out_milli,
    unit_cost: ev.unit_cost,
    value_in: ev.value_in,
    value_out: ev.value_out,
    value_in_delta: ev.value_in_delta,
    value_out_delta: ev.value_out_delta,
    cost_source: normalizeText(ev.cost_source),
    actor_user_id: ev.actor_user_id ?? null,
    occurred_at: normalizeText(ev.occurred_at),
    reason: normalizeText(ev.reason ?? ''),
    before_json: normalizeText(ev.before_json ?? null),
    after_json: normalizeText(ev.after_json ?? null),
  });
}

export function computeEventRowHash(ev, chainSeq, prevHash) {
  return sha256Hex(canonicalEventPayload(ev, chainSeq, prevHash));
}

/**
 * Tính Merkle Root từ danh sách mã băm (hex) theo thứ tự chuỗi.
 */
export function computeMerkleRoot(hashes) {
  if (!hashes.length) return GENESIS_HASH;
  let level = [...hashes];
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i];
      const right = level[i + 1] ?? left;
      next.push(sha256Hex(`${left}:${right}`));
    }
    level = next;
  }
  return level[0];
}

function upsertHead(db, headSeq, headHash, rowCount) {
  db.prepare(
    `INSERT INTO stock_ledger_chain_head (id, head_seq, head_hash, row_count, updated_at)
     VALUES (1, ?, ?, ?, datetime('now'))
     ON CONFLICT(id) DO UPDATE SET
       head_seq = excluded.head_seq,
       head_hash = excluded.head_hash,
       row_count = excluded.row_count,
       updated_at = excluded.updated_at`,
  ).run(headSeq, headHash, rowCount);
}

function getCurrentHead(db) {
  const head = db.prepare('SELECT head_seq, head_hash, row_count, updated_at FROM stock_ledger_chain_head WHERE id = 1').get();
  if (head) return head;
  return { head_seq: 0, head_hash: GENESIS_HASH, row_count: 0, updated_at: null };
}

/**
 * Khi nâng cấp CSDL đã có dòng stock_ledger từ trước migration 054 (chưa có sự kiện nào trong stock_ledger_events),
 * tự động khởi tạo mốc sự kiện POST ban đầu theo thứ tự id ASC để chuỗi hợp lệ ngay khi nâng cấp.
 */
export function bootstrapLedgerEventsIfNeeded(db = getDb()) {
  const eventCount = db.prepare('SELECT COUNT(*) FROM stock_ledger_events').pluck().get();
  if (eventCount > 0) return false;
  const legacyRows = db.prepare('SELECT * FROM stock_ledger ORDER BY id ASC').all();
  if (!legacyRows.length) return false;

  const updLedger = db.prepare('UPDATE stock_ledger SET chain_seq = ?, prev_hash = ?, row_hash = ? WHERE id = ?');
  db.transaction(() => {
    for (const row of legacyRows) {
      const appended = appendEventRow(db, {
        event_type: 'POST',
        ledger_id: row.id,
        ref_ledger_id: null,
        document_id: row.document_id,
        line_id: row.line_id,
        posting_date: row.posting_date,
        period_ym: Number(row.period_ym),
        warehouse_id: row.warehouse_id,
        bin_id: row.bin_id,
        item_id: row.item_id,
        lot_id: row.lot_id ?? null,
        qty_in_milli: row.qty_in_milli,
        qty_out_milli: row.qty_out_milli,
        unit_cost: row.unit_cost,
        value_in: row.value_in,
        value_out: row.value_out,
        value_in_delta: row.value_in,
        value_out_delta: row.value_out,
        cost_source: row.cost_source,
        actor_user_id: null,
        occurred_at: row.created_at ?? new Date().toISOString(),
        reason: 'Khởi tạo chuỗi sự kiện sổ kho từ dữ liệu đã ghi sổ trước GĐ36',
        before_json: null,
        after_json: JSON.stringify({
          ledgerId: row.id,
          documentId: row.document_id,
          lineId: row.line_id,
          qtyInMilli: row.qty_in_milli,
          qtyOutMilli: row.qty_out_milli,
          unitCost: row.unit_cost,
          valueIn: row.value_in,
          valueOut: row.value_out,
          costSource: row.cost_source,
        }),
      });
      updLedger.run(appended.chainSeq, appended.prevHash, appended.rowHash, row.id);
    }
  })();
  return true;
}

function appendEventRow(db, ev) {
  const head = getCurrentHead(db);
  const nextSeq = head.head_seq + 1;
  const prevHash = head.head_hash;
  const occurredAt = ev.occurred_at ?? new Date().toISOString();
  const fullEv = { ...ev, occurred_at: occurredAt };
  const rowHash = computeEventRowHash(fullEv, nextSeq, prevHash);

  const { lastInsertRowid } = db
    .prepare(
      `INSERT INTO stock_ledger_events
        (chain_seq, event_type, ledger_id, ref_ledger_id, document_id, line_id,
         posting_date, period_ym, warehouse_id, bin_id, item_id, lot_id,
         qty_in_milli, qty_out_milli, unit_cost, value_in, value_out,
         value_in_delta, value_out_delta, cost_source,
         actor_user_id, occurred_at, reason, before_json, after_json, prev_hash, row_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      nextSeq,
      fullEv.event_type,
      fullEv.ledger_id ?? null,
      fullEv.ref_ledger_id ?? null,
      fullEv.document_id,
      fullEv.line_id,
      fullEv.posting_date,
      Number(fullEv.period_ym),
      fullEv.warehouse_id,
      fullEv.bin_id,
      fullEv.item_id,
      fullEv.lot_id ?? null,
      fullEv.qty_in_milli ?? 0,
      fullEv.qty_out_milli ?? 0,
      fullEv.unit_cost ?? 0,
      fullEv.value_in ?? 0,
      fullEv.value_out ?? 0,
      fullEv.value_in_delta ?? 0,
      fullEv.value_out_delta ?? 0,
      fullEv.cost_source,
      fullEv.actor_user_id ?? null,
      occurredAt,
      normalizeText(fullEv.reason ?? ''),
      fullEv.before_json ?? null,
      fullEv.after_json ?? null,
      prevHash,
      rowHash,
    );

  upsertHead(db, nextSeq, rowHash, head.row_count + 1);
  return { id: Number(lastInsertRowid), chainSeq: nextSeq, prevHash, rowHash, occurredAt };
}

/**
 * 1. Ghi nhận dòng POST mới vào sổ sự kiện bất biến (không bao giờ sửa đè hay xóa).
 * Đồng thời lưu thông tin hash chain tương ứng lên dòng stock_ledger vừa tạo.
 */
export function appendPostLedgerEvent(ledgerId, { userId = null, reason = 'Ghi sổ chứng từ' } = {}, db = getDb()) {
  const row = db.prepare('SELECT * FROM stock_ledger WHERE id = ?').get(ledgerId);
  if (!row) return null;
  const eventCount = db.prepare('SELECT COUNT(*) FROM stock_ledger_events').pluck().get();
  if (eventCount === 0) {
    const totalLedger = db.prepare('SELECT COUNT(*) FROM stock_ledger').pluck().get();
    if (totalLedger > 1) {
      bootstrapLedgerEventsIfNeeded(db);
      return db.prepare('SELECT chain_seq AS chainSeq, prev_hash AS prevHash, row_hash AS rowHash FROM stock_ledger_events WHERE ledger_id = ?').get(ledgerId);
    }
  }

  const afterSnapshot = {
    ledgerId: row.id,
    documentId: row.document_id,
    lineId: row.line_id,
    warehouseId: row.warehouse_id,
    binId: row.bin_id,
    itemId: row.item_id,
    lotId: row.lot_id ?? null,
    qtyInMilli: row.qty_in_milli,
    qtyOutMilli: row.qty_out_milli,
    unitCost: row.unit_cost,
    valueIn: row.value_in,
    valueOut: row.value_out,
    costSource: row.cost_source,
  };

  const appended = appendEventRow(db, {
    event_type: 'POST',
    ledger_id: row.id,
    ref_ledger_id: null,
    document_id: row.document_id,
    line_id: row.line_id,
    posting_date: row.posting_date,
    period_ym: row.period_ym,
    warehouse_id: row.warehouse_id,
    bin_id: row.bin_id,
    item_id: row.item_id,
    lot_id: row.lot_id ?? null,
    qty_in_milli: row.qty_in_milli,
    qty_out_milli: row.qty_out_milli,
    unit_cost: row.unit_cost,
    value_in: row.value_in,
    value_out: row.value_out,
    value_in_delta: row.value_in,
    value_out_delta: row.value_out,
    cost_source: row.cost_source,
    actor_user_id: userId,
    reason,
    before_json: null,
    after_json: JSON.stringify(afterSnapshot),
  });

  db.prepare('UPDATE stock_ledger SET chain_seq = ?, prev_hash = ?, row_hash = ? WHERE id = ?')
    .run(appended.chainSeq, appended.prevHash, appended.rowHash, ledgerId);

  return appended;
}

/**
 * 2. Bỏ ghi sổ hợp lệ: KHÔNG xóa sự kiện cũ và KHÔNG niêm phong lại mất dấu vết.
 * Tạo các dòng đảo (UNPOST_REVERSAL) liên kết chứng từ gốc + ghi audit_logs trong cùng transaction.
 */
export function appendUnpostReversalEvents(entries, { docId, docNo = '', userId = null, reason = '', ip = null } = {}, db = getDb()) {
  if (!entries.length) return null;
  const beforeHead = getCurrentHead(db);
  const appendedList = [];

  for (const e of entries) {
    const beforeSnap = {
      ledgerId: e.id,
      documentId: e.document_id,
      lineId: e.line_id,
      qtyInMilli: e.qty_in_milli,
      qtyOutMilli: e.qty_out_milli,
      unitCost: e.unit_cost,
      valueIn: e.value_in,
      valueOut: e.value_out,
      costSource: e.cost_source,
    };
    const afterSnap = {
      reversedLedgerId: e.id,
      documentId: e.document_id,
      lineId: e.line_id,
      qtyInMilli: e.qty_out_milli,
      qtyOutMilli: e.qty_in_milli,
      unitCost: e.unit_cost,
      valueIn: e.value_out,
      valueOut: e.value_in,
      costSource: e.cost_source,
    };

    const appended = appendEventRow(db, {
      event_type: 'UNPOST_REVERSAL',
      ledger_id: null,
      ref_ledger_id: e.id,
      document_id: e.document_id,
      line_id: e.line_id,
      posting_date: e.posting_date,
      period_ym: e.period_ym,
      warehouse_id: e.warehouse_id,
      bin_id: e.bin_id,
      item_id: e.item_id,
      lot_id: e.lot_id ?? null,
      qty_in_milli: e.qty_out_milli,
      qty_out_milli: e.qty_in_milli,
      unit_cost: e.unit_cost,
      value_in: e.value_out,
      value_out: e.value_in,
      value_in_delta: -e.value_in,
      value_out_delta: -e.value_out,
      cost_source: e.cost_source,
      actor_user_id: userId,
      reason: reason || `Bỏ ghi sổ chứng từ ${docNo}`,
      before_json: JSON.stringify(beforeSnap),
      after_json: JSON.stringify(afterSnap),
    });
    appendedList.push({ refLedgerId: e.id, ...appended, before: beforeSnap, after: afterSnap });
  }

  const afterHead = getCurrentHead(db);
  writeAudit({
    userId,
    action: 'LEDGER_CHAIN_APPEND',
    entity: 'stock_ledger_events',
    entityId: docId,
    before: {
      eventType: 'UNPOST_REVERSAL',
      documentId: docId,
      docNo,
      headSeq: beforeHead.head_seq,
      headHash: beforeHead.head_hash,
      rows: appendedList.map((x) => x.before),
    },
    after: {
      eventType: 'UNPOST_REVERSAL',
      documentId: docId,
      docNo,
      reason: reason || `Bỏ ghi sổ chứng từ ${docNo}`,
      headSeq: afterHead.head_seq,
      headHash: afterHead.head_hash,
      appendedCount: appendedList.length,
      rows: appendedList.map((x) => x.after),
    },
    ip,
  });

  return { beforeHead, afterHead, events: appendedList };
}

/**
 * 3. Tính giá lại hợp lệ: KHÔNG sửa đè sự kiện cũ và KHÔNG niêm phong lại mất dấu vết.
 * Tạo các sự kiện điều chỉnh giá (COST_ADJUST) ghi rõ trước/sau + hash chain cũ/mới + audit_logs.
 */
export function appendCostAdjustEvents(changes, { runId = null, userId = null, reason = '', ip = null } = {}, db = getDb()) {
  if (!changes.length) return null;
  const beforeHead = getCurrentHead(db);
  const appendedList = [];

  for (const { before, after } of changes) {
    const beforeSnap = {
      ledgerId: before.id,
      unitCost: before.unit_cost,
      valueIn: before.value_in,
      valueOut: before.value_out,
      costSource: before.cost_source,
    };
    const afterSnap = {
      ledgerId: before.id,
      unitCost: after.unitCost,
      valueIn: after.valueIn,
      valueOut: after.valueOut,
      costSource: after.costSource ?? 'costing',
    };

    const appended = appendEventRow(db, {
      event_type: 'COST_ADJUST',
      ledger_id: before.id,
      ref_ledger_id: before.id,
      document_id: before.document_id,
      line_id: before.line_id,
      posting_date: before.posting_date,
      period_ym: before.period_ym,
      warehouse_id: before.warehouse_id,
      bin_id: before.bin_id,
      item_id: before.item_id,
      lot_id: before.lot_id ?? null,
      qty_in_milli: 0,
      qty_out_milli: 0,
      unit_cost: after.unitCost,
      value_in: after.valueIn,
      value_out: after.valueOut,
      value_in_delta: after.valueIn - before.value_in,
      value_out_delta: after.valueOut - before.value_out,
      cost_source: after.costSource ?? 'costing',
      actor_user_id: userId,
      reason: reason || `Điều chỉnh giá bình quân cuối kỳ${runId ? ` (lần tính #${runId})` : ''}`,
      before_json: JSON.stringify(beforeSnap),
      after_json: JSON.stringify(afterSnap),
    });

    appendedList.push({ refLedgerId: before.id, ...appended, before: beforeSnap, after: afterSnap });
  }

  const afterHead = getCurrentHead(db);
  writeAudit({
    userId,
    action: 'LEDGER_CHAIN_APPEND',
    entity: 'stock_ledger_events',
    entityId: runId ?? appendedList[0]?.id ?? null,
    before: {
      eventType: 'COST_ADJUST',
      costingRunId: runId,
      headSeq: beforeHead.head_seq,
      headHash: beforeHead.head_hash,
      rows: appendedList.map((x) => x.before),
    },
    after: {
      eventType: 'COST_ADJUST',
      costingRunId: runId,
      reason: reason || `Điều chỉnh giá bình quân cuối kỳ${runId ? ` (lần tính #${runId})` : ''}`,
      headSeq: afterHead.head_seq,
      headHash: afterHead.head_hash,
      appendedCount: appendedList.length,
      rows: appendedList.map((x) => x.after),
    },
    ip,
  });

  return { beforeHead, afterHead, events: appendedList };
}

/**
 * Xác minh toàn vẹn toàn bộ sổ sự kiện bất biến stock_ledger_events và đối chiếu chéo với stock_ledger.
 */
export function verifyStockLedgerHashChain(db = getDb(), { expectedHeadHash = null, expectedRowCount = null } = {}) {
  bootstrapLedgerEventsIfNeeded(db);
  const events = db.prepare('SELECT * FROM stock_ledger_events ORDER BY id ASC').all();
  const head = db.prepare('SELECT head_seq, head_hash, row_count, updated_at FROM stock_ledger_chain_head WHERE id = 1').get() ?? null;
  const activeLedgerCount = db.prepare('SELECT COUNT(*) FROM stock_ledger').pluck().get();
  const issues = [];

  let prevHash = GENESIS_HASH;
  let expectedSeq = 0;
  const hashes = [];

  for (const ev of events) {
    expectedSeq += 1;

    if (ev.chain_seq == null || !ev.prev_hash || !ev.row_hash) {
      issues.push({
        type: 'MISSING_HASH',
        eventId: ev.id,
        documentId: ev.document_id,
        expectedSeq,
        actualSeq: ev.chain_seq ?? null,
        message: `Sự kiện sổ kho #${ev.id} thiếu thông tin hash chain.`,
      });
      prevHash = ev.row_hash ?? prevHash;
      continue;
    }

    if (ev.chain_seq !== expectedSeq) {
      issues.push({
        type: 'SEQUENCE_MISMATCH',
        eventId: ev.id,
        documentId: ev.document_id,
        expectedSeq,
        actualSeq: ev.chain_seq,
        message: `Sự kiện sổ kho #${ev.id} sai thứ tự chuỗi (kỳ vọng seq=${expectedSeq}, thực tế seq=${ev.chain_seq}) — dấu hiệu xóa hoặc đổi thứ tự dòng.`,
      });
    }

    if (ev.prev_hash !== prevHash) {
      issues.push({
        type: 'PREV_HASH_MISMATCH',
        eventId: ev.id,
        documentId: ev.document_id,
        expectedSeq,
        actualSeq: ev.chain_seq,
        expectedPrevHash: prevHash,
        actualPrevHash: ev.prev_hash,
        message: `Sự kiện sổ kho #${ev.id} (seq=${ev.chain_seq}) đứt liên kết prev_hash với dòng liền trước.`,
      });
    }

    const recomputed = computeEventRowHash(ev, ev.chain_seq, ev.prev_hash);
    if (recomputed !== ev.row_hash) {
      issues.push({
        type: 'ROW_HASH_MISMATCH',
        eventId: ev.id,
        documentId: ev.document_id,
        expectedSeq,
        actualSeq: ev.chain_seq,
        expectedHash: recomputed,
        actualHash: ev.row_hash,
        message: `Sự kiện sổ kho #${ev.id} (seq=${ev.chain_seq}, ${ev.event_type}) bị sửa dữ liệu sau khi ghi nhận.`,
      });
    }

    hashes.push(ev.row_hash);
    prevHash = ev.row_hash;
  }

  const computedHeadHash = events.length ? prevHash : GENESIS_HASH;
  const merkleRoot = computeMerkleRoot(hashes);

  if (head) {
    if (head.row_count !== events.length || head.head_seq !== expectedSeq || head.head_hash !== computedHeadHash) {
      issues.push({
        type: 'HEAD_MISMATCH',
        expectedRowCount: head.row_count,
        actualRowCount: events.length,
        expectedHeadSeq: head.head_seq,
        actualHeadSeq: expectedSeq,
        expectedHeadHash: head.head_hash,
        actualHeadHash: computedHeadHash,
        message: 'Đầu chuỗi sự kiện sổ kho không khớp bảng neo stock_ledger_chain_head (dấu hiệu xóa dòng cuối hoặc cắt cụt dữ liệu).',
      });
    }
  } else if (events.length > 0) {
    issues.push({
      type: 'HEAD_MISSING',
      actualRowCount: events.length,
      message: 'Thiếu bản ghi neo đầu chuỗi stock_ledger_chain_head.',
    });
  }

  // Đối chiếu chéo tổng hợp giữa sổ sự kiện bất biến stock_ledger_events và bảng tồn sổ kho stock_ledger
  const evTotals = db
    .prepare(
      `SELECT COALESCE(SUM(qty_in_milli - qty_out_milli), 0) AS net_qty,
              COALESCE(SUM(value_in_delta), 0) AS total_val_in,
              COALESCE(SUM(value_out_delta), 0) AS total_val_out
       FROM stock_ledger_events`,
    )
    .get();
  const ledgerTotals = db
    .prepare(
      `SELECT COALESCE(SUM(qty_in_milli - qty_out_milli), 0) AS net_qty,
              COALESCE(SUM(value_in), 0) AS total_val_in,
              COALESCE(SUM(value_out), 0) AS total_val_out
       FROM stock_ledger`,
    )
    .get();

  if (
    evTotals.net_qty !== ledgerTotals.net_qty ||
    evTotals.total_val_in !== ledgerTotals.total_val_in ||
    evTotals.total_val_out !== ledgerTotals.total_val_out
  ) {
    issues.push({
      type: 'LEDGER_EVENT_BALANCE_MISMATCH',
      eventsTotals: evTotals,
      stockLedgerTotals: ledgerTotals,
      message: 'Tổng số lượng hoặc giá trị giữa bảng stock_ledger và sổ sự kiện bất biến stock_ledger_events không khớp (dấu hiệu sửa/xóa trực tiếp stock_ledger).',
    });
  }

  if (expectedHeadHash && computedHeadHash !== expectedHeadHash) {
    issues.push({
      type: 'EXTERNAL_ANCHOR_MISMATCH',
      expectedHeadHash,
      actualHeadHash: computedHeadHash,
      message: 'Mã băm đầu chuỗi hiện tại không khớp mã neo đối chiếu bên ngoài.',
    });
  }
  if (expectedRowCount !== null && expectedRowCount !== undefined && events.length !== Number(expectedRowCount)) {
    issues.push({
      type: 'EXTERNAL_ANCHOR_MISMATCH',
      expectedRowCount: Number(expectedRowCount),
      actualRowCount: events.length,
      message: 'Số sự kiện sổ kho hiện tại không khớp số dòng neo đối chiếu bên ngoài.',
    });
  }

  return {
    valid: issues.length === 0,
    totalRows: events.length,
    totalEvents: events.length,
    activeLedgerRows: activeLedgerCount,
    headSeq: expectedSeq,
    headHash: computedHeadHash,
    merkleRoot,
    anchor: head
      ? {
          headSeq: head.head_seq,
          headHash: head.head_hash,
          rowCount: head.row_count,
          updatedAt: head.updated_at,
        }
      : null,
    issues,
  };
}
