import { useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Badge, Button, Layout, Menu } from 'antd';
import { CheckSquareOutlined, HomeOutlined, QrcodeOutlined } from '@ant-design/icons';
import { useCan } from '../auth/usePermission.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { inventoryApi } from '../api/inventory.js';
import { MODULES } from '../modules/registry.jsx';
import QrScannerModal from '../components/QrScannerModal.jsx';
import AiSmartSearch from '../components/AiSmartSearch.jsx';
import UserProfileMenu from './UserProfileMenu.jsx';

const { Sider, Header, Content } = Layout;

export default function MainLayout() {
  const { canViewModule } = useCan();
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);

  const approvalScope = user?.isAdmin ? 'all' : 'mine';
  const pendingQ = useQuery({
    queryKey: ['pending-approvals', approvalScope],
    queryFn: () => inventoryApi.pendingApprovals(approvalScope),
    refetchInterval: 60_000,
  });
  const pendingCount = pendingQ.data?.length ?? 0;

  const activeMod = MODULES.find((m) => location.pathname.startsWith(m.path));
  const selected = activeMod?.parent ?? activeMod?.key;

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Sider collapsible collapsed={collapsed} onCollapse={setCollapsed} breakpoint="lg" width={232} theme="light" className="app-sider">
        <div className="app-logo">
          <HomeOutlined style={{ fontSize: 20 }} />
          {!collapsed && <span>Quản lý kho</span>}
        </div>
        <nav className="app-module-nav" aria-label="Phân hệ">
          <Menu
            theme="light"
            mode="inline"
            selectedKeys={selected ? [selected] : []}
            items={MODULES.filter((m) => !m.parent && canViewModule(m.key)).map((m) => ({ key: m.key, icon: m.icon, label: m.label }))}
            onClick={({ key }) => navigate(MODULES.find((m) => m.key === key).path)}
          />
        </nav>
      </Sider>
      <Layout>
        <Header className="app-header">
          <AiSmartSearch />
          <div style={{ flex: 1 }} />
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
          <UserProfileMenu />
        </Header>
        <Content className="app-content">
          <Outlet />
        </Content>
      </Layout>
      <QrScannerModal open={qrOpen} onClose={() => setQrOpen(false)} />
    </Layout>
  );
}
