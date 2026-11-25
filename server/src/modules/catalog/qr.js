import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { badRequest, forbidden, notFound } from '../../core/errors/index.js';
import { canUseWarehouse } from '../../core/warehouseScope.js';
import { db } from './common.js';
import { ZONE_TYPES } from './schema.js';

const require = createRequire(import.meta.url);
// Font DejaVu có đủ dấu tiếng Việt
const FONT = require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf');
const FONT_BOLD = require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf');

function hasTable(name) {
  return !!db().prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
}

/**
 * Giải mã nội dung QR / mã quét (UC42 + GĐ6B Phần B).
 * Định dạng: LOC:<mã kho>/<mã ô>, RCK:<mã kho>/<mã kệ>, LOT:<mã hàng>/<số lô>, ITM:<mã hàng>, DOC:<số chứng từ>.
 * Không có tiền tố thì thử lần lượt: mã hàng, mã ô, mã kệ, số lô, số chứng từ.
 * BR17: nếu truyền `actor`, chặn xem đối tượng thuộc kho không được phân quyền.
 */
export function resolveScan(raw, actor = null) {
  const code = String(raw ?? '').trim();
  if (!code) throw badRequest('Mã quét trống.');
  const m = /^([A-Z]{3}):(.+)$/i.exec(code);
  const prefix = m?.[1].toUpperCase();
  const value = m ? m[2].trim() : code;

  const assertWh = (whId, altWhId = null) => {
    if (!actor || !whId) return;
    if (canUseWarehouse(actor, whId)) return;
    if (altWhId && canUseWarehouse(actor, altWhId)) return;
    throw forbidden('Bạn không có quyền xem dữ liệu của kho này (BR17).');
  };

  const asItem = (c) => {
    const r = db().prepare('SELECT id, code, name FROM items WHERE code = ?').get(c);
    return r && { type: 'item', id: r.id, itemCode: r.code, label: `${r.code} – ${r.name}` };
  };
  const asBin = (wh, bin) => {
    const r = wh
      ? db()
          .prepare(
            `SELECT b.id, b.code, b.warehouse_id, b.zone_id, b.rack_id, w.code AS wcode
             FROM bins b JOIN warehouses w ON w.id = b.warehouse_id WHERE w.code = ? AND b.code = ?`,
          )
          .get(wh, bin)
      : db()
          .prepare(
            `SELECT b.id, b.code, b.warehouse_id, b.zone_id, b.rack_id, w.code AS wcode
             FROM bins b JOIN warehouses w ON w.id = b.warehouse_id WHERE b.code = ? LIMIT 2`,
          )
          .all(bin);
    const row = Array.isArray(r) ? (r.length === 1 ? r[0] : null) : r;
    if (!row) return null;
    assertWh(row.warehouse_id);
    return {
      type: 'bin',
      id: row.id,
      warehouseId: row.warehouse_id,
      warehouseCode: row.wcode,
      zoneId: row.zone_id,
      rackId: row.rack_id ?? null,
      binCode: row.code,
      label: `Ô ${row.code} (kho ${row.wcode})`,
    };
  };
  const asRack = (wh, rackCode) => {
    if (!hasTable('racks')) return null;
    const r = wh
      ? db()
          .prepare(
            `SELECT r.id, r.code, r.warehouse_id, r.zone_id, w.code AS wcode, z.code AS zcode
             FROM racks r JOIN warehouses w ON w.id = r.warehouse_id JOIN zones z ON z.id = r.zone_id
             WHERE w.code = ? AND r.code = ?`,
          )
          .get(wh, rackCode)
      : db()
          .prepare(
            `SELECT r.id, r.code, r.warehouse_id, r.zone_id, w.code AS wcode, z.code AS zcode
             FROM racks r JOIN warehouses w ON w.id = r.warehouse_id JOIN zones z ON z.id = r.zone_id
             WHERE r.code = ? LIMIT 2`,
          )
          .all(rackCode);
    const row = Array.isArray(r) ? (r.length === 1 ? r[0] : null) : r;
    if (!row) return null;
    assertWh(row.warehouse_id);
    return {
      type: 'rack',
      id: row.id,
      warehouseId: row.warehouse_id,
      warehouseCode: row.wcode,
      zoneId: row.zone_id,
      zoneCode: row.zcode,
      rackCode: row.code,
      label: `Kệ ${row.code} (khu ${row.zcode}, kho ${row.wcode})`,
    };
  };
  const asLot = (itemCode, lotNo) => {
    const r = itemCode
      ? db()
          .prepare('SELECT l.id, l.lot_no, l.item_id, i.code FROM lots l JOIN items i ON i.id = l.item_id WHERE i.code = ? AND l.lot_no = ?')
          .get(itemCode, lotNo)
      : db()
          .prepare('SELECT l.id, l.lot_no, l.item_id, i.code FROM lots l JOIN items i ON i.id = l.item_id WHERE l.lot_no = ? LIMIT 2')
          .all(lotNo);
    const row = Array.isArray(r) ? (r.length === 1 ? r[0] : null) : r;
    return row && { type: 'lot', id: row.id, itemId: row.item_id, itemCode: row.code, lotNo: row.lot_no, label: `Lô ${row.lot_no} (${row.code})` };
  };
  const asDocument = (docNo) => {
    if (hasTable('inventory_documents')) {
      const r = db().prepare('SELECT id, doc_no, doc_type, warehouse_id, dest_warehouse_id FROM inventory_documents WHERE doc_no = ?').get(docNo);
      if (r) {
        assertWh(r.warehouse_id, r.dest_warehouse_id);
        const names = { NK: 'Phiếu nhập kho', XK: 'Phiếu xuất kho', CK: 'Phiếu chuyển kho', LR: 'Lắp ráp / tháo dỡ', DK: 'Số dư đầu kỳ' };
        return {
          type: 'document',
          id: r.id,
          docType: r.doc_type,
          docNo: r.doc_no,
          warehouseId: r.warehouse_id,
          label: `${names[r.doc_type] ?? r.doc_type} ${r.doc_no}`,
        };
      }
    }
    if (hasTable('production_orders')) {
      const po = db().prepare('SELECT id, doc_no, material_warehouse_id, finished_warehouse_id FROM production_orders WHERE doc_no = ?').get(docNo);
      if (po) {
        assertWh(po.material_warehouse_id, po.finished_warehouse_id);
        return { type: 'document', id: po.id, docType: 'LSX', docNo: po.doc_no, label: `Lệnh sản xuất ${po.doc_no}` };
      }
    }
    if (hasTable('stocktakes')) {
      const st = db().prepare('SELECT id, doc_no, warehouse_id FROM stocktakes WHERE doc_no = ?').get(docNo);
      if (st) {
        assertWh(st.warehouse_id);
        return { type: 'document', id: st.id, docType: 'KK', docNo: st.doc_no, warehouseId: st.warehouse_id, label: `Phiếu kiểm kê ${st.doc_no}` };
      }
    }
    if (hasTable('purchase_orders')) {
      const dmh = db().prepare('SELECT id, doc_no FROM purchase_orders WHERE doc_no = ?').get(docNo);
      if (dmh) {
        return { type: 'document', id: dmh.id, docType: 'DMH', docNo: dmh.doc_no, label: `Đơn mua hàng ${dmh.doc_no}` };
      }
    }
    if (hasTable('sales_orders')) {
      const dbh = db().prepare('SELECT id, doc_no FROM sales_orders WHERE doc_no = ?').get(docNo);
      if (dbh) {
        return { type: 'document', id: dbh.id, docType: 'DBH', docNo: dbh.doc_no, label: `Đơn bán hàng ${dbh.doc_no}` };
      }
    }
    return null;
  };
  const split = (v) => {
    const i = v.indexOf('/');
    return i < 0 ? [null, v] : [v.slice(0, i), v.slice(i + 1)];
  };

  let found = null;
  if (prefix === 'ITM') found = asItem(value);
  else if (prefix === 'LOC') found = asBin(...split(value));
  else if (prefix === 'RCK') found = asRack(...split(value));
  else if (prefix === 'LOT') found = asLot(...split(value));
  else if (prefix === 'DOC') found = asDocument(value);
  else found = asItem(code) ?? asBin(null, code) ?? asRack(null, code) ?? asLot(null, code) ?? asDocument(code);

  if (!found) throw notFound(`Không tìm thấy đối tượng ứng với mã "${code}".`);
  return { ...found, code };
}

// ---------- In nhãn QR ----------

function labelsFor(type, ids) {
  const ph = ids.map(() => '?').join(',');
  if (type === 'bin') {
    return db()
      .prepare(
        `SELECT b.code, w.code AS wcode, w.name AS wname, z.code AS zcode, z.type AS ztype FROM bins b
         JOIN zones z ON z.id = b.zone_id JOIN warehouses w ON w.id = b.warehouse_id WHERE b.id IN (${ph}) ORDER BY w.code, z.code, b.code`,
      )
      .all(...ids)
      .map((r) => ({ qr: `LOC:${r.wcode}/${r.code}`, title: r.code, lines: [`Kho ${r.wcode} – ${r.wname}`, `Khu ${r.zcode} (${ZONE_TYPES[r.ztype] ?? r.ztype})`] }));
  }
  if (type === 'rack') {
    return db()
      .prepare(
        `SELECT r.code, r.levels, r.bays_per_level, r.length_cm, r.depth_cm, r.height_cm,
                w.code AS wcode, w.name AS wname, z.code AS zcode
         FROM racks r JOIN zones z ON z.id = r.zone_id JOIN warehouses w ON w.id = r.warehouse_id
         WHERE r.id IN (${ph}) ORDER BY w.code, z.code, r.code`,
      )
      .all(...ids)
      .map((r) => ({
        qr: `RCK:${r.wcode}/${r.code}`,
        title: `Kệ ${r.code}`,
        lines: [`Kho ${r.wcode} · Khu ${r.zcode}`, `${r.levels} tầng × ${r.bays_per_level} ngăn (${r.length_cm}×${r.depth_cm}×${r.height_cm} cm)`],
      }));
  }
  if (type === 'item') {
    return db()
      .prepare(`SELECT i.code, i.name, u.code AS ucode FROM items i JOIN units u ON u.id = i.base_unit_id WHERE i.id IN (${ph}) ORDER BY i.code`)
      .all(...ids)
      .map((r) => ({ qr: `ITM:${r.code}`, title: r.code, lines: [r.name, `ĐVT: ${r.ucode}`] }));
  }
  if (type === 'lot') {
    return db()
      .prepare(`SELECT l.lot_no, l.exp_date, i.code, i.name FROM lots l JOIN items i ON i.id = l.item_id WHERE l.id IN (${ph}) ORDER BY i.code, l.lot_no`)
      .all(...ids)
      .map((r) => ({
        qr: `LOT:${r.code}/${r.lot_no}`,
        title: r.lot_no,
        lines: [`${r.code} – ${r.name}`, r.exp_date ? `HSD: ${r.exp_date.split('-').reverse().join('/')}` : 'Không có hạn dùng'],
      }));
  }
  throw badRequest('Loại nhãn không hợp lệ.');
}

const MM = 72 / 25.4;

/**
 * Sinh PDF nhãn QR. Khổ tem chưa được chốt (SRS mục 10), tạm dùng giấy A4 chia 3 × 8 tem (70 × 37 mm).
 */
export async function buildLabelsPdf(type, ids) {
  const labels = labelsFor(type, ids);
  if (!labels.length) throw notFound('Không có đối tượng nào để in nhãn.');

  const doc = new PDFDocument({ size: 'A4', margin: 0, info: { Title: 'Nhãn QR' } });
  doc.registerFont('regular', FONT);
  doc.registerFont('bold', FONT_BOLD);
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  const cols = 3;
  const rows = 8;
  const w = 70 * MM;
  const h = (297 / rows) * MM;
  const qrSize = 30 * MM;

  for (let i = 0; i < labels.length; i++) {
    const pos = i % (cols * rows);
    if (i > 0 && pos === 0) doc.addPage();
    const x = (pos % cols) * w;
    const y = Math.floor(pos / cols) * h;
    const l = labels[i];
    const png = await QRCode.toBuffer(l.qr, { errorCorrectionLevel: 'M', margin: 0, width: 300 });
    doc.image(png, x + 3 * MM, y + (h - qrSize) / 2, { width: qrSize, height: qrSize });
    const tx = x + 3 * MM + qrSize + 3 * MM;
    const tw = w - (tx - x) - 3 * MM;
    doc.font('bold').fontSize(11).text(l.title, tx, y + 6 * MM, { width: tw, lineBreak: false, ellipsis: true });
    let ty = y + 12 * MM;
    for (const line of l.lines) {
      doc.font('regular').fontSize(7).text(line, tx, ty, { width: tw, height: 7 * MM, ellipsis: true });
      ty += 7 * MM;
    }
    doc.font('regular').fontSize(5.5).fillColor('#666').text(l.qr, tx, y + h - 6 * MM, { width: tw, lineBreak: false, ellipsis: true });
    doc.fillColor('black');
  }
  doc.end();
  return done;
}
