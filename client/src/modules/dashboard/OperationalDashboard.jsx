import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Button,
  Card,
  Col,
  Empty,
  List,
  Progress,
  Row,
  Segmented,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import {
  ArrowRightOutlined,
  CarOutlined,
  CheckSquareOutlined,
  ExclamationCircleOutlined,
  HourglassOutlined,
  ReloadOutlined,
  SwapOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { dashboardApi } from '../../api/aiDashboard.js';
import { catalogApi } from '../../api/catalog.js';
import { fmtMoney } from '../../api/inventory.js';
import { fmtQty } from '../../components/catalog.jsx';
import MovementSvgChart from '../../components/MovementSvgChart.jsx';
import { useReferenceModal } from '../../components/ReferenceModalHost.jsx';
import { DocStatusTag } from '../warehouse/InventoryDocModal.jsx';

/** Dashboard – Tổng quan điều hành kho (DASHBOARD). */
export default function DashboardPage() {
  const navigate = useNavigate();
  const { openReference } = useReferenceModal();
  const [warehouseId, setWarehouseId] = useState();
  const [days, setDays] = useState(14);
  const [metric, setMetric] = useState('value');

  const warehousesQ = useQuery({
    queryKey: ['warehouses-mine'],
    queryFn: () => catalogApi.warehouses({ mine: true }),
  });

  const q = useQuery({
    queryKey: ['dashboard-overview', warehouseId, days],
    queryFn: () => dashboardApi.overview({ warehouseId, days }),
  });

  const d = q.data;
  const ac = d?.actionCenter;

  const actionItems = [
    {
      key: 'approvals',
      icon: <CheckSquareOutlined style={{ color: '#fa8c16' }} />,
      title: 'Chứng từ chờ bạn duyệt',
      count: ac?.pendingApprovalsCount ?? 0,
      color: (ac?.pendingApprovalsCount ?? 0) > 0 ? 'orange' : 'default',
      to: '/approvals',
    },
    {
      key: 'transit',
      icon: <SwapOutlined style={{ color: '#1677ff' }} />,
      title: 'Phiếu chuyển kho đang đi đường',
      count: ac?.inTransitCount ?? 0,
      color: (ac?.inTransitCount ?? 0) > 0 ? 'blue' : 'default',
      to: '/warehouse/transfers',
    },
    {
      key: 'lots',
      icon: <HourglassOutlined style={{ color: '#cf1322' }} />,
      title: 'Lô hàng hết hạn / sắp hết hạn (≤ 30 ngày)',
      count: ac?.expiringLotsCount ?? 0,
      color: (ac?.expiringLotsCount ?? 0) > 0 ? 'red' : 'default',
      to: '/catalog/lots',
    },
    {
      key: 'pog',
      icon: <ExclamationCircleOutlined style={{ color: '#2a8c9c' }} />,
      title: 'Việc bổ sung hàng POG chưa hoàn tất',
      count: ac?.openReplenishmentsCount ?? 0,
      color: (ac?.openReplenishmentsCount ?? 0) > 0 ? 'cyan' : 'default',
      to: '/catalog/pog-ops',
    },
    {
      key: 'damage',
      icon: <WarningOutlined style={{ color: '#cf1322' }} />,
      title: 'Báo cáo hàng hư hỏng chờ xử lý',
      count: ac?.openDamagesCount ?? 0,
      color: (ac?.openDamagesCount ?? 0) > 0 ? 'red' : 'default',
      to: '/warehouse/control',
    },
    {
      key: 'trips',
      icon: <CarOutlined style={{ color: '#1677ff' }} />,
      title: 'Chuyến giao hàng đang triển khai',
      count: ac?.activeTripsCount ?? 0,
      color: (ac?.activeTripsCount ?? 0) > 0 ? 'geekblue' : 'default',
      to: '/warehouse/delivery',
    },
  ];

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      <Card title="Dashboard – Tổng quan điều hành kho">
        <div className="module-toolbar" style={{ marginBottom: 0 }}>
          <Space wrap>
            <Select
              allowClear
              placeholder="Tất cả kho được phân quyền"
              style={{ width: 220 }}
              value={warehouseId}
              onChange={setWarehouseId}
              options={(warehousesQ.data ?? []).map((w) => ({ value: w.id, label: `${w.code} – ${w.name}` }))}
            />
            <Segmented
              value={days}
              onChange={setDays}
              options={[
                { value: 7, label: '7 ngày' },
                { value: 14, label: '14 ngày' },
                { value: 30, label: '30 ngày' },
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
          <Space wrap>
            <Button onClick={() => navigate('/warehouse/process')}>Quy trình Kho</Button>
            <Button onClick={() => navigate('/purchasing')}>Mua hàng</Button>
            <Button onClick={() => navigate('/sales')}>Bán hàng</Button>
            <Button icon={<ReloadOutlined />} onClick={() => q.refetch()} loading={q.isFetching} title="Làm mới" />
          </Space>
        </div>
      </Card>

      <Row gutter={[14, 14]}>
        <Col xs={24} lg={15}>
          <Card title={`Xu hướng Nhập – Xuất kho (${days} ngày gần nhất)`} loading={q.isLoading}>
            <MovementSvgChart series={d?.movementTrend ?? []} metric={metric} height={235} />
          </Card>
        </Col>
        <Col xs={24} lg={9}>
          <Card title="Việc cần xử lý ngay" loading={q.isLoading}>
            <List
              size="small"
              dataSource={actionItems}
              renderItem={(it) => (
                <List.Item
                  style={{ cursor: 'pointer', paddingInline: 6, borderRadius: 6 }}
                  onClick={() => navigate(it.to)}
                  actions={[
                    <Tag key="c" color={it.color} style={{ margin: 0, minWidth: 34, textAlign: 'center' }}>
                      {it.count}
                    </Tag>,
                    <ArrowRightOutlined key="go" style={{ color: '#8c8c8c', fontSize: 12 }} />,
                  ]}
                >
                  <Space size={8}>
                    {it.icon}
                    <Typography.Text style={{ fontSize: 13 }}>{it.title}</Typography.Text>
                  </Space>
                </List.Item>
              )}
            />
          </Card>
        </Col>
      </Row>

      <Row gutter={[14, 14]}>
        <Col xs={24} lg={12}>
          <Card
            title="Tỷ lệ ô có hàng theo từng kho (đếm ô, không phải tải trọng)"
            extra={
              <Button size="small" onClick={() => navigate('/catalog/layout')}>
                Mở Sơ đồ kho
              </Button>
            }
            loading={q.isLoading}
          >
            {(d?.warehouseUtilization ?? []).length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chưa có kho nào trong phạm vi quyền" />
            ) : (
              <Space direction="vertical" size={12} style={{ width: '100%' }}>
                {(d?.warehouseUtilization ?? []).map((w) => (
                  <div key={w.id} style={{ cursor: 'pointer' }} onClick={() => navigate(`/catalog/layout?warehouseId=${w.id}`)}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 2 }}>
                      <Typography.Text strong style={{ fontSize: 13 }}>
                        {w.code} – {w.name}
                      </Typography.Text>
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        {w.occupiedBins}/{w.totalBins} ô có hàng · {fmtMoney(w.totalValueVnd)}
                      </Typography.Text>
                    </div>
                    <Progress
                      percent={w.occupancyPct}
                      size="small"
                      strokeColor={w.occupancyPct >= 90 ? '#cf1322' : w.occupancyPct >= 70 ? '#fa8c16' : '#2a8c9c'}
                    />
                  </div>
                ))}
              </Space>
            )}
          </Card>
        </Col>

        <Col xs={24} lg={12}>
          <Card
            title="Cảnh báo tồn dưới định mức / vượt tối đa"
            extra={
              <Button size="small" onClick={() => navigate('/reports?tab=nxt')}>
                Báo cáo NXT
              </Button>
            }
          >
            <Table
              rowKey="itemId"
              size="small"
              loading={q.isLoading}
              pagination={{ pageSize: 5 }}
              locale={{ emptyText: 'Tất cả vật tư đang nằm trong ngưỡng tồn an toàn.' }}
              dataSource={d?.lowStockAlerts ?? []}
              columns={[
                { title: 'Vật tư', key: 'i', render: (_, r) => `${r.itemCode} – ${r.itemName}` },
                { title: 'Tồn hiện tại', key: 'q', width: 110, align: 'right', render: (_, r) => `${fmtQty(r.qty)} ${r.unitCode}` },
                { title: 'Ngưỡng', key: 'th', width: 100, align: 'right', render: (_, r) => fmtQty(r.threshold) },
                {
                  title: 'Cảnh báo',
                  dataIndex: 'level',
                  width: 135,
                  render: (lv, r) => <Tag color={lv === 'below_min' ? 'red' : 'orange'}>{r.label}</Tag>,
                },
              ]}
            />
          </Card>
        </Col>
      </Row>

      <Row gutter={[14, 14]}>
        <Col xs={24} lg={15}>
          <Card
            title="Chứng từ kho phát sinh gần đây"
            extra={
              <Button size="small" onClick={() => navigate('/general/documents')}>
                Tra cứu tất cả
              </Button>
            }
          >
            <Table
              rowKey={(r) => `${r.docType}-${r.id}`}
              size="small"
              loading={q.isLoading}
              pagination={false}
              dataSource={d?.recentDocs ?? []}
              columns={[
                { title: 'Loại', dataIndex: 'docType', width: 65, render: (v) => <Tag color="geekblue">{v}</Tag> },
                {
                  title: 'Số chứng từ',
                  dataIndex: 'docNo',
                  width: 145,
                  render: (v, r) => (
                    <Button type="link" style={{ padding: 0 }} onClick={() => openReference({ type: r.docType, id: r.id, canOpen: true })}>
                      {v}
                    </Button>
                  ),
                },
                { title: 'Ngày HT', dataIndex: 'docDate', width: 100, render: (v) => dayjs(v).format('DD/MM/YYYY') },
                { title: 'Kho', dataIndex: 'warehouseCode', width: 85 },
                { title: 'Tổng tiền', dataIndex: 'totalAmount', width: 120, align: 'right', render: fmtMoney },
                { title: 'Trạng thái', dataIndex: 'status', width: 120, render: (s) => <DocStatusTag status={s} /> },
              ]}
            />
          </Card>
        </Col>

        <Col xs={24} lg={9}>
          <Card
            title={`Tình trạng kỳ kế toán năm ${dayjs().year()}`}
            extra={
              <Button size="small" onClick={() => navigate('/general/periods')}>
                Quản lý kỳ
              </Button>
            }
            loading={q.isLoading}
          >
            <Space wrap size={[8, 8]}>
              {(d?.periods ?? []).map((p) => {
                const color =
                  p.lockStatus === 'locked'
                    ? 'red'
                    : p.costingStatus === 'costed'
                    ? 'blue'
                    : p.costingStatus === 'needs_recost'
                    ? 'orange'
                    : 'default';
                const statusLabel =
                  p.lockStatus === 'locked'
                    ? 'Đã khóa'
                    : p.costingStatus === 'costed'
                    ? 'Đã tính giá'
                    : p.costingStatus === 'needs_recost'
                    ? 'Cần tính lại'
                    : 'Đang mở';
                return (
                  <Tag key={p.id} color={color} style={{ padding: '4px 10px', margin: 0 }}>
                    <b>T{String(p.month).padStart(2, '0')}</b>: {statusLabel}
                  </Tag>
                );
              })}
            </Space>
          </Card>
        </Col>
      </Row>
    </Space>
  );
}
