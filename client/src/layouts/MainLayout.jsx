import { useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { App, Avatar, Badge, Button, Dropdown, Input, Layout, Menu, Space, Typography } from 'antd';
import { CheckSquareOutlined, HomeOutlined, KeyOutlined, LogoutOutlined, ScanOutlined, UserOutlined } from '@ant-design/icons';
import { useAuth } from '../auth/AuthContext.jsx';
import { useCan } from '../auth/usePermission.js';
import { catalogApi } from '../api/catalog.js';
import { DOC_CONFIG, inventoryApi } from '../api/inventory.js';
import { MODULES } from '../modules/registry.jsx';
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
  const [scan, setScan] = useState('');

  const pendingQ = useQuery({
    queryKey: ['pending-approvals'],
    queryFn: inventoryApi.pendingApprovals,
    refetchInterval: 60_000,
  });
  const pendingCount = pendingQ.data?.length ?? 0;

  const selected = MODULES.find((m) => location.pathname.startsWith(m.path))?.key;

  // Ô quét QR toàn cục: máy quét USB gõ mã rồi Enter, mở đúng đối tượng.
  const onScan = async (value) => {
    const code = value.trim();
    if (!code) return;
    setScan('');
    try {
      const r = await catalogApi.scan(code);
      if (r.type === 'item') navigate(`/catalog/items?open=${r.id}`);
      else if (r.type === 'bin') navigate(`/catalog/warehouses?bin=${r.id}`);
      else if (r.type === 'lot') navigate(`/catalog/lots?open=${r.id}`);
      else if (r.type === 'document') {
        const route = DOC_CONFIG[r.docType]?.route;
        if (route) navigate(`${route}?open=${r.id}`);
        else message.info(`Đã nhận chứng từ ${r.docNo} (loại ${r.docType} sẽ mở ở giai đoạn sau).`);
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
      <Sider collapsible collapsed={collapsed} onCollapse={setCollapsed} width={232} theme="light" className="app-sider">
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
            placeholder="Quét hoặc nhập mã QR (ô, lô, mặt hàng, chứng từ)"
            enterButton="Tra cứu"
            allowClear
            style={{ maxWidth: 460 }}
          />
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
    </Layout>
  );
}
