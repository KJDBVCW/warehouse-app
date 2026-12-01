import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Button, Result, Spin } from 'antd';
import { useAuth } from './auth/AuthContext.jsx';
import { useCan } from './auth/usePermission.js';
import LoginPage from './pages/LoginPage.jsx';
import NotFoundPage from './pages/NotFoundPage.jsx';
import MainLayout from './layouts/MainLayout.jsx';
import DashboardPage from './modules/dashboard/DashboardPage.jsx';
import WarehousePage from './modules/warehouse/WarehousePage.jsx';
import AdminPage from './modules/admin/AdminPage.jsx';
import GeneralPage from './modules/general/GeneralPage.jsx';
import CatalogPage from './modules/catalog/CatalogPage.jsx';
import OpeningBalancePage from './modules/opening-balance/OpeningBalancePage.jsx';
import ApprovalsPage from './modules/approvals/ApprovalsPage.jsx';
import PurchasingPage from './modules/purchasing/PurchasingPage.jsx';
import SalesPage from './modules/sales/SalesPage.jsx';
import InvoicesPage from './modules/invoices/InvoicesPage.jsx';
import ReportsPage from './modules/reports/ReportsPage.jsx';
import PhasePlaceholder from './components/PhasePlaceholder.jsx';
import Forbidden from './components/Forbidden.jsx';
import { ReferenceModalHostProvider } from './components/ReferenceModalHost.jsx';
import { MODULES } from './modules/registry.jsx';

function RequireAuth({ children }) {
  const { user, loading, error, retry } = useAuth();
  const location = useLocation();
  if (loading) {
    return (
      <div style={{ height: '100vh', display: 'grid', placeItems: 'center' }}>
        <Spin size="large" />
      </div>
    );
  }
  if (!user && error) {
    return <Result status="warning" title="Chưa kết nối được máy chủ"
      extra={<Button type="primary" onClick={() => retry()}>Thử lại</Button>} />;
  }
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />;
  return children;
}

/** Chặn trang của phân hệ người dùng không có quyền xem. */
function ModuleGuard({ moduleKey, children }) {
  const { canViewModule } = useCan();
  return canViewModule(moduleKey) ? children : <Forbidden />;
}

function StockCardRedirect() {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  params.set('tab', 's12');
  return <Navigate to={{ pathname: '/reports', search: params.toString() }} replace />;
}

/** Trang chính: ưu tiên phân hệ Kho (trung tâm), nếu không thì phân hệ đầu tiên được xem. */
function Home() {
  const { canViewModule } = useCan();
  const first = canViewModule('warehouse')
    ? MODULES.find((m) => m.key === 'warehouse')
    : MODULES.find((m) => canViewModule(m.key));
  if (!first) {
    return <Forbidden title="Tài khoản chưa được phân quyền" subTitle="Liên hệ Quản trị hệ thống để được gán vai trò." />;
  }
  return <Navigate to={first.path} replace />;
}

const PAGES = {
  dashboard: { path: '/dashboard', element: <DashboardPage /> },
  warehouse: { path: '/warehouse/:tab?', element: <WarehousePage /> },
  purchasing: { path: '/purchasing', element: <PurchasingPage /> },
  sales: { path: '/sales', element: <SalesPage /> },
  invoices: { path: '/invoices', element: <InvoicesPage /> },
  admin: { path: '/admin/:tab?', element: <AdminPage /> },
  general: { path: '/general/:tab?', element: <GeneralPage /> },
  reports: { path: '/reports', element: <ReportsPage /> },
  catalog: { path: '/catalog/:tab?', element: <CatalogPage /> },
  'opening-balance': { path: '/opening-balance', element: <OpeningBalancePage /> },
};

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        element={
          <RequireAuth>
            <ReferenceModalHostProvider>
              <MainLayout />
            </ReferenceModalHostProvider>
          </RequireAuth>
        }
      >
        <Route index element={<Home />} />
        <Route path="/approvals" element={<ApprovalsPage />} />
        <Route path="/general/stock-card" element={<StockCardRedirect />} />
        {MODULES.map((m) => {
          const page = PAGES[m.key];
          return (
            <Route
              key={m.key}
              path={page ? page.path : `${m.path}/*`}
              element={
                <ModuleGuard moduleKey={m.key}>
                  {page ? page.element : <PhasePlaceholder title={m.label} phase={m.phase} />}
                </ModuleGuard>
              }
            />
          );
        })}
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
