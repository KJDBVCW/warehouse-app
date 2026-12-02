import ExcelJS from 'exceljs';
import { excelDate, excelFormats, formatWorksheet } from '../../core/exportWorkbook.js';
import { getDb } from '../../db/connection.js';
import { badRequest, notFound, ruleViolation } from '../../core/errors/index.js';
import { writeAudit } from '../../core/audit.js';
import { fromMilli, toMilli } from '../../core/qty.js';
import { nextDocNumber } from '../../core/numbering.js';
import { allowedWarehouseIds, assertWarehouseAccess } from '../../core/warehouseScope.js';
import { assertTripDeliveryClearance, getDeliveryClearance } from './deliveryPayments.js';
import { recordDeliveryReceipt, tripLinesSql, listShortageResolutionsByTripIds, createDeliveryShortageResolution } from './deliveryReceipts.js';

const db = () => getDb();
const NOW_SQL = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

function whScopeClause(actor, alias = 'warehouse_id', filterWhId = null) {
  if (filterWhId) {
    assertWarehouseAccess(actor, filterWhId);
    return { sql: `${alias} = ?`, params: [filterWhId] };
  }
  const allowed = allowedWarehouseIds(actor);
  if (allowed === null) return { sql: '1 = 1', params: [] };
  if (allowed.length === 0) return { sql: '1 = 0', params: [] };
  return { sql: `${alias} IN (${allowed.map(() => '?').join(',')})`, params: allowed };
}

// =========================================================================
// 1. KIỂM TRA NHIỆT ĐỘ & ĐỘ ẨM THEO KHU (Tuần 7)
// =========================================================================

export function listEnvChecks(filters, actor) {
  const scope = whScopeClause(actor, 'e.warehouse_id', filters.warehouseId);
  const where = [scope.sql];
  const params = [...scope.params];
  if (filters.zoneId) {
    where.push('e.zone_id = ?');
    params.push(filters.zoneId);
  }
  if (filters.from) {
    where.push('e.check_date >= ?');
    params.push(filters.from);
  }
  if (filters.to) {
    where.push('e.check_date <= ?');
    params.push(filters.to);
  }
  if (filters.outOfRangeOnly) where.push('e.is_out_of_range = 1');

  return db()
    .prepare(
      `SELECT e.*, w.code AS warehouse_code, w.name AS warehouse_name,
              z.code AS zone_code, z.name AS zone_name, z.design_temp_max, z.design_humidity_max,
              u.full_name AS checked_by_name
       FROM warehouse_env_checks e
       JOIN warehouses w ON w.id = e.warehouse_id
       JOIN zones z ON z.id = e.zone_id
       JOIN users u ON u.id = e.checked_by
       WHERE ${where.join(' AND ')}
       ORDER BY e.check_date DESC, e.id DESC
       LIMIT 300`,
    )
    .all(...params)
    .map((r) => ({
      id: r.id,
      warehouseId: r.warehouse_id,
      warehouseCode: r.warehouse_code,
      warehouseName: r.warehouse_name,
      zoneId: r.zone_id,
      zoneCode: r.zone_code,
      zoneName: r.zone_name,
      designTempMax: r.design_temp_max ?? null,
      designHumidityMax: r.design_humidity_max ?? null,
      checkDate: r.check_date,
      shift: r.shift,
      temperature: r.temperature,
      humidity: r.humidity,
      isOutOfRange: !!r.is_out_of_range,
      alertMessage: r.alert_message,
      note: r.note,
      checkedBy: r.checked_by,
      checkedByName: r.checked_by_name,
      checkedAt: r.checked_at,
    }));
}

export function createEnvCheck(input, actor, ip) {
  assertWarehouseAccess(actor, input.warehouseId);
  const zone = db()
    .prepare('SELECT id, warehouse_id, code, name, design_temp_max, design_humidity_max FROM zones WHERE id = ?')
    .get(input.zoneId);
  if (!zone || zone.warehouse_id !== input.warehouseId) {
    throw badRequest('Khu không thuộc kho đã chọn.');
  }

  // So sánh tự động với ngưỡng thiết kế của khu (hoặc kho nếu khu không đặt riêng)
  const wh = db().prepare('SELECT design_temp_max, design_humidity_max FROM warehouses WHERE id = ?').get(input.warehouseId);
  const maxTemp = zone.design_temp_max ?? wh?.design_temp_max ?? null;
  const maxHum = zone.design_humidity_max ?? wh?.design_humidity_max ?? null;

  const alerts = [];
  if (input.temperature != null && maxTemp != null && input.temperature > maxTemp) {
    alerts.push(`Nhiệt độ ${input.temperature}°C vượt ngưỡng khu ${zone.code} (≤ ${maxTemp}°C)`);
  }
  if (input.humidity != null && maxHum != null && input.humidity > maxHum) {
    alerts.push(`Độ ẩm ${input.humidity}% vượt ngưỡng khu ${zone.code} (≤ ${maxHum}%)`);
  }
  const isOut = alerts.length > 0 ? 1 : 0;
  const alertMessage = alerts.join('; ');

  const id = db().transaction(() => {
    const res = db()
      .prepare(
        `INSERT INTO warehouse_env_checks
           (warehouse_id, zone_id, check_date, shift, temperature, humidity, is_out_of_range, alert_message, note, checked_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.warehouseId,
        input.zoneId,
        input.checkDate,
        input.shift,
        input.temperature ?? null,
        input.humidity ?? null,
        isOut,
        alertMessage,
        input.note,
        actor.id,
      );
    const createdId = Number(res.lastInsertRowid);
    writeAudit({
      userId: actor.id,
      action: 'OPS_ENV_CHECK_CREATE',
      entity: 'warehouse_env_checks',
      entityId: createdId,
      after: { ...input, isOutOfRange: !!isOut, alertMessage },
      ip,
    });
    return createdId;
  })();

  return listEnvChecks({ warehouseId: input.warehouseId }, actor).find((r) => r.id === id);
}

// =========================================================================
// 2. CHECKLIST AN TOÀN KHO & PCCC (Tuần 7)
// =========================================================================

export function listSafetyChecks(filters, actor) {
  const scope = whScopeClause(actor, 's.warehouse_id', filters.warehouseId);
  const where = [scope.sql];
  const params = [...scope.params];
  if (filters.from) {
    where.push('s.check_date >= ?');
    params.push(filters.from);
  }
  if (filters.to) {
    where.push('s.check_date <= ?');
    params.push(filters.to);
  }
  if (filters.overallStatus) {
    where.push('s.overall_status = ?');
    params.push(filters.overallStatus);
  }

  return db()
    .prepare(
      `SELECT s.*, w.code AS warehouse_code, w.name AS warehouse_name, u.full_name AS checked_by_name
       FROM warehouse_safety_checks s
       JOIN warehouses w ON w.id = s.warehouse_id
       JOIN users u ON u.id = s.checked_by
       WHERE ${where.join(' AND ')}
       ORDER BY s.check_date DESC, s.id DESC
       LIMIT 300`,
    )
    .all(...params)
    .map((r) => ({
      id: r.id,
      warehouseId: r.warehouse_id,
      warehouseCode: r.warehouse_code,
      warehouseName: r.warehouse_name,
      checkDate: r.check_date,
      shift: r.shift,
      aisleClear: !!r.aisle_clear,
      fireSafetyOk: !!r.fire_safety_ok,
      stackingOk: !!r.stacking_ok,
      housekeepingOk: !!r.housekeeping_ok,
      overallStatus: r.overall_status,
      findings: r.findings,
      actionPlan: r.action_plan,
      actionStatus: r.action_status,
      actionOwner: r.action_owner,
      actionDueDate: r.action_due_date,
      closureNote: r.closure_note,
      closedBy: r.closed_by,
      closedAt: r.closed_at,
      checkedBy: r.checked_by,
      checkedByName: r.checked_by_name,
      checkedAt: r.checked_at,
    }));
}

export function createSafetyCheck(input, actor, ip) {
  assertWarehouseAccess(actor, input.warehouseId);
  const overallStatus =
    input.aisleClear && input.fireSafetyOk && input.stackingOk && input.housekeepingOk ? 'pass' : 'fail';

  const id = db().transaction(() => {
    const res = db()
      .prepare(
        `INSERT INTO warehouse_safety_checks
           (warehouse_id, check_date, shift, aisle_clear, fire_safety_ok, stacking_ok, housekeeping_ok, overall_status,
            findings, action_plan, action_status, action_owner, action_due_date, checked_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.warehouseId,
        input.checkDate,
        input.shift,
        input.aisleClear ? 1 : 0,
        input.fireSafetyOk ? 1 : 0,
        input.stackingOk ? 1 : 0,
        input.housekeepingOk ? 1 : 0,
        overallStatus,
        input.findings,
        input.actionPlan,
        overallStatus === 'fail' ? 'open' : 'not_required',
        input.actionOwner,
        input.actionDueDate ?? null,
        actor.id,
      );
    const createdId = Number(res.lastInsertRowid);
    writeAudit({
      userId: actor.id,
      action: 'OPS_SAFETY_CHECK_CREATE',
      entity: 'warehouse_safety_checks',
      entityId: createdId,
      after: { ...input, overallStatus },
      ip,
    });
    return createdId;
  })();

  return listSafetyChecks({ warehouseId: input.warehouseId }, actor).find((r) => r.id === id);
}

export function updateSafetyAction(id, input, actor, ip) {
  const cur = db().prepare('SELECT * FROM warehouse_safety_checks WHERE id = ?').get(id);
  if (!cur) throw notFound('Không tìm thấy phiếu kiểm tra an toàn.');
  assertWarehouseAccess(actor, cur.warehouse_id);
  if (cur.overall_status !== 'fail' || cur.action_status === 'not_required') {
    throw ruleViolation('BR-OPS_SAFETY_ACTION', 'Phiếu đạt không có hành động khắc phục cần cập nhật.');
  }
  if (cur.action_status === 'closed') {
    throw ruleViolation('BR-OPS_SAFETY_ACTION_CLOSED', 'Hành động đã đóng; cần lập phiếu kiểm tra mới nếu phát sinh lại.');
  }
  if (input.status === 'in_progress' && cur.action_status !== 'open' && cur.action_status !== 'in_progress') {
    throw ruleViolation('BR-OPS_SAFETY_ACTION', 'Trạng thái hành động không hợp lệ.');
  }

  db().transaction(() => {
    db().prepare(`UPDATE warehouse_safety_checks SET action_status = ?, closure_note = ?,
      closed_by = ?, closed_at = ? WHERE id = ?`).run(
      input.status,
      input.status === 'closed' ? input.closureNote : '',
      input.status === 'closed' ? actor.id : null,
      input.status === 'closed' ? new Date().toISOString() : null,
      id,
    );
    writeAudit({
      userId: actor.id,
      action: input.status === 'closed' ? 'OPS_SAFETY_ACTION_CLOSE' : 'OPS_SAFETY_ACTION_PROGRESS',
      entity: 'warehouse_safety_checks',
      entityId: id,
      before: { actionStatus: cur.action_status, closureNote: cur.closure_note },
      after: { actionStatus: input.status, closureNote: input.status === 'closed' ? input.closureNote : '' },
      ip,
    });
  })();
  return listSafetyChecks({ warehouseId: cur.warehouse_id }, actor).find((row) => row.id === id);
}

// =========================================================================
// 3. HÀNG HƯ HỎNG / PHÂN LOẠI HÀNG LỖI (Tuần 7)
// =========================================================================

export function listDamageReports(filters, actor) {
  const scope = whScopeClause(actor, 'd.warehouse_id', filters.warehouseId);
  const where = [scope.sql];
  const params = [...scope.params];
  if (filters.status) {
    where.push('d.status = ?');
    params.push(filters.status);
  }
  if (filters.severity) {
    where.push('d.severity = ?');
    params.push(filters.severity);
  }

  return db()
    .prepare(
      `SELECT d.*, w.code AS warehouse_code, w.name AS warehouse_name,
              b.code AS bin_code, i.code AS item_code, i.name AS item_name, u.code AS unit_code,
              lt.lot_no, lt.status AS lot_status,
              rep.full_name AS reported_by_name, resv.full_name AS resolved_by_name,
              td.doc_no AS linked_transfer_doc_no
       FROM warehouse_damage_reports d
       JOIN warehouses w ON w.id = d.warehouse_id
       LEFT JOIN bins b ON b.id = d.bin_id
       JOIN items i ON i.id = d.item_id
       JOIN units u ON u.id = i.base_unit_id
       LEFT JOIN lots lt ON lt.id = d.lot_id
       JOIN users rep ON rep.id = d.reported_by
       LEFT JOIN users resv ON resv.id = d.resolved_by
       LEFT JOIN inventory_documents td ON td.id = d.linked_transfer_doc_id
       WHERE ${where.join(' AND ')}
       ORDER BY d.id DESC
       LIMIT 300`,
    )
    .all(...params)
    .map((r) => ({
      id: r.id,
      docNo: r.doc_no,
      warehouseId: r.warehouse_id,
      warehouseCode: r.warehouse_code,
      warehouseName: r.warehouse_name,
      binId: r.bin_id ?? null,
      binCode: r.bin_code ?? null,
      itemId: r.item_id,
      itemCode: r.item_code,
      itemName: r.item_name,
      unitCode: r.unit_code,
      lotId: r.lot_id ?? null,
      lotNo: r.lot_no ?? null,
      lotStatus: r.lot_status ?? null,
      damagedQty: fromMilli(r.damaged_qty_milli),
      severity: r.severity,
      defectType: r.defect_type,
      note: r.note,
      lotQuarantined: !!r.lot_quarantined,
      status: r.status,
      resolutionNote: r.resolution_note,
      linkedTransferDocId: r.linked_transfer_doc_id ?? null,
      linkedTransferDocNo: r.linked_transfer_doc_no ?? null,
      reportedBy: r.reported_by,
      reportedByName: r.reported_by_name,
      reportedAt: r.reported_at,
      resolvedByName: r.resolved_by_name ?? null,
      resolvedAt: r.resolved_at ?? null,
      cancelReason: r.cancel_reason,
    }));
}

export function createDamageReport(input, actor, ip) {
  assertWarehouseAccess(actor, input.warehouseId);
  if (input.binId) {
    const b = db().prepare('SELECT id, warehouse_id FROM bins WHERE id = ?').get(input.binId);
    if (!b || b.warehouse_id !== input.warehouseId) throw badRequest('Ô vị trí không thuộc kho đã chọn.');
  }
  const item = db().prepare('SELECT id FROM items WHERE id = ?').get(input.itemId);
  if (!item) throw notFound('Không tìm thấy mặt hàng.');
  let lot = null;
  if (input.lotId) {
    lot = db().prepare('SELECT id, item_id, status FROM lots WHERE id = ?').get(input.lotId);
    if (!lot || lot.item_id !== input.itemId) throw badRequest('Lô hàng không khớp mặt hàng.');
    const binId = input.binId ?? null;
    const inWarehouse = db().prepare(
      'SELECT 1 FROM stock_balances WHERE lot_id = ? AND warehouse_id = ? AND qty_milli > 0 AND (? IS NULL OR bin_id = ?) LIMIT 1',
    ).get(lot.id, input.warehouseId, binId, binId);
    if (!inWarehouse) throw ruleViolation('LOT_NOT_AT_DAMAGE_LOCATION', 'Lô hàng không có tồn ở vị trí báo hư hỏng.');
  }

  const today = new Date().toISOString().slice(0, 10);
  const id = db().transaction(() => {
    const docNo = nextDocNumber('HH', today);
    const quarantined = input.quarantineLot && lot ? 1 : 0;
    if (quarantined && lot.status === 'available') {
      db().prepare(`UPDATE lots SET status = 'quarantine', updated_at = ${NOW_SQL}, updated_by = ? WHERE id = ?`)
        .run(actor.id, lot.id);
      writeAudit({
        userId: actor.id,
        action: 'LOT_STATUS_CHANGE',
        entity: 'lots',
        entityId: lot.id,
        before: { status: lot.status },
        after: { status: 'quarantine', reason: `Cách ly từ phiếu hàng hư hỏng ${docNo}` },
        ip,
      });
    }
    const res = db()
      .prepare(
        `INSERT INTO warehouse_damage_reports
           (doc_no, warehouse_id, bin_id, item_id, lot_id, damaged_qty_milli, severity, defect_type, note, lot_quarantined, status, reported_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`,
      )
      .run(
        docNo,
        input.warehouseId,
        input.binId ?? null,
        input.itemId,
        input.lotId ?? null,
        toMilli(input.damagedQty),
        input.severity,
        input.defectType,
        input.note,
        quarantined,
        actor.id,
      );
    const createdId = Number(res.lastInsertRowid);
    writeAudit({
      userId: actor.id,
      action: 'OPS_DAMAGE_CREATE',
      entity: 'warehouse_damage_reports',
      entityId: createdId,
      after: { docNo, ...input, lotQuarantined: !!quarantined },
      ip,
    });
    return createdId;
  })();

  return listDamageReports({ warehouseId: input.warehouseId }, actor).find((r) => r.id === id);
}

export function resolveDamageReport(id, input, actor, ip) {
  const cur = db().prepare('SELECT * FROM warehouse_damage_reports WHERE id = ?').get(id);
  if (!cur) throw notFound('Không tìm thấy phiếu hàng hư hỏng.');
  assertWarehouseAccess(actor, cur.warehouse_id);
  if (cur.status === 'cancelled' || cur.status === 'resolved') {
    throw ruleViolation('BR-OPS_STATUS', 'Phiếu hàng hư hỏng đã kết thúc, không thể cập nhật.');
  }

  db().transaction(() => {
    db()
      .prepare(
        `UPDATE warehouse_damage_reports
         SET status = 'resolved', resolution_note = ?, linked_transfer_doc_id = ?, resolved_by = ?, resolved_at = ${NOW_SQL}
         WHERE id = ?`,
      )
      .run(input.resolutionNote, input.linkedTransferDocId ?? null, actor.id, id);
    writeAudit({
      userId: actor.id,
      action: 'OPS_DAMAGE_RESOLVE',
      entity: 'warehouse_damage_reports',
      entityId: id,
      before: { status: cur.status },
      after: { status: 'resolved', ...input },
      ip,
    });
  })();

  return listDamageReports({ warehouseId: cur.warehouse_id }, actor).find((r) => r.id === id);
}

export function cancelDamageReport(id, reason, actor, ip) {
  const cur = db().prepare('SELECT * FROM warehouse_damage_reports WHERE id = ?').get(id);
  if (!cur) throw notFound('Không tìm thấy phiếu hàng hư hỏng.');
  assertWarehouseAccess(actor, cur.warehouse_id);
  if (cur.status !== 'open') {
    throw ruleViolation('BR-OPS_STATUS', 'Chỉ hủy được phiếu hàng hư hỏng đang mở.');
  }
  db().transaction(() => {
    db()
      .prepare("UPDATE warehouse_damage_reports SET status = 'cancelled', cancel_reason = ? WHERE id = ?")
      .run(reason, id);
    writeAudit({
      userId: actor.id,
      action: 'OPS_DAMAGE_CANCEL',
      entity: 'warehouse_damage_reports',
      entityId: id,
      before: { status: cur.status },
      after: { status: 'cancelled', reason },
      ip,
    });
  })();
  return listDamageReports({ warehouseId: cur.warehouse_id }, actor).find((r) => r.id === id);
}

export function getControlSummary(filters, actor) {
  const env = listEnvChecks(filters, actor);
  const safety = listSafetyChecks(filters, actor);
  const damages = listDamageReports(filters, actor);
  const envAlerts = env.filter((e) => e.isOutOfRange).length;
  const safetyPass = safety.filter((s) => s.overallStatus === 'pass').length;
  const safetyFail = safety.filter((s) => s.overallStatus === 'fail').length;
  const openDamages = damages.filter((d) => d.status === 'open').length;
  const resolvedDamages = damages.filter((d) => d.status === 'resolved').length;
  return {
    envTotal: env.length,
    envAlerts,
    safetyTotal: safety.length,
    safetyPass,
    safetyFail,
    safetyPassRate: safety.length > 0 ? Math.round((safetyPass / safety.length) * 100) : 100,
    damageTotal: damages.filter((d) => d.status !== 'cancelled').length,
    openDamages,
    resolvedDamages,
    envChecks: env,
    safetyChecks: safety,
    damageReports: damages,
  };
}

export async function buildControlSummaryExcel(summary) {
  const wb = new ExcelJS.Workbook();
  const wsEnv = wb.addWorksheet('Nhiệt độ & Độ ẩm');
  wsEnv.addRow(['Ngày', 'Ca', 'Kho', 'Khu', 'Nhiệt độ (°C)', 'Độ ẩm (%)', 'Trạng thái', 'Cảnh báo', 'Người kiểm tra', 'Ghi chú']).font = { bold: true };
  for (const e of summary.envChecks) {
    wsEnv.addRow([
      excelDate(e.checkDate),
      e.shift,
      e.warehouseCode,
      e.zoneCode,
      e.temperature ?? '',
      e.humidity ?? '',
      e.isOutOfRange ? 'Vượt ngưỡng' : 'Đạt chuẩn',
      e.alertMessage,
      e.checkedByName,
      e.note,
    ]);
  }

  const wsSafe = wb.addWorksheet('An toàn & PCCC');
  wsSafe.addRow(['Ngày', 'Ca', 'Kho', 'Lối đi', 'PCCC', 'Xếp tải', '5S/Vệ sinh', 'Kết quả', 'Phát hiện', 'Biện pháp', 'Trạng thái khắc phục', 'Người phụ trách', 'Hạn xử lý', 'Kết quả đóng', 'Người kiểm']).font = { bold: true };
  for (const s of summary.safetyChecks) {
    wsSafe.addRow([
      excelDate(s.checkDate),
      s.shift,
      s.warehouseCode,
      s.aisleClear ? 'Đạt' : 'Không đạt',
      s.fireSafetyOk ? 'Đạt' : 'Không đạt',
      s.stackingOk ? 'Đạt' : 'Không đạt',
      s.housekeepingOk ? 'Đạt' : 'Không đạt',
      s.overallStatus === 'pass' ? 'Đạt' : 'Không đạt',
      s.findings,
      s.actionPlan,
      s.actionStatus,
      s.actionOwner,
      s.actionDueDate ? excelDate(s.actionDueDate) : '',
      s.closureNote,
      s.checkedByName,
    ]);
  }

  const wsDmg = wb.addWorksheet('Hàng hư hỏng');
  wsDmg.addRow(['Số phiếu', 'Kho', 'Ô', 'Mã hàng', 'Tên hàng', 'Lô', 'SL hỏng', 'ĐVT', 'Mức độ', 'Loại lỗi', 'Trạng thái', 'Xử lý']).font = { bold: true };
  for (const d of summary.damageReports) {
    wsDmg.addRow([
      d.docNo,
      d.warehouseCode,
      d.binCode ?? '',
      d.itemCode,
      d.itemName,
      d.lotNo ?? '',
      d.damagedQty,
      d.unitCode,
      d.severity,
      d.defectType,
      d.status,
      d.resolutionNote,
    ]);
  }

  for (const [sheet, widths] of [
    [wsEnv, [14, 12, 14, 14, 15, 14, 16, 31, 22, 33]],
    [wsSafe, [14, 12, 14, 12, 12, 12, 13, 14, 35, 35, 20, 22, 14, 35, 22]],
    [wsDmg, [17, 12, 13, 15, 30, 15, 14, 10, 12, 18, 15, 34]],
  ]) {
    widths.forEach((width, index) => { sheet.getColumn(index + 1).width = width; });
    formatWorksheet(sheet, { filter: true });
  }
  wsDmg.getColumn(7).numFmt = excelFormats.quantity;
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// =========================================================================
// 4. BÀN GIAO CA KHO VẬN (Tuần 8)
// =========================================================================

export function buildHandoverSnapshot(warehouseId, actor) {
  assertWarehouseAccess(actor, warehouseId);
  const wh = db().prepare('SELECT id, code, name FROM warehouses WHERE id = ?').get(warehouseId);
  if (!wh) throw notFound('Không tìm thấy kho.');

  const pendingDocs = db()
    .prepare(
      `SELECT id, doc_type, doc_no, status, posting_date
       FROM inventory_documents
       WHERE (warehouse_id = ? OR dest_warehouse_id = ?) AND status IN ('draft', 'pending_l1', 'pending_l2')
       ORDER BY id DESC LIMIT 20`,
    )
    .all(warehouseId, warehouseId);

  const inTransitTransfers = db()
    .prepare(
      `SELECT id, doc_no, transfer_status, posting_date
       FROM inventory_documents
       WHERE doc_type = 'CK' AND (warehouse_id = ? OR dest_warehouse_id = ?) AND status = 'posted' AND transfer_status = 'in_transit'`,
    )
    .all(warehouseId, warehouseId);

  const openReplenishments = db()
    .prepare("SELECT COUNT(*) FROM replenishment_tasks WHERE warehouse_id = ? AND status = 'open'")
    .pluck()
    .get(warehouseId);

  const openDamages = db()
    .prepare("SELECT COUNT(*) FROM warehouse_damage_reports WHERE warehouse_id = ? AND status = 'open'")
    .pluck()
    .get(warehouseId);

  const recentEnvAlerts = db()
    .prepare(
      `SELECT COUNT(*) FROM warehouse_env_checks
       WHERE warehouse_id = ? AND is_out_of_range = 1 AND check_date >= date('now', '-2 day')`,
    )
    .pluck()
    .get(warehouseId);

  const activeTrips = db()
    .prepare(
      `SELECT COUNT(*) FROM delivery_trips
       WHERE warehouse_id = ? AND status IN ('planned', 'loading', 'in_transit', 'issue')`,
    )
    .pluck()
    .get(warehouseId);

  return {
    capturedAt: new Date().toISOString(),
    warehouseId: wh.id,
    warehouseCode: wh.code,
    warehouseName: wh.name,
    pendingDocsCount: pendingDocs.length,
    pendingDocs: pendingDocs.map((d) => ({ id: d.id, docType: d.doc_type, docNo: d.doc_no, status: d.status })),
    inTransitTransfersCount: inTransitTransfers.length,
    openReplenishmentsCount: Number(openReplenishments || 0),
    openDamagesCount: Number(openDamages || 0),
    recentEnvAlertsCount: Number(recentEnvAlerts || 0),
    activeTripsCount: Number(activeTrips || 0),
  };
}

export function listHandovers(filters, actor) {
  const scope = whScopeClause(actor, 'h.warehouse_id', filters.warehouseId);
  const where = [scope.sql];
  const params = [...scope.params];
  if (filters.status) {
    where.push('h.status = ?');
    params.push(filters.status);
  }
  if (filters.from) {
    where.push('h.handover_date >= ?');
    params.push(filters.from);
  }
  if (filters.to) {
    where.push('h.handover_date <= ?');
    params.push(filters.to);
  }

  return db()
    .prepare(
      `SELECT h.*, w.code AS warehouse_code, w.name AS warehouse_name,
              fu.full_name AS from_user_name, tu.full_name AS to_user_name
       FROM shift_handovers h
       JOIN warehouses w ON w.id = h.warehouse_id
       JOIN users fu ON fu.id = h.from_user_id
       LEFT JOIN users tu ON tu.id = h.to_user_id
       WHERE ${where.join(' AND ')}
       ORDER BY h.handover_date DESC, h.id DESC
       LIMIT 200`,
    )
    .all(...params)
    .map((r) => {
      let snapshot = {};
      try {
        snapshot = JSON.parse(r.snapshot_json || '{}');
      } catch {
        snapshot = {};
      }
      return {
        id: r.id,
        docNo: r.doc_no,
        warehouseId: r.warehouse_id,
        warehouseCode: r.warehouse_code,
        warehouseName: r.warehouse_name,
        handoverDate: r.handover_date,
        fromShift: r.from_shift,
        toShift: r.to_shift,
        fromUserId: r.from_user_id,
        fromUserName: r.from_user_name,
        toUserId: r.to_user_id ?? null,
        toUserName: r.to_user_name ?? null,
        snapshot,
        notes: r.notes,
        instructions: r.instructions,
        status: r.status,
        confirmedAt: r.confirmed_at ?? null,
        confirmNote: r.confirm_note,
        cancelReason: r.cancel_reason,
        createdAt: r.created_at,
      };
    });
}

export function createHandover(input, actor, ip) {
  const snapshot = buildHandoverSnapshot(input.warehouseId, actor);
  if (input.toUserId && input.toUserId === actor.id) {
    throw ruleViolation('BR-HG1_NO_SELF_HANDOVER', 'Người nhận bàn giao ca phải khác người bàn giao.');
  }

  const id = db().transaction(() => {
    const docNo = nextDocNumber('BG', input.handoverDate);
    const res = db()
      .prepare(
        `INSERT INTO shift_handovers
           (doc_no, warehouse_id, handover_date, from_shift, to_shift, from_user_id, to_user_id, snapshot_json, notes, instructions, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
      )
      .run(
        docNo,
        input.warehouseId,
        input.handoverDate,
        input.fromShift,
        input.toShift,
        actor.id,
        input.toUserId ?? null,
        JSON.stringify(snapshot),
        input.notes,
        input.instructions,
      );
    const createdId = Number(res.lastInsertRowid);
    writeAudit({
      userId: actor.id,
      action: 'OPS_HANDOVER_CREATE',
      entity: 'shift_handovers',
      entityId: createdId,
      after: { docNo, ...input, snapshot },
      ip,
    });
    return createdId;
  })();

  return listHandovers({ warehouseId: input.warehouseId }, actor).find((r) => r.id === id);
}

export function confirmHandover(id, input, actor, ip) {
  const cur = db().prepare('SELECT * FROM shift_handovers WHERE id = ?').get(id);
  if (!cur) throw notFound('Không tìm thấy phiếu bàn giao ca.');
  assertWarehouseAccess(actor, cur.warehouse_id);
  if (cur.status !== 'pending') {
    throw ruleViolation('BR-HG2_STATUS', 'Chỉ xác nhận được phiếu bàn giao đang chờ nhận.');
  }
  if (cur.from_user_id === actor.id) {
    throw ruleViolation('BR-HG1_NO_SELF_CONFIRM', 'Người lập bàn giao ca không được tự xác nhận nhận ca của chính mình.');
  }
  if (cur.to_user_id && cur.to_user_id !== actor.id) {
    throw ruleViolation('BR-HG3_WRONG_RECEIVER', 'Phiếu bàn giao này đã chỉ định người nhận ca khác.');
  }

  db().transaction(() => {
    db()
      .prepare(
        `UPDATE shift_handovers
         SET status = 'confirmed', to_user_id = ?, confirmed_at = ${NOW_SQL}, confirm_note = ?
         WHERE id = ?`,
      )
      .run(actor.id, input.confirmNote ?? '', id);
    writeAudit({
      userId: actor.id,
      action: 'OPS_HANDOVER_CONFIRM',
      entity: 'shift_handovers',
      entityId: id,
      before: { status: cur.status },
      after: { status: 'confirmed', toUserId: actor.id, confirmNote: input.confirmNote ?? '' },
      ip,
    });
  })();

  return listHandovers({ warehouseId: cur.warehouse_id }, actor).find((r) => r.id === id);
}

export function cancelHandover(id, reason, actor, ip) {
  const cur = db().prepare('SELECT * FROM shift_handovers WHERE id = ?').get(id);
  if (!cur) throw notFound('Không tìm thấy phiếu bàn giao ca.');
  assertWarehouseAccess(actor, cur.warehouse_id);
  if (cur.status !== 'pending') {
    throw ruleViolation('BR-HG2_STATUS', 'Chỉ hủy được phiếu bàn giao đang chờ xác nhận.');
  }
  db().transaction(() => {
    db()
      .prepare("UPDATE shift_handovers SET status = 'cancelled', cancel_reason = ? WHERE id = ?")
      .run(reason, id);
    writeAudit({
      userId: actor.id,
      action: 'OPS_HANDOVER_CANCEL',
      entity: 'shift_handovers',
      entityId: id,
      before: { status: cur.status },
      after: { status: 'cancelled', reason },
      ip,
    });
  })();
  return listHandovers({ warehouseId: cur.warehouse_id }, actor).find((r) => r.id === id);
}

// =========================================================================
// 5. ĐIỀU PHỐI VẬN CHUYỂN & GIAO NHẬN HÀNG (Tuần 6)
// =========================================================================

export function listAvailableIssuesForDelivery(warehouseId, actor) {
  const scope = whScopeClause(actor, 'd.warehouse_id', warehouseId);
  return db()
    .prepare(
      `SELECT d.id, d.doc_no, d.posting_date, d.reason, d.warehouse_id, w.code AS warehouse_code,
              COALESCE(p.name, d.contact_name, '') AS customer_name,
              (SELECT COUNT(*) FROM inventory_document_lines l WHERE l.document_id = d.id) AS line_count
       FROM inventory_documents d
       JOIN warehouses w ON w.id = d.warehouse_id
       LEFT JOIN partners p ON p.id = d.partner_id
       WHERE d.doc_type = 'XK' AND d.status = 'posted' AND ${scope.sql}
         AND NOT EXISTS (
           SELECT 1 FROM delivery_trip_docs td
           JOIN delivery_trips t ON t.id = td.trip_id
           WHERE td.inventory_doc_id = d.id AND t.status <> 'cancelled'
         )
       ORDER BY d.posting_date DESC, d.id DESC
       LIMIT 200`,
    )
    .all(...scope.params)
    .map((r) => ({
      id: r.id,
      docNo: r.doc_no,
      postingDate: r.posting_date,
      reason: r.reason,
      warehouseId: r.warehouse_id,
      warehouseCode: r.warehouse_code,
      customerName: r.customer_name,
      lineCount: r.line_count,
    }));
}

export function listDeliveryTrips(filters, actor) {
  const scope = whScopeClause(actor, 't.warehouse_id', filters.warehouseId);
  const where = [scope.sql];
  const params = [...scope.params];
  if (filters.tripId) {
    where.push('t.id = ?');
    params.push(filters.tripId);
  }
  if (filters.status) {
    where.push('t.status = ?');
    params.push(filters.status);
  }
  if (filters.from) {
    where.push('t.planned_date >= ?');
    params.push(filters.from);
  }
  if (filters.to) {
    where.push('t.planned_date <= ?');
    params.push(filters.to);
  }

  const trips = db()
    .prepare(
      `SELECT t.*, w.code AS warehouse_code, w.name AS warehouse_name, u.full_name AS created_by_name
       FROM delivery_trips t
       JOIN warehouses w ON w.id = t.warehouse_id
       JOIN users u ON u.id = t.created_by
       WHERE ${where.join(' AND ')}
       ORDER BY t.planned_date DESC, t.id DESC
       LIMIT 200`,
    )
    .all(...params);

  if (!trips.length) return [];
  const tripIds = trips.map((t) => t.id);
  const docs = db()
    .prepare(
      `SELECT td.*, d.doc_no, d.posting_date, d.reason, d.source_type, d.source_id
       FROM delivery_trip_docs td
       JOIN inventory_documents d ON d.id = td.inventory_doc_id
       WHERE td.trip_id IN (${tripIds.map(() => '?').join(',')})
       ORDER BY td.id ASC`,
    )
    .all(...tripIds);

  const docsByTrip = new Map();
  const linesByDoc = new Map();
  const resByLine = listShortageResolutionsByTripIds(tripIds);
  const tripMarks = tripIds.map(() => '?').join(',');
  for (const line of db().prepare(tripLinesSql + ` WHERE td.trip_id IN (${tripMarks}) ORDER BY l.line_no,l.id`).all(...tripIds)) {
    if (!linesByDoc.has(line.tripDocId)) linesByDoc.set(line.tripDocId, []);
    const issuedQty = fromMilli(line.issuedMilli);
    const receivedQty = line.receivedMilli == null ? null : fromMilli(line.receivedMilli);
    const shortageQty = receivedQty == null ? 0 : Math.max(0, Number((issuedQty - receivedQty).toFixed(3)));
    const resolutions = resByLine.get(`${line.tripDocId}:${line.id}`) ?? [];
    const resolvedShortageQty = Number(
      resolutions
        .filter((r) => r.followUpStatus !== 'cancelled')
        .reduce((sum, r) => sum + r.qty, 0)
        .toFixed(3),
    );
    const unresolvedShortageQty = Math.max(0, Number((shortageQty - resolvedShortageQty).toFixed(3)));
    linesByDoc.get(line.tripDocId).push({
      id: line.id,
      itemCode: line.itemCode,
      itemName: line.itemName,
      unitCode: line.unitCode,
      lotNo: line.lotNo,
      issuedQty,
      receivedQty,
      shortageQty,
      resolvedShortageQty,
      unresolvedShortageQty,
      resolutions,
    });
  }
  for (const d of docs) {
    if (!docsByTrip.has(d.trip_id)) docsByTrip.set(d.trip_id, []);
    docsByTrip.get(d.trip_id).push({
      id: d.id,
      inventoryDocId: d.inventory_doc_id,
      docNo: d.doc_no,
      postingDate: d.posting_date,
      customerName: d.customer_name,
      deliveryStatus: d.delivery_status,
      deliveredNote: d.delivered_note,
      receivedBy: d.received_by,
      receiptReference: d.receipt_reference,
      lines: linesByDoc.get(d.id) ?? [],
      paymentClearance: d.reason === 'sales' && d.source_type === 'DBH' ? getDeliveryClearance(d.source_id).status : null,
    });
  }

  return trips.map((t) => ({
    id: t.id,
    docNo: t.doc_no,
    warehouseId: t.warehouse_id,
    warehouseCode: t.warehouse_code,
    warehouseName: t.warehouse_name,
    plannedDate: t.planned_date,
    plannedTime: t.planned_time,
    carrierName: t.carrier_name,
    driverName: t.driver_name,
    driverPhone: t.driver_phone,
    vehiclePlate: t.vehicle_plate,
    status: t.status,
    actualDepartAt: t.actual_depart_at ?? null,
    actualDeliveredAt: t.actual_delivered_at ?? null,
    receivedBy: t.received_by,
    receiptReference: t.receipt_reference,
    receivedRecordedAt: t.received_recorded_at,
    issueNote: t.issue_note,
    issueResolution: t.issue_resolution,
    note: t.note,
    cancelReason: t.cancel_reason,
    createdBy: t.created_by,
    createdByName: t.created_by_name,
    createdAt: t.created_at,
    docs: docsByTrip.get(t.id) ?? [],
  }));
}

export function createDeliveryTrip(input, actor, ip) {
  assertWarehouseAccess(actor, input.warehouseId);
  const uniqueDocIds = [...new Set(input.inventoryDocIds)];
  const ph = uniqueDocIds.map(() => '?').join(',');
  const docs = db()
    .prepare(
      `SELECT d.id, d.doc_type, d.doc_no, d.status, d.warehouse_id, COALESCE(p.name, d.contact_name, '') AS customer_name
       FROM inventory_documents d LEFT JOIN partners p ON p.id = d.partner_id
       WHERE d.id IN (${ph})`,
    )
    .all(...uniqueDocIds);

  if (docs.length !== uniqueDocIds.length) {
    throw notFound('Một hoặc nhiều phiếu xuất kho không tồn tại.');
  }
  for (const d of docs) {
    if (d.doc_type !== 'XK' || d.status !== 'posted') {
      throw ruleViolation('BR-DL1_ONLY_POSTED_ISSUE', `Phiếu ${d.doc_no} phải là phiếu xuất kho đã ghi sổ mới được xếp chuyến giao.`);
    }
    if (d.warehouse_id !== input.warehouseId) {
      throw ruleViolation('BR-DL2_WRONG_WAREHOUSE', `Phiếu ${d.doc_no} không thuộc kho xuất của chuyến giao này.`);
    }
    const assigned = db()
      .prepare(
        `SELECT t.doc_no FROM delivery_trip_docs td JOIN delivery_trips t ON t.id = td.trip_id
         WHERE td.inventory_doc_id = ? AND t.status <> 'cancelled'`,
      )
      .get(d.id);
    if (assigned) {
      throw ruleViolation('BR-DL3_ALREADY_ASSIGNED', `Phiếu ${d.doc_no} đã được xếp vào chuyến ${assigned.doc_no}.`);
    }
  }

  const id = db().transaction(() => {
    const docNo = nextDocNumber('CG', input.plannedDate);
    const res = db()
      .prepare(
        `INSERT INTO delivery_trips
           (doc_no, warehouse_id, planned_date, planned_time, carrier_name, driver_name, driver_phone, vehicle_plate, status, note, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'planned', ?, ?)`,
      )
      .run(
        docNo,
        input.warehouseId,
        input.plannedDate,
        input.plannedTime,
        input.carrierName,
        input.driverName,
        input.driverPhone,
        input.vehiclePlate,
        input.note,
        actor.id,
      );
    const tripId = Number(res.lastInsertRowid);
    const insDoc = db().prepare(
      "INSERT INTO delivery_trip_docs (trip_id, inventory_doc_id, customer_name, delivery_status) VALUES (?, ?, ?, 'pending')",
    );
    for (const d of docs) insDoc.run(tripId, d.id, d.customer_name);

    writeAudit({
      userId: actor.id,
      action: 'OPS_DELIVERY_CREATE',
      entity: 'delivery_trips',
      entityId: tripId,
      after: { docNo, ...input, docNos: docs.map((d) => d.doc_no) },
      ip,
    });
    return tripId;
  })();

  return listDeliveryTrips({ warehouseId: input.warehouseId }, actor).find((t) => t.id === id);
}

export function updateDeliveryTripStatus(id, input, actor, ip) {
  const cur = db().prepare('SELECT * FROM delivery_trips WHERE id = ?').get(id);
  if (!cur) throw notFound('Không tìm thấy chuyến giao hàng.');
  assertWarehouseAccess(actor, cur.warehouse_id);
  if (cur.status === 'cancelled') {
    throw ruleViolation('BR-DL4_CANCELLED', 'Chuyến giao hàng đã hủy, không thể cập nhật trạng thái.');
  }

  db().transaction(() => {
    if (['in_transit', 'delivered'].includes(input.status)) assertTripDeliveryClearance(id);
    else if (input.docs?.length) {
      const delivered = input.docs.filter((d) => ['partial', 'delivered'].includes(d.deliveryStatus)).map((d) => d.inventoryDocId);
      if (delivered.length) assertTripDeliveryClearance(id, delivered);
    }
    if (cur.received_recorded_at) throw ruleViolation('DELIVERY_RECEIPT_FINAL', 'Chuyến đã chốt thực nhận.');
    if (cur.actual_depart_at && ['planned', 'loading'].includes(input.status)) {
      throw ruleViolation('DELIVERY_ALREADY_DEPARTED', 'Chuyến đã rời kho.');
    }
    const salesTrip = db().prepare(`SELECT 1 FROM delivery_trip_docs td JOIN inventory_documents d ON d.id=td.inventory_doc_id
      WHERE td.trip_id=? AND d.source_type='DBH' AND d.reason='sales' LIMIT 1`).get(id);
    if (input.receipt && (input.status !== 'delivered' || input.docs?.length)) {
      throw ruleViolation('DELIVERY_RECEIPT_ACTION', 'Ghi thực nhận cùng thao tác chốt giao và theo từng dòng.');
    }
    if (salesTrip && !input.receipt && (input.status === 'delivered' ||
        input.docs?.some((d) => ['partial', 'delivered'].includes(d.deliveryStatus)))) {
      throw ruleViolation('DELIVERY_RECEIPT_REQUIRED', 'Nhập người nhận, tham chiếu bàn giao và lượng thực nhận từng dòng.');
    }
    if (input.receipt) recordDeliveryReceipt(cur, input.receipt, actor);
    const setDepart = input.status === 'in_transit' && !cur.actual_depart_at;
    const setDelivered = input.status === 'delivered' && !cur.actual_delivered_at;

    db()
      .prepare(
        `UPDATE delivery_trips
         SET status = ?,
             issue_note = ?,
             issue_resolution = ?,
             actual_depart_at = CASE WHEN ? THEN ${NOW_SQL} ELSE actual_depart_at END,
             actual_delivered_at = CASE WHEN ? THEN ${NOW_SQL} ELSE actual_delivered_at END,
             updated_at = ${NOW_SQL}
         WHERE id = ?`,
      )
      .run(
        input.status,
        input.issueNote || cur.issue_note,
        input.issueResolution || cur.issue_resolution,
        setDepart ? 1 : 0,
        setDelivered ? 1 : 0,
        id,
      );

    if (input.docs?.length) {
      const upd = db().prepare(
        'UPDATE delivery_trip_docs SET delivery_status = ?, delivered_note = ? WHERE trip_id = ? AND inventory_doc_id = ?',
      );
      for (const d of input.docs) {
        upd.run(d.deliveryStatus, d.deliveredNote ?? '', id, d.inventoryDocId);
      }
    } else if (input.status === 'delivered' && !input.receipt) {
      db().prepare("UPDATE delivery_trip_docs SET delivery_status = 'delivered' WHERE trip_id = ? AND delivery_status = 'pending'").run(id);
    }

    writeAudit({
      userId: actor.id,
      action: 'OPS_DELIVERY_STATUS',
      entity: 'delivery_trips',
      entityId: id,
      before: { status: cur.status },
      after: { status: input.status, issueNote: input.issueNote, issueResolution: input.issueResolution, receipt: input.receipt },
      ip,
    });
  })();

  return listDeliveryTrips({ tripId: id }, actor)[0];
}

export function cancelDeliveryTrip(id, reason, actor, ip) {
  const cur = db().prepare('SELECT * FROM delivery_trips WHERE id = ?').get(id);
  if (!cur) throw notFound('Không tìm thấy chuyến giao hàng.');
  assertWarehouseAccess(actor, cur.warehouse_id);
  if (cur.actual_depart_at || cur.status === 'delivered' || cur.status === 'cancelled') {
    throw ruleViolation('BR-DL4_CANCELLED', 'Không thể hủy chuyến đã giao hoàn tất hoặc đã hủy.');
  }
  db().transaction(() => {
    db()
      .prepare(`UPDATE delivery_trips SET status = 'cancelled', cancel_reason = ?, updated_at = ${NOW_SQL} WHERE id = ?`)
      .run(reason, id);
    writeAudit({
      userId: actor.id,
      action: 'OPS_DELIVERY_CANCEL',
      entity: 'delivery_trips',
      entityId: id,
      before: { status: cur.status },
      after: { status: 'cancelled', reason },
      ip,
    });
  })();
  return listDeliveryTrips({ warehouseId: cur.warehouse_id }, actor).find((t) => t.id === id);
}

export function getDeliveryReport(filters, actor) {
  const trips = listDeliveryTrips(filters, actor);
  const active = trips.filter((t) => t.status !== 'cancelled');
  const delivered = active.filter((t) => t.status === 'delivered' && t.docs.every((doc) => doc.deliveryStatus === 'delivered'));
  const withIssue = active.filter((t) => t.status === 'issue' ||
    (t.status === 'delivered' && t.docs.some((doc) => doc.deliveryStatus !== 'delivered')));
  const inProgress = active.filter((t) => ['planned', 'loading', 'in_transit'].includes(t.status));
  const measurable = delivered.filter((t) => t.actualDeliveredAt);
  const onTime = measurable.filter((t) => {
    const local = new Date(Date.parse(t.actualDeliveredAt) + 7 * 3600000).toISOString();
    return /^([01]\d|2[0-3]):[0-5]\d$/.test(t.plannedTime)
      ? local.slice(0, 16) <= `${t.plannedDate}T${t.plannedTime}`
      : local.slice(0, 10) <= t.plannedDate;
  }).length;
  const totalDocs = active.reduce((s, t) => s + t.docs.length, 0);
  return {
    summary: {
      totalTrips: active.length,
      inProgressCount: inProgress.length,
      deliveredCount: delivered.length,
      issueCount: withIssue.length,
      totalDocs,
      onTimeRate: measurable.length ? Math.round(100 * onTime / measurable.length) : null,
    },
    trips,
  };
}

export async function buildDeliveryReportExcel(report) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Kết quả giao nhận');
  ws.addRow(['BÁO CÁO KẾT QUẢ ĐIỀU PHỐI VẬN CHUYỂN & GIAO NHẬN']).font = { bold: true, size: 13 };
  ws.addRow([
    `Tổng chuyến: ${report.summary.totalTrips} | Đã giao đủ: ${report.summary.deliveredCount} | Có phát sinh: ${report.summary.issueCount} | Đúng hạn: ${report.summary.onTimeRate == null ? '—' : `${report.summary.onTimeRate}%`}`,
  ]);
  ws.addRow([]);
  ws.addRow(['Mã chuyến', 'Ngày giao', 'Giờ hẹn', 'Kho xuất', 'Đơn vị VC', 'Tài xế', 'Biển số', 'Số phiếu XK', 'Trạng thái', 'Phát sinh', 'Hướng xử lý']).font = { bold: true };
  for (const t of report.trips) {
    ws.addRow([
      t.docNo,
      excelDate(t.plannedDate),
      t.plannedTime,
      t.warehouseCode,
      t.carrierName,
      t.driverName,
      t.vehiclePlate,
      t.docs.map((d) => d.docNo).join(', '),
      t.status,
      t.issueNote,
      t.issueResolution,
    ]);
  }
  [17, 14, 12, 12, 24, 22, 15, 24, 20, 32, 32]
    .forEach((width, index) => { ws.getColumn(index + 1).width = width; });
  formatWorksheet(ws, { header: 4, filter: true, mergeIntro: true });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function resolveDeliveryShortage(tripId, input, actor, ip) {
  return createDeliveryShortageResolution(tripId, input, actor, ip);
}
