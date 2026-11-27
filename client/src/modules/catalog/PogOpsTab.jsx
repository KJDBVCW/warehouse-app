import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  Input,
  InputNumber,
  Modal,
  Progress,
  Row,
  Select,
  Space,
  Steps,
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import {
  AppstoreOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  CompassOutlined,
  FileExcelOutlined,
  FilePdfOutlined,
  PlusOutlined,
  ReloadOutlined,
  SwapOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { PACK_TYPE_LABELS, layoutApi } from '../../api/layout.js';
import { catalogApi } from '../../api/catalog.js';
import { useCan } from '../../auth/usePermission.js';
import { fmtQty, useWarehouses } from '../../components/catalog.jsx';
import InventoryDocModal from '../warehouse/InventoryDocModal.jsx';

const TASK_STATUS = {
  open: { label: 'Đang mở', color: 'orange' },
  completed: { label: 'Đã bổ sung', color: 'green' },
  cancelled: { label: 'Đã hủy', color: 'default' },
};

/** Công thức gợi ý sức chứa theo kiện (khớp server core/pog.js): thử 2 hướng xoay ngang, lấy số lớn hơn. */
function estimateSuggestedMaxPacks(bin, item) {
  if (!bin || !item) return null;
  const bw = Number(bin.widthCm || 0);
  const bd = Number(bin.depthCm || 0);
  const bh = Number(bin.heightCm || 0);
  const pl = Number(item.packLengthCm || 0);
  const pw = Number(item.packWidthCm || 0);
  const ph = Number(item.packHeightCm || 0);
  if (!bw || !bd || !bh || !pl || !pw || !ph) return null;
  const maxLayers = item.packMaxStack ? Math.min(Math.floor(bh / ph), Number(item.packMaxStack)) : Math.floor(bh / ph);
  if (maxLayers <= 0) return 0;
  const o1 = Math.floor(bw / pl) * Math.floor(bd / pw) * maxLayers;
  const o2 = Math.floor(bw / pw) * Math.floor(bd / pl) * maxLayers;
  return Math.max(o1, o2);
}

function hasItemPackaging(item) {
  return !!(item?.packType && Number(item?.packQty) > 0);
}

export default function PogOpsTab() {
  const { can } = useCan();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const warehouses = useWarehouses();

  const [activeTab, setActiveTab] = useState('matrix');
  const [warehouseId, setWarehouseId] = useState(undefined);
  const [taskStatus, setTaskStatus] = useState('open');
  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);

  // Modal lập nhanh phiếu chuyển bổ sung / xử lý hàng sai ô
  const [relocateModal, setRelocateModal] = useState({ open: false, initialValues: null });

  // Modal gán quy hoạch POG nhanh ngay tại Trung tâm POG
  const [assignModal, setAssignModal] = useState({
    open: false,
    warehouseId: undefined,
    binId: undefined,
    itemId: undefined,
    priority: 1,
    maxPacks: null,
    minPacks: null,
  });
  const [assignBusy, setAssignBusy] = useState(false);

  const whList = warehouses.data ?? [];
  const whOptions = whList.map((w) => ({ value: w.id, label: `${w.code} – ${w.name}` }));
  const matrixWarehouseId = warehouseId ?? whList[0]?.id;

  const tasksQ = useQuery({
    queryKey: ['replenishment-tasks', warehouseId, taskStatus],
    queryFn: () => layoutApi.replenishmentTasks({ warehouseId, status: taskStatus }),
  });
  const reportQ = useQuery({
    queryKey: ['pog-compliance', warehouseId],
    queryFn: () => layoutApi.pogCompliance({ warehouseId }),
  });
  const itemsQ = useQuery({
    queryKey: ['pog-items-lookup'],
    queryFn: () => catalogApi.items({ status: 'active', page: 1, pageSize: 500 }).then((r) => r.data ?? []),
  });
  const floorQ = useQuery({
    queryKey: ['pog-matrix-floor', matrixWarehouseId],
    queryFn: () => layoutApi.floorPlan(matrixWarehouseId),
    enabled: !!matrixWarehouseId,
  });
  const assignFloorQ = useQuery({
    queryKey: ['pog-assign-floor', assignModal.warehouseId],
    queryFn: () => layoutApi.floorPlan(assignModal.warehouseId),
    enabled: assignModal.open && !!assignModal.warehouseId,
  });

  const report = reportQ.data;
  const allItems = itemsQ.data ?? [];
  const itemsWithPackCount = useMemo(() => allItems.filter(hasItemPackaging).length, [allItems]);
  const itemsMissingPackCount = allItems.length - itemsWithPackCount;

  // Dựng bảng Ma trận Quy hoạch Hàng ↔ Ô từ dữ liệu mặt bằng kho
  const matrixRows = useMemo(() => {
    const bins = floorQ.data?.bins ?? [];
    const out = [];
    for (const b of bins) {
      for (const p of b.pogItems ?? []) {
        const stockMatch = (b.stocks ?? []).filter((s) => s.itemId === p.itemId);
        const qty = stockMatch.reduce((s, r) => s + Number(r.qty || 0), 0);
        const baseUnitCode = stockMatch[0]?.baseUnitCode ?? '';
        out.push({
          key: `${b.id}-${p.itemId}`,
          warehouseId: b.warehouseId,
          warehouseCode: b.warehouseCode,
          zoneCode: b.zoneCode,
          rackCode: b.rackCode,
          binId: b.id,
          binCode: b.code,
          binDim: b.widthCm && b.depthCm && b.heightCm ? `${b.widthCm}×${b.depthCm}×${b.heightCm} cm` : '—',
          itemId: p.itemId,
          itemCode: p.itemCode,
          itemName: p.itemName,
          priority: p.priority,
          minPacks: p.minPacks,
          maxPacks: p.maxPacks,
          currentPacks: b.currentPacks ?? 0,
          qty,
          baseUnitCode,
          fillPct: p.maxPacks ? Math.min(100, Math.round(((b.currentPacks ?? 0) / p.maxPacks) * 100)) : 0,
          hasWrongPog: (b.stocks ?? []).some((s) => !(b.pogItems ?? []).some((x) => x.itemId === s.itemId)),
        });
      }
    }
    return out;
  }, [floorQ.data]);

  const binsWithPogCount = useMemo(() => new Set(matrixRows.map((r) => r.binId)).size, [matrixRows]);
  const totalBinsInMatrixWh = (floorQ.data?.bins ?? []).length;

  // Tính KPI sức khỏe POG
  const kpi = useMemo(() => {
    const openTasks = (tasksQ.data ?? []).filter((t) => t.status === 'open').length;
    const wrongCount = report?.wrongPogStocks?.length ?? 0;
    const waitingCount = report?.newItemsWaiting?.length ?? 0;
    const byWh = report?.fillRates?.byWarehouse ?? [];
    const curPacks = byWh.reduce((s, r) => s + Number(r.currentPacks || 0), 0);
    const maxPacks = byWh.reduce((s, r) => s + Number(r.maxPacks || 0), 0);
    const fillPct = maxPacks > 0 ? Math.round((curPacks / maxPacks) * 100) : 0;
    return { openTasks, wrongCount, waitingCount, fillPct, curPacks, maxPacks };
  }, [tasksQ.data, report]);

  // Gợi ý sức chứa theo công thức trong Modal Gán POG
  const assignBins = assignFloorQ.data?.bins ?? [];
  const selectedAssignBin = assignBins.find((b) => b.id === assignModal.binId) ?? null;
  const selectedAssignItem = allItems.find((it) => it.id === assignModal.itemId) ?? null;
  const suggestedMax = useMemo(
    () => estimateSuggestedMaxPacks(selectedAssignBin, selectedAssignItem),
    [selectedAssignBin, selectedAssignItem],
  );

  useEffect(() => {
    if (!assignModal.open) return;
    if (suggestedMax != null && suggestedMax > 0) {
      setAssignModal((p) => ({
        ...p,
        maxPacks: p.maxPacks ?? suggestedMax,
        minPacks: p.minPacks ?? Math.max(1, Math.floor(suggestedMax * 0.2)),
      }));
    }
  }, [assignModal.open, suggestedMax]);

  const refreshAll = () => {
    tasksQ.refetch();
    reportQ.refetch();
    floorQ.refetch();
    queryClient.invalidateQueries({ queryKey: ['layout-floor'] });
    queryClient.invalidateQueries({ queryKey: ['layout-overview'] });
  };

  const openAssignModal = ({ whId = matrixWarehouseId, binId = undefined, itemId = undefined } = {}) => {
    setAssignModal({
      open: true,
      warehouseId: whId,
      binId,
      itemId,
      priority: 1,
      maxPacks: null,
      minPacks: null,
    });
  };

  const saveAssignPog = async () => {
    if (!assignModal.binId || !assignModal.itemId) {
      message.warning('Vui lòng chọn cả Ô vị trí và Mặt hàng.');
      return;
    }
    setAssignBusy(true);
    try {
      const detail = await layoutApi.binDetail(assignModal.binId);
      const existing = (detail?.pogItems ?? [])
        .filter((p) => p.itemId !== assignModal.itemId)
        .map((p) => ({
          itemId: p.itemId,
          priority: p.priority ?? 1,
          maxPacks: p.rawMaxPacks ?? p.maxPacks ?? null,
          minPacks: p.minPacks ?? null,
        }));
      existing.push({
        itemId: assignModal.itemId,
        priority: assignModal.priority ?? 1,
        maxPacks: assignModal.maxPacks ?? null,
        minPacks: assignModal.minPacks ?? null,
      });
      await layoutApi.updateBinPog(assignModal.binId, existing);
      message.success(`Đã lưu quy hoạch POG cho ô ${selectedAssignBin?.code ?? ''}.`);
      setAssignModal((p) => ({ ...p, open: false }));
      refreshAll();
    } catch (err) {
      message.error(err?.message || 'Không lưu được quy hoạch POG.');
    } finally {
      setAssignBusy(false);
    }
  };

  const doCancel = async () => {
    if (!cancelReason.trim()) return message.warning('Bắt buộc nhập lý do hủy.');
    setCancelling(true);
    try {
      await layoutApi.cancelReplenishmentTask(cancelTarget.id, cancelReason.trim());
      message.success('Đã hủy việc bổ sung hàng.');
      setCancelTarget(null);
      setCancelReason('');
      refreshAll();
    } catch (err) {
      message.error(err.message);
    } finally {
      setCancelling(false);
    }
  };

  const openReplenishTransfer = (task) => {
    setRelocateModal({
      open: true,
      initialValues: {
        warehouseId: task.warehouseId,
        reason: 'relocate',
        note: `Bổ sung POG cho ô ${task.binCode} (${task.itemCode})`,
        lines: [
          {
            itemId: task.itemId,
            binId: task.suggestedSourceBinId ?? null,
            destBinId: task.binId,
            lotId: task.suggestedLotId ?? null,
            qty: task.neededQty || 1,
          },
        ],
      },
    });
  };

  const openFixWrongPogTransfer = (row) => {
    setRelocateModal({
      open: true,
      initialValues: {
        warehouseId: row.warehouseId,
        reason: 'relocate',
        note: `Chuyển hàng ${row.itemCode} từ ô sai quy hoạch ${row.binCode} về đúng ô POG`,
        lines: [
          {
            itemId: row.itemId,
            binId: row.binId,
            qty: row.qty || 1,
          },
        ],
      },
    });
  };

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      {/* Khối giải thích dễ hiểu + Thanh quy trình 4 bước vòng đời POG */}
      <Card size="small" style={{ background: '#fcfdff', borderColor: '#d6e4ff' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
          <div>
            <Typography.Title level={5} style={{ margin: 0 }}>
              Trung tâm Quy hoạch vị trí cố định (POG)
            </Typography.Title>
            <Typography.Text type="secondary" style={{ fontSize: 12.5 }}>
              Quy định trước <b>mặt hàng nào cất ở ô nào</b>, chứa <b>tối đa bao nhiêu kiện</b> theo kích thước thực và <b>tự động cảnh báo bổ sung</b> khi xuống dưới mức tối thiểu.
            </Typography.Text>
          </div>
          <Space wrap>
            <Select
              allowClear
              placeholder="Tất cả kho"
              style={{ width: 210 }}
              options={whOptions}
              value={warehouseId}
              onChange={setWarehouseId}
            />
            {can('CAT_WAREHOUSE', 'update') && (
              <Button type="primary" icon={<PlusOutlined />} onClick={() => openAssignModal()}>
                Gán quy hoạch Hàng ↔ Ô
              </Button>
            )}
            <Button
              size="small"
              icon={<FileExcelOutlined />}
              onClick={() => layoutApi.pogComplianceExport({ warehouseId }, 'xlsx').catch((e) => message.error(e.message))}
            >
              Excel
            </Button>
            <Button
              size="small"
              icon={<FilePdfOutlined />}
              onClick={() => layoutApi.pogComplianceExport({ warehouseId }, 'pdf').catch((e) => message.error(e.message))}
            >
              PDF
            </Button>
            <Button size="small" icon={<ReloadOutlined />} onClick={refreshAll} />
          </Space>
        </div>

        <Steps
          size="small"
          current={matrixRows.length > 0 ? (kpi.openTasks > 0 || kpi.wrongCount > 0 ? 3 : 2) : itemsWithPackCount > 0 ? 1 : 0}
          items={[
            {
              title: '1. Chuẩn hóa kiện hàng',
              description: `${itemsWithPackCount}/${allItems.length} mã đã có quy cách`,
            },
            {
              title: '2. Gán Hàng vào Ô (POG)',
              description: `${binsWithPogCount}/${totalBinsInMatrixWh} ô kho chọn đã gán`,
            },
            {
              title: '3. Tự kiểm soát Nhập/Xuất',
              description: 'Tự lọc ô đúng POG & chặn quá tải',
            },
            {
              title: '4. Bổ sung & Xử lý lệch',
              description: `${kpi.openTasks} việc bổ sung · ${kpi.wrongCount} sai ô`,
            },
          ]}
        />
      </Card>

      {/* 4 thẻ KPI nghiệp vụ bấm chuyển thẳng sang tab tương ứng */}
      <Row gutter={[10, 10]}>
        {[
          {
            key: 'matrix',
            label: 'Ô đã gán quy hoạch (kho đang xem)',
            value: `${binsWithPogCount} / ${totalBinsInMatrixWh} ô`,
            sub: `${matrixRows.length} cặp Hàng ↔ Ô`,
            color: '#1677ff',
            bg: '#f0f5ff',
          },
          {
            key: 'replenishment',
            label: 'Việc cần bổ sung hàng',
            value: `${kpi.openTasks} việc`,
            sub: 'Ô dưới mức tối thiểu, cần châm thêm',
            color: kpi.openTasks > 0 ? '#d46b08' : '#389e0d',
            bg: kpi.openTasks > 0 ? '#fff7e6' : '#f6ffed',
          },
          {
            key: 'compliance',
            label: 'Hàng để sai ô quy định',
            value: `${kpi.wrongCount} dòng`,
            sub: `Tỷ lệ lấp đầy kiện: ${kpi.fillPct}% (${kpi.curPacks}/${kpi.maxPacks})`,
            color: kpi.wrongCount > 0 ? '#cf1322' : '#389e0d',
            bg: kpi.wrongCount > 0 ? '#fff2f0' : '#f6ffed',
          },
          {
            key: 'new-items',
            label: 'Hàng chờ xếp POG',
            value: `${kpi.waitingCount} dòng`,
            sub: 'Đang nằm Kho hàng mới chờ gán kệ',
            color: kpi.waitingCount > 0 ? '#c41d7f' : '#595959',
            bg: kpi.waitingCount > 0 ? '#fff0f6' : '#fafafa',
          },
        ].map((card) => (
          <Col xs={12} md={6} key={card.key}>
            <div
              onClick={() => setActiveTab(card.key)}
              role="button"
              tabIndex={0}
              style={{
                background: card.bg,
                border: activeTab === card.key ? `2px solid ${card.color}` : '1px solid #f0f0f0',
                borderRadius: 10,
                padding: '10px 14px',
                cursor: 'pointer',
              }}
            >
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {card.label}
              </Typography.Text>
              <div style={{ fontSize: 20, fontWeight: 700, color: card.color, lineHeight: 1.3 }}>{card.value}</div>
              <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                {card.sub}
              </Typography.Text>
            </div>
          </Col>
        ))}
      </Row>

      <Card size="small">
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          items={[
            {
              key: 'matrix',
              label: (
                <span>
                  <AppstoreOutlined /> 1. Thiết lập Quy hoạch ({matrixRows.length})
                </span>
              ),
              children: (
                <Space direction="vertical" size={12} style={{ width: '100%' }}>
                  {itemsMissingPackCount > 0 && (
                    <Alert
                      type="warning"
                      showIcon
                      message={`Có ${itemsMissingPackCount} mặt hàng chưa khai báo quy cách đóng gói (loại kiện, SL/kiện, kích thước)`}
                      description="Để phần mềm tự tính sức chứa tối đa (kiện) và áp quy hoạch POG chính xác, hãy khai báo quy cách đóng gói cho mặt hàng trước khi gán vào ô."
                      action={
                        <Button size="small" onClick={() => navigate('/catalog/items')}>
                          Mở Vật tư hàng hóa
                        </Button>
                      }
                    />
                  )}

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                    <Typography.Text type="secondary" style={{ fontSize: 12.5 }}>
                      Đang xem ma trận quy hoạch của kho:{' '}
                      <b>{floorQ.data?.warehouse ? `${floorQ.data.warehouse.code} – ${floorQ.data.warehouse.name}` : 'Chưa có kho'}</b>
                    </Typography.Text>
                    <Space>
                      {matrixWarehouseId && (
                        <Button
                          size="small"
                          icon={<CompassOutlined />}
                          onClick={() => navigate(`/catalog/layout?warehouseId=${matrixWarehouseId}`)}
                        >
                          Mở Sơ đồ kho
                        </Button>
                      )}
                      {can('CAT_WAREHOUSE', 'update') && (
                        <Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => openAssignModal()}>
                          Gán mặt hàng vào ô
                        </Button>
                      )}
                    </Space>
                  </div>

                  <Table
                    rowKey="key"
                    size="small"
                    loading={floorQ.isLoading}
                    dataSource={matrixRows}
                    locale={{
                      emptyText: 'Kho này chưa có ô nào được gán quy hoạch POG. Bấm "Gán mặt hàng vào ô" ở trên để bắt đầu!',
                    }}
                    columns={[
                      { title: 'Khu / Kệ', key: 'loc', width: 130, render: (_, r) => `Khu ${r.zoneCode}${r.rackCode ? ` · Kệ ${r.rackCode}` : ''}` },
                      {
                        title: 'Ô quy hoạch',
                        dataIndex: 'binCode',
                        width: 130,
                        render: (v, r) => (
                          <Button
                            type="link"
                            size="small"
                            style={{ padding: 0 }}
                            onClick={() => navigate(`/catalog/layout?warehouseId=${r.warehouseId}&binId=${r.binId}`)}
                          >
                            {v}
                          </Button>
                        ),
                      },
                      { title: 'Kích thước ô', dataIndex: 'binDim', width: 125 },
                      { title: 'Mặt hàng được gán', key: 'item', render: (_, r) => `${r.itemCode} – ${r.itemName}` },
                      { title: 'Ưu tiên', dataIndex: 'priority', width: 75, align: 'center' },
                      {
                        title: 'Mức tồn (Hiện / Tối thiểu / Tối đa)',
                        key: 'cap',
                        width: 220,
                        render: (_, r) => (
                          <div>
                            <div style={{ fontSize: 12 }}>
                              <b>{r.currentPacks}</b> / min {r.minPacks ?? '—'} / max {r.maxPacks ?? '—'} kiện
                            </div>
                            <Progress percent={r.fillPct} size="small" showInfo={false} style={{ margin: 0 }} />
                          </div>
                        ),
                      },
                      {
                        title: 'Thao tác',
                        key: 'act',
                        width: 100,
                        render: (_, r) =>
                          can('CAT_WAREHOUSE', 'update') ? (
                            <Button
                              size="small"
                              onClick={() => openAssignModal({ whId: r.warehouseId, binId: r.binId, itemId: r.itemId })}
                            >
                              Chỉnh
                            </Button>
                          ) : null,
                      },
                    ]}
                  />
                </Space>
              ),
            },
            {
              key: 'replenishment',
              label: (
                <span>
                  <SwapOutlined /> 2. Việc cần bổ sung ({(tasksQ.data ?? []).length})
                </span>
              ),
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
                    locale={{
                      emptyText: 'Không có ô nào dưới mức tối thiểu cần bổ sung. Khi xuất hàng làm ô POG tụt dưới mức tối thiểu, việc sẽ tự động xuất hiện tại đây.',
                    }}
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
                        width: 190,
                        render: (_, r) =>
                          r.suggestedSourceBinCode ? (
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
                        width: 210,
                        render: (_, r) =>
                          r.status === 'open' ? (
                            <Space size={4}>
                              {can('INV_TRANSFER', 'create') && (
                                <Button size="small" type="primary" icon={<SwapOutlined />} onClick={() => openReplenishTransfer(r)}>
                                  Chuyển bổ sung
                                </Button>
                              )}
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
              key: 'new-items',
              label: `3. Hàng chờ xếp POG (${report?.newItemsWaiting?.length ?? 0})`,
              children: (
                <Table
                  rowKey={(r) => `${r.binId}-${r.itemId}`}
                  size="small"
                  loading={reportQ.isLoading}
                  dataSource={report?.newItemsWaiting ?? []}
                  locale={{ emptyText: 'Không có hàng nằm chờ ở Kho hàng mới.' }}
                  columns={[
                    { title: 'Kho hàng mới', key: 'w', width: 170, render: (_, r) => `${r.warehouseCode} – ${r.warehouseName}` },
                    { title: 'Ô', dataIndex: 'binCode', width: 120 },
                    { title: 'Mã hàng', dataIndex: 'itemCode', width: 130 },
                    { title: 'Tên hàng', dataIndex: 'itemName' },
                    { title: 'SL tồn', key: 'q', width: 130, render: (_, r) => `${fmtQty(r.qty)} ${r.unitCode}` },
                    { title: 'Ngày nhập đầu', dataIndex: 'firstInDate', width: 120 },
                    { title: 'Số ngày chờ', dataIndex: 'daysWaiting', width: 110, render: (v) => <Tag color={v >= 7 ? 'red' : 'default'}>{v} ngày</Tag> },
                    {
                      title: 'Thao tác',
                      key: 'act',
                      width: 140,
                      render: (_, r) =>
                        can('CAT_WAREHOUSE', 'update') ? (
                          <Button size="small" type="primary" onClick={() => openAssignModal({ itemId: r.itemId })}>
                            Gán ô POG
                          </Button>
                        ) : null,
                    },
                  ]}
                />
              ),
            },
            {
              key: 'compliance',
              label: (
                <span>
                  {kpi.wrongCount > 0 ? <WarningOutlined style={{ color: '#cf1322' }} /> : <CheckCircleOutlined style={{ color: '#389e0d' }} />}{' '}
                  4. Giám sát Tuân thủ & Hiệu suất
                </span>
              ),
              children: (
                <Space direction="vertical" size={16} style={{ width: '100%' }}>
                  <div>
                    <Typography.Text strong style={{ display: 'block', marginBottom: 6 }}>
                      Hàng đang để sai ô quy hoạch ({report?.wrongPogStocks?.length ?? 0})
                    </Typography.Text>
                    <Table
                      rowKey={(r) => `${r.binId}-${r.itemId}`}
                      size="small"
                      loading={reportQ.isLoading}
                      dataSource={report?.wrongPogStocks ?? []}
                      locale={{ emptyText: 'Tuyệt vời! Không có mặt hàng nào để sai ô POG.' }}
                      columns={[
                        { title: 'Kho', dataIndex: 'warehouseCode', width: 90 },
                        { title: 'Khu', dataIndex: 'zoneCode', width: 80 },
                        { title: 'Ô hiện tại', dataIndex: 'binCode', width: 130 },
                        { title: 'Mặt hàng', key: 'it', render: (_, r) => `${r.itemCode} – ${r.itemName}` },
                        { title: 'Số lượng', key: 'q', width: 130, render: (_, r) => `${fmtQty(r.qty)} ${r.unitCode}` },
                        { title: 'Số kiện', dataIndex: 'packs', width: 95, render: (v) => (v != null ? `${v} kiện` : '—') },
                        {
                          title: 'Xử lý',
                          key: 'act',
                          width: 150,
                          render: (_, r) =>
                            can('INV_TRANSFER', 'create') ? (
                              <Button size="small" type="primary" icon={<SwapOutlined />} onClick={() => openFixWrongPogTransfer(r)}>
                                Chuyển về đúng ô
                              </Button>
                            ) : null,
                        },
                      ]}
                    />
                  </div>

                  <Row gutter={[14, 14]}>
                    <Col xs={24} lg={12}>
                      <Typography.Text strong style={{ display: 'block', marginBottom: 6 }}>
                        Ô POG đang trống ({report?.emptyPogBins?.length ?? 0})
                      </Typography.Text>
                      <Table
                        rowKey={(r) => `${r.binId}-${r.itemId}`}
                        size="small"
                        pagination={{ pageSize: 6 }}
                        dataSource={report?.emptyPogBins ?? []}
                        columns={[
                          { title: 'Ô POG', dataIndex: 'binCode', width: 120 },
                          { title: 'Mặt hàng', key: 'it', render: (_, r) => `${r.itemCode} – ${r.itemName}` },
                          { title: 'Min / Max', key: 'lim', width: 110, render: (_, r) => `${r.minPacks ?? '—'} / ${r.maxPacks ?? '—'}` },
                        ]}
                      />
                    </Col>
                    <Col xs={24} lg={12}>
                      <Typography.Text strong style={{ display: 'block', marginBottom: 6 }}>
                        Tỷ lệ lấp đầy sức chứa kiện theo kho
                      </Typography.Text>
                      <Table
                        rowKey="warehouseId"
                        size="small"
                        pagination={false}
                        dataSource={report?.fillRates?.byWarehouse ?? []}
                        columns={[
                          { title: 'Kho', key: 'w', render: (_, r) => `${r.warehouseCode} – ${r.warehouseName}` },
                          { title: 'Đang có / Tối đa', key: 'p', width: 130, render: (_, r) => `${r.currentPacks} / ${r.maxPacks}` },
                          { title: 'Tỷ lệ', dataIndex: 'fillPct', width: 90, render: (v) => <Tag color={v >= 80 ? 'orange' : 'blue'}>{v}%</Tag> },
                        ]}
                      />
                    </Col>
                  </Row>
                </Space>
              ),
            },
          ]}
        />
      </Card>

      {/* Modal Gán quy hoạch POG nhanh ngay tại Trung tâm POG */}
      <Modal
        open={assignModal.open}
        title="Gán quy hoạch vị trí cố định (Hàng ↔ Ô)"
        onCancel={() => setAssignModal((p) => ({ ...p, open: false }))}
        onOk={saveAssignPog}
        confirmLoading={assignBusy}
        okText="Lưu quy hoạch POG"
        cancelText="Đóng"
        width={580}
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <div>
            <Typography.Text strong>1. Chọn Kho</Typography.Text>
            <Select
              style={{ width: '100%', marginTop: 4 }}
              placeholder="Chọn kho lưu trữ"
              options={whOptions}
              value={assignModal.warehouseId}
              onChange={(v) => setAssignModal((p) => ({ ...p, warehouseId: v, binId: undefined, maxPacks: null, minPacks: null }))}
            />
          </div>

          <div>
            <Typography.Text strong>2. Chọn Ô vị trí</Typography.Text>
            <Select
              showSearch
              optionFilterProp="label"
              loading={assignFloorQ.isLoading}
              style={{ width: '100%', marginTop: 4 }}
              placeholder="Chọn ô trên kệ hoặc ô sàn"
              value={assignModal.binId}
              onChange={(v) => setAssignModal((p) => ({ ...p, binId: v, maxPacks: null, minPacks: null }))}
              options={assignBins.map((b) => ({
                value: b.id,
                label: `${b.code} (Khu ${b.zoneCode}${b.rackCode ? ` · Kệ ${b.rackCode}` : ''}${b.widthCm ? ` · ${b.widthCm}×${b.depthCm}×${b.heightCm} cm` : ''})`,
              }))}
            />
          </div>

          <div>
            <Typography.Text strong>3. Chọn Mặt hàng quy hoạch cho ô này</Typography.Text>
            <Select
              showSearch
              optionFilterProp="label"
              style={{ width: '100%', marginTop: 4 }}
              placeholder="Chọn mặt hàng đã có quy cách đóng gói"
              value={assignModal.itemId}
              onChange={(v) => setAssignModal((p) => ({ ...p, itemId: v, maxPacks: null, minPacks: null }))}
              options={allItems.map((it) => ({
                value: it.id,
                label: `${it.code} – ${it.name}${hasItemPackaging(it) ? ` (${PACK_TYPE_LABELS[it.packType] ?? it.packType} ${it.packQty} ${it.baseUnitCode})` : ' [chưa có quy cách kiện]'}`,
              }))}
            />
          </div>

          {selectedAssignItem && !hasItemPackaging(selectedAssignItem) && (
            <Alert
              type="error"
              showIcon
              message="Mặt hàng này chưa khai báo quy cách đóng gói (BR-PG0)"
              description="Hãy vào tab Vật tư hàng hóa → Sửa mặt hàng này để nhập loại kiện, số lượng mỗi kiện và kích thước (Dài × Rộng × Cao) trước khi gán POG."
              action={
                <Button size="small" onClick={() => navigate('/catalog/items')}>
                  Khai báo ngay
                </Button>
              }
            />
          )}

          {selectedAssignBin && selectedAssignItem && hasItemPackaging(selectedAssignItem) && (
            <Alert
              type="info"
              showIcon
              message={
                suggestedMax != null
                  ? `Gợi ý sức chứa tối đa theo kích thước thực: ${suggestedMax} kiện`
                  : 'Ô hoặc kiện chưa đủ kích thước 3 chiều — bạn có thể nhập tay sức chứa tối đa (kiện).'
              }
              description={
                suggestedMax != null
                  ? `Ô ${selectedAssignBin.widthCm}×${selectedAssignBin.depthCm}×${selectedAssignBin.heightCm} cm · Kiện ${selectedAssignItem.packLengthCm}×${selectedAssignItem.packWidthCm}×${selectedAssignItem.packHeightCm} cm (tối đa ${selectedAssignItem.packMaxStack || 'không giới hạn'} lớp). Sửa tay không vượt quá ${suggestedMax} kiện.`
                  : undefined
              }
            />
          )}

          <Row gutter={12}>
            <Col span={8}>
              <Typography.Text strong>Ưu tiên</Typography.Text>
              <InputNumber
                min={1}
                style={{ width: '100%', marginTop: 4 }}
                value={assignModal.priority}
                onChange={(v) => setAssignModal((p) => ({ ...p, priority: v || 1 }))}
              />
            </Col>
            <Col span={8}>
              <Typography.Text strong>Tối đa (kiện)</Typography.Text>
              <InputNumber
                min={1}
                max={suggestedMax ?? undefined}
                style={{ width: '100%', marginTop: 4 }}
                value={assignModal.maxPacks}
                onChange={(v) => setAssignModal((p) => ({ ...p, maxPacks: v }))}
                placeholder={suggestedMax != null ? `≤ ${suggestedMax}` : 'Tùy chọn'}
              />
            </Col>
            <Col span={8}>
              <Typography.Text strong>Tối thiểu cảnh báo</Typography.Text>
              <InputNumber
                min={0}
                style={{ width: '100%', marginTop: 4 }}
                value={assignModal.minPacks}
                onChange={(v) => setAssignModal((p) => ({ ...p, minPacks: v }))}
                placeholder="Dưới mức này báo châm hàng"
              />
            </Col>
          </Row>
        </Space>
      </Modal>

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

      {relocateModal.open && (
        <InventoryDocModal
          docType="CK"
          docId={null}
          initialValues={relocateModal.initialValues}
          open={relocateModal.open}
          onClose={() => setRelocateModal({ open: false, initialValues: null })}
          onChanged={() => {
            setRelocateModal({ open: false, initialValues: null });
            refreshAll();
          }}
        />
      )}
    </Space>
  );
}
