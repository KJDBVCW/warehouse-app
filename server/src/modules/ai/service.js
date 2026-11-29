import { getDb } from '../../db/connection.js';
import { hasPermission } from '../../core/permissions/index.js';
import { allowedWarehouseIds } from '../../core/warehouseScope.js';
import { fromMilli } from '../../core/qty.js';
import { listPendingApprovals } from '../inventory/service.js';
import { getStockAgingReport } from '../reports/stockAging.js';
import { searchAllDocuments } from '../documents/quickSearch.js';

const db = () => getDb();

export function normalizeVi(text = '') {
  return String(text)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9\s\-/:,_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function whClause(allowed, alias) {
  if (allowed === null) return { sql: '1=1', params: [] };
  if (!allowed.length) return { sql: '1=0', params: [] };
  return { sql: `${alias} IN (${allowed.map(() => '?').join(',')})`, params: allowed };
}

const ACTION_CATALOG = [
  { key: 'dashboard', label: 'Mở Dashboard – Tổng quan', desc: 'Tổng quan tồn kho, việc cần xử lý và biểu đồ điều hành', route: '/dashboard', fn: 'DASHBOARD', action: 'view', keywords: ['dashboard', 'tong quan', 'bieu do', 'trang chu'] },
  { key: 'wh-process', label: 'Quy trình nghiệp vụ Kho', desc: 'Sơ đồ luồng nhập, xuất, chuyển, kiểm kê, tính giá', route: '/warehouse/process', fn: 'INV_RECEIPT', action: 'view', keywords: ['quy trinh kho', 'nghiep vu kho'] },
  { key: 'wh-receipt', label: 'Phiếu nhập kho (NK)', desc: 'Lập hoặc tra cứu phiếu nhập kho', route: '/warehouse/receipts', fn: 'INV_RECEIPT', action: 'view', keywords: ['nhap kho', 'phieu nhap', 'tao phieu nhap'] },
  { key: 'wh-issue', label: 'Phiếu xuất kho (XK)', desc: 'Lập hoặc tra cứu phiếu xuất kho', route: '/warehouse/issues', fn: 'INV_ISSUE', action: 'view', keywords: ['xuat kho', 'phieu xuat', 'tao phieu xuat'] },
  { key: 'wh-transfer', label: 'Chuyển kho nội bộ (CK)', desc: 'Xuất chuyển, nhận hàng đi đường và xử lý chênh lệch', route: '/warehouse/transfers', fn: 'INV_TRANSFER', action: 'view', keywords: ['chuyen kho', 'dieu chuyen', 'hang di duong'] },
  { key: 'wh-delivery', label: 'Giao nhận hàng theo chuyến', desc: 'Lịch giao hàng, tài xế và trạng thái giao', route: '/warehouse/delivery', fn: 'INV_ISSUE', action: 'view', keywords: ['giao hang', 'giao nhan', 'chuyen xe', 'van chuyen'] },
  { key: 'wh-stocktake', label: 'Kiểm kê kho (KK)', desc: 'Tạo đợt kiểm kê, đếm tồn và xử lý chênh lệch', route: '/warehouse/stocktake', fn: 'STOCKTAKE', action: 'view', keywords: ['kiem ke', 'dem ton'] },
  { key: 'wh-control', label: 'Kiểm soát & Bàn giao ca', desc: 'Nhiệt độ/độ ẩm, an toàn PCCC, hàng hư hỏng, bàn giao ca', route: '/warehouse/control', fn: 'CAT_WAREHOUSE', action: 'view', keywords: ['nhiet do', 'do am', 'an toan', 'pccc', 'hu hong', 'hang loi', 'ban giao ca'] },
  { key: 'wh-costing', label: 'Tính giá xuất kho', desc: 'Tính giá bình quân gia quyền cuối kỳ', route: '/warehouse/costing', fn: 'COSTING', action: 'view', keywords: ['tinh gia', 'gia von', 'binh quan'] },
  { key: 'purchasing', label: 'Mua hàng & Đơn mua hàng', desc: 'Quy trình mua hàng, DMH, nhập mua, trả lại NCC', route: '/purchasing', fn: 'PURCHASE_ORDER', action: 'view', keywords: ['mua hang', 'don mua', 'nha cung cap'] },
  { key: 'sales', label: 'Bán hàng & Đơn bán hàng', desc: 'Quy trình bán hàng, DBH, xuất bán, hàng bán trả lại', route: '/sales', fn: 'SALES_ORDER', action: 'view', keywords: ['ban hang', 'don ban', 'khach hang'] },
  { key: 'invoices', label: 'Hóa đơn & Đối chiếu', desc: 'Quản lý hóa đơn mua vào/bán ra và đối chiếu phiếu kho', route: '/invoices', fn: 'INVOICE', action: 'view', keywords: ['hoa don', 'doi chieu'] },
  { key: 'layout', label: 'Sơ đồ kho trực quan', desc: 'Xem sơ đồ khuôn viên, luồng vận hành kho & từng ô kệ', route: '/catalog/layout', fn: 'CAT_WAREHOUSE', action: 'view', keywords: ['so do kho', 'ban do kho', 'o ke', 'vi tri'] },
  { key: 'pog', label: 'Quy hoạch vị trí (POG)', desc: 'Gán mặt hàng ↔ ô cố định, bổ sung hàng, tuân thủ POG', route: '/catalog/pog', fn: 'CAT_WAREHOUSE', action: 'view', keywords: ['pog', 'quy hoach', 'bo sung hang', 'sai o'] },
  { key: 'qr', label: 'Quét & In tem mã QR', desc: 'Quét Webcam/Ảnh và in tem QR 6×6 cm', route: '/catalog/qr', fn: 'CAT_WAREHOUSE', action: 'view', keywords: ['qr', 'quet ma', 'in tem'] },
  { key: 'lots', label: 'Quản lý Lô hàng & FEFO', desc: 'Theo dõi hạn sử dụng, truy xuất nguồn gốc và cách ly lô', route: '/catalog/lots', fn: 'CAT_LOT', action: 'view', keywords: ['lo hang', 'han su dung', 'hsd', 'fefo', 'cach ly'] },
  { key: 'doc-search', label: 'Tra cứu chứng từ toàn hệ thống', desc: 'Tìm kiếm gộp mọi chứng từ NK, XK, CK, DMH, DBH, HD...', route: '/general/documents', fn: 'DOC_SEARCH', action: 'view', keywords: ['tra cuu chung tu', 'tim chung tu', 'tat ca phieu'] },
  { key: 'periods', label: 'Kỳ kế toán & Khóa sổ', desc: 'Khóa sổ và mở khóa kỳ kế toán', route: '/general/periods', fn: 'PERIOD_LOCK', action: 'view', keywords: ['khoa so', 'ky ke toan', 'mo khoa ky'] },
  { key: 'report-nxt', label: 'Báo cáo Nhập – Xuất – Tồn', desc: 'Tổng hợp tồn đầu, nhập, xuất, tồn cuối kỳ', route: '/reports?tab=nxt', fn: 'REPORT', action: 'view', keywords: ['nhap xuat ton', 'nxt', 'bao cao ton'] },
  { key: 'report-loc', label: 'Báo cáo Tồn theo vị trí', desc: 'Chi tiết tồn kho theo kho, khu, kệ, ô và lô', route: '/reports?tab=by-location', fn: 'REPORT', action: 'view', keywords: ['ton theo vi tri', 'ton o'] },
  { key: 'report-aging', label: 'Tuổi tồn & Chậm luân chuyển', desc: 'Phân tích hàng tồn lâu ngày và ưu tiên xuất FIFO/FEFO', route: '/reports?tab=aging', fn: 'REPORT', action: 'view', keywords: ['tuoi ton', 'cham luan chuyen', 'ton lau'] },
  { key: 'approvals', label: 'Danh sách chờ duyệt của tôi', desc: 'Xem và duyệt các chứng từ đang chờ bạn phê duyệt', route: '/approvals', fn: null, action: null, keywords: ['cho duyet', 'duyet phieu', 'phe duyet'] },
];

const STATUS_ALIASES = {
  nhap: { codes: ['draft'], label: 'Nháp' },
  draft: { codes: ['draft'], label: 'Nháp' },
  cho_duyet: { codes: ['pending_l1', 'pending_l2'], label: 'Chờ duyệt' },
  choduyet: { codes: ['pending_l1', 'pending_l2'], label: 'Chờ duyệt' },
  cho_duyet_c1: { codes: ['pending_l1'], label: 'Chờ duyệt C1' },
  pending_l1: { codes: ['pending_l1'], label: 'Chờ duyệt C1' },
  cho_duyet_c2: { codes: ['pending_l2'], label: 'Chờ duyệt C2' },
  pending_l2: { codes: ['pending_l2'], label: 'Chờ duyệt C2' },
  da_duyet: { codes: ['approved'], label: 'Đã duyệt' },
  daduyet: { codes: ['approved'], label: 'Đã duyệt' },
  approved: { codes: ['approved'], label: 'Đã duyệt' },
  da_ghi_so: { codes: ['posted'], label: 'Đã ghi sổ' },
  daghiso: { codes: ['posted'], label: 'Đã ghi sổ' },
  ghi_so: { codes: ['posted'], label: 'Đã ghi sổ' },
  posted: { codes: ['posted'], label: 'Đã ghi sổ' },
  da_huy: { codes: ['cancelled'], label: 'Đã hủy' },
  huy: { codes: ['cancelled'], label: 'Đã hủy' },
  cancelled: { codes: ['cancelled'], label: 'Đã hủy' },
};

const VALID_DOC_TYPES = new Set(['NK', 'XK', 'CK', 'LR', 'DK', 'LSX', 'KK', 'DMH', 'DBH', 'HD']);

function parseMonthRange(val) {
  let y;
  let m;
  let match = val.match(/^(\d{1,2})[/-](\d{4})$/);
  if (match) {
    m = Number(match[1]);
    y = Number(match[2]);
  } else {
    match = val.match(/^(\d{4})[/-](\d{1,2})$/);
    if (match) {
      y = Number(match[1]);
      m = Number(match[2]);
    }
  }
  if (!y || !m || m < 1 || m > 12) return null;
  const mm = String(m).padStart(2, '0');
  const lastDay = new Date(y, m, 0).getDate();
  return {
    from: `${y}-${mm}-01`,
    to: `${y}-${mm}-${String(lastDay).padStart(2, '0')}`,
    label: `${mm}/${y}`,
  };
}

/** Phân tách điều kiện có cấu trúc (loai:, kho:, trangthai:, thang:, tu:, den:) + ngữ nghĩa tự nhiên. */
export function parseMultiConditions(rawQuery, actor) {
  const norm = normalizeVi(rawQuery);
  const parsed = {
    docTypes: [],
    warehouseCode: null,
    warehouseId: null,
    statuses: [],
    statusLabel: null,
    from: null,
    to: null,
    freeTokens: [],
    conditions: [],
    hasStructured: false,
  };

  // Trích cặp key:value (hỗ trợ cả tiếng Việt có dấu vì đã normalize)
  let rest = norm;
  const kvRegex = /\b(loai|type|kho|wh|trangthai|tt|status|thang|month|ngay|date|tu|from|den|to):([^\s]+)/g;
  rest = rest.replace(kvRegex, (_, rawKey, rawVal) => {
    const val = rawVal.trim();
    if (!val) return ' ';
    if (rawKey === 'loai' || rawKey === 'type') {
      const types = val
        .toUpperCase()
        .split(',')
        .map((t) => t.trim())
        .filter((t) => VALID_DOC_TYPES.has(t));
      if (types.length) {
        parsed.docTypes.push(...types);
        parsed.hasStructured = true;
      }
    } else if (rawKey === 'kho' || rawKey === 'wh') {
      parsed.warehouseCode = val.toUpperCase();
      parsed.hasStructured = true;
    } else if (rawKey === 'trangthai' || rawKey === 'tt' || rawKey === 'status') {
      const hit = STATUS_ALIASES[val.toLowerCase()];
      if (hit) {
        parsed.statuses.push(...hit.codes);
        parsed.statusLabel = hit.label;
        parsed.hasStructured = true;
      }
    } else if (rawKey === 'thang' || rawKey === 'month') {
      const range = parseMonthRange(val);
      if (range) {
        parsed.from = range.from;
        parsed.to = range.to;
        parsed.conditions.push({ key: 'thang', label: `Tháng: ${range.label}` });
        parsed.hasStructured = true;
      }
    } else if (rawKey === 'ngay' || rawKey === 'date') {
      if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
        parsed.from = val;
        parsed.to = val;
        parsed.conditions.push({ key: 'ngay', label: `Ngày: ${val}` });
        parsed.hasStructured = true;
      }
    } else if (rawKey === 'tu' || rawKey === 'from') {
      if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
        parsed.from = val;
        parsed.conditions.push({ key: 'tu', label: `Từ: ${val}` });
        parsed.hasStructured = true;
      }
    } else if (rawKey === 'den' || rawKey === 'to') {
      if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
        parsed.to = val;
        parsed.conditions.push({ key: 'den', label: `Đến: ${val}` });
        parsed.hasStructured = true;
      }
    }
    return ' ';
  });

  // Nhận diện tự nhiên thêm cho "tháng MM/YYYY" nếu chưa có
  if (!parsed.from && !parsed.to) {
    const mNatural = rest.match(/\bthang\s+(\d{1,2}[/-]\d{4})\b/);
    if (mNatural) {
      const range = parseMonthRange(mNatural[1]);
      if (range) {
        parsed.from = range.from;
        parsed.to = range.to;
        parsed.conditions.push({ key: 'thang', label: `Tháng: ${range.label}` });
        parsed.hasStructured = true;
        rest = rest.replace(mNatural[0], ' ');
      }
    }
  }

  // Giải mã warehouseCode → warehouseId trong phạm vi quyền kho (BR17)
  if (parsed.warehouseCode) {
    const allowed = allowedWarehouseIds(actor);
    const wh = whClause(allowed, 'id');
    const row = db()
      .prepare(`SELECT id, code FROM warehouses WHERE UPPER(code) = ? AND ${wh.sql}`)
      .get(parsed.warehouseCode, ...wh.params);
    if (row) {
      parsed.warehouseId = row.id;
      parsed.warehouseCode = row.code;
      parsed.conditions.push({ key: 'kho', label: `Kho: ${row.code}` });
    } else {
      parsed.warehouseId = -1; // không tồn tại hoặc ngoài quyền
      parsed.conditions.push({ key: 'kho', label: `Kho: ${parsed.warehouseCode}` });
    }
  }

  if (parsed.docTypes.length) {
    parsed.docTypes = [...new Set(parsed.docTypes)];
    parsed.conditions.unshift({ key: 'loai', label: `Loại: ${parsed.docTypes.join(', ')}` });
  }
  if (parsed.statuses.length) {
    parsed.statuses = [...new Set(parsed.statuses)];
    parsed.conditions.push({ key: 'trangthai', label: `Trạng thái: ${parsed.statusLabel}` });
  }

  parsed.freeText = rest.replace(/\s+/g, ' ').trim();
  return parsed;
}

export function getQuickPrompts(actor) {
  const allowed = allowedWarehouseIds(actor);
  const wh = whClause(allowed, 'id');
  const sampleWh =
    db().prepare(`SELECT code FROM warehouses WHERE status = 'active' AND ${wh.sql} ORDER BY id ASC LIMIT 1`).pluck().get(...wh.params) ||
    'K-NVL';
  const curMonth = `${String(new Date().getMonth() + 1).padStart(2, '0')}/${new Date().getFullYear()}`;

  const basic = [
    { label: 'Phiếu chờ tôi duyệt', query: 'phiếu đang chờ duyệt', hint: 'Chứng từ chờ phê duyệt' },
    { label: 'Lô sắp hết hạn 30 ngày', query: 'lô sắp hết hạn 30 ngày', hint: 'Cảnh báo hạn dùng FEFO' },
    { label: 'Hàng tồn thấp dưới định mức', query: 'hàng tồn thấp dưới định mức', hint: 'Dưới ngưỡng Min Stock' },
    { label: 'Hàng chậm luân chuyển', query: 'hàng chậm luân chuyển', hint: 'Tồn lâu chưa xuất' },
    { label: 'Tra tồn hạt nhựa', query: 'tồn kho hạt nhựa', hint: 'SL & vị trí từng ô' },
    { label: 'Mở sơ đồ kho', query: 'mở sơ đồ kho', hint: 'Điều hướng nhanh' },
  ].filter((p) => {
    if (p.query.includes('sơ đồ') && !hasPermission(actor, 'CAT_WAREHOUSE', 'view')) return false;
    if (p.query.includes('chậm luân chuyển') && !hasPermission(actor, 'REPORT', 'view')) return false;
    return true;
  });

  const multi = [
    {
      label: `loai:NK kho:${sampleWh} trangthai:nhap`,
      query: `loai:NK kho:${sampleWh} trangthai:nhap`,
      hint: `Phiếu nhập nháp tại kho ${sampleWh}`,
    },
    {
      label: `loai:XK kho:${sampleWh} thang:${curMonth}`,
      query: `loai:XK kho:${sampleWh} thang:${curMonth}`,
      hint: `Phiếu xuất kho ${sampleWh} trong tháng ${curMonth}`,
    },
    {
      label: `loai:NK,XK trangthai:cho_duyet`,
      query: `loai:NK,XK trangthai:cho_duyet`,
      hint: 'Phiếu nhập & xuất đang chờ duyệt',
    },
    {
      label: `ton kho:${sampleWh} hat nhua`,
      query: `ton kho:${sampleWh} hat nhua`,
      hint: `Tra tồn "hạt nhựa" riêng tại kho ${sampleWh}`,
    },
  ];

  const operators = [
    { token: 'loai:', desc: 'NK, XK, CK, DMH, DBH, HD, LSX, KK' },
    { token: `kho:${sampleWh}`, desc: 'Lọc theo mã kho' },
    { token: 'trangthai:', desc: 'nhap, cho_duyet, da_duyet, da_ghi_so, huy' },
    { token: `thang:${curMonth}`, desc: 'Lọc theo tháng (MM/YYYY)' },
    { token: 'tu:', desc: 'Từ ngày (YYYY-MM-DD)' },
    { token: 'den:', desc: 'Đến ngày (YYYY-MM-DD)' },
  ];

  return { basic, multi, operators, sampleWarehouse: sampleWh };
}

function extractKeyword(raw, norm) {
  const stopWords = [
    'tim', 'tra', 'cuu', 'xem', 'cho', 'toi', 'hoi', 'ton', 'kho', 'hang', 'vat', 'tu', 'o', 'vi', 'tri',
    'nao', 'bao', 'nhieu', 'con', 'phieu', 'chung', 'tu', 'lo', 'sap', 'het', 'han', 'trong', 'ngay',
    'duoi', 'dinh', 'muc', 'thap', 'cham', 'luan', 'chuyen', 'dang', 'duyet', 'mo', 'tao', 'lap', 'ai',
  ];
  const tokens = norm.split(' ').filter((t) => t.length >= 2 && !stopWords.includes(t) && !/^\d+$/.test(t));
  return tokens.join(' ').trim() || raw.trim();
}

function searchStocks(keyword, warehouseId, actor) {
  if (warehouseId === -1) return [];
  const allowed = allowedWarehouseIds(actor);
  const wh = whClause(allowed, 'sb.warehouse_id');
  const conds = ['sb.qty_milli > 0', wh.sql];
  const params = [...wh.params];
  if (warehouseId) {
    conds.push('sb.warehouse_id = ?');
    params.push(warehouseId);
  }
  if (keyword) {
    const like = `%${keyword}%`;
    conds.push('(i.code LIKE ? OR i.name LIKE ? OR b.code LIKE ? OR w.code LIKE ? OR COALESCE(l.lot_no, \'\') LIKE ?)');
    params.push(like, like, like, like, like);
  }
  const rows = db()
    .prepare(
      `SELECT sb.warehouse_id AS warehouseId, w.code AS warehouseCode, w.name AS warehouseName,
              sb.bin_id AS binId, b.code AS binCode,
              sb.item_id AS itemId, i.code AS itemCode, i.name AS itemName, u.code AS unitCode,
              l.lot_no AS lotNo, l.exp_date AS expDate,
              sb.qty_milli AS qtyMilli
       FROM stock_balances sb
       JOIN warehouses w ON w.id = sb.warehouse_id
       JOIN bins b ON b.id = sb.bin_id
       JOIN items i ON i.id = sb.item_id
       JOIN units u ON u.id = i.base_unit_id
       LEFT JOIN lots l ON l.id = sb.lot_id
       WHERE ${conds.join(' AND ')}
       ORDER BY sb.qty_milli DESC
       LIMIT 12`,
    )
    .all(...params);
  return rows.map((r) => ({
    ...r,
    qty: fromMilli(r.qtyMilli),
    route: `/catalog/layout?warehouseId=${r.warehouseId}&binId=${r.binId}`,
  }));
}

function searchLowStock(warehouseId, actor) {
  if (warehouseId === -1) return [];
  const allowed = allowedWarehouseIds(actor);
  const wh = whClause(allowed, 'sb.warehouse_id');
  const conds = [wh.sql];
  const params = [...wh.params];
  if (warehouseId) {
    conds.push('sb.warehouse_id = ?');
    params.push(warehouseId);
  }
  const rows = db()
    .prepare(
      `SELECT i.id AS itemId, i.code AS itemCode, i.name AS itemName, u.code AS unitCode,
              i.min_stock_milli AS minStockMilli,
              COALESCE((SELECT SUM(sb.qty_milli) FROM stock_balances sb WHERE sb.item_id = i.id AND ${conds.join(' AND ')}), 0) AS qtyMilli
       FROM items i
       JOIN units u ON u.id = i.base_unit_id
       WHERE i.status = 'active' AND i.min_stock_milli IS NOT NULL AND i.min_stock_milli > 0
       ORDER BY i.code ASC`,
    )
    .all(...params)
    .filter((r) => r.qtyMilli < r.minStockMilli)
    .slice(0, 12);

  return rows.map((r) => ({
    itemId: r.itemId,
    itemCode: r.itemCode,
    itemName: r.itemName,
    unitCode: r.unitCode,
    qty: fromMilli(r.qtyMilli),
    minStock: fromMilli(r.minStockMilli),
    shortage: fromMilli(r.minStockMilli - r.qtyMilli),
    route: '/reports?tab=nxt',
  }));
}

function searchExpiringLots(days, warehouseId, actor) {
  if (warehouseId === -1) return [];
  if (!hasPermission(actor, 'CAT_LOT', 'view') && !hasPermission(actor, 'REPORT', 'view')) return [];
  const allowed = allowedWarehouseIds(actor);
  const wh = whClause(allowed, 'sb.warehouse_id');
  const today = new Date().toISOString().slice(0, 10);
  const limitDate = new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10);
  const conds = ['sb.qty_milli > 0', wh.sql];
  const params = [...wh.params];
  if (warehouseId) {
    conds.push('sb.warehouse_id = ?');
    params.push(warehouseId);
  }
  const rows = db()
    .prepare(
      `SELECT l.id AS lotId, l.lot_no AS lotNo, l.exp_date AS expDate, l.status,
              i.code AS itemCode, i.name AS itemName, u.code AS unitCode,
              w.code AS warehouseCode,
              SUM(sb.qty_milli) AS qtyMilli
       FROM lots l
       JOIN items i ON i.id = l.item_id
       JOIN units u ON u.id = i.base_unit_id
       JOIN stock_balances sb ON sb.lot_id = l.id AND ${conds.join(' AND ')}
       JOIN warehouses w ON w.id = sb.warehouse_id
       WHERE l.exp_date IS NOT NULL AND l.exp_date <= ?
       GROUP BY l.id, w.id
       ORDER BY l.exp_date ASC
       LIMIT 12`,
    )
    .all(...params, limitDate);

  return rows.map((r) => ({
    ...r,
    qty: fromMilli(r.qtyMilli),
    isExpired: r.expDate < today,
    route: `/catalog/lots?open=${r.lotId}`,
  }));
}

function searchMatchingDocuments(keyword, docTypesFilter, parsed, actor) {
  if (parsed?.warehouseId === -1) return [];
  const types = parsed?.docTypes?.length ? parsed.docTypes : docTypesFilter || [];
  const statuses = parsed?.statuses?.length ? parsed.statuses : [];
  const searchRes = searchAllDocuments(
    {
      q: keyword || undefined,
      types,
      status: statuses.length === 1 ? statuses[0] : undefined,
      warehouseId: parsed?.warehouseId || undefined,
      from: parsed?.from || undefined,
      to: parsed?.to || undefined,
    },
    { all: true },
    actor,
  );
  let rows = searchRes.rows;
  if (statuses.length > 1) {
    const stSet = new Set(statuses);
    rows = rows.filter((r) => stSet.has(r.status));
  }
  return rows.slice(0, 12);
}

async function tryGeminiSummary(query, contextPayload) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text:
                    `Bạn là trợ lý AI quản trị kho doanh nghiệp sản xuất nhựa. Trả lời thật ngắn gọn (tối đa 2 câu tiếng Việt), chính xác hoàn toàn theo số liệu thật sau, không bịa đặt.\n` +
                    `Câu hỏi: "${query}"\nDữ liệu hệ thống: ${JSON.stringify(contextPayload)}`,
                },
              ],
            },
          ],
        }),
      },
    );
    if (!resp.ok) return null;
    const json = await resp.json();
    const txt = json?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    return txt || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function runSmartAiSearch(rawQuery, actor) {
  const query = String(rawQuery || '').trim();
  const norm = normalizeVi(query);

  if (!norm) {
    return {
      query: '',
      intent: 'idle',
      mode: 'local_nlu',
      parsedConditions: [],
      summary: 'Nhập từ khóa cơ bản hoặc kết hợp nhiều điều kiện để tìm nhanh trong toàn bộ hệ thống.',
      actions: ACTION_CATALOG.filter((a) => !a.fn || hasPermission(actor, a.fn, a.action)).slice(0, 6),
      documents: [],
      stocks: [],
      lots: [],
      lowStocks: [],
      approvals: [],
    };
  }

  const parsed = parseMultiConditions(query, actor);
  const cleanNorm = parsed.freeText;

  const actions = !parsed.hasStructured
    ? ACTION_CATALOG.filter((a) => {
        if (a.fn && !hasPermission(actor, a.fn, a.action)) return false;
        const hay = normalizeVi(`${a.label} ${a.desc} ${a.keywords.join(' ')}`);
        return a.keywords.some((k) => norm.includes(k)) || hay.includes(norm);
      }).slice(0, 6)
    : [];

  let intent = parsed.hasStructured ? 'multi_condition' : 'general_search';
  let summary = '';
  let documents = [];
  let stocks = [];
  let lots = [];
  let lowStocks = [];
  let approvals = [];

  // 0. Tìm kiếm nhiều điều kiện có cấu trúc (loai:, kho:, trangthai:, thang:, tu:, den:)
  if (parsed.hasStructured) {
    const wantStock = cleanNorm.startsWith('ton') || cleanNorm.includes('ton kho');
    const kw = cleanNorm ? extractKeyword(cleanNorm, cleanNorm) : '';
    if (wantStock || (!parsed.docTypes.length && !parsed.statuses.length && !parsed.from && !parsed.to && parsed.warehouseId)) {
      stocks = searchStocks(kw, parsed.warehouseId, actor);
    }
    if (!wantStock || parsed.docTypes.length || parsed.statuses.length || parsed.from || parsed.to) {
      documents = searchMatchingDocuments(kw, null, parsed, actor);
    }
    const condText = parsed.conditions.map((c) => c.label).join(' · ');
    const parts = [];
    if (documents.length) parts.push(`${documents.length} chứng từ`);
    if (stocks.length) parts.push(`${stocks.length} vị trí tồn kho`);
    summary = parts.length
      ? `Lọc nhiều điều kiện (${condText}): tìm thấy ${parts.join(' và ')}.`
      : `Không có bản ghi nào khớp đồng thời các điều kiện (${condText}).`;
  }
  // 1. Chờ duyệt
  else if (norm.includes('cho duyet') || norm.includes('can duyet') || norm.includes('phe duyet')) {
    intent = 'pending_approvals';
    approvals = listPendingApprovals(actor).slice(0, 10);
    summary = approvals.length
      ? `Bạn đang có ${approvals.length} chứng từ chờ phê duyệt trong phạm vi quyền.`
      : 'Hiện không có chứng từ nào đang chờ bạn phê duyệt.';
  }
  // 2. Lô sắp hết hạn / FEFO
  else if (norm.includes('het han') || norm.includes('hsd') || norm.includes('fefo') || norm.includes('can date')) {
    intent = 'expiring_lots';
    const dayMatch = norm.match(/(\d+)\s*ngay/);
    const days = dayMatch ? Math.min(365, Math.max(1, Number(dayMatch[1]))) : 30;
    lots = searchExpiringLots(days, null, actor);
    summary = lots.length
      ? `Phát hiện ${lots.length} dòng tồn theo lô hết hạn hoặc sắp hết hạn trong ${days} ngày tới (ưu tiên xuất FEFO).`
      : `Không có lô tồn kho nào hết hạn trong ${days} ngày tới.`;
  }
  // 3. Hàng tồn thấp / dưới định mức
  else if (norm.includes('duoi dinh muc') || norm.includes('ton thap') || norm.includes('sap het') || norm.includes('thieu hang')) {
    intent = 'low_stock';
    lowStocks = searchLowStock(null, actor);
    summary = lowStocks.length
      ? `Có ${lowStocks.length} mặt hàng đang thấp hơn mức tồn tối thiểu (Min Stock) cần lên kế hoạch bổ sung/mua hàng.`
      : 'Tất cả mặt hàng có định mức đều đang đạt trên ngưỡng tồn tối thiểu.';
  }
  // 4. Hàng chậm luân chuyển / tuổi tồn
  else if (norm.includes('cham luan chuyen') || norm.includes('ton lau') || norm.includes('tuoi ton')) {
    intent = 'slow_moving';
    if (hasPermission(actor, 'REPORT', 'view')) {
      const aging = getStockAgingReport({ slowOnly: true }, actor);
      stocks = (aging.rows || []).slice(0, 10).map((r) => ({
        warehouseCode: r.warehouseCode,
        itemCode: r.itemCode,
        itemName: r.itemName,
        unitCode: r.unitCode,
        lotNo: r.lotNo,
        qty: r.qty,
        binCode: `${r.ageDays} ngày tồn`,
        route: '/reports?tab=aging',
      }));
      summary = stocks.length
        ? `Phát hiện ${aging.rows.length} dòng tồn kho chậm luân chuyển hoặc cần ưu tiên xuất trước.`
        : 'Hiện chưa ghi nhận mặt hàng nào chậm luân chuyển quá ngưỡng.';
    } else {
      summary = 'Bạn cần quyền xem Báo cáo để tra cứu hàng chậm luân chuyển.';
    }
  }
  // 5. Mã chứng từ cụ thể (NK/XK/CK/DMH/DBH/LSX/KK/HD...)
  else if (/^(nk|xk|ck|lr|dk|dmh|dbh|lsx|kk|hd)[0-9\-/]/i.test(query)) {
    intent = 'document_lookup';
    documents = searchMatchingDocuments(query, null, null, actor);
    summary = documents.length
      ? `Tìm thấy ${documents.length} chứng từ khớp với mã "${query}".`
      : `Không tìm thấy chứng từ nào khớp với mã "${query}" trong phạm vi quyền của bạn.`;
  }
  // 6. Tra tồn kho / vị trí hoặc tìm kiếm tổng hợp đa thực thể
  else {
    const kw = extractKeyword(query, norm);
    const docTypesFilter =
      norm.includes('nhap') ? ['NK'] : norm.includes('xuat') ? ['XK'] : norm.includes('chuyen') ? ['CK'] : norm.includes('don mua') ? ['DMH'] : norm.includes('don ban') ? ['DBH'] : norm.includes('hoa don') ? ['HD'] : null;

    if (norm.includes('ton') || norm.includes('o nao') || norm.includes('vi tri') || !docTypesFilter) {
      stocks = searchStocks(kw, null, actor);
    }
    documents = searchMatchingDocuments(docTypesFilter && kw === query ? '' : kw, docTypesFilter, null, actor);

    const totalHits = stocks.length + documents.length + actions.length;
    if (totalHits === 0) {
      summary = `Không tìm thấy kết quả trực tiếp cho "${query}". Thử dùng nhiều điều kiện như "loai:NK trangthai:cho_duyet" hoặc nhập mã hàng/số phiếu.`;
    } else {
      const parts = [];
      if (stocks.length) parts.push(`${stocks.length} vị trí tồn kho`);
      if (documents.length) parts.push(`${documents.length} chứng từ`);
      if (actions.length) parts.push(`${actions.length} màn hình/tác vụ`);
      summary = `AI tìm thấy ${parts.join(', ')} liên quan đến "${query}".`;
    }
  }

  let mode = 'local_nlu';
  const geminiSummary = await tryGeminiSummary(query, {
    intent,
    conditions: parsed.conditions,
    counts: {
      approvals: approvals.length,
      lots: lots.length,
      lowStocks: lowStocks.length,
      stocks: stocks.length,
      documents: documents.length,
      actions: actions.length,
    },
    sampleStocks: stocks.slice(0, 3),
    sampleLots: lots.slice(0, 3),
    sampleLowStocks: lowStocks.slice(0, 3),
  });
  if (geminiSummary) {
    summary = geminiSummary;
    mode = 'gemini_hybrid';
  }

  return {
    query,
    intent,
    mode,
    parsedConditions: parsed.conditions,
    summary,
    actions,
    documents,
    stocks,
    lots,
    lowStocks,
    approvals,
  };
}
