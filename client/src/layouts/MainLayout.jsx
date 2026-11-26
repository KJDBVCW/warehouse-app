import { useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { App, Avatar, Badge, Button, Dropdown, Input, Layout, Menu, Space, Typography } from 'antd';
import { CameraOutlined, CheckSquareOutlined, HomeOutlined, KeyOutlined, LogoutOutlined, ScanOutlined, UserOutlined } from '@ant-design/icons';
import { useAuth } from '../auth/AuthContext.jsx';
import { useCan } from '../auth/usePermission.js';
import { catalogApi } from '../api/catalog.js';
import { DOC_CONFIG, inventoryApi } from '../api/inventory.js';
import { MODULES } from '../modules/registry.jsx';
import QrCameraModal from '../components/QrCameraModal.jsx';
import ChangePasswordModal from './ChangePasswordModal.jsx';

const { Sider, Header, Content } = Layout;

export default function MainLayout() {
  const { user, logout } = useAuth();
  const { canViewModule } = useCan();
  const navigate = useNavigate();
  const location = useLocation();
  const { message } = App.useApp();
  const [collapsed, setCollapsed] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const [camOpen, setCamOpen] = useState(false);
  const [scan, setScan] = useState('');

  const pendingQ = useQuery({
    queryKey: ['pending-approvals'],
    queryFn: inventoryApi.pendingApprovals,
    refetchInterval: 60_000,
  });
  const pendingCount = pendingQ.data?.length ?? 0;

  const selected = MODULES.find((m) => location.pathname.startsWith(m.path))?.key;

  // Ô quét QR toàn cục: máy quét USB hoặc camera tablet, mở đúng đối tượng & tô sáng sơ đồ kho (B1).
  const onScan = async (value) => {
    const code = value.trim();
    if (!code) return;
    setScan('');
    try {
      const r = await catalogApi.scan(code);
      if (r.type === 'item') navigate(`/catalog/items?open=${r.id}`);
      else if (r.type === 'bin') {
        if (r.warehouseId) {
          const qsRack = r.rackId ? `&rackId=${r.rackId}` : '';
          navigate(`/catalog/layout?warehouseId=${r.warehouseId}${qsRack}&binId=${r.id}`);
        } else {
          navigate(`/catalog/warehouses?bin=${r.id}`);
        }
      } else if (r.type === 'rack') {
        navigate(`/catalog/layout?warehouseId=${r.warehouseId}&rackId=${r.id}`);
      } else if (r.type === 'lot') navigate(`/catalog/lots?open=${r.id}`);
      else if (r.type === 'document') {
        const route = DOC_CONFIG[r.docType]?.route;
        if (route) navigate(`${route}?open=${r.id}`);
        else message.info(`Đã nhận chứng từ ${r.docNo} (loại ${r.docType}).`);
      } else message.info(r.note ?? `Đã nhận mã ${r.code}.`);
      message.success(r.label);
    } catch (err) {
      message.error(err.message);
    }
  };

  const userMenu = {
    items: [
      { key: 'pw', icon: <KeyOutlined />, label: 'Đổi mật khẩu' },
      { type: 'divider' },
      { key: 'logout', icon: <LogoutOutlined />, label: 'Đăng xuất', danger: true },
    ],
    onClick: async ({ key }) => {
      if (key === 'pw') setPwOpen(true);
      if (key === 'logout') {
        await logout();
        navigate('/login', { replace: true });
      }
    },
  };

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Sider collapsible collapsed={collapsed} onCollapse={setCollapsed} breakpoint="lg" width={232} theme="light" className="app-sider">
        <div className="app-logo">
          <HomeOutlined style={{ fontSize: 20 }} />
          {!collapsed && <span>Quản lý kho</span>}
        </div>
        <Menu
          theme="light"
          mode="inline"
          selectedKeys={selected ? [selected] : []}
          items={MODULES.filter((m) => canViewModule(m.key)).map((m) => ({ key: m.key, icon: m.icon, label: m.label }))}
          onClick={({ key }) => navigate(MODULES.find((m) => m.key === key).path)}
        />
      </Sider>
      <Layout>
        <Header className="app-header">
          <Input.Search
            value={scan}
            onChange={(e) => setScan(e.target.value)}
            onSearch={onScan}
            prefix={<ScanOutlined />}
            placeholder="Quét hoặc nhập mã QR (LOC, RCK, ITM, LOT, DOC)"
            enterButton="Tra cứu"
            allowClear
            style={{ maxWidth: 440 }}
          />
          <Button icon={<CameraOutlined />} title="Quét QR bằng camera (máy tính bảng)" onClick={() => setCamOpen(true)}>
            Camera
          </Button>
          <div style={{ flex: 1 }} />
          <Badge count={pendingCount} size="small" offset={[-4, 4]}>
            <Button
              type={location.pathname === '/approvals' ? 'primary' : 'default'}
              icon={<CheckSquareOutlined />}
              onClick={() => navigate('/approvals')}
            >
              Chờ duyệt
            </Button>
          </Badge>
          <Dropdown menu={userMenu} trigger={['click']}>
            <Space style={{ cursor: 'pointer' }}>
              <Avatar size="small" icon={<UserOutlined />} />
              <span>
                <Typography.Text strong>{user.fullName}</Typography.Text>
                <Typography.Text type="secondary" style={{ marginLeft: 6 }}>
                  ({user.roles.map((r) => r.name).join(', ') || 'chưa có vai trò'})
                </Typography.Text>
              </span>
            </Space>
          </Dropdown>
        </Header>
        <Content className="app-content">
          <Outlet />
        </Content>
      </Layout>
      <ChangePasswordModal open={pwOpen} onClose={() => setPwOpen(false)} />
      <QrCameraModal open={camOpen} title="Quét QR tra cứu nhanh" onClose={() => setCamOpen(false)} onScanned={onScan} />
    </Layout>
  );
}
