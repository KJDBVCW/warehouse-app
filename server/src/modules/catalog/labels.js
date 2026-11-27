import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';
import { badRequest, forbidden, notFound } from '../../core/errors/index.js';
import { allowedWarehouseIds } from '../../core/warehouseScope.js';
import { db } from './common.js';
import { ZONE_TYPES } from './schema.js';

const require = createRequire(import.meta.url);
const FONT = require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf');
const FONT_BOLD = require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf');

function locationLabelsFor(type, ids) {
  const ph = ids.map(() => '?').join(',');
  if (type === 'bin') {
    return db()
      .prepare(
        `SELECT b.code, b.warehouse_id, b.level_no, b.bay_no, rk.code AS rack_code,
                w.code AS wcode, w.name AS wname, z.code AS zcode, z.type AS ztype
         FROM bins b
         JOIN zones z ON z.id = b.zone_id
         JOIN warehouses w ON w.id = b.warehouse_id
         LEFT JOIN racks rk ON rk.id = b.rack_id
         WHERE b.id IN (${ph})
         ORDER BY w.code, z.code, COALESCE(rk.code, ''), COALESCE(b.level_no, 0), COALESCE(b.bay_no, 0), b.code`,
      )
      .all(...ids)
      .map((r) => ({
        warehouseId: r.warehouse_id,
        tag: 'VỊ TRÍ Ô',
        code: r.code,
        lines: [
          `Kho ${r.wcode} – ${r.wname}`,
          r.rack_code
            ? `Khu ${r.zcode} · Kệ ${r.rack_code} (T${r.level_no ?? '—'}–N${r.bay_no ?? '—'})`
            : `Khu ${r.zcode} (${ZONE_TYPES[r.ztype] ?? r.ztype})`,
        ],
      }));
  }
  if (type === 'rack') {
    return db()
      .prepare(
        `SELECT r.code, r.warehouse_id, r.levels, r.bays_per_level, r.length_cm, r.depth_cm, r.height_cm,
                w.code AS wcode, w.name AS wname, z.code AS zcode
         FROM racks r
         JOIN zones z ON z.id = r.zone_id
         JOIN warehouses w ON w.id = r.warehouse_id
         WHERE r.id IN (${ph})
         ORDER BY w.code, z.code, r.code`,
      )
      .all(...ids)
      .map((r) => ({
        warehouseId: r.warehouse_id,
        tag: 'NHÃN KỆ',
        code: r.code,
        lines: [
          `Kho ${r.wcode} – ${r.wname} · Khu ${r.zcode}`,
          `${r.levels} tầng × ${r.bays_per_level} ngăn (${r.length_cm}×${r.depth_cm}×${r.height_cm} cm)`,
        ],
      }));
  }
  throw badRequest('Loại nhãn vị trí không hợp lệ (chỉ hỗ trợ kệ và ô).');
}

const MM = 72 / 25.4;

/**
 * GĐ6D Phần 2: Sinh PDF nhãn vị trí kệ và ô bằng chữ to dễ đọc bằng mắt (không dùng mã vạch/hình quét).
 * Giấy A4 chia 3 × 8 tem (70 × 37 mm).
 */
export async function buildLocationLabelsPdf(type, ids, actor) {
  const labels = locationLabelsFor(type, ids);
  const allowed = allowedWarehouseIds(actor);
  if (allowed !== null) {
    const warehouseIds = new Set(allowed);
    if (labels.some((label) => !warehouseIds.has(label.warehouseId))) {
      throw forbidden('Bạn không được in nhãn của kho này.');
    }
  }
  if (!labels.length) throw notFound('Không có vị trí nào để in nhãn.');

  const doc = new PDFDocument({ size: 'A4', margin: 0, info: { Title: 'Nhãn vị trí kho' } });
  doc.registerFont('regular', FONT);
  doc.registerFont('bold', FONT_BOLD);
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  const cols = 3;
  const rows = 8;
  const w = 70 * MM;
  const h = (297 / rows) * MM;
  const pad = 3 * MM;

  for (let i = 0; i < labels.length; i++) {
    const pos = i % (cols * rows);
    if (i > 0 && pos === 0) doc.addPage();
    const x = (pos % cols) * w;
    const y = Math.floor(pos / cols) * h;
    const l = labels[i];

    // Khung tem rõ ràng để cắt dán
    doc
      .strokeColor('#8c8c8c')
      .lineWidth(0.6)
      .rect(x + 1.5 * MM, y + 1.5 * MM, w - 3 * MM, h - 3 * MM)
      .stroke();

    const innerW = w - pad * 2;
    doc.fillColor('#595959').font('bold').fontSize(7).text(l.tag, x + pad, y + 3.2 * MM, {
      width: innerW,
      align: 'center',
      lineBreak: false,
    });

    // Mã vị trí in chữ to đậm ở trung tâm tem
    const codeFontSize = l.code.length > 14 ? 14 : l.code.length > 10 ? 17 : 20;
    doc.fillColor('#000000').font('bold').fontSize(codeFontSize).text(l.code, x + pad, y + 8 * MM, {
      width: innerW,
      align: 'center',
      lineBreak: false,
      ellipsis: true,
    });

    // Dòng thông tin kho / khu / kệ bên dưới
    let ty = y + 21 * MM;
    for (const line of l.lines) {
      doc.fillColor('#262626').font('regular').fontSize(7.5).text(line, x + pad, ty, {
        width: innerW,
        align: 'center',
        lineBreak: false,
        ellipsis: true,
      });
      ty += 5.5 * MM;
    }
    doc.fillColor('#000000');
  }

  doc.end();
  return done;
}
