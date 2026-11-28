import { useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Avatar, Badge, Button, Dropdown, Layout, Menu, Space, Typography } from 'antd';
import { CheckSquareOutlined, HomeOutlined, KeyOutlined, LogoutOutlined, QrcodeOutlined, UserOutlined } from '@ant-design/icons';
import { useAuth } from '../auth/AuthContext.jsx';
import { useCan } from '../auth/usePermission.js';
import { inventoryApi } from '../api/inventory.js';
import { MODULES } from '../modules/registry.jsx';
import QrScannerModal from '../components/QrScannerModal.jsx';
import ChangePasswordModal from './ChangePasswordModal.jsx';

const { Sider, Header, Content } = Layout;

export default function MainLayout() {
  const { user, logout } = useAuth();
  const { canViewModule } = useCan();
  const navigate = useNavigate();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);

  const pendingQ = useQuery({
    queryKey: ['pending-approvals'],
    queryFn: inventoryApi.pendingApprovals,
    refetchInterval: 60_000,
  });
  const pendingCount = pendingQ.data?.length ?? 0;

  const activeMod = MODULES.find((m) => location.pathname.startsWith(m.path));
  const selected = activeMod?.key;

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
          <Space size={8} style={{ flex: 1, minWidth: 0 }}>
            {activeMod ? (
              <>
                <span style={{ color: '#2a8c9c', fontSize: 16, display: 'inline-flex', alignItems: 'center' }}>
                  {activeMod.icon}
                </span>
                <Typography.Text strong style={{ fontSize: 15, color: '#1f2d30' }} ellipsis>
                  {activeMod.label}
                </Typography.Text>
              </>
            ) : location.pathname === '/approvals' ? (
              <>
                <CheckSquareOutlined style={{ color: '#2a8c9c', fontSize: 16 }} />
                <Typography.Text strong style={{ fontSize: 15, color: '#1f2d30' }}>
                  Chờ duyệt của tôi
                </Typography.Text>
              </>
            ) : null}
          </Space>
          <Button icon={<QrcodeOutlined />} onClick={() => setQrOpen(true)}>
            Quét QR
          </Button>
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
      <QrScannerModal open={qrOpen} onClose={() => setQrOpen(false)} />
    </Layout>
  );
}
