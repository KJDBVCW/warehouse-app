import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Button, Space } from 'antd';
import PhasePlaceholder from '../../components/PhasePlaceholder.jsx';
import ScrollableModuleTabs from '../../components/ScrollableModuleTabs.jsx';
import { WAREHOUSE_TABS } from '../registry.jsx';
import { useCan } from '../../auth/usePermission.js';
import ProcessTab from './ProcessTab.jsx';
import InventoryDocTab from './InventoryDocTab.jsx';
import TransfersTab from './TransfersTab.jsx';
import ProductionOrdersTab from './ProductionOrdersTab.jsx';
import StocktakesTab from './StocktakesTab.jsx';
import CostingTab from './CostingTab.jsx';
import { WarehouseTasksTab, CycleCountTab } from './WarehouseOperations.jsx';
import { RecallTab, ReservationsTab, MaterialNeedsTab } from './StockDecisions.jsx';
import DeliveryTripsTab from './DeliveryTripsTab.jsx';
import WarehouseControlTab from './WarehouseControlTab.jsx';
import ShiftBoardTab from './ShiftBoardTab.jsx';
import StockCardTab from '../general/StockCardTab.jsx';

const TAB_RENDERERS = {
  'shift-board': () => <ShiftBoardTab />,
  process: () => <ProcessTab />,
  receipts: () => <InventoryDocTab docType="NK" />,
  issues: () => <InventoryDocTab docType="XK" />,
  delivery: () => <DeliveryTripsTab />,
  transfers: () => <TransfersTab />,
  production: () => <ProductionOrdersTab />,
  assembly: () => <InventoryDocTab docType="LR" />,
  tasks: () => <WarehouseTasksTab />,
  recall: () => <RecallTab />,
  reservations: () => <ReservationsTab />,
  'material-needs': () => <MaterialNeedsTab />,
  control: () => <WarehouseControlTab />,
  costing: () => <CostingTab />,
  'stock-card': () => <StockCardTab />,
};

/** Phân hệ Kho: thanh tab ngang như giao diện mẫu. Chỉ hiện tab người dùng được xem. */
export default function WarehousePage() {
  const { tab } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { can } = useCan();
  const canStocktake = can('STOCKTAKE', 'view');
  const canCycleCount = can('CYCLE_COUNT', 'view');
  const tabs = WAREHOUSE_TABS.filter((t) => !t.fn || can(t.fn, 'view') || (t.key === 'stocktake' && canCycleCount));
  if (tab === 'cycle-count' && canCycleCount) {
    const target = new URLSearchParams(params);
    target.set('view', 'cycle-count');
    return <Navigate to={`/warehouse/stocktake?${target}`} replace />;
  }
  if (['chart', 'chart-operations'].includes(tab) && can('WH_CHART', 'view')) {
    const target = new URLSearchParams(params);
    target.set('tab', tab === 'chart' ? 'overview' : 'operations');
    if (tab === 'chart-operations') target.set('view', 'warehouse');
    return <Navigate to={`/dashboard?${target}`} replace />;
  }
  const current = tabs.find((t) => t.key === tab);
  if (!current) return <Navigate to={`/warehouse/${tabs[0].key}`} replace />;

  return (
    <ScrollableModuleTabs
      activeKey={current.key}
      onChange={(key) => navigate(`/warehouse/${key}`)}
      items={tabs.map((t) => ({
        key: t.key,
        label: t.label,
        children: t.key === 'stocktake'
          ? canCycleCount && (!canStocktake || params.get('view') === 'cycle-count')
            ? <Space direction="vertical" style={{ width: '100%' }}>
              {canStocktake && <Button onClick={() => navigate('/warehouse/stocktake')}>Phiếu kiểm kê kho</Button>}
              <CycleCountTab />
            </Space>
            : <StocktakesTab onOpenCycleCount={canCycleCount ? () => navigate('/warehouse/stocktake?view=cycle-count') : undefined} />
          : TAB_RENDERERS[t.key] ? TAB_RENDERERS[t.key]() : <PhasePlaceholder title={t.label} phase={t.phase} />,
      }))}
    />
  );
}
