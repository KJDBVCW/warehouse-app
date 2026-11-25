import { ruleViolation } from './errors/index.js';

/** Hai hình chữ nhật có chồng lấn diện tích dương không (chạm cạnh được phép). */
export function rectsOverlap(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** Hình chữ nhật `inner` có nằm gọn trong `outer` không. */
export function rectInside(inner, outer) {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.w <= outer.x + outer.w &&
    inner.y + inner.h <= outer.y + outer.h
  );
}

/** Khung chiếm chỗ trên mặt bằng (x, y, w, h theo trục X=dài, Y=rộng) của một kệ. */
export function rackFootprint(r) {
  const x = r.xCm ?? r.x_cm;
  const y = r.yCm ?? r.y_cm;
  const length = r.lengthCm ?? r.length_cm;
  const depth = r.depthCm ?? r.depth_cm;
  const orientation = r.orientation ?? 'horizontal';
  return orientation === 'vertical'
    ? { x, y, w: depth, h: length }
    : { x, y, w: length, h: depth };
}

/** Khung chiếm chỗ trên mặt bằng của một khu (trả null nếu chưa khai báo tọa độ). */
export function zoneFootprint(z) {
  const x = z.xCm ?? z.x_cm;
  const y = z.yCm ?? z.y_cm;
  const w = z.lengthCm ?? z.length_cm;
  const h = z.widthCm ?? z.width_cm;
  if (x === null || x === undefined || y === null || y === undefined || !w || !h) return null;
  return { x, y, w, h };
}

/** Khung mặt bằng của một kho (trả null nếu chưa khai báo kích thước). */
export function warehouseBounds(w) {
  const len = w.lengthCm ?? w.length_cm;
  const wid = w.widthCm ?? w.width_cm;
  if (!len || !wid) return null;
  return { x: 0, y: 0, w: len, h: wid };
}

/** Kiểm tra cửa và lối đi nằm gọn trong kích thước kho. */
export function assertDoorsAndAislesInsideWarehouse(whBounds, doors = [], aisles = []) {
  if (!whBounds) return;
  for (let i = 0; i < doors.length; i++) {
    const d = doors[i];
    const wallLen = d.wall === 'top' || d.wall === 'bottom' ? whBounds.w : whBounds.h;
    if (d.offsetCm + d.widthCm > wallLen) {
      throw ruleViolation(
        'BR-LY1_OUT_OF_BOUNDS',
        `Cửa "${d.label || d.type}" vượt chiều dài cạnh kho (${d.offsetCm + d.widthCm} cm > ${wallLen} cm).`,
        [{ field: `doors.${i}`, message: 'Cửa nằm ngoài cạnh kho.' }],
      );
    }
  }
  for (let i = 0; i < aisles.length; i++) {
    const a = aisles[i];
    const rect = { x: a.xCm, y: a.yCm, w: a.lengthCm, h: a.widthCm };
    if (!rectInside(rect, whBounds)) {
      throw ruleViolation(
        'BR-LY1_OUT_OF_BOUNDS',
        `Lối đi "${a.code || i + 1}" nằm ngoài mặt bằng kho (${whBounds.w} × ${whBounds.h} cm).`,
        [{ field: `aisles.${i}`, message: 'Lối đi nằm ngoài mặt bằng kho.' }],
      );
    }
  }
}

/** Kiểm tra khu nằm trong kho và không chồng lên khu khác. */
export function assertZoneGeometry(zoneRect, whBounds, otherZones = [], label = '') {
  if (!zoneRect) return;
  if (whBounds && !rectInside(zoneRect, whBounds)) {
    throw ruleViolation(
      'BR-LY1_OUT_OF_BOUNDS',
      `Khu ${label} (${zoneRect.x},${zoneRect.y} kích thước ${zoneRect.w}×${zoneRect.h} cm) nằm ngoài mặt bằng kho (${whBounds.w}×${whBounds.h} cm).`,
      [{ field: 'lengthCm', message: 'Khu nằm ngoài mặt bằng kho.' }],
    );
  }
  for (const oz of otherZones) {
    const oRect = zoneFootprint(oz);
    if (!oRect) continue;
    if (rectsOverlap(zoneRect, oRect)) {
      throw ruleViolation(
        'BR-LY3_OVERLAP',
        `Khu ${label} chồng lấn với khu "${oz.code}".`,
        [{ field: 'xCm', message: `Chồng lấn với khu "${oz.code}".` }],
      );
    }
  }
}

/** Kiểm tra kệ nằm trong khu/kho và không chồng lên kệ khác. */
export function assertRackGeometry(rack, zone, whBounds, otherRacks = []) {
  const rRect = rackFootprint(rack);
  const zRect = zoneFootprint(zone);
  if (zRect) {
    if (!rectInside(rRect, zRect)) {
      throw ruleViolation(
        'BR-LY1_OUT_OF_BOUNDS',
        `Kệ "${rack.code}" (${rRect.x},${rRect.y} kích thước ${rRect.w}×${rRect.h} cm) nằm ngoài phạm vi khu "${zone.code}" (${zRect.x},${zRect.y} kích thước ${zRect.w}×${zRect.h} cm).`,
        [{ field: 'xCm', message: `Kệ nằm ngoài khu "${zone.code}".` }],
      );
    }
  } else if (whBounds && !rectInside(rRect, whBounds)) {
    throw ruleViolation(
      'BR-LY1_OUT_OF_BOUNDS',
      `Kệ "${rack.code}" nằm ngoài mặt bằng kho (${whBounds.w}×${whBounds.h} cm).`,
      [{ field: 'xCm', message: 'Kệ nằm ngoài mặt bằng kho.' }],
    );
  }
  for (const or of otherRacks) {
    const oRect = rackFootprint(or);
    if (rectsOverlap(rRect, oRect)) {
      throw ruleViolation(
        'BR-LY3_OVERLAP',
        `Kệ "${rack.code}" chồng lấn với kệ "${or.code}".`,
        [{ field: 'xCm', message: `Chồng lấn với kệ "${or.code}".` }],
      );
    }
  }
}

/** Kiểm tra ô thuộc kệ không vượt kích thước / số tầng / số ngăn của kệ. */
export function assertBinFitsRack(bin, rack) {
  if (!rack) return;
  const levelNo = bin.levelNo ?? bin.level_no;
  const bayNo = bin.bayNo ?? bin.bay_no;
  const widthCm = bin.widthCm ?? bin.width_cm;
  const depthCm = bin.depthCm ?? bin.depth_cm;
  const heightCm = bin.heightCm ?? bin.height_cm;

  if (levelNo != null && (levelNo < 1 || levelNo > rack.levels)) {
    throw ruleViolation(
      'BR-LY1_OUT_OF_BOUNDS',
      `Ô "${bin.code}": tầng ${levelNo} vượt số tầng của kệ "${rack.code}" (${rack.levels} tầng).`,
      [{ field: 'levelNo', message: `Tầng phải từ 1 đến ${rack.levels}.` }],
    );
  }
  if (bayNo != null && (bayNo < 1 || bayNo > rack.bays_per_level)) {
    throw ruleViolation(
      'BR-LY1_OUT_OF_BOUNDS',
      `Ô "${bin.code}": ngăn ${bayNo} vượt số ngăn mỗi tầng của kệ "${rack.code}" (${rack.bays_per_level} ngăn).`,
      [{ field: 'bayNo', message: `Ngăn phải từ 1 đến ${rack.bays_per_level}.` }],
    );
  }
  if (widthCm != null && widthCm * rack.bays_per_level > rack.length_cm) {
    throw ruleViolation(
      'BR-LY1_OUT_OF_BOUNDS',
      `Ô "${bin.code}": rộng ${widthCm} cm × ${rack.bays_per_level} ngăn = ${widthCm * rack.bays_per_level} cm vượt chiều dài kệ "${rack.code}" (${rack.length_cm} cm).`,
      [{ field: 'widthCm', message: 'Chiều rộng ô vượt kích thước kệ.' }],
    );
  }
  if (depthCm != null && depthCm > rack.depth_cm) {
    throw ruleViolation(
      'BR-LY1_OUT_OF_BOUNDS',
      `Ô "${bin.code}": sâu ${depthCm} cm vượt chiều sâu kệ "${rack.code}" (${rack.depth_cm} cm).`,
      [{ field: 'depthCm', message: 'Chiều sâu ô vượt kích thước kệ.' }],
    );
  }
  if (heightCm != null && heightCm * rack.levels > rack.height_cm) {
    throw ruleViolation(
      'BR-LY1_OUT_OF_BOUNDS',
      `Ô "${bin.code}": cao ${heightCm} cm × ${rack.levels} tầng = ${heightCm * rack.levels} cm vượt chiều cao kệ "${rack.code}" (${rack.height_cm} cm).`,
      [{ field: 'heightCm', message: 'Chiều cao ô vượt kích thước kệ.' }],
    );
  }
}

/** Kiểm tra ô sàn nằm trong khu/kho. */
export function assertFloorBinGeometry(bin, zone, whBounds) {
  const x = bin.xCm ?? bin.x_cm;
  const y = bin.yCm ?? bin.y_cm;
  const w = bin.widthCm ?? bin.width_cm;
  const h = bin.depthCm ?? bin.depth_cm;
  if (x === null || x === undefined || y === null || y === undefined || !w || !h) return;
  const rect = { x, y, w, h };
  const zRect = zoneFootprint(zone);
  if (zRect && !rectInside(rect, zRect)) {
    throw ruleViolation(
      'BR-LY1_OUT_OF_BOUNDS',
      `Ô sàn "${bin.code}" nằm ngoài phạm vi khu "${zone.code}".`,
      [{ field: 'xCm', message: `Ô sàn nằm ngoài khu "${zone.code}".` }],
    );
  }
  if (whBounds && !rectInside(rect, whBounds)) {
    throw ruleViolation(
      'BR-LY1_OUT_OF_BOUNDS',
      `Ô sàn "${bin.code}" nằm ngoài mặt bằng kho.`,
      [{ field: 'xCm', message: 'Ô sàn nằm ngoài mặt bằng kho.' }],
    );
  }
}
