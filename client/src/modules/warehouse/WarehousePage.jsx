import { Navigate, useNavigate, useParams } from 'react-router-dom';
import PhasePlaceholder from '../../components/PhasePlaceholder.jsx';
import ScrollableModuleTabs from '../../components/ScrollableModuleTabs.jsx';
import { WAREHOUSE_TABS } from '../registry.jsx';
import { useCan } from '../../auth/usePermission.js';
import ProcessTab from './ProcessTab.jsx';
import WarehouseChartTab from './WarehouseChartTab.jsx';
import InventoryDocTab from './InventoryDocTab.jsx';
import TransfersTab from './TransfersTab.jsx';
import ProductionOrdersTab from './ProductionOrdersTab.jsx';
import StocktakesTab from './StocktakesTab.jsx';
import CostingTab from './CostingTab.jsx';
import DeliveryTripsTab from './DeliveryTripsTab.jsx';
import WarehouseControlTab from './WarehouseControlTab.jsx';

const TAB_RENDERERS = {
  process: () => <ProcessTab />,
  chart: () => <WarehouseChartTab />,
  receipts: () => <InventoryDocTab docType="NK" />,
  issues: () => <InventoryDocTab docType="XK" />,
  delivery: () => <DeliveryTripsTab />,
  transfers: () => <TransfersTab />,
  production: () => <ProductionOrdersTab />,
  assembly: () => <InventoryDocTab docType="LR" />,
  stocktake: () => <StocktakesTab />,
  control: () => <WarehouseControlTab />,
  costing: () => <CostingTab />,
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
    <ScrollableModuleTabs
      activeKey={current.key}
      onChange={(key) => navigate(`/warehouse/${key}`)}
      items={tabs.map((t) => ({
        key: t.key,
        label: t.label,
        children: TAB_RENDERERS[t.key] ? TAB_RENDERERS[t.key]() : <PhasePlaceholder title={t.label} phase={t.phase} />,
      }))}
    />
  );
}
