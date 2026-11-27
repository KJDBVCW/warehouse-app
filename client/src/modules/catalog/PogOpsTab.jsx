import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Card, Input, Modal, Select, Space, Table, Tabs, Tag, Typography } from 'antd';
import { CloseCircleOutlined, FileExcelOutlined, FilePdfOutlined, ReloadOutlined, SwapOutlined } from '@ant-design/icons';
import { layoutApi } from '../../api/layout.js';
import { catalogApi } from '../../api/catalog.js';
import { useCan } from '../../auth/usePermission.js';
import { fmtQty } from '../../components/catalog.jsx';
import PogWorklist from './PogWorklist.jsx';

const TASK_STATUS = {
  open: { label: 'Đang mở', color: 'orange' },
  completed: { label: 'Đã bổ sung', color: 'green' },
  cancelled: { label: 'Đã hủy', color: 'default' },
};

export default function PogOpsTab() {
  const { can } = useCan();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const queryClient = useQueryClient();
  const warehouses = useQuery({ queryKey: ['warehouses-mine'], queryFn: () => catalogApi.warehouses({ mine: true }) });

  const [warehouseId, setWarehouseId] = useState(() => Number(params.get('warehouseId')) || undefined);
  const [activeTab, setActiveTab] = useState(() => params.get('tab') === 'replenishment' ? 'replenishment' : 'worklist');
  const [taskStatus, setTaskStatus] = useState('open');
  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);

  const tasksQ = useQuery({
    queryKey: ['replenishment-tasks', warehouseId, taskStatus],
    queryFn: () => layoutApi.replenishmentTasks({ warehouseId, status: taskStatus }),
    enabled: activeTab === 'replenishment',
  });
  const reportQ = useQuery({
    queryKey: ['pog-compliance', warehouseId],
    queryFn: () => layoutApi.pogCompliance({ warehouseId }),
    enabled: !['worklist', 'replenishment'].includes(activeTab),
  });

  const whOptions = (warehouses.data ?? []).map((w) => ({ value: w.id, label: `${w.code} – ${w.name}` }));
  const report = reportQ.data;

  const doCancel = async () => {
    if (!cancelReason.trim()) return message.warning('Bắt buộc nhập lý do hủy.');
    setCancelling(true);
    try {
      await layoutApi.cancelReplenishmentTask(cancelTarget.id, cancelReason.trim());
      message.success('Đã hủy việc bổ sung hàng.');
      setCancelTarget(null);
      setCancelReason('');
      queryClient.invalidateQueries({ queryKey: ['replenishment-tasks'] });
      queryClient.invalidateQueries({ queryKey: ['pog-worklist'] });
      queryClient.invalidateQueries({ queryKey: ['layout-overview'] });
    } catch (err) {
      message.error(err.message);
    } finally {
      setCancelling(false);
    }
  };

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Card
        size="small"
        title="Bổ sung hàng và tuân thủ POG"
        extra={
          <Space wrap>
            <Select
              allowClear
              placeholder="Lọc theo kho"
              style={{ width: 220 }}
              options={whOptions}
              value={warehouseId}
              onChange={setWarehouseId}
            />
            <Button
              size="small"
              icon={<FileExcelOutlined />}
              onClick={() => layoutApi.pogComplianceExport({ warehouseId }, 'xlsx').catch((e) => message.error(e.message))}
            >
              Xuất Excel POG
            </Button>
            <Button
              size="small"
              icon={<FilePdfOutlined />}
              onClick={() => layoutApi.pogComplianceExport({ warehouseId }, 'pdf').catch((e) => message.error(e.message))}
            >
              Xuất PDF POG
            </Button>
            <Button
              size="small"
              icon={<ReloadOutlined />}
              onClick={() => {
                for (const key of ['pog-worklist', 'replenishment-tasks', 'pog-compliance', 'pog-worklist-targets']) {
                  void queryClient.invalidateQueries({ queryKey: [key] });
                }
              }}
            >
              Làm mới
            </Button>
          </Space>
        }
      >
        <Tabs activeKey={activeTab} onChange={setActiveTab} destroyOnHidden
          items={[
            { key: 'worklist', label: 'Việc cần xử lý', children: <PogWorklist warehouseId={warehouseId} /> },
            {
              key: 'replenishment',
              label: `Việc bổ sung hàng (${(tasksQ.data ?? []).length})`,
              children: (
                <>
                  <Space style={{ marginBottom: 12 }}>
                    <Select
                      allowClear
                      placeholder="Trạng thái"
                      style={{ width: 170 }}
                      value={taskStatus}
                      onChange={setTaskStatus}
                      options={[
                        { value: 'open', label: 'Đang mở' },
                        { value: 'completed', label: 'Đã bổ sung' },
                        { value: 'cancelled', label: 'Đã hủy' },
                      ]}
                    />
                  </Space>
                  <Table
                    rowKey="id"
                    size="small"
                    loading={tasksQ.isLoading}
                    dataSource={tasksQ.data ?? []}
                    scroll={{ x: 1100 }}
                    columns={[
                      { title: 'Kho', dataIndex: 'warehouseCode', width: 90 },
                      { title: 'Ô cần bổ sung', key: 'bin', width: 140, render: (_, r) => <Tag color="blue">{r.binCode}</Tag> },
                      { title: 'Mặt hàng', key: 'item', width: 220, render: (_, r) => `${r.itemCode} – ${r.itemName}` },
                      {
                        title: 'Tồn / Tối thiểu / Tối đa (kiện)',
                        key: 'packs',
                        width: 190,
                        render: (_, r) => (
                          <span>
                            <strong>{r.currentPacks}</strong> / {r.minPacks} / {r.maxPacks} kiện
                          </span>
                        ),
                      },
                      {
                        title: 'Cần thêm',
                        key: 'need',
                        width: 130,
                        render: (_, r) =>
                          r.status === 'open' ? (
                            <Tag color="volcano">
                              +{r.neededPacks} kiện{r.neededQty ? ` (${fmtQty(r.neededQty)} ${r.baseUnitCode})` : ''}
                            </Tag>
                          ) : (
                            '—'
                          ),
                      },
                      {
                        title: 'Gợi ý ô nguồn (FEFO)',
                        key: 'src',
                        width: 250,
                        render: (_, r) => r.status === 'open' ? (
                          <Space direction="vertical" size={2}>
                            {r.suggestedSources?.map((source) => <span key={`${source.binId}:${source.lotId}`}>
                              <Tag color="cyan">{source.binCode}</Tag>
                              {fmtQty(source.suggestedQty)} {r.baseUnitCode}{source.lotNo && ` · Lô ${source.lotNo}`}
                            </span>)}
                            {!r.suggestedSources?.length && <Typography.Text type="secondary">Không có ô nguồn</Typography.Text>}
                            {r.suggestedShortageQty > 0 && <Typography.Text type="warning">Còn thiếu {fmtQty(r.suggestedShortageQty)} {r.baseUnitCode}</Typography.Text>}
                          </Space>
                        ) : r.suggestedSourceBinCode ? (
                            <span>
                              <Tag color="cyan">{r.suggestedSourceBinCode}</Tag>
                              {r.suggestedLotNo ? <Typography.Text type="secondary"> Lô {r.suggestedLotNo}</Typography.Text> : null}
                            </span>
                          ) : (
                            <Typography.Text type="secondary">Không có ô nguồn</Typography.Text>
                          ),
                      },
                      {
                        title: 'Trạng thái',
                        dataIndex: 'status',
                        width: 110,
                        render: (s) => <Tag color={TASK_STATUS[s]?.color}>{TASK_STATUS[s]?.label ?? s}</Tag>,
                      },
                      {
                        title: 'Thao tác',
                        key: 'act',
                        width: 180,
                        render: (_, r) =>
                          r.status === 'open' ? (
                            <Space size={4} wrap>
                              <Button
                                size="small"
                                type="primary"
                                icon={<SwapOutlined />}
                                onClick={() => navigate('/warehouse/transfers')}
                              >
                                Lập phiếu chuyển vị trí
                              </Button>
                              {can('WH_TASK', 'view') && can('WH_TASK', 'create') && <Button size="small"
                                onClick={() => navigate(`/warehouse/tasks?${new URLSearchParams({
                                  warehouseId: r.warehouseId, replenishmentId: r.id, bin: r.binCode,
                                })}`)}>Giao việc</Button>}
                              {can('CAT_WAREHOUSE', 'update') && (
                                <Button
                                  size="small"
                                  danger
                                  icon={<CloseCircleOutlined />}
                                  onClick={() => {
                                    setCancelTarget(r);
                                    setCancelReason('');
                                  }}
                                >
                                  Hủy
                                </Button>
                              )}
                            </Space>
                          ) : (
                            <Typography.Text type="secondary">{r.cancelReason || r.closedDocNo || ''}</Typography.Text>
                          ),
                      },
                    ]}
                  />
                </>
              ),
            },
            {
              key: 'wrong-pog',
              label: `Sai ô POG (${report?.wrongPogStocks?.length ?? 0})`,
              children: (
                <Table
                  rowKey={(r) => `${r.binId}-${r.itemId}`}
                  size="small"
                  loading={reportQ.isLoading}
                  dataSource={report?.wrongPogStocks ?? []}
                  columns={[
                    { title: 'Kho', dataIndex: 'warehouseCode', width: 90 },
                    { title: 'Khu', dataIndex: 'zoneCode', width: 80 },
                    { title: 'Ô hiện tại', dataIndex: 'binCode', width: 140 },
                    { title: 'Mã hàng', dataIndex: 'itemCode', width: 140 },
                    { title: 'Tên hàng', dataIndex: 'itemName' },
                    { title: 'Số lượng', key: 'q', width: 130, render: (_, r) => `${fmtQty(r.qty)} ${r.unitCode}` },
                    { title: 'Số kiện', dataIndex: 'packs', width: 100, render: (v) => (v != null ? `${v} kiện` : '—') },
                  ]}
                />
              ),
            },
            {
              key: 'empty-pog',
              label: `Ô POG trống (${report?.emptyPogBins?.length ?? 0})`,
              children: (
                <Table
                  rowKey={(r) => `${r.binId}-${r.itemId}`}
                  size="small"
                  loading={reportQ.isLoading}
                  dataSource={report?.emptyPogBins ?? []}
                  columns={[
                    { title: 'Kho', dataIndex: 'warehouseCode', width: 90 },
                    { title: 'Khu', dataIndex: 'zoneCode', width: 80 },
                    { title: 'Ô POG', dataIndex: 'binCode', width: 140 },
                    { title: 'Mã hàng', dataIndex: 'itemCode', width: 140 },
                    { title: 'Tên hàng', dataIndex: 'itemName' },
                    { title: 'Ưu tiên', dataIndex: 'priority', width: 90 },
                    { title: 'Tối đa / Tối thiểu', key: 'lim', width: 150, render: (_, r) => `${r.maxPacks ?? '—'} / ${r.minPacks ?? '—'} kiện` },
                  ]}
                />
              ),
            },
            {
              key: 'below-min',
              label: `Dưới mức tối thiểu (${report?.belowMinBins?.length ?? 0})`,
              children: (
                <Table
                  rowKey={(r) => `${r.binId}-${r.itemId}`}
                  size="small"
                  loading={reportQ.isLoading}
                  dataSource={report?.belowMinBins ?? []}
                  columns={[
                    { title: 'Kho', dataIndex: 'warehouseCode', width: 90 },
                    { title: 'Ô', dataIndex: 'binCode', width: 140 },
                    { title: 'Mã hàng', dataIndex: 'itemCode', width: 140 },
                    { title: 'Tên hàng', dataIndex: 'itemName' },
                    { title: 'Đang có', dataIndex: 'currentPacks', width: 100, render: (v) => `${v} kiện` },
                    { title: 'Tối thiểu', dataIndex: 'minPacks', width: 100, render: (v) => `${v} kiện` },
                    { title: 'Cần thêm', dataIndex: 'neededPacks', width: 110, render: (v) => <Tag color="volcano">+{v} kiện</Tag> },
                  ]}
                />
              ),
            },
            {
              key: 'fill-rates',
              label: 'Tỷ lệ lấp đầy (kiện)',
              children: (
                <Space direction="vertical" size={12} style={{ width: '100%' }}>
                  <Typography.Text strong>Theo kho</Typography.Text>
                  <Table
                    rowKey="warehouseId"
                    size="small"
                    pagination={false}
                    dataSource={report?.fillRates?.byWarehouse ?? []}
                    columns={[
                      { title: 'Kho', key: 'w', render: (_, r) => `${r.warehouseCode} – ${r.warehouseName}` },
                      { title: 'Đang có (kiện)', dataIndex: 'currentPacks', width: 140 },
                      { title: 'Sức chứa POG (kiện)', dataIndex: 'maxPacks', width: 160 },
                      { title: 'Tỷ lệ lấp đầy', dataIndex: 'fillPct', width: 120, render: (v) => <Tag color={v >= 80 ? 'orange' : 'blue'}>{v}%</Tag> },
                    ]}
                  />
                  <Typography.Text strong>Theo kệ</Typography.Text>
                  <Table
                    rowKey="rackId"
                    size="small"
                    dataSource={report?.fillRates?.byRack ?? []}
                    columns={[
                      { title: 'Kho', dataIndex: 'warehouseCode', width: 90 },
                      { title: 'Khu', dataIndex: 'zoneCode', width: 80 },
                      { title: 'Kệ', dataIndex: 'rackCode', width: 120 },
                      { title: 'Đang có (kiện)', dataIndex: 'currentPacks', width: 140 },
                      { title: 'Sức chứa (kiện)', dataIndex: 'maxPacks', width: 140 },
                      { title: 'Tỷ lệ', dataIndex: 'fillPct', width: 100, render: (v) => `${v}%` },
                    ]}
                  />
                </Space>
              ),
            },
            {
              key: 'new-items',
              label: `Hàng chờ xếp POG (${report?.newItemsWaiting?.length ?? 0})`,
              children: (
                <Table
                  rowKey={(r) => `${r.binId}-${r.itemId}`}
                  size="small"
                  loading={reportQ.isLoading}
                  dataSource={report?.newItemsWaiting ?? []}
                  columns={[
                    { title: 'Kho hàng mới', key: 'w', width: 170, render: (_, r) => `${r.warehouseCode} – ${r.warehouseName}` },
                    { title: 'Ô', dataIndex: 'binCode', width: 120 },
                    { title: 'Mã hàng', dataIndex: 'itemCode', width: 140 },
                    { title: 'Tên hàng', dataIndex: 'itemName' },
                    { title: 'SL tồn', key: 'q', width: 130, render: (_, r) => `${fmtQty(r.qty)} ${r.unitCode}` },
                    { title: 'Ngày nhập đầu', dataIndex: 'firstInDate', width: 130 },
                    { title: 'Số ngày nằm chờ', dataIndex: 'daysWaiting', width: 140, render: (v) => <Tag>{v} ngày</Tag> },
                  ]}
                />
              ),
            },
          ]}
        />
      </Card>

      <Modal
        open={!!cancelTarget}
        title={cancelTarget ? `Hủy việc bổ sung cho ô ${cancelTarget.binCode}` : ''}
        onCancel={() => setCancelTarget(null)}
        onOk={doCancel}
        confirmLoading={cancelling}
        okText="Xác nhận hủy"
        okButtonProps={{ danger: true }}
      >
        <Typography.Paragraph>Nhập lý do hủy việc bổ sung hàng (bắt buộc để lưu vết):</Typography.Paragraph>
        <Input.TextArea rows={3} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="VD: Đổi POG sang ô khác..." />
      </Modal>
    </Space>
  );
}
