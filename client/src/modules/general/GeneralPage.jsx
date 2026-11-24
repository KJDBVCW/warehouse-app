import { useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Alert, Card, DatePicker, Table, Tabs, Tag } from 'antd';
import dayjs from 'dayjs';
import { adminApi } from '../../api/admin.js';
import { useCan } from '../../auth/usePermission.js';
import PhasePlaceholder from '../../components/PhasePlaceholder.jsx';
import StockCardTab from './StockCardTab.jsx';

const TABS = [
  { key: 'documents', label: 'Tra cứu chứng từ', fn: 'DOC_SEARCH', render: () => <PhasePlaceholder title="Tra cứu chứng từ" phase="GĐ7" /> },
  { key: 'stock-card', label: 'Thẻ kho', fn: 'STOCK_CARD', render: () => <StockCardTab /> },
  { key: 'periods', label: 'Kỳ và khóa sổ', fn: 'PERIOD_LOCK', render: () => <PeriodsTab /> },
];

export default function GeneralPage() {
  const { tab } = useParams();
  const navigate = useNavigate();
  const { can } = useCan();
  const tabs = TABS.filter((t) => can(t.fn, 'view'));
  const current = tabs.find((t) => t.key === tab);
  if (!current) return <Navigate to={`/general/${tabs[0].key}`} replace />;
  return (
    <Tabs
      activeKey={current.key}
      onChange={(k) => navigate(`/general/${k}`)}
      destroyInactiveTabPane
      items={tabs.map((t) => ({ key: t.key, label: t.label, children: t.render() }))}
    />
  );
}

const LOCK = { open: <Tag color="green">Đang mở</Tag>, locked: <Tag color="red">Đã khóa sổ</Tag> };
const COSTING = {
  not_costed: <Tag>Chưa tính giá</Tag>,
  costed: <Tag color="blue">Đã tính giá</Tag>,
  needs_recost: <Tag color="orange">Cần tính lại</Tag>,
};

function PeriodsTab() {
  const [year, setYear] = useState(dayjs().year());
  const periods = useQuery({ queryKey: ['periods', year], queryFn: () => adminApi.periods(year) });
  return (
    <Card
      title={`Kỳ kế toán năm ${year}`}
      extra={<DatePicker picker="year" allowClear={false} value={dayjs(`${year}-01-01`)} onChange={(d) => setYear(d.year())} />}
    >
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="Kỳ là tháng, năm tài chính trùng năm dương lịch. Chức năng tính giá xuất kho và khóa sổ sẽ có ở GĐ6."
      />
      <Table
        rowKey="id"
        size="small"
        pagination={false}
        loading={periods.isLoading}
        dataSource={periods.data ?? []}
        columns={[
          { title: 'Kỳ', key: 'k', render: (_, p) => `Tháng ${String(p.month).padStart(2, '0')}/${p.year}` },
          { title: 'Trạng thái sổ', dataIndex: 'lockStatus', render: (s) => LOCK[s] },
          { title: 'Tính giá', dataIndex: 'costingStatus', render: (s) => COSTING[s] },
          { title: 'Tính giá lần cuối', dataIndex: 'lastCostedAt', render: (v) => (v ? dayjs(v).format('DD/MM/YYYY HH:mm') : '') },
          { title: 'Khóa sổ lúc', dataIndex: 'lockedAt', render: (v, p) => (v ? `${dayjs(v).format('DD/MM/YYYY HH:mm')} – ${p.lockedBy ?? ''}` : '') },
        ]}
      />
    </Card>
  );
}
