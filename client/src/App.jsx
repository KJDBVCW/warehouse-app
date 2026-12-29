import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Button, Result, Spin } from 'antd';
import { useAuth } from './auth/AuthContext.jsx';
import { useCan } from './auth/usePermission.js';
import LoginPage from './pages/LoginPage.jsx';
import NotFoundPage from './pages/NotFoundPage.jsx';
import MainLayout from './layouts/MainLayout.jsx';
import PhasePlaceholder from './components/PhasePlaceholder.jsx';
import Forbidden from './components/Forbidden.jsx';
import { ReferenceModalHostProvider } from './components/ReferenceModalHost.jsx';
import { MODULES } from './modules/registry.jsx';

const DashboardPage = lazy(() => import('./modules/dashboard/DashboardPage.jsx'));
const WarehousePage = lazy(() => import('./modules/warehouse/WarehousePage.jsx'));
const AdminPage = lazy(() => import('./modules/admin/AdminPage.jsx'));
const GeneralPage = lazy(() => import('./modules/general/GeneralPage.jsx'));
const CatalogPage = lazy(() => import('./modules/catalog/CatalogPage.jsx'));
const OpeningBalancePage = lazy(() => import('./modules/opening-balance/OpeningBalancePage.jsx'));
const ApprovalsPage = lazy(() => import('./modules/approvals/ApprovalsPage.jsx'));
const PurchasingPage = lazy(() => import('./modules/purchasing/PurchasingPage.jsx'));
const SalesPage = lazy(() => import('./modules/sales/SalesPage.jsx'));
const InvoicesPage = lazy(() => import('./modules/invoices/InvoicesPage.jsx'));
const ReportsPage = lazy(() => import('./modules/reports/ReportsPage.jsx'));
const EquipmentPage = lazy(() =>
  import('./modules/registers/RegisterPages.jsx').then((m) => ({ default: m.EquipmentPage })),
);

const PageLoader = (
  <div style={{ minHeight: 280, display: 'grid', placeItems: 'center' }}>
    <Spin size="large" />
  </div>
);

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

function InvoiceRoute() {
  const { can } = useCan();
  return can('INVOICE') ? <InvoicesPage /> : <Forbidden />;
}

function StockCardRedirect() {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  params.set('tab', 's12');
  return <Navigate to={{ pathname: '/reports', search: params.toString() }} replace />;
}

const warehouseCatalogTabs = ['layout', 'pog-ops', 'incoming-quality', 'lots', 'qr'];
function CatalogTabRedirect({ tab }) {
  const { search } = useLocation();
  return <Navigate replace to={{ pathname: `/catalog/${tab}`, search }} />;
}

/** Mở phân hệ đầu tiên người dùng có quyền xem. */
function Home() {
  const { canViewModule } = useCan();
  const first = MODULES.find((m) => !m.parent && canViewModule(m.key));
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
  admin: { path: '/admin/:tab?', element: <AdminPage /> },
  general: { path: '/general/:tab?', element: <GeneralPage /> },
  reports: { path: '/reports', element: <ReportsPage /> },
  catalog: { path: '/catalog/:tab?', element: <CatalogPage /> },
  'opening-balance': { path: '/opening-balance', element: <OpeningBalancePage /> },
  tools: { path: '/tools', element: <EquipmentPage key="tools" kind="tools" /> },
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
        <Route path="/approvals" element={<Suspense fallback={PageLoader}><ApprovalsPage /></Suspense>} />
        <Route path="/invoices" element={<Suspense fallback={PageLoader}><InvoiceRoute /></Suspense>} />
        <Route path="/general/stock-card" element={<StockCardRedirect />} />
        <Route path="/general/reports" element={<Navigate to="/reports" replace />} />
        {warehouseCatalogTabs.map((tab) => (
          <Route key={tab} path={`/warehouse/${tab}`} element={<CatalogTabRedirect tab={tab} />} />
        ))}
        {MODULES.map((m) => {
          const page = PAGES[m.key];
          return (
            <Route
              key={m.key}
              path={page ? page.path : `${m.path}/*`}
              element={
                <ModuleGuard moduleKey={m.key}>
                  <Suspense fallback={PageLoader}>
                    {page ? page.element : <PhasePlaceholder title={m.label} phase={m.phase} />}
                  </Suspense>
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
