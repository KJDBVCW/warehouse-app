/**
 * Danh mục mã chức năng và hành động dùng cho ma trận quyền
 * (Thiết kế chi tiết Phần 2, mục 6).
 */

export const ACTIONS = {
  view: 'Xem',
  create: 'Thêm',
  update: 'Sửa',
  cancel: 'Hủy / ngừng theo dõi',
  approve: 'Duyệt',
  unpost: 'Bỏ ghi sổ',
  print: 'In',
  export: 'Xuất file',
  import: 'Nhập Excel',
  run: 'Chạy nghiệp vụ',
};

const CATALOG_ACTIONS = ['view', 'create', 'update', 'cancel', 'import', 'export'];
const SOURCE_DOC_ACTIONS = ['view', 'create', 'update', 'cancel', 'approve', 'print', 'export'];
const INV_DOC_ACTIONS = ['view', 'create', 'update', 'cancel', 'approve', 'unpost', 'print', 'export'];

export const FUNCTIONS = [
  { code: 'TOOL_REGISTER', module: 'tools', name: 'Sổ công cụ dụng cụ', actions: ['view', 'create', 'update'] },
  { code: 'PRODUCTION_COST', module: 'reports', name: 'Chi phí vật liệu theo lệnh sản xuất', actions: ['view'] },
  { code: 'DASHBOARD', module: 'dashboard', name: 'Dashboard tổng quan', actions: ['view'] },

  { code: 'CAT_WAREHOUSE', module: 'catalog', name: 'Kho, khu, ô', actions: [...CATALOG_ACTIONS, 'print'] },
  { code: 'CAT_ITEM', module: 'catalog', name: 'Vật tư hàng hóa', actions: CATALOG_ACTIONS },
  { code: 'CAT_UNIT', module: 'catalog', name: 'Đơn vị tính', actions: CATALOG_ACTIONS },
  { code: 'CAT_BOM', module: 'catalog', name: 'Định mức', actions: CATALOG_ACTIONS },
  { code: 'CAT_PARTNER', module: 'catalog', name: 'Khách hàng, nhà cung cấp', actions: CATALOG_ACTIONS },
  { code: 'CAT_LOT', module: 'catalog', name: 'Lô hàng', actions: ['view', 'update', 'export'] },
  { code: 'LOT_QUALITY', module: 'catalog', name: 'Kiểm tra chất lượng lô đầu vào', actions: ['view', 'approve'] },

  { code: 'PURCHASE_ORDER', module: 'purchasing', name: 'Đơn mua hàng', actions: SOURCE_DOC_ACTIONS },
  { code: 'SALES_ORDER', module: 'sales', name: 'Đơn bán hàng', actions: SOURCE_DOC_ACTIONS },
  { code: 'INVOICE', module: 'invoices', name: 'Hóa đơn', actions: ['view', 'create', 'update', 'cancel', 'export'] },

  { code: 'INV_RECEIPT', module: 'warehouse', name: 'Nhập kho', actions: INV_DOC_ACTIONS },
  { code: 'INV_ISSUE', module: 'warehouse', name: 'Xuất kho', actions: INV_DOC_ACTIONS },
  { code: 'INV_TRANSFER', module: 'warehouse', name: 'Chuyển kho', actions: INV_DOC_ACTIONS },
  { code: 'INV_ASSEMBLY', module: 'warehouse', name: 'Lắp ráp, tháo dỡ', actions: INV_DOC_ACTIONS },
  {
    code: 'PRODUCTION_ORDER',
    module: 'warehouse',
    name: 'Lệnh sản xuất',
    actions: ['view', 'create', 'update', 'cancel', 'approve', 'run', 'print', 'export'],
  },
  {
    code: 'STOCKTAKE',
    module: 'warehouse',
    name: 'Kiểm kê',
    actions: ['view', 'create', 'update', 'cancel', 'approve', 'import', 'print', 'export'],
  },
  { code: 'COSTING', module: 'warehouse', name: 'Tính giá xuất kho', actions: ['view', 'run'] },
  { code: 'WH_CHART', module: 'warehouse', name: 'Biểu đồ kho', actions: ['view'] },
  { code: 'WH_TASK', module: 'warehouse', name: 'Giao việc kho', actions: ['view', 'create', 'update', 'cancel'] },
  { code: 'CYCLE_COUNT', module: 'warehouse', name: 'Lịch kiểm kê luân phiên', actions: ['view', 'create', 'run', 'cancel'] },
  { code: 'LOT_RECALL', module: 'warehouse', name: 'Phạm vi thu hồi lô', actions: ['view'] },
  { code: 'STOCK_RESERVATION', module: 'warehouse', name: 'Giữ hàng theo nhu cầu', actions: ['view', 'create', 'cancel'] },
  { code: 'MATERIAL_PLAN', module: 'warehouse', name: 'Đề nghị mua nguyên liệu', actions: ['view', 'create'] },

  {
    code: 'OPENING_BALANCE',
    module: 'opening-balance',
    name: 'Số dư ban đầu',
    actions: ['view', 'create', 'update', 'cancel', 'approve', 'unpost', 'import', 'export'],
  },

  { code: 'DOC_SEARCH', module: 'general', name: 'Tra cứu chứng từ', actions: ['view', 'export'] },
  { code: 'STOCK_CARD', module: 'general', name: 'Thẻ kho', actions: ['view', 'print', 'export'] },
  { code: 'PERIOD_LOCK', module: 'general', name: 'Kỳ và khóa sổ', actions: ['view', 'run'] },

  { code: 'REPORT', module: 'reports', name: 'Báo cáo', actions: ['view', 'print', 'export'] },

  { code: 'SYS_USER', module: 'admin', name: 'Người dùng', actions: ['view', 'create', 'update'] },
  { code: 'SYS_ROLE', module: 'admin', name: 'Vai trò và quyền', actions: ['view', 'update'] },
  { code: 'SYS_APPROVAL_CONFIG', module: 'admin', name: 'Cấu hình duyệt', actions: ['view', 'update'] },
  { code: 'SYS_AUDIT', module: 'admin', name: 'Nhật ký thao tác', actions: ['view'] },
  { code: 'SYS_BACKUP', module: 'admin', name: 'Sao lưu, phục hồi', actions: ['view', 'run'] },
  { code: 'SYS_COMPANY', module: 'admin', name: 'Thông tin doanh nghiệp', actions: ['view', 'update'] },
];

const byCode = new Map(FUNCTIONS.map((f) => [f.code, f]));

export function isValidPermission(functionCode, action) {
  return byCode.get(functionCode)?.actions.includes(action) ?? false;
}

/**
 * Các loại chứng từ có duyệt 2 cấp (SRS mục 7).
 * Người duyệt mặc định chỉ điền cho các dòng đã có trong bảng duyệt của SRS;
 * dòng chưa chốt để null (để trống).
 */
export const APPROVAL_DOC_TYPES = [
  { code: 'INV_RECEIPT', name: 'Phiếu nhập kho', defaults: ['STOREKEEPER', 'WH_ACCOUNTANT'] },
  { code: 'INV_ISSUE', name: 'Phiếu xuất kho', defaults: ['STOREKEEPER', 'WH_ACCOUNTANT'] },
  { code: 'INV_TRANSFER', name: 'Chuyển kho (bước xuất đi)', defaults: ['STOREKEEPER', 'WH_ACCOUNTANT'] },
  { code: 'INV_ASSEMBLY', name: 'Lắp ráp / tháo dỡ', defaults: ['STOREKEEPER', 'WH_ACCOUNTANT'] },
  { code: 'STOCKTAKE', name: 'Kiểm kê (xử lý chênh lệch)', defaults: ['STOCKTAKE_BOARD', 'BOD'] },
  { code: 'PRODUCTION_ORDER', name: 'Lệnh sản xuất', defaults: [null, null] },
  { code: 'PURCHASE_ORDER', name: 'Đơn mua hàng', defaults: [null, null] },
  { code: 'SALES_ORDER', name: 'Đơn bán hàng', defaults: [null, null] },
  { code: 'OPENING_BALANCE', name: 'Số dư đầu kỳ', defaults: [null, null] },
];
