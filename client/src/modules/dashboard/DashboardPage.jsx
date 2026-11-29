import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, DatePicker, Empty, Select, Space, Spin, Statistic, Typography } from 'antd';
import { ApartmentOutlined, ClockCircleOutlined, InboxOutlined, WarningOutlined, WalletOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { catalogApi } from '../../api/catalog.js';
import { dashboardApi, fmtMoney } from '../../api/inventory.js';
import OperationalDashboard from './OperationalDashboard.jsx';
import ScrollableModuleTabs from '../../components/ScrollableModuleTabs.jsx';
import './dashboard.css';

const METRICS = [
  { key: 'inValue', label: 'Nhập', color: '#137f7b' },
  { key: 'outValue', label: 'Xuất', color: '#a95c36' },
  { key: 'closingValue', label: 'Tồn cuối', color: '#294f76' },
];

function InventoryChart({ series, month, onMonthChange }) {
  const [selectedMonth, setSelectedMonth] = useState(null);
  const selected = series.find((row) => row.month === selectedMonth) ?? series.at(-1);
  const values = series.flatMap((row) => METRICS.map(({ key }) => row[key]));
  const high = Math.max(0, ...values);
  const low = Math.min(0, ...values);
  const scale = high - low || 1;
  const baseline = high === low ? 100 : high * 100 / scale;

  return (
    <Card
      className="warehouse-chart-card"
      title="Giá trị nhập – xuất – tồn"
      extra={<DatePicker placeholder="Chọn tháng cuối biểu đồ (mm/yyyy)" aria-label="Tháng cuối biểu đồ" picker="month" format="MM/YYYY" allowClear={false}
        value={dayjs(month ?? `${series.at(-1).month}-01`)} disabledDate={(d) => d.isAfter(dayjs(), 'month')}
        onChange={(d) => onMonthChange(d.format('YYYY-MM'))} />}
    >
      <div className="warehouse-chart-legend">
        {METRICS.map((metric) => <span key={metric.key}><i aria-hidden="true" style={{ background: metric.color }} />{metric.label}</span>)}
      </div>
      <div className="warehouse-chart-scroll">
        <div className="warehouse-chart" style={{ '--baseline': `${baseline}%` }}>
          {series.map((row) => (
            <button key={row.month} type="button" aria-pressed={row.month === selected.month}
              aria-label={`${dayjs(row.month).format('MM/YYYY')}, ${METRICS.map(({ key, label }) => `${label} ${fmtMoney(row[key])} đồng`).join(', ')}`}
              onClick={() => setSelectedMonth(row.month)} className="warehouse-chart-month">
              <span className="warehouse-chart-bars" aria-hidden="true">
                {METRICS.map(({ key, color }) => (
                  <i key={key} style={{
                    background: color,
                    height: `${Math.abs(row[key]) * 100 / scale}%`,
                    top: `${baseline - Math.max(0, row[key]) * 100 / scale}%`,
                  }} />
                ))}
              </span>
              <span className="warehouse-chart-tick">{dayjs(row.month).format('MM/YY')}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="warehouse-chart-detail" aria-live="polite">
        <strong>{dayjs(selected.month).format('MM/YYYY')}</strong>
        {METRICS.map(({ key, label }) => <span key={key}>{label} <strong>{fmtMoney(selected[key])} ₫</strong></span>)}
        {selected.provisional && <Typography.Text type="warning">Giá tạm</Typography.Text>}
      </div>
    </Card>
  );
}

function Dashboard({ warehouseId, title, warehousePicker, showIndicators = false }) {
  const [month, setMonth] = useState(null);
  const dataQ = useQuery({
    queryKey: ['dashboard', warehouseId, month],
    queryFn: () => warehouseId ? dashboardApi.warehouse(warehouseId, month) : dashboardApi.overview(month),
    enabled: warehouseId !== undefined || !warehousePicker,
    placeholderData: (previous, query) => query?.queryKey[1] === warehouseId ? previous : undefined,
  });
  const data = dataQ.data;
  const asOf = data && dayjs(data.asOf);
  const chartEnd = data && dayjs(`${data.series.at(-1).month}-01`).endOf('month');
  const displayDate = !showIndicators && chartEnd?.isBefore(asOf, 'day') ? chartEnd : asOf;
  return (
    <section className="warehouse-dashboard">
      <header className="warehouse-dashboard-header">
        <div>
          <Typography.Title level={2}>{title}</Typography.Title>
          {displayDate && <Typography.Text type="secondary">Số liệu đến {displayDate.format('DD/MM/YYYY')}</Typography.Text>}
        </div>
        {warehousePicker}
      </header>
      {dataQ.isFetching && !data && <Spin />}
      {dataQ.isError && <Alert showIcon type="error" message={dataQ.error.message}
        action={<Button size="small" onClick={dataQ.refetch}>Thử lại</Button>} />}
      {data && (
        <>
          {showIndicators && (
            <div className="warehouse-dashboard-kpis">
              {[
                ['stockValue', 'Giá trị tồn kho', <WalletOutlined />, '₫'],
                ['itemCount', 'Mã hàng còn tồn', <InboxOutlined />],
                ['pendingCount', 'Chứng từ chờ duyệt', <ClockCircleOutlined />],
                ['lowStockCount', 'Mã dưới tồn tối thiểu', <WarningOutlined />],
                ['expiringLotCount', `Lô hết hạn trong ${data.expiryAlertDays} ngày`, <ApartmentOutlined />],
              ].map(([key, label, icon, suffix]) => (
                <Card key={key} className="warehouse-kpi" size="small">
                  <Statistic title={label} prefix={icon} value={data.indicators[key]} suffix={suffix} formatter={(value) => fmtMoney(value)} />
                  {key === 'stockValue' && data.indicators.provisional && <Typography.Text type="warning">Giá tạm</Typography.Text>}
                </Card>
              ))}
            </div>
          )}
          <Spin spinning={dataQ.isFetching}>
            <InventoryChart series={data.series} month={month} onMonthChange={setMonth} />
          </Spin>
        </>
      )}
    </section>
  );
}

export default function DashboardPage() {
  const [tab, setTab] = useState('overview');
  return <ScrollableModuleTabs activeKey={tab} onChange={setTab} items={[
    { key: 'overview', label: 'Tổng quan kho', children: <Dashboard title="Tổng quan kho" /> },
    { key: 'operations', label: 'Theo dõi vận hành', children: <OperationalDashboard /> },
  ]} />;
}

export function WarehouseChartTab() {
  const [selectedWarehouse, setSelectedWarehouse] = useState(null);
  const warehouses = useQuery({ queryKey: ['warehouses-mine'], queryFn: () => catalogApi.warehouses({ mine: true }) });
  const options = (warehouses.data ?? []).map((w) => ({ value: w.id, label: `${w.code} – ${w.name}` }));
  const warehouseId = options.some((option) => option.value === selectedWarehouse) ? selectedWarehouse : options[0]?.value;
  if (warehouses.isError) return <Alert showIcon type="error" message={warehouses.error.message} />;
  if (warehouses.isSuccess && !options.length) return <Empty description="Bạn chưa được phân quyền kho." />;
  return <Dashboard title="Biểu đồ kho" warehouseId={warehouseId} showIndicators
    warehousePicker={<Space><label htmlFor="chart-warehouse">Kho</label><Select placeholder="Chọn kho" id="chart-warehouse" value={warehouseId}
      options={options} onChange={setSelectedWarehouse} showSearch optionFilterProp="label" loading={warehouses.isLoading}
      style={{ minWidth: 180 }} /></Space>} />;
}
