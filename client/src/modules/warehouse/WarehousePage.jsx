import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { Tabs } from 'antd';
import PhasePlaceholder from '../../components/PhasePlaceholder.jsx';
import { WAREHOUSE_TABS } from '../registry.jsx';

/** Phân hệ Kho: thanh tab ngang như giao diện mẫu. Nội dung từng tab xây ở các giai đoạn sau. */
export default function WarehousePage() {
  const { tab } = useParams();
  const navigate = useNavigate();
  const current = WAREHOUSE_TABS.find((t) => t.key === tab);
  if (!current) return <Navigate to="/warehouse/process" replace />;

  return (
    <Tabs
      activeKey={current.key}
      onChange={(key) => navigate(`/warehouse/${key}`)}
      items={WAREHOUSE_TABS.map((t) => ({
        key: t.key,
        label: t.label,
        children: <PhasePlaceholder title={t.label} phase={t.phase} />,
      }))}
    />
  );
}
