import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Card, Col, Empty, Progress, Row, Segmented, Select, Space, Table, Tag, Typography } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import { dashboardApi } from '../../api/aiDashboard.js';
import { catalogApi } from '../../api/catalog.js';
import { fmtMoney } from '../../api/inventory.js';
import { fmtQty } from '../../components/catalog.jsx';
import MovementSvgChart from '../../components/MovementSvgChart.jsx';

/** Tab Biểu đồ trong phân hệ Kho (WH_CHART). */
export default function WarehouseChartTab({ initialWarehouseId }) {
  const [warehouseId, setWarehouseId] = useState(initialWarehouseId);
  const [days, setDays] = useState(30);
  const [metric, setMetric] = useState('value');

  const warehousesQ = useQuery({
    queryKey: ['warehouses-mine'],
    queryFn: () => catalogApi.warehouses({ mine: true }),
  });

  const q = useQuery({
    queryKey: ['warehouse-charts', warehouseId, days],
    queryFn: () => dashboardApi.warehouseCharts({ warehouseId, days }),
  });

  const d = q.data;
  const maxGroupVal = Math.max(1, ...(d?.stockByGroup ?? []).map((g) => g.valueVnd || 0));
  const totalAgingRows = Math.max(1, (d?.agingBuckets ?? []).reduce((s, b) => s + b.count, 0));

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      <Card title="Biểu đồ phân tích vận hành kho">
        <div className="module-toolbar">
          <Space wrap>
            <Select
              allowClear
              placeholder="Tất cả kho"
              style={{ width: 210 }}
              value={warehouseId}
              onChange={setWarehouseId}
              options={(warehousesQ.data ?? []).map((w) => ({ value: w.id, label: `${w.code} – ${w.name}` }))}
            />
            <Segmented
              value={days}
              onChange={setDays}
              options={[
                { value: 14, label: '14 ngày' },
                { value: 30, label: '30 ngày' },
                { value: 60, label: '60 ngày' },
              ]}
            />
            <Segmented
              value={metric}
              onChange={setMetric}
              options={[
                { value: 'value', label: 'Theo giá trị (đ)' },
                { value: 'qty', label: 'Theo số lượng' },
              ]}
            />
          </Space>
          <Button icon={<ReloadOutlined />} onClick={() => q.refetch()} loading={q.isFetching} title="Làm mới" />
        </div>

        <MovementSvgChart series={d?.movementTrend ?? []} metric={metric} height={240} />
      </Card>

      <Row gutter={[14, 14]}>
        <Col xs={24} lg={12}>
          <Card title="Cơ cấu giá trị tồn kho theo nhóm vật tư" loading={q.isLoading}>
            {(d?.stockByGroup ?? []).length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chưa có dữ liệu tồn kho" />
            ) : (
              <Space direction="vertical" size={10} style={{ width: '100%' }}>
                {(d?.stockByGroup ?? []).map((g) => (
                  <div key={g.groupName}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 2 }}>
                      <Typography.Text strong style={{ fontSize: 13 }}>{g.groupName}</Typography.Text>
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        {g.itemCount} mã · SL {fmtQty(g.qty)} · {fmtMoney(g.valueVnd)}
                      </Typography.Text>
                    </div>
                    <Progress percent={Math.round((g.valueVnd / maxGroupVal) * 100)} showInfo={false} strokeColor="#2a8c9c" size="small" />
                  </div>
                ))}
              </Space>
            )}
          </Card>
        </Col>

        <Col xs={24} lg={12}>
          <Card title="Phân bổ tuổi tồn kho (FIFO / Chậm luân chuyển)" loading={q.isLoading}>
            <Space direction="vertical" size={10} style={{ width: '100%' }}>
              {(d?.agingBuckets ?? []).map((b) => (
                <div key={b.key}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 2 }}>
                    <Typography.Text strong style={{ fontSize: 13 }}>{b.label}</Typography.Text>
                    <Tag color={b.key === '>90' ? 'red' : b.key === '61-90' ? 'orange' : 'default'} style={{ margin: 0 }}>
                      {b.count} dòng tồn ({Math.round((b.count / totalAgingRows) * 100)}%)
                    </Tag>
                  </div>
                  <Progress percent={Math.round((b.count / totalAgingRows) * 100)} showInfo={false} strokeColor={b.color} size="small" />
                </div>
              ))}
            </Space>
          </Card>
        </Col>
      </Row>

      <Card title="Chi tiết lấp đầy ô kệ & giá trị theo từng kho">
        <Table
          rowKey="id"
          size="small"
          loading={q.isLoading}
          pagination={false}
          dataSource={d?.warehouseOccupancy ?? []}
          columns={[
            { title: 'Mã kho', dataIndex: 'code', width: 100 },
            { title: 'Tên kho', dataIndex: 'name' },
            { title: 'Ô có hàng / Tổng ô', key: 'bins', width: 155, render: (_, r) => `${r.occupiedBins} / ${r.totalBins} ô` },
            {
              title: 'Tỷ lệ lấp đầy',
              dataIndex: 'occupancyPct',
              width: 190,
              render: (v) => <Progress percent={v} size="small" strokeColor={v >= 90 ? '#cf1322' : '#2a8c9c'} />,
            },
            { title: 'Tổng SL tồn', dataIndex: 'totalQty', width: 130, align: 'right', render: fmtQty },
            { title: 'Giá trị tồn tạm', dataIndex: 'totalValueVnd', width: 150, align: 'right', render: fmtMoney },
          ]}
        />
      </Card>
    </Space>
  );
}
