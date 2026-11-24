import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { Tabs } from 'antd';
import PhasePlaceholder from '../../components/PhasePlaceholder.jsx';
import { WAREHOUSE_TABS } from '../registry.jsx';
import { useCan } from '../../auth/usePermission.js';
import InventoryDocTab from './InventoryDocTab.jsx';

const TAB_RENDERERS = {
  receipts: () => <InventoryDocTab docType="NK" />,
  issues: () => <InventoryDocTab docType="XK" />,
};

/** Phân hệ Kho: thanh tab ngang như giao diện mẫu. Chỉ hiện tab người dùng được xem. */
export default function WarehousePage() {
  const { tab } = useParams();
  const navigate = useNavigate();
  const { can } = useCan();
  const tabs = WAREHOUSE_TABS.filter((t) => !t.fn || can(t.fn, 'view'));
  const current = tabs.find((t) => t.key === tab);
  if (!current) return <Navigate to={`/warehouse/${tabs[0].key}`} replace />;

  return (
    <Tabs
      activeKey={current.key}
      onChange={(key) => navigate(`/warehouse/${key}`)}
      destroyInactiveTabPane
      items={tabs.map((t) => ({
        key: t.key,
        label: t.label,
        children: TAB_RENDERERS[t.key] ? TAB_RENDERERS[t.key]() : <PhasePlaceholder title={t.label} phase={t.phase} />,
      }))}
    />
  );
}
