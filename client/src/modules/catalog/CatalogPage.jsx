import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useCan } from '../../auth/usePermission.js';
import ScrollableModuleTabs from '../../components/ScrollableModuleTabs.jsx';
import WarehousesTab from './WarehousesTab.jsx';
import ItemsTab from './ItemsTab.jsx';
import UnitsTab from './UnitsTab.jsx';
import BomsTab from './BomsTab.jsx';
import PartnersTab from './PartnersTab.jsx';
import WarehouseLayoutTab from './WarehouseLayoutTab.jsx';
import PogOpsTab from './PogOpsTab.jsx';
import QrToolsTab from './QrToolsTab.jsx';
import LotsTab from './LotsTab.jsx';
import IncomingQualityTab from './IncomingQualityTab.jsx';

const TABS = [
  { key: 'layout', label: 'Sơ đồ kho', fn: 'CAT_WAREHOUSE', Comp: WarehouseLayoutTab },
  { key: 'pog-ops', label: 'Quy hoạch vị trí (POG)', fn: 'CAT_WAREHOUSE', Comp: PogOpsTab },
  { key: 'qr', label: 'Quét & Tạo mã QR', Comp: QrToolsTab },
  { key: 'warehouses', label: 'Kho, khu, ô', fn: 'CAT_WAREHOUSE', Comp: WarehousesTab },
  { key: 'items', label: 'Vật tư hàng hóa', fn: 'CAT_ITEM', Comp: ItemsTab },
  { key: 'units', label: 'Đơn vị tính', fn: 'CAT_UNIT', Comp: UnitsTab },
  { key: 'boms', label: 'Định mức', fn: 'CAT_BOM', Comp: BomsTab },
  { key: 'partners', label: 'Khách hàng, nhà cung cấp', fn: 'CAT_PARTNER', Comp: PartnersTab },
  { key: 'lots', label: 'Lô hàng', fn: 'CAT_LOT', Comp: LotsTab },
  { key: 'incoming-quality', label: 'Kiểm tra chất lượng', fn: 'LOT_QUALITY', Comp: IncomingQualityTab },
];

export default function CatalogPage() {
  const { tab } = useParams();
  const { search } = useLocation();
  const navigate = useNavigate();
  const { can } = useCan();
  const tabs = TABS.filter((t) => !t.fn || can(t.fn, 'view'));
  const current = tabs.find((t) => t.key === tab);
  if (!current) return <Navigate to={{ pathname: `/catalog/${tabs[0].key}`, search }} replace />;

  return (
    <ScrollableModuleTabs
      activeKey={current.key}
      onChange={(k) => navigate(`/catalog/${k}`)}
      items={tabs.map(({ key, label, Comp }) => ({ key, label, children: <Comp /> }))}
    />
  );
}
