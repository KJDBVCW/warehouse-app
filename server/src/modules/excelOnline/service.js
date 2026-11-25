import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { getDb } from '../../db/connection.js';
import { config } from '../../config/index.js';
import { AppError, badRequest, notFound, ruleViolation } from '../../core/errors/index.js';
import { writeAudit } from '../../core/audit.js';
import { toMilli } from '../../core/qty.js';
import { assertWarehouseAccess } from '../../core/warehouseScope.js';
import { binHasStock, binHasTransactions } from '../../core/usage.js';
import { serializeConditions } from '../../core/storageConditions.js';
import {
  assertBinFitsRack,
  assertFloorBinGeometry,
  assertRackGeometry,
  assertZoneGeometry,
  warehouseBounds,
  zoneFootprint,
} from '../../core/layoutGeometry.js';
import { ZONE_TYPES, BIN_TYPES } from '../catalog/schema.js';
import { getWarehouseFloorPlan } from '../layout/service.js';
import { decryptToken, encryptToken, getGraphClient, isMs365Configured } from './graph.js';
import { buildWarehouseLayoutExcel, parseWarehouseLayoutExcel } from './workbook.js';

const db = () => getDb();
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

export function excelLayoutUploadDir() {
  const dir = path.join(config.uploadDir, 'excel-layouts');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// =========================================================================
// 1. Trạng thái & kết nối Microsoft 365 theo từng người dùng (OAuth2)
// =========================================================================

export function getMs365Status(user) {
  const configured = isMs365Configured();
  const row = db()
    .prepare('SELECT ms_account_email, ms_display_name, expires_at, linked_at FROM ms365_user_tokens WHERE user_id = ?')
    .get(user.id);
  return {
    configured,
    connected: !!row,
    accountEmail: row?.ms_account_email ?? null,
    displayName: row?.ms_display_name ?? null,
    expiresAt: row?.expires_at ?? null,
    linkedAt: row?.linked_at ?? null,
    folderPath: config.ms365.folderPath,
  };
}

export function getMs365AuthUrl(user) {
  if (!isMs365Configured()) {
    throw new AppError(503, 'MS365_NOT_CONFIGURED', 'Chức năng Microsoft 365 / Excel Online chưa được quản trị viên cấu hình trong server/.env.');
  }
  const state = crypto.createHmac('sha256', config.jwtSecret).update(`ms365:${user.id}`).digest('hex').slice(0, 32);
  return { url: getGraphClient().buildAuthUrl(state), state };
}

export async function completeMs365Callback({ code }, user, ip) {
  if (!code) throw badRequest('Thiếu mã xác thực Microsoft 365 (code).');
  const tok = await getGraphClient().exchangeCodeForTokens(code);
  const expiresAt = new Date(Date.now() + (tok.expiresIn || 3600) * 1000).toISOString();
  db().transaction(() => {
    db()
      .prepare(
        `INSERT INTO ms365_user_tokens
          (user_id, ms_account_email, ms_display_name, access_token_enc, refresh_token_enc, expires_at, scope, linked_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ${NOW}, ${NOW})
         ON CONFLICT(user_id) DO UPDATE SET
           ms_account_email = excluded.ms_account_email,
           ms_display_name = excluded.ms_display_name,
           access_token_enc = excluded.access_token_enc,
           refresh_token_enc = excluded.refresh_token_enc,
           expires_at = excluded.expires_at,
           scope = excluded.scope,
           updated_at = ${NOW}`,
      )
      .run(
        user.id,
        tok.email || '',
        tok.displayName || '',
        encryptToken(tok.accessToken),
        encryptToken(tok.refreshToken || ''),
        expiresAt,
        tok.scope || '',
      );
    // Nhật ký KHÔNG ghi bất kỳ token hay secret nào!
    writeAudit({
      userId: user.id,
      action: 'MS365_CONNECT',
      entity: 'ms365_user_tokens',
      entityId: user.id,
      after: { accountEmail: tok.email || '', displayName: tok.displayName || '' },
      ip,
    });
  })();
  return getMs365Status(user);
}

export function disconnectMs365(user, ip) {
  const before = db().prepare('SELECT ms_account_email FROM ms365_user_tokens WHERE user_id = ?').get(user.id);
  db().transaction(() => {
    db().prepare('DELETE FROM ms365_user_tokens WHERE user_id = ?').run(user.id);
    writeAudit({
      userId: user.id,
      action: 'MS365_DISCONNECT',
      entity: 'ms365_user_tokens',
      entityId: user.id,
      before: before ? { accountEmail: before.ms_account_email } : null,
      after: { connected: false },
      ip,
    });
  })();
}

function requireUserAccessToken(user) {
  const row = db().prepare('SELECT access_token_enc, expires_at FROM ms365_user_tokens WHERE user_id = ?').get(user.id);
  if (!row) {
    throw new AppError(400, 'MS365_NOT_CONNECTED', 'Tài khoản của bạn chưa liên kết Microsoft 365. Hãy kết nối trước hoặc dùng nút tải tệp Excel dự phòng.');
  }
  return decryptToken(row.access_token_enc);
}

// =========================================================================
// 2. Xuất sơ đồ kho ra Excel (Tải về máy & Xuất lên Excel Online)
// =========================================================================

export async function downloadLayoutExcel(warehouseId, actor) {
  const fp = getWarehouseFloorPlan(warehouseId, {}, actor);
  const buffer = await buildWarehouseLayoutExcel(fp);
  return { buffer, fileName: `SoDoKho-${fp.warehouse.code}.xlsx` };
}

export function getWarehouseExcelLink(warehouseId, actor) {
  assertWarehouseAccess(actor, warehouseId);
  const link = db().prepare('SELECT * FROM warehouse_excel_links WHERE warehouse_id = ?').get(warehouseId);
  const imports = db()
    .prepare(
      `SELECT i.id, i.source, i.file_name AS fileName, i.ms_etag AS msEtag,
              i.ms_modified_by AS msModifiedBy, i.ms_modified_at AS msModifiedAt,
              i.summary_json AS summaryJson, i.imported_at AS importedAt, u.full_name AS importedByName
       FROM warehouse_excel_imports i
       JOIN users u ON u.id = i.imported_by
       WHERE i.warehouse_id = ?
       ORDER BY i.id DESC LIMIT 20`,
    )
    .all(warehouseId)
    .map((r) => ({ ...r, summary: JSON.parse(r.summaryJson || '{}') }));
  return {
    link: link
      ? {
          warehouseId: link.warehouse_id,
          driveId: link.drive_id,
          itemId: link.item_id,
          fileName: link.file_name,
          webUrl: link.web_url,
          lastExportedAt: link.last_exported_at,
          lastImportedAt: link.last_imported_at,
          lastEtag: link.last_etag,
          lastModifiedByName: link.last_modified_by_name,
          lastModifiedAt: link.last_modified_at,
        }
      : null,
    imports,
  };
}

export async function exportLayoutToExcelOnline(warehouseId, actor, ip) {
  assertWarehouseAccess(actor, warehouseId);
  const accessToken = requireUserAccessToken(actor);
  const fp = getWarehouseFloorPlan(warehouseId, {}, actor);
  const buffer = await buildWarehouseLayoutExcel(fp);
  const fileName = `SoDoKho-${fp.warehouse.code}.xlsx`;

  const uploaded = await getGraphClient().uploadWorkbook({
    accessToken,
    driveId: config.ms365.driveId,
    folderPath: config.ms365.folderPath,
    fileName,
    buffer,
  });

  db().transaction(() => {
    db()
      .prepare(
        `INSERT INTO warehouse_excel_links
          (warehouse_id, drive_id, item_id, file_name, web_url, last_exported_at, last_exported_by, last_etag, last_modified_by_name, last_modified_at)
         VALUES (?, ?, ?, ?, ?, ${NOW}, ?, ?, ?, ?)
         ON CONFLICT(warehouse_id) DO UPDATE SET
           drive_id = excluded.drive_id,
           item_id = excluded.item_id,
           file_name = excluded.file_name,
           web_url = excluded.web_url,
           last_exported_at = ${NOW},
           last_exported_by = excluded.last_exported_by,
           last_etag = excluded.last_etag,
           last_modified_by_name = excluded.last_modified_by_name,
           last_modified_at = excluded.last_modified_at`,
      )
      .run(
        warehouseId,
        uploaded.driveId,
        uploaded.itemId,
        uploaded.fileName,
        uploaded.webUrl,
        actor.id,
        uploaded.etag,
        uploaded.lastModifiedBy,
        uploaded.lastModifiedAt,
      );
    writeAudit({
      userId: actor.id,
      action: 'EXCEL_LAYOUT_EXPORT',
      entity: 'warehouses',
      entityId: warehouseId,
      after: { fileName: uploaded.fileName, webUrl: uploaded.webUrl, etag: uploaded.etag },
      ip,
    });
  })();

  return getWarehouseExcelLink(warehouseId, actor);
}

// =========================================================================
// 3. Phân tích, kiểm tra toàn bộ ràng buộc A1/A4/D1 & tính bản so sánh trước/sau
// =========================================================================

async function validateAndDiffExcelBuffer(warehouseId, buffer) {
  const wh = db().prepare('SELECT * FROM warehouses WHERE id = ?').get(warehouseId);
  if (!wh) throw notFound('Không tìm thấy kho.');
  const whB = warehouseBounds(wh);

  let parsed;
  try {
    parsed = await parseWarehouseLayoutExcel(buffer);
  } catch {
    throw badRequest('Tệp Excel không đọc được. Hãy dùng đúng tệp .xlsx xuất từ sơ đồ kho.');
  }

  const errors = [];
  const addErr = (sheet, row, field, code, message) => errors.push({ sheet, row, field, code, message });

  const existingZones = db().prepare('SELECT * FROM zones WHERE warehouse_id = ?').all(warehouseId);
  const existingRacks = db().prepare('SELECT * FROM racks WHERE warehouse_id = ?').all(warehouseId);
  const existingBins = db().prepare('SELECT * FROM bins WHERE warehouse_id = ?').all(warehouseId);

  const exZoneByCode = new Map(existingZones.map((z) => [z.code.toLowerCase(), z]));
  const exRackByCode = new Map(existingRacks.map((r) => [r.code.toLowerCase(), r]));
  const exBinByCode = new Map(existingBins.map((b) => [b.code.toLowerCase(), b]));

  // --- 3.1 Kiểm tra sheet `Khu` ---
  const seenZoneCodes = new Set();
  const validZones = [];
  const validZoneByLower = new Map();

  for (const z of parsed.zones) {
    if (!z.code) {
      addErr('Khu', z._row, 'code', 'VALIDATION_ERROR', 'Thiếu Mã khu.');
      continue;
    }
    const lower = z.code.toLowerCase();
    if (seenZoneCodes.has(lower)) {
      addErr('Khu', z._row, 'code', 'DUPLICATE_CODE', `Mã khu "${z.code}" bị lặp trong sheet Khu.`);
      continue;
    }
    seenZoneCodes.add(lower);

    if (!z.name) addErr('Khu', z._row, 'name', 'VALIDATION_ERROR', `Khu "${z.code}" thiếu Tên khu.`);
    if (!ZONE_TYPES[z.type]) addErr('Khu', z._row, 'type', 'VALIDATION_ERROR', `Loại khu "${z.type}" không hợp lệ.`);
    const ex = exZoneByCode.get(lower);
    if (z.type === 'quarantine' && (!ex || ex.type !== 'quarantine')) {
      addErr('Khu', z._row, 'type', 'BR-WH3_QUARANTINE_ZONE_DEPRECATED', `Khu "${z.code}": không tạo mới loại khu Cách ly (hãy dùng Kho xử lý).`);
    }
    if (!['active', 'inactive'].includes(z.status)) {
      addErr('Khu', z._row, 'status', 'VALIDATION_ERROR', `Trạng thái khu "${z.status}" không hợp lệ (active / inactive).`);
    }
    for (const [f, v] of [['xCm', z.xCm], ['yCm', z.yCm], ['lengthCm', z.lengthCm], ['widthCm', z.widthCm]]) {
      if (Number.isNaN(v)) addErr('Khu', z._row, f, 'VALIDATION_ERROR', `Khu "${z.code}": ${f} phải là số nguyên (cm).`);
      else if ((f === 'lengthCm' || f === 'widthCm') && v !== null && v <= 0) addErr('Khu', z._row, f, 'VALIDATION_ERROR', `Khu "${z.code}": ${f} phải > 0.`);
      else if ((f === 'xCm' || f === 'yCm') && v !== null && v < 0) addErr('Khu', z._row, f, 'VALIDATION_ERROR', `Khu "${z.code}": ${f} phải ≥ 0.`);
    }

    validZones.push({ ...z, existing: ex ?? null });
    validZoneByLower.set(lower, { ...z, existing: ex ?? null });
  }

  // Kiểm tra hình học khu (nằm trong kho + không chồng lấn)
  const activeNewZones = validZones.filter((z) => z.status === 'active');
  for (let i = 0; i < activeNewZones.length; i++) {
    const z = activeNewZones[i];
    const zRect = zoneFootprint(z);
    if (!zRect) continue;
    try {
      assertZoneGeometry(zRect, whB, activeNewZones.slice(0, i), `"${z.code}"`);
    } catch (e) {
      addErr('Khu', z._row, 'xCm', e.code, e.message);
    }
  }

  // --- 3.2 Kiểm tra sheet `Kệ` ---
  const seenRackCodes = new Set();
  const validRacks = [];
  const validRackByLower = new Map();

  for (const r of parsed.racks) {
    if (!r.code) {
      addErr('Kệ', r._row, 'code', 'VALIDATION_ERROR', 'Thiếu Mã kệ.');
      continue;
    }
    const lower = r.code.toLowerCase();
    if (seenRackCodes.has(lower)) {
      addErr('Kệ', r._row, 'code', 'DUPLICATE_CODE', `Mã kệ "${r.code}" bị lặp trong sheet Kệ.`);
      continue;
    }
    seenRackCodes.add(lower);

    const zTarget = validZoneByLower.get(r.zoneCode.toLowerCase()) ?? exZoneByCode.get(r.zoneCode.toLowerCase());
    if (!zTarget) {
      addErr('Kệ', r._row, 'zoneCode', 'INVALID_REF', `Kệ "${r.code}": không tìm thấy mã khu "${r.zoneCode}".`);
    }
    if (!['horizontal', 'vertical'].includes(r.orientation)) {
      addErr('Kệ', r._row, 'orientation', 'VALIDATION_ERROR', `Kệ "${r.code}": hướng phải là horizontal hoặc vertical.`);
    }
    if (!['active', 'inactive'].includes(r.status)) {
      addErr('Kệ', r._row, 'status', 'VALIDATION_ERROR', `Kệ "${r.code}": trạng thái không hợp lệ.`);
    }
    const reqPos = [
      ['xCm', r.xCm, 0],
      ['yCm', r.yCm, 0],
      ['lengthCm', r.lengthCm, 1],
      ['depthCm', r.depthCm, 1],
      ['heightCm', r.heightCm, 1],
      ['levels', r.levels, 1],
      ['baysPerLevel', r.baysPerLevel, 1],
    ];
    let badNum = false;
    for (const [f, v, min] of reqPos) {
      if (v === null || Number.isNaN(v) || v < min) {
        addErr('Kệ', r._row, f, 'VALIDATION_ERROR', `Kệ "${r.code}": ${f} phải là số nguyên ≥ ${min}.`);
        badNum = true;
      }
    }
    const obj = {
      ...r,
      existing: exRackByCode.get(lower) ?? null,
      targetZone: zTarget ?? null,
      length_cm: r.lengthCm,
      depth_cm: r.depthCm,
      height_cm: r.heightCm,
      bays_per_level: r.baysPerLevel,
      _badNum: badNum,
    };
    validRacks.push(obj);
    validRackByLower.set(lower, obj);
  }

  // Kiểm tra hình học kệ (nằm trong khu/kho + không chồng lấn)
  const activeNewRacks = validRacks.filter((r) => r.status === 'active' && !r._badNum && r.targetZone);
  for (let i = 0; i < activeNewRacks.length; i++) {
    const r = activeNewRacks[i];
    try {
      assertRackGeometry(r, r.targetZone, whB, activeNewRacks.slice(0, i));
    } catch (e) {
      addErr('Kệ', r._row, 'xCm', e.code, e.message);
    }
  }

  // --- 3.3 Kiểm tra sheet `Ô` ---
  const seenBinCodes = new Set();
  const validBins = [];

  for (const b of parsed.bins) {
    if (!b.code) {
      addErr('Ô', b._row, 'code', 'VALIDATION_ERROR', 'Thiếu Mã ô.');
      continue;
    }
    const lower = b.code.toLowerCase();
    if (seenBinCodes.has(lower)) {
      addErr('Ô', b._row, 'code', 'DUPLICATE_CODE', `Mã ô "${b.code}" bị lặp trong sheet Ô.`);
      continue;
    }
    seenBinCodes.add(lower);

    const ex = exBinByCode.get(lower) ?? null;
    const zTarget = validZoneByLower.get(b.zoneCode.toLowerCase()) ?? exZoneByCode.get(b.zoneCode.toLowerCase());
    if (!zTarget) {
      addErr('Ô', b._row, 'zoneCode', 'INVALID_REF', `Ô "${b.code}": không tìm thấy mã khu "${b.zoneCode}".`);
    }
    const rTarget = b.rackCode ? validRackByLower.get(b.rackCode.toLowerCase()) ?? exRackByCode.get(b.rackCode.toLowerCase()) : null;
    if (b.rackCode && !rTarget) {
      addErr('Ô', b._row, 'rackCode', 'INVALID_REF', `Ô "${b.code}": không tìm thấy mã kệ "${b.rackCode}".`);
    }
    if (!BIN_TYPES[b.binType]) {
      addErr('Ô', b._row, 'binType', 'VALIDATION_ERROR', `Ô "${b.code}": loại ô "${b.binType}" không hợp lệ (pallet / shelf / floor).`);
    }
    if (!['active', 'locked', 'inactive'].includes(b.status)) {
      addErr('Ô', b._row, 'status', 'VALIDATION_ERROR', `Ô "${b.code}": trạng thái không hợp lệ.`);
    }

    // Kiểm tra ô đang có tồn hoặc đã phát sinh (A1 / BR-LY2 / BR-V3)
    if (ex) {
      const hasStock = binHasStock(ex.id);
      const hasTx = binHasTransactions(ex.id);
      if (hasStock || hasTx) {
        const oldZone = existingZones.find((z) => z.id === ex.zone_id);
        const oldRack = ex.rack_id ? existingRacks.find((r) => r.id === ex.rack_id) : null;
        if (oldZone && b.zoneCode.toLowerCase() !== oldZone.code.toLowerCase()) {
          addErr('Ô', b._row, 'zoneCode', 'BR-LY2_BIN_IN_USE', `Ô "${b.code}" đang có tồn/đã phát sinh, không được chuyển sang khu "${b.zoneCode}".`);
        }
        if ((oldRack?.code?.toLowerCase() ?? null) !== (b.rackCode?.toLowerCase() ?? null)) {
          addErr('Ô', b._row, 'rackCode', 'BR-LY2_BIN_IN_USE', `Ô "${b.code}" đang có tồn/đã phát sinh, không được chuyển kệ.`);
        }
        if (b.status === 'inactive' || (b.status === 'locked' && hasStock)) {
          addErr('Ô', b._row, 'status', hasStock ? 'BR-V3_BIN_HAS_STOCK' : 'BR-LY2_BIN_IN_USE', `Ô "${b.code}" đang có tồn/đã phát sinh, không thể khóa hoặc ngừng theo dõi.`);
        }
      }
    }

    // Kiểm tra kích thước ô khớp kệ / ô sàn
    if (b.status !== 'inactive') {
      if (rTarget && !rTarget._badNum) {
        try {
          assertBinFitsRack(b, rTarget);
        } catch (e) {
          addErr('Ô', b._row, 'widthCm', e.code, e.message);
        }
      } else if (!rTarget && zTarget) {
        try {
          assertFloorBinGeometry(b, zTarget, whB);
        } catch (e) {
          addErr('Ô', b._row, 'xCm', e.code, e.message);
        }
      }
    }

    validBins.push({ ...b, existing: ex });
  }

  // --- 3.4 Tính bản so sánh trước / sau ---
  const diff = {
    zones: { created: [], updated: [] },
    racks: { created: [], updated: [] },
    bins: { created: [], updated: [] },
  };
  for (const z of validZones) {
    if (!z.existing) {
      diff.zones.created.push({ code: z.code, name: z.name, type: z.type, xCm: z.xCm, yCm: z.yCm, lengthCm: z.lengthCm, widthCm: z.widthCm });
    } else {
      const ex = z.existing;
      if (
        ex.name !== z.name ||
        ex.type !== z.type ||
        ex.x_cm !== z.xCm ||
        ex.y_cm !== z.yCm ||
        ex.length_cm !== z.lengthCm ||
        ex.width_cm !== z.widthCm ||
        ex.status !== z.status
      ) {
        diff.zones.updated.push({
          code: z.code,
          before: { name: ex.name, type: ex.type, xCm: ex.x_cm, yCm: ex.y_cm, lengthCm: ex.length_cm, widthCm: ex.width_cm, status: ex.status },
          after: { name: z.name, type: z.type, xCm: z.xCm, yCm: z.yCm, lengthCm: z.lengthCm, widthCm: z.widthCm, status: z.status },
        });
      }
    }
  }
  for (const r of validRacks) {
    if (!r.existing) {
      diff.racks.created.push({ code: r.code, zoneCode: r.zoneCode, xCm: r.xCm, yCm: r.yCm, lengthCm: r.lengthCm, depthCm: r.depthCm, levels: r.levels, baysPerLevel: r.baysPerLevel });
    } else {
      const ex = r.existing;
      if (
        ex.x_cm !== r.xCm ||
        ex.y_cm !== r.yCm ||
        ex.length_cm !== r.lengthCm ||
        ex.depth_cm !== r.depthCm ||
        ex.height_cm !== r.heightCm ||
        ex.levels !== r.levels ||
        ex.bays_per_level !== r.baysPerLevel ||
        ex.orientation !== r.orientation ||
        ex.status !== r.status
      ) {
        diff.racks.updated.push({
          code: r.code,
          before: { xCm: ex.x_cm, yCm: ex.y_cm, lengthCm: ex.length_cm, depthCm: ex.depth_cm, levels: ex.levels, baysPerLevel: ex.bays_per_level, status: ex.status },
          after: { xCm: r.xCm, yCm: r.yCm, lengthCm: r.lengthCm, depthCm: r.depthCm, levels: r.levels, baysPerLevel: r.baysPerLevel, status: r.status },
        });
      }
    }
  }
  for (const b of validBins) {
    if (!b.existing) {
      diff.bins.created.push({ code: b.code, zoneCode: b.zoneCode, rackCode: b.rackCode, levelNo: b.levelNo, bayNo: b.bayNo, widthCm: b.widthCm, depthCm: b.depthCm, heightCm: b.heightCm });
    } else {
      const ex = b.existing;
      if (
        ex.width_cm !== b.widthCm ||
        ex.depth_cm !== b.depthCm ||
        ex.height_cm !== b.heightCm ||
        ex.level_no !== b.levelNo ||
        ex.bay_no !== b.bayNo ||
        ex.status !== b.status ||
        ex.bin_type !== b.binType
      ) {
        diff.bins.updated.push({
          code: b.code,
          before: { widthCm: ex.width_cm, depthCm: ex.depth_cm, heightCm: ex.height_cm, levelNo: ex.level_no, bayNo: ex.bay_no, status: ex.status },
          after: { widthCm: b.widthCm, depthCm: b.depthCm, heightCm: b.heightCm, levelNo: b.levelNo, bayNo: b.bayNo, status: b.status },
        });
      }
    }
  }

  return {
    canApply: errors.length === 0,
    errors,
    diff,
    validZones,
    validRacks,
    validBins,
  };
}

function applyValidatedExcelInTx({ warehouseId, validated, source, fileName, buffer, msMeta, actor, ip }) {
  if (!validated.canApply) {
    throw ruleViolation(
      'EXCEL_LAYOUT_INVALID',
      `Tệp Excel sơ đồ kho có ${validated.errors.length} lỗi ràng buộc, không có thay đổi nào được ghi.`,
      validated.errors.map((e) => ({ field: `${e.sheet}!R${e.row}.${e.field}`, message: `[${e.sheet} dòng ${e.row}] ${e.message}` })),
    );
  }

  const storedName = `layout-wh${warehouseId}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.xlsx`;
  const storedPath = path.join(excelLayoutUploadDir(), storedName);
  fs.writeFileSync(storedPath, buffer);

  let importId;
  db().transaction(() => {
    const zoneIdByLower = new Map(
      db()
        .prepare('SELECT id, code FROM zones WHERE warehouse_id = ?')
        .all(warehouseId)
        .map((z) => [z.code.toLowerCase(), z.id]),
    );

    // 1. Áp dụng Khu
    for (const z of validated.validZones) {
      if (z.existing) {
        db()
          .prepare(
            `UPDATE zones
             SET name = ?, type = ?, x_cm = ?, y_cm = ?, length_cm = ?, width_cm = ?,
                 display_color = ?, storage_conditions_json = ?, design_temp_max = ?, design_humidity_max = ?,
                 status = ?, updated_at = ${NOW}, updated_by = ?
             WHERE id = ?`,
          )
          .run(
            z.name,
            z.type,
            z.xCm ?? null,
            z.yCm ?? null,
            z.lengthCm ?? null,
            z.widthCm ?? null,
            z.displayColor || '',
            serializeConditions(z.storageConditions),
            z.designTempMax ?? null,
            z.designHumidityMax ?? null,
            z.status,
            actor.id,
            z.existing.id,
          );
        zoneIdByLower.set(z.code.toLowerCase(), z.existing.id);
      } else {
        const zid = Number(
          db()
            .prepare(
              `INSERT INTO zones
                (warehouse_id, code, name, type, x_cm, y_cm, length_cm, width_cm, display_color,
                 storage_conditions_json, design_temp_max, design_humidity_max, status, created_by)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(
              warehouseId,
              z.code,
              z.name,
              z.type,
              z.xCm ?? null,
              z.yCm ?? null,
              z.lengthCm ?? null,
              z.widthCm ?? null,
              z.displayColor || '',
              serializeConditions(z.storageConditions),
              z.designTempMax ?? null,
              z.designHumidityMax ?? null,
              z.status,
              actor.id,
            ).lastInsertRowid,
        );
        zoneIdByLower.set(z.code.toLowerCase(), zid);
      }
    }

    const rackIdByLower = new Map(
      db()
        .prepare('SELECT id, code FROM racks WHERE warehouse_id = ?')
        .all(warehouseId)
        .map((r) => [r.code.toLowerCase(), r.id]),
    );

    // 2. Áp dụng Kệ
    for (const r of validated.validRacks) {
      const zid = zoneIdByLower.get(r.zoneCode.toLowerCase());
      if (r.existing) {
        db()
          .prepare(
            `UPDATE racks
             SET zone_id = ?, x_cm = ?, y_cm = ?, length_cm = ?, depth_cm = ?, orientation = ?,
                 height_cm = ?, levels = ?, bays_per_level = ?, status = ?,
                 updated_at = ${NOW}, updated_by = ?
             WHERE id = ?`,
          )
          .run(zid, r.xCm, r.yCm, r.lengthCm, r.depthCm, r.orientation, r.heightCm, r.levels, r.baysPerLevel, r.status, actor.id, r.existing.id);
        rackIdByLower.set(r.code.toLowerCase(), r.existing.id);
      } else {
        const rid = Number(
          db()
            .prepare(
              `INSERT INTO racks
                (warehouse_id, zone_id, code, x_cm, y_cm, length_cm, depth_cm, orientation,
                 height_cm, levels, bays_per_level, status, created_by)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(warehouseId, zid, r.code, r.xCm, r.yCm, r.lengthCm, r.depthCm, r.orientation, r.heightCm, r.levels, r.baysPerLevel, r.status, actor.id).lastInsertRowid,
        );
        rackIdByLower.set(r.code.toLowerCase(), rid);
      }
    }

    // 3. Áp dụng Ô
    for (const b of validated.validBins) {
      const zid = zoneIdByLower.get(b.zoneCode.toLowerCase());
      const rid = b.rackCode ? rackIdByLower.get(b.rackCode.toLowerCase()) ?? null : null;
      if (b.existing) {
        db()
          .prepare(
            `UPDATE bins
             SET zone_id = ?, rack_id = ?, level_no = ?, bay_no = ?, x_cm = ?, y_cm = ?,
                 width_cm = ?, depth_cm = ?, height_cm = ?, bin_type = ?,
                 capacity_milli = ?, capacity_unit = ?, allow_mixed_items = ?, allow_mixed_lots = ?,
                 status = ?, updated_at = ${NOW}, updated_by = ?
             WHERE id = ?`,
          )
          .run(
            zid,
            rid,
            b.levelNo ?? null,
            b.bayNo ?? null,
            b.xCm ?? null,
            b.yCm ?? null,
            b.widthCm ?? null,
            b.depthCm ?? null,
            b.heightCm ?? null,
            b.binType,
            toMilli(b.capacity),
            b.capacityUnit,
            b.allowMixedItems ? 1 : 0,
            b.allowMixedLots ? 1 : 0,
            b.status,
            actor.id,
            b.existing.id,
          );
      } else {
        db()
          .prepare(
            `INSERT INTO bins
              (zone_id, warehouse_id, code, bin_type, capacity_milli, capacity_unit, allow_mixed_items, allow_mixed_lots,
               rack_id, level_no, bay_no, x_cm, y_cm, width_cm, depth_cm, height_cm, status, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            zid,
            warehouseId,
            b.code,
            b.binType,
            toMilli(b.capacity),
            b.capacityUnit,
            b.allowMixedItems ? 1 : 0,
            b.allowMixedLots ? 1 : 0,
            rid,
            b.levelNo ?? null,
            b.bayNo ?? null,
            b.xCm ?? null,
            b.yCm ?? null,
            b.widthCm ?? null,
            b.depthCm ?? null,
            b.heightCm ?? null,
            b.status,
            actor.id,
          );
      }
    }

    const summary = {
      zonesCreated: validated.diff.zones.created.length,
      zonesUpdated: validated.diff.zones.updated.length,
      racksCreated: validated.diff.racks.created.length,
      racksUpdated: validated.diff.racks.updated.length,
      binsCreated: validated.diff.bins.created.length,
      binsUpdated: validated.diff.bins.updated.length,
    };

    importId = Number(
      db()
        .prepare(
          `INSERT INTO warehouse_excel_imports
            (warehouse_id, source, file_name, stored_file, ms_etag, ms_modified_by, ms_modified_at, summary_json, imported_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          warehouseId,
          source,
          fileName,
          storedName,
          msMeta?.etag ?? '',
          msMeta?.lastModifiedBy ?? '',
          msMeta?.lastModifiedAt ?? null,
          JSON.stringify(summary),
          actor.id,
        ).lastInsertRowid,
    );

    if (source === 'excel_online') {
      db()
        .prepare(
          `UPDATE warehouse_excel_links
           SET last_imported_at = ${NOW}, last_imported_by = ?, last_etag = ?, last_modified_by_name = ?, last_modified_at = ?
           WHERE warehouse_id = ?`,
        )
        .run(actor.id, msMeta?.etag ?? '', msMeta?.lastModifiedBy ?? '', msMeta?.lastModifiedAt ?? null, warehouseId);
    }

    writeAudit({
      userId: actor.id,
      action: 'EXCEL_LAYOUT_APPLY',
      entity: 'warehouses',
      entityId: warehouseId,
      after: {
        importId,
        source,
        fileName,
        storedFile: storedName,
        etag: msMeta?.etag ?? '',
        lastModifiedBy: msMeta?.lastModifiedBy ?? '',
        lastModifiedAt: msMeta?.lastModifiedAt ?? null,
        summary,
        diff: validated.diff,
      },
      ip,
    });
  })();

  return { importId, diff: validated.diff, storedFile: storedName };
}

/** Đọc từ Excel Online để xem trước so sánh trước/sau (không ghi DB). */
export async function previewFromExcelOnline(warehouseId, actor) {
  assertWarehouseAccess(actor, warehouseId);
  const accessToken = requireUserAccessToken(actor);
  const link = db().prepare('SELECT * FROM warehouse_excel_links WHERE warehouse_id = ?').get(warehouseId);
  if (!link || !link.item_id) {
    throw notFound('Kho này chưa từng xuất tệp lên Excel Online. Hãy bấm "Xuất lên Excel Online" trước.');
  }
  const downloaded = await getGraphClient().downloadWorkbook({
    accessToken,
    driveId: link.drive_id,
    itemId: link.item_id,
  });
  const validated = await validateAndDiffExcelBuffer(warehouseId, downloaded.buffer);
  return {
    source: 'excel_online',
    fileName: downloaded.fileName,
    etag: downloaded.etag,
    lastModifiedBy: downloaded.lastModifiedBy,
    lastModifiedAt: downloaded.lastModifiedAt,
    canApply: validated.canApply,
    errors: validated.errors,
    diff: validated.diff,
  };
}

/** Áp dụng thay đổi từ Excel Online sau khi người dùng xác nhận (1 transaction). */
export async function applyFromExcelOnline(warehouseId, actor, ip) {
  assertWarehouseAccess(actor, warehouseId);
  const accessToken = requireUserAccessToken(actor);
  const link = db().prepare('SELECT * FROM warehouse_excel_links WHERE warehouse_id = ?').get(warehouseId);
  if (!link || !link.item_id) {
    throw notFound('Kho này chưa liên kết tệp Excel Online.');
  }
  const downloaded = await getGraphClient().downloadWorkbook({
    accessToken,
    driveId: link.drive_id,
    itemId: link.item_id,
  });
  const validated = await validateAndDiffExcelBuffer(warehouseId, downloaded.buffer);
  return applyValidatedExcelInTx({
    warehouseId,
    validated,
    source: 'excel_online',
    fileName: downloaded.fileName,
    buffer: downloaded.buffer,
    msMeta: downloaded,
    actor,
    ip,
  });
}

/** Dự phòng (khi mất kết nối M365): xem trước từ tệp Excel tải lên từ máy. */
export async function previewFromUploadedExcel(warehouseId, file, actor) {
  assertWarehouseAccess(actor, warehouseId);
  if (!file?.buffer) throw badRequest('Chưa chọn tệp Excel (.xlsx).');
  const validated = await validateAndDiffExcelBuffer(warehouseId, file.buffer);
  return {
    source: 'file_upload',
    fileName: file.originalname || 'so-do-kho.xlsx',
    etag: '',
    lastModifiedBy: actor.fullName ?? actor.username,
    lastModifiedAt: new Date().toISOString(),
    canApply: validated.canApply,
    errors: validated.errors,
    diff: validated.diff,
  };
}

/** Dự phòng: áp dụng thay đổi từ tệp Excel tải lên từ máy (1 transaction). */
export async function applyFromUploadedExcel(warehouseId, file, actor, ip) {
  assertWarehouseAccess(actor, warehouseId);
  if (!file?.buffer) throw badRequest('Chưa chọn tệp Excel (.xlsx).');
  const validated = await validateAndDiffExcelBuffer(warehouseId, file.buffer);
  return applyValidatedExcelInTx({
    warehouseId,
    validated,
    source: 'file_upload',
    fileName: file.originalname || 'so-do-kho.xlsx',
    buffer: file.buffer,
    msMeta: { etag: '', lastModifiedBy: actor.fullName ?? actor.username, lastModifiedAt: new Date().toISOString() },
    actor,
    ip,
  });
}
