import {
  DashboardOutlined,
  AppstoreOutlined,
  ShoppingCartOutlined,
  ShopOutlined,
  ToolOutlined,
  HomeOutlined,
  DatabaseOutlined,
  ProfileOutlined,
  BarChartOutlined,
  SettingOutlined,
} from '@ant-design/icons';
import { canViewTradeReport } from './reports/reportLinks.js';

/**
 * Thứ tự phân hệ trên thanh điều hướng.
 * `functions`: mã chức năng thuộc phân hệ; có quyền Xem ít nhất một mã thì thấy phân hệ trên menu.
 * `phase`: giai đoạn sẽ xây (kế hoạch triển khai mục 3).
 */
export const MODULES = [
  { key: 'dashboard', path: '/dashboard', label: 'Tổng quan', icon: <DashboardOutlined />, phase: 'GĐ7', functions: ['DASHBOARD', 'WH_CHART'] },
  {
    key: 'catalog',
    path: '/catalog',
    label: 'Dữ liệu kho và đối tác',
    icon: <AppstoreOutlined />,
    functions: ['CAT_WAREHOUSE', 'CAT_ITEM', 'CAT_UNIT', 'CAT_BOM', 'CAT_PARTNER', 'CAT_LOT', 'LOT_QUALITY'],
  },
  {
    key: 'opening-balance',
    path: '/opening-balance',
    label: 'Số dư ban đầu',
    icon: <DatabaseOutlined />,
    functions: ['OPENING_BALANCE'],
  },
  { key: 'purchasing', path: '/purchasing', label: 'Mua hàng', icon: <ShoppingCartOutlined />, phase: 'GĐ5', functions: ['PURCHASE_ORDER'] },
  { key: 'sales', path: '/sales', label: 'Bán hàng', icon: <ShopOutlined />, phase: 'GĐ5', functions: ['SALES_ORDER'] },
  {
    key: 'warehouse',
    path: '/warehouse',
    label: 'Kho',
    icon: <HomeOutlined />,
    functions: ['INV_RECEIPT', 'INV_ISSUE', 'INV_TRANSFER', 'INV_ASSEMBLY', 'PRODUCTION_ORDER', 'STOCKTAKE', 'COSTING', 'WH_CHART', 'WH_TASK', 'CYCLE_COUNT', 'LOT_RECALL', 'STOCK_RESERVATION', 'MATERIAL_PLAN', 'STOCK_CARD', 'CAT_WAREHOUSE'],
  },
  { key: 'tools', path: '/tools', label: 'Công cụ dụng cụ', icon: <ToolOutlined />, functions: ['TOOL_REGISTER'] },
  { key: 'general', path: '/general', label: 'Tổng hợp', icon: <ProfileOutlined />, functions: ['DOC_SEARCH', 'PERIOD_LOCK'] },
  {
    key: 'reports', path: '/reports', label: 'Báo cáo', icon: <BarChartOutlined />,
    functions: ['REPORT', 'STOCK_CARD', 'TOOL_REGISTER', 'PRODUCTION_COST'],
    additionalAccess: (can) => canViewTradeReport(can, 'PURCHASE_ORDER') || canViewTradeReport(can, 'SALES_ORDER'),
  },
  {
    key: 'admin',
    path: '/admin',
    label: 'Quản trị hệ thống',
    icon: <SettingOutlined />,
    functions: ['SYS_USER', 'SYS_ROLE', 'SYS_APPROVAL_CONFIG', 'SYS_AUDIT', 'SYS_BACKUP', 'SYS_COMPANY'],
  },
];

/**
 * Các tab của phân hệ Kho, theo giao diện mẫu.
 * Tab Quy trình là trang điều hướng: hiện khi có quyền xem bất kỳ chức năng nào của Kho.
 */
export const WAREHOUSE_TABS = [
  { key: 'process', label: 'Quy trình', phase: 'GĐ4', fn: null },
  { key: 'shift-board', label: 'Điều hành ca', phase: 'GĐ13' },
  { key: 'receipts', label: 'Nhập kho', phase: 'GĐ3', fn: 'INV_RECEIPT' },
  { key: 'issues', label: 'Xuất kho', phase: 'GĐ3', fn: 'INV_ISSUE' },
  { key: 'delivery', label: 'Giao nhận hàng', phase: 'GĐ10', fn: 'INV_ISSUE' },
  { key: 'transfers', label: 'Chuyển kho', phase: 'GĐ4', fn: 'INV_TRANSFER' },
  { key: 'production', label: 'Lệnh sản xuất', phase: 'GĐ4', fn: 'PRODUCTION_ORDER' },
  { key: 'assembly', label: 'Lắp ráp, tháo dỡ', phase: 'GĐ4', fn: 'INV_ASSEMBLY' },
  { key: 'stocktake', label: 'Kiểm kê', phase: 'GĐ4', fn: 'STOCKTAKE' },
  { key: 'tasks', label: 'Giao việc kho', fn: 'WH_TASK' },
  { key: 'recall', label: 'Phạm vi thu hồi lô', fn: 'LOT_RECALL' },
  { key: 'reservations', label: 'Giữ hàng', fn: 'STOCK_RESERVATION' },
  { key: 'material-needs', label: 'Đề nghị mua NVL', fn: 'MATERIAL_PLAN' },
  { key: 'control', label: 'Kiểm soát & Bàn giao', phase: 'GĐ10', fn: 'CAT_WAREHOUSE' },
  { key: 'costing', label: 'Tính giá xuất kho', fn: 'COSTING' },
  { key: 'stock-card', label: 'Sổ chi tiết vật tư', fn: 'STOCK_CARD' },
];
