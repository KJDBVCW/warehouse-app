import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Spin } from 'antd';
import { useAuth } from './auth/AuthContext.jsx';
import LoginPage from './pages/LoginPage.jsx';
import NotFoundPage from './pages/NotFoundPage.jsx';
import MainLayout from './layouts/MainLayout.jsx';
import WarehousePage from './modules/warehouse/WarehousePage.jsx';
import PhasePlaceholder from './components/PhasePlaceholder.jsx';
import { MODULES } from './modules/registry.jsx';

function RequireAuth({ children }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) {
    return (
      <div style={{ height: '100vh', display: 'grid', placeItems: 'center' }}>
        <Spin size="large" />
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />;
  return children;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        element={
          <RequireAuth>
            <MainLayout />
          </RequireAuth>
        }
      >
        <Route index element={<Navigate to="/warehouse" replace />} />
        <Route path="/warehouse" element={<Navigate to="/warehouse/process" replace />} />
        <Route path="/warehouse/:tab" element={<WarehousePage />} />
        {MODULES.filter((m) => m.key !== 'warehouse').map((m) => (
          <Route key={m.key} path={`${m.path}/*`} element={<PhasePlaceholder title={m.label} phase={m.phase} />} />
        ))}
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
