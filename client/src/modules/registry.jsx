import {
  DashboardOutlined,
  AppstoreOutlined,
  ShoppingCartOutlined,
  ShopOutlined,
  FileTextOutlined,
  HomeOutlined,
  DatabaseOutlined,
  ProfileOutlined,
  BarChartOutlined,
  SettingOutlined,
} from '@ant-design/icons';

/**
 * 10 phân hệ theo SRS mục 3. `phase` là giai đoạn sẽ xây (kế hoạch triển khai mục 3).
 */
export const MODULES = [
  { key: 'dashboard', path: '/dashboard', label: 'Dashboard – Tổng quan', icon: <DashboardOutlined />, phase: 'GĐ7' },
  { key: 'catalog', path: '/catalog', label: 'Hàng hóa và kho', icon: <AppstoreOutlined />, phase: 'GĐ2' },
  { key: 'purchasing', path: '/purchasing', label: 'Mua hàng', icon: <ShoppingCartOutlined />, phase: 'GĐ5' },
  { key: 'sales', path: '/sales', label: 'Bán hàng', icon: <ShopOutlined />, phase: 'GĐ5' },
  { key: 'invoices', path: '/invoices', label: 'Hóa đơn', icon: <FileTextOutlined />, phase: 'GĐ5' },
  { key: 'warehouse', path: '/warehouse', label: 'Kho', icon: <HomeOutlined /> },
  { key: 'opening-balance', path: '/opening-balance', label: 'Số dư ban đầu', icon: <DatabaseOutlined />, phase: 'GĐ3' },
  { key: 'general', path: '/general', label: 'Tổng hợp', icon: <ProfileOutlined />, phase: 'GĐ3 và GĐ6' },
  { key: 'reports', path: '/reports', label: 'Báo cáo', icon: <BarChartOutlined />, phase: 'GĐ6' },
  { key: 'admin', path: '/admin', label: 'Quản trị hệ thống', icon: <SettingOutlined />, phase: 'GĐ1' },
];

/** Các tab của phân hệ Kho, theo giao diện mẫu. */
export const WAREHOUSE_TABS = [
  { key: 'process', label: 'Quy trình', phase: 'GĐ4' },
  { key: 'chart', label: 'Biểu đồ', phase: 'GĐ7' },
  { key: 'receipts', label: 'Nhập kho', phase: 'GĐ3' },
  { key: 'issues', label: 'Xuất kho', phase: 'GĐ3' },
  { key: 'transfers', label: 'Chuyển kho', phase: 'GĐ4' },
  { key: 'production', label: 'Lệnh sản xuất', phase: 'GĐ4' },
  { key: 'assembly', label: 'Lắp ráp, tháo dỡ', phase: 'GĐ4' },
  { key: 'stocktake', label: 'Kiểm kê', phase: 'GĐ4' },
];
